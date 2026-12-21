import { BATTERY_MODE_BY_NUMBER, BatteryMode, type Suggestion, type Target, TargetSource } from './types';

/** Everything the mode selection needs for one cycle. */
export interface ModeInput {
    /** evcc was found (its grid power state exists). */
    evccPresent: boolean;
    /** Reason why evcc counts as failed, "" = alive. */
    evccSilent: string;
    /** evcc optimizer automatic sets the battery mode itself (optimizerAutomatic battery/full). */
    evccAutomatic: boolean;
    /** Current suggestion or the reason why there is none. */
    suggestion: Suggestion | string;
    /** Value of the evcc mode state (1 normal … 5 discharge). */
    evccModeNumber: number;
    /** Follow evcc's suggestions (false = pure zero feed-in, evcc's battery settings still apply). */
    followOptimizer: boolean;
    maxChargeTotalW: number;
    maxDischargeTotalW: number;
    /** Threshold for solver noise in suggestions [W]. */
    planThresholdW: number;
    /**
     * Planned grid charge/discharge power of the last suggestion with that action, if it is recent (0 = none).
     * evcc switches its mode a few seconds after the suggestion changes; meanwhile this keeps the planned power.
     */
    recentPlanW?: { charge: number; discharge: number };
}

/** Result of the mode selection. */
export interface ModeOutput {
    target: Target;
    /** Warning about an unknown suggestion action, "" = none. */
    unknownAction: string;
}

/**
 * Maps the action of an evcc suggestion to the mode names used here. evcc 0.320.0 (#36103) renamed "hold" to
 * "holddischarge"; older versions still send "hold". Without this, the check against BatteryMode failed, the
 * controller fell back to zero feed-in and discharged instead of holding.
 *
 * @param raw value of suggestion.action
 * @returns "hold" for "holddischarge", otherwise the value unchanged
 */
export function normalizeAction(raw: string): string {
    return raw.trim().toLowerCase() === 'holddischarge' ? BatteryMode.HOLD : raw.trim().toLowerCase();
}

/**
 * Creates the valid target according to the priority chain (the first matching line applies):
 * evcc missing or silent -> zero feed-in; evcc mode 2..5 -> evcc's battery mode; following off -> zero feed-in;
 * suggestion available -> suggestion (incl. plan following); otherwise -> zero feed-in.
 *
 * @param input inputs of this cycle
 * @returns the target, never null
 */
export function selectTarget(input: ModeInput): ModeOutput {
    const free: Target = {
        source: TargetSource.FALLBACK,
        mode: BatteryMode.NORMAL,
        minChargeW: 0,
        maxChargeW: input.maxChargeTotalW,
        minDischargeW: 0,
        maxDischargeW: input.maxDischargeTotalW,
        info: '',
    };
    const manual: Target = {
        ...free,
        source: TargetSource.MANUAL,
        info: 'Optimizer switched off: zero feed-in at the grid connection',
    };

    // 1. No evcc or evcc failed: pure zero feed-in, everything from evcc is ignored. Otherwise a grid charge
    // would go on forever after an evcc crash.
    if (!input.evccPresent) {
        return {
            target: input.followOptimizer
                ? { ...free, info: 'No evcc found: zero feed-in at the grid connection' }
                : manual,
            unknownAction: '',
        };
    }
    if (input.evccSilent) {
        return {
            target: input.followOptimizer ? { ...free, info: `Zero feed-in: ${input.evccSilent}` } : manual,
            unknownAction: '',
        };
    }

    // 2. evcc's battery mode. Without optimizer automatic evcc writes its battery settings here (2 = discharge
    // lock e.g. while fast charging, 3 = grid charging below the price limit, 5 = grid discharging); they always
    // apply, also in manual mode. With automatic the mode comes from the optimizer and only applies when
    // following it.
    const suggestion = typeof input.suggestion === 'string' ? null : input.suggestion;
    const modeNumber = Math.round(input.evccModeNumber);
    const evccMode = BATTERY_MODE_BY_NUMBER[modeNumber] ?? BatteryMode.NORMAL;
    if (evccMode !== BatteryMode.NORMAL && (!input.evccAutomatic || input.followOptimizer)) {
        const target = targetForMode(
            evccMode,
            suggestion,
            input.evccAutomatic ? TargetSource.OPTIMIZER : TargetSource.EVCC,
            input,
        );
        target.info = `${input.evccAutomatic ? 'evcc automatic' : 'evcc'}: ${target.info} (evcc mode ${modeNumber})`;
        return { target, unknownAction: '' };
    }

    // 3. Optimizer suggestion or zero feed-in.
    if (!input.followOptimizer) {
        return { target: manual, unknownAction: '' };
    }
    if (!suggestion) {
        return {
            target: {
                ...free,
                info: `Zero feed-in: ${typeof input.suggestion === 'string' ? input.suggestion : 'no suggestion'} (evcc optimizer off?)`,
            },
            unknownAction: '',
        };
    }
    const mode = (Object.values(BatteryMode) as string[]).includes(suggestion.action)
        ? (suggestion.action as BatteryMode)
        : null;
    if (mode === null) {
        return {
            target: { ...free, info: `Zero feed-in: unknown suggestion "${suggestion.action}"` },
            unknownAction: `Unknown evcc suggestion "${suggestion.action}" - falling back to zero feed-in.`,
        };
    }
    // Under evcc automatic evcc sets the mode itself; if it is still "normal", the suggestion is followed anyway -
    // that covers the short delay between suggestion and mode change.
    const target = targetForMode(mode, suggestion, TargetSource.OPTIMIZER, input);
    target.info = `Plan: ${target.info}`;
    return { target, unknownAction: '' };
}

