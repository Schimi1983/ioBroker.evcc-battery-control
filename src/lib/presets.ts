import type { GenericDeviceConfig } from './config';
import type { Choice } from './discovery';

/**
 * Ready-made settings for batteries that another ioBroker adapter already integrates (device types on the settings
 * page). The user only picks the device; the data points, sign, unit and re-write follow from the adapter.
 * Only adapters whose code was checked are listed; all of them are marked untested on the settings page until a
 * user with the device has confirmed them.
 *
 * Adding a battery type that another adapter integrates only needs this file and the settings page:
 * 1. its id in PresetId and PRESETS,
 * 2. presetPattern (one state per device, used for the device list), presetExtraPatterns if values outside the
 *    device folder are needed, and a case in resolvePreset that returns the GenericDeviceConfig fields,
 * 3. admin/jsonConfig.json: an option of "type" and a hint text (hidden unless that type), admin/i18n (11 languages),
 * 4. README (en/de): a row in the table of device types, and a test in presets.test.ts.
 * The generic driver does the rest: control, direction test, safe direction switch, failsafe for the watchdog.
 */
export type PresetId = 'zendure-solarflow' | 'victron-gx' | 'fronius-modbus' | 'marstek-modbus';

/** All presets (the empty value of the settings is "own data points"). */
export const PRESETS: PresetId[] = ['zendure-solarflow', 'victron-gx', 'fronius-modbus', 'marstek-modbus'];

/** Foreign states read for a preset, id -> value. */
export type Values = Record<string, ioBroker.State | null | undefined>;

/** Settings that a preset fills in. */
export type PresetSettings = Pick<
    GenericDeviceConfig,
    | 'socId'
    | 'setpointMode'
    | 'setpointId'
    | 'setpointInvert'
    | 'chargeId'
    | 'dischargeId'
    | 'powerId'
    | 'powerInvert'
    | 'setpointUnit'
    | 'setpointRefW'
    | 'rewriteSec'
    | 'safeSwitch'
    | 'socScale'
    | 'setpointScale'
    | 'modeId'
    | 'modeCharge'
    | 'modeDischarge'
    | 'modeStop'
    | 'enableId'
    | 'enableOn'
    | 'enableOff'
>;

/** Result of resolving a preset: the settings, or an error, plus warnings for the log. */
export interface PresetResult {
    settings?: PresetSettings;
    error?: string;
    warnings: string[];
}

const SUFFIX = {
    zendure: '.control.setDeviceAutomationInOutLimit',
    victron: '.Hub4.L1.AcPowerSetpoint',
    froniusIn: '_InWRte',
} as const;

/**
 * Marstek Venus (modbus registers as in the evcc template marstek-venus-e): the power is only taken after the RS485
 * control was enabled (42000 = 0x55AA, 0x55BB gives it back) and the force mode is set (42010: 1 charge,
 * 2 discharge, 0 stop); then 42020 / 42021 set the charge / discharge power in W.
 * Generation 3 reads SoC and power from other registers than generation 2 (Venus E, E Gen 2.0, Venus C).
 */
const MARSTEK = {
    control: 42000,
    mode: 42010,
    charge: 42020,
    discharge: 42021,
    controlOn: 0x55aa,
    controlOff: 0x55bb,
    /** Gen 3: SoC in 0.1 %, AC power (+ discharge). */
    socGen3: 34002,
    powerGen3: 30006,
    /** Gen 2: SoC in %, AC power (+ discharge), battery power (− discharge). */
    socGen2: 32104,
    powerGen2: 32202,
    batteryPowerGen2: 32102,
} as const;

/** Register address per modbus state id, from the object (native.address), see modbusAddresses. */
export type Addresses = Record<string, number>;

/**
 * @param objs state objects of a modbus instance
 * @returns the register address of each state (native.address, the address the adapter really reads)
 */
export function modbusAddresses(
    objs: Record<string, { native?: Record<string, unknown> } | null | undefined>,
): Addresses {
    const out: Addresses = {};
    for (const [id, o] of Object.entries(objs)) {
        const a = Number(o?.native?.address);
        if (Number.isInteger(a) && a >= 0) {
            out[id] = a;
        }
    }
    return out;
}

