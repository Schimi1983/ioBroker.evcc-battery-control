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
var capacityLearner_exports = {};
__export(capacityLearner_exports, {
  CapacityLearner: () => CapacityLearner,
  DEFAULT_CAPACITY_PARAMS: () => DEFAULT_CAPACITY_PARAMS
});
module.exports = __toCommonJS(capacityLearner_exports);
const DEFAULT_CAPACITY_PARAMS = {
  minSpanPct: 30,
  keep: 5,
  maxGapMs: 6e4,
  maxJumpPct: 2,
  edgeLowPct: 10,
  edgeHighPct: 90,
  minWh: 100,
  maxWh: 2e5
};
function median(v) {
  if (!v.length) {
    return NaN;
  }
  const s = [...v].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
class CapacityLearner {
  /**
   * @param data stored measurements (from an earlier run)
   * @param params tuning
   */
  constructor(data, params = DEFAULT_CAPACITY_PARAMS) {
    this.params = params;
    const clean = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "number" && x >= params.minWh && x <= params.maxWh).slice(-params.keep) : [];
    this.data = { charge: clean(data == null ? void 0 : data.charge), discharge: clean(data == null ? void 0 : data.discharge) };
  }
  data;
  /** Energy counter since start [Wh], + charge. */
  energyWh = 0;
  lastMs = 0;
  lastPowerW = 0;
  lastSoc = NaN;
  /** First and last edge of the running measurement; dir +1 charge, −1 discharge. */
  start = null;
  last = null;
  /** @returns copy of the measurements (for storing) */
  get measurements() {
    return { charge: [...this.data.charge], discharge: [...this.data.discharge] };
  }
  /**
   * Learned capacity. Measured on the AC side, charging shows the capacity plus the conversion losses and
   * discharging minus them; the geometric mean of both cancels the losses. On the DC side both are nearly
   * equal anyway.
   *
   * @returns capacity [Wh], NaN while nothing is learned
   */
  get capacityWh() {
    const c = median(this.data.charge);
    const d = median(this.data.discharge);
    if (Number.isFinite(c) && Number.isFinite(d)) {
      return Math.round(Math.sqrt(c * d));
    }
    return Number.isFinite(c) ? Math.round(c) : Number.isFinite(d) ? Math.round(d) : NaN;
  }
  /** @returns progress of the running measurement [% SoC], 0 when none runs */
  get progressPct() {
    return this.start && this.last ? Math.abs(this.last.soc - this.start.soc) : 0;
  }
  /** @returns direction of the running measurement: 'charge', 'discharge' or '' */
  get direction() {
    return !this.start ? "" : this.start.dir > 0 ? "charge" : "discharge";
  }
  /** @returns short status text for the display */
  statusText() {
    const n = this.data.charge.length + this.data.discharge.length;
    const run = this.start ? `measuring while ${this.direction === "charge" ? "charging" : "discharging"}: ${this.progressPct} of ${this.params.minSpanPct} %` : "waiting for the state of charge to change";
    return n ? `learned from ${n} measurement${n === 1 ? "" : "s"}; ${run}` : `not learned yet; ${run}`;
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
  update(now, soc, powerW, valid) {
    if (!valid || !Number.isFinite(soc) || !Number.isFinite(powerW)) {
      return this.reset();
    }
    let result = NaN;
    if (this.lastMs > 0) {
      if (now - this.lastMs > this.params.maxGapMs) {
        result = this.reset();
      } else {
        this.energyWh += (this.lastPowerW + powerW) / 2 * (now - this.lastMs) / 36e5;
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
      this.start = null;
      this.last = null;
      return result;
    }
    const dir = Math.sign(step);
    if (soc < this.params.edgeLowPct || soc > this.params.edgeHighPct) {
      if (this.start && dir === this.start.dir) {
        result = this.finish();
      }
      return result;
    }
    const edge = { soc, energyWh: this.energyWh };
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
  flush() {
    return this.finish();
  }
  /**
   * Ends the running measurement and forgets the last values (gap, device not usable).
   *
   * @returns the completed measurement [Wh] or NaN
   */
  reset() {
    this.lastMs = 0;
    this.lastSoc = NaN;
    return this.finish();
  }
  /** @returns the completed measurement [Wh] or NaN; clears the running measurement */
  finish() {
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
    const wh = Math.round(energy / span * 100);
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
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  CapacityLearner,
  DEFAULT_CAPACITY_PARAMS
});
//# sourceMappingURL=capacityLearner.js.map
