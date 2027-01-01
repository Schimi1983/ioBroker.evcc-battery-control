/**
 * Closed-loop scenarios with simulated devices: every driver type alone and in combinations, with and without
 * evcc. Checks the rules that must never break (relay only without load, split setpoints never both active,
 * limits and SoC edges, evcc modes) and that the grid settles near 0 W.
 */
import assert from 'node:assert/strict';
import * as sinon from 'sinon';
import type { GenericDeviceConfig } from './config';
import { BatteryController, type RuntimeSettings } from './controller';
import type { BatteryDriver } from './drivers/driver';
import { GenericDriver } from './drivers/generic';
import { ZendureMqttDriver } from './drivers/zendureMqtt';
import { Coordinator, ObservedBattery, type ObservedConfig } from './observed';
import { DEFAULT_PARAMS } from './params';
import { kiForResponseTime } from './selfTest';
import { type ControlIo, StateCache } from './stateCache';

const GRID = 'meter.0.power';
const EVCC = 'mqtt.0.evcc';

/** A simulated battery: follows its command after a dead time with a ramp, integrates the SoC. */
abstract class SimDevice {
    public actualW = 0;
    public soc: number;
    public violations: string[] = [];
    /** Highest power commanded [W] (for the limit check). */
    public maxCommandW = 0;
    protected history: { t: number; w: number }[] = [];
    /** SoC at which the device itself stops discharging (Zendure: its minSoc; others: almost empty). */
    protected bmsMinSoc = 5;

    /**
     * @param cache state cache
     * @param name device name
     * @param soc start SoC [%]
     * @param capacityWh capacity [Wh]
     * @param deadMs dead time [ms]
     * @param rampWps ramp [W/s]
     */
    public constructor(
        protected readonly cache: StateCache,
        public readonly name: string,
        soc: number,
        protected readonly capacityWh: number,
        protected readonly deadMs: number,
        protected readonly rampWps: number,
    ) {
        this.soc = soc;
    }

    /** @returns the power the device is told to run at right now (+ charge) */
    protected abstract commandW(t: number): number;

    /**
     * Writes the measurements of the device into the cache.
     *
     * @param t time [ms]
     */
    protected abstract report(t: number): void;

    /**
     * @param id state id
     * @param val value
     * @param t time [ms]
     */
    protected set(id: string, val: ioBroker.StateValue, t: number): void {
        this.cache.update(id, { val, ts: t, lc: t, ack: true, from: 'sim', q: 0 });
    }

    /**
     * Advances the device by one second.
     *
     * @param t time [ms]
     */
    public tick(t: number): void {
        const cmd = this.commandW(t);
        this.maxCommandW = Math.max(this.maxCommandW, Math.abs(cmd));
        if (this.history.at(-1)?.w !== cmd) {
            this.history.push({ t, w: cmd });
        }
        let target = 0;
        for (const h of this.history) {
            if (h.t <= t - this.deadMs) {
                target = h.w;
            }
        }
        // The BMS stops at empty/full.
        if ((target < 0 && this.soc <= this.bmsMinSoc) || (target > 0 && this.soc >= 100)) {
            target = 0;
        }
        const step = Math.max(-this.rampWps, Math.min(this.rampWps, target - this.actualW));
        this.actualW += step;
        this.soc = Math.max(0, Math.min(100, this.soc + (this.actualW / 3600 / this.capacityWh) * 100));
        this.report(t);
    }
}

/** Zendure with local MQTT: acMode relay, inputLimit / outputLimit. */
class SimZendure extends SimDevice {
    private readonly b = 'mqtt.0.Zendure';
    private mode = 'Output mode';
    public readonly d: string;
    /** Measurement noise added to gridInputPower [W] (field: a full device reports 0-40 W while idle). */
    public noiseW: () => number = () => 0;

    /**
     * @param cache state cache
     * @param name device name
     * @param soc start SoC [%]
     */
    public constructor(cache: StateCache, name: string, soc: number) {
        super(cache, name, soc, 2880, 3000, 150);
        this.d = `SN${name}`;
        this.bmsMinSoc = 10;
        const t = Date.now();
        const s = (k: string, v: ioBroker.StateValue): void => this.set(`${this.b}.${k}`, v, t);
        s(`select.${this.d}.acMode`, this.mode);
        s(`select.${this.d}.acMode.set`, this.mode);
        s(`number.${this.d}.outputLimit.set`, 0);
        s(`number.${this.d}.inputLimit.set`, 0);
        s(`number.${this.d}.outputLimit`, 0);
        s(`number.${this.d}.inputLimit`, 0);
        s(`number.${this.d}.minSoc`, 10);
        s(`number.${this.d}.socSet`, 100);
        s(`switch.${this.d}.smartMode`, 'ON');
        this.set(`mqtt.0.homeassistant.number.${this.d}_inputLimit.config`, JSON.stringify({ max: 2400 }), t);
        this.set(`mqtt.0.homeassistant.number.${this.d}_outputLimit.config`, JSON.stringify({ max: 2400 }), t);
        this.report(t);
    }

    /**
     * @param io state access
     * @param priority priority
     * @returns the driver for this device
     */
    public driver(io: ControlIo, priority = 2): BatteryDriver {
        return new ZendureMqttDriver(
            {
                enabled: true,
                name: this.name,
                device: `${this.b}.${this.d}`,
                mqttBase: this.b,
                deviceId: this.d,
                capacity: 2.88,
                capacityUnit: 'kWh',
                ip: '',
                maxChargeW: 0,
                maxDischargeW: 0,
                priority,
            },
            io,
            DEFAULT_PARAMS,
        );
    }

