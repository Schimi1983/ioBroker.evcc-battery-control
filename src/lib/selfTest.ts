/** Measured response of one device (all times in seconds). */
export interface SelfTestResult {
    /** Time from the command until the meter shows 30 % of the step. */
    deadTimeS: number;
    /** Time until the meter shows 63 % of the step - the value the tuning uses. */
    responseTimeS: number;
    /** Time until the meter shows 90 % of the step. */
    settleTimeS: number;
    /** Step seen at the meter / commanded step [%] (100 = the device delivers exactly what it is told). */
    gainPct: number;
    /** Step size used [W]. */
    stepW: number;
    /** Smallest charge power the device delivers [W], NaN if not measured. */
    minChargeW: number;
    /** Smallest discharge power the device delivers [W], NaN if not measured. */
    minDischargeW: number;
    /** Restlessness of the grid meter in a quiet house: typical half spread of its values [W], NaN = unknown. */
    meterNoiseW: number;
    /** Typical time between two values of the grid meter [s], NaN = unknown. */
    meterIntervalS: number;
}

/** Tuning of the self test. */
export interface SelfTestParams {
    /** Wanted step [W]; lowered to half of what the device can do right now. */
    stepW: number;
    /** Repetitions per direction (median is used). */
    repeats: number;
    /** The meter must be quiet for this long before a step [ms]. */
    quietMs: number;
    /** Allowed spread of the meter while quiet: max(quietMinW, quietShare × step) [W]. */
    quietMinW: number;
    quietShare: number;
    /** A step is given up after this long without reaching 90 % [ms]. */
    stepTimeoutMs: number;
    /** The meter values after reaching 90 % that are averaged for the gain. */
    holdMs: number;
    /**
     * Minimum time at 0 W before the first step [ms]: the device may have run at some power before and its
     * dead time is not known yet.
     */
    firstQuietMs: number;
    /** A whole test is given up after this long (house too restless) [ms]. */
    maxDurationMs: number;
    /** Stop once this many steps were disturbed. */
    maxDisturbed: number;
    /** Powers tried one after the other to find the smallest one the device delivers [W]. */
    minLadderW: number[];
    /** Time per power of the ladder [ms]. */
    minHoldMs: number;
    /** The device counts as delivering once its own reading reaches this share of the command. */
    minShare: number;
}

export const DEFAULT_SELF_TEST: SelfTestParams = {
    stepW: 400,
    repeats: 3,
    quietMs: 8000,
    quietMinW: 40,
    quietShare: 0.15,
    stepTimeoutMs: 60000,
    holdMs: 6000,
    firstQuietMs: 30000,
    maxDurationMs: 20 * 60 * 1000,
    maxDisturbed: 6,
    minLadderW: [10, 20, 30, 40, 50, 60, 80, 100],
    minHoldMs: 20000,
    minShare: 0.6,
};

/** Number of meter intervals used to find out how often the meter reports. */
const METER_GAPS = 5;
/** Longest meter interval the waiting times follow [ms]; a meter that reports less often is too slow to test with. */
const METER_GAP_MAX_MS = 30000;
/** Values that arrive within this time count as one value, e.g. written twice by the meter adapter [ms]. */
const SAME_VALUE_MS = 100;
/** The device counts as stopped below this reading [W]. */
const MIN_ZERO_W = 5;
/** At least this long at 0 W before the minimum power search [ms]. */
const MIN_SETTLE_MS = 5000;

/** Phases of one step: wait for a quiet meter, step, hold to measure the gain, back to 0 W. */
type Phase = 'quiet' | 'step' | 'hold' | 'back' | 'min';

/** Measurement of one step [ms]. */
interface StepSample {
    deadMs: number;
    responseMs: number;
    settleMs: number;
    gain: number;
}

/** What the controller should do with the tested device in this cycle. */
export interface SelfTestCommand {
    /** Target power for the tested device (+ charge / − discharge). */
    targetW: number;
    /** Test finished (successfully or not). */
    done: boolean;
}

/**
 * Measures how fast and how exactly one device reacts at the grid meter, by small power steps while all other
 * devices keep their power. Each direction is stepped `repeats` times from 0 W; the median of the repetitions is
 * the result, so a single disturbance (kettle, pump) does not spoil it. Steps that the house disturbs are repeated.
 *
 * The meter is the reference on purpose: the controller only sees the meter, so the delay that matters includes the
 * device, the network and the meter's own reporting interval.
 */
