import { parseCapacityWh } from '../capacity';
import * as http from 'node:http';
import { normPriority, type ZendureDeviceConfig } from '../config';
import type { ControlParams } from '../params';
import type { ControlIo } from '../stateCache';
import type { ApplyResult, DeviceDirection, DeviceInfo, DeviceStatus, PackInfo } from '../types';
import { type BatteryDriver, type FailsafeCommand, toCelsius } from './driver';

/** AC modes as reported by the Zendure MQTT bridge. */
const AC_INPUT = 'Input mode';
const AC_OUTPUT = 'Output mode';

/** Fallback power if the device description is missing [W]. */
const DEFAULT_MAX_W = 2400;

/** The BMS may stop this close to the SoC limit already (field: 0 W at 99 % despite a 3000 W charge command) [%]. */
const EDGE_MARGIN_PCT = 2;
/**
 * Devices without smartMode write every command to their flash (older models like Hyper 2000 or ACE 1500, maxclaudi).
 * For them commands are sent at most this often and only for bigger changes; users in the forum run such devices
 * with about 20 s and 30 W.
 */
export const FLASH_MIN_WRITE_MS = 20_000;

/** Smallest power sent other than 0 [W]: the firmware states "Min output 50 W" (device web page). */
export const ZENDURE_MIN_W = 50;

/**
 * Below the minimum power: 0 or the minimum, whichever is nearer.
 *
 * @param w power [W], > 0
 * @param minW minimum power
 * @returns 0 or minW
 */
export function belowMin(w: number, minW: number): number {
    return w * 2 >= minW ? minW : 0;
}
/** Smallest change that is sent to a device without smartMode [W]. */
export const FLASH_THRESHOLD_W = 30;

/** Texts of the bypass state that mean "on". */
const BYPASS_ON = new Set(['yes', 'on', '1', 'true']);

/** Values of the local REST interface (GET /properties/report) the driver uses. */
export interface RestReport {
    /** Charge limit set in the app [W], NaN if missing. */
    chargeMaxLimitW: number;
    /** smartMode on the device (true = settings in RAM), undefined if not reported. */
    smartMode: boolean | undefined;
}

/**
 * Picks the used values from the answer of the local REST interface.
 *
 * @param body response text
 * @returns the values; throws if the text is no JSON
 */
export function parseRestReport(body: string): RestReport {
    const j = JSON.parse(body) as { properties?: { chargeMaxLimit?: unknown; smartMode?: unknown } };
    const w = Number(j.properties?.chargeMaxLimit);
    const sm = j.properties?.smartMode;
    return {
        chargeMaxLimitW: w > 0 ? w : NaN,
        smartMode:
            sm === 1 || sm === '1' || sm === true ? true : sm === 0 || sm === '0' || sm === false ? false : undefined,
    };
}

/** Values of the local RPC interface (POST /rpc, firmware with web page) the driver uses. */
export interface RpcValues {
    /** Energy charged from the grid [kWh], NaN if missing. */
    fromGridKwh: number;
    /** Energy delivered to the house [kWh], NaN if missing. */
    toHomeKwh: number;
}

/**
 * Picks the energy counters from the answer of Energy.GetLedger. The device counts in watt milliseconds
 * (valueMs), as a string because the numbers get large.
 *
 * @param body response text
 * @returns the counters; throws if the text is no JSON
 */
export function parseLedger(body: string): RpcValues {
    const j = JSON.parse(body) as { channels?: { name?: unknown; valueMs?: unknown }[] };
    const kwh = (name: string): number => {
        const ch = Array.isArray(j.channels) ? j.channels.find(c => c?.name === name) : undefined;
        const ms = Number(ch?.valueMs);
        return Number.isFinite(ms) && ms >= 0 ? ms / 3.6e9 : NaN;
    };
    return { fromGridKwh: kwh('gridInput'), toHomeKwh: kwh('outputHome') };
}

/**
 * Picks the error list from the answer of Device.GetError.
 *
 * @param body response text
 * @returns short text of the reported errors, "" if there are none; throws if the text is no JSON
 */
export function parseErrors(body: string): string {
    const j = JSON.parse(body) as { errorCount?: unknown; data?: unknown };
    const list = Array.isArray(j.data) ? j.data : [];
    const count = Math.max(Number(j.errorCount) || 0, list.length);
    if (count === 0) {
        return '';
    }
    // The meaning of the codes is not documented - pass them on unchanged, shortened.
    const text = JSON.stringify(list);
    return `${count} (${text.length > 200 ? `${text.substring(0, 200)}…` : text})`;
}

/**
 * Picks the uptime from the answer of Sys.GetStatus.
 *
 * @param body response text
 * @returns uptime [s], NaN if missing; throws if the text is no JSON
 */
export function parseUptime(body: string): number {
    const j = JSON.parse(body) as { uptimeS?: unknown };
    const s = Number(j.uptimeS);
    return Number.isFinite(s) && s >= 0 ? s : NaN;
}

/**
 * Builds the state ids of a Zendure device in the local MQTT tree (format of the Zendure app).
 *
 * @param b MQTT prefix of the device, e.g. "mqtt.0.Zendure"
 * @param d device id
 * @returns all state ids of the device
 */
function buildIds(
    b: string,
    d: string,
): Record<
    | 'acMode'
    | 'acModeSet'
    | 'acModeAvailability'
    | 'availability'
    | 'input'
    | 'inputSet'
    | 'output'
    | 'outputSet'
    | 'inverterMax'
    | 'soc'
    | 'minSoc'
    | 'maxSoc'
    | 'packOut'
    | 'packIn'
    | 'gridIn'
    | 'homeOut'
    | 'packNum'
    | 'temp'
    | 'socStatus'
    | 'solar'
    | 'backflow'
    | 'smart'
    | 'smartSet'
    | 'haCharge'
    | 'haDischarge'
    | 'heatState'
    | 'bypass'
    | 'packState'
    | 'remainOut',
    string
