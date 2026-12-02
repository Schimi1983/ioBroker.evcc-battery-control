import { SWITCH_THRESHOLD_MAX_W, SWITCH_THRESHOLD_MIN_W } from './params';

/** The parts of an ioBroker state the control states look at. */
export interface IncomingState {
    val: ioBroker.StateValue;
    ack: boolean;
    from: string;
}

/**
 * Tells whether a change of a control state is only the adapter's own confirmation.
 *
 * The MQTT adapter writes what evcc publishes (control.evccMode) with ack = true, so an acknowledged value is not
 * automatically an own one - only the source decides.
 *
 * @param state the changed state
 * @param namespace namespace of the adapter instance, e.g. "evcc-battery-control.0"
 * @returns true if the change can be ignored
 */
export function isOwnConfirmation(state: IncomingState, namespace: string): boolean {
    return state.ack && state.from === `system.adapter.${namespace}`;
}

/**
 * @param val state value
 * @returns the value as switch (false, 0, "false", "0" and null are off)
 */
export function parseSwitch(val: ioBroker.StateValue): boolean {
    return val !== false && val !== 0 && val !== 'false' && val !== '0' && val !== null;
}

/**
 * @param val state value in watts
 * @returns the threshold within the allowed range, 100 W for an invalid value
 */
export function parseSwitchThreshold(val: ioBroker.StateValue): number {
    const n = val === null || val === '' ? NaN : Number(val);
    return Number.isFinite(n) ? Math.max(SWITCH_THRESHOLD_MIN_W, Math.min(SWITCH_THRESHOLD_MAX_W, n)) : 100;
}

// evcc publishes numbers; names are accepted as well (e.g. set by hand or by a script).
const EVCC_MODE_BY_NAME: Record<string, number> = {
    normal: 1,
    hold: 2,
    holddischarge: 2,
    charge: 3,
    holdcharge: 4,
    discharge: 5,
};

/**
 * @param val battery mode from evcc as number (1-5) or name
 * @returns the mode number, 1 (normal) for an unknown value
 */
export function parseEvccMode(val: ioBroker.StateValue): number {
    const text = typeof val === 'string' ? val.trim().toLowerCase() : '';
    const n = text in EVCC_MODE_BY_NAME ? EVCC_MODE_BY_NAME[text] : Math.round(Number(val));
    return n >= 1 && n <= 5 ? n : 1;
}