export class SelfTest {
    private readonly directions: (1 | -1)[];
    private dirIdx = 0;
    private rep = 0;
    private phase: Phase = 'quiet';
    private phaseSince: number;
    private readonly startedAt: number;
    /** Meter values of the current phase. */
    private window: { t: number; w: number }[] = [];
    private baseline = 0;
    /** Time the step command was actually given to the device (after a possible direction switch). */
    private commandAt = 0;
    private reached: { dead?: number; response?: number; settle?: number } = {};
    private readonly samples: Record<string, StepSample[]> = { 1: [], '-1': [] };
    private disturbed = 0;
    /** Longest time to 90 % seen so far: after a step back to 0 W the meter needs at least this long. */
    private longestSettleMs = 0;
    /** Time of the last change of the commanded power. */
    private lastCommandChange: number;
    private finished = false;
    private failure = '';
    private readonly stepW: number;
    /** Position in the ladder of the minimum power search. */
    private minIdx = 0;
    /** Smallest power found per direction [W]. */
    private readonly minFound: Record<string, number> = { 1: NaN, '-1': NaN };
    /** Half the spread of the meter per quiet phase [W]. */
    private readonly noiseSamples: number[] = [];
    /** Time between two meter values, over all phases [ms]. */
    private readonly gapSamples: number[] = [];
    /** Time of the last meter value [ms]. */
    private lastGridAt = 0;
    /** Short text for the status state. */
    public statusText = 'starting';

    /**
     * @param now start time [ms]
     * @param canChargeW charge power the device can take now
     * @param canDischargeW discharge power the device can deliver now
     * @param params tuning
     * @param probeMin also search the smallest power per direction (needs the device's own power reading)
     */
    public constructor(
        now: number,
        canChargeW: number,
        canDischargeW: number,
        private readonly params: SelfTestParams = DEFAULT_SELF_TEST,
        private readonly probeMin = false,
    ) {
        this.startedAt = now;
        this.phaseSince = now;
        this.lastCommandChange = now;
        const half = (w: number): number => Math.floor(w / 2);
        // Only directions the device can do right now (not full / not empty), half of its power at most so the
        // step stays far from any limit.
        this.directions = [];
        if (half(canChargeW) >= 100) {
            this.directions.push(1);
        }
        if (half(canDischargeW) >= 100) {
            this.directions.push(-1);
        }
        const possible = Math.min(...this.directions.map(d => half(d > 0 ? canChargeW : canDischargeW)));
        this.stepW = Math.min(params.stepW, Number.isFinite(possible) ? possible : 0);
        if (!this.directions.length) {
            this.fail('the device can neither charge nor discharge right now (full, empty or offline)');
        }
    }

    /** @returns true when the test is over */
    public get isDone(): boolean {
        return this.finished;
    }

    /** @returns why the test failed, "" if it did not */
    public get error(): string {
        return this.failure;
    }

    /**
     * Stops the test from outside (control off, grid sensor fault, evcc forces a mode …).
     *
     * @param reason text for the status
     */
    public abort(reason: string): void {
        if (!this.finished) {
            this.fail(reason);
        }
    }

    /**
     * Ends the test with an error.
     *
     * @param reason text for the status
     */
    private fail(reason: string): void {
        this.failure = reason;
        this.finished = true;
        this.statusText = `aborted: ${reason}`;
    }

    /**
     * Feeds a new meter value (event driven, so the timing has the resolution of the meter, not of the cycle).
     *
     * @param w grid power
     * @param t time of the value [ms]
     */
    public onGrid(w: number, t: number): void {
        if (this.finished || !Number.isFinite(w)) {
            return;
        }
        if (this.lastGridAt === 0) {
            this.lastGridAt = t;
        } else if (t - this.lastGridAt >= SAME_VALUE_MS) {
            this.gapSamples.push(t - this.lastGridAt);
            this.lastGridAt = t;
        }
        this.window.push({ t, w });
        if (this.phase !== 'step' || this.commandAt === 0) {
            return;
        }
        const dir = this.directions[this.dirIdx] ?? 1;
        // Charging raises the grid power, discharging lowers it.
        const share = ((w - this.baseline) * dir) / this.stepW;
        const after = t - this.commandAt;
        if (share < -0.5 || share > 2) {
            // Something else in the house switched - repeat this step.
            this.disturbed++;
            this.statusText = `step disturbed by the house (${Math.round(w - this.baseline)} W), repeating`;
            this.lastCommandChange = t;
            this.toPhase('back', t);
            return;
        }
        if (this.reached.dead === undefined && share >= 0.3) {
            this.reached.dead = after;
        }
        if (this.reached.response === undefined && share >= 0.63) {
            this.reached.response = after;
        }
        if (this.reached.settle === undefined && share >= 0.9) {
            this.reached.settle = after;
            this.toPhase('hold', t);
        }
    }

