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
var modeSelector_exports = {};
__export(modeSelector_exports, {
  normalizeAction: () => normalizeAction,
  selectTarget: () => selectTarget
});
module.exports = __toCommonJS(modeSelector_exports);
var import_types = require("./types");
function normalizeAction(raw) {
  return raw.trim().toLowerCase() === "holddischarge" ? import_types.BatteryMode.HOLD : raw.trim().toLowerCase();
}
function selectTarget(input) {
  var _a;
  const free = {
    source: import_types.TargetSource.FALLBACK,
    mode: import_types.BatteryMode.NORMAL,
    minChargeW: 0,
    maxChargeW: input.maxChargeTotalW,
    minDischargeW: 0,
    maxDischargeW: input.maxDischargeTotalW,
    info: ""
  };
  const manual = {
    ...free,
    source: import_types.TargetSource.MANUAL,
    info: "Optimizer switched off: zero feed-in at the grid connection"
  };
  if (!input.evccPresent) {
    return {
      target: input.followOptimizer ? { ...free, info: "No evcc found: zero feed-in at the grid connection" } : manual,
      unknownAction: ""
    };
  }
  if (input.evccSilent) {
    return {
      target: input.followOptimizer ? { ...free, info: `Zero feed-in: ${input.evccSilent}` } : manual,
      unknownAction: ""
    };
  }
  const suggestion = typeof input.suggestion === "string" ? null : input.suggestion;
  const modeNumber = Math.round(input.evccModeNumber);
  const evccMode = (_a = import_types.BATTERY_MODE_BY_NUMBER[modeNumber]) != null ? _a : import_types.BatteryMode.NORMAL;
  if (evccMode !== import_types.BatteryMode.NORMAL && (!input.evccAutomatic || input.followOptimizer)) {
    const target2 = targetForMode(
      evccMode,
      suggestion,
      input.evccAutomatic ? import_types.TargetSource.OPTIMIZER : import_types.TargetSource.EVCC,
      input
    );
    target2.info = `${input.evccAutomatic ? "evcc automatic" : "evcc"}: ${target2.info} (evcc mode ${modeNumber})`;
    return { target: target2, unknownAction: "" };
  }
  if (!input.followOptimizer) {
    return { target: manual, unknownAction: "" };
  }
  if (!suggestion) {
    return {
      target: {
        ...free,
        info: `Zero feed-in: ${typeof input.suggestion === "string" ? input.suggestion : "no suggestion"} (evcc optimizer off?)`
      },
      unknownAction: ""
    };
  }
  const mode = Object.values(import_types.BatteryMode).includes(suggestion.action) ? suggestion.action : null;
  if (mode === null) {
    return {
      target: { ...free, info: `Zero feed-in: unknown suggestion "${suggestion.action}"` },
      unknownAction: `Unknown evcc suggestion "${suggestion.action}" - falling back to zero feed-in.`
    };
  }
  const target = targetForMode(mode, suggestion, import_types.TargetSource.OPTIMIZER, input);
  target.info = `Plan: ${target.info}`;
  return { target, unknownAction: "" };
}
function targetForMode(mode, s, source, input) {
  var _a, _b, _c, _d;
  const t = {
    source,
    mode,
    minChargeW: 0,
    maxChargeW: input.maxChargeTotalW,
    minDischargeW: 0,
    maxDischargeW: input.maxDischargeTotalW,
    info: ""
  };
  const plan = s ? `(plan: charge ${Math.round(s.chargeW)} W, discharge ${Math.round(s.dischargeW)} W)` : "";
  switch (mode) {
    case import_types.BatteryMode.CHARGE: {
      const planned = s && s.action === import_types.BatteryMode.CHARGE && s.chargeW > input.planThresholdW ? s.chargeW : input.evccAutomatic ? (_b = (_a = input.recentPlanW) == null ? void 0 : _a.charge) != null ? _b : 0 : 0;
      const w = planned > input.planThresholdW ? Math.min(input.maxChargeTotalW, Math.round(planned)) : input.maxChargeTotalW;
      t.minChargeW = w;
      t.maxChargeW = w;
      t.maxDischargeW = 0;
      t.info = `Grid charging ${w} W`;
      break;
    }
    case import_types.BatteryMode.DISCHARGE: {
      const planned = s && s.action === import_types.BatteryMode.DISCHARGE && s.dischargeW > input.planThresholdW ? s.dischargeW : input.evccAutomatic ? (_d = (_c = input.recentPlanW) == null ? void 0 : _c.discharge) != null ? _d : 0 : 0;
      const w = planned > input.planThresholdW ? Math.min(input.maxDischargeTotalW, Math.round(planned)) : input.maxDischargeTotalW;
      t.minDischargeW = w;
      t.maxChargeW = 0;
      t.info = `Grid discharging at least ${w} W, charging blocked`;
      break;
    }
    case import_types.BatteryMode.HOLD:
      t.maxDischargeW = 0;
      t.info = `Hold - discharging blocked, surplus is charged ${plan}`.trim();
      break;
    case import_types.BatteryMode.HOLDCHARGE:
      t.maxChargeW = 0;
      t.info = `Charging blocked - home consumption is covered ${plan}`.trim();
      break;
    default: {
      const planFeedIn = s && s.gridW !== null && s.dischargeW <= input.planThresholdW ? Math.max(0, -s.gridW) : 0;
      if (s && planFeedIn > input.planThresholdW) {
        t.planFeedInW = planFeedIn;
        t.planChargeW = Math.min(input.maxChargeTotalW, s.chargeW);
        t.info = `Normal - plan following: charge ${Math.round(s.chargeW)} W, feed in ${Math.round(planFeedIn)} W, extra yield into the battery; discharging free`;
      } else {
        t.info = `Normal - charging and discharging free ${plan}`.trim();
      }
    }
  }
  return t;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  normalizeAction,
  selectTarget
});
//# sourceMappingURL=modeSelector.js.map
