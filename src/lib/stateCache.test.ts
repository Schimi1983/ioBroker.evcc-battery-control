import { expect } from 'chai';
import { asStateType, mqttPublishTarget } from './stateCache';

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

describe('mqttPublishTarget', () => {
    it('publishes directly when the MQTT object is missing', () => {
        expect(mqttPublishTarget('mqtt.0.Zendure.select.ABC123.acMode.set', 'missing')).to.deep.equal({
            instance: 'mqtt.0',
            topic: 'Zendure/select/ABC123/acMode/set',
        });
    });
    it('writes the state when the object exists', () => {
        expect(mqttPublishTarget('mqtt.0.Zendure.select.ABC123.acMode.set', 'string')).to.equal(null);
        expect(mqttPublishTarget('mqtt.2.Zendure.number.ABC123.outputLimit.set', 'number')).to.equal(null);
    });
    it('writes the state for other adapters', () => {
        expect(mqttPublishTarget('modbus.0.holdingRegisters.40001', 'missing')).to.equal(null);
    });
});
