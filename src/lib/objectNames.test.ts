import { expect } from 'chai';
import { chooseDeviceIdName, deviceIdName, legacyDeviceIdName } from './objectNames';

// Same pattern as ioBroker's FORBIDDEN_CHARS (js-controller 5+).
const FORBIDDEN = /[^._\-/ :!#$%&()+=@^{}|~\p{Ll}\p{Lu}\p{Nd}]+/gu;

describe('objectNames', () => {
    it('keeps simple names', () => {
        expect(deviceIdName('Garage')).to.equal('Garage');
        expect(deviceIdName('Akku-2_oben')).to.equal('Akku-2_oben');
    });

    it('allows only A-Z, a-z, 0-9, _ and -', () => {
        expect(deviceIdName('Küche oben')).to.equal('Kueche_oben');
        expect(deviceIdName('Straße')).to.equal('Strasse');
        expect(deviceIdName('Café')).to.equal('Cafe');
        expect(deviceIdName(' Akku.1 (Keller) ')).to.equal('Akku_1_Keller');
        expect(deviceIdName('a/b*c?d"e[f]')).to.equal('a_b_c_d_e_f');
        expect(deviceIdName('电池')).to.equal('battery');
        expect(deviceIdName('')).to.equal('battery');
    });

    it('rebuilds the id of versions up to 0.5.3', () => {
        expect(legacyDeviceIdName('Küche oben', FORBIDDEN)).to.equal('Küche_oben');
        expect(legacyDeviceIdName('Akku.1', FORBIDDEN)).to.equal('Akku_1');
        expect(legacyDeviceIdName('a*b', FORBIDDEN)).to.equal('a_b');
    });

    it('keeps the old id only for batteries that already exist', () => {
        expect(chooseDeviceIdName('Küche', FORBIDDEN, new Set(), new Set())).to.equal('Kueche');
        expect(chooseDeviceIdName('Küche', FORBIDDEN, new Set(['Küche']), new Set())).to.equal('Küche');
        expect(chooseDeviceIdName('Garage', FORBIDDEN, new Set(['Garage']), new Set())).to.equal('Garage');
    });

    it('makes names unique, ignoring case', () => {
        const used = new Set<string>();
        expect(chooseDeviceIdName('Garage', FORBIDDEN, new Set(), used)).to.equal('Garage');
        expect(chooseDeviceIdName('garage', FORBIDDEN, new Set(), used)).to.equal('garage_2');
        expect(chooseDeviceIdName('Garage', FORBIDDEN, new Set(), used)).to.equal('Garage_3');
    });
});
