/* eslint-disable jsdoc/require-jsdoc -- the fake methods behave like the ones of utils.Adapter */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ZendureIotDriver } from './lib/drivers/zendureIot';

const NS = 'evcc-battery-control.0';
type State = { val: ioBroker.StateValue; ack: boolean; from?: string; ts?: number; lc?: number };

/** A tiny ioBroker in memory: enough of utils.Adapter to start the adapter without a js-controller. */
class FakeAdapter extends EventEmitter {
    public static states = new Map<string, State>();
    public static objects = new Map<string, { type: string; common: Record<string, unknown> }>();
    public readonly namespace = NS;
    public readonly FORBIDDEN_CHARS = /[^._\-/ :!#$%&()+=@^{}|~\p{Ll}\p{Lu}\p{Nd}]+/gu;
    public config: Record<string, unknown> = { batteries: [] };
    public readonly warnings: string[] = [];
    public readonly sent: unknown[] = [];
    public readonly foreignWrites: [string, ioBroker.StateValue][] = [];
    public readonly timers: { cb: () => void; ms: number }[] = [];
    public cycle: () => void = () => undefined;
    /** Called for every subscribed foreign state, to change something while the adapter starts. */
    public onSubscribe: (id: string) => void = () => undefined;
    public readonly log = {
        level: 'info',
        debug: (): void => undefined,
        info: (): void => undefined,
        warn: (m: string): void => void this.warnings.push(m),
        error: (m: string): void => void this.warnings.push(m),
    };
    private readonly patterns: RegExp[] = [];

    /**
     * Writes a state and reports it to the adapter if it is subscribed.
     *
     * @param full full state id
     * @param val value
     * @param ack acknowledged
     * @param from writer
     */
    public write(full: string, val: ioBroker.StateValue, ack = false, from = 'system.adapter.admin.0'): void {
        const st = { val, ack, from, ts: Date.now(), lc: Date.now() };
        FakeAdapter.states.set(full, st);
        if (this.patterns.some(p => p.test(full))) {
            setImmediate(() => this.emit('stateChange', full, st));
        }
    }
    private own(id: string): string {
        return id.startsWith(`${NS}.`) ? id : `${NS}.${id}`;
    }
    private select<T>(map: Map<string, T>, pattern: string | string[]): Record<string, T> {
        const res = [pattern].flat().map(p => new RegExp(`^${p.replace(/\./g, '\\.').replace(/\*/g, '.*')}$`));
        return Object.fromEntries([...map].filter(([id]) => res.some(r => r.test(id))));
    }
    public subscribeStates(p: string): void {
        this.patterns.push(new RegExp(`^${this.own(p).replace(/\./g, '\\.').replace(/\*/g, '.*')}$`));
    }
    public async subscribeStatesAsync(p: string): Promise<void> {
        this.subscribeStates(p);
        return Promise.resolve();
    }
    public async subscribeForeignStatesAsync(id: string): Promise<void> {
        this.patterns.push(new RegExp(`^${id.replace(/\./g, '\\.')}$`));
        this.onSubscribe(id);
        return new Promise(r => setImmediate(r));
    }
    public async setState(id: string, val: ioBroker.StateValue, ack: boolean): Promise<void> {
        this.write(this.own(id), val, ack, `system.adapter.${NS}`);
        return Promise.resolve();
    }
    public async setForeignStateAsync(id: string, val: ioBroker.StateValue, ack: boolean): Promise<void> {
        this.foreignWrites.push([id, val]);
        this.write(id, val, ack, `system.adapter.${NS}`);
        return Promise.resolve();
    }
    public async getStateAsync(id: string): Promise<State | null> {
        return this.getForeignStateAsync(this.own(id));
    }
    public async getForeignStateAsync(id: string): Promise<State | null> {
        return Promise.resolve(FakeAdapter.states.get(id) ?? null);
    }
    public async getForeignStatesAsync(p: string | string[]): Promise<Record<string, State>> {
        return Promise.resolve(this.select(FakeAdapter.states, p));
    }
    public async getForeignObjectsAsync(p: string): Promise<Record<string, unknown>> {
        return Promise.resolve(this.select(FakeAdapter.objects, p));
    }
    public async getForeignObjectAsync(id: string): Promise<unknown> {
        return Promise.resolve(FakeAdapter.objects.get(id) ?? null);
    }
    public async getObjectAsync(id: string): Promise<unknown> {
        return this.getForeignObjectAsync(this.own(id));
    }
    public async getObjectViewAsync(): Promise<{ rows: unknown[] }> {
        return Promise.resolve({ rows: [] });
    }
    public async extendObject(id: string, obj: { type: string; common: Record<string, unknown> }): Promise<void> {
        FakeAdapter.objects.set(this.own(id), obj);
        return Promise.resolve();
    }
    public sendTo(...args: unknown[]): void {
        this.sent.push(args);
    }
    public setInterval(cb: () => void, ms: number): object {
        if (ms <= 10_000) {
            this.cycle = cb;
        }
        return {};
    }
    public clearInterval(): void {
        // no real timers
    }
    public setTimeout(cb: () => void, ms: number): object {
        const t = { cb, ms };
        this.timers.push(t);
        return t;
    }
    public clearTimeout(t: { cb: () => void; ms: number } | undefined): void {
        if (t) {
            this.timers.splice(this.timers.indexOf(t), 1);
        }
    }
    public async delay(): Promise<void> {
        return Promise.resolve();
    }
}

/** The private parts of the adapter the tests look at. */
interface Internals {
    onReady(): Promise<void>;
    onUnload(callback: () => void): Promise<void>;
    writeOrPublish(id: string, val: ioBroker.StateValue): Promise<void>;
    directionTest(direction: string, message: unknown): Promise<{ result: string }>;
    updateProperties(d: unknown, props: ReadonlyMap<string, unknown>): Promise<void>;
    zendureDrivers: { name: string; properties(): ReadonlyMap<string, unknown> }[];
    settings: { enabled: boolean; externalStop?: boolean; switchThresholdW: number };
}

const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) {
        await new Promise(r => setImmediate(r));
    }
};
const own = (id: string): State | undefined => FakeAdapter.states.get(`${NS}.${id}`);

