import { expect } from 'chai';
import {
    asBatteryType,
    disabledBatteryNames,
    type GenericDeviceConfig,
    measuredPowerIds,
    measuredPowerW,
    migrateBatteries,
    splitBatteries,
    unusedDevices,
    type ZendureDeviceConfig,
} from './config';

const zendure: ZendureDeviceConfig = {
    enabled: true,
    name: 'Garage',
    device: 'mqtt.2.Zendure.ANACVCDLP272418',
    mqttBase: '',
    deviceId: '',
    capacity: '8,04',
    capacityUnit: 'kWh',
    ip: '192.168.1.50',
    maxChargeW: 0,
    maxDischargeW: 1200,
};

const generic: GenericDeviceConfig = {
    enabled: false,
    name: 'Keller',
    socId: 'x.0.soc',
    setpointMode: 'split',
    setpointId: '',
    setpointInvert: false,
    chargeId: 'x.0.charge',
    dischargeId: 'x.0.discharge',
    powerId: 'x.0.power',
    powerInvert: true,
    maxChargeW: 2500,
    maxDischargeW: 3000,
    capacity: 10,
    capacityUnit: 'kWh',
    minSoc: 15,
    maxSoc: 95,
    priority: 3,
    setpointUnit: 'percent',
    setpointRefW: 5000,
    rewriteSec: 30,
};

describe('config', () => {
    it('migrates the lists of 0.4.x, Zendure first, names unchanged', () => {
        const list = migrateBatteries(
            [zendure],
            [
                generic,
                { ...generic, name: 'Victron', preset: 'victron-gx', presetDevice: 'victron-gx.0.devices.vebus.123' },
            ],
        );
        expect(list.map(b => [b.name, b.type, b.enabled])).to.deep.equal([
            ['Garage', 'zendure', true],
            ['Keller', 'custom', false],
            ['Victron', 'victron-gx', false],
        ]);
        expect(list[0]).to.include({
            device: zendure.device,
            ip: '192.168.1.50',
            capacity: '8,04',
            maxDischargeW: 1200,
            priority: 2,
        });
        expect(list[1]).to.include({
            chargeId: 'x.0.charge',
            powerInvert: true,
            minSoc: 15,
            setpointRefW: 5000,
            priority: 3,
            device: '',
        });
        expect(list[2].device).to.equal('victron-gx.0.devices.vebus.123');
        expect(list[1]).to.not.have.property('preset');
    });

    it('migrates empty or missing lists to an empty list', () => {
        expect(migrateBatteries(undefined, undefined)).to.deep.equal([]);
        expect(migrateBatteries([], [])).to.deep.equal([]);
    });

    it('gives the drivers back what the old lists contained', () => {
        const { zendure: z, generic: g } = splitBatteries(
            migrateBatteries(
                [zendure],
                [
                    generic,
                    { ...generic, name: 'F', preset: 'fronius-modbus', presetDevice: 'modbus.1.holdingRegisters' },
                ],
            ),
        );
        expect(z).to.deep.equal([{ ...zendure, priority: 2 }]);
        expect(g[0]).to.deep.equal({ ...generic, preset: '', presetDevice: '', advanced: false, safeSwitch: false });
        expect(g[1]).to.include({ preset: 'fronius-modbus', presetDevice: 'modbus.1.holdingRegisters' });
    });

    it('reads batteries that regulate themselves with defaults', () => {
        const b = migrateBatteries([zendure], [])[0];
        const { zendure: z, observed: o } = splitBatteries([
            {
                ...b,
                type: 'observe',
                name: 'BYD',
                socId: ' modbus.0.soc ',
                powerId: 'modbus.0.p',
                chargeFromSoc: '' as unknown as number,
            },
        ]);
        expect(z).to.deep.equal([]);
        expect(o).to.deep.equal([
            {
                enabled: true,
                name: 'BYD',
                socId: 'modbus.0.soc',
                powerMode: 'signed',
                powerId: 'modbus.0.p',
                powerInvert: false,
                powerChargeId: '',
                powerDischargeId: '',
                chargeFromSoc: 95,
                dischargeAtSoc: 10,
                hysteresis: 3,
                staleSec: 0,
                connectionId: '',
            },
        ]);
    });

    it('ignores the fields of other types', () => {
        const b = migrateBatteries([zendure], [])[0];
        const { generic: g } = splitBatteries([{ ...b, type: 'custom', socId: 's' }]);
        expect(g[0]).to.include({ preset: '', presetDevice: '', socId: 's' });
        expect(g[0]).to.not.have.property('ip');
        const { zendure: z } = splitBatteries([{ ...b, socId: 's', device: ' mqtt.0.Zendure.X ' }]);
        expect(z[0]).to.not.have.property('socId');
        expect(z[0]?.device).to.equal('mqtt.0.Zendure.X');
    });

    it('treats unknown types as own data points', () => {
        expect(asBatteryType('zendure')).to.equal('zendure');
        expect(asBatteryType('victron-gx')).to.equal('victron-gx');
        expect(asBatteryType('foo')).to.equal('custom');
        expect(asBatteryType(undefined)).to.equal('custom');
    });

    it('keeps the objects of a switched-off battery, removes only deleted ones', () => {
        const list = migrateBatteries([zendure], [generic, { ...generic, name: 'Dach', enabled: true }]);
        expect(disabledBatteryNames(list)).to.deep.equal(['Keller']);
        const active = splitBatteries(list)
            .generic.filter(b => b.enabled)
            .map(b => b.name);
        expect(
            unusedDevices(['Garage', 'Keller', 'Dach', 'Alt'], ['Garage', ...active, ...disabledBatteryNames(list)]),
        ).to.deep.equal(['Alt']);
    });
});

