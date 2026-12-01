import { expect } from 'chai';
import { Distributor } from './distributor';
import { DEFAULT_PARAMS } from './params';
import type { DeviceDirection, DeviceStatus } from './types';

/**
 * @param soc state of charge
 * @param direction current direction
 * @param can possible power
 * @returns a device status for the tests
 */
function dev(soc: number, direction: DeviceDirection = null, can = 2400): DeviceStatus {
    return {
        online: true,
        soc,
        minSoc: 5,
        maxSoc: 100,
        maxChargeW: can,
        maxDischargeW: can,
        direction,
        calibrating: false,
        canChargeW: can,
        canDischargeW: can,
        capacityWh: 2880,
        capacityFromSettings: true,
        temperatureC: NaN,
        note: '',
    };
}

describe('Distributor', () => {
    it('gives one device exactly the total power', () => {
        expect(new Distributor(DEFAULT_PARAMS).distribute(-731, [dev(50)])).to.deep.equal([-731]);
    });

    it('uses only one of two devices for small powers (fullest first when discharging)', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(40), dev(80)]);
        expect(r).to.deep.equal([0, -500]);
    });

    it('charges the emptiest device first', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(500, [dev(40), dev(80)]);
        expect(r).to.deep.equal([500, 0]);
    });

    it('adds the second device above 80 % load of the first', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(-2000, [dev(40), dev(80)]);
        expect(r[0]).to.be.lessThan(0);
        expect(r[1]).to.be.lessThan(0);
        expect((r[0] ?? 0) + (r[1] ?? 0)).to.equal(-2000);
    });

    it('prefers a device that is already in the needed direction', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(40, 'discharge'), dev(80, 'charge')]);
        expect(r).to.deep.equal([-500, 0]);
    });

    it('skips full devices when charging', () => {
        const full = { ...dev(100), canChargeW: 0 };
        expect(new Distributor(DEFAULT_PARAMS).distribute(800, [full, dev(60)])).to.deep.equal([0, 800]);
    });
});
