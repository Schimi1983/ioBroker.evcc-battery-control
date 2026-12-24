/**
 * Properties and controls of a Zendure device on an own MQTT broker.
 *
 * The device reports all its values as one JSON ("properties"). They appear unchanged under
 * devices.<name>.properties.<key>, named as the device sends them, so new firmware values show up without an adapter
 * update. Only a few known values get a unit, a role and a conversion.
 *
 * The control set and its value ranges follow maxclaudi's adapter (forum: Zendure zenSDK lokal API). It is the same
 * on all Zendure devices and has hardly changed in two years.
 */

/** Description of a known value. */
export interface PropertyMeta {
    /** ioBroker state type */
    type: 'number' | 'boolean' | 'string';
    /** official ioBroker role */
    role: string;
    unit?: string;
    /** shown value = raw value × factor */
    factor?: number;
    min?: number;
    max?: number;
    states?: Record<string, string>;
}

/** A writable value of the device. */
export interface ControlDef extends PropertyMeta {
    /** property name of the device (also the state name) */
    key: string;
    /** short description, the name of the state */
    desc: ioBroker.Translated;
    /** the control writes this value itself; changing it by hand only works while the control is off */
    locked: boolean;
}

const POWER = { type: 'number', role: 'value.power', unit: 'W' } as const;

/** Known report values; everything else is created as plain value with the raw number. */
export const PROPERTY_META: Record<string, PropertyMeta> = {
    electricLevel: { type: 'number', role: 'value.battery', unit: '%' },
    solarInputPower: POWER,
    packInputPower: POWER,
    outputPackPower: POWER,
    outputHomePower: POWER,
    gridInputPower: POWER,
    inputLimit: POWER,
    outputLimit: POWER,
    chargeMaxLimit: POWER,
    inverseMaxPower: POWER,
    // the device counts in 0.1 % (95 % = 950)
    minSoc: { type: 'number', role: 'value', unit: '%', factor: 0.1 },
    socSet: { type: 'number', role: 'value', unit: '%', factor: 0.1 },
    remainOutTime: { type: 'number', role: 'value', unit: 'min' },
};

/** Added to the name of a value that is locked while the control runs. */
const LOCKED_HINT: ioBroker.Translated = {
    en: ' (only while the control is off)',
    de: ' (nur bei ausgeschalteter Regelung)',
    ru: ' (только при выключенном регулировании)',
    pt: ' (apenas com o controlo desligado)',
    nl: ' (alleen als de regeling uit is)',
    fr: ' (uniquement quand la régulation est arrêtée)',
    it: ' (solo a regolazione disattivata)',
    es: ' (solo con el control desactivado)',
    pl: ' (tylko przy wyłączonej regulacji)',
    uk: ' (лише при вимкненому регулюванні)',
    'zh-cn': '（仅在控制关闭时）',
};

/** Text of acMode. */
const AC_MODES = { 1: 'charge', 2: 'discharge' };

