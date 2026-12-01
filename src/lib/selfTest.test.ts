import { expect } from 'chai';
import { kiForResponseTime, median, SelfTest } from './selfTest';

/**
 * Runs a self test against a simulated device: the meter shows the commanded power after deadMs, reports every
 * meterMs, and optionally a consumer switches on during the test.
 *
 * @param deadMs time from command to meter
 * @param opts options
 * @param opts.gain share of the command the device really delivers
 * @param opts.disturbAt time a 1500 W consumer switches on for 20 s [ms after start]
 * @param opts.meterMs meter interval
 * @returns the finished test
 */
function simulate(deadMs: number, opts: { gain?: number; disturbAt?: number; meterMs?: number } = {}): SelfTest {
    const gain = opts.gain ?? 1;
    const meterMs = opts.meterMs ?? 3000;
    const t0 = 1_000_000;
    const test = new SelfTest(t0, 2400, 2400);
    const history: { t: number; w: number }[] = [{ t: 0, w: 0 }];
    let applied = false;
    let nextMeter = t0;
    for (let t = t0; t < t0 + 20 * 60000 && !test.isDone; t += 1000) {
        if (t >= nextMeter) {
            nextMeter = t + meterMs;
            let battery = 0;
            for (const h of history) {
                if (h.t <= t - deadMs) {
                    battery = h.w;
                }
            }
            const extra =
                opts.disturbAt !== undefined && t - t0 >= opts.disturbAt && t - t0 < opts.disturbAt + 20000 ? 1500 : 0;
            test.onGrid(Math.round(250 + battery * gain + extra), t);
        }
        if ((t - t0) % 2000 === 0) {
            const cmd = test.cycle(t, applied);
            if (history[history.length - 1]?.w !== cmd.targetW) {
                history.push({ t, w: cmd.targetW });
            }
            applied = true;
        }
    }
    return test;
}

describe('SelfTest', () => {
    it('measures a device like a Zendure with a Shelly 3EM (about 5.5 s)', () => {
        const test = simulate(5500);
        expect(test.error).to.equal('');
        const r = test.result();
        expect(r).to.not.equal(null);
        // Meter every 3 s: the measured response lies between the dead time and dead time + meter interval.
        expect(r!.responseTimeS).to.be.within(5, 9);
        expect(r!.gainPct).to.be.within(95, 105);
        expect(r!.stepW).to.equal(400);
    });

    it('sees a slow device as slow', () => {
        const r = simulate(25000).result();
        expect(r!.responseTimeS).to.be.within(24, 29);
    });

    it('reports a device that delivers less than commanded', () => {
        const r = simulate(5000, { gain: 0.6 }).result();
        expect(r!.gainPct).to.be.within(55, 65);
    });

    it('repeats a step that a consumer in the house disturbed', () => {
        const test = simulate(5000, { disturbAt: 15000 });
        expect(test.error).to.equal('');
        expect(test.result()!.responseTimeS).to.be.within(4, 9);
    });

    it('does not start without any direction possible', () => {
        const test = new SelfTest(0, 0, 0);
        expect(test.isDone).to.equal(true);
        expect(test.error).to.not.equal('');
    });

    it('only tests charging when the battery is empty', () => {
        const test = new SelfTest(0, 2400, 0);
        expect(test.isDone).to.equal(false);
        expect(test.cycle(0, true).targetW).to.equal(0);
    });

    it('can be aborted', () => {
        const test = new SelfTest(0, 2400, 2400);
        test.abort('stopped by the user');
        expect(test.cycle(1000, true)).to.deep.equal({ targetW: 0, done: true });
        expect(test.result()).to.equal(null);
    });
});

describe('kiForResponseTime', () => {
    it('gives the field value 0.1 for 5.5 s', () => {
        expect(kiForResponseTime(5.5)).to.equal(0.1);
    });
    it('lowers KI for slow devices and limits it', () => {
        expect(kiForResponseTime(27.5)).to.equal(0.02);
        expect(kiForResponseTime(60)).to.equal(0.02);
        expect(kiForResponseTime(1)).to.equal(0.2);
    });
});

describe('median', () => {
    it('works for odd and even counts', () => {
        expect(median([3, 1, 2])).to.equal(2);
        expect(median([4, 1, 3, 2])).to.equal(2.5);
    });
});
