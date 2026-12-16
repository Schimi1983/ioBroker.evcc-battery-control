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
var distributor_exports = {};
__export(distributor_exports, {
  Distributor: () => Distributor
});
module.exports = __toCommonJS(distributor_exports);
class Distributor {
  /** @param params tuning */
  constructor(params) {
    this.params = params;
  }
  active = 0;
  direction = 0;
  order = [];
  /**
   * @param totalW total power (+ charge / − discharge)
   * @param status status of the devices (same order as the devices)
   * @param priorities priority per device (1 = first, 2 = normal, 3 = last); missing or all equal = no priority
   * @returns power per device (+ charge / − discharge); failed, full or empty devices get 0
   */
  distribute(totalW, status, priorities) {
    if (priorities && status.length > 1 && new Set(priorities.slice(0, status.length)).size > 1) {
      return this.byPriority(totalW, status, priorities);
    }
    return this.balanced(totalW, status);
  }
  /**
   * Priority: the batteries of the first group take what they can, only the rest goes to the next group - e.g.
   * a home battery first, an additional one only when the first is full (charging) or empty (discharging), or
   * when the power exceeds what the first can do. Within a group proportional to what each can do.
   *
   * @param totalW total power (+ charge / − discharge)
   * @param status device status
   * @param priorities priority per device
   * @returns power per device
   */
  byPriority(totalW, status, priorities) {
    const target = new Array(status.length).fill(0);
    if (totalW === 0) {
      return target;
    }
    const charging = totalW > 0;
    const direction = charging ? 1 : -1;
    const possible = (i) => {
      const st = status[i];
      return st ? charging ? st.canChargeW : st.canDischargeW : 0;
    };
    let rest = Math.abs(totalW);
    for (const p of [...new Set(priorities)].sort((a, b) => a - b)) {
      const group = status.map((_, i) => i).filter((i) => priorities[i] === p && possible(i) > 0);
      const cap = group.reduce((sum, i) => sum + possible(i), 0);
      if (rest <= 0.5 || cap <= 0) {
        continue;
      }
      const take = Math.min(rest, cap);
      for (const i of group) {
        target[i] = take * possible(i) / cap;
      }
      rest -= take;
    }
    this.active = 0;
    return target.map((v) => Math.round(v * direction) || 0);
  }
  /**
   * SoC balancing with staging (no priorities).
   *
   * @param totalW total power (+ charge / − discharge)
   * @param status device status
   * @returns power per device
   */
  balanced(totalW, status) {
    const n = status.length;
    const target = new Array(n).fill(0);
    if (totalW === 0 || n === 0) {
      this.active = 0;
      return target;
    }
    const charging = totalW > 0;
    const direction = charging ? 1 : -1;
    const possible = (i) => {
      const s = status[i];
      return s ? charging ? s.canChargeW : s.canDischargeW : 0;
    };
    const wanted = charging ? "charge" : "discharge";
    const ordered = this.sortBySoc(status, charging).filter((i) => possible(i) > 0);
    const socOf = (i) => {
      var _a, _b;
      return i === void 0 ? 0 : (_b = (_a = status[i]) == null ? void 0 : _a.soc) != null ? _b : 0;
    };
    const best = socOf(ordered[0]);
    const preferred = ordered.filter(
      (i) => {
        var _a;
        return ((_a = status[i]) == null ? void 0 : _a.direction) === wanted && Math.abs(best - socOf(i)) <= this.params.directionSocWindow;
      }
    );
    const candidates = [...preferred, ...ordered.filter((i) => !preferred.includes(i))];
    if (!candidates.length) {
      this.active = 0;
      return target;
    }
    if (direction !== this.direction) {
      this.active = 0;
      this.direction = direction;
    }
    const amount = Math.abs(totalW);
    const sum = (m) => candidates.slice(0, m).reduce((s, i) => s + possible(i), 0);
    let k = Math.max(1, Math.min(this.active || 1, candidates.length));
    while (k < candidates.length && amount > sum(k) * this.params.stageOn) {
      k++;
    }
    while (k > 1 && amount < sum(k - 1) * this.params.stageOff) {
      k--;
    }
    this.active = k;
    let rest = amount;
    const cap = sum(k);
    for (const i of candidates.slice(0, k)) {
      const share = Math.min(possible(i), amount * possible(i) / cap);
      target[i] = share;
      rest -= share;
    }
    for (const i of candidates.slice(k)) {
      if (rest <= 0.5) {
        break;
      }
      const a = Math.min(possible(i), rest);
      target[i] = a;
      rest -= a;
    }
    return target.map((v) => Math.round(v * direction) || 0);
  }
  /**
   * Order of the devices for SoC balancing, with hysteresis against flapping.
   *
   * @param status device status
   * @param charging true = emptiest first, false = fullest first
   * @returns indices in priority order
   */
  sortBySoc(status, charging) {
    const idx = status.map((_, i) => i);
    const value = (i) => {
      var _a, _b;
      const soc = (_b = (_a = status[i]) == null ? void 0 : _a.soc) != null ? _b : 0;
      return charging ? -soc : soc;
    };
    const fresh = [...idx].sort((a, b) => value(b) - value(a) || a - b);
    if (this.order.length !== idx.length) {
      this.order = fresh;
      return fresh;
    }
    const old = this.order;
    const overtaken = old.some(
      (i, p) => old.slice(0, p).some((v) => value(i) - value(v) > this.params.socOrderHysteresis)
    );
    if (overtaken || !old.every((i) => i < idx.length)) {
      this.order = fresh;
    }
    return this.order;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  Distributor
});
//# sourceMappingURL=distributor.js.map
