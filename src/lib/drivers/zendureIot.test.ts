import assert from 'node:assert/strict';
import * as sinon from 'sinon';
import { DEFAULT_PARAMS } from '../params';
import { type ControlIo, StateCache } from '../stateCache';
import {
    iotTopics,
    reportStateId,
    roundCharge,
    roundDischarge,
    timeSyncStateId,
    translatePackField,
    translateProperty,
    ZendureIotDriver,
    zoneOffset,
} from './zendureIot';

const T = { instance: 'mqtt.3', productKey: '2Qe7C9', deviceId: 'AbCd1234' };

describe('Zendure own broker: values', () => {
    it('translates the device values into the app MQTT form', () => {
        assert.equal(translateProperty('acMode', 1), 'Input mode');
        assert.equal(translateProperty('acMode', 2), 'Output mode');
        assert.equal(translateProperty('smartMode', 1), 'ON');
        assert.equal(translateProperty('minSoc', 100), 10);
        assert.equal(translateProperty('socSet', 950), 95);
        assert.equal(translateProperty('electricLevel', 57), 57);
        assert.equal(translateProperty('packState', 2), 'discharging');
        assert.equal(translateProperty('unknownThing', 5), undefined);
    });

    it('translates the pack values into units', () => {
        assert.equal(translatePackField('maxVol', 337), 3.37);
        assert.equal(translatePackField('totalVol', 5340), 53.4);
        assert.equal(translatePackField('batcur', 65516), -2);
        assert.equal(translatePackField('batcur', 25), 2.5);
        assert.equal(translatePackField('state', 1), 'charging');
        assert.equal(translatePackField('sn', 'X'), undefined);
    });

    it('rounds the powers the way the device takes them', () => {
        assert.equal(roundCharge(0), 0);
        assert.equal(roundCharge(20), 0);
        assert.equal(roundCharge(30), 50);
        assert.equal(roundCharge(1234), 1200);
        assert.equal(roundDischarge(0), 0);
        assert.equal(roundDischarge(10), 0);
        assert.equal(roundDischarge(20), 30);
        assert.equal(roundDischarge(45), 60);
        assert.equal(roundDischarge(60), 60);
        assert.equal(roundDischarge(75), 90);
        assert.equal(roundDischarge(95), 100);
        assert.equal(roundDischarge(101), 110);
        // ace 1500: 100 W steps
        assert.equal(roundCharge(260, { chargeStepW: 100, dischargeStepW: 10, minW: 100 }), 200);
        assert.equal(roundCharge(60, { chargeStepW: 100, dischargeStepW: 10, minW: 100 }), 100);
    });

    it('writes the time zone offset', () => {
        assert.match(zoneOffset(new Date()), /^[+-]\d\d:\d\d$/);
    });

    it('reads the device from the selection', () => {
        assert.deepEqual(iotTopics('mqtt.3.2Qe7C9', 'AbCd1234'), T);
        assert.deepEqual(iotTopics('mqtt.2.Zendure', 'X'), {
            instance: 'mqtt.2',
            productKey: 'Zendure',
            deviceId: 'X',
        });
        assert.equal(iotTopics('mqtt.2.Zendure.more', 'X'), null);
    });
});

