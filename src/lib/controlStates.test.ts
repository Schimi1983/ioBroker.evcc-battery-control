import { expect } from 'chai';
import { isOwnConfirmation, parseEvccMode, parseSwitch, parseSwitchThreshold } from './controlStates';
import { SWITCH_THRESHOLD_MAX_W, SWITCH_THRESHOLD_MIN_W } from './params';

const ns = 'evcc-battery-control.0';

describe('isOwnConfirmation', () => {
    it('ignores the own confirmation', () => {
        expect(isOwnConfirmation({ val: 2, ack: true, from: `system.adapter.${ns}` }, ns)).to.equal(true);
    });

    it('takes values the MQTT adapter writes with ack = true', () => {
        expect(isOwnConfirmation({ val: 2, ack: true, from: 'system.adapter.mqtt.1' }, ns)).to.equal(false);
    });

    it('takes commands', () => {
        expect(isOwnConfirmation({ val: 2, ack: false, from: 'system.adapter.admin.0' }, ns)).to.equal(false);
        expect(isOwnConfirmation({ val: 2, ack: false, from: `system.adapter.${ns}` }, ns)).to.equal(false);
    });

    it('does not mix up another instance of the adapter', () => {
        expect(isOwnConfirmation({ val: 2, ack: true, from: 'system.adapter.evcc-battery-control.1' }, ns)).to.equal(
            false,
        );
    });
});

describe('parseSwitch', () => {
    it('reads the usual off values', () => {
        for (const v of [false, 0, 'false', '0', null]) {
            expect(parseSwitch(v)).to.equal(false);
        }
    });

    it('reads everything else as on', () => {
        for (const v of [true, 1, 'true', '1']) {
            expect(parseSwitch(v)).to.equal(true);
        }
    });
});

describe('parseSwitchThreshold', () => {
    it('keeps a valid value', () => {
        expect(parseSwitchThreshold(150)).to.equal(150);
        expect(parseSwitchThreshold('150')).to.equal(150);
    });

    it('clamps to the allowed range', () => {
        expect(parseSwitchThreshold(-5)).to.equal(SWITCH_THRESHOLD_MIN_W);
        expect(parseSwitchThreshold(1e6)).to.equal(SWITCH_THRESHOLD_MAX_W);
    });

    it('falls back to 100 W', () => {
        expect(parseSwitchThreshold('abc')).to.equal(100);
        expect(parseSwitchThreshold(null)).to.equal(100);
    });
});

describe('parseEvccMode', () => {
    it('takes the numbers evcc publishes', () => {
        expect(parseEvccMode(3)).to.equal(3);
        expect(parseEvccMode('5')).to.equal(5);
    });

    it('takes names', () => {
        expect(parseEvccMode('hold')).to.equal(2);
        expect(parseEvccMode(' HoldCharge ')).to.equal(4);
    });

    it('falls back to normal', () => {
        expect(parseEvccMode(0)).to.equal(1);
        expect(parseEvccMode(9)).to.equal(1);
        expect(parseEvccMode('unknown')).to.equal(1);
        expect(parseEvccMode(null)).to.equal(1);
    });
});
