import type { CapacityUnit } from './capacity';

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
    /** Write the setpoint again every n seconds even if unchanged (0 = off), for devices with a revert timeout. */
    rewriteSec?: number;
    /** Ready-made settings of another adapter (see presets.ts); empty = own data points. */
    preset?: string;
    /** Device of the preset (base id chosen on the settings page). */
    presetDevice?: string;
    /** Settings page only: shows the advanced fields (unit, re-write). */
    advanced?: boolean;
}

/**
 * @param p priority as entered (1 = first, 2 = normal, 3 = last)
 * @returns a valid priority, 2 for anything else
 */
export function normPriority(p: unknown): number {
    const n = Number(p);
    return n === 1 || n === 3 ? n : 2;
}
