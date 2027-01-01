import assert from 'node:assert/strict';
import * as sinon from 'sinon';
import type { GenericDeviceConfig } from './config';
import { BatteryController, type RuntimeSettings } from './controller';
import { GenericDriver } from './drivers/generic';
import { DEFAULT_PARAMS } from './params';
import { type ControlIo, StateCache } from './stateCache';

const GRID = 'meter.0.power';
const SOC = 'battery.0.soc';
const SET = 'battery.0.setpoint';

/**
 * Closed loop: house load, a battery that follows its setpoint after a dead time, and a grid meter that reports
 * every 3 s - like a Zendure device with a Shelly 3EM (measured: 5–6 s from command to meter).
 */
class Plant {
    public loadW = 300;
    private history: { t: number; w: number }[] = [{ t: 0, w: 0 }];
    private nextMeter = 0;

    /**
     * @param cache state cache shared with the controller
     * @param deadTimeMs time from command to meter
     */
    public constructor(
        private readonly cache: StateCache,
        private readonly deadTimeMs: number,
    ) {}

    /**
     * @param t time [ms]
     * @returns battery power the meter sees at time t (+ charge / − discharge)
     */
    private batteryAt(t: number): number {
        let w = 0;
        for (const h of this.history) {
            if (h.t <= t - this.deadTimeMs) {
                w = h.w;
            }
        }
        return w;
    }

