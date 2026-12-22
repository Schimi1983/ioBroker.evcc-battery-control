import type { CapacityUnit } from './capacity';
import { OBSERVED_DEFAULTS, type ObservedConfig } from './observed';
import { PRESETS, type PresetId } from './presets';
import type { SetpointLimits } from './setpoint';

/**
 * Device configuration as stored in the instance settings (native). Kept separate from the logic so drivers and
 * tests can use it without the adapter.
 */

/** A Zendure device connected via local MQTT (format of the Zendure app). */
export interface ZendureDeviceConfig {
    enabled: boolean;
    name: string;
    /** Device chosen in the settings: "<MQTT folder>.<device id>", e.g. "mqtt.2.Zendure.ANACVCDLP272418". */
    device: string;
    /** MQTT prefix of the device in ioBroker, e.g. "mqtt.0.Zendure" (derived from device). */
    mqttBase: string;
    /** Device id / serial number as it appears below select./number./sensor (derived from device). */
    deviceId: string;
    /** Usable capacity of the whole device (all packs) as entered, see parseCapacityWh. */
    capacity: number | string;
    capacityUnit: CapacityUnit;
    /** IP address of the device (optional): reads the charge limit set in the app via the local REST interface. */
    ip: string;
    /** Only use less power than the device can (0 = device value). */
    maxChargeW: number;
    maxDischargeW: number;
    /** Order in which batteries get power: 1 = first, 2 = normal, 3 = last (missing = 2). */
    priority?: number;
}

/** Any battery whose power can be set via ioBroker states. */
export interface GenericDeviceConfig {
    enabled: boolean;
    name: string;
    socId: string;
    /** "signed": one state, + charge / − discharge; "split": one state each for charge and discharge power. */
    setpointMode: 'signed' | 'split';
    setpointId: string;
    /** Inverts the sign of the signed setpoint (+ discharge / − charge). */
    setpointInvert: boolean;
    chargeId: string;
    dischargeId: string;
    /** Measured AC power of the battery (optional), + charge / − discharge unless inverted. */
    powerId: string;
    powerInvert: boolean;
    /** Measured power as one signed state (powerId) or as separate charge / discharge states. Missing = "signed". */
    powerMode?: 'signed' | 'split';
    /** powerMode "split": measured charge power [W]. */
    powerChargeId?: string;
    /** powerMode "split": measured discharge power [W]. */
    powerDischargeId?: string;
    maxChargeW: number;
    maxDischargeW: number;
    /** Usable capacity as entered, see parseCapacityWh. */
    capacity: number | string;
    capacityUnit: CapacityUnit;
    minSoc: number;
    maxSoc: number;
    /** Order in which batteries get power: 1 = first, 2 = normal, 3 = last (missing = 2). */
    priority?: number;
    /** Unit of the setpoint: watts, or percent of setpointRefW (e.g. SunSpec InWRte/OutWRte). Missing = "W". */
    setpointUnit?: 'W' | 'percent';
    /** Power that corresponds to 100 % [W] (e.g. the inverter's WChaMax). */
    setpointRefW?: number;
    /** Set by a preset: factor from the read state of charge to percent (SunSpec scale factor, missing = 1). */
    socScale?: number;
    /** Set by a preset: factor from the setpoint state's raw value to its unit (SunSpec scale factor, missing = 1). */
    setpointScale?: number;
    /** Write the setpoint again every n seconds even if unchanged (0 = off), for devices with a revert timeout. */
    rewriteSec?: number;
    /** Ready-made settings of another adapter (see presets.ts); empty = own data points. */
    preset?: string;
    /** Device of the preset (base id chosen on the settings page). */
    presetDevice?: string;
    /** Settings page only: shows the advanced fields (unit, re-write). */
    advanced?: boolean;
    /** Direction changes only via 0 W, after the measured power has dropped (devices with a relay). */
    safeSwitch?: boolean;
    /**
     * Set by a preset: state that selects the operating mode of the device (e.g. Marstek force mode), written before
     * the power - modeCharge before charging, modeDischarge before discharging, modeStop at 0 W.
     */
    modeId?: string;
    modeCharge?: number;
    modeDischarge?: number;
    modeStop?: number;
    /**
     * Set by a preset: state that hands the device over to external control (e.g. Marstek RS485 control mode).
     * enableOn is kept while the adapter controls; enableOff gives the control back when the control is switched off
     * or the adapter stops.
     */
    enableId?: string;
    enableOn?: number;
    enableOff?: number;
    /** Read at the start from the setpoint objects: limits per state id (see setpointLimits). */
    limits?: Record<string, SetpointLimits>;
}

