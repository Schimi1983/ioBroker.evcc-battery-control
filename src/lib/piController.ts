import type { ControlParams } from './params';

/** Limits of one control step [W]. */
export interface PiLimits {
    /** Highest charge power (0 = charging blocked). */
    maxChargeW: number;
    /** Highest discharge power, absolute (0 = discharging blocked). */
    maxDischargeW: number;
    /** Forced charge power (grid charging), 0 = none. */
    floorChargeW: number;
    /** Forced discharge power, absolute (grid discharging), 0 = none. */
    floorDischargeW: number;
    /** Deadband needed by the power steps of a running device [W], used if larger than the tuned one. */
    minDeadbandW?: number;
}

/** Result of one control step. */
export interface PiResult {
    /** Battery power (+ charge / − discharge) [W]. */
    outW: number;
    /** True if a floor (forced charging/discharging) set the output. */
    fixed: boolean;
    /** Values for the debug line. */
    error: number;
    pShare: number;
    iShare: number;
    raw: number;
}

/**
 * One PI controller for charging and discharging together: the output is the battery power with sign, the error
 * is the grid power (target 0 W). A single signal avoids gaps when handing over between a charge and a discharge
 * controller.
 */
export class PiController {
    private integral = 0;

    /**
     * @param params tuning
     * @param integralMin lowest integral (−sum of the maximum discharge powers / KI)
     * @param integralMax highest integral (sum of the maximum charge powers / KI)
     */
    public constructor(
        private readonly params: ControlParams,
        private integralMin: number,
        private integralMax: number,
    ) {}

    /**
     * Sets the integral range from the sum of the device maximums.
     *
     * @param maxChargeTotalW sum of the maximum charge powers
     * @param maxDischargeTotalW sum of the maximum discharge powers
     */
    public setRange(maxChargeTotalW: number, maxDischargeTotalW: number): void {
        const ki = this.params.ki;
        this.integralMax = ki > 0 ? maxChargeTotalW / ki : 0;
        this.integralMin = ki > 0 ? -maxDischargeTotalW / ki : 0;
    }

    /**
     * Preloads the integral so that the controller outputs exactly this power (bumpless start and transitions).
     *
     * @param w power [W]
     */
    public preload(w: number): void {
        if (this.params.ki > 0) {
            this.integral = this.clampIntegral(w / this.params.ki);
        }
    }

    /**
     * One control step.
     *
     * @param gridW grid power (+ import / − export)
     * @param dtS elapsed time since the last step [s]
     * @param limits limits of this step
     * @param hold true while waiting for a transition at the meter (error counts as 0)
     * @returns the output and debug values
     */
    public step(gridW: number, dtS: number, limits: PiLimits, hold: boolean): PiResult {
        const { kp, ki } = this.params;
        const deadbandW = Math.max(this.params.deadbandW, limits.minDeadbandW ?? 0);
        const chargeBlocked = limits.maxChargeW <= 0;
        const dischargeBlocked = limits.maxDischargeW <= 0;

        let error = hold ? 0 : -gridW;
        if (Math.abs(error) <= deadbandW) {
            error = 0;
        }

        // Freeze only in the blocked direction - otherwise an integral of the opposite direction never decays.
        if (!(
            (dischargeBlocked && error < 0 && this.integral <= 0) ||
            (chargeBlocked && error > 0 && this.integral >= 0)
        )) {
            this.integral = this.clampIntegral(this.integral + error * dtS);
        }
        const pShare = kp * error;
        const iShare = ki * this.integral;
        let out = pShare + iShare;
        const raw = out;

        if (dischargeBlocked && out < 0) {
            out = 0;
            this.integral = Math.max(this.integral, 0);
        }
        if (chargeBlocked && out > 0) {
            out = 0;
            this.integral = Math.min(this.integral, 0);
        }
        // Back calculation: at the limit the integral stands exactly there, not behind it.
        if (out > limits.maxChargeW) {
            out = limits.maxChargeW;
            this.backCalculate(out, pShare);
        } else if (out < -limits.maxDischargeW) {
            out = -limits.maxDischargeW;
            this.backCalculate(out, pShare);
        }
        // Floors: never charge or discharge less than required (grid charging / grid discharging).
        let fixed = false;
        if (limits.floorChargeW > 0 && out < limits.floorChargeW) {
            out = limits.floorChargeW;
            this.preload(out);
            fixed = true;
        }
        if (limits.floorDischargeW > 0 && out > -limits.floorDischargeW) {
            out = -limits.floorDischargeW;
            this.preload(out);
            fixed = true;
        }
        return { outW: out, fixed, error, pShare, iShare, raw };
    }

    /** @returns the current integral (for tests) */
    public get integralValue(): number {
        return this.integral;
    }

    /**
     * Sets the integral to a limited output (P share taken out).
     *
     * @param clampedW limited output [W]
     * @param pShareW P share of the same step [W]
     */
    private backCalculate(clampedW: number, pShareW: number): void {
        if (this.params.ki > 0) {
            this.integral = this.clampIntegral((clampedW - pShareW) / this.params.ki);
        }
    }

    /**
     * Keeps the integral within the range of the devices.
     *
     * @param v integral
     * @returns the limited integral
     */
    private clampIntegral(v: number): number {
        return Math.max(this.integralMin, Math.min(this.integralMax, v));
    }
}
