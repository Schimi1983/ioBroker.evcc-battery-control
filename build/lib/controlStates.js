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
var controlStates_exports = {};
__export(controlStates_exports, {
  isOwnConfirmation: () => isOwnConfirmation,
  parseEvccMode: () => parseEvccMode,
  parseSwitch: () => parseSwitch,
  parseSwitchThreshold: () => parseSwitchThreshold
});
module.exports = __toCommonJS(controlStates_exports);
var import_params = require("./params");
function isOwnConfirmation(state, namespace) {
  return state.ack && state.from === `system.adapter.${namespace}`;
}
function parseSwitch(val) {
  return val !== false && val !== 0 && val !== "false" && val !== "0" && val !== null;
}
function parseSwitchThreshold(val) {
  const n = val === null || val === "" ? NaN : Number(val);
  return Number.isFinite(n) ? Math.max(import_params.SWITCH_THRESHOLD_MIN_W, Math.min(import_params.SWITCH_THRESHOLD_MAX_W, n)) : 100;
}
const EVCC_MODE_BY_NAME = {
  normal: 1,
  hold: 2,
  holddischarge: 2,
  charge: 3,
  holdcharge: 4,
  discharge: 5
};
function parseEvccMode(val) {
  const text = typeof val === "string" ? val.trim().toLowerCase() : "";
  const n = text in EVCC_MODE_BY_NAME ? EVCC_MODE_BY_NAME[text] : Math.round(Number(val));
  return n >= 1 && n <= 5 ? n : 1;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  isOwnConfirmation,
  parseEvccMode,
  parseSwitch,
  parseSwitchThreshold
});
//# sourceMappingURL=controlStates.js.map
