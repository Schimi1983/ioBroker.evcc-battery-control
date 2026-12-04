import { expect } from 'chai';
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
        expect(displayValue('newFirmwareValue', 7)).to.equal(7);
        expect(displayValue('product', 'SolarFlow')).to.equal('SolarFlow');
        expect(displayValue('minSoc', 755)).to.equal(75.5);
        expect(displayValue('packData', [{ sn: 'X' }])).to.equal(undefined);
    });

    it('creates unknown values as plain values and known ones with unit and role', () => {
        expect(propertyCommon('newFirmwareValue', 7)).to.include({ type: 'number', role: 'value', write: false });
        expect(propertyCommon('product', 'x')).to.include({ type: 'string', role: 'text' });
        expect(propertyCommon('solarInputPower', 0)).to.include({ role: 'value.power', unit: 'W' });
        expect(controlCommon(def('inputLimit')).name).to.contain('only while the control is off');
        expect(controlCommon(def('lampSwitch'))).to.include({ type: 'boolean', role: 'switch.light', write: true });
    });

    it('converts and checks values set by hand', () => {
        expect(deviceValue(def('minSoc'), 20)).to.equal(200);
        expect(deviceValue(def('minSoc'), 2)).to.be.a('string');
        expect(deviceValue(def('lampSwitch'), true)).to.equal(1);
        expect(deviceValue(def('lampSwitch'), false)).to.equal(0);
        expect(deviceValue(def('gridReverse'), 3)).to.be.a('string');
        expect(deviceValue(def('acMode'), 'x')).to.be.a('string');
        expect(deviceValue(def('inverseMaxPower'), 100)).to.be.a('string');
        expect(deviceValue(def('setAutoInputOutputLimit'), -500)).to.equal(-500);
    });

    it('reads the current control values from the report', () => {
        const props = new Map<string, unknown>([
            ['acMode', 1],
            ['inputLimit', 600],
            ['outputLimit', 0],
            ['socSet', 1000],
            ['lampSwitch', 0],
        ]);
        expect(controlValue(def('setAutoInputOutputLimit'), props)).to.equal(-600);
        expect(controlValue(def('socSet'), props)).to.equal(100);
        expect(controlValue(def('lampSwitch'), props)).to.equal(false);
        expect(controlValue(def('batCalTime'), props)).to.equal(undefined);
        props.set('acMode', 2);
        props.set('outputLimit', 300);
        expect(controlValue(def('setAutoInputOutputLimit'), props)).to.equal(300);
    });

    it('locks everything the control writes itself', () => {
        const locked = CONTROLS.filter(c => c.locked).map(c => c.key);
        expect(locked).to.have.members(['acMode', 'inputLimit', 'outputLimit', 'setAutoInputOutputLimit']);
        expect(CONTROLS.map(c => c.key)).to.not.include.members(['smartMode']);
    });
});
