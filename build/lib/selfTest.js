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
var selfTest_exports = {};
__export(selfTest_exports, {
  DEFAULT_SELF_TEST: () => DEFAULT_SELF_TEST,
  SelfTest: () => SelfTest,
  kiForResponseTime: () => kiForResponseTime,
  median: () => median,
  minPowerWithMargin: () => minPowerWithMargin
});
module.exports = __toCommonJS(selfTest_exports);
const DEFAULT_SELF_TEST = {
  stepW: 400,
  repeats: 3,
  quietMs: 8e3,
  quietMinW: 40,
  quietShare: 0.15,
  stepTimeoutMs: 6e4,
  holdMs: 6e3,
  firstQuietMs: 3e4,
  maxDurationMs: 20 * 60 * 1e3,
  maxDisturbed: 6,
  minLadderW: [10, 20, 30, 40, 50, 60, 80, 100],
  minHoldMs: 2e4,
  minShare: 0.6
};
const MIN_ZERO_W = 5;
const MIN_SETTLE_MS = 5e3;
class SelfTest {
  /**
   * @param now start time [ms]
   * @param canChargeW charge power the device can take now
   * @param canDischargeW discharge power the device can deliver now
   * @param params tuning
   * @param probeMin also search the smallest power per direction (needs the device's own power reading)
   */
  constructor(now, canChargeW, canDischargeW, params = DEFAULT_SELF_TEST, probeMin = false) {
    this.params = params;
    this.probeMin = probeMin;
    this.startedAt = now;
    this.phaseSince = now;
    this.lastCommandChange = now;
    const half = (w) => Math.floor(w / 2);
    this.directions = [];
    if (half(canChargeW) >= 100) {
      this.directions.push(1);
    }
    if (half(canDischargeW) >= 100) {
      this.directions.push(-1);
    }
    const possible = Math.min(...this.directions.map((d) => half(d > 0 ? canChargeW : canDischargeW)));
    this.stepW = Math.min(params.stepW, Number.isFinite(possible) ? possible : 0);
    if (!this.directions.length) {
      this.fail("the device can neither charge nor discharge right now (full, empty or offline)");
    }
  }
  directions;
  dirIdx = 0;
  rep = 0;
  phase = "quiet";
  phaseSince;
  startedAt;
  /** Meter values of the current phase. */
  window = [];
  baseline = 0;
  /** Time the step command was actually given to the device (after a possible direction switch). */
  commandAt = 0;
  reached = {};
  samples = { 1: [], "-1": [] };
  disturbed = 0;
  /** Longest time to 90 % seen so far: after a step back to 0 W the meter needs at least this long. */
  longestSettleMs = 0;
  /** Time of the last change of the commanded power. */
  lastCommandChange;
  finished = false;
  failure = "";
  stepW;
  /** Position in the ladder of the minimum power search. */
  minIdx = 0;
  /** Smallest power found per direction [W]. */
  minFound = { 1: NaN, "-1": NaN };
  /** Half the spread of the meter per quiet phase [W]. */
  noiseSamples = [];
  /** Time between two meter values, from the quiet phases [ms]. */
  gapSamples = [];
  /** Short text for the status state. */
  statusText = "starting";
  /** @returns true when the test is over */
  get isDone() {
    return this.finished;
  }
  /** @returns why the test failed, "" if it did not */
  get error() {
    return this.failure;
  }
  /**
   * Stops the test from outside (control off, grid sensor fault, evcc forces a mode …).
   *
   * @param reason text for the status
   */
  abort(reason) {
    if (!this.finished) {
      this.fail(reason);
    }
  }
  /**
   * Ends the test with an error.
   *
   * @param reason text for the status
   */
  fail(reason) {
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
  onGrid(w, t) {
    var _a;
    if (this.finished || !Number.isFinite(w)) {
      return;
    }
    this.window.push({ t, w });
    if (this.phase !== "step" || this.commandAt === 0) {
      return;
    }
    const dir = (_a = this.directions[this.dirIdx]) != null ? _a : 1;
    const share = (w - this.baseline) * dir / this.stepW;
    const after = t - this.commandAt;
    if (share < -0.5 || share > 2) {
      this.disturbed++;
      this.statusText = `step disturbed by the house (${Math.round(w - this.baseline)} W), repeating`;
      this.lastCommandChange = t;
      this.toPhase("back", t);
      return;
    }
    if (this.reached.dead === void 0 && share >= 0.3) {
      this.reached.dead = after;
    }
    if (this.reached.response === void 0 && share >= 0.63) {
      this.reached.response = after;
    }
    if (this.reached.settle === void 0 && share >= 0.9) {
      this.reached.settle = after;
      this.toPhase("hold", t);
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
  cycle(now, applied, deviceW = NaN) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m, _n, _o;
    if (this.finished) {
      return { targetW: 0, done: true };
    }
    if (now - this.startedAt > this.params.maxDurationMs) {
      this.fail("took too long - the consumption in the house was too restless");
      return { targetW: 0, done: true };
    }
    if (this.disturbed > this.params.maxDisturbed) {
      this.fail("too many disturbances by other consumers - try again when the house is quiet");
      return { targetW: 0, done: true };
    }
    const dir = (_a = this.directions[this.dirIdx]) != null ? _a : 1;
    const label = dir > 0 ? "charging" : "discharging";
    switch (this.phase) {
      case "quiet": {
        const minWait = this.params.quietMs + (this.longestSettleMs > 0 ? this.longestSettleMs : this.params.firstQuietMs);
        if (now - this.lastCommandChange < minWait) {
          this.statusText = `${label} step ${this.rep + 1}/${this.params.repeats}: waiting for 0 W at the meter`;
          return { targetW: 0, done: false };
        }
        const recent = this.window.filter((v) => v.t >= now - this.params.quietMs);
        const limit = Math.max(this.params.quietMinW, this.params.quietShare * this.stepW);
        const spread = recent.length ? Math.max(...recent.map((v) => v.w)) - Math.min(...recent.map((v) => v.w)) : 0;
        this.statusText = `${label} step ${this.rep + 1}/${this.params.repeats}: waiting for a quiet house`;
        if (recent.length >= 2 && spread <= limit) {
          this.baseline = median(recent.map((v) => v.w));
          this.noteMeter(recent);
          this.toPhase("step", now);
          this.commandAt = 0;
          this.lastCommandChange = now;
        }
        return { targetW: 0, done: false };
      }
      case "step": {
        if (this.commandAt === 0 && applied) {
          this.commandAt = now;
        }
        this.statusText = `${label} step ${this.rep + 1}/${this.params.repeats}: ${this.stepW} W, waiting for the meter`;
        if (this.commandAt > 0 && now - this.commandAt > this.params.stepTimeoutMs) {
          (_c = (_b = this.reached).settle) != null ? _c : _b.settle = this.params.stepTimeoutMs;
          (_e = (_d = this.reached).response) != null ? _e : _d.response = this.params.stepTimeoutMs;
          (_g = (_f = this.reached).dead) != null ? _g : _f.dead = this.params.stepTimeoutMs;
          this.toPhase("hold", now);
        }
        return { targetW: dir * this.stepW, done: false };
      }
      case "hold": {
        if (now - this.phaseSince >= this.params.holdMs) {
          const values = this.window.filter((v) => v.t >= this.phaseSince).map((v) => v.w);
          const gain = values.length ? (median(values) - this.baseline) * dir / this.stepW : 0;
          (_k = this.samples[String(dir)]) == null ? void 0 : _k.push({
            deadMs: (_h = this.reached.dead) != null ? _h : this.params.stepTimeoutMs,
            responseMs: (_i = this.reached.response) != null ? _i : this.params.stepTimeoutMs,
            settleMs: (_j = this.reached.settle) != null ? _j : this.params.stepTimeoutMs,
            gain
          });
          this.longestSettleMs = Math.max(this.longestSettleMs, (_l = this.reached.settle) != null ? _l : 0);
          this.rep++;
          this.lastCommandChange = now;
          this.toPhase("back", now);
        }
        return { targetW: dir * this.stepW, done: false };
      }
      case "min": {
        const ladder = this.params.minLadderW;
        if (this.minIdx < 0) {
          this.statusText = `${label}: waiting for 0 W before searching the smallest power`;
          const atZero = Number.isFinite(deviceW) && Math.abs(deviceW) <= MIN_ZERO_W;
          if (atZero && now - this.phaseSince >= MIN_SETTLE_MS || now - this.phaseSince >= this.params.stepTimeoutMs) {
            this.minIdx = 0;
            this.commandAt = 0;
            return { targetW: dir * ((_m = ladder[0]) != null ? _m : 0), done: false };
          }
          return { targetW: 0, done: false };
        }
        const w = (_n = ladder[this.minIdx]) != null ? _n : 0;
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
          return { targetW: dir * ((_o = ladder[this.minIdx]) != null ? _o : 0), done: false };
        }
        return { targetW: dir * w, done: false };
      }
      case "back":
      default: {
        if (this.rep >= this.params.repeats) {
          if (this.probeMin) {
            this.minIdx = -1;
            this.toPhase("min", now);
            return { targetW: 0, done: false };
          }
          return this.nextDirection(now);
        }
        this.toPhase("quiet", now);
        return { targetW: 0, done: false };
      }
    }
  }
  /**
   * Notes how restless the meter is and how often it reports, from the values of a quiet phase.
   *
   * @param recent meter values of the quiet phase
   */
  noteMeter(recent) {
    var _a, _b, _c, _d;
    const w = recent.map((v) => v.w);
    this.noiseSamples.push((Math.max(...w) - Math.min(...w)) / 2);
    for (let i = 1; i < recent.length; i++) {
      const gap = ((_b = (_a = recent[i]) == null ? void 0 : _a.t) != null ? _b : 0) - ((_d = (_c = recent[i - 1]) == null ? void 0 : _c.t) != null ? _d : 0);
      if (gap > 0) {
        this.gapSamples.push(gap);
      }
    }
  }
  /**
   * Goes on with the next direction after all steps (and the minimum power search) of one direction.
   *
   * @param now current time
   * @returns the target for the tested device
   */
  nextDirection(now) {
    this.rep = 0;
    this.dirIdx++;
    this.lastCommandChange = now;
    if (this.dirIdx >= this.directions.length) {
      this.finished = true;
      this.statusText = "finished";
      return { targetW: 0, done: true };
    }
    this.toPhase("quiet", now);
    return { targetW: 0, done: false };
  }
  /**
   * Switches the phase and starts a new meter window.
   *
   * @param p new phase
   * @param now current time
   */
  toPhase(p, now) {
    this.phase = p;
    this.phaseSince = now;
    this.window = this.window.filter((v) => v.t >= now);
    if (p !== "step") {
      this.reached = p === "hold" ? this.reached : {};
    }
    if (p === "quiet" || p === "back" || p === "min") {
      this.commandAt = 0;
    }
  }
  /** @returns the result (median over all steps of both directions), null if nothing was measured */
  result() {
    var _a, _b, _c, _d;
    const all = [...(_a = this.samples["1"]) != null ? _a : [], ...(_b = this.samples["-1"]) != null ? _b : []];
    if (!all.length) {
      return null;
    }
    const s = (ms) => Math.round(ms / 100) / 10;
    return {
      deadTimeS: s(median(all.map((x) => x.deadMs))),
      responseTimeS: s(median(all.map((x) => x.responseMs))),
      settleTimeS: s(median(all.map((x) => x.settleMs))),
      gainPct: Math.round(median(all.map((x) => x.gain)) * 100),
      stepW: this.stepW,
      minChargeW: (_c = this.minFound["1"]) != null ? _c : NaN,
      minDischargeW: (_d = this.minFound["-1"]) != null ? _d : NaN,
      meterNoiseW: this.noiseSamples.length ? Math.round(median(this.noiseSamples)) : NaN,
      meterIntervalS: this.gapSamples.length ? Math.round(median(this.gapSamples) / 100) / 10 : NaN
    };
  }
}
function minPowerWithMargin(measuredW, ladder = DEFAULT_SELF_TEST.minLadderW) {
  var _a;
  if (!(measuredW > 0)) {
    return NaN;
  }
  return (_a = ladder.find((w) => w > measuredW)) != null ? _a : measuredW;
}
function median(values) {
  var _a, _b, _c;
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? (_a = v[m]) != null ? _a : 0 : (((_b = v[m - 1]) != null ? _b : 0) + ((_c = v[m]) != null ? _c : 0)) / 2;
}
function kiForResponseTime(responseTimeS) {
  if (!(responseTimeS > 0)) {
    return NaN;
  }
  return Math.round(Math.min(0.2, Math.max(0.02, 0.55 / responseTimeS)) * 1e3) / 1e3;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DEFAULT_SELF_TEST,
  SelfTest,
  kiForResponseTime,
  median,
  minPowerWithMargin
});
//# sourceMappingURL=selfTest.js.map