    /** @inheritdoc */
    protected commandW(t: number): number {
        const wanted = this.cache.text(`${this.b}.select.${this.d}.acMode.set`);
        if (wanted && wanted !== this.mode) {
            if (Math.abs(this.actualW) > 100) {
                this.violations.push(`relay switched under load (${Math.round(this.actualW)} W) at ${t}`);
            }
            this.mode = wanted;
            this.set(`${this.b}.select.${this.d}.acMode`, wanted, t);
        }
        const input = this.cache.num(`${this.b}.number.${this.d}.inputLimit.set`, 0);
        const output = this.cache.num(`${this.b}.number.${this.d}.outputLimit.set`, 0);
        return this.mode === 'Input mode' ? input : -output;
    }

    /** @inheritdoc */
    protected report(t: number): void {
        const s = (k: string, v: ioBroker.StateValue): void => this.set(`${this.b}.${k}`, v, t);
        s(`sensor.${this.d}.electricLevel`, Math.round(this.soc));
        s(`sensor.${this.d}.outputHomePower`, Math.round(Math.max(0, -this.actualW)));
        s(`sensor.${this.d}.gridInputPower`, Math.round(Math.max(0, this.actualW)) + this.noiseW());
        s(`number.${this.d}.inputLimit`, this.cache.num(`${this.b}.number.${this.d}.inputLimit.set`, 0));
        s(`number.${this.d}.outputLimit`, this.cache.num(`${this.b}.number.${this.d}.outputLimit.set`, 0));
    }
}

/** Any battery with own data points: signed or split setpoint, watts or percent, optional relay. */
class SimGeneric extends SimDevice {
    public readonly cfg: GenericDeviceConfig;
    private lastCmdSign = 0;

    /**
     * @param cache state cache
     * @param name device name
     * @param soc start SoC [%]
     * @param extra settings that differ
     * @param relay true: changing direction under load counts as violation
     * @param deadMs dead time [ms]
     */
    public constructor(
        cache: StateCache,
        name: string,
        soc: number,
        extra: Partial<GenericDeviceConfig>,
        private readonly relay = false,
        deadMs = 2000,
    ) {
        super(cache, name, soc, 5000, deadMs, 1000);
        this.cfg = {
            enabled: true,
            name,
            socId: `${name}.soc`,
            setpointMode: 'signed',
            setpointId: `${name}.set`,
            setpointInvert: false,
            chargeId: `${name}.charge`,
            dischargeId: `${name}.discharge`,
            powerId: `${name}.power`,
            powerInvert: false,
            maxChargeW: 2000,
            maxDischargeW: 2000,
            capacity: 5,
            capacityUnit: 'kWh',
            minSoc: 10,
            maxSoc: 95,
            ...extra,
        };
        const t = Date.now();
        for (const id of [this.cfg.setpointId, this.cfg.chargeId, this.cfg.dischargeId]) {
            this.set(id, 0, t);
        }
        this.report(t);
    }

    /**
     * @param io state access
     * @returns the driver for this device
     */
    public driver(io: ControlIo): BatteryDriver {
        return new GenericDriver(this.cfg, io, DEFAULT_PARAMS);
    }

    /**
     * @param v setpoint value
     * @returns watts
     */
    private fromDevice(v: number): number {
        return this.cfg.setpointUnit === 'percent' ? (v / 100) * (this.cfg.setpointRefW ?? 0) : v;
    }

    /** @inheritdoc */
    protected commandW(t: number): number {
        let w: number;
        if (this.cfg.setpointMode === 'split') {
            const c = this.fromDevice(this.cache.num(this.cfg.chargeId, 0));
            const d = this.fromDevice(this.cache.num(this.cfg.dischargeId, 0));
            if (c > 0 && d > 0) {
                this.violations.push(`charge and discharge setpoints both active (${c}/${d} W) at ${t}`);
            }
            w = c - d;
        } else {
            const v = this.fromDevice(this.cache.num(this.cfg.setpointId, 0));
            w = this.cfg.setpointInvert ? -v : v;
        }
        const sign = Math.sign(w);
        if (
            this.relay &&
            sign !== 0 &&
            this.lastCmdSign !== 0 &&
            sign !== this.lastCmdSign &&
            Math.abs(this.actualW) > 60
        ) {
            this.violations.push(`direction changed under load (${Math.round(this.actualW)} W) at ${t}`);
        }
        if (sign !== 0) {
            this.lastCmdSign = sign;
        }
        return w;
    }

    /** @inheritdoc */
    protected report(t: number): void {
        this.set(this.cfg.socId, Math.round(this.soc), t);
        this.set(this.cfg.powerId, Math.round(this.cfg.powerInvert ? -this.actualW : this.actualW), t);
        // A polling adapter confirms written setpoints (ack).
        for (const id of [this.cfg.setpointId, this.cfg.chargeId, this.cfg.dischargeId]) {
            const e = this.cache.get(id);
            if (e && !e.ack) {
                this.set(id, e.val, t);
            }
        }
    }
}

/**
 * A house battery on a hybrid inverter (e.g. Fronius GEN24 + BYD): regulates itself to 0 W at its own meter, fast,
 * and is only read by the adapter.
 */
class SimHybrid extends SimDevice {
    public readonly cfg: ObservedConfig;
    /** False: the delivering adapter reports a lost connection. */
    public connected = true;

