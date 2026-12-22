/**
 * Zendure devices on an own MQTT broker ("cloud replacement", e.g. Mosquitto) instead of the Zendure cloud.
 *
 * The protocol knowledge here (topics, start sequence, time sync, units, power steps, flash protection) comes from
 * maxclaudi (https://forum.iobroker.net/topic/82263, https://forum.iobroker.net/topic/81079), who shared it for
 * this adapter. Thank you!
 *
 * The device talks JSON on its own topics:
 * - `/<productKey>/<deviceId>/properties/report`: values, partial updates (every 5 s on newer firmware)
 * - `iot/<productKey>/<deviceId>/properties/write`: commands `{"properties":{…}}`
 * - `iot/<productKey>/<deviceId>/properties/read`: `{"properties":["getAll"]}` asks for all values
 * - `/<productKey>/<deviceId>/time-sync` → `iot/<productKey>/<deviceId>/time-sync/reply`: the device has no clock
 *   of its own and asks for the time
 *
 * The ioBroker MQTT adapter (client to that broker) stores the reports as JSON text; commands are published via
 * its sendTo command "sendMessage2Client", so no states have to exist for the command topics.
 *
 * Instead of a second implementation of the control rules (relay protection, watchdog, SoC edges …), the bridge
 * translates the JSON into the same virtual state layout the app MQTT driver reads, and the commands of that
 * driver back into JSON. ZendureIotDriver is the app MQTT driver running on these virtual states.
 */

import type { ZendureDeviceConfig } from '../config';
import type { ControlParams } from '../params';
import type { ControlIo } from '../stateCache';
import type { DeviceStatus } from '../types';
import type { FailsafeCommand } from './driver';
import { belowMin, ZENDURE_MIN_W, ZendureMqttDriver } from './zendureMqtt';

/** Grid standards of the devices (property gridStandard), as listed by maxclaudi. */
/** Time after the first report until a missing smartMode counts as "not available" [ms]. */
const SMART_DECISION_MS = 60_000;

export const GRID_STANDARDS = [
    'Germany',
    'France',
    'Austria',
    'Switzerland',
    'Netherlands',
    'Spain',
    'Belgium',
    'Greece',
    'Denmark',
    'Italy',
] as const;

/** All values again after this time: keeps the device from going to standby and fills gaps (maxclaudi). */
const GET_ALL_MS = 15 * 60 * 1000;
/** No report for this long: ask for all values (every SILENT_RETRY_MS). */
const QUIET_MS = 30 * 1000;
/** While quiet, ask for all values this often. */
const SILENT_RETRY_MS = 30 * 1000;
/** No report for this long despite asking: the device counts as gone; a new start sequence follows. */
const SILENT_MS = 120 * 1000;
/** No answer to the requests this long after the first start sequence: the commands do not reach the device. */
const NO_ANSWER_MS = 90 * 1000;
/** The second step of the start sequence follows this fast (maxclaudi: at most 2 s). */
const START_STEP_MS = 500;

/** Prefix of the virtual (not existing) state ids the driver reads. */
const VIRTUAL = 'zendure-local';

/** Ids of the real MQTT states and the topics of one device. */
export interface IotTopics {
    /** MQTT adapter instance, e.g. "mqtt.3". */
    instance: string;
    productKey: string;
    deviceId: string;
}

/**
 * @param t device
 * @returns state id of the reports
 */
export function reportStateId(t: IotTopics): string {
    return `${t.instance}.${t.productKey}.${t.deviceId}.properties.report`;
}

/**
 * @param t device
 * @returns state id of the time requests of the device
 */
export function timeSyncStateId(t: IotTopics): string {
    return `${t.instance}.${t.productKey}.${t.deviceId}.time-sync`;
}

/**
 * Splits the value of a device selection "<instance>.<productKey>.<deviceId>".
 *
 * @param mqttBase "<instance>.<productKey>", e.g. "mqtt.3.2Qe7C9"
 * @param deviceId device id
 * @returns topics, null if the value does not fit
 */