    /**
     * One control cycle.
     *
     * @param now current time [ms]
     * @param applied true if the device took the last target (not blocked by a direction switch)
     * @param deviceW power the device itself reports (+ charge / − discharge), only for the minimum power search
     * @returns the target for the tested device
     */
    public cycle(now: number, applied: boolean, deviceW = NaN): SelfTestCommand {
        if (this.finished) {
            return { targetW: 0, done: true };
        }
        // A meter that is too slow for the test anyway gets no extra time (1.2: a 30 s meter varies around 30 s).
        const gapMs = this.meterGapMs();
        const tooSlow = gapMs > 1.2 * METER_GAP_MAX_MS;
        const maxMs = tooSlow ? this.params.maxDurationMs : this.atLeastMeterGaps(this.params.maxDurationMs, 90);
        if (now - this.startedAt > maxMs) {
            this.fail(
                tooSlow
                    ? `took too long - the grid meter sends a value only every ${Math.round(gapMs / 1000)} s`
                    : 'took too long - the consumption in the house was too restless',
            );
            return { targetW: 0, done: true };
        }
        if (this.disturbed > this.params.maxDisturbed) {
            this.fail('too many disturbances by other consumers - try again when the house is quiet');
            return { targetW: 0, done: true };
        }
        const dir = this.directions[this.dirIdx] ?? 1;
        const label = dir > 0 ? 'charging' : 'discharging';
        switch (this.phase) {
            case 'quiet': {
                // 0 W and wait until the meter is quiet long enough; its median is the baseline of the step.
                // The meter only shows the return to 0 W after the dead time - a constant old value would look
                // quiet. So wait at least as long as the slowest step took (or firstQuietMs before the first one).
                const quietMs = this.atLeastMeterGaps(this.params.quietMs, 2.5);
                const minWait = quietMs + (this.longestSettleMs > 0 ? this.longestSettleMs : this.params.firstQuietMs);
                if (now - this.lastCommandChange < minWait) {
                    this.statusText = `${label} step ${this.rep + 1}/${this.params.repeats}: waiting for 0 W at the meter`;
                    return { targetW: 0, done: false };
                }
                const recent = this.window.filter(v => v.t >= now - quietMs);
                const limit = Math.max(this.params.quietMinW, this.params.quietShare * this.stepW);
                const spread = recent.length
                    ? Math.max(...recent.map(v => v.w)) - Math.min(...recent.map(v => v.w))
                    : 0;
                this.statusText = `${label} step ${this.rep + 1}/${this.params.repeats}: waiting for a quiet house`;
                if (recent.length >= 2 && spread <= limit) {
                    this.baseline = median(recent.map(v => v.w));
                    this.noteMeter(recent);
                    this.toPhase('step', now);
                    this.commandAt = 0;
                    this.lastCommandChange = now;
                }
                return { targetW: 0, done: false };
            }
            case 'step': {
                if (this.commandAt === 0 && applied) {
                    // The step only starts when the device took the command (a direction switch may take a while).
                    this.commandAt = now;
                }
                this.statusText = `${label} step ${this.rep + 1}/${this.params.repeats}: ${this.stepW} W, waiting for the meter`;
                if (this.commandAt > 0 && now - this.commandAt > this.atLeastMeterGaps(this.params.stepTimeoutMs, 4)) {
                    // The device did not deliver 90 % in time; with partial delivery the gain tells why.
                    this.reached.settle ??= this.params.stepTimeoutMs;
                    this.reached.response ??= this.params.stepTimeoutMs;
                    this.reached.dead ??= this.params.stepTimeoutMs;
                    this.toPhase('hold', now);
                }
                return { targetW: dir * this.stepW, done: false };
            }
            case 'hold': {
                if (now - this.phaseSince >= this.atLeastMeterGaps(this.params.holdMs, 1.5)) {
                    const values = this.window.filter(v => v.t >= this.phaseSince).map(v => v.w);
                    const gain = values.length ? ((median(values) - this.baseline) * dir) / this.stepW : 0;
                    this.samples[String(dir)]?.push({
                        deadMs: this.reached.dead ?? this.params.stepTimeoutMs,
                        responseMs: this.reached.response ?? this.params.stepTimeoutMs,
                        settleMs: this.reached.settle ?? this.params.stepTimeoutMs,
                        gain,
                    });
                    this.longestSettleMs = Math.max(this.longestSettleMs, this.reached.settle ?? 0);
                    this.rep++;
                    this.lastCommandChange = now;
                    this.toPhase('back', now);
                }
                return { targetW: dir * this.stepW, done: false };
            }
            case 'min': {
                // Smallest power: small steps upwards, judged by the device's own reading - the meter is far too
                // restless for a few watts. Some devices simply stay at 0 W below their minimum (measured: a
                // SolarFlow 3000 Mix charges from 30 W, discharges from 40 W; a SolarFlow 2400 AC does 10 W).
                const ladder = this.params.minLadderW;
                if (this.minIdx < 0) {
                    // First down to 0 W: while the device ramps down from the test step its reading would look
                    // like a delivered small power.
                    this.statusText = `${label}: waiting for 0 W before searching the smallest power`;
                    const atZero = Number.isFinite(deviceW) && Math.abs(deviceW) <= MIN_ZERO_W;
                    if (
                        (atZero && now - this.phaseSince >= MIN_SETTLE_MS) ||
                        now - this.phaseSince >= this.params.stepTimeoutMs
                    ) {
                        this.minIdx = 0;
                        this.commandAt = 0;
                        return { targetW: dir * (ladder[0] ?? 0), done: false };
                    }
                    return { targetW: 0, done: false };
                }
                const w = ladder[this.minIdx] ?? 0;
                this.statusText = `${label}: searching the smallest power, ${w} W`;
                if (this.commandAt === 0 && applied) {
                    this.commandAt = now;
                }
                if (this.commandAt > 0 && deviceW * dir >= w * this.params.minShare) {
                    this.minFound[String(dir)] = w;
                    return this.nextDirection(now);
                }
                if (this.commandAt > 0 && now - this.commandAt >= this.params.minHoldMs) {
                    this.minIdx++;
                    this.commandAt = 0;
                    if (this.minIdx >= ladder.length) {
                        return this.nextDirection(now);
                    }
                    return { targetW: dir * (ladder[this.minIdx] ?? 0), done: false };
                }
                return { targetW: dir * w, done: false };
            }
            case 'back':
            default: {
                // Back to 0 W; the next quiet phase waits until the meter settled again.
                if (this.rep >= this.params.repeats) {
                    if (this.probeMin) {
                        this.minIdx = -1;
                        this.toPhase('min', now);
                        return { targetW: 0, done: false };
                    }
                    return this.nextDirection(now);
                }
                this.toPhase('quiet', now);
                return { targetW: 0, done: false };
            }
        }
    }

