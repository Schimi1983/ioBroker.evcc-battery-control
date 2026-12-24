import assert from 'node:assert/strict';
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
        assert.deepEqual(new ObservedBattery(cfg({ socScale: 0.01 }), cache).read(), {
            name: 'BYD',
            online: true,
            stale: false,
            soc: 7.9,
            powerW: -448,
        });
        assert.equal(new ObservedBattery(cfg({ socScale: 0.01, powerInvert: true }), cache).read().powerW, 448);
    });

    it('reads split power as charge minus discharge', () => {
        const b = new ObservedBattery(cfg({ socScale: 0.01, powerMode: 'split' }), cache);
        assert.equal(b.read().powerW, -448);
        assert.deepEqual(b.stateIds(), ['m.soc', 'm.in', 'm.out', 'm.info.connection']);
    });

    it('works without a power data point', () => {
        const b = new ObservedBattery(cfg({ socScale: 0.01, powerId: '' }), cache);
        assert.equal(b.measuresPower, false);
        assert.partialDeepStrictEqual(b.read(), { online: true });
        assert.equal(b.read().powerW, NaN);
    });

    it('is offline without connection, without SoC or with an impossible SoC', () => {
        assert.equal(new ObservedBattery(cfg(), cache).read().online, false, 'SoC 790 %');
        const b = new ObservedBattery(cfg({ socScale: 0.01 }), cache);
        set('m.info.connection', false);
        assert.equal(b.read().online, false, 'connection lost');
        set('m.info.connection', true);
        cache.update('m.soc', null);
        assert.equal(b.read().online, false, 'no SoC');
    });
});

describe('Coordinator', () => {
    let cache: StateCache;
    const set = (id: string, val: ioBroker.StateValue): void =>
        cache.update(id, { val, ts: 1, lc: 1, ack: true, from: 'x', q: 0 });
    beforeEach(() => (cache = new StateCache()));

    it('allows everything without observed batteries', () => {
        assert.deepEqual(new Coordinator([]).update(), {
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
        assert.deepEqual(
            [at(50), at(94), at(95), at(93), at(92), at(91.9), at(94), at(95)],
            [false, false, true, true, true, false, false, true],
        );
    });

    it('opens discharging at the threshold and closes it only above threshold plus hysteresis', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.power', 0);
        const at = (soc: number): boolean => {
            set('m.soc', soc);
            return c.update().discharge;
        };
        assert.deepEqual([at(50), at(11), at(10), at(13), at(13.1), at(12)], [false, false, true, true, false, false]);
    });

    it('needs all observed batteries full or empty', () => {
        const c = new Coordinator([
            new ObservedBattery(cfg(), cache),
            new ObservedBattery(cfg({ name: 'B', socId: 'b.soc', powerId: '', connectionId: '' }), cache),
        ]);
        set('m.power', 0);
        set('m.soc', 100);
        set('b.soc', 80);
        assert.partialDeepStrictEqual(c.update(), { charge: false, discharge: false });
        set('b.soc', 96);
        assert.partialDeepStrictEqual(c.update(), { charge: true, note: 'BYD 100 %, B 96 %: charging allowed' });
    });

    it('counts the discharge of the observed battery as import while charging is allowed', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.soc', 97);
        set('m.power', -600);
        assert.equal(c.update().gridCorrectionW, 600);
        set('m.power', 300); // charging itself: no correction while only charging is open
        assert.equal(c.update().gridCorrectionW, 0);
    });

    it('counts the charge of the observed battery as export while discharging is allowed', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.soc', 8);
        set('m.power', 700);
        assert.equal(c.update().gridCorrectionW, -700);
    });

    it('closes both directions while values are missing and reopens afterwards', () => {
        const c = new Coordinator([new ObservedBattery(cfg(), cache)]);
        set('m.soc', 99);
        set('m.power', 0);
        set('m.info.connection', true);
        assert.equal(c.update().charge, true);
        set('m.info.connection', false);
        assert.partialDeepStrictEqual(c.update(), {
            charge: false,
            discharge: false,
            note: 'no current values of BYD - batteries stay at 0 W',
        });
        set('m.info.connection', true);
        assert.equal(c.update().charge, true);
    });
});

describe('ObservedBattery (outdated values)', () => {
    const at = (cache: StateCache, id: string, val: ioBroker.StateValue, ts: number): void =>
        cache.update(id, { val, ts, lc: 1, ack: true, from: 'x', q: 0 });
    const setup = (ts: number): StateCache => {
        const cache = new StateCache();
        at(cache, 'm.soc', 50, ts);
        at(cache, 'm.power', 0, ts);
        at(cache, 'm.info.connection', true, ts);
        return cache;
    };

    it('ignores the age without a timeout', () => {
        const r = new ObservedBattery(cfg(), setup(1000)).read(10_000_000);
        assert.equal(r.online, true);
        assert.equal(r.stale, false);
    });

    it('goes offline when no value was updated within the timeout (update time, not change)', () => {
        const b = new ObservedBattery(cfg({ staleSec: 60 }), setup(1_000_000));
        assert.equal(b.read(1_050_000).online, true);
        const r = b.read(1_061_000);
        assert.partialDeepStrictEqual(r, { online: false, stale: true });
    });

    it('comes back with a fresh value and lets the coordinator name the reason', () => {
        const cache = setup(1_000_000);
        const co = new Coordinator([new ObservedBattery(cfg({ staleSec: 60 }), cache)]);
        const g = co.update(1_100_000);
        assert.partialDeepStrictEqual(g, { charge: false, discharge: false });
        assert.ok(g.note.includes('BYD not updated in time'));
        at(cache, 'm.power', 0, 1_100_000);
        assert.ok(!co.update(1_100_500).note.includes('not updated'));
    });
});
