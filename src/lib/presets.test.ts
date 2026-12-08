import { expect } from 'chai';
import { presetChoices, resolvePreset, type Values } from './presets';

const st = (val: unknown): ioBroker.State => ({ val, ts: 1, lc: 1, ack: true, from: 't', q: 0 }) as ioBroker.State;

describe('presets', () => {
    it('lists the devices of each adapter', () => {
        expect(
            presetChoices('zendure-solarflow', {
                'zendure-solarflow.0.PK.DK.control.setDeviceAutomationInOutLimit': null,
            }),
        ).to.deep.equal([{ label: 'zendure-solarflow.0.PK.DK', value: 'zendure-solarflow.0.PK.DK' }]);
        expect(
            presetChoices('fronius-modbus', {
                'modbus.1.holdingRegisters.40356_InWRte': null,
                'modbus.1.holdingRegisters.40355_OutWRte': null,
            }),
        ).to.deep.equal([{ label: 'modbus.1.holdingRegisters (Fronius GEN24)', value: 'modbus.1.holdingRegisters' }]);
    });

    it('fills zendure-solarflow: inverted setpoint, SoC and pack power', () => {
        const base = 'zendure-solarflow.0.PK.DK';
        const r = resolvePreset('zendure-solarflow', base, {
            [`${base}.control.setDeviceAutomationInOutLimit`]: null,
            [`${base}.electricLevel`]: st(50),
            [`${base}.packPower`]: st(0),
        });
        expect(r.settings).to.include({
            setpointMode: 'signed',
            setpointInvert: true,
            socId: `${base}.electricLevel`,
            powerId: `${base}.packPower`,
        });
        expect(r.warnings[0]).to.include('automation');
    });

    it('fills victron-gx and warns if EssMode is not 3', () => {
        const v: Values = {
            'victron-gx.0.devices.vebus.276.Hub4.L1.AcPowerSetpoint': st(0),
            'victron-gx.0.devices.system.0.Dc.Battery.Soc': st(70),
            'victron-gx.0.devices.system.0.Dc.Battery.Power': st(-200),
            'victron-gx.0.devices.system.0.EssMode': st(1),
        };
        const r = resolvePreset('victron-gx', 'victron-gx.0.devices.vebus.276', v);
        expect(r.settings).to.include({
            socId: 'victron-gx.0.devices.system.0.Dc.Battery.Soc',
            powerId: 'victron-gx.0.devices.system.0.Dc.Battery.Power',
            setpointInvert: false,
        });
        expect(r.warnings[0]).to.include('EssMode');
    });

    it('fills the Fronius GEN24 from the modbus registers, whatever the address prefix', () => {
        const f = 'modbus.1.holdingRegisters';
        const v: Values = {
            [`${f}.40356_InWRte`]: st(100),
            [`${f}.40355_OutWRte`]: st(100),
            [`${f}.40351_ChaState`]: st(55),
            [`${f}.40345_WChaMax`]: st(10240),
            [`${f}.40348_StorCtl_Mod`]: st(3),
        };
        const r = resolvePreset('fronius-modbus', f, v);
        expect(r.settings).to.include({
            setpointMode: 'split',
            chargeId: `${f}.40356_InWRte`,
            dischargeId: `${f}.40355_OutWRte`,
            socId: `${f}.40351_ChaState`,
            setpointUnit: 'percent',
            setpointRefW: 10240,
            rewriteSec: 30,
        });
        expect(r.warnings).to.deep.equal([]);
    });

    it('reports missing Fronius registers by name', () => {
        const r = resolvePreset('fronius-modbus', 'modbus.0.holdingRegisters', {
            'modbus.0.holdingRegisters.40356_InWRte': st(0),
        });
        expect(r.error).to.include('OutWRte');
        expect(r.error).to.include('WChaMax');
    });

    it('warns when the Fronius revert timeout is 0', () => {
        const r = resolvePreset('fronius-modbus', 'modbus.1.holdingRegisters', {
            'modbus.1.holdingRegisters.40356_InWRte': st(0),
            'modbus.1.holdingRegisters.40355_OutWRte': st(0),
            'modbus.1.holdingRegisters.40362_ChaState': st(50),
            'modbus.1.holdingRegisters.40349_WChaMax': st(5000),
            'modbus.1.holdingRegisters.40358_InOutWRte_RvrtTms': st(0),
        } as Values);
        expect(r.settings).to.not.equal(undefined);
        expect(r.warnings.join()).to.match(/InOutWRte_RvrtTms is 0/);
    });
});
