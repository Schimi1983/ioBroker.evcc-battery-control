import assert from 'node:assert/strict';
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
        assert.deepEqual(new Distributor(DEFAULT_PARAMS).distribute(-731, [dev(50)]), [-731]);
    });

    it('uses only one of two devices for small powers (fullest first when discharging)', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(40), dev(80)]);
        assert.deepEqual(r, [0, -500]);
    });

    it('charges the emptiest device first', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(500, [dev(40), dev(80)]);
        assert.deepEqual(r, [500, 0]);
    });

    it('adds the second device above 80 % load of the first', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(-2000, [dev(40), dev(80)]);
        assert.ok(r[0] < 0);
        assert.ok(r[1] < 0);
        assert.equal((r[0] ?? 0) + (r[1] ?? 0), -2000);
    });

    it('prefers a device that is already in the needed direction', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(72, 'discharge'), dev(80, 'charge')]);
        assert.deepEqual(r, [-500, 0]);
    });

    it('switches the fuller device to discharging when the SoC gap gets large', () => {
        // 16.12.: HWR (discharge direction) went down to its minimum while the Garage stayed at 60 % in charge direction.
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(47, 'discharge'), dev(60, 'charge')]);
        assert.deepEqual(r, [0, -500]);
    });

    it('switches the emptier device to charging when the SoC gap gets large', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(500, [dev(70, 'charge'), dev(40, 'discharge')]);
        assert.deepEqual(r, [0, 500]);
    });

    it('skips full devices when charging', () => {
        const full = { ...dev(100), canChargeW: 0 };
        assert.deepEqual(new Distributor(DEFAULT_PARAMS).distribute(800, [full, dev(60)]), [0, 800]);
    });

    it('gives the first priority what it can take, the rest to the next', () => {
        const d = new Distributor(DEFAULT_PARAMS);
        // BYD (priority 1) can take 1000 W, Zendure (2) gets the rest.
        assert.deepEqual(d.distribute(1500, [dev(50, null, 1000), dev(50, null, 2400)], [1, 2]), [1000, 500]);
        assert.deepEqual(d.distribute(-600, [dev(50, null, 1000), dev(50, null, 2400)], [1, 2]), [-600, 0]);
    });

    it('uses the next priority when the first is full', () => {
        const full = { ...dev(100, null, 1000), canChargeW: 0 };
        assert.deepEqual(new Distributor(DEFAULT_PARAMS).distribute(800, [full, dev(50)], [1, 2]), [0, 800]);
    });

    it('ignores equal priorities (SoC balancing as before)', () => {
        const r = new Distributor(DEFAULT_PARAMS).distribute(-500, [dev(40), dev(80)], [2, 2]);
        assert.deepEqual(r, [0, -500]);
    });
});
