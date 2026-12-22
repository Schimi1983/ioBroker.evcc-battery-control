"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var piController_exports = {};
__export(piController_exports, {
  PiController: () => PiController
});
module.exports = __toCommonJS(piController_exports);
class PiController {
  /**
   * @param params tuning
   * @param integralMin lowest integral (−sum of the maximum discharge powers / KI)
   * @param integralMax highest integral (sum of the maximum charge powers / KI)
   */
  constructor(params, integralMin, integralMax) {
    this.params = params;
    this.integralMin = integralMin;
    this.integralMax = integralMax;
  }
  integral = 0;
  /**
   * Sets the integral range from the sum of the device maximums.
   *
   * @param maxChargeTotalW sum of the maximum charge powers
   * @param maxDischargeTotalW sum of the maximum discharge powers
   */
  setRange(maxChargeTotalW, maxDischargeTotalW) {
    const ki = this.params.ki;
    this.integralMax = ki > 0 ? maxChargeTotalW / ki : 0;
    this.integralMin = ki > 0 ? -maxDischargeTotalW / ki : 0;
  }
  /**
   * Preloads the integral so that the controller outputs exactly this power (bumpless start and transitions).
   *
   * @param w power [W]
   */
  preload(w) {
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
  step(gridW, dtS, limits, hold) {
    var _a;
    const { kp, ki } = this.params;
    const deadbandW = Math.max(this.params.deadbandW, (_a = limits.minDeadbandW) != null ? _a : 0);
    const chargeBlocked = limits.maxChargeW <= 0;
    const dischargeBlocked = limits.maxDischargeW <= 0;
    let error = hold ? 0 : -gridW;
    if (Math.abs(error) <= deadbandW) {
      error = 0;
    }
    if (!(dischargeBlocked && error < 0 && this.integral <= 0 || chargeBlocked && error > 0 && this.integral >= 0)) {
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
    if (out > limits.maxChargeW) {
      out = limits.maxChargeW;
      this.backCalculate(out, pShare);
    } else if (out < -limits.maxDischargeW) {
      out = -limits.maxDischargeW;
      this.backCalculate(out, pShare);
    }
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
  get integralValue() {
    return this.integral;
  }
  /**
   * Sets the integral to a limited output (P share taken out).
   *
   * @param clampedW limited output [W]
   * @param pShareW P share of the same step [W]
   */
  backCalculate(clampedW, pShareW) {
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
  clampIntegral(v) {
    return Math.max(this.integralMin, Math.min(this.integralMax, v));
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  PiController
});
//# sourceMappingURL=piController.js.map