> {
    // The local MQTT tree has no state for the hardware maximum, only the MQTT discovery of the app description the
    // device publishes itself ("max" of inputLimit/outputLimit). It lives below the MQTT instance, not the prefix.
    const ha = `${b.split('.').slice(0, 2).join('.')}.homeassistant.number.${d}`;
    return {
        acMode: `${b}.select.${d}.acMode`,
        acModeSet: `${b}.select.${d}.acMode.set`,
        acModeAvailability: `${b}.select.${d}.acMode.availability`,
        availability: `${b}.${d}.availability`,
        input: `${b}.number.${d}.inputLimit`,
        inputSet: `${b}.number.${d}.inputLimit.set`,
        output: `${b}.number.${d}.outputLimit`,
        outputSet: `${b}.number.${d}.outputLimit.set`,
        inverterMax: `${b}.number.${d}.inverseMaxPower`,
        soc: `${b}.sensor.${d}.electricLevel`,
        minSoc: `${b}.number.${d}.minSoc`,
        maxSoc: `${b}.number.${d}.socSet`,
        packOut: `${b}.sensor.${d}.packInputPower`,
        packIn: `${b}.sensor.${d}.outputPackPower`,
        gridIn: `${b}.sensor.${d}.gridInputPower`,
        homeOut: `${b}.sensor.${d}.outputHomePower`,
        packNum: `${b}.sensor.${d}.packNum`,
        temp: `${b}.sensor.${d}.hyperTmp`,
        socStatus: `${b}.sensor.${d}.socStatus`,
        solar: `${b}.sensor.${d}.solarInputPower`,
        backflow: `${b}.select.${d}.gridReverse`,
        smart: `${b}.switch.${d}.smartMode`,
        smartSet: `${b}.switch.${d}.smartMode.set`,
        haCharge: `${ha}_inputLimit.config`,
        haDischarge: `${ha}_outputLimit.config`,
        heatState: `${b}.sensor.${d}.heatState`,
        bypass: `${b}.sensor.${d}.pass`,
        packState: `${b}.sensor.${d}.packState`,
        remainOut: `${b}.sensor.${d}.remainOutTime`,
    };
}

/** Fields the device reports per battery pack. */
const PACK_FIELDS = ['socLevel', 'power', 'state', 'maxTemp', 'minVol', 'maxVol', 'totalVol', 'batcur', 'softVersion'];

/** Packs without a new value for this long are not shown (e.g. packs of a device that was replaced). */
const PACK_STALE_MS = 24 * 60 * 60 * 1000;

/**
 * Finds the packs of a device in the MQTT discovery of the app. The pack folders below sensor.* carry no link to
 * their device, and their serial numbers look alike; only the discovery says which device a pack belongs to
 * ("dev.ids").
 *
 * @param configs states of <MQTT instance>.homeassistant.sensor.*_socLevel.config
 * @param deviceId serial number of the device
 * @returns serial numbers of its packs
 */
export function packsFromDiscovery(
    configs: Record<string, ioBroker.State | null | undefined>,
    deviceId: string,
): string[] {
    const packs = new Set<string>();
    for (const state of Object.values(configs)) {
        if (!state || typeof state.val !== 'string') {
            continue;
        }
        try {
            const c = JSON.parse(state.val) as { dev?: { ids?: string | string[] }; stat_t?: unknown };
            const raw = c.dev?.ids;
            const ids = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
            // stat_t: Zendure/sensor/<pack serial>/<pack serial>_socLevel
            const m = typeof c.stat_t === 'string' ? /\/sensor\/([^/]+)\/\1_socLevel$/.exec(c.stat_t) : null;
            // The serial goes into object ids, so only plain serials are taken.
            if (m?.[1] && /^[A-Za-z0-9_-]+$/.test(m[1]) && ids.includes(deviceId) && m[1] !== deviceId) {
                packs.add(m[1]);
            }
        } catch {
            // not a discovery message of a pack - ignore
        }
    }
    return [...packs].sort();
}

/**
 * @param val raw AC mode text
 * @returns the AC mode or null if unknown
 */
function normalizeAcMode(val: string): typeof AC_INPUT | typeof AC_OUTPUT | null {
    const v = val.toLowerCase();
    return v.includes('input') ? AC_INPUT : v.includes('output') ? AC_OUTPUT : null;
}

/**
 * A Zendure device (SolarFlow 2400 AC / AC+, 800 Pro, Hyper 2000 …) via local MQTT. Charges in "Input mode" with
 * inputLimit, discharges in "Output mode" with outputLimit; switching the mode switches a relay, which is only
 * done without load.
 */
export class ZendureMqttDriver implements BatteryDriver {
    public readonly name: string;
    public readonly priority: number;
    public hwChargeW = DEFAULT_MAX_W;
    public hwDischargeW = DEFAULT_MAX_W;
    public appliedW = 0;

    private readonly id: ReturnType<typeof buildIds>;
    private lastModeSwitch = 0;
    private lastCommandedMode: typeof AC_INPUT | typeof AC_OUTPUT | null = null;
    private ghostReportedFor = 0;
    /** Actor watchdog: since when the feedback differs from the command (0 = matches). */
    private deviatingSince = 0;
    private lastResend = 0;
    /** Time of the last own limit write (the feedback may lag shortly). */
    private lastWriteMs = 0;
    /** Relay protection: since when 0 W is set without interruption (0 = a power is set). */
    private zeroSince = 0;
    private switchWarned = false;
    /** Charge limit set in the app [W] from the REST interface; Infinity = unknown or not queried. */
    private appChargeW = Infinity;
    private appErrorReported = false;
    /** Local RPC interface (firmware with web page): not before this time again (after a 404), 0 = try. */
    private rpcRetryAt = 0;
    private energyFromGridKwh = NaN;
    private energyToHomeKwh = NaN;
    private lastUptimeS = NaN;
    private calibratingReported = false;
    /** Failure detection: since when a power other than 0 W is set (0 = at 0 W). */
    private activeSince = 0;
    /** Failure detection: newest timestamp when the silence was detected (0 = device reports). */
    private silentSinceTs = 0;
    /** Direction in which the idle device took nothing shortly before its SoC limit (+1 charge, -1 discharge), 0 = none. */
    private restingDir = 0;
    private packsReported = -1;
    private smartWasOn = false;
    /** Smallest charge / discharge power sent other than 0 [W] (default or measured by the self test). */
    private minChargeW: number;
    private minDischargeW: number;
    /** true while the device has no smartMode: fewer, bigger steps (see FLASH_MIN_WRITE_MS). */
    protected flashSaving = false;
    private smartReported = false;
    private hwReported = false;
    /** Serial numbers of the packs of this device (from the MQTT discovery of the app). */
    private packSns: string[] = [];
    /** States whose timestamps show that the device still reports (see isSilent). */
    private readonly liveIds: readonly string[];
    /** Model and firmware parsed from the discovery text, kept until the text changes (see info). */
    private discovery = { text: '', model: '', firmware: '' };

