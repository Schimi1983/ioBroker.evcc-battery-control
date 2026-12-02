import { expect } from 'chai';
import { capacityProblem, parseCapacityWh } from './capacity';

describe('capacity', () => {
    it('accepts comma and point as decimal separator', () => {
        expect(parseCapacityWh('8,04', 'kWh')).to.equal(8040);
        expect(parseCapacityWh('8.04', 'kWh')).to.equal(8040);
        expect(parseCapacityWh(8.04, 'kWh')).to.equal(8040);
        expect(parseCapacityWh(' 2880 ', 'Wh')).to.equal(2880);
    });

    it('treats a missing unit as kWh', () => {
        expect(parseCapacityWh('5', undefined)).to.equal(5000);
    });

    it('returns NaN for empty or invalid values', () => {
        expect(parseCapacityWh('', 'kWh')).to.be.NaN;
        expect(parseCapacityWh(undefined, 'kWh')).to.be.NaN;
        expect(parseCapacityWh('abc', 'kWh')).to.be.NaN;
        expect(parseCapacityWh(0, 'kWh')).to.be.NaN;
        expect(parseCapacityWh('-3', 'kWh')).to.be.NaN;
    });

    it('flags values that suggest a wrong unit', () => {
        expect(capacityProblem(8040)).to.equal('');
        expect(capacityProblem(8.038)).to.contain('unit');
        expect(capacityProblem(8040000)).to.contain('unit');
        expect(capacityProblem(NaN)).to.contain('no capacity');
    });
});
