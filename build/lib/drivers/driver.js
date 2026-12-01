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
var driver_exports = {};
__export(driver_exports, {
  toCelsius: () => toCelsius
});
module.exports = __toCommonJS(driver_exports);
function toCelsius(v) {
  if (Number.isNaN(v)) {
    return NaN;
  }
  return v > 1e3 ? (v - 2731) / 10 : v > 150 ? v - 273.15 : v;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  toCelsius
});
//# sourceMappingURL=driver.js.map
