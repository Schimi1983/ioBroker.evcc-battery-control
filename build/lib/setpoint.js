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
var setpoint_exports = {};
__export(setpoint_exports, {
  fromDevice: () => fromDevice,
  roundToStep: () => roundToStep,
  setpointFromDevice: () => setpointFromDevice,
  setpointLimits: () => setpointLimits,
  setpointToDevice: () => setpointToDevice,
  toDevice: () => toDevice
});
module.exports = __toCommonJS(setpoint_exports);
function refPower(unit, refW) {
  return unit === "percent" && (refW != null ? refW : 0) > 0 ? Number(refW) : 0;
}
function validScale(scale) {
  const s = Number(scale);
  return s > 0 ? s : 1;
}
function setpointToDevice(w, unit, refW, scale) {
  const ref = refPower(unit, refW);
  const s = validScale(scale);
  if (s !== 1) {
    return Math.round((ref ? w / ref * 100 : w) / s);
  }
  return ref ? Math.round(w / ref * 1e3) / 10 : w;
}
function setpointFromDevice(v, unit, refW, scale) {
  const ref = refPower(unit, refW);
  const u = v * validScale(scale);
  return ref ? Math.round(u / 100 * ref) : u;
}
function toDevice(cfg, w) {
  return setpointToDevice(w, cfg.setpointUnit, cfg.setpointRefW, cfg.setpointScale);
}
function fromDevice(cfg, v) {
  return setpointFromDevice(v, cfg.setpointUnit, cfg.setpointRefW, cfg.setpointScale);
}
function setpointLimits(common) {
  const positive = (v) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : void 0;
  const max = positive(common == null ? void 0 : common.max);
  const min = positive(common == null ? void 0 : common.min);
  const step = positive(common == null ? void 0 : common.step);
  if (min !== void 0 && max !== void 0 && min >= max) {
    return step ? { step } : void 0;
  }
  return max || min || step ? { min, max, step } : void 0;
}
function roundToStep(v, limits) {
  if (!(limits == null ? void 0 : limits.step)) {
    return v;
  }
  const inv = 1 / limits.step;
  const r = Math.round(v * inv) / inv;
  return limits.max && Math.abs(r) > limits.max ? Math.sign(r) * Math.floor(limits.max * inv) / inv : r;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  fromDevice,
  roundToStep,
  setpointFromDevice,
  setpointLimits,
  setpointToDevice,
  toDevice
});
//# sourceMappingURL=setpoint.js.map
