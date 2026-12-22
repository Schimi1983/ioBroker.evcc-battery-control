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
var config_exports = {};
__export(config_exports, {
  asBatteryType: () => asBatteryType,
  disabledBatteryNames: () => disabledBatteryNames,
  measuredPowerIds: () => measuredPowerIds,
  measuredPowerW: () => measuredPowerW,
  migrateBatteries: () => migrateBatteries,
  normPriority: () => normPriority,
  splitBatteries: () => splitBatteries,
  unusedDevices: () => unusedDevices
});
module.exports = __toCommonJS(config_exports);
var import_observed = require("./observed");
var import_presets = require("./presets");
function normPriority(p) {
  const n = Number(p);
  return n === 1 || n === 3 ? n : 2;
}
function asBatteryType(t) {
  return t === "zendure" || t === "observe" || import_presets.PRESETS.includes(t) ? t : "custom";
}
const BATTERY_DEFAULTS = {
  device: "",
  ip: "",
  priority: 2,
  socId: "",
  setpointMode: "signed",
  setpointId: "",
  setpointInvert: false,
  chargeId: "",
  dischargeId: "",
  powerId: "",
  powerInvert: false,
  maxChargeW: 0,
  maxDischargeW: 0,
  capacity: "",
  capacityUnit: "kWh",
  minSoc: 10,
  maxSoc: 100,
  setpointUnit: "W",
  setpointRefW: 0,
  rewriteSec: 0,
  advanced: false,
  safeSwitch: false
};
function migrateBatteries(zendure, generic) {
  const fromZendure = (zendure != null ? zendure : []).map((z) => {
    var _a, _b, _c, _d;
    return {
      ...BATTERY_DEFAULTS,
      type: "zendure",
      enabled: z.enabled !== false,
      name: z.name,
      device: (_a = z.device) != null ? _a : "",
      ip: (_b = z.ip) != null ? _b : "",
      priority: normPriority(z.priority),
      capacity: (_c = z.capacity) != null ? _c : "",
      capacityUnit: (_d = z.capacityUnit) != null ? _d : "kWh",
      maxChargeW: Number(z.maxChargeW) || 0,
      maxDischargeW: Number(z.maxDischargeW) || 0
    };
  });
  const fromGeneric = (generic != null ? generic : []).map((g) => {
    const { preset, presetDevice, ...rest } = g;
    const type = asBatteryType(preset);
    return {
      ...BATTERY_DEFAULTS,
      ...rest,
      enabled: g.enabled !== false,
      priority: normPriority(g.priority),
      type,
      device: type === "custom" ? "" : presetDevice != null ? presetDevice : "",
      ip: ""
    };
  });
  return [...fromZendure, ...fromGeneric];
}
function splitBatteries(list) {
  var _a, _b, _c, _d, _e, _f, _g, _h;
  const zendure = [];
  const generic = [];
  const observed = [];
  const num = (v, def) => v === "" || v === null || v === void 0 || !Number.isFinite(Number(v)) ? def : Number(v);
  for (const b of list != null ? list : []) {
    const type = asBatteryType(b.type);
    if (type === "observe") {
      observed.push({
        enabled: b.enabled !== false,
        name: b.name,
        socId: ((_a = b.socId) != null ? _a : "").trim(),
        powerMode: b.powerMode === "split" ? "split" : "signed",
        powerId: ((_b = b.powerId) != null ? _b : "").trim(),
        powerInvert: b.powerInvert === true,
        powerChargeId: ((_c = b.powerChargeId) != null ? _c : "").trim(),
        powerDischargeId: ((_d = b.powerDischargeId) != null ? _d : "").trim(),
        chargeFromSoc: num(b.chargeFromSoc, import_observed.OBSERVED_DEFAULTS.chargeFromSoc),
        dischargeAtSoc: num(b.dischargeAtSoc, import_observed.OBSERVED_DEFAULTS.dischargeAtSoc),
        hysteresis: Math.max(0, num(b.hysteresis, import_observed.OBSERVED_DEFAULTS.hysteresis)),
        staleSec: Math.max(0, num(b.staleSec, 0)),
        connectionId: ""
      });
    } else if (type === "zendure") {
      zendure.push({
        enabled: b.enabled !== false,
        name: b.name,
        device: ((_e = b.device) != null ? _e : "").trim(),
        mqttBase: "",
        deviceId: "",
        capacity: b.capacity,
        capacityUnit: b.capacityUnit,
        ip: ((_f = b.ip) != null ? _f : "").trim(),
        maxChargeW: Number(b.maxChargeW) || 0,
        maxDischargeW: Number(b.maxDischargeW) || 0,
        priority: normPriority(b.priority)
      });
    } else {
      const {
        device,
        ip: _ip,
        type: _type,
        powerMode: _powerMode,
        powerChargeId: _powerChargeId,
        powerDischargeId: _powerDischargeId,
        ...rest
      } = b;
      const split = type === "custom" && b.powerMode === "split" ? {
        powerMode: "split",
        powerChargeId: ((_g = b.powerChargeId) != null ? _g : "").trim(),
        powerDischargeId: ((_h = b.powerDischargeId) != null ? _h : "").trim()
      } : {};
      generic.push({
        ...rest,
        ...split,
        enabled: b.enabled !== false,
        preset: type === "custom" ? "" : type,
        presetDevice: type === "custom" ? "" : (device != null ? device : "").trim()
      });
    }
  }
  return { zendure, generic, observed };
}
function disabledBatteryNames(list) {
  const all = splitBatteries(list);
  return [...all.zendure, ...all.generic, ...all.observed].filter((b) => !b.enabled).map((b) => b.name);
}
function unusedDevices(existing, keep) {
  const k = new Set(keep);
  return [...existing].filter((n) => !k.has(n));
}
function measuredPowerIds(c) {
  if (c.powerMode === "split") {
    return c.powerChargeId && c.powerDischargeId ? [c.powerChargeId, c.powerDischargeId] : [];
  }
  return c.powerId ? [c.powerId] : [];
}
function measuredPowerW(c, read) {
  const ids = measuredPowerIds(c);
  if (!ids.length) {
    return NaN;
  }
  if (c.powerMode === "split") {
    return Math.abs(read(ids[0])) - Math.abs(read(ids[1]));
  }
  const v = read(ids[0]);
  return c.powerInvert ? -v : v;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  asBatteryType,
  disabledBatteryNames,
  measuredPowerIds,
  measuredPowerW,
  migrateBatteries,
  normPriority,
  splitBatteries,
  unusedDevices
});
//# sourceMappingURL=config.js.map
