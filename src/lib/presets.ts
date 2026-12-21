import type { GenericDeviceConfig } from './config';
import type { Choice } from './discovery';

/**
 * Ready-made settings for batteries that another ioBroker adapter already integrates (device types on the settings
 * page). The user only picks the device; the data points, sign, unit and re-write follow from the adapter.
 * Only adapters whose code was checked are listed; all of them are marked untested on the settings page until a
 * user with the device has confirmed them.
 *
 * Every template is ONE entry of PRESET_DEFINITIONS below (see PresetDefinition); everything else (type list,
 * device list, settings, main.ts) works on the registry. Adding a battery type that another adapter integrates:
 * 1. an entry in PRESET_DEFINITIONS: id, name, adapter, i18n, pattern, devices and resolve (use the helpers of
 *    PresetContext; only the settings that differ from DEFAULT_SETTINGS are returned),
 * 2. admin/jsonConfig.json: an option of "type" (label opt_preset<i18n>) and a hint text text_preset<i18n> (hidden
 *    unless that type); both texts in all admin/i18n files,
 * 3. README.md and doc/de/README.md: a row "<name> … **<adapter>**" in the table of device types,
 * 4. a minimal fixture in MINIMAL of presets.test.ts (required by its type) and tests for the special cases.
 * The "preset registry" tests in presets.test.ts name every step that is still missing.
 * The generic driver does the rest: control, direction test, safe direction switch, failsafe for the watchdog.
 */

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

/** Settings every preset gets unless its resolve returns another value. */
const DEFAULT_SETTINGS = {
    setpointId: '',
    setpointInvert: false,
    chargeId: '',
    dischargeId: '',
    powerId: '',
    powerInvert: false,
    setpointUnit: 'W',
    setpointRefW: 0,
    rewriteSec: 0,
    safeSwitch: false,
} as const satisfies Partial<PresetSettings>;

/** Fields a preset may leave out (DEFAULT_SETTINGS) or add (scales, mode and control states). */
type OptionalSettings = Partial<
    Omit<PresetSettings, 'socId' | 'setpointMode' | 'setpointId' | 'chargeId' | 'dischargeId'>
>;

/**
 * What a preset's resolve returns: the state of charge and the setpoint(s) that its mode needs; everything else
 * falls back to DEFAULT_SETTINGS.
 */
export type PresetOutput = OptionalSettings & { socId: string } & (
        | { setpointMode: 'signed'; setpointId: string }
        | { setpointMode: 'split'; chargeId: string; dischargeId: string }
    );

/** Register address per modbus state id, from the object (native.address), see modbusAddresses. */
export type Addresses = Record<string, number>;

/**
 * A register of a device folder: a SunSpec name (found as "<folder>.<anything>_<name>"), a modbus address, or
 * alternatives (the first one found counts).
 */
export type RegisterRef = string | number | readonly (string | number)[];

/** How the device list is built from the states that match the pattern. */
export type DeviceMatch =
    /** The device is the id without this suffix (one state per device). */
    | { suffix: string }
    /** The device is the folder of a register of a modbus instance (listed as "<folder> (<name>)"). */
    | { modbusRegister: (id: string, addresses: Addresses) => boolean };

