import { expect } from 'chai';
import { Coordinator, ObservedBattery, type ObservedConfig } from './observed';
import { StateCache } from './stateCache';

const cfg = (extra: Partial<ObservedConfig> = {}): ObservedConfig => ({
    name: 'BYD',
    socId: 'm.soc',
    powerMode: 'signed',
    powerId: 'm.power',
    powerInvert: false,
    powerChargeId: 'm.in',
    powerDischargeId: 'm.out',
    chargeFromSoc: 95,
    dischargeAtSoc: 10,
    hysteresis: 3,
    connectionId: 'm.info.connection',
    ...extra,
});

describe('ObservedBattery', () => {
    let cache: StateCache;
    const set = (id: string, val: ioBroker.StateValue): void =>
        cache.update(id, { val, ts: 1, lc: 1, ack: true, from: 'x', q: 0 });
    beforeEach(() => {
        cache = new StateCache();
        set('m.soc', 790);
        set('m.power', -448);
        set('m.in', 0);
        set('m.out', 448);
        set('m.info.connection', true);
    });

    it('reads SoC with scale factor and signed power, inverted if wanted', () => {
        expect(new ObservedBattery(cfg({ socScale: 0.01 }), cache).read()).to.deep.equal({
            name: 'BYD',
            online: true,
            soc: 7.9,
            powerW: -448,
        });
        expect(new ObservedBattery(cfg({ socScale: 0.01, powerInvert: true }), cache).read().powerW).to.equal(448);
    });

    it('reads split power as charge minus discharge', () => {
        const b = new ObservedBattery(cfg({ socScale: 0.01, powerMode: 'split' }), cache);
        expect(b.read().powerW).to.equal(-448);
        expect(b.stateIds()).to.deep.equal(['m.soc', 'm.in', 'm.out', 'm.info.connection']);
    });

    it('works without a power data point', () => {
        const b = new ObservedBattery(cfg({ socScale: 0.01, powerId: '' }), cache);
        expect(b.measuresPower).to.equal(false);
        expect(b.read()).to.include({ online: true });
        expect(b.read().powerW).to.be.NaN;
    });

    it('is offline without connection, without SoC or with an impossible SoC', () => {
        expect(new ObservedBattery(cfg(), cache).read().online, 'SoC 790 %').to.equal(false);
        const b = new ObservedBattery(cfg({ socScale: 0.01 }), cache);
        set('m.info.connection', false);
        expect(b.read().online, 'connection lost').to.equal(false);
        set('m.info.connection', true);
        cache.update('m.soc', null);
        expect(b.read().online, 'no SoC').to.equal(false);
    });
});

describe('Coordinator', () => {
    let cache: StateCache;
    const set = (id: string, val: ioBroker.StateValue): void =>
        cache.update(id, { val, ts: 1, lc: 1, ack: true, from: 'x', q: 0 });
    beforeEach(() => (cache = new StateCache()));

    it('allows everything without observed batteries', () => {
        expect(new Coordinator([]).update()).to.deep.equal({
            charge: true,
            discharge: true,
            gridCorrectionW: 0,
            note: '',
        });
    });

    it('opens charging at the threshold and closes it only below threshold minus hysteresis', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.power', 0);
        const at = (soc: number): boolean => {
            set('m.soc', soc);
            return c.update().charge;
        };
        expect([at(50), at(94), at(95), at(93), at(92), at(91.9), at(94), at(95)]).to.deep.equal([
            false,
            false,
            true,
            true,
            true,
            false,
            false,
            true,
        ]);
    });

    it('opens discharging at the threshold and closes it only above threshold plus hysteresis', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.power', 0);
        const at = (soc: number): boolean => {
            set('m.soc', soc);
            return c.update().discharge;
        };
        expect([at(50), at(11), at(10), at(13), at(13.1), at(12)]).to.deep.equal([
            false,
            false,
            true,
            true,
            false,
            false,
        ]);
    });

    it('needs all observed batteries full or empty', () => {
        const c = new Coordinator([
            new ObservedBattery(cfg(), cache),
            new ObservedBattery(cfg({ name: 'B', socId: 'b.soc', powerId: '', connectionId: '' }), cache),
        ]);
        set('m.power', 0);
        set('m.soc', 100);
        set('b.soc', 80);
        expect(c.update()).to.include({ charge: false, discharge: false });
        set('b.soc', 96);
        expect(c.update()).to.include({ charge: true, note: 'BYD 100 %, B 96 %: charging allowed' });
    });

    it('counts the discharge of the observed battery as import while charging is allowed', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.soc', 97);
        set('m.power', -600);
        expect(c.update().gridCorrectionW).to.equal(600);
        set('m.power', 300); // charging itself: no correction while only charging is open
        expect(c.update().gridCorrectionW).to.equal(0);
    });

    it('counts the charge of the observed battery as export while discharging is allowed', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.soc', 8);
        set('m.power', 700);
        expect(c.update().gridCorrectionW).to.equal(-700);
    });

    it('closes both directions while values are missing and reopens afterwards', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.soc', 99);
        set('m.power', 0);
        set('m.info.connection', true);
        expect(c.update().charge).to.equal(true);
        set('m.info.connection', false);
        expect(c.update()).to.deep.include({
            charge: false,
            discharge: false,
            note: 'no current values of BYD - batteries stay at 0 W',
        });
        set('m.info.connection', true);
        expect(c.update().charge).to.equal(true);
    });
});
