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
  asPreset: () => asPreset,
  hasModbusFormula: () => hasModbusFormula,
  modbusAddresses: () => modbusAddresses,
  modbusFormulaRegisters: () => modbusFormulaRegisters,
  presetChoices: () => presetChoices,
  presetExtraPatterns: () => presetExtraPatterns,
  presetPattern: () => presetPattern,
  resolvePreset: () => resolvePreset,
  sunSpecScale: () => sunSpecScale
});
module.exports = __toCommonJS(presets_exports);
const PRESETS = ["zendure-solarflow", "victron-gx", "fronius-modbus", "marstek-modbus"];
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
function registerAt(values, folder, address, addresses) {
  const prefix = `${folder}.`;
  return Object.keys(values).find(
    (id) => id.startsWith(prefix) && !id.slice(prefix.length).includes(".") && isAddress(id, address, addresses)
  );
}
function presetExtraPatterns(preset, device) {
  const instance = device.split(".").slice(0, 2).join(".");
  switch (preset) {
    case "victron-gx":
      return [`${instance}.devices.system.*`];
    default:
      return [];
  }
}
function presetPattern(preset) {
  switch (preset) {
    case "zendure-solarflow":
      return `zendure-solarflow.*${SUFFIX.zendure}`;
    case "victron-gx":
      return `victron-gx.*.devices.vebus.*${SUFFIX.victron}`;
    case "fronius-modbus":
      return `modbus.*.*${SUFFIX.froniusIn}`;
    case "marstek-modbus":
      return "modbus.*";
  }
}
function presetChoices(preset, found, addresses = {}) {
  const out = [];
  for (const id of Object.keys(found).sort()) {
    if (preset === "zendure-solarflow" && id.endsWith(SUFFIX.zendure)) {
      const base = id.slice(0, -SUFFIX.zendure.length);
      out.push({ label: base, value: base });
    } else if (preset === "victron-gx" && id.endsWith(SUFFIX.victron)) {
      const base = id.slice(0, -SUFFIX.victron.length);
      out.push({ label: base, value: base });
    } else if (preset === "fronius-modbus" && /^modbus\.\d+\./.test(id) && id.endsWith(SUFFIX.froniusIn)) {
      const base = id.slice(0, id.lastIndexOf("."));
      out.push({ label: `${base} (Fronius GEN24)`, value: base });
    } else if (preset === "marstek-modbus" && /^modbus\.\d+\./.test(id) && isAddress(id, MARSTEK.mode, addresses)) {
      const base = id.slice(0, id.lastIndexOf("."));
      out.push({ label: `${base} (Marstek Venus)`, value: base });
    }
  }
  return out;
}
function register(values, folder, name) {
  const prefix = `${folder}.`;
  return Object.keys(values).find(
    (id) => id.startsWith(prefix) && !id.slice(prefix.length).includes(".") && id.endsWith(`_${name}`)
  );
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
function resolvePreset(preset, device, values, factors = {}, addresses = {}) {
  var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k;
  const warnings = [];
  const has = (id) => !!id && id in values;
  switch (preset) {
    case "zendure-solarflow": {
      const setpointId = device + SUFFIX.zendure;
      if (!has(setpointId)) {
        return { error: `${setpointId} not found`, warnings };
      }
      return {
        settings: {
          socId: `${device}.electricLevel`,
          setpointMode: "signed",
          setpointId,
          setpointInvert: true,
          chargeId: "",
          dischargeId: "",
          powerId: has(`${device}.packPower`) ? `${device}.packPower` : "",
          // packPower = outputPackPower (into the pack) - packInputPower (out of the pack): + charge.
          powerInvert: false,
          setpointUnit: "W",
          setpointRefW: 0,
          rewriteSec: 0,
          // The other adapter switches the relay (acMode) by the sign of the setpoint; only a direction
          // change via 0 W after ramping down protects it.
          safeSwitch: true
        },
        warnings: [
          "zendure-solarflow: switch the adapter automation off for this device, otherwise two controls work on it."
        ]
      };
    }
    case "victron-gx": {
      const setpointId = device + SUFFIX.victron;
      if (!has(setpointId)) {
        return { error: `${setpointId} not found`, warnings };
      }
      const instance = device.split(".").slice(0, 2).join(".");
      const soc = Object.keys(values).find(
        (id) => id.startsWith(`${instance}.devices.system.`) && id.endsWith(".Dc.Battery.Soc")
      );
      if (!soc) {
        return { error: `${instance}.devices.system.*.Dc.Battery.Soc not found`, warnings };
      }
      const system = soc.slice(0, -".Dc.Battery.Soc".length);
      const mode = (_a = values[`${system}.EssMode`]) == null ? void 0 : _a.val;
      if (mode !== void 0 && mode !== null && Number(mode) !== 3) {
        warnings.push(
          `victron-gx: ${system}.EssMode is ${String(mode)} - the setpoint only works with EssMode = 3 (external control).`
        );
      }
      return {
        settings: {
          socId: soc,
          setpointMode: "signed",
          setpointId,
          setpointInvert: false,
          chargeId: "",
          dischargeId: "",
          powerId: has(`${system}.Dc.Battery.Power`) ? `${system}.Dc.Battery.Power` : "",
          powerInvert: false,
          setpointUnit: "W",
          setpointRefW: 0,
          rewriteSec: 0,
          safeSwitch: false
        },
        warnings
      };
    }
    case "fronius-modbus": {
      const inW = register(values, device, "InWRte");
      const outW = register(values, device, "OutWRte");
      const soc = register(values, device, "ChaState");
      const max = register(values, device, "WChaMax");
      const missing = [
        ["InWRte", inW],
        ["OutWRte", outW],
        ["ChaState", soc],
        ["WChaMax", max]
      ].filter(([, id]) => !id).map(([name]) => name);
      if (missing.length || !inW || !outW || !soc || !max) {
        return { error: `${device}: register(s) ${missing.join(", ")} not found`, warnings };
      }
      const socScale = sunSpecScale(values, device, soc, "ChaState_SF", factors);
      const setpointScale = sunSpecScale(values, device, inW, "InOutWRte_SF", factors);
      const refW = Number((_b = values[max]) == null ? void 0 : _b.val) * sunSpecScale(values, device, max, "WChaMax_SF", factors);
      if (!(refW > 0)) {
        return { error: `${max} has no valid value (maximum charge power)`, warnings };
      }
      const revert = register(values, device, "InOutWRte_RvrtTms");
      const revertVal = revert ? (_c = values[revert]) == null ? void 0 : _c.val : void 0;
      if (revertVal !== void 0 && revertVal !== null && Number(revertVal) === 0) {
        warnings.push(
          `Fronius: ${revert} is 0 - the inverter keeps the last limits when the adapter stops. Set a timeout (e.g. 60 s) so that it falls back to its own control.`
        );
      }
      const mod = register(values, device, "StorCtl_Mod");
      const modVal = mod ? (_d = values[mod]) == null ? void 0 : _d.val : void 0;
      if (modVal !== void 0 && modVal !== null && Number(modVal) !== 3) {
        warnings.push(
          `Fronius: ${mod} is ${String(modVal)} - set it to 3 so that the charge and discharge limits are active.`
        );
      }
      return {
        settings: {
          socId: soc,
          setpointMode: "split",
          setpointId: "",
          setpointInvert: false,
          chargeId: inW,
          dischargeId: outW,
          powerId: "",
          powerInvert: false,
          setpointUnit: "percent",
          setpointRefW: refW,
          // Shorter than a typical revert timeout; the limits fall back on their own if the adapter stops.
          rewriteSec: 30,
          safeSwitch: false,
          socScale,
          setpointScale
        },
        warnings
      };
    }
    case "marstek-modbus": {
      if (!/^modbus\.\d+\./.test(device)) {
        return {
          error: `"${device}" is not a folder of a modbus instance - choose the Marstek from the list (e.g. modbus.1.holdingRegisters)`,
          warnings
        };
      }
      const at = (a) => registerAt(values, device, a, addresses);
      const control = at(MARSTEK.control);
      const mode = at(MARSTEK.mode);
      const charge = at(MARSTEK.charge);
      const discharge = at(MARSTEK.discharge);
      const socGen3 = at(MARSTEK.socGen3);
      const soc = socGen3 != null ? socGen3 : at(MARSTEK.socGen2);
      const missing = [
        [MARSTEK.control, control],
        [MARSTEK.mode, mode],
        [MARSTEK.charge, charge],
        [MARSTEK.discharge, discharge],
        [`${MARSTEK.socGen3} or ${MARSTEK.socGen2}`, soc]
      ].filter(([, id]) => !id).map(([a]) => String(a));
      if (missing.length || !control || !mode || !charge || !discharge || !soc) {
        return { error: `${device}: register(s) ${missing.join(", ")} not found`, warnings };
      }
      const socScale = socGen3 && ((_e = factors[socGen3]) != null ? _e : 1) === 1 ? 0.1 : 1;
      const socVal = Number((_f = values[soc]) == null ? void 0 : _f.val) * socScale;
      if (((_g = values[soc]) == null ? void 0 : _g.val) !== void 0 && ((_h = values[soc]) == null ? void 0 : _h.val) !== null && !(socVal > 0 && socVal <= 100)) {
        warnings.push(
          `Marstek: ${soc} shows ${String((_i = values[soc]) == null ? void 0 : _i.val)} - no valid state of charge. Generation 3 (Venus E 3.0) needs register ${MARSTEK.socGen3}, generation 2 register ${MARSTEK.socGen2}.`
        );
      }
      const acPower = (_j = at(MARSTEK.powerGen3)) != null ? _j : at(MARSTEK.powerGen2);
      const batteryPower = acPower ? void 0 : at(MARSTEK.batteryPowerGen2);
      return {
        settings: {
          socId: soc,
          setpointMode: "split",
          setpointId: "",
          setpointInvert: false,
          chargeId: charge,
          dischargeId: discharge,
          powerId: (_k = acPower != null ? acPower : batteryPower) != null ? _k : "",
          powerInvert: !!acPower,
          setpointUnit: "W",
          setpointRefW: 0,
          rewriteSec: 0,
          safeSwitch: false,
          socScale,
          modeId: mode,
          modeCharge: 1,
          modeDischarge: 2,
          modeStop: 0,
          enableId: control,
          enableOn: MARSTEK.controlOn,
          enableOff: MARSTEK.controlOff
        },
        warnings
      };
    }
  }
}
function asPreset(v) {
  return PRESETS.find((p) => p === v);
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  PRESETS,
  asPreset,
  hasModbusFormula,
  modbusAddresses,
  modbusFormulaRegisters,
  presetChoices,
  presetExtraPatterns,
  presetPattern,
  resolvePreset,
  sunSpecScale
});
//# sourceMappingURL=presets.js.map
