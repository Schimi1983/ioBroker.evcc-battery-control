import type { CapacityUnit } from './capacity';

/**
 * Device configuration as stored in the instance settings (native). Kept separate from the logic so drivers and
 * tests can use it without the adapter.
 */

/** A Zendure device connected via local MQTT (Home Assistant format). */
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
    /** Up to 0.1.x: capacity of ONE pack [Wh]; converted to capacity on the first start. */
    packCapacityWh?: number;
    /** IP address of the device (optional): reads the charge limit set in the app via the local REST interface. */
    ip: string;
    /** Only use less power than the device can (0 = device value). */
    maxChargeW: number;
    maxDischargeW: number;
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
    /** Up to 0.1.x: capacity [Wh]; converted to capacity on the first start. */
    capacityWh?: number;
    minSoc: number;
    maxSoc: number;
}