/** Writable values below devices.<name>.control. */
export const CONTROLS: ControlDef[] = [
    {
        key: 'acMode',
        desc: {
            en: 'AC mode: 1 = charge, 2 = discharge to the home grid',
            de: 'AC-Modus: 1 = Laden, 2 = Entladen ins Hausnetz',
            ru: 'Режим AC: 1 = заряд, 2 = разряд в домашнюю сеть',
            pt: 'Modo CA: 1 = carregar, 2 = descarregar para a rede doméstica',
            nl: 'AC-modus: 1 = laden, 2 = ontladen naar het huisnet',
            fr: 'Mode CA : 1 = charge, 2 = décharge vers le réseau domestique',
            it: 'Modalità CA: 1 = carica, 2 = scarica verso la rete domestica',
            es: 'Modo CA: 1 = cargar, 2 = descargar a la red doméstica',
            pl: 'Tryb AC: 1 = ładowanie, 2 = rozładowanie do sieci domowej',
            uk: 'Режим AC: 1 = заряд, 2 = розряд у домашню мережу',
            'zh-cn': '交流模式：1 = 充电，2 = 向家庭电网放电',
        },
        type: 'number',
        role: 'level',
        states: AC_MODES,
        min: 1,
        max: 2,
        locked: true,
    },
    {
        key: 'inputLimit',
        desc: {
            en: 'Charge power',
            de: 'Ladeleistung',
            ru: 'Мощность заряда',
            pt: 'Potência de carga',
            nl: 'Laadvermogen',
            fr: 'Puissance de charge',
            it: 'Potenza di carica',
            es: 'Potencia de carga',
            pl: 'Moc ładowania',
            uk: 'Потужність заряду',
            'zh-cn': '充电功率',
        },
        type: 'number',
        role: 'level',
        unit: 'W',
        min: 0,
        locked: true,
    },
    {
        key: 'outputLimit',
        desc: {
            en: 'Discharge power to the home grid',
            de: 'Entladeleistung ins Hausnetz',
            ru: 'Мощность разряда в домашнюю сеть',
            pt: 'Potência de descarga para a rede doméstica',
            nl: 'Ontlaadvermogen naar het huisnet',
            fr: 'Puissance de décharge vers le réseau domestique',
            it: 'Potenza di scarica verso la rete domestica',
            es: 'Potencia de descarga a la red doméstica',
            pl: 'Moc rozładowania do sieci domowej',
            uk: 'Потужність розряду в домашню мережу',
            'zh-cn': '向家庭电网放电的功率',
        },
        type: 'number',
        role: 'level',
        unit: 'W',
        min: 0,
        locked: true,
    },
    {
        key: 'setAutoInputOutputLimit',
        desc: {
            en: 'Power: negative = charge, positive = discharge (sets acMode and the limit)',
            de: 'Leistung: negativ = Laden, positiv = Entladen (setzt acMode und die Grenze)',
            ru: 'Мощность: отрицательная = заряд, положительная = разряд (задаёт acMode и предел)',
            pt: 'Potência: negativa = carregar, positiva = descarregar (define acMode e o limite)',
            nl: 'Vermogen: negatief = laden, positief = ontladen (stelt acMode en de limiet in)',
            fr: 'Puissance : négative = charge, positive = décharge (règle acMode et la limite)',
            it: 'Potenza: negativa = carica, positiva = scarica (imposta acMode e il limite)',
            es: 'Potencia: negativa = cargar, positiva = descargar (ajusta acMode y el límite)',
            pl: 'Moc: ujemna = ładowanie, dodatnia = rozładowanie (ustawia acMode i limit)',
            uk: "Потужність: від'ємна = заряд, додатна = розряд (задає acMode і межу)",
            'zh-cn': '功率：负值 = 充电，正值 = 放电（设置 acMode 和限值）',
        },
        type: 'number',
        role: 'level',
        unit: 'W',
        locked: true,
    },
    {
        key: 'chargeMaxLimit',
        desc: {
            en: 'Maximum charge power',
            de: 'Höchste Ladeleistung',
            ru: 'Максимальная мощность заряда',
            pt: 'Potência máxima de carga',
            nl: 'Maximaal laadvermogen',
            fr: 'Puissance de charge maximale',
            it: 'Potenza massima di carica',
            es: 'Potencia máxima de carga',
            pl: 'Maksymalna moc ładowania',
            uk: 'Максимальна потужність заряду',
            'zh-cn': '最大充电功率',
        },
        type: 'number',
        role: 'level',
        unit: 'W',
        min: 0,
        locked: false,
    },
    {
        key: 'inverseMaxPower',
        desc: {
            en: 'Maximum output power of the inverter',
            de: 'Höchste Ausgangsleistung des Wechselrichters',
            ru: 'Максимальная выходная мощность инвертора',
            pt: 'Potência máxima de saída do inversor',
            nl: 'Maximaal uitgangsvermogen van de omvormer',
            fr: "Puissance de sortie maximale de l'onduleur",
            it: "Potenza massima di uscita dell'inverter",
            es: 'Potencia máxima de salida del inversor',
            pl: 'Maksymalna moc wyjściowa falownika',
            uk: 'Максимальна вихідна потужність інвертора',
            'zh-cn': '逆变器最大输出功率',
        },
        type: 'number',
        role: 'level',
        unit: 'W',
        min: 200,
        locked: false,
    },
    {
        key: 'minSoc',
        desc: {
            en: 'Discharge limit',
            de: 'Entladegrenze',
            ru: 'Предел разряда',
            pt: 'Limite de descarga',
            nl: 'Ontlaadgrens',
            fr: 'Limite de décharge',
            it: 'Limite di scarica',
            es: 'Límite de descarga',
            pl: 'Granica rozładowania',
            uk: 'Межа розряду',
            'zh-cn': '放电下限',
        },
        type: 'number',
        role: 'level.battery.min',
        unit: '%',
        factor: 0.1,
        min: 5,
        max: 95,
        locked: false,
    },
    {
        key: 'socSet',
        desc: {
            en: 'Charge limit',
            de: 'Ladegrenze',
            ru: 'Предел заряда',
            pt: 'Limite de carga',
            nl: 'Laadgrens',
            fr: 'Limite de charge',
            it: 'Limite di carica',
            es: 'Límite de carga',
            pl: 'Granica ładowania',
            uk: 'Межа заряду',
            'zh-cn': '充电上限',
        },
        type: 'number',
        role: 'level.battery.max',
        unit: '%',
        factor: 0.1,
        min: 6,
        max: 100,
        locked: false,
    },
    {
        key: 'gridReverse',
        desc: {
            en: 'Reverse flow: 0 = disabled, 1 = allowed, 2 = forbidden',
            de: 'Rückspeisung: 0 = deaktiviert, 1 = erlaubt, 2 = verboten',
            ru: 'Обратная подача в сеть: 0 = отключена, 1 = разрешена, 2 = запрещена',
            pt: 'Injeção na rede: 0 = desativada, 1 = permitida, 2 = proibida',
            nl: 'Teruglevering: 0 = uitgeschakeld, 1 = toegestaan, 2 = verboden',
            fr: 'Réinjection : 0 = désactivée, 1 = autorisée, 2 = interdite',
            it: 'Immissione in rete: 0 = disattivata, 1 = consentita, 2 = vietata',
            es: 'Inyección a la red: 0 = desactivada, 1 = permitida, 2 = prohibida',
            pl: 'Oddawanie do sieci: 0 = wyłączone, 1 = dozwolone, 2 = zabronione',
            uk: 'Віддача в мережу: 0 = вимкнена, 1 = дозволена, 2 = заборонена',
            'zh-cn': '反向馈电：0 = 停用，1 = 允许，2 = 禁止',
        },
        type: 'number',
        role: 'level',
        states: { 0: 'disabled', 1: 'allowed', 2: 'forbidden' },
        min: 0,
        max: 2,
        locked: false,
    },
    {
        key: 'gridOffMode',
        desc: {
            en: 'Off-grid mode: 0 = normal, 1 = economic, 2 = off',
            de: 'Inselbetrieb: 0 = normal, 1 = sparsam, 2 = aus',
            ru: 'Автономный режим: 0 = обычный, 1 = экономичный, 2 = выключен',
            pt: 'Modo fora da rede: 0 = normal, 1 = económico, 2 = desligado',
            nl: 'Eilandbedrijf: 0 = normaal, 1 = zuinig, 2 = uit',
            fr: 'Mode hors réseau : 0 = normal, 1 = économique, 2 = arrêt',
            it: 'Modalità fuori rete: 0 = normale, 1 = economica, 2 = spenta',
            es: 'Modo aislado de la red: 0 = normal, 1 = económico, 2 = apagado',
            pl: 'Tryb wyspowy: 0 = normalny, 1 = oszczędny, 2 = wyłączony',
            uk: 'Автономний режим: 0 = звичайний, 1 = економний, 2 = вимкнений',
            'zh-cn': '离网模式：0 = 正常，1 = 节能，2 = 关闭',
        },
        type: 'number',
        role: 'level',
        states: { 0: 'normal', 1: 'economic', 2: 'off' },
        min: 0,
        max: 2,
        locked: false,
    },
    {
        key: 'batCalTime',
        desc: {
            en: 'Start of the battery calibration in minutes after midnight (0-1439)',
            de: 'Beginn der Akkukalibrierung in Minuten nach Mitternacht (0-1439)',
            ru: 'Начало калибровки аккумулятора в минутах после полуночи (0-1439)',
            pt: 'Início da calibração da bateria em minutos após a meia-noite (0-1439)',
            nl: 'Begin van de batterijkalibratie in minuten na middernacht (0-1439)',
            fr: 'Début du calibrage de la batterie en minutes après minuit (0-1439)',
            it: 'Inizio della calibrazione della batteria in minuti dopo la mezzanotte (0-1439)',
            es: 'Inicio de la calibración de la batería en minutos después de medianoche (0-1439)',
            pl: 'Początek kalibracji akumulatora w minutach po północy (0-1439)',
            uk: 'Початок калібрування акумулятора у хвилинах після півночі (0-1439)',
            'zh-cn': '电池校准开始时间，午夜后的分钟数（0-1439）',
        },
        type: 'number',
        role: 'level',
        unit: 'min',
        min: 0,
        max: 1439,
        locked: false,
    },
    {
        key: 'lampSwitch',
        desc: {
            en: 'Lamp',
            de: 'Lampe',
            ru: 'Лампа',
            pt: 'Lâmpada',
            nl: 'Lamp',
            fr: 'Lampe',
            it: 'Lampada',
            es: 'Lámpara',
            pl: 'Lampa',
            uk: 'Лампа',
            'zh-cn': '灯',
        },
        type: 'boolean',
        role: 'switch.light',
        locked: false,
    },
    {
        key: 'setFanmode',
        desc: {
            en: 'Fan',
            de: 'Lüfter',
            ru: 'Вентилятор',
            pt: 'Ventoinha',
            nl: 'Ventilator',
            fr: 'Ventilateur',
            it: 'Ventola',
            es: 'Ventilador',
            pl: 'Wentylator',
            uk: 'Вентилятор',
            'zh-cn': '风扇',
        },
        type: 'boolean',
        role: 'switch',
        locked: false,
    },
    {
        key: 'setFanspeed',
        desc: {
            en: 'Fan speed: 0 = auto, 1 = 1st gear, 2 = 2nd gear',
            de: 'Lüfterstufe: 0 = automatisch, 1 = Stufe 1, 2 = Stufe 2',
            ru: 'Скорость вентилятора: 0 = авто, 1 = ступень 1, 2 = ступень 2',
            pt: 'Velocidade da ventoinha: 0 = automática, 1 = nível 1, 2 = nível 2',
            nl: 'Ventilatorsnelheid: 0 = automatisch, 1 = stand 1, 2 = stand 2',
            fr: 'Vitesse du ventilateur : 0 = auto, 1 = niveau 1, 2 = niveau 2',
            it: 'Velocità della ventola: 0 = automatica, 1 = livello 1, 2 = livello 2',
            es: 'Velocidad del ventilador: 0 = automática, 1 = nivel 1, 2 = nivel 2',
            pl: 'Prędkość wentylatora: 0 = auto, 1 = bieg 1, 2 = bieg 2',
            uk: 'Швидкість вентилятора: 0 = авто, 1 = ступінь 1, 2 = ступінь 2',
            'zh-cn': '风扇转速：0 = 自动，1 = 1 档，2 = 2 档',
        },
        type: 'number',
        role: 'level',
        states: { 0: 'auto', 1: '1st gear', 2: '2nd gear' },
        min: 0,
        max: 2,
        locked: false,
    },
];

