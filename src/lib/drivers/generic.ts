import { parseCapacityWh } from '../capacity';
import { type GenericDeviceConfig, measuredPowerIds, measuredPowerW, normPriority } from '../config';
import type { ControlParams } from '../params';
import { fromDevice, roundToStep, type SetpointLimits, toDevice } from '../setpoint';
import type { ControlIo } from '../stateCache';
import type { ApplyResult, DeviceStatus } from '../types';
import type { BatteryDriver, FailsafeCommand } from './driver';

/** Safe direction switch without a power measurement: time the device gets to reach 0 W [ms]. */
const NO_MEASUREMENT_SWITCH_MS = 15_000;

/** Split setpoints: how long a fresh 0 W of the unused direction waits for the confirmation (ack) [ms]. */
const SPLIT_CONFIRM_MS = 5_000;

/** Silence without a power measurement: assumed time per 1 % state of charge if the capacity is unknown [ms]. */
const SOC_STEP_UNKNOWN_MS = 60 * 60_000;

/** A direction without reaction is tried again after this time; every further failure doubles it [ms]. */
const RETRY_FIRST_MS = 30 * 60_000;
const RETRY_MAX_MS = 6 * 60 * 60_000;

/** How long such a new try lasts at most: a working battery shows a new value within seconds [ms]. */
const RETRY_TEST_MS = 3 * 60_000;

/** Mode / control state: a value the device does not show yet is written again after this time [ms]. */
const MODE_REWRITE_MS = 10_000;

/**
 * Any battery whose power can be set via ioBroker states of another adapter, e.g. one setpoint
 * (+ charge / − discharge) or one state each for charge and discharge power. The device itself must follow the
 * setpoint. Small direction changes are held back (switch threshold, as for Zendure); with "safe direction switch"
 * the device is brought to 0 W first and only switched once its measured power is near 0 W (devices with a relay,
 * e.g. a Zendure behind another adapter).
 */
export class GenericDriver implements BatteryDriver {
    public readonly name: string;
    public readonly priority: number;
    public readonly hwChargeW: number;
    public readonly hwDischargeW: number;
    public appliedW = 0;

    /** Failure detection: direction of the set power at the last check (1 charge, −1 discharge, 0 = none). */
    private activeDir = 0;
    /** Failure detection: time of the last check and newest value timestamp seen there [ms]. */
    private checkedMs = 0;
    private newestTs = 0;
    /** Failure detection: how long a power was set per direction since the last new value [ms]. */
    private readonly waitedMs = new Map<number, number>();
    /** Failure detection: directions without reaction, when noticed and how long they are blocked [ms]. */
    private readonly noReaction = new Map<number, { atMs: number; waitMs: number }>();
    /** Time of the last write [ms], for the regular re-write. */
    private lastWriteMs = 0;
    /** Direction the device was last set to: 1 charge, −1 discharge, 0 not yet. */
    private dir = 0;
    /** Safe direction switch: since when the device is commanded to 0 W for the switch (0 = not waiting). */
    private zeroSince = 0;
    /** Time of the last direction switch [ms]. */
    private lastSwitchMs = 0;
    private switchWarned = false;
    /** Split setpoints: since when the unused direction is commanded to 0 and not yet confirmed (0 = not waiting). */
    private splitWaitSince = 0;
    /** Last writes of the mode and control states: value and time [ms], see writeOnce. */
    private readonly lastExtra = new Map<string, { value: number; ms: number }>();

    /** @inheritdoc */
    public readonly capacityWh: number;

    /**
     * @param cfg device configuration
     * @param io state access and logging
     * @param params tuning
     */
    public constructor(
        private readonly cfg: GenericDeviceConfig,
        private readonly io: ControlIo,
        private readonly params: ControlParams,
    ) {
        this.name = cfg.name;
        this.priority = normPriority(cfg.priority);
        const max = (w: number, want: number): number =>
            Math.max(0, Math.min(w || 0, this.limitW(this.limits(want)?.max, Infinity)));
        this.hwChargeW = max(cfg.maxChargeW, 1);
        this.hwDischargeW = max(cfg.maxDischargeW, -1);
        this.capacityWh = parseCapacityWh(cfg.capacity, cfg.capacityUnit);
    }

    /**
     * @param w power [W]
     * @returns the value to write: watts, or percent of the reference power (0.1 % steps) for e.g. SunSpec
     *   InWRte/OutWRte, raw if a preset found a scale factor (see setpoint.ts)
     */
    private toDevice(w: number): number {
        return toDevice(this.cfg, w);
    }

