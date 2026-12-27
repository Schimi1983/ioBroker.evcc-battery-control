import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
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
        assert.equal(
            charge.every(v => v === 0 || (v >= 200 && v <= 2900 && v % 100 === 0)),
            true,
        );
        assert.ok([200, 400, 2900].every(member => charge.includes(member)));
        assert.equal(d.hwChargeW, 2900);
        assert.equal(d.hwDischargeW, 800);
    });

    it('starts at the smallest power, keeps it down to half and reports the wait', () => {
        const d = driverWith(50, 0, ecoflow);
        assert.deepEqual(d.apply(199, false), { blocked: false, appliedW: 0, belowMin: true });
        assert.equal(d.apply(200, false).appliedW, 200);
        assert.equal(d.apply(120, false).appliedW, 200);
        assert.equal(d.apply(90, false).appliedW, 0);
        assert.equal(d.apply(120, false).appliedW, 0);
        assert.equal(d.apply(120, true).appliedW, 200, 'fixed target');
    });

    it('leaves the other direction alone', () => {
        const d = driverWith(50, 0, ecoflow);
        assert.deepEqual(d.apply(-37, false), { blocked: false, appliedW: -37 });
    });
});

describe('GenericDriver', () => {
    it('allows charging and discharging between the limits', () => {
        const s = driverWith(50, 0).status();
        assert.equal(s.canChargeW, 1000);
        assert.equal(s.canDischargeW, 800);
    });

    it('stops charging at Max % (no reserve - the device does not enforce the limit itself)', () => {
        const s = driverWith(90, 400).status();
        assert.equal(s.canChargeW, 0);
        assert.equal(s.canDischargeW, 800);
    });

    it('stops discharging at Min %', () => {
        const s = driverWith(10, -300).status();
        assert.equal(s.canDischargeW, 0);
        assert.equal(s.canChargeW, 1000);
    });

    it('writes the signed setpoint', () => {
        const d = driverWith(50, 0);
        assert.equal(d.apply(-500, false).appliedW, -500);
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
        assert.equal(d.apply(1250, true).appliedW, 1250);
        assert.ok(writes.some(entry => isDeepStrictEqual(entry, ['b.0.in', 25])));
        assert.equal(d.currentPowerW(), 0); // measured power wins over the setpoint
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
        assert.equal(d.status().soc, 79);
        d.apply(1250, true);
        assert.ok(writes.some(entry => isDeepStrictEqual(entry, ['b.0.in', 2500]))); // 25 % as raw value
        assert.ok(writes.some(entry => isDeepStrictEqual(entry, ['b.0.out', 0])));
    });

    it('writes the same setpoint again after rewriteSec', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(50, 0, { rewriteSec: 30 }, writes);
        d.apply(-500, false);
        const n = writes.length;
        d.apply(-500, false);
        assert.equal(writes.length, n); // unchanged, not yet due
        const realNow = Date.now;
        try {
            Date.now = () => realNow() + 31_000;
            d.apply(-500, false);
        } finally {
            Date.now = realNow;
        }
        assert.equal(writes.length, n + 1);
        assert.deepEqual(writes[writes.length - 1], ['b.0.set', -500]);
    });

    it('takes the priority from the settings (default normal)', () => {
        assert.equal(driverWith(50, 0).priority, 2);
        assert.equal(driverWith(50, 0, { priority: 1 }).priority, 1);
    });

    it('holds back small direction changes (switch threshold), fixed targets go through', () => {
        const d = driverWith(50, 0);
        d.apply(500, false, 100);
        assert.equal(d.apply(-60, false, 100).appliedW, 0);
        assert.equal(d.status().direction, 'charge');
        assert.equal(d.apply(-300, false, 100).appliedW, -300); // no safe switch: direct
        assert.equal(d.apply(80, true, 100).appliedW, 80);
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
            assert.deepEqual(r, { blocked: true, appliedW: 0 });
            assert.deepEqual(writes.at(-1), ['b.0.set', 0]);
            Date.now = () => t0 + 70_000;
            power(300, t0 + 70_000); // still ramping down
            assert.equal(d.apply(-500, false, 100).blocked, true);
            Date.now = () => t0 + 75_000;
            power(10, t0 + 75_000);
            assert.equal(d.apply(-500, false, 100).appliedW, -500);
            assert.equal(d.status().direction, 'discharge');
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
        assert.equal(d.apply(500, true).appliedW, 0);
        assert.deepEqual(writes, [['b.0.out', 0]]);
        assert.equal(d.apply(500, true).appliedW, 0); // own 0, not yet confirmed
        cache.update('b.0.out', { val: 0, ts: Date.now(), lc: Date.now(), ack: true, from: 't', q: 0 });
        assert.equal(d.apply(500, true).appliedW, 500);
        assert.deepEqual(writes.at(-1), ['b.0.in', 500]);
    });

    it('reads the measured power from separate charge and discharge states', () => {
        const d = driverWith(50, 0, {
            powerId: '',
            powerMode: 'split',
            powerChargeId: 'b.0.in',
            powerDischargeId: 'b.0.out',
        });
        assert.ok(['b.0.in', 'b.0.out'].every(member => d.stateIds().includes(member)));
        const io = (d as unknown as { io: ControlIo }).io;
        const t = Date.now();
        io.cache.update('b.0.in', { val: 0, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        io.cache.update('b.0.out', { val: 350, ts: t, lc: t, ack: true, from: 'test', q: 0 });
        assert.ok(d.debugText().includes('actual -350W'));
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
        assert.ok(['m.0.mode', 'm.0.rs485'].every(member => d.stateIds().includes(member)));
        d.apply(300, true);
        assert.deepEqual(writes, [
            ['m.0.out', 0],
            ['m.0.rs485', 21930],
            ['m.0.mode', 1],
            ['m.0.in', 300],
        ]);
        writes.length = 0;
        d.apply(400, true);
        // Control and mode already shown: only the power.
        assert.deepEqual(writes, [['m.0.in', 400]]);
        writes.length = 0;
        d.apply(0, true);
        assert.deepEqual(writes, [
            ['m.0.in', 0],
            ['m.0.mode', 0],
        ]);
        assert.ok(d.failsafeCommands().some(entry => isDeepStrictEqual(entry, { stateId: 'm.0.mode', value: 0 })));
        writes.length = 0;
        d.release();
        assert.deepEqual(writes.slice(-2), [
            ['m.0.mode', 0],
            ['m.0.rs485', 21947],
        ]);
        assert.ok(!writes.map(w => w[1]).includes(21930));
    });

    it('mode device: writes a mode the device does not show again only after a while', () => {
        const writes: [string, unknown][] = [];
        const d = driverWith(50, 0, { modeId: 'm.0.mode', modeCharge: 1, modeDischarge: 2, modeStop: 0 }, writes);
        const cache = (d as unknown as { io: ControlIo }).io.cache;
        d.apply(200, true);
        // The device (polled) still reports the stop mode.
        cache.update('m.0.mode', { val: 0, ts: Date.now(), lc: Date.now(), ack: true, from: 't', q: 0 });
        d.apply(250, true);
        assert.deepEqual(
            writes.filter(w => w[0] === 'm.0.mode'),
            [['m.0.mode', 1]],
        );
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
                assert.equal(d.apply(target, true).appliedW, target);
            }
            assert.equal(writes.length, 1);
        });
    }

    it('a silent device stays offline after zero() until it reports again', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            // The last value shows power: the device stopped reporting while it was charging.
            const d = driverWith(50, 500);
            const cache = (d as unknown as { io: ControlIo }).io.cache;
            const step = 2000;
            let offline = 0;
            // Controller pattern: offline devices are set to 0 W, online ones get a power.
            for (let t = 0; t < 24 * 3_600_000; t += step) {
                if (d.status().online) {
                    assert.equal(offline, 0, 'flapped back online without a new value');
                    d.apply(500, false);
                } else {
                    offline++;
                    d.zero();
                }
                clock.tick(step);
            }
            assert.ok(offline > 0);
            // A new measured value ends the silence.
            cache.update('b.0.power', { val: 0, ts: Date.now(), lc: Date.now(), ack: true, from: 'test', q: 0 });
            assert.equal(d.status().online, true);
        } finally {
            clock.restore();
        }
    });

    for (const [does, dir] of [
        ['discharge', -1],
        ['charge', 1],
    ] as [string, 1 | -1][]) {
        it(`a battery that does not ${does} at its own limit stays usable in the other direction`, () => {
            const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
            try {
                const d = driverWith(50, 0);
                const io = (d as unknown as { io: ControlIo }).io;
                const warnings: string[] = [];
                io.log.warn = (_key, msg) => void (msg && warnings.push(msg));
                const can = (want: number): number => {
                    const s = d.status();
                    assert.equal(s.online, true);
                    return want > 0 ? s.canChargeW : s.canDischargeW;
                };
                // Controller pattern: a direction the battery cannot take gets 0 W.
                const run = (want: number, ms: number): number => {
                    let active = 0;
                    for (let t = 0; t < ms; t += 2000) {
                        const w = Math.min(300, can(want));
                        d.apply(want * w, false);
                        active += w > 0 ? 2000 : 0;
                        clock.tick(2000);
                    }
                    return active;
                };
                const silent = DEFAULT_PARAMS.deviceSilentMs;
                const first = run(dir, 2 * silent);
                assert.ok(first >= silent && first < silent + 10_000, `given up after ${first} ms`);
                assert.equal(can(dir), 0);
                assert.equal(d.status().note, `does not ${does}`);
                assert.ok(can(-dir) > 0);
                assert.equal(warnings.length, 1);
                assert.ok(warnings[0].includes(`does not ${does}`));

                // Tried again now and then, but only briefly and ever less often.
                const day = run(dir, 24 * 3_600_000);
                assert.ok(day > 0 && day < 30 * 60_000, `${day / 60_000} min of new tries in a day`);

                // The other direction works: the new value ends the block.
                d.apply(-dir * 300, false);
                io.cache.update('b.0.power', { val: -dir * 300, ts: Date.now(), lc: Date.now(), ack: true } as never);
                assert.ok(can(dir) > 0 && can(-dir) > 0);
                assert.equal(d.status().note, '');
            } finally {
                clock.restore();
            }
        });
    }

    it('notices a battery without reaction also when the direction changes all the time', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const d = driverWith(50, 0);
            let set = 0;
            for (let t = 0; t < 2 * 3_600_000; t += 2000) {
                const want = Math.floor(t / 120_000) % 2 ? 1 : -1;
                const s = d.status();
                const w = Math.min(400, want > 0 ? s.canChargeW : s.canDischargeW);
                d.apply(want * w, true);
                set += w > 0 ? 2000 : 0;
                clock.tick(2000);
            }
            assert.ok(set < 40 * 60_000, `${set / 60_000} min with a power set`);
        } finally {
            clock.restore();
        }
    });

    it('does not judge a power too small to be told from standing still', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const d = driverWith(50, 0);
            for (let t = 0; t < 3 * DEFAULT_PARAMS.deviceSilentMs; t += 2000) {
                assert.ok(d.status().canDischargeW > 0);
                d.apply(-30, true);
                clock.tick(2000);
            }
        } finally {
            clock.restore();
        }
    });

    it('a battery that reacts in neither direction is offline and gets a new try', () => {
        const clock = sinon.useFakeTimers({ now: 10_000_000, toFake: ['Date'] });
        try {
            const d = driverWith(50, 0);
            const offlineAfter = (want: number, maxMs: number): boolean => {
                for (let t = 0; t < maxMs; t += 2000) {
                    const s = d.status();
                    if (!s.online) {
                        d.zero();
                        return true;
                    }
                    d.apply(want * Math.min(300, want > 0 ? s.canChargeW : s.canDischargeW), false);
                    clock.tick(2000);
                }
                return false;
            };
            assert.equal(offlineAfter(-1, 2 * DEFAULT_PARAMS.deviceSilentMs), false);
            assert.equal(offlineAfter(1, 2 * DEFAULT_PARAMS.deviceSilentMs), true);
            clock.tick(60 * 60_000);
            assert.equal(d.status().online, true);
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
            assert.equal(run(4 * 3_600_000, 12 * 60_000).offline, 0);
            // The other adapter stopped: detected, but tried again.
            const dead = run(4 * 3_600_000, 0);
            assert.ok(dead.offline > 0);
            assert.ok(dead.back > 0);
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
            assert.equal(d.status().online, true);
        } finally {
            clock.restore();
        }
    });
});