describe('adapter', () => {
    const core = require.resolve('@iobroker/adapter-core');
    const realCore = require.cache[core];
    let create: () => FakeAdapter & Internals;

    before(() => {
        require.cache[core] = { ...module, exports: { Adapter: FakeAdapter } };
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded after the fake base is in place
        create = require('./main') as typeof create;
    });
    after(() => {
        if (realCore) {
            require.cache[core] = realCore;
        } else {
            delete require.cache[core];
        }
    });
    beforeEach(() => {
        FakeAdapter.states.clear();
        FakeAdapter.objects.clear();
    });

    /**
     * @param setpointId setpoint of the only battery
     * @returns an adapter with one battery that draws 500 W from the grid
     */
    const withBattery = (setpointId: string): FakeAdapter & Internals => {
        const a = create();
        a.config = {
            gridStateId: 'meter.0.power',
            batteries: [
                { type: 'custom', name: 'A', socId: 'bat.0.soc', setpointId, maxChargeW: 800, maxDischargeW: 800 },
            ],
        };
        a.write('meter.0.power', 500, true);
        a.write('bat.0.soc', 50, true);
        return a;
    };

    it('confirms control states written while it was stopped', async () => {
        const a = withBattery('bat.0.set');
        a.write(`${NS}.control.enabled`, false);
        a.write(`${NS}.control.switchThreshold`, 9999);
        a.write(`${NS}.control.externalStop`, false, true, 'system.adapter.mqtt.0');
        await a.onReady();
        assert.equal(a.settings.enabled, false);
        assert.partialDeepStrictEqual(own('control.enabled'), { val: false, ack: true });
        assert.partialDeepStrictEqual(own('control.switchThreshold'), { val: 1000, ack: true });
        assert.equal(own('control.externalStop')?.from, 'system.adapter.mqtt.0');
    });

    it('gives the self test buttons a confirmed value, without starting a test', async () => {
        const a = withBattery('bat.0.set');
        a.write(`${NS}.devices.A.test.start`, true);
        await a.onReady();
        await settle();
        assert.partialDeepStrictEqual(own('devices.A.test.start'), { val: false, ack: true });
        assert.partialDeepStrictEqual(own('devices.A.test.stop'), { val: false, ack: true });
        assert.equal(own('devices.A.test.state'), undefined);
    });

    it('takes a stop by the external watchdog while it starts, without a cycle on missing values', async () => {
        const a = withBattery('bat.0.set');
        FakeAdapter.objects.set('bat.0.set', { type: 'state', common: { type: 'number' } });
        a.write('bat.0.set', -300, true);
        a.onSubscribe = id => id === 'meter.0.power' && a.write(`${NS}.control.externalStop`, true, true, 'mqtt.0');
        await a.onReady();
        await settle();
        assert.equal(a.settings.externalStop, true);
        assert.deepEqual(a.foreignWrites, []);
        a.cycle();
        await settle();
        assert.deepEqual(a.foreignWrites, [['bat.0.set', 0]]);
    });

    it('sets the battery to 0 W when it stops', async () => {
        const a = withBattery('bat.0.set');
        FakeAdapter.objects.set('bat.0.set', { type: 'state', common: { type: 'number' } });
        await a.onReady();
        a.cycle();
        await settle();
        assert.ok(Number(own('devices.A.power')?.val) < 0);
        await new Promise<void>(r => void a.onUnload(r));
        assert.deepEqual(a.foreignWrites.at(-1), ['bat.0.set', 0]);
    });

    it('does not write a setpoint without object and controls the battery once it exists', async () => {
        const a = withBattery('modbus.0.set');
        await a.onReady();
        for (let i = 0; i < 3; i++) {
            a.cycle();
            await settle();
        }
        assert.deepEqual(a.foreignWrites, []);
        assert.equal(a.warnings.filter(w => w.includes('modbus.0.set')).length, 1);
        FakeAdapter.objects.set('modbus.0.set', { type: 'state', common: { type: 'number' } });
        a.cycle();
        await settle();
        assert.equal(a.foreignWrites.length, 1);
        assert.equal(a.foreignWrites[0][0], 'modbus.0.set');
        assert.ok(Number(a.foreignWrites[0][1]) < 0);
    });

    it('still sends a missing MQTT state as message, also in the direction test', async () => {
        const a = create();
        await a.writeOrPublish('mqtt.0.bat.set', 100);
        const message = (m: string): unknown => [
            'mqtt.0',
            'sendMessage2Client',
            { topic: 'bat/set', message: m, retain: false },
        ];
        assert.deepEqual(a.sent, [message('100')]);
        a.write(`${NS}.control.enabled`, false, true);
        const r = await a.directionTest('charge', { type: 'custom', setpointId: 'mqtt.0.bat.set' });
        assert.equal(r.result, 'result_testNoPower');
        assert.deepEqual(a.sent, [message('100'), message('100'), message('0')]);
        assert.deepEqual(a.foreignWrites, []);
    });

    describe('settings of a device on an own broker', () => {
        const props = new Map<string, unknown>();
        let a: FakeAdapter & Internals;
        const sent: unknown[] = [];

        beforeEach(() => {
            props.clear();
            sent.length = 0;
            a = create();
            a.subscribeStates('devices.*.control.*');
            const d = Object.create(ZendureIotDriver.prototype, {
                name: { value: 'A' },
                properties: { value: () => props },
                writeProperties: { value: (p: unknown) => sent.push(p) },
            }) as Internals['zendureDrivers'][number];
            a.zendureDrivers = [d];
        });

        const command = async (id: string, val: ioBroker.StateValue): Promise<State | undefined> => {
            a.write(`${NS}.${id}`, val);
            await settle();
            return own(id);
        };

        it('answers rejected commands', async () => {
            props.set('acMode', 2);
            assert.partialDeepStrictEqual(await command('devices.A.control.acMode', 1), { val: 2, ack: true });
            assert.partialDeepStrictEqual(await command('devices.A.control.batCalTime', 9999), {
                val: null,
                ack: true,
            });
            assert.partialDeepStrictEqual(await command('devices.B.control.lampSwitch', true), {
                val: null,
                ack: true,
            });
            assert.equal(a.warnings.length, 3);
            assert.deepEqual(sent, []);
        });

        it('confirms a value the device never reports right away', async () => {
            props.set('electricLevel', 50);
            assert.partialDeepStrictEqual(await command('devices.A.control.setFanmode', 1), { val: true, ack: true });
            assert.partialDeepStrictEqual(await command('devices.A.control.minSoc', 20), { val: 20, ack: true });
            assert.deepEqual(sent, [{ setFanmode: 1 }, { minSoc: 200 }]);
            assert.equal(a.timers.length, 0);
        });

        it('waits for the report, and goes back to the last value if none comes', async () => {
            props.set('lampSwitch', 0);
            assert.partialDeepStrictEqual(await command('devices.A.control.lampSwitch', true), {
                val: true,
                ack: false,
            });
            await command('devices.A.control.lampSwitch', true);
            assert.equal(a.timers.length, 1);
            props.set('lampSwitch', 1);
            await a.updateProperties(a.zendureDrivers[0], props);
            assert.equal(a.timers.length, 0);
            assert.partialDeepStrictEqual(own('devices.A.control.lampSwitch'), { val: true, ack: true });

            await command('devices.A.control.lampSwitch', false);
            a.timers[0].cb();
            assert.partialDeepStrictEqual(own('devices.A.control.lampSwitch'), { val: true, ack: true });
            // The answer that arrives late still wins.
            props.set('lampSwitch', 0);
            await a.updateProperties(a.zendureDrivers[0], props);
            assert.partialDeepStrictEqual(own('devices.A.control.lampSwitch'), { val: false, ack: true });
        });

        it('waits for the first report of a device', async () => {
            assert.equal((await command('devices.A.control.lampSwitch', true))?.ack, false);
            a.timers[0].cb();
            assert.partialDeepStrictEqual(own('devices.A.control.lampSwitch'), { val: null, ack: true });
        });
    });

    it('answers device settings written while it was stopped', async () => {
        const a = withBattery('bat.0.set');
        a.write(`${NS}.devices.B.control.lampSwitch`, true);
        a.write(`${NS}.devices.B.control.minSoc`, 10, true);
        a.write(`${NS}.devices.B.control.other`, 1);
        await a.onReady();
        assert.partialDeepStrictEqual(own('devices.B.control.lampSwitch'), { val: null, ack: true });
        assert.partialDeepStrictEqual(own('devices.B.control.minSoc'), { val: 10, ack: true });
        assert.partialDeepStrictEqual(own('devices.B.control.other'), { val: 1, ack: false });
    });
});