    /**
     * @param v value as read from the setpoint state
     * @returns power [W] (rounded)
     */
    private fromDevice(v: number): number {
        return fromDevice(this.cfg, v);
    }

    /**
     * @param want direction (1 charge, −1 discharge)
     * @returns the limits of the setpoint state used for this direction
     */
    private limits(want: number): SetpointLimits | undefined {
        const id = this.signed ? this.cfg.setpointId : want > 0 ? this.cfg.chargeId : this.cfg.dischargeId;
        return this.cfg.limits?.[id];
    }

    /**
     * @param v limit in the unit of the setpoint state
     * @param missing value if there is no limit
     * @returns limit as power [W]
     */
    private limitW(v: number | undefined, missing: number): number {
        return v === undefined ? missing : this.fromDevice(v);
    }

    /** @inheritdoc */
    public get runningStepW(): number {
        return this.appliedW === 0 ? 0 : this.limitW(this.limits(this.appliedW)?.step, 0);
    }

    /**
     * Fits a power to what the setpoint state accepts (smallest value, step). Below the smallest power the device
     * gets 0 W. While it runs, the smallest power is kept down to half of it, so a short dip does not stop it.
     *
     * @param w power [W] (+ charge / − discharge)
     * @param fixed fixed target: the nearer one of 0 W and the smallest power
     * @returns power the device can take [W]
     */
    private fit(w: number, fixed: boolean): number {
        const want = Math.sign(w);
        const limits = this.limits(want);
        if (!limits || w === 0) {
            return w;
        }
        let abs = Math.abs(w);
        const minW = this.limitW(limits.min, 0);
        if (abs < minW) {
            const running = this.appliedW * want > 0;
            abs = (fixed || running) && abs * 2 >= minW ? minW : 0;
        }
        const raw = this.toDevice(abs);
        const rounded = roundToStep(raw, limits);
        return want * (rounded === raw ? abs : this.fromDevice(rounded)) || 0;
    }

    /**
     * Writes a setpoint state in device units.
     *
     * @param id state id
     * @param w power [W]
     */
    private write(id: string, w: number): void {
        this.io.write(id, this.toDevice(w));
        this.lastWriteMs = Date.now();
    }

    /** True for one setpoint with sign, false for separate charge/discharge states. */
    private get signed(): boolean {
        return this.cfg.setpointMode !== 'split';
    }

    /** @inheritdoc */
    public stateIds(): string[] {
        const ids = [this.cfg.socId, ...measuredPowerIds(this.cfg)];
        if (this.signed) {
            ids.push(this.cfg.setpointId);
        } else {
            ids.push(this.cfg.chargeId, this.cfg.dischargeId);
        }
        ids.push(this.cfg.modeId ?? '', this.cfg.enableId ?? '');
        return ids.filter(id => !!id);
    }

    /**
     * Writes a mode or control state unless it already shows the value; a value the device does not show yet is
     * written again only after MODE_REWRITE_MS (polled adapters show it only after their next read).
     *
     * @param id state id (nothing happens if empty)
     * @param value value to set
     * @param force write even if the state shows the value
     */
    private writeOnce(id: string | undefined, value: number | undefined, force = false): void {
        if (!id || value === undefined || !Number.isFinite(value)) {
            return;
        }
        const now = Date.now();
        const last = this.lastExtra.get(id);
        const shown = this.io.cache.num(id, NaN) === value;
        if (!force && (shown || (last?.value === value && now - last.ms < MODE_REWRITE_MS))) {
            return;
        }
        this.io.write(id, value);
        this.lastExtra.set(id, { value, ms: now });
    }

    /**
     * Devices with a mode state (e.g. Marstek): takes over the control and sets the mode before the power. The
     * control is also taken at 0 W, otherwise the device would keep running its own control next to this one.
     *
     * @param w power that follows [W] (+ charge / − discharge / 0)
     * @param force write even if the states show the values
     * @param takeOver false: only the mode (the control is given back right after)
     */
    private prepare(w: number, force = false, takeOver = true): void {
        if (takeOver) {
            this.writeOnce(this.cfg.enableId, this.cfg.enableOn, force);
        }
        this.writeOnce(
            this.cfg.modeId,
            w > 0 ? this.cfg.modeCharge : w < 0 ? this.cfg.modeDischarge : this.cfg.modeStop,
            force,
        );
    }

    /** @inheritdoc */
    public refresh(): void {
        // Nothing to read from the device; the limits come from the settings.
    }

