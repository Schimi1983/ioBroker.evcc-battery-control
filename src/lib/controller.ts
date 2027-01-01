import { OscillationMonitor, ReactionMonitor } from './controlMonitor';
import { Distributor } from './distributor';
import type { BatteryDriver } from './drivers/driver';
import { GridWatchdog } from './gridWatchdog';
import { normalizeAction, selectTarget } from './modeSelector';
import { Coordinator } from './observed';
import type { ControlParams } from './params';
import { PiController } from './piController';
import { SelfTest, type SelfTestResult, kiForResponseTime, minPowerWithMargin } from './selfTest';
import type { ControlIo } from './stateCache';
import { BatteryMode, type DeviceStatus, type Suggestion, type Target, type TargetSource } from './types';

/** Runtime settings, changeable via the adapter's control.* states. */
export interface RuntimeSettings {
    /** Master switch: false = all batteries to 0 W, no control. */
    enabled: boolean;
    /** Follow evcc's suggestions (false = pure zero feed-in; evcc's battery settings still apply). */
    followOptimizer: boolean;
    /** Minimum power per device for a switch charge <-> discharge [W]. */
    switchThresholdW: number;
    /** evcc battery mode (1 normal, 2 holddischarge, 3 charge, 4 holdcharge, 5 discharge). */
    evccMode: number;
    /** Set by an external watchdog: all batteries to 0 W until it is reset (survives a restart). */
    externalStop?: boolean;
}

/** Where the controller finds its inputs. */
export interface ControllerSources {
    gridStateId: string;
    /** MQTT prefix of evcc, "" = evcc not used. */
    evccBase: string;
    evccBatteryIndex: number;
    /** True if the grid meter reports + export / − import (the control needs + import). */
    gridInvert?: boolean;
    /** Derive KI, deadband and cycle from the self test results; false = always the settings. */
    autoTune: boolean;
    /** Called when the tuning changes the cycle time, so the timer can follow [ms]. */
    onIntervalChange?: (ms: number) => void;
}

/** Limits of the automatic deadband [W]: never finer than the default, never coarser than this. */
const AUTO_DEADBAND_MIN_W = 15;
const AUTO_DEADBAND_MAX_W = 50;
/** Limits of the automatic cycle time [ms]. */
const AUTO_INTERVAL_MIN_MS = 1000;
const AUTO_INTERVAL_MAX_MS = 5000;

/** Band above a capped floor in which it is held (absorbs the measurement noise of the allowance) [W]. */
const CAPPED_FLOOR_BAND_W = 50;
/** Share of a device's power step used as deadband: a bit more than the half step that rounding can leave over. */
const STEP_DEADBAND = 0.6;

/** Own states per device that are written every cycle. */
const DEVICE_STATES = [
    'status',
    'soc',
    'chargeLimit',
    'dischargeLimit',
    'temperature',
    'capacity',
    'power',
    'model',
    'firmware',
    'packState',
    'remainingTime',
    'cellSpread',
    'packTempMin',
    'packTempMax',
    'energyFromGrid',
    'energyToHome',
] as const;
/** Own state ids of one device, by state name. */
type DeviceIds = Record<(typeof DEVICE_STATES)[number], string>;

/** What all devices together were set to in one cycle. */
interface AppliedTotal {
    /** Sum of the applied power [W]. */
    sum: number;
    /** A device waits for its direction switch. */
    blocked: boolean;
    /** A device stays at 0 W because its share is below its smallest power. */
    belowMin: boolean;
}

/** Writes an own state (relative id) only when the value changed. */
export type PublishFn = (id: string, val: ioBroker.StateValue) => void;

/** Slow refresh of drivers and evcc detection, additionally to the triggers [ms]. */
const REFRESH_MS = 120000;

/**
 * Zero feed-in controller for one or more batteries with mode selection via evcc (battery mode and suggestion).
 * One cycle: determine the target, check the grid sensor, run the PI controller, distribute, set the devices.
 */
export class BatteryController {
    private readonly pi: PiController;
    private readonly distributor: Distributor;
    private readonly watchdog: GridWatchdog;
    private evccPresent = false;
    private evccChecked = false;
    private lastStatusKey = '';
    /** Grid sensor fault that was logged last, "" = plausible. */
    private gridFaultKey = '';
    private lastAppliedW = 0;
    /** Plan following: filtered surplus in front of the battery [W]; NaN = not active. */
    private surplusW = NaN;
    /** Last floor capped by the devices' allowance (+ charge / − discharge, 0 = none), see holdCappedFloor. */
    private cappedFloorW = 0;
    /** True if a fixed target (grid charging/discharging) was set in the last cycle. */
    private fixedBefore = false;
    /** A device stands at 0 W because its share was below its smallest power in the last cycle. */
    private waitingForMin = false;
    /** Transition after a fixed target: hold until holdUntil [ms] or until the meter shows the step. */
    private holdUntil = 0;
    private holdGridW = 0;
    private holdStepW = 0;
    private lastCycleMs = 0;
    /**
     * Time of the last cycle that controlled the batteries [ms] (0 = none yet). Basis of info.heartbeat: an external
     * watchdog sets the batteries to 0 W when it stops (adapter, host or connection failed).
     */
    public lastControlMs = 0;
    private lastRefreshMs = 0;
    /** What stopped the control ('' = it runs). The two are handled differently, also when one follows the other. */
    private stoppedBy: '' | 'switch' | 'watchdog' = '';
    /** Warns when the control swings back and forth. */
    private readonly oscillation = new OscillationMonitor();
    /** Per battery: warns when it reacts clearly slower than at its self test. */
    private readonly reaction = new Map<string, ReactionMonitor>();
    /** Running self test (one device at a time). */
    private test: { idx: number; run: SelfTest; applied: boolean } | null = null;
    /** Device a self test was requested for (started in the next cycle, after the checks). */
    /** Requested self tests, run one after the other (the meter cannot tell two stepping devices apart). */
    private testQueue: string[] = [];
    /** Self test results per device name. */
    private readonly results = new Map<string, SelfTestResult>();
    /** KI from the settings, used without (complete) self test results. */
    private readonly configuredKi: number;
    private readonly configuredTransitionMs: number;
    private readonly configuredDeadbandW: number;
    private readonly configuredIntervalMs: number;
    private readonly autoTune: boolean;
    private readonly onIntervalChange?: (ms: number) => void;
    /** +1, or −1 for a grid meter with swapped sign. */
    private readonly gridSign: number;
    /** Own state ids per device name, built once instead of every cycle. */
    private readonly deviceIds = new Map<string, DeviceIds>();
    /** Since when the cell spread of a device is too large (in the middle range of the SoC). */
    private readonly cellSpreadSince = new Map<string, number>();
    private readonly params: ControlParams;
    private readonly ids: {
        grid: string;
        gridRef: string;
        automatic: string;
        suggestion: string;
    };

    /** Last valid suggestion and when it was seen (bridges short gaps, see suggestionGraceMs). */
    private lastSuggestion: Suggestion | null = null;
    private lastSuggestionMs = 0;
    /** Last suggestion with grid charging/discharging and when it was seen (bridges evcc's delayed mode change). */
    private lastPlan: { mode: BatteryMode; w: number; ms: number } | null = null;