describe('measured power', () => {
    const read = (vals: Record<string, number>) => (id: string) => vals[id] ?? NaN;

    it('reads one signed state, inverted if set', () => {
        const c = { powerId: 'p', powerInvert: false };
        expect(measuredPowerIds(c)).to.deep.equal(['p']);
        expect(measuredPowerW(c, read({ p: -300 }))).to.equal(-300);
        expect(measuredPowerW({ ...c, powerInvert: true }, read({ p: -300 }))).to.equal(300);
    });

    it('computes charge minus discharge from two states, whatever their sign', () => {
        const c = {
            powerId: '',
            powerInvert: false,
            powerMode: 'split' as const,
            powerChargeId: 'c',
            powerDischargeId: 'd',
        };
        expect(measuredPowerIds(c)).to.deep.equal(['c', 'd']);
        expect(measuredPowerW(c, read({ c: 0, d: 450 }))).to.equal(-450);
        expect(measuredPowerW(c, read({ c: 0, d: -450 }))).to.equal(-450);
        expect(measuredPowerW(c, read({ c: 200, d: 0 }))).to.equal(200);
    });

    it('is not configured without states', () => {
        expect(measuredPowerIds({ powerId: '', powerInvert: false })).to.deep.equal([]);
        const half = { powerId: 'p', powerInvert: false, powerMode: 'split' as const, powerChargeId: 'c' };
        expect(measuredPowerIds(half)).to.deep.equal([]);
        expect(measuredPowerW(half, read({ c: 1 }))).to.be.NaN;
    });

    it('takes two measured states only for own data points', () => {
        const b = migrateBatteries([zendure], [])[0];
        const split = { powerMode: 'split' as const, powerChargeId: ' c ', powerDischargeId: 'd' };
        const { generic: own } = splitBatteries([{ ...b, ...split, type: 'custom' }]);
        expect(own[0]).to.include({ powerMode: 'split', powerChargeId: 'c', powerDischargeId: 'd' });
        const { generic: preset } = splitBatteries([{ ...b, ...split, type: 'victron-gx' }]);
        expect(preset[0]).to.not.have.property('powerMode');
    });
});