/**
 * @param p priority as entered (1 = first, 2 = normal, 3 = last)
 * @returns a valid priority, 2 for anything else
 */
export function normPriority(p: unknown): number {
    const n = Number(p);
    return n === 1 || n === 3 ? n : 2;
}

/**
 * How a battery is connected: a Zendure device on local MQTT, a template for another adapter (see presets.ts) or
 * data points chosen by the user.
 */
export type BatteryType = 'zendure' | PresetId | 'custom' | 'observe';

/**
 * One battery of the settings page (tab "Batteries"). Since 0.5.0 all batteries share this list; the fields of
 * the other types stay in the entry but are ignored.
 */
export interface BatteryConfig extends Omit<GenericDeviceConfig, 'preset' | 'presetDevice'> {
    type: BatteryType;
    /** Zendure: "<MQTT folder>.<device id>"; template: base id of the device in the other adapter. */
    device: string;
    /** Zendure only: IP address for the local REST interface (optional). */
    ip: string;
    /** Observe only: thresholds for the batteries the adapter controls, see ObservedConfig. */
    chargeFromSoc?: number;
    dischargeAtSoc?: number;
    hysteresis?: number;
    /** Observe only: values count as outdated after this many seconds without update (0 = no check). */
    staleSec?: number;
}

/**
 * @param t type as saved
 * @returns a valid battery type, "custom" for anything unknown
 */
export function asBatteryType(t: unknown): BatteryType {
    return t === 'zendure' || t === 'observe' || PRESETS.includes(t as PresetId) ? (t as BatteryType) : 'custom';
}

/** Values of a new entry for the fields the old lists did not have. */
const BATTERY_DEFAULTS: Omit<BatteryConfig, 'type' | 'name' | 'enabled'> = {
    device: '',
    ip: '',
    priority: 2,
    socId: '',
    setpointMode: 'signed',
    setpointId: '',
    setpointInvert: false,
    chargeId: '',
    dischargeId: '',
    powerId: '',
    powerInvert: false,
    maxChargeW: 0,
    maxDischargeW: 0,
    capacity: '',
    capacityUnit: 'kWh',
    minSoc: 10,
    maxSoc: 100,
    setpointUnit: 'W',
    setpointRefW: 0,
    rewriteSec: 0,
    advanced: false,
    safeSwitch: false,
};

/**
 * Converts the lists of 0.4.x ("Zendure" and "Other batteries") into the common list. Names and order stay the
 * same (Zendure first), so the object ids of the batteries do not change.
 *
 * @param zendure old Zendure list
 * @param generic old list of other batteries
 * @returns the common list
 */
export function migrateBatteries(
    zendure: ZendureDeviceConfig[] | undefined,
    generic: GenericDeviceConfig[] | undefined,
): BatteryConfig[] {
    const fromZendure = (zendure ?? []).map((z): BatteryConfig => ({
        ...BATTERY_DEFAULTS,
        type: 'zendure',
        enabled: z.enabled !== false,
        name: z.name,
        device: z.device ?? '',
        ip: z.ip ?? '',
        priority: normPriority(z.priority),
        capacity: z.capacity ?? '',
        capacityUnit: z.capacityUnit ?? 'kWh',
        maxChargeW: Number(z.maxChargeW) || 0,
        maxDischargeW: Number(z.maxDischargeW) || 0,
    }));
    const fromGeneric = (generic ?? []).map((g): BatteryConfig => {
        const { preset, presetDevice, ...rest } = g;
        const type = asBatteryType(preset);
        return {
            ...BATTERY_DEFAULTS,
            ...rest,
            enabled: g.enabled !== false,
            priority: normPriority(g.priority),
            type,
            device: type === 'custom' ? '' : (presetDevice ?? ''),
            ip: '',
        };
    });
    return [...fromZendure, ...fromGeneric];
}

/**
 * Splits the common list into the configurations the drivers take. Disabled entries are kept (the caller names
 * them when no battery is active). Zendure devices come first, as in 0.4.x, so object names stay the same.
 *
 * @param list batteries as saved
 * @returns Zendure devices and other batteries
 */
