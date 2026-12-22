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
var zendureIot_exports = {};
__export(zendureIot_exports, {
  DEFAULT_STEPS: () => DEFAULT_STEPS,
  GRID_STANDARDS: () => GRID_STANDARDS,
  ZendureIotBridge: () => ZendureIotBridge,
  ZendureIotDriver: () => ZendureIotDriver,
  iotTopics: () => iotTopics,
  reportStateId: () => reportStateId,
  roundCharge: () => roundCharge,
  roundDischarge: () => roundDischarge,
  timeSyncStateId: () => timeSyncStateId,
  translatePackField: () => translatePackField,
  translateProperty: () => translateProperty,
  zoneOffset: () => zoneOffset
});
module.exports = __toCommonJS(zendureIot_exports);
var import_zendureMqtt = require("./zendureMqtt");
const SMART_DECISION_MS = 6e4;
const GRID_STANDARDS = [
  "Germany",
  "France",
  "Austria",
  "Switzerland",
  "Netherlands",
  "Spain",
  "Belgium",
  "Greece",
  "Denmark",
  "Italy"
];
const GET_ALL_MS = 15 * 60 * 1e3;
const QUIET_MS = 30 * 1e3;
const SILENT_RETRY_MS = 30 * 1e3;
const SILENT_MS = 120 * 1e3;
const NO_ANSWER_MS = 90 * 1e3;
const START_STEP_MS = 500;
const VIRTUAL = "zendure-local";
function reportStateId(t) {
  return `${t.instance}.${t.productKey}.${t.deviceId}.properties.report`;
}
function timeSyncStateId(t) {
  return `${t.instance}.${t.productKey}.${t.deviceId}.time-sync`;
}
function iotTopics(mqttBase, deviceId) {
  const parts = mqttBase.split(".");
  if (parts.length !== 3 || !parts[2] || !deviceId) {
    return null;
  }
  return { instance: `${parts[0]}.${parts[1]}`, productKey: parts[2], deviceId };
}
const DEFAULT_STEPS = { chargeStepW: 50, dischargeStepW: 10, minW: import_zendureMqtt.ZENDURE_MIN_W };
function roundCharge(w, steps = DEFAULT_STEPS) {
  if (!(w > 0)) {
    return 0;
  }
  if (w < steps.minW) {
    return (0, import_zendureMqtt.belowMin)(w, steps.minW);
  }
  const step = steps.chargeStepW > 0 ? steps.chargeStepW : 1;
  return Math.max(steps.minW, Math.floor(w / step) * step);
}
const LOW_DISCHARGE_W = [30, 60, 90, 100];
function roundDischarge(w, steps = DEFAULT_STEPS) {
  var _a;
  if (!(w > 0)) {
    return 0;
  }
  if (w < 100) {
    return w < LOW_DISCHARGE_W[0] / 2 ? 0 : (_a = LOW_DISCHARGE_W.find((v) => v >= w)) != null ? _a : 100;
  }
  const step = steps.dischargeStepW > 0 ? steps.dischargeStepW : 1;
  return Math.ceil(w / step) * step;
}
const PACK_STATE = ["idle", "charging", "discharging"];
function num(v) {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
}
function translateProperty(key, v) {
  var _a;
  const n = num(v);
  switch (key) {
    case "acMode":
      return n === 1 ? "Input mode" : n === 2 ? "Output mode" : void 0;
    case "smartMode":
      return n === 1 ? "ON" : n === 0 ? "OFF" : void 0;
    case "minSoc":
    case "socSet":
      return Number.isNaN(n) ? void 0 : n / 10;
    case "heatState":
      return n === 1 ? "heating" : n === 0 ? "off" : void 0;
    case "packState":
      return (_a = PACK_STATE[n]) != null ? _a : Number.isNaN(n) ? void 0 : String(n);
    case "electricLevel":
    case "inputLimit":
    case "outputLimit":
    case "inverseMaxPower":
    case "packInputPower":
    case "outputPackPower":
    case "gridInputPower":
    case "outputHomePower":
    case "solarInputPower":
    case "packNum":
    case "hyperTmp":
    case "remainOutTime":
    case "pass":
    case "socStatus":
      return Number.isNaN(n) ? void 0 : n;
    default:
      return void 0;
  }
}
function translatePackField(key, v) {
  var _a;
  const n = num(v);
  switch (key) {
    case "socLevel":
    case "power":
    case "maxTemp":
      return Number.isNaN(n) ? void 0 : n;
    case "state":
      return (_a = PACK_STATE[n]) != null ? _a : Number.isNaN(n) ? void 0 : String(n);
    case "minVol":
    case "maxVol":
    case "totalVol":
      return Number.isNaN(n) ? void 0 : n / 100;
    case "batcur":
      return Number.isNaN(n) ? void 0 : (n > 32767 ? n - 65536 : n) / 10;
    case "softVersion":
      return typeof v === "string" || typeof v === "number" ? String(v) : void 0;
    default:
      return void 0;
  }
}
function zoneOffset(date) {
  const min = -date.getTimezoneOffset();
  const abs = Math.abs(min);
  return `${min < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}
class ZendureIotBridge {
  /**
   * @param t device
   * @param io state access and logging (the shared cache receives the virtual states)
   * @param publish sends a message via the MQTT adapter
   * @param name device name for log lines
   * @param gridStandard grid standard (index of GRID_STANDARDS)
   * @param maxDischargeW configured maximum discharge (0 = device value), used if the device does not report its own
   * @param timers timers of the adapter
   * @param steps smallest power and power steps
   */
  constructor(t, io, publish, name, gridStandard, maxDischargeW, timers, steps = DEFAULT_STEPS) {
    this.t = t;
    this.io = io;
    this.publish = publish;
    this.name = name;
    this.gridStandard = gridStandard;
    this.maxDischargeW = maxDischargeW;
    this.timers = timers;
    this.steps = steps;
    this.virtualBase = `${VIRTUAL}.${t.instance.replace(".", "_")}.${t.productKey}`;
    io.cache.queue(reportStateId(t));
    const b = this.virtualBase;
    const d = t.deviceId;
    this.idOf = /* @__PURE__ */ new Map([
      ["acMode", `${b}.select.${d}.acMode`],
      ["smartMode", `${b}.switch.${d}.smartMode`],
      ["inputLimit", `${b}.number.${d}.inputLimit`],
      ["outputLimit", `${b}.number.${d}.outputLimit`],
      ["inverseMaxPower", `${b}.number.${d}.inverseMaxPower`],
      ["minSoc", `${b}.number.${d}.minSoc`],
      ["socSet", `${b}.number.${d}.socSet`]
    ]);
  }
  /** Virtual MQTT prefix and device id for the driver. */
  virtualBase;
  props = /* @__PURE__ */ new Map();
  packSns = /* @__PURE__ */ new Set();
  lastReportTs = 0;
  lastTimeSyncTs = 0;
  lastGetAll = 0;
  started = false;
  startPending = false;
  pending = null;
  silentReported = false;
  /** Time of the first start sequence, 0 before. */
  firstStartTs = 0;
  /** "Reports, but no answer" was logged. */
  noAnswerReported = false;
  firstReportSeen = false;
  firstReportPending = false;
  firstReportTs = 0;
  handles = /* @__PURE__ */ new Set();
  listener;
  /** Virtual state ids of the properties the app MQTT layout names differently (built once, used per report). */
  idOf;
  /** @returns the real states to subscribe */
  stateIds() {
    return [reportStateId(this.t), timeSyncStateId(this.t)];
  }
  /** @returns serial numbers of the packs seen in the reports */
  packs() {
    return [...this.packSns].sort();
  }
  /**
   * @param id state id
   * @returns true if the id is one of the virtual states of this device
   */
  owns(id) {
    return id.startsWith(`${this.virtualBase}.`);
  }
  /**
   * Reads new reports and time requests from the cache. Called every cycle.
   *
   * @param now time [ms]
   */
  sync(now) {
    const c = this.io.cache;
    const repId = reportStateId(this.t);
    const queued = c.drain(repId);
    const rep = c.get(repId);
    const reports = queued.length ? queued : rep && rep.ts > this.lastReportTs ? [rep] : [];
    for (const r of reports) {
      if (typeof r.val === "string") {
        this.lastReportTs = Math.max(this.lastReportTs, r.ts);
        this.onReport(r.val, now);
      }
    }
    const ts = c.get(timeSyncStateId(this.t));
    if (ts && ts.ts > this.lastTimeSyncTs) {
      const first = this.lastTimeSyncTs === 0 && now - ts.ts > 1e4;
      this.lastTimeSyncTs = ts.ts;
      if (!first) {
        this.answerTime(now);
      }
    }
    this.checkSilence(now);
  }
  /**
   * Slow refresh (every 2 min): all values every 15 min, the start sequence when needed.
   *
   * @param now time [ms]
   */
  refresh(now) {
    if (now - this.lastGetAll >= GET_ALL_MS) {
      this.getAll(now);
    }
  }
  /**
   * Translates a command of the driver (app MQTT set state) into a JSON command. Commands of one cycle are
   * sent together.
   *
   * @param id virtual set state
   * @param val value
   */
  write(id, val) {
    const d = this.t.deviceId;
    const b = this.virtualBase;
    let key = "";
    let v = NaN;
    if (id === `${b}.select.${d}.acMode.set`) {
      key = "acMode";
      v = String(val).toLowerCase().includes("input") ? 1 : String(val).toLowerCase().includes("output") ? 2 : NaN;
    } else if (id === `${b}.number.${d}.inputLimit.set`) {
      key = "inputLimit";
      v = roundCharge(Number(val), this.steps);
    } else if (id === `${b}.number.${d}.outputLimit.set`) {
      key = "outputLimit";
      v = roundDischarge(Number(val), this.steps);
    } else if (id === `${b}.switch.${d}.smartMode.set`) {
      key = "smartMode";
      v = String(val).toUpperCase() === "ON" ? 1 : 0;
    }
    if (!key || Number.isNaN(v)) {
      this.io.log.debug(`iotWrite_${this.name}`, `${this.name}: command ${id}=${String(val)} not translated`);
      return;
    }
    this.io.cache.setLocal(id, key === "acMode" ? String(val) : key === "smartMode" ? String(val) : v);
    if (!this.pending) {
      this.pending = {};
      queueMicrotask(() => this.flush());
    }
    this.pending[key] = v;
  }
  /**
   * @param cb called after every report with all properties seen so far
   */
  onProperties(cb) {
    this.listener = cb;
  }
  /** @returns all properties seen so far */
  properties() {
    return this.props;
  }
  /**
   * A single report may be partial; the full answer to getAll comes within the first minute.
   *
   * @param now time [ms]
   * @returns true/false once known, undefined while the first minute after the first report runs
   */
  hasSmartMode(now) {
    if (this.props.has("smartMode")) {
      return true;
    }
    return this.firstReportSeen && now - this.firstReportTs >= SMART_DECISION_MS ? false : void 0;
  }
  /**
   * Sends values chosen by the user (devices.<name>.control). Charge and discharge power are rounded like the
   * commands of the control, so the device gets values it accepts.
   *
   * @param p raw device values
   */
  writeProperties(p) {
    const out = { ...p };
    if (out.inputLimit !== void 0) {
      out.inputLimit = roundCharge(out.inputLimit, this.steps);
    }
    if (out.outputLimit !== void 0) {
      out.outputLimit = roundDischarge(out.outputLimit, this.steps);
    }
    this.send("properties/write", { properties: out });
  }
  /**
   * Sets charge or discharge power by hand: negative = charge, positive = discharge, 0 = stop.
   *
   * @param w power [W]
   */
  manualPower(w) {
    if (w < 0) {
      this.writeProperties({ acMode: 1, outputLimit: 0, inputLimit: -w });
    } else if (w > 0) {
      this.writeProperties({ acMode: 2, inputLimit: 0, outputLimit: w });
    } else {
      this.writeProperties({ inputLimit: 0, outputLimit: 0 });
    }
  }
  /** @returns true once after the first report (the driver then reads the maximum power of the device) */
  takeFirstReport() {
    const r = this.firstReportPending;
    this.firstReportPending = false;
    return r;
  }
  /** @returns true once the device has reported */
  hasReported() {
    return this.firstReportSeen;
  }
  /** Stops the timers (adapter stop). */
  dispose() {
    this.handles.forEach((h) => this.timers.stop(h));
    this.handles.clear();
  }
  /** Sends the commands collected in this cycle as one JSON. */
  flush() {
    const p = this.pending;
    this.pending = null;
    if (p && Object.keys(p).length) {
      this.send("properties/write", { properties: p });
    }
  }
  /** @returns the MQTT command that sets the device to 0 W (for an external watchdog) */
  failsafeCommand() {
    return {
      topic: `iot/${this.t.productKey}/${this.t.deviceId}/properties/write`,
      payload: JSON.stringify({ properties: { outputLimit: 0, inputLimit: 0 } })
    };
  }
  /**
   * @param path topic below iot/<productKey>/<deviceId>/
   * @param body JSON body
   */
  send(path, body) {
    const topic = `iot/${this.t.productKey}/${this.t.deviceId}/${path}`;
    const text = JSON.stringify(body);
    this.io.log.debug(`iotTx_${this.name}_${path}`, `${this.name}: -> ${topic} ${text}`);
    this.publish(this.t.instance, topic, text);
  }
  /**
   * @param now time [ms]
   */
  getAll(now) {
    this.lastGetAll = now;
    this.send("properties/read", { properties: ["getAll"] });
  }
  /**
   * Answers a time request: the device has no clock of its own and would drift or start at 1970 without the
   * cloud (maxclaudi).
   *
   * @param now time [ms]
   */
  answerTime(now) {
    this.send("time-sync/reply", {
      zoneOffset: zoneOffset(new Date(now)),
      messageId: 10,
      timestamp: Math.floor(now / 1e3)
    });
  }
  /**
   * Starts the regular reports of the device. After connecting it does not report every 5 s by itself; a write
   * with timestamp, messageId and deviceId starts the timer. maxclaudi's sequence uses outputLimit 200 for that and
   * sets it back right away (at most 2 s later) so nothing is fed in unintentionally; here the second step sets
   * the current command again (0 W if none) and smartMode on.
   *
   * @param now time [ms]
   */
  start(now) {
    this.started = true;
    if (this.firstStartTs === 0) {
      this.firstStartTs = now;
    }
    const inverter = num(this.props.get("inverseMaxPower"));
    const max = inverter > 0 ? inverter : this.maxDischargeW > 0 ? this.maxDischargeW : NaN;
    const properties = { gridStandard: this.gridStandard, outputLimit: 200 };
    if (!Number.isNaN(max)) {
      properties.inverseMaxPower = max;
    }
    this.send("properties/write", {
      timestamp: Math.floor(now / 1e3),
      messageId: 10,
      deviceId: this.t.deviceId,
      properties
    });
    this.startPending = true;
    const timer = this.timers.start(() => {
      this.handles.delete(timer);
      this.startPending = false;
      const current = this.io.cache.num(`${this.virtualBase}.number.${this.t.deviceId}.outputLimit.set`, 0);
      this.send("properties/write", {
        // A device known to have no smartMode does not get it.
        properties: {
          outputLimit: roundDischarge(current, this.steps),
          ...this.hasSmartMode(Date.now()) === false ? {} : { smartMode: 1 }
        }
      });
    }, START_STEP_MS);
    this.handles.add(timer);
    this.io.log.info(`${this.name}: start sequence sent (regular reports every 5 s).`);
  }
  /**
   * Notes the time of the last report and handles a silent device.
   *
   * @param now time [ms]
   */
  checkSilence(now) {
    this.checkAnswer(now);
    const avail = `${this.virtualBase}.${this.t.deviceId}.availability`;
    const quietFor = this.lastReportTs === 0 ? Infinity : now - this.lastReportTs;
    if (quietFor > QUIET_MS && now - this.lastGetAll >= SILENT_RETRY_MS) {
      this.getAll(now);
    }
    if (quietFor > SILENT_MS) {
      if (this.io.cache.text(avail) !== "offline") {
        this.io.cache.update(avail, { val: "offline", ts: now, lc: now, ack: true, from: "", q: 0 });
      }
      this.started = false;
      if (this.lastReportTs > 0 && !this.silentReported) {
        this.silentReported = true;
        this.io.log.warn(
          `iotSilent_${this.name}`,
          `${this.name}: no report from the device for ${Math.round(SILENT_MS / 1e3)} s - is it connected to the broker and does the MQTT adapter subscribe /${this.t.productKey}/${this.t.deviceId}/#?`
        );
      }
    }
  }
  /**
   * Warns once if the device reports, but never answers the requests: its own reports only carry changed
   * values, while the answer to "getAll" carries acMode and the limits. Seen with a device behind an external
   * broker (MQTT adapter as client) - the requests did not arrive in a form the device took.
   *
   * @param now time [ms]
   */
  checkAnswer(now) {
    const answered = this.props.has("outputLimit") || this.props.has("acMode") || this.props.has("inputLimit");
    if (answered || this.noAnswerReported || this.firstStartTs === 0 || this.lastReportTs === 0) {
      return;
    }
    if (now - this.firstStartTs > NO_ANSWER_MS) {
      this.noAnswerReported = true;
      this.io.log.warn(
        `iotNoAnswer_${this.name}`,
        `${this.name}: the device sends reports, but does not answer the requests of the adapter (no acMode/outputLimit after getAll). Check with an MQTT tool that iot/${this.t.productKey}/${this.t.deviceId}/properties/read arrives as plain JSON {"properties":["getAll"]}; with the MQTT adapter as client, the option to send state objects must be off.`
      );
    }
  }
  /**
   * Takes a report into the virtual states.
   *
   * @param text JSON text of the report
   * @param now time [ms]
   */
  onReport(text, now) {
    var _a, _b, _c, _d, _e, _f;
    let r;
    try {
      r = JSON.parse(text);
    } catch {
      this.io.log.debug(`iotParse_${this.name}`, `${this.name}: report is no JSON`);
      return;
    }
    this.io.log.debug(
      `iotRx_${this.name}`,
      `${this.name}: <- report ${Object.entries((_a = r.properties) != null ? _a : {}).map(([k, v]) => `${k}=${String(v)}`).join(" ")}${((_b = r.packData) == null ? void 0 : _b.length) ? ` packs=${r.packData.length}` : ""}`
    );
    const c = this.io.cache;
    const d = this.t.deviceId;
    const b = this.virtualBase;
    const set = (id, val) => {
      const old = c.get(id);
      c.update(id, { val, ts: now, lc: old && old.val === val ? old.lc : now, ack: true, from: "", q: 0 });
    };
    if (this.silentReported) {
      this.silentReported = false;
      this.io.log.warn(`iotSilent_${this.name}`, "", `${this.name}: reports again.`);
    }
    set(`${b}.${d}.availability`, "online");
    const idOf = this.idOf;
    for (const [key, raw] of Object.entries((_c = r.properties) != null ? _c : {})) {
      this.props.set(key, raw);
      const v = translateProperty(key, raw);
      if (v !== void 0) {
        set((_d = idOf.get(key)) != null ? _d : `${b}.sensor.${d}.${key}`, v);
      }
    }
    for (const pack of (_e = r.packData) != null ? _e : []) {
      const sn = typeof pack.sn === "string" ? pack.sn : "";
      if (!/^[A-Za-z0-9_-]+$/.test(sn)) {
        continue;
      }
      this.packSns.add(sn);
      for (const [key, raw] of Object.entries(pack)) {
        const v = translatePackField(key, raw);
        if (v !== void 0) {
          set(`${b}.sensor.${sn}.${sn}_${key}`, v);
        }
      }
    }
    this.describe(now);
    (_f = this.listener) == null ? void 0 : _f.call(this, this.props);
    if (!this.firstReportSeen) {
      this.firstReportTs = now;
      this.firstReportSeen = true;
      this.firstReportPending = true;
    }
    if (!this.started && !this.startPending) {
      this.start(now);
    }
  }
  /**
   * Writes the virtual device description the driver reads for model, firmware and maximum power.
   *
   * @param now time [ms]
   */
  describe(now) {
    var _a;
    const d = this.t.deviceId;
    const ha = `${this.virtualBase.split(".").slice(0, 2).join(".")}.homeassistant.number.${d}`;
    const product = this.props.get("product");
    const firmware = (_a = this.props.get("masterSoftVersion")) != null ? _a : this.props.get("softVersion");
    const dev = {
      mdl: typeof product === "string" && product ? product : `Zendure ${this.t.productKey}`,
      sw_version: typeof firmware === "string" || typeof firmware === "number" ? String(firmware) : ""
    };
    const charge = num(this.props.get("chargeMaxLimit"));
    const discharge = num(this.props.get("inverseMaxPower"));
    const write = (id, max) => {
      const val = JSON.stringify(Number.isNaN(max) || max <= 0 ? { dev } : { max, dev });
      if (this.io.cache.text(id) !== val) {
        this.io.cache.update(id, { val, ts: now, lc: now, ack: true, from: "", q: 0 });
      }
    };
    write(`${ha}_inputLimit.config`, charge);
    write(`${ha}_outputLimit.config`, discharge);
  }
}
class ZendureIotDriver extends import_zendureMqtt.ZendureMqttDriver {
  bridge;
  /** Smallest step the device is sent (minimum or power step, whichever is larger) [W]. */
  coarsestW;
  steps;
  /**
   * @param cfg device configuration (mqttBase "<instance>.<productKey>", deviceId)
   * @param io state access and logging
   * @param params tuning
   * @param publish sends a message via the MQTT adapter
   * @param gridStandard grid standard (index of GRID_STANDARDS)
   * @param timers timers of the adapter
   * @param steps power steps
   */
  constructor(cfg, io, params, publish, gridStandard, timers, steps = DEFAULT_STEPS) {
    const t = iotTopics(cfg.mqttBase, cfg.deviceId);
    if (!t) {
      throw new Error(`${cfg.name}: "${cfg.device}" is no device on an own broker`);
    }
    const holder = {};
    const routed = {
      cache: io.cache,
      log: io.log,
      write: (id, val) => {
        var _a;
        return ((_a = holder.bridge) == null ? void 0 : _a.owns(id)) ? holder.bridge.write(id, val) : io.write(id, val);
      }
    };
    const bridge = new ZendureIotBridge(t, io, publish, cfg.name, gridStandard, cfg.maxDischargeW, timers, steps);
    holder.bridge = bridge;
    super({ ...cfg, mqttBase: bridge.virtualBase }, routed, params);
    this.bridge = bridge;
    this.coarsestW = Math.max(steps.minW, steps.chargeStepW, steps.dischargeStepW);
    this.steps = steps;
  }
  /**
   * The bridge rounds every limit to the device's steps (and stores the rounded value as feedback); the driver
   * has to compare against the same rounding, otherwise e.g. 145 W -> 100 W is resent every cycle.
   *
   * @param w wanted limit [W], ≥ 0
   * @param charge true for inputLimit, false for outputLimit
   * @returns limit the device will hold [W]
   */
  quantize(w, charge) {
    return charge ? roundCharge(w, this.steps) : roundDischarge(w, this.steps);
  }
  /** Commands go out via the bridge as JSON, not via states of the MQTT adapter. */
  commandStateIds() {
    return [];
  }
  /** @inheritdoc */
  get minPowerW() {
    return this.coarsestW;
  }
  /** Powers go out in fixed steps here (see roundCharge/roundDischarge), a search of a few watts makes no sense. */
  get probesMinPower() {
    return false;
  }
  /** @inheritdoc */
  stateIds() {
    return this.bridge.stateIds();
  }
  /** @inheritdoc */
  failsafeCommands() {
    return [this.bridge.failsafeCommand()];
  }
  /** @inheritdoc */
  packStateIds() {
    return [];
  }
  /**
   * @param cb called after every report with all properties seen so far
   */
  onProperties(cb) {
    this.bridge.onProperties(cb);
  }
  /** @returns all properties seen so far */
  properties() {
    return this.bridge.properties();
  }
  /**
   * @param p raw device values chosen by the user
   */
  writeProperties(p) {
    this.bridge.writeProperties(p);
  }
  /**
   * @param w power by hand [W], negative = charge, positive = discharge
   */
  manualPower(w) {
    this.bridge.manualPower(w);
  }
  /** @returns serial numbers of the packs seen in the reports */
  reportedPacks() {
    return this.bridge.packs();
  }
  /** @inheritdoc */
  refresh() {
    this.bridge.refresh(Date.now());
    if (this.bridge.hasReported()) {
      super.refresh();
    }
  }
  /** @inheritdoc */
  checkFeedback() {
    this.sync();
    super.checkFeedback();
  }
  /** @inheritdoc */
  status() {
    this.sync();
    return super.status();
  }
  /** @inheritdoc */
  smartModeMissing() {
    return this.bridge.hasSmartMode(Date.now()) === false;
  }
  /** Takes new reports; after the first one the maximum power and smartMode are read. */
  sync() {
    this.bridge.sync(Date.now());
    this.updateFlashSaving();
    if (this.bridge.takeFirstReport()) {
      super.refresh();
    }
  }
  /** Stops the timers of the bridge. */
  dispose() {
    this.bridge.dispose();
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DEFAULT_STEPS,
  GRID_STANDARDS,
  ZendureIotBridge,
  ZendureIotDriver,
  iotTopics,
  reportStateId,
  roundCharge,
  roundDischarge,
  timeSyncStateId,
  translatePackField,
  translateProperty,
  zoneOffset
});
//# sourceMappingURL=zendureIot.js.map
