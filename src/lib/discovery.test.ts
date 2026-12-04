import { expect } from 'chai';
import { evccBatteryChoices, evccChoices, splitZendureDevice, zendureChoices, zendureIotChoices } from './discovery';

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
        expect(choices).to.deep.equal([
            { label: 'solarFlow3000MixAC+ – ANACVCDLP272418 (mqtt.2)', value: 'mqtt.2.Zendure.ANACVCDLP272418' },
            { label: 'Zendure – X1 (mqtt.0)', value: 'mqtt.0.home.zen.X1' },
        ]);
    });

    it('splits the chosen device into folder and id', () => {
        expect(splitZendureDevice('mqtt.2.Zendure.ANACVCDLP272418')).to.deep.equal({
            mqttBase: 'mqtt.2.Zendure',
            deviceId: 'ANACVCDLP272418',
        });
        expect(splitZendureDevice('')).to.deep.equal({ mqttBase: '', deviceId: '' });
    });

    it('lists evcc instances and their batteries', () => {
        expect(evccChoices({ 'mqtt.1.evcc.site.grid.power': st(569) })).to.deep.equal([
            { label: 'mqtt.1.evcc', value: 'mqtt.1.evcc' },
        ]);
        expect(
            evccBatteryChoices(
                {
                    'mqtt.1.evcc.site.battery.devices.1.title': st('Zendure Speicher'),
                    'mqtt.1.evcc.site.battery.devices.1.soc': st(30),
                    'mqtt.1.evcc.site.battery.devices.2.soc': st(80),
                },
                'mqtt.1.evcc',
            ),
        ).to.deep.equal([
            { label: '1 – Zendure Speicher', value: '1' },
            { label: '2', value: '2' },
        ]);
    });

    it('finds Zendure devices on an own broker', () => {
        const st = { val: '{}' } as ioBroker.State;
        const choices = zendureIotChoices({
            'mqtt.3.2Qe7C9.AbCd1234.properties.report': st,
            'mqtt.3.iot.2Qe7C9.AbCd1234.properties.report': st,
            'mqtt.3.something.else': st,
        });
        expect(choices).to.deep.equal([
            { label: 'Zendure 2Qe7C9 – AbCd1234 (own broker, mqtt.3)', value: 'mqtt.3.2Qe7C9.AbCd1234' },
        ]);
    });
});