    /**
     * Stretches a waiting time for meters that report rarely (e.g. a reading head every 10 s). With fixed times no
     * second value ever arrived in time, and the test ended after 20 min with "too restless" in a quiet house.
     *
     * @param ms waiting time for fast meters
     * @param gaps number of meter intervals the time has to cover
     * @returns the waiting time [ms]
     */
    private atLeastMeterGaps(ms: number, gaps: number): number {
        return Math.max(ms, gaps * Math.min(METER_GAP_MAX_MS, this.meterGapMs()));
    }

    /** @returns the usual time between two meter values [ms], 0 = not known yet */
    private meterGapMs(): number {
        return this.gapSamples.length ? median(this.gapSamples.slice(-METER_GAPS)) : 0;
    }

    /**
     * Notes how restless the meter is, from the values of a quiet phase.
     *
     * @param recent meter values of the quiet phase
     */
    private noteMeter(recent: { t: number; w: number }[]): void {
        // Half the spread: the meter swings this far to both sides of its middle.
        const w = recent.map(v => v.w);
        this.noiseSamples.push((Math.max(...w) - Math.min(...w)) / 2);
    }

    /**
     * Goes on with the next direction after all steps (and the minimum power search) of one direction.
     *
     * @param now current time
     * @returns the target for the tested device
     */
    private nextDirection(now: number): SelfTestCommand {
        this.rep = 0;
        this.dirIdx++;
        this.lastCommandChange = now;
        if (this.dirIdx >= this.directions.length) {
            this.finished = true;
            this.statusText = 'finished';
            return { targetW: 0, done: true };
        }
        this.toPhase('quiet', now);
        return { targetW: 0, done: false };
    }