    /**
     * @param t current time [ms]
     * @returns grid power, NaN if the meter did not report
     */
    public tick(t: number): number {
        const set = this.cache.num(SET, 0);
        if (this.history[this.history.length - 1]?.w !== set) {
            this.history.push({ t, w: set });
        }
        if (t < this.nextMeter) {
            return NaN;
        }
        this.nextMeter = t + 3000;
        const grid = Math.round(this.loadW + this.batteryAt(t));
        this.cache.update(GRID, { val: grid, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        return grid;
    }
}

describe('BatteryController (closed loop)', () => {
    let clock: sinon.SinonFakeTimers;
    let cache: StateCache;
    let controller: BatteryController;
    let plant: Plant;
    let published: Map<string, ioBroker.StateValue>;

    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
        cache = new StateCache();
        published = new Map();
        const t = Date.now();
        cache.update(SOC, { val: 50, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        cache.update(SET, { val: 0, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        cache.update(GRID, { val: 300, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        const io: ControlIo = {
            cache,
            log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
            write: (id, val) => cache.setLocal(id, val),
        };
        const cfg: GenericDeviceConfig = {
            enabled: true,
            name: 'test',
            socId: SOC,
            setpointMode: 'signed',
            setpointId: SET,
            setpointInvert: false,
            chargeId: '',
            dischargeId: '',
            powerId: '',
            powerInvert: false,
            maxChargeW: 2400,
            maxDischargeW: 2400,
            capacity: 2.88,
            capacityUnit: 'kWh',
            minSoc: 10,
            maxSoc: 100,
        };
        const settings: RuntimeSettings = { enabled: true, followOptimizer: true, switchThresholdW: 100, evccMode: 1 };
        controller = new BatteryController(
            [new GenericDriver(cfg, io, DEFAULT_PARAMS)],
            io,
            DEFAULT_PARAMS,
            { gridStateId: GRID, evccBase: '', evccBatteryIndex: 1, autoTune: true },
            settings,
            (id, val) => published.set(id, val),
        );
        plant = new Plant(cache, 5500);
        controller.start();
    });

    afterEach(() => clock.restore());

    /**
     * Runs the loop and records the grid values the meter reported.
     *
     * @param seconds duration
     * @returns reported grid values
     */
    function run(seconds: number): number[] {
        const seen: number[] = [];
        const start = Date.now();
        while (Date.now() - start < seconds * 1000) {
            clock.tick(1000);
            const g = plant.tick(Date.now());
            if (!Number.isNaN(g)) {
                seen.push(g);
                controller.onGrid(g, Date.now());
            }
            if ((Date.now() - start) % 2000 === 0) {
                controller.cycle();
            }
        }
        return seen;
    }

    it('settles the base load at about 0 W', () => {
        const seen = run(90);
        assert.ok(Math.abs(seen[seen.length - 1] ?? NaN) <= 30);
    });

    it('follows a load step of 1000 W without large overshoot', () => {
        run(90);
        plant.loadW = 1300;
        const seen = run(90);
        assert.ok(Math.abs(seen[seen.length - 1] ?? NaN) <= 30);
        // feeding into the grid after the step (overshoot) stays small
        assert.ok(Math.min(...seen) > -250);
    });

    it('charges a solar surplus', () => {
        plant.loadW = -800;
        run(90);
        assert.ok(Math.abs(cache.num(SET) - 800) <= 40);
    });

    it('measures the battery in a self test and derives KI from it', () => {
        run(60);
        controller.requestSelfTest('test');
        run(10 * 60);
        assert.match(String(published.get('devices.test.test.state')), /^finished/);
        const response = Number(published.get('devices.test.test.responseTime'));
        assert.ok(response >= 5 && response <= 9);
        const ki = Number(published.get('status.ki'));
        assert.ok(ki >= 0.06 && ki <= 0.11);
        // afterwards the normal control takes over again
        const seen = run(90);
        assert.ok(Math.abs(seen[seen.length - 1] ?? NaN) <= 30);
    });

    it('finishes a self test on a device that rounds the step to its power steps', () => {
        // Like an own-broker Zendure: 50 W steps, so a 375 W step goes out as 350 W.
        const io: ControlIo = {
            cache,
            log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
            write: (id, val) => cache.setLocal(id, val),
        };
        const stepped = new GenericDriver(
            {
                enabled: true,
                name: 'test',
                socId: SOC,
                setpointMode: 'signed',
                setpointId: SET,
                setpointInvert: false,
                chargeId: '',
                dischargeId: '',
                powerId: '',
                powerInvert: false,
                maxChargeW: 750,
                maxDischargeW: 750,
                capacity: 2.88,
                capacityUnit: 'kWh',
                minSoc: 10,
                maxSoc: 100,
            },
            io,
            DEFAULT_PARAMS,
        );
        const apply = stepped.apply.bind(stepped);
        stepped.apply = (w, ...rest) => apply(Math.trunc(w / 50) * 50, ...rest);
        controller = new BatteryController(
            [stepped],
            io,
            DEFAULT_PARAMS,
            { gridStateId: GRID, evccBase: '', evccBatteryIndex: 1, autoTune: true },
            { enabled: true, followOptimizer: true, switchThresholdW: 100, evccMode: 1 },
            (id, val) => published.set(id, val),
        );
        controller.start();
        run(60);
        controller.requestSelfTest('test');
        run(15 * 60);
        assert.match(String(published.get('devices.test.test.state')), /^finished/);
    });

    it('queues a second self test instead of dropping it', () => {
        run(60);
        controller.requestSelfTest('test');
        run(4);
        // a second click on the same battery changes nothing
        controller.requestSelfTest('test');
        assert.doesNotMatch(String(published.get('devices.test.test.state')), /^waiting/);
        controller.requestSelfTest('other');
        assert.equal(published.get('devices.other.test.state'), 'waiting: runs after the self test of test');
        // stopping a waiting test removes it from the queue
        controller.abortSelfTest('other');
        assert.equal(published.get('devices.other.test.state'), 'aborted: stopped by the user');
        run(10 * 60);
        assert.match(String(published.get('devices.test.test.state')), /^finished/);
    });

    it('publishes the capacity from the settings', () => {
        run(4);
        assert.equal(published.get('devices.test.capacity'), 2.88);
        assert.equal(published.get('evcc.capacity'), 2.88);
    });

    it('keeps the last state of charge and capacity for evcc while no battery is online', () => {
        run(4);
        assert.equal(published.get('evcc.soc'), 50);
        cache.update(SOC, null);
        run(4);
        assert.equal(published.get('info.connection'), false);
        assert.equal(published.get('evcc.soc'), 50, 'soc');
        assert.equal(published.get('evcc.capacity'), 2.88, 'capacity');
    });
});

/** One battery of the multi-battery test. */
interface TestBattery {
    name: string;
    capacity: number | string;
    soc: number;
}

describe('BatteryController (values for evcc with several batteries)', () => {
    /**
     * Runs one cycle with the given batteries and returns the published values.
     *
     * @param batteries name, capacity [kWh] ('' = not entered) and SoC of each battery
     * @returns published values
     */
    function publishWith(batteries: TestBattery[]): Map<string, ioBroker.StateValue> {
        const clock = sinon.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
        try {
            const cache = new StateCache();
            const published = new Map<string, ioBroker.StateValue>();
            const t = Date.now();
            const set = (id: string, val: number): void =>
                cache.update(id, { val, ts: t, lc: t, ack: true, from: 'test', q: 0 });
            set(GRID, 0);
            const io: ControlIo = {
                cache,
                log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
                write: (id, val) => cache.setLocal(id, val),
            };
            const drivers = batteries.map(b => {
                set(`${b.name}.soc`, b.soc);
                set(`${b.name}.set`, 0);
                const cfg: GenericDeviceConfig = {
                    enabled: true,
                    name: b.name,
                    socId: `${b.name}.soc`,
                    setpointMode: 'signed',
                    setpointId: `${b.name}.set`,
                    setpointInvert: false,
                    chargeId: '',
                    dischargeId: '',
                    powerId: '',
                    powerInvert: false,
                    maxChargeW: 1000,
                    maxDischargeW: 1000,
                    capacity: b.capacity,
                    capacityUnit: 'kWh',
                    minSoc: 10,
                    maxSoc: 100,
                };
                return new GenericDriver(cfg, io, DEFAULT_PARAMS);
            });
            const settings: RuntimeSettings = {
                enabled: true,
                followOptimizer: true,
                switchThresholdW: 100,
                evccMode: 1,
            };
            const controller = new BatteryController(
                drivers,
                io,
                DEFAULT_PARAMS,
                { gridStateId: GRID, evccBase: '', evccBatteryIndex: 1, autoTune: true },
                settings,
                (id, val) => published.set(id, val),
            );
            controller.start();
            clock.tick(2000);
            controller.cycle();
            return published;
        } finally {
            clock.restore();
        }
    }

    it('weights the state of charge with the capacity', () => {
        const p = publishWith([
            { name: 'a', capacity: 8, soc: 80 },
            { name: 'b', capacity: 4, soc: 20 },
        ]);
        assert.equal(p.get('evcc.soc'), 60);
        assert.equal(p.get('evcc.capacity'), 12);
    });

    it('counts all batteries equally while one capacity is missing', () => {
        const p = publishWith([
            { name: 'a', capacity: 8, soc: 80 },
            { name: 'b', capacity: '', soc: 20 },
        ]);
        assert.equal(p.get('evcc.soc'), 50);
    });
});

describe('BatteryController (debug lines)', () => {
    /**
     * @param enabled what the log reports for debugEnabled (undefined = not provided)
     * @returns number of debug lines handed to the log in 10 cycles
     */
    function debugLines(enabled: boolean | undefined): number {
        const clock = sinon.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
        try {
            const cache = new StateCache();
            const t = Date.now();
            cache.update(SOC, { val: 50, ts: t, lc: t, ack: true, from: 'test', q: 0 });
            cache.update(SET, { val: 0, ts: t, lc: t, ack: true, from: 'test', q: 0 });
            let lines = 0;
            const log = {
                info: (): void => undefined,
                debug: (): void => void lines++,
                warn: (): void => undefined,
                ...(enabled === undefined ? {} : { debugEnabled: () => enabled }),
            };
            const io: ControlIo = { cache, log, write: (id, val) => cache.setLocal(id, val) };
            const cfg: GenericDeviceConfig = {
                enabled: true,
                name: 'test',
                socId: SOC,
                setpointMode: 'signed',
                setpointId: SET,
                setpointInvert: false,
                chargeId: '',
                dischargeId: '',
                powerId: '',
                powerInvert: false,
                maxChargeW: 2400,
                maxDischargeW: 2400,
                capacity: 2.88,
                capacityUnit: 'kWh',
                minSoc: 10,
                maxSoc: 100,
            };
            const controller = new BatteryController(
                [new GenericDriver(cfg, io, DEFAULT_PARAMS)],
                io,
                { ...DEFAULT_PARAMS },
                { gridStateId: GRID, evccBase: '', evccBatteryIndex: 1, autoTune: false },
                { enabled: true, followOptimizer: true, switchThresholdW: 100, evccMode: 1 },
                () => undefined,
            );
            controller.start();
            for (let i = 0; i < 10; i++) {
                clock.tick(2000);
                cache.update(GRID, { val: 300 + i, ts: Date.now(), lc: Date.now(), ack: true, from: 'test', q: 0 });
                controller.cycle();
            }
            return lines;
        } finally {
            clock.restore();
        }
    }

    it('builds debug lines only when the log wants them', () => {
        assert.equal(debugLines(false), 0);
        assert.ok(debugLines(true) > 0);
        assert.ok(debugLines(undefined) > 0, 'log without debugEnabled');
    });
});

describe('BatteryController (evcc suggestion)', () => {
    it('bridges a short gap of the suggestion instead of falling back to zero feed-in', () => {
        const clock = sinon.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
        try {
            const cache = new StateCache();
            const published = new Map<string, ioBroker.StateValue>();
            const set = (id: string, val: ioBroker.StateValue): void => {
                const t = Date.now();
                cache.update(id, { val, ts: t, lc: t, ack: true, from: 'test', q: 0 });
            };
            const S = 'evcc.site.battery.devices.1.suggestion';
            set(GRID, 0);
            set(SOC, 50);
            set(SET, 0);
            set('evcc.site.grid.power', 0);
            set('evcc.site.optimizerAutomatic', 'on');
            set(`${S}.action`, 'hold');
            set(`${S}.charge`, 0);
            set(`${S}.discharge`, 0);
            const io: ControlIo = {
                cache,
                log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
                write: (id, val) => cache.setLocal(id, val),
            };
            const cfg: GenericDeviceConfig = {
                enabled: true,
                name: 'test',
                socId: SOC,
                setpointMode: 'signed',
                setpointId: SET,
                setpointInvert: false,
                chargeId: '',
                dischargeId: '',
                powerId: '',
                powerInvert: false,
                maxChargeW: 2400,
                maxDischargeW: 2400,
                capacity: 2.88,
                capacityUnit: 'kWh',
                minSoc: 10,
                maxSoc: 100,
            };
            const settings: RuntimeSettings = {
                enabled: true,
                followOptimizer: true,
                switchThresholdW: 100,
                evccMode: 1,
            };
            const controller = new BatteryController(
                [new GenericDriver(cfg, io, DEFAULT_PARAMS)],
                io,
                DEFAULT_PARAMS,
                { gridStateId: GRID, evccBase: 'evcc', evccBatteryIndex: 1, autoTune: true },
                settings,
                (id, val) => published.set(id, val),
            );
            controller.start();
            const step = (ms: number): void => {
                clock.tick(ms);
                set(GRID, 0);
                set('evcc.site.grid.power', 0);
                controller.cycle();
            };
            step(2000);
            assert.equal(published.get('status.mode'), 'hold');
            // evcc empties the suggestion for a moment (plan update)
            cache.update(`${S}.action`, null);
            step(2000);
            step(13000);
            assert.equal(published.get('status.mode'), 'hold');
            // gone for good: zero feed-in
            step(60000);
            assert.equal(published.get('status.mode'), 'normal');
        } finally {
            clock.restore();
        }
    });
});

describe('BatteryController (automatic tuning)', () => {
    /**
     * Starts a controller with one generic battery and a stored self test result.
     *
     * @param meter measured restlessness [W] and report interval [s] of the grid meter (NaN = older self test)
     * @param opts options
     * @param opts.minPowerW smallest power of the battery
     * @param opts.autoTune automatic tuning on
     * @returns the published states, the cycle times handed to the timer, dead band [W] and cycle [s] in use
     */
    function start(
        meter: [number, number],
        opts: { minPowerW?: number; autoTune?: boolean } = {},
    ): { published: Map<string, ioBroker.StateValue>; timer: number[]; deadband: number; interval: number } {
        const cache = new StateCache();
        const published = new Map<string, ioBroker.StateValue>();
        const timer: number[] = [];
        const t = Date.now();
        cache.update(SOC, { val: 50, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        const io: ControlIo = {
            cache,
            log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
            write: (id, val) => cache.setLocal(id, val),
        };
        const cfg: GenericDeviceConfig = {
            enabled: true,
            name: 'test',
            socId: SOC,
            setpointMode: 'signed',
            setpointId: SET,
            setpointInvert: false,
            chargeId: '',
            dischargeId: '',
            powerId: '',
            powerInvert: false,
            maxChargeW: 2400,
            maxDischargeW: 2400,
            capacity: 2.88,
            capacityUnit: 'kWh',
            minSoc: 10,
            maxSoc: 100,
        };
        const driver = new GenericDriver(cfg, io, DEFAULT_PARAMS);
        if (opts.minPowerW !== undefined) {
            Object.defineProperty(driver, 'minPowerW', { value: opts.minPowerW });
        }
        const controller = new BatteryController(
            [driver],
            io,
            DEFAULT_PARAMS,
            {
                gridStateId: GRID,
                evccBase: '',
                evccBatteryIndex: 1,
                autoTune: opts.autoTune ?? true,
                onIntervalChange: ms => timer.push(ms),
            },
            { enabled: true, followOptimizer: true, switchThresholdW: 100, evccMode: 1 },
            (id, val) => published.set(id, val),
        );
        controller.setSelfTestResult('test', {
            deadTimeS: 3,
            responseTimeS: 5,
            settleTimeS: 6,
            gainPct: 100,
            stepW: 400,
            minChargeW: NaN,
            minDischargeW: NaN,
            meterNoiseW: meter[0],
            meterIntervalS: meter[1],
        });
        controller.start();
        return { published, timer, deadband: controller.deadbandW, interval: controller.intervalMs / 1000 };
    }

    it('takes deadband and cycle from the grid meter', () => {
        const { published, timer, deadband, interval } = start([25, 1]);
        assert.equal(deadband, 25);
        assert.equal(interval, 1);
        assert.deepEqual(timer, [1000]);
        assert.match(String(published.get('status.tuning')), /^automatic: .*deadband 25 W.*cycle 1 s/);
    });

    it('keeps at least 15 W and half the smallest battery power, at most 50 W', () => {
        assert.equal(start([5, 2]).deadband, 15);
        assert.equal(start([5, 2], { minPowerW: 60 }).deadband, 30);
        assert.equal(start([90, 2]).deadband, 50);
    });

    it('limits the cycle to 1 to 5 s', () => {
        assert.equal(start([10, 0.3]).interval, 1);
        assert.equal(start([10, 12]).interval, 5);
    });

    it('takes KI from the meter when it reports more slowly than the battery reacts', () => {
        assert.equal(start([10, 2]).published.get('status.ki'), 0.11);
        const { published } = start([10, 10]);
        assert.equal(published.get('status.ki'), 0.07);
        assert.match(String(published.get('status.tuning')), /KI 0\.07 from the meter interval 10 s/);
    });

    it('uses the settings without any controlled battery', () => {
        const published = new Map<string, ioBroker.StateValue>();
        const io: ControlIo = {
            cache: new StateCache(),
            log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
            write: () => undefined,
        };
        const controller = new BatteryController(
            [],
            io,
            { ...DEFAULT_PARAMS },
            { gridStateId: GRID, evccBase: '', evccBatteryIndex: 1, autoTune: true },
            { enabled: true, followOptimizer: true, switchThresholdW: 100, evccMode: 1 },
            (id, val) => published.set(id, val),
        );
        controller.start();
        assert.equal(controller.deadbandW, DEFAULT_PARAMS.deadbandW);
        assert.match(String(published.get('status.tuning')), /^settings: /);
    });

    it('uses the settings without measured meter values or with automatic tuning off', () => {
        const old = start([NaN, NaN]);
        assert.equal(old.deadband, DEFAULT_PARAMS.deadbandW);
        assert.equal(old.interval, DEFAULT_PARAMS.intervalMs / 1000);
        assert.deepEqual(old.timer, []);
        const off = start([25, 1], { autoTune: false });
        assert.equal(off.deadband, DEFAULT_PARAMS.deadbandW);
        assert.match(String(off.published.get('status.tuning')), /^settings: .*switched off/);
    });
});

describe('BatteryController (stopped by control.enabled and control.externalStop)', () => {
    const [ON, OFF] = [21930, 21947];
    const ENABLE = 'marstek.0.rs485';

    /**
     * A battery with its own control (Marstek) at −500 W, then the given settings one after the other.
     *
     * @param steps changed settings, each followed by three control cycles
     * @returns per step the values written to the state that takes over / gives back the control, and the last power
     */
    function run(...steps: Partial<RuntimeSettings>[]): { enable: ioBroker.StateValue[]; power: unknown }[] {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const cache = new StateCache();
            const set = (id: string, val: number): void =>
                cache.update(id, { val, ts: Date.now(), lc: Date.now(), ack: true, from: 'test', q: 0 });
            let enable: ioBroker.StateValue[] = [];
            const io: ControlIo = {
                cache,
                log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
                write: (id, val) => {
                    cache.setLocal(id, val);
                    if (id === ENABLE) {
                        enable.push(val);
                    }
                },
            };
            const cfg: GenericDeviceConfig = {
                enabled: true,
                name: 'test',
                socId: SOC,
                setpointMode: 'signed',
                setpointId: SET,
                setpointInvert: false,
                chargeId: '',
                dischargeId: '',
                powerId: '',
                powerInvert: false,
                maxChargeW: 2400,
                maxDischargeW: 2400,
                capacity: 5,
                capacityUnit: 'kWh',
                minSoc: 10,
                maxSoc: 100,
                enableId: ENABLE,
                enableOn: ON,
                enableOff: OFF,
            };
            const settings: RuntimeSettings = {
                enabled: true,
                followOptimizer: true,
                switchThresholdW: 100,
                evccMode: 1,
            };
            const controller = new BatteryController(
                [new GenericDriver(cfg, io, DEFAULT_PARAMS)],
                io,
                DEFAULT_PARAMS,
                { gridStateId: GRID, evccBase: '', evccBatteryIndex: 1, autoTune: false },
                settings,
                () => undefined,
            );
            controller.start();
            return steps.map(step => {
                Object.assign(settings, step);
                enable = [];
                set(SET, -500);
                for (let i = 0; i < 3; i++) {
                    clock.tick(2000);
                    set(SOC, 50);
                    set(GRID, 500 + i);
                    controller.cycle();
                }
                return { enable, power: cache.get(SET)?.val };
            });
        } finally {
            clock.restore();
        }
    }

    it('gives the battery its own control back when switched off, also after an external stop', () => {
        assert.deepEqual(run({ enabled: false }), [{ enable: [OFF], power: 0 }]);
        assert.deepEqual(run({ externalStop: true }, { enabled: false }), [
            { enable: [ON], power: 0 },
            { enable: [OFF], power: 0 },
        ]);
    });

    it('takes the battery over at 0 W when switched on while the external stop is still set', () => {
        assert.deepEqual(run({ externalStop: true, enabled: false }, { enabled: true }), [
            { enable: [OFF], power: 0 },
            { enable: [ON], power: 0 },
        ]);
    });

    it('leaves a battery alone that got its own control back', () => {
        assert.deepEqual(run({ enabled: false }, { externalStop: true }, { externalStop: false }), [
            { enable: [OFF], power: 0 },
            { enable: [], power: -500 },
            { enable: [], power: -500 },
        ]);
    });
});