    /**
     * @param drivers the batteries (order = priority at equal SoC)
     * @param io state access and logging
     * @param params tuning
     * @param sources input states
     * @param settings runtime settings (read each cycle)
     * @param publish writes own states
     * @param coordinator batteries that regulate themselves and gate the controlled ones
     */
    public constructor(
        private readonly drivers: BatteryDriver[],
        private readonly io: ControlIo,
        params: ControlParams,
        sources: ControllerSources,
        private readonly settings: RuntimeSettings,
        private readonly publish: PublishFn,
        private readonly coordinator: Coordinator = new Coordinator([]),
    ) {
        const evcc = sources.evccBase;
        this.ids = {
            grid: sources.gridStateId,
            gridRef: evcc ? `${evcc}.site.grid.power` : '',
            automatic: evcc ? `${evcc}.site.optimizerAutomatic` : '',
            suggestion: evcc ? `${evcc}.site.battery.devices.${sources.evccBatteryIndex}.suggestion` : '',
        };
        // Own copy: the tuning changes KI and the transition time at runtime.
        this.params = { ...params };
        this.configuredKi = params.ki;
        this.configuredTransitionMs = params.transitionMaxMs;
        this.configuredDeadbandW = params.deadbandW;
        this.configuredIntervalMs = params.intervalMs;
        this.autoTune = sources.autoTune;
        this.onIntervalChange = sources.onIntervalChange;
        this.gridSign = sources.gridInvert ? -1 : 1;
        this.pi = new PiController(this.params, 0, 0);
        this.distributor = new Distributor(this.params);
        this.watchdog = new GridWatchdog(this.params);
    }

    /** @returns the cycle time in use (settings or automatic tuning) [ms] */
    public get intervalMs(): number {
        return this.params.intervalMs;
    }

    /** @returns the dead band in use (settings or automatic tuning) [W] */
    public get deadbandW(): number {
        return this.params.deadbandW;
    }

    /** @returns all foreign state ids the controller and the drivers read */
    public stateIds(): string[] {
        const own = [this.ids.grid];
        if (this.ids.suggestion) {
            own.push(
                this.ids.gridRef,
                this.ids.automatic,
                `${this.ids.suggestion}.action`,
                `${this.ids.suggestion}.charge`,
                `${this.ids.suggestion}.discharge`,
                `${this.ids.suggestion}.grid`,
            );
        }
        return [...own, ...this.drivers.flatMap(d => d.stateIds()), ...this.coordinator.stateIds()];
    }

    /** @returns the id of the suggestion action (a change triggers a cycle right away), "" without evcc */
    public get suggestionActionId(): string {
        return this.ids.suggestion ? `${this.ids.suggestion}.action` : '';
    }

    /** @returns sum of the maximum charge powers of all devices [W] */
    private get maxChargeTotal(): number {
        return this.drivers.reduce((s, d) => s + d.hwChargeW, 0);
    }

    /** @returns sum of the maximum discharge powers of all devices [W] */
    private get maxDischargeTotal(): number {
        return this.drivers.reduce((s, d) => s + d.hwDischargeW, 0);
    }

    /** Bumpless start: preloads the integral with the power the batteries are running at right now. */
    public start(): void {
        this.applyTuning(false);
        this.refresh();
        const now = this.drivers.reduce((s, d) => s + d.currentPowerW(), 0);
        this.pi.preload(now);
        this.watchdog.reset(Date.now());
        this.io.log.info(
            `Batteries: ${this.drivers.map(d => `${d.name} ${Math.round(d.currentPowerW())}W`).join(', ')}. Controller preloaded.`,
        );
    }

    /** Slow refresh: hardware limits and settings of the devices, evcc detection. */
    private refresh(): void {
        this.lastRefreshMs = Date.now();
        this.drivers.forEach(d => d.refresh());
        this.pi.setRange(this.maxChargeTotal, this.maxDischargeTotal);
        this.checkEvcc();
    }

    /** Detects evcc by its grid power (not by the suggestion: with the optimizer off there is none). */
    private checkEvcc(): void {
        const present = !!this.ids.gridRef && this.io.cache.exists(this.ids.gridRef);
        if (present === this.evccPresent && this.evccChecked) {
            return;
        }
        this.evccChecked = true;
        this.evccPresent = present;
        this.lastStatusKey = '';
        if (this.ids.gridRef) {
            this.io.log.info(
                present
                    ? 'evcc found.'
                    : 'evcc not found - pure zero feed-in. Once evcc appears, it is detected within two minutes.',
            );
        }
    }

    /** Forces the status line to be logged again (e.g. after a settings change). */
    public statusChanged(): void {
        this.lastStatusKey = '';
    }

    /** @returns why evcc counts as failed, "" if alive */
    private evccSilent(): string {
        const heart = this.io.cache.get(this.ids.gridRef);
        if (!heart) {
            return 'evcc sends no grid power';
        }
        // evcc sends suggestion and battery mode only on change, but the grid power every cycle.
        if (Date.now() - heart.ts > this.params.evccMaxAgeMs) {
            return 'evcc sends no current data (connection lost?)';
        }
        return '';
    }

    /** @returns the suggestion for the current time or the reason why there is none */
    private readSuggestion(): Suggestion | string {
        const c = this.io.cache;
        const action = c.text(`${this.ids.suggestion}.action`);
        const now = Date.now();
        if (!action) {
            // A short gap (evcc republishes the suggestion on plan updates) keeps the last one.
            if (this.lastSuggestion && now - this.lastSuggestionMs < this.params.suggestionGraceMs) {
                return this.lastSuggestion;
            }
            this.lastSuggestion = null;
            return 'evcc delivers no suggestion';
        }
        const grid = c.num(`${this.ids.suggestion}.grid`, NaN);
        this.lastSuggestion = {
            action: normalizeAction(action),
            chargeW: Math.max(0, c.num(`${this.ids.suggestion}.charge`)),
            dischargeW: Math.max(0, c.num(`${this.ids.suggestion}.discharge`)),
            gridW: Number.isFinite(grid) ? grid : null,
        };
        this.lastSuggestionMs = now;
        const sg = this.lastSuggestion;
        if (sg.action === BatteryMode.CHARGE && sg.chargeW > this.params.planThresholdW) {
            this.lastPlan = { mode: BatteryMode.CHARGE, w: sg.chargeW, ms: now };
        } else if (sg.action === BatteryMode.DISCHARGE && sg.dischargeW > this.params.planThresholdW) {
            this.lastPlan = { mode: BatteryMode.DISCHARGE, w: sg.dischargeW, ms: now };
        }
        return this.lastSuggestion;
    }

    /** @returns planned grid charge/discharge power of the last matching suggestion within the grace time */
    private recentPlanW(): { charge: number; discharge: number } {
        const p = this.lastPlan;
        const fresh = p && Date.now() - p.ms < this.params.suggestionGraceMs;
        return {
            charge: fresh && p.mode === BatteryMode.CHARGE ? p.w : 0,
            discharge: fresh && p.mode === BatteryMode.DISCHARGE ? p.w : 0,
        };
    }

    /** @returns the target of this cycle */
    private determineTarget(): Target {
        const automatic = this.io.cache.text(this.ids.automatic).toLowerCase();
        const { target, unknownAction } = selectTarget({
            evccPresent: this.evccPresent,
            evccSilent: this.evccPresent ? this.evccSilent() : '',
            evccAutomatic: automatic !== '' && automatic !== 'off',
            suggestion: this.evccPresent ? this.readSuggestion() : 'no evcc',
            evccModeNumber: this.settings.evccMode,
            followOptimizer: this.settings.followOptimizer,
            maxChargeTotalW: this.maxChargeTotal,
            maxDischargeTotalW: this.maxDischargeTotal,
            planThresholdW: this.params.planThresholdW,
            recentPlanW: this.recentPlanW(),
        });
        this.io.log.warn('action', unknownAction);
        if (target.mode === BatteryMode.DISCHARGE) {
            this.io.log.warn(
                'backflow',
                this.drivers.some(d => !d.allowsGridDischarge())
                    ? 'Grid discharging requested, but at least one device forbids feeding back into the grid (gridReverse).'
                    : '',
            );
        }
        return target;
    }