    /** @inheritdoc */
    public checkFeedback(): void {
        // A generic device has no separate feedback states; a lasting deviation is balanced by the integral.
    }

    /** @returns measured power (+ charge / − discharge), NaN if not configured */
    private measuredW(): number {
        return measuredPowerW(this.cfg, id => this.io.cache.num(id, NaN));
    }

    /** @returns time of the newest measured power value [ms], 0 without measurement */
    private measuredTs(): number {
        return Math.max(0, ...measuredPowerIds(this.cfg).map(id => this.io.cache.ts(id)));
    }

    /**
     * Failure detection. Same rule as for Zendure: silence only counts while a power is set (many adapters report on
     * change only). Once noticed it lasts until the state of charge or the measured power get a newer value;
     * otherwise zero() would end the "power set" phase and the device would flap back for another deviceSilentMs.
     * The time is added up per direction: with a load that keeps changing its sign, no single phase is long enough.
     *
     * A battery that stands at 0 W may just refuse this direction: at its own discharge limit (above the Min. of the
     * settings) it neither delivers power nor changes its state of charge, exactly like a failed one. So only this
     * direction is blocked - otherwise it would not be charged from the next surplus either. The direction is tried
     * again after a while, because at 0 W no value ever changes (see RETRY_FIRST_MS).
     *
     * Without a power measurement the state of charge is the only sign of life, and it changes slowly: at 200 W a
     * 10 kWh battery needs 30 min for 1 %. So the limit follows the expected time of the current power without a
     * break (see silenceLimitMs), and both directions are blocked and tried again after deviceSilentMs.
     */
    private watchReaction(): void {
        const now = Date.now();
        const measures = measuredPowerIds(this.cfg).length > 0;
        const { switchZeroW, deviceSilentMs } = this.params;
        // With a measurement, a power that small cannot be told from standing still.
        const dir = measures && Math.abs(this.appliedW) <= switchZeroW ? 0 : Math.sign(this.appliedW);
        const newest = Math.max(this.io.cache.ts(this.cfg.socId), this.measuredTs());
        if (newest > this.newestTs) {
            this.newestTs = newest;
            this.waitedMs.clear();
            this.noReaction.clear();
        }
        if (dir !== this.activeDir) {
            this.activeDir = dir;
            if (!measures) {
                this.waitedMs.clear();
            }
        } else if (dir !== 0) {
            this.waitedMs.set(dir, (this.waitedMs.get(dir) ?? 0) + now - this.checkedMs);
        }
        this.checkedMs = now;
        if (dir === 0 || this.isBlocked(dir)) {
            return;
        }
        const measured = this.measuredW();
        const does = dir > 0 ? 'charge' : 'discharge';
        if (measured * dir > switchZeroW) {
            this.io.log.warn(`${does}_${this.name}`, ''); // reacts: a later refusal is logged again
        }
        const before = this.noReaction.get(dir);
        const limit = !measures ? this.silenceLimitMs() : before ? RETRY_TEST_MS : deviceSilentMs;
        if ((this.waitedMs.get(dir) ?? 0) <= limit) {
            return;
        }
        this.waitedMs.clear();
        const refuses = measures && Math.abs(measured) <= switchZeroW;
        const waitMs = !measures
            ? deviceSilentMs
            : !refuses
              ? Infinity // stopped reporting while running: only a new value ends it
              : before
                ? Math.min(2 * before.waitMs, RETRY_MAX_MS)
                : RETRY_FIRST_MS;
        for (const d of refuses ? [dir] : [1, -1]) {
            this.noReaction.set(d, { atMs: now, waitMs });
        }
        if (refuses && !this.isBlocked(-dir)) {
            this.io.log.warn(
                `${does}_${this.name}`,
                `${this.name}: does not ${does} although a power is set - probably its own limit is reached, or it no longer reacts. It is still used for ${dir > 0 ? 'discharging' : 'charging'}. If this happens regularly, set "${dir > 0 ? 'Max' : 'Min'}. charge" of this battery to the limit set in the battery or its app.`,
            );
        }
    }

    /**
     * @param dir direction (1 charge, −1 discharge)
     * @returns true while the device gets no power in this direction because it did not react, see watchReaction
     */
    private isBlocked(dir: number): boolean {
        const r = this.noReaction.get(dir);
        return !!r && Date.now() - r.atMs < r.waitMs;
    }

