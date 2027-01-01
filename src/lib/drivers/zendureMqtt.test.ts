import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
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
        assert.equal(driver.hwChargeW, 2400);
        assert.equal(driver.status().canDischargeW, 2400);
    });

    it('keeps a limited command at the SoC limits so the device can top up and balance', () => {
        set(`${B}.number.${D}.socSet`, 100);
        set(`${B}.number.${D}.minSoc`, 10);
        // Full: charging stays allowed up to the measured power plus the reserve.
        set(`${B}.sensor.${D}.electricLevel`, 100);
        set(`${B}.sensor.${D}.gridInputPower`, 80);
        assert.equal(driver.status().canChargeW, 80 + DEFAULT_PARAMS.edgeReserveW);
        assert.equal(driver.status().canDischargeW, 2400);
        // Empty: the same for discharging.
        set(`${B}.sensor.${D}.electricLevel`, 10);
        set(`${B}.sensor.${D}.gridInputPower`, 0);
        set(`${B}.sensor.${D}.outputHomePower`, 50);
        assert.equal(driver.status().canDischargeW, 50 + DEFAULT_PARAMS.edgeReserveW);
        assert.equal(driver.status().canChargeW, 2400);
    });

    describe('silence', () => {
        /**
         * Commands a power and waits without any new value of the device.
         *
         * @param targetW commanded power (+ charge)
         * @param soc SoC [%]
         * @param measuredW last measured power (+ charge)
         * @param confirms false: the device does not even confirm the commanded limit
         * @returns true if the device still counts as reachable
         */
        const onlineAfterSilence = (targetW: number, soc: number, measuredW: number, confirms = true): boolean => {
            set(`${B}.number.${D}.socSet`, 100);
            set(`${B}.number.${D}.minSoc`, 10);
            set(`${B}.sensor.${D}.electricLevel`, soc);
            set(`${B}.select.${D}.acMode`, targetW > 0 ? 'Input mode' : 'Output mode');
            set(`${B}.sensor.${D}.gridInputPower`, Math.max(0, measuredW));
            set(`${B}.sensor.${D}.outputHomePower`, Math.max(0, -measuredW));
            clock.tick(1000);
            driver.apply(targetW, false, 100);
            // The device confirms the limit although it delivers nothing.
            clock.tick(1000);
            if (confirms) {
                set(`${B}.number.${D}.${targetW > 0 ? 'inputLimit' : 'outputLimit'}`, Math.abs(targetW));
            }
            driver.status();
            clock.tick(DEFAULT_PARAMS.deviceSilentMs + 5000);
            driver.status();
            clock.tick(DEFAULT_PARAMS.deviceSilentMs + 5000);
            return driver.status().online;
        };

        it('is normal for an idle device that is almost full or empty', () => {
            assert.equal(onlineAfterSilence(1000, 99, 0), true);
            assert.equal(onlineAfterSilence(-1000, 11, 0), true);
        });

        it('gives the full share again after a switch to the other direction', () => {
            assert.equal(onlineAfterSilence(1000, 99, 0), true);
            assert.equal(driver.status().canChargeW, DEFAULT_PARAMS.edgeReserveW);
            driver.apply(-500, false, 100);
            clock.tick(DEFAULT_PARAMS.switchMaxMs + 1000);
            driver.apply(-500, false, 100);
            set(`${B}.select.${D}.acMode`, 'Output mode');
            assert.equal(driver.status().canChargeW, 2400);
        });

        it('leaves the power to the others then, until the device delivers again', () => {
            set(`${B}.sensor.${D}.electricLevel`, 99);
            set(`${B}.sensor.${D}.outputHomePower`, 0);
            assert.equal(driver.status().canChargeW, 2400);
            assert.equal(onlineAfterSilence(1000, 99, 0), true);
            assert.equal(driver.status().canChargeW, DEFAULT_PARAMS.edgeReserveW);
            assert.equal(driver.status().canDischargeW, 2400);
            set(`${B}.sensor.${D}.gridInputPower`, 20);
            assert.equal(driver.status().canChargeW, DEFAULT_PARAMS.edgeReserveW);
            set(`${B}.sensor.${D}.gridInputPower`, 200);
            assert.equal(driver.status().canChargeW, 2400);
        });

        it('means not reachable while the last value shows power', () => {
            assert.equal(onlineAfterSilence(-1000, 11, -900), false);
        });

        it('means not reachable when the device never confirmed the command', () => {
            assert.equal(onlineAfterSilence(-1000, 11, 0, false), false);
        });

        it('means not reachable for an idle device in the middle of its range', () => {
            assert.equal(onlineAfterSilence(1000, 60, 0), false);
        });
    });

    it('takes the limits of the app as maximum power when the device description is missing', () => {
        cache.update(`mqtt.0.homeassistant.number.${D}_inputLimit.config`, null);
        cache.update(`mqtt.0.homeassistant.number.${D}_outputLimit.config`, null);
        set(`${B}.number.${D}.inverseMaxPower`, 3000);
        driver.refresh();
        assert.equal(driver.hwDischargeW, 3000);
        // charge limit unknown without the local interface: fallback
        assert.equal(driver.hwChargeW, 2400);
    });

    it('sets the discharge limit in output mode', () => {
        const r = driver.apply(-800, false, 100);
        assert.deepEqual(r, { blocked: false, appliedW: -800 });
        assert.ok(writes.some(entry => isDeepStrictEqual(entry, [`${B}.number.${D}.outputLimit.set`, '800'])));
    });

    it('spares the flash of a device without smartMode: fewer, bigger steps, stop always', () => {
        cache.update(`${B}.switch.${D}.smartMode`, null);
        driver.refresh();
        driver.apply(-800, false, 100);
        assert.deepEqual(writes, [[`${B}.number.${D}.outputLimit.set`, '800']]);
        clock.tick(5000);
        // too early, although the change is big
        assert.equal(driver.apply(-1200, false, 100).appliedW, -800);
        clock.tick(20_000);
        // late enough, but too small
        assert.equal(driver.apply(-820, false, 100).appliedW, -800);
        assert.equal(driver.apply(-1200, false, 100).appliedW, -1200);
        // stopping is never held back
        clock.tick(1000);
        assert.equal(Math.abs(driver.apply(0, false, 100).appliedW), 0);
        assert.deepEqual(writes.at(-1), [`${B}.number.${D}.outputLimit.set`, '0']);
    });

    it('sends 0 or at least the minimum output of 50 W, whichever is nearer', () => {
        // fixed target, so the write threshold does not hide the values
        assert.equal(driver.apply(-30, true, 100).appliedW, -50);
        assert.deepEqual(writes.at(-1), [`${B}.number.${D}.outputLimit.set`, '50']);
        assert.equal(Math.abs(driver.apply(-20, true, 100).appliedW), 0);
        assert.deepEqual(writes.at(-1), [`${B}.number.${D}.outputLimit.set`, '0']);
        assert.equal(driver.apply(-60, true, 100).appliedW, -60);
        // a charge demand rounded to 0 W does not touch the relay
        writes.length = 0;
        set(`${B}.sensor.${D}.outputHomePower`, 0);
        assert.equal(Math.abs(driver.apply(20, true, 100).appliedW), 0);
        assert.equal(
            writes.some(([id]) => id.endsWith('acMode.set')),
            false,
        );
    });

    it('uses the smallest powers measured by the self test per direction', () => {
        driver.setMinPower(30, 10);
        assert.equal(driver.apply(-12, true, 100).appliedW, -12);
        assert.equal(Math.abs(driver.apply(-4, true, 100).appliedW), 0);
        // back to the default for invalid values
        driver.setMinPower(NaN, 0);
        assert.equal(driver.apply(-30, true, 100).appliedW, -50);
    });

    it('skips small changes (write threshold) in free control', () => {
        driver.apply(-510, false, 100);
        assert.equal(writes.length, 0);
    });

    it('switches the relay only without load', () => {
        // wants to charge: first the discharge limit goes to 0 W, the mode stays
        let r = driver.apply(800, false, 100);
        assert.equal(r.blocked, true);
        assert.deepEqual(writes, [[`${B}.number.${D}.outputLimit.set`, '0']]);
        // the device still delivers 500 W: no switch, even after the minimum wait
        clock.tick(10_000);
        r = driver.apply(800, false, 100);
        assert.equal(
            writes.some(([id]) => id.endsWith('acMode.set')),
            false,
        );
        // the device ramped down: now the mode is switched
        set(`${B}.sensor.${D}.outputHomePower`, 0);
        clock.tick(2000);
        r = driver.apply(800, false, 100);
        assert.ok(writes.some(entry => isDeepStrictEqual(entry, [`${B}.select.${D}.acMode.set`, 'Input mode'])));
        assert.equal(r.blocked, true);
        // next cycle: the charge limit follows
        set(`${B}.select.${D}.acMode`, 'Input mode');
        clock.tick(2000);
        r = driver.apply(800, false, 100);
        assert.deepEqual(r, { blocked: false, appliedW: 800 });
    });

    it('does not switch for a small demand below the switch threshold', () => {
        const r = driver.apply(60, false, 100);
        assert.equal(Math.abs(r.appliedW), 0);
        assert.equal(
            writes.some(([id]) => id.endsWith('acMode.set')),
            false,
        );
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
        assert.deepEqual(warns, []);
        assert.deepEqual(
            writes.filter(w => w[0].endsWith('acMode.set')),
            [],
        );
        // the next real charge command switches the relay properly again
        writes = [];
        clock.tick(31_000);
        driver.apply(800, false, 100);
        clock.tick(10_000);
        driver.apply(800, false, 100);
        assert.ok(writes.some(entry => isDeepStrictEqual(entry, [`${B}.select.${D}.acMode.set`, 'Input mode'])));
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
        assert.ok(warns.length > 0);
    });

    it('treats an unreadable mode as blocked', () => {
        set(`${B}.select.${D}.acMode`, '');
        assert.deepEqual(driver.apply(-500, false, 100), { blocked: true, appliedW: 0 });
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
        assert.equal(info.model, 'solarFlow3000MixAC+');
        assert.equal(info.firmware, '2.0.65');
        assert.deepEqual(
            info.packs.map(p => p.sn),
            ['PACK1'],
        );
        assert.ok(Math.abs(info.packs[0]?.temperatureC - 13.85) <= 0.01);
        assert.equal(info.cellSpreadV, 0.01);
        assert.equal(driver.status().note, 'heating');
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
        assert.deepEqual(packsFromDiscovery(configs, 'ANACVCDLP272418'), ['BEAAVCDLA272419']);
        assert.deepEqual(packsFromDiscovery(configs, 'HOA1NPN3N210791'), ['FO4NHN4N2501441', 'FO4NHN4N2502450']);
    });
});