/**
 * The modbus adapter names a register "<address>_<name>" by default, optionally with leading zeros, without the
 * "_" or without the address at all - so the address of the object counts first, the id only without it.
 *
 * @param id state id
 * @param address register address
 * @param addresses addresses from the objects
 * @returns true if the state is the register at this address
 */
function isAddress(id: string, address: number, addresses: Addresses): boolean {
    if (id in addresses) {
        return addresses[id] === address;
    }
    const m = /^0*(\d+)(?!\d)/.exec(id.slice(id.lastIndexOf('.') + 1));
    return !!m && Number(m[1]) === address;
}

/**
 * @param values states of the instance
 * @param folder folder of the device
 * @param address register address
 * @param addresses addresses from the objects
 * @returns the id of the register directly in the folder, undefined if missing
 */
function registerAt(values: Values, folder: string, address: number, addresses: Addresses): string | undefined {
    const prefix = `${folder}.`;
    return Object.keys(values).find(
        id => id.startsWith(prefix) && !id.slice(prefix.length).includes('.') && isAddress(id, address, addresses),
    );
}

/**
 * @param preset preset id
 * @param device base id chosen on the settings page
 * @returns further state patterns resolvePreset needs besides `<device>.*` (e.g. values of another folder)
 */
export function presetExtraPatterns(preset: PresetId, device: string): string[] {
    const instance = device.split('.').slice(0, 2).join('.');
    switch (preset) {
        case 'victron-gx':
            // SoC and battery power are in the system folder, not below the vebus device.
            return [`${instance}.devices.system.*`];
        default:
            return [];
    }
}

/**
 * @param preset preset id
 * @returns the state pattern that finds the devices of the preset (one state per device)
 */
export function presetPattern(preset: PresetId): string {
    switch (preset) {
        case 'zendure-solarflow':
            return `zendure-solarflow.*${SUFFIX.zendure}`;
        case 'victron-gx':
            return `victron-gx.*.devices.vebus.*${SUFFIX.victron}`;
        case 'fronius-modbus':
            return `modbus.*.*${SUFFIX.froniusIn}`;
        case 'marstek-modbus':
            // Register names are free and the address may be missing in the id: all modbus states, see modbusAddresses.
            return 'modbus.*';
    }
}

/**
 * @param preset preset id
 * @param found states matching presetPattern
 * @param addresses register address per state (modbus objects), for presets that find registers by address
 * @returns devices for the settings page (value = the device's base id)
 */
export function presetChoices(preset: PresetId, found: Values, addresses: Addresses = {}): Choice[] {
    const out: Choice[] = [];
    for (const id of Object.keys(found).sort()) {
        if (preset === 'zendure-solarflow' && id.endsWith(SUFFIX.zendure)) {
            const base = id.slice(0, -SUFFIX.zendure.length);
            out.push({ label: base, value: base });
        } else if (preset === 'victron-gx' && id.endsWith(SUFFIX.victron)) {
            const base = id.slice(0, -SUFFIX.victron.length);
            out.push({ label: base, value: base });
        } else if (preset === 'fronius-modbus' && /^modbus\.\d+\./.test(id) && id.endsWith(SUFFIX.froniusIn)) {
            // The modbus adapter names a register "<address>_<name>" in its folder (e.g. holdingRegisters); the
            // folder is the device, the address part differs with the addressing mode, so only the name counts.
            const base = id.slice(0, id.lastIndexOf('.'));
            out.push({ label: `${base} (Fronius GEN24)`, value: base });
        } else if (preset === 'marstek-modbus' && /^modbus\.\d+\./.test(id) && isAddress(id, MARSTEK.mode, addresses)) {
            // Register names are free in the modbus adapter, so the address finds the device (force mode 42010).
            const base = id.slice(0, id.lastIndexOf('.'));
            out.push({ label: `${base} (Marstek Venus)`, value: base });
        }
    }
    return out;
}

/**
 * @param values states of the instance
 * @param folder folder of the device
 * @param name register name (SunSpec), e.g. "ChaState"
 * @returns the id of "<folder>.<anything>_<name>", undefined if missing
 */
