import { ROOMS, RULES as R, SYMBOLS, TITLE } from "./rules.js";

/** The rules as players read them, generated from the tables. */
export function briefing(): string {
  const rooms = Object.values(ROOMS).map((r) => `- ${r.title} (${r.shape}${r.deep ? ", only near the Vault" : ""}): ${r.blurb}`).join("\n");
  return [
    `${TITLE}: every night you enter an empty house with a lamp. The house is a grid of ${R.cols} columns (c1 west to c${R.cols} east) by ${R.rows} rows (r1 north to r${R.rows} south). ` +
    `You start in the Entrance Hall at c3r${R.rows} (doors N, E, W). The sealed Vault is at c3r1; its only door faces S.`,
    `Rooms appear only when you open a door into an empty space: you are offered ${R.draws} rooms (drawn at random, but the same door always offers the same rooms) and you build one, choosing how it is turned. ` +
    `Its doors decide where you can go next; a door that faces a wall or a room without a matching door leads nowhere.`,
    `Every room you enter costs 1 oil, including rooms you walk back through. Each night starts with ${R.start.oil} oil, ${R.start.keys} key and ${R.start.coins} coins. When the oil runs out the night ends. You have ${R.nights} nights.`,
    `The Vault code is ${R.codeLength} different symbols in order, from ${SYMBOLS.join(", ")}. Clue rooms reveal true statements about the code, one after another; together they leave exactly one code. ` +
    `Clues and guesses carry over to the next night; the house, oil, keys and coins do not. To try a code, stand in the room at c3r2 (it needs a N door). A wrong code costs ${R.wrongCode} oil and tells you how many symbols are in the right place.`,
    `You race a rival who explores an identical house with the same code. The winner opens the Vault on the earliest night, then with the least oil burned over all nights.`,
    `Rooms:\n${rooms}`,
  ].join("\n\n");
}
