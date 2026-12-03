/**
 * Properties and controls of a Zendure device on an own MQTT broker.
 *
 * The device reports all its values as one JSON ("properties"). They appear unchanged under
 * devices.<name>.properties.<key>, named as the device sends them, so new firmware values show up without an adapter
 * update. Only a few known values get a unit, a role and a conversion.
 *
 * The control set and its value ranges follow maxclaudi's adapter (forum: Zendure zenSDK lokal API). It is the same
 * on all Zendure devices and has hardly changed in two years.
 */

/** Description of a known value. */
export interface PropertyMeta {
    /** ioBroker state type */
    type: 'number' | 'boolean' | 'string';
    /** official ioBroker role */
    role: string;
    unit?: string;
    /** shown value = raw value × factor */
    factor?: number;
    min?: number;
    max?: number;
    states?: Record<string, string>;
}

/** A writable value of the device. */
export interface ControlDef extends PropertyMeta {
    /** property name of the device (also the state name) */
    key: string;
    /** short description (English, the device keys are English as well) */
    desc: string;
    /** the control writes this value itself; changing it by hand only works while the control is off */
    locked: boolean;
}

const POWER = { type: 'number', role: 'value.power', unit: 'W' } as const;

/** Known report values; everything else is created as plain value with the raw number. */
export const PROPERTY_META: Record<string, PropertyMeta> = {
    electricLevel: { type: 'number', role: 'value.battery', unit: '%' },
    solarInputPower: POWER,
    packInputPower: POWER,
    outputPackPower: POWER,
    outputHomePower: POWER,
    gridInputPower: POWER,
    inputLimit: POWER,
    outputLimit: POWER,
    chargeMaxLimit: POWER,
    inverseMaxPower: POWER,
    // the device counts in 0.1 % (95 % = 950)
    minSoc: { type: 'number', role: 'value', unit: '%', factor: 0.1 },
    socSet: { type: 'number', role: 'value', unit: '%', factor: 0.1 },
    remainOutTime: { type: 'number', role: 'value', unit: 'min' },
};

/** Text of acMode. */
const AC_MODES = { 1: 'charge', 2: 'discharge' };

/** Writable values below devices.<name>.control. */
export const CONTROLS: ControlDef[] = [
    {
        key: 'acMode',
        desc: 'AC mode: 1 = charge, 2 = discharge to the home grid',
        type: 'number',
        role: 'level',
        states: AC_MODES,
        min: 1,
        max: 2,
        locked: true,
    },
    {
        key: 'inputLimit',
        desc: 'Charge power',
        type: 'number',
        role: 'level',
        unit: 'W',
        min: 0,
        locked: true,
    },
    {
        key: 'outputLimit',
        desc: 'Discharge power to the home grid',
        type: 'number',
        role: 'level',
        unit: 'W',
        min: 0,
        locked: true,
    },
    {
        key: 'setAutoInputOutputLimit',
        desc: 'Power: negative = charge, positive = discharge (sets acMode and the limit)',
        type: 'number',
        role: 'level',
        unit: 'W',
        locked: true,
    },
    {
        key: 'chargeMaxLimit',
        desc: 'Maximum charge power',
        type: 'number',
        role: 'level',
        unit: 'W',
        min: 0,
        locked: false,
    },
    {
        key: 'inverseMaxPower',
        desc: 'Maximum output power of the inverter',
        type: 'number',
        role: 'level',
        unit: 'W',
        min: 200,
        locked: false,
    },
    {
        key: 'minSoc',
        desc: 'Discharge limit',
        type: 'number',
        role: 'level.battery.min',
        unit: '%',
        factor: 0.1,
        min: 5,
        max: 95,
        locked: false,
    },
    {
        key: 'socSet',
        desc: 'Charge limit',
        type: 'number',
        role: 'level.battery.max',
        unit: '%',
        factor: 0.1,
        min: 6,
        max: 100,
        locked: false,
    },
    {
        key: 'gridReverse',
        desc: 'Reverse flow: 0 = disabled, 1 = allowed, 2 = forbidden',
        type: 'number',
        role: 'level',
        states: { 0: 'disabled', 1: 'allowed', 2: 'forbidden' },
        min: 0,
        max: 2,
        locked: false,
    },
    {
        key: 'gridOffMode',
        desc: 'Off-grid mode: 0 = normal, 1 = economic, 2 = off',
        type: 'number',
        role: 'level',
        states: { 0: 'normal', 1: 'economic', 2: 'off' },
        min: 0,
        max: 2,
        locked: false,
    },
    {
        key: 'batCalTime',
        desc: 'Start of the battery calibration in minutes after midnight (0-1439)',
        type: 'number',
        role: 'level',
        unit: 'min',
        min: 0,
        max: 1439,
        locked: false,
    },
    { key: 'lampSwitch', desc: 'Lamp', type: 'boolean', role: 'switch.light', locked: false },
    { key: 'setFanmode', desc: 'Fan', type: 'boolean', role: 'switch', locked: false },
    {
        key: 'setFanspeed',
        desc: 'Fan speed: 0 = auto, 1 = 1st gear, 2 = 2nd gear',
        type: 'number',
        role: 'level',
        states: { 0: 'auto', 1: '1st gear', 2: '2nd gear' },
        min: 0,
        max: 2,
        locked: false,
    },
];

