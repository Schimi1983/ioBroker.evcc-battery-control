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
var params_exports = {};
__export(params_exports, {
  DEFAULT_PARAMS: () => DEFAULT_PARAMS,
  SWITCH_THRESHOLD_MAX_W: () => SWITCH_THRESHOLD_MAX_W,
  SWITCH_THRESHOLD_MIN_W: () => SWITCH_THRESHOLD_MIN_W
});
module.exports = __toCommonJS(params_exports);
const DEFAULT_PARAMS = {
  kp: 0.3,
  ki: 0.1,
  deadbandW: 15,
  intervalMs: 2e3,
  transitionShare: 0.7,
  transitionMaxMs: 12e3,
  modeCooldownMs: 3e4,
  switchZeroW: 40,
  switchMinMs: 6e3,
  // A device ramps down slowly from high charge power (about 25 s from 1900 W to 0 W); with 10 s the relay
  // switched twice under load in the field. This is only the fallback for a missing measurement.
  switchMaxMs: 45e3,
  switchWarnMs: 12e4,
  edgeReserveW: 300,
  // After an evcc restart the suggestion is empty for several minutes (measured: about 18 min).
  evccMaxAgeMs: 5 * 60 * 1e3,
  // Seen in the field: on plan updates evcc empties the suggestion for about 15 s (battery mode briefly
  // "normal"); without this the control fell back to zero feed-in and switched a relay for nothing.
  suggestionGraceMs: 60 * 1e3,
  surplusFilterS: 30,
  capStepW: 50,
  // The inverter efficiency is flat above about 30 % load, but every active device costs standby power and a
  // relay - so rather few devices working hard than many working lightly.
  stageOn: 0.8,
  stageOff: 0.5,
  socOrderHysteresis: 5,
  directionSocWindow: 10,
  deviceSilentMs: 10 * 60 * 1e3,
  feedbackMs: 30 * 1e3,
  writeThresholdW: 25,
  planThresholdW: 50,
  // Many meter adapters only publish on change; at night a well controlled value stays the same for minutes.
  // A standstill therefore only counts as a defect if the actor moved noticeably in that time (or after 15 min
  // without any value). The divergence to evcc's own measurement is coarse on purpose (1500 W / 300 s), because
  // evcc only updates every 10–15 s and ramps would otherwise cause false alarms.
  gridStaleMs: 6e4,
  gridStaleActorDeltaW: 100,
  gridDeadMs: 9e5,
  gridRefMaxDiffW: 1500,
  gridSignMinW: 300,
  gridSignPersistMs: 6e4,
  gridFaultPersistMs: 3e5,
  gridRefMaxAgeMs: 9e4
};
const SWITCH_THRESHOLD_MIN_W = 20;
const SWITCH_THRESHOLD_MAX_W = 1e3;
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  DEFAULT_PARAMS,
  SWITCH_THRESHOLD_MAX_W,
  SWITCH_THRESHOLD_MIN_W
});
//# sourceMappingURL=params.js.map
