import assert from 'node:assert/strict';
import {
    controlBlocksTest,
    type DirectionTestConfig,
    judgeTest,
    missingSetpoint,
    setpointToDevice,
    stopWrites,
    testWrites,
} from './directionTest';

const signed: DirectionTestConfig = {
    setpointMode: 'signed',
    setpointId: 'a.0.set',
    setpointInvert: false,
    chargeId: '',
    dischargeId: '',
    powerId: 'a.0.power',
    powerInvert: false,
};
const split: DirectionTestConfig = {
    ...signed,
    setpointMode: 'split',
    setpointId: '',
    chargeId: 'a.0.c',
    dischargeId: 'a.0.d',
};

describe('directionTest', () => {
    it('writes a signed setpoint, inverted if asked', () => {
        assert.deepEqual(testWrites(signed, 'charge'), [['a.0.set', 100]]);
        assert.deepEqual(testWrites(signed, 'discharge'), [['a.0.set', -100]]);
        assert.deepEqual(testWrites({ ...signed, setpointInvert: true }, 'charge'), [['a.0.set', -100]]);
    });

    it('sets the unused direction to 0 first with split setpoints', () => {
        assert.deepEqual(testWrites(split, 'charge'), [
            ['a.0.d', 0],
            ['a.0.c', 100],
        ]);
        assert.deepEqual(testWrites(split, 'discharge'), [
            ['a.0.c', 0],
            ['a.0.d', 100],
        ]);
        assert.deepEqual(stopWrites(split), [
            ['a.0.c', 0],
            ['a.0.d', 0],
        ]);
    });

    it('hands over the control and sets the mode first for a mode device, gives the control back after', () => {
        const m: DirectionTestConfig = {
            ...split,
            modeId: 'a.0.mode',
            modeCharge: 1,
            modeDischarge: 2,
            modeStop: 0,
            enableId: 'a.0.rs485',
            enableOn: 21930,
            enableOff: 21947,
        };
        assert.deepEqual(testWrites(m, 'discharge'), [
            ['a.0.rs485', 21930],
            ['a.0.c', 0],
            ['a.0.mode', 2],
            ['a.0.d', 100],
        ]);
        assert.deepEqual(stopWrites(m), [
            ['a.0.c', 0],
            ['a.0.d', 0],
            ['a.0.mode', 0],
            ['a.0.rs485', 21947],
        ]);
    });

    it('writes percent of the reference power if asked', () => {
        const pct: DirectionTestConfig = { ...split, setpointUnit: 'percent', setpointRefW: 5000 };
        assert.deepEqual(testWrites(pct, 'charge'), [
            ['a.0.d', 0],
            ['a.0.c', 2],
        ]);
    });

    it('writes the raw register value if the preset found a scale factor (e.g. Fronius SunSpec, SF -2)', () => {
        const fronius: DirectionTestConfig = {
            ...split,
            setpointUnit: 'percent',
            setpointRefW: 5000,
            setpointScale: 0.01,
        };
        // 100 W of 5000 W = 2 % = raw 200 with scale factor -2.
        assert.deepEqual(testWrites(fronius, 'charge'), [
            ['a.0.d', 0],
            ['a.0.c', 200],
        ]);
        assert.deepEqual(testWrites({ ...signed, setpointScale: 0.1 }, 'discharge'), [['a.0.set', -1000]]);
    });

    it('converts like the generic driver', () => {
        assert.equal(setpointToDevice(100, 'W'), 100);
        assert.equal(setpointToDevice(100, 'percent', 5000), 2);
        assert.equal(setpointToDevice(100, 'percent', 5000, 0.01), 200);
        assert.equal(setpointToDevice(100, 'W', 0, 10), 10);
        assert.equal(setpointToDevice(100, 'percent', 0, 0), 100);
    });

    it('uses the smallest power of the battery if 100 W are too little', () => {
        const cfg = { ...split, limits: { [split.chargeId]: { min: 200, max: 2900, step: 100 } } };
        assert.deepEqual(testWrites(cfg, 'charge').at(-1), [split.chargeId, 200]);
        assert.deepEqual(testWrites({ ...cfg, limits: {} }, 'charge').at(-1), testWrites(split, 'charge').at(-1));
    });

    it('is blocked only while the control writes or is about to', () => {
        assert.equal(controlBlocksTest('running', true), true);
        assert.equal(controlBlocksTest('running', false), false);
        assert.equal(controlBlocksTest('starting', true), true);
        // Saved settings incomplete: nothing is controlled, so the test can help to complete them.
        assert.equal(controlBlocksTest('idle', true), false);
    });

    it('reports a missing setpoint', () => {
        assert.equal(missingSetpoint({ ...signed, setpointId: '' }), 'result_testNoSetpoint');
        assert.equal(missingSetpoint({ ...split, dischargeId: '' }), 'result_testNoSetpoint');
        assert.equal(missingSetpoint(split), undefined);
    });

    it('judges the change against the power before the test', () => {
        assert.equal(judgeTest('charge', 0, [5, 60, 95], false), 'ok');
        assert.equal(judgeTest('charge', 0, [-90], false), 'reversed');
        assert.equal(judgeTest('charge', 0, [-90], true), 'ok');
        assert.equal(judgeTest('discharge', 200, [210, 105], false), 'ok');
        assert.equal(judgeTest('discharge', 0, [10, -12], false), 'none');
        assert.equal(judgeTest('charge', NaN, [], false), 'none');
    });
});
