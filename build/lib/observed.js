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
var observed_exports = {};
__export(observed_exports, {
  Coordinator: () => Coordinator,
  OBSERVED_DEFAULTS: () => OBSERVED_DEFAULTS,
  ObservedBattery: () => ObservedBattery
});
module.exports = __toCommonJS(observed_exports);
const OBSERVED_DEFAULTS = { chargeFromSoc: 95, dischargeAtSoc: 10, hysteresis: 3 };
class ObservedBattery {
  /**
   * @param cfg settings
   * @param cache state cache
   */
  constructor(cfg, cache) {
    this.cfg = cfg;
    this.cache = cache;
  }
  /** @returns the foreign state ids to subscribe */
  stateIds() {
    const c = this.cfg;
    const power = c.powerMode === "split" ? [c.powerChargeId, c.powerDischargeId] : [c.powerId];
    return [c.socId, ...power, c.connectionId].filter((id) => !!id);
  }
  /** @returns true if the power of the battery is measured */
  get measuresPower() {
    const c = this.cfg;
    return c.powerMode === "split" ? !!c.powerChargeId && !!c.powerDischargeId : !!c.powerId;
  }
  /**
   * @param now current time [ms]
   * @returns the readings of this cycle
   */
  read(now = Date.now()) {
    const c = this.cfg;
    const scale = Number(c.socScale) > 0 ? Number(c.socScale) : 1;
    const soc = this.cache.num(c.socId, NaN) * scale;
    let powerW = NaN;
    if (this.measuresPower) {
      powerW = c.powerMode === "split" ? Math.abs(this.cache.num(c.powerChargeId, NaN)) - Math.abs(this.cache.num(c.powerDischargeId, NaN)) : this.cache.num(c.powerId, NaN) * (c.powerInvert ? -1 : 1);
    }
    const connected = !c.connectionId || !this.cache.exists(c.connectionId) || this.cache.bool(c.connectionId, true);
    const staleMs = Number(c.staleSec) > 0 ? Number(c.staleSec) * 1e3 : 0;
    const values = [
      c.socId,
      ...this.measuresPower ? c.powerMode === "split" ? [c.powerChargeId, c.powerDischargeId] : [c.powerId] : []
    ];
    const newest = Math.max(0, ...values.map((id) => this.cache.ts(id)));
    const stale = staleMs > 0 && now - newest > staleMs;
    const online = connected && !stale && Number.isFinite(soc) && soc >= 0 && soc <= 100 && (!this.measuresPower || Number.isFinite(powerW));
    return { name: c.name, online, stale, soc, powerW };
  }
}
class Coordinator {
  /** @param observed observed batteries */
  constructor(observed) {
    this.observed = observed;
  }
  chargeOpen = false;
  dischargeOpen = false;
  last = [];
  /** @returns true if there is at least one observed battery */
  get active() {
    return this.observed.length > 0;
  }
  /** @returns the foreign state ids to subscribe */
  stateIds() {
    return this.observed.flatMap((o) => o.stateIds());
  }
  /** @returns the readings of the last update */
  readings() {
    return this.last;
  }
  /**
   * @param now current time [ms]
   * @returns the gate for this cycle
   */
  update(now = Date.now()) {
    if (!this.observed.length) {
      return { charge: true, discharge: true, gridCorrectionW: 0, note: "" };
    }
    this.last = this.observed.map((o) => o.read(now));
    const offline = this.last.filter((r) => !r.online);
    if (offline.length) {
      this.chargeOpen = false;
      this.dischargeOpen = false;
      const stale = offline.filter((r) => r.stale).map((r) => r.name);
      const missing = offline.filter((r) => !r.stale).map((r) => r.name);
      const why = [
        ...missing.length ? [`no current values of ${missing.join(", ")}`] : [],
        ...stale.length ? [`values of ${stale.join(", ")} not updated in time`] : []
      ].join(", ");
      return { charge: false, discharge: false, gridCorrectionW: 0, note: `${why} - batteries stay at 0 W` };
    }
    const all = (f) => this.last.every((r, i) => f(r, this.observed[i].cfg));
    const any = (f) => this.last.some((r, i) => f(r, this.observed[i].cfg));
    if (!this.chargeOpen && all((r, c) => r.soc >= c.chargeFromSoc)) {
      this.chargeOpen = true;
    } else if (this.chargeOpen && any((r, c) => r.soc < c.chargeFromSoc - c.hysteresis)) {
      this.chargeOpen = false;
    }
    if (!this.dischargeOpen && all((r, c) => r.soc <= c.dischargeAtSoc)) {
      this.dischargeOpen = true;
    } else if (this.dischargeOpen && any((r, c) => r.soc > c.dischargeAtSoc + c.hysteresis)) {
      this.dischargeOpen = false;
    }
    const measured = this.last.filter((r) => Number.isFinite(r.powerW));
    const observedDischargeW = measured.reduce((s, r) => s + Math.max(0, -r.powerW), 0);
    const observedChargeW = measured.reduce((s, r) => s + Math.max(0, r.powerW), 0);
    const gridCorrectionW = (this.chargeOpen ? observedDischargeW : 0) - (this.dischargeOpen ? observedChargeW : 0);
    const names = this.last.map((r) => `${r.name} ${Math.round(r.soc)} %`).join(", ");
    const note = this.chargeOpen ? `${names}: charging allowed` : this.dischargeOpen ? `${names}: discharging allowed` : `${names}: waiting (regulates itself)`;
    return { charge: this.chargeOpen, discharge: this.dischargeOpen, gridCorrectionW, note };
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  Coordinator,
  OBSERVED_DEFAULTS,
  ObservedBattery
});
//# sourceMappingURL=observed.js.map
