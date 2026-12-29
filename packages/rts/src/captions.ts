// Event wording and the rules briefing, generated from the rule tables so they never drift.
import type { MatchEvent, Team } from "./engine.js";
import { BUILDINGS, RULES as R, TITLE, UNITS } from "./rules.js";

export const clock = (tick: number) => `${Math.floor(tick / R.tps / 60)}:${String(Math.floor(tick / R.tps) % 60).padStart(2, "0")}`;

/** One line per notable event, or null for events too small to mention. `name` says a team's name ("You", "Claude"). */
export function eventCaption(e: MatchEvent, name: (t: Team) => string, _perspective?: Team): string | null {
  switch (e.type) {
    case "building_started": return `${name(e.team)} started a ${BUILDINGS[e.building].title} on pad ${e.pad}`;
    case "building_done": return `${name(e.team)}: ${BUILDINGS[e.building].title} finished`;
    case "building_destroyed": return `${name(e.team)} lost a ${BUILDINGS[e.building].title}`;
    case "unit_lost": return null;
    case "relay_captured": return `${name(e.team)} captured relay ${e.relay}${e.from === null ? "" : ` from ${name(e.from)}`}`;
    case "lance_fired": return `${name(e.team)} called down the Orbital Lance`;
    case "lance_hit": return `The Orbital Lance struck: ${e.killed.length} destroyed, ${e.damaged} hit`;
    case "uplink": return `${name(e.team)} Uplink at ${e.percent}%`;
    case "site_exhausted": return `Site ${e.site} has run out of Ember`;
    case "commander_down": return `${name(e.team)} lost the Commander (Uplink -${R.commander.uplinkPenalty}%); it is rebuilt in ${R.commander.respawnSeconds} s`;
    case "commander_back": return `${name(e.team)}: Commander rebuilt at the Spire`;
    case "shield_up": return `${name(e.team)} raised the Shield Dome`;
    case "array_online": return `${name(e.team)} Signal Array is online: it wins in ${R.array.holdSeconds} s unless destroyed`;
    case "array_countdown": return `${name(e.team)} Signal Array: ${e.secondsLeft} s left`;
    case "match_over": return e.winner === null ? "The match ends in a draw" : e.reason === "spire" ? `${name(e.winner)} destroyed the enemy Spire` : e.reason === "uplink" ? `${name(e.winner)} completed the Uplink` : e.reason === "array" ? `${name(e.winner)} held the Signal Array to the end` : `Time is up: ${name(e.winner)} wins on Uplink and damage dealt`;
  }
}

export function briefing(): string {
  const units = Object.entries(UNITS).filter(([id]) => id !== "commander").map(([id, u]) =>
    `- ${u.title} (\`${id}\`): ${u.cost} Ember, ${u.supply} supply, ${u.buildSeconds} s at the ${BUILDINGS[u.from].title}. ${u.hp} hp${u.damage ? `, ${u.damage} damage every ${u.period} s, range ${u.range}` : ""}, speed ${u.speed}. ${u.does}`).join("\n");
  const buildings = Object.entries(BUILDINGS).filter(([id]) => id !== "spire").map(([id, b]) =>
    `- ${b.title} (\`${id}\`): ${b.cost} Ember, ${b.buildSeconds} s, ${b.hp} hp${b.needs.length ? `, needs ${b.needs.map((n) => BUILDINGS[n].title).join(", ")}` : ""}. ${b.does}`).join("\n");
  return [
    `${TITLE} is a real-time strategy duel on a ${R.width} x ${R.height} moon map. You are west (x small) or east (x large); the map is point-symmetric.`,
    `Win by destroying the enemy Spire, by holding a finished Signal Array for ${R.array.holdSeconds} s, or by completing the Uplink: hold more of the three relays (north, center, south) than the enemy and your Uplink charges ${R.uplinkPerRelayLead}% per second for each relay of lead. ` +
    `A relay is captured by having fighting units within ${R.relay.radius} of it, with no enemy fighting units there, for ${R.relay.captureSeconds} s. ` +
    `After ${R.maxTicks / R.tps / 60} minutes the higher Uplink wins (damage dealt breaks ties).`,
    `Economy: Drones mine Ember from nodes and carry it to your Spire or an Outpost. Your home has ${R.homeNodes.length} nodes; four expansion sites (northwest, southwest, northeast, southeast) are rich but far: build an Outpost there so Drones need not walk home. ` +
    `You start with ${R.start.ember} Ember and ${R.start.drones} Drones. Supply: Spire ${BUILDINGS.spire.supply}, Depot +${BUILDINGS.depot.supply}, Outpost +${BUILDINGS.outpost.supply}, maximum ${R.maxSupply}. Training waits while you are supply blocked.`,
    `Buildings go on pads: B1..B8 at home, and <site>-1 (Outpost only), <site>-2, <site>-3 at each expansion site, where you need a unit nearby first. They build themselves.`,
    `Units:\n${units}`,
    `Buildings:\n${buildings}`,
    `Commander (\`commander\`): you start with one hero robot. ${UNITS.commander.hp} hp, ${UNITS.commander.damage} damage every ${UNITS.commander.period} s, range ${UNITS.commander.range}, hits ground and air, speed ${UNITS.commander.speed}. It counts as a fighting unit (it follows army orders and captures relays). ` +
    `Shield Dome (\`shield: true\`): for ${R.commander.shield.seconds} s your units within ${R.commander.shield.radius} of the Commander take half damage; recharges in ${R.commander.shield.cooldownSeconds} s. ` +
    `If the Commander falls you lose ${R.commander.uplinkPenalty}% Uplink and it is rebuilt at your Spire ${R.commander.respawnSeconds} s later.`,
    `Signal Array: from minute ${R.array.unlockSeconds / 60} you may build one (${BUILDINGS.array.cost} Ember, ${BUILDINGS.array.buildSeconds} s, ${BUILDINGS.array.hp} hp, on any free pad). Once finished, if it stands for ${R.array.holdSeconds} s you win; if both Arrays finish their countdown on the same tick, the higher Uplink wins. Both sides are told when an Array comes online and see its countdown, so expect the enemy to throw everything at it.`,
    `Orbital Lance: your Spire charges it (first after ${R.lance.firstSeconds} s, then every ${R.lance.cooldownSeconds} s). It strikes a point you can see ${R.lance.delaySeconds} s later: ${R.lance.damage} damage to every unit within ${R.lance.radius}, yours included, and ${R.lance.buildingDamage} to buildings. The enemy is warned when you fire.`,
    `You see only what your units, buildings and relays see. Fighting units act on their own: they shoot the best target in range and, when attacking or capturing, chase what they spot on the way.`,
  ].join("\n\n");
}
