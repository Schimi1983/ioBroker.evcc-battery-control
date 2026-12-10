import type { StateCache } from './stateCache';

/**
 * A battery that regulates itself (e.g. a house battery on a hybrid inverter with its own meter). The adapter only
 * reads it and never writes to it; it decides when the batteries the adapter controls may charge or discharge.
 */
export interface ObservedConfig {
    name: string;
    /** State of charge [%]. */
    socId: string;
    /** Factor from the read value to percent (SunSpec scale factor), missing = 1. */
    socScale?: number;
    /** "signed": one state + charge / − discharge; "split": one state each for charge and discharge power. */
    powerMode: 'signed' | 'split';
    /** Measured power (signed mode), optional. */
    powerId: string;
    powerInvert: boolean;
    /** Measured charge / discharge power (split mode), optional. */
    powerChargeId: string;
    powerDischargeId: string;
    /** The controlled batteries may charge once this battery has reached this SoC [%]. */
    chargeFromSoc: number;
    /** The controlled batteries may discharge once this battery has dropped to this SoC [%]. */
    dischargeAtSoc: number;
    /** Hysteresis for both thresholds [%]. */
    hysteresis: number;
    /** info.connection of the adapter instance that delivers the values ("" = none known). */
    connectionId: string;
}

/** Readings of an observed battery in one cycle. */
export interface ObservedReading {
    name: string;
    /** False if the values are missing or the delivering adapter is disconnected. */
    online: boolean;
    soc: number;
    /** + charge / − discharge [W], NaN if not measured. */
    powerW: number;
}

/** Default thresholds of a new observed battery. */
export const OBSERVED_DEFAULTS = { chargeFromSoc: 95, dischargeAtSoc: 10, hysteresis: 3 } as const;

/**
 * Reads one observed battery from the cache.
 */
export class ObservedBattery {
    /**
     * @param cfg settings
     * @param cache state cache
     */
    public constructor(
        public readonly cfg: ObservedConfig,
        private readonly cache: StateCache,
    ) {}

    /** @returns the foreign state ids to subscribe */
    public stateIds(): string[] {
        const c = this.cfg;
        const power = c.powerMode === 'split' ? [c.powerChargeId, c.powerDischargeId] : [c.powerId];
        return [c.socId, ...power, c.connectionId].filter(id => !!id);
    }

    /** @returns true if the power of the battery is measured */
    public get measuresPower(): boolean {
        const c = this.cfg;
        return c.powerMode === 'split' ? !!c.powerChargeId && !!c.powerDischargeId : !!c.powerId;
    }

    /** @returns the readings of this cycle */
    public read(): ObservedReading {
        const c = this.cfg;
        const scale = Number(c.socScale) > 0 ? Number(c.socScale) : 1;
        const soc = this.cache.num(c.socId, NaN) * scale;
        let powerW = NaN;
        if (this.measuresPower) {
            powerW =
                c.powerMode === 'split'
                    ? Math.abs(this.cache.num(c.powerChargeId, NaN)) - Math.abs(this.cache.num(c.powerDischargeId, NaN))
                    : this.cache.num(c.powerId, NaN) * (c.powerInvert ? -1 : 1);
        }
        const connected =
            !c.connectionId || !this.cache.exists(c.connectionId) || this.cache.bool(c.connectionId, true);
        const online =
            connected &&
            Number.isFinite(soc) &&
            soc >= 0 &&
            soc <= 100 &&
            (!this.measuresPower || Number.isFinite(powerW));
        return { name: c.name, online, soc, powerW };
    }
}

/** What the controlled batteries may do in this cycle. */
export interface Gate {
    /** Charging from surplus allowed. */
    charge: boolean;
    /** Discharging allowed. */
    discharge: boolean;
    /**
     * Added to the grid power the controller works with [W]: discharging of an observed battery counts as import
     * while the controlled batteries charge, its charging as export while they discharge - so the controlled
     * batteries never take energy from the observed one or push energy into it.
     */
    gridCorrectionW: number;
    /** Plain text for status.info, "" without observed batteries. */
    note: string;
}

/**
 * Decides from the observed batteries when the controlled batteries may charge or discharge: charge only when all
 * observed batteries are (nearly) full, discharge only when all are (nearly) empty, each with hysteresis.
 */
export class Coordinator {
    private chargeOpen = false;
    private dischargeOpen = false;
    private last: ObservedReading[] = [];

    /** @param observed observed batteries */
    public constructor(private readonly observed: ObservedBattery[]) {}

    /** @returns true if there is at least one observed battery */
    public get active(): boolean {
        return this.observed.length > 0;
    }

    /** @returns the foreign state ids to subscribe */
    public stateIds(): string[] {
        return this.observed.flatMap(o => o.stateIds());
    }

    /** @returns the readings of the last update */
    public readings(): ObservedReading[] {
        return this.last;
    }

    /** @returns the gate for this cycle */
    public update(): Gate {
        if (!this.observed.length) {
            return { charge: true, discharge: true, gridCorrectionW: 0, note: '' };
        }
        this.last = this.observed.map(o => o.read());
        const offline = this.last.filter(r => !r.online);
        if (offline.length) {
            this.chargeOpen = false;
            this.dischargeOpen = false;
            return {
                charge: false,
                discharge: false,
                gridCorrectionW: 0,
                note: `no current values of ${offline.map(r => r.name).join(', ')} - batteries stay at 0 W`,
            };
        }
        const all = (f: (r: ObservedReading, c: ObservedConfig) => boolean): boolean =>
            this.last.every((r, i) => f(r, this.observed[i].cfg));
        const any = (f: (r: ObservedReading, c: ObservedConfig) => boolean): boolean =>
            this.last.some((r, i) => f(r, this.observed[i].cfg));
        if (!this.chargeOpen && all((r, c) => r.soc >= c.chargeFromSoc)) {
            this.chargeOpen = true;
        } else if (this.chargeOpen && any((r, c) => r.soc < c.chargeFromSoc - c.hysteresis)) {
            this.chargeOpen = false;
        }
        if (!this.dischargeOpen && all((r, c) => r.soc <= c.dischargeAtSoc)) {
            this.dischargeOpen = true;
        } else if (this.dischargeOpen && any((r, c) => r.soc > c.dischargeAtSoc + c.hysteresis)) {
            this.dischargeOpen = false;
        }
        const measured = this.last.filter(r => Number.isFinite(r.powerW));
        const observedDischargeW = measured.reduce((s, r) => s + Math.max(0, -r.powerW), 0);
        const observedChargeW = measured.reduce((s, r) => s + Math.max(0, r.powerW), 0);
        const gridCorrectionW = (this.chargeOpen ? observedDischargeW : 0) - (this.dischargeOpen ? observedChargeW : 0);
        const names = this.last.map(r => `${r.name} ${Math.round(r.soc)} %`).join(', ');
        const note = this.chargeOpen
            ? `${names}: charging allowed`
            : this.dischargeOpen
              ? `${names}: discharging allowed`
              : `${names}: waiting (regulates itself)`;
        return { charge: this.chargeOpen, discharge: this.dischargeOpen, gridCorrectionW, note };
    }
}