export function iotTopics(mqttBase: string, deviceId: string): IotTopics | null {
    const parts = mqttBase.split('.');
    if (parts.length !== 3 || !parts[2] || !deviceId) {
        return null;
    }
    return { instance: `${parts[0]}.${parts[1]}`, productKey: parts[2], deviceId };
}

/** Power steps for devices on an own broker. */
export interface PowerSteps {
    /** Charge power step [W], e.g. 50 (ace 1500: 100). */
    chargeStepW: number;
    /** Discharge power step [W], e.g. 10. */
    dischargeStepW: number;
    /** Smallest power sent other than 0 [W]; many devices only control reliably from 50 W on. */
    minW: number;
}

/** Defaults after maxclaudi: 0 or at least 50 W, charging in 50 W steps, discharging in 10 W steps. */
export const DEFAULT_STEPS: PowerSteps = { chargeStepW: 50, dischargeStepW: 10, minW: ZENDURE_MIN_W };

/**
 * Rounds a charge power the way the device takes it: rounded down to the step, 0 or at least the minimum
 * (maxclaudi: many devices only control reliably from 50 W on; the ace 1500 only takes 100 W steps).
 *
 * @param w charge power [W]
 * @param steps power steps
 * @returns power to send
 */
export function roundCharge(w: number, steps: PowerSteps = DEFAULT_STEPS): number {
    if (!(w > 0)) {
        return 0;
    }
    if (w < steps.minW) {
        return belowMin(w, steps.minW);
    }
    const step = steps.chargeStepW > 0 ? steps.chargeStepW : 1;
    return Math.max(steps.minW, Math.floor(w / step) * step);
}

/**
 * Discharge values the firmware takes below 100 W (maxclaudi, forum 05.12.2026): only 0, 30, 60, 90 and 100;
 * other small values are changed by the device itself or lead to uncontrolled output.
 */
const LOW_DISCHARGE_W = [30, 60, 90, 100];

/**
 * Rounds a discharge power the way the device takes it: below 100 W one of 30/60/90/100 (or 0 under 15 W), above
 * rounded up to the step.
 *
 * @param w discharge power [W]
 * @param steps power steps
 * @returns power to send
 */
export function roundDischarge(w: number, steps: PowerSteps = DEFAULT_STEPS): number {
    if (!(w > 0)) {
        return 0;
    }
    if (w < 100) {
        return w < LOW_DISCHARGE_W[0] / 2 ? 0 : (LOW_DISCHARGE_W.find(v => v >= w) ?? 100);
    }
    const step = steps.dischargeStepW > 0 ? steps.dischargeStepW : 1;
    return Math.ceil(w / step) * step;
}

/** Report of the device as JSON. */
interface Report {
    properties?: Record<string, unknown>;
    packData?: Record<string, unknown>[];
}

/** Text of the pack and battery states 0/1/2. */
const PACK_STATE = ['idle', 'charging', 'discharging'];

/**
 * @param v raw value
 * @returns the number or NaN
 */
function num(v: unknown): number {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : NaN;
}

/**
 * Translates one value of the device into the form of the app MQTT states the driver reads.
 *
 * @param key property name
 * @param v raw value
 * @returns value for the virtual state, undefined to leave it out
 */
export function translateProperty(key: string, v: unknown): ioBroker.StateValue | undefined {
    const n = num(v);
    switch (key) {
        case 'acMode':
            return n === 1 ? 'Input mode' : n === 2 ? 'Output mode' : undefined;
        case 'smartMode':
            return n === 1 ? 'ON' : n === 0 ? 'OFF' : undefined;
        case 'minSoc':
        case 'socSet':
            // the device counts in 0.1 % (95 % = 950)
            return Number.isNaN(n) ? undefined : n / 10;
        case 'heatState':
            return n === 1 ? 'heating' : n === 0 ? 'off' : undefined;
        case 'packState':
            return PACK_STATE[n] ?? (Number.isNaN(n) ? undefined : String(n));
        case 'electricLevel':
        case 'inputLimit':
        case 'outputLimit':
        case 'inverseMaxPower':
        case 'packInputPower':
        case 'outputPackPower':
        case 'gridInputPower':
        case 'outputHomePower':
        case 'solarInputPower':
        case 'packNum':
        case 'hyperTmp':
        case 'remainOutTime':
        case 'pass':
        case 'socStatus':
            return Number.isNaN(n) ? undefined : n;
        default:
            return undefined;
    }
}

