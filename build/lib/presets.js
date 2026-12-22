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
var presets_exports = {};
__export(presets_exports, {
  PRESETS: () => PRESETS,
  PRESET_DEFINITIONS: () => PRESET_DEFINITIONS,
  asPreset: () => asPreset,
  hasModbusFormula: () => hasModbusFormula,
  modbusAddresses: () => modbusAddresses,
  modbusFormulaRegisters: () => modbusFormulaRegisters,
  presetChoices: () => presetChoices,
  presetDefinition: () => presetDefinition,
  presetExtraPatterns: () => presetExtraPatterns,
  presetNeedsAddresses: () => presetNeedsAddresses,
  presetPattern: () => presetPattern,
  resolvePreset: () => resolvePreset,
  sunSpecScale: () => sunSpecScale
});
module.exports = __toCommonJS(presets_exports);
const DEFAULT_SETTINGS = {
  setpointId: "",
  setpointInvert: false,
  chargeId: "",
  dischargeId: "",
  powerId: "",
  powerInvert: false,
  setpointUnit: "W",
  setpointRefW: 0,
  rewriteSec: 0,
  safeSwitch: false
};
function definePreset(def) {
  return def;
}
const MODBUS_ID = /^modbus\.\d+\./;
const SUFFIX = {
  zendure: ".control.setDeviceAutomationInOutLimit",
  victron: ".Hub4.L1.AcPowerSetpoint",
  froniusIn: "_InWRte"
};
const MARSTEK = {
  control: 42e3,
  mode: 42010,
  charge: 42020,
  discharge: 42021,
  controlOn: 21930,
  controlOff: 21947,
  /** Gen 3: SoC in 0.1 %, AC power (+ discharge). */
  socGen3: 34002,
  powerGen3: 30006,
  /** Gen 2: SoC in %, AC power (+ discharge), battery power (− discharge). */
  socGen2: 32104,
  powerGen2: 32202,
  batteryPowerGen2: 32102
};
function instanceOf(id) {
  return id.split(".").slice(0, 2).join(".");
}
const PRESET_DEFINITIONS = [
  definePreset({
    id: "zendure-solarflow",
    name: "Zendure",
    adapter: "zendure-solarflow",
    i18n: "Zendure",
    pattern: `zendure-solarflow.*${SUFFIX.zendure}`,
    devices: { suffix: SUFFIX.zendure },
    resolve: (ctx) => {
      const setpointId = ctx.need(ctx.device + SUFFIX.zendure);
      ctx.warn(
        "zendure-solarflow: switch the adapter automation off for this device, otherwise two controls work on it."
      );
      return {
        socId: `${ctx.device}.electricLevel`,
        setpointMode: "signed",
        setpointId,
        setpointInvert: true,
        // packPower = outputPackPower (into the pack) - packInputPower (out of the pack): + charge.
        powerId: ctx.optional(`${ctx.device}.packPower`),
        // The other adapter switches the relay (acMode) by the sign of the setpoint; only a direction
        // change via 0 W after ramping down protects it.
        safeSwitch: true
      };
    }
  }),
  definePreset({
    id: "victron-gx",
    name: "Victron GX",
    adapter: "victron-gx",
    i18n: "Victron",
    pattern: `victron-gx.*.devices.vebus.*${SUFFIX.victron}`,
    devices: { suffix: SUFFIX.victron },
    // SoC and battery power are in the system folder, not below the vebus device.
    extraPatterns: (device) => [`${instanceOf(device)}.devices.system.*`],
    resolve: (ctx) => {
      var _a;
      const setpointId = ctx.need(ctx.device + SUFFIX.victron);
      const systemPrefix = `${ctx.instance}.devices.system.`;
      const soc = (_a = ctx.find((id) => id.startsWith(systemPrefix) && id.endsWith(".Dc.Battery.Soc"))) != null ? _a : ctx.fail(`${ctx.instance}.devices.system.*.Dc.Battery.Soc not found`);
      const system = soc.slice(0, -".Dc.Battery.Soc".length);
      const mode = ctx.known(`${system}.EssMode`);
      if (mode !== void 0 && Number(mode) !== 3) {
        ctx.warn(
          `victron-gx: ${system}.EssMode is ${String(mode)} - the setpoint only works with EssMode = 3 (external control).`
        );
      }
      return {
        socId: soc,
        setpointMode: "signed",
        setpointId,
        powerId: ctx.optional(`${system}.Dc.Battery.Power`)
      };
    }
  }),
  definePreset({
    id: "fronius-modbus",
    name: "Fronius GEN24",
    adapter: "modbus",
    i18n: "Fronius",
    pattern: `modbus.*.*${SUFFIX.froniusIn}`,
    // The modbus adapter names a register "<address>_<name>" in its folder (e.g. holdingRegisters); the
    // folder is the device, the address part differs with the addressing mode, so only the name counts.
    devices: { modbusRegister: (id) => id.endsWith(SUFFIX.froniusIn) },
    resolve: (ctx) => {
      var _a;
      const r = ctx.registers({ inW: "InWRte", outW: "OutWRte", soc: "ChaState", max: "WChaMax" });
      const socScale = ctx.sunSpecScale(r.soc, "ChaState_SF");
      const setpointScale = ctx.sunSpecScale(r.inW, "InOutWRte_SF");
      const refW = Number((_a = ctx.values[r.max]) == null ? void 0 : _a.val) * ctx.sunSpecScale(r.max, "WChaMax_SF");
      if (!(refW > 0)) {
        ctx.fail(`${r.max} has no valid value (maximum charge power)`);
      }
      const revert = ctx.register("InOutWRte_RvrtTms");
      const revertVal = ctx.known(revert);
      if (revertVal !== void 0 && Number(revertVal) === 0) {
        ctx.warn(
          `Fronius: ${revert} is 0 - the inverter keeps the last limits when the adapter stops. Set a timeout (e.g. 60 s) so that it falls back to its own control.`
        );
      }
      const mod = ctx.register("StorCtl_Mod");
      const modVal = ctx.known(mod);
      if (modVal !== void 0 && Number(modVal) !== 3) {
        ctx.warn(
          `Fronius: ${mod} is ${String(modVal)} - set it to 3 so that the charge and discharge limits are active.`
        );
      }
      return {
        socId: r.soc,
        setpointMode: "split",
        chargeId: r.inW,
        dischargeId: r.outW,
        setpointUnit: "percent",
        setpointRefW: refW,
        // Shorter than a typical revert timeout; the limits fall back on their own if the adapter stops.
        rewriteSec: 30,
        socScale,
        setpointScale
      };
    }
  }),
  definePreset({
    id: "marstek-modbus",
    name: "Marstek Venus",
    adapter: "modbus",
    i18n: "Marstek",
    // Register names are free and the address may be missing in the id: all modbus states, see modbusAddresses.
    pattern: "modbus.*",
    // Register names are free in the modbus adapter, so the address finds the device (force mode 42010).
    devices: { modbusRegister: (id, addresses) => isAddress(id, MARSTEK.mode, addresses) },
    needsAddresses: true,
    resolve: (ctx) => {
      var _a;
      if (!MODBUS_ID.test(ctx.device)) {
        ctx.fail(
          `"${ctx.device}" is not a folder of a modbus instance - choose the Marstek from the list (e.g. modbus.1.holdingRegisters)`
        );
      }
      const r = ctx.registers({
        control: MARSTEK.control,
        mode: MARSTEK.mode,
        charge: MARSTEK.charge,
        discharge: MARSTEK.discharge,
        soc: [MARSTEK.socGen3, MARSTEK.socGen2]
      });
      const gen3 = r.soc === ctx.register(MARSTEK.socGen3);
      const socScale = gen3 && ctx.unscaled(r.soc) ? 0.1 : 1;
      const socRaw = ctx.known(r.soc);
      const socVal = Number(socRaw) * socScale;
      if (socRaw !== void 0 && !(socVal > 0 && socVal <= 100)) {
        ctx.warn(
          `Marstek: ${r.soc} shows ${String(socRaw)} - no valid state of charge. Generation 3 (Venus E 3.0) needs register ${MARSTEK.socGen3}, generation 2 register ${MARSTEK.socGen2}.`
        );
      }
      const acPower = ctx.register([MARSTEK.powerGen3, MARSTEK.powerGen2]);
      const batteryPower = acPower ? void 0 : ctx.register(MARSTEK.batteryPowerGen2);
      return {
        socId: r.soc,
        setpointMode: "split",
        chargeId: r.charge,
        dischargeId: r.discharge,
        powerId: (_a = acPower != null ? acPower : batteryPower) != null ? _a : "",
        powerInvert: !!acPower,
        socScale,
        modeId: r.mode,
        modeCharge: 1,
        modeDischarge: 2,
        modeStop: 0,
        enableId: r.control,
        enableOn: MARSTEK.controlOn,
        enableOff: MARSTEK.controlOff
      };
    }
  })
];
const PRESETS = PRESET_DEFINITIONS.map((d) => d.id);
const BY_ID = new Map(PRESET_DEFINITIONS.map((d) => [d.id, d]));
function presetDefinition(preset) {
  return BY_ID.get(preset);
}
function asPreset(v) {
  return typeof v === "string" && BY_ID.has(v) ? v : void 0;
}
function presetNeedsAddresses(preset) {
  return presetDefinition(preset).needsAddresses === true;
}
function modbusAddresses(objs) {
  var _a;
  const out = {};
  for (const [id, o] of Object.entries(objs)) {
    const a = Number((_a = o == null ? void 0 : o.native) == null ? void 0 : _a.address);
    if (Number.isInteger(a) && a >= 0) {
      out[id] = a;
    }
  }
  return out;
}
function isAddress(id, address, addresses) {
  if (id in addresses) {
    return addresses[id] === address;
  }
  const m = /^0*(\d+)(?!\d)/.exec(id.slice(id.lastIndexOf(".") + 1));
  return !!m && Number(m[1]) === address;
}
function register(values, folder, ref, addresses = {}) {
  if (typeof ref !== "string" && typeof ref !== "number") {
    for (const r of ref) {
      const id = register(values, folder, r, addresses);
      if (id) {
        return id;
      }
    }
    return void 0;
  }
  const prefix = `${folder}.`;
  return Object.keys(values).find(
    (id) => id.startsWith(prefix) && !id.slice(prefix.length).includes(".") && (typeof ref === "number" ? isAddress(id, ref, addresses) : id.endsWith(`_${ref}`))
  );
}
function presetExtraPatterns(preset, device) {
  var _a, _b, _c;
  return (_c = (_b = (_a = presetDefinition(preset)).extraPatterns) == null ? void 0 : _b.call(_a, device)) != null ? _c : [];
}
function presetPattern(preset) {
  return presetDefinition(preset).pattern;
}
function deviceChoice(def, id, addresses) {
  const m = def.devices;
  if ("suffix" in m) {
    if (!id.endsWith(m.suffix)) {
      return void 0;
    }
    const base2 = id.slice(0, -m.suffix.length);
    return { label: base2, value: base2 };
  }
  if (!MODBUS_ID.test(id) || !m.modbusRegister(id, addresses)) {
    return void 0;
  }
  const base = id.slice(0, id.lastIndexOf("."));
  return { label: `${base} (${def.name})`, value: base };
}
function presetChoices(preset, found, addresses = {}) {
  const def = presetDefinition(preset);
  const out = [];
  for (const id of Object.keys(found).sort()) {
    const c = deviceChoice(def, id, addresses);
    if (c) {
      out.push(c);
    }
  }
  return out;
}
function sunSpecScale(values, folder, id, sfName, factors) {
  var _a, _b;
  if (((_a = factors[id]) != null ? _a : 1) !== 1) {
    return 1;
  }
  const sfId = register(values, folder, sfName);
  const sf = sfId ? Number((_b = values[sfId]) == null ? void 0 : _b.val) : NaN;
  return Number.isInteger(sf) && sf !== 0 && Math.abs(sf) <= 10 ? 10 ** sf : 1;
}
function text(v) {
  return typeof v === "number" || typeof v === "string" ? String(v) : "";
}
function modbusFormulaRegisters(native) {
  const out = [];
  const n = native != null ? native : {};
  for (const regType of ["holdingRegs", "inputRegs"]) {
    const regs = n[regType];
    if (!Array.isArray(regs)) {
      continue;
    }
    for (const r of regs) {
      if (typeof (r == null ? void 0 : r.formula) !== "string" || r.formula.trim() === "") {
        continue;
      }
      out.push({
        regType,
        deviceId: text(r.deviceId),
        // The settings store "_address"; "address" is only set at runtime (with aliases minus the offset).
        addresses: [text(r.address), text(r._address)].filter((a) => a !== ""),
        name: typeof r.name === "string" ? r.name : ""
      });
    }
  }
  return out;
}
function hasModbusFormula(id, native, regs) {
  return regs.some(
    (r) => r.regType === (native == null ? void 0 : native.regType) && (r.deviceId === "" || r.deviceId === text(native == null ? void 0 : native.deviceId)) && // By address, or by name: with aliases the address of the object is shifted by an offset.
    (r.addresses.includes(text(native == null ? void 0 : native.address)) || r.name !== "" && id.endsWith(`_${r.name}`))
  );
}
class PresetError extends Error {
}
function registerLabel(ref) {
  return typeof ref === "string" || typeof ref === "number" ? String(ref) : ref.map(String).join(" or ");
}
function presetContext(device, values, factors, addresses, warnings) {
  const fail = (error) => {
    throw new PresetError(error);
  };
  const has = (id) => !!id && id in values;
  const reg = (ref) => register(values, device, ref, addresses);
  return {
    device,
    instance: instanceOf(device),
    values,
    has,
    optional: (id) => has(id) ? id : "",
    need: (id) => has(id) ? id : fail(`${id} not found`),
    find: (test) => Object.keys(values).find(test),
    known: (id) => {
      var _a, _b;
      return id ? (_b = (_a = values[id]) == null ? void 0 : _a.val) != null ? _b : void 0 : void 0;
    },
    register: reg,
    registers: (refs) => {
      const out = {};
      const missing = [];
      for (const key of Object.keys(refs)) {
        const id = reg(refs[key]);
        if (id) {
          out[key] = id;
        } else {
          missing.push(registerLabel(refs[key]));
        }
      }
      return missing.length ? fail(`${device}: register(s) ${missing.join(", ")} not found`) : out;
    },
    sunSpecScale: (id, sfName) => sunSpecScale(values, device, id, sfName, factors),
    unscaled: (id) => {
      var _a;
      return ((_a = factors[id]) != null ? _a : 1) === 1;
    },
    fail,
    warn: (t) => {
      warnings.push(t);
    }
  };
}
function resolvePreset(preset, device, values, factors = {}, addresses = {}) {
  const warnings = [];
  try {
    const out = presetDefinition(preset).resolve(presetContext(device, values, factors, addresses, warnings));
    return { settings: { ...DEFAULT_SETTINGS, ...out }, warnings };
  } catch (e) {
    if (e instanceof PresetError) {
      return { error: e.message, warnings };
    }
    throw e;
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  PRESETS,
  PRESET_DEFINITIONS,
  asPreset,
  hasModbusFormula,
  modbusAddresses,
  modbusFormulaRegisters,
  presetChoices,
  presetDefinition,
  presetExtraPatterns,
  presetNeedsAddresses,
  presetPattern,
  resolvePreset,
  sunSpecScale
});
//# sourceMappingURL=presets.js.map
