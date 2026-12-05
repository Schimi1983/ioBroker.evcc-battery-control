/**
 * Finds devices and evcc in the object tree, for the selection lists of the settings page. Only reads states the
 * settings page asks for; nothing here is used by the control.
 */

/** One entry of a selection list. */
export interface Choice {
    label: string;
    value: string;
}

/**
 * Finds Zendure devices in the MQTT discovery of the app of all MQTT instances.
 *
 * @param configs states <mqtt instance>.homeassistant.select.<id>_acMode.config
 * @returns choices with the value "<MQTT folder>.<device id>", e.g. "mqtt.2.Zendure.ANACVCDLP272418"
 */
export function zendureChoices(configs: Record<string, ioBroker.State | null | undefined>): Choice[] {
    const result: Choice[] = [];
    for (const [id, state] of Object.entries(configs)) {
        if (!state || typeof state.val !== 'string') {
            continue;
        }
        try {
            const c = JSON.parse(state.val) as { stat_t?: unknown; dev?: { ids?: string | string[]; mdl?: string } };
            // stat_t: <prefix>/select/<device id>/acMode - the prefix is the folder below the MQTT instance.
            const m = typeof c.stat_t === 'string' ? /^(.+)\/select\/([^/]+)\/acMode$/.exec(c.stat_t) : null;
            if (!m?.[1] || !m[2]) {
                continue;
            }
            const instance = id.split('.').slice(0, 2).join('.');
            const value = `${instance}.${m[1].replace(/\//g, '.')}.${m[2]}`;
            const model = typeof c.dev?.mdl === 'string' ? c.dev.mdl : 'Zendure';
            result.push({ label: `${model} – ${m[2]} (${instance})`, value });
        } catch {
            // not a valid discovery message - ignore
        }
    }
    return result.sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Finds Zendure devices that report to an own MQTT broker ("cloud replacement").
 *
 * @param states states <mqtt instance>.<productKey>.<deviceId>.properties.report
 * @returns choices with the value "<MQTT instance>.<productKey>.<deviceId>", e.g. "mqtt.3.2Qe7C9.AbCd1234"
 */
export function zendureIotChoices(states: Record<string, ioBroker.State | null | undefined>): Choice[] {
    const result: Choice[] = [];
    for (const id of Object.keys(states)) {
        const m = /^([^.]+\.\d+)\.([^.]+)\.([^.]+)\.properties\.report$/.exec(id);
        if (!m || m[2] === 'iot') {
            continue;
        }
        result.push({ label: `Zendure ${m[2]} – ${m[3]} (own broker, ${m[1]})`, value: `${m[1]}.${m[2]}.${m[3]}` });
    }
    return result.sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Splits the value of a Zendure selection into MQTT folder and device id.
 *
 * @param device "<MQTT folder>.<device id>"
 * @returns MQTT folder and device id, both "" if the value is empty
 */
export function splitZendureDevice(device: string): { mqttBase: string; deviceId: string } {
    const v = (device || '').trim().replace(/\.$/, '');
    const i = v.lastIndexOf('.');
    return i > 0 ? { mqttBase: v.substring(0, i), deviceId: v.substring(i + 1) } : { mqttBase: '', deviceId: '' };
}

/**
 * Finds evcc instances published via MQTT (their grid power).
 *
 * @param states states matching *.site.grid.power
 * @returns choices with the evcc folder, e.g. "mqtt.1.evcc"
 */
export function evccChoices(states: Record<string, ioBroker.State | null | undefined>): Choice[] {
    return Object.keys(states)
        .filter(id => id.endsWith('.site.grid.power'))
        .map(id => id.substring(0, id.length - '.site.grid.power'.length))
        .sort()
        .map(base => ({ label: base, value: base }));
}

/**
 * Finds the batteries evcc knows.
 *
 * @param states states matching <evcc folder>.site.battery.devices.*.*
 * @param base evcc folder
 * @returns choices with the battery number as value
 */
export function evccBatteryChoices(states: Record<string, ioBroker.State | null | undefined>, base: string): Choice[] {
    const prefix = `${base}.site.battery.devices.`;
    const found = new Map<number, string>();
    for (const [id, state] of Object.entries(states)) {
        if (!id.startsWith(prefix)) {
            continue;
        }
        const [index, field] = id.substring(prefix.length).split('.');
        const n = Number(index);
        if (!Number.isInteger(n) || n < 1) {
            continue;
        }
        if (!found.has(n)) {
            found.set(n, '');
        }
        if (field === 'title' && state && typeof state.val === 'string' && state.val) {
            found.set(n, state.val);
        }
    }
    return [...found.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([n, title]) => ({ label: title ? `${n} – ${title}` : String(n), value: String(n) }));
}

/** Kind of a grid meter found in the object tree. */
export type GridMeterKind = 'pulse' | 'smartmeter' | 'shelly' | 'evcc';

/** A grid power state found in the object tree. */
export interface GridMeter {
    /** state id */
    id: string;
    kind: GridMeterKind;
    /** language-neutral description for the settings page */
    label: string;
}

/** States read for the grid meter search, by source. */
export interface GridMeterStates {
    /** tibberlink.*.LocalPulse.*.Power */
    pulse: Record<string, ioBroker.State | null | undefined>;
    /** smartmeter.*.1-0:16_7_0__255.value */
    smartmeter: Record<string, ioBroker.State | null | undefined>;
    /** shelly.*.Total.InstantPower and shelly.*.EM*.TotalActivePower */
    shelly: Record<string, ioBroker.State | null | undefined>;
    /** shelly.*.<device>.name */
    shellyNames: Record<string, ioBroker.State | null | undefined>;
    /** <evcc folder>.site.grid.power */
    evcc: Record<string, ioBroker.State | null | undefined>;
}

/** A meter whose value did not change for this long is not offered (unplugged, adapter stopped, old objects). */
export const GRID_METER_MAX_AGE_MS = 10 * 60_000;

/**
 * Finds states that carry the power at the grid connection as one signed value (positive = import).
 * Only sources whose meaning is fixed by the adapter that writes them; e.g. single-phase Shelly EM (often
 * on one circuit) or Modbus registers (named by the user) are left out on purpose.
 *
 * @param s states by source
 * @param now current time in ms
 * @returns meters, best first: Tibber Pulse (local), smart meter reader, Shelly 3EM, evcc
 */
export function gridMeterCandidates(s: GridMeterStates, now: number): GridMeter[] {
    const fresh = (state: ioBroker.State | null | undefined): boolean =>
        !!state &&
        typeof state.val === 'number' &&
        Number.isFinite(state.val) &&
        now - state.ts < GRID_METER_MAX_AGE_MS;
    const result: GridMeter[] = [];
    for (const [id, state] of Object.entries(s.pulse)) {
        if (/^tibberlink\.\d+\.LocalPulse\.\d+\.Power$/.test(id) && fresh(state)) {
            result.push({ id, kind: 'pulse', label: `Tibber Pulse (${id})` });
        }
    }
    for (const [id, state] of Object.entries(s.smartmeter)) {
        if (/^smartmeter\.\d+\.1-0:16_7_0__255\.value$/.test(id) && fresh(state)) {
            result.push({ id, kind: 'smartmeter', label: `Smartmeter (${id})` });
        }
    }
    for (const [id, state] of Object.entries(s.shelly)) {
        const m = /^(shelly\.\d+\.[^.]+)\.(?:Total\.InstantPower|EM\d+\.TotalActivePower)$/.exec(id);
        if (!m?.[1] || !fresh(state)) {
            continue;
        }
        const name = s.shellyNames[`${m[1]}.name`]?.val;
        const label = typeof name === 'string' && name.trim() ? `Shelly 3EM "${name.trim()}"` : 'Shelly 3EM';
        result.push({ id, kind: 'shelly', label: `${label} (${id})` });
    }
    for (const [id, state] of Object.entries(s.evcc)) {
        if (id.endsWith('.site.grid.power') && fresh(state)) {
            result.push({ id, kind: 'evcc', label: `evcc (${id})` });
        }
    }
    const order: GridMeterKind[] = ['pulse', 'smartmeter', 'shelly', 'evcc'];
    return result.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.id.localeCompare(b.id));
}

/**
 * Picks the grid meter to enter automatically. Only when the choice is unambiguous: one Tibber Pulse (it always
 * sits at the utility meter), otherwise exactly one smart meter reader or Shelly 3EM. evcc's grid value is never
 * picked - it is updated only every evcc cycle (often 10-30 s), too slow for zero feed-in.
 *
 * @param meters result of gridMeterCandidates
 * @returns the meter, or undefined
 */
export function pickGridMeter(meters: GridMeter[]): GridMeter | undefined {
    const pulse = meters.filter(m => m.kind === 'pulse');
    if (pulse.length) {
        return pulse.length === 1 ? pulse[0] : undefined;
    }
    const direct = meters.filter(m => m.kind === 'smartmeter' || m.kind === 'shelly');
    return direct.length === 1 ? direct[0] : undefined;
}