    /** @inheritdoc */
    public readonly capacityWh: number;

    /**
     * @param cfg device configuration
     * @param io state access and logging
     * @param params tuning
     * @param minW smallest power sent other than 0 [W]
     */
    public constructor(
        private readonly cfg: ZendureDeviceConfig,
        private readonly io: ControlIo,
        private readonly params: ControlParams,
        private readonly minW: number = ZENDURE_MIN_W,
    ) {
        this.name = cfg.name;
        this.priority = normPriority(cfg.priority);
        this.id = buildIds(cfg.mqttBase, cfg.deviceId);
        this.capacityWh = parseCapacityWh(cfg.capacity, cfg.capacityUnit);
        this.minChargeW = minW;
        this.minDischargeW = minW;
        const i = this.id;
        this.liveIds = [
            i.soc,
            i.packOut,
            i.packIn,
            i.gridIn,
            i.homeOut,
            i.temp,
            i.input,
            i.output,
            i.acMode,
            i.availability,
        ];
    }

    /** @inheritdoc */
    public get probesMinPower(): boolean {
        return true;
    }

    /** @returns the command states the driver writes (the MQTT adapter must know them to forward the command) */
    public commandStateIds(): string[] {
        return [this.id.acModeSet, this.id.inputSet, this.id.outputSet, this.id.smartSet];
    }

    /** @inheritdoc */
    public get minPowerW(): number {
        return Math.max(this.minChargeW, this.minDischargeW);
    }

    /** @inheritdoc */
    public setMinPower(chargeW: number, dischargeW: number): void {
        const ok = (w: number): number => (w >= 1 && w <= 500 ? Math.round(w) : this.minW);
        this.minChargeW = ok(chargeW);
        this.minDischargeW = ok(dischargeW);
    }

    /** @inheritdoc */
    public stateIds(): string[] {
        return [...Object.values(this.id), ...this.packStateIds()];
    }

    /** @returns the serial number of the device */
    public get deviceId(): string {
        return this.cfg.deviceId;
    }

    /** @returns the pattern of the discovery states that tell which packs belong to which device */
    public get packDiscoveryPattern(): string {
        return `${this.cfg.mqttBase.split('.').slice(0, 2).join('.')}.homeassistant.sensor.*_socLevel.config`;
    }

    /**
     * Sets the packs found in the discovery.
     *
     * @param sns serial numbers of the packs
     * @returns true if the list changed
     */
    public setPacks(sns: string[]): boolean {
        const changed = sns.join(',') !== this.packSns.join(',');
        this.packSns = [...sns];
        return changed;
    }

    /** @returns the serial numbers of the packs */
    public get packs(): string[] {
        return [...this.packSns];
    }

    /** @returns the state ids of all pack values */
    public packStateIds(): string[] {
        return this.packSns.flatMap(sn => PACK_FIELDS.map(f => this.packId(sn, f)));
    }

    /**
     * @param sn pack serial number
     * @param field value name
     * @returns state id of a pack value
     */
    private packId(sn: string, field: string): string {
        return `${this.cfg.mqttBase}.sensor.${sn}.${sn}_${field}`;
    }

    /** @inheritdoc */
    public refresh(): void {
        this.readHardware();
        this.updateFlashSaving();
        this.ensureSmartMode();
        this.readRest();
        this.readRpc();
    }

    /**
     * @returns true if the device evidently has no smartMode (then every command goes to its flash)
     */
    protected smartModeMissing(): boolean {
        return !this.io.cache.exists(this.id.smart);
    }

    /** Switches the flash saving mode on or off, depending on whether the device has smartMode. */
    protected updateFlashSaving(): void {
        const missing = this.smartModeMissing();
        if (missing === this.flashSaving) {
            return;
        }
        this.flashSaving = missing;
        this.io.log.warn(
            `flash_${this.name}`,
            missing
                ? `${this.name}: the device reports no smartMode, so every command is written to its flash. Commands are sent at most every ${FLASH_MIN_WRITE_MS / 1000} s and only for changes of ${FLASH_THRESHOLD_W} W or more - the control is slower.`
                : '',
            `${this.name}: smartMode found - normal control again.`,
        );
    }

    /**
     * Reads the maximum power from the device description; configured values only lower it.
     */
    private readHardware(): void {
        const max = (id: string): number => {
            try {
                const j = JSON.parse(this.io.cache.text(id) || '{}') as { max?: unknown };
                const m = Number(j.max);
                return m > 0 ? m : NaN;
            } catch {
                return NaN;
            }
        };
        // Without the device description (MQTT discovery not kept by the broker) the limits set in the app are the
        // best known values: inverseMaxPower via MQTT, chargeMaxLimit via the local interface. They never exceed
        // the hardware. Field: a 3000 Mix AC+ was capped at the fallback of 2400 W.
        const appE = this.io.cache.num(this.id.inverterMax, NaN);
        const l = Number.isNaN(max(this.id.haCharge))
            ? Number.isFinite(this.appChargeW) && this.appChargeW > 0
                ? this.appChargeW
                : NaN
            : max(this.id.haCharge);
        const e = Number.isNaN(max(this.id.haDischarge)) ? (appE > 0 ? appE : NaN) : max(this.id.haDischarge);
        const cfgL = this.cfg.maxChargeW > 0 ? this.cfg.maxChargeW : undefined;
        const cfgE = this.cfg.maxDischargeW > 0 ? this.cfg.maxDischargeW : undefined;
        const newL = Math.min(Number.isNaN(l) ? (cfgL ?? DEFAULT_MAX_W) : l, cfgL ?? Infinity);
        const newE = Math.min(Number.isNaN(e) ? (cfgE ?? DEFAULT_MAX_W) : e, cfgE ?? Infinity);
        const missing = (Number.isNaN(l) && cfgL === undefined) || (Number.isNaN(e) && cfgE === undefined);
        this.io.log.warn(
            `hw_${this.name}`,
            missing
                ? `${this.name}: maximum power unknown (no device description and no limit from the app) - assuming ${DEFAULT_MAX_W} W. Enter the maximum power in the settings if your device differs.`
                : '',
        );
        if (newL !== this.hwChargeW || newE !== this.hwDischargeW || !this.hwReported) {
            this.hwChargeW = newL;
            this.hwDischargeW = newE;
            this.hwReported = true;
            this.io.log.info(`${this.name}: maximum charge ${newL} W, discharge ${newE} W.`);
        }
    }