/** Helpers for resolve, bound to the chosen device and the states read for it. */
export interface PresetContext {
    /** Base id chosen on the settings page. */
    readonly device: string;
    /** Adapter instance of the device, e.g. "victron-gx.0". */
    readonly instance: string;
    /** States of the device (and of the extra patterns). */
    readonly values: Values;
    /**
     * @param id state id
     * @returns true if the state exists
     */
    has(id: string | undefined): boolean;
    /**
     * @param id state id
     * @returns the id if the state exists, "" otherwise (optional data points)
     */
    optional(id: string): string;
    /**
     * @param id state id
     * @returns the id; resolving stops with "<id> not found" if the state does not exist
     */
    need(id: string): string;
    /**
     * @param test condition for a state id
     * @returns the first state id that passes, undefined if none
     */
    find(test: (id: string) => boolean): string | undefined;
    /**
     * @param id state id (may be missing)
     * @returns its value, undefined if the state, its value or the id is missing
     */
    known(id: string | undefined): ioBroker.StateValue | undefined;
    /**
     * @param ref register name, address or alternatives
     * @returns the id of the register directly in the device folder, undefined if missing
     */
    register(ref: RegisterRef): string | undefined;
    /**
     * @param refs registers by role
     * @returns their ids; resolving stops with "<device>: register(s) … not found" naming every missing one
     */
    registers<K extends string>(refs: Record<K, RegisterRef>): Record<K, string>;
    /**
     * @param id state whose value gets scaled
     * @param sfName name of its SunSpec scale factor register, e.g. "ChaState_SF"
     * @returns multiplier from the state's value to the real value, see sunSpecScale
     */
    sunSpecScale(id: string, sfName: string): number;
    /**
     * @param id state id
     * @returns true if the device's adapter applies no factor or formula to the state
     */
    unscaled(id: string): boolean;
    /**
     * Stops resolving with an error for the log.
     *
     * @param error error text
     */
    fail(error: string): never;
    /**
     * @param text warning for the log (resolving goes on)
     */
    warn(text: string): void;
}

/** One device template. */
export interface PresetDefinition<Id extends string = string> {
    /** Value of "type" in the settings (and of the option on the settings page). */
    readonly id: Id;
    /** Product name: the README row of the device types and the device list of modbus devices. */
    readonly name: string;
    /** ioBroker adapter that integrates the device (bold in the README row). */
    readonly adapter: string;
    /** Suffix of the i18n keys: opt_preset<i18n> (option of "type"), text_preset<i18n> (hint). */
    readonly i18n: string;
    /** State pattern that finds the devices (one or more states per device), see devices. */
    readonly pattern: string;
    /** Turns a state that matches pattern into a device of the list. */
    readonly devices: DeviceMatch;
    /** The device list and resolve need the register addresses of the modbus objects (native.address). */
    readonly needsAddresses?: boolean;
    /**
     * @param device base id chosen on the settings page
     * @returns state patterns resolve needs besides `<device>.*` (e.g. values of another folder)
     */
    extraPatterns?(device: string): string[];
    /**
     * @param ctx the device and helpers; ctx.fail stops with an error, ctx.warn adds a warning
     * @returns the settings that differ from DEFAULT_SETTINGS
     */
    resolve(ctx: PresetContext): PresetOutput;
}

/**
 * @param def template
 * @returns the same object; keeps the literal id for PresetId and checks the object against PresetDefinition
 */
function definePreset<Id extends string>(def: PresetDefinition<Id>): PresetDefinition<Id> {
    return def;
}

/** States of a modbus instance ("modbus.<n>."). */
const MODBUS_ID = /^modbus\.\d+\./;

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

/**
 * @param id state or device id
 * @returns the adapter instance, e.g. "victron-gx.0"
 */
function instanceOf(id: string): string {
    return id.split('.').slice(0, 2).join('.');
}

/**
 * All templates, in the order of the settings page. The ids are the saved values of "type": never rename one.
 */
