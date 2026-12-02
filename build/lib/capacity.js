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
var capacity_exports = {};
__export(capacity_exports, {
  capacityProblem: () => capacityProblem,
  parseCapacityWh: () => parseCapacityWh
});
module.exports = __toCommonJS(capacity_exports);
function parseCapacityWh(value, unit) {
  let n;
  if (typeof value === "number") {
    n = value;
  } else if (typeof value === "string" && value.trim() !== "") {
    n = Number(value.trim().replace(/\s/g, "").replace(",", "."));
  } else {
    return NaN;
  }
  if (!Number.isFinite(n) || n <= 0) {
    return NaN;
  }
  return unit === "Wh" ? n : Math.round(n * 1e3);
}
function capacityProblem(wh) {
  if (!Number.isFinite(wh)) {
    return "no capacity entered";
  }
  if (wh < 100) {
    return `${wh} Wh is very small - is the unit right (kWh / Wh)?`;
  }
  if (wh > 1e5) {
    return `${Math.round(wh / 1e3)} kWh is very large - is the unit right (kWh / Wh)?`;
  }
  return "";
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  capacityProblem,
  parseCapacityWh
});
//# sourceMappingURL=capacity.js.map
