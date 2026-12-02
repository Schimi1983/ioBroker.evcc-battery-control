import { parseCapacityWh } from '../capacity';
import type { GenericDeviceConfig } from '../config';
import type { ControlParams } from '../params';
import type { ControlIo } from '../stateCache';
import type { ApplyResult, DeviceStatus } from '../types';
import type { BatteryDriver } from './driver';

/**
 * Any battery whose power can be set via ioBroker states of another adapter, e.g. one setpoint
 * (+ charge / − discharge) or one state each for charge and discharge power. The device itself must follow the
 * setpoint; there is no relay handling, so devices with a separate mode switch need their own driver.
 */
export class GenericDriver implements BatteryDriver {
    public readonly name: string;
    public readonly hwChargeW: number;
    public readonly hwDischargeW: number;
    public appliedW = 0;

    /** Failure detection: since when a power other than 0 W is set (0 = at 0 W). */
    private activeSince = 0;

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
        this.hwChargeW = Math.max(0, cfg.maxChargeW || 0);
        this.hwDischargeW = Math.max(0, cfg.maxDischargeW || 0);
        this.capacityWh = parseCapacityWh(cfg.capacity, cfg.capacityUnit);
    }

    /** True for one setpoint with sign, false for separate charge/discharge states. */
    private get signed(): boolean {
        return this.cfg.setpointMode !== 'split';
    }

    /** @inheritdoc */
    public stateIds(): string[] {
        const ids = [this.cfg.socId, this.cfg.powerId];
        if (this.signed) {
            ids.push(this.cfg.setpointId);
        } else {
            ids.push(this.cfg.chargeId, this.cfg.dischargeId);
        }
        return ids.filter(id => !!id);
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
        if (!this.cfg.powerId) {
            return NaN;
        }
        const v = this.io.cache.num(this.cfg.powerId, NaN);
        return this.cfg.powerInvert ? -v : v;
    }

    /** @inheritdoc */
    public status(): DeviceStatus {
        const c = this.io.cache;
        const soc = c.num(this.cfg.socId, NaN);
        const now = Date.now();
        if (this.appliedW === 0) {
            this.activeSince = 0;
        } else if (this.activeSince === 0) {
            this.activeSince = now;
        }
        // Same rule as for Zendure: silence only counts while a power is set (many adapters report on change only).
        const newest = Math.max(c.ts(this.cfg.socId), this.cfg.powerId ? c.ts(this.cfg.powerId) : 0);
        const silent =
            this.activeSince > 0 &&
            now - this.activeSince > this.params.deviceSilentMs &&
            now - newest > this.params.deviceSilentMs;
        const online = !Number.isNaN(soc) && !silent;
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
            direction: null,
            calibrating: false,
            canChargeW: online && soc < maxSoc ? this.hwChargeW : 0,
            canDischargeW: online && soc > minSoc ? this.hwDischargeW : 0,
            capacityWh: this.capacityWh,
            temperatureC: NaN,
            note: '',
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
            const v = c.num(this.cfg.setpointId, 0);
            return this.cfg.setpointInvert ? -v : v;
        }
        return Math.abs(c.num(this.cfg.chargeId, 0)) - Math.abs(c.num(this.cfg.dischargeId, 0));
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

    /** @inheritdoc */
    public apply(targetW: number, fixed: boolean): ApplyResult {
        const w = Math.round(targetW);
        const c = this.io.cache;
        const threshold = this.params.writeThresholdW;
        // Same write rule as for Zendure: stop, start from 0 W and fixed targets always go through, small
        // changes in free control are skipped to keep the write load low.
        const needsWrite = (current: number, wanted: number): boolean =>
            !Number.isFinite(current) ||
            (current !== wanted && (wanted === 0 || current === 0 || fixed || Math.abs(wanted - current) >= threshold));

        if (this.signed) {
            const raw = c.num(this.cfg.setpointId, NaN);
            const current = Number.isFinite(raw) ? (this.cfg.setpointInvert ? -raw : raw) : NaN;
            if (needsWrite(current, w)) {
                this.io.write(this.cfg.setpointId, this.cfg.setpointInvert ? -w : w);
                this.appliedW = w;
            } else {
                this.appliedW = Number.isFinite(current) ? current : w;
            }
            return { blocked: false, appliedW: this.appliedW };
        }

        const charge = Math.max(0, w);
        const discharge = Math.max(0, -w);
        const curCharge = c.num(this.cfg.chargeId, NaN);
        const curDischarge = c.num(this.cfg.dischargeId, NaN);
        // The direction that is not used goes to 0 W first, so the device never gets both at once.
        if (charge > 0 ? needsWrite(curDischarge, 0) : needsWrite(curCharge, 0)) {
            this.io.write(charge > 0 ? this.cfg.dischargeId : this.cfg.chargeId, 0);
        }
        const id = charge > 0 ? this.cfg.chargeId : this.cfg.dischargeId;
        const current = charge > 0 ? curCharge : curDischarge;
        const wanted = charge > 0 ? charge : discharge;
        if (needsWrite(current, wanted)) {
            this.io.write(id, wanted);
            this.appliedW = w;
        } else {
            const held = Number.isFinite(current) ? current : wanted;
            this.appliedW = charge > 0 ? held : -held;
        }
        return { blocked: false, appliedW: this.appliedW };
    }

    /** @inheritdoc */
    public zero(): void {
        if (this.signed) {
            this.io.write(this.cfg.setpointId, 0);
        } else {
            this.io.write(this.cfg.chargeId, 0);
            this.io.write(this.cfg.dischargeId, 0);
        }
        this.appliedW = 0;
    }

    /** @inheritdoc */
    public debugText(): string {
        const measured = this.measuredW();
        return `${this.name}: command ${Math.round(this.appliedW)}W, actual ${Number.isNaN(measured) ? '?' : `${Math.round(measured)}W`}`;
    }
}
