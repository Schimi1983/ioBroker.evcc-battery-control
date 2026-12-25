/*
 * ioBroker.evcc-battery-control - zero feed-in control for home batteries with optional evcc battery modes.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import * as utils from '@iobroker/adapter-core';
import { capacityProblem } from './lib/capacity';
import { failsafePlan } from './lib/failsafe';
import { chooseDeviceIdName } from './lib/objectNames';
import { Coordinator, ObservedBattery, type ObservedConfig } from './lib/observed';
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
} from './lib/config';
import { isOwnConfirmation, parseEvccMode, parseSwitch, parseSwitchThreshold } from './lib/controlStates';
import {
    asPreset,
    type FormulaRegister,
    hasModbusFormula,
    modbusFormulaRegisters,
    type PresetId,
    modbusAddresses,
    presetChoices,
    presetExtraPatterns,
    presetNeedsAddresses,
    presetPattern,
    resolvePreset,
    sunSpecScale,
    type Values,
} from './lib/presets';
import {
    type ControlPhase,
    controlBlocksTest,
    type DirectionTestConfig,
    judgeTest,
    missingSetpoint,
    stopWrites,
    TEST_DURATION_MS,
    type TestDirection,
    TEST_REPEAT_MS,
    TEST_WRITE_GAP_MS,
    testPowerW,
    testWrites,
} from './lib/directionTest';
import {
    type Choice,
    evccBatteryChoices,
    evccChoices,
    type GridMeter,
    gridMeterCandidates,
    pickGridMeter,
    splitZendureDevice,
    zendureChoices,
    zendureIotChoices,
} from './lib/discovery';
import { BatteryController, type RuntimeSettings } from './lib/controller';
import type { BatteryDriver } from './lib/drivers/driver';
import { GenericDriver } from './lib/drivers/generic';
import { packsFromDiscovery, ZendureMqttDriver } from './lib/drivers/zendureMqtt';
import {
    CONTROLS,
    controlCommon,
    controlValue,
    deviceValue,
    displayValue,
    propertyCommon,
    unreportedValue,
} from './lib/drivers/zendureControls';
import { DEFAULT_STEPS, iotTopics, type PowerSteps, reportStateId, ZendureIotDriver } from './lib/drivers/zendureIot';
import { type ControlParams, DEFAULT_PARAMS, SWITCH_THRESHOLD_MAX_W, SWITCH_THRESHOLD_MIN_W } from './lib/params';
import { type SetpointLimits, setpointLimits } from './lib/setpoint';
import { asStateType, type ControlIo, type ControlLog, mqttPublishTarget, StateCache } from './lib/stateCache';

/** Object name, plain or translated. */
type Name = ioBroker.StringOrTranslated;

/** Definition of an own state. */
interface OwnState {
    id: string;
    name: Name;
    type: ioBroker.CommonType;
    role: string;
    write?: boolean;
    unit?: string;
    def?: ioBroker.StateValue;
    min?: number;
    max?: number;
    states?: Record<string, string>;
}

const CONTROL_STATES: OwnState[] = [
    {
        id: 'control.externalStop',
        name: {
            en: 'Stopped by an external watchdog (true = all batteries 0 W until reset)',
            de: 'Von externem Watchdog gestoppt (true = alle Akkus 0 W bis zum Zurücksetzen)',
            ru: 'Остановлено внешним сторожем (true = все аккумуляторы 0 Вт до сброса)',
            pt: 'Parado por um watchdog externo (true = todas as baterias a 0 W até repor)',
            nl: 'Gestopt door een externe watchdog (true = alle batterijen 0 W tot reset)',
            fr: "Arrêté par un watchdog externe (true = toutes les batteries à 0 W jusqu'à la réinitialisation)",
            it: 'Fermato da un watchdog esterno (true = tutte le batterie a 0 W fino al ripristino)',
            es: 'Detenido por un watchdog externo (true = todas las baterías a 0 W hasta restablecer)',
            pl: 'Zatrzymane przez zewnętrzny watchdog (true = wszystkie akumulatory 0 W do resetu)',
            uk: 'Зупинено зовнішнім сторожем (true = усі акумулятори 0 Вт до скидання)',
            'zh-cn': '已被外部看门狗停止（true = 所有电池 0 W，直到复位）',
        },
        type: 'boolean',
        role: 'switch',
        write: true,
        def: false,
    },
    {
        id: 'control.enabled',
        name: {
            en: 'Control active',
            de: 'Regelung aktiv',
            ru: 'Регулирование активно',
            pt: 'Controlo ativo',
            nl: 'Regeling actief',
            fr: 'Régulation active',
            it: 'Regolazione attiva',
            es: 'Control activo',
            pl: 'Regulacja aktywna',
            uk: 'Регулювання активне',
            'zh-cn': '控制已启用',
        },
        type: 'boolean',
        role: 'switch.enable',
        write: true,
        def: true,
    },
    {
        id: 'control.followOptimizer',
        name: {
            en: 'Follow evcc optimizer suggestions (false = zero feed-in only)',
            de: 'evcc-Optimizer folgen (false = nur Nulleinspeisung)',
            ru: 'Следовать рекомендациям оптимизатора evcc (false = только нулевая подача)',
            pt: 'Seguir as sugestões do otimizador evcc (false = apenas injeção zero)',
            nl: 'Suggesties van de evcc-optimizer volgen (false = alleen nul-teruglevering)',
            fr: "Suivre les suggestions de l'optimiseur evcc (false = injection zéro uniquement)",
            it: "Seguire i suggerimenti dell'ottimizzatore evcc (false = solo immissione zero)",
            es: 'Seguir las sugerencias del optimizador evcc (false = solo inyección cero)',
            pl: 'Stosuj sugestie optymalizatora evcc (false = tylko zerowe oddawanie)',
            uk: 'Дотримуватися рекомендацій оптимізатора evcc (false = лише нульова віддача)',
            'zh-cn': '遵循 evcc 优化器建议（false = 仅零馈网）',
        },
        type: 'boolean',
        role: 'switch.enable',
        write: true,
        def: true,
    },
    {
        id: 'control.switchThreshold',
        name: {
            en: 'Minimum power per device for a switch between charging and discharging',
            de: 'Mindestleistung je Gerät für einen Wechsel zwischen Laden und Entladen',
            ru: 'Минимальная мощность на устройство для переключения между зарядом и разрядом',
            pt: 'Potência mínima por dispositivo para mudar entre carga e descarga',
            nl: 'Minimaal vermogen per apparaat voor wisselen tussen laden en ontladen',
            fr: 'Puissance minimale par appareil pour passer de la charge à la décharge',
            it: 'Potenza minima per dispositivo per passare tra carica e scarica',
            es: 'Potencia mínima por dispositivo para cambiar entre carga y descarga',
            pl: 'Minimalna moc na urządzenie do przełączenia między ładowaniem a rozładowaniem',
            uk: 'Мінімальна потужність на пристрій для перемикання між зарядом і розрядом',
            'zh-cn': '每台设备在充放电之间切换的最小功率',
        },
        type: 'number',
        role: 'level',
        write: true,
        unit: 'W',
        def: 100,
        min: SWITCH_THRESHOLD_MIN_W,
        max: SWITCH_THRESHOLD_MAX_W,
    },
    {
        id: 'control.evccMode',
        name: {
            en: 'Battery mode from evcc',
            de: 'Akkumodus von evcc',
            ru: 'Режим аккумулятора от evcc',
            pt: 'Modo da bateria do evcc',
            nl: 'Batterijmodus van evcc',
            fr: "Mode de batterie d'evcc",
            it: 'Modalità batteria da evcc',
            es: 'Modo de batería de evcc',
            pl: 'Tryb akumulatora z evcc',
            uk: 'Режим акумулятора від evcc',
            'zh-cn': '来自 evcc 的电池模式',
        },
        type: 'number',
        role: 'level',
        write: true,
        def: 1,
        min: 1,
        max: 5,
        states: { 1: 'normal', 2: 'holddischarge', 3: 'charge', 4: 'holdcharge', 5: 'discharge' },
    },
];

