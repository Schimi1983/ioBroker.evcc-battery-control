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
            /** Grid standard (country) for Zendure devices on an own MQTT broker, 0 = Germany. */
            zendureOwnBroker: boolean;
            zendureGridStandard: number;
            /** Power steps for Zendure devices on an own MQTT broker [W]. */
            zendureChargeStepW: number;
            zendureDischargeStepW: number;
            /** Smallest power other than 0 for Zendure devices on an own MQTT broker [W]. */
            zendureMinPowerW: number;
            genericDevices: GenericDeviceConfig[];
            kp: number;
            ki: number;
            deadbandW: number;
            /** Derive KI from the self test results (slowest battery). */
            autoTune: boolean;
        }
    }
}

// this is required so the above AdapterConfig is found by TypeScript / type checking
export {};