/**
 * Translates one value of a battery pack.
 *
 * @param key field name
 * @param v raw value
 * @returns value in the units the driver expects, undefined to leave it out
 */
export function translatePackField(key: string, v: unknown): ioBroker.StateValue | undefined {
    const n = num(v);
    switch (key) {
        case 'socLevel':
        case 'power':
        case 'maxTemp':
            return Number.isNaN(n) ? undefined : n;
        case 'state':
            return PACK_STATE[n] ?? (Number.isNaN(n) ? undefined : String(n));
        case 'minVol':
        case 'maxVol':
        case 'totalVol':
            // 0.01 V
            return Number.isNaN(n) ? undefined : n / 100;
        case 'batcur':
            // 0.1 A as unsigned 16 bit
            return Number.isNaN(n) ? undefined : (n > 32767 ? n - 65536 : n) / 10;
        case 'softVersion':
            return typeof v === 'string' || typeof v === 'number' ? String(v) : undefined;
        default:
            return undefined;
    }
}

/**
 * @param date time
 * @returns offset of the local time zone, e.g. "+01:00"
 */
export function zoneOffset(date: Date): string {
    const min = -date.getTimezoneOffset();
    const abs = Math.abs(min);
    return `${min < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** Sends a message to a topic via the MQTT adapter. */
export type Publish = (instance: string, topic: string, message: string) => void;

/**
 * Timers of the adapter (this.setTimeout / this.clearTimeout), so they end with the adapter instance.
 */
export interface Timers {
    /** starts a one-shot timer */
    start(cb: () => void, ms: number): unknown;
    /** stops a timer */
    stop(handle: unknown): void;
}

/**
 * Translates between the JSON of the device and the virtual app MQTT layout of the driver.
 */
export class ZendureIotBridge {
    /** Virtual MQTT prefix and device id for the driver. */
    public readonly virtualBase: string;
    private readonly props = new Map<string, unknown>();
    private readonly packSns = new Set<string>();
    private lastReportTs = 0;
    private lastTimeSyncTs = 0;
    private lastGetAll = 0;
    private started = false;
    private startPending = false;
    private pending: Record<string, number> | null = null;
    private silentReported = false;
    /** Time of the first start sequence, 0 before. */
    private firstStartTs = 0;
    /** "Reports, but no answer" was logged. */
    private noAnswerReported = false;
    private firstReportSeen = false;
    private firstReportPending = false;
    private firstReportTs = 0;
    private handles = new Set<unknown>();
    private listener: ((props: ReadonlyMap<string, unknown>) => void) | undefined;
    /** Virtual state ids of the properties the app MQTT layout names differently (built once, used per report). */
    private readonly idOf: ReadonlyMap<string, string>;

    /**
     * @param t device
     * @param io state access and logging (the shared cache receives the virtual states)
     * @param publish sends a message via the MQTT adapter
     * @param name device name for log lines
     * @param gridStandard grid standard (index of GRID_STANDARDS)
     * @param maxDischargeW configured maximum discharge (0 = device value), used if the device does not report its own
     * @param timers timers of the adapter
     * @param steps smallest power and power steps
     */
    public constructor(
        private readonly t: IotTopics,
        private readonly io: ControlIo,
        private readonly publish: Publish,
        private readonly name: string,
        private readonly gridStandard: number,
        private readonly maxDischargeW: number,
        private readonly timers: Timers,
        private readonly steps: PowerSteps = DEFAULT_STEPS,
    ) {
        this.virtualBase = `${VIRTUAL}.${t.instance.replace('.', '_')}.${t.productKey}`;
        io.cache.queue(reportStateId(t));
        const b = this.virtualBase;
        const d = t.deviceId;
        this.idOf = new Map([
            ['acMode', `${b}.select.${d}.acMode`],
            ['smartMode', `${b}.switch.${d}.smartMode`],
            ['inputLimit', `${b}.number.${d}.inputLimit`],
            ['outputLimit', `${b}.number.${d}.outputLimit`],
            ['inverseMaxPower', `${b}.number.${d}.inverseMaxPower`],
            ['minSoc', `${b}.number.${d}.minSoc`],
            ['socSet', `${b}.number.${d}.socSet`],
        ]);
    }

    /** @returns the real states to subscribe */
    public stateIds(): string[] {
        return [reportStateId(this.t), timeSyncStateId(this.t)];
    }

    /** @returns serial numbers of the packs seen in the reports */
    public packs(): string[] {
        return [...this.packSns].sort();
    }

    /**
     * @param id state id
     * @returns true if the id is one of the virtual states of this device
     */
    public owns(id: string): boolean {
        return id.startsWith(`${this.virtualBase}.`);
    }

    /**
     * Reads new reports and time requests from the cache. Called every cycle.
     *
     * @param now time [ms]
     */
    public sync(now: number): void {
        const c = this.io.cache;
        const repId = reportStateId(this.t);
        // Every report counts: the answer to getAll comes as several messages on the same topic within a few
        // milliseconds (packs first, then the main values) - reading only the latest value lost the main values.
        const queued = c.drain(repId);
        const rep = c.get(repId);
        const reports = queued.length ? queued : rep && rep.ts > this.lastReportTs ? [rep] : [];
        for (const r of reports) {
            if (typeof r.val === 'string') {
                this.lastReportTs = Math.max(this.lastReportTs, r.ts);
                this.onReport(r.val, now);
            }
        }
        const ts = c.get(timeSyncStateId(this.t));
        if (ts && ts.ts > this.lastTimeSyncTs) {
            const first = this.lastTimeSyncTs === 0 && now - ts.ts > 10_000;
            this.lastTimeSyncTs = ts.ts;
            // An old request from before the start is not answered again.
            if (!first) {
                this.answerTime(now);
            }
        }
        this.checkSilence(now);
    }

    /**
     * Slow refresh (every 2 min): all values every 15 min, the start sequence when needed.
     *
     * @param now time [ms]
     */
    public refresh(now: number): void {
        if (now - this.lastGetAll >= GET_ALL_MS) {
            this.getAll(now);
        }
    }

    /**
     * Translates a command of the driver (app MQTT set state) into a JSON command. Commands of one cycle are
     * sent together.
     *
     * @param id virtual set state
     * @param val value
     */
    public write(id: string, val: ioBroker.StateValue): void {
        const d = this.t.deviceId;
        const b = this.virtualBase;
        let key = '';
        let v = NaN;
        if (id === `${b}.select.${d}.acMode.set`) {
            key = 'acMode';
            v = String(val).toLowerCase().includes('input')
                ? 1
                : String(val).toLowerCase().includes('output')
                  ? 2
                  : NaN;
        } else if (id === `${b}.number.${d}.inputLimit.set`) {
            key = 'inputLimit';
            v = roundCharge(Number(val), this.steps);
        } else if (id === `${b}.number.${d}.outputLimit.set`) {
            key = 'outputLimit';
            v = roundDischarge(Number(val), this.steps);
        } else if (id === `${b}.switch.${d}.smartMode.set`) {
            key = 'smartMode';
            v = String(val).toUpperCase() === 'ON' ? 1 : 0;
        }
        if (!key || Number.isNaN(v)) {
            this.io.log.debug(`iotWrite_${this.name}`, `${this.name}: command ${id}=${String(val)} not translated`);
            return;
        }
        // The driver compares the feedback with the command: it has to see the rounded value the device gets.
        this.io.cache.setLocal(id, key === 'acMode' ? String(val) : key === 'smartMode' ? String(val) : v);
        if (!this.pending) {
            this.pending = {};
            queueMicrotask(() => this.flush());
        }
        this.pending[key] = v;
    }

    /**
     * @param cb called after every report with all properties seen so far
     */
    public onProperties(cb: (props: ReadonlyMap<string, unknown>) => void): void {
        this.listener = cb;
    }

    /** @returns all properties seen so far */
    public properties(): ReadonlyMap<string, unknown> {
        return this.props;
    }

    /**
     * A single report may be partial; the full answer to getAll comes within the first minute.
     *
     * @param now time [ms]
     * @returns true/false once known, undefined while the first minute after the first report runs
     */
    public hasSmartMode(now: number): boolean | undefined {
        if (this.props.has('smartMode')) {
            return true;
        }
        return this.firstReportSeen && now - this.firstReportTs >= SMART_DECISION_MS ? false : undefined;
    }

    /**
     * Sends values chosen by the user (devices.<name>.control). Charge and discharge power are rounded like the
     * commands of the control, so the device gets values it accepts.
     *
     * @param p raw device values
     */
    public writeProperties(p: Record<string, number>): void {
        const out = { ...p };
        if (out.inputLimit !== undefined) {
            out.inputLimit = roundCharge(out.inputLimit, this.steps);
        }
        if (out.outputLimit !== undefined) {
            out.outputLimit = roundDischarge(out.outputLimit, this.steps);
        }
        this.send('properties/write', { properties: out });
    }

    /**
     * Sets charge or discharge power by hand: negative = charge, positive = discharge, 0 = stop.
     *
     * @param w power [W]
     */
    public manualPower(w: number): void {
        if (w < 0) {
            this.writeProperties({ acMode: 1, outputLimit: 0, inputLimit: -w });
        } else if (w > 0) {
            this.writeProperties({ acMode: 2, inputLimit: 0, outputLimit: w });
        } else {
            this.writeProperties({ inputLimit: 0, outputLimit: 0 });
        }
    }

    /** @returns true once after the first report (the driver then reads the maximum power of the device) */
    public takeFirstReport(): boolean {
        const r = this.firstReportPending;
        this.firstReportPending = false;
        return r;
    }

    /** @returns true once the device has reported */
    public hasReported(): boolean {
        return this.firstReportSeen;
    }

    /** Stops the timers (adapter stop). */
    public dispose(): void {
        this.handles.forEach(h => this.timers.stop(h));
        this.handles.clear();
    }

    /** Sends the commands collected in this cycle as one JSON. */
    private flush(): void {
        const p = this.pending;
        this.pending = null;
        if (p && Object.keys(p).length) {
            this.send('properties/write', { properties: p });
        }
    }

    /** @returns the MQTT command that sets the device to 0 W (for an external watchdog) */
    public failsafeCommand(): { topic: string; payload: string } {
        return {
            topic: `iot/${this.t.productKey}/${this.t.deviceId}/properties/write`,
            payload: JSON.stringify({ properties: { outputLimit: 0, inputLimit: 0 } }),
        };
    }

    /**
     * @param path topic below iot/<productKey>/<deviceId>/
     * @param body JSON body
     */
    private send(path: string, body: unknown): void {
        const topic = `iot/${this.t.productKey}/${this.t.deviceId}/${path}`;
        const text = JSON.stringify(body);
        // For testers: every message to the device appears in the debug log.
        this.io.log.debug(`iotTx_${this.name}_${path}`, `${this.name}: -> ${topic} ${text}`);
        this.publish(this.t.instance, topic, text);
    }

    /**
     * @param now time [ms]
     */
    private getAll(now: number): void {
        this.lastGetAll = now;
        this.send('properties/read', { properties: ['getAll'] });
    }

    /**
     * Answers a time request: the device has no clock of its own and would drift or start at 1970 without the
     * cloud (maxclaudi).
     *
     * @param now time [ms]
     */
    private answerTime(now: number): void {
        this.send('time-sync/reply', {
            zoneOffset: zoneOffset(new Date(now)),
            messageId: 10,
            timestamp: Math.floor(now / 1000),
        });
    }

    /**
     * Starts the regular reports of the device. After connecting it does not report every 5 s by itself; a write
     * with timestamp, messageId and deviceId starts the timer. maxclaudi's sequence uses outputLimit 200 for that and
     * sets it back right away (at most 2 s later) so nothing is fed in unintentionally; here the second step sets
     * the current command again (0 W if none) and smartMode on.
     *
     * @param now time [ms]
     */
    private start(now: number): void {
        this.started = true;
        if (this.firstStartTs === 0) {
            this.firstStartTs = now;
        }
        const inverter = num(this.props.get('inverseMaxPower'));
        const max = inverter > 0 ? inverter : this.maxDischargeW > 0 ? this.maxDischargeW : NaN;
        const properties: Record<string, number> = { gridStandard: this.gridStandard, outputLimit: 200 };
        // inverseMaxPower is the inverter limit set in the app (e.g. 800 W for a balcony power plant); only the
        // known value is sent again, never a guessed one.
        if (!Number.isNaN(max)) {
            properties.inverseMaxPower = max;
        }
        this.send('properties/write', {
            timestamp: Math.floor(now / 1000),
            messageId: 10,
            deviceId: this.t.deviceId,
            properties,
        });
        this.startPending = true;
        const timer = this.timers.start(() => {
            this.handles.delete(timer);
            this.startPending = false;
            const current = this.io.cache.num(`${this.virtualBase}.number.${this.t.deviceId}.outputLimit.set`, 0);
            this.send('properties/write', {
                // A device known to have no smartMode does not get it.
                properties: {
                    outputLimit: roundDischarge(current, this.steps),
                    ...(this.hasSmartMode(Date.now()) === false ? {} : { smartMode: 1 }),
                },
            });
        }, START_STEP_MS);
        this.handles.add(timer);
        this.io.log.info(`${this.name}: start sequence sent (regular reports every 5 s).`);
    }

    /**
     * Notes the time of the last report and handles a silent device.
     *
     * @param now time [ms]
     */
    private checkSilence(now: number): void {
        this.checkAnswer(now);
        const avail = `${this.virtualBase}.${this.t.deviceId}.availability`;
        const quietFor = this.lastReportTs === 0 ? Infinity : now - this.lastReportTs;
        if (quietFor > QUIET_MS && now - this.lastGetAll >= SILENT_RETRY_MS) {
            this.getAll(now);
        }
        if (quietFor > SILENT_MS) {
            if (this.io.cache.text(avail) !== 'offline') {
                this.io.cache.update(avail, { val: 'offline', ts: now, lc: now, ack: true, from: '', q: 0 });
            }
            // A device that reconnects needs the start sequence again.
            this.started = false;
            if (this.lastReportTs > 0 && !this.silentReported) {
                this.silentReported = true;
                this.io.log.warn(
                    `iotSilent_${this.name}`,
                    `${this.name}: no report from the device for ${Math.round(SILENT_MS / 1000)} s - is it connected to the broker and does the MQTT adapter subscribe /${this.t.productKey}/${this.t.deviceId}/#?`,
                );
            }
        }
    }

    /**
     * Warns once if the device reports, but never answers the requests: its own reports only carry changed
     * values, while the answer to "getAll" carries acMode and the limits. Seen with a device behind an external
     * broker (MQTT adapter as client) - the requests did not arrive in a form the device took.
     *
     * @param now time [ms]
     */
    private checkAnswer(now: number): void {
        const answered = this.props.has('outputLimit') || this.props.has('acMode') || this.props.has('inputLimit');
        if (answered || this.noAnswerReported || this.firstStartTs === 0 || this.lastReportTs === 0) {
            return;
        }
        if (now - this.firstStartTs > NO_ANSWER_MS) {
            this.noAnswerReported = true;
            this.io.log.warn(
                `iotNoAnswer_${this.name}`,
                `${this.name}: the device sends reports, but does not answer the requests of the adapter (no acMode/outputLimit after getAll). Check with an MQTT tool that iot/${this.t.productKey}/${this.t.deviceId}/properties/read arrives as plain JSON {"properties":["getAll"]}; with the MQTT adapter as client, the option to send state objects must be off.`,
            );
        }
    }

    /**
     * Takes a report into the virtual states.
     *
     * @param text JSON text of the report
     * @param now time [ms]
     */
    private onReport(text: string, now: number): void {
        let r: Report;
        try {
            r = JSON.parse(text) as Report;
        } catch {
            this.io.log.debug(`iotParse_${this.name}`, `${this.name}: report is no JSON`);
            return;
        }
        this.io.log.debug(
            `iotRx_${this.name}`,
            `${this.name}: <- report ${Object.entries(r.properties ?? {})
                .map(([k, v]) => `${k}=${String(v as string)}`)
                .join(' ')}${r.packData?.length ? ` packs=${r.packData.length}` : ''}`,
        );
        const c = this.io.cache;
        const d = this.t.deviceId;
        const b = this.virtualBase;
        const set = (id: string, val: ioBroker.StateValue): void => {
            const old = c.get(id);
            c.update(id, { val, ts: now, lc: old && old.val === val ? old.lc : now, ack: true, from: '', q: 0 });
        };
        if (this.silentReported) {
            this.silentReported = false;
            this.io.log.warn(`iotSilent_${this.name}`, '', `${this.name}: reports again.`);
        }
        set(`${b}.${d}.availability`, 'online');
        const idOf = this.idOf;
        for (const [key, raw] of Object.entries(r.properties ?? {})) {
            this.props.set(key, raw);
            const v = translateProperty(key, raw);
            if (v !== undefined) {
                set(idOf.get(key) ?? `${b}.sensor.${d}.${key}`, v);
            }
        }
        for (const pack of r.packData ?? []) {
            const sn = typeof pack.sn === 'string' ? pack.sn : '';
            // The serial goes into object ids, so only plain serials are taken.
            if (!/^[A-Za-z0-9_-]+$/.test(sn)) {
                continue;
            }
            this.packSns.add(sn);
            for (const [key, raw] of Object.entries(pack)) {
                const v = translatePackField(key, raw);
                if (v !== undefined) {
                    set(`${b}.sensor.${sn}.${sn}_${key}`, v);
                }
            }
        }
        this.describe(now);
        this.listener?.(this.props);
        if (!this.firstReportSeen) {
            this.firstReportTs = now;
            this.firstReportSeen = true;
            this.firstReportPending = true;
        }
        if (!this.started && !this.startPending) {
            this.start(now);
        }
    }

    /**
     * Writes the virtual device description the driver reads for model, firmware and maximum power.
     *
     * @param now time [ms]
     */
    private describe(now: number): void {
        const d = this.t.deviceId;
        const ha = `${this.virtualBase.split('.').slice(0, 2).join('.')}.homeassistant.number.${d}`;
        const product = this.props.get('product');
        const firmware = this.props.get('masterSoftVersion') ?? this.props.get('softVersion');
        const dev = {
            mdl: typeof product === 'string' && product ? product : `Zendure ${this.t.productKey}`,
            sw_version: typeof firmware === 'string' || typeof firmware === 'number' ? String(firmware) : '',
        };
        const charge = num(this.props.get('chargeMaxLimit'));
        const discharge = num(this.props.get('inverseMaxPower'));
        const write = (id: string, max: number): void => {
            const val = JSON.stringify(Number.isNaN(max) || max <= 0 ? { dev } : { max, dev });
            if (this.io.cache.text(id) !== val) {
                this.io.cache.update(id, { val, ts: now, lc: now, ack: true, from: '', q: 0 });
            }
        };
        write(`${ha}_inputLimit.config`, charge);
        write(`${ha}_outputLimit.config`, discharge);
    }
}

