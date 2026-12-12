import { expect } from 'chai';
import { OscillationMonitor, ReactionMonitor } from './controlMonitor';

describe('OscillationMonitor', () => {
    it('detects a regular swing of 400 W every 20 s', () => {
        const m = new OscillationMonitor();
        let count = 0;
        for (let t = 0; t <= 240_000; t += 2000) {
            const phase = Math.floor(t / 10_000) % 2;
            count = m.add(t, phase ? -200 : 200);
        }
        expect(m.judge(count)).to.equal(true);
    });

    it('ignores noise and single load steps', () => {
        const m = new OscillationMonitor();
        let count = 0;
        for (let t = 0; t <= 300_000; t += 2000) {
            const step = t > 100_000 && t < 160_000 ? 1500 : 300; // kettle
            count = m.add(t, step + ((t / 2000) % 2 ? 60 : -60));
        }
        expect(m.judge(count)).to.equal(false);
    });

    it('ignores swings the house load explains (pulsing load, the batteries follow it)', () => {
        const m = new OscillationMonitor();
        let count = 0;
        for (let t = 0; t <= 300_000; t += 2000) {
            const load = Math.floor(t / 20_000) % 2 ? 2500 : 2100; // e.g. an induction hob pulsing
            count = m.add(t, -load + 50, load);
        }
        expect(m.judge(count)).to.equal(false);
    });

    it('detects a swing while the house load stays the same', () => {
        const m = new OscillationMonitor();
        let count = 0;
        for (let t = 0; t <= 240_000; t += 2000) {
            count = m.add(t, Math.floor(t / 10_000) % 2 ? -2300 : -1900, 2100);
        }
        expect(m.judge(count)).to.equal(true);
    });

    it('forgets old reversals', () => {
        const m = new OscillationMonitor();
        for (let t = 0; t <= 240_000; t += 2000) {
            m.add(t, Math.floor(t / 10_000) % 2 ? -200 : 200);
        }
        let count = 0;
        for (let t = 242_000; t <= 600_000; t += 2000) {
            count = m.add(t, 0);
        }
        expect(count).to.equal(0);
    });
});

describe('ReactionMonitor', () => {
    /**
     * Runs a battery that reaches 63 % of each 500 W step after delayS seconds.
     *
     * @param delayS reaction time [s]
     * @returns last result of the monitor
     */
    function run(delayS: number): number {
        const m = new ReactionMonitor();
        let last = NaN;
        let t = 0;
        for (let probe = 0; probe < 3; probe++) {
            const from = probe % 2 ? 800 : 300;
            const to = probe % 2 ? 300 : 800;
            for (let s = 0; s < 20; s += 2, t += 2000) {
                last = m.add(t, from, from, true, 5); // settled
            }
            for (let s = 0; s < 90; s += 2, t += 2000) {
                const measured = s >= delayS ? to : from;
                const r = m.add(t, to, measured, true, 5);
                if (!Number.isNaN(r)) {
                    last = r;
                }
            }
        }
        return last;
    }

    it('is quiet when the battery reacts as at its self test', () => {
        expect(run(4)).to.equal(0);
    });

    it('reports a battery that became much slower', () => {
        expect(run(30)).to.be.greaterThan(15);
    });

    it('does not judge large steps that the device ramps (grid charging at full power)', () => {
        const m = new ReactionMonitor();
        let t = 0;
        for (let probe = 0; probe < 3; probe++) {
            for (let s = 0; s < 20; s += 2, t += 2000) {
                m.add(t, 0, 0, true, 3.6);
            }
            for (let s = 0; s < 40; s += 2, t += 2000) {
                // Ramp of 150 W/s: 63 % of 2400 W after about 10 s.
                expect(m.add(t, 2400, Math.min(2400, s * 150), true, 3.6)).to.be.NaN;
            }
        }
    });

    it('does not judge without self test or measurement', () => {
        const m = new ReactionMonitor();
        expect(m.add(0, 0, 0, true, 0)).to.be.NaN;
        expect(m.add(2000, 800, NaN, true, 5)).to.be.NaN;
    });
});
