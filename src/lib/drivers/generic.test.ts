import { expect } from 'chai';
import * as sinon from 'sinon';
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

describe('GenericDriver with limits of the setpoint state', () => {
    const ecoflow: Partial<GenericDeviceConfig> = {
        setpointMode: 'split',
        chargeId: 'b.0.charge',
        dischargeId: 'b.0.discharge',
        maxChargeW: 3500,
        limits: { 'b.0.charge': { min: 200, max: 2900, step: 100 } },
    };

    it('writes only values the state accepts, or 0', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(50, 0, ecoflow, writes);
        for (const w of [50, 150, 199, 230, 437, 2999, 260, 120, 90, 150, 0]) {
            d.apply(w, false);
        }
        const charge = writes.filter(([id]) => id === 'b.0.charge').map(([, v]) => v as number);
        expect(charge.every(v => v === 0 || (v >= 200 && v <= 2900 && v % 100 === 0))).to.equal(true);
        expect(charge).to.include.members([200, 400, 2900]);
        expect(d.hwChargeW).to.equal(2900);
        expect(d.hwDischargeW).to.equal(800);
    });

    it('starts at the smallest power, keeps it down to half and reports the wait', () => {
        const d = driverWith(50, 0, ecoflow);
        expect(d.apply(199, false)).to.deep.equal({ blocked: false, appliedW: 0, belowMin: true });
        expect(d.apply(200, false).appliedW).to.equal(200);
        expect(d.apply(120, false).appliedW).to.equal(200);
        expect(d.apply(90, false).appliedW).to.equal(0);
        expect(d.apply(120, false).appliedW).to.equal(0);
        expect(d.apply(120, true).appliedW, 'fixed target').to.equal(200);
    });

    it('leaves the other direction alone', () => {
        const d = driverWith(50, 0, ecoflow);
        expect(d.apply(-37, false)).to.deep.equal({ blocked: false, appliedW: -37 });
    });
});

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

    it('applies SunSpec scale factors to the state of charge and the raw setpoint (Fronius GEN24)', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(
            7900, // ChaState 7900 with scale factor -2 = 79 %
            0,
            {
                setpointMode: 'split',
                setpointId: '',
                chargeId: 'b.0.in',
                dischargeId: 'b.0.out',
                setpointUnit: 'percent',
                setpointRefW: 5000,
                socScale: 0.01,
                setpointScale: 0.01,
            },
            writes,
        );
        expect(d.status().soc).to.equal(79);
        d.apply(1250, true);
        expect(writes).to.deep.include(['b.0.in', 2500]); // 25 % as raw value
        expect(writes).to.deep.include(['b.0.out', 0]);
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

    it('holds back small direction changes (switch threshold), fixed targets go through', () => {
        const d = driverWith(50, 0);
        d.apply(500, false, 100);
        expect(d.apply(-60, false, 100).appliedW).to.equal(0);
        expect(d.status().direction).to.equal('charge');
        expect(d.apply(-300, false, 100).appliedW).to.equal(-300); // no safe switch: direct
        expect(d.apply(80, true, 100).appliedW).to.equal(80);
    });

    it('safe direction switch: 0 W first, the new direction only after the power ramped down', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(50, 0, { safeSwitch: true }, writes);
        const cache = (d as unknown as { io: ControlIo }).io.cache;
        const power = (w: number, ts: number): void =>
            cache.update('b.0.power', { val: w, ts, lc: ts, ack: true, from: 't', q: 0 });
        const realNow = Date.now;
        const t0 = realNow();
        try {
            Date.now = () => t0;
            d.apply(800, false, 100);
            Date.now = () => t0 + 60_000; // relay cooldown over
            power(800, t0 + 60_000);
            const r = d.apply(-500, false, 100);
            expect(r).to.deep.equal({ blocked: true, appliedW: 0 });
            expect(writes.at(-1)).to.deep.equal(['b.0.set', 0]);
            Date.now = () => t0 + 70_000;
            power(300, t0 + 70_000); // still ramping down
            expect(d.apply(-500, false, 100).blocked).to.equal(true);
            Date.now = () => t0 + 75_000;
            power(10, t0 + 75_000);
            expect(d.apply(-500, false, 100).appliedW).to.equal(-500);
            expect(d.status().direction).to.equal('discharge');
        } finally {
            Date.now = realNow;
        }
    });

    it('split setpoints: the new direction waits until the unused one shows a confirmed 0', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(
            50,
            0,
            { setpointMode: 'split', setpointId: '', chargeId: 'b.0.in', dischargeId: 'b.0.out' },
            writes,
        );
        const cache = (d as unknown as { io: ControlIo }).io.cache;
        const t = Date.now();
        cache.update('b.0.out', { val: 400, ts: t, lc: t, ack: true, from: 't', q: 0 });
        cache.update('b.0.in', { val: 0, ts: t - 60_000, lc: t - 60_000, ack: true, from: 't', q: 0 });
        expect(d.apply(500, true).appliedW).to.equal(0);
        expect(writes).to.deep.equal([['b.0.out', 0]]);
        expect(d.apply(500, true).appliedW).to.equal(0); // own 0, not yet confirmed
        cache.update('b.0.out', { val: 0, ts: Date.now(), lc: Date.now(), ack: true, from: 't', q: 0 });
        expect(d.apply(500, true).appliedW).to.equal(500);
        expect(writes.at(-1)).to.deep.equal(['b.0.in', 500]);
    });

    it('reads the measured power from separate charge and discharge states', () => {
        const d = driverWith(50, 0, {
            powerId: '',
            powerMode: 'split',
            powerChargeId: 'b.0.in',
            powerDischargeId: 'b.0.out',
        });
        expect(d.stateIds()).to.include.members(['b.0.in', 'b.0.out']);
        const io = (d as unknown as { io: ControlIo }).io;
        const t = Date.now();
        io.cache.update('b.0.in', { val: 0, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        io.cache.update('b.0.out', { val: 350, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        expect(d.debugText()).to.contain('actual -350W');
    });

    it('mode device (Marstek): takes over the control and sets the mode before the power, gives it back on release', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(
            50,
            0,
            {
                setpointMode: 'split',
                setpointId: '',
                chargeId: 'm.0.in',
                dischargeId: 'm.0.out',
                modeId: 'm.0.mode',
                modeCharge: 1,
                modeDischarge: 2,
                modeStop: 0,
                enableId: 'm.0.rs485',
                enableOn: 21930,
                enableOff: 21947,
            },
            writes,
        );
        expect(d.stateIds()).to.include.members(['m.0.mode', 'm.0.rs485']);
        d.apply(300, true);
        expect(writes).to.deep.equal([
            ['m.0.out', 0],
            ['m.0.rs485', 21930],
            ['m.0.mode', 1],
            ['m.0.in', 300],
        ]);
        writes.length = 0;
        d.apply(400, true);
        // Control and mode already shown: only the power.
        expect(writes).to.deep.equal([['m.0.in', 400]]);
        writes.length = 0;
        d.apply(0, true);
        expect(writes).to.deep.equal([
            ['m.0.in', 0],
            ['m.0.mode', 0],
        ]);
        expect(d.failsafeCommands()).to.deep.include({ stateId: 'm.0.mode', value: 0 });
        writes.length = 0;
        d.release();
        expect(writes.slice(-2)).to.deep.equal([
            ['m.0.mode', 0],
            ['m.0.rs485', 21947],
        ]);
        expect(writes.map(w => w[1])).to.not.include(21930);
    });

    it('mode device: writes a mode the device does not show again only after a while', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(50, 0, { modeId: 'm.0.mode', modeCharge: 1, modeDischarge: 2, modeStop: 0 }, writes);
        const cache = (d as unknown as { io: ControlIo }).io.cache;
        d.apply(200, true);
        // The device (polled) still reports the stop mode.
        cache.update('m.0.mode', { val: 0, ts: Date.now(), lc: Date.now(), ack: true, from: 't', q: 0 });
        d.apply(250, true);
        expect(writes.filter(w => w[0] === 'm.0.mode')).to.deep.equal([['m.0.mode', 1]]);
    });

    // 1000 W of 3000 W = 33.3 %, read back as 999 W; scale 10: 1005 W -> 101 (raw) -> 1010 W.
    for (const [label, extra, target] of [
        ['percent', { setpointUnit: 'percent', setpointRefW: 3000 }, 1000],
        ['scale', { setpointScale: 10 }, 1005],
    ] as [string, Partial<GenericDeviceConfig>, number][]) {
        it(`does not rewrite a fixed target the device holds after the ${label} round trip`, () => {
            const writes: [string, unknown][] = [];
            const d = driverWith(50, 0, { ...extra, maxChargeW: 3000 }, writes);
            for (let i = 0; i < 5; i++) {
                expect(d.apply(target, true).appliedW).to.equal(target);
            }
            expect(writes).to.have.length(1);
        });
    }

    it('a silent device stays offline after zero() until it reports again', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const d = driverWith(50, 0);
            const cache = (d as unknown as { io: ControlIo }).io.cache;
            const step = 2000;
            let offline = 0;
            // Controller pattern: offline devices are set to 0 W, online ones get a power.
            for (let t = 0; t < 3 * DEFAULT_PARAMS.deviceSilentMs; t += step) {
                if (d.status().online) {
                    expect(offline, 'flapped back online without a new value').to.equal(0);
                    d.apply(500, false);
                } else {
                    offline++;
                    d.zero();
                }
                clock.tick(step);
            }
            expect(offline).to.be.greaterThan(0);
            // A new measured value ends the silence.
            cache.update('b.0.power', { val: 0, ts: Date.now(), lc: Date.now(), ack: true, from: 'test', q: 0 });
            expect(d.status().online).to.equal(true);
        } finally {
            clock.restore();
        }
    });

    it('without power measurement: a slowly changing state of charge is no silence, and a silent device gets a new try', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            // 2 kWh at 100 W: 1 % takes 12 min, longer than deviceSilentMs.
            const d = driverWith(50, 0, { powerId: '' });
            const cache = (d as unknown as { io: ControlIo }).io.cache;
            const run = (ms: number, socStepMs: number): { offline: number; back: number } => {
                let offline = 0;
                let back = 0;
                let was = true;
                let soc = 50;
                for (let t = 2000; t <= ms; t += 2000) {
                    clock.tick(2000);
                    if (socStepMs && t % socStepMs === 0) {
                        soc--;
                        cache.update('b.0.soc', { val: soc, ts: Date.now(), lc: Date.now(), ack: true } as never);
                    }
                    const online = d.status().online;
                    if (online) {
                        d.apply(-100, false);
                    } else {
                        offline++;
                        d.zero();
                    }
                    back += online && !was ? 1 : 0;
                    was = online;
                }
                return { offline, back };
            };
            expect(run(4 * 3_600_000, 12 * 60_000).offline).to.equal(0);
            // The other adapter stopped: detected, but tried again.
            const dead = run(4 * 3_600_000, 0);
            expect(dead.offline).to.be.greaterThan(0);
            expect(dead.back).to.be.greaterThan(0);
        } finally {
            clock.restore();
        }
    });

    it('a device that reports on change only is not offline while it is at 0 W', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const d = driverWith(50, 0);
            d.apply(0, false);
            clock.tick(10 * DEFAULT_PARAMS.deviceSilentMs);
            expect(d.status().online).to.equal(true);
        } finally {
            clock.restore();
        }
    });
});