    /**
     * Switches on smartMode if it is off. Without it the device writes every change to its flash (Zendure zenSDK
     * recommends it for frequent changes; the controller writes up to 250 times per hour), so it is not optional.
     * After a device restart the flash values apply; the actor watchdog then resends.
     */
    private ensureSmartMode(): void {
        if (!this.io.cache.exists(this.id.smart)) {
            return;
        }
        const v = this.io.cache.text(this.id.smart).toUpperCase();
        if (v === 'ON' || v === '1' || v === 'TRUE') {
            this.smartWasOn = true;
            this.io.log.warn(`smart_${this.name}`, '', `${this.name}: smartMode is on again.`);
            return;
        }
        this.io.write(this.id.smartSet, 'ON');
        if (this.smartWasOn) {
            this.io.log.warn(
                `smart_${this.name}`,
                `${this.name}: smartMode switched itself off - switching it on again.`,
            );
        } else if (!this.smartReported) {
            this.io.log.info(
                `${this.name}: smartMode was "${v || '?'}" - switched on (settings no longer go to the flash).`,
            );
        }
        this.smartReported = true;
    }

    /**
     * Reads the local REST interface: the charge limit set in the app (chargeMaxLimit - the discharge limit
     * inverseMaxPower comes via MQTT, the charge limit does not) and smartMode. The device itself is the reliable
     * source for smartMode: if its app MQTT state stays stale (e.g. after a device restart), the MQTT check
     * alone would not notice. If the query fails, the last values stay.
     */
    private readRest(): void {
        const ip = this.cfg.ip?.trim();
        const host = this.host();
        if (!ip) {
            return;
        }
        const fail = (reason: string): void => {
            if (!this.appErrorReported) {
                this.io.log.warn(
                    `rest_${this.name}`,
                    `${this.name}: charge limit of the app not readable (${ip}): ${reason}. The last known value stays.`,
                );
            }
            this.appErrorReported = true;
        };
        const req = http.get(`http://${host}/properties/report`, { timeout: 5000 }, res => {
            if (res.statusCode !== 200) {
                res.resume();
                // 404: the device answers, but has no local zenSDK interface (e.g. Hyper 2000, HUB) - the IP is
                // of no use there, so say what to do instead of only the status code.
                fail(
                    res.statusCode === 404
                        ? 'HTTP 404 - this device has no local interface (zenSDK), please leave the IP address empty'
                        : `HTTP ${res.statusCode}`,
                );
                return;
            }
            let data = '';
            res.setEncoding('utf8');
            res.on('data', chunk => (data += chunk));
            res.on('end', () => {
                try {
                    const r = parseRestReport(data);
                    this.checkRestSmartMode(r.smartMode);
                    const w = r.chargeMaxLimitW;
                    if (!(w > 0)) {
                        throw new Error('chargeMaxLimit missing');
                    }
                    if (w !== this.appChargeW) {
                        this.io.log.info(`${this.name}: charge limit set in the app ${w} W.`);
                        this.appChargeW = w;
                        // without the device description this limit is the maximum charge power
                        this.readHardware();
                    }
                    this.io.log.warn(`rest_${this.name}`, '', `${this.name}: charge limit of the app readable again.`);
                    this.appErrorReported = false;
                } catch (e) {
                    fail(e instanceof Error ? e.message : String(e));
                }
            });
        });
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', e => fail(e.message));
    }

    /**
     * @returns the host part of a URL for the configured IP address, "" without IP
     */
    private host(): string {
        const ip = this.cfg.ip?.trim() ?? '';
        // IPv6 addresses need brackets in a URL.
        return ip.includes(':') && !ip.startsWith('[') ? `[${ip}]` : ip;
    }

    /**
     * Calls a method of the local RPC interface (POST /rpc) - only read methods.
     *
     * @param method method name, e.g. "Energy.GetLedger"
     * @returns status code and response text
     */
    private rpc(method: string): Promise<{ status: number; body: string }> {
        return new Promise((resolve, reject) => {
            const payload = JSON.stringify({ method });
            const req = http.request(
                `http://${this.host()}/rpc`,
                {
                    method: 'POST',
                    timeout: 5000,
                    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
                },
                res => {
                    let data = '';
                    res.setEncoding('utf8');
                    res.on('data', chunk => (data += chunk));
                    res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
                },
            );
            req.on('timeout', () => req.destroy(new Error('timeout')));
            req.on('error', reject);
            req.end(payload);
        });
    }

    /**
     * Reads the local RPC interface that newer firmware offers together with its web page: energy counters, the
     * error list of the device and its uptime (a restart means the device uses its stored values again).
     * Read only, every refresh (2 min). Devices without it answer 404 - then it is tried again after 6 h (a
     * firmware update may add it); other failures are only logged as debug, the control does not need it.
     */
    private readRpc(): void {
        if (!this.host() || Date.now() < this.rpcRetryAt) {
            return;
        }
        void (async () => {
            try {
                const ledger = await this.rpc('Energy.GetLedger');
                if (ledger.status === 404) {
                    this.rpcRetryAt = Date.now() + 6 * 3600_000;
                    this.io.log.debug(`rpc_${this.name}`, `${this.name}: no local RPC interface (older firmware).`);
                    return;
                }
                if (ledger.status !== 200) {
                    throw new Error(`HTTP ${ledger.status}`);
                }
                const e = parseLedger(ledger.body);
                this.energyFromGridKwh = e.fromGridKwh;
                this.energyToHomeKwh = e.toHomeKwh;

                const errors = await this.rpc('Device.GetError');
                if (errors.status === 200) {
                    const text = parseErrors(errors.body);
                    this.io.log.warn(
                        `deviceError_${this.name}`,
                        text ? `${this.name}: the device reports errors: ${text}` : '',
                        `${this.name}: the device reports no errors any more.`,
                    );
                }

                const sys = await this.rpc('Sys.GetStatus');
                if (sys.status === 200) {
                    const up = parseUptime(sys.body);
                    if (Number.isFinite(up) && Number.isFinite(this.lastUptimeS) && up < this.lastUptimeS) {
                        this.io.log.info(
                            `${this.name}: the device restarted (running for ${Math.round(up / 60)} min) - it uses its stored settings until the next command.`,
                        );
                    }
                    if (Number.isFinite(up)) {
                        this.lastUptimeS = up;
                    }
                }
            } catch (err) {
                this.io.log.debug(
                    `rpc_${this.name}`,
                    `${this.name}: local RPC interface not readable: ${err instanceof Error ? err.message : String(err)}`,
                );
            }
        })();
    }

