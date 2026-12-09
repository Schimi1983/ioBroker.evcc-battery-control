/**
 * Object ids of the batteries (devices.<name>) are built from the name the user typed in the settings.
 */

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss' };

/**
 * Id part from a configured name, limited to A-Z, a-z, 0-9, _ and - so that it stays valid
 * even if ioBroker forbids more characters in the future. "Küche oben" becomes "Kueche_oben".
 *
 * @param raw configured name
 */
export function deviceIdName(raw: string): string {
    return (
        String(raw ?? '')
            .trim()
            .replace(/[äöüÄÖÜß]/g, c => UMLAUTS[c])
            .normalize('NFKD')
            .replace(/[̀-ͯ]/g, '')
            .replace(/[^A-Za-z0-9_-]+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_+|_+$/g, '') || 'battery'
    );
}

/**
 * Id part as built up to 0.5.3 (ioBroker's FORBIDDEN_CHARS, spaces and dots replaced).
 * Only used so that batteries created by older versions keep their object ids.
 *
 * @param raw configured name
 * @param forbidden the adapter's FORBIDDEN_CHARS
 */
export function legacyDeviceIdName(raw: string, forbidden: RegExp): string {
    return (
        String(raw ?? '')
            .trim()
            .replace(forbidden, '_')
            .replace(/[\s.]+/g, '_') || 'battery'
    );
}

/**
 * Chooses the id part of a battery: the new, strict form - unless a battery with the old form already
 * exists. A new id would break scripts, visualisations and history of existing installations.
 *
 * @param raw configured name
 * @param forbidden the adapter's FORBIDDEN_CHARS
 * @param keep id parts of the batteries that already exist in the object tree
 * @param used id parts already given (lower case); the chosen one is added
 */
export function chooseDeviceIdName(raw: string, forbidden: RegExp, keep: Set<string>, used: Set<string>): string {
    const legacy = legacyDeviceIdName(raw, forbidden);
    const base = keep.has(legacy) ? legacy : deviceIdName(raw);
    // Ids that differ only in case would collide on some systems.
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) {
        name = `${base}_${n}`;
    }
    used.add(name.toLowerCase());
    return name;
}
