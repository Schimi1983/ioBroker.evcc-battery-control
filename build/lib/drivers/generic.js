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
var import_setpoint = require("../setpoint");
const NO_MEASUREMENT_SWITCH_MS = 15e3;
const SPLIT_CONFIRM_MS = 5e3;
const SOC_STEP_UNKNOWN_MS = 60 * 6e4;
const MODE_REWRITE_MS = 1e4;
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
    const max = (w, want) => {
      var _a;
      return Math.max(0, Math.min(w || 0, this.limitW((_a = this.limits(want)) == null ? void 0 : _a.max, Infinity)));
    };
    this.hwChargeW = max(cfg.maxChargeW, 1);
    this.hwDischargeW = max(cfg.maxDischargeW, -1);
    this.capacityWh = (0, import_capacity.parseCapacityWh)(cfg.capacity, cfg.capacityUnit);
  }
  name;
  priority;
  hwChargeW;
  hwDischargeW;
  appliedW = 0;
  /** Failure detection: since when a power other than 0 W is set (0 = at 0 W). */
  activeSince = 0;
  /** Failure detection: newest value timestamp when the silence was detected (0 = device reports). */
  silentSinceTs = 0;
  /** Failure detection: when the silence was detected [ms]. */
  silentAtMs = 0;
  /** Time of the last write [ms], for the regular re-write. */
  lastWriteMs = 0;
  /** Direction the device was last set to: 1 charge, −1 discharge, 0 not yet. */
  dir = 0;
  /** Safe direction switch: since when the device is commanded to 0 W for the switch (0 = not waiting). */
  zeroSince = 0;
  /** Time of the last direction switch [ms]. */
  lastSwitchMs = 0;
  switchWarned = false;
  /** Split setpoints: since when the unused direction is commanded to 0 and not yet confirmed (0 = not waiting). */
  splitWaitSince = 0;
  /** Last writes of the mode and control states: value and time [ms], see writeOnce. */
  lastExtra = /* @__PURE__ */ new Map();
  /** @inheritdoc */
  capacityWh;
  /**
   * @param w power [W]
   * @returns the value to write: watts, or percent of the reference power (0.1 % steps) for e.g. SunSpec
   *   InWRte/OutWRte, raw if a preset found a scale factor (see setpoint.ts)
   */
  toDevice(w) {
    return (0, import_setpoint.toDevice)(this.cfg, w);
  }
  /**
   * @param v value as read from the setpoint state
   * @returns power [W] (rounded)
   */
  fromDevice(v) {
    return (0, import_setpoint.fromDevice)(this.cfg, v);
  }
  /**
   * @param want direction (1 charge, −1 discharge)
   * @returns the limits of the setpoint state used for this direction
   */
  limits(want) {
    var _a;
    const id = this.signed ? this.cfg.setpointId : want > 0 ? this.cfg.chargeId : this.cfg.dischargeId;
    return (_a = this.cfg.limits) == null ? void 0 : _a[id];
  }
  /**
   * @param v limit in the unit of the setpoint state
   * @param missing value if there is no limit
   * @returns limit as power [W]
   */
  limitW(v, missing) {
    return v === void 0 ? missing : this.fromDevice(v);
  }
  /** @inheritdoc */
  get runningStepW() {
    var _a;
    return this.appliedW === 0 ? 0 : this.limitW((_a = this.limits(this.appliedW)) == null ? void 0 : _a.step, 0);
  }
  /**
   * Fits a power to what the setpoint state accepts (smallest value, step). Below the smallest power the device
   * gets 0 W. While it runs, the smallest power is kept down to half of it, so a short dip does not stop it.
   *
   * @param w power [W] (+ charge / − discharge)
   * @param fixed fixed target: the nearer one of 0 W and the smallest power
   * @returns power the device can take [W]
   */
  fit(w, fixed) {
    const want = Math.sign(w);
    const limits = this.limits(want);
    if (!limits || w === 0) {
      return w;
    }
    let abs = Math.abs(w);
    const minW = this.limitW(limits.min, 0);
    if (abs < minW) {
      const running = this.appliedW * want > 0;
      abs = (fixed || running) && abs * 2 >= minW ? minW : 0;
    }
    const raw = this.toDevice(abs);
    const rounded = (0, import_setpoint.roundToStep)(raw, limits);
    return want * (rounded === raw ? abs : this.fromDevice(rounded)) || 0;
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
    var _a, _b;
    const ids = [this.cfg.socId, ...(0, import_config.measuredPowerIds)(this.cfg)];
    if (this.signed) {
      ids.push(this.cfg.setpointId);
    } else {
      ids.push(this.cfg.chargeId, this.cfg.dischargeId);
    }
    ids.push((_a = this.cfg.modeId) != null ? _a : "", (_b = this.cfg.enableId) != null ? _b : "");
    return ids.filter((id) => !!id);
  }
  /**
   * Writes a mode or control state unless it already shows the value; a value the device does not show yet is
   * written again only after MODE_REWRITE_MS (polled adapters show it only after their next read).
   *
   * @param id state id (nothing happens if empty)
   * @param value value to set
   * @param force write even if the state shows the value
   */
  writeOnce(id, value, force = false) {
    if (!id || value === void 0 || !Number.isFinite(value)) {
      return;
    }
    const now = Date.now();
    const last = this.lastExtra.get(id);
    const shown = this.io.cache.num(id, NaN) === value;
    if (!force && (shown || (last == null ? void 0 : last.value) === value && now - last.ms < MODE_REWRITE_MS)) {
      return;
    }
    this.io.write(id, value);
    this.lastExtra.set(id, { value, ms: now });
  }
  /**
   * Devices with a mode state (e.g. Marstek): takes over the control and sets the mode before the power. The
   * control is also taken at 0 W, otherwise the device would keep running its own control next to this one.
   *
   * @param w power that follows [W] (+ charge / − discharge / 0)
   * @param force write even if the states show the values
   * @param takeOver false: only the mode (the control is given back right after)
   */
  prepare(w, force = false, takeOver = true) {
    if (takeOver) {
      this.writeOnce(this.cfg.enableId, this.cfg.enableOn, force);
    }
    this.writeOnce(
      this.cfg.modeId,
      w > 0 ? this.cfg.modeCharge : w < 0 ? this.cfg.modeDischarge : this.cfg.modeStop,
      force
    );
  }
  /** @inheritdoc */
  refresh() {
  }
  /** @inheritdoc */
  checkFeedback() {
  }
  /** @returns measured power (+ charge / − discharge), NaN if not configured */
  measuredW() {
    return (0, import_config.measuredPowerW)(this.cfg, (id) => this.io.cache.num(id, NaN));
  }
  /** @returns time of the newest measured power value [ms], 0 without measurement */
  measuredTs() {
    return Math.max(0, ...(0, import_config.measuredPowerIds)(this.cfg).map((id) => this.io.cache.ts(id)));
  }
  /**
   * Same rule as for Zendure: silence only counts while a power is set (many adapters report on change only).
   * Once detected it is latched until SoC or measured power get a newer value; otherwise zero() would end the
   * "power set" phase and the device would flap back online for another deviceSilentMs.
   *
   * Without a power measurement the state of charge is the only sign of life, and it changes slowly: at 200 W a
   * 10 kWh battery needs 30 min for 1 %. So the limit follows the expected time (see silenceLimitMs), and the
   * battery gets a new try after a while: at 0 W its state of charge never changes, it would stay offline forever.
   *
   * @returns true while the device counts as silent
   */
  isSilent() {
    const now = Date.now();
    if (this.appliedW === 0) {
      this.activeSince = 0;
    } else if (this.activeSince === 0) {
      this.activeSince = now;
    }
    const newest = Math.max(this.io.cache.ts(this.cfg.socId), this.measuredTs());
    const measures = (0, import_config.measuredPowerIds)(this.cfg).length > 0;
    if (this.silentSinceTs > 0) {
      const retry = !measures && now - this.silentAtMs >= this.params.deviceSilentMs;
      if (newest > this.silentSinceTs || retry) {
        this.silentSinceTs = 0;
      }
      return this.silentSinceTs > 0;
    }
    const limit = measures ? this.params.deviceSilentMs : this.silenceLimitMs();
    if (this.activeSince > 0 && now - this.activeSince > limit && now - newest > limit) {
      this.silentSinceTs = Math.max(newest, 1);
      this.silentAtMs = now;
      return true;
    }
    return false;
  }
  /**
   * @returns how long a battery without power measurement may keep its state of charge while a power is set [ms]:
   *   three times the time for 1 % at this power, at least deviceSilentMs
   */
  silenceLimitMs() {
    const stepMs = this.capacityWh > 0 ? this.capacityWh / 100 / Math.max(1, Math.abs(this.appliedW)) * 36e5 : SOC_STEP_UNKNOWN_MS;
    return Math.max(this.params.deviceSilentMs, 3 * stepMs);
  }
  /** @inheritdoc */
  status() {
    const c = this.io.cache;
    const soc = c.num(this.cfg.socId, NaN) * (Number(this.cfg.socScale) > 0 ? Number(this.cfg.socScale) : 1);
    const online = !Number.isNaN(soc) && !this.isSilent();
    const minSoc = this.cfg.minSoc > 0 ? this.cfg.minSoc : 0;
    const maxSoc = this.cfg.maxSoc > 0 ? this.cfg.maxSoc : 100;
    return {
      online,
      soc: Number.isNaN(soc) ? 0 : soc,
      minSoc,
      maxSoc,
      maxChargeW: online ? this.hwChargeW : 0,
      maxDischargeW: online ? this.hwDischargeW : 0,
      direction: this.dir > 0 ? "charge" : this.dir < 0 ? "discharge" : null,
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
  /**
   * Reads a setpoint state in watts.
   *
   * @param id state id
   * @returns power [W] or NaN
   */
  read(id) {
    const raw = this.io.cache.num(id, NaN);
    return Number.isFinite(raw) ? this.fromDevice(raw) : NaN;
  }
  /**
   * @param id setpoint state id
   * @param w power [W] in the sign of the state
   * @returns true if the state already shows the device value w would be written as
   */
  holds(id, w) {
    return this.io.cache.num(id, NaN) === this.toDevice(w);
  }
  /** Writes 0 W to every setpoint state that is not at 0 yet. */
  zeroSetpoints() {
    const ids = this.signed ? [this.cfg.setpointId] : [this.cfg.chargeId, this.cfg.dischargeId];
    for (const id of ids) {
      if (this.read(id) !== 0) {
        this.write(id, 0);
      }
    }
    this.appliedW = 0;
  }
  /**
   * Safe direction switch: 0 W first, then wait until the measured power is near 0 W (at the earliest after
   * switchMinMs, with the relay cooldown). Without a power measurement a fixed time is waited; with a measurement
   * that keeps showing power, the switch waits (warning) - only an outdated measurement switches after switchMaxMs.
   *
   * @param want wanted direction (1 charge, −1 discharge)
   * @returns a result while waiting, null when the device may be set in the new direction
   */
  switchDirection(want) {
    const p = this.params;
    const now = Date.now();
    if (this.zeroSince === 0) {
      this.zeroSince = now;
    }
    this.zeroSetpoints();
    const waiting = now - this.zeroSince;
    const measured = Math.abs(this.measuredW());
    const outdated = (0, import_config.measuredPowerIds)(this.cfg).length > 0 && this.measuredTs() < this.zeroSince;
    const loadFree = Number.isNaN(measured) ? waiting >= NO_MEASUREMENT_SWITCH_MS : waiting >= p.switchMinMs && (measured <= p.switchZeroW || outdated && waiting >= p.switchMaxMs);
    if (!loadFree || now - this.lastSwitchMs < p.modeCooldownMs) {
      if (!this.switchWarned && waiting >= p.switchWarnMs && !outdated && measured > p.switchZeroW) {
        this.switchWarned = true;
        this.io.log.warn(
          `switch_${this.name}`,
          `${this.name}: does not ramp down despite the 0 W command (reports ${Math.round(measured)} W) - the direction switch waits until the power is below ${p.switchZeroW} W.`
        );
      }
      return { blocked: true, appliedW: 0 };
    }
    if (this.switchWarned) {
      this.switchWarned = false;
      this.io.log.warn(`switch_${this.name}`, "", `${this.name}: power ramped down, switching the direction.`);
    }
    this.io.log.info(`${this.name}: direction switch to ${want > 0 ? "charge" : "discharge"} at 0 W.`);
    this.dir = want;
    this.lastSwitchMs = now;
    this.zeroSince = 0;
    return null;
  }
  /** @inheritdoc */
  apply(targetW, fixed, switchThresholdW = 0) {
    const asked = Math.round(targetW);
    let w = this.fit(asked, fixed);
    const belowMin = asked !== 0 && w === 0;
    const want = Math.sign(w);
    if (want !== 0 && this.dir !== 0 && want !== this.dir) {
      if (Math.abs(w) < switchThresholdW && !fixed) {
        w = 0;
      } else if (this.cfg.safeSwitch) {
        const waiting = this.switchDirection(want);
        if (waiting) {
          return waiting;
        }
      }
    }
    if (w === 0 || want === this.dir) {
      this.zeroSince = 0;
    }
    const r = this.setPower(w, fixed);
    if (r.appliedW !== 0) {
      this.dir = Math.sign(r.appliedW);
    }
    return belowMin ? { ...r, belowMin } : r;
  }
  /**
   * Writes the power to the setpoint state(s).
   *
   * @param w power [W] (+ charge / − discharge)
   * @param fixed true for fixed targets (no write threshold)
   * @returns applied power
   */
  setPower(w, fixed) {
    var _a, _b;
    const threshold = this.params.writeThresholdW;
    const rewrite = ((_a = this.cfg.rewriteSec) != null ? _a : 0) > 0 && Date.now() - this.lastWriteMs >= ((_b = this.cfg.rewriteSec) != null ? _b : 0) * 1e3;
    const needsWrite = (id2, current2, wanted2) => rewrite || !Number.isFinite(current2) || !this.holds(id2, wanted2) && (wanted2 === 0 || current2 === 0 || fixed || Math.abs(wanted2 - current2) >= threshold);
    if (this.signed) {
      const id2 = this.cfg.setpointId;
      const sign = this.cfg.setpointInvert ? -1 : 1;
      const current2 = this.read(id2);
      this.prepare(w);
      if (needsWrite(id2, current2, sign * w)) {
        this.write(id2, sign * w);
        this.appliedW = w;
      } else {
        this.appliedW = this.holds(id2, sign * w) ? w : sign * current2;
      }
      return { blocked: false, appliedW: this.appliedW };
    }
    const charge = Math.max(0, w);
    const discharge = Math.max(0, -w);
    const curCharge = this.read(this.cfg.chargeId);
    const curDischarge = this.read(this.cfg.dischargeId);
    const unusedId = charge > 0 ? this.cfg.dischargeId : this.cfg.chargeId;
    const unused = charge > 0 ? curDischarge : curCharge;
    if (w !== 0) {
      const now = Date.now();
      if (Number.isFinite(unused) && unused !== 0 && this.splitWaitSince === 0) {
        this.splitWaitSince = now;
      }
      if (needsWrite(unusedId, unused, 0)) {
        this.write(unusedId, 0);
      }
      if (this.splitWaitSince !== 0) {
        const entry = this.io.cache.get(unusedId);
        const confirmed = unused === 0 && !!entry && (entry.ack === true || now - entry.ts >= SPLIT_CONFIRM_MS);
        if (!confirmed && now - this.splitWaitSince < this.params.switchMaxMs) {
          this.appliedW = 0;
          return { blocked: true, appliedW: 0 };
        }
        this.io.log.warn(
          `split_${this.name}`,
          confirmed ? "" : `${this.name}: the ${charge > 0 ? "discharge" : "charge"} setpoint does not show 0 W - the other direction is set anyway.`,
          `${this.name}: setpoints in order again.`
        );
        this.splitWaitSince = 0;
      }
    }
    if (w === 0) {
      this.splitWaitSince = 0;
      if (needsWrite(this.cfg.chargeId, curCharge, 0)) {
        this.write(this.cfg.chargeId, 0);
      }
      if (needsWrite(this.cfg.dischargeId, curDischarge, 0)) {
        this.write(this.cfg.dischargeId, 0);
      }
      this.prepare(0);
      this.appliedW = 0;
      return { blocked: false, appliedW: 0 };
    }
    const id = charge > 0 ? this.cfg.chargeId : this.cfg.dischargeId;
    const current = charge > 0 ? curCharge : curDischarge;
    const wanted = charge > 0 ? charge : discharge;
    this.prepare(w);
    if (needsWrite(id, current, wanted)) {
      this.write(id, wanted);
      this.appliedW = w;
    } else {
      const held = this.holds(id, wanted) ? wanted : current;
      this.appliedW = charge > 0 ? held : -held;
    }
    return { blocked: false, appliedW: this.appliedW };
  }
  /** @inheritdoc */
  get revertsByItself() {
    var _a;
    return ((_a = this.cfg.rewriteSec) != null ? _a : 0) > 0;
  }
  /** @inheritdoc */
  failsafeCommands() {
    const ids = this.signed ? [this.cfg.setpointId] : [this.cfg.chargeId, this.cfg.dischargeId];
    const out = ids.filter((id) => !!id).map((id) => ({ stateId: id, value: this.toDevice(0) }));
    if (this.cfg.modeId && this.cfg.modeStop !== void 0) {
      out.push({ stateId: this.cfg.modeId, value: this.cfg.modeStop });
    }
    return out;
  }
  /** @inheritdoc */
  zero() {
    this.zeroAll(true);
  }
  /**
   * @param takeOver true: the device stays under this control (at 0 W), false: it is given back right after
   */
  zeroAll(takeOver) {
    if (this.signed) {
      this.write(this.cfg.setpointId, 0);
    } else {
      this.write(this.cfg.chargeId, 0);
      this.write(this.cfg.dischargeId, 0);
    }
    this.prepare(0, true, takeOver);
    this.appliedW = 0;
  }
  /** @inheritdoc */
  release() {
    this.zeroAll(false);
    if (this.cfg.enableId && this.cfg.enableOff !== void 0) {
      this.writeOnce(this.cfg.enableId, this.cfg.enableOff, true);
    }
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
