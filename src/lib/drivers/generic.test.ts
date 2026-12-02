import { expect } from 'chai';
import type { GenericDeviceConfig } from '../config';
import { DEFAULT_PARAMS } from '../params';
import { type ControlIo, StateCache } from '../stateCache';
import { GenericDriver } from './generic';

const cfg: GenericDeviceConfig = {
    enabled: true,
    name: 'g',
    socId: 'b.0.soc',
    setpointMode: 'signed',
    setpointId: 'b.0.set',
    setpointInvert: false,
    chargeId: '',
    dischargeId: '',
    powerId: 'b.0.power',
    powerInvert: false,
    maxChargeW: 1000,
    maxDischargeW: 800,
    capacity: '2.0',
    capacityUnit: 'kWh',
    minSoc: 10,
    maxSoc: 90,
};

/**
 * @param soc state of charge
 * @param powerW measured power
 * @returns a driver with these values
 */
function driverWith(soc: number, powerW: number): GenericDriver {
    const cache = new StateCache();
    const t = Date.now();
    cache.update('b.0.soc', { val: soc, ts: t, lc: t, ack: true, from: 'test', q: 0 });
    cache.update('b.0.power', { val: powerW, ts: t, lc: t, ack: true, from: 'test', q: 0 });
    const io: ControlIo = {
        cache,
        log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
        write: (id, val) => cache.setLocal(id, val),
    };
    return new GenericDriver(cfg, io, DEFAULT_PARAMS);
}

describe('GenericDriver', () => {
    it('allows charging and discharging between the limits', () => {
        const s = driverWith(50, 0).status();
        expect(s.canChargeW).to.equal(1000);
        expect(s.canDischargeW).to.equal(800);
    });

    it('stops charging at Max % (no reserve - the device does not enforce the limit itself)', () => {
        const s = driverWith(90, 400).status();
        expect(s.canChargeW).to.equal(0);
        expect(s.canDischargeW).to.equal(800);
    });

    it('stops discharging at Min %', () => {
        const s = driverWith(10, -300).status();
        expect(s.canDischargeW).to.equal(0);
        expect(s.canChargeW).to.equal(1000);
    });

    it('writes the signed setpoint', () => {
        const d = driverWith(50, 0);
        expect(d.apply(-500, false).appliedW).to.equal(-500);
    });
});
