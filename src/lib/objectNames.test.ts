import assert from 'node:assert/strict';
import { chooseDeviceIdName, deviceIdName, legacyDeviceIdName } from './objectNames';

// Same pattern as ioBroker's FORBIDDEN_CHARS (js-controller 5+).
const FORBIDDEN = /[^._\-/ :!#$%&()+=@^{}|~\p{Ll}\p{Lu}\p{Nd}]+/gu;

describe('objectNames', () => {
    it('keeps simple names', () => {
        assert.equal(deviceIdName('Garage'), 'Garage');
        assert.equal(deviceIdName('Akku-2_oben'), 'Akku-2_oben');
    });

    it('allows only A-Z, a-z, 0-9, _ and -', () => {
        assert.equal(deviceIdName('Küche oben'), 'Kueche_oben');
        assert.equal(deviceIdName('Straße'), 'Strasse');
        assert.equal(deviceIdName('Café'), 'Cafe');
        assert.equal(deviceIdName(' Akku.1 (Keller) '), 'Akku_1_Keller');
        assert.equal(deviceIdName('a/b*c?d"e[f]'), 'a_b_c_d_e_f');
        assert.equal(deviceIdName('电池'), 'battery');
        assert.equal(deviceIdName(''), 'battery');
    });

    it('rebuilds the id of versions up to 0.5.3', () => {
        assert.equal(legacyDeviceIdName('Küche oben', FORBIDDEN), 'Küche_oben');
        assert.equal(legacyDeviceIdName('Akku.1', FORBIDDEN), 'Akku_1');
        assert.equal(legacyDeviceIdName('a*b', FORBIDDEN), 'a_b');
    });

    it('keeps the old id only for batteries that already exist', () => {
        assert.equal(chooseDeviceIdName('Küche', FORBIDDEN, new Set(), new Set()), 'Kueche');
        assert.equal(chooseDeviceIdName('Küche', FORBIDDEN, new Set(['Küche']), new Set()), 'Küche');
        assert.equal(chooseDeviceIdName('Garage', FORBIDDEN, new Set(['Garage']), new Set()), 'Garage');
    });

    it('makes names unique, ignoring case', () => {
        const used = new Set<string>();
        assert.equal(chooseDeviceIdName('Garage', FORBIDDEN, new Set(), used), 'Garage');
        assert.equal(chooseDeviceIdName('garage', FORBIDDEN, new Set(), used), 'garage_2');
        assert.equal(chooseDeviceIdName('Garage', FORBIDDEN, new Set(), used), 'Garage_3');
    });
});