/**
 * Values that are shown but must not be changed here:
 * - smartMode: switched on by the adapter, otherwise every change goes to the flash of the device
 * - gridStandard: set in the instance settings and sent at every start
 * - setLocalAPIEnable: switching it off would cut the connection to the device
 */
export const READ_ONLY_CONTROLS = ['smartMode', 'gridStandard', 'setLocalAPIEnable'];

/**
 * @param v raw value
 * @returns the number or NaN
 */
function num(v: unknown): number {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : NaN;
}

/**
 * @param v number
 * @returns v without floating point noise (0.1 × 755 = 75.5, not 75.50000000000001)
 */
function clean(v: number): number {
    return Math.round(v * 1000) / 1000;
}

/**
 * Value of a report property as shown in ioBroker.
 *
 * @param key property name
 * @param raw value from the report
 * @param meta known description, if any
 * @returns state value, undefined for objects and arrays
 */
export function displayValue(
    key: string,
    raw: unknown,
    meta: PropertyMeta | undefined = PROPERTY_META[key],
): ioBroker.StateValue | undefined {
    if (meta?.type === 'boolean') {
        const n = num(raw);
        return Number.isNaN(n) ? undefined : n !== 0;
    }
    if (meta?.factor !== undefined) {
        const n = num(raw);
        return Number.isNaN(n) ? undefined : clean(n * meta.factor);
    }
    if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') {
        return raw;
    }
    return raw === null ? null : undefined;
}

/**
 * Converts a written control value into the value the device expects.
 *
 * @param def control
 * @param val written value
 * @returns raw device value or an error text
 */
export function deviceValue(def: ControlDef, val: ioBroker.StateValue): number | string {
    let n: number;
    if (def.type === 'boolean') {
        n = val === true || val === 1 || val === '1' || String(val).toLowerCase() === 'true' ? 1 : 0;
        return n;
    }
    n = num(val);
    if (Number.isNaN(n)) {
        return `"${String(val)}" is no number`;
    }
    if ((def.min !== undefined && n < def.min) || (def.max !== undefined && n > def.max)) {
        return `${n} is outside ${def.min ?? '…'}-${def.max ?? '…'}`;
    }
    if (def.states && !(String(n) in def.states)) {
        return `${n} is no valid value (${Object.keys(def.states).join(', ')})`;
    }
    return def.factor !== undefined ? Math.round(n / def.factor) : Math.round(n);
}

/**
 * @param key property name
 * @param raw sample value
 * @returns common part of the property object
 */
export function propertyCommon(key: string, raw: unknown): Partial<ioBroker.StateCommon> {
    const meta = PROPERTY_META[key];
    const common: Partial<ioBroker.StateCommon> = {
        name: key,
        read: true,
        write: false,
        type: meta?.type ?? (typeof raw === 'number' ? 'number' : typeof raw === 'boolean' ? 'boolean' : 'string'),
        role: meta?.role ?? (typeof raw === 'number' ? 'value' : typeof raw === 'boolean' ? 'indicator' : 'text'),
    };
    if (meta?.unit) {
        common.unit = meta.unit;
    }
    return common;
}

/**
 * @param def control
 * @returns common part of the control object
 */
export function controlCommon(def: ControlDef): Partial<ioBroker.StateCommon> {
    const common: Partial<ioBroker.StateCommon> = {
        name: def.locked ? `${def.desc} (only while the control is off)` : def.desc,
        read: true,
        write: true,
        type: def.type,
        role: def.role,
    };
    if (def.unit) {
        common.unit = def.unit;
    }
    if (def.min !== undefined) {
        common.min = def.min;
    }
    if (def.max !== undefined) {
        common.max = def.max;
    }
    if (def.states) {
        common.states = def.states;
    }
    return common;
}

/**
 * Current value of a control from the report.
 *
 * @param def control
 * @param props properties of the last reports
 * @returns value, undefined if not reported
 */
export function controlValue(def: ControlDef, props: ReadonlyMap<string, unknown>): ioBroker.StateValue | undefined {
    if (def.key === 'setAutoInputOutputLimit') {
        const mode = num(props.get('acMode'));
        const input = num(props.get('inputLimit'));
        const output = num(props.get('outputLimit'));
        if (mode === 1 && !Number.isNaN(input)) {
            return -input;
        }
        if (mode === 2 && !Number.isNaN(output)) {
            return output;
        }
        return undefined;
    }
    return props.has(def.key) ? displayValue(def.key, props.get(def.key), def) : undefined;
}
