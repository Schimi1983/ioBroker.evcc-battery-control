"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var import_promises = require("node:timers/promises");
var utils = __toESM(require("@iobroker/adapter-core"));
var import_capacity = require("./lib/capacity");
var import_controlStates = require("./lib/controlStates");
var import_discovery = require("./lib/discovery");
var import_controller = require("./lib/controller");
var import_generic = require("./lib/drivers/generic");
var import_zendureMqtt = require("./lib/drivers/zendureMqtt");
var import_zendureControls = require("./lib/drivers/zendureControls");
var import_zendureIot = require("./lib/drivers/zendureIot");
var import_params = require("./lib/params");
var import_stateCache = require("./lib/stateCache");
const CONTROL_STATES = [
  {
    id: "control.enabled",
    name: { en: "Control active", de: "Regelung aktiv" },
    type: "boolean",
    role: "switch.enable",
    write: true,
    def: true
  },
  {
    id: "control.followOptimizer",
    name: {
      en: "Follow evcc optimizer suggestions (false = zero feed-in only)",
      de: "evcc-Optimizer folgen (false = nur Nulleinspeisung)"
    },
    type: "boolean",
    role: "switch.enable",
    write: true,
    def: true
  },
  {
    id: "control.switchThreshold",
    name: {
      en: "Minimum power per device for a switch between charging and discharging",
      de: "Mindestleistung je Ger\xE4t f\xFCr einen Wechsel zwischen Laden und Entladen"
    },
    type: "number",
    role: "level",
    write: true,
    unit: "W",
    def: 100,
    min: import_params.SWITCH_THRESHOLD_MIN_W,
    max: import_params.SWITCH_THRESHOLD_MAX_W
  },
  {
    id: "control.evccMode",
    name: { en: "Battery mode from evcc", de: "Akkumodus von evcc" },
    type: "number",
    role: "level",
    write: true,
    def: 1,
    min: 1,
    max: 5,
    states: { 1: "normal", 2: "holddischarge", 3: "charge", 4: "holdcharge", 5: "discharge" }
  }
];
const STATUS_STATES = [
  {
    id: "status.source",
    name: { en: "Source of the target", de: "Quelle der Vorgabe" },
    type: "string",
    role: "text"
  },
  { id: "status.mode", name: { en: "Active battery mode", de: "Aktiver Akkumodus" }, type: "string", role: "text" },
  { id: "status.info", name: { en: "Status", de: "Status" }, type: "string", role: "text" },
  {
    id: "status.grid",
    name: {
      en: "Grid power used by the control (+import/-export)",
      de: "Netzleistung, mit der geregelt wird (+Bezug/-Einspeisung)"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "status.power",
    name: { en: "Total battery power (+charge/-discharge)", de: "Akkuleistung gesamt (+Laden/-Entladen)" },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "status.chargeLimit",
    name: { en: "Current charge limit (total)", de: "Aktuelle Ladegrenze (Summe)" },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "status.dischargeLimit",
    name: { en: "Current discharge limit (total)", de: "Aktuelle Entladegrenze (Summe)" },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "status.ki",
    name: { en: "Integral factor (KI) in use", de: "Verwendeter Integralfaktor (KI)" },
    type: "number",
    role: "value"
  },
  {
    id: "status.tuning",
    name: { en: "Where the control tuning comes from", de: "Herkunft der Reglereinstellung" },
    type: "string",
    role: "text"
  },
  {
    id: "status.gridSensor",
    name: { en: "Plausibility of the grid sensor", de: "Plausibilit\xE4t des Netzz\xE4hlers" },
    type: "string",
    role: "text"
  }
];
const EVCC_STATES = [
  {
    id: "evcc.power",
    name: {
      en: "Battery power of all devices (+discharge/-charge)",
      de: "Akkuleistung aller Ger\xE4te (+Entladen/-Laden)"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "evcc.soc",
    name: { en: "State of charge (all devices)", de: "Ladestand (alle Ger\xE4te)" },
    type: "number",
    role: "value.battery",
    unit: "%"
  },
  {
    id: "evcc.capacity",
    name: { en: "Capacity", de: "Kapazit\xE4t" },
    type: "number",
    role: "value.energy",
    unit: "kWh"
  },
  {
    id: "evcc.maxChargePower",
    name: { en: "Maximum charge power", de: "H\xF6chste Ladeleistung" },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "evcc.maxDischargePower",
    name: { en: "Maximum discharge power", de: "H\xF6chste Entladeleistung" },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "evcc.minSoc",
    name: { en: "Discharge limit", de: "Entladegrenze" },
    type: "number",
    role: "value.battery",
    unit: "%"
  },
  {
    id: "evcc.maxSoc",
    name: { en: "Charge limit", de: "Ladegrenze" },
    type: "number",
    role: "value.battery",
    unit: "%"
  },
  {
    id: "evcc.pvPower",
    name: { en: "PV input of the devices", de: "PV-Eingang der Ger\xE4te" },
    type: "number",
    role: "value.power",
    unit: "W"
  }
];
function deviceStates(name) {
  const b = `devices.${name}`;
  const t = `${b}.test`;
  return [
    {
      id: `${t}.start`,
      name: { en: "Start self test", de: "Einmessen starten" },
      type: "boolean",
      role: "button.start",
      write: true
    },
    {
      id: `${t}.stop`,
      name: { en: "Stop self test", de: "Einmessen abbrechen" },
      type: "boolean",
      role: "button.stop",
      write: true
    },
    { id: `${t}.state`, name: { en: "Self test status", de: "Status Einmessen" }, type: "string", role: "text" },
    {
      id: `${t}.deadTime`,
      name: { en: "Dead time until the meter reacts", de: "Totzeit bis der Z\xE4hler reagiert" },
      type: "number",
      role: "value.interval",
      unit: "s"
    },
    {
      id: `${t}.responseTime`,
      name: { en: "Response time (63 %)", de: "Reaktionszeit (63 %)" },
      type: "number",
      role: "value.interval",
      unit: "s"
    },
    {
      id: `${t}.settleTime`,
      name: { en: "Time until 90 %", de: "Zeit bis 90 %" },
      type: "number",
      role: "value.interval",
      unit: "s"
    },
    {
      id: `${t}.gain`,
      name: { en: "Power seen at the meter / commanded", de: "Am Z\xE4hler gesehene / befohlene Leistung" },
      type: "number",
      role: "value",
      unit: "%"
    },
    {
      id: `${t}.stepPower`,
      name: { en: "Test step", de: "Pr\xFCfsprung" },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${t}.lastRun`,
      name: { en: "Last self test", de: "Letztes Einmessen" },
      type: "number",
      role: "value.time"
    },
    {
      id: `${b}.power`,
      name: { en: "Commanded power (+charge/-discharge)", de: "Gestellte Leistung (+Laden/-Entladen)" },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${b}.soc`,
      name: { en: "State of charge", de: "Ladestand" },
      type: "number",
      role: "value.battery",
      unit: "%"
    },
    { id: `${b}.status`, name: { en: "Status", de: "Zustand" }, type: "string", role: "text" },
    {
      id: `${b}.chargeLimit`,
      name: { en: "Charge power possible now", de: "Aktuell m\xF6gliche Ladeleistung" },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${b}.dischargeLimit`,
      name: { en: "Discharge power possible now", de: "Aktuell m\xF6gliche Entladeleistung" },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${b}.temperature`,
      name: { en: "Housing temperature", de: "Geh\xE4usetemperatur" },
      type: "number",
      role: "value.temperature",
      unit: "\xB0C"
    },
    {
      id: `${b}.capacity`,
      name: { en: "Capacity (from the settings)", de: "Kapazit\xE4t (aus den Einstellungen)" },
      type: "number",
      role: "value.energy",
      unit: "kWh"
    }
  ];
}
function zendureInfoStates(name) {
  const b = `devices.${name}`;
  return [
    { id: `${b}.model`, name: { en: "Model", de: "Modell" }, type: "string", role: "text" },
    { id: `${b}.firmware`, name: { en: "Firmware", de: "Firmware" }, type: "string", role: "info.firmware" },
    {
      id: `${b}.packState`,
      name: { en: "Battery state reported by the device", de: "Akkuzustand laut Ger\xE4t" },
      type: "string",
      role: "text"
    },
    {
      id: `${b}.remainingTime`,
      name: { en: "Remaining discharge time reported by the device", de: "Restlaufzeit laut Ger\xE4t" },
      type: "number",
      role: "value",
      unit: "min"
    },
    {
      id: `${b}.cellSpread`,
      name: {
        en: "Difference between highest and lowest cell voltage",
        de: "Unterschied h\xF6chste/niedrigste Zellspannung"
      },
      type: "number",
      role: "value.voltage",
      unit: "V"
    },
    {
      id: `${b}.packTempMin`,
      name: { en: "Coldest battery pack", de: "K\xE4ltestes Akkupack" },
      type: "number",
      role: "value.temperature",
      unit: "\xB0C"
    },
    {
      id: `${b}.packTempMax`,
      name: { en: "Warmest battery pack", de: "W\xE4rmstes Akkupack" },
      type: "number",
      role: "value.temperature",
      unit: "\xB0C"
    }
  ];
}
function packStates(name, sn) {
  const b = `devices.${name}.packs.${sn}`;
  return [
    {
      id: `${b}.soc`,
      name: { en: "State of charge", de: "Ladestand" },
      type: "number",
      role: "value.battery",
      unit: "%"
    },
    { id: `${b}.power`, name: { en: "Power", de: "Leistung" }, type: "number", role: "value.power", unit: "W" },
    { id: `${b}.state`, name: { en: "State", de: "Zustand" }, type: "string", role: "text" },
    {
      id: `${b}.temperature`,
      name: { en: "Highest temperature", de: "H\xF6chste Temperatur" },
      type: "number",
      role: "value.temperature",
      unit: "\xB0C"
    },
    {
      id: `${b}.minCellVoltage`,
      name: { en: "Lowest cell voltage", de: "Niedrigste Zellspannung" },
      type: "number",
      role: "value.voltage",
      unit: "V"
    },
    {
      id: `${b}.maxCellVoltage`,
      name: { en: "Highest cell voltage", de: "H\xF6chste Zellspannung" },
      type: "number",
      role: "value.voltage",
      unit: "V"
    },
    {
      id: `${b}.voltage`,
      name: { en: "Voltage", de: "Spannung" },
      type: "number",
      role: "value.voltage",
      unit: "V"
    },
    {
      id: `${b}.current`,
      name: { en: "Current (negative = discharging)", de: "Strom (negativ = Entladen)" },
      type: "number",
      role: "value.current",
      unit: "A"
    },
    { id: `${b}.firmware`, name: { en: "Firmware", de: "Firmware" }, type: "string", role: "info.firmware" }
  ];
}
const PACK_DISCOVERY_MS = 10 * 60 * 1e3;
class BatteryControl extends utils.Adapter {
  cache = new import_stateCache.StateCache();
  controller;
  cycleTimer;
  packTimer;
  zendureDrivers = [];
  ownValues = /* @__PURE__ */ new Map();
  pendingWrites = /* @__PURE__ */ new Set();
  /** Whether the object of a written foreign state exists (checked once per id). */
  foreignObjectKnown = /* @__PURE__ */ new Map();
  /** property objects of devices on an own broker that exist already */
  propertyObjects = /* @__PURE__ */ new Set();
  propertyChain = Promise.resolve();
  debugLast = /* @__PURE__ */ new Map();
  warnLast = /* @__PURE__ */ new Map();
  settings = {
    enabled: true,
    followOptimizer: true,
    switchThresholdW: 100,
    evccMode: 1
  };
  /** @param options adapter options */
  constructor(options = {}) {
    super({ ...options, name: "evcc-battery-control" });
    this.on("ready", this.onReady.bind(this));
    this.on("stateChange", this.onStateChange.bind(this));
    this.on("unload", this.onUnload.bind(this));
    this.on("message", this.onMessage.bind(this));
  }
  /** Checks the settings, creates drivers, objects and subscriptions and starts the cycle. */
  async onReady() {
    var _a, _b;
    await this.setState("info.connection", false, true);
    const cfg = this.config;
    const params = {
      ...import_params.DEFAULT_PARAMS,
      kp: cfg.kp > 0 ? cfg.kp : import_params.DEFAULT_PARAMS.kp,
      ki: cfg.ki >= 0 ? cfg.ki : import_params.DEFAULT_PARAMS.ki,
      deadbandW: cfg.deadbandW >= 0 ? cfg.deadbandW : import_params.DEFAULT_PARAMS.deadbandW,
      intervalMs: Math.min(10, Math.max(1, cfg.intervalSec || 2)) * 1e3
    };
    const zendure = ((_a = cfg.zendureDevices) != null ? _a : []).filter((d) => d.enabled).map((d) => {
      var _a2;
      return { ...d, ...(0, import_discovery.splitZendureDevice)((_a2 = d.device) != null ? _a2 : "") };
    });
    const generic = ((_b = cfg.genericDevices) != null ? _b : []).filter((d) => d.enabled);
    const problems = this.validate(zendure, generic);
    if (problems.length) {
      problems.forEach((p) => this.log.error(`Settings: ${p}`));
      this.log.error("Please complete the settings of the instance - the adapter does not control anything yet.");
      return;
    }
    const io = {
      cache: this.cache,
      log: this.createLog(),
      write: (id, val) => this.writeForeign(id, val)
    };
    const used = /* @__PURE__ */ new Set();
    const gridStandard = Math.min(9, Math.max(0, Math.round(Number(cfg.zendureGridStandard) || 0)));
    const step = (v, def) => {
      const n = Math.round(Number(v));
      return n >= 1 && n <= 500 ? n : def;
    };
    const steps = {
      chargeStepW: step(cfg.zendureChargeStepW, import_zendureIot.DEFAULT_STEPS.chargeStepW),
      dischargeStepW: step(cfg.zendureDischargeStepW, import_zendureIot.DEFAULT_STEPS.dischargeStepW),
      minW: step(cfg.zendureMinPowerW, import_zendureIot.DEFAULT_STEPS.minW)
    };
    this.zendureDrivers = [];
    for (const d of zendure) {
      const c = { ...d, name: this.uniqueName(d.name, used) };
      const t = (0, import_zendureIot.iotTopics)(d.mqttBase, d.deviceId);
      const local = t ? await this.getForeignObjectAsync((0, import_zendureIot.reportStateId)(t)) : null;
      this.zendureDrivers.push(
        local ? new import_zendureIot.ZendureIotDriver(
          c,
          io,
          params,
          (instance, topic, message) => this.sendTo(instance, "sendMessage2Client", { topic, message, retain: false }),
          gridStandard,
          {
            start: (cb, ms) => this.setTimeout(cb, ms),
            stop: (h) => this.clearTimeout(h)
          },
          steps
        ) : new import_zendureMqtt.ZendureMqttDriver(c, io, params)
      );
      if (local) {
        this.log.info(`${c.name}: connected via an own MQTT broker (experimental).`);
        if (!cfg.zendureOwnBroker) {
          this.log.warn(
            `${c.name}: expert mode "own MQTT broker" is off in the Zendure tab - country and power steps use the defaults. Please switch it on and check them.`
          );
        }
      }
    }
    const drivers = [
      ...this.zendureDrivers,
      ...generic.map((d) => new import_generic.GenericDriver({ ...d, name: this.uniqueName(d.name, used) }, io, params))
    ];
    for (const d of drivers) {
      const problem = (0, import_capacity.capacityProblem)(d.capacityWh);
      if (problem) {
        this.log.warn(`${d.name}: capacity - ${problem}. Please check the settings.`);
      }
    }
    await this.createObjects(
      drivers.map((d) => d.name),
      cfg.useEvcc
    );
    await this.loadSettings();
    this.controller = new import_controller.BatteryController(
      drivers,
      io,
      params,
      {
        gridStateId: cfg.gridStateId,
        gridInvert: cfg.gridInvert === true,
        evccBase: cfg.useEvcc ? (cfg.evccBase || "").trim().replace(/\.$/, "") : "",
        evccBatteryIndex: Number(cfg.evccBatteryIndex) > 0 ? Number(cfg.evccBatteryIndex) : 1,
        autoTune: cfg.autoTune !== false
      },
      this.settings,
      (id, val) => this.publish(id, val)
    );
    await this.trackForeignStates(this.controller.stateIds());
    this.subscribeStates("control.*");
    this.subscribeStates("devices.*.test.start");
    this.subscribeStates("devices.*.test.stop");
    await this.setupOwnBrokerControls();
    await this.loadSelfTestResults(drivers.map((d) => d.name));
    await this.discoverPacks();
    this.packTimer = this.setInterval(() => void this.discoverPacks(), PACK_DISCOVERY_MS);
    if (this.zendureDrivers.some((d) => d instanceof import_zendureIot.ZendureIotDriver)) {
      this.setTimeout(() => void this.discoverPacks(), 3e4);
    }
    this.log.info(
      `Starting with ${drivers.length} batter${drivers.length === 1 ? "y" : "ies"} (${drivers.map((d) => d.name).join(", ")}), cycle ${params.intervalMs / 1e3} s${cfg.useEvcc ? `, evcc at ${cfg.evccBase}` : ""}.`
    );
    this.controller.start();
    this.cycleTimer = this.setInterval(() => {
      var _a2;
      return (_a2 = this.controller) == null ? void 0 : _a2.cycle();
    }, params.intervalMs);
  }
  /**
   * Checks the settings.
   *
   * @param zendure enabled Zendure devices
   * @param generic enabled generic devices
   * @returns problems found, empty if everything is fine
   */
  validate(zendure, generic) {
    const p = [];
    if (!this.config.gridStateId) {
      p.push("no grid meter selected");
    }
    if (zendure.length + generic.length === 0) {
      p.push("no battery configured");
    }
    zendure.forEach((d, i) => {
      if (!d.mqttBase || !d.deviceId) {
        p.push(`Zendure device ${i + 1} (${d.name || "?"}): please choose the device`);
      }
    });
    const seen = /* @__PURE__ */ new Set();
    zendure.forEach((d, i) => {
      const key = `${d.mqttBase}.${d.deviceId}`;
      if (d.mqttBase && d.deviceId && seen.has(key)) {
        p.push(`Zendure device ${i + 1} (${d.name || "?"}): this device is chosen twice`);
      }
      seen.add(key);
    });
    generic.forEach((d, i) => {
      const label = `battery ${i + 1} (${d.name || "?"})`;
      if (!d.socId) {
        p.push(`${label}: state of charge state is required`);
      }
      if (d.setpointMode === "split" ? !d.chargeId || !d.dischargeId : !d.setpointId) {
        p.push(`${label}: setpoint state(s) required`);
      }
      if (!(d.maxChargeW > 0) && !(d.maxDischargeW > 0)) {
        p.push(`${label}: maximum charge or discharge power required`);
      }
      const active = (g) => g.setpointMode === "split" ? [g.chargeId, g.dischargeId] : [g.setpointId];
      if (active(d).some((id) => id && generic.some((o, j) => j < i && active(o).includes(id)))) {
        p.push(`${label}: its setpoint is already used by another battery`);
      }
    });
    if (this.config.useEvcc && !this.config.evccBase) {
      p.push("evcc is enabled, but its MQTT folder is missing");
    }
    return p;
  }
  /**
   * @param raw configured name
   * @param used names already given
   * @returns a name usable as object id, unique within this instance
   */
  uniqueName(raw, used) {
    const base = (raw || "battery").trim().replace(this.FORBIDDEN_CHARS, "_").replace(/[\s.]+/g, "_") || "battery";
    let name = base;
    for (let n = 2; used.has(name); n++) {
      name = `${base}_${n}`;
    }
    used.add(name);
    return name;
  }
  /**
   * Creates the own objects and removes those of devices that are no longer configured.
   *
   * @param names device names
   * @param useEvcc whether the evcc states are needed
   */
  async createObjects(names, useEvcc) {
    const channels = [
      ["control", { en: "Control", de: "Steuerung" }],
      ["status", { en: "Status", de: "Status" }],
      ["devices", { en: "Batteries", de: "Akkus" }]
    ];
    if (useEvcc) {
      channels.push([
        "evcc",
        { en: "Values for evcc (one virtual battery)", de: "Werte f\xFCr evcc (ein virtueller Akku)" }
      ]);
    }
    for (const [id, name] of channels) {
      await this.extendObject(id, {
        type: id === "devices" ? "folder" : "channel",
        common: { name },
        native: {}
      });
    }
    for (const name of names) {
      await this.extendObject(`devices.${name}`, { type: "device", common: { name }, native: {} });
      await this.extendObject(`devices.${name}.test`, {
        type: "channel",
        common: {
          // The stored results give the control tuning after a restart, so the name warns against deleting.
          name: {
            en: "Self test (results are needed by the control, do not delete)",
            de: "Einmessen (Ergebnisse werden f\xFCr die Regelung gebraucht, nicht l\xF6schen)"
          }
        },
        native: {}
      });
    }
    const all = [
      ...this.zendureDrivers.flatMap((d) => zendureInfoStates(d.name)),
      ...CONTROL_STATES,
      ...STATUS_STATES,
      ...useEvcc ? EVCC_STATES : [],
      ...names.flatMap(deviceStates)
    ];
    await this.createStates(all);
    const existing = await this.getObjectViewAsync("system", "channel", {
      startkey: `${this.namespace}.devices.`,
      endkey: `${this.namespace}.devices.\u9999`
    });
    for (const row of existing.rows) {
      const name = row.id.substring(`${this.namespace}.devices.`.length);
      if (!name.includes(".") && !names.includes(name)) {
        await this.delObjectAsync(`devices.${name}`, { recursive: true });
        this.log.info(`Removed the states of battery "${name}" (no longer in the settings).`);
      }
    }
    if (!useEvcc && await this.getObjectAsync("evcc")) {
      await this.delObjectAsync("evcc", { recursive: true });
    }
  }
  /**
   * Creates or updates own states.
   *
   * @param states definitions
   */
  async createStates(states) {
    for (const s of states) {
      const common = {
        name: s.name,
        type: s.type,
        role: s.role,
        // Buttons are write-only by convention.
        read: !s.role.startsWith("button"),
        write: !!s.write
      };
      if (s.unit) {
        common.unit = s.unit;
      }
      if (s.def !== void 0) {
        common.def = s.def;
      }
      if (s.min !== void 0) {
        common.min = s.min;
      }
      if (s.max !== void 0) {
        common.max = s.max;
      }
      if (s.states) {
        common.states = s.states;
      }
      await this.extendObject(s.id, { type: "state", common, native: {} });
    }
  }
  /**
   * Creates the control states of the devices on an own broker and fills properties and controls from their
   * reports.
   */
  async setupOwnBrokerControls() {
    const iot = this.zendureDrivers.filter((d) => d instanceof import_zendureIot.ZendureIotDriver);
    for (const d of iot) {
      const b = `devices.${d.name}`;
      await this.extendObject(`${b}.properties`, {
        type: "channel",
        common: { name: { en: "Values of the device", de: "Werte des Ger\xE4ts" } },
        native: {}
      });
      await this.extendObject(`${b}.control`, {
        type: "channel",
        common: { name: { en: "Device settings", de: "Ger\xE4te-Einstellungen" } },
        native: {}
      });
      for (const def of import_zendureControls.CONTROLS) {
        await this.extendObject(`${b}.control.${def.key}`, {
          type: "state",
          common: (0, import_zendureControls.controlCommon)(def),
          native: {}
        });
      }
      d.onProperties((props) => {
        this.propertyChain = this.propertyChain.then(() => this.updateProperties(d, props)).catch(
          (e) => this.log.debug(
            `${d.name}: properties not written: ${e instanceof Error ? e.message : String(e)}`
          )
        );
      });
    }
    if (iot.length) {
      this.subscribeStates("devices.*.control.*");
    }
  }
  /**
   * Writes the reported values of a device on an own broker into devices.<name>.properties and .control.
   *
   * @param d driver
   * @param props all properties seen so far
   */
  async updateProperties(d, props) {
    const b = `devices.${d.name}`;
    for (const [key, raw] of props) {
      const val = (0, import_zendureControls.displayValue)(key, raw);
      if (val === void 0) {
        continue;
      }
      const id = `${b}.properties.${key.replace(this.FORBIDDEN_CHARS, "_").replace(/\./g, "_")}`;
      if (!this.propertyObjects.has(id)) {
        await this.extendObject(id, { type: "state", common: (0, import_zendureControls.propertyCommon)(key, raw), native: {} });
        this.propertyObjects.add(id);
      }
      this.publish(id, val);
    }
    for (const def of import_zendureControls.CONTROLS) {
      const val = (0, import_zendureControls.controlValue)(def, props);
      if (val !== void 0) {
        this.publish(`${b}.control.${def.key}`, val);
      }
    }
  }
  /**
   * A user changed a device setting of a device on an own broker.
   *
   * @param id full state id
   * @param name device name
   * @param key control name
   * @param val written value
   */
  onControlWrite(id, name, key, val) {
    const d = this.zendureDrivers.find(
      (z) => z instanceof import_zendureIot.ZendureIotDriver && z.name === name
    );
    const def = import_zendureControls.CONTROLS.find((c) => c.key === key);
    if (!d || !def) {
      return;
    }
    const rel = id.substring(this.namespace.length + 1);
    this.ownValues.delete(rel);
    const reject = (why) => {
      this.log.warn(`${name}: ${key} not sent - ${why}.`);
      const current = (0, import_zendureControls.controlValue)(def, d.properties());
      if (current !== void 0) {
        this.publish(rel, current);
      }
    };
    if (def.locked && this.settings.enabled) {
      reject("only possible while the control is off (control.enabled = false)");
      return;
    }
    const v = (0, import_zendureControls.deviceValue)(def, val);
    if (typeof v === "string") {
      reject(v);
      return;
    }
    this.log.info(`${name}: ${key} set to ${String(val)} by hand.`);
    if (key === "setAutoInputOutputLimit") {
      d.manualPower(v);
    } else {
      d.writeProperties({ [key]: v });
    }
  }
  /**
   * Finds the battery packs of the Zendure devices in the MQTT discovery of the app, creates their states and
   * removes those of packs that are gone.
   */
  async discoverPacks() {
    for (const d of this.zendureDrivers) {
      try {
        const sns = d instanceof import_zendureIot.ZendureIotDriver ? d.reportedPacks() : (0, import_zendureMqtt.packsFromDiscovery)(await this.findForeignStates(d.packDiscoveryPattern), d.deviceId);
        if (sns.join(",") === d.packs.join(",")) {
          continue;
        }
        this.log.info(
          `${d.name}: ${sns.length} battery pack(s) found${sns.length ? ` (${sns.join(", ")})` : ""}.`
        );
        if (sns.length) {
          await this.extendObject(`devices.${d.name}.packs`, {
            type: "folder",
            common: { name: { en: "Battery packs", de: "Akkupacks" } },
            native: {}
          });
        }
        for (const sn of sns) {
          await this.extendObject(`devices.${d.name}.packs.${sn}`, {
            type: "channel",
            common: { name: sn },
            native: {}
          });
          await this.createStates(packStates(d.name, sn));
        }
        d.setPacks(sns);
        const base = `${this.namespace}.devices.${d.name}.packs.`;
        const existing = await this.getObjectViewAsync("system", "channel", {
          startkey: base,
          endkey: `${base}\u9999`
        });
        for (const row of existing.rows) {
          const sn = row.id.substring(base.length);
          if (!sn.includes(".") && !sns.includes(sn)) {
            await this.delObjectAsync(row.id, { recursive: true });
            this.ownValues.forEach((_, key) => key.includes(`.packs.${sn}.`) && this.ownValues.delete(key));
          }
        }
        await this.trackForeignStates(d.packStateIds());
      } catch (e) {
        this.log.debug(`Pack discovery of ${d.name} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  /**
   * Reads the stored self test results, so the tuning is known right after a restart.
   *
   * @param names device names
   */
  async loadSelfTestResults(names) {
    var _a;
    for (const name of names) {
      const b = `devices.${name}.test`;
      const num = async (id) => {
        var _a2;
        return Number((_a2 = await this.getStateAsync(`${b}.${id}`)) == null ? void 0 : _a2.val);
      };
      const responseTimeS = await num("responseTime");
      if (!(responseTimeS > 0)) {
        continue;
      }
      (_a = this.controller) == null ? void 0 : _a.setSelfTestResult(name, {
        deadTimeS: await num("deadTime"),
        responseTimeS,
        settleTimeS: await num("settleTime"),
        gainPct: await num("gain"),
        stepW: await num("stepPower")
      });
    }
  }
  /** Reads the control states into the runtime settings; missing values get their default. */
  async loadSettings() {
    var _a, _b;
    for (const s of CONTROL_STATES) {
      const st = await this.getStateAsync(s.id);
      if ((st == null ? void 0 : st.val) === null || (st == null ? void 0 : st.val) === void 0) {
        await this.setState(s.id, (_a = s.def) != null ? _a : null, true);
        this.applySetting(s.id, (_b = s.def) != null ? _b : null);
      } else {
        this.applySetting(s.id, st.val);
      }
    }
  }
  /**
   * @param id relative id, e.g. "control.enabled"
   * @returns the current runtime value of a control state, undefined if the id is unknown
   */
  settingValue(id) {
    switch (id) {
      case "control.enabled":
        return this.settings.enabled;
      case "control.followOptimizer":
        return this.settings.followOptimizer;
      case "control.switchThreshold":
        return this.settings.switchThresholdW;
      case "control.evccMode":
        return this.settings.evccMode;
      default:
        return void 0;
    }
  }
  /**
   * Applies a control state to the runtime settings.
   *
   * @param id relative id, e.g. "control.enabled"
   * @param val value
   * @returns the value as stored (after clamping), undefined if the id is unknown
   */
  applySetting(id, val) {
    switch (id) {
      case "control.enabled":
        this.settings.enabled = (0, import_controlStates.parseSwitch)(val);
        return this.settings.enabled;
      case "control.followOptimizer":
        this.settings.followOptimizer = (0, import_controlStates.parseSwitch)(val);
        return this.settings.followOptimizer;
      case "control.switchThreshold":
        this.settings.switchThresholdW = (0, import_controlStates.parseSwitchThreshold)(val);
        return this.settings.switchThresholdW;
      case "control.evccMode":
        this.settings.evccMode = (0, import_controlStates.parseEvccMode)(val);
        return this.settings.evccMode;
      default:
        return void 0;
    }
  }
  /**
   * Subscribes the foreign states and reads their current values into the cache.
   *
   * @param ids state ids
   */
  async trackForeignStates(ids) {
    const unique = [...new Set(ids.filter((id) => !!id))];
    for (const id of unique) {
      await this.subscribeForeignStatesAsync(id);
    }
    for (let i = 0; i < unique.length; i += 50) {
      const block = unique.slice(i, i + 50);
      const states = await this.getForeignStatesAsync(block);
      for (const id of block) {
        this.cache.update(id, states[id]);
      }
    }
  }
  /**
   * Writes a foreign state as command. The write is not awaited (the cycle must not block), but tracked so the
   * last 0 W commands are still sent when the adapter stops.
   *
   * @param id full state id
   * @param val value
   */
  writeForeign(id, val) {
    this.cache.setLocal(id, val);
    const p = this.writeOrPublish(id, val).catch(
      (e) => this.log.warn(`Could not write ${id}: ${e instanceof Error ? e.message : String(e)}`)
    ).finally(() => this.pendingWrites.delete(p));
    this.pendingWrites.add(p);
  }
  /**
   * Writes a foreign state, or publishes it directly if its object does not exist.
   *
   * The MQTT adapter as client only creates objects for topics it receives. The command topics of a Zendure
   * device (…/set) are never received, so their objects are missing and a written state would not be published
   * (seen at a broker that the device reports to directly). In that case the value goes out via the MQTT adapter's
   * sendMessage2Client, with the topic taken from the state id.
   *
   * @param id full state id
   * @param val value
   */
  async writeOrPublish(id, val) {
    let exists = this.foreignObjectKnown.get(id);
    if (exists === void 0) {
      exists = !!await this.getForeignObjectAsync(id);
      this.foreignObjectKnown.set(id, exists);
    }
    const m = exists ? null : /^(mqtt\.\d+)\.(.+)$/.exec(id);
    if (!(m == null ? void 0 : m[1]) || !m[2]) {
      await this.setForeignStateAsync(id, val, false);
      return;
    }
    this.sendTo(m[1], "sendMessage2Client", {
      topic: m[2].replace(/\./g, "/"),
      message: String(val),
      retain: false
    });
  }
  /**
   * Writes an own state only when the value changed (the cycle runs every 2 s).
   *
   * @param id relative id
   * @param val value
   */
  publish(id, val) {
    if (!this.config.useEvcc && id.startsWith("evcc.")) {
      return;
    }
    const key = String(val);
    if (this.ownValues.get(id) === key) {
      return;
    }
    this.ownValues.set(id, key);
    this.setState(id, val, true).catch((e) => {
      this.ownValues.delete(id);
      this.log.debug(`Could not write ${id}: ${e instanceof Error ? e.message : String(e)}`);
    });
  }
  /**
   * Reads foreign states by a pattern with wildcards anywhere. getForeignStates only honours a wildcard at the
   * end (a pattern like "mqtt.2.homeassistant.sensor.*_socLevel.config" returns nothing), so the states are
   * read by the part before the first wildcard and filtered here. "mqtt.*." is resolved to the existing MQTT
   * instances first, so not all MQTT states of the system are read at once.
   *
   * @param pattern pattern, * = any characters
   * @returns matching states
   */
  async findForeignStates(pattern) {
    const escaped = pattern.replace(/[.+?^$()|[\]\\{}]/g, "\\$&").replace(/\*/g, ".*");
    const re = new RegExp(`^${escaped}$`);
    let patterns = [pattern];
    const inst = /^([a-z0-9_-]+)\.\*\./.exec(pattern);
    if (inst) {
      const view = await this.getObjectViewAsync("system", "instance", {
        startkey: `system.adapter.${inst[1]}.`,
        endkey: `system.adapter.${inst[1]}.\u9999`
      });
      patterns = view.rows.map(
        (r) => `${r.id.substring("system.adapter.".length)}.${pattern.substring(inst[0].length)}`
      );
    }
    const result = {};
    for (const p of patterns) {
      const star = p.indexOf("*");
      const states = await this.getForeignStatesAsync(star < 0 ? p : `${p.substring(0, star)}*`);
      for (const [id, st] of Object.entries(states)) {
        if (st && re.test(id)) {
          result[id] = st;
        }
      }
    }
    return result;
  }
  /** @returns logging with deduplication for controller and drivers */
  createLog() {
    return {
      info: (msg) => this.log.info(msg),
      debug: (key, msg) => {
        if (this.log.level !== "debug" && this.log.level !== "silly") {
          return;
        }
        if (this.debugLast.get(key) === msg) {
          return;
        }
        this.debugLast.set(key, msg);
        this.log.debug(msg);
      },
      warn: (key, msg, resolved) => {
        const before = this.warnLast.get(key);
        if (before === msg) {
          return;
        }
        this.warnLast.set(key, msg);
        if (msg) {
          this.log.warn(msg);
        } else if (before !== void 0 && resolved) {
          this.log.info(resolved);
        }
      }
    };
  }
  /**
   * Answers the selection lists of the settings page.
   *
   * @param obj message from the settings page
   */
  async onMessage(obj) {
    if (!(obj == null ? void 0 : obj.command) || !obj.callback) {
      return;
    }
    let result = [];
    try {
      switch (obj.command) {
        case "getZendureDevices":
          result = [
            ...(0, import_discovery.zendureChoices)(await this.findForeignStates("mqtt.*.homeassistant.select.*_acMode.config")),
            ...(0, import_discovery.zendureIotChoices)(await this.findForeignStates("mqtt.*.*.*.properties.report"))
          ];
          break;
        case "getEvccBases":
          result = (0, import_discovery.evccChoices)(await this.findForeignStates("mqtt.*.site.grid.power"));
          break;
        case "getEvccBatteries": {
          const msg = obj.message;
          const base = typeof (msg == null ? void 0 : msg.base) === "string" ? msg.base.trim().replace(/\.$/, "") : "";
          if (base) {
            result = (0, import_discovery.evccBatteryChoices)(
              await this.getForeignStatesAsync(`${base}.site.battery.devices.*`),
              base
            );
          }
          break;
        }
        default:
          return;
      }
    } catch (e) {
      this.log.debug(`${obj.command} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.sendTo(obj.from, obj.command, result, obj.callback);
  }
  /**
   * Control states (commands) and cached foreign states.
   *
   * @param id full state id
   * @param state new state
   */
  onStateChange(id, state) {
    var _a, _b, _c, _d, _e, _f;
    const controlMatch = id.startsWith(`${this.namespace}.devices.`) ? /\.devices\.([^.]+)\.control\.([^.]+)$/.exec(id) : null;
    if (controlMatch) {
      if (state && !state.ack && controlMatch[1] && controlMatch[2]) {
        this.onControlWrite(id, controlMatch[1], controlMatch[2], state.val);
      }
      return;
    }
    const testMatch = id.startsWith(`${this.namespace}.devices.`) ? /\.devices\.([^.]+)\.test\.(start|stop)$/.exec(id) : null;
    if (testMatch) {
      if (!state || state.ack || !state.val) {
        return;
      }
      const [, name, action] = testMatch;
      this.setState(id.substring(this.namespace.length + 1), false, true).catch(() => void 0);
      if (name && action === "start") {
        (_a = this.controller) == null ? void 0 : _a.requestSelfTest(name);
      } else if (name) {
        (_b = this.controller) == null ? void 0 : _b.abortSelfTest(name);
      }
      return;
    }
    if (id.startsWith(`${this.namespace}.control.`)) {
      if (!state || (0, import_controlStates.isOwnConfirmation)(state, this.namespace)) {
        return;
      }
      const rel = id.substring(this.namespace.length + 1);
      const previous = this.settingValue(rel);
      const stored = this.applySetting(rel, state.val);
      if (stored === void 0) {
        return;
      }
      if (!state.ack || stored !== state.val) {
        this.setState(rel, stored, true).catch(() => void 0);
      }
      if (stored === previous) {
        return;
      }
      this.log.info(`${rel} set to ${String(stored)}.`);
      (_c = this.controller) == null ? void 0 : _c.statusChanged();
      if (rel !== "control.switchThreshold") {
        (_d = this.controller) == null ? void 0 : _d.cycle();
      }
      return;
    }
    const before = this.cache.text(id);
    this.cache.update(id, state);
    if (id === this.config.gridStateId && state) {
      (_e = this.controller) == null ? void 0 : _e.onGrid(Number(state.val), state.ts);
    }
    if (id === ((_f = this.controller) == null ? void 0 : _f.suggestionActionId) && this.cache.text(id) !== before) {
      this.controller.cycle();
    }
  }
  /**
   * Sets the batteries to 0 W before the adapter stops.
   *
   * @param callback must be called in any case
   */
  async onUnload(callback) {
    var _a;
    try {
      if (this.cycleTimer) {
        this.clearInterval(this.cycleTimer);
      }
      if (this.packTimer) {
        this.clearInterval(this.packTimer);
      }
      (_a = this.controller) == null ? void 0 : _a.shutdown();
      await (0, import_promises.setTimeout)(50);
      this.zendureDrivers.forEach((d) => d instanceof import_zendureIot.ZendureIotDriver && d.dispose());
      await Promise.race([Promise.allSettled([...this.pendingWrites]), (0, import_promises.setTimeout)(2e3)]);
      await this.setState("info.connection", false, true);
    } catch {
    } finally {
      callback();
    }
  }
}
if (require.main !== module) {
  module.exports = (options) => new BatteryControl(options);
} else {
  (() => new BatteryControl())();
}
//# sourceMappingURL=main.js.map