describe('parseRestReport', () => {
    it('reads the charge limit and smartMode', () => {
        const r = parseRestReport('{"properties":{"chargeMaxLimit":2400,"smartMode":1}}');
        assert.equal(r.chargeMaxLimitW, 2400);
        assert.equal(r.smartMode, true);
    });

    it('detects smartMode off', () => {
        assert.equal(parseRestReport('{"properties":{"chargeMaxLimit":2400,"smartMode":0}}').smartMode, false);
    });

    it('leaves missing values open', () => {
        const r = parseRestReport('{"properties":{}}');
        assert.equal(Number.isNaN(r.chargeMaxLimitW), true);
        assert.equal(r.smartMode, undefined);
    });

    it('throws on a broken answer', () => {
        assert.throws(() => parseRestReport('<html>'));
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
        assert.ok(Math.abs(e.fromGridKwh - 23.895) <= 0.001);
        assert.ok(Math.abs(e.toHomeKwh - 17.793) <= 0.001);
    });

    it('leaves missing counters open', () => {
        const e = parseLedger('{"channels":[]}');
        assert.equal(e.fromGridKwh, NaN);
        assert.equal(e.toHomeKwh, NaN);
    });

    it('reports errors only when the device lists some', () => {
        assert.equal(parseErrors('{"errorCount":0,"data":[]}'), '');
        assert.equal(parseErrors('{"errorCount":1,"data":[{"code":17}]}'), '1 ([{"code":17}])');
    });

    it('reads the uptime', () => {
        assert.equal(parseUptime('{"uptimeS":258622,"code":200}'), 258622);
        assert.equal(parseUptime('{}'), NaN);
    });

    it('throws on a broken answer', () => {
        assert.throws(() => parseLedger('<html>'));
    });
});
