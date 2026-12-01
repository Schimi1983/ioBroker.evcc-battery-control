# ioBroker.evcc-battery-control – Anleitung

Verbindet deine Hausakkus mit [evcc](https://evcc.io) und hält die Leistung an deinem Netzzähler bei **0 W**: Bezieht das Haus Strom aus dem Netz, entladen die Akkus; speist die Solaranlage ins Netz ein, laden sie. Funktioniert mit einem oder mehreren Akkus, auch von verschiedenen Herstellern. evcc entscheidet, was die Akkus tun sollen (z. B. nachts günstig aus dem Netz laden, beim Schnellladen des Autos nicht entladen). Ohne evcc macht der Adapter reine Nulleinspeisung.

> ℹ️ Ein Community-Projekt, kein Teil von evcc und nicht der [evcc-Adapter](https://github.com/Newan/ioBroker.evcc) (der zeigt Ladepunkte und Fahrzeuge von evcc in ioBroker).

> ⚠️ **Frühe Version (0.0.x).** Teste sie, während du deine Anlage beobachtest. Lass nie zwei Regelungen gleichzeitig auf denselben Akku schreiben (z. B. diesen Adapter und die Automatik eines anderen Adapters oder ein Skript).

## Was du brauchst

- Einen **Netzzähler** in ioBroker, der die Leistung am Hausanschluss in Watt zeigt: **positiv = Bezug, negativ = Einspeisung** (z. B. Gesamtleistung des Shelly 3EM). Zeigt dein Zähler es andersherum, hakst du daneben **Vorzeichen umkehren** an.
- Einen oder mehrere **Akkus, deren Leistung sich in ioBroker einstellen lässt**:
    - **Zendure** (SolarFlow 2400 AC / AC+, 800 Pro, Hyper 2000 …) lokal per MQTT angebunden, oder
    - **jeder andere Akku**, dessen Adapter einen Sollwert anbietet (ein Wert + Laden / − Entladen oder je ein Wert für Lade- und Entladeleistung) und den Ladestand liefert.
- Optional: **evcc**, per MQTT mit ioBroker verbunden.

## Einrichtung

1. Adapter installieren und die Einstellungen der Instanz öffnen.
2. **Allgemein:** Netzzähler auswählen.
3. **Zendure** oder **Andere Akkus:** Akkus eintragen (je eine Zeile).
4. Optional **evcc:** „evcc verwenden“ anhaken und evcc sowie den Akku aus den Listen wählen.
5. Speichern. Im Log steht, welche Akkus gefunden wurden und was die Regelung tut.

### Zendure

Mit **+** eine Zeile anlegen und in der Spalte **Gerät** dein Gerät wählen – die Liste zeigt alle per MQTT gefundenen Zendure-Geräte mit Modell und Seriennummer. Die Listen füllen sich nur, wenn die Instanz läuft. Fehlt dein Gerät, trägst du es von Hand als `<MQTT-Ordner>.<Seriennummer>` ein, z. B. `mqtt.0.Zendure.ABC123`.

- Die Höchstleistung liest der Adapter aus dem Gerät. Nur eintragen, wenn weniger genutzt werden soll.
- **Kapazität je Pack:** AB1000 = 960 Wh, AB2000 = 1920 Wh, AB3000 = 2880 Wh. Zendure meldet die Kapazität nicht. Leer lassen, damit der Adapter sie lernt (siehe [Kapazität](#kapazität)); ein eingetragener Wert gilt immer.
- **IP-Adresse** (optional): nur nötig, wenn du die Ladeleistung in der Zendure-App gesenkt hast – das Gerät meldet sie nicht per MQTT.
- **smartMode** (empfohlen): Das Gerät hält die Einstellungen im Arbeitsspeicher und nutzt seinen Flash-Speicher nicht ab.
- **Was du zusätzlich siehst** unter `devices.<Name>`: Modell und Firmware, Akkuzustand und Restlaufzeit laut Gerät, kältestes/wärmstes Akkupack und den Unterschied der Zellspannungen. Unter `devices.<Name>.packs.<Seriennummer>` stehen die Werte jedes Akkupacks (Ladestand, Leistung, Temperatur, Zellspannungen, Strom, Firmware). Die Packs werden automatisch dem richtigen Gerät zugeordnet, auch bei mehreren Geräten. Diese Werte dienen nur der Anzeige, die Regelung nutzt sie nicht. Meldet das Gerät „Heizen“ oder „Bypass“, steht das im Zustand.

### Andere Akkus

| Feld | Was eintragen |
|---|---|
| Ladestand | Datenpunkt mit dem Ladestand in % |
| Steuerung über | **ein Sollwert (+/-)**: ein Wert in Watt, + Laden / − Entladen („Umkehren“ anhaken, wenn dein Gerät + Entladen erwartet) – oder **Laden + Entladen**: je ein Wert |
| Gemessene Leistung | optional, macht die Regelung bei vollem/leerem Akku ruhiger |
| Max. Laden / Entladen | was der Akku darf, in Watt |
| Kapazität | in Wh; leer lassen, damit der Adapter sie lernt (siehe [Kapazität](#kapazität)) |
| Min. % / Max. % | darunter wird nicht entladen, darüber nicht geladen |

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

## Einmessen

Jeder Akku reagiert unterschiedlich schnell – ein lokal angebundenes Gerät in Sekunden, ein über die Cloud gesteuerter Akku viel langsamer. Das Einmessen misst das, und der Adapter stellt die Regelung danach passend zum **langsamsten** Akku ein, damit sie nicht schwingt.

1. Einen ruhigen Moment wählen: nicht kochen, waschen oder das Auto laden, evcc nicht in einem festen Modus (z. B. Netzladen).
2. `devices.<Name>.test.start` drücken (ein Akku nach dem anderen).
3. Der Akku lädt und entlädt ein paarmal mit kleiner Leistung (bis 400 W, höchstens die Hälfte dessen, was er kann); die anderen Akkus behalten ihre Leistung. Das dauert etwa 5–10 Minuten. `devices.<Name>.test.state` zeigt den Fortschritt.
4. Die Ergebnisse stehen unter `devices.<Name>.test.*`. Sind **alle** Akkus eingemessen, nutzt die Regelung sie automatisch (`status.tuning`).

| Ergebnis | Bedeutung |
|---|---|
| `deadTime` | Sekunden, bis der Zähler die erste Reaktion zeigt |
| `responseTime` | Sekunden, bis der Zähler etwa zwei Drittel zeigt – damit wird die Regelung eingestellt |
| `settleTime` | Sekunden bis 90 % |
| `gain` | wie viel der befohlenen Leistung am Zähler ankommt (etwa 100 % ist richtig; deutlich weniger: Grenzen, Einheit oder Vorzeichen prüfen) |
| `switchTime` | Sekunden für einen Wechsel zwischen Laden und Entladen (0 = keiner nötig) |

Der Test bricht von selbst ab, wenn mehrmals ein Verbraucher dazwischenfunkt, der Netzzähler nicht plausibel ist, evcc einen festen Modus verlangt oder die Regelung ausgeschaltet wird. `devices.<Name>.test.stop` bricht ihn von Hand ab. Nach einem Firmware-Update oder einem neuen Netzzähler wiederholen.

## Kapazität

Die meisten Akkus melden ihre Größe nicht. Der Adapter lernt sie deshalb im normalen Betrieb: Er zählt die Energie, die in den Akku geht oder herauskommt, während sich der Ladestand um mindestens 30 % in eine Richtung ändert, und berechnet daraus die Kapazität. Nach ein paar Lade- und Entladezyklen stimmt der Wert auf wenige Prozent – und die Alterung des Akkus ist mit drin.

- **Eine in den Einstellungen eingetragene Kapazität gilt immer.** Der gelernte Wert wird dann nur zum Vergleich angezeigt (`devices.<Name>.capacityLearned`) – praktisch, um deinen Eintrag zu prüfen oder die Alterung des Akkus zu sehen.
- Ist das Feld leer, gilt der gelernte Wert, sobald es einen gibt; bis dahin nimmt Zendure 2880 Wh je Pack an, andere Akkus gelten als unbekannt.
- `devices.<Name>.capacity` zeigt die verwendete Kapazität, `devices.<Name>.capacityStatus` den Fortschritt beim Lernen.
- Die Kapazität dient dem gemeinsamen Ladestand und der Kapazität, die evcc gemeldet wird. Die Regelung selbst braucht sie nicht.
- Das Lernen lässt sich unter Experten-Einstellungen („Kapazität im Betrieb lernen“) ganz abschalten.

## evcc

Mit evcc folgen die Akkus den Akkumodi von evcc:

| evcc-Modus | Was die Akkus tun |
|---|---|
| normal | Nulleinspeisung; mit Optimizer auch dessen Plan („X W laden, Rest einspeisen“) |
| holddischarge | nicht entladen, Überschuss wird weiter geladen |
| charge | aus dem Netz laden (mit der vom Optimizer geplanten Leistung, sonst voll) |
| holdcharge | nicht laden, der Hausverbrauch wird weiter gedeckt |
| discharge | ins Netz entladen (das Gerät muss Rückspeisung erlauben) |

Gegenüber evcc erscheinen alle Akkus als **ein** Akku (`evcc-battery-control.0.evcc.*`). Lass deinen MQTT-Adapter die Datenpunkte von `evcc-battery-control.0.*` veröffentlichen und lege in evcc einen Akkuzähler an – das Beispiel steht in der [englischen Anleitung](../../README.md#evcc). Die Topics hängen von den Einstellungen deines MQTT-Adapters ab.

## Experten-Einstellungen

Normalerweise nichts ändern: Nach dem Einmessen stellt sich die Regelung selbst ein („Automatisch abstimmen“, standardmäßig an). Die Standardwerte (KP 0,3, KI 0,1, Totband 15 W, Takt 2 s) sind mit Zendure-Geräten und einem Shelly 3EM erprobt; dort vergehen 5–6 s vom Befehl, bis der Zähler ihn zeigt.

## Unterstützen

Der Adapter ist kostenlos und bleibt es. Wenn er dir nützt und du Danke sagen möchtest, kannst du die Entwicklung unterstützen:

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-Schimi1983-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/Schimi1983)
[![PayPal](https://img.shields.io/badge/PayPal-Spenden-00457C?logo=paypal&logoColor=white)](https://paypal.me/Schimi1983)

Fehlermeldungen und Ideen in den [Issues](https://github.com/Schimi1983/ioBroker.evcc-battery-control/issues) helfen genauso.
