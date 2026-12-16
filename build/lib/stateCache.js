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
var stateCache_exports = {};
__export(stateCache_exports, {
  StateCache: () => StateCache,
  asStateType: () => asStateType,
  mqttPublishTarget: () => mqttPublishTarget
});
module.exports = __toCommonJS(stateCache_exports);
const MAX_QUEUE = 50;
class StateCache {
  states = /* @__PURE__ */ new Map();
  /** States whose every update is kept until drained (see queue). */
  queues = /* @__PURE__ */ new Map();
  /**
   * Stores a state (from the initial read or a stateChange event).
   *
   * @param id full state id
   * @param state the state, null/undefined if it was deleted
   */
  update(id, state) {
    if (!state) {
      this.states.delete(id);
      return;
    }
    const entry = { val: state.val, ts: state.ts, lc: state.lc, ack: state.ack };
    this.states.set(id, entry);
    const q = this.queues.get(id);
    if (q) {
      q.push(entry);
      if (q.length > MAX_QUEUE) {
        q.shift();
      }
    }
  }
  /**
   * Keeps every update of a state, not only the latest. Needed where several values arrive in the same moment
   * on one state, e.g. a Zendure device answers "getAll" with several MQTT messages on the same topic in a few
   * milliseconds - the cycle (2-5 s) would see only the last one.
   *
   * @param id full state id
   */
  queue(id) {
    if (!this.queues.has(id)) {
      this.queues.set(id, []);
    }
  }
  /**
   * @param id full state id registered with queue()
   * @returns the updates since the last call, oldest first
   */
  drain(id) {
    const q = this.queues.get(id);
    if (!(q == null ? void 0 : q.length)) {
      return [];
    }
    this.queues.set(id, []);
    return q;
  }
  /**
   * Notes an own write right away. The stateChange event follows later; without this the next cycle (2 s) could
   * still see the old value and send the same command again.
   *
   * @param id full state id
   * @param val written value
   */
  setLocal(id, val) {
    const now = Date.now();
    const old = this.states.get(id);
    this.states.set(id, { val, ts: now, lc: old && old.val === val ? old.lc : now, ack: false });
  }
  /**
   * @param id full state id
   * @returns the cached state or null if it does not exist
   */
  get(id) {
    var _a;
    return (_a = this.states.get(id)) != null ? _a : null;
  }
  /**
   * @param id full state id
   * @returns true if the state exists (it may still have the value null)
   */
  exists(id) {
    return this.states.has(id);
  }
  /**
   * @param id full state id
   * @param fallback value if the state is missing or not numeric
   * @returns the value as number
   */
  num(id, fallback = 0) {
    const s = this.states.get(id);
    if (!s || s.val === null || s.val === void 0) {
      return fallback;
    }
    const n = typeof s.val === "number" ? s.val : parseFloat(String(s.val));
    return Number.isFinite(n) ? n : fallback;
  }
  /**
   * @param id full state id
   * @returns the value as text, "" if missing (0 and "" are valid values)
   */
  text(id) {
    const s = this.states.get(id);
    return s && s.val !== null && s.val !== void 0 ? String(s.val) : "";
  }
  /**
   * Reads a switch; a missing state gives the fallback, so a deleted state doesn't silently change the operation.
   *
   * @param id full state id
   * @param fallback value if the state is missing
   * @returns the value as boolean (also accepts "false"/"0" as text)
   */
  bool(id, fallback) {
    const s = this.states.get(id);
    if (!s || s.val === null || s.val === void 0) {
      return fallback;
    }
    return s.val !== false && s.val !== 0 && s.val !== "false" && s.val !== "0";
  }
  /**
   * @param id full state id
   * @returns timestamp of the last update, 0 if missing
   */
  ts(id) {
    var _a, _b;
    return (_b = (_a = this.states.get(id)) == null ? void 0 : _a.ts) != null ? _b : 0;
  }
}
function asStateType(val, type) {
  if (val === null) {
    return val;
  }
  if (type === "number" && typeof val !== "number") {
    const n = typeof val === "boolean" ? Number(val) : Number(String(val).trim());
    return String(val).trim() !== "" && Number.isFinite(n) ? n : val;
  }
  if (type === "string" && typeof val !== "string") {
    return String(val);
  }
  if (type === "boolean" && typeof val !== "boolean") {
    const t = String(val).trim().toLowerCase();
    return ["true", "1", "on"].includes(t) ? true : ["false", "0", "off"].includes(t) ? false : val;
  }
  return val;
}
function mqttPublishTarget(id, type) {
  if (type !== "missing") {
    return null;
  }
  const m = /^(mqtt\.\d+)\.(.+)$/.exec(id);
  return (m == null ? void 0 : m[1]) && m[2] ? { instance: m[1], topic: m[2].replace(/\./g, "/") } : null;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  StateCache,
  asStateType,
  mqttPublishTarget
});
//# sourceMappingURL=stateCache.js.map