describe('ZendureIotDriver', () => {
    let clock: sinon.SinonFakeTimers;
    let cache: StateCache;
    let sent: { topic: string; body: Record<string, unknown> }[];
    let driver: ZendureIotDriver;
    let warns: string[];

    const report = (body: unknown): void => {
        const t = Date.now();
        cache.update(reportStateId(T), { val: JSON.stringify(body), ts: t, lc: t, ack: true, from: 'mqtt.3', q: 0 });
    };
    const flush = async (): Promise<void> => {
        await Promise.resolve();
    };
    const writesOf = (): Record<string, unknown>[] =>
        sent.filter(s => s.topic.endsWith('/properties/write')).map(s => s.body);

    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        cache = new StateCache();
        sent = [];
        warns = [];
        const io: ControlIo = {
            cache,
            log: {
                info: () => undefined,
                debug: () => undefined,
                warn: (...args: unknown[]) => void warns.push(args.map(String).join(' ')),
            },
            write: () => {
                throw new Error('no real state may be written');
            },
        };
        driver = new ZendureIotDriver(
            {
                enabled: true,
                name: 'sf',
                device: 'mqtt.3.2Qe7C9.AbCd1234',
                mqttBase: 'mqtt.3.2Qe7C9',
                deviceId: 'AbCd1234',
                capacity: 2.88,
                capacityUnit: 'kWh',
                ip: '',
                maxChargeW: 0,
                maxDischargeW: 0,
            },
            io,
            DEFAULT_PARAMS,
            (instance, topic, message) => {
                assert.equal(instance, 'mqtt.3');
                sent.push({ topic, body: JSON.parse(message) as Record<string, unknown> });
            },
            0,
            {
                start: (cb, ms) => setTimeout(cb, ms),
                stop: h => clearTimeout(h as ReturnType<typeof setTimeout>),
            },
        );
    });

    afterEach(() => {
        driver.dispose();
        clock.restore();
    });

    it('subscribes only the real states of the device', () => {
        assert.deepEqual(driver.stateIds(), [reportStateId(T), timeSyncStateId(T)]);
    });

    it('asks for all values and is offline until the device reports', () => {
        const s = driver.status();
        assert.equal(s.online, false);
        assert.equal(sent[0]?.topic, 'iot/2Qe7C9/AbCd1234/properties/read');
        assert.deepEqual(sent[0]?.body, { properties: ['getAll'] });
    });

    it('takes a report, starts the regular reports and takes the device back from 200 W', async () => {
        report({
            deviceId: 'AbCd1234',
            properties: {
                acMode: 2,
                electricLevel: 57,
                outputLimit: 0,
                inputLimit: 0,
                inverseMaxPower: 800,
                chargeMaxLimit: 2400,
                smartMode: 1,
                minSoc: 100,
                socSet: 1000,
                outputHomePower: 0,
                gridInputPower: 0,
            },
            packData: [{ sn: 'PACK1', socLevel: 57, maxVol: 335, minVol: 333, maxTemp: 2981 }],
        });
        const s = driver.status();
        assert.equal(s.online, true);
        assert.equal(s.soc, 57);
        assert.equal(driver.hwDischargeW, 800);
        assert.equal(driver.hwChargeW, 2400);
        assert.deepEqual(driver.reportedPacks(), ['PACK1']);
        const start = writesOf()[0];
        assert.partialDeepStrictEqual(start, { messageId: 10, deviceId: 'AbCd1234' });
        assert.deepEqual(start?.properties, { gridStandard: 0, outputLimit: 200, inverseMaxPower: 800 });
        clock.tick(600);
        await flush();
        assert.deepEqual(writesOf()[1], { properties: { outputLimit: 0, smartMode: 1 } });
    });

    it('sends one JSON per cycle with mode and power, rounded', async () => {
        report({
            properties: {
                acMode: 2,
                electricLevel: 50,
                outputLimit: 0,
                inputLimit: 0,
                smartMode: 1,
                inverseMaxPower: 2400,
                outputHomePower: 0,
                gridInputPower: 0,
            },
        });
        driver.status();
        clock.tick(600);
        await flush();
        sent = [];
        // Relay protection: switch at 0 W first, then the power.
        const props = (): Record<string, number>[] => writesOf().map(w => w.properties as Record<string, number>);
        for (let i = 0; i < 12 && !props().some(p => p.inputLimit === 1200); i++) {
            driver.apply(1234, false, 100);
            await flush();
            clock.tick(2000);
            const acMode = props().some(p => p.acMode === 1) ? 1 : 2;
            report({ properties: { electricLevel: 50, acMode } });
            driver.status();
        }
        const switchIndex = props().findIndex(p => p.acMode === 1);
        const powerIndex = props().findIndex(p => p.inputLimit === 1200);
        assert.ok(switchIndex >= 0);
        assert.partialDeepStrictEqual(props()[switchIndex], { outputLimit: 0 });
        assert.ok(powerIndex > switchIndex);
        // nothing but the known commands goes to the device
        props().forEach(p =>
            assert.ok(Object.keys(p).every(x => ['acMode', 'inputLimit', 'outputLimit', 'smartMode'].includes(x))),
        );
    });

    it('sends a target the device rounds only once (compares in the device steps)', async () => {
        report({
            properties: {
                acMode: 1,
                electricLevel: 50,
                outputLimit: 0,
                inputLimit: 0,
                smartMode: 1,
                inverseMaxPower: 2400,
                chargeMaxLimit: 2400,
                outputHomePower: 0,
                gridInputPower: 0,
            },
        });
        driver.status();
        clock.tick(600);
        await flush();
        sent = [];
        // 145 W charge -> 100 W (50 W steps): without the same rounding the gap of 45 W is resent every cycle.
        for (let i = 0; i < 5; i++) {
            driver.checkFeedback();
            driver.status();
            assert.equal(driver.apply(145, false, 100).appliedW, 100);
            await flush();
            clock.tick(2000);
        }
        assert.deepEqual(writesOf(), [{ properties: { inputLimit: 100 } }]);
    });

    it('answers a time request', () => {
        report({ properties: { electricLevel: 50 } });
        driver.status();
        sent = [];
        clock.tick(1000);
        const t = Date.now();
        cache.update(timeSyncStateId(T), { val: '{"messageId":3}', ts: t, lc: t, ack: true, from: 'mqtt.3', q: 0 });
        driver.status();
        const reply = sent.find(s => s.topic === 'iot/2Qe7C9/AbCd1234/time-sync/reply');
        assert.partialDeepStrictEqual(reply?.body, { messageId: 10, timestamp: Math.floor(t / 1000) });
        assert.match(String(reply?.body.zoneOffset), /^[+-]\d\d:\d\d$/);
    });

    it('warns once when the device reports but never answers the requests', () => {
        for (let i = 0; i < 25; i++) {
            report({ properties: { electricLevel: 53 } });
            driver.status();
            clock.tick(5_000);
        }
        const hits = warns.filter(w => w.includes('does not answer'));
        assert.equal(hits.length, 1);
        assert.ok(hits[0].includes('iot/2Qe7C9/AbCd1234/properties/read'));
    });

    it('does not warn when the device answers', () => {
        for (let i = 0; i < 25; i++) {
            report({ properties: { electricLevel: 53, ...(i === 2 ? { acMode: 2, outputLimit: 0 } : {}) } });
            driver.status();
            clock.tick(5_000);
        }
        assert.equal(warns.filter(w => w.includes('does not answer')).length, 0);
    });

    it('takes every message of the getAll answer, not only the last one', () => {
        // The device answers getAll with several messages on the same topic within milliseconds.
        let seen: ReadonlyMap<string, unknown> | undefined;
        driver.onProperties(p => (seen = p));
        report({ properties: { packNum: 1 }, packData: [{ sn: 'PACK1' }] });
        report({ properties: { acMode: 2, outputLimit: 0, inputLimit: 0, electricLevel: 53, smartMode: 1 } });
        report({ properties: {}, packData: [{ sn: 'PACK1', totalVol: 4940 }] });
        const s = driver.status();
        assert.equal(s.online, true);
        assert.equal(seen?.get('acMode'), 2);
        assert.equal(seen?.get('outputLimit'), 0);
        assert.deepEqual(driver.reportedPacks(), ['PACK1']);
        assert.equal(warns.filter(w => w.includes('does not answer')).length, 0);
    });

    it('counts a device without reports for 2 minutes as offline', () => {
        report({ properties: { acMode: 2, electricLevel: 50, smartMode: 1 } });
        assert.equal(driver.status().online, true);
        clock.tick(130_000);
        assert.equal(driver.status().online, false);
    });

    it('passes all properties on and sends values set by hand, rounded', () => {
        let seen: ReadonlyMap<string, unknown> | undefined;
        driver.onProperties(p => (seen = p));
        report({ properties: { electricLevel: 50, lampSwitch: 1, newFirmwareValue: 7 } });
        driver.status();
        assert.equal(seen?.get('lampSwitch'), 1);
        assert.equal(seen?.get('newFirmwareValue'), 7);
        sent = [];
        driver.writeProperties({ lampSwitch: 0 });
        driver.manualPower(-1234);
        driver.manualPower(101);
        driver.manualPower(0);
        assert.deepEqual(writesOf(), [
            { properties: { lampSwitch: 0 } },
            { properties: { acMode: 1, outputLimit: 0, inputLimit: 1200 } },
            { properties: { acMode: 2, inputLimit: 0, outputLimit: 110 } },
            { properties: { inputLimit: 0, outputLimit: 0 } },
        ]);
    });
});