    /** One control cycle. Never throws. */
    public cycle(): void {
        try {
            const now = Date.now();
            if (now - this.lastRefreshMs >= REFRESH_MS) {
                this.refresh();
            }
            // With the control off the user (or another adapter) steers the batteries; resending the last command
            // would work against them.
            if (this.settings.enabled) {
                this.drivers.forEach(d => d.checkFeedback());
            }
            const status = this.drivers.map(d => d.status());
            this.reportDevices(status, now);
            const gate = this.coordinator.update();
            this.reportObserved();

            const stopped = !this.settings.enabled || this.settings.externalStop === true;
            if (stopped) {
                if (this.test) {
                    this.test.run.abort('control was switched off');
                    this.finishSelfTest();
                }
                for (const name of this.testQueue) {
                    this.publish(`devices.${name}.test.state`, 'aborted: control was switched off');
                }
                this.testQueue = [];
                const external = this.settings.enabled;
                const stoppedBy = external ? 'watchdog' : 'switch';
                if (this.stoppedBy !== stoppedBy) {
                    this.stoppedBy = stoppedBy;
                    // Switched off by the user: devices with their own control get it back. An external watchdog
                    // wants 0 W, so the devices stay under control there.
                    this.drivers.forEach(d => (external || !d.release ? d.zero() : d.release()));
                    this.lastAppliedW = 0;
                    this.io.log.info(
                        external
                            ? 'Stopped by an external watchdog (control.externalStop) - all batteries set to 0 W until it is reset.'
                            : 'Control switched off - all batteries set to 0 W.',
                    );
                }
                this.oscillation.reset();
                this.publishStatus(
                    '',
                    'off',
                    external ? 'Stopped by an external watchdog (control.externalStop = true)' : 'Control switched off',
                    0,
                    0,
                    0,
                );
                return;
            }
            if (this.stoppedBy) {
                this.stoppedBy = '';
                this.pi.preload(0);
                this.lastStatusKey = '';
                this.io.log.info('Control switched on.');
            }

            const target = this.determineTarget();
            // Limit to what the devices can do right now (full, empty, offline) and to what the batteries that
            // regulate themselves allow; fixed targets of evcc (grid charging/discharging) take precedence.
            const canCharge = gate.charge || target.minChargeW > 0 ? status.reduce((s, z) => s + z.canChargeW, 0) : 0;
            const canDischarge =
                gate.discharge || target.minDischargeW > 0 ? status.reduce((s, z) => s + z.canDischargeW, 0) : 0;
            // A battery at its SoC limit only allows a small top-up (Zendure: measured power + edgeReserveW), which
            // follows the measurement: only then is a capped floor of grid charging/discharging held (holdCappedFloor).
            const edgeCharge = status.some(s => s.online && s.canChargeW > 0 && s.soc >= s.maxSoc);
            const edgeDischarge = status.some(s => s.online && s.canDischargeW > 0 && s.soc <= s.minSoc);
            this.logStatusChange(target);

            const grid = this.gridSign * this.io.cache.num(this.ids.grid, NaN);
            // Shows what the control works with (useful in charts next to status.power).
            this.publish('status.grid', Number.isFinite(grid) ? Math.round(grid) : null);
            const refSt = this.ids.gridRef ? this.io.cache.get(this.ids.gridRef) : null;
            // When evcc stops (crash, MQTT disconnected), its last grid value stays; it only counts while current.
            const ref =
                refSt && now - refSt.ts < this.params.gridRefMaxAgeMs ? this.io.cache.num(this.ids.gridRef, NaN) : NaN;
            // Power set at a battery that does not react cannot move the meter, so it is no sign of a stuck sensor.
            const idleW = this.drivers.reduce((s, d, i) => s + (status[i]?.retrying ? d.appliedW : 0), 0);
            const fault = this.watchdog.check(grid, this.lastAppliedW - idleW, ref, now);
            this.reportGridFault(fault.key, fault.msg);
            const next = this.test ? undefined : this.testQueue.shift();
            if (next) {
                this.startSelfTest(next, status, target, fault.key);
            }
            if (
                this.test &&
                (fault.key || target.mode !== 'normal' || target.minChargeW > 0 || target.minDischargeW > 0)
            ) {
                this.test.run.abort(
                    fault.key ? 'the grid sensor is not plausible' : 'evcc requested a fixed battery mode',
                );
                this.finishSelfTest();
            }
            if (this.test) {
                this.oscillation.reset();
                this.runSelfTest(now, status);
                this.lastControlMs = now;
                return;
            }
            if (fault.key) {
                // Without a plausible measurement only fixed targets (0 W, grid charging, grid discharging).
                const fixed =
                    target.minChargeW > 0
                        ? Math.min(target.minChargeW, canCharge)
                        : target.minDischargeW > 0
                          ? -Math.min(target.minDischargeW, canDischarge)
                          : 0;
                // Capped by the devices (see holdCappedFloor): no exact target, the write threshold applies.
                const exact =
                    fixed > 0
                        ? fixed >= target.minChargeW || !edgeCharge
                        : fixed < 0 && (-fixed >= target.minDischargeW || !edgeDischarge);
                const applied = this.applyAll(fixed, exact, status);
                this.oscillation.reset();
                this.lastAppliedW = applied.sum;
                this.pi.preload(applied.sum);
                this.surplusW = NaN;
                this.fixedBefore = false;
                this.publishStatus(target.source, target.mode, target.info, applied.sum, 0, 0);
                this.lastControlMs = now;
                return;
            }

            this.applyPlanFollowing(target, grid, status);
            const info = gate.note ? `${target.info} | ${gate.note}` : target.info;

            const maxCharge = Math.min(target.maxChargeW, canCharge);
            const maxDischarge = Math.min(target.maxDischargeW, canDischarge);
            const floorCharge = this.holdCappedFloor(target.minChargeW, maxCharge, 1, edgeCharge);
            const floorDischarge = this.holdCappedFloor(target.minDischargeW, maxDischarge, -1, edgeDischarge);
            // A floor capped by what the devices can take right now (full/empty Zendure: measured power +
            // edgeReserveW) is no exact target; as fixed target it would bypass the write threshold.
            const capped =
                (edgeCharge && floorCharge > 0 && floorCharge < target.minChargeW) ||
                (edgeDischarge && floorDischarge > 0 && floorDischarge < target.minDischargeW);

            // After the end of grid charging/discharging the meter still shows the old target for some seconds;
            // the PI would set the opposite direction (needless relay switch). The right value can be computed:
            // battery(new) = battery(old) − grid. The integral is set to it and the controller holds until the
            // meter shows transitionShare of the step, at most transitionMaxMs.
            const fixedNow = floorCharge > 0 || floorDischarge > 0;
            // The controlled batteries work against what the self-regulating batteries do in the wrong direction.
            const gridCtl = fixedNow ? grid : grid + gate.gridCorrectionW;
            if (this.fixedBefore && !fixedNow) {
                const start = Math.max(-maxDischarge, Math.min(maxCharge, this.lastAppliedW - gridCtl));
                this.pi.preload(start);
                this.holdStepW = Math.abs(this.lastAppliedW - start);
                this.holdGridW = gridCtl;
                this.holdUntil = this.holdStepW >= 100 ? now + this.params.transitionMaxMs : 0;
                this.debug(
                    'transition',
                    () =>
                        `End of fixed target: battery before ${Math.round(this.lastAppliedW)}W, grid ${grid}W -> start ${Math.round(start)}W`,
                );
            }
            const hold =
                !fixedNow &&
                now < this.holdUntil &&
                Math.abs(gridCtl - this.holdGridW) < this.params.transitionShare * this.holdStepW;
            if (!hold) {
                this.holdUntil = 0;
            }

            // Triggers (evcc mode, suggestion, settings) call the cycle additionally; with a fixed cycle time
            // every extra call would count a full integration step.
            const interval = this.params.intervalMs;
            const dtS =
                (this.lastCycleMs > 0 ? Math.max(0, Math.min(interval, now - this.lastCycleMs)) : interval) / 1000;
            this.lastCycleMs = now;

            const r = this.pi.step(
                gridCtl,
                dtS,
                {
                    maxChargeW: maxCharge,
                    maxDischargeW: maxDischarge,
                    floorChargeW: floorCharge,
                    floorDischargeW: floorDischarge,
                    minDeadbandW: STEP_DEADBAND * Math.max(0, ...this.drivers.map(d => d.runningStepW ?? 0)),
                },
                hold,
            );
            let outW = r.outW;
            if (this.waitingForMin && !r.fixed && !hold) {
                // A device waits at 0 W because the power is below its smallest one. The output must not grow beyond
                // what is really there (battery before − grid): otherwise the device would start with too much, draw
                // from the grid and stop again, over and over.
                const sign = Math.sign(outW);
                const there = Math.max(0, sign * (this.lastAppliedW - gridCtl));
                if (Math.abs(outW) > there) {
                    outW = sign * there;
                    this.pi.preload(outW);
                }
            }
            const applied = this.applyAll(outW, r.fixed && !capped, status);
            this.debug(
                'pi',
                () =>
                    `PI: grid=${grid}W | err=${r.error.toFixed(1)} | P=${r.pShare.toFixed(1)} | I=${r.iShare.toFixed(1)} | raw=${r.raw.toFixed(1)}${hold ? ' | dead time' : ''}` +
                    ` | limit C/D=${Math.round(maxCharge)}/${Math.round(maxDischarge)}W | set=${Math.round(applied.sum)}W` +
                    ` | ${this.drivers.map(d => d.debugText()).join(' | ')}`,
            );
            this.watchControl(now, status, applied.sum, r.fixed || hold, grid);
            this.lastAppliedW = applied.sum;
            this.fixedBefore = fixedNow;
            // During the switch lock a device stands at 0 W; the integral follows the actually applied value,
            // otherwise the controller overshoots after the lock. The switch threshold is deliberately NOT
            // followed, so a lasting small surplus triggers the switch eventually.
            if (applied.blocked) {
                this.pi.preload(applied.sum);
            }
            this.waitingForMin = applied.belowMin && !r.fixed;
            this.publishStatus(target.source, target.mode, info, applied.sum, maxCharge, maxDischarge);
            this.lastControlMs = now;
        } catch (e) {
            this.io.log.warn('cycle', `Error in the control cycle: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    /**
     * Debug line that is only built when debug logging is on (the cycle runs every 1-5 s).
     *
     * @param key dedup key
     * @param msg builds the line
     */
    private debug(key: string, msg: () => string): void {
        const log = this.io.log;
        if (log.debugEnabled?.() !== false) {
            log.debug(key, msg());
        }
    }

    /**
     * @param name device name
     * @returns the own state ids of the device
     */
    private idsOf(name: string): DeviceIds {
        let ids = this.deviceIds.get(name);
        if (!ids) {
            const b = `devices.${name}`;
            ids = Object.fromEntries(DEVICE_STATES.map(k => [k, `${b}.${k}`])) as DeviceIds;
            this.deviceIds.set(name, ids);
        }
        return ids;
    }

    /**
     * Floor of a fixed target (grid charging/discharging), limited to what the devices can do. A full (charging) or
     * empty (discharging) Zendure allows only its measured power + edgeReserveW, so the capped floor follows the
     * measurement noise. It is held while the allowance stays within CAPPED_FLOOR_BAND_W above it; a lower
     * allowance applies at once (never more than the devices allow).
     *
     * @param minW required power of the target [W], 0 = none
     * @param maxW what the devices can do right now [W]
     * @param sign +1 charge, -1 discharge
     * @param edge a battery is at its SoC limit in this direction (otherwise the floor stays exact)
     * @returns the floor [W]
     */
    private holdCappedFloor(minW: number, maxW: number, sign: 1 | -1, edge: boolean): number {
        const floor = Math.min(minW, maxW);
        const prev = sign * this.cappedFloorW;
        if (!(edge && floor > 0 && floor < minW)) {
            if (prev > 0) {
                this.cappedFloorW = 0;
            }
            return floor;
        }
        const held = prev > 0 && floor >= prev && floor < prev + CAPPED_FLOOR_BAND_W ? prev : floor;
        this.cappedFloorW = sign * held;
        return held;
    }

    /**
     * Warnings when the tuning no longer fits: oscillation of the whole control, and batteries that react clearly
     * slower than at their self test. Only warns, the tuning is not changed (see controlMonitor.ts).
     *
     * @param now time [ms]
     * @param status device status of this cycle
     * @param totalW applied total power [W]
     * @param fixedOrHold true for fixed targets or the hold after them (no free control)
     * @param grid grid power of this cycle [W]
     */
    private watchControl(
        now: number,
        status: DeviceStatus[],
        totalW: number,
        fixedOrHold: boolean,
        grid: number,
    ): void {
        if (fixedOrHold) {
            this.oscillation.reset();
        } else {
            // House load = grid import minus what the batteries charge (batteryPowerW: + discharge).
            const charging = this.drivers.reduce((s, d) => s - d.batteryPowerW(), 0);
            const load = Number.isFinite(grid) && Number.isFinite(charging) ? grid - charging : NaN;
            const calm = this.oscillation.judge(this.oscillation.add(now, totalW, load));
            if (calm === true) {
                this.io.log.warn(
                    'oscillation',
                    'The control oscillates (the battery power swings back and forth). Possible causes: the self test no longer fits (device, firmware or grid meter changed) - repeat it for every battery (devices.<name>.test.start); or a load that switches on and off regularly (e.g. induction hob). If it persists, lower KI in the Expert tab (with automatic tuning switched off).',
                );
            } else if (calm === false) {
                this.io.log.warn('oscillation', '', 'The control is calm again.');
            }
        }
        this.drivers.forEach((d, i) => {
            const s = status[i];
            let m = this.reaction.get(d.name);
            if (!m) {
                m = new ReactionMonitor();
                this.reaction.set(d.name, m);
            }
            const command = d.appliedW;
            const usable =
                !!s &&
                s.online &&
                !s.calibrating &&
                !s.retrying &&
                s.soc > s.minSoc + 3 &&
                s.soc < s.maxSoc - 3 &&
                (command >= 0 ? command <= s.canChargeW : -command <= s.canDischargeW);
            const selfTest = this.results.get(d.name)?.responseTimeS ?? 0;
            const slowS = m.add(now, command, -d.batteryPowerW(), usable, selfTest);
            if (slowS > 0) {
                this.io.log.warn(
                    `slow_${d.name}`,
                    `${d.name}: reacts clearly slower than at its self test (about ${Math.round(slowS)} s instead of ${selfTest} s). Check the device and its connection, then repeat the self test (devices.${d.name}.test.start).`,
                );
            } else if (slowS === 0) {
                this.io.log.warn(`slow_${d.name}`, '', `${d.name}: reacts as fast as at its self test again.`);
            }
        });
    }

    /**
     * Distributes the total power and sets all devices. A device that first has to switch its direction stands at
     * 0 W until the load-free switch (up to about 25 s); its share is taken over by devices already set to the
     * matching direction (up to their limit), without an extra relay switch.
     *
     * @param totalW total power (+ charge / − discharge)
     * @param fixed true for fixed targets (no hysteresis/write threshold)
     * @param status device status
     * @returns sum of the applied power and whether a device was held back
     */
    private applyAll(totalW: number, fixed: boolean, status: DeviceStatus[]): AppliedTotal {
        const targets = this.distributor.distribute(
            totalW,
            status,
            this.drivers.map(d => d.priority),
        );
        const direction = Math.sign(totalW);
        const wanted = direction > 0 ? 'charge' : 'discharge';
        let sum = 0;
        let blocked = false;
        let belowMin = false;
        let missing = 0;
        const needsSwitch = (i: number): boolean => {
            const s = status[i];
            const w = targets[i] ?? 0;
            return (
                !!s && s.online && w !== 0 && s.direction !== null && s.direction !== (w > 0 ? 'charge' : 'discharge')
            );
        };
        const applyOne = (i: number, w: number): number => {
            const d = this.drivers[i];
            const s = status[i];
            if (!d) {
                return 0;
            }
            if (!s || !s.online) {
                if (d.appliedW !== 0) {
                    d.zero();
                }
                this.publish(this.idsOf(d.name).power, 0);
                return 0;
            }
            const r = d.apply(w, fixed, this.settings.switchThresholdW);
            sum += r.appliedW;
            if (r.blocked && w !== 0) {
                blocked = true;
            }
            belowMin ||= r.belowMin === true;
            this.publish(this.idsOf(d.name).power, Math.round(r.appliedW));
            return r.appliedW;
        };
        const idx = this.drivers.map((_, i) => i);
        for (const i of idx.filter(needsSwitch)) {
            const w = targets[i] ?? 0;
            missing += Math.abs(w) - Math.abs(applyOne(i, w));
        }
        for (const i of idx.filter(i => !needsSwitch(i))) {
            let w = targets[i] ?? 0;
            const s = status[i];
            if (missing > 0 && direction !== 0 && s && s.online && (s.direction === wanted || s.direction === null)) {
                const possible = direction > 0 ? s.canChargeW : s.canDischargeW;
                const more = Math.max(0, Math.min(possible - Math.abs(w), missing));
                w += direction * more;
                missing -= more;
            }
            applyOne(i, Math.round(w));
        }
        if (this.drivers.length > 1) {
            this.debug('distribution', () => `Distribution ${Math.round(totalW)}W -> ${targets.join(' / ')}W`);
        }
        return { sum, blocked, belowMin };
    }

    /**
     * Reports device failures/returns and writes the device states and the sums for evcc.
     *
     * @param status device status
     * @param now time [ms]
     */
    private reportDevices(status: DeviceStatus[], now: number): void {
        let cap = 0;
        let weightSum = 0;
        let socCap = 0;
        let power = 0;
        let pv = 0;
        let maxC = 0;
        let maxD = 0;
        let minCap = 0;
        let maxCap = 0;
        let capControllable = 0;
        let onlineCount = 0;
        // Capacity weighting only works if every device has one: a device without would count like 1 Wh and
        // vanish from the mean (8 kWh at 80 % + unknown at 20 % would give 80 %). Until all are entered, all
        // count equally (a warning at the start asks for the missing value).
        const equalWeights = this.drivers.some(d => !(Number.isFinite(d.capacityWh) && d.capacityWh > 0));
        this.drivers.forEach((d, i) => {
            const s = status[i];
            if (!s) {
                return;
            }
            const ids = this.idsOf(d.name);
            this.io.log.warn(
                `device_${d.name}`,
                s.online ? '' : `${d.name} is not reachable - not controlled until it returns.`,
                `${d.name} reachable again.`,
            );
            const state = !s.online
                ? 'offline'
                : s.calibrating
                  ? 'calibrating'
                  : s.soc >= s.maxSoc
                    ? 'full'
                    : s.soc <= s.minSoc
                      ? 'empty'
                      : 'ready';
            this.publish(ids.status, s.online && s.note && !s.calibrating ? `${state}, ${s.note}` : state);
            this.publish(ids.soc, Math.round(s.soc));
            this.publish(ids.chargeLimit, Math.round(s.canChargeW));
            this.publish(ids.dischargeLimit, Math.round(s.canDischargeW));
            if (!Number.isNaN(s.temperatureC)) {
                this.publish(ids.temperature, Math.round(s.temperatureC));
            }
            this.publish(ids.capacity, Number.isFinite(s.capacityWh) ? Math.round(s.capacityWh / 10) / 100 : null);
            this.reportInfo(d, s.soc, now);
            if (!s.online) {
                return;
            }
            onlineCount++;
            const weight = equalWeights ? 1 : s.capacityWh;
            cap += Number.isFinite(s.capacityWh) ? s.capacityWh : 0;
            socCap += s.soc * weight;
            weightSum += weight;
            if (!s.calibrating) {
                maxC += s.maxChargeW;
                maxD += s.maxDischargeW;
                minCap += s.minSoc * weight;
                maxCap += s.maxSoc * weight;
                capControllable += weight;
            }
            power += d.batteryPowerW();
            pv += d.solarW();
        });
        this.publish('info.connection', onlineCount > 0);
        // 5 W steps: evcc needs no watt resolution; unrounded it were ~1200 MQTT writes per hour.
        this.publish('evcc.power', Math.round(power / 5) * 5);
        // Without any device online the last SoC and capacity stay: 0 would tell evcc the battery is empty.
        if (weightSum > 0) {
            this.publish('evcc.soc', Math.round((socCap / weightSum) * 10) / 10);
            this.publish('evcc.capacity', Math.round(cap / 10) / 100);
        }
        this.publish('evcc.pvPower', Math.round(pv));
        // evcc reads power and SoC limits with every optimizer run; with several devices the sum or the capacity
        // weighted mean counts. Calibrating devices don't count for the limits (they don't follow commands). If
        // no device is controllable, the last values stay (0 W or 0 % would not be valid limits for evcc).
        if (capControllable > 0) {
            this.publish('evcc.maxChargePower', Math.round(maxC));
            this.publish('evcc.maxDischargePower', Math.round(maxD));
            this.publish('evcc.minSoc', Math.round(minCap / capControllable));
            this.publish('evcc.maxSoc', Math.round(maxCap / capControllable));
        }
    }

    /**
     * Warns once about cells that drift apart. Near full and near empty a LiFePO4 pack shows a large spread for a
     * while (seen at 100 %: up to 0.22 V for a minute) - that is normal and is where the cells get balanced. Only a
     * spread that lasts in the middle range points to a pack that needs a full charge.
     *
     * @param name device name
     * @param spreadV spread of the cell voltages [V]
     * @param soc state of charge [%]
     * @param now time [ms]
     */
    private checkCellSpread(name: string, spreadV: number, soc: number, now: number): void {
        const key = `cells_${name}`;
        const midRange = soc >= 15 && soc <= 90;
        if (!Number.isFinite(spreadV) || spreadV < 0.1) {
            this.cellSpreadSince.delete(name);
            this.io.log.warn(key, '', `${name}: the cell voltages are close together again.`);
            return;
        }
        if (spreadV <= 0.15 || !midRange) {
            this.cellSpreadSince.delete(name);
            return;
        }
        const since = this.cellSpreadSince.get(name) ?? now;
        this.cellSpreadSince.set(name, since);
        if (now - since >= 10 * 60000) {
            // The text stays the same while the warning lasts, so it is logged only once.
            this.io.log.warn(
                key,
                `${name}: the cell voltages differ by more than 0.15 V for 10 minutes - a full charge lets the cells balance.`,
            );
        }
    }

    /**
     * Writes the additional information of a device (model, packs …) - display only.
     *
     * @param d the device
     * @param soc state of charge of the device [%]
     * @param now time [ms]
     */
    private reportInfo(d: BatteryDriver, soc: number, now: number): void {
        const info = d.info?.();
        if (!info) {
            return;
        }
        const ids = this.idsOf(d.name);
        const round = (v: number, digits: number): number | null =>
            Number.isFinite(v) ? Math.round(v * 10 ** digits) / 10 ** digits : null;
        this.publish(ids.model, info.model);
        this.publish(ids.firmware, info.firmware);
        this.publish(ids.packState, info.packState);
        this.publish(ids.remainingTime, round(info.remainingMin, 0));
        this.publish(ids.cellSpread, round(info.cellSpreadV, 3));
        this.publish(ids.packTempMin, round(info.packTempMinC, 1));
        this.publish(ids.packTempMax, round(info.packTempMaxC, 1));
        this.publish(ids.energyFromGrid, round(info.energyFromGridKwh, 3));
        this.publish(ids.energyToHome, round(info.energyToHomeKwh, 3));
        this.checkCellSpread(d.name, info.cellSpreadV, soc, now);
        for (const p of info.packs) {
            const pb = `devices.${d.name}.packs.${p.sn}`;
            this.publish(`${pb}.soc`, round(p.soc, 0));
            this.publish(`${pb}.power`, round(p.powerW, 0));
            this.publish(`${pb}.state`, p.state);
            this.publish(`${pb}.temperature`, round(p.temperatureC, 1));
            this.publish(`${pb}.minCellVoltage`, round(p.minCellV, 3));
            this.publish(`${pb}.maxCellVoltage`, round(p.maxCellV, 3));
            this.publish(`${pb}.voltage`, round(p.voltageV, 2));
            this.publish(`${pb}.current`, round(p.currentA, 1));
            this.publish(`${pb}.firmware`, p.firmware);
        }
    }

    /**
     * Plan following: sets the charge cap to max(planned charge, surplus − planned feed-in). The surplus (feed-in
     * plus current charge power) is filtered; unfiltered, a just raised charge power would raise its own cap.
     * Errors go in the safe direction: rather charge than feed in.
     *
     * @param t target of this cycle (maxChargeW may be lowered)
     * @param grid current grid power
     * @param status device status of this cycle
     */
    private applyPlanFollowing(t: Target, grid: number, status: DeviceStatus[]): void {
        const feedIn = t.planFeedInW ?? 0;
        if (!(feedIn > 0)) {
            this.surplusW = NaN;
            return;
        }
        // Surplus in front of the batteries = feed-in + what they really take at the AC side. The measured value, not
        // the command: a full battery keeps a request it does not take, which would inflate the surplus.
        const measuredAc = this.drivers.reduce((sum, d) => sum - d.batteryPowerW() - d.solarW(), 0);
        const raw = -grid + (Number.isFinite(measuredAc) ? measuredAc : this.lastAppliedW);
        const dtS = this.params.intervalMs / 1000;
        const alpha = dtS / (this.params.surplusFilterS + dtS);
        this.surplusW = Number.isNaN(this.surplusW) ? raw : this.surplusW + alpha * (raw - this.surplusW);
        const rawCap = Math.max(t.planChargeW ?? 0, this.surplusW - feedIn);
        let cap = Math.max(0, Math.floor(rawCap / this.params.capStepW) * this.params.capStepW);
        // Charging is allowed in this mode. When every battery that could charge is full, the full ones keep their
        // small top-up allowance (Zendure: measured power + edgeReserveW) - the BMS takes only what it wants for
        // topping up and balancing. Not while one is still below its limit (it would take that allowance from the
        // planned feed-in), and not when the plan limits the charge power (the plan applies then).
        const charging = status.filter(s => s.online && s.canChargeW > 0);
        if (
            (t.planChargeW ?? 0) <= this.params.planThresholdW &&
            charging.length > 0 &&
            charging.every(s => s.soc >= s.maxSoc)
        ) {
            cap = Math.max(
                cap,
                charging.reduce((sum, s) => sum + s.canChargeW, 0),
            );
        }
        if (cap < t.maxChargeW) {
            t.maxChargeW = cap;
        }
        this.debug(
            'plan',
            () =>
                `Plan following: surplus ${Math.round(this.surplusW)}W, plan charge ${Math.round(t.planChargeW ?? 0)}W / feed in ${Math.round(feedIn)}W -> charge cap ${t.maxChargeW}W`,
        );
    }

    /**
     * Logs a change of the grid sensor state and writes it to status.gridSensor.
     *
     * @param key fault key, "" = plausible
     * @param msg fault text
     */
    private reportGridFault(key: string, msg: string): void {
        // The text contains running numbers (seconds, watts): only a new fault is a new log entry, not every cycle.
        if (key !== this.gridFaultKey) {
            this.gridFaultKey = key;
            this.io.log.warn(
                'grid',
                msg ? `${msg}. Control paused, batteries set to a defined state.` : '',
                'Grid sensor plausible again. Control resumes.',
            );
        }
        this.publish('status.gridSensor', key ? msg : 'OK');
    }

    /**
     * Logs a change of source, mode or limits (only on change).
     *
     * @param t current target
     */
    private logStatusChange(t: Target): void {
        const key = [
            t.source,
            t.mode,
            Math.round(t.minChargeW),
            Math.round(t.maxChargeW),
            Math.round(t.minDischargeW),
            Math.round(t.maxDischargeW),
            t.planFeedInW ? 'PF' : '',
        ].join('|');
        if (key === this.lastStatusKey) {
            return;
        }
        this.lastStatusKey = key;
        this.io.log.info(`[${t.source}] ${t.info}`);
    }

    /**
     * Writes the status states (only on change).
     *
     * @param source source of the target
     * @param mode battery mode
     * @param info status text
     * @param appliedW applied total power
     * @param maxCharge effective charge limit
     * @param maxDischarge effective discharge limit
     */
    private publishStatus(
        source: TargetSource | '',
        mode: string,
        info: string,
        appliedW: number,
        maxCharge: number,
        maxDischarge: number,
    ): void {
        this.publish('status.source', source);
        this.publish('status.mode', mode);
        this.publish('status.info', info);
        this.publish('status.power', Math.round(appliedW));
        this.publish('status.chargeLimit', Math.round(maxCharge));
        this.publish('status.dischargeLimit', Math.round(maxDischarge));
    }

    /** Shows the values of the batteries that regulate themselves below devices.<name>. */
    private reportObserved(): void {
        for (const r of this.coordinator.readings()) {
            const b = `devices.${r.name}`;
            this.publish(`${b}.status`, r.online ? 'regulates itself' : 'offline');
            this.publish(`${b}.soc`, Number.isFinite(r.soc) ? Math.round(r.soc) : null);
            this.publish(`${b}.power`, Number.isFinite(r.powerW) ? Math.round(r.powerW) : null);
        }
    }

    /** @returns true while the control runs (switched on and not stopped by an external watchdog) */
    public get enabled(): boolean {
        return this.settings.enabled && this.settings.externalStop !== true;
    }

    /**
     * @param name device name (object tree)
     * @returns true if the controller controls a device of this name
     */
    public hasDevice(name: string): boolean {
        return this.drivers.some(d => d.name === name);
    }

    /**
     * Requests a self test of a device. It starts with the next cycle if the conditions are met; while another
     * test runs or waits, it is queued and runs afterwards.
     *
     * @param name device name
     */
    public requestSelfTest(name: string): void {
        const running = this.test ? (this.drivers[this.test.idx]?.name ?? '') : '';
        if (running === name || this.testQueue.includes(name)) {
            return;
        }
        this.testQueue.push(name);
        const before = running || (this.testQueue.length > 1 ? this.testQueue[this.testQueue.length - 2] : '');
        this.publish(
            `devices.${name}.test.state`,
            before ? `waiting: runs after the self test of ${before}` : 'requested',
        );
    }

    /**
     * Stops a running self test.
     *
     * @param name device name
     */
    public abortSelfTest(name: string): void {
        if (this.test && this.drivers[this.test.idx]?.name === name) {
            this.test.run.abort('stopped by the user');
            this.finishSelfTest();
        } else if (this.testQueue.includes(name)) {
            this.testQueue = this.testQueue.filter(n => n !== name);
            this.publish(`devices.${name}.test.state`, 'aborted: stopped by the user');
        }
    }

    /**
     * Stores a known result (e.g. from the states at the start), without applying the tuning yet.
     *
     * @param name device name
     * @param r result
     */
    public setSelfTestResult(name: string, r: SelfTestResult): void {
        this.results.set(name, r);
        this.drivers
            .find(d => d.name === name)
            ?.setMinPower?.(minPowerWithMargin(r.minChargeW), minPowerWithMargin(r.minDischargeW));
    }

    /**
     * Feeds a new grid meter value to a running self test (event driven for exact timing).
     *
     * @param w grid power
     * @param ts time of the value
     */
    public onGrid(w: number, ts: number): void {
        this.test?.run.onGrid(this.gridSign * w, ts);
    }

    /**
     * Checks the conditions and starts a requested self test.
     *
     * @param name device name
     * @param status device status of this cycle
     * @param target target of this cycle
     * @param faultKey grid sensor fault ("" = plausible)
     */
    private startSelfTest(name: string, status: DeviceStatus[], target: Target, faultKey: string): void {
        const idx = this.drivers.findIndex(d => d.name === name);
        const s = status[idx];
        const refuse = (why: string): void => {
            this.publish(`devices.${name}.test.state`, `not started: ${why}`);
            this.io.log.warn('selftest', `Self test of ${name} not started: ${why}.`);
        };
        if (idx < 0 || !s) {
            return;
        }
        if (!s.online || s.calibrating) {
            return refuse('the device is offline or calibrating');
        }
        if (faultKey) {
            return refuse('the grid sensor is not plausible');
        }
        if (target.mode !== 'normal' || target.minChargeW > 0 || target.minDischargeW > 0) {
            return refuse('evcc requested a fixed battery mode');
        }
        if (this.coordinator.active) {
            // Its inverter would compensate the test steps at the meter, the result would be wrong.
            return refuse('a battery that regulates itself is configured');
        }
        const d = this.drivers[idx];
        const probeMin = !!d?.probesMinPower && !!d.setMinPower;
        const run = new SelfTest(Date.now(), s.canChargeW, s.canDischargeW, undefined, probeMin);
        if (run.isDone) {
            return refuse(run.error);
        }
        this.io.log.warn('selftest', '');
        this.io.log.info(
            `Self test of ${name} started: small power steps, the other batteries keep their power. This takes a few minutes.`,
        );
        // The search of the smallest power needs the exact small values, so no rounding during the test.
        if (probeMin) {
            d?.setMinPower?.(1, 1);
        }
        this.test = { idx, run, applied: false };
    }

    /**
     * One cycle of the running self test: only the tested device gets new targets, the others keep their power.
     *
     * @param now current time
     * @param status device status of this cycle
     */
    private runSelfTest(now: number, status: DeviceStatus[]): void {
        const t = this.test;
        if (!t) {
            return;
        }
        const d = this.drivers[t.idx];
        if (!d || !status[t.idx]?.online) {
            t.run.abort('the device went offline');
            this.finishSelfTest();
            return;
        }
        const cmd = t.run.cycle(now, t.applied, -d.batteryPowerW());
        // Fixed = no hysteresis and no write threshold: the step must reach the device exactly.
        const r = d.apply(cmd.targetW, true, 0);
        // Devices with power steps (own-broker Zendure) round the step: taken when it went out in the right direction.
        t.applied = !r.blocked && (r.appliedW === cmd.targetW || r.appliedW * cmd.targetW > 0);
        this.publish(this.idsOf(d.name).power, Math.round(r.appliedW));
        this.publish(`devices.${d.name}.test.state`, t.run.statusText);
        this.lastAppliedW = this.drivers.reduce((sum, x) => sum + x.appliedW, 0);
        this.publishStatus('', 'self test', `Self test of ${d.name}: ${t.run.statusText}`, this.lastAppliedW, 0, 0);
        this.io.log.debug('selftest', `Self test ${d.name}: ${t.run.statusText}`);
        if (cmd.done) {
            this.finishSelfTest();
        }
    }

    /** Ends the self test: stores the result, sets the tuning, hands back to the controller bumplessly. */
    private finishSelfTest(): void {
        const t = this.test;
        if (!t) {
            return;
        }
        this.test = null;
        const d = this.drivers[t.idx];
        if (!d) {
            return;
        }
        const b = `devices.${d.name}.test`;
        const r = t.run.error ? null : t.run.result();
        // Measured minimum (also partly: one direction may not have been possible) or back to the old values.
        const old = this.results.get(d.name);
        const minC = Number.isFinite(r?.minChargeW) ? (r?.minChargeW ?? NaN) : (old?.minChargeW ?? NaN);
        const minD = Number.isFinite(r?.minDischargeW) ? (r?.minDischargeW ?? NaN) : (old?.minDischargeW ?? NaN);
        d.setMinPower?.(minPowerWithMargin(minC), minPowerWithMargin(minD));
        if (r) {
            r.minChargeW = minC;
            r.minDischargeW = minD;
            this.results.set(d.name, r);
            this.publish(`${b}.deadTime`, r.deadTimeS);
            this.publish(`${b}.responseTime`, r.responseTimeS);
            this.publish(`${b}.settleTime`, r.settleTimeS);
            this.publish(`${b}.gain`, r.gainPct);
            this.publish(`${b}.stepPower`, r.stepW);
            this.publish(`${b}.meterNoise`, Number.isFinite(r.meterNoiseW) ? r.meterNoiseW : null);
            this.publish(`${b}.meterInterval`, Number.isFinite(r.meterIntervalS) ? r.meterIntervalS : null);
            if (d.probesMinPower) {
                this.publish(`${b}.minCharge`, Number.isFinite(minC) ? minC : null);
                this.publish(`${b}.minDischarge`, Number.isFinite(minD) ? minD : null);
            }
            this.publish(`${b}.lastRun`, Date.now());
            this.publish(
                `${b}.state`,
                `finished: response ${r.responseTimeS} s, dead time ${r.deadTimeS} s, gain ${r.gainPct} %`,
            );
            const mins = d.probesMinPower
                ? `, smallest power: charging ${Number.isFinite(minC) ? `${minC} W` : 'not measured'}, discharging ${Number.isFinite(minD) ? `${minD} W` : 'not measured'} (the control keeps one step above)`
                : '';
            this.io.log.info(
                `Self test of ${d.name} finished: dead time ${r.deadTimeS} s, response (63 %) ${r.responseTimeS} s, 90 % after ${r.settleTimeS} s, gain ${r.gainPct} %${mins}, grid meter: restlessness ${Number.isFinite(r.meterNoiseW) ? `${r.meterNoiseW} W` : 'unknown'}, a value every ${Number.isFinite(r.meterIntervalS) ? `${r.meterIntervalS} s` : '? s'}.`,
            );
            if (r.gainPct < 80 || r.gainPct > 120) {
                this.io.log.warn(
                    `gain_${d.name}`,
                    `${d.name}: the meter only saw ${r.gainPct} % of the commanded power - check the sign/unit of the states or the device limits.`,
                );
            } else {
                this.io.log.warn(`gain_${d.name}`, '');
            }
            this.applyTuning(true);
        } else {
            this.publish(`${b}.state`, t.run.statusText);
            this.io.log.info(`Self test of ${d.name} ${t.run.statusText}.`);
        }
        // Bumpless: the controller continues from the power the batteries run at now.
        this.pi.preload(this.drivers.reduce((s, x) => s + x.appliedW, 0));
        this.lastStatusKey = '';
    }

    /**
     * Tunes the control from the self test results (only if every device was measured), otherwise the settings apply:
     * - KI from the slowest response time, limited by the meter interval, so a slow device or meter doesn't make the
     *   control oscillate.
     * - Deadband: the largest of 15 W, the restlessness of the grid meter and half the smallest power of the
     *   batteries - below that the control would only chase noise or switch a device between 0 W and its minimum.
     * - Cycle: one value of the grid meter per cycle (1 to 5 s); a faster cycle would only see old values again.
     *
     * @param log log a change
     */
    private applyTuning(log: boolean): void {
        const known = this.drivers.map(d => this.results.get(d.name));
        // Needs at least one controlled device: [].every() is true and Math.min() of nothing is Infinity.
        const complete = this.autoTune && known.length > 0 && known.every(r => r && r.responseTimeS > 0);
        const results = complete ? known.filter((r): r is SelfTestResult => !!r) : [];
        const slowest = complete ? Math.max(...results.map(r => r.responseTimeS)) : NaN;
        const settle = complete ? Math.max(...results.map(r => r.settleTimeS)) : NaN;
        // Values older self tests did not measure count as unknown (0 or NaN).
        const measured = (v: number[]): number[] => v.filter(x => x > 0);
        const noise = measured(results.map(r => r.meterNoiseW));
        const gaps = measured(results.map(r => r.meterIntervalS));
        const gapS = gaps.length ? Math.max(...gaps) : NaN;
        const ki = complete ? kiForResponseTime(slowest, gapS) : this.configuredKi;
        const before = { ki: this.params.ki, deadbandW: this.params.deadbandW, intervalMs: this.params.intervalMs };
        this.params.ki = Number.isFinite(ki) ? ki : this.configuredKi;
        // The hold after grid charging must cover the time the meter needs to show the step.
        this.params.transitionMaxMs = complete
            ? Math.max(this.configuredTransitionMs, Math.round(settle * 2000))
            : this.configuredTransitionMs;

        const noiseW = noise.length ? Math.max(...noise) : NaN;
        // A battery without a minimum (0) can follow any small power, so it sets no limit.
        const smallestW = Math.min(...this.drivers.map(d => Math.max(0, d.minPowerW ?? 0)));
        const halfMinW = complete && smallestW > 0 ? Math.round(smallestW / 2) : NaN;
        const autoDeadband = complete && (noise.length > 0 || halfMinW > 0);
        this.params.deadbandW = autoDeadband
            ? Math.min(
                  AUTO_DEADBAND_MAX_W,
                  Math.max(AUTO_DEADBAND_MIN_W, Number.isFinite(noiseW) ? noiseW : 0, halfMinW > 0 ? halfMinW : 0),
              )
            : this.configuredDeadbandW;
        const gapMs = Math.round(gapS * 1000);
        this.params.intervalMs = Number.isFinite(gapMs)
            ? Math.min(AUTO_INTERVAL_MAX_MS, Math.max(AUTO_INTERVAL_MIN_MS, gapMs))
            : this.configuredIntervalMs;

        this.pi.setRange(this.maxChargeTotal, this.maxDischargeTotal);
        this.publish('status.ki', this.params.ki);
        let text: string;
        if (complete) {
            const db = autoDeadband
                ? `deadband ${this.params.deadbandW} W (meter restlessness ${Number.isFinite(noiseW) ? `${noiseW} W` : 'unknown'}, half the smallest battery power ${halfMinW > 0 ? `${halfMinW} W` : 'none'}, at least ${AUTO_DEADBAND_MIN_W} W)`
                : `deadband ${this.params.deadbandW} W from the settings (repeat the self test to measure it)`;
            const cyc = Number.isFinite(gapMs)
                ? `cycle ${this.params.intervalMs / 1000} s (the meter sends a value every ${gapMs / 1000} s, 1-5 s)`
                : `cycle ${this.params.intervalMs / 1000} s from the settings (repeat the self test to measure it)`;
            const pace =
                this.params.ki < kiForResponseTime(slowest)
                    ? `the meter interval ${gapS} s`
                    : `the slowest response time ${slowest} s`;
            text = `automatic: KI ${this.params.ki} from ${pace}, ${db}, ${cyc}`;
        } else {
            const set = `KI ${this.params.ki}, deadband ${this.params.deadbandW} W, cycle ${this.params.intervalMs / 1000} s`;
            text = this.autoTune
                ? `settings: ${set} (run the self test of every battery for automatic tuning)`
                : `settings: ${set} (automatic tuning switched off)`;
        }
        this.publish('status.tuning', text);
        if (log) {
            const changes = [
                before.ki !== this.params.ki ? `KI ${before.ki} -> ${this.params.ki}` : '',
                before.deadbandW !== this.params.deadbandW
                    ? `deadband ${before.deadbandW} W -> ${this.params.deadbandW} W`
                    : '',
                before.intervalMs !== this.params.intervalMs
                    ? `cycle ${before.intervalMs / 1000} s -> ${this.params.intervalMs / 1000} s`
                    : '',
            ].filter(Boolean);
            if (changes.length) {
                this.io.log.info(`Control tuning: ${changes.join(', ')}.`);
            }
        }
        if (before.intervalMs !== this.params.intervalMs) {
            this.onIntervalChange?.(this.params.intervalMs);
        }
    }

    /** Sets all batteries to 0 W (the devices have no dead man's switch) and gives back their own control. */
    public shutdown(): void {
        this.drivers.forEach(d => (d.release ? d.release() : d.zero()));
        this.io.log.info('Control stopped. Batteries set to 0 W.');
    }
}
