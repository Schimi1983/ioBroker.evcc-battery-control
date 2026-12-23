"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var import_promises = require("node:timers/promises");
var utils = __toESM(require("@iobroker/adapter-core"));
var import_capacity = require("./lib/capacity");
var import_failsafe = require("./lib/failsafe");
var import_objectNames = require("./lib/objectNames");
var import_observed = require("./lib/observed");
var import_config = require("./lib/config");
var import_controlStates = require("./lib/controlStates");
var import_presets = require("./lib/presets");
var import_directionTest = require("./lib/directionTest");
var import_discovery = require("./lib/discovery");
var import_controller = require("./lib/controller");
var import_generic = require("./lib/drivers/generic");
var import_zendureMqtt = require("./lib/drivers/zendureMqtt");
var import_zendureControls = require("./lib/drivers/zendureControls");
var import_zendureIot = require("./lib/drivers/zendureIot");
var import_params = require("./lib/params");
var import_setpoint = require("./lib/setpoint");
var import_stateCache = require("./lib/stateCache");
const CONTROL_STATES = [
  {
    id: "control.externalStop",
    name: {
      en: "Stopped by an external watchdog (true = all batteries 0 W until reset)",
      de: "Von externem Watchdog gestoppt (true = alle Akkus 0 W bis zum Zur\xFCcksetzen)",
      ru: "\u041E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043E \u0432\u043D\u0435\u0448\u043D\u0438\u043C \u0441\u0442\u043E\u0440\u043E\u0436\u0435\u043C (true = \u0432\u0441\u0435 \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u044B 0 \u0412\u0442 \u0434\u043E \u0441\u0431\u0440\u043E\u0441\u0430)",
      pt: "Parado por um watchdog externo (true = todas as baterias a 0 W at\xE9 repor)",
      nl: "Gestopt door een externe watchdog (true = alle batterijen 0 W tot reset)",
      fr: "Arr\xEAt\xE9 par un watchdog externe (true = toutes les batteries \xE0 0 W jusqu'\xE0 la r\xE9initialisation)",
      it: "Fermato da un watchdog esterno (true = tutte le batterie a 0 W fino al ripristino)",
      es: "Detenido por un watchdog externo (true = todas las bater\xEDas a 0 W hasta restablecer)",
      pl: "Zatrzymane przez zewn\u0119trzny watchdog (true = wszystkie akumulatory 0 W do resetu)",
      uk: "\u0417\u0443\u043F\u0438\u043D\u0435\u043D\u043E \u0437\u043E\u0432\u043D\u0456\u0448\u043D\u0456\u043C \u0441\u0442\u043E\u0440\u043E\u0436\u0435\u043C (true = \u0443\u0441\u0456 \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0438 0 \u0412\u0442 \u0434\u043E \u0441\u043A\u0438\u0434\u0430\u043D\u043D\u044F)",
      "zh-cn": "\u5DF2\u88AB\u5916\u90E8\u770B\u95E8\u72D7\u505C\u6B62\uFF08true = \u6240\u6709\u7535\u6C60 0 W\uFF0C\u76F4\u5230\u590D\u4F4D\uFF09"
    },
    type: "boolean",
    role: "switch",
    write: true,
    def: false
  },
  {
    id: "control.enabled",
    name: {
      en: "Control active",
      de: "Regelung aktiv",
      ru: "\u0420\u0435\u0433\u0443\u043B\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u0430\u043A\u0442\u0438\u0432\u043D\u043E",
      pt: "Controlo ativo",
      nl: "Regeling actief",
      fr: "R\xE9gulation active",
      it: "Regolazione attiva",
      es: "Control activo",
      pl: "Regulacja aktywna",
      uk: "\u0420\u0435\u0433\u0443\u043B\u044E\u0432\u0430\u043D\u043D\u044F \u0430\u043A\u0442\u0438\u0432\u043D\u0435",
      "zh-cn": "\u63A7\u5236\u5DF2\u542F\u7528"
    },
    type: "boolean",
    role: "switch.enable",
    write: true,
    def: true
  },
  {
    id: "control.followOptimizer",
    name: {
      en: "Follow evcc optimizer suggestions (false = zero feed-in only)",
      de: "evcc-Optimizer folgen (false = nur Nulleinspeisung)",
      ru: "\u0421\u043B\u0435\u0434\u043E\u0432\u0430\u0442\u044C \u0440\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0430\u0446\u0438\u044F\u043C \u043E\u043F\u0442\u0438\u043C\u0438\u0437\u0430\u0442\u043E\u0440\u0430 evcc (false = \u0442\u043E\u043B\u044C\u043A\u043E \u043D\u0443\u043B\u0435\u0432\u0430\u044F \u043F\u043E\u0434\u0430\u0447\u0430)",
      pt: "Seguir as sugest\xF5es do otimizador evcc (false = apenas inje\xE7\xE3o zero)",
      nl: "Suggesties van de evcc-optimizer volgen (false = alleen nul-teruglevering)",
      fr: "Suivre les suggestions de l'optimiseur evcc (false = injection z\xE9ro uniquement)",
      it: "Seguire i suggerimenti dell'ottimizzatore evcc (false = solo immissione zero)",
      es: "Seguir las sugerencias del optimizador evcc (false = solo inyecci\xF3n cero)",
      pl: "Stosuj sugestie optymalizatora evcc (false = tylko zerowe oddawanie)",
      uk: "\u0414\u043E\u0442\u0440\u0438\u043C\u0443\u0432\u0430\u0442\u0438\u0441\u044F \u0440\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0430\u0446\u0456\u0439 \u043E\u043F\u0442\u0438\u043C\u0456\u0437\u0430\u0442\u043E\u0440\u0430 evcc (false = \u043B\u0438\u0448\u0435 \u043D\u0443\u043B\u044C\u043E\u0432\u0430 \u0432\u0456\u0434\u0434\u0430\u0447\u0430)",
      "zh-cn": "\u9075\u5FAA evcc \u4F18\u5316\u5668\u5EFA\u8BAE\uFF08false = \u4EC5\u96F6\u9988\u7F51\uFF09"
    },
    type: "boolean",
    role: "switch.enable",
    write: true,
    def: true
  },
  {
    id: "control.switchThreshold",
    name: {
      en: "Minimum power per device for a switch between charging and discharging",
      de: "Mindestleistung je Ger\xE4t f\xFCr einen Wechsel zwischen Laden und Entladen",
      ru: "\u041C\u0438\u043D\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u043D\u0430 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E \u0434\u043B\u044F \u043F\u0435\u0440\u0435\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F \u043C\u0435\u0436\u0434\u0443 \u0437\u0430\u0440\u044F\u0434\u043E\u043C \u0438 \u0440\u0430\u0437\u0440\u044F\u0434\u043E\u043C",
      pt: "Pot\xEAncia m\xEDnima por dispositivo para mudar entre carga e descarga",
      nl: "Minimaal vermogen per apparaat voor wisselen tussen laden en ontladen",
      fr: "Puissance minimale par appareil pour passer de la charge \xE0 la d\xE9charge",
      it: "Potenza minima per dispositivo per passare tra carica e scarica",
      es: "Potencia m\xEDnima por dispositivo para cambiar entre carga y descarga",
      pl: "Minimalna moc na urz\u0105dzenie do prze\u0142\u0105czenia mi\u0119dzy \u0142adowaniem a roz\u0142adowaniem",
      uk: "\u041C\u0456\u043D\u0456\u043C\u0430\u043B\u044C\u043D\u0430 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u043D\u0430 \u043F\u0440\u0438\u0441\u0442\u0440\u0456\u0439 \u0434\u043B\u044F \u043F\u0435\u0440\u0435\u043C\u0438\u043A\u0430\u043D\u043D\u044F \u043C\u0456\u0436 \u0437\u0430\u0440\u044F\u0434\u043E\u043C \u0456 \u0440\u043E\u0437\u0440\u044F\u0434\u043E\u043C",
      "zh-cn": "\u6BCF\u53F0\u8BBE\u5907\u5728\u5145\u653E\u7535\u4E4B\u95F4\u5207\u6362\u7684\u6700\u5C0F\u529F\u7387"
    },
    type: "number",
    role: "level",
    write: true,
    unit: "W",
    def: 100,
    min: import_params.SWITCH_THRESHOLD_MIN_W,
    max: import_params.SWITCH_THRESHOLD_MAX_W
  },
  {
    id: "control.evccMode",
    name: {
      en: "Battery mode from evcc",
      de: "Akkumodus von evcc",
      ru: "\u0420\u0435\u0436\u0438\u043C \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0430 \u043E\u0442 evcc",
      pt: "Modo da bateria do evcc",
      nl: "Batterijmodus van evcc",
      fr: "Mode de batterie d'evcc",
      it: "Modalit\xE0 batteria da evcc",
      es: "Modo de bater\xEDa de evcc",
      pl: "Tryb akumulatora z evcc",
      uk: "\u0420\u0435\u0436\u0438\u043C \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0430 \u0432\u0456\u0434 evcc",
      "zh-cn": "\u6765\u81EA evcc \u7684\u7535\u6C60\u6A21\u5F0F"
    },
    type: "number",
    role: "level",
    write: true,
    def: 1,
    min: 1,
    max: 5,
    states: { 1: "normal", 2: "holddischarge", 3: "charge", 4: "holdcharge", 5: "discharge" }
  }
];
const STATUS_STATES = [
  {
    id: "status.source",
    name: {
      en: "Source of the target",
      de: "Quelle der Vorgabe",
      ru: "\u0418\u0441\u0442\u043E\u0447\u043D\u0438\u043A \u0437\u0430\u0434\u0430\u043D\u0438\u044F",
      pt: "Origem do objetivo",
      nl: "Bron van de doelwaarde",
      fr: "Source de la consigne",
      it: "Origine del valore obiettivo",
      es: "Origen del objetivo",
      pl: "\u0179r\xF3d\u0142o warto\u015Bci zadanej",
      uk: "\u0414\u0436\u0435\u0440\u0435\u043B\u043E \u0437\u0430\u0432\u0434\u0430\u043D\u043D\u044F",
      "zh-cn": "\u76EE\u6807\u503C\u6765\u6E90"
    },
    type: "string",
    role: "text"
  },
  {
    id: "status.mode",
    name: {
      en: "Active battery mode",
      de: "Aktiver Akkumodus",
      ru: "\u0410\u043A\u0442\u0438\u0432\u043D\u044B\u0439 \u0440\u0435\u0436\u0438\u043C \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0430",
      pt: "Modo de bateria ativo",
      nl: "Actieve batterijmodus",
      fr: "Mode de batterie actif",
      it: "Modalit\xE0 batteria attiva",
      es: "Modo de bater\xEDa activo",
      pl: "Aktywny tryb akumulatora",
      uk: "\u0410\u043A\u0442\u0438\u0432\u043D\u0438\u0439 \u0440\u0435\u0436\u0438\u043C \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0430",
      "zh-cn": "\u5F53\u524D\u7535\u6C60\u6A21\u5F0F"
    },
    type: "string",
    role: "text"
  },
  {
    id: "status.info",
    name: {
      en: "Status",
      de: "Status",
      ru: "\u0421\u0442\u0430\u0442\u0443\u0441",
      pt: "Estado",
      nl: "Status",
      fr: "Statut",
      it: "Stato",
      es: "Estado",
      pl: "Status",
      uk: "\u0421\u0442\u0430\u0442\u0443\u0441",
      "zh-cn": "\u72B6\u6001"
    },
    type: "string",
    role: "text"
  },
  {
    id: "status.grid",
    name: {
      en: "Grid power used by the control (+import/-export)",
      de: "Netzleistung, mit der geregelt wird (+Bezug/-Einspeisung)",
      ru: "\u041C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0441\u0435\u0442\u0438 \u0434\u043B\u044F \u0440\u0435\u0433\u0443\u043B\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u044F (+\u043F\u043E\u0442\u0440\u0435\u0431\u043B\u0435\u043D\u0438\u0435/-\u043F\u043E\u0434\u0430\u0447\u0430)",
      pt: "Pot\xEAncia da rede usada pelo controlo (+consumo/-inje\xE7\xE3o)",
      nl: "Netvermogen voor de regeling (+afname/-teruglevering)",
      fr: "Puissance r\xE9seau utilis\xE9e par la r\xE9gulation (+soutirage/-injection)",
      it: "Potenza di rete usata dalla regolazione (+prelievo/-immissione)",
      es: "Potencia de red usada por el control (+consumo/-inyecci\xF3n)",
      pl: "Moc sieci u\u017Cywana przez regulacj\u0119 (+pob\xF3r/-oddawanie)",
      uk: "\u041F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u043C\u0435\u0440\u0435\u0436\u0456 \u0434\u043B\u044F \u0440\u0435\u0433\u0443\u043B\u044E\u0432\u0430\u043D\u043D\u044F (+\u0441\u043F\u043E\u0436\u0438\u0432\u0430\u043D\u043D\u044F/-\u0432\u0456\u0434\u0434\u0430\u0447\u0430)",
      "zh-cn": "\u63A7\u5236\u4F7F\u7528\u7684\u7535\u7F51\u529F\u7387\uFF08+\u53D6\u7535/-\u9988\u7F51\uFF09"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "status.power",
    name: {
      en: "Total battery power (+charge/-discharge)",
      de: "Akkuleistung gesamt (+Laden/-Entladen)",
      ru: "\u041E\u0431\u0449\u0430\u044F \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u043E\u0432 (+\u0437\u0430\u0440\u044F\u0434/-\u0440\u0430\u0437\u0440\u044F\u0434)",
      pt: "Pot\xEAncia total das baterias (+carga/-descarga)",
      nl: "Totaal batterijvermogen (+laden/-ontladen)",
      fr: "Puissance totale des batteries (+charge/-d\xE9charge)",
      it: "Potenza totale batterie (+carica/-scarica)",
      es: "Potencia total de bater\xEDas (+carga/-descarga)",
      pl: "\u0141\u0105czna moc akumulator\xF3w (+\u0142adowanie/-roz\u0142adowanie)",
      uk: "\u0417\u0430\u0433\u0430\u043B\u044C\u043D\u0430 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0456\u0432 (+\u0437\u0430\u0440\u044F\u0434/-\u0440\u043E\u0437\u0440\u044F\u0434)",
      "zh-cn": "\u7535\u6C60\u603B\u529F\u7387\uFF08+\u5145\u7535/-\u653E\u7535\uFF09"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "status.chargeLimit",
    name: {
      en: "Current charge limit (total)",
      de: "Aktuelle Ladegrenze (Summe)",
      ru: "\u0422\u0435\u043A\u0443\u0449\u0438\u0439 \u043F\u0440\u0435\u0434\u0435\u043B \u0437\u0430\u0440\u044F\u0434\u0430 (\u0441\u0443\u043C\u043C\u0430)",
      pt: "Limite de carga atual (total)",
      nl: "Huidige laadlimiet (totaal)",
      fr: "Limite de charge actuelle (total)",
      it: "Limite di carica attuale (totale)",
      es: "L\xEDmite de carga actual (total)",
      pl: "Aktualny limit \u0142adowania (suma)",
      uk: "\u041F\u043E\u0442\u043E\u0447\u043D\u0430 \u043C\u0435\u0436\u0430 \u0437\u0430\u0440\u044F\u0434\u0443 (\u0441\u0443\u043C\u0430)",
      "zh-cn": "\u5F53\u524D\u5145\u7535\u4E0A\u9650\uFF08\u5408\u8BA1\uFF09"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "status.dischargeLimit",
    name: {
      en: "Current discharge limit (total)",
      de: "Aktuelle Entladegrenze (Summe)",
      ru: "\u0422\u0435\u043A\u0443\u0449\u0438\u0439 \u043F\u0440\u0435\u0434\u0435\u043B \u0440\u0430\u0437\u0440\u044F\u0434\u0430 (\u0441\u0443\u043C\u043C\u0430)",
      pt: "Limite de descarga atual (total)",
      nl: "Huidige ontlaadlimiet (totaal)",
      fr: "Limite de d\xE9charge actuelle (total)",
      it: "Limite di scarica attuale (totale)",
      es: "L\xEDmite de descarga actual (total)",
      pl: "Aktualny limit roz\u0142adowania (suma)",
      uk: "\u041F\u043E\u0442\u043E\u0447\u043D\u0430 \u043C\u0435\u0436\u0430 \u0440\u043E\u0437\u0440\u044F\u0434\u0443 (\u0441\u0443\u043C\u0430)",
      "zh-cn": "\u5F53\u524D\u653E\u7535\u4E0A\u9650\uFF08\u5408\u8BA1\uFF09"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "status.ki",
    name: {
      en: "Integral factor (KI) in use",
      de: "Verwendeter Integralfaktor (KI)",
      ru: "\u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u043C\u044B\u0439 \u0438\u043D\u0442\u0435\u0433\u0440\u0430\u043B\u044C\u043D\u044B\u0439 \u043A\u043E\u044D\u0444\u0444\u0438\u0446\u0438\u0435\u043D\u0442 (KI)",
      pt: "Fator integral (KI) em uso",
      nl: "Gebruikte integraalfactor (KI)",
      fr: "Facteur int\xE9gral (KI) utilis\xE9",
      it: "Fattore integrale (KI) in uso",
      es: "Factor integral (KI) en uso",
      pl: "U\u017Cywany wsp\xF3\u0142czynnik ca\u0142kuj\u0105cy (KI)",
      uk: "\u0412\u0438\u043A\u043E\u0440\u0438\u0441\u0442\u043E\u0432\u0443\u0432\u0430\u043D\u0438\u0439 \u0456\u043D\u0442\u0435\u0433\u0440\u0430\u043B\u044C\u043D\u0438\u0439 \u043A\u043E\u0435\u0444\u0456\u0446\u0456\u0454\u043D\u0442 (KI)",
      "zh-cn": "\u5F53\u524D\u4F7F\u7528\u7684\u79EF\u5206\u7CFB\u6570\uFF08KI\uFF09"
    },
    type: "number",
    role: "value"
  },
  {
    id: "status.tuning",
    name: {
      en: "Where the control tuning comes from",
      de: "Herkunft der Reglereinstellung",
      ru: "\u041E\u0442\u043A\u0443\u0434\u0430 \u0431\u0435\u0440\u0443\u0442\u0441\u044F \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0440\u0435\u0433\u0443\u043B\u044F\u0442\u043E\u0440\u0430",
      pt: "Origem do ajuste do controlo",
      nl: "Herkomst van de regelaarinstelling",
      fr: "Origine du r\xE9glage de la r\xE9gulation",
      it: "Origine della taratura della regolazione",
      es: "Origen del ajuste del control",
      pl: "Sk\u0105d pochodzi nastawa regulatora",
      uk: "\u0417\u0432\u0456\u0434\u043A\u0438 \u0431\u0435\u0440\u0443\u0442\u044C\u0441\u044F \u043D\u0430\u043B\u0430\u0448\u0442\u0443\u0432\u0430\u043D\u043D\u044F \u0440\u0435\u0433\u0443\u043B\u044F\u0442\u043E\u0440\u0430",
      "zh-cn": "\u63A7\u5236\u53C2\u6570\u7684\u6765\u6E90"
    },
    type: "string",
    role: "text"
  },
  {
    id: "status.gridSensor",
    name: {
      en: "Plausibility of the grid sensor",
      de: "Plausibilit\xE4t des Netzz\xE4hlers",
      ru: "\u0414\u043E\u0441\u0442\u043E\u0432\u0435\u0440\u043D\u043E\u0441\u0442\u044C \u0441\u0447\u0451\u0442\u0447\u0438\u043A\u0430 \u0441\u0435\u0442\u0438",
      pt: "Plausibilidade do sensor da rede",
      nl: "Plausibiliteit van de netmeter",
      fr: "Plausibilit\xE9 du capteur r\xE9seau",
      it: "Plausibilit\xE0 del sensore di rete",
      es: "Plausibilidad del sensor de red",
      pl: "Wiarygodno\u015B\u0107 licznika sieci",
      uk: "\u0414\u043E\u0441\u0442\u043E\u0432\u0456\u0440\u043D\u0456\u0441\u0442\u044C \u043B\u0456\u0447\u0438\u043B\u044C\u043D\u0438\u043A\u0430 \u043C\u0435\u0440\u0435\u0436\u0456",
      "zh-cn": "\u7535\u7F51\u4F20\u611F\u5668\u53EF\u4FE1\u5EA6"
    },
    type: "string",
    role: "text"
  }
];
const EVCC_STATES = [
  {
    id: "evcc.power",
    name: {
      en: "Battery power of all devices (+discharge/-charge)",
      de: "Akkuleistung aller Ger\xE4te (+Entladen/-Laden)",
      ru: "\u041C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0432\u0441\u0435\u0445 \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u043E\u0432 (+\u0440\u0430\u0437\u0440\u044F\u0434/-\u0437\u0430\u0440\u044F\u0434)",
      pt: "Pot\xEAncia de todos os dispositivos (+descarga/-carga)",
      nl: "Batterijvermogen van alle apparaten (+ontladen/-laden)",
      fr: "Puissance de tous les appareils (+d\xE9charge/-charge)",
      it: "Potenza di tutti i dispositivi (+scarica/-carica)",
      es: "Potencia de todos los dispositivos (+descarga/-carga)",
      pl: "Moc wszystkich urz\u0105dze\u0144 (+roz\u0142adowanie/-\u0142adowanie)",
      uk: "\u041F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u0443\u0441\u0456\u0445 \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0456\u0432 (+\u0440\u043E\u0437\u0440\u044F\u0434/-\u0437\u0430\u0440\u044F\u0434)",
      "zh-cn": "\u6240\u6709\u8BBE\u5907\u7684\u7535\u6C60\u529F\u7387\uFF08+\u653E\u7535/-\u5145\u7535\uFF09"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "evcc.soc",
    name: {
      en: "State of charge (all devices)",
      de: "Ladestand (alle Ger\xE4te)",
      ru: "\u0423\u0440\u043E\u0432\u0435\u043D\u044C \u0437\u0430\u0440\u044F\u0434\u0430 (\u0432\u0441\u0435 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430)",
      pt: "Estado de carga (todos os dispositivos)",
      nl: "Laadtoestand (alle apparaten)",
      fr: "\xC9tat de charge (tous les appareils)",
      it: "Stato di carica (tutti i dispositivi)",
      es: "Estado de carga (todos los dispositivos)",
      pl: "Stan na\u0142adowania (wszystkie urz\u0105dzenia)",
      uk: "\u0420\u0456\u0432\u0435\u043D\u044C \u0437\u0430\u0440\u044F\u0434\u0443 (\u0443\u0441\u0456 \u043F\u0440\u0438\u0441\u0442\u0440\u043E\u0457)",
      "zh-cn": "\u8377\u7535\u72B6\u6001\uFF08\u6240\u6709\u8BBE\u5907\uFF09"
    },
    type: "number",
    role: "value.battery",
    unit: "%"
  },
  {
    id: "evcc.capacity",
    name: {
      en: "Capacity",
      de: "Kapazit\xE4t",
      ru: "\u0401\u043C\u043A\u043E\u0441\u0442\u044C",
      pt: "Capacidade",
      nl: "Capaciteit",
      fr: "Capacit\xE9",
      it: "Capacit\xE0",
      es: "Capacidad",
      pl: "Pojemno\u015B\u0107",
      uk: "\u0404\u043C\u043D\u0456\u0441\u0442\u044C",
      "zh-cn": "\u5BB9\u91CF"
    },
    type: "number",
    role: "value.energy",
    unit: "kWh"
  },
  {
    id: "evcc.maxChargePower",
    name: {
      en: "Maximum charge power",
      de: "H\xF6chste Ladeleistung",
      ru: "\u041C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0437\u0430\u0440\u044F\u0434\u0430",
      pt: "Pot\xEAncia m\xE1xima de carga",
      nl: "Maximaal laadvermogen",
      fr: "Puissance de charge maximale",
      it: "Potenza massima di carica",
      es: "Potencia m\xE1xima de carga",
      pl: "Maksymalna moc \u0142adowania",
      uk: "\u041C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u0430 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u0437\u0430\u0440\u044F\u0434\u0443",
      "zh-cn": "\u6700\u5927\u5145\u7535\u529F\u7387"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "evcc.maxDischargePower",
    name: {
      en: "Maximum discharge power",
      de: "H\xF6chste Entladeleistung",
      ru: "\u041C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0440\u0430\u0437\u0440\u044F\u0434\u0430",
      pt: "Pot\xEAncia m\xE1xima de descarga",
      nl: "Maximaal ontlaadvermogen",
      fr: "Puissance de d\xE9charge maximale",
      it: "Potenza massima di scarica",
      es: "Potencia m\xE1xima de descarga",
      pl: "Maksymalna moc roz\u0142adowania",
      uk: "\u041C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u0430 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u0440\u043E\u0437\u0440\u044F\u0434\u0443",
      "zh-cn": "\u6700\u5927\u653E\u7535\u529F\u7387"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  },
  {
    id: "evcc.minSoc",
    name: {
      en: "Discharge limit",
      de: "Entladegrenze",
      ru: "\u041F\u0440\u0435\u0434\u0435\u043B \u0440\u0430\u0437\u0440\u044F\u0434\u0430",
      pt: "Limite de descarga",
      nl: "Ontlaadgrens",
      fr: "Limite de d\xE9charge",
      it: "Limite di scarica",
      es: "L\xEDmite de descarga",
      pl: "Granica roz\u0142adowania",
      uk: "\u041C\u0435\u0436\u0430 \u0440\u043E\u0437\u0440\u044F\u0434\u0443",
      "zh-cn": "\u653E\u7535\u4E0B\u9650"
    },
    type: "number",
    role: "value.battery",
    unit: "%"
  },
  {
    id: "evcc.maxSoc",
    name: {
      en: "Charge limit",
      de: "Ladegrenze",
      ru: "\u041F\u0440\u0435\u0434\u0435\u043B \u0437\u0430\u0440\u044F\u0434\u0430",
      pt: "Limite de carga",
      nl: "Laadgrens",
      fr: "Limite de charge",
      it: "Limite di carica",
      es: "L\xEDmite de carga",
      pl: "Granica \u0142adowania",
      uk: "\u041C\u0435\u0436\u0430 \u0437\u0430\u0440\u044F\u0434\u0443",
      "zh-cn": "\u5145\u7535\u4E0A\u9650"
    },
    type: "number",
    role: "value.battery",
    unit: "%"
  },
  {
    id: "evcc.pvPower",
    name: {
      en: "PV input of the devices",
      de: "PV-Eingang der Ger\xE4te",
      ru: "PV-\u0432\u0445\u043E\u0434 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432",
      pt: "Entrada FV dos dispositivos",
      nl: "PV-ingang van de apparaten",
      fr: "Entr\xE9e PV des appareils",
      it: "Ingresso FV dei dispositivi",
      es: "Entrada FV de los dispositivos",
      pl: "Wej\u015Bcie PV urz\u0105dze\u0144",
      uk: "PV-\u0432\u0445\u0456\u0434 \u043F\u0440\u0438\u0441\u0442\u0440\u043E\u0457\u0432",
      "zh-cn": "\u8BBE\u5907\u7684\u5149\u4F0F\u8F93\u5165"
    },
    type: "number",
    role: "value.power",
    unit: "W"
  }
];
function observedStates(name) {
  const b = `devices.${name}`;
  const own = deviceStates(name).filter((s) => s.id === `${b}.soc` || s.id === `${b}.status`);
  return [
    ...own,
    {
      id: `${b}.power`,
      name: {
        en: "Measured power (+charge/-discharge)",
        de: "Gemessene Leistung (+Laden/-Entladen)",
        ru: "\u0418\u0437\u043C\u0435\u0440\u0435\u043D\u043D\u0430\u044F \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C (+\u0437\u0430\u0440\u044F\u0434/-\u0440\u0430\u0437\u0440\u044F\u0434)",
        pt: "Pot\xEAncia medida (+carga/-descarga)",
        nl: "Gemeten vermogen (+laden/-ontladen)",
        fr: "Puissance mesur\xE9e (+charge/-d\xE9charge)",
        it: "Potenza misurata (+carica/-scarica)",
        es: "Potencia medida (+carga/-descarga)",
        pl: "Zmierzona moc (+\u0142adowanie/-roz\u0142adowanie)",
        uk: "\u0412\u0438\u043C\u0456\u0440\u044F\u043D\u0430 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C (+\u0437\u0430\u0440\u044F\u0434/-\u0440\u043E\u0437\u0440\u044F\u0434)",
        "zh-cn": "\u6D4B\u91CF\u529F\u7387\uFF08+\u5145\u7535/-\u653E\u7535\uFF09"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    }
  ];
}
function minPowerStates(name) {
  const t = `devices.${name}.test`;
  return [
    {
      id: `${t}.minCharge`,
      name: {
        en: "Smallest charge power the device delivers",
        de: "Kleinste Ladeleistung, die das Ger\xE4t umsetzt",
        ru: "\u041D\u0430\u0438\u043C\u0435\u043D\u044C\u0448\u0430\u044F \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0437\u0430\u0440\u044F\u0434\u0430, \u043A\u043E\u0442\u043E\u0440\u0443\u044E \u0432\u044B\u043F\u043E\u043B\u043D\u044F\u0435\u0442 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E",
        pt: "Menor pot\xEAncia de carga que o dispositivo executa",
        nl: "Kleinste laadvermogen dat het apparaat uitvoert",
        fr: "Plus petite puissance de charge ex\xE9cut\xE9e par l'appareil",
        it: "Potenza di carica minima eseguita dal dispositivo",
        es: "Menor potencia de carga que ejecuta el dispositivo",
        pl: "Najmniejsza moc \u0142adowania realizowana przez urz\u0105dzenie",
        uk: "\u041D\u0430\u0439\u043C\u0435\u043D\u0448\u0430 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u0437\u0430\u0440\u044F\u0434\u0436\u0430\u043D\u043D\u044F, \u044F\u043A\u0443 \u0432\u0438\u043A\u043E\u043D\u0443\u0454 \u043F\u0440\u0438\u0441\u0442\u0440\u0456\u0439",
        "zh-cn": "\u8BBE\u5907\u53EF\u6267\u884C\u7684\u6700\u5C0F\u5145\u7535\u529F\u7387"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${t}.minDischarge`,
      name: {
        en: "Smallest discharge power the device delivers",
        de: "Kleinste Entladeleistung, die das Ger\xE4t umsetzt",
        ru: "\u041D\u0430\u0438\u043C\u0435\u043D\u044C\u0448\u0430\u044F \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0440\u0430\u0437\u0440\u044F\u0434\u0430, \u043A\u043E\u0442\u043E\u0440\u0443\u044E \u0432\u044B\u043F\u043E\u043B\u043D\u044F\u0435\u0442 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u043E",
        pt: "Menor pot\xEAncia de descarga que o dispositivo executa",
        nl: "Kleinste ontlaadvermogen dat het apparaat uitvoert",
        fr: "Plus petite puissance de d\xE9charge ex\xE9cut\xE9e par l'appareil",
        it: "Potenza di scarica minima eseguita dal dispositivo",
        es: "Menor potencia de descarga que ejecuta el dispositivo",
        pl: "Najmniejsza moc roz\u0142adowania realizowana przez urz\u0105dzenie",
        uk: "\u041D\u0430\u0439\u043C\u0435\u043D\u0448\u0430 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u0440\u043E\u0437\u0440\u044F\u0434\u0436\u0430\u043D\u043D\u044F, \u044F\u043A\u0443 \u0432\u0438\u043A\u043E\u043D\u0443\u0454 \u043F\u0440\u0438\u0441\u0442\u0440\u0456\u0439",
        "zh-cn": "\u8BBE\u5907\u53EF\u6267\u884C\u7684\u6700\u5C0F\u653E\u7535\u529F\u7387"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    }
  ];
}
function deviceStates(name) {
  const b = `devices.${name}`;
  const t = `${b}.test`;
  return [
    {
      id: `${t}.start`,
      name: {
        en: "Start self test",
        de: "Einmessen starten",
        ru: "\u0417\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u044C \u0441\u0430\u043C\u043E\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0443",
        pt: "Iniciar autoteste",
        nl: "Zelftest starten",
        fr: "D\xE9marrer l'autotest",
        it: "Avvia autotest",
        es: "Iniciar autoprueba",
        pl: "Uruchom autotest",
        uk: "\u0417\u0430\u043F\u0443\u0441\u0442\u0438\u0442\u0438 \u0441\u0430\u043C\u043E\u043F\u0435\u0440\u0435\u0432\u0456\u0440\u043A\u0443",
        "zh-cn": "\u5F00\u59CB\u81EA\u68C0"
      },
      type: "boolean",
      role: "button.start",
      write: true
    },
    {
      id: `${t}.stop`,
      name: {
        en: "Stop self test",
        de: "Einmessen abbrechen",
        ru: "\u041E\u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u044C \u0441\u0430\u043C\u043E\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0443",
        pt: "Parar autoteste",
        nl: "Zelftest stoppen",
        fr: "Arr\xEAter l'autotest",
        it: "Ferma autotest",
        es: "Detener autoprueba",
        pl: "Zatrzymaj autotest",
        uk: "\u0417\u0443\u043F\u0438\u043D\u0438\u0442\u0438 \u0441\u0430\u043C\u043E\u043F\u0435\u0440\u0435\u0432\u0456\u0440\u043A\u0443",
        "zh-cn": "\u505C\u6B62\u81EA\u68C0"
      },
      type: "boolean",
      role: "button.stop",
      write: true
    },
    {
      id: `${t}.state`,
      name: {
        en: "Self test status",
        de: "Status Einmessen",
        ru: "\u0421\u0442\u0430\u0442\u0443\u0441 \u0441\u0430\u043C\u043E\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438",
        pt: "Estado do autoteste",
        nl: "Status zelftest",
        fr: "Statut de l'autotest",
        it: "Stato autotest",
        es: "Estado de la autoprueba",
        pl: "Status autotestu",
        uk: "\u0421\u0442\u0430\u0442\u0443\u0441 \u0441\u0430\u043C\u043E\u043F\u0435\u0440\u0435\u0432\u0456\u0440\u043A\u0438",
        "zh-cn": "\u81EA\u68C0\u72B6\u6001"
      },
      type: "string",
      role: "text"
    },
    {
      id: `${t}.deadTime`,
      name: {
        en: "Dead time until the meter reacts",
        de: "Totzeit bis der Z\xE4hler reagiert",
        ru: "\u041C\u0451\u0440\u0442\u0432\u043E\u0435 \u0432\u0440\u0435\u043C\u044F \u0434\u043E \u0440\u0435\u0430\u043A\u0446\u0438\u0438 \u0441\u0447\u0451\u0442\u0447\u0438\u043A\u0430",
        pt: "Tempo morto at\xE9 o contador reagir",
        nl: "Dode tijd tot de meter reageert",
        fr: "Temps mort avant la r\xE9action du compteur",
        it: "Tempo morto fino alla reazione del contatore",
        es: "Tiempo muerto hasta que reacciona el contador",
        pl: "Czas martwy do reakcji licznika",
        uk: "\u041C\u0435\u0440\u0442\u0432\u0438\u0439 \u0447\u0430\u0441 \u0434\u043E \u0440\u0435\u0430\u043A\u0446\u0456\u0457 \u043B\u0456\u0447\u0438\u043B\u044C\u043D\u0438\u043A\u0430",
        "zh-cn": "\u7535\u8868\u54CD\u5E94\u524D\u7684\u6B7B\u533A\u65F6\u95F4"
      },
      type: "number",
      role: "value.interval",
      unit: "s"
    },
    {
      id: `${t}.responseTime`,
      name: {
        en: "Response time (63 %)",
        de: "Reaktionszeit (63 %)",
        ru: "\u0412\u0440\u0435\u043C\u044F \u0440\u0435\u0430\u043A\u0446\u0438\u0438 (63 %)",
        pt: "Tempo de resposta (63 %)",
        nl: "Reactietijd (63 %)",
        fr: "Temps de r\xE9ponse (63 %)",
        it: "Tempo di risposta (63 %)",
        es: "Tiempo de respuesta (63 %)",
        pl: "Czas reakcji (63 %)",
        uk: "\u0427\u0430\u0441 \u0440\u0435\u0430\u043A\u0446\u0456\u0457 (63 %)",
        "zh-cn": "\u54CD\u5E94\u65F6\u95F4\uFF0863 %\uFF09"
      },
      type: "number",
      role: "value.interval",
      unit: "s"
    },
    {
      id: `${t}.settleTime`,
      name: {
        en: "Time until 90 %",
        de: "Zeit bis 90 %",
        ru: "\u0412\u0440\u0435\u043C\u044F \u0434\u043E 90 %",
        pt: "Tempo at\xE9 90 %",
        nl: "Tijd tot 90 %",
        fr: "Temps jusqu'\xE0 90 %",
        it: "Tempo fino al 90 %",
        es: "Tiempo hasta el 90 %",
        pl: "Czas do 90 %",
        uk: "\u0427\u0430\u0441 \u0434\u043E 90 %",
        "zh-cn": "\u8FBE\u5230 90 % \u7684\u65F6\u95F4"
      },
      type: "number",
      role: "value.interval",
      unit: "s"
    },
    {
      id: `${t}.gain`,
      name: {
        en: "Power seen at the meter / commanded",
        de: "Am Z\xE4hler gesehene / befohlene Leistung",
        ru: "\u041C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u043D\u0430 \u0441\u0447\u0451\u0442\u0447\u0438\u043A\u0435 / \u0437\u0430\u0434\u0430\u043D\u043D\u0430\u044F",
        pt: "Pot\xEAncia vista no contador / comandada",
        nl: "Vermogen aan de meter / opgedragen",
        fr: "Puissance vue au compteur / command\xE9e",
        it: "Potenza vista al contatore / comandata",
        es: "Potencia vista en el contador / ordenada",
        pl: "Moc widziana na liczniku / zadana",
        uk: "\u041F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u043D\u0430 \u043B\u0456\u0447\u0438\u043B\u044C\u043D\u0438\u043A\u0443 / \u0437\u0430\u0434\u0430\u043D\u0430",
        "zh-cn": "\u7535\u8868\u6D4B\u5F97\u529F\u7387 / \u6307\u4EE4\u529F\u7387"
      },
      type: "number",
      role: "value",
      unit: "%"
    },
    {
      id: `${t}.stepPower`,
      name: {
        en: "Test step",
        de: "Pr\xFCfsprung",
        ru: "\u0422\u0435\u0441\u0442\u043E\u0432\u044B\u0439 \u0448\u0430\u0433",
        pt: "Degrau de teste",
        nl: "Teststap",
        fr: "\xC9chelon de test",
        it: "Gradino di prova",
        es: "Escal\xF3n de prueba",
        pl: "Skok testowy",
        uk: "\u0422\u0435\u0441\u0442\u043E\u0432\u0438\u0439 \u043A\u0440\u043E\u043A",
        "zh-cn": "\u6D4B\u8BD5\u9636\u8DC3"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${t}.meterNoise`,
      name: {
        en: "Restlessness of the grid meter in a quiet house",
        de: "Unruhe des Netzz\xE4hlers bei ruhigem Haus",
        ru: "\u041A\u043E\u043B\u0435\u0431\u0430\u043D\u0438\u044F \u0441\u0435\u0442\u0435\u0432\u043E\u0433\u043E \u0441\u0447\u0451\u0442\u0447\u0438\u043A\u0430 \u0432 \u0441\u043F\u043E\u043A\u043E\u0439\u043D\u043E\u043C \u0434\u043E\u043C\u0435",
        pt: "Oscila\xE7\xE3o do contador da rede com a casa calma",
        nl: "Onrust van de netmeter bij een rustig huis",
        fr: "Agitation du compteur r\xE9seau quand la maison est calme",
        it: "Oscillazione del contatore di rete con casa tranquilla",
        es: "Inquietud del contador de red con la casa tranquila",
        pl: "Wahania licznika sieci przy spokojnym domu",
        uk: "\u041A\u043E\u043B\u0438\u0432\u0430\u043D\u043D\u044F \u043C\u0435\u0440\u0435\u0436\u0435\u0432\u043E\u0433\u043E \u043B\u0456\u0447\u0438\u043B\u044C\u043D\u0438\u043A\u0430 \u0443 \u0441\u043F\u043E\u043A\u0456\u0439\u043D\u043E\u043C\u0443 \u0434\u043E\u043C\u0456",
        "zh-cn": "\u5BB6\u4E2D\u5B89\u9759\u65F6\u7535\u7F51\u7535\u8868\u7684\u6CE2\u52A8"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${t}.meterInterval`,
      name: {
        en: "Time between two values of the grid meter",
        de: "Abstand zwischen zwei Werten des Netzz\xE4hlers",
        ru: "\u0418\u043D\u0442\u0435\u0440\u0432\u0430\u043B \u043C\u0435\u0436\u0434\u0443 \u0434\u0432\u0443\u043C\u044F \u0437\u043D\u0430\u0447\u0435\u043D\u0438\u044F\u043C\u0438 \u0441\u0435\u0442\u0435\u0432\u043E\u0433\u043E \u0441\u0447\u0451\u0442\u0447\u0438\u043A\u0430",
        pt: "Intervalo entre dois valores do contador da rede",
        nl: "Tijd tussen twee waarden van de netmeter",
        fr: "Intervalle entre deux valeurs du compteur r\xE9seau",
        it: "Intervallo tra due valori del contatore di rete",
        es: "Intervalo entre dos valores del contador de red",
        pl: "Odst\u0119p mi\u0119dzy dwiema warto\u015Bciami licznika sieci",
        uk: "\u0406\u043D\u0442\u0435\u0440\u0432\u0430\u043B \u043C\u0456\u0436 \u0434\u0432\u043E\u043C\u0430 \u0437\u043D\u0430\u0447\u0435\u043D\u043D\u044F\u043C\u0438 \u043C\u0435\u0440\u0435\u0436\u0435\u0432\u043E\u0433\u043E \u043B\u0456\u0447\u0438\u043B\u044C\u043D\u0438\u043A\u0430",
        "zh-cn": "\u7535\u7F51\u7535\u8868\u4E24\u6B21\u6570\u503C\u4E4B\u95F4\u7684\u95F4\u9694"
      },
      type: "number",
      role: "value.interval",
      unit: "s"
    },
    {
      id: `${t}.lastRun`,
      name: {
        en: "Last self test",
        de: "Letztes Einmessen",
        ru: "\u041F\u043E\u0441\u043B\u0435\u0434\u043D\u044F\u044F \u0441\u0430\u043C\u043E\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430",
        pt: "\xDAltimo autoteste",
        nl: "Laatste zelftest",
        fr: "Dernier autotest",
        it: "Ultimo autotest",
        es: "\xDAltima autoprueba",
        pl: "Ostatni autotest",
        uk: "\u041E\u0441\u0442\u0430\u043D\u043D\u044F \u0441\u0430\u043C\u043E\u043F\u0435\u0440\u0435\u0432\u0456\u0440\u043A\u0430",
        "zh-cn": "\u4E0A\u6B21\u81EA\u68C0"
      },
      type: "number",
      role: "value.time"
    },
    {
      id: `${b}.power`,
      name: {
        en: "Commanded power (+charge/-discharge)",
        de: "Gestellte Leistung (+Laden/-Entladen)",
        ru: "\u0417\u0430\u0434\u0430\u043D\u043D\u0430\u044F \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C (+\u0437\u0430\u0440\u044F\u0434/-\u0440\u0430\u0437\u0440\u044F\u0434)",
        pt: "Pot\xEAncia comandada (+carga/-descarga)",
        nl: "Opgedragen vermogen (+laden/-ontladen)",
        fr: "Puissance command\xE9e (+charge/-d\xE9charge)",
        it: "Potenza comandata (+carica/-scarica)",
        es: "Potencia ordenada (+carga/-descarga)",
        pl: "Moc zadana (+\u0142adowanie/-roz\u0142adowanie)",
        uk: "\u0417\u0430\u0434\u0430\u043D\u0430 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C (+\u0437\u0430\u0440\u044F\u0434/-\u0440\u043E\u0437\u0440\u044F\u0434)",
        "zh-cn": "\u6307\u4EE4\u529F\u7387\uFF08+\u5145\u7535/-\u653E\u7535\uFF09"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${b}.soc`,
      name: {
        en: "State of charge",
        de: "Ladestand",
        ru: "\u0423\u0440\u043E\u0432\u0435\u043D\u044C \u0437\u0430\u0440\u044F\u0434\u0430",
        pt: "Estado de carga",
        nl: "Laadtoestand",
        fr: "\xC9tat de charge",
        it: "Stato di carica",
        es: "Estado de carga",
        pl: "Stan na\u0142adowania",
        uk: "\u0420\u0456\u0432\u0435\u043D\u044C \u0437\u0430\u0440\u044F\u0434\u0443",
        "zh-cn": "\u8377\u7535\u72B6\u6001"
      },
      type: "number",
      role: "value.battery",
      unit: "%"
    },
    {
      id: `${b}.status`,
      name: {
        en: "Status",
        de: "Zustand",
        ru: "\u0421\u0442\u0430\u0442\u0443\u0441",
        pt: "Estado",
        nl: "Status",
        fr: "Statut",
        it: "Stato",
        es: "Estado",
        pl: "Status",
        uk: "\u0421\u0442\u0430\u0442\u0443\u0441",
        "zh-cn": "\u72B6\u6001"
      },
      type: "string",
      role: "text"
    },
    {
      id: `${b}.chargeLimit`,
      name: {
        en: "Charge power possible now",
        de: "Aktuell m\xF6gliche Ladeleistung",
        ru: "\u0412\u043E\u0437\u043C\u043E\u0436\u043D\u0430\u044F \u0441\u0435\u0439\u0447\u0430\u0441 \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0437\u0430\u0440\u044F\u0434\u0430",
        pt: "Pot\xEAncia de carga poss\xEDvel agora",
        nl: "Nu mogelijk laadvermogen",
        fr: "Puissance de charge possible maintenant",
        it: "Potenza di carica possibile ora",
        es: "Potencia de carga posible ahora",
        pl: "Obecnie mo\u017Cliwa moc \u0142adowania",
        uk: "\u041C\u043E\u0436\u043B\u0438\u0432\u0430 \u0437\u0430\u0440\u0430\u0437 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u0437\u0430\u0440\u044F\u0434\u0443",
        "zh-cn": "\u5F53\u524D\u53EF\u7528\u5145\u7535\u529F\u7387"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${b}.dischargeLimit`,
      name: {
        en: "Discharge power possible now",
        de: "Aktuell m\xF6gliche Entladeleistung",
        ru: "\u0412\u043E\u0437\u043C\u043E\u0436\u043D\u0430\u044F \u0441\u0435\u0439\u0447\u0430\u0441 \u043C\u043E\u0449\u043D\u043E\u0441\u0442\u044C \u0440\u0430\u0437\u0440\u044F\u0434\u0430",
        pt: "Pot\xEAncia de descarga poss\xEDvel agora",
        nl: "Nu mogelijk ontlaadvermogen",
        fr: "Puissance de d\xE9charge possible maintenant",
        it: "Potenza di scarica possibile ora",
        es: "Potencia de descarga posible ahora",
        pl: "Obecnie mo\u017Cliwa moc roz\u0142adowania",
        uk: "\u041C\u043E\u0436\u043B\u0438\u0432\u0430 \u0437\u0430\u0440\u0430\u0437 \u043F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C \u0440\u043E\u0437\u0440\u044F\u0434\u0443",
        "zh-cn": "\u5F53\u524D\u53EF\u7528\u653E\u7535\u529F\u7387"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${b}.temperature`,
      name: {
        en: "Housing temperature",
        de: "Geh\xE4usetemperatur",
        ru: "\u0422\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u0430 \u043A\u043E\u0440\u043F\u0443\u0441\u0430",
        pt: "Temperatura da caixa",
        nl: "Behuizingstemperatuur",
        fr: "Temp\xE9rature du bo\xEEtier",
        it: "Temperatura dell'involucro",
        es: "Temperatura de la carcasa",
        pl: "Temperatura obudowy",
        uk: "\u0422\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u0430 \u043A\u043E\u0440\u043F\u0443\u0441\u0443",
        "zh-cn": "\u5916\u58F3\u6E29\u5EA6"
      },
      type: "number",
      role: "value.temperature",
      unit: "\xB0C"
    },
    {
      id: `${b}.capacity`,
      name: {
        en: "Capacity (from the settings)",
        de: "Kapazit\xE4t (aus den Einstellungen)",
        ru: "\u0401\u043C\u043A\u043E\u0441\u0442\u044C (\u0438\u0437 \u043D\u0430\u0441\u0442\u0440\u043E\u0435\u043A)",
        pt: "Capacidade (das defini\xE7\xF5es)",
        nl: "Capaciteit (uit de instellingen)",
        fr: "Capacit\xE9 (des param\xE8tres)",
        it: "Capacit\xE0 (dalle impostazioni)",
        es: "Capacidad (de la configuraci\xF3n)",
        pl: "Pojemno\u015B\u0107 (z ustawie\u0144)",
        uk: "\u0404\u043C\u043D\u0456\u0441\u0442\u044C (\u0437 \u043D\u0430\u043B\u0430\u0448\u0442\u0443\u0432\u0430\u043D\u044C)",
        "zh-cn": "\u5BB9\u91CF\uFF08\u6765\u81EA\u8BBE\u7F6E\uFF09"
      },
      type: "number",
      role: "value.energy",
      unit: "kWh"
    }
  ];
}
function zendureInfoStates(name) {
  const b = `devices.${name}`;
  return [
    {
      id: `${b}.model`,
      name: {
        en: "Model",
        de: "Modell",
        ru: "\u041C\u043E\u0434\u0435\u043B\u044C",
        pt: "Modelo",
        nl: "Model",
        fr: "Mod\xE8le",
        it: "Modello",
        es: "Modelo",
        pl: "Model",
        uk: "\u041C\u043E\u0434\u0435\u043B\u044C",
        "zh-cn": "\u578B\u53F7"
      },
      type: "string",
      role: "text"
    },
    {
      id: `${b}.firmware`,
      name: {
        en: "Firmware",
        de: "Firmware",
        ru: "\u041F\u0440\u043E\u0448\u0438\u0432\u043A\u0430",
        pt: "Firmware",
        nl: "Firmware",
        fr: "Micrologiciel",
        it: "Firmware",
        es: "Firmware",
        pl: "Oprogramowanie",
        uk: "\u041F\u0440\u043E\u0448\u0438\u0432\u043A\u0430",
        "zh-cn": "\u56FA\u4EF6"
      },
      type: "string",
      role: "info.firmware"
    },
    {
      id: `${b}.packState`,
      name: {
        en: "Battery state reported by the device",
        de: "Akkuzustand laut Ger\xE4t",
        ru: "\u0421\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435 \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0430 \u043F\u043E \u0434\u0430\u043D\u043D\u044B\u043C \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430",
        pt: "Estado da bateria indicado pelo dispositivo",
        nl: "Batterijtoestand volgens het apparaat",
        fr: "\xC9tat de la batterie selon l'appareil",
        it: "Stato della batteria secondo il dispositivo",
        es: "Estado de la bater\xEDa seg\xFAn el dispositivo",
        pl: "Stan akumulatora wg urz\u0105dzenia",
        uk: "\u0421\u0442\u0430\u043D \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0430 \u0437\u0430 \u0434\u0430\u043D\u0438\u043C\u0438 \u043F\u0440\u0438\u0441\u0442\u0440\u043E\u044E",
        "zh-cn": "\u8BBE\u5907\u62A5\u544A\u7684\u7535\u6C60\u72B6\u6001"
      },
      type: "string",
      role: "text"
    },
    {
      id: `${b}.remainingTime`,
      name: {
        en: "Remaining discharge time reported by the device",
        de: "Restlaufzeit laut Ger\xE4t",
        ru: "\u041E\u0441\u0442\u0430\u0432\u0448\u0435\u0435\u0441\u044F \u0432\u0440\u0435\u043C\u044F \u0440\u0430\u0437\u0440\u044F\u0434\u0430 \u043F\u043E \u0434\u0430\u043D\u043D\u044B\u043C \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430",
        pt: "Tempo de descarga restante indicado pelo dispositivo",
        nl: "Resterende ontlaadtijd volgens het apparaat",
        fr: "Temps de d\xE9charge restant selon l'appareil",
        it: "Tempo di scarica residuo secondo il dispositivo",
        es: "Tiempo de descarga restante seg\xFAn el dispositivo",
        pl: "Pozosta\u0142y czas roz\u0142adowania wg urz\u0105dzenia",
        uk: "\u0417\u0430\u043B\u0438\u0448\u043A\u043E\u0432\u0438\u0439 \u0447\u0430\u0441 \u0440\u043E\u0437\u0440\u044F\u0434\u0443 \u0437\u0430 \u0434\u0430\u043D\u0438\u043C\u0438 \u043F\u0440\u0438\u0441\u0442\u0440\u043E\u044E",
        "zh-cn": "\u8BBE\u5907\u62A5\u544A\u7684\u5269\u4F59\u653E\u7535\u65F6\u95F4"
      },
      type: "number",
      role: "value",
      unit: "min"
    },
    {
      id: `${b}.cellSpread`,
      name: {
        en: "Difference between highest and lowest cell voltage",
        de: "Unterschied h\xF6chste/niedrigste Zellspannung",
        ru: "\u0420\u0430\u0437\u043D\u0438\u0446\u0430 \u043C\u0435\u0436\u0434\u0443 \u043C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u044B\u043C \u0438 \u043C\u0438\u043D\u0438\u043C\u0430\u043B\u044C\u043D\u044B\u043C \u043D\u0430\u043F\u0440\u044F\u0436\u0435\u043D\u0438\u0435\u043C \u044F\u0447\u0435\u0435\u043A",
        pt: "Diferen\xE7a entre a tens\xE3o de c\xE9lula mais alta e mais baixa",
        nl: "Verschil tussen hoogste en laagste celspanning",
        fr: "\xC9cart entre la tension de cellule la plus haute et la plus basse",
        it: "Differenza tra tensione di cella massima e minima",
        es: "Diferencia entre la tensi\xF3n de celda m\xE1s alta y m\xE1s baja",
        pl: "R\xF3\u017Cnica mi\u0119dzy najwy\u017Cszym a najni\u017Cszym napi\u0119ciem ogniwa",
        uk: "\u0420\u0456\u0437\u043D\u0438\u0446\u044F \u043C\u0456\u0436 \u043D\u0430\u0439\u0432\u0438\u0449\u043E\u044E \u0442\u0430 \u043D\u0430\u0439\u043D\u0438\u0436\u0447\u043E\u044E \u043D\u0430\u043F\u0440\u0443\u0433\u043E\u044E \u043A\u043E\u043C\u0456\u0440\u043E\u043A",
        "zh-cn": "\u6700\u9AD8\u4E0E\u6700\u4F4E\u7535\u82AF\u7535\u538B\u4E4B\u5DEE"
      },
      type: "number",
      role: "value.voltage",
      unit: "V"
    },
    {
      id: `${b}.packTempMin`,
      name: {
        en: "Coldest battery pack",
        de: "K\xE4ltestes Akkupack",
        ru: "\u0421\u0430\u043C\u044B\u0439 \u0445\u043E\u043B\u043E\u0434\u043D\u044B\u0439 \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u043D\u044B\u0439 \u0431\u043B\u043E\u043A",
        pt: "Pack de bateria mais frio",
        nl: "Koudste batterijpakket",
        fr: "Pack de batterie le plus froid",
        it: "Pacco batteria pi\xF9 freddo",
        es: "Paquete de bater\xEDa m\xE1s fr\xEDo",
        pl: "Najzimniejszy pakiet akumulator\xF3w",
        uk: "\u041D\u0430\u0439\u0445\u043E\u043B\u043E\u0434\u043D\u0456\u0448\u0438\u0439 \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u043D\u0438\u0439 \u0431\u043B\u043E\u043A",
        "zh-cn": "\u6700\u51B7\u7684\u7535\u6C60\u5305"
      },
      type: "number",
      role: "value.temperature",
      unit: "\xB0C"
    },
    {
      id: `${b}.packTempMax`,
      name: {
        en: "Warmest battery pack",
        de: "W\xE4rmstes Akkupack",
        ru: "\u0421\u0430\u043C\u044B\u0439 \u0442\u0451\u043F\u043B\u044B\u0439 \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u043D\u044B\u0439 \u0431\u043B\u043E\u043A",
        pt: "Pack de bateria mais quente",
        nl: "Warmste batterijpakket",
        fr: "Pack de batterie le plus chaud",
        it: "Pacco batteria pi\xF9 caldo",
        es: "Paquete de bater\xEDa m\xE1s caliente",
        pl: "Najcieplejszy pakiet akumulator\xF3w",
        uk: "\u041D\u0430\u0439\u0442\u0435\u043F\u043B\u0456\u0448\u0438\u0439 \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u043D\u0438\u0439 \u0431\u043B\u043E\u043A",
        "zh-cn": "\u6700\u70ED\u7684\u7535\u6C60\u5305"
      },
      type: "number",
      role: "value.temperature",
      unit: "\xB0C"
    },
    {
      id: `${b}.energyFromGrid`,
      name: {
        en: "Energy charged from the grid (counter of the device, newer firmware with IP address)",
        de: "Aus dem Netz geladene Energie (Z\xE4hler des Ger\xE4ts, neuere Firmware mit IP-Adresse)",
        ru: "\u042D\u043D\u0435\u0440\u0433\u0438\u044F, \u0437\u0430\u0440\u044F\u0436\u0435\u043D\u043D\u0430\u044F \u0438\u0437 \u0441\u0435\u0442\u0438 (\u0441\u0447\u0451\u0442\u0447\u0438\u043A \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430, \u043D\u043E\u0432\u0430\u044F \u043F\u0440\u043E\u0448\u0438\u0432\u043A\u0430 \u0441 IP-\u0430\u0434\u0440\u0435\u0441\u043E\u043C)",
        pt: "Energia carregada da rede (contador do dispositivo, firmware recente com endere\xE7o IP)",
        nl: "Uit het net geladen energie (teller van het apparaat, nieuwere firmware met IP-adres)",
        fr: "\xC9nergie charg\xE9e depuis le r\xE9seau (compteur de l'appareil, firmware r\xE9cent avec adresse IP)",
        it: "Energia caricata dalla rete (contatore del dispositivo, firmware recente con indirizzo IP)",
        es: "Energ\xEDa cargada de la red (contador del dispositivo, firmware reciente con direcci\xF3n IP)",
        pl: "Energia pobrana z sieci (licznik urz\u0105dzenia, nowsze oprogramowanie z adresem IP)",
        uk: "\u0415\u043D\u0435\u0440\u0433\u0456\u044F, \u0437\u0430\u0440\u044F\u0434\u0436\u0435\u043D\u0430 \u0437 \u043C\u0435\u0440\u0435\u0436\u0456 (\u043B\u0456\u0447\u0438\u043B\u044C\u043D\u0438\u043A \u043F\u0440\u0438\u0441\u0442\u0440\u043E\u044E, \u043D\u043E\u0432\u0456\u0448\u0430 \u043F\u0440\u043E\u0448\u0438\u0432\u043A\u0430 \u0437 IP-\u0430\u0434\u0440\u0435\u0441\u043E\u044E)",
        "zh-cn": "\u4ECE\u7535\u7F51\u5145\u5165\u7684\u7535\u91CF\uFF08\u8BBE\u5907\u8BA1\u6570\u5668\uFF0C\u9700\u8F83\u65B0\u56FA\u4EF6\u548C IP \u5730\u5740\uFF09"
      },
      type: "number",
      role: "value.energy.consumed",
      unit: "kWh"
    },
    {
      id: `${b}.energyToHome`,
      name: {
        en: "Energy delivered to the house (counter of the device, newer firmware with IP address)",
        de: "Ans Haus abgegebene Energie (Z\xE4hler des Ger\xE4ts, neuere Firmware mit IP-Adresse)",
        ru: "\u042D\u043D\u0435\u0440\u0433\u0438\u044F, \u043E\u0442\u0434\u0430\u043D\u043D\u0430\u044F \u0432 \u0434\u043E\u043C (\u0441\u0447\u0451\u0442\u0447\u0438\u043A \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430, \u043D\u043E\u0432\u0430\u044F \u043F\u0440\u043E\u0448\u0438\u0432\u043A\u0430 \u0441 IP-\u0430\u0434\u0440\u0435\u0441\u043E\u043C)",
        pt: "Energia fornecida \xE0 casa (contador do dispositivo, firmware recente com endere\xE7o IP)",
        nl: "Aan het huis geleverde energie (teller van het apparaat, nieuwere firmware met IP-adres)",
        fr: "\xC9nergie fournie \xE0 la maison (compteur de l'appareil, firmware r\xE9cent avec adresse IP)",
        it: "Energia fornita alla casa (contatore del dispositivo, firmware recente con indirizzo IP)",
        es: "Energ\xEDa entregada a la casa (contador del dispositivo, firmware reciente con direcci\xF3n IP)",
        pl: "Energia oddana do domu (licznik urz\u0105dzenia, nowsze oprogramowanie z adresem IP)",
        uk: "\u0415\u043D\u0435\u0440\u0433\u0456\u044F, \u0432\u0456\u0434\u0434\u0430\u043D\u0430 \u0432 \u0431\u0443\u0434\u0438\u043D\u043E\u043A (\u043B\u0456\u0447\u0438\u043B\u044C\u043D\u0438\u043A \u043F\u0440\u0438\u0441\u0442\u0440\u043E\u044E, \u043D\u043E\u0432\u0456\u0448\u0430 \u043F\u0440\u043E\u0448\u0438\u0432\u043A\u0430 \u0437 IP-\u0430\u0434\u0440\u0435\u0441\u043E\u044E)",
        "zh-cn": "\u5411\u5BB6\u5EAD\u8F93\u51FA\u7684\u7535\u91CF\uFF08\u8BBE\u5907\u8BA1\u6570\u5668\uFF0C\u9700\u8F83\u65B0\u56FA\u4EF6\u548C IP \u5730\u5740\uFF09"
      },
      type: "number",
      role: "value.energy.produced",
      unit: "kWh"
    }
  ];
}
function packStates(name, sn) {
  const b = `devices.${name}.packs.${sn}`;
  return [
    {
      id: `${b}.soc`,
      name: {
        en: "State of charge",
        de: "Ladestand",
        ru: "\u0423\u0440\u043E\u0432\u0435\u043D\u044C \u0437\u0430\u0440\u044F\u0434\u0430",
        pt: "Estado de carga",
        nl: "Laadtoestand",
        fr: "\xC9tat de charge",
        it: "Stato di carica",
        es: "Estado de carga",
        pl: "Stan na\u0142adowania",
        uk: "\u0420\u0456\u0432\u0435\u043D\u044C \u0437\u0430\u0440\u044F\u0434\u0443",
        "zh-cn": "\u8377\u7535\u72B6\u6001"
      },
      type: "number",
      role: "value.battery",
      unit: "%"
    },
    {
      id: `${b}.power`,
      name: {
        en: "Power",
        de: "Leistung",
        ru: "\u041C\u043E\u0449\u043D\u043E\u0441\u0442\u044C",
        pt: "Pot\xEAncia",
        nl: "Vermogen",
        fr: "Puissance",
        it: "Potenza",
        es: "Potencia",
        pl: "Moc",
        uk: "\u041F\u043E\u0442\u0443\u0436\u043D\u0456\u0441\u0442\u044C",
        "zh-cn": "\u529F\u7387"
      },
      type: "number",
      role: "value.power",
      unit: "W"
    },
    {
      id: `${b}.state`,
      name: {
        en: "State",
        de: "Zustand",
        ru: "\u0421\u043E\u0441\u0442\u043E\u044F\u043D\u0438\u0435",
        pt: "Estado",
        nl: "Toestand",
        fr: "\xC9tat",
        it: "Stato",
        es: "Estado",
        pl: "Stan",
        uk: "\u0421\u0442\u0430\u043D",
        "zh-cn": "\u72B6\u6001"
      },
      type: "string",
      role: "text"
    },
    {
      id: `${b}.temperature`,
      name: {
        en: "Highest temperature",
        de: "H\xF6chste Temperatur",
        ru: "\u041C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u0442\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u0430",
        pt: "Temperatura mais alta",
        nl: "Hoogste temperatuur",
        fr: "Temp\xE9rature la plus \xE9lev\xE9e",
        it: "Temperatura pi\xF9 alta",
        es: "Temperatura m\xE1s alta",
        pl: "Najwy\u017Csza temperatura",
        uk: "\u041D\u0430\u0439\u0432\u0438\u0449\u0430 \u0442\u0435\u043C\u043F\u0435\u0440\u0430\u0442\u0443\u0440\u0430",
        "zh-cn": "\u6700\u9AD8\u6E29\u5EA6"
      },
      type: "number",
      role: "value.temperature",
      unit: "\xB0C"
    },
    {
      id: `${b}.minCellVoltage`,
      name: {
        en: "Lowest cell voltage",
        de: "Niedrigste Zellspannung",
        ru: "\u041C\u0438\u043D\u0438\u043C\u0430\u043B\u044C\u043D\u043E\u0435 \u043D\u0430\u043F\u0440\u044F\u0436\u0435\u043D\u0438\u0435 \u044F\u0447\u0435\u0439\u043A\u0438",
        pt: "Tens\xE3o de c\xE9lula mais baixa",
        nl: "Laagste celspanning",
        fr: "Tension de cellule la plus basse",
        it: "Tensione di cella pi\xF9 bassa",
        es: "Tensi\xF3n de celda m\xE1s baja",
        pl: "Najni\u017Csze napi\u0119cie ogniwa",
        uk: "\u041D\u0430\u0439\u043D\u0438\u0436\u0447\u0430 \u043D\u0430\u043F\u0440\u0443\u0433\u0430 \u043A\u043E\u043C\u0456\u0440\u043A\u0438",
        "zh-cn": "\u6700\u4F4E\u7535\u82AF\u7535\u538B"
      },
      type: "number",
      role: "value.voltage",
      unit: "V"
    },
    {
      id: `${b}.maxCellVoltage`,
      name: {
        en: "Highest cell voltage",
        de: "H\xF6chste Zellspannung",
        ru: "\u041C\u0430\u043A\u0441\u0438\u043C\u0430\u043B\u044C\u043D\u043E\u0435 \u043D\u0430\u043F\u0440\u044F\u0436\u0435\u043D\u0438\u0435 \u044F\u0447\u0435\u0439\u043A\u0438",
        pt: "Tens\xE3o de c\xE9lula mais alta",
        nl: "Hoogste celspanning",
        fr: "Tension de cellule la plus haute",
        it: "Tensione di cella pi\xF9 alta",
        es: "Tensi\xF3n de celda m\xE1s alta",
        pl: "Najwy\u017Csze napi\u0119cie ogniwa",
        uk: "\u041D\u0430\u0439\u0432\u0438\u0449\u0430 \u043D\u0430\u043F\u0440\u0443\u0433\u0430 \u043A\u043E\u043C\u0456\u0440\u043A\u0438",
        "zh-cn": "\u6700\u9AD8\u7535\u82AF\u7535\u538B"
      },
      type: "number",
      role: "value.voltage",
      unit: "V"
    },
    {
      id: `${b}.voltage`,
      name: {
        en: "Voltage",
        de: "Spannung",
        ru: "\u041D\u0430\u043F\u0440\u044F\u0436\u0435\u043D\u0438\u0435",
        pt: "Tens\xE3o",
        nl: "Spanning",
        fr: "Tension",
        it: "Tensione",
        es: "Tensi\xF3n",
        pl: "Napi\u0119cie",
        uk: "\u041D\u0430\u043F\u0440\u0443\u0433\u0430",
        "zh-cn": "\u7535\u538B"
      },
      type: "number",
      role: "value.voltage",
      unit: "V"
    },
    {
      id: `${b}.current`,
      name: {
        en: "Current (negative = discharging)",
        de: "Strom (negativ = Entladen)",
        ru: "\u0422\u043E\u043A (\u043E\u0442\u0440\u0438\u0446\u0430\u0442\u0435\u043B\u044C\u043D\u044B\u0439 = \u0440\u0430\u0437\u0440\u044F\u0434)",
        pt: "Corrente (negativa = descarga)",
        nl: "Stroom (negatief = ontladen)",
        fr: "Courant (n\xE9gatif = d\xE9charge)",
        it: "Corrente (negativa = scarica)",
        es: "Corriente (negativa = descarga)",
        pl: "Pr\u0105d (ujemny = roz\u0142adowanie)",
        uk: "\u0421\u0442\u0440\u0443\u043C (\u0432\u0456\u0434'\u0454\u043C\u043D\u0438\u0439 = \u0440\u043E\u0437\u0440\u044F\u0434)",
        "zh-cn": "\u7535\u6D41\uFF08\u8D1F\u503C = \u653E\u7535\uFF09"
      },
      type: "number",
      role: "value.current",
      unit: "A"
    },
    {
      id: `${b}.firmware`,
      name: {
        en: "Firmware",
        de: "Firmware",
        ru: "\u041F\u0440\u043E\u0448\u0438\u0432\u043A\u0430",
        pt: "Firmware",
        nl: "Firmware",
        fr: "Micrologiciel",
        it: "Firmware",
        es: "Firmware",
        pl: "Oprogramowanie",
        uk: "\u041F\u0440\u043E\u0448\u0438\u0432\u043A\u0430",
        "zh-cn": "\u56FA\u4EF6"
      },
      type: "string",
      role: "info.firmware"
    }
  ];
}
const PACK_DISCOVERY_MS = 10 * 60 * 1e3;
const HEARTBEAT_MS = 1e4;
class BatteryControl extends utils.Adapter {
  cache = new import_stateCache.StateCache();
  controller;
  cycleTimer;
  packTimer;
  zendureDrivers = [];
  /** Name in the settings -> name in the object tree (special characters replaced, made unique). */
  deviceNames = /* @__PURE__ */ new Map();
  /** Time last written to info.heartbeat [ms]. */
  heartbeatMs = 0;
  ownValues = /* @__PURE__ */ new Map();
  pendingWrites = /* @__PURE__ */ new Set();
  /** Type of the object of a written foreign state, "missing" without object (checked once per id). */
  foreignObjectKnown = /* @__PURE__ */ new Map();
  /** property objects of devices on an own broker that exist already */
  propertyObjects = /* @__PURE__ */ new Set();
  propertyChain = Promise.resolve();
  debugLast = /* @__PURE__ */ new Map();
  warnLast = /* @__PURE__ */ new Map();
  /** A direction test of the settings page is running. */
  testRunning = false;
  /** Writes that end the running direction test (sent on unload if the test cannot finish). */
  testStop;
  /** The saved settings are incomplete: the adapter runs without control (direction tests are allowed). */
  configIncomplete = false;
  settings = {
    enabled: true,
    followOptimizer: true,
    switchThresholdW: 100,
    evccMode: 1
  };
  /** @param options adapter options */
  constructor(options = {}) {
    super({ ...options, name: "evcc-battery-control" });
    this.on("ready", this.onReady.bind(this));
    this.on("stateChange", this.onStateChange.bind(this));
    this.on("unload", this.onUnload.bind(this));
    this.on("message", this.onMessage.bind(this));
  }
  /** Checks the settings, creates drivers, objects and subscriptions and starts the cycle. */
  async onReady() {
    await this.setState("info.connection", false, true);
    const cfg = this.config;
    const params = {
      ...import_params.DEFAULT_PARAMS,
      kp: cfg.kp > 0 ? cfg.kp : import_params.DEFAULT_PARAMS.kp,
      ki: cfg.ki >= 0 ? cfg.ki : import_params.DEFAULT_PARAMS.ki,
      deadbandW: cfg.deadbandW >= 0 ? cfg.deadbandW : import_params.DEFAULT_PARAMS.deadbandW,
      intervalMs: Math.min(10, Math.max(1, cfg.intervalSec || 2)) * 1e3
    };
    if (await this.migrateSettings()) {
      return;
    }
    const all = (0, import_config.splitBatteries)(cfg.batteries);
    const zendure = all.zendure.filter((d) => d.enabled).map((d) => ({ ...d, ...(0, import_discovery.splitZendureDevice)(d.device) }));
    const generic = [];
    const presetProblems = [];
    for (const d of all.generic.filter((d2) => d2.enabled)) {
      const r = await this.applyPreset(d);
      r.warnings.forEach((w) => this.log.warn(`${d.name}: ${w}`));
      if (r.error) {
        presetProblems.push(`${d.name}: ${r.error}`);
      } else {
        const limits = (0, import_presets.asPreset)(d.preset) ? {} : await this.readLimits(d);
        for (const [id, l] of Object.entries(limits)) {
          this.log.info(
            `${d.name}: ${id} accepts ${l.min ? `at least ${l.min}` : "any small value"}, ${l.max ? `at most ${l.max}` : "no maximum"}${l.step ? `, in steps of ${l.step}` : ""} - the control keeps to it.`
          );
        }
        generic.push({ ...r.config, limits });
      }
    }
    const observedCfg = [];
    for (const o of all.observed.filter((o2) => o2.enabled)) {
      const { enabled: _enabled, ...c } = o;
      observedCfg.push({
        ...c,
        connectionId: await this.connectionStateOf(c.socId),
        socScale: await this.sunSpecSocScale(c.socId)
      });
    }
    const problems = [...presetProblems, ...this.validate(zendure, generic, observedCfg)];
    if (problems.length) {
      problems.forEach((p) => this.log.error(`Settings: ${p}`));
      this.log.error("Please complete the settings of the instance - the adapter does not control anything yet.");
      this.configIncomplete = true;
      return;
    }
    const io = {
      cache: this.cache,
      log: this.createLog(),
      write: (id, val) => this.writeForeign(id, val)
    };
    const used = /* @__PURE__ */ new Set();
    const keep = await this.existingDevices();
    const gridStandard = Math.min(9, Math.max(0, Math.round(Number(cfg.zendureGridStandard) || 0)));
    const step = (v, def) => {
      const n = Math.round(Number(v));
      return n >= 1 && n <= 500 ? n : def;
    };
    const steps = {
      chargeStepW: step(cfg.zendureChargeStepW, import_zendureIot.DEFAULT_STEPS.chargeStepW),
      dischargeStepW: step(cfg.zendureDischargeStepW, import_zendureIot.DEFAULT_STEPS.dischargeStepW),
      minW: step(cfg.zendureMinPowerW, import_zendureIot.DEFAULT_STEPS.minW)
    };
    this.zendureDrivers = [];
    for (const d of zendure) {
      const c = { ...d, name: this.uniqueName(d.name, keep, used) };
      const t = (0, import_zendureIot.iotTopics)(d.mqttBase, d.deviceId);
      const local = t ? await this.getForeignObjectAsync((0, import_zendureIot.reportStateId)(t)) : null;
      this.zendureDrivers.push(
        local ? new import_zendureIot.ZendureIotDriver(
          c,
          io,
          params,
          (instance, topic, message) => this.sendTo(instance, "sendMessage2Client", { topic, message, retain: false }),
          gridStandard,
          {
            start: (cb, ms) => this.setTimeout(cb, ms),
            stop: (h) => this.clearTimeout(h)
          },
          steps
        ) : new import_zendureMqtt.ZendureMqttDriver(c, io, params, steps.minW)
      );
      if (local) {
        this.log.info(`${c.name}: connected via an own MQTT broker (experimental).`);
        if (!cfg.zendureOwnBroker) {
          this.log.warn(
            `${c.name}: expert mode "own MQTT broker" is off in the Expert tab - country and power steps use the defaults. Please switch it on and check them.`
          );
        }
      }
    }
    const drivers = [
      ...this.zendureDrivers,
      ...generic.map((d) => new import_generic.GenericDriver({ ...d, name: this.uniqueName(d.name, keep, used) }, io, params))
    ];
    for (const d of drivers) {
      const problem = (0, import_capacity.capacityProblem)(d.capacityWh);
      if (problem) {
        this.log.warn(`${d.name}: capacity - ${problem}. Please check the settings.`);
      }
    }
    const observed = observedCfg.map(
      (o) => new import_observed.ObservedBattery({ ...o, name: this.uniqueName(o.name, keep, used) }, this.cache)
    );
    for (const o of observed) {
      if (!o.measuresPower) {
        this.log.warn(
          `${o.cfg.name}: no power data point - without it the other batteries cannot tell whether it charges or discharges right now. Please add it.`
        );
      }
    }
    const parked = (0, import_config.disabledBatteryNames)(cfg.batteries).map(
      (n) => (0, import_objectNames.chooseDeviceIdName)(n, this.FORBIDDEN_CHARS, keep, used)
    );
    await this.createObjects(
      drivers.map((d) => d.name),
      cfg.useEvcc,
      observed.map((o) => o.cfg.name),
      parked
    );
    await this.loadSettings();
    this.controller = new import_controller.BatteryController(
      drivers,
      io,
      params,
      {
        gridStateId: cfg.gridStateId,
        gridInvert: cfg.gridInvert === true,
        evccBase: cfg.useEvcc ? (cfg.evccBase || "").trim().replace(/\.$/, "") : "",
        evccBatteryIndex: Number(cfg.evccBatteryIndex) > 0 ? Number(cfg.evccBatteryIndex) : 1,
        autoTune: cfg.autoTune !== false,
        onIntervalChange: (ms) => this.startCycleTimer(ms)
      },
      this.settings,
      (id, val) => this.publish(id, val),
      new import_observed.Coordinator(observed)
    );
    await this.publishFailsafe(drivers);
    await this.trackForeignStates(this.controller.stateIds());
    this.subscribeStates("control.*");
    this.subscribeStates("devices.*.test.start");
    this.subscribeStates("devices.*.test.stop");
    await this.setupOwnBrokerControls();
    await this.checkCommandStates();
    await this.loadSelfTestResults(drivers.map((d) => d.name));
    await this.discoverPacks();
    this.packTimer = this.setInterval(
      () => void this.discoverPacks().catch((e) => this.log.debug(`Pack discovery failed: ${String(e)}`)),
      PACK_DISCOVERY_MS
    );
    if (this.zendureDrivers.some((d) => d instanceof import_zendureIot.ZendureIotDriver)) {
      this.setTimeout(
        () => void this.discoverPacks().catch((e) => this.log.debug(`Pack discovery failed: ${String(e)}`)),
        3e4
      );
    }
    this.controller.start();
    this.log.info(
      `Starting with ${drivers.length} batter${drivers.length === 1 ? "y" : "ies"} (${drivers.map((d) => d.name).join(", ")})${observed.length ? `, observing ${observed.map((o) => o.cfg.name).join(", ")}` : ""}, cycle ${this.controller.intervalMs / 1e3} s${cfg.useEvcc ? `, evcc at ${cfg.evccBase}` : ""}.`
    );
    this.startCycleTimer(this.controller.intervalMs);
  }
  /**
   * (Re)starts the control cycle; the automatic tuning may change its time after a self test.
   *
   * @param ms cycle time
   */
  startCycleTimer(ms) {
    if (!this.controller) {
      return;
    }
    if (this.cycleTimer) {
      this.clearInterval(this.cycleTimer);
    }
    this.cycleTimer = this.setInterval(() => {
      var _a;
      (_a = this.controller) == null ? void 0 : _a.cycle();
      this.heartbeat();
    }, ms);
  }
  /**
   * Publishes in info.failsafe what an external watchdog must send to set every battery to 0 W when
   * info.heartbeat stops. Built from the drivers only, so new battery types are covered automatically.
   *
   * @param drivers all batteries
   */
  async publishFailsafe(drivers) {
    const plan = (0, import_failsafe.failsafePlan)(drivers);
    await this.setState("info.failsafe", JSON.stringify(plan), true);
    const outside = plan.other.filter((o) => !o.revertsByItself).map((o) => o.battery);
    if (outside.length) {
      this.log.debug(
        `External watchdog: ${outside.join(", ")} cannot be set to 0 W via MQTT - only the adapter itself can stop ${outside.length === 1 ? "it" : "them"}.`
      );
    }
  }
  /**
   * Writes info.heartbeat (time of the last cycle that controlled the batteries), at most every HEARTBEAT_MS. It
   * stops while the control is off or failing, so an external watchdog (e.g. on another server, via MQTT) can set
   * the batteries to 0 W when the adapter, the host or the connection fails.
   */
  heartbeat() {
    var _a, _b;
    const ts = (_b = (_a = this.controller) == null ? void 0 : _a.lastControlMs) != null ? _b : 0;
    if (ts > 0 && ts - this.heartbeatMs >= HEARTBEAT_MS) {
      this.heartbeatMs = ts;
      this.setState("info.heartbeat", ts, true).catch(() => void 0);
    }
  }
  /**
   * 0.5.0 joined the lists "Zendure" and "Other batteries" into one list. Copies the old lists once and saves
   * them as the new list; saving restarts the instance. The old lists stay, so a downgrade still works.
   *
   * @returns true if the settings were changed (the instance restarts, nothing else to do)
   */
  async migrateSettings() {
    var _a;
    const cfg = this.config;
    if (cfg.batteriesMigrated || ((_a = cfg.batteries) == null ? void 0 : _a.length)) {
      return false;
    }
    const batteries = (0, import_config.migrateBatteries)(cfg.zendureDevices, cfg.genericDevices);
    if (!batteries.length) {
      return false;
    }
    this.log.info(
      `Settings: ${batteries.length} batter${batteries.length === 1 ? "y" : "ies"} moved to the new tab "Batteries" (${batteries.map((b) => b.name).join(", ")}) - the instance restarts.`
    );
    await this.extendForeignObjectAsync(`system.adapter.${this.namespace}`, {
      native: { batteries, batteriesMigrated: true }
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
  validate(zendure, generic, observed = []) {
    var _a;
    const p = [];
    if (!this.config.gridStateId) {
      p.push("no grid meter selected");
    }
    if (zendure.length + generic.length === 0) {
      const off = ((_a = this.config.batteries) != null ? _a : []).filter((d) => d.enabled === false).map((d) => `"${d.name || "?"}"`);
      p.push(
        off.length ? `no active battery - ${off.join(", ")} ${off.length === 1 ? "is" : "are"} switched off (tick "Control this battery")` : "no battery configured"
      );
    }
    zendure.forEach((d, i) => {
      if (!d.mqttBase || !d.deviceId) {
        p.push(`Zendure device ${i + 1} (${d.name || "?"}): please choose the device`);
      }
    });
    const seen = /* @__PURE__ */ new Set();
    zendure.forEach((d, i) => {
      const key = `${d.mqttBase}.${d.deviceId}`;
      if (d.mqttBase && d.deviceId && seen.has(key)) {
        p.push(`Zendure device ${i + 1} (${d.name || "?"}): this device is chosen twice`);
      }
      seen.add(key);
    });
    generic.forEach((d, i) => {
      const label = `battery ${i + 1} (${d.name || "?"})`;
      if (!d.socId) {
        p.push(`${label}: state of charge state is required`);
      }
      if (d.setpointMode === "split" ? !d.chargeId || !d.dischargeId : !d.setpointId) {
        p.push(`${label}: setpoint state(s) required`);
      }
      if (!(d.maxChargeW > 0) && !(d.maxDischargeW > 0)) {
        p.push(`${label}: maximum charge or discharge power required`);
      }
      const active = (g) => g.setpointMode === "split" ? [g.chargeId, g.dischargeId] : [g.setpointId];
      if (active(d).some((id) => id && generic.some((o, j) => j < i && active(o).includes(id)))) {
        p.push(`${label}: its setpoint is already used by another battery`);
      }
    });
    observed.forEach((o, i) => {
      const label = `observed battery ${i + 1} (${o.name || "?"})`;
      if (!o.socId) {
        p.push(`${label}: state of charge state is required`);
      }
      if (!(o.chargeFromSoc > o.dischargeAtSoc + o.hysteresis)) {
        p.push(`${label}: "charge others from" must be higher than "discharge others at" plus the hysteresis`);
      }
    });
    if (observed.length && zendure.length + generic.length === 0) {
      p.push("a battery that regulates itself needs at least one battery the adapter controls");
    }
    if (this.config.useEvcc && !this.config.evccBase) {
      p.push("evcc is enabled, but its MQTT folder is missing");
    }
    return p;
  }
  /**
   * @param raw configured name
   * @param keep id parts of the batteries that already exist in the object tree
   * @param used names already given
   * @returns a name usable as object id, unique within this instance
   */
  uniqueName(raw, keep, used) {
    const name = (0, import_objectNames.chooseDeviceIdName)(raw, this.FORBIDDEN_CHARS, keep, used);
    this.deviceNames.set(raw.trim(), name);
    return name;
  }
  /**
   * @returns id parts of the batteries that already exist in the object tree (devices.<name>)
   */
  async existingDevices() {
    const prefix = `${this.namespace}.devices.`;
    const keep = /* @__PURE__ */ new Set();
    for (const type of ["device", "channel"]) {
      const rows = await this.getObjectViewAsync("system", type, {
        startkey: prefix,
        endkey: `${prefix}\u9999`
      });
      for (const row of rows.rows) {
        const name = row.id.substring(prefix.length);
        if (!name.includes(".")) {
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
  async createObjects(names, useEvcc, observedNames = [], parkedNames = []) {
    var _a, _b;
    const channels = [
      [
        "control",
        {
          en: "Control",
          de: "Steuerung",
          ru: "\u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435",
          pt: "Controlo",
          nl: "Regeling",
          fr: "R\xE9gulation",
          it: "Regolazione",
          es: "Control",
          pl: "Regulacja",
          uk: "\u041A\u0435\u0440\u0443\u0432\u0430\u043D\u043D\u044F",
          "zh-cn": "\u63A7\u5236"
        }
      ],
      [
        "status",
        {
          en: "Status",
          de: "Status",
          ru: "\u0421\u0442\u0430\u0442\u0443\u0441",
          pt: "Estado",
          nl: "Status",
          fr: "Statut",
          it: "Stato",
          es: "Estado",
          pl: "Status",
          uk: "\u0421\u0442\u0430\u0442\u0443\u0441",
          "zh-cn": "\u72B6\u6001"
        }
      ],
      [
        "devices",
        {
          en: "Batteries",
          de: "Akkus",
          ru: "\u0410\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u044B",
          pt: "Baterias",
          nl: "Batterijen",
          fr: "Batteries",
          it: "Batterie",
          es: "Bater\xEDas",
          pl: "Akumulatory",
          uk: "\u0410\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u0438",
          "zh-cn": "\u7535\u6C60"
        }
      ]
    ];
    if (useEvcc) {
      channels.push([
        "evcc",
        {
          en: "Values for evcc (one virtual battery)",
          de: "Werte f\xFCr evcc (ein virtueller Akku)",
          ru: "\u0417\u043D\u0430\u0447\u0435\u043D\u0438\u044F \u0434\u043B\u044F evcc (\u043E\u0434\u0438\u043D \u0432\u0438\u0440\u0442\u0443\u0430\u043B\u044C\u043D\u044B\u0439 \u0430\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440)",
          pt: "Valores para o evcc (uma bateria virtual)",
          nl: "Waarden voor evcc (\xE9\xE9n virtuele batterij)",
          fr: "Valeurs pour evcc (une batterie virtuelle)",
          it: "Valori per evcc (una batteria virtuale)",
          es: "Valores para evcc (una bater\xEDa virtual)",
          pl: "Warto\u015Bci dla evcc (jeden wirtualny akumulator)",
          uk: "\u0417\u043D\u0430\u0447\u0435\u043D\u043D\u044F \u0434\u043B\u044F evcc (\u043E\u0434\u0438\u043D \u0432\u0456\u0440\u0442\u0443\u0430\u043B\u044C\u043D\u0438\u0439 \u0430\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440)",
          "zh-cn": "\u4F9B evcc \u4F7F\u7528\u7684\u6570\u503C\uFF08\u4E00\u4E2A\u865A\u62DF\u7535\u6C60\uFF09"
        }
      ]);
    }
    for (const [id, name] of channels) {
      await this.extendObject(id, {
        type: id === "devices" ? "folder" : "channel",
        common: { name },
        native: {}
      });
    }
    for (const name of observedNames) {
      await this.extendObject(`devices.${name}`, { type: "device", common: { name }, native: {} });
    }
    for (const name of names) {
      await this.extendObject(`devices.${name}`, { type: "device", common: { name }, native: {} });
      await this.extendObject(`devices.${name}.test`, {
        type: "channel",
        common: {
          // The stored results give the control tuning after a restart, so the name warns against deleting.
          name: {
            en: "Self test (results are needed by the control, do not delete)",
            de: "Einmessen (Ergebnisse werden f\xFCr die Regelung gebraucht, nicht l\xF6schen)",
            ru: "\u0421\u0430\u043C\u043E\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 (\u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u044B \u043D\u0443\u0436\u043D\u044B \u0434\u043B\u044F \u0440\u0435\u0433\u0443\u043B\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u044F, \u043D\u0435 \u0443\u0434\u0430\u043B\u044F\u0442\u044C)",
            pt: "Autoteste (resultados necess\xE1rios ao controlo, n\xE3o apagar)",
            nl: "Zelftest (resultaten nodig voor de regeling, niet verwijderen)",
            fr: "Autotest (r\xE9sultats n\xE9cessaires \xE0 la r\xE9gulation, ne pas supprimer)",
            it: "Autotest (risultati necessari alla regolazione, non eliminare)",
            es: "Autoprueba (resultados necesarios para el control, no borrar)",
            pl: "Autotest (wyniki potrzebne do regulacji, nie usuwa\u0107)",
            uk: "\u0421\u0430\u043C\u043E\u043F\u0435\u0440\u0435\u0432\u0456\u0440\u043A\u0430 (\u0440\u0435\u0437\u0443\u043B\u044C\u0442\u0430\u0442\u0438 \u043F\u043E\u0442\u0440\u0456\u0431\u043D\u0456 \u0434\u043B\u044F \u0440\u0435\u0433\u0443\u043B\u044E\u0432\u0430\u043D\u043D\u044F, \u043D\u0435 \u0432\u0438\u0434\u0430\u043B\u044F\u0442\u0438)",
            "zh-cn": "\u81EA\u68C0\uFF08\u63A7\u5236\u9700\u8981\u8FD9\u4E9B\u7ED3\u679C\uFF0C\u8BF7\u52FF\u5220\u9664\uFF09"
          }
        },
        native: {}
      });
    }
    const all = [
      ...this.zendureDrivers.flatMap((d) => zendureInfoStates(d.name)),
      ...this.zendureDrivers.filter((d) => d.probesMinPower).flatMap((d) => minPowerStates(d.name)),
      ...CONTROL_STATES,
      ...STATUS_STATES,
      ...useEvcc ? EVCC_STATES : [],
      ...names.flatMap(deviceStates),
      ...observedNames.flatMap(observedStates)
    ];
    await this.createStates(all);
    for (const type of ["device", "channel"]) {
      const existing = await this.getObjectViewAsync("system", type, {
        startkey: `${this.namespace}.devices.`,
        endkey: `${this.namespace}.devices.\u9999`
      });
      const found = existing.rows.map((row) => row.id.substring(`${this.namespace}.devices.`.length)).filter((name) => !name.includes("."));
      for (const name of (0, import_config.unusedDevices)(found, [...names, ...observedNames, ...parkedNames])) {
        await this.removeUnused(`devices.${name}`, `battery "${name}" (no longer in the settings)`);
      }
      for (const name of found.filter((n) => parkedNames.includes(n))) {
        for (const [id, val] of [
          [`devices.${name}.status`, "switched off"],
          [`devices.${name}.power`, 0]
        ]) {
          if (await this.getObjectAsync(id)) {
            await this.setState(id, val, true);
          }
        }
      }
    }
    if (!useEvcc && await this.getObjectAsync("evcc")) {
      await this.removeUnused("evcc", "evcc values (evcc is switched off)");
    }
    for (const id of ["status.deadband", "status.interval"]) {
      const o = await this.getObjectAsync(id);
      if (o && !Object.keys((_b = (_a = o.common) == null ? void 0 : _a.custom) != null ? _b : {}).length) {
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
  async removeUnused(id, what) {
    const full = `${this.namespace}.${id}`;
    const states = await this.getObjectViewAsync("system", "state", {
      startkey: `${full}.`,
      endkey: `${full}.\u9999`
    });
    const custom = states.rows.find((r) => {
      var _a, _b, _c;
      return Object.keys((_c = (_b = (_a = r.value) == null ? void 0 : _a.common) == null ? void 0 : _b.custom) != null ? _c : {}).length > 0;
    });
    if (custom) {
      this.log.warn(
        `Kept the states of ${what}: ${custom.id} has settings of other adapters (e.g. history). Delete the objects yourself if they are no longer needed.`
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
  async createStates(states) {
    for (const s of states) {
      const common = {
        name: s.name,
        type: s.type,
        role: s.role,
        // Buttons are write-only by convention.
        read: !s.role.startsWith("button"),
        write: !!s.write
      };
      if (s.unit) {
        common.unit = s.unit;
      }
      if (s.def !== void 0) {
        common.def = s.def;
      }
      if (s.min !== void 0) {
        common.min = s.min;
      }
      if (s.max !== void 0) {
        common.max = s.max;
      }
      if (s.states) {
        common.states = s.states;
      }
      await this.extendObject(s.id, { type: "state", common, native: {} });
    }
  }
  /**
   * Creates the control states of the devices on an own broker and fills properties and controls from their
   * reports.
   */
  async setupOwnBrokerControls() {
    const iot = this.zendureDrivers.filter((d) => d instanceof import_zendureIot.ZendureIotDriver);
    for (const d of iot) {
      const b = `devices.${d.name}`;
      await this.extendObject(`${b}.properties`, {
        type: "channel",
        common: {
          name: {
            en: "Values of the device",
            de: "Werte des Ger\xE4ts",
            ru: "\u0417\u043D\u0430\u0447\u0435\u043D\u0438\u044F \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430",
            pt: "Valores do dispositivo",
            nl: "Waarden van het apparaat",
            fr: "Valeurs de l'appareil",
            it: "Valori del dispositivo",
            es: "Valores del dispositivo",
            pl: "Warto\u015Bci urz\u0105dzenia",
            uk: "\u0417\u043D\u0430\u0447\u0435\u043D\u043D\u044F \u043F\u0440\u0438\u0441\u0442\u0440\u043E\u044E",
            "zh-cn": "\u8BBE\u5907\u6570\u503C"
          }
        },
        native: {}
      });
      await this.extendObject(`${b}.control`, {
        type: "channel",
        common: {
          name: {
            en: "Device settings",
            de: "Ger\xE4te-Einstellungen",
            ru: "\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0443\u0441\u0442\u0440\u043E\u0439\u0441\u0442\u0432\u0430",
            pt: "Defini\xE7\xF5es do dispositivo",
            nl: "Apparaatinstellingen",
            fr: "Param\xE8tres de l'appareil",
            it: "Impostazioni del dispositivo",
            es: "Ajustes del dispositivo",
            pl: "Ustawienia urz\u0105dzenia",
            uk: "\u041D\u0430\u043B\u0430\u0448\u0442\u0443\u0432\u0430\u043D\u043D\u044F \u043F\u0440\u0438\u0441\u0442\u0440\u043E\u044E",
            "zh-cn": "\u8BBE\u5907\u8BBE\u7F6E"
          }
        },
        native: {}
      });
      for (const def of import_zendureControls.CONTROLS) {
        await this.extendObject(`${b}.control.${def.key}`, {
          type: "state",
          common: (0, import_zendureControls.controlCommon)(def),
          native: {}
        });
      }
      d.onProperties((props) => {
        this.propertyChain = this.propertyChain.then(() => this.updateProperties(d, props)).catch(
          (e) => this.log.debug(
            `${d.name}: properties not written: ${e instanceof Error ? e.message : String(e)}`
          )
        );
      });
    }
    if (iot.length) {
      this.subscribeStates("devices.*.control.*");
    }
  }
  /**
   * Writes the reported values of a device on an own broker into devices.<name>.properties and .control.
   *
   * @param d driver
   * @param props all properties seen so far
   */
  async updateProperties(d, props) {
    const b = `devices.${d.name}`;
    for (const [key, raw] of props) {
      const val = (0, import_zendureControls.displayValue)(key, raw);
      if (val === void 0) {
        continue;
      }
      const id = `${b}.properties.${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
      if (!this.propertyObjects.has(id)) {
        await this.extendObject(id, { type: "state", common: (0, import_zendureControls.propertyCommon)(key, raw), native: {} });
        this.propertyObjects.add(id);
      }
      this.publish(id, val);
    }
    for (const def of import_zendureControls.CONTROLS) {
      const val = (0, import_zendureControls.controlValue)(def, props);
      if (val !== void 0) {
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
  onControlWrite(id, name, key, val) {
    const d = this.zendureDrivers.find(
      (z) => z instanceof import_zendureIot.ZendureIotDriver && z.name === name
    );
    const def = import_zendureControls.CONTROLS.find((c) => c.key === key);
    if (!d || !def) {
      return;
    }
    const rel = id.substring(this.namespace.length + 1);
    this.ownValues.delete(rel);
    const reject = (why) => {
      this.log.warn(`${name}: ${key} not sent - ${why}.`);
      const current = (0, import_zendureControls.controlValue)(def, d.properties());
      if (current !== void 0) {
        this.publish(rel, current);
      }
    };
    if (def.locked && this.settings.enabled) {
      reject("only possible while the control is off (control.enabled = false)");
      return;
    }
    const v = (0, import_zendureControls.deviceValue)(def, val);
    if (typeof v === "string") {
      reject(v);
      return;
    }
    this.log.info(`${name}: ${key} set to ${String(val)} by hand.`);
    if (key === "setAutoInputOutputLimit") {
      d.manualPower(v);
    } else {
      d.writeProperties({ [key]: v });
    }
  }
  /**
   * Finds the battery packs of the Zendure devices in the MQTT discovery of the app, creates their states and
   * removes those of packs that are gone.
   */
  async discoverPacks() {
    for (const d of this.zendureDrivers) {
      try {
        const sns = d instanceof import_zendureIot.ZendureIotDriver ? d.reportedPacks() : (0, import_zendureMqtt.packsFromDiscovery)(await this.findForeignStates(d.packDiscoveryPattern), d.deviceId);
        if (sns.join(",") === d.packs.join(",")) {
          continue;
        }
        this.log.info(
          `${d.name}: ${sns.length} battery pack(s) found${sns.length ? ` (${sns.join(", ")})` : ""}.`
        );
        if (sns.length) {
          await this.extendObject(`devices.${d.name}.packs`, {
            type: "folder",
            common: {
              name: {
                en: "Battery packs",
                de: "Akkupacks",
                ru: "\u0410\u043A\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u043D\u044B\u0435 \u0431\u043B\u043E\u043A\u0438",
                pt: "Packs de bateria",
                nl: "Batterijpakketten",
                fr: "Packs de batterie",
                it: "Pacchi batteria",
                es: "Paquetes de bater\xEDa",
                pl: "Pakiety akumulator\xF3w",
                uk: "\u0410\u043A\u0443\u043C\u0443\u043B\u044F\u0442\u043E\u0440\u043D\u0456 \u0431\u043B\u043E\u043A\u0438",
                "zh-cn": "\u7535\u6C60\u5305"
              }
            },
            native: {}
          });
        }
        for (const sn of sns) {
          await this.extendObject(`devices.${d.name}.packs.${sn}`, {
            type: "channel",
            common: { name: sn },
            native: {}
          });
          await this.createStates(packStates(d.name, sn));
        }
        d.setPacks(sns);
        const base = `${this.namespace}.devices.${d.name}.packs.`;
        const existing = await this.getObjectViewAsync("system", "channel", {
          startkey: base,
          endkey: `${base}\u9999`
        });
        for (const row of existing.rows) {
          const sn = row.id.substring(base.length);
          if (!sn.includes(".") && !sns.includes(sn)) {
            await this.removeUnused(
              row.id.substring(this.namespace.length + 1),
              `battery pack ${sn} of ${d.name} (no longer reported)`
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
  selfTestFromSettings(msg) {
    const n = msg == null ? void 0 : msg.name;
    const raw = typeof n === "string" ? n.trim() : "";
    const name = this.deviceNames.get(raw);
    if (!this.controller || !name || !this.controller.hasDevice(name)) {
      return { result: "result_selfTestUnknown", args: [] };
    }
    if (!this.controller.enabled) {
      return { result: "result_selfTestControlOff", args: [] };
    }
    this.controller.requestSelfTest(name);
    return { result: "result_selfTestRequested", args: [name] };
  }
  /**
   * Reads the stored self test results, so the tuning is known right after a restart.
   *
   * @param names device names
   */
  async loadSelfTestResults(names) {
    var _a;
    for (const name of names) {
      const b = `devices.${name}.test`;
      const num = async (id) => {
        var _a2;
        return Number((_a2 = await this.getStateAsync(`${b}.${id}`)) == null ? void 0 : _a2.val);
      };
      const responseTimeS = await num("responseTime");
      if (!(responseTimeS > 0)) {
        continue;
      }
      (_a = this.controller) == null ? void 0 : _a.setSelfTestResult(name, {
        deadTimeS: await num("deadTime"),
        responseTimeS,
        settleTimeS: await num("settleTime"),
        gainPct: await num("gain"),
        stepW: await num("stepPower"),
        // Missing (older self test, other device types): NaN = default minimum.
        minChargeW: await num("minCharge"),
        minDischargeW: await num("minDischarge"),
        // Missing (older self test): 0 or NaN = unknown, the settings apply.
        meterNoiseW: await num("meterNoise"),
        meterIntervalS: await num("meterInterval")
      });
    }
  }
  /** Reads the control states into the runtime settings; missing values get their default. */
  async loadSettings() {
    var _a, _b;
    for (const s of CONTROL_STATES) {
      const st = await this.getStateAsync(s.id);
      if ((st == null ? void 0 : st.val) === null || (st == null ? void 0 : st.val) === void 0) {
        await this.setState(s.id, (_a = s.def) != null ? _a : null, true);
        this.applySetting(s.id, (_b = s.def) != null ? _b : null);
      } else {
        this.applySetting(s.id, st.val);
      }
    }
  }
  /**
   * @param id relative id, e.g. "control.enabled"
   * @returns the current runtime value of a control state, undefined if the id is unknown
   */
  settingValue(id) {
    switch (id) {
      case "control.enabled":
        return this.settings.enabled;
      case "control.externalStop":
        return this.settings.externalStop === true;
      case "control.followOptimizer":
        return this.settings.followOptimizer;
      case "control.switchThreshold":
        return this.settings.switchThresholdW;
      case "control.evccMode":
        return this.settings.evccMode;
      default:
        return void 0;
    }
  }
  /**
   * Applies a control state to the runtime settings.
   *
   * @param id relative id, e.g. "control.enabled"
   * @param val value
   * @returns the value as stored (after clamping), undefined if the id is unknown
   */
  applySetting(id, val) {
    switch (id) {
      case "control.enabled":
        this.settings.enabled = (0, import_controlStates.parseSwitch)(val);
        return this.settings.enabled;
      case "control.externalStop":
        this.settings.externalStop = (0, import_controlStates.parseSwitch)(val);
        return this.settings.externalStop;
      case "control.followOptimizer":
        this.settings.followOptimizer = (0, import_controlStates.parseSwitch)(val);
        return this.settings.followOptimizer;
      case "control.switchThreshold":
        this.settings.switchThresholdW = (0, import_controlStates.parseSwitchThreshold)(val);
        return this.settings.switchThresholdW;
      case "control.evccMode":
        this.settings.evccMode = (0, import_controlStates.parseEvccMode)(val);
        return this.settings.evccMode;
      default:
        return void 0;
    }
  }
  /**
   * Subscribes the foreign states and reads their current values into the cache.
   *
   * @param ids state ids
   */
  async trackForeignStates(ids) {
    const unique = [...new Set(ids.filter((id) => !!id))];
    for (const id of unique) {
      await this.subscribeForeignStatesAsync(id);
    }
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
  async checkCommandStates() {
    for (const d of this.zendureDrivers) {
      const missing = [];
      for (const id of d.commandStateIds()) {
        if (!await this.getForeignObjectAsync(id)) {
          missing.push(id.split(".").slice(2).join("/"));
        }
      }
      if (missing.length) {
        this.log.warn(
          `${d.name}: the MQTT adapter has no state for ${missing.join(", ")}. If the device does not follow a command (e.g. stays in "Input mode"), enter these topics in the MQTT instance under "Create topics at start" (MQTT adapter 9.5.0 or newer).`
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
  writeForeign(id, val) {
    this.cache.setLocal(id, val);
    const p = this.writeOrPublish(id, val).catch(
      (e) => this.log.warn(`Could not write ${id}: ${e instanceof Error ? e.message : String(e)}`)
    ).finally(() => this.pendingWrites.delete(p));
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
   * @param id full state id
   * @param val value
   */
  async writeOrPublish(id, val) {
    var _a, _b;
    let type = this.foreignObjectKnown.get(id);
    if (type === void 0) {
      const obj = await this.getForeignObjectAsync(id);
      type = obj ? (_b = (_a = obj.common) == null ? void 0 : _a.type) != null ? _b : "mixed" : "missing";
      this.foreignObjectKnown.set(id, type);
    }
    const target = (0, import_stateCache.mqttPublishTarget)(id, type);
    if (!target) {
      await this.setForeignStateAsync(id, (0, import_stateCache.asStateType)(val, type), false);
      return;
    }
    this.sendTo(target.instance, "sendMessage2Client", {
      topic: target.topic,
      message: String(val),
      retain: false
    });
  }
  /**
   * Writes an own state only when the value changed (the cycle runs every 2 s).
   *
   * @param id relative id
   * @param val value
   */
  publish(id, val) {
    if (!this.config.useEvcc && id.startsWith("evcc.")) {
      return;
    }
    const key = String(val);
    if (this.ownValues.get(id) === key) {
      return;
    }
    this.ownValues.set(id, key);
    this.setState(id, val, true).catch((e) => {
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
  async findForeignObjectIds(pattern) {
    const escaped = pattern.replace(/[.+?^$()|[\]\\{}]/g, "\\$&").replace(/\*/g, ".*");
    const re = new RegExp(`^${escaped}$`);
    const star = pattern.indexOf("*");
    const objs = await this.getForeignObjectsAsync(star < 0 ? pattern : `${pattern.substring(0, star)}*`, "state");
    const result = {};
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
  async findForeignStates(pattern) {
    const escaped = pattern.replace(/[.+?^$()|[\]\\{}]/g, "\\$&").replace(/\*/g, ".*");
    const re = new RegExp(`^${escaped}$`);
    let patterns = [pattern];
    const inst = /^([a-z0-9_-]+)\.\*\./.exec(pattern);
    if (inst) {
      const view = await this.getObjectViewAsync("system", "instance", {
        startkey: `system.adapter.${inst[1]}.`,
        endkey: `system.adapter.${inst[1]}.\u9999`
      });
      patterns = view.rows.map(
        (r) => `${r.id.substring("system.adapter.".length)}.${pattern.substring(inst[0].length)}`
      );
    }
    const result = {};
    for (const p of patterns) {
      const star = p.indexOf("*");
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
  createLog() {
    return {
      info: (msg) => this.log.info(msg),
      debugEnabled: () => this.log.level === "debug" || this.log.level === "silly",
      debug: (key, msg) => {
        if (this.log.level !== "debug" && this.log.level !== "silly") {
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
        } else if (before !== void 0 && resolved) {
          this.log.info(resolved);
        }
      }
    };
  }
  /**
   * Answers the selection lists of the settings page.
   *
   * @param obj message from the settings page
   */
  async onMessage(obj) {
    var _a, _b, _c, _d;
    if (!(obj == null ? void 0 : obj.command) || !obj.callback) {
      return;
    }
    let result = [];
    try {
      switch (obj.command) {
        case "suggestGridMeter": {
          const msg = obj.message;
          const current = typeof (msg == null ? void 0 : msg.value) === "string" ? msg.value.trim() : "";
          result = current ? null : (_b = (_a = (0, import_discovery.pickGridMeter)(await this.gridMeters())) == null ? void 0 : _a.id) != null ? _b : null;
          break;
        }
        case "findGridMeter":
          result = await this.findGridMeter();
          break;
        case "getDevices": {
          const type = (0, import_config.asBatteryType)((_c = obj.message) == null ? void 0 : _c.type);
          result = type === "zendure" ? await this.zendureDevices() : type === "custom" || type === "observe" ? [] : await this.presetDevices(type);
          break;
        }
        case "selfTest":
          result = this.selfTestFromSettings(obj.message);
          break;
        case "testCharge":
        case "testDischarge":
          result = await this.directionTest(
            obj.command === "testCharge" ? "charge" : "discharge",
            obj.message
          );
          break;
        case "suggestEvccBase": {
          const msg = obj.message;
          const current = typeof (msg == null ? void 0 : msg.value) === "string" ? msg.value.trim() : "";
          const bases = current ? [] : (0, import_discovery.evccChoices)(await this.findForeignStates("mqtt.*.*.site.grid.power"));
          result = bases.length === 1 ? (_d = bases[0]) == null ? void 0 : _d.value : null;
          break;
        }
        case "getEvccBases":
          result = (0, import_discovery.evccChoices)(await this.findForeignStates("mqtt.*.*.site.grid.power"));
          break;
        case "getEvccBatteries": {
          const msg = obj.message;
          const base = typeof (msg == null ? void 0 : msg.base) === "string" ? msg.base.trim().replace(/\.$/, "") : "";
          if (base) {
            result = (0, import_discovery.evccBatteryChoices)(
              await this.getForeignStatesAsync(`${base}.site.battery.devices.*`),
              base
            );
          }
          break;
        }
        default:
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
  async zendureDevices() {
    const started = Date.now();
    const devices = [
      ...(0, import_discovery.zendureChoices)(await this.findForeignStates("mqtt.*.homeassistant.select.*_acMode.config")),
      ...(0, import_discovery.zendureIotChoices)(await this.findForeignStates("mqtt.*.*.*.properties.report"))
    ];
    this.log.debug(
      `Zendure device search: ${devices.length} found in ${Date.now() - started} ms (${devices.map((d) => d.label).join(", ") || "-"})`
    );
    return devices;
  }
  /**
   * Reads the grid meters the settings page can offer.
   *
   * @returns meters, best first
   */
  async gridMeters() {
    const shelly = {
      ...await this.findForeignStates("shelly.*.*.Total.InstantPower"),
      ...await this.findForeignStates("shelly.*.*.EM*.TotalActivePower")
    };
    const shellyNames = {};
    const nameIds = [...new Set(Object.keys(shelly).map((id) => `${id.split(".").slice(0, 3).join(".")}.name`))];
    if (nameIds.length) {
      Object.assign(shellyNames, await this.getForeignStatesAsync(nameIds));
    }
    return (0, import_discovery.gridMeterCandidates)(
      {
        pulse: await this.findForeignStates("tibberlink.*.LocalPulse.*.Power"),
        smartmeter: await this.findForeignStates("smartmeter.*.1-0:16_7_0__255.value"),
        shelly,
        shellyNames,
        evcc: await this.findForeignStates("mqtt.*.*.site.grid.power")
      },
      Date.now()
    );
  }
  /**
   * @param preset preset id
   * @returns the devices of the preset for the settings page
   */
  async presetDevices(preset) {
    const pattern = (0, import_presets.presetPattern)(preset);
    if (!(0, import_presets.presetNeedsAddresses)(preset)) {
      return (0, import_presets.presetChoices)(preset, await this.findForeignObjectIds(pattern));
    }
    const objs = await this.getForeignObjectsAsync(pattern, "state");
    const found = {};
    Object.keys(objs).forEach((id) => found[id] = null);
    return (0, import_presets.presetChoices)(preset, found, (0, import_presets.modbusAddresses)(objs));
  }
  /**
   * Reads the states a preset needs.
   *
   * @param preset preset id
   * @param device base id chosen on the settings page
   * @param objs state objects below the device, if already read
   * @returns the states, id -> state
   */
  async presetValues(preset, device, objs) {
    const values = objs ? Object.fromEntries(Object.keys(objs).map((id) => [id, null])) : { ...await this.findForeignObjectIds(`${device}.*`) };
    Object.assign(values, await this.findForeignStates(`${device}.*`));
    for (const pattern of (0, import_presets.presetExtraPatterns)(preset, device)) {
      Object.assign(values, await this.findForeignStates(pattern));
    }
    return values;
  }
  /**
   * @param device base id of a preset device
   * @param read state objects below the device, if already read
   * @returns the factor the device's adapter applies per state (modbus: native.factor), only where it is not 1
   */
  async stateFactors(device, read) {
    const objs = read != null ? read : await this.getForeignObjectsAsync(`${device}.*`, "state");
    const formulas = await this.modbusFormulas(device);
    const out = {};
    for (const [id, o] of Object.entries(objs)) {
      const native = o == null ? void 0 : o.native;
      const f = Number(native == null ? void 0 : native.factor);
      if (Number.isFinite(f) && f !== 0 && f !== 1) {
        out[id] = f;
      } else if (typeof (native == null ? void 0 : native.formula) === "string" && native.formula.trim() !== "" || (0, import_presets.hasModbusFormula)(id, native, formulas)) {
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
  async modbusFormulas(device) {
    const m = /^(modbus\.\d+)(\.|$)/.exec(device);
    if (!m) {
      return [];
    }
    const inst = await this.getForeignObjectAsync(`system.adapter.${m[1]}`);
    return (0, import_presets.modbusFormulaRegisters)(inst == null ? void 0 : inst.native);
  }
  /**
   * @param id a foreign state id
   * @returns info.connection of the adapter instance the state belongs to, "" if it has none
   */
  async connectionStateOf(id) {
    const instance = id.split(".").slice(0, 2).join(".");
    if (!/^[^.]+\.\d+$/.test(instance)) {
      return "";
    }
    const conn = `${instance}.info.connection`;
    return await this.getForeignObjectAsync(conn) ? conn : "";
  }
  /**
   * Reads what the setpoint data points chosen by the user accept (min, max, step of their objects). Only with
   * one state per direction: the range of a signed state differs per direction, and some adapters state a wrong one
   * there (e.g. min 0 although negative values are allowed).
   *
   * @param d battery with own data points
   * @returns limits per state id, only for states that have some
   */
  async readLimits(d) {
    var _a;
    const out = {};
    if (d.setpointMode !== "split") {
      return out;
    }
    for (const id of [d.chargeId, d.dischargeId].filter((id2) => !!id2)) {
      const limits = (0, import_setpoint.setpointLimits)((_a = await this.getForeignObjectAsync(id)) == null ? void 0 : _a.common);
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
  async sunSpecSocScale(socId) {
    const m = /^(modbus\.\d+\..+)\.[^.]*?([A-Za-z][A-Za-z0-9]*)$/.exec(socId);
    if (!m) {
      return 1;
    }
    const folder = m[1];
    const values = { ...await this.findForeignStates(`${folder}.*`) };
    return (0, import_presets.sunSpecScale)(values, folder, socId, `${m[2]}_SF`, await this.stateFactors(folder));
  }
  /**
   * Fills the settings of a battery from its preset (if one is chosen).
   *
   * @param d battery settings as saved
   * @returns the settings to use, or an error, plus warnings
   */
  async applyPreset(d) {
    var _a;
    const preset = (0, import_presets.asPreset)(d.preset);
    if (!preset) {
      return { config: d, warnings: [] };
    }
    const device = ((_a = d.presetDevice) != null ? _a : "").trim();
    if (!device) {
      return { config: d, error: "no device chosen for the template", warnings: [] };
    }
    const objs = await this.getForeignObjectsAsync(`${device}.*`, "state");
    const r = (0, import_presets.resolvePreset)(
      preset,
      device,
      await this.presetValues(preset, device, objs),
      await this.stateFactors(device, objs),
      (0, import_presets.presetNeedsAddresses)(preset) ? (0, import_presets.modbusAddresses)(objs) : {}
    );
    return r.settings ? { config: { ...d, ...r.settings }, warnings: r.warnings } : { config: d, error: r.error, warnings: r.warnings };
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
  async directionTest(direction, message) {
    var _a;
    const m = message != null ? message : {};
    const str = (k) => typeof m[k] === "string" ? m[k].trim() : "";
    const bool = (k) => m[k] === true || m[k] === "true";
    const cfg = {
      setpointMode: str("setpointMode") === "split" ? "split" : "signed",
      setpointId: str("setpointId"),
      setpointInvert: bool("setpointInvert"),
      chargeId: str("chargeId"),
      dischargeId: str("dischargeId"),
      powerId: str("powerId"),
      powerInvert: bool("powerInvert"),
      powerMode: str("type") === "custom" && str("powerMode") === "split" ? "split" : "signed",
      powerChargeId: str("powerChargeId"),
      powerDischargeId: str("powerDischargeId"),
      setpointUnit: str("setpointUnit") === "percent" ? "percent" : "W",
      setpointRefW: Number(str("setpointRefW")) || 0
    };
    const phase = this.controller ? "running" : this.configIncomplete ? "idle" : "starting";
    const enabled = this.controller ? this.settings.enabled : ((_a = await this.getStateAsync("control.enabled")) == null ? void 0 : _a.val) !== false;
    if ((0, import_directionTest.controlBlocksTest)(phase, enabled)) {
      this.log.info(
        `Direction test (${direction}) not started: the control is running. Set control.enabled to false first.`
      );
      return { result: "result_testControlOn", args: [] };
    }
    const preset = (0, import_presets.asPreset)(str("type"));
    if (preset) {
      const r = await this.applyPreset({ preset, presetDevice: str("device") });
      if (r.error) {
        return { result: "result_testError", args: [r.error] };
      }
      Object.assign(cfg, r.config);
    } else {
      cfg.limits = await this.readLimits(cfg);
    }
    if (this.testRunning) {
      return { result: "result_testBusy", args: [] };
    }
    const missing = (0, import_directionTest.missingSetpoint)(cfg);
    if (missing) {
      return { result: missing, args: [] };
    }
    const powerIds = (0, import_config.measuredPowerIds)(cfg);
    const readPower = async () => {
      const vals = /* @__PURE__ */ new Map();
      for (const id of powerIds) {
        const st = await this.getForeignStateAsync(id);
        vals.set(id, typeof (st == null ? void 0 : st.val) === "number" ? st.val : Number(st == null ? void 0 : st.val));
      }
      return (0, import_config.measuredPowerW)(cfg, (id) => {
        var _a2;
        return (_a2 = vals.get(id)) != null ? _a2 : NaN;
      });
    };
    this.testRunning = true;
    this.testStop = (0, import_directionTest.stopWrites)(cfg);
    const samples = [];
    try {
      const before = await readPower();
      this.log.info(
        `Direction test (${direction}) started: ${(0, import_directionTest.testPowerW)(cfg, direction)} W for ${import_directionTest.TEST_DURATION_MS / 1e3} s.`
      );
      const write = async () => {
        for (const [id, val] of (0, import_directionTest.testWrites)(cfg, direction)) {
          await this.setForeignStateAsync(id, val, false);
          await this.delay(import_directionTest.TEST_WRITE_GAP_MS);
        }
      };
      await write();
      for (let t = 1e3; t <= import_directionTest.TEST_DURATION_MS; t += 1e3) {
        await this.delay(1e3);
        samples.push(await readPower());
        if (t === import_directionTest.TEST_REPEAT_MS && powerIds.length && (0, import_directionTest.judgeTest)(direction, before, samples, false) === "none") {
          await write();
        }
      }
      if (!powerIds.length) {
        return { result: "result_testNoPower", args: [] };
      }
      const verdict = (0, import_directionTest.judgeTest)(direction, before, samples, false);
      const measured = samples.filter(Number.isFinite);
      this.log.info(
        `Direction test (${direction}) result: ${verdict}. Measured power (+ charge / - discharge): ${Number.isFinite(before) ? `${Math.round(before)} W before, ` : ""}${measured.length ? `${Math.round(Math.min(...measured))} to ${Math.round(Math.max(...measured))} W during the test` : "no value"}.`
      );
      return { result: `result_test_${verdict}`, args: [] };
    } catch (e) {
      this.log.warn(`Direction test failed: ${e instanceof Error ? e.message : String(e)}`);
      return { result: "result_testError", args: [e instanceof Error ? e.message : String(e)] };
    } finally {
      for (const [id, val] of (0, import_directionTest.stopWrites)(cfg)) {
        await this.setForeignStateAsync(id, val, false).catch(() => void 0);
      }
      this.testStop = void 0;
      this.testRunning = false;
    }
  }
  /**
   * Button "find grid meter" of the settings page: enters the meter if the choice is unambiguous, otherwise
   * lists what was found. The texts are keys of admin/i18n (result of the sendTo button).
   *
   * @returns answer for the button
   */
  async findGridMeter() {
    const meters = await this.gridMeters();
    const picked = (0, import_discovery.pickGridMeter)(meters);
    if (picked) {
      const others = meters.filter((m) => m !== picked).map((m) => m.label);
      return {
        result: others.length ? "result_gridFoundMore" : "result_gridFound",
        args: [picked.label, others.join(", ")],
        native: { gridStateId: picked.id }
      };
    }
    if (meters.length) {
      return { result: "result_gridChoose", args: [meters.map((m) => m.label).join(", ")] };
    }
    const cloud = await this.findForeignStates("tibberlink.*.Homes.*.LiveMeasurement.power");
    return { result: Object.keys(cloud).length ? "result_gridPulseCloud" : "result_gridNone", args: [] };
  }
  /**
   * Control states (commands) and cached foreign states.
   *
   * @param id full state id
   * @param state new state
   */
  onStateChange(id, state) {
    var _a, _b, _c, _d, _e, _f;
    const controlMatch = id.startsWith(`${this.namespace}.devices.`) ? /\.devices\.([^.]+)\.control\.([^.]+)$/.exec(id) : null;
    if (controlMatch) {
      if (state && !state.ack && controlMatch[1] && controlMatch[2]) {
        this.onControlWrite(id, controlMatch[1], controlMatch[2], state.val);
      }
      return;
    }
    const testMatch = id.startsWith(`${this.namespace}.devices.`) ? /\.devices\.([^.]+)\.test\.(start|stop)$/.exec(id) : null;
    if (testMatch) {
      if (!state || state.ack || !state.val) {
        return;
      }
      const [, name, action] = testMatch;
      this.setState(id.substring(this.namespace.length + 1), false, true).catch(() => void 0);
      if (name && action === "start") {
        (_a = this.controller) == null ? void 0 : _a.requestSelfTest(name);
      } else if (name) {
        (_b = this.controller) == null ? void 0 : _b.abortSelfTest(name);
      }
      return;
    }
    if (id.startsWith(`${this.namespace}.control.`)) {
      if (!state || (0, import_controlStates.isOwnConfirmation)(state, this.namespace)) {
        return;
      }
      const rel = id.substring(this.namespace.length + 1);
      const previous = this.settingValue(rel);
      const stored = this.applySetting(rel, state.val);
      if (stored === void 0) {
        return;
      }
      if (!state.ack || stored !== state.val) {
        this.setState(rel, stored, true).catch(() => void 0);
      }
      if (stored === previous) {
        return;
      }
      this.log.info(`${rel} set to ${String(stored)}.`);
      (_c = this.controller) == null ? void 0 : _c.statusChanged();
      if (rel !== "control.switchThreshold") {
        (_d = this.controller) == null ? void 0 : _d.cycle();
      }
      return;
    }
    const before = this.cache.text(id);
    this.cache.update(id, state);
    if (id === this.config.gridStateId && state) {
      (_e = this.controller) == null ? void 0 : _e.onGrid(Number(state.val), state.ts);
    }
    if (id === ((_f = this.controller) == null ? void 0 : _f.suggestionActionId) && this.cache.text(id) !== before) {
      this.controller.cycle();
    }
  }
  /**
   * Sets the batteries to 0 W before the adapter stops.
   *
   * @param callback must be called in any case
   */
  async onUnload(callback) {
    var _a;
    try {
      if (this.cycleTimer) {
        this.clearInterval(this.cycleTimer);
      }
      if (this.packTimer) {
        this.clearInterval(this.packTimer);
      }
      (_a = this.controller) == null ? void 0 : _a.shutdown();
      const testStop = this.testStop;
      this.testStop = void 0;
      if (testStop) {
        const writes = (async () => {
          for (const [id, val] of testStop) {
            await this.setForeignStateAsync(id, val, false).catch(() => void 0);
          }
        })();
        await Promise.race([writes, (0, import_promises.setTimeout)(2e3)]);
      }
      await (0, import_promises.setTimeout)(50);
      this.zendureDrivers.forEach((d) => d instanceof import_zendureIot.ZendureIotDriver && d.dispose());
      await Promise.race([Promise.allSettled([...this.pendingWrites]), (0, import_promises.setTimeout)(2e3)]);
      await this.setState("info.connection", false, true);
    } catch {
    } finally {
      callback();
    }
  }
}
if (require.main !== module) {
  module.exports = (options) => new BatteryControl(options);
} else {
  (() => new BatteryControl())();
}
//# sourceMappingURL=main.js.map