    /**
     * Switches smartMode on again if the device reports it off via REST, even when MQTT still shows ON.
     *
     * @param on smartMode as reported via REST
     */
    private checkRestSmartMode(on: boolean | undefined): void {
        if (on !== false) {
            return;
        }
        this.io.write(this.id.smartSet, 'ON');
        this.io.log.warn(
            `smartRest_${this.name}`,
            `${this.name}: smartMode was off on the device (MQTT showed "${this.io.cache.text(this.id.smart) || '?'}") - switched on again.`,
        );
        // Report each new occurrence, not only the first one.
        this.io.log.warn(`smartRest_${this.name}`, '');
    }

    /** @inheritdoc */
    public currentPowerW(): number {
        const mode = normalizeAcMode(this.io.cache.text(this.id.acMode));
        return mode === AC_OUTPUT
            ? -Math.abs(this.io.cache.num(this.id.output))
            : mode === AC_INPUT
              ? Math.abs(this.io.cache.num(this.id.input))
              : 0;
    }

    /**
     * Detects a device that no longer reports. Firmware 3.0.21 only reports values on change, so at 0 W silence
     * is normal. Silent counts only when a power has been set for deviceSilentMs and no state got a new value.
     * An idle device close to its SoC limit stays reachable then: it takes no more power in this direction, and its
     * last values are still true. It only gets a small share until it delivers again (see restingDir).
     *
     * @returns true while the device counts as silent
     */
    private isSilent(): boolean {
        const now = Date.now();
        const c = this.io.cache;
        let newest = 0;
        for (const id of this.liveIds) {
            newest = Math.max(newest, c.ts(id));
        }
        // At the SoC limit a command is pending but the device runs at 0 W and reports nothing new - normal there.
        const soc = c.num(this.id.soc, NaN);
        const atLimit = (dir: number, marginPct: number): boolean =>
            (dir > 0 && soc >= c.num(this.id.maxSoc, 100) - marginPct) ||
            (dir < 0 && soc <= c.num(this.id.minSoc, 5) + marginPct);
        const atEdge = atLimit(this.appliedW, 0);
        const loadW = Math.max(
            Math.abs(c.num(this.id.homeOut)),
            Math.abs(c.num(this.id.gridIn)),
            Math.abs(this.batteryPowerW()),
        );
        const idle = loadW <= this.params.switchZeroW;
        const otherMode = this.lastCommandedMode === (this.restingDir > 0 ? AC_OUTPUT : AC_INPUT);
        if (!idle || otherMode || !atLimit(this.restingDir, EDGE_MARGIN_PCT)) {
            this.restingDir = 0;
        }
        if (this.appliedW === 0 || atEdge) {
            this.activeSince = 0;
        } else if (this.activeSince === 0) {
            this.activeSince = now;
        }
        if (this.silentSinceTs > 0) {
            if (newest > this.silentSinceTs) {
                this.silentSinceTs = 0;
            }
            return this.silentSinceTs > 0;
        }
        const silent = this.params.deviceSilentMs;
        if (this.activeSince > 0 && now - this.activeSince > silent && now - newest > silent) {
            // A living device confirms a changed limit even if it delivers nothing; without an answer it is gone.
            const unanswered = this.lastWriteMs > newest && now - this.lastWriteMs > this.params.feedbackMs;
            if (idle && !unanswered && atLimit(this.appliedW, EDGE_MARGIN_PCT)) {
                this.restingDir = Math.sign(this.appliedW);
                return false;
            }
            this.silentSinceTs = Math.max(newest, 1);
            return true;
        }
        return false;
    }

    /** @inheritdoc */
    public status(): DeviceStatus {
        const c = this.io.cache;
        const socSt = c.get(this.id.soc);
        const mode = normalizeAcMode(c.text(this.id.acMode));
        const soc = socSt && socSt.val !== null ? parseFloat(String(socSt.val)) : NaN;
        const silent = !socSt || this.isSilent();
        const online =
            mode !== null &&
            !Number.isNaN(soc) &&
            c.text(this.id.acModeAvailability) !== 'offline' &&
            c.text(this.id.availability) !== 'offline' &&
            !silent;
        const minSoc = c.num(this.id.minSoc, 5);
        const maxSoc = c.num(this.id.maxSoc, 100);
        // Inverter limit of the device (e.g. 800 W with the balcony power plant setting).
        const inverter = c.num(this.id.inverterMax, 0);
        const limitDischarge = Math.min(this.hwDischargeW, inverter > 0 ? inverter : Infinity);
        const limitCharge = Math.min(this.hwChargeW, this.appChargeW);
        const packs = Math.round(c.num(this.id.packNum, 0));
        if (packs > 0 && packs !== this.packsReported) {
            if (this.packsReported > 0) {
                this.io.log.info(`${this.name}: number of packs ${this.packsReported} -> ${packs}.`);
            }
            this.packsReported = packs;
        }
        // At the SoC limit the command stays active so the BMS can top up and balance; it is limited to the
        // measured power plus edgeReserveW. Without that limit the integral would run up to full power because
        // the full device doesn't take the surplus, and the controller would need about 20 s longer for the
        // opposite direction after a load change.
        const isCharging = Math.max(0, c.num(this.id.gridIn));
        const isDischarging = Math.max(0, c.num(this.id.homeOut));
        const calib = c.text(this.id.socStatus).toLowerCase();
        // While calibrating the device runs its own charge/discharge curve and ignores inputLimit/outputLimit
        // (field: 3000 Mix AC+ charged 1834 W with both limits at 0 W). Controlling it would wind up the integral
        // against a device that doesn't follow. It gets no power then; the others balance its power.
        const calibrating = calib !== '' && calib !== 'idle' && calib !== '0';
        if (calibrating !== this.calibratingReported) {
            this.calibratingReported = calibrating;
            this.io.log.info(
                calibrating
                    ? `${this.name}: calibrates its battery - not controlled until the end.`
                    : `${this.name}: calibration finished - controlled again.`,
            );
        }
        const controllable = online && !calibrating;
        // A device that rests shortly before its limit (see isSilent) is treated the same, without the noise of its
        // reading: the others take the power, and it gets its full share as soon as it delivers again.
        const reserve = this.params.edgeReserveW;
        const direction: DeviceDirection =
            (this.lastCommandedMode ?? mode) === AC_INPUT
                ? 'charge'
                : (this.lastCommandedMode ?? mode) === AC_OUTPUT
                  ? 'discharge'
                  : null;
        return {
            online,
            soc: Number.isNaN(soc) ? 0 : soc,
            minSoc,
            maxSoc,
            maxChargeW: online ? limitCharge : 0,
            maxDischargeW: online ? limitDischarge : 0,
            direction,
            calibrating,
            canChargeW: !controllable
                ? 0
                : soc >= maxSoc
                  ? Math.min(limitCharge, isCharging + reserve)
                  : this.restingDir > 0
                    ? Math.min(limitCharge, reserve)
                    : limitCharge,
            canDischargeW: !controllable
                ? 0
                : soc <= minSoc
                  ? Math.min(limitDischarge, isDischarging + reserve)
                  : this.restingDir < 0
                    ? Math.min(limitDischarge, reserve)
                    : limitDischarge,
            capacityWh: this.capacityWh,
            temperatureC: toCelsius(c.num(this.id.temp, NaN)),
            note: this.note(calibrating, calib),
        };
    }