    /**
     * @returns how long a battery without power measurement may keep its state of charge while a power is set [ms]:
     *   three times the time for 1 % at this power, at least deviceSilentMs
     */
    private silenceLimitMs(): number {
        const stepMs =
            this.capacityWh > 0
                ? (this.capacityWh / 100 / Math.max(1, Math.abs(this.appliedW))) * 3_600_000
                : SOC_STEP_UNKNOWN_MS;
        return Math.max(this.params.deviceSilentMs, 3 * stepMs);
    }

    /** @inheritdoc */
    public status(): DeviceStatus {
        const c = this.io.cache;
        const soc = c.num(this.cfg.socId, NaN) * (Number(this.cfg.socScale) > 0 ? Number(this.cfg.socScale) : 1);
        this.watchReaction();
        const noCharge = this.isBlocked(1);
        const noDischarge = this.isBlocked(-1);
        const online = !Number.isNaN(soc) && !(noCharge && noDischarge);
        const minSoc = this.cfg.minSoc > 0 ? this.cfg.minSoc : 0;
        const maxSoc = this.cfg.maxSoc > 0 ? this.cfg.maxSoc : 100;
        // Unlike Zendure, a generic device does not enforce the Min % / Max % chosen in the settings itself, so the
        // command must go to 0 W at the limit; keeping a reserve there would charge beyond Max %.
        return {
            online,
            soc: Number.isNaN(soc) ? 0 : soc,
            minSoc,
            maxSoc,
            maxChargeW: online ? this.hwChargeW : 0,
            maxDischargeW: online ? this.hwDischargeW : 0,
            direction: this.dir > 0 ? 'charge' : this.dir < 0 ? 'discharge' : null,
            calibrating: false,
            canChargeW: online && !noCharge && soc < maxSoc ? this.hwChargeW : 0,
            canDischargeW: online && !noDischarge && soc > minSoc ? this.hwDischargeW : 0,
            capacityWh: this.capacityWh,
            temperatureC: NaN,
            retrying: this.noReaction.size > 0,
            note: noCharge ? 'does not charge' : noDischarge ? 'does not discharge' : '',
        };
    }

    /** @inheritdoc */
    public currentPowerW(): number {
        const measured = this.measuredW();
        if (!Number.isNaN(measured)) {
            return measured;
        }
        const c = this.io.cache;
        if (this.signed) {
            const v = this.fromDevice(c.num(this.cfg.setpointId, 0));
            return this.cfg.setpointInvert ? -v : v;
        }
        return (
            Math.abs(this.fromDevice(c.num(this.cfg.chargeId, 0))) -
            Math.abs(this.fromDevice(c.num(this.cfg.dischargeId, 0)))
        );
    }

    /** @inheritdoc */
    public batteryPowerW(): number {
        const measured = this.measuredW();
        return Number.isNaN(measured) ? -this.appliedW : -measured;
    }

    /** @inheritdoc */
    public solarW(): number {
        return 0;
    }

    /** @inheritdoc */
    public allowsGridDischarge(): boolean {
        return true;
    }

    /**
     * Reads a setpoint state in watts.
     *
     * @param id state id
     * @returns power [W] or NaN
     */
    private read(id: string): number {
        const raw = this.io.cache.num(id, NaN);
        return Number.isFinite(raw) ? this.fromDevice(raw) : NaN;
    }

    /**
     * @param id setpoint state id
     * @param w power [W] in the sign of the state
     * @returns true if the state already shows the device value w would be written as
     */
    private holds(id: string, w: number): boolean {
        return this.io.cache.num(id, NaN) === this.toDevice(w);
    }

    /** Writes 0 W to every setpoint state that is not at 0 yet. */
    private zeroSetpoints(): void {
        const ids = this.signed ? [this.cfg.setpointId] : [this.cfg.chargeId, this.cfg.dischargeId];
        for (const id of ids) {
            if (this.read(id) !== 0) {
                this.write(id, 0);
            }
        }
        this.appliedW = 0;
    }

