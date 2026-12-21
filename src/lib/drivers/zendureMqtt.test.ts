import { expect } from 'chai';
import * as sinon from 'sinon';
import { DEFAULT_PARAMS } from '../params';
import { type ControlIo, StateCache } from '../stateCache';
import {
    packsFromDiscovery,
    parseErrors,
    parseLedger,
    parseRestReport,
    parseUptime,
    ZendureMqttDriver,
} from './zendureMqtt';

const B = 'mqtt.0.Zendure';
const D = 'SN123';

describe('ZendureMqttDriver', () => {
    let clock: sinon.SinonFakeTimers;
    let cache: StateCache;
    let writes: [string, ioBroker.StateValue][];
    let driver: ZendureMqttDriver;

    const set = (id: string, val: ioBroker.StateValue): void => {
        const t = Date.now();
        cache.update(id, { val, ts: t, lc: t, ack: true, from: 'test', q: 0 });
    };

    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        cache = new StateCache();
        writes = [];
        const io: ControlIo = {
            cache,
            log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
            write: (id, val) => {
                writes.push([id, val]);
                cache.setLocal(id, val);
            },
        };
        set(`${B}.select.${D}.acMode`, 'Output mode');
        set(`${B}.sensor.${D}.electricLevel`, 60);
        set(`${B}.number.${D}.outputLimit.set`, 500);
        set(`${B}.number.${D}.inputLimit.set`, 0);
        set(`${B}.sensor.${D}.outputHomePower`, 500);
        set(`${B}.sensor.${D}.gridInputPower`, 0);
        set(`${B}.switch.${D}.smartMode`, 'ON');
        set(`mqtt.0.homeassistant.number.${D}_inputLimit.config`, JSON.stringify({ max: 2400 }));
        set(`mqtt.0.homeassistant.number.${D}_outputLimit.config`, JSON.stringify({ max: 2400 }));
        driver = new ZendureMqttDriver(
            {
                enabled: true,
                name: 'sf',
                device: `${B}.${D}`,
                mqttBase: B,
                deviceId: D,
                capacity: '2,88',
                capacityUnit: 'kWh',
                ip: '',
                maxChargeW: 0,
                maxDischargeW: 0,
            },
            io,
            DEFAULT_PARAMS,
        );
        driver.refresh();
    });

    afterEach(() => clock.restore());

    it('reads the maximum power from the device description', () => {
        expect(driver.hwChargeW).to.equal(2400);
        expect(driver.status().canDischargeW).to.equal(2400);
    });

    it('keeps a limited command at the SoC limits so the device can top up and balance', () => {
        set(`${B}.number.${D}.socSet`, 100);
        set(`${B}.number.${D}.minSoc`, 10);
        // Full: charging stays allowed up to the measured power plus the reserve.
        set(`${B}.sensor.${D}.electricLevel`, 100);
        set(`${B}.sensor.${D}.gridInputPower`, 80);
        expect(driver.status().canChargeW).to.equal(80 + DEFAULT_PARAMS.edgeReserveW);
        expect(driver.status().canDischargeW).to.equal(2400);
        // Empty: the same for discharging.
        set(`${B}.sensor.${D}.electricLevel`, 10);
        set(`${B}.sensor.${D}.gridInputPower`, 0);
        set(`${B}.sensor.${D}.outputHomePower`, 50);
        expect(driver.status().canDischargeW).to.equal(50 + DEFAULT_PARAMS.edgeReserveW);
        expect(driver.status().canChargeW).to.equal(2400);
    });

    it('takes the limits of the app as maximum power when the device description is missing', () => {
        cache.update(`mqtt.0.homeassistant.number.${D}_inputLimit.config`, null);
        cache.update(`mqtt.0.homeassistant.number.${D}_outputLimit.config`, null);
        set(`${B}.number.${D}.inverseMaxPower`, 3000);
        driver.refresh();
        expect(driver.hwDischargeW).to.equal(3000);
        // charge limit unknown without the local interface: fallback
        expect(driver.hwChargeW).to.equal(2400);
    });

    it('sets the discharge limit in output mode', () => {
        const r = driver.apply(-800, false, 100);
        expect(r).to.deep.equal({ blocked: false, appliedW: -800 });
        expect(writes).to.deep.include([`${B}.number.${D}.outputLimit.set`, '800']);
    });

    it('spares the flash of a device without smartMode: fewer, bigger steps, stop always', () => {
        cache.update(`${B}.switch.${D}.smartMode`, null);
        driver.refresh();
        driver.apply(-800, false, 100);
        expect(writes).to.deep.equal([[`${B}.number.${D}.outputLimit.set`, '800']]);
        clock.tick(5000);
        // too early, although the change is big
        expect(driver.apply(-1200, false, 100).appliedW).to.equal(-800);
        clock.tick(20_000);
        // late enough, but too small
        expect(driver.apply(-820, false, 100).appliedW).to.equal(-800);
        expect(driver.apply(-1200, false, 100).appliedW).to.equal(-1200);
        // stopping is never held back
        clock.tick(1000);
        expect(driver.apply(0, false, 100).appliedW).to.equal(0);
        expect(writes.at(-1)).to.deep.equal([`${B}.number.${D}.outputLimit.set`, '0']);
    });

    it('sends 0 or at least the minimum output of 50 W, whichever is nearer', () => {
        // fixed target, so the write threshold does not hide the values
        expect(driver.apply(-30, true, 100).appliedW).to.equal(-50);
        expect(writes.at(-1)).to.deep.equal([`${B}.number.${D}.outputLimit.set`, '50']);
        expect(driver.apply(-20, true, 100).appliedW).to.equal(0);
        expect(writes.at(-1)).to.deep.equal([`${B}.number.${D}.outputLimit.set`, '0']);
        expect(driver.apply(-60, true, 100).appliedW).to.equal(-60);
        // a charge demand rounded to 0 W does not touch the relay
        writes.length = 0;
        set(`${B}.sensor.${D}.outputHomePower`, 0);
        expect(driver.apply(20, true, 100).appliedW).to.equal(0);
        expect(writes.some(([id]) => id.endsWith('acMode.set'))).to.equal(false);
    });

    it('uses the smallest powers measured by the self test per direction', () => {
        driver.setMinPower(30, 10);
        expect(driver.apply(-12, true, 100).appliedW).to.equal(-12);
        expect(driver.apply(-4, true, 100).appliedW).to.equal(0);
        // back to the default for invalid values
        driver.setMinPower(NaN, 0);
        expect(driver.apply(-30, true, 100).appliedW).to.equal(-50);
    });

    it('skips small changes (write threshold) in free control', () => {
        driver.apply(-510, false, 100);
        expect(writes).to.have.length(0);
    });

    it('switches the relay only without load', () => {
        // wants to charge: first the discharge limit goes to 0 W, the mode stays
        let r = driver.apply(800, false, 100);
        expect(r.blocked).to.equal(true);
        expect(writes).to.deep.equal([[`${B}.number.${D}.outputLimit.set`, '0']]);
        // the device still delivers 500 W: no switch, even after the minimum wait
        clock.tick(10_000);
        r = driver.apply(800, false, 100);
        expect(writes.some(([id]) => id.endsWith('acMode.set'))).to.equal(false);
        // the device ramped down: now the mode is switched
        set(`${B}.sensor.${D}.outputHomePower`, 0);
        clock.tick(2000);
        r = driver.apply(800, false, 100);
        expect(writes).to.deep.include([`${B}.select.${D}.acMode.set`, 'Input mode']);
        expect(r.blocked).to.equal(true);
        // next cycle: the charge limit follows
        set(`${B}.select.${D}.acMode`, 'Input mode');
        clock.tick(2000);
        r = driver.apply(800, false, 100);
        expect(r).to.deep.equal({ blocked: false, appliedW: 800 });
    });

    it('does not switch for a small demand below the switch threshold', () => {
        const r = driver.apply(60, false, 100);
        expect(r.appliedW).to.equal(0);
        expect(writes.some(([id]) => id.endsWith('acMode.set'))).to.equal(false);
    });

    it('takes over a mode the device chose by itself at 0 W instead of resending the old one', () => {
        const warns: string[] = [];
        (driver as unknown as { io: ControlIo }).io.log.warn = (_key: string, msg: string) => {
            if (msg) {
                warns.push(msg);
            }
        };
        // charging, then stopped
        set(`${B}.select.${D}.acMode`, 'Input mode');
        set(`${B}.sensor.${D}.outputHomePower`, 0);
        driver.apply(0, false, 100);
        driver.apply(500, false, 100);
        clock.tick(60_000);
        driver.apply(0, false, 100);
        // the device switches to output mode on its own while both limits are 0 W
        set(`${B}.select.${D}.acMode`, 'Output mode');
        set(`${B}.number.${D}.inputLimit.set`, 0);
        set(`${B}.number.${D}.outputLimit.set`, 0);
        set(`${B}.sensor.${D}.gridInputPower`, 0);
        clock.tick(60_000);
        driver.apply(0, false, 100);
        writes = [];
        for (let i = 0; i < 5; i++) {
            clock.tick(31_000);
            driver.apply(0, false, 100);
            driver.checkFeedback();
        }
        expect(warns).to.deep.equal([]);
        expect(writes.filter(w => w[0].endsWith('acMode.set'))).to.deep.equal([]);
        // the next real charge command switches the relay properly again
        writes = [];
        clock.tick(31_000);
        driver.apply(800, false, 100);
        clock.tick(10_000);
        driver.apply(800, false, 100);
        expect(writes).to.deep.include([`${B}.select.${D}.acMode.set`, 'Input mode']);
    });

    it('keeps resending a mode the device does not take while a power is commanded', () => {
        const warns: string[] = [];
        (driver as unknown as { io: ControlIo }).io.log.warn = (_key: string, msg: string) => {
            if (msg) {
                warns.push(msg);
            }
        };
        set(`${B}.select.${D}.acMode`, 'Input mode');
        set(`${B}.sensor.${D}.outputHomePower`, 0);
        driver.apply(0, false, 100);
        driver.apply(500, false, 100);
        set(`${B}.select.${D}.acMode`, 'Output mode');
        for (let i = 0; i < 3; i++) {
            clock.tick(31_000);
            driver.apply(500, false, 100);
            driver.checkFeedback();
        }
        expect(warns.length).to.be.greaterThan(0);
    });

    it('treats an unreadable mode as blocked', () => {
        set(`${B}.select.${D}.acMode`, '');
        expect(driver.apply(-500, false, 100)).to.deep.equal({ blocked: true, appliedW: 0 });
    });

    it('shows model, firmware, packs and notes', () => {
        set(
            `mqtt.0.homeassistant.number.${D}_inputLimit.config`,
            JSON.stringify({ max: 3000, dev: { ids: D, mdl: 'solarFlow3000MixAC+', sw_version: '2.0.65' } }),
        );
        set(`${B}.sensor.PACK1.PACK1_socLevel`, 32);
        set(`${B}.sensor.PACK1.PACK1_maxTemp`, 287);
        set(`${B}.sensor.PACK1.PACK1_minVol`, 3.17);
        set(`${B}.sensor.PACK1.PACK1_maxVol`, 3.18);
        set(`${B}.sensor.PACK1.PACK1_batcur`, -70.9);
        // a pack without values for two days (e.g. of a replaced device) is not shown
        cache.update(`${B}.sensor.OLD.OLD_socLevel`, {
            val: 70,
            ts: Date.now() - 48 * 3600_000,
            lc: 0,
            ack: true,
            from: 'test',
            q: 0,
        });
        set(`${B}.sensor.${D}.heatState`, 'heating');
        driver.setPacks(['OLD', 'PACK1']);
        const info = driver.info();
        expect(info.model).to.equal('solarFlow3000MixAC+');
        expect(info.firmware).to.equal('2.0.65');
        expect(info.packs.map(p => p.sn)).to.deep.equal(['PACK1']);
        expect(info.packs[0]?.temperatureC).to.be.closeTo(13.85, 0.01);
        expect(info.cellSpreadV).to.equal(0.01);
        expect(driver.status().note).to.equal('heating');
    });
});