/**
 * @param v raw value
 * @returns the number or NaN
 */
function num(v: unknown): number {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : NaN;
}

/**
 * @param v number
 * @returns v without floating point noise (0.1 × 755 = 75.5, not 75.50000000000001)
 */
function clean(v: number): number {
    return Math.round(v * 1000) / 1000;
}

/**
 * Value of a report property as shown in ioBroker.
 *
 * @param key property name
 * @param raw value from the report
 * @param meta known description, if any
 * @returns state value, undefined for objects and arrays
 */
export function displayValue(
    key: string,
    raw: unknown,
    meta: PropertyMeta | undefined = PROPERTY_META[key],
): ioBroker.StateValue | undefined {
    if (meta?.type === 'boolean') {
        const n = num(raw);
        return Number.isNaN(n) ? undefined : n !== 0;
    }
    if (meta?.factor !== undefined) {
        const n = num(raw);
        return Number.isNaN(n) ? undefined : clean(n * meta.factor);
    }
    if (typeof raw === 'number' || typeof raw === 'string' || typeof raw === 'boolean') {
        return raw;
    }
    return raw === null ? null : undefined;
}

/**
 * Converts a written control value into the value the device expects.
 *
 * @param def control
 * @param val written value
 * @returns raw device value or an error text
 */
