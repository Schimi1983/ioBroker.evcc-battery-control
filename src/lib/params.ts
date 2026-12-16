/**
 * Tuning of the controller. The defaults were determined on a Zendure SolarFlow 2400 AC / 3000 Mix AC+ with a
 * Shelly 3EM grid meter: 5–6 s from command to change at the grid meter, the meter reports about every 3 s.
 * A simulation with the real controller code (cycle 1–4 s, KP 0.2–0.6, KI 0.05–0.16) showed 2 s / 0.3 / 0.10 as
 * fastest without overshoot; more KP or KI oscillates from 6 s dead time on, a 1 s cycle only adds write load.
 */
export interface ControlParams {
    kp: number;
    ki: number;
    /** Dead band around 0 W [W]; 0–50 W does not change the control quality. */
    deadbandW: number;
    /** Control cycle [ms]. */
    intervalMs: number;
    /**
     * After the end of a fixed target (grid charging/discharging) the controller holds until the grid meter shows
     * this share of the expected step, at most transitionMaxMs.
     */
    transitionShare: number;
    transitionMaxMs: number;
    /** Minimum time between two switches charge <-> discharge per device (protects the relay). */
    modeCooldownMs: number;
    /** A direction switch is only done when the device reports at most this power [W]. */
    switchZeroW: number;
    /** Earliest direction switch after the 0 W command (the device needs time to react). */
    switchMinMs: number;
    /** Fallback if the device sends no new measurement at all after the 0 W command. */
    switchMaxMs: number;
    /** Warn if the device still delivers power this long after the 0 W command. */
    switchWarnMs: number;
    /**
     * At the SoC limit (maxSoc while charging, minSoc while discharging) the command stays active, limited to the
     * measured power plus this reserve [W] - the device regulates itself there (top-up, balancing).
     */
    edgeReserveW: number;
    /** Without a sign of life from evcc for longer than this, its suggestion counts as outdated (zero feed-in). */
    evccMaxAgeMs: number;
    /** A suggestion that vanishes for a moment still applies this long (evcc republishes it on plan updates). */
    suggestionGraceMs: number;
    /** Time constant of the surplus filter for plan following [s]. */
    surplusFilterS: number;
    /** Grid of the charge cap of plan following [W]. */
    capStepW: number;
    /** Distributor: add another device when the active ones would have to deliver more than this share. */
    stageOn: number;
    /** Distributor: drop a device when the remaining ones would be loaded less than this share. */
    stageOff: number;
    /** Re-order the devices by SoC only from this difference on [%-points]. */
    socOrderHysteresis: number;
    /**
     * A device already in the needed direction goes first only while its SoC is at most this far behind the best
     * one [%-points]; beyond that the SoC order wins and the other device switches its direction.
     */
    directionSocWindow: number;
    /** A device counts as failed if it reports no value at all for this long while under load. */
    deviceSilentMs: number;
    /** Actor watchdog: if the feedback differs from the command for this long, the command is sent again. */
    feedbackMs: number;
    /** Minimum change for a new actor value in free control [W] (cuts the write load to 30–250 commands/hour). */
    writeThresholdW: number;
    /** evcc threshold for solver noise in suggestions [W]. */
    planThresholdW: number;
    /** Grid sensor watchdog, see GridWatchdog. */
    gridStaleMs: number;
    gridStaleActorDeltaW: number;
    gridDeadMs: number;
    gridRefMaxDiffW: number;
    /** Opposite sign to evcc: minimum power on both sides [W] and how long it must last [ms]. */
    gridSignMinW: number;
    gridSignPersistMs: number;
    gridFaultPersistMs: number;
    gridRefMaxAgeMs: number;
}

/** Defaults, proven in the field (see ControlParams). */
export const DEFAULT_PARAMS: ControlParams = {
    kp: 0.3,
    ki: 0.1,
    deadbandW: 15,
    intervalMs: 2000,
    transitionShare: 0.7,
    transitionMaxMs: 12000,
    modeCooldownMs: 30000,
    switchZeroW: 40,
    switchMinMs: 6000,
    // A device ramps down slowly from high charge power (about 25 s from 1900 W to 0 W); with 10 s the relay
    // switched twice under load in the field. This is only the fallback for a missing measurement.
    switchMaxMs: 45000,
    switchWarnMs: 120000,
    edgeReserveW: 300,
    // After an evcc restart the suggestion is empty for several minutes (measured: about 18 min).
    evccMaxAgeMs: 5 * 60 * 1000,
    // Seen in the field: on plan updates evcc empties the suggestion for about 15 s (battery mode briefly
    // "normal"); without this the control fell back to zero feed-in and switched a relay for nothing.
    suggestionGraceMs: 60 * 1000,
    surplusFilterS: 30,
    capStepW: 50,
    // The inverter efficiency is flat above about 30 % load, but every active device costs standby power and a
    // relay - so rather few devices working hard than many working lightly.
    stageOn: 0.8,
    stageOff: 0.5,
    socOrderHysteresis: 5,
    directionSocWindow: 10,
    deviceSilentMs: 10 * 60 * 1000,
    feedbackMs: 30 * 1000,
    writeThresholdW: 25,
    planThresholdW: 50,
    // Many meter adapters only publish on change; at night a well controlled value stays the same for minutes.
    // A standstill therefore only counts as a defect if the actor moved noticeably in that time (or after 15 min
    // without any value). The divergence to evcc's own measurement is coarse on purpose (1500 W / 300 s), because
    // evcc only updates every 10–15 s and ramps would otherwise cause false alarms.
    gridStaleMs: 60000,
    gridStaleActorDeltaW: 100,
    gridDeadMs: 900000,
    gridRefMaxDiffW: 1500,
    gridSignMinW: 300,
    gridSignPersistMs: 60000,
    gridFaultPersistMs: 300000,
    gridRefMaxAgeMs: 90000,
};

/** Allowed range of the switch threshold (minimum demand per device for a direction switch) [W]. */
export const SWITCH_THRESHOLD_MIN_W = 20;
export const SWITCH_THRESHOLD_MAX_W = 1000;
