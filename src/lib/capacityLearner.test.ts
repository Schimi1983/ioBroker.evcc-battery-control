import { expect } from 'chai';
import { CapacityLearner } from './capacityLearner';

/**
 * Simulates a battery and feeds the learner every 2 s.
 *
 * @param l learner
 * @param capWh true capacity
 * @param socStart true SoC at the start [%]
 * @param powerW battery power (+ charge)
 * @param seconds duration
 * @param t0 start time [ms]
 * @param measuredFactor factor between true and measured power (AC losses)
 * @returns end SoC and time
 */
function run(
    l: CapacityLearner,
    capWh: number,
    socStart: number,
    powerW: number,
    seconds: number,
    t0 = 1000,
    measuredFactor = 1,
): { soc: number; t: number } {
    let soc = socStart;
    let t = t0;
    for (let i = 0; i < seconds / 2; i++) {
        soc += ((powerW * 2) / 3600 / capWh) * 100;
        t += 2000;
        // Devices cut the SoC to whole percent.
        l.update(t, Math.floor(soc), powerW * measuredFactor, true);
    }
    return { soc, t };
}

describe('CapacityLearner', () => {
    it('learns the capacity from a discharge of more than 30 %', () => {
        const l = new CapacityLearner();
        const end = run(l, 8000, 80.5, -2000, 3 * 3600);
        expect(end.soc).to.be.below(10);
        // complete as soon as the SoC leaves the measuring range at the bottom
        expect(l.capacityWh).to.be.closeTo(8000, 80);
        run(l, 8000, end.soc, 1000, 600, end.t);
        expect(l.measurements.discharge).to.have.length(1);
    });

    it('ignores spans below 30 %', () => {
        const l = new CapacityLearner();
        const end = run(l, 8000, 50.5, -2000, 3600);
        run(l, 8000, end.soc, 1000, 600, end.t);
        expect(l.capacityWh).to.be.NaN;
        expect(l.statusText()).to.contain('not learned yet');
    });

    it('cancels the AC losses with charge and discharge', () => {
        const l = new CapacityLearner();
        // Charging: the meter sees 5 % more than goes into the battery, discharging 5 % less.
        let end = run(l, 5000, 20.5, 1500, 2 * 3600, 1000, 1.05);
        end = run(l, 5000, end.soc, -1500, 2 * 3600, end.t, 0.95);
        run(l, 5000, end.soc, 500, 600, end.t);
        const m = l.measurements;
        expect(m.charge[0]).to.be.above(5100);
        expect(m.discharge[0]).to.be.below(4900);
        expect(l.capacityWh).to.be.closeTo(5000, 60);
    });

    it('drops a measurement after a SoC correction or a gap', () => {
        const l = new CapacityLearner();
        let t = 0;
        let soc = 80;
        for (; soc > 60; soc--) {
            t += 60000 - 1;
            l.update(t, soc, -1000, true);
        }
        l.update(t + 1000, 55, -1000, true); // jump by 5 %
        for (; soc > 20; soc--) {
            t += 60000 - 1;
            l.update(t, soc - 5, -1000, true);
        }
        l.update(t + 2000, 16, 1000, true);
        l.update(t + 4000, 17, 1000, true);
        // Only the 38 % after the jump count (1 % = 16.7 Wh), the part before is gone.
        expect(l.measurements.discharge).to.have.length(1);
        expect(l.capacityWh).to.be.closeTo(1667, 30);

        const g = new CapacityLearner();
        g.update(0, 80, -1000, true);
        g.update(2000, 79, -1000, true);
        g.update(200000, 40, -1000, true); // gap of more than 60 s
        g.update(202000, 41, 1000, true);
        expect(g.capacityWh).to.be.NaN;
    });

    it('keeps stored measurements and drops implausible ones', () => {
        const l = new CapacityLearner({ charge: [5000, 5100, 50], discharge: [4900] });
        expect(l.measurements.charge).to.deep.equal([5000, 5100]);
        expect(l.capacityWh).to.equal(Math.round(Math.sqrt(5050 * 4900)));
    });

    it('ends the measurement when the device is not usable', () => {
        const l = new CapacityLearner();
        const end = run(l, 4000, 90.5, -2000, 3600);
        l.update(end.t + 2000, Math.floor(end.soc), 0, false);
        expect(l.capacityWh).to.be.closeTo(4000, 140);
    });

    it('completes a charge when it reaches the top end, without waiting for a discharge', () => {
        const l = new CapacityLearner();
        // 3000 W into 9000 Wh from 9 % to 100 %, then the battery stays full
        const end = run(l, 9000, 9.5, 3000, 3 * 3600);
        expect(end.soc).to.be.above(95);
        expect(l.measurements.charge).to.have.length(1);
        expect(l.capacityWh).to.be.closeTo(9000, 130);
    });

    it('keeps an open measurement on flush (adapter stops)', () => {
        const l = new CapacityLearner();
        run(l, 6000, 80.5, -2000, 1.5 * 3600);
        expect(l.capacityWh).to.be.NaN;
        expect(l.flush()).to.be.closeTo(6000, 220);
        expect(l.measurements.discharge).to.have.length(1);
    });
});