    /**
     * Safe direction switch: 0 W first, then wait until the measured power is near 0 W (at the earliest after
     * switchMinMs, with the relay cooldown). Without a power measurement a fixed time is waited; with a measurement
     * that keeps showing power, the switch waits (warning) - only an outdated measurement switches after switchMaxMs.
     *
     * @param want wanted direction (1 charge, −1 discharge)
     * @returns a result while waiting, null when the device may be set in the new direction
     */
    private switchDirection(want: number): ApplyResult | null {
        const p = this.params;
        const now = Date.now();
        if (this.zeroSince === 0) {
            this.zeroSince = now;
        }
        this.zeroSetpoints();
        const waiting = now - this.zeroSince;
        const measured = Math.abs(this.measuredW());
        const outdated = measuredPowerIds(this.cfg).length > 0 && this.measuredTs() < this.zeroSince;
        const loadFree = Number.isNaN(measured)
            ? waiting >= NO_MEASUREMENT_SWITCH_MS
            : waiting >= p.switchMinMs && (measured <= p.switchZeroW || (outdated && waiting >= p.switchMaxMs));
        if (!loadFree || now - this.lastSwitchMs < p.modeCooldownMs) {
            if (!this.switchWarned && waiting >= p.switchWarnMs && !outdated && measured > p.switchZeroW) {
                this.switchWarned = true;
                this.io.log.warn(
                    `switch_${this.name}`,
                    `${this.name}: does not ramp down despite the 0 W command (reports ${Math.round(measured)} W) - the direction switch waits until the power is below ${p.switchZeroW} W.`,
                );
            }
            return { blocked: true, appliedW: 0 };
        }
        if (this.switchWarned) {
            this.switchWarned = false;
            this.io.log.warn(`switch_${this.name}`, '', `${this.name}: power ramped down, switching the direction.`);
        }
        this.io.log.info(`${this.name}: direction switch to ${want > 0 ? 'charge' : 'discharge'} at 0 W.`);
        this.dir = want;
        this.lastSwitchMs = now;
        this.zeroSince = 0;
        return null;
    }

    /** @inheritdoc */
    public apply(targetW: number, fixed: boolean, switchThresholdW = 0): ApplyResult {
        const asked = Math.round(targetW);
        let w = this.fit(asked, fixed);
        const belowMin = asked !== 0 && w === 0;
        const want = Math.sign(w);
        if (want !== 0 && this.dir !== 0 && want !== this.dir) {
            // Same hysteresis as for Zendure: small powers in the other direction are not worth a switch (relay,
            // flapping around 0 W). Fixed targets (grid charging) always go through.
            if (Math.abs(w) < switchThresholdW && !fixed) {
                w = 0;
            } else if (this.cfg.safeSwitch) {
                const waiting = this.switchDirection(want);
                if (waiting) {
                    return waiting;
                }
            }
        }
        if (w === 0 || want === this.dir) {
            // Leaving a pending switch: the device stays in its direction.
            this.zeroSince = 0;
        }
        const r = this.setPower(w, fixed);
        if (r.appliedW !== 0) {
            this.dir = Math.sign(r.appliedW);
        }
        return belowMin ? { ...r, belowMin } : r;
    }