    /**
     * Switches the phase and starts a new meter window.
     *
     * @param p new phase
     * @param now current time
     */
    private toPhase(p: Phase, now: number): void {
        this.phase = p;
        this.phaseSince = now;
        this.window = this.window.filter(v => v.t >= now);
        if (p !== 'step') {
            this.reached = p === 'hold' ? this.reached : {};
        }
        if (p === 'quiet' || p === 'back' || p === 'min') {
            this.commandAt = 0;
        }
    }

    /** @returns the result (median over all steps of both directions), null if nothing was measured */
    public result(): SelfTestResult | null {
        const all = [...(this.samples['1'] ?? []), ...(this.samples['-1'] ?? [])];
        if (!all.length) {
            return null;
        }
        const s = (ms: number): number => Math.round(ms / 100) / 10;
        return {
            deadTimeS: s(median(all.map(x => x.deadMs))),
            responseTimeS: s(median(all.map(x => x.responseMs))),
            settleTimeS: s(median(all.map(x => x.settleMs))),
            gainPct: Math.round(median(all.map(x => x.gain)) * 100),
            stepW: this.stepW,
            minChargeW: this.minFound['1'] ?? NaN,
            minDischargeW: this.minFound['-1'] ?? NaN,
            meterNoiseW: this.noiseSamples.length ? Math.round(median(this.noiseSamples)) : NaN,
            // Some meters only report changes: in a quiet house they pause although they are fast. The shortest gaps
            // (the lowest tenth) tell how fast they can report; with a fixed interval all gaps are about the same.
            meterIntervalS: this.gapSamples.length ? s(quantile(this.gapSamples, 0.1)) : NaN,
        };
    }
}

/**
 * Minimum power the control uses: one step of the search ladder above the measured value. Some devices start at a
 * power from 0 W but stop at the same power when it is lowered from above (SolarFlow 3000 Mix: starts discharging
 * at 30 W, stops at 30 W when coming from 40 W) - the margin keeps them running while the control goes down.
 *
 * @param measuredW smallest power found by the self test [W], NaN = not measured
 * @param ladder search ladder
 * @returns minimum power to use [W], NaN = not measured
 */
export function minPowerWithMargin(measuredW: number, ladder: number[] = DEFAULT_SELF_TEST.minLadderW): number {
    if (!(measuredW > 0)) {
        return NaN;
    }
    return ladder.find(w => w > measuredW) ?? measuredW;
}

/**
 * @param values numbers (not empty)
 * @returns the median
 */
export function median(values: number[]): number {
    const v = [...values].sort((a, b) => a - b);
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? (v[m] ?? 0) : ((v[m - 1] ?? 0) + (v[m] ?? 0)) / 2;
}

/**
 * @param values numbers (not empty)
 * @param share 0 = smallest, 1 = largest
 * @returns the value below which this share of the numbers lies
 */
function quantile(values: number[], share: number): number {
    const v = [...values].sort((a, b) => a - b);
    return v[Math.floor((v.length - 1) * share)] ?? 0;
}

/**
 * Integral factor from the slowest measured response time. For a battery the meter sees its power almost 1:1
 * after a dead time; for such a pure dead time process an integral gain of about 0.5 / dead time settles without
 * overshoot. The field values (response 5–6 s, KI 0.10) match this rule (0.55 / 5.5 s = 0.10).
 *
 *
 * Between two meter values the control adds up the same old value again and again. With a value every 10 s, KI 0.2
 * would correct twice the error and oscillate. So one meter value may correct its error once: 0.7 by the integral,
 * the rest by the proportional part (KP 0.3). Simulated for 2 to 30 s and every phase of the meter, this settles
 * fastest without oscillation.
 *
 * @param responseTimeS slowest response time (63 %) of the active devices [s]
 * @param meterIntervalS time between two meter values [s], NaN = unknown
 * @returns KI, limited to 0.02 … 0.2
 */
export function kiForResponseTime(responseTimeS: number, meterIntervalS = NaN): number {
    if (!(responseTimeS > 0)) {
        return NaN;
    }
    const byMeter = meterIntervalS > 0 ? 0.7 / meterIntervalS : Infinity;
    return Math.round(Math.min(0.2, Math.max(0.02, Math.min(0.55 / responseTimeS, byMeter))) * 1000) / 1000;
}
