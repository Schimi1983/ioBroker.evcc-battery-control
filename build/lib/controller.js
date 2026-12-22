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
var controller_exports = {};
__export(controller_exports, {
  BatteryController: () => BatteryController
});
module.exports = __toCommonJS(controller_exports);
var import_controlMonitor = require("./controlMonitor");
var import_distributor = require("./distributor");
var import_gridWatchdog = require("./gridWatchdog");
var import_modeSelector = require("./modeSelector");
var import_observed = require("./observed");
var import_piController = require("./piController");
var import_selfTest = require("./selfTest");
var import_types = require("./types");
const AUTO_DEADBAND_MIN_W = 15;
const AUTO_DEADBAND_MAX_W = 50;
const AUTO_INTERVAL_MIN_MS = 1e3;
const AUTO_INTERVAL_MAX_MS = 5e3;
const CAPPED_FLOOR_BAND_W = 50;
const STEP_DEADBAND = 0.6;
const DEVICE_STATES = [
  "status",
  "soc",
  "chargeLimit",
  "dischargeLimit",
  "temperature",
  "capacity",
  "power",
  "model",
  "firmware",
  "packState",
  "remainingTime",
  "cellSpread",
  "packTempMin",
  "packTempMax",
  "energyFromGrid",
  "energyToHome"
];
const REFRESH_MS = 12e4;
class BatteryController {
  /**
   * @param drivers the batteries (order = priority at equal SoC)
   * @param io state access and logging
   * @param params tuning
   * @param sources input states
   * @param settings runtime settings (read each cycle)
   * @param publish writes own states
   * @param coordinator batteries that regulate themselves and gate the controlled ones
   */
  constructor(drivers, io, params, sources, settings, publish, coordinator = new import_observed.Coordinator([])) {
    this.drivers = drivers;
    this.io = io;
    this.settings = settings;
    this.publish = publish;
    this.coordinator = coordinator;
    const evcc = sources.evccBase;
    this.ids = {
      grid: sources.gridStateId,
      gridRef: evcc ? `${evcc}.site.grid.power` : "",
      automatic: evcc ? `${evcc}.site.optimizerAutomatic` : "",
      suggestion: evcc ? `${evcc}.site.battery.devices.${sources.evccBatteryIndex}.suggestion` : ""
    };
    this.params = { ...params };
    this.configuredKi = params.ki;
    this.configuredTransitionMs = params.transitionMaxMs;
    this.configuredDeadbandW = params.deadbandW;
    this.configuredIntervalMs = params.intervalMs;
    this.autoTune = sources.autoTune;
    this.onIntervalChange = sources.onIntervalChange;
    this.gridSign = sources.gridInvert ? -1 : 1;
    this.pi = new import_piController.PiController(this.params, 0, 0);
    this.distributor = new import_distributor.Distributor(this.params);
    this.watchdog = new import_gridWatchdog.GridWatchdog(this.params);
  }
  pi;
  distributor;
  watchdog;
  evccPresent = false;
  evccChecked = false;
  lastStatusKey = "";
  lastAppliedW = 0;
  /** Plan following: filtered surplus in front of the battery [W]; NaN = not active. */
  surplusW = NaN;
  /** Last floor capped by the devices' allowance (+ charge / − discharge, 0 = none), see holdCappedFloor. */
  cappedFloorW = 0;
  /** True if a fixed target (grid charging/discharging) was set in the last cycle. */
  fixedBefore = false;
  /** A device stands at 0 W because its share was below its smallest power in the last cycle. */
  waitingForMin = false;
  /** Transition after a fixed target: hold until holdUntil [ms] or until the meter shows the step. */
  holdUntil = 0;
  holdGridW = 0;
  holdStepW = 0;
  lastCycleMs = 0;
  /**
   * Time of the last cycle that controlled the batteries [ms] (0 = none yet). Basis of info.heartbeat: an external
   * watchdog sets the batteries to 0 W when it stops (adapter, host or connection failed).
   */
  lastControlMs = 0;
  lastRefreshMs = 0;
  wasDisabled = false;
  /** Warns when the control swings back and forth. */
  oscillation = new import_controlMonitor.OscillationMonitor();
  /** Per battery: warns when it reacts clearly slower than at its self test. */
  reaction = /* @__PURE__ */ new Map();
  /** Running self test (one device at a time). */
  test = null;
  /** Device a self test was requested for (started in the next cycle, after the checks). */
  /** Requested self tests, run one after the other (the meter cannot tell two stepping devices apart). */
  testQueue = [];
  /** Self test results per device name. */
  results = /* @__PURE__ */ new Map();
  /** KI from the settings, used without (complete) self test results. */
  configuredKi;
  configuredTransitionMs;
  configuredDeadbandW;
  configuredIntervalMs;
  autoTune;
  onIntervalChange;
  /** +1, or −1 for a grid meter with swapped sign. */
  gridSign;
  /** Own state ids per device name, built once instead of every cycle. */
  deviceIds = /* @__PURE__ */ new Map();
  /** Since when the cell spread of a device is too large (in the middle range of the SoC). */
  cellSpreadSince = /* @__PURE__ */ new Map();
  params;
  ids;
  /** Last valid suggestion and when it was seen (bridges short gaps, see suggestionGraceMs). */
  lastSuggestion = null;
  lastSuggestionMs = 0;
  /** Last suggestion with grid charging/discharging and when it was seen (bridges evcc's delayed mode change). */
  lastPlan = null;
  /** @returns the cycle time in use (settings or automatic tuning) [ms] */
  get intervalMs() {
    return this.params.intervalMs;
  }
  /** @returns the dead band in use (settings or automatic tuning) [W] */
  get deadbandW() {
    return this.params.deadbandW;
  }
  /** @returns all foreign state ids the controller and the drivers read */
  stateIds() {
    const own = [this.ids.grid];
    if (this.ids.suggestion) {
      own.push(
        this.ids.gridRef,
        this.ids.automatic,
        `${this.ids.suggestion}.action`,
        `${this.ids.suggestion}.charge`,
        `${this.ids.suggestion}.discharge`,
        `${this.ids.suggestion}.grid`
      );
    }
    return [...own, ...this.drivers.flatMap((d) => d.stateIds()), ...this.coordinator.stateIds()];
  }
  /** @returns the id of the suggestion action (a change triggers a cycle right away), "" without evcc */
  get suggestionActionId() {
    return this.ids.suggestion ? `${this.ids.suggestion}.action` : "";
  }
  /** @returns sum of the maximum charge powers of all devices [W] */
  get maxChargeTotal() {
    return this.drivers.reduce((s, d) => s + d.hwChargeW, 0);
  }
  /** @returns sum of the maximum discharge powers of all devices [W] */
  get maxDischargeTotal() {
    return this.drivers.reduce((s, d) => s + d.hwDischargeW, 0);
  }
  /** Bumpless start: preloads the integral with the power the batteries are running at right now. */
  start() {
    this.applyTuning(false);
    this.refresh();
    const now = this.drivers.reduce((s, d) => s + d.currentPowerW(), 0);
    this.pi.preload(now);
    this.watchdog.reset(Date.now());
    this.io.log.info(
      `Batteries: ${this.drivers.map((d) => `${d.name} ${Math.round(d.currentPowerW())}W`).join(", ")}. Controller preloaded.`
    );
  }
  /** Slow refresh: hardware limits and settings of the devices, evcc detection. */
  refresh() {
    this.lastRefreshMs = Date.now();
    this.drivers.forEach((d) => d.refresh());
    this.pi.setRange(this.maxChargeTotal, this.maxDischargeTotal);
    this.checkEvcc();
  }
  /** Detects evcc by its grid power (not by the suggestion: with the optimizer off there is none). */
  checkEvcc() {
    const present = !!this.ids.gridRef && this.io.cache.exists(this.ids.gridRef);
    if (present === this.evccPresent && this.evccChecked) {
      return;
    }
    this.evccChecked = true;
    this.evccPresent = present;
    this.lastStatusKey = "";
    if (this.ids.gridRef) {
      this.io.log.info(
        present ? "evcc found." : "evcc not found - pure zero feed-in. Once evcc appears, it is detected within two minutes."
      );
    }
  }
  /** Forces the status line to be logged again (e.g. after a settings change). */
  statusChanged() {
    this.lastStatusKey = "";
  }
  /** @returns why evcc counts as failed, "" if alive */
  evccSilent() {
    const heart = this.io.cache.get(this.ids.gridRef);
    if (!heart) {
      return "evcc sends no grid power";
    }
    if (Date.now() - heart.ts > this.params.evccMaxAgeMs) {
      return "evcc sends no current data (connection lost?)";
    }
    return "";
  }
  /** @returns the suggestion for the current time or the reason why there is none */
  readSuggestion() {
    const c = this.io.cache;
    const action = c.text(`${this.ids.suggestion}.action`);
    const now = Date.now();
    if (!action) {
      if (this.lastSuggestion && now - this.lastSuggestionMs < this.params.suggestionGraceMs) {
        return this.lastSuggestion;
      }
      this.lastSuggestion = null;
      return "evcc delivers no suggestion";
    }
    const grid = c.num(`${this.ids.suggestion}.grid`, NaN);
    this.lastSuggestion = {
      action: (0, import_modeSelector.normalizeAction)(action),
      chargeW: Math.max(0, c.num(`${this.ids.suggestion}.charge`)),
      dischargeW: Math.max(0, c.num(`${this.ids.suggestion}.discharge`)),
      gridW: Number.isFinite(grid) ? grid : null
    };
    this.lastSuggestionMs = now;
    const sg = this.lastSuggestion;
    if (sg.action === import_types.BatteryMode.CHARGE && sg.chargeW > this.params.planThresholdW) {
      this.lastPlan = { mode: import_types.BatteryMode.CHARGE, w: sg.chargeW, ms: now };
    } else if (sg.action === import_types.BatteryMode.DISCHARGE && sg.dischargeW > this.params.planThresholdW) {
      this.lastPlan = { mode: import_types.BatteryMode.DISCHARGE, w: sg.dischargeW, ms: now };
    }
    return this.lastSuggestion;
  }
  /** @returns planned grid charge/discharge power of the last matching suggestion within the grace time */
  recentPlanW() {
    const p = this.lastPlan;
    const fresh = p && Date.now() - p.ms < this.params.suggestionGraceMs;
    return {
      charge: fresh && p.mode === import_types.BatteryMode.CHARGE ? p.w : 0,
      discharge: fresh && p.mode === import_types.BatteryMode.DISCHARGE ? p.w : 0
    };
  }
  /** @returns the target of this cycle */
  determineTarget() {
    const automatic = this.io.cache.text(this.ids.automatic).toLowerCase();
    const { target, unknownAction } = (0, import_modeSelector.selectTarget)({
      evccPresent: this.evccPresent,
      evccSilent: this.evccPresent ? this.evccSilent() : "",
      evccAutomatic: automatic !== "" && automatic !== "off",
      suggestion: this.evccPresent ? this.readSuggestion() : "no evcc",
      evccModeNumber: this.settings.evccMode,
      followOptimizer: this.settings.followOptimizer,
      maxChargeTotalW: this.maxChargeTotal,
      maxDischargeTotalW: this.maxDischargeTotal,
      planThresholdW: this.params.planThresholdW,
      recentPlanW: this.recentPlanW()
    });
    this.io.log.warn("action", unknownAction);
    if (target.mode === import_types.BatteryMode.DISCHARGE) {
      this.io.log.warn(
        "backflow",
        this.drivers.some((d) => !d.allowsGridDischarge()) ? "Grid discharging requested, but at least one device forbids feeding back into the grid (gridReverse)." : ""
      );
    }
    return target;
  }
  /** One control cycle. Never throws. */
  cycle() {
    try {
      const now = Date.now();
      if (now - this.lastRefreshMs >= REFRESH_MS) {
        this.refresh();
      }
      if (this.settings.enabled) {
        this.drivers.forEach((d) => d.checkFeedback());
      }
      const status = this.drivers.map((d) => d.status());
      this.reportDevices(status, now);
      const gate = this.coordinator.update();
      this.reportObserved();
      const stopped = !this.settings.enabled || this.settings.externalStop === true;
      if (stopped) {
        if (this.test) {
          this.test.run.abort("control was switched off");
          this.finishSelfTest();
        }
        for (const name of this.testQueue) {
          this.publish(`devices.${name}.test.state`, "aborted: control was switched off");
        }
        this.testQueue = [];
        const external = this.settings.enabled;
        if (!this.wasDisabled) {
          this.wasDisabled = true;
          this.drivers.forEach((d) => external || !d.release ? d.zero() : d.release());
          this.lastAppliedW = 0;
          this.io.log.info(
            external ? "Stopped by an external watchdog (control.externalStop) - all batteries set to 0 W until it is reset." : "Control switched off - all batteries set to 0 W."
          );
        }
        this.oscillation.reset();
        this.publishStatus(
          "",
          "off",
          external ? "Stopped by an external watchdog (control.externalStop = true)" : "Control switched off",
          0,
          0,
          0
        );
        return;
      }
      if (this.wasDisabled) {
        this.wasDisabled = false;
        this.pi.preload(0);
        this.lastStatusKey = "";
        this.io.log.info("Control switched on.");
      }
      const target = this.determineTarget();
      const canCharge = gate.charge || target.minChargeW > 0 ? status.reduce((s, z) => s + z.canChargeW, 0) : 0;
      const canDischarge = gate.discharge || target.minDischargeW > 0 ? status.reduce((s, z) => s + z.canDischargeW, 0) : 0;
      const edgeCharge = status.some((s) => s.online && s.canChargeW > 0 && s.soc >= s.maxSoc);
      const edgeDischarge = status.some((s) => s.online && s.canDischargeW > 0 && s.soc <= s.minSoc);
      this.logStatusChange(target);
      const grid = this.gridSign * this.io.cache.num(this.ids.grid, NaN);
      this.publish("status.grid", Number.isFinite(grid) ? Math.round(grid) : null);
      const refSt = this.ids.gridRef ? this.io.cache.get(this.ids.gridRef) : null;
      const ref = refSt && now - refSt.ts < this.params.gridRefMaxAgeMs ? this.io.cache.num(this.ids.gridRef, NaN) : NaN;
      const fault = this.watchdog.check(grid, this.lastAppliedW, ref, now);
      this.reportGridFault(fault.key, fault.msg);
      const next = this.test ? void 0 : this.testQueue.shift();
      if (next) {
        this.startSelfTest(next, status, target, fault.key);
      }
      if (this.test && (fault.key || target.mode !== "normal" || target.minChargeW > 0 || target.minDischargeW > 0)) {
        this.test.run.abort(
          fault.key ? "the grid sensor is not plausible" : "evcc requested a fixed battery mode"
        );
        this.finishSelfTest();
      }
      if (this.test) {
        this.oscillation.reset();
        this.runSelfTest(now, status);
        this.lastControlMs = now;
        return;
      }
      if (fault.key) {
        const fixed = target.minChargeW > 0 ? Math.min(target.minChargeW, canCharge) : target.minDischargeW > 0 ? -Math.min(target.minDischargeW, canDischarge) : 0;
        const exact = fixed > 0 ? fixed >= target.minChargeW || !edgeCharge : fixed < 0 && (-fixed >= target.minDischargeW || !edgeDischarge);
        const applied2 = this.applyAll(fixed, exact, status);
        this.oscillation.reset();
        this.lastAppliedW = applied2.sum;
        this.pi.preload(applied2.sum);
        this.surplusW = NaN;
        this.fixedBefore = false;
        this.publishStatus(target.source, target.mode, target.info, applied2.sum, 0, 0);
        this.lastControlMs = now;
        return;
      }
      this.applyPlanFollowing(target, grid, status);
      const info = gate.note ? `${target.info} | ${gate.note}` : target.info;
      const maxCharge = Math.min(target.maxChargeW, canCharge);
      const maxDischarge = Math.min(target.maxDischargeW, canDischarge);
      const floorCharge = this.holdCappedFloor(target.minChargeW, maxCharge, 1, edgeCharge);
      const floorDischarge = this.holdCappedFloor(target.minDischargeW, maxDischarge, -1, edgeDischarge);
      const capped = edgeCharge && floorCharge > 0 && floorCharge < target.minChargeW || edgeDischarge && floorDischarge > 0 && floorDischarge < target.minDischargeW;
      const fixedNow = floorCharge > 0 || floorDischarge > 0;
      const gridCtl = fixedNow ? grid : grid + gate.gridCorrectionW;
      if (this.fixedBefore && !fixedNow) {
        const start = Math.max(-maxDischarge, Math.min(maxCharge, this.lastAppliedW - gridCtl));
        this.pi.preload(start);
        this.holdStepW = Math.abs(this.lastAppliedW - start);
        this.holdGridW = gridCtl;
        this.holdUntil = this.holdStepW >= 100 ? now + this.params.transitionMaxMs : 0;
        this.debug(
          "transition",
          () => `End of fixed target: battery before ${Math.round(this.lastAppliedW)}W, grid ${grid}W -> start ${Math.round(start)}W`
        );
      }
      const hold = !fixedNow && now < this.holdUntil && Math.abs(gridCtl - this.holdGridW) < this.params.transitionShare * this.holdStepW;
      if (!hold) {
        this.holdUntil = 0;
      }
      const interval = this.params.intervalMs;
      const dtS = (this.lastCycleMs > 0 ? Math.max(0, Math.min(interval, now - this.lastCycleMs)) : interval) / 1e3;
      this.lastCycleMs = now;
      const r = this.pi.step(
        gridCtl,
        dtS,
        {
          maxChargeW: maxCharge,
          maxDischargeW: maxDischarge,
          floorChargeW: floorCharge,
          floorDischargeW: floorDischarge,
          minDeadbandW: STEP_DEADBAND * Math.max(0, ...this.drivers.map((d) => {
            var _a;
            return (_a = d.runningStepW) != null ? _a : 0;
          }))
        },
        hold
      );
      let outW = r.outW;
      if (this.waitingForMin && !r.fixed && !hold) {
        const sign = Math.sign(outW);
        const there = Math.max(0, sign * (this.lastAppliedW - gridCtl));
        if (Math.abs(outW) > there) {
          outW = sign * there;
          this.pi.preload(outW);
        }
      }
      const applied = this.applyAll(outW, r.fixed && !capped, status);
      this.debug(
        "pi",
        () => `PI: grid=${grid}W | err=${r.error.toFixed(1)} | P=${r.pShare.toFixed(1)} | I=${r.iShare.toFixed(1)} | raw=${r.raw.toFixed(1)}${hold ? " | dead time" : ""} | limit C/D=${Math.round(maxCharge)}/${Math.round(maxDischarge)}W | set=${Math.round(applied.sum)}W | ${this.drivers.map((d) => d.debugText()).join(" | ")}`
      );
      this.watchControl(now, status, applied.sum, r.fixed || hold, grid);
      this.lastAppliedW = applied.sum;
      this.fixedBefore = fixedNow;
      if (applied.blocked) {
        this.pi.preload(applied.sum);
      }
      this.waitingForMin = applied.belowMin && !r.fixed;
      this.publishStatus(target.source, target.mode, info, applied.sum, maxCharge, maxDischarge);
      this.lastControlMs = now;
    } catch (e) {
      this.io.log.warn("cycle", `Error in the control cycle: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  /**
   * Debug line that is only built when debug logging is on (the cycle runs every 1-5 s).
   *
   * @param key dedup key
   * @param msg builds the line
   */
  debug(key, msg) {
    var _a;
    const log = this.io.log;
    if (((_a = log.debugEnabled) == null ? void 0 : _a.call(log)) !== false) {
      log.debug(key, msg());
    }
  }
  /**
   * @param name device name
   * @returns the own state ids of the device
   */
  idsOf(name) {
    let ids = this.deviceIds.get(name);
    if (!ids) {
      const b = `devices.${name}`;
      ids = Object.fromEntries(DEVICE_STATES.map((k) => [k, `${b}.${k}`]));
      this.deviceIds.set(name, ids);
    }
    return ids;
  }
  /**
   * Floor of a fixed target (grid charging/discharging), limited to what the devices can do. A full (charging) or
   * empty (discharging) Zendure allows only its measured power + edgeReserveW, so the capped floor follows the
   * measurement noise. It is held while the allowance stays within CAPPED_FLOOR_BAND_W above it; a lower
   * allowance applies at once (never more than the devices allow).
   *
   * @param minW required power of the target [W], 0 = none
   * @param maxW what the devices can do right now [W]
   * @param sign +1 charge, -1 discharge
   * @param edge a battery is at its SoC limit in this direction (otherwise the floor stays exact)
   * @returns the floor [W]
   */
  holdCappedFloor(minW, maxW, sign, edge) {
    const floor = Math.min(minW, maxW);
    const prev = sign * this.cappedFloorW;
    if (!(edge && floor > 0 && floor < minW)) {
      if (prev > 0) {
        this.cappedFloorW = 0;
      }
      return floor;
    }
    const held = prev > 0 && floor >= prev && floor < prev + CAPPED_FLOOR_BAND_W ? prev : floor;
    this.cappedFloorW = sign * held;
    return held;
  }
  /**
   * Warnings when the tuning no longer fits: oscillation of the whole control, and batteries that react clearly
   * slower than at their self test. Only warns, the tuning is not changed (see controlMonitor.ts).
   *
   * @param now time [ms]
   * @param status device status of this cycle
   * @param totalW applied total power [W]
   * @param fixedOrHold true for fixed targets or the hold after them (no free control)
   * @param grid grid power of this cycle [W]
   */
  watchControl(now, status, totalW, fixedOrHold, grid) {
    if (fixedOrHold) {
      this.oscillation.reset();
    } else {
      const charging = this.drivers.reduce((s, d) => s - d.batteryPowerW(), 0);
      const load = Number.isFinite(grid) && Number.isFinite(charging) ? grid - charging : NaN;
      const calm = this.oscillation.judge(this.oscillation.add(now, totalW, load));
      if (calm === true) {
        this.io.log.warn(
          "oscillation",
          "The control oscillates (the battery power swings back and forth). Possible causes: the self test no longer fits (device, firmware or grid meter changed) - repeat it for every battery (devices.<name>.test.start); or a load that switches on and off regularly (e.g. induction hob). If it persists, lower KI in the Expert tab (with automatic tuning switched off)."
        );
      } else if (calm === false) {
        this.io.log.warn("oscillation", "", "The control is calm again.");
      }
    }
    this.drivers.forEach((d, i) => {
      var _a, _b;
      const s = status[i];
      let m = this.reaction.get(d.name);
      if (!m) {
        m = new import_controlMonitor.ReactionMonitor();
        this.reaction.set(d.name, m);
      }
      const command = d.appliedW;
      const usable = !!s && s.online && !s.calibrating && s.soc > s.minSoc + 3 && s.soc < s.maxSoc - 3 && (command >= 0 ? command <= s.canChargeW : -command <= s.canDischargeW);
      const selfTest = (_b = (_a = this.results.get(d.name)) == null ? void 0 : _a.responseTimeS) != null ? _b : 0;
      const slowS = m.add(now, command, -d.batteryPowerW(), usable, selfTest);
      if (slowS > 0) {
        this.io.log.warn(
          `slow_${d.name}`,
          `${d.name}: reacts clearly slower than at its self test (about ${Math.round(slowS)} s instead of ${selfTest} s). Check the device and its connection, then repeat the self test (devices.${d.name}.test.start).`
        );
      } else if (slowS === 0) {
        this.io.log.warn(`slow_${d.name}`, "", `${d.name}: reacts as fast as at its self test again.`);
      }
    });
  }
  /**
   * Distributes the total power and sets all devices. A device that first has to switch its direction stands at
   * 0 W until the load-free switch (up to about 25 s); its share is taken over by devices already set to the
   * matching direction (up to their limit), without an extra relay switch.
   *
   * @param totalW total power (+ charge / − discharge)
   * @param fixed true for fixed targets (no hysteresis/write threshold)
   * @param status device status
   * @returns sum of the applied power and whether a device was held back
   */
  applyAll(totalW, fixed, status) {
    var _a, _b;
    const targets = this.distributor.distribute(
      totalW,
      status,
      this.drivers.map((d) => d.priority)
    );
    const direction = Math.sign(totalW);
    const wanted = direction > 0 ? "charge" : "discharge";
    let sum = 0;
    let blocked = false;
    let belowMin = false;
    let missing = 0;
    const needsSwitch = (i) => {
      var _a2;
      const s = status[i];
      const w = (_a2 = targets[i]) != null ? _a2 : 0;
      return !!s && s.online && w !== 0 && s.direction !== null && s.direction !== (w > 0 ? "charge" : "discharge");
    };
    const applyOne = (i, w) => {
      const d = this.drivers[i];
      const s = status[i];
      if (!d) {
        return 0;
      }
      if (!s || !s.online) {
        if (d.appliedW !== 0) {
          d.zero();
        }
        this.publish(this.idsOf(d.name).power, 0);
        return 0;
      }
      const r = d.apply(w, fixed, this.settings.switchThresholdW);
      sum += r.appliedW;
      if (r.blocked && w !== 0) {
        blocked = true;
      }
      belowMin || (belowMin = r.belowMin === true);
      this.publish(this.idsOf(d.name).power, Math.round(r.appliedW));
      return r.appliedW;
    };
    const idx = this.drivers.map((_, i) => i);
    for (const i of idx.filter(needsSwitch)) {
      const w = (_a = targets[i]) != null ? _a : 0;
      missing += Math.abs(w) - Math.abs(applyOne(i, w));
    }
    for (const i of idx.filter((i2) => !needsSwitch(i2))) {
      let w = (_b = targets[i]) != null ? _b : 0;
      const s = status[i];
      if (missing > 0 && direction !== 0 && s && s.online && (s.direction === wanted || s.direction === null)) {
        const possible = direction > 0 ? s.canChargeW : s.canDischargeW;
        const more = Math.max(0, Math.min(possible - Math.abs(w), missing));
        w += direction * more;
        missing -= more;
      }
      applyOne(i, Math.round(w));
    }
    if (this.drivers.length > 1) {
      this.debug("distribution", () => `Distribution ${Math.round(totalW)}W -> ${targets.join(" / ")}W`);
    }
    return { sum, blocked, belowMin };
  }
  /**
   * Reports device failures/returns and writes the device states and the sums for evcc.
   *
   * @param status device status
   * @param now time [ms]
   */
  reportDevices(status, now) {
    let cap = 0;
    let weightSum = 0;
    let socCap = 0;
    let power = 0;
    let pv = 0;
    let maxC = 0;
    let maxD = 0;
    let minCap = 0;
    let maxCap = 0;
    let capControllable = 0;
    let onlineCount = 0;
    const equalWeights = this.drivers.some((d) => !(Number.isFinite(d.capacityWh) && d.capacityWh > 0));
    this.drivers.forEach((d, i) => {
      const s = status[i];
      if (!s) {
        return;
      }
      const ids = this.idsOf(d.name);
      this.io.log.warn(
        `device_${d.name}`,
        s.online ? "" : `${d.name} is not reachable - not controlled until it returns.`,
        `${d.name} reachable again.`
      );
      const state = !s.online ? "offline" : s.calibrating ? "calibrating" : s.soc >= s.maxSoc ? "full" : s.soc <= s.minSoc ? "empty" : "ready";
      this.publish(ids.status, s.online && s.note && !s.calibrating ? `${state}, ${s.note}` : state);
      this.publish(ids.soc, Math.round(s.soc));
      this.publish(ids.chargeLimit, Math.round(s.canChargeW));
      this.publish(ids.dischargeLimit, Math.round(s.canDischargeW));
      if (!Number.isNaN(s.temperatureC)) {
        this.publish(ids.temperature, Math.round(s.temperatureC));
      }
      this.publish(ids.capacity, Number.isFinite(s.capacityWh) ? Math.round(s.capacityWh / 10) / 100 : null);
      this.reportInfo(d, s.soc, now);
      if (!s.online) {
        return;
      }
      onlineCount++;
      const weight = equalWeights ? 1 : s.capacityWh;
      cap += Number.isFinite(s.capacityWh) ? s.capacityWh : 0;
      socCap += s.soc * weight;
      weightSum += weight;
      if (!s.calibrating) {
        maxC += s.maxChargeW;
        maxD += s.maxDischargeW;
        minCap += s.minSoc * weight;
        maxCap += s.maxSoc * weight;
        capControllable += weight;
      }
      power += d.batteryPowerW();
      pv += d.solarW();
    });
    this.publish("info.connection", onlineCount > 0);
    this.publish("evcc.power", Math.round(power / 5) * 5);
    if (weightSum > 0) {
      this.publish("evcc.soc", Math.round(socCap / weightSum * 10) / 10);
      this.publish("evcc.capacity", Math.round(cap / 10) / 100);
    }
    this.publish("evcc.pvPower", Math.round(pv));
    if (capControllable > 0) {
      this.publish("evcc.maxChargePower", Math.round(maxC));
      this.publish("evcc.maxDischargePower", Math.round(maxD));
      this.publish("evcc.minSoc", Math.round(minCap / capControllable));
      this.publish("evcc.maxSoc", Math.round(maxCap / capControllable));
    }
  }
  /**
   * Warns once about cells that drift apart. Near full and near empty a LiFePO4 pack shows a large spread for a
   * while (seen at 100 %: up to 0.22 V for a minute) - that is normal and is where the cells get balanced. Only a
   * spread that lasts in the middle range points to a pack that needs a full charge.
   *
   * @param name device name
   * @param spreadV spread of the cell voltages [V]
   * @param soc state of charge [%]
   * @param now time [ms]
   */
  checkCellSpread(name, spreadV, soc, now) {
    var _a;
    const key = `cells_${name}`;
    const midRange = soc >= 15 && soc <= 90;
    if (!Number.isFinite(spreadV) || spreadV < 0.1) {
      this.cellSpreadSince.delete(name);
      this.io.log.warn(key, "", `${name}: the cell voltages are close together again.`);
      return;
    }
    if (spreadV <= 0.15 || !midRange) {
      this.cellSpreadSince.delete(name);
      return;
    }
    const since = (_a = this.cellSpreadSince.get(name)) != null ? _a : now;
    this.cellSpreadSince.set(name, since);
    if (now - since >= 10 * 6e4) {
      this.io.log.warn(
        key,
        `${name}: the cell voltages differ by more than 0.15 V for 10 minutes - a full charge lets the cells balance.`
      );
    }
  }
  /**
   * Writes the additional information of a device (model, packs …) - display only.
   *
   * @param d the device
   * @param soc state of charge of the device [%]
   * @param now time [ms]
   */
  reportInfo(d, soc, now) {
    var _a;
    const info = (_a = d.info) == null ? void 0 : _a.call(d);
    if (!info) {
      return;
    }
    const ids = this.idsOf(d.name);
    const round = (v, digits) => Number.isFinite(v) ? Math.round(v * 10 ** digits) / 10 ** digits : null;
    this.publish(ids.model, info.model);
    this.publish(ids.firmware, info.firmware);
    this.publish(ids.packState, info.packState);
    this.publish(ids.remainingTime, round(info.remainingMin, 0));
    this.publish(ids.cellSpread, round(info.cellSpreadV, 3));
    this.publish(ids.packTempMin, round(info.packTempMinC, 1));
    this.publish(ids.packTempMax, round(info.packTempMaxC, 1));
    this.publish(ids.energyFromGrid, round(info.energyFromGridKwh, 3));
    this.publish(ids.energyToHome, round(info.energyToHomeKwh, 3));
    this.checkCellSpread(d.name, info.cellSpreadV, soc, now);
    for (const p of info.packs) {
      const pb = `devices.${d.name}.packs.${p.sn}`;
      this.publish(`${pb}.soc`, round(p.soc, 0));
      this.publish(`${pb}.power`, round(p.powerW, 0));
      this.publish(`${pb}.state`, p.state);
      this.publish(`${pb}.temperature`, round(p.temperatureC, 1));
      this.publish(`${pb}.minCellVoltage`, round(p.minCellV, 3));
      this.publish(`${pb}.maxCellVoltage`, round(p.maxCellV, 3));
      this.publish(`${pb}.voltage`, round(p.voltageV, 2));
      this.publish(`${pb}.current`, round(p.currentA, 1));
      this.publish(`${pb}.firmware`, p.firmware);
    }
  }
  /**
   * Plan following: sets the charge cap to max(planned charge, surplus − planned feed-in). The surplus (feed-in
   * plus current charge power) is filtered; unfiltered, a just raised charge power would raise its own cap.
   * Errors go in the safe direction: rather charge than feed in.
   *
   * @param t target of this cycle (maxChargeW may be lowered)
   * @param grid current grid power
   * @param status device status of this cycle
   */
  applyPlanFollowing(t, grid, status) {
    var _a, _b, _c;
    const feedIn = (_a = t.planFeedInW) != null ? _a : 0;
    if (!(feedIn > 0)) {
      this.surplusW = NaN;
      return;
    }
    const measuredAc = this.drivers.reduce((sum, d) => sum - d.batteryPowerW() - d.solarW(), 0);
    const raw = -grid + (Number.isFinite(measuredAc) ? measuredAc : this.lastAppliedW);
    const dtS = this.params.intervalMs / 1e3;
    const alpha = dtS / (this.params.surplusFilterS + dtS);
    this.surplusW = Number.isNaN(this.surplusW) ? raw : this.surplusW + alpha * (raw - this.surplusW);
    const rawCap = Math.max((_b = t.planChargeW) != null ? _b : 0, this.surplusW - feedIn);
    let cap = Math.max(0, Math.floor(rawCap / this.params.capStepW) * this.params.capStepW);
    const charging = status.filter((s) => s.online && s.canChargeW > 0);
    if (((_c = t.planChargeW) != null ? _c : 0) <= this.params.planThresholdW && charging.length > 0 && charging.every((s) => s.soc >= s.maxSoc)) {
      cap = Math.max(
        cap,
        charging.reduce((sum, s) => sum + s.canChargeW, 0)
      );
    }
    if (cap < t.maxChargeW) {
      t.maxChargeW = cap;
    }
    this.debug(
      "plan",
      () => {
        var _a2;
        return `Plan following: surplus ${Math.round(this.surplusW)}W, plan charge ${Math.round((_a2 = t.planChargeW) != null ? _a2 : 0)}W / feed in ${Math.round(feedIn)}W -> charge cap ${t.maxChargeW}W`;
      }
    );
  }
  /**
   * Logs a change of the grid sensor state and writes it to status.gridSensor.
   *
   * @param key fault key, "" = plausible
   * @param msg fault text
   */
  reportGridFault(key, msg) {
    this.io.log.warn(
      "grid",
      msg ? `${msg}. Control paused, batteries set to a defined state.` : "",
      "Grid sensor plausible again. Control resumes."
    );
    this.publish("status.gridSensor", key ? msg : "OK");
  }
  /**
   * Logs a change of source, mode or limits (only on change).
   *
   * @param t current target
   */
  logStatusChange(t) {
    const key = [
      t.source,
      t.mode,
      Math.round(t.minChargeW),
      Math.round(t.maxChargeW),
      Math.round(t.minDischargeW),
      Math.round(t.maxDischargeW),
      t.planFeedInW ? "PF" : ""
    ].join("|");
    if (key === this.lastStatusKey) {
      return;
    }
    this.lastStatusKey = key;
    this.io.log.info(`[${t.source}] ${t.info}`);
  }
  /**
   * Writes the status states (only on change).
   *
   * @param source source of the target
   * @param mode battery mode
   * @param info status text
   * @param appliedW applied total power
   * @param maxCharge effective charge limit
   * @param maxDischarge effective discharge limit
   */
  publishStatus(source, mode, info, appliedW, maxCharge, maxDischarge) {
    this.publish("status.source", source);
    this.publish("status.mode", mode);
    this.publish("status.info", info);
    this.publish("status.power", Math.round(appliedW));
    this.publish("status.chargeLimit", Math.round(maxCharge));
    this.publish("status.dischargeLimit", Math.round(maxDischarge));
  }
  /** Shows the values of the batteries that regulate themselves below devices.<name>. */
  reportObserved() {
    for (const r of this.coordinator.readings()) {
      const b = `devices.${r.name}`;
      this.publish(`${b}.status`, r.online ? "regulates itself" : "offline");
      this.publish(`${b}.soc`, Number.isFinite(r.soc) ? Math.round(r.soc) : null);
      this.publish(`${b}.power`, Number.isFinite(r.powerW) ? Math.round(r.powerW) : null);
    }
  }
  /** @returns true while the control runs (switched on and not stopped by an external watchdog) */
  get enabled() {
    return this.settings.enabled && this.settings.externalStop !== true;
  }
  /**
   * @param name device name (object tree)
   * @returns true if the controller controls a device of this name
   */
  hasDevice(name) {
    return this.drivers.some((d) => d.name === name);
  }
  /**
   * Requests a self test of a device. It starts with the next cycle if the conditions are met; while another
   * test runs or waits, it is queued and runs afterwards.
   *
   * @param name device name
   */
  requestSelfTest(name) {
    var _a, _b;
    const running = this.test ? (_b = (_a = this.drivers[this.test.idx]) == null ? void 0 : _a.name) != null ? _b : "" : "";
    if (running === name || this.testQueue.includes(name)) {
      return;
    }
    this.testQueue.push(name);
    const before = running || (this.testQueue.length > 1 ? this.testQueue[this.testQueue.length - 2] : "");
    this.publish(
      `devices.${name}.test.state`,
      before ? `waiting: runs after the self test of ${before}` : "requested"
    );
  }
  /**
   * Stops a running self test.
   *
   * @param name device name
   */
  abortSelfTest(name) {
    var _a;
    if (this.test && ((_a = this.drivers[this.test.idx]) == null ? void 0 : _a.name) === name) {
      this.test.run.abort("stopped by the user");
      this.finishSelfTest();
    } else if (this.testQueue.includes(name)) {
      this.testQueue = this.testQueue.filter((n) => n !== name);
      this.publish(`devices.${name}.test.state`, "aborted: stopped by the user");
    }
  }
  /**
   * Stores a known result (e.g. from the states at the start), without applying the tuning yet.
   *
   * @param name device name
   * @param r result
   */
  setSelfTestResult(name, r) {
    var _a, _b;
    this.results.set(name, r);
    (_b = (_a = this.drivers.find((d) => d.name === name)) == null ? void 0 : _a.setMinPower) == null ? void 0 : _b.call(_a, (0, import_selfTest.minPowerWithMargin)(r.minChargeW), (0, import_selfTest.minPowerWithMargin)(r.minDischargeW));
  }
  /**
   * Feeds a new grid meter value to a running self test (event driven for exact timing).
   *
   * @param w grid power
   * @param ts time of the value
   */
  onGrid(w, ts) {
    var _a;
    (_a = this.test) == null ? void 0 : _a.run.onGrid(this.gridSign * w, ts);
  }
  /**
   * Checks the conditions and starts a requested self test.
   *
   * @param name device name
   * @param status device status of this cycle
   * @param target target of this cycle
   * @param faultKey grid sensor fault ("" = plausible)
   */
  startSelfTest(name, status, target, faultKey) {
    var _a;
    const idx = this.drivers.findIndex((d2) => d2.name === name);
    const s = status[idx];
    const refuse = (why) => {
      this.publish(`devices.${name}.test.state`, `not started: ${why}`);
      this.io.log.warn("selftest", `Self test of ${name} not started: ${why}.`);
    };
    if (idx < 0 || !s) {
      return;
    }
    if (!s.online || s.calibrating) {
      return refuse("the device is offline or calibrating");
    }
    if (faultKey) {
      return refuse("the grid sensor is not plausible");
    }
    if (target.mode !== "normal" || target.minChargeW > 0 || target.minDischargeW > 0) {
      return refuse("evcc requested a fixed battery mode");
    }
    if (this.coordinator.active) {
      return refuse("a battery that regulates itself is configured");
    }
    const d = this.drivers[idx];
    const probeMin = !!(d == null ? void 0 : d.probesMinPower) && !!d.setMinPower;
    const run = new import_selfTest.SelfTest(Date.now(), s.canChargeW, s.canDischargeW, void 0, probeMin);
    if (run.isDone) {
      return refuse(run.error);
    }
    this.io.log.warn("selftest", "");
    this.io.log.info(
      `Self test of ${name} started: small power steps, the other batteries keep their power. This takes a few minutes.`
    );
    if (probeMin) {
      (_a = d == null ? void 0 : d.setMinPower) == null ? void 0 : _a.call(d, 1, 1);
    }
    this.test = { idx, run, applied: false };
  }
  /**
   * One cycle of the running self test: only the tested device gets new targets, the others keep their power.
   *
   * @param now current time
   * @param status device status of this cycle
   */
  runSelfTest(now, status) {
    var _a;
    const t = this.test;
    if (!t) {
      return;
    }
    const d = this.drivers[t.idx];
    if (!d || !((_a = status[t.idx]) == null ? void 0 : _a.online)) {
      t.run.abort("the device went offline");
      this.finishSelfTest();
      return;
    }
    const cmd = t.run.cycle(now, t.applied, -d.batteryPowerW());
    const r = d.apply(cmd.targetW, true, 0);
    t.applied = !r.blocked && (r.appliedW === cmd.targetW || r.appliedW * cmd.targetW > 0);
    this.publish(this.idsOf(d.name).power, Math.round(r.appliedW));
    this.publish(`devices.${d.name}.test.state`, t.run.statusText);
    this.lastAppliedW = this.drivers.reduce((sum, x) => sum + x.appliedW, 0);
    this.publishStatus("", "self test", `Self test of ${d.name}: ${t.run.statusText}`, this.lastAppliedW, 0, 0);
    this.io.log.debug("selftest", `Self test ${d.name}: ${t.run.statusText}`);
    if (cmd.done) {
      this.finishSelfTest();
    }
  }
  /** Ends the self test: stores the result, sets the tuning, hands back to the controller bumplessly. */
  finishSelfTest() {
    var _a, _b, _c, _d, _e;
    const t = this.test;
    if (!t) {
      return;
    }
    this.test = null;
    const d = this.drivers[t.idx];
    if (!d) {
      return;
    }
    const b = `devices.${d.name}.test`;
    const r = t.run.error ? null : t.run.result();
    const old = this.results.get(d.name);
    const minC = Number.isFinite(r == null ? void 0 : r.minChargeW) ? (_a = r == null ? void 0 : r.minChargeW) != null ? _a : NaN : (_b = old == null ? void 0 : old.minChargeW) != null ? _b : NaN;
    const minD = Number.isFinite(r == null ? void 0 : r.minDischargeW) ? (_c = r == null ? void 0 : r.minDischargeW) != null ? _c : NaN : (_d = old == null ? void 0 : old.minDischargeW) != null ? _d : NaN;
    (_e = d.setMinPower) == null ? void 0 : _e.call(d, (0, import_selfTest.minPowerWithMargin)(minC), (0, import_selfTest.minPowerWithMargin)(minD));
    if (r) {
      r.minChargeW = minC;
      r.minDischargeW = minD;
      this.results.set(d.name, r);
      this.publish(`${b}.deadTime`, r.deadTimeS);
      this.publish(`${b}.responseTime`, r.responseTimeS);
      this.publish(`${b}.settleTime`, r.settleTimeS);
      this.publish(`${b}.gain`, r.gainPct);
      this.publish(`${b}.stepPower`, r.stepW);
      this.publish(`${b}.meterNoise`, Number.isFinite(r.meterNoiseW) ? r.meterNoiseW : null);
      this.publish(`${b}.meterInterval`, Number.isFinite(r.meterIntervalS) ? r.meterIntervalS : null);
      if (d.probesMinPower) {
        this.publish(`${b}.minCharge`, Number.isFinite(minC) ? minC : null);
        this.publish(`${b}.minDischarge`, Number.isFinite(minD) ? minD : null);
      }
      this.publish(`${b}.lastRun`, Date.now());
      this.publish(
        `${b}.state`,
        `finished: response ${r.responseTimeS} s, dead time ${r.deadTimeS} s, gain ${r.gainPct} %`
      );
      const mins = d.probesMinPower ? `, smallest power: charging ${Number.isFinite(minC) ? `${minC} W` : "not measured"}, discharging ${Number.isFinite(minD) ? `${minD} W` : "not measured"} (the control keeps one step above)` : "";
      this.io.log.info(
        `Self test of ${d.name} finished: dead time ${r.deadTimeS} s, response (63 %) ${r.responseTimeS} s, 90 % after ${r.settleTimeS} s, gain ${r.gainPct} %${mins}, grid meter: restlessness ${Number.isFinite(r.meterNoiseW) ? `${r.meterNoiseW} W` : "unknown"}, a value every ${Number.isFinite(r.meterIntervalS) ? `${r.meterIntervalS} s` : "? s"}.`
      );
      if (r.gainPct < 80 || r.gainPct > 120) {
        this.io.log.warn(
          `gain_${d.name}`,
          `${d.name}: the meter only saw ${r.gainPct} % of the commanded power - check the sign/unit of the states or the device limits.`
        );
      } else {
        this.io.log.warn(`gain_${d.name}`, "");
      }
      this.applyTuning(true);
    } else {
      this.publish(`${b}.state`, t.run.statusText);
      this.io.log.info(`Self test of ${d.name} ${t.run.statusText}.`);
    }
    this.pi.preload(this.drivers.reduce((s, x) => s + x.appliedW, 0));
    this.lastStatusKey = "";
  }
  /**
   * Tunes the control from the self test results (only if every device was measured), otherwise the settings apply:
   * - KI from the slowest response time, so a slow device doesn't make the control oscillate.
   * - Deadband: the largest of 15 W, the restlessness of the grid meter and half the smallest power of the
   *   batteries - below that the control would only chase noise or switch a device between 0 W and its minimum.
   * - Cycle: one value of the grid meter per cycle (1 to 5 s); a faster cycle would only see old values again.
   *
   * @param log log a change
   */
  applyTuning(log) {
    var _a;
    const known = this.drivers.map((d) => this.results.get(d.name));
    const complete = this.autoTune && known.length > 0 && known.every((r) => r && r.responseTimeS > 0);
    const results = complete ? known.filter((r) => !!r) : [];
    const slowest = complete ? Math.max(...results.map((r) => r.responseTimeS)) : NaN;
    const settle = complete ? Math.max(...results.map((r) => r.settleTimeS)) : NaN;
    const ki = complete ? (0, import_selfTest.kiForResponseTime)(slowest) : this.configuredKi;
    const before = { ki: this.params.ki, deadbandW: this.params.deadbandW, intervalMs: this.params.intervalMs };
    this.params.ki = Number.isFinite(ki) ? ki : this.configuredKi;
    this.params.transitionMaxMs = complete ? Math.max(this.configuredTransitionMs, Math.round(settle * 2e3)) : this.configuredTransitionMs;
    const measured = (v) => v.filter((x) => x > 0);
    const noise = measured(results.map((r) => r.meterNoiseW));
    const gaps = measured(results.map((r) => r.meterIntervalS));
    const noiseW = noise.length ? Math.max(...noise) : NaN;
    const smallestW = Math.min(...this.drivers.map((d) => {
      var _a2;
      return Math.max(0, (_a2 = d.minPowerW) != null ? _a2 : 0);
    }));
    const halfMinW = complete && smallestW > 0 ? Math.round(smallestW / 2) : NaN;
    const autoDeadband = complete && (noise.length > 0 || halfMinW > 0);
    this.params.deadbandW = autoDeadband ? Math.min(
      AUTO_DEADBAND_MAX_W,
      Math.max(AUTO_DEADBAND_MIN_W, Number.isFinite(noiseW) ? noiseW : 0, halfMinW > 0 ? halfMinW : 0)
    ) : this.configuredDeadbandW;
    const gapMs = gaps.length ? Math.round(Math.max(...gaps) * 1e3) : NaN;
    this.params.intervalMs = Number.isFinite(gapMs) ? Math.min(AUTO_INTERVAL_MAX_MS, Math.max(AUTO_INTERVAL_MIN_MS, gapMs)) : this.configuredIntervalMs;
    this.pi.setRange(this.maxChargeTotal, this.maxDischargeTotal);
    this.publish("status.ki", this.params.ki);
    let text;
    if (complete) {
      const db = autoDeadband ? `deadband ${this.params.deadbandW} W (meter restlessness ${Number.isFinite(noiseW) ? `${noiseW} W` : "unknown"}, half the smallest battery power ${halfMinW > 0 ? `${halfMinW} W` : "none"}, at least ${AUTO_DEADBAND_MIN_W} W)` : `deadband ${this.params.deadbandW} W from the settings (repeat the self test to measure it)`;
      const cyc = Number.isFinite(gapMs) ? `cycle ${this.params.intervalMs / 1e3} s (the meter sends a value every ${gapMs / 1e3} s, 1-5 s)` : `cycle ${this.params.intervalMs / 1e3} s from the settings (repeat the self test to measure it)`;
      text = `automatic: KI ${this.params.ki} from the slowest response time ${slowest} s, ${db}, ${cyc}`;
    } else {
      const set = `KI ${this.params.ki}, deadband ${this.params.deadbandW} W, cycle ${this.params.intervalMs / 1e3} s`;
      text = this.autoTune ? `settings: ${set} (run the self test of every battery for automatic tuning)` : `settings: ${set} (automatic tuning switched off)`;
    }
    this.publish("status.tuning", text);
    if (log) {
      const changes = [
        before.ki !== this.params.ki ? `KI ${before.ki} -> ${this.params.ki}` : "",
        before.deadbandW !== this.params.deadbandW ? `deadband ${before.deadbandW} W -> ${this.params.deadbandW} W` : "",
        before.intervalMs !== this.params.intervalMs ? `cycle ${before.intervalMs / 1e3} s -> ${this.params.intervalMs / 1e3} s` : ""
      ].filter(Boolean);
      if (changes.length) {
        this.io.log.info(`Control tuning: ${changes.join(", ")}.`);
      }
    }
    if (before.intervalMs !== this.params.intervalMs) {
      (_a = this.onIntervalChange) == null ? void 0 : _a.call(this, this.params.intervalMs);
    }
  }
  /** Sets all batteries to 0 W (the devices have no dead man's switch) and gives back their own control. */
  shutdown() {
    this.drivers.forEach((d) => d.release ? d.release() : d.zero());
    this.io.log.info("Control stopped. Batteries set to 0 W.");
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BatteryController
});
//# sourceMappingURL=controller.js.map
