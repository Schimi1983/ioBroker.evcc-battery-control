/**
 * Direction test of a battery (all types except Zendure): writes a small charge or discharge setpoint for a short time and checks
 * with the measured power whether the battery went the expected way. It catches the most common setup error,
 * a wrong sign (setpoint or measured power inverted), before the control runs with it.
 */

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
    /** Mode and control states of a template (e.g. Marstek), see GenericDeviceConfig. */
    modeId?: string;
    modeCharge?: number;
    modeDischarge?: number;
    modeStop?: number;
    enableId?: string;
    enableOn?: number;
    enableOff?: number;
}

/**
 * @param id state id
 * @param value value
 * @returns the write as a list, empty if the state or value is missing
 */
function opt(id: string | undefined, value: number | undefined): [string, number][] {
    return id && value !== undefined && Number.isFinite(value) ? [[id, value]] : [];
}

/**
 * @param cfg battery settings
 * @param w power [W]
 * @returns the value to write (watts, or percent of the reference power in 0.1 % steps)
 */
function toDevice(cfg: DirectionTestConfig, w: number): number {
    const ref = cfg.setpointUnit === 'percent' && (cfg.setpointRefW ?? 0) > 0 ? Number(cfg.setpointRefW) : 0;
    return ref ? Math.round((w / ref) * 1000) / 10 : w;
}

/** Charge or discharge. */
export type TestDirection = 'charge' | 'discharge';

/** Power written during the test [W] - small enough for every battery, large enough to measure. */
export const TEST_POWER_W = 100;
/** Duration of the test [ms]. */
export const TEST_DURATION_MS = 30_000;
/** Measured power that counts as a reaction [W]. */
export const TEST_REACTION_W = 30;

/** Result of the test, a key of admin/i18n (result_test...). */
export type TestVerdict = 'ok' | 'reversed' | 'none';

/**
 * @param cfg battery settings
 * @param direction charge or discharge
 * @returns the writes that start the test, in order (the unused direction goes to 0 first)
 */
export function testWrites(cfg: DirectionTestConfig, direction: TestDirection): [string, number][] {
    const w = direction === 'charge' ? TEST_POWER_W : -TEST_POWER_W;
    // Devices with a mode (e.g. Marstek) take a power only after the control was handed over and the mode is set.
    const before = [
        ...opt(cfg.enableId, cfg.enableOn),
        ...opt(cfg.modeId, direction === 'charge' ? cfg.modeCharge : cfg.modeDischarge),
    ];
    if (cfg.setpointMode === 'signed') {
        return [...before, [cfg.setpointId, toDevice(cfg, cfg.setpointInvert ? -w : w)]];
    }
    const p = toDevice(cfg, TEST_POWER_W);
    return direction === 'charge'
        ? [[cfg.dischargeId, 0], ...before, [cfg.chargeId, p]]
        : [[cfg.chargeId, 0], ...before, [cfg.dischargeId, p]];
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
