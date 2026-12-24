import assert from 'node:assert/strict';
import { type ModeInput, normalizeAction, selectTarget } from './modeSelector';
import { BatteryMode, TargetSource } from './types';

const base: ModeInput = {
    evccPresent: true,
    evccSilent: '',
    evccAutomatic: false,
    suggestion: 'evcc delivers no suggestion',
    evccModeNumber: 1,
    followOptimizer: true,
    maxChargeTotalW: 2400,
    maxDischargeTotalW: 2400,
    planThresholdW: 50,
};

describe('selectTarget', () => {
    it('does zero feed-in without evcc', () => {
        const { target } = selectTarget({ ...base, evccPresent: false });
        assert.equal(target.source, TargetSource.FALLBACK);
        assert.equal(target.maxChargeW, 2400);
        assert.equal(target.maxDischargeW, 2400);
    });

    it('ignores evcc modes when evcc is silent (no endless grid charging)', () => {
        const { target } = selectTarget({ ...base, evccSilent: 'no data', evccModeNumber: 3 });
        assert.equal(target.minChargeW, 0);
        assert.equal(target.source, TargetSource.FALLBACK);
    });

    it('blocks discharging in mode 2 (holddischarge)', () => {
        const { target } = selectTarget({ ...base, evccModeNumber: 2 });
        assert.equal(target.mode, BatteryMode.HOLD);
        assert.equal(target.maxDischargeW, 0);
        assert.equal(target.maxChargeW, 2400);
        assert.equal(target.source, TargetSource.EVCC);
    });

    it('charges from the grid with the suggested power in mode 3', () => {
        const { target } = selectTarget({
            ...base,
            evccModeNumber: 3,
            suggestion: { action: 'charge', chargeW: 1200, dischargeW: 0, gridW: 1500 },
        });
        assert.equal(target.minChargeW, 1200);
        assert.equal(target.maxChargeW, 1200);
        assert.equal(target.maxDischargeW, 0);
    });

    it('charges with full power in mode 3 without a suggestion', () => {
        const { target } = selectTarget({ ...base, evccModeNumber: 3 });
        assert.equal(target.minChargeW, 2400);
    });

    it('keeps the planned grid charge power while evcc still reports "charge" after the plan moved on', () => {
        const hold = { action: BatteryMode.HOLD, chargeW: 0, dischargeW: 0, gridW: 300 };
        const { target } = selectTarget({
            ...base,
            evccAutomatic: true,
            evccModeNumber: 3,
            suggestion: hold,
            recentPlanW: { charge: 282, discharge: 0 },
        });
        assert.equal(target.minChargeW, 282);
        assert.equal(target.maxChargeW, 282);
    });

    it('charges with full power when the plan moved on and no recent planned power is known', () => {
        const hold = { action: BatteryMode.HOLD, chargeW: 0, dischargeW: 0, gridW: 300 };
        const { target } = selectTarget({
            ...base,
            evccAutomatic: true,
            evccModeNumber: 3,
            suggestion: hold,
            recentPlanW: { charge: 0, discharge: 0 },
        });
        assert.equal(target.minChargeW, 2400);
    });

    it('ignores a recent planned power without optimizer automatic (charging below a price limit)', () => {
        const { target } = selectTarget({
            ...base,
            evccModeNumber: 3,
            recentPlanW: { charge: 282, discharge: 0 },
        });
        assert.equal(target.minChargeW, 2400);
    });

    it('keeps the planned grid discharge power while evcc still reports "discharge"', () => {
        const { target } = selectTarget({
            ...base,
            evccAutomatic: true,
            evccModeNumber: 5,
            suggestion: { action: BatteryMode.NORMAL, chargeW: 0, dischargeW: 0, gridW: 0 },
            recentPlanW: { charge: 0, discharge: 700 },
        });
        assert.equal(target.minDischargeW, 700);
    });

    it('evcc battery settings apply even when not following the optimizer', () => {
        const { target } = selectTarget({ ...base, evccModeNumber: 2, followOptimizer: false });
        assert.equal(target.maxDischargeW, 0);
    });

    it('ignores an optimizer mode (automatic) when not following the optimizer', () => {
        const { target } = selectTarget({ ...base, evccModeNumber: 3, evccAutomatic: true, followOptimizer: false });
        assert.equal(target.source, TargetSource.MANUAL);
        assert.equal(target.minChargeW, 0);
    });

    it('follows a "holddischarge" suggestion of evcc 0.320+', () => {
        const { target } = selectTarget({
            ...base,
            suggestion: { action: normalizeAction('holddischarge'), chargeW: 0, dischargeW: 0, gridW: null },
        });
        assert.equal(target.mode, BatteryMode.HOLD);
        assert.equal(target.maxDischargeW, 0);
    });

    it('sets up plan following for "charge X W, feed in the rest"', () => {
        const { target } = selectTarget({
            ...base,
            suggestion: { action: 'normal', chargeW: 400, dischargeW: 0, gridW: -900 },
        });
        assert.equal(target.planFeedInW, 900);
        assert.equal(target.planChargeW, 400);
    });

    it('warns about an unknown action and falls back', () => {
        const r = selectTarget({ ...base, suggestion: { action: 'boost', chargeW: 0, dischargeW: 0, gridW: null } });
        assert.notEqual(r.unknownAction, '');
        assert.equal(r.target.source, TargetSource.FALLBACK);
    });
});