describe('packsFromDiscovery', () => {
    const cfg = (pack: string, device: string): ioBroker.State =>
        ({
            val: JSON.stringify({
                dev: { ids: device },
                stat_t: `Zendure/sensor/${pack}/${pack}_socLevel`,
            }),
        }) as ioBroker.State;

    it('assigns packs by the device id of the discovery, not by their name', () => {
        const configs = {
            a: cfg('BEAAVCDLA272419', 'ANACVCDLP272418'),
            b: cfg('FO4NHN4N2501441', 'HOA1NPN3N210791'),
            c: cfg('FO4NHN4N2502450', 'HOA1NPN3N210791'),
            d: { val: 'no json' } as ioBroker.State,
            e: null,
        };
        expect(packsFromDiscovery(configs, 'ANACVCDLP272418')).to.deep.equal(['BEAAVCDLA272419']);
        expect(packsFromDiscovery(configs, 'HOA1NPN3N210791')).to.deep.equal(['FO4NHN4N2501441', 'FO4NHN4N2502450']);
    });
});

describe('parseRestReport', () => {
    it('reads the charge limit and smartMode', () => {
        const r = parseRestReport('{"properties":{"chargeMaxLimit":2400,"smartMode":1}}');
        expect(r.chargeMaxLimitW).to.equal(2400);
        expect(r.smartMode).to.equal(true);
    });

    it('detects smartMode off', () => {
        expect(parseRestReport('{"properties":{"chargeMaxLimit":2400,"smartMode":0}}').smartMode).to.equal(false);
    });

    it('leaves missing values open', () => {
        const r = parseRestReport('{"properties":{}}');
        expect(Number.isNaN(r.chargeMaxLimitW)).to.equal(true);
        expect(r.smartMode).to.equal(undefined);
    });

    it('throws on a broken answer', () => {
        expect(() => parseRestReport('<html>')).to.throw();
    });
});

