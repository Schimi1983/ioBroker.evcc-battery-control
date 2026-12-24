import assert from 'node:assert/strict';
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
        assert.deepEqual(
            list.map(b => [b.name, b.type, b.enabled]),
            [
                ['Garage', 'zendure', true],
                ['Keller', 'custom', false],
                ['Victron', 'victron-gx', false],
            ],
        );
        assert.partialDeepStrictEqual(list[0], {
            device: zendure.device,
            ip: '192.168.1.50',
            capacity: '8,04',
            maxDischargeW: 1200,
            priority: 2,
        });
        assert.partialDeepStrictEqual(list[1], {
            chargeId: 'x.0.charge',
            powerInvert: true,
            minSoc: 15,
            setpointRefW: 5000,
            priority: 3,
            device: '',
        });
        assert.equal(list[2].device, 'victron-gx.0.devices.vebus.123');
        assert.ok(!('preset' in list[1]));
    });

    it('migrates empty or missing lists to an empty list', () => {
        assert.deepEqual(migrateBatteries(undefined, undefined), []);
        assert.deepEqual(migrateBatteries([], []), []);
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
        assert.deepEqual(z, [{ ...zendure, priority: 2 }]);
        assert.deepEqual(g[0], { ...generic, preset: '', presetDevice: '', advanced: false, safeSwitch: false });
        assert.partialDeepStrictEqual(g[1], { preset: 'fronius-modbus', presetDevice: 'modbus.1.holdingRegisters' });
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
        assert.deepEqual(z, []);
        assert.deepEqual(o, [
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
        assert.partialDeepStrictEqual(g[0], { preset: '', presetDevice: '', socId: 's' });
        assert.ok(!('ip' in g[0]));
        const { zendure: z } = splitBatteries([{ ...b, socId: 's', device: ' mqtt.0.Zendure.X ' }]);
        assert.ok(!('socId' in z[0]));
        assert.equal(z[0]?.device, 'mqtt.0.Zendure.X');
    });

    it('treats unknown types as own data points', () => {
        assert.equal(asBatteryType('zendure'), 'zendure');
        assert.equal(asBatteryType('victron-gx'), 'victron-gx');
        assert.equal(asBatteryType('foo'), 'custom');
        assert.equal(asBatteryType(undefined), 'custom');
    });

    it('keeps the objects of a switched-off battery, removes only deleted ones', () => {
        const list = migrateBatteries([zendure], [generic, { ...generic, name: 'Dach', enabled: true }]);
        assert.deepEqual(disabledBatteryNames(list), ['Keller']);
        const active = splitBatteries(list)
            .generic.filter(b => b.enabled)
            .map(b => b.name);
        assert.deepEqual(
            unusedDevices(['Garage', 'Keller', 'Dach', 'Alt'], ['Garage', ...active, ...disabledBatteryNames(list)]),
            ['Alt'],
        );
    });
});

describe('measured power', () => {
    const read = (vals: Record<string, number>) => (id: string) => vals[id] ?? NaN;

    it('reads one signed state, inverted if set', () => {
        const c = { powerId: 'p', powerInvert: false };
        assert.deepEqual(measuredPowerIds(c), ['p']);
        assert.equal(measuredPowerW(c, read({ p: -300 })), -300);
        assert.equal(measuredPowerW({ ...c, powerInvert: true }, read({ p: -300 })), 300);
    });

    it('computes charge minus discharge from two states, whatever their sign', () => {
        const c = {
            powerId: '',
            powerInvert: false,
            powerMode: 'split' as const,
            powerChargeId: 'c',
            powerDischargeId: 'd',
        };
        assert.deepEqual(measuredPowerIds(c), ['c', 'd']);
        assert.equal(measuredPowerW(c, read({ c: 0, d: 450 })), -450);
        assert.equal(measuredPowerW(c, read({ c: 0, d: -450 })), -450);
        assert.equal(measuredPowerW(c, read({ c: 200, d: 0 })), 200);
    });

    it('is not configured without states', () => {
        assert.deepEqual(measuredPowerIds({ powerId: '', powerInvert: false }), []);
        const half = { powerId: 'p', powerInvert: false, powerMode: 'split' as const, powerChargeId: 'c' };
        assert.deepEqual(measuredPowerIds(half), []);
        assert.equal(measuredPowerW(half, read({ c: 1 })), NaN);
    });

    it('takes two measured states only for own data points', () => {
        const b = migrateBatteries([zendure], [])[0];
        const split = { powerMode: 'split' as const, powerChargeId: ' c ', powerDischargeId: 'd' };
        const { generic: own } = splitBatteries([{ ...b, ...split, type: 'custom' }]);
        assert.partialDeepStrictEqual(own[0], { powerMode: 'split', powerChargeId: 'c', powerDischargeId: 'd' });
        const { generic: preset } = splitBatteries([{ ...b, ...split, type: 'victron-gx' }]);
        assert.ok(!('powerMode' in preset[0]));
    });
});
