/** Battery mode with evcc semantics (api.BatteryMode). */
export enum BatteryMode {
    NORMAL = 'normal',
    /** evcc "holddischarge" (called "hold" up to evcc 0.319): discharging blocked, surplus is charged. */
    HOLD = 'hold',
    CHARGE = 'charge',
    /** Charging blocked, the home consumption is covered. */
    HOLDCHARGE = 'holdcharge',
    DISCHARGE = 'discharge',
}

/** Numeric evcc battery modes as written by evcc's battery meter ("batterymode"), unchanged since evcc 0.320. */
export const BATTERY_MODE_BY_NUMBER: Readonly<Record<number, BatteryMode>> = {
    1: BatteryMode.NORMAL,
    2: BatteryMode.HOLD,
    3: BatteryMode.CHARGE,
    4: BatteryMode.HOLDCHARGE,
    5: BatteryMode.DISCHARGE,
};

/** Where the current target comes from. */
export enum TargetSource {
    /** evcc battery setting without optimizer automatic (e.g. discharge lock while fast charging). */
    EVCC = 'evcc',
    OPTIMIZER = 'optimizer',
    /** Zero feed-in because evcc is missing, silent or has no suggestion. */
    FALLBACK = 'fallback',
    /** Zero feed-in because following the optimizer is switched off. */
    MANUAL = 'manual',
}

/** The only interface between mode selection and controller. All powers apply to the sum of all devices. */
export interface Target {
    source: TargetSource;
    mode: BatteryMode;
    /** Lower charge limit [W]; > 0 forces charging (also from the grid). */
    minChargeW: number;
    maxChargeW: number;
    /** Lower discharge limit [W, absolute]; > 0 forces discharging (also into the grid). */
    minDischargeW: number;
    maxDischargeW: number;
    /** Human readable description of the target. */
    info: string;
    /** Plan following: planned grid feed-in of the slot [W]; the battery only takes the surplus above it. */
    planFeedInW?: number;
    /** Planned charge power of the slot [W] (lower bound of the charge cap, no forced charging). */
    planChargeW?: number;
}

/** evcc optimizer suggestion for the current time slot. */
export interface Suggestion {
    action: string;
    chargeW: number;
    dischargeW: number;
    /** Planned grid flow of the slot [W], + import / − export; null = evcc < 0.318 (field missing). */
    gridW: number | null;
}

/** AC direction a device is set to. Devices without a mode switch report null. */
export type DeviceDirection = 'charge' | 'discharge' | null;

/** State of one device in one control cycle, as read from the device. */
export interface DeviceStatus {
    online: boolean;
    soc: number;
    minSoc: number;
    maxSoc: number;
    /** Maximum power of the device (device and app limits) [W], independent of the SoC; 0 when offline. */
    maxChargeW: number;
    maxDischargeW: number;
    /** Direction the device is set to (own command or feedback), null = unknown or not applicable. */
    direction: DeviceDirection;
    /** True while the device calibrates its battery (it ignores commands then). */
    calibrating: boolean;
    /** Charge power the device may take right now [W] (0 when full, offline or not reacting in this direction). */
    canChargeW: number;
    /** Discharge power the device may deliver right now [W] (0 when empty, offline or not reacting in this direction). */
    canDischargeW: number;
    /** True from the first missing reaction until the next new value: says nothing about the response time. */
    retrying?: boolean;
    /** Usable capacity as entered in the settings [Wh], NaN if missing. */
    capacityWh: number;
    /** Housing temperature [°C] or NaN. */
    temperatureC: number;
    /** Short note for the status display (throttling, calibration …), empty = nothing special. */
    note: string;
}

/** Result of setting a device. */
export interface ApplyResult {
    /** True if the device stays at 0 W because of a lock (mode switch, unreadable mode). */
    blocked: boolean;
    /** Power actually commanded [W] (+ charge / − discharge). */
    appliedW: number;
    /** True if the device stays at 0 W because the power is below the smallest one it accepts. */
    belowMin?: boolean;
}

/** One battery pack of a device (display only). */
export interface PackInfo {
    /** Serial number of the pack. */
    sn: string;
    soc: number;
    /** Power of the pack [W]. */
    powerW: number;
    /** charging / discharging / idle as reported. */
    state: string;
    /** Highest temperature in the pack [°C]. */
    temperatureC: number;
    /** Lowest / highest cell voltage [V]. */
    minCellV: number;
    maxCellV: number;
    /** Pack voltage [V] and current [A, negative = discharging]. */
    voltageV: number;
    currentA: number;
    firmware: string;
}

/** Additional information of a device for the display; nothing of it is used by the control. */
export interface DeviceInfo {
    model: string;
    firmware: string;
    /** Battery state as reported by the device (charging / discharging / idle). */
    packState: string;
    /** Remaining discharge time reported by the device [min], NaN = unknown. */
    remainingMin: number;
    /** Largest difference between the highest and the lowest cell voltage of all packs [V], NaN = unknown. */
    cellSpreadV: number;
    /** Coldest / warmest pack [°C], NaN = unknown. */
    packTempMinC: number;
    packTempMaxC: number;
    /** Energy charged from the grid since the counting began, from the device's local interface [kWh], NaN = unknown. */
    energyFromGridKwh: number;
    /** Energy delivered to the house since the counting began, from the device's local interface [kWh], NaN = unknown. */
    energyToHomeKwh: number;
    packs: PackInfo[];
}
