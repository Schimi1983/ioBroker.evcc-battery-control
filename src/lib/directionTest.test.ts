import { expect } from 'chai';
import { type DirectionTestConfig, judgeTest, missingSetpoint, stopWrites, testWrites } from './directionTest';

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
        expect(testWrites(signed, 'charge')).to.deep.equal([['a.0.set', 100]]);
        expect(testWrites(signed, 'discharge')).to.deep.equal([['a.0.set', -100]]);
        expect(testWrites({ ...signed, setpointInvert: true }, 'charge')).to.deep.equal([['a.0.set', -100]]);
    });

    it('sets the unused direction to 0 first with split setpoints', () => {
        expect(testWrites(split, 'charge')).to.deep.equal([
            ['a.0.d', 0],
            ['a.0.c', 100],
        ]);
        expect(testWrites(split, 'discharge')).to.deep.equal([
            ['a.0.c', 0],
            ['a.0.d', 100],
        ]);
        expect(stopWrites(split)).to.deep.equal([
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
        expect(testWrites(m, 'discharge')).to.deep.equal([
            ['a.0.c', 0],
            ['a.0.rs485', 21930],
            ['a.0.mode', 2],
            ['a.0.d', 100],
        ]);
        expect(stopWrites(m)).to.deep.equal([
            ['a.0.c', 0],
            ['a.0.d', 0],
            ['a.0.mode', 0],
            ['a.0.rs485', 21947],
        ]);
    });

    it('writes percent of the reference power if asked', () => {
        const pct: DirectionTestConfig = { ...split, setpointUnit: 'percent', setpointRefW: 5000 };
        expect(testWrites(pct, 'charge')).to.deep.equal([
            ['a.0.d', 0],
            ['a.0.c', 2],
        ]);
    });

    it('reports a missing setpoint', () => {
        expect(missingSetpoint({ ...signed, setpointId: '' })).to.equal('result_testNoSetpoint');
        expect(missingSetpoint({ ...split, dischargeId: '' })).to.equal('result_testNoSetpoint');
        expect(missingSetpoint(split)).to.equal(undefined);
    });

    it('judges the change against the power before the test', () => {
        expect(judgeTest('charge', 0, [5, 60, 95], false)).to.equal('ok');
        expect(judgeTest('charge', 0, [-90], false)).to.equal('reversed');
        expect(judgeTest('charge', 0, [-90], true)).to.equal('ok');
        expect(judgeTest('discharge', 200, [210, 105], false)).to.equal('ok');
        expect(judgeTest('discharge', 0, [10, -12], false)).to.equal('none');
        expect(judgeTest('charge', NaN, [], false)).to.equal('none');
    });
});
