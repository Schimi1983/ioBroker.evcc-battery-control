/**
 * Closed-loop scenarios with simulated devices: every driver type alone and in combinations, with and without
 * evcc. Checks the rules that must never break (relay only without load, split setpoints never both active,
 * limits and SoC edges, evcc modes) and that the grid settles near 0 W.
 */
import { expect } from 'chai';
import * as sinon from 'sinon';
import type { GenericDeviceConfig } from './config';
import { BatteryController, type RuntimeSettings } from './controller';
import type { BatteryDriver } from './drivers/driver';
import { GenericDriver } from './drivers/generic';
import { ZendureMqttDriver } from './drivers/zendureMqtt';
import { Coordinator, ObservedBattery, type ObservedConfig } from './observed';
import { DEFAULT_PARAMS } from './params';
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
            if (s % 2 === 0) {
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
                    expect(meanAbs(site.run(clock, 30)), 'base load').to.be.below(60);
                    site.loadW = 1500;
                    site.run(clock, 120);
                    expect(meanAbs(site.run(clock, 30)), 'load step').to.be.below(60);
                    site.loadW = -1200;
                    site.run(clock, 180);
                    expect(meanAbs(site.run(clock, 30)), 'solar surplus').to.be.below(60);
                    site.loadW = 400;
                    site.run(clock, 180);
                    expect(meanAbs(site.run(clock, 30)), 'back to consumption').to.be.below(60);
                    expect(site.violations()).to.deep.equal([]);
                });

                it('does not flap around 0 W (small changes of direction)', () => {
                    for (let i = 0; i < 20; i++) {
                        site.loadW = i % 2 ? 60 : -60;
                        site.run(clock, 15);
                    }
                    expect(site.violations()).to.deep.equal([]);
                });

                it('stops discharging at the minimum state of charge', () => {
                    site.devices.forEach(d => (d.soc = 11));
                    site.loadW = 1500;
                    site.run(clock, 900);
                    for (const d of site.devices) {
                        expect(d.soc, d.name).to.be.at.least(8);
                    }
                    expect(site.violations()).to.deep.equal([]);
                });

                if (evcc) {
                    it('follows the evcc modes: hold, grid charge, holdcharge, normal', () => {
                        site.run(clock, 60);
                        site.settings.evccMode = 2; // holddischarge
                        site.loadW = 1000;
                        site.run(clock, 120);
                        expect(
                            site.devices.every(d => d.actualW >= -20),
                            'hold: no discharging',
                        ).to.equal(true);
                        site.settings.evccMode = 3; // charge from the grid
                        site.run(clock, 180);
                        expect(
                            site.devices.reduce((s, d) => s + d.actualW, 0),
                            'grid charging',
                        ).to.be.greaterThan(500);
                        site.settings.evccMode = 4; // holdcharge
                        site.loadW = -800;
                        site.run(clock, 180);
                        expect(
                            site.devices.every(d => d.actualW <= 20),
                            'holdcharge: no charging',
                        ).to.equal(true);
                        site.settings.evccMode = 1;
                        site.loadW = 500;
                        site.run(clock, 180);
                        expect(meanAbs(site.run(clock, 30)), 'normal again').to.be.below(60);
                        expect(site.violations()).to.deep.equal([]);
                    });
                }
            });
        }
    }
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
            expect(Math.abs(z.actualW), `load ${load}`).to.be.below(30);
            expect(meanAbs(site.run(clock, 20)), `grid at load ${load}`).to.be.below(60);
        }
        expect(status()).to.contain('waiting');
        expect(site.violations()).to.deep.equal([]);
    });

    it('charges the surplus once the house battery is full and never takes energy from it', () => {
        setup(100);
        site.loadW = -1500;
        site.run(clock, 240);
        expect(z.actualW, 'surplus goes into the controlled battery').to.be.above(1200);
        expect(meanAbs(site.run(clock, 30)), 'grid').to.be.below(80);
        site.loadW = 1200; // cloud + kettle: the house battery covers it
        site.run(clock, 180);
        expect(z.actualW, 'no charging from the house battery').to.be.below(30);
        expect(z.actualW, 'no discharging either').to.be.above(-30);
        expect(site.violations()).to.deep.equal([]);
    });

    it('discharges once the house battery is empty and never pushes energy into it', () => {
        setup(7);
        site.loadW = 900;
        site.run(clock, 240);
        expect(z.actualW, 'controlled battery covers the load').to.be.below(-700);
        expect(meanAbs(site.run(clock, 30)), 'grid').to.be.below(80);
        site.loadW = -1000; // sun comes back: the house battery charges itself
        site.run(clock, 180);
        expect(z.actualW, 'no discharging into the house battery').to.be.above(-30);
        expect(z.actualW, 'no charging before the house battery is full').to.be.below(30);
        expect(byd.actualW, 'house battery charges').to.be.above(800);
        expect(site.violations()).to.deep.equal([]);
    });

    it('sets the controlled battery to 0 W when the house battery values are missing', () => {
        setup(100);
        site.loadW = -1500;
        site.run(clock, 240);
        expect(z.actualW).to.be.above(1000);
        byd.connected = false;
        site.run(clock, 120);
        expect(Math.abs(z.actualW)).to.be.below(30);
        expect(status()).to.contain('no current values of byd');
        byd.connected = true;
        site.run(clock, 240);
        expect(z.actualW, 'continues afterwards').to.be.above(1000);
        expect(site.violations()).to.deep.equal([]);
    });

    it('stops everything on control.externalStop and continues only after the reset', () => {
        setup(100);
        site.loadW = -1500;
        site.run(clock, 240);
        expect(z.actualW).to.be.above(1000);
        site.settings.externalStop = true;
        site.run(clock, 120);
        expect(Math.abs(z.actualW)).to.be.below(30);
        site.run(clock, 300);
        expect(Math.abs(z.actualW), 'stays stopped').to.be.below(30);
        site.settings.externalStop = false;
        site.run(clock, 240);
        expect(z.actualW).to.be.above(1000);
        expect(site.violations()).to.deep.equal([]);
    });

    it('follows evcc grid charging and hold regardless of the house battery', () => {
        setup(50, true);
        site.loadW = 500;
        site.run(clock, 60);
        site.settings.evccMode = 3; // charge from the grid
        site.run(clock, 240);
        expect(z.actualW, 'grid charging').to.be.above(500);
        site.settings.evccMode = 2; // holddischarge
        site.run(clock, 180);
        expect(z.actualW, 'hold: no discharging').to.be.above(-30);
        site.settings.evccMode = 1;
        site.run(clock, 180);
        expect(Math.abs(z.actualW), 'normal: house battery in its range').to.be.below(30);
        expect(site.violations()).to.deep.equal([]);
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
        expect(writes() - before, 'inputLimit writes in 10 min').to.be.at.most(10);
        expect(site.violations()).to.deep.equal([]);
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
        expect(limit(), 'planned power').to.equal(777);
        expect(z.actualW, 'device follows').to.be.closeTo(777, 1);
        // A change below the write threshold still reaches the device (fixed target).
        plan(790);
        site.run(clock, 10);
        expect(limit(), 'small plan change').to.equal(790);
    });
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
        expect(oscillates(site)).to.equal(false);
    });

    it('warns when the tuning is far too aggressive for the battery', () => {
        const site = new Site();
        site.start(COMBOS['Zendure alone'](site), false, { ...DEFAULT_PARAMS, kp: 1.2, ki: 0.5 });
        site.loadW = 1500;
        site.run(clock, 420);
        expect(oscillates(site)).to.equal(true);
    });
});

