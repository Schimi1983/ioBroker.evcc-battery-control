/** Unit of the capacity in the settings. */
export type CapacityUnit = 'kWh' | 'Wh';

/**
 * Reads the capacity entered in the settings. Comma and point are both accepted as decimal separator ("8,04" and
 * "8.04"), since both are common depending on the country. Thousands separators are not supported: "8.038 Wh"
 * becomes 8.038 Wh - the plausibility check then points to the unit.
 *
 * @param value entered value (number or text)
 * @param unit unit selected next to it; anything else than "Wh" counts as kWh
 * @returns capacity [Wh], NaN if empty or not a number
 */
export function parseCapacityWh(value: unknown, unit: unknown): number {
    let n: number;
    if (typeof value === 'number') {
        n = value;
    } else if (typeof value === 'string' && value.trim() !== '') {
        n = Number(value.trim().replace(/\s/g, '').replace(',', '.'));
    } else {
        return NaN;
    }
    if (!Number.isFinite(n) || n <= 0) {
        return NaN;
    }
    // Whole watt-hours are enough and avoid float noise (8.04 kWh would be 8039.999... Wh).
    return unit === 'Wh' ? n : Math.round(n * 1000);
}

/**
 * @param wh capacity [Wh]
 * @returns why the value looks wrong, "" if plausible
 */
export function capacityProblem(wh: number): string {
    if (!Number.isFinite(wh)) {
        return 'no capacity entered';
    }
    if (wh < 100) {
        return `${wh} Wh is very small - is the unit right (kWh / Wh)?`;
    }
    if (wh > 100000) {
        return `${Math.round(wh / 1000)} kWh is very large - is the unit right (kWh / Wh)?`;
    }
    return '';
}