export function deviceValue(def: ControlDef, val: ioBroker.StateValue): number | string {
    let n: number;
    if (def.type === 'boolean') {
        n = val === true || val === 1 || val === '1' || String(val).toLowerCase() === 'true' ? 1 : 0;
        return n;
    }
    n = num(val);
    if (Number.isNaN(n)) {
        return `"${String(val)}" is no number`;
    }
    if ((def.min !== undefined && n < def.min) || (def.max !== undefined && n > def.max)) {
        return `${n} is outside ${def.min ?? '…'}-${def.max ?? '…'}`;
    }
    if (def.states && !(String(n) in def.states)) {
        return `${n} is no valid value (${Object.keys(def.states).join(', ')})`;
    }
    return def.factor !== undefined ? Math.round(n / def.factor) : Math.round(n);
}

/**
 * @param key property name
 * @param raw sample value
 * @returns common part of the property object
 */
export function propertyCommon(key: string, raw: unknown): Partial<ioBroker.StateCommon> {
    const meta = PROPERTY_META[key];
    const common: Partial<ioBroker.StateCommon> = {
        name: key,
        read: true,
        write: false,
        type: meta?.type ?? (typeof raw === 'number' ? 'number' : typeof raw === 'boolean' ? 'boolean' : 'string'),
        role: meta?.role ?? (typeof raw === 'number' ? 'value' : typeof raw === 'boolean' ? 'indicator' : 'text'),
    };
    if (meta?.unit) {
        common.unit = meta.unit;
    }
    return common;
}

