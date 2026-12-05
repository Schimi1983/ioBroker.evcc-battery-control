# Older changes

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