describe('Scenarios (heartbeat)', () => {
    it('marks every controlling cycle and stops while the control is off', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const site = new Site();
            site.start(COMBOS['Zendure alone'](site), false);
            site.run(clock, 10);
            expect(site.controller.lastControlMs).to.be.within(Date.now() - 2000, Date.now());
            site.settings.enabled = false;
            site.run(clock, 30);
            expect(Date.now() - site.controller.lastControlMs).to.be.at.least(28_000);
            site.settings.enabled = true;
            site.run(clock, 4);
            expect(site.controller.lastControlMs).to.be.within(Date.now() - 2000, Date.now());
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
        expect(mean(site.run(clock, 60)), 'morning feed-in').to.be.closeTo(-1500, 60);
        // Midday: 5500 W surplus, plan charge 4000 W / feed in 1500 W.
        site.loadW = -5500;
        plan('normal', 4000, -1500, 1);
        site.run(clock, 120);
        expect(mean(site.run(clock, 60)), 'midday feed-in').to.be.closeTo(-1500, 60);
        expect(battery(), 'midday charge').to.be.closeTo(4000, 60);
        // More sun than forecast: the batteries take what they can, the rest is fed in.
        site.loadW = -7000;
        site.run(clock, 120);
        expect(battery(), 'more sun: full charge').to.be.closeTo(4800, 60);
        // Less sun than forecast: at least the planned charge, so the batteries take all and nothing is fed in.
        site.loadW = -3000;
        site.run(clock, 120);
        expect(mean(site.run(clock, 60)), 'less sun: no feed-in').to.be.closeTo(0, 60);
        // A cloud and a kettle: discharging stays free.
        site.loadW = 800;
        site.run(clock, 120);
        expect(mean(site.run(clock, 60)), 'cloud: zero feed-in').to.be.closeTo(0, 60);
        // Plan: export only (evcc sets holdcharge).
        site.loadW = -3000;
        plan('holdcharge', 0, -3000, 4);
        site.run(clock, 120);
        expect(battery(), 'holdcharge: no charging').to.be.at.most(20);
        expect(site.violations()).to.deep.equal([]);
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
        expect(
            commands().every(w => w > 0 && w <= DEFAULT_PARAMS.edgeReserveW + 10),
            'allowance',
        ).to.equal(true);
        expect(mean(site.run(clock, 30)), 'planned feed-in').to.be.closeTo(-1500, 60);
        // A planned (limited) charge power applies as it is, without the allowance on top.
        plan('normal', 200, -1300, 1);
        site.run(clock, 30);
        expect(
            commands().reduce((sum, w) => sum + w, 0),
            'planned charge limit',
        ).to.be.at.most(200);
        plan('holdcharge', 0, -1500, 4);
        site.run(clock, 30);
        expect(commands(), 'charging blocked').to.deep.equal([0, 0]);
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
        expect(Math.min(...seen), 'discharging blocked').to.be.at.least(0);
    });

    it('does not jump to full power when the plan already moved on and evcc still reports grid charging', () => {
        site.loadW = 1000;
        plan('charge', 282, 1282, 3);
        site.run(clock, 120);
        expect(battery(), 'planned grid charge').to.be.closeTo(282, 40);
        // The optimizer switches to hold; evcc changes its mode about 15 s later.
        plan('holddischarge', 0, 1000, 3);
        const peak = Math.max(...site.run(clock, 15));
        expect(peak, 'no peak while evcc lags').to.be.below(1500);
        site.settings.evccMode = 2;
        site.run(clock, 30);
        expect(battery(), 'hold').to.be.closeTo(0, 30);
        expect(site.violations()).to.deep.equal([]);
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
            expect(r.endW, `${surplus} W`).to.equal(0);
            expect(r.starts, `${surplus} W`).to.be.at.most(1);
        }
    });

    it('charges steadily with a surplus above it', () => {
        for (const surplus of [230, 260, 450]) {
            const r = hour(surplus);
            expect(r.endW, `${surplus} W`).to.be.at.least(200);
            expect(r.starts, `${surplus} W`).to.be.at.most(2);
            // Every change is a write to the device: no swinging between two steps.
            expect(r.changes, `${surplus} W`).to.be.at.most(20);
        }
    });
});
