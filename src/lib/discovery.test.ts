import assert from 'node:assert/strict';
import {
    evccBatteryChoices,
    evccChoices,
    GRID_METER_MAX_AGE_MS,
    gridMeterCandidates,
    type GridMeterStates,
    pickGridMeter,
    splitZendureDevice,
    zendureChoices,
    zendureIotChoices,
} from './discovery';

const st = (val: unknown): ioBroker.State => ({ val }) as ioBroker.State;

describe('discovery', () => {
    it('lists Zendure devices of all MQTT instances with model and folder', () => {
        const choices = zendureChoices({
            'mqtt.2.homeassistant.select.ANACVCDLP272418_acMode.config': st(
                JSON.stringify({
                    stat_t: 'Zendure/select/ANACVCDLP272418/acMode',
                    dev: { ids: 'ANACVCDLP272418', mdl: 'solarFlow3000MixAC+' },
                }),
            ),
            'mqtt.0.homeassistant.select.X1_acMode.config': st(JSON.stringify({ stat_t: 'home/zen/select/X1/acMode' })),
            'mqtt.0.homeassistant.select.bad_acMode.config': st('no json'),
        });
        assert.deepEqual(choices, [
            { label: 'solarFlow3000MixAC+ – ANACVCDLP272418 (mqtt.2)', value: 'mqtt.2.Zendure.ANACVCDLP272418' },
            { label: 'Zendure – X1 (mqtt.0)', value: 'mqtt.0.home.zen.X1' },
        ]);
    });

    it('splits the chosen device into folder and id', () => {
        assert.deepEqual(splitZendureDevice('mqtt.2.Zendure.ANACVCDLP272418'), {
            mqttBase: 'mqtt.2.Zendure',
            deviceId: 'ANACVCDLP272418',
        });
        assert.deepEqual(splitZendureDevice(''), { mqttBase: '', deviceId: '' });
    });

    it('lists evcc instances and their batteries', () => {
        assert.deepEqual(evccChoices({ 'mqtt.1.evcc.site.grid.power': st(569) }), [
            { label: 'mqtt.1.evcc', value: 'mqtt.1.evcc' },
        ]);
        assert.deepEqual(
            evccBatteryChoices(
                {
                    'mqtt.1.evcc.site.battery.devices.1.title': st('Zendure Speicher'),
                    'mqtt.1.evcc.site.battery.devices.1.soc': st(30),
                    'mqtt.1.evcc.site.battery.devices.2.soc': st(80),
                },
                'mqtt.1.evcc',
            ),
            [
                { label: '1 – Zendure Speicher', value: '1' },
                { label: '2', value: '2' },
            ],
        );
    });

    it('finds Zendure devices on an own broker', () => {
        const st = { val: '{}' } as ioBroker.State;
        const choices = zendureIotChoices({
            'mqtt.3.2Qe7C9.AbCd1234.properties.report': st,
            'mqtt.3.iot.2Qe7C9.AbCd1234.properties.report': st,
            'mqtt.3.something.else': st,
        });
        assert.deepEqual(choices, [
            { label: 'Zendure 2Qe7C9 – AbCd1234 (own broker, mqtt.3)', value: 'mqtt.3.2Qe7C9.AbCd1234' },
        ]);
    });

    describe('grid meter', () => {
        const NOW = 1_800_000_000_000;
        const p = (val: unknown, age = 1000): ioBroker.State => ({ val, ts: NOW - age }) as ioBroker.State;
        const empty: GridMeterStates = { pulse: {}, smartmeter: {}, shelly: {}, shellyNames: {}, evcc: {} };
        const shelly3em = 'shelly.0.SHEM-3#8CAAB5619A05#1.Total.InstantPower';
        const pro3em = 'shelly.0.shellypro3em#aabbcc#1.EM0.TotalActivePower';

        it('orders Pulse, smart meter, Shelly 3EM and evcc and names the Shelly', () => {
            const meters = gridMeterCandidates(
                {
                    pulse: { 'tibberlink.0.LocalPulse.0.Power': p(66) },
                    smartmeter: { 'smartmeter.0.1-0:16_7_0__255.value': p(70) },
                    shelly: { [shelly3em]: p(67) },
                    shellyNames: { 'shelly.0.SHEM-3#8CAAB5619A05#1.name': st('EM3_Zaehlerschrank') },
                    evcc: { 'mqtt.1.evcc.site.grid.power': p(65) },
                },
                NOW,
            );
            assert.deepEqual(
                meters.map(m => m.kind),
                ['pulse', 'smartmeter', 'shelly', 'evcc'],
            );
            assert.equal(meters[2]?.label, `Shelly 3EM "EM3_Zaehlerschrank" (${shelly3em})`);
        });

        it('leaves out stale, non-numeric and unrelated states', () => {
            const meters = gridMeterCandidates(
                {
                    ...empty,
                    pulse: {
                        'tibberlink.0.LocalPulse.0.Power': p(66, GRID_METER_MAX_AGE_MS + 1),
                        'tibberlink.0.LocalPulse.0.Power_L1': p(10),
                    },
                    shelly: { [pro3em]: p('x'), 'shelly.0.shellypro3em400#a#1.EM1.TotalActivePower': p(5) },
                },
                NOW,
            );
            assert.deepEqual(meters, [
                {
                    id: 'shelly.0.shellypro3em400#a#1.EM1.TotalActivePower',
                    kind: 'shelly',
                    label: 'Shelly 3EM (shelly.0.shellypro3em400#a#1.EM1.TotalActivePower)',
                },
            ]);
        });

        it('picks one Pulse even when a Shelly 3EM exists', () => {
            const meters = gridMeterCandidates(
                { ...empty, pulse: { 'tibberlink.0.LocalPulse.0.Power': p(1) }, shelly: { [shelly3em]: p(1) } },
                NOW,
            );
            assert.equal(pickGridMeter(meters)?.id, 'tibberlink.0.LocalPulse.0.Power');
        });

        it('picks a single Shelly 3EM, but not one of two', () => {
            const one = gridMeterCandidates({ ...empty, shelly: { [shelly3em]: p(1) } }, NOW);
            assert.equal(pickGridMeter(one)?.id, shelly3em);
            const two = gridMeterCandidates({ ...empty, shelly: { [shelly3em]: p(1), [pro3em]: p(2) } }, NOW);
            assert.equal(pickGridMeter(two), undefined);
        });

        it('never picks evcc on its own', () => {
            const meters = gridMeterCandidates({ ...empty, evcc: { 'mqtt.1.evcc.site.grid.power': p(1) } }, NOW);
            assert.equal(meters.length, 1);
            assert.equal(pickGridMeter(meters), undefined);
        });
    });
});