function register(values: Values, folder: string, name: string): string | undefined {
    const prefix = `${folder}.`;
    return Object.keys(values).find(
        id => id.startsWith(prefix) && !id.slice(prefix.length).includes('.') && id.endsWith(`_${name}`),
    );
}

/**
 * SunSpec registers come with a scale factor register (value = raw * 10^SF). The modbus adapter shows the raw value
 * unless the user entered a factor for the state there, so the factor is only applied while that is still 1.
 *
 * @param values states of the device
 * @param folder folder of the device
 * @param id state whose value gets scaled
 * @param sfName name of its scale factor register, e.g. "ChaState_SF"
 * @param factors factor the modbus adapter applies per state id (native.factor), missing = 1
 * @returns multiplier from the state's value to the real value
 */
export function sunSpecScale(
    values: Values,
    folder: string,
    id: string,
    sfName: string,
    factors: Record<string, number>,
): number {
    if ((factors[id] ?? 1) !== 1) {
        return 1;
    }
    const sfId = register(values, folder, sfName);
    const sf = sfId ? Number(values[sfId]?.val) : NaN;
    return Number.isInteger(sf) && sf !== 0 && Math.abs(sf) <= 10 ? 10 ** sf : 1;
}

/**
 * @param v number or text from a configuration
 * @returns it as text, "" for anything else
 */
function text(v: unknown): string {
    return typeof v === 'number' || typeof v === 'string' ? String(v) : '';
}

/** A register of a modbus instance that is scaled by a formula. */
export interface FormulaRegister {
    regType: string;
    deviceId: string;
    /** Addresses it may have in the state object: "address" and "_address" of the instance settings. */
    addresses: string[];
    name: string;
}

/**
 * @param native native of a modbus instance (system.adapter.modbus.X)
 * @returns the holding and input registers that have a formula
 */
export function modbusFormulaRegisters(native: unknown): FormulaRegister[] {
    const out: FormulaRegister[] = [];
    const n = (native ?? {}) as Record<string, unknown>;
    for (const regType of ['holdingRegs', 'inputRegs']) {
        const regs = n[regType];
        if (!Array.isArray(regs)) {
            continue;
        }
        for (const r of regs as Record<string, unknown>[]) {
            if (typeof r?.formula !== 'string' || r.formula.trim() === '') {
                continue;
            }
            out.push({
                regType,
                deviceId: text(r.deviceId),
                // The settings store "_address"; "address" is only set at runtime (with aliases minus the offset).
                addresses: [text(r.address), text(r._address)].filter(a => a !== ''),
                name: typeof r.name === 'string' ? r.name : '',
            });
        }
    }
    return out;
}

/**
 * @param id id of a modbus state (e.g. "modbus.0.holdingRegisters.40351_ChaState")
 * @param native native of its object (regType, deviceId, address)
 * @param regs registers of the instance that have a formula
 * @returns true if the modbus adapter already scales this state with a formula
 */
export function hasModbusFormula(
    id: string,
    native: { regType?: unknown; deviceId?: unknown; address?: unknown } | undefined,
    regs: FormulaRegister[],
): boolean {
    return regs.some(
        r =>
            r.regType === native?.regType &&
            (r.deviceId === '' || r.deviceId === text(native?.deviceId)) &&
            // By address, or by name: with aliases the address of the object is shifted by an offset.
            (r.addresses.includes(text(native?.address)) || (r.name !== '' && id.endsWith(`_${r.name}`))),
    );
}

/**
 * Fills the settings of a battery from a preset.
 *
 * @param preset preset id
 * @param device base id chosen on the settings page
 * @param values states of the device's adapter instance (all ids below it the preset needs)
 * @param factors factor the device's adapter applies per state id (modbus: native.factor; NaN = scaled by a
 *   formula), missing = 1
 * @param addresses register address per state (modbus objects), for presets that find registers by address
 * @returns settings, or an error key text for the log
 */