    /**
     * Writes the power to the setpoint state(s).
     *
     * @param w power [W] (+ charge / − discharge)
     * @param fixed true for fixed targets (no write threshold)
     * @returns applied power
     */
    private setPower(w: number, fixed: boolean): ApplyResult {
        const threshold = this.params.writeThresholdW;
        // Devices with a revert timeout (e.g. SunSpec storage control) fall back on their own after it; writing the
        // same value again in time keeps them under control, and they still fall back if this adapter stops.
        const rewrite =
            (this.cfg.rewriteSec ?? 0) > 0 && Date.now() - this.lastWriteMs >= (this.cfg.rewriteSec ?? 0) * 1000;
        // Same write rule as for Zendure: stop, start from 0 W and fixed targets always go through, small
        // changes in free control are skipped to keep the write load low. "Same value" is decided in device units:
        // after the round trip through percent or a scale factor the watts rarely match exactly (1000 W -> 33.3 %
        // -> 999 W), and a fixed target would then be rewritten every cycle.
        const needsWrite = (id: string, current: number, wanted: number): boolean =>
            rewrite ||
            !Number.isFinite(current) ||
            (!this.holds(id, wanted) &&
                (wanted === 0 || current === 0 || fixed || Math.abs(wanted - current) >= threshold));

        if (this.signed) {
            const id = this.cfg.setpointId;
            const sign = this.cfg.setpointInvert ? -1 : 1;
            const current = this.read(id);
            this.prepare(w);
            if (needsWrite(id, current, sign * w)) {
                this.write(id, sign * w);
                this.appliedW = w;
            } else {
                // The device holds exactly what would be written: report the target, not the rounded read-back.
                this.appliedW = this.holds(id, sign * w) ? w : sign * current;
            }
            return { blocked: false, appliedW: this.appliedW };
        }

        const charge = Math.max(0, w);
        const discharge = Math.max(0, -w);
        const curCharge = this.read(this.cfg.chargeId);
        const curDischarge = this.read(this.cfg.dischargeId);
        const unusedId = charge > 0 ? this.cfg.dischargeId : this.cfg.chargeId;
        const unused = charge > 0 ? curDischarge : curCharge;
        // The direction that is not used goes to 0 W first. The new direction is only written once the state of
        // the unused one shows 0 (written and, for polled adapters, read back), so the device never gets both at
        // once; if it never confirms, the new direction follows after switchMaxMs.
        if (w !== 0) {
            const now = Date.now();
            // A direction change starts when the unused direction still holds power.
            if (Number.isFinite(unused) && unused !== 0 && this.splitWaitSince === 0) {
                this.splitWaitSince = now;
            }
            if (needsWrite(unusedId, unused, 0)) {
                this.write(unusedId, 0);
            }
            if (this.splitWaitSince !== 0) {
                // Our own 0 counts once the other adapter confirmed it (ack) or after SPLIT_CONFIRM_MS.
                const entry = this.io.cache.get(unusedId);
                const confirmed = unused === 0 && !!entry && (entry.ack === true || now - entry.ts >= SPLIT_CONFIRM_MS);
                if (!confirmed && now - this.splitWaitSince < this.params.switchMaxMs) {
                    this.appliedW = 0;
                    return { blocked: true, appliedW: 0 };
                }
                this.io.log.warn(
                    `split_${this.name}`,
                    confirmed
                        ? ''
                        : `${this.name}: the ${charge > 0 ? 'discharge' : 'charge'} setpoint does not show 0 W - the other direction is set anyway.`,
                    `${this.name}: setpoints in order again.`,
                );
                this.splitWaitSince = 0;
            }
        }
        if (w === 0) {
            this.splitWaitSince = 0;
            if (needsWrite(this.cfg.chargeId, curCharge, 0)) {
                this.write(this.cfg.chargeId, 0);
            }
            if (needsWrite(this.cfg.dischargeId, curDischarge, 0)) {
                this.write(this.cfg.dischargeId, 0);
            }
            this.prepare(0);
            this.appliedW = 0;
            return { blocked: false, appliedW: 0 };
        }
        const id = charge > 0 ? this.cfg.chargeId : this.cfg.dischargeId;
        const current = charge > 0 ? curCharge : curDischarge;
        const wanted = charge > 0 ? charge : discharge;
        this.prepare(w);
        if (needsWrite(id, current, wanted)) {
            this.write(id, wanted);
            this.appliedW = w;
        } else {
            const held = this.holds(id, wanted) ? wanted : current;
            this.appliedW = charge > 0 ? held : -held;
        }
        return { blocked: false, appliedW: this.appliedW };
    }

    /** @inheritdoc */
    public get revertsByItself(): boolean {
        // A regular re-write is set for devices with a revert timeout (e.g. SunSpec InOutWRte_RvrtTms).
        return (this.cfg.rewriteSec ?? 0) > 0;
    }

    /** @inheritdoc */
    public failsafeCommands(): FailsafeCommand[] {
        const ids = this.signed ? [this.cfg.setpointId] : [this.cfg.chargeId, this.cfg.dischargeId];
        const out: FailsafeCommand[] = ids.filter(id => !!id).map(id => ({ stateId: id, value: this.toDevice(0) }));
        if (this.cfg.modeId && this.cfg.modeStop !== undefined) {
            out.push({ stateId: this.cfg.modeId, value: this.cfg.modeStop });
        }
        return out;
    }

    /** @inheritdoc */
    public zero(): void {
        this.zeroAll(true);
    }

    /**
     * @param takeOver true: the device stays under this control (at 0 W), false: it is given back right after
     */
    private zeroAll(takeOver: boolean): void {
        if (this.signed) {
            this.write(this.cfg.setpointId, 0);
        } else {
            this.write(this.cfg.chargeId, 0);
            this.write(this.cfg.dischargeId, 0);
        }
        this.prepare(0, true, takeOver);
        this.appliedW = 0;
    }

    /** @inheritdoc */
    public release(): void {
        this.zeroAll(false);
        if (this.cfg.enableId && this.cfg.enableOff !== undefined) {
            this.writeOnce(this.cfg.enableId, this.cfg.enableOff, true);
        }
    }

    /** @inheritdoc */
    public debugText(): string {
        const measured = this.measuredW();
        return `${this.name}: command ${Math.round(this.appliedW)}W, actual ${Number.isNaN(measured) ? '?' : `${Math.round(measured)}W`}`;
    }
}
