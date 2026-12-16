import type { ControlParams } from './params';
import type { DeviceStatus } from './types';

/**
 * Splits the total power across the devices.
 *
 * Small powers spread across many devices cost standby power and relay switches several times. So as few devices
 * as needed work (stageOn / stageOff), ordered by SoC: when charging the emptiest first, when discharging the
 * fullest first. With one device the result is exactly the total power.
 */
export class Distributor {
    private active = 0;
    private direction = 0;
    private order: number[] = [];

    /** @param params tuning */
    public constructor(private readonly params: ControlParams) {}

    /**
     * @param totalW total power (+ charge / − discharge)
     * @param status status of the devices (same order as the devices)
     * @param priorities priority per device (1 = first, 2 = normal, 3 = last); missing or all equal = no priority
     * @returns power per device (+ charge / − discharge); failed, full or empty devices get 0
     */
    public distribute(totalW: number, status: DeviceStatus[], priorities?: number[]): number[] {
        if (priorities && status.length > 1 && new Set(priorities.slice(0, status.length)).size > 1) {
            return this.byPriority(totalW, status, priorities);
        }
        return this.balanced(totalW, status);
    }

    /**
     * Priority: the batteries of the first group take what they can, only the rest goes to the next group - e.g.
     * a home battery first, an additional one only when the first is full (charging) or empty (discharging), or
     * when the power exceeds what the first can do. Within a group proportional to what each can do.
     *
     * @param totalW total power (+ charge / − discharge)
     * @param status device status
     * @param priorities priority per device
     * @returns power per device
     */
    private byPriority(totalW: number, status: DeviceStatus[], priorities: number[]): number[] {
        const target: number[] = new Array<number>(status.length).fill(0);
        if (totalW === 0) {
            return target;
        }
        const charging = totalW > 0;
        const direction = charging ? 1 : -1;
        const possible = (i: number): number => {
            const st = status[i];
            return st ? (charging ? st.canChargeW : st.canDischargeW) : 0;
        };
        let rest = Math.abs(totalW);
        for (const p of [...new Set(priorities)].sort((a, b) => a - b)) {
            const group = status.map((_, i) => i).filter(i => priorities[i] === p && possible(i) > 0);
            const cap = group.reduce((sum, i) => sum + possible(i), 0);
            if (rest <= 0.5 || cap <= 0) {
                continue;
            }
            const take = Math.min(rest, cap);
            for (const i of group) {
                target[i] = (take * possible(i)) / cap;
            }
            rest -= take;
        }
        this.active = 0;
        return target.map(v => Math.round(v * direction) || 0);
    }

    /**
     * SoC balancing with staging (no priorities).
     *
     * @param totalW total power (+ charge / − discharge)
     * @param status device status
     * @returns power per device
     */
    private balanced(totalW: number, status: DeviceStatus[]): number[] {
        const n = status.length;
        const target: number[] = new Array<number>(n).fill(0);
        if (totalW === 0 || n === 0) {
            this.active = 0;
            return target;
        }
        const charging = totalW > 0;
        const direction = charging ? 1 : -1;
        const possible = (i: number): number => {
            const s = status[i];
            return s ? (charging ? s.canChargeW : s.canDischargeW) : 0;
        };
        // A device already set to the needed direction gets the power before one that would have to switch first
        // (SoC order stays within both groups). With two devices one can stay in charge and one in discharge
        // direction and serve small direction changes without a relay switch. Only while its SoC is close to the
        // best one: otherwise e.g. one battery would discharge until empty while the other stays full in charge
        // direction all evening (seen 16.12.: 60 % idle, the other down to its minimum).
        const wanted = charging ? 'charge' : 'discharge';
        const ordered = this.sortBySoc(status, charging).filter(i => possible(i) > 0);
        const socOf = (i: number | undefined): number => (i === undefined ? 0 : (status[i]?.soc ?? 0));
        const best = socOf(ordered[0]);
        const preferred = ordered.filter(
            i => status[i]?.direction === wanted && Math.abs(best - socOf(i)) <= this.params.directionSocWindow,
        );
        const candidates = [...preferred, ...ordered.filter(i => !preferred.includes(i))];
        if (!candidates.length) {
            this.active = 0;
            return target;
        }
        if (direction !== this.direction) {
            this.active = 0;
            this.direction = direction;
        }

        const amount = Math.abs(totalW);
        const sum = (m: number): number => candidates.slice(0, m).reduce((s, i) => s + possible(i), 0);
        // Number of active devices with hysteresis.
        let k = Math.max(1, Math.min(this.active || 1, candidates.length));
        while (k < candidates.length && amount > sum(k) * this.params.stageOn) {
            k++;
        }
        while (k > 1 && amount < sum(k - 1) * this.params.stageOff) {
            k--;
        }
        this.active = k;

        // Proportional to the maximum power on the active devices, the rest (capping) on further devices.
        let rest = amount;
        const cap = sum(k);
        for (const i of candidates.slice(0, k)) {
            const share = Math.min(possible(i), (amount * possible(i)) / cap);
            target[i] = share;
            rest -= share;
        }
        for (const i of candidates.slice(k)) {
            if (rest <= 0.5) {
                break;
            }
            const a = Math.min(possible(i), rest);
            target[i] = a;
            rest -= a;
        }
        // "|| 0" turns -0 into 0 (cosmetic in logs and states).
        return target.map(v => Math.round(v * direction) || 0);
    }

    /**
     * Order of the devices for SoC balancing, with hysteresis against flapping.
     *
     * @param status device status
     * @param charging true = emptiest first, false = fullest first
     * @returns indices in priority order
     */
    private sortBySoc(status: DeviceStatus[], charging: boolean): number[] {
        const idx = status.map((_, i) => i);
        const value = (i: number): number => {
            const soc = status[i]?.soc ?? 0;
            return charging ? -soc : soc;
        };
        const fresh = [...idx].sort((a, b) => value(b) - value(a) || a - b);
        if (this.order.length !== idx.length) {
            this.order = fresh;
            return fresh;
        }
        // Keep the old order as long as no device overtakes one in front of it by more than the hysteresis.
        // Checked pairwise (each against all in front), otherwise with three devices the third could overtake
        // the second by any amount without moving up.
        const old = this.order;
        const overtaken = old.some((i, p) =>
            old.slice(0, p).some(v => value(i) - value(v) > this.params.socOrderHysteresis),
        );
        if (overtaken || !old.every(i => i < idx.length)) {
            this.order = fresh;
        }
        return this.order;
    }
}
