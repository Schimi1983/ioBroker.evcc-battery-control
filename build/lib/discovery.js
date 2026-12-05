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
var discovery_exports = {};
__export(discovery_exports, {
  GRID_METER_MAX_AGE_MS: () => GRID_METER_MAX_AGE_MS,
  evccBatteryChoices: () => evccBatteryChoices,
  evccChoices: () => evccChoices,
  gridMeterCandidates: () => gridMeterCandidates,
  pickGridMeter: () => pickGridMeter,
  splitZendureDevice: () => splitZendureDevice,
  zendureChoices: () => zendureChoices,
  zendureIotChoices: () => zendureIotChoices
});
module.exports = __toCommonJS(discovery_exports);
function zendureChoices(configs) {
  var _a;
  const result = [];
  for (const [id, state] of Object.entries(configs)) {
    if (!state || typeof state.val !== "string") {
      continue;
    }
    try {
      const c = JSON.parse(state.val);
      const m = typeof c.stat_t === "string" ? /^(.+)\/select\/([^/]+)\/acMode$/.exec(c.stat_t) : null;
      if (!(m == null ? void 0 : m[1]) || !m[2]) {
        continue;
      }
      const instance = id.split(".").slice(0, 2).join(".");
      const value = `${instance}.${m[1].replace(/\//g, ".")}.${m[2]}`;
      const model = typeof ((_a = c.dev) == null ? void 0 : _a.mdl) === "string" ? c.dev.mdl : "Zendure";
      result.push({ label: `${model} \u2013 ${m[2]} (${instance})`, value });
    } catch {
    }
  }
  return result.sort((a, b) => a.label.localeCompare(b.label));
}
function zendureIotChoices(states) {
  const result = [];
  for (const id of Object.keys(states)) {
    const m = /^([^.]+\.\d+)\.([^.]+)\.([^.]+)\.properties\.report$/.exec(id);
    if (!m || m[2] === "iot") {
      continue;
    }
    result.push({ label: `Zendure ${m[2]} \u2013 ${m[3]} (own broker, ${m[1]})`, value: `${m[1]}.${m[2]}.${m[3]}` });
  }
  return result.sort((a, b) => a.label.localeCompare(b.label));
}
function splitZendureDevice(device) {
  const v = (device || "").trim().replace(/\.$/, "");
  const i = v.lastIndexOf(".");
  return i > 0 ? { mqttBase: v.substring(0, i), deviceId: v.substring(i + 1) } : { mqttBase: "", deviceId: "" };
}
function evccChoices(states) {
  return Object.keys(states).filter((id) => id.endsWith(".site.grid.power")).map((id) => id.substring(0, id.length - ".site.grid.power".length)).sort().map((base) => ({ label: base, value: base }));
}
function evccBatteryChoices(states, base) {
  const prefix = `${base}.site.battery.devices.`;
  const found = /* @__PURE__ */ new Map();
  for (const [id, state] of Object.entries(states)) {
    if (!id.startsWith(prefix)) {
      continue;
    }
    const [index, field] = id.substring(prefix.length).split(".");
    const n = Number(index);
    if (!Number.isInteger(n) || n < 1) {
      continue;
    }
    if (!found.has(n)) {
      found.set(n, "");
    }
    if (field === "title" && state && typeof state.val === "string" && state.val) {
      found.set(n, state.val);
    }
  }
  return [...found.entries()].sort((a, b) => a[0] - b[0]).map(([n, title]) => ({ label: title ? `${n} \u2013 ${title}` : String(n), value: String(n) }));
}
const GRID_METER_MAX_AGE_MS = 10 * 6e4;
function gridMeterCandidates(s, now) {
  var _a;
  const fresh = (state) => !!state && typeof state.val === "number" && Number.isFinite(state.val) && now - state.ts < GRID_METER_MAX_AGE_MS;
  const result = [];
  for (const [id, state] of Object.entries(s.pulse)) {
    if (/^tibberlink\.\d+\.LocalPulse\.\d+\.Power$/.test(id) && fresh(state)) {
      result.push({ id, kind: "pulse", label: `Tibber Pulse (${id})` });
    }
  }
  for (const [id, state] of Object.entries(s.smartmeter)) {
    if (/^smartmeter\.\d+\.1-0:16_7_0__255\.value$/.test(id) && fresh(state)) {
      result.push({ id, kind: "smartmeter", label: `Smartmeter (${id})` });
    }
  }
  for (const [id, state] of Object.entries(s.shelly)) {
    const m = /^(shelly\.\d+\.[^.]+)\.(?:Total\.InstantPower|EM\d+\.TotalActivePower)$/.exec(id);
    if (!(m == null ? void 0 : m[1]) || !fresh(state)) {
      continue;
    }
    const name = (_a = s.shellyNames[`${m[1]}.name`]) == null ? void 0 : _a.val;
    const label = typeof name === "string" && name.trim() ? `Shelly 3EM "${name.trim()}"` : "Shelly 3EM";
    result.push({ id, kind: "shelly", label: `${label} (${id})` });
  }
  for (const [id, state] of Object.entries(s.evcc)) {
    if (id.endsWith(".site.grid.power") && fresh(state)) {
      result.push({ id, kind: "evcc", label: `evcc (${id})` });
    }
  }
  const order = ["pulse", "smartmeter", "shelly", "evcc"];
  return result.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.id.localeCompare(b.id));
}
function pickGridMeter(meters) {
  const pulse = meters.filter((m) => m.kind === "pulse");
  if (pulse.length) {
    return pulse.length === 1 ? pulse[0] : void 0;
  }
  const direct = meters.filter((m) => m.kind === "smartmeter" || m.kind === "shelly");
  return direct.length === 1 ? direct[0] : void 0;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  GRID_METER_MAX_AGE_MS,
  evccBatteryChoices,
  evccChoices,
  gridMeterCandidates,
  pickGridMeter,
  splitZendureDevice,
  zendureChoices,
  zendureIotChoices
});
//# sourceMappingURL=discovery.js.map
