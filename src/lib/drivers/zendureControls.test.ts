import assert from 'node:assert/strict';
import {
    CONTROLS,
    controlCommon,
    controlValue,
    deviceValue,
    displayValue,
    propertyCommon,
    unreportedValue,
} from './zendureControls';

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
        assert.partialDeepStrictEqual(controlCommon(def('lampSwitch')), {
            type: 'boolean',
            role: 'switch.light',
            write: true,
        });
    });

    it('names every control in all languages, with a hint at the locked ones', () => {
        for (const c of CONTROLS) {
            const name = controlCommon(c).name as Record<string, string>;
            assert.deepEqual(
                Object.keys(name).sort(),
                ['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn'],
                c.key,
            );
            assert.ok(
                Object.values(name).every(n => !!n && !n.includes('undefined')),
                c.key,
            );
            assert.equal(name.en.endsWith(' (only while the control is off)'), c.locked, c.key);
            assert.equal(name.de.endsWith(' (nur bei ausgeschalteter Regelung)'), c.locked, c.key);
        }
    });

    it('confirms only what the device does not report', () => {
        const props = new Map<string, unknown>();
        // Before the first report nothing is known about the device.
        assert.equal(unreportedValue(def('setFanmode'), 1, props), undefined);
        props.set('lampSwitch', 0);
        assert.equal(unreportedValue(def('lampSwitch'), 1, props), undefined);
        assert.equal(unreportedValue(def('setFanmode'), 1, props), true);
        assert.equal(unreportedValue(def('setFanmode'), 0, props), false);
        assert.equal(unreportedValue(def('socSet'), 955, props), 95.5);
        assert.equal(unreportedValue(def('setAutoInputOutputLimit'), -500, props), -500);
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