    /**
     * @param cache state cache
     * @param soc start SoC [%]
     * @param gridW grid power right now (own meter of the inverter)
     */
    public constructor(
        cache: StateCache,
        soc: number,
        private readonly gridW: () => number,
    ) {
        super(cache, 'byd', soc, 10000, 1000, 3000);
        this.bmsMinSoc = 7;
        this.cfg = {
            name: 'byd',
            socId: 'modbus.0.byd.soc',
            powerMode: 'signed',
            powerId: 'modbus.0.byd.power',
            powerInvert: false,
            powerChargeId: '',
            powerDischargeId: '',
            chargeFromSoc: 95,
            dischargeAtSoc: 10,
            hysteresis: 3,
            connectionId: 'modbus.0.info.connection',
        };
        this.report(Date.now());
    }

    /** @inheritdoc */
    protected commandW(): number {
        return Math.max(-5000, Math.min(5000, this.actualW - this.gridW()));
    }

    /** @inheritdoc */
    protected report(t: number): void {
        this.set(this.cfg.socId, Math.round(this.soc), t);
        this.set(this.cfg.powerId, Math.round(this.actualW), t);
        this.set(this.cfg.connectionId, this.connected, t);
    }
}

/** Simulation of house, devices, grid meter and optionally evcc. */
class Site {
    public loadW = 300;
    public readonly cache = new StateCache();
    public readonly devices: SimDevice[] = [];
    public controller!: BatteryController;
    public readonly settings: RuntimeSettings = {
        enabled: true,
        followOptimizer: true,
        switchThresholdW: 100,
        evccMode: 1,
    };
    public readonly published = new Map<string, ioBroker.StateValue>();
    public readonly warnings: string[] = [];
    public readonly io: ControlIo;
    public evcc = false;
    /** The grid meter sends a value every so many seconds (even number), 0 = it stopped. */
    public meterS = 2;

    /** Shared state access of the simulation. */
    public constructor() {
        this.io = {
            cache: this.cache,
            log: { info: () => undefined, debug: () => undefined, warn: (_k, m) => m && this.warnings.push(m) },
            write: (id, val) => this.cache.setLocal(id, val),
        };
    }

    /** @returns grid power right now [W] */
    public gridW(): number {
        return Math.round(this.loadW + this.devices.reduce((s, d) => s + d.actualW, 0));
    }

    /**
     * @param drivers drivers of the batteries
     * @param evcc with evcc
     * @param params tuning
     * @param coordinator batteries that regulate themselves
     */
    public start(
        drivers: BatteryDriver[],
        evcc: boolean,
        params = DEFAULT_PARAMS,
        coordinator = new Coordinator([]),
    ): void {
        this.evcc = evcc;
        const t = Date.now();
        this.cache.update(GRID, { val: this.gridW(), ts: t, lc: t, ack: true, from: 'sim', q: 0 });
        if (evcc) {
            this.cache.update(`${EVCC}.site.grid.power`, {
                val: this.gridW(),
                ts: t,
                lc: t,
                ack: true,
                from: 'sim',
                q: 0,
            });
            this.cache.update(`${EVCC}.site.optimizerAutomatic`, {
                val: 'off',
                ts: t,
                lc: t,
                ack: true,
                from: 'sim',
                q: 0,
            });
        }
        this.controller = new BatteryController(
            drivers,
            this.io,
            params,
            { gridStateId: GRID, evccBase: evcc ? EVCC : '', evccBatteryIndex: 1, autoTune: false },
            this.settings,
            (id, val) => this.published.set(id, val),
            coordinator,
        );
        this.controller.start();
    }

    /**
     * @param clock fake clock
     * @param seconds duration
     * @returns grid power of every second
     */
    public run(clock: sinon.SinonFakeTimers, seconds: number): number[] {
        const seen: number[] = [];
        for (let s = 0; s < seconds; s++) {
            clock.tick(1000);
            const t = Date.now();
            this.devices.forEach(d => d.tick(t));
            const g = this.gridW();
            seen.push(g);
            if (this.meterS > 0 && s % this.meterS === 0) {
                this.cache.update(GRID, { val: g, ts: t, lc: t, ack: true, from: 'sim', q: 0 });
                this.controller.onGrid(g, t);
                if (this.evcc) {
                    this.cache.update(`${EVCC}.site.grid.power`, {
                        val: g,
                        ts: t,
                        lc: t,
                        ack: true,
                        from: 'sim',
                        q: 0,
                    });
                }
            }
            if (s % 2 === 1) {
                this.controller.cycle();
            }
        }
        return seen;
    }

    /** @returns all rule violations of the devices */
    public violations(): string[] {
        return this.devices.flatMap(d => d.violations.map(v => `${d.name}: ${v}`));
    }
}

/**
 * @param values grid values
 * @returns mean absolute value
 */
const meanAbs = (values: number[]): number => values.reduce((s, v) => s + Math.abs(v), 0) / values.length;

/** Creates the simulated devices of a combination and returns their drivers. */
type Builder = (site: Site) => BatteryDriver[];

