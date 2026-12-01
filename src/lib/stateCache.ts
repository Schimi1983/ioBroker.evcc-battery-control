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
        this.states.set(id, { val: state.val, ts: state.ts, lc: state.lc, ack: state.ack });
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
