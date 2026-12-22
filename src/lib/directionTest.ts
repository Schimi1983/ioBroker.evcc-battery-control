/**
 * Direction test of a battery (all types except Zendure): writes a small charge or discharge setpoint for a short time and checks
 * with the measured power whether the battery went the expected way. It catches the most common setup error,
 * a wrong sign (setpoint or measured power inverted), before the control runs with it.
 */
import { fromDevice, roundToStep, type SetpointLimits, toDevice } from './setpoint';

// Kept here for callers and tests that import it from the direction test.
export { setpointToDevice } from './setpoint';

/** The settings of one battery the test needs (taken from the unsaved form of the settings page). */
export interface DirectionTestConfig {
    setpointMode: 'signed' | 'split';
    setpointId: string;
    setpointInvert: boolean;
    chargeId: string;
    dischargeId: string;
    powerId: string;
    powerInvert: boolean;
    /** Measured power as two states (charge / discharge) instead of one signed state. */
    powerMode?: 'signed' | 'split';
    powerChargeId?: string;
    powerDischargeId?: string;
    /** "percent": the setpoint is written in % of setpointRefW. */
    setpointUnit?: 'W' | 'percent';
    setpointRefW?: number;
    /** Set by a preset: factor from the setpoint state's raw value to its unit (e.g. 0.01 for SunSpec scale factor -2). */
    setpointScale?: number;
    /** Mode and control states of a template (e.g. Marstek), see GenericDeviceConfig. */
    modeId?: string;
    modeCharge?: number;
    modeDischarge?: number;
    modeStop?: number;
    enableId?: string;
    enableOn?: number;
    enableOff?: number;
    /** Limits per setpoint state id, see setpointLimits. */
    limits?: Record<string, SetpointLimits>;
}

/**
 * @param id state id
 * @param value value
 * @returns the write as a list, empty if the state or value is missing
 */
function opt(id: string | undefined, value: number | undefined): [string, number][] {
    return id && value !== undefined && Number.isFinite(value) ? [[id, value]] : [];
}

/** Charge or discharge. */
export type TestDirection = 'charge' | 'discharge';

/** Power written during the test [W] - small enough for every battery, large enough to measure. */
export const TEST_POWER_W = 100;
/** Duration of the test [ms]. */
export const TEST_DURATION_MS = 30_000;
/** Without a reaction after this time the test writes its values once more [ms]. */
export const TEST_REPEAT_MS = 10_000;
/** Pause between two writes, some devices drop commands that follow too fast [ms]. */
export const TEST_WRITE_GAP_MS = 200;
/** Measured power that counts as a reaction [W]. */
export const TEST_REACTION_W = 30;

/**
 * State of the control when a direction test is asked for.
 * "running": the control was started; "starting": the adapter is still starting and will start it;
 * "idle": the saved settings are incomplete, so the adapter does not control anything.
 */
export type ControlPhase = 'running' | 'starting' | 'idle';

/**
 * Two writers must never meet on one battery: the test only runs while nothing else writes to the batteries.
 *
 * @param phase state of the control
 * @param enabled value of control.enabled (true if the state does not exist yet: the default)
 * @returns true if the test has to wait until the control is switched off
 */
export function controlBlocksTest(phase: ControlPhase, enabled: boolean): boolean {
    return phase !== 'idle' && enabled;
}

/** Result of the test, a key of admin/i18n (result_test...). */
export type TestVerdict = 'ok' | 'reversed' | 'none';

/**
 * @param cfg battery settings
 * @param direction charge or discharge
 * @returns power for the test [W]: TEST_POWER_W, or the smallest power the battery accepts if that is more
 */
export function testPowerW(cfg: DirectionTestConfig, direction: TestDirection): number {
    const id = cfg.setpointMode === 'signed' ? cfg.setpointId : direction === 'charge' ? cfg.chargeId : cfg.dischargeId;
    const limits = cfg.limits?.[id];
    const min = limits?.min ? fromDevice(cfg, limits.min) : 0;
    const raw = toDevice(cfg, Math.max(TEST_POWER_W, min));
    const rounded = roundToStep(raw, limits);
    return rounded === raw || rounded === 0 ? Math.max(TEST_POWER_W, min) : fromDevice(cfg, rounded);
}

/**
 * @param cfg battery settings
 * @param direction charge or discharge
 * @returns the writes that start the test, in order: control taken over, unused direction to 0, mode, power
 */
export function testWrites(cfg: DirectionTestConfig, direction: TestDirection): [string, number][] {
    const power = testPowerW(cfg, direction);
    const w = direction === 'charge' ? power : -power;
    // Devices with a mode (e.g. Marstek) take a power only after the control was handed over and the mode is set.
    const takeOver = opt(cfg.enableId, cfg.enableOn);
    const mode = opt(cfg.modeId, direction === 'charge' ? cfg.modeCharge : cfg.modeDischarge);
    if (cfg.setpointMode === 'signed') {
        return [...takeOver, ...mode, [cfg.setpointId, toDevice(cfg, cfg.setpointInvert ? -w : w)]];
    }
    const p = toDevice(cfg, power);
    return direction === 'charge'
        ? [...takeOver, [cfg.dischargeId, 0], ...mode, [cfg.chargeId, p]]
        : [...takeOver, [cfg.chargeId, 0], ...mode, [cfg.dischargeId, p]];
}

/**
 * @param cfg battery settings
 * @returns the writes that end the test (0 W on every setpoint, stop mode, own control back)
 */
export function stopWrites(cfg: DirectionTestConfig): [string, number][] {
    const zero: [string, number][] =
        cfg.setpointMode === 'signed'
            ? [[cfg.setpointId, 0]]
            : [
                  [cfg.chargeId, 0],
                  [cfg.dischargeId, 0],
              ];
    // The test runs while the control is off: the device gets its own control back afterwards.
    return [...zero, ...opt(cfg.modeId, cfg.modeStop), ...opt(cfg.enableId, cfg.enableOff)];
}

/**
 * @param cfg battery settings
 * @returns an error key if a needed data point is missing, otherwise undefined
 */
export function missingSetpoint(cfg: DirectionTestConfig): string | undefined {
    if (cfg.setpointMode === 'signed') {
        return cfg.setpointId ? undefined : 'result_testNoSetpoint';
    }
    return cfg.chargeId && cfg.dischargeId ? undefined : 'result_testNoSetpoint';
}

/**
 * Judges the measured power during the test.
 *
 * @param direction what was asked for
 * @param before measured power before the test [W] (NaN if unknown) - the change counts, not the absolute value
 * @param samples measured power values during the test as read [W]
 * @param powerInvert the measured power is + discharge / - charge
 * @returns ok (went the asked way), reversed (went the other way) or none (no reaction)
 */
export function judgeTest(
    direction: TestDirection,
    before: number,
    samples: number[],
    powerInvert: boolean,
): TestVerdict {
    const base = Number.isFinite(before) ? before : 0;
    const values = samples.filter(Number.isFinite).map(v => (powerInvert ? -(v - base) : v - base));
    if (!values.length) {
        return 'none';
    }
    // + charge / - discharge after the invert; the strongest reading counts, the battery needs a moment to react.
    const most = values.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
    if (Math.abs(most) < TEST_REACTION_W) {
        return 'none';
    }
    const charged = most > 0;
    return charged === (direction === 'charge') ? 'ok' : 'reversed';
}
