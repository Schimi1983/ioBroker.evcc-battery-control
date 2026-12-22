import { expect } from 'chai';
import { fromDevice, roundToStep, setpointFromDevice, setpointLimits, setpointToDevice, toDevice } from './setpoint';

describe('setpoint', () => {
    it('converts watts, percent of the reference power and raw register values both ways', () => {
        expect(setpointToDevice(100, 'W')).to.equal(100);
        expect(setpointToDevice(100, 'percent', 5000)).to.equal(2);
        expect(setpointToDevice(100, 'percent', 5000, 0.01)).to.equal(200);
        expect(setpointFromDevice(100, 'W')).to.equal(100);
        expect(setpointFromDevice(2, 'percent', 5000)).to.equal(100);
        expect(setpointFromDevice(200, 'percent', 5000, 0.01)).to.equal(100);
        // percent without a reference power counts as watts; an invalid scale as 1
        expect(setpointFromDevice(100, 'percent', 0, -1)).to.equal(100);
    });

    it('reads the unit from the settings', () => {
        const cfg = { setpointUnit: 'percent' as const, setpointRefW: 10000, setpointScale: 0.01 };
        expect(toDevice(cfg, 2500)).to.equal(2500);
        expect(fromDevice(cfg, toDevice(cfg, 2500))).to.equal(2500);
        expect(toDevice({}, -300)).to.equal(-300);
    });
});

describe('limits of a setpoint state', () => {
    it('reads smallest value, maximum and step (EcoFlow)', () => {
        expect(setpointLimits({ min: 200, max: 2900, step: 100 })).to.deep.equal({ min: 200, max: 2900, step: 100 });
    });

    it('takes a range around 0 as maximum only and ignores nonsense', () => {
        expect(setpointLimits({ min: -2400, max: 2400 })?.min).to.equal(undefined);
        expect(setpointLimits({ min: 0 })).to.equal(undefined);
        expect(setpointLimits({ min: 300, max: 200 })).to.equal(undefined);
        expect(setpointLimits({ min: '200', step: NaN })).to.equal(undefined);
        expect(setpointLimits(null)).to.equal(undefined);
    });

    it('rounds to the step, never above the maximum', () => {
        const l = { min: 200, max: 2950, step: 100 };
        expect(roundToStep(437, l)).to.equal(400);
        expect(roundToStep(2950, l)).to.equal(2900);
        expect(roundToStep(33.34, { step: 0.1 })).to.equal(33.3);
        expect(roundToStep(437, undefined)).to.equal(437);
    });
});