describe('local RPC interface', () => {
    // shortened answers of a SolarFlow 2400 AC (firmware with web page, December 2026)
    const ledger = JSON.stringify({
        ready: true,
        channels: [
            { index: 0, type: 3, name: 'outputHome', valueMs: '64055130105', wattMinutes: '1067585' },
            { index: 1, type: 9, name: 'gridInput', valueMs: '86020824942', wattMinutes: '1433680' },
            { index: 2, type: 2, name: 'packDischarge', valueMs: '64055083105', wattMinutes: '1067584' },
        ],
        code: 200,
    });

    it('converts the energy counters from watt milliseconds to kWh', () => {
        const e = parseLedger(ledger);
        expect(e.fromGridKwh).to.be.closeTo(23.895, 0.001);
        expect(e.toHomeKwh).to.be.closeTo(17.793, 0.001);
    });

    it('leaves missing counters open', () => {
        const e = parseLedger('{"channels":[]}');
        expect(e.fromGridKwh).to.be.NaN;
        expect(e.toHomeKwh).to.be.NaN;
    });

    it('reports errors only when the device lists some', () => {
        expect(parseErrors('{"errorCount":0,"data":[]}')).to.equal('');
        expect(parseErrors('{"errorCount":1,"data":[{"code":17}]}')).to.equal('1 ([{"code":17}])');
    });

    it('reads the uptime', () => {
        expect(parseUptime('{"uptimeS":258622,"code":200}')).to.equal(258622);
        expect(parseUptime('{}')).to.be.NaN;
    });

    it('throws on a broken answer', () => {
        expect(() => parseLedger('<html>')).to.throw();
    });
});
