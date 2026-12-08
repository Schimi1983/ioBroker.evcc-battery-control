# ioBroker.evcc-battery-control – Anleitung

Verbindet deine Hausakkus mit [evcc](https://evcc.io) und hält die Leistung an deinem Netzzähler bei **0 W**: Bezieht das Haus Strom aus dem Netz, entladen die Akkus; speist die Solaranlage ins Netz ein, laden sie. Funktioniert mit einem oder mehreren Akkus, auch von verschiedenen Herstellern. evcc entscheidet, was die Akkus tun sollen (z. B. nachts günstig aus dem Netz laden, beim Schnellladen des Autos nicht entladen). Ohne evcc macht der Adapter reine Nulleinspeisung.

> ℹ️ Ein Community-Projekt, kein Teil von evcc und nicht der [evcc-Adapter](https://github.com/Newan/ioBroker.evcc) (der zeigt Ladepunkte und Fahrzeuge von evcc in ioBroker).

> ⚠️ **Frühe Version (0.x).** Teste sie, während du deine Anlage beobachtest. Lass nie zwei Regelungen gleichzeitig auf denselben Akku schreiben (z. B. diesen Adapter und die Automatik eines anderen Adapters oder ein Skript).

> ⚠️ **Nutzung auf eigene Gefahr.** Der Adapter steuert das Laden und Entladen deiner Akkus. Es gibt keine Gewährleistung und keine Haftung für Schäden an Akkus, Wechselrichtern oder anderen Geräten, für den Verlust der Herstellergarantie, für Kosten (z. B. Netzbezug, entgangene Einspeisevergütung) oder für sonstige Folgen der Nutzung. Zendure, evcc und alle anderen Produktnamen gehören ihren Inhabern; dieses Projekt steht in keiner Verbindung zu ihnen.

## Was du brauchst

- Einen **Netzzähler** in ioBroker, der die Leistung am Hausanschluss in Watt zeigt: **positiv = Bezug, negativ = Einspeisung** (z. B. Gesamtleistung des Shelly 3EM). Zeigt dein Zähler es andersherum, hakst du daneben **Vorzeichen umkehren** an.
- Einen oder mehrere **Akkus, deren Leistung sich in ioBroker einstellen lässt**:
    - **Zendure** (SolarFlow 2400 AC / AC+, 800 Pro, Hyper 2000 …) lokal per MQTT angebunden: In der Zendure-App die offizielle lokale MQTT-Verbindung einschalten und auf einen MQTT-Broker in ioBroker zeigen lassen (z. B. den MQTT-Adapter als Server). Der Adapter nutzt nur diese Schnittstelle – keine Cloud, kein Zendure-Konto. Zendure kann sie mit einem Firmware-Update ändern, oder
    - **jeder andere Akku**, dessen Adapter einen Sollwert anbietet (ein Wert + Laden / − Entladen oder je ein Wert für Lade- und Entladeleistung) und den Ladestand liefert.
- Optional: **evcc**, per MQTT mit ioBroker verbunden.

## Einrichtung

1. Adapter installieren und die Einstellungen der Instanz öffnen.
2. **Allgemein:** Netzzähler auswählen. **Netzzähler suchen** trägt ihn ein, wenn er eindeutig ist: ein Tibber Pulse (lokale Daten im Tibberlink-Adapter eingeschaltet), ein Smartmeter-Lesekopf (Smartmeter-Adapter) oder ein einzelner Shelly 3EM. Bitte prüfen, ob er den ganzen Hausanschluss misst. Sonst den Datenpunkt über den Objektbrowser auswählen.
3. **Zendure** oder **Andere Akkus:** Akkus eintragen (je Akku ein Block, mit **+** anlegen).
4. Optional **evcc:** „evcc verwenden“ anhaken und evcc sowie den Akku aus den Listen wählen.
5. Speichern. Im Log steht, welche Akkus gefunden wurden und was die Regelung tut.

### Zendure

Für [Zendure](https://zendure.com)-Geräte: mit **+** ein Gerät anlegen und unter **Gerät** auswählen – die Liste zeigt alle per MQTT gefundenen Zendure-Geräte mit Modell und Seriennummer. Die Listen füllen sich nur, wenn die Instanz läuft. Fehlt dein Gerät, trägst du es von Hand als `<MQTT-Ordner>.<Seriennummer>` ein, z. B. `mqtt.0.Zendure.ABC123`.

- Die Höchstleistung liest der Adapter aus dem Gerät. Nur eintragen, wenn weniger genutzt werden soll.
- **Kapazität:** nutzbare Kapazität des ganzen Geräts mit allen Akkupacks, wie sie in der Zendure-App oder im Datenblatt steht (z. B. `8,04` kWh – Komma oder Punkt, beides geht). Daneben kWh oder Wh wählen. Zendure meldet die Kapazität nicht; evcc plant mit diesem Wert.
- **IP-Adresse** (empfohlen): Dann beachtet der Adapter eine in der Zendure-App gesenkte Ladeleistung (das Gerät meldet sie nicht per MQTT) und prüft direkt am Gerät, ob smartMode an bleibt.
- **smartMode** schaltet der Adapter selbst ein: Das Gerät hält die häufigen Änderungen dann im Arbeitsspeicher und nutzt seinen Flash-Speicher nicht ab.
- **Geräte ohne smartMode** (ältere Modelle, z. B. Hyper 2000 oder ACE 1500) schreiben jeden Befehl in ihren Flash-Speicher. Der Adapter erkennt das und schickt dann höchstens alle 20 s und nur bei Änderungen ab 30 W einen Befehl – die Regelung ist dadurch träger, eine Warnung im Log weist darauf hin.
- **Was du zusätzlich siehst** unter `devices.<Name>`: Modell und Firmware, Akkuzustand und Restlaufzeit laut Gerät, kältestes/wärmstes Akkupack und den Unterschied der Zellspannungen. Unter `devices.<Name>.packs.<Seriennummer>` stehen die Werte jedes Akkupacks (Ladestand, Leistung, Temperatur, Zellspannungen, Strom, Firmware). Die Packs werden automatisch dem richtigen Gerät zugeordnet, auch bei mehreren Geräten. Diese Werte dienen nur der Anzeige, die Regelung nutzt sie nicht. Meldet das Gerät „Heizen“ oder „Bypass“, steht das im Zustand.

#### Expertenmodus: Zendure am eigenen MQTT-Broker (experimentell)

Statt über das offizielle lokale MQTT von Zendure (in der App eingeschaltet) kann ein Zendure-Gerät auch an einen eigenen MQTT-Broker (z. B. Mosquitto) melden, der die Zendure-Cloud ersetzt. Diesen Weg hat **maxclaudi** erarbeitet – danke, dass er ihn teilt! Hintergrund, sein zURLtool und die ESP-Bridge: [Thread von maxclaudi im ioBroker-Forum](https://forum.iobroker.net/topic/82263).

> ⚠️ Das Umstellen eines Geräts auf einen eigenen Broker wird von Zendure nicht unterstützt: Die Garantie kann verloren gehen, App und Firmware-Updates funktionieren nicht mehr über die Cloud. Nur machen, wenn du weißt, wie du zurückstellst.

1. Einen MQTT-Broker betreiben, z. B. Mosquitto.
2. Das Gerät auf diesen Broker umstellen (zURLtool oder ESP-Bridge, siehe Thread).
3. Eine Instanz des MQTT-Adapters als **Client** zu diesem Broker anlegen und `/<productKey>/<deviceId>/#` abonnieren lassen.
4. Sobald das Gerät meldet, erscheint es in der Geräteliste als „own broker“ – wie jedes andere Zendure-Gerät auswählen.
5. Im Zendure-Reiter unter der Geräteliste den **Expertenmodus** einschalten und dein **Land** wählen: Das Gerät braucht die Netznorm deines Landes.

Unter der Geräteliste lassen sich die kleinste Ladeleistung (gesendet wird 0 oder mindestens dieser Wert, Vorgabe 50 W) und die Lade- und Entladeschritte einstellen (Vorgabe 50 und 10 W; der ace 1500 braucht 100-W-Ladeschritte). Unter 100 W nimmt das Gerät beim Entladen nur 30, 60, 90 und 100 W an – das berücksichtigt der Adapter selbst. Der Adapter startet die regelmäßigen Meldungen des Geräts, fragt alle 15 Minuten alle Werte ab, gibt dem Gerät die Uhrzeit (es hat keine eigene Uhr) und schaltet smartMode ein. Diese Anbindung ist neu und erst an wenigen Geräten getestet – Probleme bitte in den GitHub-Issues melden.

**Werte und Einstellungen des Geräts:** Alle Werte, die das Gerät meldet, stehen unter `devices.<Name>.properties` – mit den Namen, die das Gerät sendet. Unter `devices.<Name>.control` lassen sich Einstellungen wie Entlade-/Ladegrenze (`minSoc`, `socSet`), Maximalleistung, Lampe oder Lüfter ändern. `acMode`, `inputLimit`, `outputLimit` und `setAutoInputOutputLimit` (− laden / + entladen) wirken nur bei ausgeschalteter Regelung (`control.enabled` = false) – sonst würden zwei Steuerungen auf einem Akku arbeiten. smartMode und Land werden nur unter `properties` angezeigt, nicht hier geändert.

### Andere Akkus

| Feld | Was eintragen |
|---|---|
| Ladestand | Datenpunkt mit dem Ladestand in % |
| Steuerung über | **ein Sollwert (+/-)**: ein Wert in Watt, + Laden / − Entladen („Umkehren“ anhaken, wenn dein Gerät + Entladen erwartet) – oder **Laden + Entladen**: je ein Wert |
| Gemessene Leistung | optional, macht die Regelung bei vollem/leerem Akku ruhiger |
| Max. Laden / Entladen | was der Akku darf, in Watt |
| Kapazität / Einheit | nutzbare Kapazität, z. B. `5,12` kWh (Komma oder Punkt) |
| Min. % / Max. % | darunter wird nicht entladen, darüber nicht geladen |
| Einheit des Sollwerts | Watt, oder **Prozent** einer Bezugsleistung („100 % entsprechen“) – für Geräte, die Prozent erwarten |
| Erneut schreiben alle | 0 = nur bei Änderungen; bei Geräten, die nach einer Zeit selbst auf ihre eigene Regelung zurückfallen, kürzer als diese Zeit einstellen |

**Richtung testen** vor dem ersten Start: Regelung ausschalten (`control.enabled` = false), Einstellungen speichern und **Test: 100 W laden** / **Test: 100 W entladen** drücken. Der Adapter sagt dir, ob der Akku richtig herum reagiert hat oder ob du „Umkehren“ anhaken musst.

**Vorrang** (Zendure und andere Akkus): Akkus mit *zuerst* bekommen die Leistung zuerst, die nächsten nur, was übrig bleibt – z. B. wenn der erste voll (Laden) oder leer (Entladen) ist. Haben alle denselben Vorrang, wird nach Ladestand ausgeglichen.

#### Beispiel: Fronius GEN24 mit seinem Akku (ungetestet, Rückmeldungen willkommen)

Der GEN24 regelt seinen Akku selbst. Über seine Register zur Speichersteuerung (SunSpec Modell 124) kann der Adapter Lade- und Entladegrenzen setzen, sodass nur **eine** Regelung am Netzzähler arbeitet.

1. Am GEN24 Modbus TCP mit Speichersteuerung freischalten und im **modbus**-Adapter einbinden, z. B. mit der Fronius-GEN24-Vorlage aus [ioBroker/modbus-templates](https://github.com/ioBroker/modbus-templates).
2. `StorCtl_Mod` einmalig auf `3` setzen (Lade- und Entladegrenze aktiv).
3. Unter **Andere Akkus**: Ladestand = `ChaState`, Steuerung über **Laden + Entladen** mit Laden = `InWRte`, Entladen = `OutWRte`, Einheit **Prozent**, „100 % entsprechen“ = `WChaMax` in Watt, erneut schreiben alle z. B. `30` s (kürzer als `InOutWRte_RvrtTms`).
4. Dem GEN24 den Vorrang **zuerst** geben, wenn sein Akku vor anderen genutzt werden soll.
5. evcc darf den GEN24-Akku nicht gleichzeitig steuern.

## Im Alltag

Alle Werte stehen im Objektbaum unter `evcc-battery-control.0`:

| Datenpunkt | Bedeutung |
|---|---|
| `control.enabled` | Regelung ein/aus. Aus = alle Akkus auf 0 W |
| `control.followOptimizer` | den Vorschlägen des evcc-Optimizers folgen (aus = nur Nulleinspeisung) |
| `control.switchThreshold` | Mindestleistung je Akku für einen Wechsel zwischen Laden und Entladen (schont das Relais), Standard 100 W |
| `status.info` | was die Regelung gerade tut, im Klartext |
| `status.power` | Leistung aller Akkus zusammen (+ Laden / − Entladen) |
| `status.grid` | Netzleistung, mit der geregelt wird (+ Bezug / − Einspeisung) |
| `status.gridSensor` | `OK` oder warum dem Netzzähler gerade nicht getraut wird |
| `devices.<Name>.*` | Leistung, Ladestand, Zustand und Grenzen je Akku |
| `devices.<Name>.test.start` | diesen Akku einmessen (siehe [Einmessen](#einmessen)) |
| `status.tuning` | woher die Reglereinstellung kommt (Einmessen oder Einstellungen) |

### Sicherheit

- Liefert der Netzzähler keine (oder unplausible) Werte, gehen die Akkus auf 0 W, bis er wieder stimmt.
- Sendet evcc 5 Minuten lang nichts, werden seine Vorgaben ignoriert (kein endloses Laden aus dem Netz).
- Beim Beenden des Adapters gehen alle Akkus auf 0 W.
- Ein Zendure-Gerät wechselt nur ohne Last zwischen Laden und Entladen (schont das Relais).
- Diese Schutzfunktionen senken Risiken, schließen sie aber nicht aus – Nutzung auf eigene Gefahr (siehe Hinweis oben).

## Einmessen

Jeder Akku reagiert unterschiedlich schnell – ein lokal angebundenes Gerät in Sekunden, ein über die Cloud gesteuerter Akku viel langsamer. Das Einmessen misst das, und der Adapter stellt die Regelung danach passend zum **langsamsten** Akku ein, damit sie nicht schwingt.

1. Einen ruhigen Moment wählen: nicht kochen, waschen oder das Auto laden. Hält evcc den Akku in einem festen Modus (z. B. hold), `control.followOptimizer` für den Test aus- und danach wieder einschalten.
2. `devices.<Name>.test.start` drücken (ein Akku nach dem anderen).
3. Der Akku lädt und entlädt ein paarmal mit kleiner Leistung (bis 400 W, höchstens die Hälfte dessen, was er kann); die anderen Akkus behalten ihre Leistung. Das dauert etwa 5–10 Minuten. `devices.<Name>.test.state` zeigt den Fortschritt.
4. Die Ergebnisse stehen unter `devices.<Name>.test.*`. Sind **alle** Akkus eingemessen, nutzt die Regelung sie automatisch (`status.tuning`). Den Ordner nicht löschen: ohne die Ergebnisse nimmt die Regelung wieder den Wert aus den Einstellungen.

| Ergebnis | Bedeutung |
|---|---|
| `deadTime` | Sekunden, bis der Zähler die erste Reaktion zeigt |
| `responseTime` | Sekunden, bis der Zähler etwa zwei Drittel zeigt – damit wird die Regelung eingestellt |
| `settleTime` | Sekunden bis 90 % |
| `gain` | wie viel der befohlenen Leistung am Zähler ankommt (etwa 100 % ist richtig; deutlich weniger: Grenzen, Einheit oder Vorzeichen prüfen) |

Der Test bricht von selbst ab, wenn mehrmals ein Verbraucher dazwischenfunkt, der Netzzähler nicht plausibel ist, evcc einen festen Modus verlangt oder die Regelung ausgeschaltet wird. `devices.<Name>.test.stop` bricht ihn von Hand ab. Nach einem Firmware-Update oder einem neuen Netzzähler wiederholen.

## evcc

Mit evcc folgen die Akkus den Akkumodi von evcc:

| evcc-Modus | Was die Akkus tun |
|---|---|
| normal | Nulleinspeisung; mit Optimizer auch dessen Plan („X W laden, Rest einspeisen“) |
| holddischarge | nicht entladen, Überschuss wird weiter geladen |
| charge | aus dem Netz laden (mit der vom Optimizer geplanten Leistung, sonst voll) |
| holdcharge | nicht laden, der Hausverbrauch wird weiter gedeckt |
| discharge | ins Netz entladen (das Gerät muss Rückspeisung erlauben) |

Gegenüber evcc erscheinen alle Akkus als **ein** Akku (`evcc-battery-control.0.evcc.*`): Leistungen und Kapazitäten werden addiert, der Ladestand ist der nach Kapazität gewichtete Mittelwert (solange eine Kapazität fehlt, zählen alle gleich). Lass deinen MQTT-Adapter die Datenpunkte von `evcc-battery-control.0.*` veröffentlichen und lege in evcc einen Akkuzähler an – das Beispiel steht in der [englischen Anleitung](../../README.md#evcc). Die Topics hängen von den Einstellungen deines MQTT-Adapters ab.

## Experten-Einstellungen

Normalerweise nichts ändern: Nach dem Einmessen stellt sich die Regelung selbst ein („Automatisch abstimmen“, standardmäßig an). Die Standardwerte (KP 0,3, KI 0,1, Totband 15 W, Takt 2 s) sind mit Zendure-Geräten und einem Shelly 3EM erprobt; dort vergehen 5–6 s vom Befehl, bis der Zähler ihn zeigt.

## Unterstützen

Der Adapter ist kostenlos und bleibt es. Wenn er dir nützt und du Danke sagen möchtest, kannst du die Entwicklung unterstützen:

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-Schimi1983-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/Schimi1983)
[![PayPal](https://img.shields.io/badge/PayPal-Spenden-00457C?logo=paypal&logoColor=white)](https://paypal.me/Schimi1983)

Fehlermeldungen und Ideen in den [Issues](https://github.com/Schimi1983/ioBroker.evcc-battery-control/issues) helfen genauso.
