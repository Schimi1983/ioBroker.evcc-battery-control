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
 * @param extra settings that differ from the default
 * @param writes collects every write of the driver
 * @returns a driver with these values
 */
function driverWith(
    soc: number,
    powerW: number,
    extra: Partial<GenericDeviceConfig> = {},
    writes: [string, unknown][] = [],
): GenericDriver {
    const cache = new StateCache();
    const t = Date.now();
    cache.update('b.0.soc', { val: soc, ts: t, lc: t, ack: true, from: 'test', q: 0 });
    cache.update('b.0.power', { val: powerW, ts: t, lc: t, ack: true, from: 'test', q: 0 });
    const io: ControlIo = {
        cache,
        log: { info: () => undefined, debug: () => undefined, warn: () => undefined },
        write: (id, val) => {
            writes.push([id, val]);
            cache.setLocal(id, val);
        },
    };
    return new GenericDriver({ ...cfg, ...extra }, io, DEFAULT_PARAMS);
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

    it('writes percent of the reference power and reads it back as watts', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(
            50,
            0,
            {
                setpointMode: 'split',
                setpointId: '',
                chargeId: 'b.0.in',
                dischargeId: 'b.0.out',
                setpointUnit: 'percent',
                setpointRefW: 5000,
            },
            writes,
        );
        expect(d.apply(1250, true).appliedW).to.equal(1250);
        expect(writes).to.deep.include(['b.0.in', 25]);
        expect(d.currentPowerW()).to.equal(0); // measured power wins over the setpoint
    });

    it('writes the same setpoint again after rewriteSec', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(50, 0, { rewriteSec: 30 }, writes);
        d.apply(-500, false);
        const n = writes.length;
        d.apply(-500, false);
        expect(writes.length).to.equal(n); // unchanged, not yet due
        const realNow = Date.now;
        try {
            Date.now = () => realNow() + 31_000;
            d.apply(-500, false);
        } finally {
            Date.now = realNow;
        }
        expect(writes.length).to.equal(n + 1);
        expect(writes[writes.length - 1]).to.deep.equal(['b.0.set', -500]);
    });

    it('takes the priority from the settings (default normal)', () => {
        expect(driverWith(50, 0).priority).to.equal(2);
        expect(driverWith(50, 0, { priority: 1 }).priority).to.equal(1);
    });
});
