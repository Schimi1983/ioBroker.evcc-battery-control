import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    type Addresses,
    asPreset,
    hasModbusFormula,
    modbusFormulaRegisters,
    PRESET_DEFINITIONS,
    type PresetId,
    PRESETS,
    presetChoices,
    presetExtraPatterns,
    presetNeedsAddresses,
    presetPattern,
    resolvePreset,
    type Values,
} from './presets';

const st = (val: unknown): ioBroker.State => ({ val, ts: 1, lc: 1, ack: true, from: 't', q: 0 }) as ioBroker.State;

describe('presets', () => {
    it('lists the devices of each adapter', () => {
        assert.deepEqual(
            presetChoices('zendure-solarflow', {
                'zendure-solarflow.0.PK.DK.control.setDeviceAutomationInOutLimit': null,
            }),
            [{ label: 'zendure-solarflow.0.PK.DK', value: 'zendure-solarflow.0.PK.DK' }],
        );
        assert.deepEqual(
            presetChoices('fronius-modbus', {
                'modbus.1.holdingRegisters.40356_InWRte': null,
                'modbus.1.holdingRegisters.40355_OutWRte': null,
            }),
            [{ label: 'modbus.1.holdingRegisters (Fronius GEN24)', value: 'modbus.1.holdingRegisters' }],
        );
    });

    it('fills zendure-solarflow: inverted setpoint, SoC and pack power', () => {
        const base = 'zendure-solarflow.0.PK.DK';
        const r = resolvePreset('zendure-solarflow', base, {
            [`${base}.control.setDeviceAutomationInOutLimit`]: null,
            [`${base}.electricLevel`]: st(50),
            [`${base}.packPower`]: st(0),
        });
        assert.partialDeepStrictEqual(r.settings, {
            setpointMode: 'signed',
            setpointInvert: true,
            socId: `${base}.electricLevel`,
            powerId: `${base}.packPower`,
        });
        assert.ok(r.warnings[0].includes('automation'));
    });

    it('fills victron-gx and warns if EssMode is not 3', () => {
        const v: Values = {
            'victron-gx.0.devices.vebus.276.Hub4.L1.AcPowerSetpoint': st(0),
            'victron-gx.0.devices.system.0.Dc.Battery.Soc': st(70),
            'victron-gx.0.devices.system.0.Dc.Battery.Power': st(-200),
            'victron-gx.0.devices.system.0.EssMode': st(1),
        };
        const r = resolvePreset('victron-gx', 'victron-gx.0.devices.vebus.276', v);
        assert.partialDeepStrictEqual(r.settings, {
            socId: 'victron-gx.0.devices.system.0.Dc.Battery.Soc',
            powerId: 'victron-gx.0.devices.system.0.Dc.Battery.Power',
            setpointInvert: false,
        });
        assert.ok(r.warnings[0].includes('EssMode'));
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
        assert.partialDeepStrictEqual(r.settings, {
            setpointMode: 'split',
            chargeId: `${f}.40356_InWRte`,
            dischargeId: `${f}.40355_OutWRte`,
            socId: `${f}.40351_ChaState`,
            setpointUnit: 'percent',
            setpointRefW: 10240,
            rewriteSec: 30,
        });
        assert.deepEqual(r.warnings, []);
    });

    it('reads the SunSpec scale factors of a Fronius GEN24 unless the modbus adapter already scales', () => {
        const f = 'modbus.0.holdingRegisters';
        // Values as exported from a GEN24 with BYD (modbus factor 1 everywhere).
        const v: Values = {
            [`${f}.40356_InWRte`]: st(10000),
            [`${f}.40355_OutWRte`]: st(10000),
            [`${f}.40351_ChaState`]: st(790),
            [`${f}.40345_WChaMax`]: st(10225),
            [`${f}.40361_WChaMax_SF`]: st(0),
            [`${f}.40365_ChaState_SF`]: st(-2),
            [`${f}.40368_InOutWRte_SF`]: st(-2),
            [`${f}.40348_StorCtl_Mod`]: st(0),
            [`${f}.40358_InOutWRte_RvrtTms`]: st(0),
        };
        const raw = resolvePreset('fronius-modbus', f, v);
        assert.partialDeepStrictEqual(raw.settings, { socScale: 0.01, setpointScale: 0.01, setpointRefW: 10225 });
        assert.match(raw.warnings.join(), /StorCtl_Mod is 0/);
        assert.match(raw.warnings.join(), /RvrtTms is 0/);
        // Factor 0.01 entered in the modbus adapter: values are already scaled.
        const scaled = resolvePreset('fronius-modbus', f, v, {
            [`${f}.40351_ChaState`]: 0.01,
            [`${f}.40356_InWRte`]: 0.01,
        });
        assert.partialDeepStrictEqual(scaled.settings, { socScale: 1, setpointScale: 1 });
        // A formula in the modbus adapter (marked NaN) scales as well - no second scaling (field: 9.2 % -> 0 %).
        const formula = resolvePreset('fronius-modbus', f, v, { [`${f}.40351_ChaState`]: NaN });
        assert.partialDeepStrictEqual(formula.settings, { socScale: 1 });
    });

    it('reports missing Fronius registers by name', () => {
        const r = resolvePreset('fronius-modbus', 'modbus.0.holdingRegisters', {
            'modbus.0.holdingRegisters.40356_InWRte': st(0),
        });
        assert.ok(r.error?.includes('OutWRte'));
        assert.ok(r.error?.includes('WChaMax'));
    });

    it('warns when the Fronius revert timeout is 0', () => {
        const r = resolvePreset('fronius-modbus', 'modbus.1.holdingRegisters', {
            'modbus.1.holdingRegisters.40356_InWRte': st(0),
            'modbus.1.holdingRegisters.40355_OutWRte': st(0),
            'modbus.1.holdingRegisters.40362_ChaState': st(50),
            'modbus.1.holdingRegisters.40349_WChaMax': st(5000),
            'modbus.1.holdingRegisters.40358_InOutWRte_RvrtTms': st(0),
        });
        assert.notEqual(r.settings, undefined);
        assert.match(r.warnings.join(), /InOutWRte_RvrtTms is 0/);
    });
});

