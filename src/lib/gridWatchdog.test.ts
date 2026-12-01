import { expect } from 'chai';
import { GridWatchdog } from './gridWatchdog';
import { DEFAULT_PARAMS } from './params';

describe('GridWatchdog', () => {
    it('reports a missing value', () => {
        expect(new GridWatchdog(DEFAULT_PARAMS).check(NaN, 0, NaN, 0).key).to.equal('NO_VALUE');
    });

    it('accepts a value that stays the same while the batteries do not move', () => {
        const w = new GridWatchdog(DEFAULT_PARAMS);
        w.check(100, 0, NaN, 0);
        w.check(120, 0, NaN, 1000);
        expect(w.check(120, 0, NaN, 1000 + 5 * 60000).key).to.equal('');
    });

    it('detects a frozen value although the batteries moved', () => {
        const w = new GridWatchdog(DEFAULT_PARAMS);
        w.check(100, 0, NaN, 0);
        w.check(120, 0, NaN, 1000);
        expect(w.check(120, -800, NaN, 1000 + 61000).key).to.equal('STANDSTILL');
        // stays a fault until a new value arrives, even with the batteries back at 0 W
        expect(w.check(120, 0, NaN, 1000 + 70000).key).to.equal('STANDSTILL');
        expect(w.check(130, 0, NaN, 1000 + 72000).key).to.equal('');
    });

    it('detects a sensor without any new value for 15 minutes', () => {
        const w = new GridWatchdog(DEFAULT_PARAMS);
        w.check(100, 0, NaN, 0);
        expect(w.check(100, 0, NaN, 16 * 60000).key).to.equal('STANDSTILL');
    });

    it('detects a lasting divergence from evcc', () => {
        const w = new GridWatchdog(DEFAULT_PARAMS);
        let t = 0;
        let v = 0;
        let key = '';
        // the meter keeps changing, but evcc sees 2000 W more for over 5 minutes
        while (t <= 6 * 60000) {
            key = w.check(v, 0, v + 2000, t).key;
            t += 10000;
            v = v === 0 ? 5 : 0;
        }
        expect(key).to.equal('DIVERGENCE');
    });
});
