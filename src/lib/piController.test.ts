import { expect } from 'chai';
import { DEFAULT_PARAMS } from './params';
import { PiController } from './piController';

const free = { maxChargeW: 2400, maxDischargeW: 2400, floorChargeW: 0, floorDischargeW: 0 };

describe('PiController', () => {
    let pi: PiController;
    beforeEach(() => {
        pi = new PiController(DEFAULT_PARAMS, 0, 0);
        pi.setRange(2400, 2400);
    });

    it('discharges when the house draws from the grid', () => {
        const r = pi.step(500, 2, free, false);
        expect(r.outW).to.be.lessThan(0);
        // P = 0.3 * -500, I = 0.1 * (-500 * 2)
        expect(r.outW).to.be.closeTo(-250, 0.001);
    });

    it('charges when feeding into the grid', () => {
        expect(pi.step(-500, 2, free, false).outW).to.be.greaterThan(0);
    });

    it('ignores deviations within the dead band', () => {
        pi.preload(300);
        expect(pi.step(10, 2, free, false).outW).to.be.closeTo(300, 0.001);
    });

    it('limits to the maximum and does not wind up (back calculation)', () => {
        let r = pi.step(5000, 2, { ...free, maxDischargeW: 800 }, false);
        expect(r.outW).to.equal(-800);
        // As soon as the import is gone, the output leaves the limit right away instead of unwinding a big integral.
        r = pi.step(-100, 2, { ...free, maxDischargeW: 800 }, false);
        expect(r.outW).to.be.greaterThan(-800);
    });

    it('does not discharge while discharging is blocked (hold)', () => {
        const r = pi.step(1000, 2, { ...free, maxDischargeW: 0 }, false);
        expect(r.outW).to.equal(0);
        expect(pi.integralValue).to.be.at.least(0);
    });

    it('charges at least the floor (grid charging)', () => {
        const r = pi.step(2000, 2, { ...free, floorChargeW: 1200, maxChargeW: 1200 }, false);
        expect(r.outW).to.equal(1200);
        expect(r.fixed).to.equal(true);
    });

    it('holds the output while waiting for the meter', () => {
        pi.preload(-600);
        expect(pi.step(900, 2, free, true).outW).to.be.closeTo(-600, 0.001);
    });
});