export function splitBatteries(list: BatteryConfig[] | undefined): {
    zendure: ZendureDeviceConfig[];
    generic: GenericDeviceConfig[];
    observed: (ObservedConfig & { enabled: boolean })[];
} {
    const zendure: ZendureDeviceConfig[] = [];
    const generic: GenericDeviceConfig[] = [];
    const observed: (ObservedConfig & { enabled: boolean })[] = [];
    const num = (v: unknown, def: number): number =>
        v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? def : Number(v);
    for (const b of list ?? []) {
        const type = asBatteryType(b.type);
        if (type === 'observe') {
            observed.push({
                enabled: b.enabled !== false,
                name: b.name,
                socId: (b.socId ?? '').trim(),
                powerMode: b.powerMode === 'split' ? 'split' : 'signed',
                powerId: (b.powerId ?? '').trim(),
                powerInvert: b.powerInvert === true,
                powerChargeId: (b.powerChargeId ?? '').trim(),
                powerDischargeId: (b.powerDischargeId ?? '').trim(),
                chargeFromSoc: num(b.chargeFromSoc, OBSERVED_DEFAULTS.chargeFromSoc),
                dischargeAtSoc: num(b.dischargeAtSoc, OBSERVED_DEFAULTS.dischargeAtSoc),
                hysteresis: Math.max(0, num(b.hysteresis, OBSERVED_DEFAULTS.hysteresis)),
                staleSec: Math.max(0, num(b.staleSec, 0)),
                connectionId: '',
            });
        } else if (type === 'zendure') {
            zendure.push({
                enabled: b.enabled !== false,
                name: b.name,
                device: (b.device ?? '').trim(),
                mqttBase: '',
                deviceId: '',
                capacity: b.capacity,
                capacityUnit: b.capacityUnit,
                ip: (b.ip ?? '').trim(),
                maxChargeW: Number(b.maxChargeW) || 0,
                maxDischargeW: Number(b.maxDischargeW) || 0,
                priority: normPriority(b.priority),
            });
        } else {
            const {
                device,
                ip: _ip,
                type: _type,
                powerMode: _powerMode,
                powerChargeId: _powerChargeId,
                powerDischargeId: _powerDischargeId,
                ...rest
            } = b;
            // Two measured states only for own data points; a preset brings its own (a leftover choice from
            // another type must not hide them).
            const split =
                type === 'custom' && b.powerMode === 'split'
                    ? {
                          powerMode: 'split' as const,
                          powerChargeId: (b.powerChargeId ?? '').trim(),
                          powerDischargeId: (b.powerDischargeId ?? '').trim(),
                      }
                    : {};
            generic.push({
                ...rest,
                ...split,
                enabled: b.enabled !== false,
                preset: type === 'custom' ? '' : type,
                presetDevice: type === 'custom' ? '' : (device ?? '').trim(),
            });
        }
    }
    return { zendure, generic, observed };
}

/**
 * @param list batteries as saved
 * @returns names of the batteries that are switched off ("Include this battery" unticked), in the order of
 * splitBatteries. They are not controlled, but their objects (e.g. self test results) stay for later.
 */
export function disabledBatteryNames(list: BatteryConfig[] | undefined): string[] {
    const all = splitBatteries(list);
    return [...all.zendure, ...all.generic, ...all.observed].filter(b => !b.enabled).map(b => b.name);
}

/**
 * @param existing id parts of the battery objects in the object tree (devices.<id>)
 * @param keep id parts of all configured batteries, the switched-off ones included
 * @returns the id parts whose objects can be removed (battery deleted in the settings)
 */
export function unusedDevices(existing: Iterable<string>, keep: Iterable<string>): string[] {
    const k = new Set(keep);
    return [...existing].filter(n => !k.has(n));
}

/** The settings that describe where the measured power of a battery comes from. */
export type MeasuredPowerConfig = Pick<
    GenericDeviceConfig,
    'powerId' | 'powerInvert' | 'powerMode' | 'powerChargeId' | 'powerDischargeId'
>;

/**
 * @param c measured power settings
 * @returns the states of the measured power (empty if not configured; "split" needs both states)
 */
export function measuredPowerIds(c: MeasuredPowerConfig): string[] {
    if (c.powerMode === 'split') {
        return c.powerChargeId && c.powerDischargeId ? [c.powerChargeId, c.powerDischargeId] : [];
    }
    return c.powerId ? [c.powerId] : [];
}

/**
 * Measured power of a battery: one signed state, or charge minus discharge from two states (their sign is ignored,
 * as many devices report the discharge power as positive and others as negative).
 *
 * @param c measured power settings
 * @param read reads a state as number (NaN if unknown)
 * @returns measured power [W], + charge / − discharge, NaN if not configured or unknown
 */
export function measuredPowerW(c: MeasuredPowerConfig, read: (id: string) => number): number {
    const ids = measuredPowerIds(c);
    if (!ids.length) {
        return NaN;
    }
    if (c.powerMode === 'split') {
        return Math.abs(read(ids[0])) - Math.abs(read(ids[1]));
    }
    const v = read(ids[0]);
    return c.powerInvert ? -v : v;
}