/**
 * @param def control
 * @returns name of the control in all languages, with a hint if it is locked while the control runs
 */
function controlName(def: ControlDef): ioBroker.Translated {
    const name = { ...def.desc };
    if (def.locked) {
        for (const lang of Object.keys(name) as ioBroker.Languages[]) {
            name[lang] = `${name[lang]}${LOCKED_HINT[lang] ?? LOCKED_HINT.en}`;
        }
    }
    return name;
}

/**
 * @param def control
 * @returns common part of the control object
 */
export function controlCommon(def: ControlDef): Partial<ioBroker.StateCommon> {
    const common: Partial<ioBroker.StateCommon> = {
        name: controlName(def),
        read: true,
        write: true,
        type: def.type,
        role: def.role,
    };
    if (def.unit) {
        common.unit = def.unit;
    }
    if (def.min !== undefined) {
        common.min = def.min;
    }
    if (def.max !== undefined) {
        common.max = def.max;
    }
    if (def.states) {
        common.states = def.states;
    }
    return common;
}

/**
 * Current value of a control from the report.
 *
 * @param def control
 * @param props properties of the last reports
 * @returns value, undefined if not reported
 */
export function controlValue(def: ControlDef, props: ReadonlyMap<string, unknown>): ioBroker.StateValue | undefined {
    if (def.key === 'setAutoInputOutputLimit') {
        const mode = num(props.get('acMode'));
        const input = num(props.get('inputLimit'));
        const output = num(props.get('outputLimit'));
        if (mode === 1 && !Number.isNaN(input)) {
            return -input;
        }
        if (mode === 2 && !Number.isNaN(output)) {
            return output;
        }
        return undefined;
    }
    return props.has(def.key) ? displayValue(def.key, props.get(def.key), def) : undefined;
}

/**
 * Not every device reports every control. For a value it leaves out no report will ever confirm a command, so the
 * sent value has to be confirmed right away.
 *
 * @param def control
 * @param sent raw value sent to the device
 * @param props properties of the last reports, empty before the first one
 * @returns value to confirm now, undefined to wait for the next report
 */
export function unreportedValue(
    def: ControlDef,
    sent: number,
    props: ReadonlyMap<string, unknown>,
): ioBroker.StateValue | undefined {
    return props.size && controlValue(def, props) === undefined ? displayValue(def.key, sent, def) : undefined;
}