    /**
     * @param calibrating true while the device calibrates
     * @param calib calibration state text
     * @returns comma separated notes (calibration, heating, bypass), '' if none
     */
    private note(calibrating: boolean, calib: string): string {
        const c = this.io.cache;
        let note = calibrating ? `calibration (${calib})` : '';
        if (c.text(this.id.heatState).toLowerCase() === 'heating') {
            note += note ? ', heating' : 'heating';
        }
        if (BYPASS_ON.has(c.text(this.id.bypass).toLowerCase())) {
            note += note ? ', bypass' : 'bypass';
        }
        return note;
    }

    /**
     * Compares command and feedback and resends on a lasting difference. The device took no commands for hours in
     * the field without anyone noticing; after a device restart the flash values apply as well.
     */
    public checkFeedback(): void {
        const now = Date.now();
        const c = this.io.cache;
        const p = this.params;
        if (
            this.lastCommandedMode === null ||
            now - this.lastModeSwitch < p.modeCooldownMs ||
            c.text(this.id.acModeAvailability) === 'offline' ||
            c.text(this.id.availability) === 'offline' ||
            this.calibratingReported
        ) {
            this.deviatingSince = 0;
            return;
        }
        const charging = this.lastCommandedMode === AC_INPUT;
        const command = c.num(charging ? this.id.inputSet : this.id.outputSet, 0);
        const modeIs = normalizeAcMode(c.text(this.id.acMode));
        const limitIs = c.num(charging ? this.id.input : this.id.output, NaN);

        // Right after an own write the feedback still shows the old value; only a command that stood unchanged
        // for some seconds counts.
        const fresh = now - this.lastWriteMs < Math.max(6000, 2 * p.intervalMs);
        const deviates =
            modeIs !== this.lastCommandedMode ||
            (Number.isFinite(limitIs) && Math.abs(limitIs - command) > p.writeThresholdW);
        if (deviates && fresh) {
            this.deviatingSince = 0;
            return;
        }
        // 0 W is the same in both modes. Seen in the field: after both limits went to 0 W the device switched to
        // "Output mode" by itself and ignored every switch back to "Input mode" at 0 W - the watchdog resent it every
        // 30 s without end. Take the mode of the device over instead; the next real command switches it properly.
        const loadW = Math.max(Math.abs(c.num(this.id.homeOut)), Math.abs(c.num(this.id.gridIn)));
        if (
            modeIs !== null &&
            modeIs !== this.lastCommandedMode &&
            command === 0 &&
            c.num(charging ? this.id.outputSet : this.id.inputSet, 0) === 0 &&
            loadW <= p.switchZeroW
        ) {
            this.io.log.info(`${this.name}: device switched to ${modeIs} by itself at 0 W - taken over.`);
            this.lastCommandedMode = modeIs;
            this.deviatingSince = 0;
            this.io.log.warn(`feedback_${this.name}`, '', `${this.name}: feedback matches the command again.`);
            return;
        }
        if (!deviates) {
            this.deviatingSince = 0;
            this.io.log.warn(`feedback_${this.name}`, '', `${this.name}: feedback matches the command again.`);
            return;
        }
        if (this.deviatingSince === 0) {
            this.deviatingSince = now;
        }
        if (now - this.deviatingSince < p.feedbackMs || now - this.lastResend < p.feedbackMs) {
            return;
        }
        this.lastResend = now;
        if (this.lastResend - this.deviatingSince < p.feedbackMs * 2) {
            this.io.log.info(
                `${this.name}: feedback ${modeIs ?? '?'} / ${Number.isFinite(limitIs) ? limitIs : '?'} W, commanded ${this.lastCommandedMode} / ${command} W.`,
            );
        }
        this.io.log.warn(
            `feedback_${this.name}`,
            `${this.name}: device does not take the commands - resending every ${p.feedbackMs / 1000} s until the feedback matches.`,
        );
        // If the device stands in the other mode (e.g. after a restart with the flash values) and still delivers
        // power there, both limits go to 0 W first; the mode follows with the next resend when it is without load.
        const isW = Math.max(Math.abs(c.num(this.id.homeOut)), Math.abs(c.num(this.id.gridIn)));
        if (modeIs !== this.lastCommandedMode && isW > p.switchZeroW) {
            this.io.write(this.id.outputSet, '0');
            this.io.write(this.id.inputSet, '0');
        } else {
            this.io.write(this.id.acModeSet, this.lastCommandedMode);
            this.io.write(charging ? this.id.outputSet : this.id.inputSet, '0');
            this.io.write(charging ? this.id.inputSet : this.id.outputSet, String(command));
        }
    }