const STATUS_STATES: OwnState[] = [
    {
        id: 'status.source',
        name: {
            en: 'Source of the target',
            de: 'Quelle der Vorgabe',
            ru: 'Источник задания',
            pt: 'Origem do objetivo',
            nl: 'Bron van de doelwaarde',
            fr: 'Source de la consigne',
            it: 'Origine del valore obiettivo',
            es: 'Origen del objetivo',
            pl: 'Źródło wartości zadanej',
            uk: 'Джерело завдання',
            'zh-cn': '目标值来源',
        },
        type: 'string',
        role: 'text',
    },
    {
        id: 'status.mode',
        name: {
            en: 'Active battery mode',
            de: 'Aktiver Akkumodus',
            ru: 'Активный режим аккумулятора',
            pt: 'Modo de bateria ativo',
            nl: 'Actieve batterijmodus',
            fr: 'Mode de batterie actif',
            it: 'Modalità batteria attiva',
            es: 'Modo de batería activo',
            pl: 'Aktywny tryb akumulatora',
            uk: 'Активний режим акумулятора',
            'zh-cn': '当前电池模式',
        },
        type: 'string',
        role: 'text',
    },
    {
        id: 'status.info',
        name: {
            en: 'Status',
            de: 'Status',
            ru: 'Статус',
            pt: 'Estado',
            nl: 'Status',
            fr: 'Statut',
            it: 'Stato',
            es: 'Estado',
            pl: 'Status',
            uk: 'Статус',
            'zh-cn': '状态',
        },
        type: 'string',
        role: 'text',
    },
    {
        id: 'status.grid',
        name: {
            en: 'Grid power used by the control (+import/-export)',
            de: 'Netzleistung, mit der geregelt wird (+Bezug/-Einspeisung)',
            ru: 'Мощность сети для регулирования (+потребление/-подача)',
            pt: 'Potência da rede usada pelo controlo (+consumo/-injeção)',
            nl: 'Netvermogen voor de regeling (+afname/-teruglevering)',
            fr: 'Puissance réseau utilisée par la régulation (+soutirage/-injection)',
            it: 'Potenza di rete usata dalla regolazione (+prelievo/-immissione)',
            es: 'Potencia de red usada por el control (+consumo/-inyección)',
            pl: 'Moc sieci używana przez regulację (+pobór/-oddawanie)',
            uk: 'Потужність мережі для регулювання (+споживання/-віддача)',
            'zh-cn': '控制使用的电网功率（+取电/-馈网）',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'status.power',
        name: {
            en: 'Total battery power (+charge/-discharge)',
            de: 'Akkuleistung gesamt (+Laden/-Entladen)',
            ru: 'Общая мощность аккумуляторов (+заряд/-разряд)',
            pt: 'Potência total das baterias (+carga/-descarga)',
            nl: 'Totaal batterijvermogen (+laden/-ontladen)',
            fr: 'Puissance totale des batteries (+charge/-décharge)',
            it: 'Potenza totale batterie (+carica/-scarica)',
            es: 'Potencia total de baterías (+carga/-descarga)',
            pl: 'Łączna moc akumulatorów (+ładowanie/-rozładowanie)',
            uk: 'Загальна потужність акумуляторів (+заряд/-розряд)',
            'zh-cn': '电池总功率（+充电/-放电）',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'status.chargeLimit',
        name: {
            en: 'Current charge limit (total)',
            de: 'Aktuelle Ladegrenze (Summe)',
            ru: 'Текущий предел заряда (сумма)',
            pt: 'Limite de carga atual (total)',
            nl: 'Huidige laadlimiet (totaal)',
            fr: 'Limite de charge actuelle (total)',
            it: 'Limite di carica attuale (totale)',
            es: 'Límite de carga actual (total)',
            pl: 'Aktualny limit ładowania (suma)',
            uk: 'Поточна межа заряду (сума)',
            'zh-cn': '当前充电上限（合计）',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'status.dischargeLimit',
        name: {
            en: 'Current discharge limit (total)',
            de: 'Aktuelle Entladegrenze (Summe)',
            ru: 'Текущий предел разряда (сумма)',
            pt: 'Limite de descarga atual (total)',
            nl: 'Huidige ontlaadlimiet (totaal)',
            fr: 'Limite de décharge actuelle (total)',
            it: 'Limite di scarica attuale (totale)',
            es: 'Límite de descarga actual (total)',
            pl: 'Aktualny limit rozładowania (suma)',
            uk: 'Поточна межа розряду (сума)',
            'zh-cn': '当前放电上限（合计）',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'status.ki',
        name: {
            en: 'Integral factor (KI) in use',
            de: 'Verwendeter Integralfaktor (KI)',
            ru: 'Используемый интегральный коэффициент (KI)',
            pt: 'Fator integral (KI) em uso',
            nl: 'Gebruikte integraalfactor (KI)',
            fr: 'Facteur intégral (KI) utilisé',
            it: 'Fattore integrale (KI) in uso',
            es: 'Factor integral (KI) en uso',
            pl: 'Używany współczynnik całkujący (KI)',
            uk: 'Використовуваний інтегральний коефіцієнт (KI)',
            'zh-cn': '当前使用的积分系数（KI）',
        },
        type: 'number',
        role: 'value',
    },
    {
        id: 'status.tuning',
        name: {
            en: 'Where the control tuning comes from',
            de: 'Herkunft der Reglereinstellung',
            ru: 'Откуда берутся настройки регулятора',
            pt: 'Origem do ajuste do controlo',
            nl: 'Herkomst van de regelaarinstelling',
            fr: 'Origine du réglage de la régulation',
            it: 'Origine della taratura della regolazione',
            es: 'Origen del ajuste del control',
            pl: 'Skąd pochodzi nastawa regulatora',
            uk: 'Звідки беруться налаштування регулятора',
            'zh-cn': '控制参数的来源',
        },
        type: 'string',
        role: 'text',
    },
    {
        id: 'status.gridSensor',
        name: {
            en: 'Plausibility of the grid sensor',
            de: 'Plausibilität des Netzzählers',
            ru: 'Достоверность счётчика сети',
            pt: 'Plausibilidade do sensor da rede',
            nl: 'Plausibiliteit van de netmeter',
            fr: 'Plausibilité du capteur réseau',
            it: 'Plausibilità del sensore di rete',
            es: 'Plausibilidad del sensor de red',
            pl: 'Wiarygodność licznika sieci',
            uk: 'Достовірність лічильника мережі',
            'zh-cn': '电网传感器可信度',
        },
        type: 'string',
        role: 'text',
    },
];

const EVCC_STATES: OwnState[] = [
    {
        id: 'evcc.power',
        name: {
            en: 'Battery power of all devices (+discharge/-charge)',
            de: 'Akkuleistung aller Geräte (+Entladen/-Laden)',
            ru: 'Мощность всех аккумуляторов (+разряд/-заряд)',
            pt: 'Potência de todos os dispositivos (+descarga/-carga)',
            nl: 'Batterijvermogen van alle apparaten (+ontladen/-laden)',
            fr: 'Puissance de tous les appareils (+décharge/-charge)',
            it: 'Potenza di tutti i dispositivi (+scarica/-carica)',
            es: 'Potencia de todos los dispositivos (+descarga/-carga)',
            pl: 'Moc wszystkich urządzeń (+rozładowanie/-ładowanie)',
            uk: 'Потужність усіх акумуляторів (+розряд/-заряд)',
            'zh-cn': '所有设备的电池功率（+放电/-充电）',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'evcc.soc',
        name: {
            en: 'State of charge (all devices)',
            de: 'Ladestand (alle Geräte)',
            ru: 'Уровень заряда (все устройства)',
            pt: 'Estado de carga (todos os dispositivos)',
            nl: 'Laadtoestand (alle apparaten)',
            fr: 'État de charge (tous les appareils)',
            it: 'Stato di carica (tutti i dispositivi)',
            es: 'Estado de carga (todos los dispositivos)',
            pl: 'Stan naładowania (wszystkie urządzenia)',
            uk: 'Рівень заряду (усі пристрої)',
            'zh-cn': '荷电状态（所有设备）',
        },
        type: 'number',
        role: 'value.battery',
        unit: '%',
    },
    {
        id: 'evcc.capacity',
        name: {
            en: 'Capacity',
            de: 'Kapazität',
            ru: 'Ёмкость',
            pt: 'Capacidade',
            nl: 'Capaciteit',
            fr: 'Capacité',
            it: 'Capacità',
            es: 'Capacidad',
            pl: 'Pojemność',
            uk: 'Ємність',
            'zh-cn': '容量',
        },
        type: 'number',
        role: 'value.energy',
        unit: 'kWh',
    },
    {
        id: 'evcc.maxChargePower',
        name: {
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
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'evcc.maxDischargePower',
        name: {
            en: 'Maximum discharge power',
            de: 'Höchste Entladeleistung',
            ru: 'Максимальная мощность разряда',
            pt: 'Potência máxima de descarga',
            nl: 'Maximaal ontlaadvermogen',
            fr: 'Puissance de décharge maximale',
            it: 'Potenza massima di scarica',
            es: 'Potencia máxima de descarga',
            pl: 'Maksymalna moc rozładowania',
            uk: 'Максимальна потужність розряду',
            'zh-cn': '最大放电功率',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
    {
        id: 'evcc.minSoc',
        name: {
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
        role: 'value.battery',
        unit: '%',
    },
    {
        id: 'evcc.maxSoc',
        name: {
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
        role: 'value.battery',
        unit: '%',
    },
    {
        id: 'evcc.pvPower',
        name: {
            en: 'PV input of the devices',
            de: 'PV-Eingang der Geräte',
            ru: 'PV-вход устройств',
            pt: 'Entrada FV dos dispositivos',
            nl: 'PV-ingang van de apparaten',
            fr: 'Entrée PV des appareils',
            it: 'Ingresso FV dei dispositivi',
            es: 'Entrada FV de los dispositivos',
            pl: 'Wejście PV urządzeń',
            uk: 'PV-вхід пристроїв',
            'zh-cn': '设备的光伏输入',
        },
        type: 'number',
        role: 'value.power',
        unit: 'W',
    },
];

/**
 * @param name name of a battery that regulates itself
 * @returns its states (read only, the adapter never writes to the battery)
 */
function observedStates(name: string): OwnState[] {
    const b = `devices.${name}`;
    const own = deviceStates(name).filter(s => s.id === `${b}.soc` || s.id === `${b}.status`);
    return [
        ...own,
        {
            id: `${b}.power`,
            name: {
                en: 'Measured power (+charge/-discharge)',
                de: 'Gemessene Leistung (+Laden/-Entladen)',
                ru: 'Измеренная мощность (+заряд/-разряд)',
                pt: 'Potência medida (+carga/-descarga)',
                nl: 'Gemeten vermogen (+laden/-ontladen)',
                fr: 'Puissance mesurée (+charge/-décharge)',
                it: 'Potenza misurata (+carica/-scarica)',
                es: 'Potencia medida (+carga/-descarga)',
                pl: 'Zmierzona moc (+ładowanie/-rozładowanie)',
                uk: 'Виміряна потужність (+заряд/-розряд)',
                'zh-cn': '测量功率（+充电/-放电）',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
    ];
}

/**
 * @param name device name
 * @returns the states of the smallest power measured by the self test
 */
function minPowerStates(name: string): OwnState[] {
    const t = `devices.${name}.test`;
    return [
        {
            id: `${t}.minCharge`,
            name: {
                en: 'Smallest charge power the device delivers',
                de: 'Kleinste Ladeleistung, die das Gerät umsetzt',
                ru: 'Наименьшая мощность заряда, которую выполняет устройство',
                pt: 'Menor potência de carga que o dispositivo executa',
                nl: 'Kleinste laadvermogen dat het apparaat uitvoert',
                fr: "Plus petite puissance de charge exécutée par l'appareil",
                it: 'Potenza di carica minima eseguita dal dispositivo',
                es: 'Menor potencia de carga que ejecuta el dispositivo',
                pl: 'Najmniejsza moc ładowania realizowana przez urządzenie',
                uk: 'Найменша потужність заряджання, яку виконує пристрій',
                'zh-cn': '设备可执行的最小充电功率',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${t}.minDischarge`,
            name: {
                en: 'Smallest discharge power the device delivers',
                de: 'Kleinste Entladeleistung, die das Gerät umsetzt',
                ru: 'Наименьшая мощность разряда, которую выполняет устройство',
                pt: 'Menor potência de descarga que o dispositivo executa',
                nl: 'Kleinste ontlaadvermogen dat het apparaat uitvoert',
                fr: "Plus petite puissance de décharge exécutée par l'appareil",
                it: 'Potenza di scarica minima eseguita dal dispositivo',
                es: 'Menor potencia de descarga que ejecuta el dispositivo',
                pl: 'Najmniejsza moc rozładowania realizowana przez urządzenie',
                uk: 'Найменша потужність розряджання, яку виконує пристрій',
                'zh-cn': '设备可执行的最小放电功率',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
    ];
}

/**
 * @param name device name
 * @returns the device states
 */
function deviceStates(name: string): OwnState[] {
    const b = `devices.${name}`;
    const t = `${b}.test`;
    return [
        {
            id: `${t}.start`,
            name: {
                en: 'Start self test',
                de: 'Einmessen starten',
                ru: 'Запустить самопроверку',
                pt: 'Iniciar autoteste',
                nl: 'Zelftest starten',
                fr: "Démarrer l'autotest",
                it: 'Avvia autotest',
                es: 'Iniciar autoprueba',
                pl: 'Uruchom autotest',
                uk: 'Запустити самоперевірку',
                'zh-cn': '开始自检',
            },
            type: 'boolean',
            role: 'button.start',
            write: true,
        },
        {
            id: `${t}.stop`,
            name: {
                en: 'Stop self test',
                de: 'Einmessen abbrechen',
                ru: 'Остановить самопроверку',
                pt: 'Parar autoteste',
                nl: 'Zelftest stoppen',
                fr: "Arrêter l'autotest",
                it: 'Ferma autotest',
                es: 'Detener autoprueba',
                pl: 'Zatrzymaj autotest',
                uk: 'Зупинити самоперевірку',
                'zh-cn': '停止自检',
            },
            type: 'boolean',
            role: 'button.stop',
            write: true,
        },
        {
            id: `${t}.state`,
            name: {
                en: 'Self test status',
                de: 'Status Einmessen',
                ru: 'Статус самопроверки',
                pt: 'Estado do autoteste',
                nl: 'Status zelftest',
                fr: "Statut de l'autotest",
                it: 'Stato autotest',
                es: 'Estado de la autoprueba',
                pl: 'Status autotestu',
                uk: 'Статус самоперевірки',
                'zh-cn': '自检状态',
            },
            type: 'string',
            role: 'text',
        },
        {
            id: `${t}.deadTime`,
            name: {
                en: 'Dead time until the meter reacts',
                de: 'Totzeit bis der Zähler reagiert',
                ru: 'Мёртвое время до реакции счётчика',
                pt: 'Tempo morto até o contador reagir',
                nl: 'Dode tijd tot de meter reageert',
                fr: 'Temps mort avant la réaction du compteur',
                it: 'Tempo morto fino alla reazione del contatore',
                es: 'Tiempo muerto hasta que reacciona el contador',
                pl: 'Czas martwy do reakcji licznika',
                uk: 'Мертвий час до реакції лічильника',
                'zh-cn': '电表响应前的死区时间',
            },
            type: 'number',
            role: 'value.interval',
            unit: 's',
        },
        {
            id: `${t}.responseTime`,
            name: {
                en: 'Response time (63 %)',
                de: 'Reaktionszeit (63 %)',
                ru: 'Время реакции (63 %)',
                pt: 'Tempo de resposta (63 %)',
                nl: 'Reactietijd (63 %)',
                fr: 'Temps de réponse (63 %)',
                it: 'Tempo di risposta (63 %)',
                es: 'Tiempo de respuesta (63 %)',
                pl: 'Czas reakcji (63 %)',
                uk: 'Час реакції (63 %)',
                'zh-cn': '响应时间（63 %）',
            },
            type: 'number',
            role: 'value.interval',
            unit: 's',
        },
        {
            id: `${t}.settleTime`,
            name: {
                en: 'Time until 90 %',
                de: 'Zeit bis 90 %',
                ru: 'Время до 90 %',
                pt: 'Tempo até 90 %',
                nl: 'Tijd tot 90 %',
                fr: "Temps jusqu'à 90 %",
                it: 'Tempo fino al 90 %',
                es: 'Tiempo hasta el 90 %',
                pl: 'Czas do 90 %',
                uk: 'Час до 90 %',
                'zh-cn': '达到 90 % 的时间',
            },
            type: 'number',
            role: 'value.interval',
            unit: 's',
        },
        {
            id: `${t}.gain`,
            name: {
                en: 'Power seen at the meter / commanded',
                de: 'Am Zähler gesehene / befohlene Leistung',
                ru: 'Мощность на счётчике / заданная',
                pt: 'Potência vista no contador / comandada',
                nl: 'Vermogen aan de meter / opgedragen',
                fr: 'Puissance vue au compteur / commandée',
                it: 'Potenza vista al contatore / comandata',
                es: 'Potencia vista en el contador / ordenada',
                pl: 'Moc widziana na liczniku / zadana',
                uk: 'Потужність на лічильнику / задана',
                'zh-cn': '电表测得功率 / 指令功率',
            },
            type: 'number',
            role: 'value',
            unit: '%',
        },
        {
            id: `${t}.stepPower`,
            name: {
                en: 'Test step',
                de: 'Prüfsprung',
                ru: 'Тестовый шаг',
                pt: 'Degrau de teste',
                nl: 'Teststap',
                fr: 'Échelon de test',
                it: 'Gradino di prova',
                es: 'Escalón de prueba',
                pl: 'Skok testowy',
                uk: 'Тестовий крок',
                'zh-cn': '测试阶跃',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${t}.meterNoise`,
            name: {
                en: 'Restlessness of the grid meter in a quiet house',
                de: 'Unruhe des Netzzählers bei ruhigem Haus',
                ru: 'Колебания сетевого счётчика в спокойном доме',
                pt: 'Oscilação do contador da rede com a casa calma',
                nl: 'Onrust van de netmeter bij een rustig huis',
                fr: 'Agitation du compteur réseau quand la maison est calme',
                it: 'Oscillazione del contatore di rete con casa tranquilla',
                es: 'Inquietud del contador de red con la casa tranquila',
                pl: 'Wahania licznika sieci przy spokojnym domu',
                uk: 'Коливання мережевого лічильника у спокійному домі',
                'zh-cn': '家中安静时电网电表的波动',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${t}.meterInterval`,
            name: {
                en: 'Time between two values of the grid meter',
                de: 'Abstand zwischen zwei Werten des Netzzählers',
                ru: 'Интервал между двумя значениями сетевого счётчика',
                pt: 'Intervalo entre dois valores do contador da rede',
                nl: 'Tijd tussen twee waarden van de netmeter',
                fr: 'Intervalle entre deux valeurs du compteur réseau',
                it: 'Intervallo tra due valori del contatore di rete',
                es: 'Intervalo entre dos valores del contador de red',
                pl: 'Odstęp między dwiema wartościami licznika sieci',
                uk: 'Інтервал між двома значеннями мережевого лічильника',
                'zh-cn': '电网电表两次数值之间的间隔',
            },
            type: 'number',
            role: 'value.interval',
            unit: 's',
        },
        {
            id: `${t}.lastRun`,
            name: {
                en: 'Last self test',
                de: 'Letztes Einmessen',
                ru: 'Последняя самопроверка',
                pt: 'Último autoteste',
                nl: 'Laatste zelftest',
                fr: 'Dernier autotest',
                it: 'Ultimo autotest',
                es: 'Última autoprueba',
                pl: 'Ostatni autotest',
                uk: 'Остання самоперевірка',
                'zh-cn': '上次自检',
            },
            type: 'number',
            role: 'value.time',
        },
        {
            id: `${b}.power`,
            name: {
                en: 'Commanded power (+charge/-discharge)',
                de: 'Gestellte Leistung (+Laden/-Entladen)',
                ru: 'Заданная мощность (+заряд/-разряд)',
                pt: 'Potência comandada (+carga/-descarga)',
                nl: 'Opgedragen vermogen (+laden/-ontladen)',
                fr: 'Puissance commandée (+charge/-décharge)',
                it: 'Potenza comandata (+carica/-scarica)',
                es: 'Potencia ordenada (+carga/-descarga)',
                pl: 'Moc zadana (+ładowanie/-rozładowanie)',
                uk: 'Задана потужність (+заряд/-розряд)',
                'zh-cn': '指令功率（+充电/-放电）',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${b}.soc`,
            name: {
                en: 'State of charge',
                de: 'Ladestand',
                ru: 'Уровень заряда',
                pt: 'Estado de carga',
                nl: 'Laadtoestand',
                fr: 'État de charge',
                it: 'Stato di carica',
                es: 'Estado de carga',
                pl: 'Stan naładowania',
                uk: 'Рівень заряду',
                'zh-cn': '荷电状态',
            },
            type: 'number',
            role: 'value.battery',
            unit: '%',
        },
        {
            id: `${b}.status`,
            name: {
                en: 'Status',
                de: 'Zustand',
                ru: 'Статус',
                pt: 'Estado',
                nl: 'Status',
                fr: 'Statut',
                it: 'Stato',
                es: 'Estado',
                pl: 'Status',
                uk: 'Статус',
                'zh-cn': '状态',
            },
            type: 'string',
            role: 'text',
        },
        {
            id: `${b}.chargeLimit`,
            name: {
                en: 'Charge power possible now',
                de: 'Aktuell mögliche Ladeleistung',
                ru: 'Возможная сейчас мощность заряда',
                pt: 'Potência de carga possível agora',
                nl: 'Nu mogelijk laadvermogen',
                fr: 'Puissance de charge possible maintenant',
                it: 'Potenza di carica possibile ora',
                es: 'Potencia de carga posible ahora',
                pl: 'Obecnie możliwa moc ładowania',
                uk: 'Можлива зараз потужність заряду',
                'zh-cn': '当前可用充电功率',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${b}.dischargeLimit`,
            name: {
                en: 'Discharge power possible now',
                de: 'Aktuell mögliche Entladeleistung',
                ru: 'Возможная сейчас мощность разряда',
                pt: 'Potência de descarga possível agora',
                nl: 'Nu mogelijk ontlaadvermogen',
                fr: 'Puissance de décharge possible maintenant',
                it: 'Potenza di scarica possibile ora',
                es: 'Potencia de descarga posible ahora',
                pl: 'Obecnie możliwa moc rozładowania',
                uk: 'Можлива зараз потужність розряду',
                'zh-cn': '当前可用放电功率',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${b}.temperature`,
            name: {
                en: 'Housing temperature',
                de: 'Gehäusetemperatur',
                ru: 'Температура корпуса',
                pt: 'Temperatura da caixa',
                nl: 'Behuizingstemperatuur',
                fr: 'Température du boîtier',
                it: "Temperatura dell'involucro",
                es: 'Temperatura de la carcasa',
                pl: 'Temperatura obudowy',
                uk: 'Температура корпусу',
                'zh-cn': '外壳温度',
            },
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
        {
            id: `${b}.capacity`,
            name: {
                en: 'Capacity (from the settings)',
                de: 'Kapazität (aus den Einstellungen)',
                ru: 'Ёмкость (из настроек)',
                pt: 'Capacidade (das definições)',
                nl: 'Capaciteit (uit de instellingen)',
                fr: 'Capacité (des paramètres)',
                it: 'Capacità (dalle impostazioni)',
                es: 'Capacidad (de la configuración)',
                pl: 'Pojemność (z ustawień)',
                uk: 'Ємність (з налаштувань)',
                'zh-cn': '容量（来自设置）',
            },
            type: 'number',
            role: 'value.energy',
            unit: 'kWh',
        },
    ];
}

/**
 * @param name device name
 * @returns the additional display states of a Zendure device
 */
function zendureInfoStates(name: string): OwnState[] {
    const b = `devices.${name}`;
    return [
        {
            id: `${b}.model`,
            name: {
                en: 'Model',
                de: 'Modell',
                ru: 'Модель',
                pt: 'Modelo',
                nl: 'Model',
                fr: 'Modèle',
                it: 'Modello',
                es: 'Modelo',
                pl: 'Model',
                uk: 'Модель',
                'zh-cn': '型号',
            },
            type: 'string',
            role: 'text',
        },
        {
            id: `${b}.firmware`,
            name: {
                en: 'Firmware',
                de: 'Firmware',
                ru: 'Прошивка',
                pt: 'Firmware',
                nl: 'Firmware',
                fr: 'Micrologiciel',
                it: 'Firmware',
                es: 'Firmware',
                pl: 'Oprogramowanie',
                uk: 'Прошивка',
                'zh-cn': '固件',
            },
            type: 'string',
            role: 'info.firmware',
        },
        {
            id: `${b}.packState`,
            name: {
                en: 'Battery state reported by the device',
                de: 'Akkuzustand laut Gerät',
                ru: 'Состояние аккумулятора по данным устройства',
                pt: 'Estado da bateria indicado pelo dispositivo',
                nl: 'Batterijtoestand volgens het apparaat',
                fr: "État de la batterie selon l'appareil",
                it: 'Stato della batteria secondo il dispositivo',
                es: 'Estado de la batería según el dispositivo',
                pl: 'Stan akumulatora wg urządzenia',
                uk: 'Стан акумулятора за даними пристрою',
                'zh-cn': '设备报告的电池状态',
            },
            type: 'string',
            role: 'text',
        },
        {
            id: `${b}.remainingTime`,
            name: {
                en: 'Remaining discharge time reported by the device',
                de: 'Restlaufzeit laut Gerät',
                ru: 'Оставшееся время разряда по данным устройства',
                pt: 'Tempo de descarga restante indicado pelo dispositivo',
                nl: 'Resterende ontlaadtijd volgens het apparaat',
                fr: "Temps de décharge restant selon l'appareil",
                it: 'Tempo di scarica residuo secondo il dispositivo',
                es: 'Tiempo de descarga restante según el dispositivo',
                pl: 'Pozostały czas rozładowania wg urządzenia',
                uk: 'Залишковий час розряду за даними пристрою',
                'zh-cn': '设备报告的剩余放电时间',
            },
            type: 'number',
            role: 'value',
            unit: 'min',
        },
        {
            id: `${b}.cellSpread`,
            name: {
                en: 'Difference between highest and lowest cell voltage',
                de: 'Unterschied höchste/niedrigste Zellspannung',
                ru: 'Разница между максимальным и минимальным напряжением ячеек',
                pt: 'Diferença entre a tensão de célula mais alta e mais baixa',
                nl: 'Verschil tussen hoogste en laagste celspanning',
                fr: 'Écart entre la tension de cellule la plus haute et la plus basse',
                it: 'Differenza tra tensione di cella massima e minima',
                es: 'Diferencia entre la tensión de celda más alta y más baja',
                pl: 'Różnica między najwyższym a najniższym napięciem ogniwa',
                uk: 'Різниця між найвищою та найнижчою напругою комірок',
                'zh-cn': '最高与最低电芯电压之差',
            },
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        {
            id: `${b}.packTempMin`,
            name: {
                en: 'Coldest battery pack',
                de: 'Kältestes Akkupack',
                ru: 'Самый холодный аккумуляторный блок',
                pt: 'Pack de bateria mais frio',
                nl: 'Koudste batterijpakket',
                fr: 'Pack de batterie le plus froid',
                it: 'Pacco batteria più freddo',
                es: 'Paquete de batería más frío',
                pl: 'Najzimniejszy pakiet akumulatorów',
                uk: 'Найхолодніший акумуляторний блок',
                'zh-cn': '最冷的电池包',
            },
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
        {
            id: `${b}.packTempMax`,
            name: {
                en: 'Warmest battery pack',
                de: 'Wärmstes Akkupack',
                ru: 'Самый тёплый аккумуляторный блок',
                pt: 'Pack de bateria mais quente',
                nl: 'Warmste batterijpakket',
                fr: 'Pack de batterie le plus chaud',
                it: 'Pacco batteria più caldo',
                es: 'Paquete de batería más caliente',
                pl: 'Najcieplejszy pakiet akumulatorów',
                uk: 'Найтепліший акумуляторний блок',
                'zh-cn': '最热的电池包',
            },
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
        {
            id: `${b}.energyFromGrid`,
            name: {
                en: 'Energy charged from the grid (counter of the device, newer firmware with IP address)',
                de: 'Aus dem Netz geladene Energie (Zähler des Geräts, neuere Firmware mit IP-Adresse)',
                ru: 'Энергия, заряженная из сети (счётчик устройства, новая прошивка с IP-адресом)',
                pt: 'Energia carregada da rede (contador do dispositivo, firmware recente com endereço IP)',
                nl: 'Uit het net geladen energie (teller van het apparaat, nieuwere firmware met IP-adres)',
                fr: "Énergie chargée depuis le réseau (compteur de l'appareil, firmware récent avec adresse IP)",
                it: 'Energia caricata dalla rete (contatore del dispositivo, firmware recente con indirizzo IP)',
                es: 'Energía cargada de la red (contador del dispositivo, firmware reciente con dirección IP)',
                pl: 'Energia pobrana z sieci (licznik urządzenia, nowsze oprogramowanie z adresem IP)',
                uk: 'Енергія, заряджена з мережі (лічильник пристрою, новіша прошивка з IP-адресою)',
                'zh-cn': '从电网充入的电量（设备计数器，需较新固件和 IP 地址）',
            },
            type: 'number',
            role: 'value.energy.consumed',
            unit: 'kWh',
        },
        {
            id: `${b}.energyToHome`,
            name: {
                en: 'Energy delivered to the house (counter of the device, newer firmware with IP address)',
                de: 'Ans Haus abgegebene Energie (Zähler des Geräts, neuere Firmware mit IP-Adresse)',
                ru: 'Энергия, отданная в дом (счётчик устройства, новая прошивка с IP-адресом)',
                pt: 'Energia fornecida à casa (contador do dispositivo, firmware recente com endereço IP)',
                nl: 'Aan het huis geleverde energie (teller van het apparaat, nieuwere firmware met IP-adres)',
                fr: "Énergie fournie à la maison (compteur de l'appareil, firmware récent avec adresse IP)",
                it: 'Energia fornita alla casa (contatore del dispositivo, firmware recente con indirizzo IP)',
                es: 'Energía entregada a la casa (contador del dispositivo, firmware reciente con dirección IP)',
                pl: 'Energia oddana do domu (licznik urządzenia, nowsze oprogramowanie z adresem IP)',
                uk: 'Енергія, віддана в будинок (лічильник пристрою, новіша прошивка з IP-адресою)',
                'zh-cn': '向家庭输出的电量（设备计数器，需较新固件和 IP 地址）',
            },
            type: 'number',
            role: 'value.energy.produced',
            unit: 'kWh',
        },
    ];
}

/**
 * @param name device name
 * @param sn pack serial number
 * @returns the states of one battery pack
 */
function packStates(name: string, sn: string): OwnState[] {
    const b = `devices.${name}.packs.${sn}`;
    return [
        {
            id: `${b}.soc`,
            name: {
                en: 'State of charge',
                de: 'Ladestand',
                ru: 'Уровень заряда',
                pt: 'Estado de carga',
                nl: 'Laadtoestand',
                fr: 'État de charge',
                it: 'Stato di carica',
                es: 'Estado de carga',
                pl: 'Stan naładowania',
                uk: 'Рівень заряду',
                'zh-cn': '荷电状态',
            },
            type: 'number',
            role: 'value.battery',
            unit: '%',
        },
        {
            id: `${b}.power`,
            name: {
                en: 'Power',
                de: 'Leistung',
                ru: 'Мощность',
                pt: 'Potência',
                nl: 'Vermogen',
                fr: 'Puissance',
                it: 'Potenza',
                es: 'Potencia',
                pl: 'Moc',
                uk: 'Потужність',
                'zh-cn': '功率',
            },
            type: 'number',
            role: 'value.power',
            unit: 'W',
        },
        {
            id: `${b}.state`,
            name: {
                en: 'State',
                de: 'Zustand',
                ru: 'Состояние',
                pt: 'Estado',
                nl: 'Toestand',
                fr: 'État',
                it: 'Stato',
                es: 'Estado',
                pl: 'Stan',
                uk: 'Стан',
                'zh-cn': '状态',
            },
            type: 'string',
            role: 'text',
        },
        {
            id: `${b}.temperature`,
            name: {
                en: 'Highest temperature',
                de: 'Höchste Temperatur',
                ru: 'Максимальная температура',
                pt: 'Temperatura mais alta',
                nl: 'Hoogste temperatuur',
                fr: 'Température la plus élevée',
                it: 'Temperatura più alta',
                es: 'Temperatura más alta',
                pl: 'Najwyższa temperatura',
                uk: 'Найвища температура',
                'zh-cn': '最高温度',
            },
            type: 'number',
            role: 'value.temperature',
            unit: '°C',
        },
        {
            id: `${b}.minCellVoltage`,
            name: {
                en: 'Lowest cell voltage',
                de: 'Niedrigste Zellspannung',
                ru: 'Минимальное напряжение ячейки',
                pt: 'Tensão de célula mais baixa',
                nl: 'Laagste celspanning',
                fr: 'Tension de cellule la plus basse',
                it: 'Tensione di cella più bassa',
                es: 'Tensión de celda más baja',
                pl: 'Najniższe napięcie ogniwa',
                uk: 'Найнижча напруга комірки',
                'zh-cn': '最低电芯电压',
            },
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        {
            id: `${b}.maxCellVoltage`,
            name: {
                en: 'Highest cell voltage',
                de: 'Höchste Zellspannung',
                ru: 'Максимальное напряжение ячейки',
                pt: 'Tensão de célula mais alta',
                nl: 'Hoogste celspanning',
                fr: 'Tension de cellule la plus haute',
                it: 'Tensione di cella più alta',
                es: 'Tensión de celda más alta',
                pl: 'Najwyższe napięcie ogniwa',
                uk: 'Найвища напруга комірки',
                'zh-cn': '最高电芯电压',
            },
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        {
            id: `${b}.voltage`,
            name: {
                en: 'Voltage',
                de: 'Spannung',
                ru: 'Напряжение',
                pt: 'Tensão',
                nl: 'Spanning',
                fr: 'Tension',
                it: 'Tensione',
                es: 'Tensión',
                pl: 'Napięcie',
                uk: 'Напруга',
                'zh-cn': '电压',
            },
            type: 'number',
            role: 'value.voltage',
            unit: 'V',
        },
        {
            id: `${b}.current`,
            name: {
                en: 'Current (negative = discharging)',
                de: 'Strom (negativ = Entladen)',
                ru: 'Ток (отрицательный = разряд)',
                pt: 'Corrente (negativa = descarga)',
                nl: 'Stroom (negatief = ontladen)',
                fr: 'Courant (négatif = décharge)',
                it: 'Corrente (negativa = scarica)',
                es: 'Corriente (negativa = descarga)',
                pl: 'Prąd (ujemny = rozładowanie)',
                uk: "Струм (від'ємний = розряд)",
                'zh-cn': '电流（负值 = 放电）',
            },
            type: 'number',
            role: 'value.current',
            unit: 'A',
        },
        {
            id: `${b}.firmware`,
            name: {
                en: 'Firmware',
                de: 'Firmware',
                ru: 'Прошивка',
                pt: 'Firmware',
                nl: 'Firmware',
                fr: 'Micrologiciel',
                it: 'Firmware',
                es: 'Firmware',
                pl: 'Oprogramowanie',
                uk: 'Прошивка',
                'zh-cn': '固件',
            },
            type: 'string',
            role: 'info.firmware',
        },
    ];
}

/** Packs rarely change; the discovery is checked again every 10 minutes. */
const PACK_DISCOVERY_MS = 10 * 60 * 1000;
/** Minimum interval of info.heartbeat [ms]; a watchdog should wait about 30–60 s. */
const HEARTBEAT_MS = 10_000;

/** A changed device setting waits this long for a report of the device that confirms it [ms]. */
const CONTROL_CONFIRM_MS = 60_000;

/** The adapter: settings, objects, state cache and the cycle timer around BatteryController. */
class BatteryControl extends utils.Adapter {
    private cache = new StateCache();
    private controller: BatteryController | undefined;
    private cycleTimer: ioBroker.Interval | undefined;
    private packTimer: ioBroker.Interval | undefined;
    private zendureDrivers: ZendureMqttDriver[] = [];
    /** Name in the settings -> name in the object tree (special characters replaced, made unique). */
    private readonly deviceNames = new Map<string, string>();
    /** Time last written to info.heartbeat [ms]. */
    private heartbeatMs = 0;
    private readonly ownValues = new Map<string, string>();
    private readonly pendingWrites = new Set<Promise<unknown>>();
    /** Type of the object of a written foreign state, "missing" without object (checked once per id). */
    private readonly foreignObjectKnown = new Map<string, ioBroker.CommonType | 'missing'>();
    /** property objects of devices on an own broker that exist already */
    private readonly propertyObjects = new Set<string>();
    private propertyChain: Promise<void> = Promise.resolve();
    /** Changed device settings (relative id) that no report has confirmed yet, with the timer that ends the wait. */
    private readonly unconfirmed = new Map<string, ioBroker.Timeout | undefined>();
    /** States to be written whose object does not exist (each reported once). */
    private readonly missingObjects = new Set<string>();
    /** control.* states changed while the adapter starts: the value read by loadSettings may be older. */
    private readonly changedSettings = new Set<string>();
    /** The foreign states are in the cache; a cycle before that would decide on missing values. */
    private foreignStatesRead = false;
    private readonly debugLast = new Map<string, string>();
    private readonly warnLast = new Map<string, string>();
    /** A direction test of the settings page is running. */
    private testRunning = false;
    /** Writes that end the running direction test (sent on unload if the test cannot finish). */
    private testStop: [string, number][] | undefined;
    /** The saved settings are incomplete: the adapter runs without control (direction tests are allowed). */
    private configIncomplete = false;
    private readonly settings: RuntimeSettings = {
        enabled: true,
        followOptimizer: true,
        switchThresholdW: 100,
        evccMode: 1,
    };

    /** @param options adapter options */
    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'evcc-battery-control' });
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        this.on('unload', this.onUnload.bind(this));
        this.on('message', this.onMessage.bind(this));
    }

    /** Checks the settings, creates drivers, objects and subscriptions and starts the cycle. */
    private async onReady(): Promise<void> {
        await this.setState('info.connection', false, true);
        const cfg = this.config;
        const params: ControlParams = {
            ...DEFAULT_PARAMS,
            kp: cfg.kp > 0 ? cfg.kp : DEFAULT_PARAMS.kp,
            ki: cfg.ki >= 0 ? cfg.ki : DEFAULT_PARAMS.ki,
            deadbandW: cfg.deadbandW >= 0 ? cfg.deadbandW : DEFAULT_PARAMS.deadbandW,
            intervalMs: Math.min(10, Math.max(1, cfg.intervalSec || 2)) * 1000,
        };

        if (await this.migrateSettings()) {
            return;
        }
        const all = splitBatteries(cfg.batteries);
        // The settings store the chosen device as one value "<MQTT folder>.<serial number>".
        const zendure = all.zendure.filter(d => d.enabled).map(d => ({ ...d, ...splitZendureDevice(d.device) }));
        const generic: GenericDeviceConfig[] = [];
        const presetProblems: string[] = [];
        for (const d of all.generic.filter(d => d.enabled)) {
            const r = await this.applyPreset(d);
            r.warnings.forEach(w => this.log.warn(`${d.name}: ${w}`));
            if (r.error) {
                presetProblems.push(`${d.name}: ${r.error}`);
            } else {
                const limits = asPreset(d.preset) ? {} : await this.readLimits(d);
                for (const [id, l] of Object.entries(limits)) {
                    this.log.info(
                        `${d.name}: ${id} accepts ${l.min ? `at least ${l.min}` : 'any small value'}, ${l.max ? `at most ${l.max}` : 'no maximum'}${l.step ? `, in steps of ${l.step}` : ''} - the control keeps to it.`,
                    );
                }
                generic.push({ ...r.config, limits });
            }
        }
        const observedCfg: ObservedConfig[] = [];
        for (const o of all.observed.filter(o => o.enabled)) {
            const { enabled: _enabled, ...c } = o;
            observedCfg.push({
                ...c,
                connectionId: await this.connectionStateOf(c.socId),
                socScale: await this.sunSpecSocScale(c.socId),
            });
        }
        const problems = [...presetProblems, ...this.validate(zendure, generic, observedCfg)];
        if (problems.length) {
            problems.forEach(p => this.log.error(`Settings: ${p}`));
            this.log.error('Please complete the settings of the instance - the adapter does not control anything yet.');
            this.configIncomplete = true;
            return;
        }

        const io: ControlIo = {
            cache: this.cache,
            log: this.createLog(),
            write: (id, val) => this.writeForeign(id, val),
        };
        const used = new Set<string>();
        const keep = await this.existingDevices();
        const gridStandard = Math.min(9, Math.max(0, Math.round(Number(cfg.zendureGridStandard) || 0)));
        const step = (v: unknown, def: number): number => {
            const n = Math.round(Number(v));
            return n >= 1 && n <= 500 ? n : def;
        };
        const steps: PowerSteps = {
            chargeStepW: step(cfg.zendureChargeStepW, DEFAULT_STEPS.chargeStepW),
            dischargeStepW: step(cfg.zendureDischargeStepW, DEFAULT_STEPS.dischargeStepW),
            minW: step(cfg.zendureMinPowerW, DEFAULT_STEPS.minW),
        };
        this.zendureDrivers = [];
        for (const d of zendure) {
            const c = { ...d, name: this.uniqueName(d.name, keep, used) };
            // A device on an own broker reports to <instance>.<productKey>.<deviceId>.properties.report.
            const t = iotTopics(d.mqttBase, d.deviceId);
            const local = t ? await this.getForeignObjectAsync(reportStateId(t)) : null;
            this.zendureDrivers.push(
                local
                    ? new ZendureIotDriver(
                          c,
                          io,
                          params,
                          (instance, topic, message) =>
                              this.sendTo(instance, 'sendMessage2Client', { topic, message, retain: false }),
                          gridStandard,
                          {
                              start: (cb, ms) => this.setTimeout(cb, ms),
                              stop: h => this.clearTimeout(h as ioBroker.Timeout),
                          },
                          steps,
                      )
                    : new ZendureMqttDriver(c, io, params, steps.minW),
            );
            if (local) {
                this.log.info(`${c.name}: connected via an own MQTT broker (experimental).`);
                if (!cfg.zendureOwnBroker) {
                    this.log.warn(
                        `${c.name}: expert mode "own MQTT broker" is off in the Expert tab - country and power steps use the defaults. Please switch it on and check them.`,
                    );
                }
            }
        }
        const drivers: BatteryDriver[] = [
            ...this.zendureDrivers,
            ...generic.map(d => new GenericDriver({ ...d, name: this.uniqueName(d.name, keep, used) }, io, params)),
        ];
        // evcc plans with the capacity, so a missing or implausible value is worth a warning at every start.
        for (const d of drivers) {
            const problem = capacityProblem(d.capacityWh);
            if (problem) {
                this.log.warn(`${d.name}: capacity - ${problem}. Please check the settings.`);
            }
        }

        const observed = observedCfg.map(
            o => new ObservedBattery({ ...o, name: this.uniqueName(o.name, keep, used) }, this.cache),
        );
        for (const o of observed) {
            if (!o.measuresPower) {
                this.log.warn(
                    `${o.cfg.name}: no power data point - without it the other batteries cannot tell whether it charges or discharges right now. Please add it.`,
                );
            }
        }
        // Switched-off batteries are not controlled, but keep their objects (e.g. self test results) for later.
        const parked = disabledBatteryNames(cfg.batteries).map(n =>
            chooseDeviceIdName(n, this.FORBIDDEN_CHARS, keep, used),
        );
        await this.createObjects(
            drivers.map(d => d.name),
            cfg.useEvcc,
            observed.map(o => o.cfg.name),
            parked,
        );
        // Subscribed before reading: a stop by the external watchdog must not get lost while the adapter starts.
        await this.subscribeStatesAsync('control.*');
        await this.loadSettings();

        this.controller = new BatteryController(
            drivers,
            io,
            params,
            {
                gridStateId: cfg.gridStateId,
                gridInvert: cfg.gridInvert === true,
                evccBase: cfg.useEvcc ? (cfg.evccBase || '').trim().replace(/\.$/, '') : '',
                evccBatteryIndex: Number(cfg.evccBatteryIndex) > 0 ? Number(cfg.evccBatteryIndex) : 1,
                autoTune: cfg.autoTune !== false,
                onIntervalChange: ms => this.startCycleTimer(ms),
            },
            this.settings,
            (id, val) => this.publish(id, val),
            new Coordinator(observed),
        );
        await this.publishFailsafe(drivers);
        await this.trackForeignStates(this.controller.stateIds());
        this.foreignStatesRead = true;
        this.subscribeStates('devices.*.test.start');
        this.subscribeStates('devices.*.test.stop');
        await this.confirmTestButtons(drivers.map(d => d.name));
        await this.setupOwnBrokerControls();
        await this.checkCommandStates();
        await this.loadSelfTestResults(drivers.map(d => d.name));
        await this.discoverPacks();
        this.packTimer = this.setInterval(
            () => void this.discoverPacks().catch(e => this.log.debug(`Pack discovery failed: ${String(e)}`)),
            PACK_DISCOVERY_MS,
        );
        // Devices on an own broker name their packs only in their first report.
        if (this.zendureDrivers.some(d => d instanceof ZendureIotDriver)) {
            this.setTimeout(
                () => void this.discoverPacks().catch(e => this.log.debug(`Pack discovery failed: ${String(e)}`)),
                30_000,
            );
        }

        this.controller.start();
        this.log.info(
            `Starting with ${drivers.length} batter${drivers.length === 1 ? 'y' : 'ies'} (${drivers.map(d => d.name).join(', ')})${observed.length ? `, observing ${observed.map(o => o.cfg.name).join(', ')}` : ''}, cycle ${this.controller.intervalMs / 1000} s${cfg.useEvcc ? `, evcc at ${cfg.evccBase}` : ''}.`,
        );
        this.startCycleTimer(this.controller.intervalMs);
    }

    /**
     * (Re)starts the control cycle; the automatic tuning may change its time after a self test.
     *
     * @param ms cycle time
     */
    private startCycleTimer(ms: number): void {
        if (!this.controller) {
            // Still starting: the timer is created with the tuned time after controller.start().
            return;
        }
        if (this.cycleTimer) {
            this.clearInterval(this.cycleTimer);
        }
        this.cycleTimer = this.setInterval(() => {
            this.controller?.cycle();
            this.heartbeat();
        }, ms);
    }

    /**
     * Publishes in info.failsafe what an external watchdog must send to set every battery to 0 W when
     * info.heartbeat stops. Built from the drivers only, so new battery types are covered automatically.
     *
     * @param drivers all batteries
     */
    private async publishFailsafe(drivers: BatteryDriver[]): Promise<void> {
        const plan = failsafePlan(drivers);
        await this.setState('info.failsafe', JSON.stringify(plan), true);
        const outside = plan.other.filter(o => !o.revertsByItself).map(o => o.battery);
        if (outside.length) {
            this.log.debug(
                `External watchdog: ${outside.join(', ')} cannot be set to 0 W via MQTT - only the adapter itself can stop ${outside.length === 1 ? 'it' : 'them'}.`,
            );
        }
    }

    /**
     * Writes info.heartbeat (time of the last cycle that controlled the batteries), at most every HEARTBEAT_MS. It
     * stops while the control is off or failing, so an external watchdog (e.g. on another server, via MQTT) can set
     * the batteries to 0 W when the adapter, the host or the connection fails.
     */
    private heartbeat(): void {
        const ts = this.controller?.lastControlMs ?? 0;
        if (ts > 0 && ts - this.heartbeatMs >= HEARTBEAT_MS) {
            this.heartbeatMs = ts;
            this.setState('info.heartbeat', ts, true).catch(() => undefined);
        }
    }

    /**
     * 0.5.0 joined the lists "Zendure" and "Other batteries" into one list. Copies the old lists once and saves
     * them as the new list; saving restarts the instance. The old lists stay, so a downgrade still works.
     *
     * @returns true if the settings were changed (the instance restarts, nothing else to do)
     */
    private async migrateSettings(): Promise<boolean> {
        const cfg = this.config;
        if (cfg.batteriesMigrated || cfg.batteries?.length) {
            return false;
        }
        const batteries = migrateBatteries(cfg.zendureDevices, cfg.genericDevices);
        if (!batteries.length) {
            return false;
        }
        this.log.info(
            `Settings: ${batteries.length} batter${batteries.length === 1 ? 'y' : 'ies'} moved to the new tab "Batteries" (${batteries.map(b => b.name).join(', ')}) - the instance restarts.`,
        );
        await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
            native: { batteries, batteriesMigrated: true },
        });
        return true;
    }

    /**
     * Checks the settings.
     *
     * @param zendure enabled Zendure devices
     * @param generic enabled generic devices
     * @param observed enabled batteries that regulate themselves
     * @returns problems found, empty if everything is fine
     */
    private validate(
        zendure: ZendureDeviceConfig[],
        generic: GenericDeviceConfig[],
        observed: ObservedConfig[] = [],
    ): string[] {
        const p: string[] = [];
        if (!this.config.gridStateId) {
            p.push('no grid meter selected');
        }
        if (zendure.length + generic.length === 0) {
            // Entries that exist but are not ticked "Active" are the usual cause - name them instead of
            // reporting "no battery", which made testers look for a missing entry.
            const off = (this.config.batteries ?? []).filter(d => d.enabled === false).map(d => `"${d.name || '?'}"`);
            p.push(
                off.length
                    ? `no active battery - ${off.join(', ')} ${off.length === 1 ? 'is' : 'are'} switched off (tick "Include this battery")`
                    : 'no battery configured',
            );
        }
        zendure.forEach((d, i) => {
            if (!d.mqttBase || !d.deviceId) {
                p.push(`Zendure device ${i + 1} (${d.name || '?'}): please choose the device`);
            }
        });
        // The settings page lists the batteries as accordion, which cannot check uniqueness itself. One device chosen
        // twice would mean two controls on one battery.
        const seen = new Set<string>();
        zendure.forEach((d, i) => {
            const key = `${d.mqttBase}.${d.deviceId}`;
            if (d.mqttBase && d.deviceId && seen.has(key)) {
                p.push(`Zendure device ${i + 1} (${d.name || '?'}): this device is chosen twice`);
            }
            seen.add(key);
        });
        generic.forEach((d, i) => {
            const label = `battery ${i + 1} (${d.name || '?'})`;
            if (!d.socId) {
                p.push(`${label}: state of charge state is required`);
            }
            if (d.setpointMode === 'split' ? !d.chargeId || !d.dischargeId : !d.setpointId) {
                p.push(`${label}: setpoint state(s) required`);
            }
            if (!(d.maxChargeW > 0) && !(d.maxDischargeW > 0)) {
                p.push(`${label}: maximum charge or discharge power required`);
            }
            // Hidden fields keep old values, so only the ids of the chosen mode count.
            const active = (g: GenericDeviceConfig): string[] =>
                g.setpointMode === 'split' ? [g.chargeId, g.dischargeId] : [g.setpointId];
            if (active(d).some(id => id && generic.some((o, j) => j < i && active(o).includes(id)))) {
                p.push(`${label}: its setpoint is already used by another battery`);
            }
        });
        observed.forEach((o, i) => {
            const label = `observed battery ${i + 1} (${o.name || '?'})`;
            if (!o.socId) {
                p.push(`${label}: state of charge state is required`);
            }
            if (!(o.chargeFromSoc > o.dischargeAtSoc + o.hysteresis)) {
                p.push(`${label}: "charge others from" must be higher than "discharge others at" plus the hysteresis`);
            }
        });
        if (observed.length && zendure.length + generic.length === 0) {
            p.push('a battery that regulates itself needs at least one battery the adapter controls');
        }
        if (this.config.useEvcc && !this.config.evccBase) {
            p.push('evcc is enabled, but its MQTT folder is missing');
        }
        return p;
    }

    /**
     * @param raw configured name
     * @param keep id parts of the batteries that already exist in the object tree
     * @param used names already given
     * @returns a name usable as object id, unique within this instance
     */
    private uniqueName(raw: string, keep: Set<string>, used: Set<string>): string {
        const name = chooseDeviceIdName(raw, this.FORBIDDEN_CHARS, keep, used);
        this.deviceNames.set(raw.trim(), name);
        return name;
    }

    /**
     * @returns id parts of the batteries that already exist in the object tree (devices.<name>)
     */
    private async existingDevices(): Promise<Set<string>> {
        const prefix = `${this.namespace}.devices.`;
        const keep = new Set<string>();
        // Batteries are device objects; versions before 0.3.2 created them as channels.
        for (const type of ['device', 'channel'] as const) {
            const rows = await this.getObjectViewAsync('system', type, {
                startkey: prefix,
                endkey: `${prefix}\u9999`,
            });
            for (const row of rows.rows) {
                const name = row.id.substring(prefix.length);
                if (!name.includes('.')) {
                    keep.add(name);
                }
            }
        }
        return keep;
    }

    /**
     * Creates the own objects and removes those of devices that are no longer configured.
     *
     * @param names device names
     * @param useEvcc whether the evcc states are needed
     * @param observedNames names of the batteries that regulate themselves
     * @param parkedNames names of switched-off batteries: their objects are kept, but not created
     */
    private async createObjects(
        names: string[],
        useEvcc: boolean,
        observedNames: string[] = [],
        parkedNames: string[] = [],
    ): Promise<void> {
        const channels: [string, Name][] = [
            [
                'control',
                {
                    en: 'Control',
                    de: 'Steuerung',
                    ru: 'Управление',
                    pt: 'Controlo',
                    nl: 'Regeling',
                    fr: 'Régulation',
                    it: 'Regolazione',
                    es: 'Control',
                    pl: 'Regulacja',
                    uk: 'Керування',
                    'zh-cn': '控制',
                },
            ],
            [
                'status',
                {
                    en: 'Status',
                    de: 'Status',
                    ru: 'Статус',
                    pt: 'Estado',
                    nl: 'Status',
                    fr: 'Statut',
                    it: 'Stato',
                    es: 'Estado',
                    pl: 'Status',
                    uk: 'Статус',
                    'zh-cn': '状态',
                },
            ],
            [
                'devices',
                {
                    en: 'Batteries',
                    de: 'Akkus',
                    ru: 'Аккумуляторы',
                    pt: 'Baterias',
                    nl: 'Batterijen',
                    fr: 'Batteries',
                    it: 'Batterie',
                    es: 'Baterías',
                    pl: 'Akumulatory',
                    uk: 'Акумулятори',
                    'zh-cn': '电池',
                },
            ],
        ];
        if (useEvcc) {
            channels.push([
                'evcc',
                {
                    en: 'Values for evcc (one virtual battery)',
                    de: 'Werte für evcc (ein virtueller Akku)',
                    ru: 'Значения для evcc (один виртуальный аккумулятор)',
                    pt: 'Valores para o evcc (uma bateria virtual)',
                    nl: 'Waarden voor evcc (één virtuele batterij)',
                    fr: 'Valeurs pour evcc (une batterie virtuelle)',
                    it: 'Valori per evcc (una batteria virtuale)',
                    es: 'Valores para evcc (una batería virtual)',
                    pl: 'Wartości dla evcc (jeden wirtualny akumulator)',
                    uk: 'Значення для evcc (один віртуальний акумулятор)',
                    'zh-cn': '供 evcc 使用的数值（一个虚拟电池）',
                },
            ]);
        }
        for (const [id, name] of channels) {
            // "devices" holds one device object per battery, so it is a folder (ioBroker object hierarchy).
            await this.extendObject(id, {
                type: id === 'devices' ? 'folder' : 'channel',
                common: { name },
                native: {},
            });
        }
        for (const name of observedNames) {
            await this.extendObject(`devices.${name}`, { type: 'device', common: { name }, native: {} });
        }
        for (const name of names) {
            await this.extendObject(`devices.${name}`, { type: 'device', common: { name }, native: {} });
            await this.extendObject(`devices.${name}.test`, {
                type: 'channel',
                common: {
                    // The stored results give the control tuning after a restart, so the name warns against deleting.
                    name: {
                        en: 'Self test (results are needed by the control, do not delete)',
                        de: 'Einmessen (Ergebnisse werden für die Regelung gebraucht, nicht löschen)',
                        ru: 'Самопроверка (результаты нужны для регулирования, не удалять)',
                        pt: 'Autoteste (resultados necessários ao controlo, não apagar)',
                        nl: 'Zelftest (resultaten nodig voor de regeling, niet verwijderen)',
                        fr: 'Autotest (résultats nécessaires à la régulation, ne pas supprimer)',
                        it: 'Autotest (risultati necessari alla regolazione, non eliminare)',
                        es: 'Autoprueba (resultados necesarios para el control, no borrar)',
                        pl: 'Autotest (wyniki potrzebne do regulacji, nie usuwać)',
                        uk: 'Самоперевірка (результати потрібні для регулювання, не видаляти)',
                        'zh-cn': '自检（控制需要这些结果，请勿删除）',
                    },
                },
                native: {},
            });
        }
        const all = [
            ...this.zendureDrivers.flatMap(d => zendureInfoStates(d.name)),
            ...this.zendureDrivers.filter(d => d.probesMinPower).flatMap(d => minPowerStates(d.name)),
            ...CONTROL_STATES,
            ...STATUS_STATES,
            ...(useEvcc ? EVCC_STATES : []),
            ...names.flatMap(deviceStates),
            ...observedNames.flatMap(observedStates),
        ];
        await this.createStates(all);
        // Remove the objects of devices that were deleted in the settings, and the evcc folder without evcc.
        // Batteries are device objects; versions before 0.3.2 created them as channels.
        for (const type of ['device', 'channel'] as const) {
            const existing = await this.getObjectViewAsync('system', type, {
                startkey: `${this.namespace}.devices.`,
                endkey: `${this.namespace}.devices.\u9999`,
            });
            const found = existing.rows
                .map(row => row.id.substring(`${this.namespace}.devices.`.length))
                .filter(name => !name.includes('.'));
            for (const name of unusedDevices(found, [...names, ...observedNames, ...parkedNames])) {
                await this.removeUnused(`devices.${name}`, `battery "${name}" (no longer in the settings)`);
            }
            // A switched-off battery is not updated any more: no old power or "ready" that looks like a current value.
            for (const name of found.filter(n => parkedNames.includes(n))) {
                for (const [id, val] of [
                    [`devices.${name}.status`, 'switched off'],
                    [`devices.${name}.power`, 0],
                ] as [string, ioBroker.StateValue][]) {
                    if (await this.getObjectAsync(id)) {
                        await this.setState(id, val, true);
                    }
                }
            }
        }
        if (!useEvcc && (await this.getObjectAsync('evcc'))) {
            await this.removeUnused('evcc', 'evcc values (evcc is switched off)');
        }
        // Only in 0.9.0/0.9.1: the values are part of status.tuning, separate states were one too many.
        for (const id of ['status.deadband', 'status.interval']) {
            const o = await this.getObjectAsync(id);
            if (o && !Object.keys(o.common?.custom ?? {}).length) {
                await this.delObjectAsync(id);
            }
        }
    }

    /**
     * Deletes an object tree that is no longer used - unless one of its states has settings of other adapters
     * (history, alias ... in common.custom). Those would be lost for good, so the tree is kept with a warning.
     *
     * @param id own object id (without namespace)
     * @param what description for the log
     */
    private async removeUnused(id: string, what: string): Promise<void> {
        const full = `${this.namespace}.${id}`;
        const states = await this.getObjectViewAsync('system', 'state', {
            startkey: `${full}.`,
            endkey: `${full}.\u9999`,
        });
        const custom = states.rows.find(r => Object.keys(r.value?.common?.custom ?? {}).length > 0);
        if (custom) {
            this.log.warn(
                `Kept the states of ${what}: ${custom.id} has settings of other adapters (e.g. history). Delete the objects yourself if they are no longer needed.`,
            );
            return;
        }
        await this.delObjectAsync(id, { recursive: true });
        this.log.info(`Removed the states of ${what}.`);
    }

    /**
     * Creates or updates own states.
     *
     * @param states definitions
     */
    private async createStates(states: OwnState[]): Promise<void> {
        for (const s of states) {
            const common: Partial<ioBroker.StateCommon> = {
                name: s.name,
                type: s.type,
                role: s.role,
                // Buttons are write-only by convention.
                read: !s.role.startsWith('button'),
                write: !!s.write,
            };
            if (s.unit) {
                common.unit = s.unit;
            }
            if (s.def !== undefined) {
                common.def = s.def;
            }
            if (s.min !== undefined) {
                common.min = s.min;
            }
            if (s.max !== undefined) {
                common.max = s.max;
            }
            if (s.states) {
                common.states = s.states;
            }
            await this.extendObject(s.id, { type: 'state', common, native: {} });
        }
    }

    /**
     * Creates the control states of the devices on an own broker and fills properties and controls from their
     * reports.
     */
    private async setupOwnBrokerControls(): Promise<void> {
        const iot = this.zendureDrivers.filter((d): d is ZendureIotDriver => d instanceof ZendureIotDriver);
        for (const d of iot) {
            const b = `devices.${d.name}`;
            await this.extendObject(`${b}.properties`, {
                type: 'channel',
                common: {
                    name: {
                        en: 'Values of the device',
                        de: 'Werte des Geräts',
                        ru: 'Значения устройства',
                        pt: 'Valores do dispositivo',
                        nl: 'Waarden van het apparaat',
                        fr: "Valeurs de l'appareil",
                        it: 'Valori del dispositivo',
                        es: 'Valores del dispositivo',
                        pl: 'Wartości urządzenia',
                        uk: 'Значення пристрою',
                        'zh-cn': '设备数值',
                    },
                },
                native: {},
            });
            await this.extendObject(`${b}.control`, {
                type: 'channel',
                common: {
                    name: {
                        en: 'Device settings',
                        de: 'Geräte-Einstellungen',
                        ru: 'Настройки устройства',
                        pt: 'Definições do dispositivo',
                        nl: 'Apparaatinstellingen',
                        fr: "Paramètres de l'appareil",
                        it: 'Impostazioni del dispositivo',
                        es: 'Ajustes del dispositivo',
                        pl: 'Ustawienia urządzenia',
                        uk: 'Налаштування пристрою',
                        'zh-cn': '设备设置',
                    },
                },
                native: {},
            });
            for (const def of CONTROLS) {
                // An existing name stays: it may be changed by the user or known from an older version.
                await this.extendObject(
                    `${b}.control.${def.key}`,
                    { type: 'state', common: controlCommon(def), native: {} },
                    { preserve: { common: ['name'] } },
                );
            }
            d.onProperties(props => {
                // Serialized: object creation is async, the reports come every few seconds.
                this.propertyChain = this.propertyChain
                    .then(() => this.updateProperties(d, props))
                    .catch((e: unknown) =>
                        this.log.debug(
                            `${d.name}: properties not written: ${e instanceof Error ? e.message : String(e)}`,
                        ),
                    );
            });
        }
        // Always subscribed: a switched-off battery keeps its objects, and a command there needs an answer too.
        await this.subscribeStatesAsync('devices.*.control.*');
        // Commands written while the adapter was stopped are not sent late; the next report shows the real value.
        const stored = await this.findForeignStates(`${this.namespace}.devices.*.control.*`);
        for (const [id, st] of Object.entries(stored)) {
            const rel = id.substring(this.namespace.length + 1);
            if (!st.ack && !this.unconfirmed.has(rel) && CONTROLS.some(c => rel.endsWith(`.control.${c.key}`))) {
                this.publish(rel, null);
            }
        }
    }

    /**
     * Writes the reported values of a device on an own broker into devices.<name>.properties and .control.
     *
     * @param d driver
     * @param props all properties seen so far
     */
    private async updateProperties(d: ZendureIotDriver, props: ReadonlyMap<string, unknown>): Promise<void> {
        const b = `devices.${d.name}`;
        for (const [key, raw] of props) {
            const val = displayValue(key, raw);
            if (val === undefined) {
                continue;
            }
            // The keys come from the device; only plain characters go into the object id.
            const id = `${b}.properties.${key.replace(/[^A-Za-z0-9_-]/g, '_')}`;
            if (!this.propertyObjects.has(id)) {
                await this.extendObject(id, { type: 'state', common: propertyCommon(key, raw), native: {} });
                this.propertyObjects.add(id);
            }
            this.publish(id, val);
        }
        for (const def of CONTROLS) {
            const val = controlValue(def, props);
            if (val !== undefined) {
                this.stopWaiting(`${b}.control.${def.key}`);
                this.publish(`${b}.control.${def.key}`, val);
            }
        }
    }

    /**
     * A user changed a device setting of a device on an own broker.
     *
     * @param id full state id
     * @param name device name
     * @param key control name
     * @param val written value
     */
    private onControlWrite(id: string, name: string, key: string, val: ioBroker.StateValue): void {
        const def = CONTROLS.find(c => c.key === key);
        if (!def) {
            return;
        }
        const d = this.zendureDrivers.find(
            (z): z is ZendureIotDriver => z instanceof ZendureIotDriver && z.name === name,
        );
        const rel = id.substring(this.namespace.length + 1);
        // The next report confirms the value (or shows that the device did not take it).
        this.ownValues.delete(rel);
        this.stopWaiting(rel);
        // Every command gets an answer: the last reported value, null if the device has not reported one.
        const restore = (): void => this.publish(rel, (d ? controlValue(def, d.properties()) : null) ?? null);
        const reject = (why: string): void => {
            this.log.warn(`${name}: ${key} not sent - ${why}.`);
            restore();
        };
        if (!d) {
            reject('the battery is switched off in the settings or not connected via an own MQTT broker');
            return;
        }
        // Two controllers on one battery would work against each other.
        if (def.locked && this.settings.enabled) {
            reject('only possible while the control is off (control.enabled = false)');
            return;
        }
        const v = deviceValue(def, val);
        if (typeof v === 'string') {
            reject(v);
            return;
        }
        this.log.info(`${name}: ${key} set to ${String(val)} by hand.`);
        if (key === 'setAutoInputOutputLimit') {
            d.manualPower(v);
        } else {
            d.writeProperties({ [key]: v });
        }
        const unreported = unreportedValue(def, v, d.properties());
        if (unreported !== undefined) {
            this.publish(rel, unreported);
            return;
        }
        this.unconfirmed.set(
            rel,
            this.setTimeout(() => {
                this.unconfirmed.delete(rel);
                this.log.warn(
                    `${name}: ${key} was not confirmed by the device - please check its connection to the MQTT broker.`,
                );
                restore();
            }, CONTROL_CONFIRM_MS),
        );
    }

    /**
     * A device setting got its answer, or a newer command replaces it.
     *
     * @param rel relative id of the control state
     */
    private stopWaiting(rel: string): void {
        this.clearTimeout(this.unconfirmed.get(rel));
        this.unconfirmed.delete(rel);
    }

    /**
     * Finds the battery packs of the Zendure devices in the MQTT discovery of the app, creates their states and
     * removes those of packs that are gone.
     */
    private async discoverPacks(): Promise<void> {
        for (const d of this.zendureDrivers) {
            try {
                const sns =
                    d instanceof ZendureIotDriver
                        ? d.reportedPacks()
                        : packsFromDiscovery(await this.findForeignStates(d.packDiscoveryPattern), d.deviceId);
                if (sns.join(',') === d.packs.join(',')) {
                    continue;
                }
                this.log.info(
                    `${d.name}: ${sns.length} battery pack(s) found${sns.length ? ` (${sns.join(', ')})` : ''}.`,
                );
                if (sns.length) {
                    await this.extendObject(`devices.${d.name}.packs`, {
                        type: 'folder',
                        common: {
                            name: {
                                en: 'Battery packs',
                                de: 'Akkupacks',
                                ru: 'Аккумуляторные блоки',
                                pt: 'Packs de bateria',
                                nl: 'Batterijpakketten',
                                fr: 'Packs de batterie',
                                it: 'Pacchi batteria',
                                es: 'Paquetes de batería',
                                pl: 'Pakiety akumulatorów',
                                uk: 'Акумуляторні блоки',
                                'zh-cn': '电池包',
                            },
                        },
                        native: {},
                    });
                }
                for (const sn of sns) {
                    await this.extendObject(`devices.${d.name}.packs.${sn}`, {
                        type: 'channel',
                        common: { name: sn },
                        native: {},
                    });
                    await this.createStates(packStates(d.name, sn));
                }
                // Only now the controller sees the packs: their values are written every cycle and need the objects.
                d.setPacks(sns);
                // Packs that no longer belong to the device (replaced, moved to another device).
                const base = `${this.namespace}.devices.${d.name}.packs.`;
                const existing = await this.getObjectViewAsync('system', 'channel', {
                    startkey: base,
                    endkey: `${base}\u9999`,
                });
                for (const row of existing.rows) {
                    const sn = row.id.substring(base.length);
                    if (!sn.includes('.') && !sns.includes(sn)) {
                        await this.removeUnused(
                            row.id.substring(this.namespace.length + 1),
                            `battery pack ${sn} of ${d.name} (no longer reported)`,
                        );
                        this.ownValues.forEach((_, key) => key.includes(`.packs.${sn}.`) && this.ownValues.delete(key));
                    }
                }
                await this.trackForeignStates(d.packStateIds());
            } catch (e) {
                this.log.debug(`Pack discovery of ${d.name} failed: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
    }

    /**
     * "Self test" button of a battery entry in the settings: requests the self test of the saved battery.
     *
     * @param msg jsonData of the button ({ name })
     * @returns result text for the settings page
     */
    private selfTestFromSettings(msg: unknown): { result: string; args: string[] } {
        const n = (msg as { name?: unknown } | undefined)?.name;
        const raw = typeof n === 'string' ? n.trim() : '';
        const name = this.deviceNames.get(raw);
        if (!this.controller || !name || !this.controller.hasDevice(name)) {
            return { result: 'result_selfTestUnknown', args: [] };
        }
        if (!this.controller.enabled) {
            return { result: 'result_selfTestControlOff', args: [] };
        }
        this.controller.requestSelfTest(name);
        return { result: 'result_selfTestRequested', args: [name] };
    }

    /**
     * Gives the self test buttons a confirmed value. Admin shows a button in red as long as its state has no
     * confirmed value (never pressed, or pressed while the adapter was stopped), which looks like a running test.
     * Written here and not as `common.def`: js-controller marks default values as substitute, shown in orange.
     *
     * @param names device names
     */
    private async confirmTestButtons(names: string[]): Promise<void> {
        for (const id of names.flatMap(n => [`devices.${n}.test.start`, `devices.${n}.test.stop`])) {
            if (!(await this.getStateAsync(id))?.ack) {
                await this.setState(id, false, true);
            }
        }
    }

    /**
     * Reads the stored self test results, so the tuning is known right after a restart.
     *
     * @param names device names
     */
    private async loadSelfTestResults(names: string[]): Promise<void> {
        for (const name of names) {
            const b = `devices.${name}.test`;
            const num = async (id: string): Promise<number> => Number((await this.getStateAsync(`${b}.${id}`))?.val);
            const responseTimeS = await num('responseTime');
            if (!(responseTimeS > 0)) {
                continue;
            }
            this.controller?.setSelfTestResult(name, {
                deadTimeS: await num('deadTime'),
                responseTimeS,
                settleTimeS: await num('settleTime'),
                gainPct: await num('gain'),
                stepW: await num('stepPower'),
                // Missing (older self test, other device types): NaN = default minimum.
                minChargeW: await num('minCharge'),
                minDischargeW: await num('minDischarge'),
                // Missing (older self test): 0 or NaN = unknown, the settings apply.
                meterNoiseW: await num('meterNoise'),
                meterIntervalS: await num('meterInterval'),
            });
        }
    }

    /** Reads the control states into the runtime settings; missing values get their default. */
    private async loadSettings(): Promise<void> {
        for (const s of CONTROL_STATES) {
            const st = await this.getStateAsync(s.id);
            if (this.changedSettings.has(s.id)) {
                // Changed just now: onStateChange has already taken and confirmed the newer value.
                continue;
            }
            if (st?.val === null || st?.val === undefined) {
                this.applySetting(s.id, s.def ?? null);
                await this.setState(s.id, s.def ?? null, true);
                continue;
            }
            const stored = this.applySetting(s.id, st.val);
            if (stored !== undefined && (!st.ack || stored !== st.val)) {
                // Written while the adapter was stopped: confirmed like any other command (with the clamped value).
                await this.setState(s.id, stored, true);
            }
        }
    }

    /**
     * @param id relative id, e.g. "control.enabled"
     * @returns the current runtime value of a control state, undefined if the id is unknown
     */
    private settingValue(id: string): ioBroker.StateValue | undefined {
        switch (id) {
            case 'control.enabled':
                return this.settings.enabled;
            case 'control.externalStop':
                return this.settings.externalStop === true;
            case 'control.followOptimizer':
                return this.settings.followOptimizer;
            case 'control.switchThreshold':
                return this.settings.switchThresholdW;
            case 'control.evccMode':
                return this.settings.evccMode;
            default:
                return undefined;
        }
    }

    /**
     * Applies a control state to the runtime settings.
     *
     * @param id relative id, e.g. "control.enabled"
     * @param val value
     * @returns the value as stored (after clamping), undefined if the id is unknown
     */
    private applySetting(id: string, val: ioBroker.StateValue): ioBroker.StateValue | undefined {
        switch (id) {
            case 'control.enabled':
                this.settings.enabled = parseSwitch(val);
                return this.settings.enabled;
            case 'control.externalStop':
                this.settings.externalStop = parseSwitch(val);
                return this.settings.externalStop;
            case 'control.followOptimizer':
                this.settings.followOptimizer = parseSwitch(val);
                return this.settings.followOptimizer;
            case 'control.switchThreshold':
                this.settings.switchThresholdW = parseSwitchThreshold(val);
                return this.settings.switchThresholdW;
            case 'control.evccMode':
                this.settings.evccMode = parseEvccMode(val);
                return this.settings.evccMode;
            default:
                return undefined;
        }
    }

    /**
     * Subscribes the foreign states and reads their current values into the cache.
     *
     * @param ids state ids
     */
    private async trackForeignStates(ids: string[]): Promise<void> {
        const unique = [...new Set(ids.filter(id => !!id))];
        for (const id of unique) {
            await this.subscribeForeignStatesAsync(id);
        }
        // Read in blocks to keep single DB requests small.
        for (let i = 0; i < unique.length; i += 50) {
            const block = unique.slice(i, i + 50);
            const states = await this.getForeignStatesAsync(block);
            for (const id of block) {
                this.cache.update(id, states[id]);
            }
        }
    }

    /**
     * Warns about Zendure command states the MQTT adapter has not created. The adapter then publishes the command
     * itself, but in the field a device stayed in "Input mode" until the topic of acMode.set was created (issue #2).
     */
    private async checkCommandStates(): Promise<void> {
        for (const d of this.zendureDrivers) {
            const missing: string[] = [];
            for (const id of d.commandStateIds()) {
                if (!(await this.getForeignObjectAsync(id))) {
                    missing.push(id.split('.').slice(2).join('/'));
                }
            }
            if (missing.length) {
                this.log.warn(
                    `${d.name}: the MQTT adapter has no state for ${missing.join(', ')}. If the device does not follow a command (e.g. stays in "Input mode"), enter these topics in the MQTT instance under "Create topics at start" (MQTT adapter 9.5.0 or newer).`,
                );
            }
        }
    }

    /**
     * Writes a foreign state as command. The write is not awaited (the cycle must not block), but tracked so the
     * last 0 W commands are still sent when the adapter stops.
     *
     * @param id full state id
     * @param val value
     */
    private writeForeign(id: string, val: ioBroker.StateValue): void {
        // Without object nothing is written: the cache must not show the value as set, so the driver sends it again
        // in every cycle and the battery follows as soon as the object exists.
        if (!this.missingObjects.has(id)) {
            this.cache.setLocal(id, val);
        }
        const p: Promise<unknown> = this.writeOrPublish(id, val)
            .catch((e: unknown) =>
                this.log.warn(`Could not write ${id}: ${e instanceof Error ? e.message : String(e)}`),
            )
            .finally(() => this.pendingWrites.delete(p));
        this.pendingWrites.add(p);
    }

    /**
     * Writes a foreign state, or publishes it directly if its object does not exist.
     *
     * The MQTT adapter as client only creates objects for topics it receives. The command topics of a Zendure
     * device (…/set) are never received, so their objects are missing and a written state would not be published
     * (seen at a broker that the device reports to directly). In that case the value goes out via the MQTT adapter's
     * sendMessage2Client, with the topic taken from the state id.
     *
     * For other adapters there is no such way: a state without object would only be stored, never reach the battery.
     * It is not written, but looked for again with every command.
     *
     * @param id full state id
     * @param val value
     */
    private async writeOrPublish(id: string, val: ioBroker.StateValue): Promise<void> {
        let type = this.foreignObjectKnown.get(id);
        if (type === undefined) {
            const obj = await this.getForeignObjectAsync(id);
            type = obj ? ((obj.common as { type?: ioBroker.CommonType } | undefined)?.type ?? 'mixed') : 'missing';
            this.foreignObjectKnown.set(id, type);
        }
        const target = mqttPublishTarget(id, type);
        if (!target) {
            if (type === 'missing') {
                this.foreignObjectKnown.delete(id);
                if (!this.missingObjects.has(id)) {
                    this.missingObjects.add(id);
                    this.cache.update(id, null);
                    this.log.warn(
                        `The state ${id} does not exist - the battery it belongs to cannot be controlled. Please check the data points in the settings.`,
                    );
                }
                return;
            }
            if (this.missingObjects.delete(id)) {
                this.cache.setLocal(id, val);
                this.log.info(`The state ${id} exists now and is written again.`);
            }
            await this.setForeignStateAsync(id, asStateType(val, type), false);
            return;
        }
        this.sendTo(target.instance, 'sendMessage2Client', {
            topic: target.topic,
            message: String(val),
            retain: false,
        });
    }

    /**
     * Writes an own state only when the value changed (the cycle runs every 2 s).
     *
     * @param id relative id
     * @param val value
     */
    private publish(id: string, val: ioBroker.StateValue): void {
        // Without evcc the evcc.* objects are not created; the controller still computes the sums.
        if (!this.config.useEvcc && id.startsWith('evcc.')) {
            return;
        }
        const key = String(val);
        if (this.ownValues.get(id) === key) {
            return;
        }
        this.ownValues.set(id, key);
        this.setState(id, val, true).catch((e: unknown) => {
            this.ownValues.delete(id);
            this.log.debug(`Could not write ${id}: ${e instanceof Error ? e.message : String(e)}`);
        });
    }

    /**
     * Like findForeignStates, but by objects: also finds states that have no value yet (e.g. control states that
     * were never written).
     *
     * @param pattern id pattern with *
     * @returns matching state ids, each mapped to null
     */
    private async findForeignObjectIds(pattern: string): Promise<Record<string, null>> {
        const escaped = pattern.replace(/[.+?^$()|[\]\\{}]/g, '\\$&').replace(/\*/g, '.*');
        const re = new RegExp(`^${escaped}$`);
        const star = pattern.indexOf('*');
        const objs = await this.getForeignObjectsAsync(star < 0 ? pattern : `${pattern.substring(0, star)}*`, 'state');
        const result: Record<string, null> = {};
        for (const id of Object.keys(objs)) {
            if (re.test(id)) {
                result[id] = null;
            }
        }
        return result;
    }

    /**
     * Reads foreign states by a pattern with wildcards anywhere. getForeignStates only honours a wildcard at the
     * end (a pattern like "mqtt.2.homeassistant.sensor.*_socLevel.config" returns nothing), so the states are
     * read by the part before the first wildcard and filtered here. "mqtt.*." is resolved to the existing MQTT
     * instances first, so not all MQTT states of the system are read at once.
     *
     * @param pattern pattern, * = any characters
     * @returns matching states
     */
    private async findForeignStates(pattern: string): Promise<Record<string, ioBroker.State>> {
        const escaped = pattern.replace(/[.+?^$()|[\]\\{}]/g, '\\$&').replace(/\*/g, '.*');
        const re = new RegExp(`^${escaped}$`);
        let patterns = [pattern];
        const inst = /^([a-z0-9_-]+)\.\*\./.exec(pattern);
        if (inst) {
            const view = await this.getObjectViewAsync('system', 'instance', {
                startkey: `system.adapter.${inst[1]}.`,
                endkey: `system.adapter.${inst[1]}.\u9999`,
            });
            patterns = view.rows.map(
                r => `${r.id.substring('system.adapter.'.length)}.${pattern.substring(inst[0].length)}`,
            );
        }
        const result: Record<string, ioBroker.State> = {};
        for (const p of patterns) {
            const star = p.indexOf('*');
            const states = await this.getForeignStatesAsync(star < 0 ? p : `${p.substring(0, star)}*`);
            for (const [id, st] of Object.entries(states)) {
                if (st && re.test(id)) {
                    result[id] = st;
                }
            }
        }
        return result;
    }

    /** @returns logging with deduplication for controller and drivers */
    private createLog(): ControlLog {
        return {
            info: msg => this.log.info(msg),
            debugEnabled: () => this.log.level === 'debug' || this.log.level === 'silly',
            debug: (key, msg) => {
                if (this.log.level !== 'debug' && this.log.level !== 'silly') {
                    return;
                }
                if (this.debugLast.get(key) === msg) {
                    return;
                }
                this.debugLast.set(key, msg);
                this.log.debug(msg);
            },
            warn: (key, msg, resolved) => {
                const before = this.warnLast.get(key);
                if (before === msg) {
                    return;
                }
                this.warnLast.set(key, msg);
                if (msg) {
                    this.log.warn(msg);
                } else if (before !== undefined && resolved) {
                    this.log.info(resolved);
                }
            },
        };
    }

    /**
     * Answers the selection lists of the settings page.
     *
     * @param obj message from the settings page
     */
    private async onMessage(obj: ioBroker.Message): Promise<void> {
        if (!obj?.command || !obj.callback) {
            return;
        }
        let result: unknown = [];
        try {
            switch (obj.command) {
                case 'suggestGridMeter': {
                    // defaultSendTo of the grid field: only fills an empty field, null keeps the current value.
                    const msg = obj.message as { value?: unknown } | undefined;
                    const current = typeof msg?.value === 'string' ? msg.value.trim() : '';
                    result = current ? null : (pickGridMeter(await this.gridMeters())?.id ?? null);
                    break;
                }
                case 'findGridMeter':
                    result = await this.findGridMeter();
                    break;
                case 'getDevices': {
                    // Device list of a battery entry; what is searched depends on its type.
                    const type = asBatteryType((obj.message as { type?: unknown } | undefined)?.type);
                    result =
                        type === 'zendure'
                            ? await this.zendureDevices()
                            : type === 'custom' || type === 'observe'
                              ? []
                              : await this.presetDevices(type);
                    break;
                }
                case 'selfTest':
                    result = this.selfTestFromSettings(obj.message);
                    break;
                case 'testCharge':
                case 'testDischarge':
                    result = await this.directionTest(
                        obj.command === 'testCharge' ? 'charge' : 'discharge',
                        obj.message,
                    );
                    break;
                case 'suggestEvccBase': {
                    const msg = obj.message as { value?: unknown } | undefined;
                    const current = typeof msg?.value === 'string' ? msg.value.trim() : '';
                    const bases = current ? [] : evccChoices(await this.findForeignStates('mqtt.*.*.site.grid.power'));
                    result = bases.length === 1 ? bases[0]?.value : null;
                    break;
                }
                case 'getEvccBases':
                    result = evccChoices(await this.findForeignStates('mqtt.*.*.site.grid.power'));
                    break;
                case 'getEvccBatteries': {
                    const msg = obj.message as { base?: unknown } | undefined;
                    const base = typeof msg?.base === 'string' ? msg.base.trim().replace(/\.$/, '') : '';
                    if (base) {
                        result = evccBatteryChoices(
                            await this.getForeignStatesAsync(`${base}.site.battery.devices.*`),
                            base,
                        );
                    }
                    break;
                }
                default:
                    // Every message with a callback gets an answer, otherwise the sender waits for nothing.
                    result = { error: `Unknown command: ${obj.command}` };
                    break;
            }
        } catch (e) {
            this.log.debug(`${obj.command} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
        this.sendTo(obj.from, obj.command, result, obj.callback);
    }

    /**
     * Zendure devices for the device list: official local MQTT and devices on an own broker.
     *
     * @returns choices for the settings page
     */
    private async zendureDevices(): Promise<Choice[]> {
        // Timed because the own-broker search reads all states of every MQTT instance; on a small host with a busy
        // MQTT client this can be slow (debug log helps testers to report it).
        const started = Date.now();
        const devices = [
            ...zendureChoices(await this.findForeignStates('mqtt.*.homeassistant.select.*_acMode.config')),
            ...zendureIotChoices(await this.findForeignStates('mqtt.*.*.*.properties.report')),
        ];
        this.log.debug(
            `Zendure device search: ${devices.length} found in ${Date.now() - started} ms (${devices.map(d => d.label).join(', ') || '-'})`,
        );
        return devices;
    }

    /**
     * Reads the grid meters the settings page can offer.
     *
     * @returns meters, best first
     */
    private async gridMeters(): Promise<GridMeter[]> {
        const shelly = {
            ...(await this.findForeignStates('shelly.*.*.Total.InstantPower')),
            ...(await this.findForeignStates('shelly.*.*.EM*.TotalActivePower')),
        };
        const shellyNames: Record<string, ioBroker.State> = {};
        const nameIds = [...new Set(Object.keys(shelly).map(id => `${id.split('.').slice(0, 3).join('.')}.name`))];
        if (nameIds.length) {
            Object.assign(shellyNames, await this.getForeignStatesAsync(nameIds));
        }
        return gridMeterCandidates(
            {
                pulse: await this.findForeignStates('tibberlink.*.LocalPulse.*.Power'),
                smartmeter: await this.findForeignStates('smartmeter.*.1-0:16_7_0__255.value'),
                shelly,
                shellyNames,
                evcc: await this.findForeignStates('mqtt.*.*.site.grid.power'),
            },
            Date.now(),
        );
    }

    /**
     * @param preset preset id
     * @returns the devices of the preset for the settings page
     */
    private async presetDevices(preset: PresetId): Promise<Choice[]> {
        const pattern = presetPattern(preset);
        if (!presetNeedsAddresses(preset)) {
            return presetChoices(preset, await this.findForeignObjectIds(pattern));
        }
        // Registers found by their address: the objects carry it (native.address), the ids may not.
        const objs = await this.getForeignObjectsAsync(pattern, 'state');
        const found: Values = {};
        Object.keys(objs).forEach(id => (found[id] = null));
        return presetChoices(preset, found, modbusAddresses(objs));
    }

    /**
     * Reads the states a preset needs.
     *
     * @param preset preset id
     * @param device base id chosen on the settings page
     * @param objs state objects below the device, if already read
     * @returns the states, id -> state
     */
    private async presetValues(
        preset: PresetId,
        device: string,
        objs?: Record<string, ioBroker.Object>,
    ): Promise<Values> {
        // Objects first (states without a value yet count, e.g. a setpoint never written), then the values.
        const values: Values = objs
            ? Object.fromEntries(Object.keys(objs).map(id => [id, null]))
            : { ...(await this.findForeignObjectIds(`${device}.*`)) };
        Object.assign(values, await this.findForeignStates(`${device}.*`));
        for (const pattern of presetExtraPatterns(preset, device)) {
            Object.assign(values, await this.findForeignStates(pattern));
        }
        return values;
    }

    /**
     * @param device base id of a preset device
     * @param read state objects below the device, if already read
     * @returns the factor the device's adapter applies per state (modbus: native.factor), only where it is not 1
     */
    private async stateFactors(
        device: string,
        read?: Record<string, ioBroker.Object>,
    ): Promise<Record<string, number>> {
        const objs = read ?? (await this.getForeignObjectsAsync(`${device}.*`, 'state'));
        const formulas = await this.modbusFormulas(device);
        const out: Record<string, number> = {};
        for (const [id, o] of Object.entries(objs)) {
            const native = o?.native as
                | { factor?: unknown; formula?: unknown; regType?: unknown; address?: unknown; deviceId?: unknown }
                | undefined;
            const f = Number(native?.factor);
            if (Number.isFinite(f) && f !== 0 && f !== 1) {
                out[id] = f;
            } else if (
                (typeof native?.formula === 'string' && native.formula.trim() !== '') ||
                hasModbusFormula(id, native, formulas)
            ) {
                // A formula (e.g. "x * Math.pow(10, sf['40365'])") already scales the value - scaling it again
                // turned 9.2 % into 0.092 % in the field.
                out[id] = NaN;
            }
        }
        return out;
    }

    /**
     * The modbus adapter keeps the formula of a register only in its instance settings, not in the state object.
     *
     * @param device base id below a modbus instance (e.g. "modbus.1.holdingRegisters")
     * @returns the registers of the instance that have a formula, empty for other adapters
     */
    private async modbusFormulas(device: string): Promise<FormulaRegister[]> {
        const m = /^(modbus\.\d+)(\.|$)/.exec(device);
        if (!m) {
            return [];
        }
        const inst = await this.getForeignObjectAsync(`system.adapter.${m[1]}`);
        return modbusFormulaRegisters(inst?.native);
    }

    /**
     * @param id a foreign state id
     * @returns info.connection of the adapter instance the state belongs to, "" if it has none
     */
    private async connectionStateOf(id: string): Promise<string> {
        const instance = id.split('.').slice(0, 2).join('.');
        if (!/^[^.]+\.\d+$/.test(instance)) {
            return '';
        }
        const conn = `${instance}.info.connection`;
        return (await this.getForeignObjectAsync(conn)) ? conn : '';
    }

    /**
     * Reads what the setpoint data points chosen by the user accept (min, max, step of their objects). Only with
     * one state per direction: the range of a signed state differs per direction, and some adapters state a wrong one
     * there (e.g. min 0 although negative values are allowed).
     *
     * @param d battery with own data points
     * @returns limits per state id, only for states that have some
     */
    private async readLimits(
        d: Pick<GenericDeviceConfig, 'setpointMode' | 'chargeId' | 'dischargeId'>,
    ): Promise<Record<string, SetpointLimits>> {
        const out: Record<string, SetpointLimits> = {};
        if (d.setpointMode !== 'split') {
            return out;
        }
        for (const id of [d.chargeId, d.dischargeId].filter(id => !!id)) {
            const limits = setpointLimits((await this.getForeignObjectAsync(id))?.common as ioBroker.StateCommon);
            if (limits) {
                out[id] = limits;
            }
        }
        return out;
    }

    /**
     * @param socId state of charge of a battery that regulates itself
     * @returns factor for a SunSpec register of the modbus adapter (e.g. "…_ChaState" with "…_ChaState_SF" = -2), else 1
     */
    private async sunSpecSocScale(socId: string): Promise<number> {
        const m = /^(modbus\.\d+\..+)\.[^.]*?([A-Za-z][A-Za-z0-9]*)$/.exec(socId);
        if (!m) {
            return 1;
        }
        const folder = m[1];
        const values: Values = { ...(await this.findForeignStates(`${folder}.*`)) };
        return sunSpecScale(values, folder, socId, `${m[2]}_SF`, await this.stateFactors(folder));
    }

    /**
     * Fills the settings of a battery from its preset (if one is chosen).
     *
     * @param d battery settings as saved
     * @returns the settings to use, or an error, plus warnings
     */
    private async applyPreset(
        d: GenericDeviceConfig,
    ): Promise<{ config: GenericDeviceConfig; error?: string; warnings: string[] }> {
        const preset = asPreset(d.preset);
        if (!preset) {
            return { config: d, warnings: [] };
        }
        const device = (d.presetDevice ?? '').trim();
        if (!device) {
            return { config: d, error: 'no device chosen for the template', warnings: [] };
        }
        // The state objects below the device are read once for values, factors and modbus addresses.
        const objs = await this.getForeignObjectsAsync(`${device}.*`, 'state');
        const r = resolvePreset(
            preset,
            device,
            await this.presetValues(preset, device, objs),
            await this.stateFactors(device, objs),
            presetNeedsAddresses(preset) ? modbusAddresses(objs) : {},
        );
        return r.settings
            ? { config: { ...d, ...r.settings }, warnings: r.warnings }
            : { config: d, error: r.error, warnings: r.warnings };
    }

    /**
     * Test buttons of a battery (all types except Zendure): writes 100 W charge or discharge for 30 s, then 0 W, and judges the
     * direction by the measured power. Takes the unsaved values of the settings form. Only while the control is
     * off, so two writers never meet on one battery.
     *
     * @param direction charge or discharge
     * @param message the battery's settings from the form
     * @returns answer for the button (a result key of admin/i18n and its arguments)
     */
    private async directionTest(
        direction: TestDirection,
        message: unknown,
    ): Promise<{ result: string; args: string[] }> {
        const m = (message ?? {}) as Record<string, unknown>;
        const str = (k: string): string => (typeof m[k] === 'string' ? m[k].trim() : '');
        const bool = (k: string): boolean => m[k] === true || m[k] === 'true';
        const cfg: DirectionTestConfig = {
            setpointMode: str('setpointMode') === 'split' ? 'split' : 'signed',
            setpointId: str('setpointId'),
            setpointInvert: bool('setpointInvert'),
            chargeId: str('chargeId'),
            dischargeId: str('dischargeId'),
            powerId: str('powerId'),
            powerInvert: bool('powerInvert'),
            powerMode: str('type') === 'custom' && str('powerMode') === 'split' ? 'split' : 'signed',
            powerChargeId: str('powerChargeId'),
            powerDischargeId: str('powerDischargeId'),
            setpointUnit: str('setpointUnit') === 'percent' ? 'percent' : 'W',
            setpointRefW: Number(str('setpointRefW')) || 0,
        };
        // Before the control has started, settings.enabled is only the default: the state tells the real value.
        const phase: ControlPhase = this.controller ? 'running' : this.configIncomplete ? 'idle' : 'starting';
        const enabled = this.controller
            ? this.settings.enabled
            : (await this.getStateAsync('control.enabled'))?.val !== false;
        if (controlBlocksTest(phase, enabled)) {
            this.log.info(
                `Direction test (${direction}) not started: the control is running. Set control.enabled to false first.`,
            );
            return { result: 'result_testControlOn', args: [] };
        }
        const preset = asPreset(str('type'));
        if (preset) {
            const r = await this.applyPreset({ preset, presetDevice: str('device') } as GenericDeviceConfig);
            if (r.error) {
                return { result: 'result_testError', args: [r.error] };
            }
            Object.assign(cfg, r.config);
        } else {
            cfg.limits = await this.readLimits(cfg);
        }
        if (this.testRunning) {
            return { result: 'result_testBusy', args: [] };
        }
        const missing = missingSetpoint(cfg);
        if (missing) {
            return { result: missing, args: [] };
        }
        const powerIds = measuredPowerIds(cfg);
        const readPower = async (): Promise<number> => {
            const vals = new Map<string, number>();
            for (const id of powerIds) {
                const st = await this.getForeignStateAsync(id);
                vals.set(id, typeof st?.val === 'number' ? st.val : Number(st?.val));
            }
            // measuredPowerW already applies "invert", so judgeTest gets the power as + charge / − discharge.
            return measuredPowerW(cfg, id => vals.get(id) ?? NaN);
        };
        this.testRunning = true;
        this.testStop = stopWrites(cfg);
        const samples: number[] = [];
        try {
            const before = await readPower();
            this.log.info(
                `Direction test (${direction}) started: ${testPowerW(cfg, direction)} W for ${TEST_DURATION_MS / 1000} s.`,
            );
            const write = async (): Promise<void> => {
                for (const [id, val] of testWrites(cfg, direction)) {
                    await this.writeOrPublish(id, val);
                    await this.delay(TEST_WRITE_GAP_MS);
                }
            };
            await write();
            for (let t = 1000; t <= TEST_DURATION_MS; t += 1000) {
                await this.delay(1000);
                samples.push(await readPower());
                // One lost command must not fail the test; the control repeats its commands as well.
                if (
                    t === TEST_REPEAT_MS &&
                    powerIds.length &&
                    judgeTest(direction, before, samples, false) === 'none'
                ) {
                    await write();
                }
            }
            if (!powerIds.length) {
                return { result: 'result_testNoPower', args: [] };
            }
            const verdict = judgeTest(direction, before, samples, false);
            const measured = samples.filter(Number.isFinite);
            this.log.info(
                `Direction test (${direction}) result: ${verdict}. Measured power (+ charge / - discharge): ${Number.isFinite(before) ? `${Math.round(before)} W before, ` : ''}${measured.length ? `${Math.round(Math.min(...measured))} to ${Math.round(Math.max(...measured))} W during the test` : 'no value'}.`,
            );
            return { result: `result_test_${verdict}`, args: [] };
        } catch (e) {
            this.log.warn(`Direction test failed: ${e instanceof Error ? e.message : String(e)}`);
            return { result: 'result_testError', args: [e instanceof Error ? e.message : String(e)] };
        } finally {
            // Always back to 0 W, also after an error.
            for (const [id, val] of stopWrites(cfg)) {
                await this.writeOrPublish(id, val).catch(() => undefined);
            }
            this.testStop = undefined;
            this.testRunning = false;
        }
    }

    /**
     * Button "find grid meter" of the settings page: enters the meter if the choice is unambiguous, otherwise
     * lists what was found. The texts are keys of admin/i18n (result of the sendTo button).
     *
     * @returns answer for the button
     */
    private async findGridMeter(): Promise<{ result: string; args: string[]; native?: { gridStateId: string } }> {
        const meters = await this.gridMeters();
        const picked = pickGridMeter(meters);
        if (picked) {
            const others = meters.filter(m => m !== picked).map(m => m.label);
            return {
                result: others.length ? 'result_gridFoundMore' : 'result_gridFound',
                args: [picked.label, others.join(', ')],
                native: { gridStateId: picked.id },
            };
        }
        if (meters.length) {
            return { result: 'result_gridChoose', args: [meters.map(m => m.label).join(', ')] };
        }
        const cloud = await this.findForeignStates('tibberlink.*.Homes.*.LiveMeasurement.power');
        return { result: Object.keys(cloud).length ? 'result_gridPulseCloud' : 'result_gridNone', args: [] };
    }

    /**
     * Control states (commands) and cached foreign states.
     *
     * @param id full state id
     * @param state new state
     */
    private onStateChange(id: string, state: ioBroker.State | null | undefined): void {
        const controlMatch = id.startsWith(`${this.namespace}.devices.`)
            ? /\.devices\.([^.]+)\.control\.([^.]+)$/.exec(id)
            : null;
        if (controlMatch) {
            if (state && !state.ack && controlMatch[1] && controlMatch[2]) {
                this.onControlWrite(id, controlMatch[1], controlMatch[2], state.val);
            }
            return;
        }
        const testMatch = id.startsWith(`${this.namespace}.devices.`)
            ? /\.devices\.([^.]+)\.test\.(start|stop)$/.exec(id)
            : null;
        if (testMatch) {
            if (!state || state.ack || !state.val) {
                return;
            }
            const [, name, action] = testMatch;
            this.setState(id.substring(this.namespace.length + 1), false, true).catch(() => undefined);
            if (name && action === 'start') {
                this.controller?.requestSelfTest(name);
            } else if (name) {
                this.controller?.abortSelfTest(name);
            }
            return;
        }
        if (id.startsWith(`${this.namespace}.control.`)) {
            if (!state || isOwnConfirmation(state, this.namespace)) {
                return;
            }
            const rel = id.substring(this.namespace.length + 1);
            const previous = this.settingValue(rel);
            const stored = this.applySetting(rel, state.val);
            if (stored === undefined) {
                return;
            }
            this.changedSettings.add(rel);
            if (!state.ack || stored !== state.val) {
                // Commands are confirmed with ack = true (with the clamped value).
                this.setState(rel, stored, true).catch(() => undefined);
            }
            if (stored === previous) {
                // evcc repeats its battery mode regularly - nothing changed.
                return;
            }
            this.log.info(`${rel} set to ${String(stored)}.`);
            this.controller?.statusChanged();
            if (rel !== 'control.switchThreshold' && this.foreignStatesRead) {
                this.controller?.cycle();
            }
            return;
        }
        const before = this.cache.text(id);
        this.cache.update(id, state);
        if (id === this.config.gridStateId && state) {
            // Event driven, so a self test measures with the resolution of the meter, not of the cycle.
            this.controller?.onGrid(Number(state.val), state.ts);
        }
        // evcc sends the suggestion only on change - react right away instead of waiting for the next cycle.
        if (id === this.controller?.suggestionActionId && this.cache.text(id) !== before) {
            this.controller.cycle();
        }
    }

    /**
     * Sets the batteries to 0 W before the adapter stops.
     *
     * @param callback must be called in any case
     */
    private async onUnload(callback: () => void): Promise<void> {
        try {
            if (this.cycleTimer) {
                this.clearInterval(this.cycleTimer);
            }
            if (this.packTimer) {
                this.clearInterval(this.packTimer);
            }
            // The devices have no dead man's switch: without 0 W they would keep the last power.
            this.controller?.shutdown();
            // A running direction test does not finish any more (adapter timers stop), so it is ended here.
            const testStop = this.testStop;
            this.testStop = undefined;
            if (testStop) {
                const writes = (async (): Promise<void> => {
                    for (const [id, val] of testStop) {
                        await this.writeOrPublish(id, val).catch(() => undefined);
                    }
                })();
                await Promise.race([writes, sleep(2000)]);
            }
            // Lets the commands of the own-broker devices go out before their timers stop. Adapter timers
            // (this.delay) no longer run while the adapter stops, so a plain promise timer is used here.
            await sleep(50);
            this.zendureDrivers.forEach(d => d instanceof ZendureIotDriver && d.dispose());
            await Promise.race([Promise.allSettled([...this.pendingWrites]), sleep(2000)]);
            await this.setState('info.connection', false, true);
        } catch {
            // ignore, the adapter is stopping
        } finally {
            callback();
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new BatteryControl(options);
} else {
    // otherwise start the instance directly
    (() => new BatteryControl())();
}