const COMBOS: Record<string, Builder> = {
    'Zendure alone': s => {
        const z = new SimZendure(s.cache, 'z', 50);
        s.devices.push(z);
        return [z.driver(s.io)];
    },
    'own data points, signed': s => {
        const g = new SimGeneric(s.cache, 'g', 50, {});
        s.devices.push(g);
        return [g.driver(s.io)];
    },
    'own data points, signed and inverted, no measurement': s => {
        const g = new SimGeneric(s.cache, 'g', 50, { setpointInvert: true, powerId: '' });
        s.devices.push(g);
        return [g.driver(s.io)];
    },
    'own data points, split in percent (Fronius-like)': s => {
        const g = new SimGeneric(s.cache, 'f', 50, {
            setpointMode: 'split',
            setpointUnit: 'percent',
            setpointRefW: 5000,
            rewriteSec: 30,
        });
        s.devices.push(g);
        return [g.driver(s.io)];
    },
    'smallest charge power and steps (EcoFlow-like)': s => {
        const g = new SimGeneric(s.cache, 'e', 50, {
            setpointMode: 'split',
            limits: { 'e.charge': { min: 200, max: 2900, step: 100 } },
        });
        s.devices.push(g);
        return [g.driver(s.io)];
    },
    'relay device with safe switch (zendure-solarflow-like)': s => {
        const g = new SimGeneric(s.cache, 'r', 50, { setpointInvert: true, safeSwitch: true }, true, 3000);
        s.devices.push(g);
        return [g.driver(s.io)];
    },
    'Zendure + own data points': s => {
        const z = new SimZendure(s.cache, 'z', 60);
        const g = new SimGeneric(s.cache, 'g', 40, {});
        s.devices.push(z, g);
        return [z.driver(s.io), g.driver(s.io)];
    },
    'Zendure + split, priority split first': s => {
        const z = new SimZendure(s.cache, 'z', 50);
        const g = new SimGeneric(s.cache, 'f', 50, { setpointMode: 'split', priority: 1 });
        s.devices.push(z, g);
        return [z.driver(s.io, 3), g.driver(s.io)];
    },
    'two Zendure + relay device': s => {
        const a = new SimZendure(s.cache, 'a', 30);
        const b = new SimZendure(s.cache, 'b', 70);
        const r = new SimGeneric(s.cache, 'r', 50, { safeSwitch: true }, true, 3000);
        s.devices.push(a, b, r);
        return [a.driver(s.io), b.driver(s.io), r.driver(s.io)];
    },
};

describe('Scenarios (closed loop, all driver types)', () => {
    let clock: sinon.SinonFakeTimers;
    beforeEach(() => (clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] })));
    afterEach(() => clock.restore());

    for (const [name, build] of Object.entries(COMBOS)) {
        for (const evcc of [false, true]) {
            describe(`${name}${evcc ? ', with evcc' : ', without evcc'}`, () => {
                let site: Site;
                beforeEach(() => {
                    site = new Site();
                    site.start(build(site), evcc);
                });

                it('settles load, load steps and solar surplus near 0 W without breaking a rule', () => {
                    site.run(clock, 120);
                    assert.ok(meanAbs(site.run(clock, 30)) < 60, 'base load');
                    site.loadW = 1500;
                    site.run(clock, 120);
                    assert.ok(meanAbs(site.run(clock, 30)) < 60, 'load step');
                    site.loadW = -1200;
                    site.run(clock, 180);
                    assert.ok(meanAbs(site.run(clock, 30)) < 60, 'solar surplus');
                    site.loadW = 400;
                    site.run(clock, 180);
                    assert.ok(meanAbs(site.run(clock, 30)) < 60, 'back to consumption');
                    assert.deepEqual(site.violations(), []);
                });

                it('does not flap around 0 W (small changes of direction)', () => {
                    for (let i = 0; i < 20; i++) {
                        site.loadW = i % 2 ? 60 : -60;
                        site.run(clock, 15);
                    }
                    assert.deepEqual(site.violations(), []);
                });

                it('stops discharging at the minimum state of charge', () => {
                    site.devices.forEach(d => (d.soc = 11));
                    site.loadW = 1500;
                    site.run(clock, 900);
                    for (const d of site.devices) {
                        assert.ok(d.soc >= 8, d.name);
                    }
                    assert.deepEqual(site.violations(), []);
                });

                if (evcc) {
                    it('follows the evcc modes: hold, grid charge, holdcharge, normal', () => {
                        site.run(clock, 60);
                        site.settings.evccMode = 2; // holddischarge
                        site.loadW = 1000;
                        site.run(clock, 120);
                        assert.equal(
                            site.devices.every(d => d.actualW >= -20),
                            true,
                            'hold: no discharging',
                        );
                        site.settings.evccMode = 3; // charge from the grid
                        site.run(clock, 180);
                        assert.ok(site.devices.reduce((s, d) => s + d.actualW, 0) > 500, 'grid charging');
                        site.settings.evccMode = 4; // holdcharge
                        site.loadW = -800;
                        site.run(clock, 180);
                        assert.equal(
                            site.devices.every(d => d.actualW <= 20),
                            true,
                            'holdcharge: no charging',
                        );
                        site.settings.evccMode = 1;
                        site.loadW = 500;
                        site.run(clock, 180);
                        assert.ok(meanAbs(site.run(clock, 30)) < 60, 'normal again');
                        assert.deepEqual(site.violations(), []);
                    });
                }
            });
        }
    }
});

/** Stops discharging at its own limit above the Min. of the settings and reports values only when they change. */
class SimOwnLimit extends SimGeneric {
    protected override bmsMinSoc = 20;

    /** @inheritdoc */
    protected override set(id: string, val: ioBroker.StateValue, t: number): void {
        const e = this.cache.get(id);
        if (e?.val !== val || !e.ack) {
            super.set(id, val, t);
        }
    }
}

