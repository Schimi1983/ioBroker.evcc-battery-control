/*
 * ioBroker.evcc-battery-control - zero feed-in control for home batteries with optional evcc battery modes.
 */
import * as utils from '@iobroker/adapter-core';
import { capacityProblem } from './lib/capacity';
import type { GenericDeviceConfig, ZendureDeviceConfig } from './lib/config';
import { type Choice, evccBatteryChoices, evccChoices, splitZendureDevice, zendureChoices } from './lib/discovery';
import { BatteryController, type RuntimeSettings } from './lib/controller';
import type { BatteryDriver } from './lib/drivers/driver';
import { GenericDriver } from './lib/drivers/generic';
import { packsFromDiscovery, ZendureMqttDriver } from './lib/drivers/zendureMqtt';
import { type ControlParams, DEFAULT_PARAMS, SWITCH_THRESHOLD_MAX_W, SWITCH_THRESHOLD_MIN_W } from './lib/params';
import { type ControlIo, type ControlLog, StateCache } from './lib/stateCache';

/** Object name, plain or translated. */
type Name = ioBroker.StringOrTranslated;

/** Definition of an own state. */
interface OwnState {
    id: string;
    name: Name;
    type: ioBroker.CommonType;
    role: string;
    write?: boolean;
    unit?: string;
    def?: ioBroker.StateValue;
    min?: number;
    max?: number;
    states?: Record<string, string>;
}

const CONTROL_STATES: OwnState[] = [
    {
        id: 'control.enabled',
        name: { en: 'Control active', de: 'Regelung aktiv' },
        type: 'boolean',
        role: 'switch.enable',
        write: true,
        def: true,
    },
    {
        id: 'control.followOptimizer',
        name: {
            en: 'Follow evcc optimizer suggestions (false = zero feed-in only)',
            de: 'evcc-Optimizer folgen (false = nur Nulleinspeisung)',
        },
        type: 'boolean',
        role: 'switch.enable',
        write: true,
        def: true,
    },
    {
        id: 'control.switchThreshold',
        name: {
            en: 'Minimum power per device for a switch between charging and discharging',
            de: 'Mindestleistung je Gerät für einen Wechsel zwischen Laden und Entladen',
        },
        type: 'number',
        role: 'level',
        write: true,
        unit: 'W',
        def: 100,
        min: SWITCH_THRESHOLD_MIN_W,
        max: SWITCH_THRESHOLD_MAX_W,
    },
    {
        id: 'control.evccMode',
        name: { en: 'Battery mode from evcc', de: 'Akkumodus von evcc' },
        type: 'number',
        role: 'level',
        write: true,
        def: 1,
        min: 1,
        max: 5,
        states: { 1: 'normal', 2: 'holddischarge', 3: 'charge', 4: 'holdcharge', 5: 'discharge' },
    },
];