describe('modbus formulas', () => {
    // Instance settings of a Fronius GEN24 with BYD (issue #2): the formula lives only here, keyed by "_address".
    const native = {
        holdingRegs: [
            {
                _address: 40351,
                name: 'ChaState',
                type: 'uint16be',
                factor: '1',
                formula: "x * Math.pow(10, sf['40365'])",
                deviceId: 1,
            },
            { _address: 40365, name: 'ChaState_SF', type: 'int16be', factor: '1', formula: '', deviceId: 1 },
        ],
    };
    const regs = modbusFormulaRegisters(native);

    it('finds the register with a formula by its address', () => {
        assert.equal(regs.length, 1);
        const obj = { regType: 'holdingRegs', address: 40351, deviceId: 1 };
        assert.equal(hasModbusFormula('modbus.0.holdingRegisters.40351_ChaState', obj, regs), true);
        const sf = { regType: 'holdingRegs', address: 40365, deviceId: 1 };
        assert.equal(hasModbusFormula('modbus.0.holdingRegisters.40365_ChaState_SF', sf, regs), false);
    });

    it('finds it by name when aliases shift the address', () => {
        const obj = { regType: 'holdingRegs', address: 350, deviceId: 1 };
        assert.equal(hasModbusFormula('modbus.0.holdingRegisters.40351_ChaState', obj, regs), true);
    });

    it('ignores other devices and other adapters', () => {
        const obj = { regType: 'holdingRegs', address: 40351, deviceId: 2 };
        assert.equal(hasModbusFormula('modbus.0.holdingRegisters.40351_ChaState', obj, regs), false);
        assert.deepEqual(modbusFormulaRegisters(undefined), []);
    });

    it('lists Marstek devices by the address of the force mode register', () => {
        assert.deepEqual(
            presetChoices('marstek-modbus', {
                'modbus.2.holdingRegisters.42010_My Battery Force Charge/Discharge Mode': null,
                'modbus.2.holdingRegisters.420100_other': null,
            }),
            [{ label: 'modbus.2.holdingRegisters (Marstek Venus)', value: 'modbus.2.holdingRegisters' }],
        );
    });

    it('fills the Marstek Venus gen 3: control, mode, split power, SoC in 0.1 %', () => {
        const f = 'modbus.2.holdingRegisters';
        const v: Values = {
            [`${f}.42000_RS485`]: st(21947),
            [`${f}.42010_Mode`]: st(0),
            [`${f}.42020_Charge`]: st(0),
            [`${f}.42021_Discharge`]: st(0),
            [`${f}.34002_SOC`]: st(563),
            [`${f}.30006_ACPower`]: st(0),
        };
        const r = resolvePreset('marstek-modbus', f, v);
        assert.equal(r.error, undefined);
        assert.deepEqual(r.warnings, []);
        assert.partialDeepStrictEqual(r.settings, {
            setpointMode: 'split',
            chargeId: `${f}.42020_Charge`,
            dischargeId: `${f}.42021_Discharge`,
            socId: `${f}.34002_SOC`,
            socScale: 0.1,
            powerId: `${f}.30006_ACPower`,
            powerInvert: true,
            modeId: `${f}.42010_Mode`,
            modeCharge: 1,
            modeDischarge: 2,
            modeStop: 0,
            enableId: `${f}.42000_RS485`,
            enableOn: 21930,
            enableOff: 21947,
        });
        // A factor entered in the modbus adapter already scales the SoC.
        assert.equal(resolvePreset('marstek-modbus', f, v, { [`${f}.34002_SOC`]: 0.1 }).settings?.socScale, 1);
    });

    it('fills the Marstek Venus gen 2 and warns about an invalid SoC', () => {
        const f = 'modbus.2.holdingRegisters';
        const base: Values = {
            [`${f}.42000_RS485`]: st(0),
            [`${f}.42010_Mode`]: st(0),
            [`${f}.42020_Charge`]: st(0),
            [`${f}.42021_Discharge`]: st(0),
            [`${f}.32102_BatPower`]: st(-100),
        };
        const ok = resolvePreset('marstek-modbus', f, { ...base, [`${f}.32104_SOC`]: st(45) });
        assert.partialDeepStrictEqual(ok.settings, { socScale: 1, powerId: `${f}.32102_BatPower`, powerInvert: false });
        assert.deepEqual(ok.warnings, []);
        const bad = resolvePreset('marstek-modbus', f, { ...base, [`${f}.32104_SOC`]: st(0) });
        assert.ok(bad.warnings[0].includes('34002'));
        assert.ok(resolvePreset('marstek-modbus', f, base).error?.includes('34002 or 32104'));
    });

    it('finds Marstek registers by the object address when the id has none or another form', () => {
        const f = 'modbus.1.holdingRegisters';
        const v: Values = {
            [`${f}._RS485_Control_Mode`]: st(21947),
            [`${f}._Force_Mode`]: null,
            [`${f}.42020Set_Charging_Power`]: st(0),
            [`${f}.042021_Set_Discharging_Power`]: st(0),
            [`${f}._SOC`]: st(55),
        };
        const addresses = {
            [`${f}._RS485_Control_Mode`]: 42000,
            [`${f}._Force_Mode`]: 42010,
            [`${f}._SOC`]: 32104,
        };
        assert.deepEqual(presetChoices('marstek-modbus', v, addresses), [{ label: `${f} (Marstek Venus)`, value: f }]);
        const r = resolvePreset('marstek-modbus', f, v, {}, addresses);
        assert.partialDeepStrictEqual(r.settings, {
            enableId: `${f}._RS485_Control_Mode`,
            modeId: `${f}._Force_Mode`,
            chargeId: `${f}.42020Set_Charging_Power`,
            dischargeId: `${f}.042021_Set_Discharging_Power`,
            socId: `${f}._SOC`,
        });
        assert.ok(resolvePreset('marstek-modbus', '0', v).error?.includes('choose the Marstek from the list'));
    });
});