export const PRESET_DEFINITIONS = [
    definePreset({
        id: 'zendure-solarflow',
        name: 'Zendure',
        adapter: 'zendure-solarflow',
        i18n: 'Zendure',
        pattern: `zendure-solarflow.*${SUFFIX.zendure}`,
        devices: { suffix: SUFFIX.zendure },
        resolve: ctx => {
            const setpointId = ctx.need(ctx.device + SUFFIX.zendure);
            ctx.warn(
                'zendure-solarflow: switch the adapter automation off for this device, otherwise two controls work on it.',
            );
            // setDeviceAutomationInOutLimit: + feed-in (discharge) / - charge, without flash writes (adapter README).
            return {
                socId: `${ctx.device}.electricLevel`,
                setpointMode: 'signed',
                setpointId,
                setpointInvert: true,
                // packPower = outputPackPower (into the pack) - packInputPower (out of the pack): + charge.
                powerId: ctx.optional(`${ctx.device}.packPower`),
                // The other adapter switches the relay (acMode) by the sign of the setpoint; only a direction
                // change via 0 W after ramping down protects it.
                safeSwitch: true,
            };
        },
    }),
    definePreset({
        id: 'victron-gx',
        name: 'Victron GX',
        adapter: 'victron-gx',
        i18n: 'Victron',
        pattern: `victron-gx.*.devices.vebus.*${SUFFIX.victron}`,
        devices: { suffix: SUFFIX.victron },
        // SoC and battery power are in the system folder, not below the vebus device.
        extraPatterns: device => [`${instanceOf(device)}.devices.system.*`],
        resolve: ctx => {
            const setpointId = ctx.need(ctx.device + SUFFIX.victron);
            const systemPrefix = `${ctx.instance}.devices.system.`;
            const soc =
                ctx.find(id => id.startsWith(systemPrefix) && id.endsWith('.Dc.Battery.Soc')) ??
                ctx.fail(`${ctx.instance}.devices.system.*.Dc.Battery.Soc not found`);
            const system = soc.slice(0, -'.Dc.Battery.Soc'.length);
            const mode = ctx.known(`${system}.EssMode`);
            if (mode !== undefined && Number(mode) !== 3) {
                ctx.warn(
                    `victron-gx: ${system}.EssMode is ${String(mode)} - the setpoint only works with EssMode = 3 (external control).`,
                );
            }
            // AcPowerSetpoint: + from the grid (charge) / - into the grid (discharge); the victron-gx adapter resends
            // it itself (Victron watchdog), so no re-write here.
            return {
                socId: soc,
                setpointMode: 'signed',
                setpointId,
                powerId: ctx.optional(`${system}.Dc.Battery.Power`),
            };
        },
    }),
    definePreset({
        id: 'fronius-modbus',
        name: 'Fronius GEN24',
        adapter: 'modbus',
        i18n: 'Fronius',
        pattern: `modbus.*.*${SUFFIX.froniusIn}`,
        // The modbus adapter names a register "<address>_<name>" in its folder (e.g. holdingRegisters); the
        // folder is the device, the address part differs with the addressing mode, so only the name counts.
        devices: { modbusRegister: id => id.endsWith(SUFFIX.froniusIn) },
        resolve: ctx => {
            const r = ctx.registers({ inW: 'InWRte', outW: 'OutWRte', soc: 'ChaState', max: 'WChaMax' });
            // Fronius reports e.g. ChaState 790 with ChaState_SF -2 (= 7.9 %) and InWRte 10000 with InOutWRte_SF -2.
            const socScale = ctx.sunSpecScale(r.soc, 'ChaState_SF');
            const setpointScale = ctx.sunSpecScale(r.inW, 'InOutWRte_SF');
            const refW = Number(ctx.values[r.max]?.val) * ctx.sunSpecScale(r.max, 'WChaMax_SF');
            if (!(refW > 0)) {
                ctx.fail(`${r.max} has no valid value (maximum charge power)`);
            }
            const revert = ctx.register('InOutWRte_RvrtTms');
            const revertVal = ctx.known(revert);
            if (revertVal !== undefined && Number(revertVal) === 0) {
                ctx.warn(
                    `Fronius: ${revert} is 0 - the inverter keeps the last limits when the adapter stops. Set a timeout (e.g. 60 s) so that it falls back to its own control.`,
                );
            }
            const mod = ctx.register('StorCtl_Mod');
            const modVal = ctx.known(mod);
            if (modVal !== undefined && Number(modVal) !== 3) {
                ctx.warn(
                    `Fronius: ${mod} is ${String(modVal)} - set it to 3 so that the charge and discharge limits are active.`,
                );
            }
            return {
                socId: r.soc,
                setpointMode: 'split',
                chargeId: r.inW,
                dischargeId: r.outW,
                setpointUnit: 'percent',
                setpointRefW: refW,
                // Shorter than a typical revert timeout; the limits fall back on their own if the adapter stops.
                rewriteSec: 30,
                socScale,
                setpointScale,
            };
        },
    }),
    definePreset({
        id: 'marstek-modbus',
        name: 'Marstek Venus',
        adapter: 'modbus',
        i18n: 'Marstek',
        // Register names are free and the address may be missing in the id: all modbus states, see modbusAddresses.
        pattern: 'modbus.*',
        // Register names are free in the modbus adapter, so the address finds the device (force mode 42010).
        devices: { modbusRegister: (id, addresses) => isAddress(id, MARSTEK.mode, addresses) },
        needsAddresses: true,
        resolve: ctx => {
            if (!MODBUS_ID.test(ctx.device)) {
                ctx.fail(
                    `"${ctx.device}" is not a folder of a modbus instance - choose the Marstek from the list (e.g. modbus.1.holdingRegisters)`,
                );
            }
            const r = ctx.registers({
                control: MARSTEK.control,
                mode: MARSTEK.mode,
                charge: MARSTEK.charge,
                discharge: MARSTEK.discharge,
                soc: [MARSTEK.socGen3, MARSTEK.socGen2],
            });
            // Gen 3 reports the SoC in 0.1 % - unless the user already entered a factor in the modbus adapter.
            const gen3 = r.soc === ctx.register(MARSTEK.socGen3);
            const socScale = gen3 && ctx.unscaled(r.soc) ? 0.1 : 1;
            const socRaw = ctx.known(r.soc);
            const socVal = Number(socRaw) * socScale;
            if (socRaw !== undefined && !(socVal > 0 && socVal <= 100)) {
                ctx.warn(
                    `Marstek: ${r.soc} shows ${String(socRaw)} - no valid state of charge. Generation 3 (Venus E 3.0) needs register ${MARSTEK.socGen3}, generation 2 register ${MARSTEK.socGen2}.`,
                );
            }
            // AC power: + discharge (evcc convention), so inverted; the battery power of gen 2 is − discharge.
            const acPower = ctx.register([MARSTEK.powerGen3, MARSTEK.powerGen2]);
            const batteryPower = acPower ? undefined : ctx.register(MARSTEK.batteryPowerGen2);
            return {
                socId: r.soc,
                setpointMode: 'split',
                chargeId: r.charge,
                dischargeId: r.discharge,
                powerId: acPower ?? batteryPower ?? '',
                powerInvert: !!acPower,
                socScale,
                modeId: r.mode,
                modeCharge: 1,
                modeDischarge: 2,
                modeStop: 0,
                enableId: r.control,
                enableOn: MARSTEK.controlOn,
                enableOff: MARSTEK.controlOff,
            };
        },
    }),
] as const;

