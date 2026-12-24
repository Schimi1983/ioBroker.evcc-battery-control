import assert from 'node:assert/strict';
import type { FailsafeCommand } from './drivers/driver';
import { failsafePlan, mqttTopicOf } from './failsafe';

const driver = (
    name: string,
    commands: FailsafeCommand[],
    revertsByItself = false,
): { name: string; failsafeCommands: () => FailsafeCommand[]; revertsByItself: boolean } => ({
    name,
    failsafeCommands: () => commands,
    revertsByItself,
});

describe('failsafe', () => {
    it('maps states of MQTT instances to their topics', () => {
        assert.equal(mqttTopicOf('mqtt.2.Zendure.number.SN1.outputLimit.set'), 'Zendure/number/SN1/outputLimit/set');
        assert.equal(mqttTopicOf('modbus.0.holdingRegisters.40356_InWRte'), null);
        assert.equal(mqttTopicOf('mqtt-client.0.x'), null);
    });

    it('lists reachable batteries as MQTT messages and the others separately', () => {
        const plan = failsafePlan([
            driver('Garage', [
                { stateId: 'mqtt.2.Zendure.number.SN1.outputLimit.set', value: '0' },
                { stateId: 'mqtt.2.Zendure.number.SN1.inputLimit.set', value: '0' },
            ]),
            driver('Hyper', [{ topic: 'iot/PK/DK/properties/write', payload: '{"properties":{"outputLimit":0}}' }]),
            driver('Fronius', [{ stateId: 'modbus.0.holdingRegisters.40356_InWRte', value: 0 }], true),
            // half reachable is not reachable
            driver('Mixed', [
                { stateId: 'mqtt.0.a.set', value: 0 },
                { stateId: 'other.0.b', value: 0 },
            ]),
        ]);
        assert.deepEqual(plan.mqtt, [
            { battery: 'Garage', topic: 'Zendure/number/SN1/outputLimit/set', payload: '0' },
            { battery: 'Garage', topic: 'Zendure/number/SN1/inputLimit/set', payload: '0' },
            { battery: 'Hyper', topic: 'iot/PK/DK/properties/write', payload: '{"properties":{"outputLimit":0}}' },
        ]);
        assert.deepEqual(plan.other, [
            { battery: 'Fronius', revertsByItself: true },
            { battery: 'Mixed', revertsByItself: false },
        ]);
    });
});