describe('Scenarios (battery with its own discharge limit)', () => {
    let clock: sinon.SinonFakeTimers;
    let site: Site;
    /**
     * Runs with a load that changes by 5 W every stepS seconds (a real meter never stands still for long).
     *
     * @param loadW base load [W]
     * @param seconds duration
     * @param stepS time between two changes [s]
     */
    const run = (loadW: number, seconds: number, stepS: number): number[] => {
        const seen: number[] = [];
        for (let i = 0; i < seconds / stepS; i++) {
            site.loadW = loadW + (i % 2) * 5;
            seen.push(...site.run(clock, stepS));
        }
        return seen;
    };
    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        site = new Site();
        const g = new SimOwnLimit(site.cache, 'g', 21, {});
        site.devices.push(g);
        site.start([g.driver(site.io)], false);
        run(400, 1800, 10);
    });
    afterEach(() => clock.restore());

    it('is not offline when it refuses to discharge, and charges the next surplus', () => {
        assert.equal(site.published.get('devices.g.status'), 'ready, does not discharge');
        run(-600, 120, 10);
        assert.ok(meanAbs(run(-600, 30, 10)) < 60);
        assert.equal(site.published.get('devices.g.status'), 'ready');
    });

    it('new tries do not look like a fault of the grid sensor', () => {
        site.warnings.length = 0;
        run(400, 4 * 3600, 100);
        assert.deepEqual(
            site.warnings.filter(w => w.startsWith('Grid sensor')),
            [],
        );
    });
});

describe('Scenarios (battery that regulates itself + controlled battery)', () => {
    let clock: sinon.SinonFakeTimers;
    let site: Site;
    let z: SimZendure;
    let byd: SimHybrid;
    beforeEach(() => (clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] })));
    afterEach(() => clock.restore());

    /**
     * @param bydSoc start SoC of the house battery
     * @param evcc with evcc
     */
    const setup = (bydSoc: number, evcc = false): void => {
        site = new Site();
        z = new SimZendure(site.cache, 'z', 50);
        byd = new SimHybrid(site.cache, bydSoc, () => site.gridW());
        site.devices.push(byd, z);
        site.start(
            [z.driver(site.io)],
            evcc,
            DEFAULT_PARAMS,
            new Coordinator([new ObservedBattery(byd.cfg, site.cache)]),
        );
    };
    const status = (): string => String(site.published.get('status.info') ?? '');

    it('leaves everything to the house battery in the middle of its range', () => {
        setup(50);
        for (const load of [800, -1500, 2500, -300]) {
            site.loadW = load;
            site.run(clock, 120);
            assert.ok(Math.abs(z.actualW) < 30, `load ${load}`);
            assert.ok(meanAbs(site.run(clock, 20)) < 60, `grid at load ${load}`);
        }
        assert.ok(status().includes('waiting'));
        assert.deepEqual(site.violations(), []);
    });

    it('charges the surplus once the house battery is full and never takes energy from it', () => {
        setup(100);
        site.loadW = -1500;
        site.run(clock, 240);
        assert.ok(z.actualW > 1200, 'surplus goes into the controlled battery');
        assert.ok(meanAbs(site.run(clock, 30)) < 80, 'grid');
        site.loadW = 1200; // cloud + kettle: the house battery covers it
        site.run(clock, 180);
        assert.ok(z.actualW < 30, 'no charging from the house battery');
        assert.ok(z.actualW > -30, 'no discharging either');
        assert.deepEqual(site.violations(), []);
    });

    it('discharges once the house battery is empty and never pushes energy into it', () => {
        setup(7);
        site.loadW = 900;
        site.run(clock, 240);
        assert.ok(z.actualW < -700, 'controlled battery covers the load');
        assert.ok(meanAbs(site.run(clock, 30)) < 80, 'grid');
        site.loadW = -1000; // sun comes back: the house battery charges itself
        site.run(clock, 180);
        assert.ok(z.actualW > -30, 'no discharging into the house battery');
        assert.ok(z.actualW < 30, 'no charging before the house battery is full');
        assert.ok(byd.actualW > 800, 'house battery charges');
        assert.deepEqual(site.violations(), []);
    });

    it('sets the controlled battery to 0 W when the house battery values are missing', () => {
        setup(100);
        site.loadW = -1500;
        site.run(clock, 240);
        assert.ok(z.actualW > 1000);
        byd.connected = false;
        site.run(clock, 120);
        assert.ok(Math.abs(z.actualW) < 30);
        assert.ok(status().includes('no current values of byd'));
        byd.connected = true;
        site.run(clock, 240);
        assert.ok(z.actualW > 1000, 'continues afterwards');
        assert.deepEqual(site.violations(), []);
    });

    it('stops everything on control.externalStop and continues only after the reset', () => {
        setup(100);
        site.loadW = -1500;
        site.run(clock, 240);
        assert.ok(z.actualW > 1000);
        site.settings.externalStop = true;
        site.run(clock, 120);
        assert.ok(Math.abs(z.actualW) < 30);
        site.run(clock, 300);
        assert.ok(Math.abs(z.actualW) < 30, 'stays stopped');
        site.settings.externalStop = false;
        site.run(clock, 240);
        assert.ok(z.actualW > 1000);
        assert.deepEqual(site.violations(), []);
    });

    it('follows evcc grid charging and hold regardless of the house battery', () => {
        setup(50, true);
        site.loadW = 500;
        site.run(clock, 60);
        site.settings.evccMode = 3; // charge from the grid
        site.run(clock, 240);
        assert.ok(z.actualW > 500, 'grid charging');
        site.settings.evccMode = 2; // holddischarge
        site.run(clock, 180);
        assert.ok(z.actualW > -30, 'hold: no discharging');
        site.settings.evccMode = 1;
        site.run(clock, 180);
        assert.ok(Math.abs(z.actualW) < 30, 'normal: house battery in its range');
        assert.deepEqual(site.violations(), []);
    });
});

