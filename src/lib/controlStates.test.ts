import assert from 'node:assert/strict';
import { isOwnConfirmation, parseEvccMode, parseSwitch, parseSwitchThreshold } from './controlStates';
import { SWITCH_THRESHOLD_MAX_W, SWITCH_THRESHOLD_MIN_W } from './params';

const ns = 'evcc-battery-control.0';

describe('isOwnConfirmation', () => {
    it('ignores the own confirmation', () => {
        assert.equal(isOwnConfirmation({ val: 2, ack: true, from: `system.adapter.${ns}` }, ns), true);
    });

    it('takes values the MQTT adapter writes with ack = true', () => {
        assert.equal(isOwnConfirmation({ val: 2, ack: true, from: 'system.adapter.mqtt.1' }, ns), false);
    });

    it('takes commands', () => {
        assert.equal(isOwnConfirmation({ val: 2, ack: false, from: 'system.adapter.admin.0' }, ns), false);
        assert.equal(isOwnConfirmation({ val: 2, ack: false, from: `system.adapter.${ns}` }, ns), false);
    });

    it('does not mix up another instance of the adapter', () => {
        assert.equal(
            isOwnConfirmation({ val: 2, ack: true, from: 'system.adapter.evcc-battery-control.1' }, ns),
            false,
        );
    });
});

describe('parseSwitch', () => {
    it('reads the usual off values', () => {
        for (const v of [false, 0, 'false', '0', null]) {
            assert.equal(parseSwitch(v), false);
        }
    });

    it('reads everything else as on', () => {
        for (const v of [true, 1, 'true', '1']) {
            assert.equal(parseSwitch(v), true);
        }
    });
});

describe('parseSwitchThreshold', () => {
    it('keeps a valid value', () => {
        assert.equal(parseSwitchThreshold(150), 150);
        assert.equal(parseSwitchThreshold('150'), 150);
    });

    it('clamps to the allowed range', () => {
        assert.equal(parseSwitchThreshold(-5), SWITCH_THRESHOLD_MIN_W);
        assert.equal(parseSwitchThreshold(1e6), SWITCH_THRESHOLD_MAX_W);
    });

    it('falls back to 100 W', () => {
        assert.equal(parseSwitchThreshold('abc'), 100);
        assert.equal(parseSwitchThreshold(null), 100);
    });
});

describe('parseEvccMode', () => {
    it('takes the numbers evcc publishes', () => {
        assert.equal(parseEvccMode(3), 3);
        assert.equal(parseEvccMode('5'), 5);
    });

    it('takes names', () => {
        assert.equal(parseEvccMode('hold'), 2);
        assert.equal(parseEvccMode(' HoldCharge '), 4);
    });

    it('falls back to normal', () => {
        assert.equal(parseEvccMode(0), 1);
        assert.equal(parseEvccMode(9), 1);
        assert.equal(parseEvccMode('unknown'), 1);
        assert.equal(parseEvccMode(null), 1);
    });
});
