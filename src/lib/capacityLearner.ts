/**
 * Learns the usable capacity of a battery during normal operation: energy into or out of the battery divided by
 * the change of its state of charge.
 *
 * Only changes of the reported SoC in the same direction are used as start and end of a measurement: devices
 * round or cut the SoC to whole percent, and the moment a value changes is the most exact point in time there
 * is. Between two such edges the error is at most one percent of the span, hence the minimum span.
 */

/** Stored measurements [Wh] per direction, newest last. */
export interface CapacityData {
    charge: number[];
    discharge: number[];
}

/** Tuning of the learner. */
export interface CapacityLearnerParams {
    /** Minimum change of the SoC for one measurement [%]. */
    minSpanPct: number;
    /** Measurements kept per direction (median over them). */
    keep: number;
    /** A gap without values longer than this ends the current measurement [ms]. */
    maxGapMs: number;
    /** A SoC step larger than this is a correction of the device, not a measurement [%]. */
    maxJumpPct: number;
    /** SoC values beyond these ends are not used: devices correct their SoC there. */
    edgeLowPct: number;
    edgeHighPct: number;
    /** Plausible range of a result [Wh]. */
    minWh: number;
    maxWh: number;
}

/** Default tuning: 30 % span, median of the last 5 measurements per direction. */
export const DEFAULT_CAPACITY_PARAMS: CapacityLearnerParams = {
    minSpanPct: 30,
    keep: 5,
    maxGapMs: 60000,
    maxJumpPct: 2,
    edgeLowPct: 10,
    edgeHighPct: 90,
    minWh: 100,
    maxWh: 200000,
};

/** A change of the reported SoC with the energy counter at that moment. */
interface Edge {
    soc: number;
    energyWh: number;
}

/**
 * @param v values
 * @returns median, NaN for an empty list
 */