    /**
     * Write rule for devices without smartMode: stopping is always sent (no unwanted feed-in), everything else only
     * after FLASH_MIN_WRITE_MS and for changes of at least FLASH_THRESHOLD_W.
     *
     * @param set value the device holds
     * @param target wanted value
     * @returns true if the value is sent
     */
    private mustWriteSaving(set: number, target: number): boolean {
        if (!Number.isFinite(set)) {
            return true;
        }
        if (target === 0) {
            return set !== 0;
        }
        return (
            Date.now() - this.lastWriteMs >= FLASH_MIN_WRITE_MS &&
            Math.abs(target - set) >= Math.max(FLASH_THRESHOLD_W, this.params.writeThresholdW)
        );
    }

    /**
     * Battery power at the AC connection, evcc convention. evcc calculates home consumption = grid + PV + battery;
     * with the DC power the conversion losses would end up in the home consumption. A DC PV input is subtracted.
     * Without AC values the pack power is used.
     *
     * @returns power [W], + discharge / − charge
     */
    public batteryPowerW(): number {
        const c = this.io.cache;
        if (!c.exists(this.id.homeOut) || !c.exists(this.id.gridIn)) {
            return c.num(this.id.packOut) - c.num(this.id.packIn);
        }
        return c.num(this.id.homeOut) - c.num(this.id.gridIn) - this.solarW();
    }

    /** @inheritdoc */
    public info(): DeviceInfo {
        const c = this.io.cache;
        const text = c.text(this.id.haCharge);
        // The discovery rarely changes; parse it only when its text does (info() runs every cycle).
        if (text !== this.discovery.text) {
            let model = '';
            let firmware = '';
            try {
                const dev = (JSON.parse(text || '{}') as { dev?: { mdl?: string; sw_version?: string } }).dev;
                model = typeof dev?.mdl === 'string' ? dev.mdl : '';
                firmware = typeof dev?.sw_version === 'string' ? dev.sw_version : '';
            } catch {
                // no discovery - model and firmware stay empty
            }
            this.discovery = { text, model, firmware };
        }
        const { model, firmware } = this.discovery;
        const now = Date.now();
        const packs: PackInfo[] = this.packSns
            .filter(sn => now - c.ts(this.packId(sn, 'socLevel')) < PACK_STALE_MS)
            .map(sn => ({
                sn,
                soc: c.num(this.packId(sn, 'socLevel'), NaN),
                powerW: c.num(this.packId(sn, 'power'), NaN),
                state: c.text(this.packId(sn, 'state')),
                temperatureC: toCelsius(c.num(this.packId(sn, 'maxTemp'), NaN)),
                minCellV: c.num(this.packId(sn, 'minVol'), NaN),
                maxCellV: c.num(this.packId(sn, 'maxVol'), NaN),
                voltageV: c.num(this.packId(sn, 'totalVol'), NaN),
                currentA: c.num(this.packId(sn, 'batcur'), NaN),
                firmware: c.text(this.packId(sn, 'softVersion')),
            }));
        const finite = (v: number[]): number[] => v.filter(x => Number.isFinite(x));
        const temps = finite(packs.map(p => p.temperatureC));
        const minCells = finite(packs.map(p => p.minCellV));
        const maxCells = finite(packs.map(p => p.maxCellV));
        return {
            model,
            firmware,
            packState: c.text(this.id.packState),
            remainingMin: c.num(this.id.remainOut, NaN),
            cellSpreadV:
                minCells.length && maxCells.length
                    ? Math.round((Math.max(...maxCells) - Math.min(...minCells)) * 1000) / 1000
                    : NaN,
            packTempMinC: temps.length ? Math.min(...temps) : NaN,
            packTempMaxC: temps.length ? Math.max(...temps) : NaN,
            energyFromGridKwh: this.energyFromGridKwh,
            energyToHomeKwh: this.energyToHomeKwh,
            packs,
        };
    }

    /** @inheritdoc */
    public debugText(): string {
        const c = this.io.cache;
        const mode = c.text(this.id.acMode) || '?';
        const charging = this.appliedW > 0 || (this.appliedW === 0 && this.lastCommandedMode === AC_INPUT);
        const limit = c.num(charging ? this.id.input : this.id.output, NaN);
        return `${this.name}: command ${Math.round(this.appliedW)}W, feedback ${mode}/${Number.isFinite(limit) ? `${limit}W` : '?'}, actual ${Math.round(-this.batteryPowerW())}W`;
    }

    /** @inheritdoc */
    public solarW(): number {
        return this.io.cache.num(this.id.solar);
    }

    /** @inheritdoc */
    public allowsGridDischarge(): boolean {
        const v = this.io.cache.text(this.id.backflow).toLowerCase();
        return v === '' || v.includes('allow');
    }

    /** @inheritdoc */
    public apply(targetW: number, fixed: boolean, switchThresholdW: number): ApplyResult {
        const c = this.io.cache;
        const p = this.params;
        const raw = c.text(this.id.acMode);
        const currentMode = this.effectiveMode(normalizeAcMode(raw), raw);
        if (currentMode === null) {
            // Unreadable mode (MQTT not connected, device offline): treat as blocked, otherwise windup.
            this.io.log.warn(
                `acmode_${this.name}`,
                `${this.name}: AC mode unknown or not readable ("${raw}"). The device is not controlled.`,
            );
            this.remember(0);
            return { blocked: true, appliedW: 0 };
        }
        this.io.log.warn(
            `acmode_${this.name}`,
            '',
            `${this.name}: AC mode readable again. The device is controlled again.`,
        );

        if (this.lastCommandedMode === null) {
            this.lastCommandedMode = currentMode;
        }
        const w = Math.round(targetW);
        // 0 W is the same in both modes; without this a device switched off by the distributor would switch the
        // relay to "Output" during grid charging for nothing.
        let targetVal = Math.abs(w);
        // Below its minimum the device does not deliver at all or not reliably (firmware: "Min output 50 W";
        // measured by the self test per direction). So send 0 or the minimum, whichever is nearer.
        const minW = w > 0 ? this.minChargeW : this.minDischargeW;
        if (targetVal > 0 && targetVal < minW) {
            targetVal = belowMin(targetVal, minW);
        }
        let targetMode = targetVal === 0 ? currentMode : w > 0 ? AC_INPUT : AC_OUTPUT;

        // Hysteresis only for free control. Fixed targets don't flap; without the exception a small grid charge
        // below the threshold would hang for the whole slot.
        if (currentMode !== targetMode && targetVal < switchThresholdW && !fixed) {
            targetMode = currentMode;
            targetVal = 0;
        }

        if (currentMode !== targetMode) {
            return this.switchMode(currentMode, targetMode, targetVal, raw);
        }
        // Compare in the device's own steps: otherwise a value the device rounds never matches the target and
        // would be resent every cycle.
        targetVal = this.quantize(targetVal, targetMode === AC_INPUT);
        const id = targetMode === AC_INPUT ? this.id.inputSet : this.id.outputSet;
        const set = c.num(id, NaN);
        const mustWrite = this.flashSaving
            ? this.mustWriteSaving(set, targetVal)
            : !Number.isFinite(set) ||
              targetVal === 0 ||
              set === 0 ||
              fixed ||
              Math.abs(targetVal - set) >= p.writeThresholdW;
        if (mustWrite) {
            if (set !== targetVal) {
                this.io.write(id, String(targetVal));
                this.lastWriteMs = Date.now();
            }
        } else {
            // Report what the hardware actually holds, not the suppressed wish.
            targetVal = set;
        }
        this.remember(targetMode === AC_INPUT ? targetVal : -targetVal);
        return { blocked: false, appliedW: this.appliedW };
    }