export function resolvePreset(
    preset: PresetId,
    device: string,
    values: Values,
    factors: Record<string, number> = {},
    addresses: Addresses = {},
): PresetResult {
    const warnings: string[] = [];
    const has = (id: string | undefined): boolean => !!id && id in values;
    switch (preset) {
        case 'zendure-solarflow': {
            const setpointId = device + SUFFIX.zendure;
            if (!has(setpointId)) {
                return { error: `${setpointId} not found`, warnings };
            }
            // setDeviceAutomationInOutLimit: + feed-in (discharge) / - charge, without flash writes (adapter README).
            return {
                settings: {
                    socId: `${device}.electricLevel`,
                    setpointMode: 'signed',
                    setpointId,
                    setpointInvert: true,
                    chargeId: '',
                    dischargeId: '',
                    powerId: has(`${device}.packPower`) ? `${device}.packPower` : '',
                    // packPower = outputPackPower (into the pack) - packInputPower (out of the pack): + charge.
                    powerInvert: false,
                    setpointUnit: 'W',
                    setpointRefW: 0,
                    rewriteSec: 0,
                    // The other adapter switches the relay (acMode) by the sign of the setpoint; only a direction
                    // change via 0 W after ramping down protects it.
                    safeSwitch: true,
                },
                warnings: [
                    'zendure-solarflow: switch the adapter automation off for this device, otherwise two controls work on it.',
                ],
            };
        }
        case 'victron-gx': {
            const setpointId = device + SUFFIX.victron;
            if (!has(setpointId)) {
                return { error: `${setpointId} not found`, warnings };
            }
            const instance = device.split('.').slice(0, 2).join('.');
            const soc = Object.keys(values).find(
                id => id.startsWith(`${instance}.devices.system.`) && id.endsWith('.Dc.Battery.Soc'),
            );
            if (!soc) {
                return { error: `${instance}.devices.system.*.Dc.Battery.Soc not found`, warnings };
            }
            const system = soc.slice(0, -'.Dc.Battery.Soc'.length);
            const mode = values[`${system}.EssMode`]?.val;
            if (mode !== undefined && mode !== null && Number(mode) !== 3) {
                warnings.push(
                    `victron-gx: ${system}.EssMode is ${String(mode)} - the setpoint only works with EssMode = 3 (external control).`,
                );
            }
            // AcPowerSetpoint: + from the grid (charge) / - into the grid (discharge); the victron-gx adapter resends
            // it itself (Victron watchdog), so no re-write here.
            return {
                settings: {
                    socId: soc,
                    setpointMode: 'signed',
                    setpointId,
                    setpointInvert: false,
                    chargeId: '',
                    dischargeId: '',
                    powerId: has(`${system}.Dc.Battery.Power`) ? `${system}.Dc.Battery.Power` : '',
                    powerInvert: false,
                    setpointUnit: 'W',
                    setpointRefW: 0,
                    rewriteSec: 0,
                    safeSwitch: false,
                },
                warnings,
            };
        }
        case 'fronius-modbus': {
            const inW = register(values, device, 'InWRte');
            const outW = register(values, device, 'OutWRte');
            const soc = register(values, device, 'ChaState');
            const max = register(values, device, 'WChaMax');
            const missing = [
                ['InWRte', inW],
                ['OutWRte', outW],
                ['ChaState', soc],
                ['WChaMax', max],
            ]
                .filter(([, id]) => !id)
                .map(([name]) => name);
            if (missing.length || !inW || !outW || !soc || !max) {
                return { error: `${device}: register(s) ${missing.join(', ')} not found`, warnings };
            }
            // Fronius reports e.g. ChaState 790 with ChaState_SF -2 (= 7.9 %) and InWRte 10000 with InOutWRte_SF -2.
            const socScale = sunSpecScale(values, device, soc, 'ChaState_SF', factors);
            const setpointScale = sunSpecScale(values, device, inW, 'InOutWRte_SF', factors);
            const refW = Number(values[max]?.val) * sunSpecScale(values, device, max, 'WChaMax_SF', factors);
            if (!(refW > 0)) {
                return { error: `${max} has no valid value (maximum charge power)`, warnings };
            }
            const revert = register(values, device, 'InOutWRte_RvrtTms');
            const revertVal = revert ? values[revert]?.val : undefined;
            if (revertVal !== undefined && revertVal !== null && Number(revertVal) === 0) {
                warnings.push(
                    `Fronius: ${revert} is 0 - the inverter keeps the last limits when the adapter stops. Set a timeout (e.g. 60 s) so that it falls back to its own control.`,
                );
            }
            const mod = register(values, device, 'StorCtl_Mod');
            const modVal = mod ? values[mod]?.val : undefined;
            if (modVal !== undefined && modVal !== null && Number(modVal) !== 3) {
                warnings.push(
                    `Fronius: ${mod} is ${String(modVal)} - set it to 3 so that the charge and discharge limits are active.`,
                );
            }
            return {
                settings: {
                    socId: soc,
                    setpointMode: 'split',
                    setpointId: '',
                    setpointInvert: false,
                    chargeId: inW,
                    dischargeId: outW,
                    powerId: '',
                    powerInvert: false,
                    setpointUnit: 'percent',
                    setpointRefW: refW,
                    // Shorter than a typical revert timeout; the limits fall back on their own if the adapter stops.
                    rewriteSec: 30,
                    safeSwitch: false,
                    socScale,
                    setpointScale,
                },
                warnings,
            };
        }
        case 'marstek-modbus': {
            if (!/^modbus\.\d+\./.test(device)) {
                return {
                    error: `"${device}" is not a folder of a modbus instance - choose the Marstek from the list (e.g. modbus.1.holdingRegisters)`,
                    warnings,
                };
            }
            const at = (a: number): string | undefined => registerAt(values, device, a, addresses);
            const control = at(MARSTEK.control);
            const mode = at(MARSTEK.mode);
            const charge = at(MARSTEK.charge);
            const discharge = at(MARSTEK.discharge);
            const socGen3 = at(MARSTEK.socGen3);
            const soc = socGen3 ?? at(MARSTEK.socGen2);
            const missing = [
                [MARSTEK.control, control],
                [MARSTEK.mode, mode],
                [MARSTEK.charge, charge],
                [MARSTEK.discharge, discharge],
                [`${MARSTEK.socGen3} or ${MARSTEK.socGen2}`, soc],
            ]
                .filter(([, id]) => !id)
                .map(([a]) => String(a));
            if (missing.length || !control || !mode || !charge || !discharge || !soc) {
                return { error: `${device}: register(s) ${missing.join(', ')} not found`, warnings };
            }
            // Gen 3 reports the SoC in 0.1 % - unless the user already entered a factor in the modbus adapter.
            const socScale = socGen3 && (factors[socGen3] ?? 1) === 1 ? 0.1 : 1;
            const socVal = Number(values[soc]?.val) * socScale;
            if (values[soc]?.val !== undefined && values[soc]?.val !== null && !(socVal > 0 && socVal <= 100)) {
                warnings.push(
                    `Marstek: ${soc} shows ${String(values[soc]?.val)} - no valid state of charge. Generation 3 (Venus E 3.0) needs register ${MARSTEK.socGen3}, generation 2 register ${MARSTEK.socGen2}.`,
                );
            }
            // AC power: + discharge (evcc convention), so inverted; the battery power of gen 2 is − discharge.
            const acPower = at(MARSTEK.powerGen3) ?? at(MARSTEK.powerGen2);
            const batteryPower = acPower ? undefined : at(MARSTEK.batteryPowerGen2);
            return {
                settings: {
                    socId: soc,
                    setpointMode: 'split',
                    setpointId: '',
                    setpointInvert: false,
                    chargeId: charge,
                    dischargeId: discharge,
                    powerId: acPower ?? batteryPower ?? '',
                    powerInvert: !!acPower,
                    setpointUnit: 'W',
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
                    enableOff: MARSTEK.controlOff,
                },
                warnings,
            };
        }
    }
}

/**
 * @param v value from the settings
 * @returns the preset id, undefined for "own data points" or unknown values
 */
export function asPreset(v: unknown): PresetId | undefined {
    return PRESETS.find(p => p === v);
}
