import { expect } from 'chai';
import { asStateType } from './stateCache';

describe('asStateType', () => {
    it('writes numbers to number states and strings to string states', () => {
        expect(asStateType('0', 'number')).to.equal(0);
        expect(asStateType('250', 'number')).to.equal(250);
        expect(asStateType(250, 'string')).to.equal('250');
        expect(asStateType('ON', 'string')).to.equal('ON');
    });

    it('keeps values it cannot convert and values of mixed states', () => {
        expect(asStateType('ON', 'number')).to.equal('ON');
        expect(asStateType('', 'number')).to.equal('');
        expect(asStateType('0', 'mixed')).to.equal('0');
        expect(asStateType(null, 'number')).to.equal(null);
    });

    it('converts switch values for boolean states', () => {
        expect(asStateType('ON', 'boolean')).to.equal(true);
        expect(asStateType(0, 'boolean')).to.equal(false);
        expect(asStateType('maybe', 'boolean')).to.equal('maybe');
    });
});
