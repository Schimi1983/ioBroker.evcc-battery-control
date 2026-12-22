/** Updates kept per queued state at most. */
const MAX_QUEUE = 50;

/** A cached foreign state. */
export interface CachedState {
    val: ioBroker.StateValue;
    ts: number;
    lc: number;
    ack: boolean;
}

/**
 * Read access to foreign states for the control cycle.
 *
 * The cycle runs every 2 s and reads 20–30 states per device. Reading them from the states DB each time would
 * cost one round trip per value, so all used states are subscribed once and kept in memory; the cycle reads
 * synchronously from here.
 */
export class StateCache {
    private readonly states = new Map<string, CachedState>();
    /** States whose every update is kept until drained (see queue). */
    private readonly queues = new Map<string, CachedState[]>();

    /**
     * Stores a state (from the initial read or a stateChange event).
     *
     * @param id full state id
     * @param state the state, null/undefined if it was deleted
     */
    public update(id: string, state: ioBroker.State | null | undefined): void {
        if (!state) {
            this.states.delete(id);
            return;
        }
        const entry = { val: state.val, ts: state.ts, lc: state.lc, ack: state.ack };
        this.states.set(id, entry);
        const q = this.queues.get(id);
        if (q) {
            q.push(entry);
            // Bounded: a reader that stops draining must not grow memory without end.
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
    public queue(id: string): void {
        if (!this.queues.has(id)) {
            this.queues.set(id, []);
        }
    }

    /**
     * @param id full state id registered with queue()
     * @returns the updates since the last call, oldest first
     */
    public drain(id: string): CachedState[] {
        const q = this.queues.get(id);
        if (!q?.length) {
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
    public setLocal(id: string, val: ioBroker.StateValue): void {
        const now = Date.now();
        const old = this.states.get(id);
        this.states.set(id, { val, ts: now, lc: old && old.val === val ? old.lc : now, ack: false });
    }

    /**
     * @param id full state id
     * @returns the cached state or null if it does not exist
     */
    public get(id: string): CachedState | null {
        return this.states.get(id) ?? null;
    }

    /**
     * @param id full state id
     * @returns true if the state exists (it may still have the value null)
     */
    public exists(id: string): boolean {
        return this.states.has(id);
    }

    /**
     * @param id full state id
     * @param fallback value if the state is missing or not numeric
     * @returns the value as number
     */
    public num(id: string, fallback = 0): number {
        const s = this.states.get(id);
        if (!s || s.val === null || s.val === undefined) {
            return fallback;
        }
        const n = typeof s.val === 'number' ? s.val : parseFloat(String(s.val));
        return Number.isFinite(n) ? n : fallback;
    }

    /**
     * @param id full state id
     * @returns the value as text, "" if missing (0 and "" are valid values)
     */
    public text(id: string): string {
        const s = this.states.get(id);
        return s && s.val !== null && s.val !== undefined ? String(s.val) : '';
    }

    /**
     * Reads a switch; a missing state gives the fallback, so a deleted state doesn't silently change the operation.
     *
     * @param id full state id
     * @param fallback value if the state is missing
     * @returns the value as boolean (also accepts "false"/"0" as text)
     */
    public bool(id: string, fallback: boolean): boolean {
        const s = this.states.get(id);
        if (!s || s.val === null || s.val === undefined) {
            return fallback;
        }
        return s.val !== false && s.val !== 0 && s.val !== 'false' && s.val !== '0';
    }

    /**
     * @param id full state id
     * @returns timestamp of the last update, 0 if missing
     */
    public ts(id: string): number {
        return this.states.get(id)?.ts ?? 0;
    }
}

/** Logging with deduplication, shared by controller and drivers. */
export interface ControlLog {
    /** Event line (a few per hour). */
    info(msg: string): void;
    /** Debug line, only logged when it differs from the last one with the same key. */
    debug(key: string, msg: string): void;
    /** Optional: false while debug lines are not logged, so callers can skip building them. */
    debugEnabled?(): boolean;
    /**
     * Warning only when it changes; "" clears it and logs the optional all-clear text.
     *
     * @param key category
     * @param msg warning or "" for resolved
     * @param resolved text logged when the warning is resolved
     */
    warn(key: string, msg: string, resolved?: string): void;
}

/** What drivers and controller need from the adapter. */
export interface ControlIo {
    cache: StateCache;
    log: ControlLog;
    /**
     * Writes a foreign state as command (ack = false) and notes it in the cache.
     *
     * @param id full state id
     * @param val value
     */
    write(id: string, val: ioBroker.StateValue): void;
}

/**
 * Converts a value to the type of the target state, so js-controller does not warn about a wrong type (e.g. the
 * MQTT adapter creates Zendure's inputLimit.set as number, other setups as string).
 *
 * @param val value to write
 * @param type common.type of the target object
 * @returns the converted value, or the value as it is if it cannot be converted
 */
export function asStateType(val: ioBroker.StateValue, type: string): ioBroker.StateValue {
    if (val === null) {
        return val;
    }
    if (type === 'number' && typeof val !== 'number') {
        const n = typeof val === 'boolean' ? Number(val) : Number(String(val).trim());
        return String(val).trim() !== '' && Number.isFinite(n) ? n : val;
    }
    if (type === 'string' && typeof val !== 'string') {
        return String(val);
    }
    if (type === 'boolean' && typeof val !== 'boolean') {
        const t = String(val).trim().toLowerCase();
        return ['true', '1', 'on'].includes(t) ? true : ['false', '0', 'off'].includes(t) ? false : val;
    }
    return val;
}

/**
 * Decides how a command for a foreign state goes out: if the object of an MQTT adapter state is missing, the MQTT
 * adapter would not publish a written value, so the value is sent as MQTT message with the topic taken from the id.
 *
 * @param id full state id
 * @param type common.type of the target object, or 'missing' if the object does not exist
 * @returns MQTT instance and topic for sendMessage2Client, or null to write the state normally
 */
export function mqttPublishTarget(id: string, type: string): { instance: string; topic: string } | null {
    if (type !== 'missing') {
        return null;
    }
    const m = /^(mqtt\.\d+)\.(.+)$/.exec(id);
    return m?.[1] && m[2] ? { instance: m[1], topic: m[2].replace(/\./g, '/') } : null;
}
