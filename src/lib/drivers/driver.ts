import type { ApplyResult, DeviceInfo, DeviceStatus } from '../types';

/**
 * One command that sets a battery to 0 W from outside ioBroker (external watchdog, see info.failsafe): either an
 * ioBroker state (reachable from outside only if it belongs to an MQTT adapter instance, which maps it to its topic)
 * or an MQTT topic with payload.
 */
export type FailsafeCommand = { stateId: string; value: ioBroker.StateValue } | { topic: string; payload: string };

/**
 * A battery the controller can set. The controller only knows this interface; everything device specific
 * (state ids, direction switches, units) lives in the driver.
 *
 * Sign convention for power: + charge / − discharge (as the controller output), except batteryPowerW, which uses
 * evcc's convention (+ discharge / − charge).
 */
export interface BatteryDriver {
    /** Name of the device, used as object id below devices.* and in log lines. */
    readonly name: string;
    /** Usable capacity as entered in the settings [Wh], NaN if missing. */
    readonly capacityWh: number;
    /** Maximum charge / discharge power from device and configuration [W]. */
    readonly hwChargeW: number;
    readonly hwDischargeW: number;
    /** Power commanded in the last cycle [W]. */
    readonly appliedW: number;
    /** Order in which the battery gets power: 1 = first, 2 = normal, 3 = last. */
    readonly priority: number;

    /** @returns all foreign state ids the driver reads (they are subscribed and cached) */
    stateIds(): string[];

    /** Slow refresh (every 2 min): hardware limits, settings of the device. */
    refresh(): void;

    /** Actor watchdog, once per cycle before status(): resends a command the device did not take. */
    checkFeedback(): void;

    /** @returns the status of the device for this cycle */
    status(): DeviceStatus;

    /** @returns the power the device is running at right now (+ charge / − discharge), for a bumpless start */
    currentPowerW(): number;

    /** @returns battery power at the AC side (evcc convention: + discharge / − charge) */
    batteryPowerW(): number;

    /** @returns DC solar input of the device [W] (0 for AC-only devices) */
    solarW(): number;

    /** @returns false if the device forbids feeding back into the grid (grid discharging impossible) */
    allowsGridDischarge(): boolean;

    /**
     * Sets the device.
     *
     * @param targetW target power (+ charge / − discharge)
     * @param fixed true for fixed targets (grid charging/discharging): no hysteresis, no write threshold
     * @param switchThresholdW minimum power for a switch charge <-> discharge
     */
    apply(targetW: number, fixed: boolean, switchThresholdW: number): ApplyResult;

    /** Sets the device to 0 W (stop, failure, shutdown). */
    zero(): void;

    /**
     * Sets the device to 0 W and gives it back to its own control, if it has one (control switched off, adapter
     * stops). Missing = zero().
     */
    release?(): void;

    /**
     * @returns the commands that set the device to 0 W, for an external watchdog that takes over when the adapter
     *   (or ioBroker) stops. Every driver must provide them, so a new battery type is covered automatically.
     */
    failsafeCommands(): FailsafeCommand[];

    /** True if the device falls back to its own control by itself when nobody writes (revert timeout). */
    readonly revertsByItself: boolean;

    /** @returns short text for the debug line: command, feedback, measurement */
    debugText(): string;

    /** @returns additional information for the display (model, packs …), undefined if the driver has none */
    info?(): DeviceInfo;

    /**
     * Sets the smallest power per direction that is sent other than 0 (from the self test). Only drivers that know
     * such a minimum and report the device's own power have it; the self test then also searches the minimum.
     *
     * @param chargeW smallest charge power [W], NaN = default
     * @param dischargeW smallest discharge power [W], NaN = default
     */
    setMinPower?(chargeW: number, dischargeW: number): void;

    /** True if the self test should search the smallest power of this device (see setMinPower). */
    readonly probesMinPower?: boolean;

    /** Smallest power other than 0 the device is sent, the larger of both directions [W]; missing = no minimum. */
    readonly minPowerW?: number;

    /** Step of the power the device is running at [W], 0 or missing = it follows every watt (or stands at 0 W). */
    readonly runningStepW?: number;
}

/**
 * Converts a temperature to °C. zenSDK reports 0.1 K (2981 = 25 °C), the local MQTT bridge Kelvin
 * (312.1 = 39 °C), other sources °C; they are told apart by the range of the value.
 *
 * @param v raw value
 * @returns °C or NaN
 */
export function toCelsius(v: number): number {
    if (Number.isNaN(v)) {
        return NaN;
    }
    return v > 1000 ? (v - 2731) / 10 : v > 150 ? v - 273.15 : v;
}