/** Smallest set of states each template resolves with - a new template does not compile without one. */
const MINIMAL: Record<PresetId, { device: string; values: Values; addresses?: Addresses }> = {
    'zendure-solarflow': {
        device: 'zendure-solarflow.0.PK.DK',
        values: { 'zendure-solarflow.0.PK.DK.control.setDeviceAutomationInOutLimit': null },
    },
    'victron-gx': {
        device: 'victron-gx.0.devices.vebus.276',
        values: {
            'victron-gx.0.devices.vebus.276.Hub4.L1.AcPowerSetpoint': st(0),
            'victron-gx.0.devices.system.0.Dc.Battery.Soc': st(70),
        },
    },
    'fronius-modbus': {
        device: 'modbus.1.holdingRegisters',
        values: {
            'modbus.1.holdingRegisters.40356_InWRte': st(100),
            'modbus.1.holdingRegisters.40355_OutWRte': st(100),
            'modbus.1.holdingRegisters.40351_ChaState': st(55),
            'modbus.1.holdingRegisters.40345_WChaMax': st(10240),
        },
    },
    'marstek-modbus': {
        device: 'modbus.2.holdingRegisters',
        values: {
            'modbus.2.holdingRegisters.42000_RS485': st(21947),
            'modbus.2.holdingRegisters.42010_Mode': st(0),
            'modbus.2.holdingRegisters.42020_Charge': st(0),
            'modbus.2.holdingRegisters.42021_Discharge': st(0),
            'modbus.2.holdingRegisters.34002_SOC': st(563),
        },
    },
};

/**
 * @param rel path below the repository root
 * @returns the file as text
 */
function repoFile(rel: string): string {
    return readFileSync(join(__dirname, '..', '..', rel), 'utf8');
}

/**
 * @param node parsed JSON
 * @param out collected objects
 * @returns every object anywhere in node
 */
