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
var types_exports = {};
__export(types_exports, {
  BATTERY_MODE_BY_NUMBER: () => BATTERY_MODE_BY_NUMBER,
  BatteryMode: () => BatteryMode,
  TargetSource: () => TargetSource
});
module.exports = __toCommonJS(types_exports);
var BatteryMode = /* @__PURE__ */ ((BatteryMode2) => {
  BatteryMode2["NORMAL"] = "normal";
  BatteryMode2["HOLD"] = "hold";
  BatteryMode2["CHARGE"] = "charge";
  BatteryMode2["HOLDCHARGE"] = "holdcharge";
  BatteryMode2["DISCHARGE"] = "discharge";
  return BatteryMode2;
})(BatteryMode || {});
const BATTERY_MODE_BY_NUMBER = {
  1: "normal" /* NORMAL */,
  2: "hold" /* HOLD */,
  3: "charge" /* CHARGE */,
  4: "holdcharge" /* HOLDCHARGE */,
  5: "discharge" /* DISCHARGE */
};
var TargetSource = /* @__PURE__ */ ((TargetSource2) => {
  TargetSource2["EVCC"] = "evcc";
  TargetSource2["OPTIMIZER"] = "optimizer";
  TargetSource2["FALLBACK"] = "fallback";
  TargetSource2["MANUAL"] = "manual";
  return TargetSource2;
})(TargetSource || {});
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BATTERY_MODE_BY_NUMBER,
  BatteryMode,
  TargetSource
});
//# sourceMappingURL=types.js.map
