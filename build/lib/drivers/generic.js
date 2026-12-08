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
var generic_exports = {};
__export(generic_exports, {
  GenericDriver: () => GenericDriver
});
module.exports = __toCommonJS(generic_exports);
var import_capacity = require("../capacity");
var import_config = require("../config");
class GenericDriver {
  /**
   * @param cfg device configuration
   * @param io state access and logging
   * @param params tuning
   */
  constructor(cfg, io, params) {
    this.cfg = cfg;
    this.io = io;
    this.params = params;
    this.name = cfg.name;
    this.priority = (0, import_config.normPriority)(cfg.priority);
    this.hwChargeW = Math.max(0, cfg.maxChargeW || 0);
    this.hwDischargeW = Math.max(0, cfg.maxDischargeW || 0);
    this.capacityWh = (0, import_capacity.parseCapacityWh)(cfg.capacity, cfg.capacityUnit);
  }
  name;
  priority;
  hwChargeW;
  hwDischargeW;
  appliedW = 0;
  /** Failure detection: since when a power other than 0 W is set (0 = at 0 W). */
  activeSince = 0;
  /** Time of the last write [ms], for the regular re-write. */
  lastWriteMs = 0;
  /** @inheritdoc */
  capacityWh;
  /** Power that corresponds to 100 % when the setpoint is a percentage, 0 when it is in watts. */
  get refW() {
    var _a;
    return this.cfg.setpointUnit === "percent" && ((_a = this.cfg.setpointRefW) != null ? _a : 0) > 0 ? Number(this.cfg.setpointRefW) : 0;
  }
  /**
   * @param w power [W]
   * @returns the value to write: watts, or percent of refW (0.1 % steps) for e.g. SunSpec InWRte/OutWRte
   */
  toDevice(w) {
    return this.refW ? Math.round(w / this.refW * 1e3) / 10 : w;
  }
  /**
   * @param v value as read from the setpoint state
   * @returns power [W] (rounded)
   */
  fromDevice(v) {
    return this.refW ? Math.round(v / 100 * this.refW) : v;
  }
  /**
   * Writes a setpoint state in device units.
   *
   * @param id state id
   * @param w power [W]
   */
  write(id, w) {
    this.io.write(id, this.toDevice(w));
    this.lastWriteMs = Date.now();
  }
  /** True for one setpoint with sign, false for separate charge/discharge states. */
  get signed() {
    return this.cfg.setpointMode !== "split";
  }
  /** @inheritdoc */
  stateIds() {
    const ids = [this.cfg.socId, this.cfg.powerId];
    if (this.signed) {
      ids.push(this.cfg.setpointId);
    } else {
      ids.push(this.cfg.chargeId, this.cfg.dischargeId);
    }
    return ids.filter((id) => !!id);
  }
  /** @inheritdoc */
  refresh() {
  }
  /** @inheritdoc */
  checkFeedback() {
  }
  /** @returns measured power (+ charge / − discharge), NaN if not configured */
  measuredW() {
    if (!this.cfg.powerId) {
      return NaN;
    }
    const v = this.io.cache.num(this.cfg.powerId, NaN);
    return this.cfg.powerInvert ? -v : v;
  }
  /** @inheritdoc */
  status() {
    const c = this.io.cache;
    const soc = c.num(this.cfg.socId, NaN);
    const now = Date.now();
    if (this.appliedW === 0) {
      this.activeSince = 0;
    } else if (this.activeSince === 0) {
      this.activeSince = now;
    }
    const newest = Math.max(c.ts(this.cfg.socId), this.cfg.powerId ? c.ts(this.cfg.powerId) : 0);
    const silent = this.activeSince > 0 && now - this.activeSince > this.params.deviceSilentMs && now - newest > this.params.deviceSilentMs;
    const online = !Number.isNaN(soc) && !silent;
    const minSoc = this.cfg.minSoc > 0 ? this.cfg.minSoc : 0;
    const maxSoc = this.cfg.maxSoc > 0 ? this.cfg.maxSoc : 100;
    return {
      online,
      soc: Number.isNaN(soc) ? 0 : soc,
      minSoc,
      maxSoc,
      maxChargeW: online ? this.hwChargeW : 0,
      maxDischargeW: online ? this.hwDischargeW : 0,
      direction: null,
      calibrating: false,
      canChargeW: online && soc < maxSoc ? this.hwChargeW : 0,
      canDischargeW: online && soc > minSoc ? this.hwDischargeW : 0,
      capacityWh: this.capacityWh,
      temperatureC: NaN,
      note: ""
    };
  }
  /** @inheritdoc */
  currentPowerW() {
    const measured = this.measuredW();
    if (!Number.isNaN(measured)) {
      return measured;
    }
    const c = this.io.cache;
    if (this.signed) {
      const v = this.fromDevice(c.num(this.cfg.setpointId, 0));
      return this.cfg.setpointInvert ? -v : v;
    }
    return Math.abs(this.fromDevice(c.num(this.cfg.chargeId, 0))) - Math.abs(this.fromDevice(c.num(this.cfg.dischargeId, 0)));
  }
  /** @inheritdoc */
  batteryPowerW() {
    const measured = this.measuredW();
    return Number.isNaN(measured) ? -this.appliedW : -measured;
  }
  /** @inheritdoc */
  solarW() {
    return 0;
  }
  /** @inheritdoc */
  allowsGridDischarge() {
    return true;
  }
  /** @inheritdoc */
  apply(targetW, fixed) {
    var _a, _b;
    const w = Math.round(targetW);
    const c = this.io.cache;
    const threshold = this.params.writeThresholdW;
    const rewrite = ((_a = this.cfg.rewriteSec) != null ? _a : 0) > 0 && Date.now() - this.lastWriteMs >= ((_b = this.cfg.rewriteSec) != null ? _b : 0) * 1e3;
    const needsWrite = (current2, wanted2) => rewrite || !Number.isFinite(current2) || current2 !== wanted2 && (wanted2 === 0 || current2 === 0 || fixed || Math.abs(wanted2 - current2) >= threshold);
    const read = (id2) => {
      const raw = c.num(id2, NaN);
      return Number.isFinite(raw) ? this.fromDevice(raw) : NaN;
    };
    if (this.signed) {
      const raw = read(this.cfg.setpointId);
      const current2 = Number.isFinite(raw) ? this.cfg.setpointInvert ? -raw : raw : NaN;
      if (needsWrite(current2, w)) {
        this.write(this.cfg.setpointId, this.cfg.setpointInvert ? -w : w);
        this.appliedW = w;
      } else {
        this.appliedW = Number.isFinite(current2) ? current2 : w;
      }
      return { blocked: false, appliedW: this.appliedW };
    }
    const charge = Math.max(0, w);
    const discharge = Math.max(0, -w);
    const curCharge = read(this.cfg.chargeId);
    const curDischarge = read(this.cfg.dischargeId);
    if (charge > 0 ? needsWrite(curDischarge, 0) : needsWrite(curCharge, 0)) {
      this.write(charge > 0 ? this.cfg.dischargeId : this.cfg.chargeId, 0);
    }
    const id = charge > 0 ? this.cfg.chargeId : this.cfg.dischargeId;
    const current = charge > 0 ? curCharge : curDischarge;
    const wanted = charge > 0 ? charge : discharge;
    if (needsWrite(current, wanted)) {
      this.write(id, wanted);
      this.appliedW = w;
    } else {
      const held = Number.isFinite(current) ? current : wanted;
      this.appliedW = charge > 0 ? held : -held;
    }
    return { blocked: false, appliedW: this.appliedW };
  }
  /** @inheritdoc */
  zero() {
    if (this.signed) {
      this.write(this.cfg.setpointId, 0);
    } else {
      this.write(this.cfg.chargeId, 0);
      this.write(this.cfg.dischargeId, 0);
    }
    this.appliedW = 0;
  }
  /** @inheritdoc */
  debugText() {
    const measured = this.measuredW();
    return `${this.name}: command ${Math.round(this.appliedW)}W, actual ${Number.isNaN(measured) ? "?" : `${Math.round(measured)}W`}`;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  GenericDriver
});
//# sourceMappingURL=generic.js.map