describe('Scenarios (grid charging at the SoC limit)', () => {
    let clock: sinon.SinonFakeTimers;
    beforeEach(() => (clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] })));
    afterEach(() => clock.restore());

    /**
     * @param soc start SoC of the Zendure
     * @returns site, device and a counter of inputLimit writes
     */
    const setup = (soc: number): { site: Site; z: SimZendure; writes: () => number } => {
        const site = new Site();
        const z = new SimZendure(site.cache, 'z', soc);
        // Deterministic 0-40 W noise (LCG), as reported by an idle full device.
        let seed = 12345;
        z.noiseW = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return seed % 41;
        };
        site.devices.push(z);
        let count = 0;
        const write = site.io.write;
        site.io.write = (id, val) => {
            if (id.endsWith('inputLimit.set')) {
                count++;
            }
            write(id, val);
        };
        site.start([z.driver(site.io)], true);
        return { site, z, writes: () => count };
    };

    it('does not rewrite the top-up allowance of a full battery every cycle', () => {
        const { site, writes } = setup(100);
        site.settings.evccMode = 3; // charge from the grid
        site.run(clock, 60);
        const before = writes();
        site.run(clock, 600);
        assert.ok(writes() - before <= 10, 'inputLimit writes in 10 min');
        assert.deepEqual(site.violations(), []);
    });

    it('still sets the exact grid charge power on a battery below its limit', () => {
        const { site, z } = setup(50);
        site.cache.update(`${EVCC}.site.optimizerAutomatic`, {
            val: 'full',
            ts: Date.now(),
            lc: Date.now(),
            ack: true,
            from: 'sim',
            q: 0,
        });
        const sug = `${EVCC}.site.battery.devices.1.suggestion`;
        const plan = (w: number): void => {
            for (const [k, v] of [
                ['action', 'charge'],
                ['charge', w],
                ['discharge', 0],
                ['grid', w + 300],
            ] as const) {
                const t = Date.now();
                site.cache.update(`${sug}.${k}`, { val: v, ts: t, lc: t, ack: true, from: 'sim', q: 0 });
            }
        };
        const limit = (): number => site.cache.num(`mqtt.0.Zendure.number.${z.d}.inputLimit.set`, 0);
        plan(777);
        site.settings.evccMode = 3;
        site.run(clock, 120);
        assert.equal(limit(), 777, 'planned power');
        assert.ok(Math.abs(z.actualW - 777) <= 1, 'device follows');
        // A change below the write threshold still reaches the device (fixed target).
        plan(790);
        site.run(clock, 10);
        assert.equal(limit(), 790, 'small plan change');
    });
});

describe('Scenarios (slow or stopped grid meter)', () => {
    let clock: sinon.SinonFakeTimers;
    let site: Site;
    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        site = new Site();
        site.devices.push(new SimGeneric(site.cache, 'g', 50, {}));
    });
    afterEach(() => clock.restore());
    const start = (ki: number): void =>
        site.start([(site.devices[0] as SimGeneric).driver(site.io)], false, { ...DEFAULT_PARAMS, ki });

    it('stays calm with a value every 10 s', () => {
        site.meterS = 10;
        site.loadW = 300;
        start(kiForResponseTime(3, 10));
        site.run(clock, 120);
        site.loadW = 1300;
        site.run(clock, 90);
        assert.ok(meanAbs(site.run(clock, 300)) < 40);
    });

    it('logs a stopped meter once and its return', () => {
        start(DEFAULT_PARAMS.ki);
        site.run(clock, 60);
        // No new value while the load changes: the control moves the battery, the meter does not follow.
        site.meterS = 0;
        site.warnings.length = 0;
        site.run(clock, 1800);
        const grid = (): string[] => site.warnings.filter(w => w.startsWith('Grid sensor'));
        assert.equal(grid().length, 1, grid().slice(0, 3).join(' | '));
        assert.match(String(site.published.get('status.gridSensor')), /^Grid sensor /);
        site.meterS = 2;
        site.run(clock, 60);
        assert.equal(site.published.get('status.gridSensor'), 'OK');
        site.meterS = 0;
        site.run(clock, 1800);
        assert.equal(grid().length, 2);
    });
});

describe('Scenarios (self test with a slow grid meter)', () => {
    let clock: sinon.SinonFakeTimers;
    beforeEach(() => (clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] })));
    afterEach(() => clock.restore());

    for (const meterS of [10, 20, 30]) {
        it(`finishes with a constant house and a value every ${meterS} s`, () => {
            const site = new Site();
            site.meterS = meterS;
            site.loadW = 0;
            const g = new SimGeneric(site.cache, 'g', 50, {});
            site.devices.push(g);
            site.start([g.driver(site.io)], false);
            site.run(clock, 120);
            site.controller.requestSelfTest('g');
            site.run(clock, 40 * 60);
            assert.match(String(site.published.get('devices.g.test.state')), /^finished/);
            assert.equal(site.published.get('devices.g.test.meterInterval'), meterS);
        });
    }
});