function allObjects(node: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
    if (Array.isArray(node)) {
        node.forEach(n => allObjects(n, out));
    } else if (node && typeof node === 'object') {
        out.push(node as Record<string, unknown>);
        Object.values(node).forEach(n => allObjects(n, out));
    }
    return out;
}

describe('preset registry', () => {
    it('has unique ids and i18n keys, and the generic functions cover every entry', () => {
        assert.equal(new Set(PRESETS).size, PRESETS.length, 'duplicate preset id');
        assert.equal(new Set(PRESET_DEFINITIONS.map(d => d.i18n)).size, PRESETS.length, 'duplicate i18n key');
        for (const id of PRESETS) {
            assert.equal(asPreset(id), id);
            assert.match(presetPattern(id), /\*/, `${id}: pattern`);
            assert.ok(Array.isArray(presetExtraPatterns(id, MINIMAL[id].device)));
            assert.equal(typeof presetNeedsAddresses(id), 'boolean');
        }
        assert.equal(asPreset('custom'), undefined);
        assert.equal(asPreset('constructor'), undefined);
    });

    it('resolves every entry with a minimal fixture and lists its device', () => {
        for (const id of PRESETS) {
            const { device, values, addresses } = MINIMAL[id];
            const r = resolvePreset(id, device, values, {}, addresses);
            assert.equal(r.error, undefined, `${id}: ${r.error}`);
            const s = r.settings!;
            assert.notEqual(s.socId, '', `${id}: socId`);
            if (s.setpointMode === 'signed') {
                assert.notEqual(s.setpointId, '', `${id}: setpointId`);
            } else {
                assert.notEqual(s.chargeId && s.dischargeId, '', `${id}: chargeId/dischargeId`);
            }
            for (const k of ['setpointInvert', 'powerId', 'powerInvert', 'setpointUnit', 'rewriteSec', 'safeSwitch']) {
                assert.ok(k in s, `${id}: ${k}`);
            }
            assert.ok(
                presetChoices(id, values, addresses)
                    .map(c => c.value)
                    .includes(device),
                `${id}: device list`,
            );
            // A missing setpoint register is an error, never settings without it.
            assert.equal(typeof resolvePreset(id, device, {}, {}, addresses).error, 'string', `${id}: empty`);
        }
    });

    it('has an option, a hint and texts on the settings page for every entry', () => {
        const objs = allObjects(JSON.parse(repoFile('admin/jsonConfig.json')));
        const typeSelect = objs.find(o => o.attr === 'type' && Array.isArray(o.options));
        assert.notEqual(typeSelect, undefined, 'admin/jsonConfig.json: select "type" not found');
        const options = typeSelect!.options as { label?: string; value?: string }[];
        const i18nDir = join(__dirname, '..', '..', 'admin', 'i18n');
        const languages = readdirSync(i18nDir).filter(f => f.endsWith('.json'));
        assert.equal(languages.length, 11, 'admin/i18n: languages');
        const texts = languages.map(f => ({
            f,
            keys: JSON.parse(readFileSync(join(i18nDir, f), 'utf8')) as Record<string, string>,
        }));
        const missing: string[] = [];
        for (const d of PRESET_DEFINITIONS) {
            const opt = `opt_preset${d.i18n}`;
            const text = `text_preset${d.i18n}`;
            if (!options.some(o => o.value === d.id && o.label === opt)) {
                missing.push(`admin/jsonConfig.json: option {label: "${opt}", value: "${d.id}"} of "type"`);
            }
            if (!objs.some(o => o.text === text && o.hidden === `data.type !== '${d.id}'`)) {
                missing.push(`admin/jsonConfig.json: staticText "${text}" hidden "data.type !== '${d.id}'"`);
            }
            for (const { f, keys } of texts) {
                for (const k of [opt, text]) {
                    if (typeof keys[k] !== 'string' || !keys[k].trim()) {
                        missing.push(`admin/i18n/${f}: ${k}`);
                    }
                }
            }
        }
        assert.deepEqual(missing, [], `missing for a template:\n${missing.join('\n')}`);
    });

    it('has a row in the device type table of both READMEs for every entry', () => {
        const missing: string[] = [];
        for (const file of ['README.md', 'doc/de/README.md']) {
            const rows = repoFile(file)
                .split(/\r?\n/)
                .map(l => l.trim())
                .filter(l => l.startsWith('|'));
            for (const d of PRESET_DEFINITIONS) {
                if (!rows.some(r => r.includes(d.name) && r.includes(`**${d.adapter}**`))) {
                    missing.push(`${file}: table row with "${d.name}" and "**${d.adapter}**" (${d.id})`);
                }
            }
        }
        assert.deepEqual(missing, [], `missing for a template:\n${missing.join('\n')}`);
    });
});
