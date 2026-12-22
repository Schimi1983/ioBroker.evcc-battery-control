import { expect } from 'chai';
import { fromDevice, setpointFromDevice, setpointToDevice, toDevice } from './setpoint';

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
