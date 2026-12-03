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
var zendureControls_exports = {};
__export(zendureControls_exports, {
  CONTROLS: () => CONTROLS,
  PROPERTY_META: () => PROPERTY_META,
  READ_ONLY_CONTROLS: () => READ_ONLY_CONTROLS,
  controlCommon: () => controlCommon,
  controlValue: () => controlValue,
  deviceValue: () => deviceValue,
  displayValue: () => displayValue,
  propertyCommon: () => propertyCommon
});
module.exports = __toCommonJS(zendureControls_exports);
const POWER = { type: "number", role: "value.power", unit: "W" };
const PROPERTY_META = {
  electricLevel: { type: "number", role: "value.battery", unit: "%" },
  solarInputPower: POWER,
  packInputPower: POWER,
  outputPackPower: POWER,
  outputHomePower: POWER,
  gridInputPower: POWER,
  inputLimit: POWER,
  outputLimit: POWER,
  chargeMaxLimit: POWER,
  inverseMaxPower: POWER,
  // the device counts in 0.1 % (95 % = 950)
  minSoc: { type: "number", role: "value", unit: "%", factor: 0.1 },
  socSet: { type: "number", role: "value", unit: "%", factor: 0.1 },
  remainOutTime: { type: "number", role: "value", unit: "min" }
};
const AC_MODES = { 1: "charge", 2: "discharge" };
const CONTROLS = [
  {
    key: "acMode",
    desc: "AC mode: 1 = charge, 2 = discharge to the home grid",
    type: "number",
    role: "level",
    states: AC_MODES,
    min: 1,
    max: 2,
    locked: true
  },
  {
    key: "inputLimit",
    desc: "Charge power",
    type: "number",
    role: "level",
    unit: "W",
    min: 0,
    locked: true
  },
  {
    key: "outputLimit",
    desc: "Discharge power to the home grid",
    type: "number",
    role: "level",
    unit: "W",
    min: 0,
    locked: true
  },
  {
    key: "setAutoInputOutputLimit",
    desc: "Power: negative = charge, positive = discharge (sets acMode and the limit)",
    type: "number",
    role: "level",
    unit: "W",
    locked: true
  },
  {
    key: "chargeMaxLimit",
    desc: "Maximum charge power",
    type: "number",
    role: "level",
    unit: "W",
    min: 0,
    locked: false
  },
  {
    key: "inverseMaxPower",
    desc: "Maximum output power of the inverter",
    type: "number",
    role: "level",
    unit: "W",
    min: 200,
    locked: false
  },
  {
    key: "minSoc",
    desc: "Discharge limit",
    type: "number",
    role: "level.battery.min",
    unit: "%",
    factor: 0.1,
    min: 5,
    max: 95,
    locked: false
  },
  {
    key: "socSet",
    desc: "Charge limit",
    type: "number",
    role: "level.battery.max",
    unit: "%",
    factor: 0.1,
    min: 6,
    max: 100,
    locked: false
  },
  {
    key: "gridReverse",
    desc: "Reverse flow: 0 = disabled, 1 = allowed, 2 = forbidden",
    type: "number",
    role: "level",
    states: { 0: "disabled", 1: "allowed", 2: "forbidden" },
    min: 0,
    max: 2,
    locked: false
  },
  {
    key: "gridOffMode",
    desc: "Off-grid mode: 0 = normal, 1 = economic, 2 = off",
    type: "number",
    role: "level",
    states: { 0: "normal", 1: "economic", 2: "off" },
    min: 0,
    max: 2,
    locked: false
  },
  {
    key: "batCalTime",
    desc: "Start of the battery calibration in minutes after midnight (0-1439)",
    type: "number",
    role: "level",
    unit: "min",
    min: 0,
    max: 1439,
    locked: false
  },
  { key: "lampSwitch", desc: "Lamp", type: "boolean", role: "switch.light", locked: false },
  { key: "setFanmode", desc: "Fan", type: "boolean", role: "switch", locked: false },
  {
    key: "setFanspeed",
    desc: "Fan speed: 0 = auto, 1 = 1st gear, 2 = 2nd gear",
    type: "number",
    role: "level",
    states: { 0: "auto", 1: "1st gear", 2: "2nd gear" },
    min: 0,
    max: 2,
    locked: false
  }
];
const READ_ONLY_CONTROLS = ["smartMode", "gridStandard", "setLocalAPIEnable"];
function num(v) {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
}
function clean(v) {
  return Math.round(v * 1e3) / 1e3;
}
function displayValue(key, raw, meta = PROPERTY_META[key]) {
  if ((meta == null ? void 0 : meta.type) === "boolean") {
    const n = num(raw);
    return Number.isNaN(n) ? void 0 : n !== 0;
  }
  if ((meta == null ? void 0 : meta.factor) !== void 0) {
    const n = num(raw);
    return Number.isNaN(n) ? void 0 : clean(n * meta.factor);
  }
  if (typeof raw === "number" || typeof raw === "string" || typeof raw === "boolean") {
    return raw;
  }
  return raw === null ? null : void 0;
}
function deviceValue(def, val) {
  var _a, _b;
  let n;
  if (def.type === "boolean") {
    n = val === true || val === 1 || val === "1" || String(val).toLowerCase() === "true" ? 1 : 0;
    return n;
  }
  n = num(val);
  if (Number.isNaN(n)) {
    return `"${String(val)}" is no number`;
  }
  if (def.min !== void 0 && n < def.min || def.max !== void 0 && n > def.max) {
    return `${n} is outside ${(_a = def.min) != null ? _a : "\u2026"}-${(_b = def.max) != null ? _b : "\u2026"}`;
  }
  if (def.states && !(String(n) in def.states)) {
    return `${n} is no valid value (${Object.keys(def.states).join(", ")})`;
  }
  return def.factor !== void 0 ? Math.round(n / def.factor) : Math.round(n);
}
function propertyCommon(key, raw) {
  var _a, _b;
  const meta = PROPERTY_META[key];
  const common = {
    name: key,
    read: true,
    write: false,
    type: (_a = meta == null ? void 0 : meta.type) != null ? _a : typeof raw === "number" ? "number" : typeof raw === "boolean" ? "boolean" : "string",
    role: (_b = meta == null ? void 0 : meta.role) != null ? _b : typeof raw === "number" ? "value" : typeof raw === "boolean" ? "indicator" : "text"
  };
  if (meta == null ? void 0 : meta.unit) {
    common.unit = meta.unit;
  }
  return common;
}
function controlCommon(def) {
  const common = {
    name: def.locked ? `${def.desc} (only while the control is off)` : def.desc,
    read: true,
    write: true,
    type: def.type,
    role: def.role
  };
  if (def.unit) {
    common.unit = def.unit;
  }
  if (def.min !== void 0) {
    common.min = def.min;
  }
  if (def.max !== void 0) {
    common.max = def.max;
  }
  if (def.states) {
    common.states = def.states;
  }
  return common;
}
function controlValue(def, props) {
  if (def.key === "setAutoInputOutputLimit") {
    const mode = num(props.get("acMode"));
    const input = num(props.get("inputLimit"));
    const output = num(props.get("outputLimit"));
    if (mode === 1 && !Number.isNaN(input)) {
      return -input;
    }
    if (mode === 2 && !Number.isNaN(output)) {
      return output;
    }
    return void 0;
  }
  return props.has(def.key) ? displayValue(def.key, props.get(def.key), def) : void 0;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  CONTROLS,
  PROPERTY_META,
  READ_ONLY_CONTROLS,
  controlCommon,
  controlValue,
  deviceValue,
  displayValue,
  propertyCommon
});
//# sourceMappingURL=zendureControls.js.map
