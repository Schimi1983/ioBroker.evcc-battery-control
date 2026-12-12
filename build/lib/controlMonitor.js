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
var controlMonitor_exports = {};
__export(controlMonitor_exports, {
  OscillationMonitor: () => OscillationMonitor,
  ReactionMonitor: () => ReactionMonitor
});
module.exports = __toCommonJS(controlMonitor_exports);
class OscillationMonitor {
  /**
   * @param windowMs observed time span
   * @param minReversals reversals within the window that count as oscillation
   * @param minSwingW smallest swing between two turning points [W]; smaller changes are noise
   */
  constructor(windowMs = 3e5, minReversals = 12, minSwingW = 200) {
    this.windowMs = windowMs;
    this.minReversals = minReversals;
    this.minSwingW = minSwingW;
  }
  /** Times of the reversals of the battery power within the window. */
  reversals = [];
  /** Last turning point and the direction since then (1 rising, −1 falling, 0 unknown). */
  extremeW = NaN;
  trend = 0;
  /** Estimated house load at the last turning point [W]. */
  extremeLoadW = NaN;
  /**
   * Adds the battery power of one cycle of free control.
   *
   * @param now time [ms]
   * @param powerW commanded total power [W]
   * @param loadW estimated house load [W] (grid − battery charge power), NaN if unknown
   * @returns number of reversals within the window
   */
  add(now, powerW, loadW = NaN) {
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
      const loadMoved = Number.isFinite(loadW) && Number.isFinite(this.extremeLoadW) && Math.abs(loadW - this.extremeLoadW) >= Math.abs(powerW - this.extremeW) / 2;
      if (this.trend !== 0 && !loadMoved) {
        this.reversals.push(now);
      }
      this.trend = powerW > this.extremeW ? 1 : -1;
      this.extremeW = powerW;
      this.extremeLoadW = loadW;
    }
    this.reversals = this.reversals.filter((t) => now - t <= this.windowMs);
    return this.reversals.length;
  }
  /**
   * @param count result of add
   * @returns true from minReversals on (oscillating), false below half of it (calm), null in between
   */
  judge(count) {
    return count >= this.minReversals ? true : count <= this.minReversals / 2 ? false : null;
  }
  /** Forgets everything (fixed targets, self test, control off). */
  reset() {
    this.reversals = [];
    this.extremeW = NaN;
    this.extremeLoadW = NaN;
    this.trend = 0;
  }
}
class ReactionMonitor {
  /**
   * @param minStepW smallest command step that is measured [W]
   * @param maxStepW largest command step that is measured [W]
   * @param timeoutMs a probe without reaction ends as slow after this time
   * @param probes number of probes that are judged together
   */
  constructor(minStepW = 300, maxStepW = 1e3, timeoutMs = 6e4, probes = 3) {
    this.minStepW = minStepW;
    this.maxStepW = maxStepW;
    this.timeoutMs = timeoutMs;
    this.probes = probes;
  }
  probe = null;
  lastCommandW = NaN;
  /** Results of the last probes: true = slow. */
  recent = [];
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
  add(now, commandW, measuredW, usable, selfTestS) {
    const before = this.lastCommandW;
    this.lastCommandW = commandW;
    if (!usable || Number.isNaN(measuredW) || !(selfTestS > 0)) {
      this.probe = null;
      return NaN;
    }
    const limitMs = Math.max(selfTestS * 2, selfTestS + 10) * 1e3;
    if (this.probe) {
      if (commandW !== this.probe.commandW) {
        this.probe = null;
      } else {
        const moved = (measuredW - this.probe.fromW) / this.probe.stepW;
        const elapsed = now - this.probe.startMs;
        if (moved >= 0.63 || elapsed >= this.timeoutMs) {
          this.recent = [...this.recent, elapsed > limitMs].slice(-this.probes);
          this.probe = null;
          if (this.recent.length === this.probes) {
            return this.recent.filter(Boolean).length > this.probes / 2 ? elapsed / 1e3 : 0;
          }
        }
      }
    }
    const step = commandW - before;
    if (!this.probe && Number.isFinite(before) && Math.abs(step) >= this.minStepW && Math.abs(step) <= this.maxStepW && Math.sign(commandW) * Math.sign(before) >= 0 && Math.sign(commandW) !== 0) {
      this.probe = { startMs: now, fromW: measuredW, stepW: step, commandW };
    }
    return NaN;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  OscillationMonitor,
  ReactionMonitor
});
//# sourceMappingURL=controlMonitor.js.map
