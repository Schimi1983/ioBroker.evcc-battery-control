import { expect } from 'chai';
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
        expect(translateProperty('acMode', 1)).to.equal('Input mode');
        expect(translateProperty('acMode', 2)).to.equal('Output mode');
        expect(translateProperty('smartMode', 1)).to.equal('ON');
        expect(translateProperty('minSoc', 100)).to.equal(10);
        expect(translateProperty('socSet', 950)).to.equal(95);
        expect(translateProperty('electricLevel', 57)).to.equal(57);
        expect(translateProperty('packState', 2)).to.equal('discharging');
        expect(translateProperty('unknownThing', 5)).to.equal(undefined);
    });

    it('translates the pack values into units', () => {
        expect(translatePackField('maxVol', 337)).to.equal(3.37);
        expect(translatePackField('totalVol', 5340)).to.equal(53.4);
        expect(translatePackField('batcur', 65516)).to.equal(-2);
        expect(translatePackField('batcur', 25)).to.equal(2.5);
        expect(translatePackField('state', 1)).to.equal('charging');
        expect(translatePackField('sn', 'X')).to.equal(undefined);
    });

    it('rounds the powers the way the device takes them', () => {
        expect(roundCharge(0)).to.equal(0);
        expect(roundCharge(20)).to.equal(0);
        expect(roundCharge(30)).to.equal(50);
        expect(roundCharge(1234)).to.equal(1200);
        expect(roundDischarge(0)).to.equal(0);
        expect(roundDischarge(10)).to.equal(0);
        expect(roundDischarge(20)).to.equal(30);
        expect(roundDischarge(45)).to.equal(60);
        expect(roundDischarge(60)).to.equal(60);
        expect(roundDischarge(75)).to.equal(90);
        expect(roundDischarge(95)).to.equal(100);
        expect(roundDischarge(101)).to.equal(110);
        // ace 1500: 100 W steps
        expect(roundCharge(260, { chargeStepW: 100, dischargeStepW: 10, minW: 100 })).to.equal(200);
        expect(roundCharge(60, { chargeStepW: 100, dischargeStepW: 10, minW: 100 })).to.equal(100);
    });

    it('writes the time zone offset', () => {
        expect(zoneOffset(new Date())).to.match(/^[+-]\d\d:\d\d$/);
    });

    it('reads the device from the selection', () => {
        expect(iotTopics('mqtt.3.2Qe7C9', 'AbCd1234')).to.deep.equal(T);
        expect(iotTopics('mqtt.2.Zendure', 'X')).to.deep.equal({
            instance: 'mqtt.2',
            productKey: 'Zendure',
            deviceId: 'X',
        });
        expect(iotTopics('mqtt.2.Zendure.more', 'X')).to.equal(null);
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
                expect(instance).to.equal('mqtt.3');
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
        expect(driver.stateIds()).to.deep.equal([reportStateId(T), timeSyncStateId(T)]);
    });

    it('asks for all values and is offline until the device reports', () => {
        const s = driver.status();
        expect(s.online).to.equal(false);
        expect(sent[0]?.topic).to.equal('iot/2Qe7C9/AbCd1234/properties/read');
        expect(sent[0]?.body).to.deep.equal({ properties: ['getAll'] });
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
        expect(s.online).to.equal(true);
        expect(s.soc).to.equal(57);
        expect(driver.hwDischargeW).to.equal(800);
        expect(driver.hwChargeW).to.equal(2400);
        expect(driver.reportedPacks()).to.deep.equal(['PACK1']);
        const start = writesOf()[0];
        expect(start).to.include({ messageId: 10, deviceId: 'AbCd1234' });
        expect(start?.properties).to.deep.equal({ gridStandard: 0, outputLimit: 200, inverseMaxPower: 800 });
        clock.tick(600);
        await flush();
        expect(writesOf()[1]).to.deep.equal({ properties: { outputLimit: 0, smartMode: 1 } });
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
        expect(switchIndex).to.be.at.least(0);
        expect(props()[switchIndex]).to.deep.include({ outputLimit: 0 });
        expect(powerIndex).to.be.greaterThan(switchIndex);
        // nothing but the known commands goes to the device
        props().forEach(p =>
            expect(Object.keys(p)).to.satisfy((k: string[]) =>
                k.every(x => ['acMode', 'inputLimit', 'outputLimit', 'smartMode'].includes(x)),
            ),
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
            expect(driver.apply(145, false, 100).appliedW).to.equal(100);
            await flush();
            clock.tick(2000);
        }
        expect(writesOf()).to.deep.equal([{ properties: { inputLimit: 100 } }]);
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
        expect(reply?.body).to.include({ messageId: 10, timestamp: Math.floor(t / 1000) });
        expect(String(reply?.body.zoneOffset)).to.match(/^[+-]\d\d:\d\d$/);
    });

    it('warns once when the device reports but never answers the requests', () => {
        for (let i = 0; i < 25; i++) {
            report({ properties: { electricLevel: 53 } });
            driver.status();
            clock.tick(5_000);
        }
        const hits = warns.filter(w => w.includes('does not answer'));
        expect(hits).to.have.length(1);
        expect(hits[0]).to.include('iot/2Qe7C9/AbCd1234/properties/read');
    });

    it('does not warn when the device answers', () => {
        for (let i = 0; i < 25; i++) {
            report({ properties: { electricLevel: 53, ...(i === 2 ? { acMode: 2, outputLimit: 0 } : {}) } });
            driver.status();
            clock.tick(5_000);
        }
        expect(warns.filter(w => w.includes('does not answer'))).to.have.length(0);
    });

    it('takes every message of the getAll answer, not only the last one', () => {
        // The device answers getAll with several messages on the same topic within milliseconds.
        let seen: ReadonlyMap<string, unknown> | undefined;
        driver.onProperties(p => (seen = p));
        report({ properties: { packNum: 1 }, packData: [{ sn: 'PACK1' }] });
        report({ properties: { acMode: 2, outputLimit: 0, inputLimit: 0, electricLevel: 53, smartMode: 1 } });
        report({ properties: {}, packData: [{ sn: 'PACK1', totalVol: 4940 }] });
        const s = driver.status();
        expect(s.online).to.equal(true);
        expect(seen?.get('acMode')).to.equal(2);
        expect(seen?.get('outputLimit')).to.equal(0);
        expect(driver.reportedPacks()).to.deep.equal(['PACK1']);
        expect(warns.filter(w => w.includes('does not answer'))).to.have.length(0);
    });

    it('counts a device without reports for 2 minutes as offline', () => {
        report({ properties: { acMode: 2, electricLevel: 50, smartMode: 1 } });
        expect(driver.status().online).to.equal(true);
        clock.tick(130_000);
        expect(driver.status().online).to.equal(false);
    });

    it('passes all properties on and sends values set by hand, rounded', () => {
        let seen: ReadonlyMap<string, unknown> | undefined;
        driver.onProperties(p => (seen = p));
        report({ properties: { electricLevel: 50, lampSwitch: 1, newFirmwareValue: 7 } });
        driver.status();
        expect(seen?.get('lampSwitch')).to.equal(1);
        expect(seen?.get('newFirmwareValue')).to.equal(7);
        sent = [];
        driver.writeProperties({ lampSwitch: 0 });
        driver.manualPower(-1234);
        driver.manualPower(101);
        driver.manualPower(0);
        expect(writesOf()).to.deep.equal([
            { properties: { lampSwitch: 0 } },
            { properties: { acMode: 1, outputLimit: 0, inputLimit: 1200 } },
            { properties: { acMode: 2, inputLimit: 0, outputLimit: 110 } },
            { properties: { inputLimit: 0, outputLimit: 0 } },
        ]);
    });
});