/**
 * A Zendure device on an own MQTT broker: the app MQTT driver on the virtual states of a ZendureIotBridge.
 */
export class ZendureIotDriver extends ZendureMqttDriver {
    private readonly bridge: ZendureIotBridge;
    /** Smallest step the device is sent (minimum or power step, whichever is larger) [W]. */
    private readonly coarsestW: number;
    private readonly steps: PowerSteps;

    /**
     * @param cfg device configuration (mqttBase "<instance>.<productKey>", deviceId)
     * @param io state access and logging
     * @param params tuning
     * @param publish sends a message via the MQTT adapter
     * @param gridStandard grid standard (index of GRID_STANDARDS)
     * @param timers timers of the adapter
     * @param steps power steps
     */
    public constructor(
        cfg: ZendureDeviceConfig,
        io: ControlIo,
        params: ControlParams,
        publish: Publish,
        gridStandard: number,
        timers: Timers,
        steps: PowerSteps = DEFAULT_STEPS,
    ) {
        const t = iotTopics(cfg.mqttBase, cfg.deviceId);
        if (!t) {
            throw new Error(`${cfg.name}: "${cfg.device}" is no device on an own broker`);
        }
        // The bridge is created before super() can run, so it gets the real io and the driver a routed one.
        const holder: { bridge?: ZendureIotBridge } = {};
        const routed: ControlIo = {
            cache: io.cache,
            log: io.log,
            write: (id, val) => (holder.bridge?.owns(id) ? holder.bridge.write(id, val) : io.write(id, val)),
        };
        const bridge = new ZendureIotBridge(t, io, publish, cfg.name, gridStandard, cfg.maxDischargeW, timers, steps);
        holder.bridge = bridge;
        super({ ...cfg, mqttBase: bridge.virtualBase }, routed, params);
        this.bridge = bridge;
        this.coarsestW = Math.max(steps.minW, steps.chargeStepW, steps.dischargeStepW);
        this.steps = steps;
    }