const STATUS_STATES: OwnState[] = [
    {
        id: 'status.source',
        name: { en: 'Source of the target', de: 'Quelle der Vorgabe' },
        type: 'string',
        role: 'text',
    },
    { id: 'status.mode', name: { en: 'Active battery mode', de: 'Aktiver Akkumodus' }, type: 'string', role: 'text' },
    { id: 'status.info', name: { en: 'Status', de: 'Status' }, type: 'string', role: 'text' },
    {
        id: 'status.grid',
        name: {
            en: 'Grid power used by the control (+import/-export)',
            de: 'Netzleistung, mit der geregelt wird (+Bezug/-Einspeisung)',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'status.power',
        name: { en: 'Total battery power (+charge/-discharge)', de: 'Akkuleistung gesamt (+Laden/-Entladen)' },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'status.chargeLimit',
        name: { en: 'Current charge limit (total)', de: 'Aktuelle Ladegrenze (Summe)' },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'status.dischargeLimit',
        name: { en: 'Current discharge limit (total)', de: 'Aktuelle Entladegrenze (Summe)' },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'status.ki',
        name: { en: 'Integral factor (KI) in use', de: 'Verwendeter Integralfaktor (KI)' },
        type: 'number',
        role: 'value',
    },
    {
        id: 'status.tuning',
        name: { en: 'Where the control tuning comes from', de: 'Herkunft der Reglereinstellung' },
        type: 'string',
        role: 'text',
    },
    {
        id: 'status.gridSensor',
        name: { en: 'Plausibility of the grid sensor', de: 'Plausibilität des Netzzählers' },
        type: 'string',
        role: 'text',
    },
];

const EVCC_STATES: OwnState[] = [
    {
        id: 'evcc.power',
        name: {
            en: 'Battery power of all devices (+discharge/-charge)',
            de: 'Akkuleistung aller Geräte (+Entladen/-Laden)',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'evcc.soc',
        name: { en: 'State of charge (all devices)', de: 'Ladestand (alle Geräte)' },
        type: 'number',
        role: 'value.battery',
        unit: '%',
    },
    { id: 'evcc.capacity', name: { en: 'Capacity', de: 'Kapazität' }, type: 'number', role: 'value', unit: 'kWh' },
    {
        id: 'evcc.maxChargePower',
        name: { en: 'Maximum charge power', de: 'Höchste Ladeleistung' },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'evcc.maxDischargePower',
        name: { en: 'Maximum discharge power', de: 'Höchste Entladeleistung' },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'evcc.minSoc',
        name: { en: 'Discharge limit', de: 'Entladegrenze' },
        type: 'number',
        role: 'value.battery',
        unit: '%',
    },
    {
        id: 'evcc.maxSoc',
        name: { en: 'Charge limit', de: 'Ladegrenze' },
        type: 'number',
        role: 'value.battery',
        unit: '%',
    },
    {
        id: 'evcc.pvPower',
        name: { en: 'PV input of the devices', de: 'PV-Eingang der Geräte' },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
];

/**
 * @param name device name
 * @returns the device states
 */
function deviceStates(name: string): OwnState[] {
    const b = `devices.${name}`;
    const t = `${b}.test`;
    return [
        {
            id: `${t}.start`,
            name: { en: 'Start self test', de: 'Einmessen starten' },
            type: 'boolean',
            role: 'button.start',
            write: true,
        },
        {
            id: `${t}.stop`,
            name: { en: 'Stop self test', de: 'Einmessen abbrechen' },
            type: 'boolean',
            role: 'button.stop',
            write: true,
        },
        { id: `${t}.state`, name: { en: 'Self test status', de: 'Status Einmessen' }, type: 'string', role: 'text' },
        {
            id: `${t}.deadTime`,
            name: { en: 'Dead time until the meter reacts', de: 'Totzeit bis der Zähler reagiert' },
            type: 'number',
            role: 'value.interval',
            unit: 's',
        },
        {
            id: `${t}.responseTime`,
            name: { en: 'Response time (63 %)', de: 'Reaktionszeit (63 %)' },
            type: 'number',
            role: 'value.interval',
            unit: 's',
        },
        {
            id: `${t}.settleTime`,
            name: { en: 'Time until 90 %', de: 'Zeit bis 90 %' },
            type: 'number',
            role: 'value.interval',
            unit: 's',
        },
        {
            id: `${t}.gain`,
            name: { en: 'Power seen at the meter / commanded', de: 'Am Zähler gesehene / befohlene Leistung' },
            type: 'number',
            role: 'value',
            unit: '%',
        },
        {
            id: `${t}.switchTime`,
            name: { en: 'Time for a switch charge/discharge', de: 'Dauer Wechsel Laden/Entladen' },
            type: 'number',
            role: 'value.interval',
            unit: 's',
        },
        {
            id: `${t}.stepPower`,
            name: { en: 'Test step', de: 'Prüfsprung' },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${t}.lastRun`,
            name: { en: 'Last self test', de: 'Letztes Einmessen' },
            type: 'number',
            role: 'value.time',
        },
        {
            id: `${b}.power`,
            name: { en: 'Commanded power (+charge/-discharge)', de: 'Gestellte Leistung (+Laden/-Entladen)' },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${b}.soc`,
            name: { en: 'State of charge', de: 'Ladestand' },
            type: 'number',
            role: 'value.battery',
            unit: '%',
        },
        { id: `${b}.status`, name: { en: 'Status', de: 'Zustand' }, type: 'string', role: 'text' },
        {
            id: `${b}.chargeLimit`,
            name: { en: 'Charge power possible now', de: 'Aktuell mögliche Ladeleistung' },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${b}.dischargeLimit`,
            name: { en: 'Discharge power possible now', de: 'Aktuell mögliche Entladeleistung' },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${b}.temperature`,
            name: { en: 'Housing temperature', de: 'Gehäusetemperatur' },
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
        {
            id: `${b}.capacity`,
            name: { en: 'Capacity (from the settings)', de: 'Kapazität (aus den Einstellungen)' },
            type: 'number',
            role: 'value.energy',
            unit: 'kWh',
        },
    ];
}

/**
 * @param name device name
 * @returns the additional display states of a Zendure device
 */
function zendureInfoStates(name: string): OwnState[] {
    const b = `devices.${name}`;
    return [
        { id: `${b}.model`, name: { en: 'Model', de: 'Modell' }, type: 'string', role: 'text' },
        { id: `${b}.firmware`, name: { en: 'Firmware', de: 'Firmware' }, type: 'string', role: 'info.firmware' },
        {
            id: `${b}.packState`,
            name: { en: 'Battery state reported by the device', de: 'Akkuzustand laut Gerät' },
            type: 'string',
            role: 'text',
        },
        {
            id: `${b}.remainingTime`,
            name: { en: 'Remaining discharge time reported by the device', de: 'Restlaufzeit laut Gerät' },
            type: 'number',
            role: 'value',
            unit: 'min',
        },
        {
            id: `${b}.cellSpread`,
            name: {
                en: 'Difference between highest and lowest cell voltage',
                de: 'Unterschied höchste/niedrigste Zellspannung',
            },
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        {
            id: `${b}.packTempMin`,
            name: { en: 'Coldest battery pack', de: 'Kältestes Akkupack' },
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
        {
            id: `${b}.packTempMax`,
            name: { en: 'Warmest battery pack', de: 'Wärmstes Akkupack' },
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
    ];
}

/**
 * @param name device name
 * @param sn pack serial number
 * @returns the states of one battery pack
 */
function packStates(name: string, sn: string): OwnState[] {
    const b = `devices.${name}.packs.${sn}`;
    return [
        {
            id: `${b}.soc`,
            name: { en: 'State of charge', de: 'Ladestand' },
            type: 'number',
            role: 'value.battery',
            unit: '%',
        },
        { id: `${b}.power`, name: { en: 'Power', de: 'Leistung' }, type: 'number', role: 'value.power', unit: 'W' },
        { id: `${b}.state`, name: { en: 'State', de: 'Zustand' }, type: 'string', role: 'text' },
        {
            id: `${b}.temperature`,
            name: { en: 'Highest temperature', de: 'Höchste Temperatur' },
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
        {
            id: `${b}.minCellVoltage`,
            name: { en: 'Lowest cell voltage', de: 'Niedrigste Zellspannung' },
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        {
            id: `${b}.maxCellVoltage`,
            name: { en: 'Highest cell voltage', de: 'Höchste Zellspannung' },
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        {
            id: `${b}.voltage`,
            name: { en: 'Voltage', de: 'Spannung' },
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        {
            id: `${b}.current`,
            name: { en: 'Current (negative = discharging)', de: 'Strom (negativ = Entladen)' },
            type: 'number',
            role: 'value.current',
            unit: 'A',
        },
        { id: `${b}.firmware`, name: { en: 'Firmware', de: 'Firmware' }, type: 'string', role: 'info.firmware' },
    ];
}

/** Packs rarely change; the discovery is checked again every 10 minutes. */
const PACK_DISCOVERY_MS = 10 * 60 * 1000;

/** The adapter: settings, objects, state cache and the cycle timer around BatteryController. */
class BatteryControl extends utils.Adapter {
    private cache = new StateCache();
    private controller: BatteryController | undefined;
    private cycleTimer: ioBroker.Interval | undefined;
    private packTimer: ioBroker.Interval | undefined;
    private zendureDrivers: ZendureMqttDriver[] = [];
    private readonly ownValues = new Map<string, string>();
    private readonly pendingWrites = new Set<Promise<unknown>>();
    private readonly debugLast = new Map<string, string>();
    private readonly warnLast = new Map<string, string>();
    private readonly settings: RuntimeSettings = {
        enabled: true,
        followOptimizer: true,
        switchThresholdW: 100,
        evccMode: 1,
    };

    /** @param options adapter options */
    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'evcc-battery-control' });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.on('message', this.onMessage.bind(this));
    }

    /** Checks the settings, creates drivers, objects and subscriptions and starts the cycle. */
    private async onReady(): Promise<void> {
        await this.setState('info.connection', false, true);
        if (await this.migrateCapacity()) {
            // The instance restarts with the converted settings.
            return;
        }
        const cfg = this.config;
        const params: ControlParams = {
            ...DEFAULT_PARAMS,
            kp: cfg.kp > 0 ? cfg.kp : DEFAULT_PARAMS.kp,
            ki: cfg.ki >= 0 ? cfg.ki : DEFAULT_PARAMS.ki,
            deadbandW: cfg.deadbandW >= 0 ? cfg.deadbandW : DEFAULT_PARAMS.deadbandW,
            intervalMs: Math.min(10, Math.max(1, cfg.intervalSec || 2)) * 1000,
        };

        // The settings store the chosen device as one value; older entries may still have both fields.
        const zendure = (cfg.zendureDevices ?? [])
            .filter(d => d.enabled)
            .map(d => (d.device ? { ...d, ...splitZendureDevice(d.device) } : d));
        const generic = (cfg.genericDevices ?? []).filter(d => d.enabled);
        const problems = this.validate(zendure, generic);
        if (problems.length) {
            problems.forEach(p => this.log.error(`Settings: ${p}`));
            this.log.error('Please complete the settings of the instance - the adapter does not control anything yet.');
            return;
        }

        const io: ControlIo = {
            cache: this.cache,
            log: this.createLog(),
            write: (id, val) => this.writeForeign(id, val),
        };
        const used = new Set<string>();
        this.zendureDrivers = zendure.map(
            d =>
                new ZendureMqttDriver(
                    { ...d, name: this.uniqueName(d.name, used) },
                    io,
                    params,
                    cfg.zendureSmartMode !== false,
                ),
        );
        const drivers: BatteryDriver[] = [
            ...this.zendureDrivers,
            ...generic.map(d => new GenericDriver({ ...d, name: this.uniqueName(d.name, used) }, io, params)),
        ];
        // evcc plans with the capacity, so a missing or implausible value is worth a warning at every start.
        for (const d of drivers) {
            const problem = capacityProblem(d.capacityWh);
            if (problem) {
                this.log.warn(`${d.name}: capacity - ${problem}. Please check the settings.`);
            }
        }

        await this.createObjects(
            drivers.map(d => d.name),
            cfg.useEvcc,
        );
        await this.loadSettings();

        this.controller = new BatteryController(
            drivers,
            io,
            params,
            {
                gridStateId: cfg.gridStateId,
                gridInvert: cfg.gridInvert === true,
                evccBase: cfg.useEvcc ? (cfg.evccBase || '').trim().replace(/\.$/, '') : '',
                evccBatteryIndex: Number(cfg.evccBatteryIndex) > 0 ? Number(cfg.evccBatteryIndex) : 1,
                autoTune: cfg.autoTune !== false,
            },
            this.settings,
            (id, val) => this.publish(id, val),
        );
        await this.trackForeignStates(this.controller.stateIds());
        this.subscribeStates('control.*');
        this.subscribeStates('devices.*.test.start');
        this.subscribeStates('devices.*.test.stop');
        await this.loadSelfTestResults(drivers.map(d => d.name));
        await this.discoverPacks();
        this.packTimer = this.setInterval(() => void this.discoverPacks(), PACK_DISCOVERY_MS);

        this.log.info(
            `Starting with ${drivers.length} batter${drivers.length === 1 ? 'y' : 'ies'} (${drivers.map(d => d.name).join(', ')}), cycle ${params.intervalMs / 1000} s${cfg.useEvcc ? `, evcc at ${cfg.evccBase}` : ''}.`,
        );
        this.controller.start();
        this.cycleTimer = this.setInterval(() => this.controller?.cycle(), params.intervalMs);
    }

    /**
     * Checks the settings.
     *
     * @param zendure enabled Zendure devices
     * @param generic enabled generic devices
     * @returns problems found, empty if everything is fine
     */
    private validate(zendure: ZendureDeviceConfig[], generic: GenericDeviceConfig[]): string[] {
        const p: string[] = [];
        if (!this.config.gridStateId) {
            p.push('no grid meter selected');
        }
        if (zendure.length + generic.length === 0) {
            p.push('no battery configured');
        }
        zendure.forEach((d, i) => {
            if (!d.mqttBase || !d.deviceId) {
                p.push(`Zendure device ${i + 1} (${d.name || '?'}): please choose the device`);
            }
        });
        generic.forEach((d, i) => {
            const label = `battery ${i + 1} (${d.name || '?'})`;
            if (!d.socId) {
                p.push(`${label}: state of charge state is required`);
            }
            if (d.setpointMode === 'split' ? !d.chargeId || !d.dischargeId : !d.setpointId) {
                p.push(`${label}: setpoint state(s) required`);
            }
            if (!(d.maxChargeW > 0) && !(d.maxDischargeW > 0)) {
                p.push(`${label}: maximum charge or discharge power required`);
            }
        });
        if (this.config.useEvcc && !this.config.evccBase) {
            p.push('evcc is enabled, but its MQTT folder is missing');
        }
        return p;
    }

    /**
     * @param raw configured name
     * @param used names already given
     * @returns a name usable as object id, unique within this instance
     */
    private uniqueName(raw: string, used: Set<string>): string {
        const base =
            (raw || 'battery')
                .trim()
                .replace(this.FORBIDDEN_CHARS, '_')
                .replace(/[\s.]+/g, '_') || 'battery';
        let name = base;
        for (let n = 2; used.has(name); n++) {
            name = `${base}_${n}`;
        }
        used.add(name);
        return name;
    }

    /**
     * Creates the own objects and removes those of devices that are no longer configured.
     *
     * @param names device names
     * @param useEvcc whether the evcc states are needed
     */
    private async createObjects(names: string[], useEvcc: boolean): Promise<void> {
        const channels: [string, Name][] = [
            ['control', { en: 'Control', de: 'Steuerung' }],
            ['status', { en: 'Status', de: 'Status' }],
            ['devices', { en: 'Batteries', de: 'Akkus' }],
        ];
        if (useEvcc) {
            channels.push([
                'evcc',
                { en: 'Values for evcc (one virtual battery)', de: 'Werte für evcc (ein virtueller Akku)' },
            ]);
        }
        for (const [id, name] of channels) {
            await this.extendObject(id, { type: 'channel', common: { name }, native: {} });
        }
        for (const name of names) {
            await this.extendObject(`devices.${name}`, { type: 'channel', common: { name }, native: {} });
            await this.extendObject(`devices.${name}.test`, {
                type: 'channel',
                common: { name: { en: 'Self test', de: 'Einmessen' } },
                native: {},
            });
        }
        const all = [
            ...this.zendureDrivers.flatMap(d => zendureInfoStates(d.name)),
            ...CONTROL_STATES,
            ...STATUS_STATES,
            ...(useEvcc ? EVCC_STATES : []),
            ...names.flatMap(deviceStates),
        ];
        await this.createStates(all);
        // Remove the objects of devices that were deleted in the settings, and the evcc folder without evcc.
        const existing = await this.getObjectViewAsync('system', 'channel', {
            startkey: `${this.namespace}.devices.`,
            endkey: `${this.namespace}.devices.香`,
        });
        for (const row of existing.rows) {
            const name = row.id.substring(`${this.namespace}.devices.`.length);
            if (!name.includes('.') && !names.includes(name)) {
                await this.delObjectAsync(`devices.${name}`, { recursive: true });
                this.log.info(`Removed the states of battery "${name}" (no longer in the settings).`);
            }
        }
        // States of the capacity learning (0.1.x), removed in 0.2.0.
        for (const name of names) {
            for (const old of ['capacityLearned', 'capacityStatus', 'capacityData']) {
                if (await this.getObjectAsync(`devices.${name}.${old}`)) {
                    await this.delObjectAsync(`devices.${name}.${old}`);
                }
            }
        }
        if (!useEvcc && (await this.getObjectAsync('evcc'))) {
            await this.delObjectAsync('evcc', { recursive: true });
        }
    }

    /**
     * Creates or updates own states.
     *
     * @param states definitions
     */
    private async createStates(states: OwnState[]): Promise<void> {
        for (const s of states) {
            const common: Partial<ioBroker.StateCommon> = {
                name: s.name,
                type: s.type,
                role: s.role,
                // Buttons are write-only by convention.
                read: !s.role.startsWith('button'),
                write: !!s.write,
            };
            if (s.unit) {
                common.unit = s.unit;
            }
            if (s.def !== undefined) {
                common.def = s.def;
            }
            if (s.min !== undefined) {
                common.min = s.min;
            }
            if (s.max !== undefined) {
                common.max = s.max;
            }
            if (s.states) {
                common.states = s.states;
            }
            await this.extendObject(s.id, { type: 'state', common, native: {} });
        }
    }

    /**
     * Finds the battery packs of the Zendure devices in the Home Assistant discovery, creates their states and
     * removes those of packs that are gone.
     */
    private async discoverPacks(): Promise<void> {
        for (const d of this.zendureDrivers) {
            try {
                const configs = await this.findForeignStates(d.packDiscoveryPattern);
                const sns = packsFromDiscovery(configs, d.deviceId);
                if (!d.setPacks(sns)) {
                    continue;
                }
                this.log.info(
                    `${d.name}: ${sns.length} battery pack(s) found${sns.length ? ` (${sns.join(', ')})` : ''}.`,
                );
                if (sns.length) {
                    await this.extendObject(`devices.${d.name}.packs`, {
                        type: 'channel',
                        common: { name: { en: 'Battery packs', de: 'Akkupacks' } },
                        native: {},
                    });
                }
                for (const sn of sns) {
                    await this.extendObject(`devices.${d.name}.packs.${sn}`, {
                        type: 'channel',
                        common: { name: sn },
                        native: {},
                    });
                    await this.createStates(packStates(d.name, sn));
                }
                // Packs that no longer belong to the device (replaced, moved to another device).
                const base = `${this.namespace}.devices.${d.name}.packs.`;
                const existing = await this.getObjectViewAsync('system', 'channel', {
                    startkey: base,
                    endkey: `${base}\u9999`,
                });
                for (const row of existing.rows) {
                    const sn = row.id.substring(base.length);
                    if (!sn.includes('.') && !sns.includes(sn)) {
                        await this.delObjectAsync(row.id, { recursive: true });
                        this.ownValues.forEach((_, key) => key.includes(`.packs.${sn}.`) && this.ownValues.delete(key));
                    }
                }
                await this.trackForeignStates(d.packStateIds());
            } catch (e) {
                this.log.debug(`Pack discovery of ${d.name} failed: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
    }

    /**
     * Reads the stored self test results, so the tuning is known right after a restart.
     *
     * @param names device names
     */
    private async loadSelfTestResults(names: string[]): Promise<void> {
        for (const name of names) {
            const b = `devices.${name}.test`;
            const num = async (id: string): Promise<number> => Number((await this.getStateAsync(`${b}.${id}`))?.val);
            const responseTimeS = await num('responseTime');
            if (!(responseTimeS > 0)) {
                continue;
            }
            this.controller?.setSelfTestResult(name, {
                deadTimeS: await num('deadTime'),
                responseTimeS,
                settleTimeS: await num('settleTime'),
                gainPct: await num('gain'),
                switchTimeS: await num('switchTime'),
                stepW: await num('stepPower'),
            });
        }
    }

    /**
     * Converts the capacity of older settings (0.1.x): Zendure stored the capacity of ONE pack, the generic
     * batteries a value in Wh. Now the total capacity of the device is entered together with its unit.
     *
     * @returns true if the settings were changed (the instance then restarts)
     */
    private async migrateCapacity(): Promise<boolean> {
        const cfg = this.config;
        let changed = false;
        const zendure = [];
        for (const d of cfg.zendureDevices ?? []) {
            if ((d.capacity === undefined || d.capacity === '') && (d.packCapacityWh ?? 0) > 0) {
                const dev = d.device ? splitZendureDevice(d.device) : d;
                const st = await this.getForeignStateAsync(`${dev.mqttBase}.sensor.${dev.deviceId}.packNum`);
                const packs = Math.max(1, Math.round(Number(st?.val)) || 1);
                const kWh = Math.round(((d.packCapacityWh ?? 0) * packs) / 10) / 100;
                this.log.info(
                    `${d.name}: capacity converted to the whole device: ${packs} × ${d.packCapacityWh} Wh = ${kWh} kWh.`,
                );
                const { packCapacityWh: _old, ...rest } = d;
                zendure.push({ ...rest, capacity: kWh, capacityUnit: 'kWh' as const });
                changed = true;
            } else {
                zendure.push(d);
            }
        }
        const generic = (cfg.genericDevices ?? []).map(d => {
            if ((d.capacity === undefined || d.capacity === '') && (d.capacityWh ?? 0) > 0) {
                changed = true;
                const { capacityWh: _old, ...rest } = d;
                return { ...rest, capacity: d.capacityWh ?? 0, capacityUnit: 'Wh' as const };
            }
            return d;
        });
        // extendObject can't remove a key, only set it to null - so null counts as removed. Checking for the key
        // alone made the instance restart forever.
        const native = cfg as unknown as Record<string, unknown>;
        if (native.learnCapacity !== undefined && native.learnCapacity !== null) {
            changed = true;
        }
        if (!changed) {
            return false;
        }
        await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
            native: { zendureDevices: zendure, genericDevices: generic, learnCapacity: null },
        });
        return true;
    }

    /** Reads the control states into the runtime settings; missing values get their default. */
    private async loadSettings(): Promise<void> {
        for (const s of CONTROL_STATES) {
            const st = await this.getStateAsync(s.id);
            if (st?.val === null || st?.val === undefined) {
                await this.setState(s.id, s.def ?? null, true);
                this.applySetting(s.id, s.def ?? null);
            } else {
                this.applySetting(s.id, st.val);
            }
        }
    }

    /**
     * @param id relative id, e.g. "control.enabled"
     * @returns the current runtime value of a control state, undefined if the id is unknown
     */
    private settingValue(id: string): ioBroker.StateValue | undefined {
        switch (id) {
            case 'control.enabled':
                return this.settings.enabled;
            case 'control.followOptimizer':
                return this.settings.followOptimizer;
            case 'control.switchThreshold':
                return this.settings.switchThresholdW;
            case 'control.evccMode':
                return this.settings.evccMode;
            default:
                return undefined;
        }
    }

    /**
     * Applies a control state to the runtime settings.
     *
     * @param id relative id, e.g. "control.enabled"
     * @param val value
     * @returns the value as stored (after clamping), undefined if the id is unknown
     */
    private applySetting(id: string, val: ioBroker.StateValue): ioBroker.StateValue | undefined {
        const asBool = val !== false && val !== 0 && val !== 'false' && val !== '0' && val !== null;
        switch (id) {
            case 'control.enabled':
                this.settings.enabled = asBool;
                return asBool;
            case 'control.followOptimizer':
                this.settings.followOptimizer = asBool;
                return asBool;
            case 'control.switchThreshold': {
                const n = Number(val);
                const w = Number.isFinite(n)
                    ? Math.max(SWITCH_THRESHOLD_MIN_W, Math.min(SWITCH_THRESHOLD_MAX_W, n))
                    : 100;
                this.settings.switchThresholdW = w;
                return w;
            }
            case 'control.evccMode': {
                // evcc publishes numbers; names are accepted as well (e.g. set by hand or by a script).
                const byName: Record<string, number> = {
                    normal: 1,
                    hold: 2,
                    holddischarge: 2,
                    charge: 3,
                    holdcharge: 4,
                    discharge: 5,
                };
                const text = typeof val === 'string' ? val.trim().toLowerCase() : '';
                const n = text in byName ? byName[text] : Math.round(Number(val));
                const m = n >= 1 && n <= 5 ? n : 1;
                this.settings.evccMode = m;
                return m;
            }
            default:
                return undefined;
        }
    }

    /**
     * Subscribes the foreign states and reads their current values into the cache.
     *
     * @param ids state ids
     */
    private async trackForeignStates(ids: string[]): Promise<void> {
        const unique = [...new Set(ids.filter(id => !!id))];
        for (const id of unique) {
            await this.subscribeForeignStatesAsync(id);
        }
        // Read in blocks to keep single DB requests small.
        for (let i = 0; i < unique.length; i += 50) {
            const block = unique.slice(i, i + 50);
            const states = await this.getForeignStatesAsync(block);
            for (const id of block) {
                this.cache.update(id, states[id]);
            }
        }
    }

    /**
     * Writes a foreign state as command. The write is not awaited (the cycle must not block), but tracked so the
     * last 0 W commands are still sent when the adapter stops.
     *
     * @param id full state id
     * @param val value
     */
    private writeForeign(id: string, val: ioBroker.StateValue): void {
        this.cache.setLocal(id, val);
        const p: Promise<unknown> = this.setForeignStateAsync(id, val, false)
            .catch((e: unknown) =>
                this.log.warn(`Could not write ${id}: ${e instanceof Error ? e.message : String(e)}`),
            )
            .finally(() => this.pendingWrites.delete(p));
        this.pendingWrites.add(p);
    }

    /**
     * Writes an own state only when the value changed (the cycle runs every 2 s).
     *
     * @param id relative id
     * @param val value
     */
    private publish(id: string, val: ioBroker.StateValue): void {
        // Without evcc the evcc.* objects are not created; the controller still computes the sums.
        if (!this.config.useEvcc && id.startsWith('evcc.')) {
            return;
        }
        const key = String(val);
        if (this.ownValues.get(id) === key) {
            return;
        }
        this.ownValues.set(id, key);
        this.setState(id, val, true).catch((e: unknown) => {
            this.ownValues.delete(id);
            this.log.debug(`Could not write ${id}: ${e instanceof Error ? e.message : String(e)}`);
        });
    }

    /**
     * Reads foreign states by a pattern with wildcards anywhere. getForeignStates only honours a wildcard at the
     * end (a pattern like "mqtt.2.homeassistant.sensor.*_socLevel.config" returns nothing), so the states are
     * read by the part before the first wildcard and filtered here. "mqtt.*." is resolved to the existing MQTT
     * instances first, so not all MQTT states of the system are read at once.
     *
     * @param pattern pattern, * = any characters
     * @returns matching states
     */
    private async findForeignStates(pattern: string): Promise<Record<string, ioBroker.State>> {
        const escaped = pattern.replace(/[.+?^$()|[\]\\{}]/g, '\\$&').replace(/\*/g, '.*');
        const re = new RegExp(`^${escaped}$`);
        let patterns = [pattern];
        const inst = /^([a-z0-9_-]+)\.\*\./.exec(pattern);
        if (inst) {
            const view = await this.getObjectViewAsync('system', 'instance', {
                startkey: `system.adapter.${inst[1]}.`,
                endkey: `system.adapter.${inst[1]}.\u9999`,
            });
            patterns = view.rows.map(
                r => `${r.id.substring('system.adapter.'.length)}.${pattern.substring(inst[0].length)}`,
            );
        }
        const result: Record<string, ioBroker.State> = {};
        for (const p of patterns) {
            const star = p.indexOf('*');
            const states = await this.getForeignStatesAsync(star < 0 ? p : `${p.substring(0, star)}*`);
            for (const [id, st] of Object.entries(states)) {
                if (st && re.test(id)) {
                    result[id] = st;
                }
            }
        }
        return result;
    }

    /** @returns logging with deduplication for controller and drivers */
    private createLog(): ControlLog {
        return {
            info: msg => this.log.info(msg),
            debug: (key, msg) => {
                if (this.log.level !== 'debug' && this.log.level !== 'silly') {
                    return;
                }
                if (this.debugLast.get(key) === msg) {
                    return;
                }
                this.debugLast.set(key, msg);
                this.log.debug(msg);
            },
            warn: (key, msg, resolved) => {
                const before = this.warnLast.get(key);
                if (before === msg) {
                    return;
                }
                this.warnLast.set(key, msg);
                if (msg) {
                    this.log.warn(msg);
                } else if (before !== undefined && resolved) {
                    this.log.info(resolved);
                }
            },
        };
    }

    /**
     * Answers the selection lists of the settings page.
     *
     * @param obj message from the settings page
     */
    private async onMessage(obj: ioBroker.Message): Promise<void> {
        if (!obj?.command || !obj.callback) {
            return;
        }
        let result: Choice[] = [];
        try {
            switch (obj.command) {
                case 'getZendureDevices':
                    result = zendureChoices(
                        await this.findForeignStates('mqtt.*.homeassistant.select.*_acMode.config'),
                    );
                    break;
                case 'getEvccBases':
                    result = evccChoices(await this.findForeignStates('mqtt.*.site.grid.power'));
                    break;
                case 'getEvccBatteries': {
                    const msg = obj.message as { base?: unknown } | undefined;
                    const base = typeof msg?.base === 'string' ? msg.base.trim().replace(/\.$/, '') : '';
                    if (base) {
                        result = evccBatteryChoices(
                            await this.getForeignStatesAsync(`${base}.site.battery.devices.*`),
                            base,
                        );
                    }
                    break;
                }
                default:
                    return;
            }
        } catch (e) {
            this.log.debug(`${obj.command} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
        this.sendTo(obj.from, obj.command, result, obj.callback);
    }

    /**
     * Control states (commands) and cached foreign states.
     *
     * @param id full state id
     * @param state new state
     */
    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        const testMatch = id.startsWith(`${this.namespace}.devices.`)
            ? /\.devices\.([^.]+)\.test\.(start|stop)$/.exec(id)
            : null;
        if (testMatch) {
            if (!state || state.ack || !state.val) {
                return;
            }
            const [, name, action] = testMatch;
            this.setState(id.substring(this.namespace.length + 1), false, true).catch(() => undefined);
            if (name && action === 'start') {
                this.controller?.requestSelfTest(name);
            } else if (name) {
                this.controller?.abortSelfTest(name);
            }
            return;
        }
        if (id.startsWith(`${this.namespace}.control.`)) {
            // The MQTT adapter writes what evcc publishes (control.evccMode) with ack = true. So only the own
            // confirmations are skipped, not every acknowledged value.
            if (!state || (state.ack && state.from === `system.adapter.${this.namespace}`)) {
                return;
            }
            const rel = id.substring(this.namespace.length + 1);
            const previous = this.settingValue(rel);
            const stored = this.applySetting(rel, state.val);
            if (stored === undefined) {
                return;
            }
            if (!state.ack || stored !== state.val) {
                // Commands are confirmed with ack = true (with the clamped value).
                this.setState(rel, stored, true).catch(() => undefined);
            }
            if (stored === previous) {
                // evcc repeats its battery mode regularly - nothing changed.
                return;
            }
            this.log.info(`${rel} set to ${String(stored)}.`);
            this.controller?.statusChanged();
            if (rel !== 'control.switchThreshold') {
                this.controller?.cycle();
            }
            return;
        }
        const before = this.cache.text(id);
        this.cache.update(id, state);
        if (id === this.config.gridStateId && state) {
            // Event driven, so a self test measures with the resolution of the meter, not of the cycle.
            this.controller?.onGrid(Number(state.val), state.ts);
        }
        // evcc sends the suggestion only on change - react right away instead of waiting for the next cycle.
        if (id === this.controller?.suggestionActionId && this.cache.text(id) !== before) {
            this.controller.cycle();
        }
    }

    /**
     * Sets the batteries to 0 W before the adapter stops.
     *
     * @param callback must be called in any case
     */
    private async onUnload(callback: () => void): Promise<void> {
        try {
            if (this.cycleTimer) {
                this.clearInterval(this.cycleTimer);
            }
            if (this.packTimer) {
                this.clearInterval(this.packTimer);
            }
            // The devices have no dead man's switch: without 0 W they would keep the last power.
            this.controller?.shutdown();
            await Promise.race([
                Promise.allSettled([...this.pendingWrites]),
                new Promise(resolve => setTimeout(resolve, 2000)),
            ]);
            await this.setState('info.connection', false, true);
        } catch {
            // ignore, the adapter is stopping
        } finally {
            callback();
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new BatteryControl(options);
} else {
    // otherwise start the instance directly
    (() => new BatteryControl())();
}
