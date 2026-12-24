import assert from 'node:assert/strict';
import { CONTROLS, controlCommon, controlValue, deviceValue, displayValue, propertyCommon } from './zendureControls';

const def = (key: string): (typeof CONTROLS)[number] => {
    const d = CONTROLS.find(c => c.key === key);
    if (!d) {
        throw new Error(key);
    }
    return d;
};

describe('Zendure own broker: properties and controls', () => {
    it('shows report values unchanged, known ones converted', () => {
        assert.equal(displayValue('newFirmwareValue', 7), 7);
        assert.equal(displayValue('product', 'SolarFlow'), 'SolarFlow');
        assert.equal(displayValue('minSoc', 755), 75.5);
        assert.equal(displayValue('packData', [{ sn: 'X' }]), undefined);
    });

    it('creates unknown values as plain values and known ones with unit and role', () => {
        assert.partialDeepStrictEqual(propertyCommon('newFirmwareValue', 7), {
            type: 'number',
            role: 'value',
            write: false,
        });
        assert.partialDeepStrictEqual(propertyCommon('product', 'x'), { type: 'string', role: 'text' });
        assert.partialDeepStrictEqual(propertyCommon('solarInputPower', 0), { role: 'value.power', unit: 'W' });
        assert.match(controlCommon(def('inputLimit')).name as string, /only while the control is off/);
        assert.partialDeepStrictEqual(controlCommon(def('lampSwitch')), {
            type: 'boolean',
            role: 'switch.light',
            write: true,
        });
    });

    it('converts and checks values set by hand', () => {
        assert.equal(deviceValue(def('minSoc'), 20), 200);
        assert.equal(typeof deviceValue(def('minSoc'), 2), 'string');
        assert.equal(deviceValue(def('lampSwitch'), true), 1);
        assert.equal(deviceValue(def('lampSwitch'), false), 0);
        assert.equal(typeof deviceValue(def('gridReverse'), 3), 'string');
        assert.equal(typeof deviceValue(def('acMode'), 'x'), 'string');
        assert.equal(typeof deviceValue(def('inverseMaxPower'), 100), 'string');
        assert.equal(deviceValue(def('setAutoInputOutputLimit'), -500), -500);
    });

    it('reads the current control values from the report', () => {
        const props = new Map<string, unknown>([
            ['acMode', 1],
            ['inputLimit', 600],
            ['outputLimit', 0],
            ['socSet', 1000],
            ['lampSwitch', 0],
        ]);
        assert.equal(controlValue(def('setAutoInputOutputLimit'), props), -600);
        assert.equal(controlValue(def('socSet'), props), 100);
        assert.equal(controlValue(def('lampSwitch'), props), false);
        assert.equal(controlValue(def('batCalTime'), props), undefined);
        props.set('acMode', 2);
        props.set('outputLimit', 300);
        assert.equal(controlValue(def('setAutoInputOutputLimit'), props), 300);
    });

    it('locks everything the control writes itself', () => {
        const locked = CONTROLS.filter(c => c.locked).map(c => c.key);
        assert.deepEqual(
            [...locked].sort(),
            [...['acMode', 'inputLimit', 'outputLimit', 'setAutoInputOutputLimit']].sort(),
        );
        assert.ok(!['smartMode'].every(member => CONTROLS.map(c => c.key).includes(member)));
    });
});