    /**
     * The bridge rounds every limit to the device's steps (and stores the rounded value as feedback); the driver
     * has to compare against the same rounding, otherwise e.g. 145 W -> 100 W is resent every cycle.
     *
     * @param w wanted limit [W], ≥ 0
     * @param charge true for inputLimit, false for outputLimit
     * @returns limit the device will hold [W]
     */
    protected override quantize(w: number, charge: boolean): number {
        return charge ? roundCharge(w, this.steps) : roundDischarge(w, this.steps);
    }

    /** Commands go out via the bridge as JSON, not via states of the MQTT adapter. */
    public override commandStateIds(): string[] {
        return [];
    }

    /** @inheritdoc */
    public override get minPowerW(): number {
        return this.coarsestW;
    }

    /** Powers go out in fixed steps here (see roundCharge/roundDischarge), a search of a few watts makes no sense. */
    public override get probesMinPower(): boolean {
        return false;
    }

    /** @inheritdoc */
    public override stateIds(): string[] {
        // Only the real states are subscribed; the virtual ones are filled by the bridge.
        return this.bridge.stateIds();
    }

    /** @inheritdoc */
    public override failsafeCommands(): FailsafeCommand[] {
        // The device takes its commands only as JSON on its own topic, not via the virtual states.
        return [this.bridge.failsafeCommand()];
    }

