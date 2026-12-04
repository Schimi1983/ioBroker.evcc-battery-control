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
