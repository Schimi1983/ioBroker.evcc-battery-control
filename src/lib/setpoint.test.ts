import assert from 'node:assert/strict';
import { fromDevice, roundToStep, setpointFromDevice, setpointLimits, setpointToDevice, toDevice } from './setpoint';

describe('setpoint', () => {
    it('converts watts, percent of the reference power and raw register values both ways', () => {
        assert.equal(setpointToDevice(100, 'W'), 100);
        assert.equal(setpointToDevice(100, 'percent', 5000), 2);
        assert.equal(setpointToDevice(100, 'percent', 5000, 0.01), 200);
        assert.equal(setpointFromDevice(100, 'W'), 100);
        assert.equal(setpointFromDevice(2, 'percent', 5000), 100);
        assert.equal(setpointFromDevice(200, 'percent', 5000, 0.01), 100);
        // percent without a reference power counts as watts; an invalid scale as 1
        assert.equal(setpointFromDevice(100, 'percent', 0, -1), 100);
    });

    it('reads the unit from the settings', () => {
        const cfg = { setpointUnit: 'percent' as const, setpointRefW: 10000, setpointScale: 0.01 };
        assert.equal(toDevice(cfg, 2500), 2500);
        assert.equal(fromDevice(cfg, toDevice(cfg, 2500)), 2500);
        assert.equal(toDevice({}, -300), -300);
    });
});

describe('limits of a setpoint state', () => {
    it('reads smallest value, maximum and step (EcoFlow)', () => {
        assert.deepEqual(setpointLimits({ min: 200, max: 2900, step: 100 }), { min: 200, max: 2900, step: 100 });
    });

    it('takes a range around 0 as maximum only and ignores nonsense', () => {
        assert.equal(setpointLimits({ min: -2400, max: 2400 })?.min, undefined);
        assert.equal(setpointLimits({ min: 0 }), undefined);
        assert.equal(setpointLimits({ min: 300, max: 200 }), undefined);
        assert.equal(setpointLimits({ min: '200', step: NaN }), undefined);
        assert.equal(setpointLimits(null), undefined);
    });

    it('rounds to the step, never above the maximum', () => {
        const l = { min: 200, max: 2950, step: 100 };
        assert.equal(roundToStep(437, l), 400);
        assert.equal(roundToStep(2950, l), 2900);
        assert.equal(roundToStep(33.34, { step: 0.1 }), 33.3);
        assert.equal(roundToStep(437, undefined), 437);
    });
});