describe('Scenarios (Zendure that stopped reporting near its SoC limit)', () => {
    let clock: sinon.SinonFakeTimers;
    beforeEach(() => (clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] })));
    afterEach(() => clock.restore());

    for (const [soc, loadW] of [
        [98, -500],
        [12, 400],
    ] as const) {
        it(`leaves the power to the other battery at ${soc} %`, () => {
            const site = new Site();
            const a = new SimZendure(site.cache, 'a', soc);
            const b = new SimZendure(site.cache, 'b', soc);
            site.devices.push(a, b);
            site.loadW = 0;
            site.start([a.driver(site.io), b.driver(site.io)], false);
            site.run(clock, 10);
            // a stops: it delivers nothing and reports nothing new, but is not reported as offline. After ten minutes
            // it may only keep its small share, otherwise both would take turns without end.
            site.devices.shift();
            const seen: number[] = [];
            for (let i = 0; i < 300; i++) {
                b.soc = soc;
                site.loadW = loadW + (i % 2 ? 6 : -6);
                seen.push(...site.run(clock, 4));
            }
            const grid = meanAbs(seen.slice(720));
            assert.ok(grid < 40, `mean ${Math.round(grid)} W`);
        });
    }
});

describe('Scenarios (oscillation warning)', () => {
    let clock: sinon.SinonFakeTimers;
    beforeEach(() => (clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] })));
    afterEach(() => clock.restore());
    const oscillates = (site: Site): boolean => site.warnings.some(w => w.includes('oscillates'));

    it('stays quiet when a pulsing load is followed (field case: evening, induction hob)', () => {
        const site = new Site();
        site.start(COMBOS['Zendure alone'](site), false);
        site.loadW = 1500;
        site.run(clock, 120);
        for (let i = 0; i < 20; i++) {
            site.loadW = i % 2 ? 1500 : 1900;
            site.run(clock, 20);
        }
        assert.equal(oscillates(site), false);
    });

    it('warns when the tuning is far too aggressive for the battery', () => {
        const site = new Site();
        site.start(COMBOS['Zendure alone'](site), false, { ...DEFAULT_PARAMS, kp: 1.2, ki: 0.5 });
        site.loadW = 1500;
        site.run(clock, 420);
        assert.equal(oscillates(site), true);
    });
});

describe('Scenarios (heartbeat)', () => {
    it('marks every controlling cycle and stops while the control is off', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const site = new Site();
            site.start(COMBOS['Zendure alone'](site), false);
            site.run(clock, 10);
            assert.ok(
                site.controller.lastControlMs >= Date.now() - 2000 && site.controller.lastControlMs <= Date.now(),
            );
            site.settings.enabled = false;
            site.run(clock, 30);
            assert.ok(Date.now() - site.controller.lastControlMs >= 28_000);
            site.settings.enabled = true;
            site.run(clock, 4);
            assert.ok(
                site.controller.lastControlMs >= Date.now() - 2000 && site.controller.lastControlMs <= Date.now(),
            );
        } finally {
            clock.restore();
        }
    });
});

describe('Scenarios (benchmark)', () => {
    it('cycle time', function () {
        if (!process.env.SIM_BENCH) {
            this.skip();
        }
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const site = new Site();
            const drivers = COMBOS['two Zendure + relay device'](site);
            site.start(drivers, true);
            site.run(clock, 60);
            const n = 20000;
            const t0 = process.hrtime.bigint();
            for (let i = 0; i < n; i++) {
                clock.tick(2000);
                site.controller.cycle();
            }
            const us = Number(process.hrtime.bigint() - t0) / 1000 / n;
            console.log(`cycle: ${us.toFixed(1)} µs`);
        } finally {
            clock.restore();
        }
    });
});