/** Id of a template (saved value of "type"). */
export type PresetId = (typeof PRESET_DEFINITIONS)[number]['id'];

/** All presets (the empty value of the settings is "own data points"). */
export const PRESETS: PresetId[] = PRESET_DEFINITIONS.map(d => d.id);

/** Templates by id, built once. */
const BY_ID: ReadonlyMap<string, PresetDefinition> = new Map(PRESET_DEFINITIONS.map(d => [d.id, d]));

/**
 * @param preset preset id
 * @returns its template
 */
export function presetDefinition(preset: PresetId): PresetDefinition {
    return BY_ID.get(preset)!;
}

/**
 * @param v value from the settings
 * @returns the preset id, undefined for "own data points" or unknown values
 */
export function asPreset(v: unknown): PresetId | undefined {
    return typeof v === 'string' && BY_ID.has(v) ? (v as PresetId) : undefined;
}

/**
 * @param preset preset id
 * @returns true if the device list and resolvePreset need the register addresses of the modbus objects
 */
export function presetNeedsAddresses(preset: PresetId): boolean {
    return presetDefinition(preset).needsAddresses === true;
}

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
 * @param ref register name (SunSpec, e.g. "ChaState"), address, or alternatives (first found counts)
 * @param addresses addresses from the objects
 * @returns the id of "<folder>.<anything>_<name>" or of the register at the address directly in the folder,
 *   undefined if missing
 */
function register(values: Values, folder: string, ref: RegisterRef, addresses: Addresses = {}): string | undefined {
    if (typeof ref !== 'string' && typeof ref !== 'number') {
        for (const r of ref) {
            const id = register(values, folder, r, addresses);
            if (id) {
                return id;
            }
        }
        return undefined;
    }
    const prefix = `${folder}.`;
    return Object.keys(values).find(
        id =>
            id.startsWith(prefix) &&
            !id.slice(prefix.length).includes('.') &&
            (typeof ref === 'number' ? isAddress(id, ref, addresses) : id.endsWith(`_${ref}`)),
    );
}

