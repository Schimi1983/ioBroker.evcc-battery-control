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
var directionTest_exports = {};
__export(directionTest_exports, {
  TEST_DURATION_MS: () => TEST_DURATION_MS,
  TEST_POWER_W: () => TEST_POWER_W,
  TEST_REACTION_W: () => TEST_REACTION_W,
  TEST_REPEAT_MS: () => TEST_REPEAT_MS,
  TEST_WRITE_GAP_MS: () => TEST_WRITE_GAP_MS,
  controlBlocksTest: () => controlBlocksTest,
  judgeTest: () => judgeTest,
  missingSetpoint: () => missingSetpoint,
  setpointToDevice: () => import_setpoint2.setpointToDevice,
  stopWrites: () => stopWrites,
  testPowerW: () => testPowerW,
  testWrites: () => testWrites
});
module.exports = __toCommonJS(directionTest_exports);
var import_setpoint = require("./setpoint");
var import_setpoint2 = require("./setpoint");
function opt(id, value) {
  return id && value !== void 0 && Number.isFinite(value) ? [[id, value]] : [];
}
const TEST_POWER_W = 100;
const TEST_DURATION_MS = 3e4;
const TEST_REPEAT_MS = 1e4;
const TEST_WRITE_GAP_MS = 200;
const TEST_REACTION_W = 30;
function controlBlocksTest(phase, enabled) {
  return phase !== "idle" && enabled;
}
function testPowerW(cfg, direction) {
  var _a;
  const id = cfg.setpointMode === "signed" ? cfg.setpointId : direction === "charge" ? cfg.chargeId : cfg.dischargeId;
  const limits = (_a = cfg.limits) == null ? void 0 : _a[id];
  const min = (limits == null ? void 0 : limits.min) ? (0, import_setpoint.fromDevice)(cfg, limits.min) : 0;
  const raw = (0, import_setpoint.toDevice)(cfg, Math.max(TEST_POWER_W, min));
  const rounded = (0, import_setpoint.roundToStep)(raw, limits);
  return rounded === raw || rounded === 0 ? Math.max(TEST_POWER_W, min) : (0, import_setpoint.fromDevice)(cfg, rounded);
}
function testWrites(cfg, direction) {
  const power = testPowerW(cfg, direction);
  const w = direction === "charge" ? power : -power;
  const takeOver = opt(cfg.enableId, cfg.enableOn);
  const mode = opt(cfg.modeId, direction === "charge" ? cfg.modeCharge : cfg.modeDischarge);
  if (cfg.setpointMode === "signed") {
    return [...takeOver, ...mode, [cfg.setpointId, (0, import_setpoint.toDevice)(cfg, cfg.setpointInvert ? -w : w)]];
  }
  const p = (0, import_setpoint.toDevice)(cfg, power);
  return direction === "charge" ? [...takeOver, [cfg.dischargeId, 0], ...mode, [cfg.chargeId, p]] : [...takeOver, [cfg.chargeId, 0], ...mode, [cfg.dischargeId, p]];
}
function stopWrites(cfg) {
  const zero = cfg.setpointMode === "signed" ? [[cfg.setpointId, 0]] : [
    [cfg.chargeId, 0],
    [cfg.dischargeId, 0]
  ];
  return [...zero, ...opt(cfg.modeId, cfg.modeStop), ...opt(cfg.enableId, cfg.enableOff)];
}
function missingSetpoint(cfg) {
  if (cfg.setpointMode === "signed") {
    return cfg.setpointId ? void 0 : "result_testNoSetpoint";
  }
  return cfg.chargeId && cfg.dischargeId ? void 0 : "result_testNoSetpoint";
}
function judgeTest(direction, before, samples, powerInvert) {
  const base = Number.isFinite(before) ? before : 0;
  const values = samples.filter(Number.isFinite).map((v) => powerInvert ? -(v - base) : v - base);
  if (!values.length) {
    return "none";
  }
  const most = values.reduce((a, b) => Math.abs(b) > Math.abs(a) ? b : a, 0);
  if (Math.abs(most) < TEST_REACTION_W) {
    return "none";
  }
  const charged = most > 0;
  return charged === (direction === "charge") ? "ok" : "reversed";
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  TEST_DURATION_MS,
  TEST_POWER_W,
  TEST_REACTION_W,
  TEST_REPEAT_MS,
  TEST_WRITE_GAP_MS,
  controlBlocksTest,
  judgeTest,
  missingSetpoint,
  setpointToDevice,
  stopWrites,
  testPowerW,
  testWrites
});
//# sourceMappingURL=directionTest.js.map
