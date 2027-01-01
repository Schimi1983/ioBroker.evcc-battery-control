import type { ControlParams } from './params';

/** Result of the grid sensor check; an empty key means plausible. */
export interface GridFault {
    key: '' | 'NO_VALUE' | 'STANDSTILL' | 'DIVERGENCE' | 'INVERTED';
    msg: string;
}

const OK: GridFault = { key: '', msg: '' };

/**
 * Checks the grid sensor for a standstill with a cause and for divergence from a second measurement (evcc).
 * Without a plausible measurement the controller only sets fixed targets (0 W, grid charging, grid discharging),
 * because a frozen value would otherwise keep the last charge or discharge power running for good.
 */
export class GridWatchdog {
    private lastVal = NaN;
    private lastChangeMs = 0;
    /** True once the sensor delivered a new value after the start. */
    private changeSeen = false;
    private actorAtLastChange = 0;
    /** Last time the batteries still ran at about the power of the last new value [ms]. */
    private actorCalmMs = 0;
    private divergingSinceMs = 0;
    private invertedSinceMs = 0;
    private lastKey: GridFault['key'] = '';

    /** @param params tuning */
    public constructor(private readonly params: ControlParams) {}

    /**
     * Resets the standstill timer, e.g. at the start.
     *
     * @param now current time [ms]
     */
    public reset(now: number): void {
        this.lastChangeMs = now;
        this.actorCalmMs = now;
    }

    /**
     * @param gridW measured grid power (NaN = no valid value)
     * @param appliedW battery power commanded in the last cycle
     * @param refW second measurement of the grid power (NaN = not available or outdated)
     * @param now current time [ms]
     * @returns the finding
     */
    public check(gridW: number, appliedW: number, refW: number, now: number): GridFault {
        const result = this.evaluate(gridW, appliedW, refW, now);
        this.lastKey = result.key;
        return result;
    }

    /**
     * See check().
     *
     * @param gridW grid power
     * @param appliedW battery power of the last cycle
     * @param refW second measurement
     * @param now current time [ms]
     * @returns the finding
     */
    private evaluate(gridW: number, appliedW: number, refW: number, now: number): GridFault {
        if (Number.isNaN(gridW)) {
            return { key: 'NO_VALUE', msg: 'Grid sensor delivers no valid value' };
        }
        if (gridW !== this.lastVal) {
            // The age of the very first value is unknown (the adapter may start before the meter adapter), so the
            // actor movement check only applies from the first observed change on; gridDeadMs applies anyway.
            this.changeSeen = !Number.isNaN(this.lastVal);
            this.lastVal = gridW;
            this.lastChangeMs = now;
            this.actorAtLastChange = appliedW;
        }
        const stillMs = now - this.lastChangeMs;
        const actorDelta = this.changeSeen ? Math.abs(appliedW - this.actorAtLastChange) : 0;
        const p = this.params;
        // The meter can only show a movement of the batteries after it happened: in a quiet house a slow meter (or one
        // that reports changes only) may already have been still for a minute when the batteries start to move.
        if (stillMs === 0 || actorDelta <= p.gridStaleActorDeltaW) {
            this.actorCalmMs = now;
        }
        // In the fault state the actor stands at 0 W, so the movement check would report "plausible" right away
        // again (flapping). A detected standstill lasts until the sensor delivers a new value.
        if (this.lastKey === 'STANDSTILL' && stillMs > p.gridStaleMs) {
            return {
                key: 'STANDSTILL',
                msg: `Grid sensor unchanged at ${gridW} W for ${Math.round(stillMs / 1000)} s (waiting for a new value)`,
            };
        }
        if (now - this.actorCalmMs > p.gridStaleMs && actorDelta > p.gridStaleActorDeltaW) {
            return {
                key: 'STANDSTILL',
                msg: `Grid sensor unchanged at ${gridW} W for ${Math.round(stillMs / 1000)} s although the batteries changed by ${Math.round(actorDelta)} W`,
            };
        }
        if (stillMs > p.gridDeadMs) {
            return {
                key: 'STANDSTILL',
                msg: `Grid sensor delivered no new value for ${Math.round(stillMs / 60000)} min (unchanged at ${gridW} W)`,
            };
        }
        // A meter with the opposite sign makes the control run away (it charges while the house draws from the
        // grid). evcc measures the same connection, so a large value with the opposite sign there gives it away -
        // long before the divergence check below would.
        const opposite =
            !Number.isNaN(refW) &&
            Math.abs(refW) >= p.gridSignMinW &&
            Math.abs(gridW) >= p.gridSignMinW &&
            Math.sign(refW) !== Math.sign(gridW) &&
            Math.abs(refW + gridW) <= 0.3 * Math.max(Math.abs(refW), Math.abs(gridW));
        if (!opposite) {
            this.invertedSinceMs = 0;
        } else {
            if (this.invertedSinceMs === 0) {
                this.invertedSinceMs = now;
            }
            if (now - this.invertedSinceMs > p.gridSignPersistMs) {
                return {
                    key: 'INVERTED',
                    msg: `Grid sensor shows the opposite sign of evcc (meter ${Math.round(gridW)} W, evcc ${Math.round(refW)} W) - if import and export are swapped, tick "Invert" next to the grid meter in the settings`,
                };
            }
        }
        if (Number.isNaN(refW) || Math.abs(refW - gridW) <= p.gridRefMaxDiffW) {
            this.divergingSinceMs = 0;
            return OK;
        }
        if (this.divergingSinceMs === 0) {
            this.divergingSinceMs = now;
        }
        if (now - this.divergingSinceMs > p.gridFaultPersistMs) {
            return {
                key: 'DIVERGENCE',
                msg: `Grid sensor differs from evcc for ${Math.round((now - this.divergingSinceMs) / 1000)} s (meter ${Math.round(gridW)} W, evcc ${Math.round(refW)} W)`,
            };
        }
        return OK;
    }
}
