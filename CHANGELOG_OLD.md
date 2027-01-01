# Older changes
## 0.13.0 (2026-12-22)

- (Schimi1983) Own data points, one each for charging and discharging: the adapter keeps to the smallest and largest power and the step they state (e.g. EcoFlow: 200-2900 W in steps of 100 W).

## 0.12.3 (2026-12-22)

- (Schimi1983) A battery whose "Include this battery" is unticked keeps its data points (incl. the self-test results); only batteries removed from the settings are deleted.
- (Schimi1983) When no battery is reachable, evcc keeps the last state of charge instead of 0 %.
- (Schimi1983) Fewer write commands: full batteries during grid charging, Zendure with own MQTT broker, own data points in percent or with a scale factor.
- (Schimi1983) Own data points: a battery that stops reporting stays marked offline until it reports again; without a power data point a slowly changing state of charge no longer counts as a failure.
- (Schimi1983) Direction test: correct test power for Fronius, works before the settings are complete, test power is stopped on a restart.
- (Schimi1983) Device templates: each template is defined in one place; a test checks settings page, translations and README for every template.

## 0.12.2 (2026-12-21)

- (Schimi1983) evcc optimizer automatic: when the plan ends grid charging/discharging a few seconds before evcc changes its battery mode, the planned power is kept instead of jumping to full power for a moment (avoids a short grid peak).
- (Schimi1983) evcc plan with feed-in: when all batteries are full, they keep their small top-up allowance while evcc allows charging (none while charging is blocked); the surplus estimate uses the measured battery power.

## 0.12.1 (2026-12-18)

- (Schimi1983) Marstek Venus: the device list now also finds the Marstek if the modbus adapter does not put the address into the object IDs (registers are found by the address of their objects); a wrong entry in "Device" gets a clear log message.
- (Schimi1983) Marstek Venus: removed the hint that Modbus only works by LAN cable (not confirmed for all models).

## 0.12.0 (2026-12-17)

- (Schimi1983) New device type "Marstek Venus via modbus adapter" (untested): the adapter enables the RS485 control and sets the force mode before the charge or discharge power, and gives the battery its own control back when the control is switched off.

## 0.11.0 (2026-12-17)

- (Schimi1983) Battery that regulates itself: optional check whether its values are still updated ("Values outdated after", 0 = off) - if not, the other batteries go to 0 W until fresh values arrive.

## 0.10.1 (2026-12-16)

- (Schimi1983) Several batteries: a battery already set to the needed direction (charging/discharging) only goes first while its state of charge is close to the others (10 %) - before, one battery could discharge down to its minimum while the other stayed full all evening.

## 0.10.0 (2026-12-16)

- (Schimi1983) Own data points ("Other"): the measured power can also come as two data points, one for charging and one for discharging (like for observed batteries).

## 0.9.4 (2026-12-16)

- (Schimi1983) Fixed: a command to an MQTT state without object (e.g. Zendure `acMode/set` with the MQTT adapter as client) was written to the missing state instead of being published directly, so the device stayed in "Input mode" (since 0.9.1).

## 0.9.3 (2026-12-16)

- (Schimi1983) Fixed: the settings of a battery did not show the fields "state of charge", "measured power" and "include this battery" (each was defined twice, for normal and observed batteries) - a battery with own states could not be set up.
- (Schimi1983) Zendure: warns at the start if the MQTT adapter has no state for a command topic (e.g. `acMode/set`) and names the topics to enter under "Create topics at start" - without it a device stayed in "Input mode".

## 0.9.2 (2026-12-15)

- (Schimi1983) Fixed: the formula of a modbus register was still not found - the instance settings store its address as `_address` (with aliases the address of the state differs, then the register name is used).
- (Schimi1983) Removed the states `status.deadband` and `status.interval` again: `status.tuning` already shows both values, fewer states keep the object tree clear.

## 0.9.1 (2026-12-15)