/**
 * @param preset preset id
 * @param device base id chosen on the settings page
 * @returns further state patterns resolvePreset needs besides `<device>.*` (e.g. values of another folder)
 */
export function presetExtraPatterns(preset: PresetId, device: string): string[] {
    return presetDefinition(preset).extraPatterns?.(device) ?? [];
}

/**
 * @param preset preset id
 * @returns the state pattern that finds the devices of the preset (one state per device)
 */
export function presetPattern(preset: PresetId): string {
    return presetDefinition(preset).pattern;
}

/**
 * @param def template
 * @param id state matching its pattern
 * @param addresses register address per state (modbus objects)
 * @returns the device the state belongs to, undefined if it is none
 */
function deviceChoice(def: PresetDefinition, id: string, addresses: Addresses): Choice | undefined {
    const m = def.devices;
    if ('suffix' in m) {
        if (!id.endsWith(m.suffix)) {
            return undefined;
        }
        const base = id.slice(0, -m.suffix.length);
        return { label: base, value: base };
    }
    if (!MODBUS_ID.test(id) || !m.modbusRegister(id, addresses)) {
        return undefined;
    }
    const base = id.slice(0, id.lastIndexOf('.'));
    return { label: `${base} (${def.name})`, value: base };
}

/**
 * @param preset preset id
 * @param found states matching presetPattern
 * @param addresses register address per state (modbus objects), for presets that find registers by address
 * @returns devices for the settings page (value = the device's base id)
 */
export function presetChoices(preset: PresetId, found: Values, addresses: Addresses = {}): Choice[] {
    const def = presetDefinition(preset);
    const out: Choice[] = [];
    for (const id of Object.keys(found).sort()) {
        const c = deviceChoice(def, id, addresses);
        if (c) {
            out.push(c);
        }
    }
    return out;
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

/** Thrown by PresetContext.fail: ends resolve with an error result. */
class PresetError extends Error {}

/**
 * @param ref register name, address or alternatives
 * @returns how a missing register is named in the error ("34002 or 32104")
 */
function registerLabel(ref: RegisterRef): string {
    return typeof ref === 'string' || typeof ref === 'number' ? String(ref) : ref.map(String).join(' or ');
}

/**
 * @param device base id chosen on the settings page
 * @param values states of the device's adapter instance
 * @param factors factor the device's adapter applies per state id
 * @param addresses register address per state (modbus objects)
 * @param warnings list the warnings are added to
 * @returns the helpers for resolve
 */
function presetContext(
    device: string,
    values: Values,
    factors: Record<string, number>,
    addresses: Addresses,
    warnings: string[],
): PresetContext {
    const fail = (error: string): never => {
        throw new PresetError(error);
    };
    const has = (id: string | undefined): boolean => !!id && id in values;
    const reg = (ref: RegisterRef): string | undefined => register(values, device, ref, addresses);
    return {
        device,
        instance: instanceOf(device),
        values,
        has,
        optional: id => (has(id) ? id : ''),
        need: id => (has(id) ? id : fail(`${id} not found`)),
        find: test => Object.keys(values).find(test),
        known: id => (id ? (values[id]?.val ?? undefined) : undefined),
        register: reg,
        registers: <K extends string>(refs: Record<K, RegisterRef>): Record<K, string> => {
            const out = {} as Record<K, string>;
            const missing: string[] = [];
            for (const key of Object.keys(refs) as K[]) {
                const id = reg(refs[key]);
                if (id) {
                    out[key] = id;
                } else {
                    missing.push(registerLabel(refs[key]));
                }
            }
            return missing.length ? fail(`${device}: register(s) ${missing.join(', ')} not found`) : out;
        },
        sunSpecScale: (id, sfName) => sunSpecScale(values, device, id, sfName, factors),
        unscaled: id => (factors[id] ?? 1) === 1,
        fail,
        warn: t => {
            warnings.push(t);
        },
    };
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
