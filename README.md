<img src="admin/evcc-battery-control.png" alt="Logo" width="100">

# ioBroker.evcc-battery-control

[![NPM version](https://img.shields.io/npm/v/iobroker.evcc-battery-control.svg)](https://www.npmjs.com/package/iobroker.evcc-battery-control)
[![Downloads](https://img.shields.io/npm/dm/iobroker.evcc-battery-control.svg)](https://www.npmjs.com/package/iobroker.evcc-battery-control)
![Number of Installations](https://iobroker.live/badges/evcc-battery-control-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/evcc-battery-control-stable.svg)

**Tests:** ![Test and Release](https://github.com/Schimi1983/ioBroker.evcc-battery-control/workflows/Test%20and%20Release/badge.svg)

**🇩🇪 Deutsche Anleitung: [docs/de/README.md](docs/de/README.md)**

Connects your home batteries with [evcc](https://evcc.io) and keeps the power at your grid meter at **0 W**: when the house draws power from the grid, the batteries discharge; when your solar system feeds into the grid, they charge. Works with one or several batteries, also of different makes. evcc decides what the batteries should do (e.g. charge cheaply from the grid at night, don't discharge while the car charges fast). Without evcc the adapter does plain zero feed-in.

> ℹ️ This is a community project, not part of evcc, and not the [evcc adapter](https://github.com/Newan/ioBroker.evcc) (which shows evcc's loadpoints and vehicles in ioBroker).

> ⚠️ **Early version (0.x).** Test it while you watch your system. Never let two controls write to the same battery at the same time (e.g. this adapter and the automation of another adapter or a script).

> ⚠️ **Use at your own risk.** The adapter controls charging and discharging of your batteries. There is no warranty and no liability for damage to batteries, inverters or other devices, for a lost manufacturer warranty, for costs (e.g. power from the grid, lost feed-in tariff) or for any other consequences of its use. Zendure, evcc and all other product names belong to their owners; this project is not affiliated with them.

## What you need

- A **grid meter** in ioBroker that shows the power at the house connection in watts: **positive = drawing from the grid, negative = feeding in** (e.g. Shelly 3EM "total power"). If your meter shows it the other way round, tick **Invert sign** next to it.
- One or more **batteries whose power can be set in ioBroker**:
    - **Zendure** (SolarFlow 2400 AC / AC+, 800 Pro, Hyper 2000 …) connected locally via MQTT: switch on Zendure's official local MQTT connection in the Zendure app and let it point to an MQTT broker in ioBroker (e.g. the MQTT adapter as server). The adapter only uses this interface - no cloud, no Zendure account. Zendure can change it with a firmware update, or
    - **any other battery** whose adapter offers a setpoint (one value + charge / − discharge, or one value each for charge and discharge power) and the state of charge.
- Optional: **evcc** connected to ioBroker via MQTT.

## Setup

1. Install the adapter and open the settings of the instance.
2. **General:** select the grid meter.
3. **Zendure** or **Other batteries:** add your batteries (one line each).
4. Optional **evcc:** tick "Use evcc" and choose evcc and its battery from the lists.
5. Save. In the log you see which batteries were found and what the control does.

### Zendure

Add a line with **+** and choose your device in the column **Device** - the list shows all Zendure devices found via MQTT, with model and serial number. The lists only fill while the instance is running. If your device is missing, enter it by hand as `<MQTT folder>.<serial number>`, e.g. `mqtt.0.Zendure.ABC123`.

- The maximum power is read from the device. Only enter a value if you want to use less.
- **Capacity:** usable capacity of the whole device with all battery packs, as shown in the Zendure app or the data sheet (e.g. `8.04` kWh – comma or point both work). Choose kWh or Wh next to it. Zendure does not report the capacity; evcc plans with this value.
- **IP address** (recommended): the adapter then respects a charge power you lowered in the Zendure app (the device does not report it via MQTT) and checks directly at the device that smartMode stays on.
- **smartMode** is switched on by the adapter itself: the device then keeps the frequent changes in its working memory and does not wear out its flash memory.
- **Devices without smartMode** (older models, e.g. Hyper 2000 or ACE 1500) write every command to their flash. The adapter recognises this and then sends commands at most every 20 s and only for changes of 30 W or more – the control is slower, a warning in the log tells you.
- **What you additionally see** under `devices.<name>`: model and firmware, battery state and remaining time as reported by the device, coldest/warmest battery pack and the difference of the cell voltages. Under `devices.<name>.packs.<serial>` there are the values of each battery pack (charge level, power, temperature, cell voltages, current, firmware). The packs are assigned to the right device automatically, also with several devices. These values are for information only; the control does not use them. The status shows "heating" or "bypass" when the device reports it.

#### Expert mode: Zendure on an own MQTT broker (experimental)

Instead of Zendure's official local MQTT (switched on in the app), a Zendure device can also report to an own MQTT broker (e.g. Mosquitto) that replaces the Zendure cloud. This way was worked out by **maxclaudi** – thank you for sharing it! Background, his zURLtool and the ESP bridge: [maxclaudi's thread in the ioBroker forum](https://forum.iobroker.net/topic/82263).

> ⚠️ Switching a device to an own broker is not supported by Zendure: the warranty may be lost, and the app and firmware updates no longer work via the cloud. Only do it if you know how to switch back.

1. Run an MQTT broker, e.g. Mosquitto.
2. Switch the device over to that broker (zURLtool or ESP bridge, see the thread).
3. Add an instance of the MQTT adapter as **client** to that broker and let it subscribe `/<productKey>/<deviceId>/#`.
4. As soon as the device reports, it shows up in the device list as "own broker" – choose it like any other Zendure device.
5. In the Zendure tab, switch on **Expert mode** below the device list and choose your **country**: the device needs the grid standard of your country.

Below the device list you can set the smallest charge power (0 or at least this value is sent, default 50 W) and the charge and discharge steps (default 50 and 10 W; the ace 1500 needs 100 W charge steps). Below 100 W the device only takes the discharge values 30, 60, 90 and 100 W – the adapter uses these automatically. The adapter starts the regular reports of the device, asks for all values every 15 minutes, gives the device the time (it has no clock of its own) and switches on smartMode. This connection is new and only tested at a few devices so far – please report problems in the GitHub issues.

**Values and settings of the device:** all values the device reports appear under `devices.<name>.properties`, named as the device sends them. Under `devices.<name>.control` you can change settings like charge/discharge limit (`minSoc`, `socSet`), maximum power, lamp or fan. `acMode`, `inputLimit`, `outputLimit` and `setAutoInputOutputLimit` (− charge / + discharge) only work while the control is off (`control.enabled` = false) – otherwise two controls would work on one battery. smartMode and country are only shown under `properties`, not changeable here.

### Other batteries

| Field | What to enter |
|---|---|
| State of charge | state with the charge level in % |
| Control via | **one setpoint (+/-)**: one value in watts, + charge / − discharge (tick "Invert" if your device expects + discharge) – or **charge + discharge**: one value each |
| Measured power | optional, makes the control at full/empty batteries smoother |
| Max. charge / discharge | what the battery may do in watts |
| Capacity / unit | usable capacity, e.g. `5.12` kWh (comma or point) |
| Min. % / Max. % | the battery is not discharged below / charged above this |

## Everyday use

All values are in the object tree under `evcc-battery-control.0`:

| State | Meaning |
|---|---|
| `control.enabled` | switch the control on/off. Off = all batteries go to 0 W |
| `control.followOptimizer` | follow the suggestions of the evcc optimizer (off = only zero feed-in) |
| `control.switchThreshold` | minimum power per battery for a switch between charging and discharging (protects the relay), default 100 W |
| `status.info` | what the control does right now, in plain text |
| `status.power` | power of all batteries together (+ charging / − discharging) |
| `status.grid` | grid power the control works with (+ import / − export) |
| `status.gridSensor` | `OK` or why the grid meter is not trusted right now |
| `devices.<name>.*` | power, charge level, status and limits per battery |
| `devices.<name>.test.start` | measure this battery (see [Self test](#self-test)) |
| `status.tuning` | where the control settings come from (self test or settings) |
| `devices.<name>.capacity` | capacity from the settings (kWh) |

### Safety

- If the grid meter stops delivering values (or delivers implausible ones), the batteries are set to 0 W until it works again.
- If evcc stops sending data for 5 minutes, its commands are ignored (no endless charging from the grid).
- When the adapter stops, all batteries are set to 0 W.
- A Zendure device only switches between charging and discharging when it runs without load (protects the relay).
- These protections reduce risks but cannot rule them out – use at your own risk (see the note at the top).

## Self test

Every battery reacts with a different delay - a local device within seconds, a battery controlled via a cloud much slower. The self test measures this, and the adapter then sets up the control to suit the **slowest** battery, so it does not oscillate.

1. Choose a quiet moment: no cooking, washing or car charging. If evcc keeps the battery in a fixed mode (e.g. hold), switch `control.followOptimizer` off for the test and on again afterwards.
2. Press `devices.<name>.test.start` (one battery after another).
3. The battery charges and discharges a few times with a small power (up to 400 W, at most half of what it can do); the other batteries keep their power. This takes about 5–10 minutes. `devices.<name>.test.state` shows the progress.
4. The results are in `devices.<name>.test.*`. Once **all** batteries are measured, the control uses them automatically (`status.tuning`). Do not delete this folder: without the results the control falls back to the value from the settings.

| Result | Meaning |
|---|---|
| `deadTime` | seconds until the meter shows the first reaction |
| `responseTime` | seconds until the meter shows about two thirds - the control is tuned with this value |
| `settleTime` | seconds until 90 % |
| `gain` | how much of the commanded power arrives at the meter (about 100 % is right; much less: check limits, units or sign) |

The test stops on its own if a consumer switches on several times, the grid meter is not plausible, evcc requests a fixed mode or the control is switched off. `devices.<name>.test.stop` stops it by hand. Repeat it after a firmware update or when you change the grid meter.

## evcc

With evcc the batteries follow evcc's battery modes:

| evcc mode | What the batteries do |
|---|---|
| normal | zero feed-in; with the optimizer also its plan ("charge X W, feed in the rest") |
| holddischarge | no discharging, surplus is still charged |
| charge | charge from the grid (with the power planned by the optimizer, otherwise full power) |
| holdcharge | no charging, the home consumption is still covered |
| discharge | discharge into the grid (the device must allow feeding back) |

The adapter shows all batteries to evcc as **one** battery (`evcc-battery-control.0.evcc.*`): powers and capacities are added up, the charge level is the mean weighted by capacity (all count equally while a capacity is missing). Let your MQTT adapter publish the states of `evcc-battery-control.0.*` and add a battery meter in evcc, for example:

```yaml
meters:
  - name: home_battery
    type: custom
    usage: battery
    power:
      source: mqtt
      topic: evcc-battery-control/0/evcc/power
    soc:
      source: mqtt
      topic: evcc-battery-control/0/evcc/soc
    capacity: 5.76 # kWh, see evcc-battery-control.0.evcc.capacity
    minsoc:
      source: mqtt
      topic: evcc-battery-control/0/evcc/minSoc
    maxsoc:
      source: mqtt
      topic: evcc-battery-control/0/evcc/maxSoc
    batterymode:
      source: mqtt
      topic: evcc-battery-control/0/control/evccMode
    batterymodes: [normal, hold, charge, holdcharge, discharge]
```

The topics depend on the settings of your MQTT adapter. `batterymodes` tells evcc which modes the battery offers (needed for an MQTT battery mode, see the [evcc documentation](https://docs.evcc.io/en/user-defined-devices)). Remove `discharge` if your device must not feed into the grid.

Further values for evcc: `evcc.maxChargePower`, `evcc.maxDischargePower`, `evcc.minSoc`, `evcc.maxSoc`, `evcc.pvPower`.

## Expert settings

Usually nothing to change: after the self test the control tunes itself ("Tune automatically", on by default). The defaults (KP 0.3, KI 0.1, dead band 15 W, cycle 2 s) were tested with Zendure devices and a Shelly 3EM, where it takes 5–6 s from a command until the meter shows it.

## Support

The adapter is free and stays free. If it is useful to you and you want to say thanks, you can support the development:

[![GitHub Sponsors](https://img.shields.io/badge/GitHub%20Sponsors-Schimi1983-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/Schimi1983)
[![PayPal](https://img.shields.io/badge/PayPal-Donate-00457C?logo=paypal&logoColor=white)](https://paypal.me/Schimi1983)

Bug reports and ideas in the [issues](https://github.com/Schimi1983/ioBroker.evcc-battery-control/issues) help just as much.

## Changelog

<!--
    Placeholder for the next version (at the beginning of the line):
    ### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**

- (Schimi1983) Own broker: below 100 W only the discharge values 30/60/90/100 W are sent, the only ones the firmware takes (maxclaudi).

### 0.3.3 (2026-12-04)

- (Schimi1983) Object names in all 11 languages (object check of the repository review).

### 0.3.2 (2026-12-04)

- (Schimi1983) Object tree: `devices` is a folder, each battery a device, `packs` a folder (ioBroker object hierarchy); evcc capacity has role value.energy.

### 0.3.1 (2026-12-04)

- (Schimi1983) Own broker: its timers end with the adapter instance; settings: switch sizes follow the ioBroker rules (repository check).

### 0.3.0 (2026-12-04)

- (Schimi1983) README and settings: note "use at your own risk" (no warranty, no liability); expert mode: switching to an own broker is not supported by Zendure.
- (Schimi1983) Zendure devices on an own MQTT broker (experimental), based on the work of maxclaudi.
- (Schimi1983) Zendure devices without smartMode: commands at most every 20 s and only for changes of 30 W or more, to spare their flash.
- (Schimi1983) Settings: the own broker is an expert mode in the Zendure tab; its settings appear only when it is switched on.
- (Schimi1983) Own broker: all reported values under devices.<name>.properties, device settings under devices.<name>.control (power settings only while the control is off).
- (Schimi1983) With the control off, the adapter no longer resends its last command when the device shows other values (it would work against manual control or another adapter).
- (Schimi1983) Zendure: commands also reach devices whose command states do not exist in the MQTT adapter (published directly).
- (Schimi1983) Settings: the device comes first in the Zendure table, the name column is called "Display name" and explains itself; pack values are written only after their objects exist.
- (Schimi1983) Settings: display name and device are required (the page refuses to save otherwise); a device or setpoint chosen twice stops the adapter with an error.
- (Schimi1983) Settings: batteries are listed as expandable blocks instead of wide tables, readable on small screens too.
- (Schimi1983) Own broker: smallest power, charge and discharge steps adjustable (defaults 50/50/10 W); maximum power in the Zendure table 0 or at least 50 W.
- (Schimi1983) Several batteries: while one capacity is missing, all count equally in the charge level for evcc (before, a battery without capacity hardly counted).
- (Schimi1983) README and settings: local MQTT has to be switched on in the Zendure app.
- (Schimi1983) Test libraries come from @iobroker/testing (repository checker W0063).
- (Schimi1983) Zendure: smartMode is always switched on (the option is gone - without it every control step wears out the flash); with the IP address the adapter also checks it directly at the device.

### 0.2.0 (2026-12-02)

- (Schimi1983) The capacity is no longer learned: enter the usable capacity of the whole device with its unit (kWh or Wh, comma or point).
- (Schimi1983) The self test no longer reports `switchTime` (it was always 0); its folder now says that the results are needed.
- (Schimi1983) Settings page translated into all languages; evcc example with `minsoc`, `maxsoc` and `batterymodes`.

### 0.1.1 (2026-12-02)

- (Schimi1983) Settings and README: how to support the development
- (Schimi1983) Grid meter: option "Invert sign" for meters that show export as positive; a meter with swapped sign is detected via evcc and the batteries are stopped
- (Schimi1983) Learning the capacity: a measurement is completed when the battery is (almost) full or empty and is kept when the adapter stops
- (Schimi1983) Cell voltage warning only for a lasting difference in the middle range (no more warnings while the battery is full)

### 0.1.0 (2026-12-01)

- (Schimi1983) Self test per battery: measures the delay until the grid meter reacts and how much power arrives; the control then tunes itself to the slowest battery
- (Schimi1983) Other batteries: no charging above Max % / discharging below Min % (before, up to 300 W were still commanded at the limit)
- (Schimi1983) Settings: Zendure devices, evcc and its battery are chosen from lists
- (Schimi1983) New state status.grid: the grid power the control works with
- (Schimi1983) evcc battery modes sent via the MQTT adapter are applied (they arrive acknowledged); mode names are accepted too
- (Schimi1983) The capacity of each battery is learned in operation; a capacity entered in the settings always applies
- (Schimi1983) Zendure: model, firmware, battery pack values (assigned to the right device), remaining time, cell voltage difference and the hints "heating" / "bypass" are shown

### 0.0.1 (2026-12-01)

- (Schimi1983) initial release

## License

MIT License

Copyright (c) 2026 Schimi <github@world-mg.de>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
