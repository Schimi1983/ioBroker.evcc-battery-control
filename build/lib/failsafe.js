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
var failsafe_exports = {};
__export(failsafe_exports, {
  failsafePlan: () => failsafePlan,
  mqttTopicOf: () => mqttTopicOf
});
module.exports = __toCommonJS(failsafe_exports);
function mqttTopicOf(id) {
  const m = /^mqtt\.\d+\.(.+)$/.exec(id);
  return (m == null ? void 0 : m[1]) ? m[1].replace(/\./g, "/") : null;
}
function failsafePlan(drivers) {
  const plan = { version: 1, mqtt: [], other: [] };
  for (const d of drivers) {
    const messages = [];
    let reachable = true;
    for (const c of d.failsafeCommands()) {
      if ("topic" in c) {
        messages.push({ battery: d.name, topic: c.topic, payload: c.payload });
        continue;
      }
      const topic = mqttTopicOf(c.stateId);
      if (!topic) {
        reachable = false;
        break;
      }
      messages.push({ battery: d.name, topic, payload: String(c.value) });
    }
    if (reachable && messages.length) {
      plan.mqtt.push(...messages);
    } else {
      plan.other.push({ battery: d.name, revertsByItself: d.revertsByItself });
    }
  }
  return plan;
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  failsafePlan,
  mqttTopicOf
});
//# sourceMappingURL=failsafe.js.map