/**
 * Translates a battery mode into limits for the sum of all devices.
 *
 * @param mode battery mode (evcc semantics)
 * @param s current suggestion (for powers and plan following) or null
 * @param source source of the target
 * @param input inputs of this cycle
 * @returns the target
 */
function targetForMode(mode: BatteryMode, s: Suggestion | null, source: TargetSource, input: ModeInput): Target {
    const t: Target = {
        source,
        mode,
        minChargeW: 0,
        maxChargeW: input.maxChargeTotalW,
        minDischargeW: 0,
        maxDischargeW: input.maxDischargeTotalW,
        info: '',
    };
    const plan = s ? `(plan: charge ${Math.round(s.chargeW)} W, discharge ${Math.round(s.dischargeW)} W)` : '';
    switch (mode) {
        case BatteryMode.CHARGE: {
            // evcc transfers no power with the mode change; the suggestion knows it (suggestion.charge). Under
            // optimizer automatic the suggestion changes a few seconds before evcc's mode (field case: plan already
            // "hold", mode still "charge" -> 15 s at full power instead of the planned 282 W): the last planned power
            // still applies. Without any plan (charging below a price limit) full power.
            const planned =
                s && s.action === BatteryMode.CHARGE && s.chargeW > input.planThresholdW
                    ? s.chargeW
                    : input.evccAutomatic
                      ? (input.recentPlanW?.charge ?? 0)
                      : 0;
            const w =
                planned > input.planThresholdW
                    ? Math.min(input.maxChargeTotalW, Math.round(planned))
                    : input.maxChargeTotalW;
            t.minChargeW = w;
            t.maxChargeW = w;
            t.maxDischargeW = 0;
            t.info = `Grid charging ${w} W`;
            break;
        }
        case BatteryMode.DISCHARGE: {
            const planned =
                s && s.action === BatteryMode.DISCHARGE && s.dischargeW > input.planThresholdW
                    ? s.dischargeW
                    : input.evccAutomatic
                      ? (input.recentPlanW?.discharge ?? 0)
                      : 0;
            const w =
                planned > input.planThresholdW
                    ? Math.min(input.maxDischargeTotalW, Math.round(planned))
                    : input.maxDischargeTotalW;
            t.minDischargeW = w;
            t.maxChargeW = 0;
            t.info = `Grid discharging at least ${w} W, charging blocked`;
            break;
        }
        case BatteryMode.HOLD:
            t.maxDischargeW = 0;
            t.info = `Hold - discharging blocked, surplus is charged ${plan}`.trim();
            break;
        case BatteryMode.HOLDCHARGE:
            t.maxChargeW = 0;
            t.info = `Charging blocked - home consumption is covered ${plan}`.trim();
            break;
        default: {
            // evcc expresses "charge X W now, feed in the rest" only as "normal"; freely controlled the battery
            // would take the whole surplus. Rule: at least the planned charge, above that only the surplus beyond
            // the planned feed-in (suggestion.grid); discharging free.
            const planFeedIn =
                s && s.gridW !== null && s.dischargeW <= input.planThresholdW ? Math.max(0, -s.gridW) : 0;
            if (s && planFeedIn > input.planThresholdW) {
                t.planFeedInW = planFeedIn;
                t.planChargeW = Math.min(input.maxChargeTotalW, s.chargeW);
                t.info = `Normal - plan following: charge ${Math.round(s.chargeW)} W, feed in ${Math.round(planFeedIn)} W, extra yield into the battery; discharging free`;
            } else {
                t.info = `Normal - charging and discharging free ${plan}`.trim();
            }
        }
    }
    return t;
}