- (Schimi1983) Fixed: the state of charge of a Fronius/SunSpec battery was scaled a second time when the modbus adapter already scales it with a formula (the formula is kept in the modbus instance settings, not in the state object): 100 % became 1 %.
- (Schimi1983) Values are written in the type of the target state (e.g. 0 as number to Zendure's `inputLimit.set`), so js-controller no longer warns about a wrong type.

## 0.9.0 (2026-12-15)

- (Schimi1983) Settings: button "Start self test" in every battery entry, so the self test no longer needs the object tree. Clearer help for the IP address of Zendure devices.
- (Schimi1983) Fixed: a second self test requested while one was running (or within the same cycle) was dropped. Self tests are queued now and run one after the other.
- (Schimi1983) Zendure: the control keeps one step above the smallest power measured by the self test (e.g. 40 W at 30 W) - a SolarFlow 3000 Mix starts discharging at 30 W from 0 W, but stops at 30 W when the power is lowered from above.
- (Schimi1983) The self test also measures how restless the grid meter is and how often it reports. With "Tune automatically" the dead band (15–50 W, also at least half the smallest battery power) and the control cycle (1–5 s) follow these values; `status.tuning`, `status.deadband` and `status.interval` show what is used.
- (Schimi1983) German manual brought up to date (battery that regulates itself, Zendure energy counters, self test, evcc hints).

## 0.8.0 (2026-12-15)

- (Schimi1983) Zendure via the app's MQTT connection: powers below the smallest power the device delivers are sent as 0 or as that power, whichever is nearer. Below it some devices simply stay at 0 W (measured: SolarFlow 3000 Mix charges from 30 W and discharges from 40 W, SolarFlow 2400 AC does 10 W).
- (Schimi1983) The self test of Zendure devices also measures this smallest power per direction (`devices.<name>.test.minCharge` / `minDischarge`). Without a self test 50 W apply, the value the firmware states (setting "smallest power").

## 0.7.1 (2026-12-14)

- (Schimi1983) README: evcc template uses the current mode name `holddischarge` (evcc renamed `hold` in 0.320.0) and explains the indentation of `batterymodes`.
- (Schimi1983) Fixed: SunSpec values (e.g. Fronius state of charge) that the modbus adapter already scales with a formula were scaled a second time (9.2 % became 0 %).
- (Schimi1983) Fixed: Zendure devices without the device description (MQTT discovery) were capped at 2400 W - the limits set in the app (inverseMaxPower, charge limit via IP address) are used as maximum power now.

## 0.7.0 (2026-12-13)

- (Schimi1983) Zendure with newer firmware (own web page at the IP address): energy counters `energyFromGrid` / `energyToHome` per device, errors reported by the device and device restarts in the log.

## 0.6.3 (2026-12-13)

- (Schimi1983) Settings: the Zendure hint shows both ways as a list and links to maxclaudi's forum thread for the own broker.
- (Schimi1983) Fixed: Zendure - if the device switches its mode by itself while standing at 0 W, the adapter takes the mode over instead of resending the old one every 30 s with a warning.
- (Schimi1983) Fixed: a short gap of the evcc suggestion (evcc republishes it on plan updates) no longer causes a fallback to zero feed-in and an unneeded relay switch; the last suggestion applies for up to 60 s.

## 0.6.2 (2026-12-12)

- (Schimi1983) Fixed: false warning "reacts clearly slower than at its self test" during large power steps (e.g. grid charging at full power) - devices ramp such steps, so only steps of a size similar to the self test are compared now.

## 0.6.1 (2026-12-10)

- (Schimi1983) Settings of a battery that regulates itself: own switch "Take this battery into account" instead of "Control this battery", and the hint about the self test now names the correct tab ("Expert").

## 0.6.0 (2026-12-10)

- (Schimi1983) New device type "Regulates itself (only observe)" for a house battery with its own control (e.g. Fronius GEN24 with BYD controlled by evcc): the other batteries charge only when it is full and discharge only when it is empty, with hysteresis, and never move energy between the batteries. It is not part of the evcc battery of the adapter, so nothing is counted twice ([#2](https://github.com/Schimi1983/ioBroker.evcc-battery-control/issues/2)).
- (Schimi1983) New state `control.externalStop`: an external watchdog can stop all batteries until the state is reset.

## 0.5.4 (2026-12-10)

- (Schimi1983) Fixed: Fronius GEN24 template ignored the SunSpec scale factors - with the raw modbus values (e.g. `ChaState` 790 = 7.9 %, `InWRte` 10000 = 100 %) the state of charge and the setpoints were wrong by a factor of 100. The `…_SF` registers are now applied unless a factor is already entered in the modbus adapter.
- (Schimi1983) Battery names in object ids now only use letters, digits, `_` and `-` (umlauts and other special characters are replaced, e.g. `Küche` → `Kueche`), so the ids stay valid in future ioBroker versions. Batteries that already exist keep their ids, so scripts and history keep working.

## 0.5.3 (2026-12-08)

- (Schimi1983) Oscillation warning: swings that the house load explains (e.g. an induction hob pulsing) no longer count - it warned in the field while the control was only following the load.

## 0.5.2 (2026-12-08)

- (Schimi1983) External watchdog: `info.heartbeat` (time of the last control cycle) and `info.failsafe` (MQTT messages that set every battery to 0 W, built from all battery types), with an example in the README.
- (Schimi1983) Fronius GEN24 template: warning when the revert timeout `InOutWRte_RvrtTms` is 0.

## 0.5.1 (2026-12-08)

- (Schimi1983) Fixed: batteries with separate charge and discharge setpoints and regular re-write (e.g. Fronius GEN24 template) briefly stopped every 30 s.

## 0.5.0 (2026-12-08)

- (Schimi1983) Batteries of all types: switch threshold against small direction changes; option "change direction only via 0 W" (on for the zendure-solarflow template); split setpoints wait for the confirmed 0 W of the unused direction.
- (Schimi1983) Warnings when the control oscillates or a battery reacts clearly slower than at its self test.
- (Schimi1983) Settings: all batteries in one tab "Batteries" with a device type per battery; entries of the old tabs "Zendure" and "Other batteries" are moved automatically. Explanations on mouse-over (ⓘ), control cycle and Zendure own broker moved to "Expert".
- (Schimi1983) Batteries: templates for batteries of other adapters (zendure-solarflow, victron-gx, Fronius GEN24 via modbus) - choose the device, the data points are filled in.
- (Schimi1983) Batteries: priority (first / normal / last) - e.g. a home battery first, an additional one only gets what is left.
- (Schimi1983) Own data points: setpoint in percent of a reference power and regular re-write (for devices with a revert timeout), under "Advanced".
- (Schimi1983) Batteries: test buttons "charge 100 W" / "discharge 100 W" check the direction (sign) with the measured power before the control runs.

## 0.4.1 (2026-12-07)

- (Schimi1983) Zendure own broker: every message of the device is processed - the answer to "get all values" comes as several messages at once and only the last one was read, so devices (e.g. Hyper 2000) could stay yellow.
- (Schimi1983) Settings: a red note shows when the instance is not running - the device list and "Find grid meter" need the running instance.
- (Schimi1983) Zendure own broker: warning when the device reports, but does not answer the requests of the adapter (commands do not reach it).
- (Schimi1983) Settings: the checkbox "Active" is now "Control this battery" at the top of each battery (it looked like it belonged to the IP address); if all batteries are switched off, the log names them instead of "no battery configured".
- (Schimi1983) Debug log for the Zendure device search (count and duration).
- (Schimi1983) Adapter description: batteries of any make, evcc optional.
- (Schimi1983) Zendure: devices without the local interface (HTTP 404 on the IP address) get a clear hint to leave the IP empty.

## 0.4.0 (2026-12-06)

- (Schimi1983) Settings: the new button **Find grid meter** enters a Tibber Pulse (local), smart meter reading head or Shelly 3EM; an empty grid field and evcc instance are filled in when only one is found.
- (Schimi1983) Settings: the evcc list found no evcc instance since 0.1.0 (the folder below the MQTT instance was not searched).

## 0.3.5 (2026-12-05)

- (Schimi1983) Batteries removed from the settings are deleted again (since 0.3.2 they were kept); states with settings of other adapters (history, alias) are never deleted, a warning tells you.
- (Schimi1983) Object ids: pack serials and device values only with plain characters; battery names that differ only in case get a number.
- (Schimi1983) German manual moved to doc/de (ioBroker documentation rules).

## 0.3.4 (2026-12-05)

- (Schimi1983) Own broker: below 100 W only the discharge values 30/60/90/100 W are sent, the only ones the firmware takes (maxclaudi).

## 0.3.3 (2026-12-04)

- (Schimi1983) Object names in all 11 languages (object check of the repository review).

## 0.3.2 (2026-12-04)

- (Schimi1983) Object tree: `devices` is a folder, each battery a device, `packs` a folder (ioBroker object hierarchy); evcc capacity has role value.energy.

## 0.3.1 (2026-12-04)

- (Schimi1983) Own broker: its timers end with the adapter instance; settings: switch sizes follow the ioBroker rules (repository check).

## 0.3.0 (2026-12-04)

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

## 0.2.0 (2026-12-02)

- (Schimi1983) The capacity is no longer learned: enter the usable capacity of the whole device with its unit (kWh or Wh, comma or point).
- (Schimi1983) The self test no longer reports `switchTime` (it was always 0); its folder now says that the results are needed.
- (Schimi1983) Settings page translated into all languages; evcc example with `minsoc`, `maxsoc` and `batterymodes`.

## 0.1.1 (2026-12-02)

- (Schimi1983) Settings and README: how to support the development
- (Schimi1983) Grid meter: option "Invert sign" for meters that show export as positive; a meter with swapped sign is detected via evcc and the batteries are stopped
- (Schimi1983) Learning the capacity: a measurement is completed when the battery is (almost) full or empty and is kept when the adapter stops
- (Schimi1983) Cell voltage warning only for a lasting difference in the middle range (no more warnings while the battery is full)

## 0.1.0 (2026-12-01)

- (Schimi1983) Self test per battery: measures the delay until the grid meter reacts and how much power arrives; the control then tunes itself to the slowest battery
- (Schimi1983) Other batteries: no charging above Max % / discharging below Min % (before, up to 300 W were still commanded at the limit)
- (Schimi1983) Settings: Zendure devices, evcc and its battery are chosen from lists
- (Schimi1983) New state status.grid: the grid power the control works with
- (Schimi1983) evcc battery modes sent via the MQTT adapter are applied (they arrive acknowledged); mode names are accepted too
- (Schimi1983) The capacity of each battery is learned in operation; a capacity entered in the settings always applies
- (Schimi1983) Zendure: model, firmware, battery pack values (assigned to the right device), remaining time, cell voltage difference and the hints "heating" / "bypass" are shown

## 0.0.1 (2026-12-01)

- (Schimi1983) initial release
