// This file extends the AdapterConfig type from "@iobroker/types"

import type { GenericDeviceConfig, ZendureDeviceConfig } from './config';

declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /** Grid power at the house connection [W], + import / − export. */
            gridStateId: string;
            gridInvert: boolean;
            /** Control cycle [s]. */
            intervalSec: number;
            useEvcc: boolean;
            /** MQTT prefix of evcc in ioBroker, e.g. "mqtt.0.evcc". */
            evccBase: string;
            /** Index of the home battery below <evccBase>.site.battery.devices (evcc counts from 1). */
            evccBatteryIndex: number | string;
            zendureDevices: ZendureDeviceConfig[];
            /** Switch on smartMode of Zendure devices (settings in RAM instead of flash). */
            zendureSmartMode: boolean;
            genericDevices: GenericDeviceConfig[];
            kp: number;
            ki: number;
            deadbandW: number;
            /** Derive KI from the self test results (slowest battery). */
            autoTune: boolean;
            learnCapacity: boolean;
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
