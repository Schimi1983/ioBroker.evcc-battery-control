import assert from 'node:assert/strict';
import { capacityProblem, parseCapacityWh } from './capacity';

describe('capacity', () => {
    it('accepts comma and point as decimal separator', () => {
        assert.equal(parseCapacityWh('8,04', 'kWh'), 8040);
        assert.equal(parseCapacityWh('8.04', 'kWh'), 8040);
        assert.equal(parseCapacityWh(8.04, 'kWh'), 8040);
        assert.equal(parseCapacityWh(' 2880 ', 'Wh'), 2880);
    });

    it('treats a missing unit as kWh', () => {
        assert.equal(parseCapacityWh('5', undefined), 5000);
    });

    it('returns NaN for empty or invalid values', () => {
        assert.equal(parseCapacityWh('', 'kWh'), NaN);
        assert.equal(parseCapacityWh(undefined, 'kWh'), NaN);
        assert.equal(parseCapacityWh('abc', 'kWh'), NaN);
        assert.equal(parseCapacityWh(0, 'kWh'), NaN);
        assert.equal(parseCapacityWh('-3', 'kWh'), NaN);
    });

    it('flags values that suggest a wrong unit', () => {
        assert.equal(capacityProblem(8040), '');
        assert.ok(capacityProblem(8.038).includes('unit'));
        assert.ok(capacityProblem(8040000).includes('unit'));
        assert.ok(capacityProblem(NaN).includes('no capacity'));
    });
});
