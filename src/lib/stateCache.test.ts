import assert from 'node:assert/strict';
import { asStateType, mqttPublishTarget } from './stateCache';

describe('asStateType', () => {
    it('writes numbers to number states and strings to string states', () => {
        assert.equal(asStateType('0', 'number'), 0);
        assert.equal(asStateType('250', 'number'), 250);
        assert.equal(asStateType(250, 'string'), '250');
        assert.equal(asStateType('ON', 'string'), 'ON');
    });

    it('keeps values it cannot convert and values of mixed states', () => {
        assert.equal(asStateType('ON', 'number'), 'ON');
        assert.equal(asStateType('', 'number'), '');
        assert.equal(asStateType('0', 'mixed'), '0');
        assert.equal(asStateType(null, 'number'), null);
    });

    it('converts switch values for boolean states', () => {
        assert.equal(asStateType('ON', 'boolean'), true);
        assert.equal(asStateType(0, 'boolean'), false);
        assert.equal(asStateType('maybe', 'boolean'), 'maybe');
    });
});

describe('mqttPublishTarget', () => {
    it('publishes directly when the MQTT object is missing', () => {
        assert.deepEqual(mqttPublishTarget('mqtt.0.Zendure.select.ABC123.acMode.set', 'missing'), {
            instance: 'mqtt.0',
            topic: 'Zendure/select/ABC123/acMode/set',
        });
    });
    it('writes the state when the object exists', () => {
        assert.equal(mqttPublishTarget('mqtt.0.Zendure.select.ABC123.acMode.set', 'string'), null);
        assert.equal(mqttPublishTarget('mqtt.2.Zendure.number.ABC123.outputLimit.set', 'number'), null);
    });
    it('writes the state for other adapters', () => {
        assert.equal(mqttPublishTarget('modbus.0.holdingRegisters.40001', 'missing'), null);
    });
});