function median(v: number[]): number {
    if (!v.length) {
        return NaN;
    }
    const s = [...v].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Capacity learner for one device. */
export class CapacityLearner {
    private readonly data: CapacityData;
    /** Energy counter since start [Wh], + charge. */
    private energyWh = 0;
    private lastMs = 0;
    private lastPowerW = 0;
    private lastSoc = NaN;
    /** First and last edge of the running measurement; dir +1 charge, −1 discharge. */
    private start: (Edge & { dir: number }) | null = null;
    private last: Edge | null = null;

    /**
     * @param data stored measurements (from an earlier run)
     * @param params tuning
     */
    public constructor(
        data?: Partial<CapacityData>,
        private readonly params: CapacityLearnerParams = DEFAULT_CAPACITY_PARAMS,
    ) {
        const clean = (v: unknown): number[] =>
            Array.isArray(v)
                ? v
                      .filter((x): x is number => typeof x === 'number' && x >= params.minWh && x <= params.maxWh)
                      .slice(-params.keep)
                : [];
        this.data = { charge: clean(data?.charge), discharge: clean(data?.discharge) };
    }

    /** @returns copy of the measurements (for storing) */
    public get measurements(): CapacityData {
        return { charge: [...this.data.charge], discharge: [...this.data.discharge] };
    }

    /**
     * Learned capacity. Measured on the AC side, charging shows the capacity plus the conversion losses and
     * discharging minus them; the geometric mean of both cancels the losses. On the DC side both are nearly
     * equal anyway.
     *
     * @returns capacity [Wh], NaN while nothing is learned
     */
    public get capacityWh(): number {
        const c = median(this.data.charge);
        const d = median(this.data.discharge);
        if (Number.isFinite(c) && Number.isFinite(d)) {
            return Math.round(Math.sqrt(c * d));
        }
        return Number.isFinite(c) ? Math.round(c) : Number.isFinite(d) ? Math.round(d) : NaN;
    }

    /** @returns progress of the running measurement [% SoC], 0 when none runs */
    public get progressPct(): number {
        return this.start && this.last ? Math.abs(this.last.soc - this.start.soc) : 0;
    }

    /** @returns direction of the running measurement: 'charge', 'discharge' or '' */
    public get direction(): string {
        return !this.start ? '' : this.start.dir > 0 ? 'charge' : 'discharge';
    }

    /** @returns short status text for the display */
    public statusText(): string {
        const n = this.data.charge.length + this.data.discharge.length;
        const run = this.start
            ? `measuring while ${this.direction === 'charge' ? 'charging' : 'discharging'}: ${this.progressPct} of ${this.params.minSpanPct} %`
            : 'waiting for the state of charge to change';
        return n ? `learned from ${n} measurement${n === 1 ? '' : 's'}; ${run}` : `not learned yet; ${run}`;
    }

    /**
     * Feeds one cycle.
     *
     * @param now time [ms]
     * @param soc state of charge [%] as reported
     * @param powerW battery power [W], + charge / − discharge
     * @param valid false while the values can't be trusted (offline, calibration) - ends the measurement
     * @returns the new measurement [Wh] if one was completed, otherwise NaN
     */
    public update(now: number, soc: number, powerW: number, valid: boolean): number {
        if (!valid || !Number.isFinite(soc) || !Number.isFinite(powerW)) {
            return this.reset();
        }
        let result = NaN;
        if (this.lastMs > 0) {
            if (now - this.lastMs > this.params.maxGapMs) {
                result = this.reset();
            } else {
                // Trapezoid: the power changes between two cycles.
                this.energyWh += (((this.lastPowerW + powerW) / 2) * (now - this.lastMs)) / 3600000;
            }
        }
        this.lastMs = now;
        this.lastPowerW = powerW;

        if (Number.isNaN(this.lastSoc)) {
            this.lastSoc = soc;
            return result;
        }
        const step = soc - this.lastSoc;
        if (step === 0) {
            return result;
        }
        this.lastSoc = soc;
        if (Math.abs(step) > this.params.maxJumpPct) {
            // The device corrected its SoC - the energy since the start does not match any more.
            this.start = null;
            this.last = null;
            return result;
        }
        const dir = Math.sign(step);
        if (soc < this.params.edgeLowPct || soc > this.params.edgeHighPct) {
            // Beyond the range the device corrects its SoC (seen: 92 -> 97 % in half the time at full power).
            // A measurement running towards that end is complete now - it would otherwise wait for the
            // direction to change, maybe for days.
            if (this.start && dir === this.start.dir) {
                result = this.finish();
            }
            return result;
        }
        const edge: Edge = { soc, energyWh: this.energyWh };
        if (this.start && dir !== this.start.dir) {
            result = this.finish();
        }
        if (!this.start) {
            this.start = { ...edge, dir };
        }
        this.last = edge;
        return result;
    }

    /**
     * Completes the running measurement up to its last edge, e.g. before the adapter stops.
     *
     * @returns the completed measurement [Wh] or NaN
     */
    public flush(): number {
        return this.finish();
    }

    /**
     * Ends the running measurement and forgets the last values (gap, device not usable).
     *
     * @returns the completed measurement [Wh] or NaN
     */
    private reset(): number {
        this.lastMs = 0;
        this.lastSoc = NaN;
        return this.finish();
    }

    /** @returns the completed measurement [Wh] or NaN; clears the running measurement */
    private finish(): number {
        const s = this.start;
        const l = this.last;
        this.start = null;
        this.last = null;
        if (!s || !l) {
            return NaN;
        }
        const span = (l.soc - s.soc) * s.dir;
        const energy = (l.energyWh - s.energyWh) * s.dir;
        if (span < this.params.minSpanPct || energy <= 0) {
            return NaN;
        }
        const wh = Math.round((energy / span) * 100);
        if (wh < this.params.minWh || wh > this.params.maxWh) {
            return NaN;
        }
        const list = s.dir > 0 ? this.data.charge : this.data.discharge;
        list.push(wh);
        if (list.length > this.params.keep) {
            list.shift();
        }
        return wh;
    }
}
