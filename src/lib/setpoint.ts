/**
 * Conversion between a power [W] and the value of a setpoint state, shared by the generic driver and the direction
 * test so that both always write the same value. A setpoint is in watts, or in percent of a reference power
 * (e.g. SunSpec InWRte/OutWRte); a preset may add a scale factor from the raw register value (e.g. 0.01 for a
 * SunSpec scale factor of -2).
 */

/** The settings that define the unit of a setpoint state (fields of GenericDeviceConfig). */
export interface SetpointUnit {
    /** "percent": the setpoint is written in % of setpointRefW; missing = "W". */
    setpointUnit?: 'W' | 'percent';
    /** Power that corresponds to 100 % [W]. */
    setpointRefW?: number;
    /** Factor from the setpoint state's raw value to watts or percent, missing or invalid = 1. */
    setpointScale?: number;
}

/**
 * @param unit unit of the setpoint ("percent" = percent of refW)
 * @param refW power that corresponds to 100 % [W]
 * @returns the reference power when the setpoint is a percentage, 0 when it is in watts
 */
function refPower(unit: SetpointUnit['setpointUnit'], refW: number | undefined): number {
    return unit === 'percent' && (refW ?? 0) > 0 ? Number(refW) : 0;
}

/**
 * @param scale scale factor as configured
 * @returns the factor from the raw value to watts or percent, 1 if missing or invalid
 */
function validScale(scale: number | undefined): number {
    const s = Number(scale);
    return s > 0 ? s : 1;
}

/**
 * Converts a power into the value written to the setpoint state.
 *
 * @param w power [W]
 * @param unit unit of the setpoint ("percent" = percent of refW)
 * @param refW power that corresponds to 100 % [W]
 * @param scale factor from the raw state value to watts or percent (e.g. 0.01), missing or invalid = 1
 * @returns watts, percent of refW in 0.1 % steps, or the raw register value if a scale is set
 */
export function setpointToDevice(w: number, unit: 'W' | 'percent' | undefined, refW?: number, scale?: number): number {
    const ref = refPower(unit, refW);
    const s = validScale(scale);
    if (s !== 1) {
        // Raw register value (e.g. SunSpec InWRte with scale factor -2: 50 % = 5000).
        return Math.round((ref ? (w / ref) * 100 : w) / s);
    }
    return ref ? Math.round((w / ref) * 1000) / 10 : w;
}

/**
 * Converts the value read from a setpoint state into a power.
 *
 * @param v value as read from the setpoint state
 * @param unit unit of the setpoint ("percent" = percent of refW)
 * @param refW power that corresponds to 100 % [W]
 * @param scale factor from the raw state value to watts or percent (e.g. 0.01), missing or invalid = 1
 * @returns power [W] (rounded when the setpoint is a percentage)
 */
export function setpointFromDevice(
    v: number,
    unit: 'W' | 'percent' | undefined,
    refW?: number,
    scale?: number,
): number {
    const ref = refPower(unit, refW);
    const u = v * validScale(scale);
    return ref ? Math.round((u / 100) * ref) : u;
}

/**
 * @param cfg settings of the setpoint
 * @param w power [W]
 * @returns the value to write to the setpoint state, see setpointToDevice
 */
export function toDevice(cfg: SetpointUnit, w: number): number {
    return setpointToDevice(w, cfg.setpointUnit, cfg.setpointRefW, cfg.setpointScale);
}

/**
 * @param cfg settings of the setpoint
 * @param v value as read from the setpoint state
 * @returns power [W], see setpointFromDevice
 */
export function fromDevice(cfg: SetpointUnit, v: number): number {
    return setpointFromDevice(v, cfg.setpointUnit, cfg.setpointRefW, cfg.setpointScale);
}

/** What a setpoint state accepts, read from its object (common.min / max / step), in the unit of the state. */
export interface SetpointLimits {
    /** Smallest value other than 0; missing = every small value is possible. */
    min?: number;
    /** Largest value; missing = no limit. */
    max?: number;
    /** Values are multiples of this; missing = any value. */
    step?: number;
}

/**
 * Reads the limits of a setpoint state for one direction. States with one signed value have a range around 0, so
 * only a minimum above 0 is a smallest power (e.g. EcoFlow: 200-2900 W in steps of 100 W).
 *
 * @param common common part of the state object
 * @returns the limits, undefined if the object sets none that make sense
 */
export function setpointLimits(
    common: { min?: unknown; max?: unknown; step?: unknown } | null | undefined,
): SetpointLimits | undefined {
    const positive = (v: unknown): number | undefined =>
        typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
    const max = positive(common?.max);
    const min = positive(common?.min);
    const step = positive(common?.step);
    if (min !== undefined && max !== undefined && min >= max) {
        return step ? { step } : undefined;
    }
    return max || min || step ? { min, max, step } : undefined;
}

/**
 * Rounds a value to the step of the state, the same way js-controller does when the value is written; never above
 * the maximum.
 *
 * @param v value in the unit of the state
 * @param limits limits of the state
 * @returns the value the state will hold
 */
export function roundToStep(v: number, limits: SetpointLimits | undefined): number {
    if (!limits?.step) {
        return v;
    }
    const inv = 1 / limits.step;
    const r = Math.round(v * inv) / inv;
    return limits.max && Math.abs(r) > limits.max ? (Math.sign(r) * Math.floor(limits.max * inv)) / inv : r;
}
