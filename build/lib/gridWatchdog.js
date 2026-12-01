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
var gridWatchdog_exports = {};
__export(gridWatchdog_exports, {
  GridWatchdog: () => GridWatchdog
});
module.exports = __toCommonJS(gridWatchdog_exports);
const OK = { key: "", msg: "" };
class GridWatchdog {
  /** @param params tuning */
  constructor(params) {
    this.params = params;
  }
  lastVal = NaN;
  lastChangeMs = 0;
  /** True once the sensor delivered a new value after the start. */
  changeSeen = false;
  actorAtLastChange = 0;
  divergingSinceMs = 0;
  invertedSinceMs = 0;
  lastKey = "";
  /**
   * Resets the standstill timer, e.g. at the start.
   *
   * @param now current time [ms]
   */
  reset(now) {
    this.lastChangeMs = now;
  }
  /**
   * @param gridW measured grid power (NaN = no valid value)
   * @param appliedW battery power commanded in the last cycle
   * @param refW second measurement of the grid power (NaN = not available or outdated)
   * @param now current time [ms]
   * @returns the finding
   */
  check(gridW, appliedW, refW, now) {
    const result = this.evaluate(gridW, appliedW, refW, now);
    this.lastKey = result.key;
    return result;
  }
  /**
   * See check().
   *
   * @param gridW grid power
   * @param appliedW battery power of the last cycle
   * @param refW second measurement
   * @param now current time [ms]
   * @returns the finding
   */
  evaluate(gridW, appliedW, refW, now) {
    if (Number.isNaN(gridW)) {
      return { key: "NO_VALUE", msg: "Grid sensor delivers no valid value" };
    }
    if (gridW !== this.lastVal) {
      this.changeSeen = !Number.isNaN(this.lastVal);
      this.lastVal = gridW;
      this.lastChangeMs = now;
      this.actorAtLastChange = appliedW;
    }
    const stillMs = now - this.lastChangeMs;
    const actorDelta = this.changeSeen ? Math.abs(appliedW - this.actorAtLastChange) : 0;
    const p = this.params;
    if (this.lastKey === "STANDSTILL" && stillMs > p.gridStaleMs) {
      return {
        key: "STANDSTILL",
        msg: `Grid sensor unchanged at ${gridW} W for ${Math.round(stillMs / 1e3)} s (waiting for a new value)`
      };
    }
    if (stillMs > p.gridStaleMs && actorDelta > p.gridStaleActorDeltaW) {
      return {
        key: "STANDSTILL",
        msg: `Grid sensor unchanged at ${gridW} W for ${Math.round(stillMs / 1e3)} s although the batteries changed by ${Math.round(actorDelta)} W`
      };
    }
    if (stillMs > p.gridDeadMs) {
      return {
        key: "STANDSTILL",
        msg: `Grid sensor delivered no new value for ${Math.round(stillMs / 6e4)} min (unchanged at ${gridW} W)`
      };
    }
    const opposite = !Number.isNaN(refW) && Math.abs(refW) >= p.gridSignMinW && Math.abs(gridW) >= p.gridSignMinW && Math.sign(refW) !== Math.sign(gridW) && Math.abs(refW + gridW) <= 0.3 * Math.max(Math.abs(refW), Math.abs(gridW));
    if (!opposite) {
      this.invertedSinceMs = 0;
    } else {
      if (this.invertedSinceMs === 0) {
        this.invertedSinceMs = now;
      }
      if (now - this.invertedSinceMs > p.gridSignPersistMs) {
        return {
          key: "INVERTED",
          msg: `Grid sensor shows the opposite sign of evcc (meter ${Math.round(gridW)} W, evcc ${Math.round(refW)} W) - if import and export are swapped, tick "Invert" next to the grid meter in the settings`
        };
      }
    }
    if (Number.isNaN(refW) || Math.abs(refW - gridW) <= p.gridRefMaxDiffW) {
      this.divergingSinceMs = 0;
      return OK;
    }
    if (this.divergingSinceMs === 0) {
      this.divergingSinceMs = now;
    }
    if (now - this.divergingSinceMs > p.gridFaultPersistMs) {
      return {
        key: "DIVERGENCE",
        msg: `Grid sensor differs from evcc for ${Math.round((now - this.divergingSinceMs) / 1e3)} s (meter ${Math.round(gridW)} W, evcc ${Math.round(refW)} W)`
      };
    }
    return OK;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  GridWatchdog
});
//# sourceMappingURL=gridWatchdog.js.map
