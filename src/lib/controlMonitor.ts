/**
 * Watches the control in operation and tells the user when the tuning no longer fits. Nothing is changed
 * automatically: household loads disturb any measurement in operation, and a tuning that drifts on its own is hard
 * to understand. The self test (devices.<name>.test.start) stays the way to tune.
 */

/** Detects a control that swings back and forth. */
export class OscillationMonitor {
    /** Times of the reversals of the battery power within the window. */
    private reversals: number[] = [];
    /** Last turning point and the direction since then (1 rising, −1 falling, 0 unknown). */
    private extremeW = NaN;
    private trend = 0;
    /** Estimated house load at the last turning point [W]. */
    private extremeLoadW = NaN;

    /**
     * @param windowMs observed time span
     * @param minReversals reversals within the window that count as oscillation
     * @param minSwingW smallest swing between two turning points [W]; smaller changes are noise
     */
    public constructor(
        private readonly windowMs = 300_000,
        private readonly minReversals = 12,
        private readonly minSwingW = 200,
    ) {}

    /**
     * Adds the battery power of one cycle of free control.
     *
     * @param now time [ms]
     * @param powerW commanded total power [W]
     * @param loadW estimated house load [W] (grid − battery charge power), NaN if unknown
     * @returns number of reversals within the window
     */
    public add(now: number, powerW: number, loadW = NaN): number {
        if (Number.isNaN(this.extremeW)) {
            this.extremeW = powerW;
            this.extremeLoadW = loadW;
        } else if (this.trend >= 0 && powerW > this.extremeW) {
            this.extremeW = powerW;
            this.extremeLoadW = loadW;
            this.trend = 1;
        } else if (this.trend <= 0 && powerW < this.extremeW) {
            this.extremeW = powerW;
            this.extremeLoadW = loadW;
            this.trend = -1;
        } else if (Math.abs(powerW - this.extremeW) >= this.minSwingW) {
            // Turned by at least minSwingW: one reversal (the first turn only sets the direction). A turn that the
            // house load explains (it moved by half the swing or more, e.g. an induction hob or a compressor
            // switching) is the control doing its job, not an oscillation - seen in the field in the evening.
            const loadMoved =
                Number.isFinite(loadW) &&
                Number.isFinite(this.extremeLoadW) &&
                Math.abs(loadW - this.extremeLoadW) >= Math.abs(powerW - this.extremeW) / 2;
            if (this.trend !== 0 && !loadMoved) {
                this.reversals.push(now);
            }
            this.trend = powerW > this.extremeW ? 1 : -1;
            this.extremeW = powerW;
            this.extremeLoadW = loadW;
        }
        this.reversals = this.reversals.filter(t => now - t <= this.windowMs);
        return this.reversals.length;
    }

    /**
     * @param count result of add
     * @returns true from minReversals on (oscillating), false below half of it (calm), null in between
     */
    public judge(count: number): boolean | null {
        return count >= this.minReversals ? true : count <= this.minReversals / 2 ? false : null;
    }

    /** Forgets everything (fixed targets, self test, control off). */
    public reset(): void {
        this.reversals = [];
        this.extremeW = NaN;
        this.extremeLoadW = NaN;
        this.trend = 0;
    }
}

/** Measures how fast a battery follows larger command steps and compares it with its self test. */
export class ReactionMonitor {
    private probe: { startMs: number; fromW: number; stepW: number; commandW: number } | null = null;
    private lastCommandW = NaN;
    /** Results of the last probes: true = slow. */
    private recent: boolean[] = [];

    /**
     * @param minStepW smallest command step that is measured [W]
     * @param maxStepW largest command step that is measured [W]
     * @param timeoutMs a probe without reaction ends as slow after this time
     * @param probes number of probes that are judged together
     */
    public constructor(
        private readonly minStepW = 300,
        private readonly maxStepW = 1000,
        private readonly timeoutMs = 60_000,
        private readonly probes = 3,
    ) {}

    /**
     * Adds one cycle of a battery.
     *
     * @param now time [ms]
     * @param commandW power commanded to the battery [W] (+ charge)
     * @param measuredW power measured at the battery [W] (+ charge), NaN without measurement
     * @param usable false while the battery cannot follow freely (SoC limit, direction switch, offline)
     * @param selfTestS response time of its self test [s], 0 = not measured
     * @returns the slow response time [s] when most of the last probes were clearly slower than the self test,
     *   0 when fine, NaN when there is nothing to judge yet
     */
    public add(now: number, commandW: number, measuredW: number, usable: boolean, selfTestS: number): number {
        const before = this.lastCommandW;
        this.lastCommandW = commandW;
        if (!usable || Number.isNaN(measuredW) || !(selfTestS > 0)) {
            this.probe = null;
            return NaN;
        }
        // The device's own measurement reacts earlier than the grid meter of the self test, so twice the self test
        // time (at least +10 s) is a clear sign of a slower device, not of normal noise.
        const limitMs = Math.max(selfTestS * 2, selfTestS + 10) * 1000;
        if (this.probe) {
            if (commandW !== this.probe.commandW) {
                this.probe = null; // a new command before the reaction: not judgeable
            } else {
                const moved = (measuredW - this.probe.fromW) / this.probe.stepW;
                const elapsed = now - this.probe.startMs;
                if (moved >= 0.63 || elapsed >= this.timeoutMs) {
                    this.recent = [...this.recent, elapsed > limitMs].slice(-this.probes);
                    this.probe = null;
                    if (this.recent.length === this.probes) {
                        return this.recent.filter(Boolean).length > this.probes / 2 ? elapsed / 1000 : 0;
                    }
                }
            }
        }
        // Only steps within one direction: a direction switch has its own waiting times. Only steps of a size
        // similar to the self test (400 W at most): devices ramp large steps (field: SolarFlow 2400 AC needed
        // 10-14 s for 0 -> 2400 W at grid charging), which is normal and no sign of a slower device.
        const step = commandW - before;
        if (
            !this.probe &&
            Number.isFinite(before) &&
            Math.abs(step) >= this.minStepW &&
            Math.abs(step) <= this.maxStepW &&
            Math.sign(commandW) * Math.sign(before) >= 0 &&
            Math.sign(commandW) !== 0
        ) {
            this.probe = { startMs: now, fromW: measuredW, stepW: step, commandW };
        }
        return NaN;
    }
}