    /**
     * Value the device actually holds after a command; the app MQTT device takes every watt.
     *
     * @param w wanted limit [W], ≥ 0
     * @param charge true for the charge limit (inputLimit), false for the discharge limit (outputLimit)
     * @returns limit the device will hold [W]
     */
    protected quantize(w: number, charge: boolean): number {
        void charge;
        return w;
    }

    /**
     * Switches the relay without load: 1. old limit to 0 W (mode stays), 2. wait until the device reports at most
     * switchZeroW (at the earliest switchMinMs after the 0 W command), 3. switch the mode, both limits 0 W. The new
     * limit follows in the next cycle. Switching after a timeout only happens if no new measurement arrived since
     * the 0 W command (outdated value); while the device keeps reporting power, it waits and warns.
     *
     * @param currentMode current AC mode
     * @param targetMode wanted AC mode
     * @param targetVal wanted limit [W]
     * @param raw raw mode text for the log
     * @returns always blocked, 0 W
     */
    private switchMode(
        currentMode: typeof AC_INPUT | typeof AC_OUTPUT,
        targetMode: typeof AC_INPUT | typeof AC_OUTPUT,
        targetVal: number,
        raw: string,
    ): ApplyResult {
        const c = this.io.cache;
        const p = this.params;
        const now = Date.now();
        const isW = Math.max(Math.abs(c.num(this.id.homeOut)), Math.abs(c.num(this.id.gridIn)));
        const tsMeasured = Math.max(c.ts(this.id.homeOut), c.ts(this.id.gridIn));
        const waiting = this.zeroSince > 0 ? now - this.zeroSince : 0;
        const outdated = tsMeasured < this.zeroSince;
        const loadFree =
            this.zeroSince > 0 &&
            waiting >= p.switchMinMs &&
            (isW <= p.switchZeroW || (outdated && waiting >= p.switchMaxMs));
        if (now - this.lastModeSwitch < p.modeCooldownMs || !loadFree) {
            const id = currentMode === AC_INPUT ? this.id.inputSet : this.id.outputSet;
            if (c.num(id, NaN) !== 0) {
                this.io.write(id, '0');
                this.lastWriteMs = now;
            }
            if (waiting >= p.switchWarnMs && !outdated && isW > p.switchZeroW && !this.switchWarned) {
                this.switchWarned = true;
                this.io.log.warn(
                    `switch_${this.name}`,
                    `${this.name}: does not ramp down despite the 0 W command (reports ${Math.round(isW)} W) - the mode switch waits until the power is below ${p.switchZeroW} W.`,
                );
            }
            this.remember(0);
            return { blocked: true, appliedW: 0 };
        }
        if (this.switchWarned) {
            this.switchWarned = false;
            this.io.log.warn(`switch_${this.name}`, '', `${this.name}: power ramped down, switching the mode.`);
        }
        this.io.log.info(
            `${this.name}: mode switch ${raw} -> ${targetMode} (target ${targetVal}W, switched at ${Math.round(isW)}W${outdated && isW > p.switchZeroW ? ', measurement outdated' : ''})`,
        );
        this.lastModeSwitch = now;
        this.io.write(this.id.acModeSet, targetMode);
        this.lastCommandedMode = targetMode;
        this.lastWriteMs = now;
        this.io.write(this.id.outputSet, '0');
        this.io.write(this.id.inputSet, '0');
        this.remember(0);
        return { blocked: true, appliedW: 0 };
    }

    /**
     * Notes the applied power and since when the device stands at 0 W (base of the load-free switch).
     *
     * @param w applied power [W]
     */
    private remember(w: number): void {
        this.appliedW = w;
        if (w !== 0) {
            this.zeroSince = 0;
        } else if (this.zeroSince === 0) {
            this.zeroSince = Date.now();
        }
    }

    /** @inheritdoc */
    public readonly revertsByItself: boolean = false;

    /** @inheritdoc */
    public failsafeCommands(): FailsafeCommand[] {
        return [
            { stateId: this.id.outputSet, value: '0' },
            { stateId: this.id.inputSet, value: '0' },
        ];
    }

    /** @inheritdoc */
    public zero(): void {
        this.io.write(this.id.inputSet, '0');
        this.io.write(this.id.outputSet, '0');
        this.remember(0);
    }

    /**
     * AC mode the actor calculates with. Shortly after a switch the device often reports the old mode once more;
     * if that counted, apply() would start a new switch and reset the lock, and the watchdog would never act. A
     * lasting different feedback is handled by the watchdog. null is not covered (connection problem).
     *
     * @param read normalized feedback (null = unknown)
     * @param raw raw value for the log
     * @returns within the switch lock the own command, otherwise the feedback
     */
    private effectiveMode(
        read: typeof AC_INPUT | typeof AC_OUTPUT | null,
        raw: string,
    ): typeof AC_INPUT | typeof AC_OUTPUT | null {
        if (read === null || this.lastCommandedMode === null || read === this.lastCommandedMode) {
            return read;
        }
        if (
            Date.now() - this.lastModeSwitch < this.params.modeCooldownMs &&
            this.ghostReportedFor !== this.lastModeSwitch
        ) {
            this.ghostReportedFor = this.lastModeSwitch;
            this.io.log.info(
                `${this.name}: AC mode feedback "${raw}" outdated - own switch to ${this.lastCommandedMode} still applies.`,
            );
        }
        return this.lastCommandedMode;
    }
}