describe('Scenarios (optimizer automatic, "reduce grid peaks")', () => {
    let clock: sinon.SinonFakeTimers;
    let site: Site;
    let a: SimZendure;
    let b: SimZendure;
    const sug = `${EVCC}.site.battery.devices.1.suggestion`;
    const set = (k: string, v: ioBroker.StateValue): void => {
        const t = Date.now();
        site.cache.update(k, { val: v, ts: t, lc: t, ack: true, from: 'sim', q: 0 });
    };
    /**
     * Sets the suggestion of the current slot and evcc's battery mode.
     *
     * @param action suggested action
     * @param chargeW planned charge [W]
     * @param gridW planned grid power [W] (+ import, - feed-in)
     * @param evccMode evcc battery mode number
     */
    const plan = (action: string, chargeW: number, gridW: number, evccMode: number): void => {
        set(`${sug}.action`, action);
        set(`${sug}.charge`, chargeW);
        set(`${sug}.discharge`, 0);
        set(`${sug}.grid`, gridW);
        site.settings.evccMode = evccMode;
    };
    const battery = (): number => a.actualW + b.actualW;
    const mean = (values: number[]): number => values.reduce((s, v) => s + v, 0) / values.length;

    beforeEach(() => {
        clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        site = new Site();
        a = new SimZendure(site.cache, 'a', 20);
        b = new SimZendure(site.cache, 'b', 20);
        site.devices.push(a, b);
        site.start([a.driver(site.io), b.driver(site.io)], true);
        set(`${EVCC}.site.optimizerAutomatic`, 'full');
    });
    afterEach(() => clock.restore());

    it('summer day: holds the planned feed-in plateau and puts the rest into the batteries', () => {
        // Morning: 2000 W surplus, plan charge 500 W / feed in 1500 W.
        site.loadW = -2000;
        plan('normal', 500, -1500, 1);
        site.run(clock, 120);
        assert.ok(Math.abs(mean(site.run(clock, 60)) - -1500) <= 60, 'morning feed-in');
        // Midday: 5500 W surplus, plan charge 4000 W / feed in 1500 W.
        site.loadW = -5500;
        plan('normal', 4000, -1500, 1);
        site.run(clock, 120);
        assert.ok(Math.abs(mean(site.run(clock, 60)) - -1500) <= 60, 'midday feed-in');
        assert.ok(Math.abs(battery() - 4000) <= 60, 'midday charge');
        // More sun than forecast: the batteries take what they can, the rest is fed in.
        site.loadW = -7000;
        site.run(clock, 120);
        assert.ok(Math.abs(battery() - 4800) <= 60, 'more sun: full charge');
        // Less sun than forecast: at least the planned charge, so the batteries take all and nothing is fed in.
        site.loadW = -3000;
        site.run(clock, 120);
        assert.ok(Math.abs(mean(site.run(clock, 60)) - 0) <= 60, 'less sun: no feed-in');
        // A cloud and a kettle: discharging stays free.
        site.loadW = 800;
        site.run(clock, 120);
        assert.ok(Math.abs(mean(site.run(clock, 60)) - 0) <= 60, 'cloud: zero feed-in');
        // Plan: export only (evcc sets holdcharge).
        site.loadW = -3000;
        plan('holdcharge', 0, -3000, 4);
        site.run(clock, 120);
        assert.ok(battery() <= 20, 'holdcharge: no charging');
        assert.deepEqual(site.violations(), []);
    });

    it('full batteries keep their top-up allowance while charging is allowed, none while it is blocked', () => {
        a.soc = 100;
        b.soc = 100;
        for (const d of [a, b]) {
            set(`mqtt.0.Zendure.sensor.${d.d}.electricLevel`, 100);
        }
        site.loadW = -1500;
        plan('normal', 0, -1500, 1);
        site.run(clock, 120);
        const commands = (): number[] => ['a', 'b'].map(n => Number(site.published.get(`devices.${n}.power`) ?? 0));
        assert.equal(
            commands().every(w => w > 0 && w <= DEFAULT_PARAMS.edgeReserveW + 10),
            true,
            'allowance',
        );
        assert.ok(Math.abs(mean(site.run(clock, 30)) - -1500) <= 60, 'planned feed-in');
        // A planned (limited) charge power applies as it is, without the allowance on top.
        plan('normal', 200, -1300, 1);
        site.run(clock, 30);
        assert.ok(commands().reduce((sum, w) => sum + w, 0) <= 200, 'planned charge limit');
        plan('holdcharge', 0, -1500, 4);
        site.run(clock, 30);
        assert.deepEqual(commands(), [0, 0], 'charging blocked');
        // Empty batteries and demand: discharging blocked by evcc stays at 0 W.
        a.soc = 10;
        b.soc = 10;
        for (const d of [a, b]) {
            set(`mqtt.0.Zendure.sensor.${d.d}.electricLevel`, 10);
        }
        site.loadW = 1500;
        plan('holddischarge', 0, 1500, 2);
        const seen: number[] = [];
        // site.run() runs a control cycle every second second.
        for (let i = 0; i < 15; i++) {
            site.run(clock, 2);
            seen.push(...commands());
        }
        assert.ok(Math.min(...seen) >= 0, 'discharging blocked');
    });

    it('does not jump to full power when the plan already moved on and evcc still reports grid charging', () => {
        site.loadW = 1000;
        plan('charge', 282, 1282, 3);
        site.run(clock, 120);
        assert.ok(Math.abs(battery() - 282) <= 40, 'planned grid charge');
        // The optimizer switches to hold; evcc changes its mode about 15 s later.
        plan('holddischarge', 0, 1000, 3);
        const peak = Math.max(...site.run(clock, 15));
        assert.ok(peak < 1500, 'no peak while evcc lags');
        site.settings.evccMode = 2;
        site.run(clock, 30);
        assert.ok(Math.abs(battery() - 0) <= 30, 'hold');
        assert.deepEqual(site.violations(), []);
    });
});

describe('Smallest charge power (EcoFlow-like)', () => {
    let clock: sinon.SinonFakeTimers;
    beforeEach(() => (clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] })));
    afterEach(() => clock.restore());

    /**
     * @param surplusW solar surplus [W]
     * @returns number of charge starts and of changes within an hour and the power at the end
     */
    function hour(surplusW: number): { starts: number; endW: number; changes: number } {
        const site = new Site();
        const g = new SimGeneric(site.cache, 'e', 50, {
            setpointMode: 'split',
            limits: { 'e.charge': { min: 200, max: 2900, step: 100 } },
        });
        site.devices.push(g);
        site.start([g.driver(site.io)], false);
        site.run(clock, 60);
        let starts = 0;
        let changes = 0;
        let before = 0;
        for (let s = 0; s < 3600; s += 2) {
            site.loadW = -surplusW + (Math.floor(s / 10) % 2 ? 10 : -10);
            site.run(clock, 2);
            const now = site.cache.num('e.charge', 0);
            starts += before === 0 && now > 0 ? 1 : 0;
            changes += now === before ? 0 : 1;
            before = now;
        }
        return { starts, endW: before, changes };
    }

    it('does not charge with a surplus below it and does not start and stop all the time', () => {
        for (const surplus of [80, 120, 150, 170]) {
            const r = hour(surplus);
            assert.equal(r.endW, 0, `${surplus} W`);
            assert.ok(r.starts <= 1, `${surplus} W`);
        }
    });

    it('charges steadily with a surplus above it', () => {
        for (const surplus of [230, 260, 450]) {
            const r = hour(surplus);
            assert.ok(r.endW >= 200, `${surplus} W`);
            assert.ok(r.starts <= 2, `${surplus} W`);
            // Every change is a write to the device: no swinging between two steps.
            assert.ok(r.changes <= 20, `${surplus} W`);
        }
    });
});
