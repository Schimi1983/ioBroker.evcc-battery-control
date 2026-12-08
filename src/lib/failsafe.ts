import type { BatteryDriver } from './drivers/driver';

/** One MQTT message of the failsafe plan. */
export interface FailsafeMessage {
    battery: string;
    topic: string;
    payload: string;
}

/**
 * What an external watchdog has to do when info.heartbeat stops: the MQTT messages that set the batteries to
 * 0 W, and the batteries it cannot reach via MQTT (they need their own protection, or fall back by themselves).
 * Published as JSON in info.failsafe. Built only from BatteryDriver.failsafeCommands(), so every battery type,
 * also a future one, is covered without changes here.
 */
export interface FailsafePlan {
    version: 1;
    mqtt: FailsafeMessage[];
    other: { battery: string; revertsByItself: boolean }[];
}

/**
 * Maps a state of an MQTT adapter instance to its topic ("mqtt.2.Zendure.number.SN.outputLimit.set" →
 * "Zendure/number/SN/outputLimit/set"). States of other adapters cannot be written without ioBroker.
 *
 * @param id state id
 * @returns the topic, or null if the state does not belong to an MQTT adapter instance
 */
export function mqttTopicOf(id: string): string | null {
    const m = /^mqtt\.\d+\.(.+)$/.exec(id);
    return m?.[1] ? m[1].replace(/\./g, '/') : null;
}

/**
 * @param drivers all batteries
 * @returns the failsafe plan
 */
export function failsafePlan(
    drivers: Pick<BatteryDriver, 'name' | 'failsafeCommands' | 'revertsByItself'>[],
): FailsafePlan {
    const plan: FailsafePlan = { version: 1, mqtt: [], other: [] };
    for (const d of drivers) {
        const messages: FailsafeMessage[] = [];
        let reachable = true;
        for (const c of d.failsafeCommands()) {
            if ('topic' in c) {
                messages.push({ battery: d.name, topic: c.topic, payload: c.payload });
                continue;
            }
            const topic = mqttTopicOf(c.stateId);
            if (!topic) {
                reachable = false;
                break;
            }
            messages.push({ battery: d.name, topic, payload: String(c.value) });
        }
        // A battery counts only if every command reaches it; half a stop (e.g. only the charge setpoint) is none.
        if (reachable && messages.length) {
            plan.mqtt.push(...messages);
        } else {
            plan.other.push({ battery: d.name, revertsByItself: d.revertsByItself });
        }
    }
    return plan;
}