    /** @inheritdoc */
    public override packStateIds(): string[] {
        return [];
    }

    /**
     * @param cb called after every report with all properties seen so far
     */
    public onProperties(cb: (props: ReadonlyMap<string, unknown>) => void): void {
        this.bridge.onProperties(cb);
    }

    /** @returns all properties seen so far */
    public properties(): ReadonlyMap<string, unknown> {
        return this.bridge.properties();
    }

    /**
     * @param p raw device values chosen by the user
     */
    public writeProperties(p: Record<string, number>): void {
        this.bridge.writeProperties(p);
    }

    /**
     * @param w power by hand [W], negative = charge, positive = discharge
     */
    public manualPower(w: number): void {
        this.bridge.manualPower(w);
    }

    /** @returns serial numbers of the packs seen in the reports */
    public reportedPacks(): string[] {
        return this.bridge.packs();
    }

    /** @inheritdoc */
    public override refresh(): void {
        this.bridge.refresh(Date.now());
        // Before the first report the device description is missing; reading it then would only warn.
        if (this.bridge.hasReported()) {
            super.refresh();
        }
    }

    /** @inheritdoc */
    public override checkFeedback(): void {
        this.sync();
        super.checkFeedback();
    }

    /** @inheritdoc */
    public override status(): DeviceStatus {
        this.sync();
        return super.status();
    }

    /** @inheritdoc */
    protected override smartModeMissing(): boolean {
        return this.bridge.hasSmartMode(Date.now()) === false;
    }

    /** Takes new reports; after the first one the maximum power and smartMode are read. */
    private sync(): void {
        this.bridge.sync(Date.now());
        this.updateFlashSaving();
        if (this.bridge.takeFirstReport()) {
            super.refresh();
        }
    }

    /** Stops the timers of the bridge. */
    public dispose(): void {
        this.bridge.dispose();
    }
}
