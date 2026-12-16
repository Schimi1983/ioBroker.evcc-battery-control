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
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(72, 'discharge'), dev(80, 'charge')]);
        expect(r).to.deep.equal([-500, 0]);
    });

    it('switches the fuller device to discharging when the SoC gap gets large', () => {
        // 16.12.: HWR (discharge direction) went down to its minimum while the Garage stayed at 60 % in charge direction.
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(47, 'discharge'), dev(60, 'charge')]);
        expect(r).to.deep.equal([0, -500]);
    });

    it('switches the emptier device to charging when the SoC gap gets large', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(500, [dev(70, 'charge'), dev(40, 'discharge')]);
        expect(r).to.deep.equal([0, 500]);
    });

    it('skips full devices when charging', () => {
        const full = { ...dev(100), canChargeW: 0 };
        expect(new Distributor(DEFAULT_PARAMS).distribute(800, [full, dev(60)])).to.deep.equal([0, 800]);
    });

    it('gives the first priority what it can take, the rest to the next', () => {
        const d = new Distributor(DEFAULT_PARAMS);
        // BYD (priority 1) can take 1000 W, Zendure (2) gets the rest.
        expect(d.distribute(1500, [dev(50, null, 1000), dev(50, null, 2400)], [1, 2])).to.deep.equal([1000, 500]);
        expect(d.distribute(-600, [dev(50, null, 1000), dev(50, null, 2400)], [1, 2])).to.deep.equal([-600, 0]);
    });

    it('uses the next priority when the first is full', () => {
        const full = { ...dev(100, null, 1000), canChargeW: 0 };
        expect(new Distributor(DEFAULT_PARAMS).distribute(800, [full, dev(50)], [1, 2])).to.deep.equal([0, 800]);
    });

    it('ignores equal priorities (SoC balancing as before)', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(40), dev(80)], [2, 2]);
        expect(r).to.deep.equal([0, -500]);
    });
});
