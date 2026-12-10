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
var objectNames_exports = {};
__export(objectNames_exports, {
  chooseDeviceIdName: () => chooseDeviceIdName,
  deviceIdName: () => deviceIdName,
  legacyDeviceIdName: () => legacyDeviceIdName
});
module.exports = __toCommonJS(objectNames_exports);
const UMLAUTS = { \u00E4: "ae", \u00F6: "oe", \u00FC: "ue", \u00C4: "Ae", \u00D6: "Oe", \u00DC: "Ue", \u00DF: "ss" };
function deviceIdName(raw) {
  return String(raw != null ? raw : "").trim().replace(/[äöüÄÖÜß]/g, (c) => UMLAUTS[c]).normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "") || "battery";
}
function legacyDeviceIdName(raw, forbidden) {
  return String(raw != null ? raw : "").trim().replace(forbidden, "_").replace(/[\s.]+/g, "_") || "battery";
}
function chooseDeviceIdName(raw, forbidden, keep, used) {
  const legacy = legacyDeviceIdName(raw, forbidden);
  const base = keep.has(legacy) ? legacy : deviceIdName(raw);
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) {
    name = `${base}_${n}`;
  }
  used.add(name.toLowerCase());
  return name;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  chooseDeviceIdName,
  deviceIdName,
  legacyDeviceIdName
});
//# sourceMappingURL=objectNames.js.map
