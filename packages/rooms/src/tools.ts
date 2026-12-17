import { z } from "zod";
import { SYMBOLS } from "./rules.js";

const say = z.string().min(3).max(220).describe("One spoken line for the audience, in your character's voice: what you are doing and why, or how you feel about what you found. Plain language, no coordinates. Your rival never hears it.");
const dir = z.enum(["N", "E", "S", "W"]);

export const toolDefinitions = {
  look: { description: "See your house, your lamp oil, keys, coins, clues and guesses. Every other action already returns this view, so you rarely need it.", schema: z.object({}) },
  open_door: {
    description: "Open a door of the room you are in that leads to an empty space. The house offers rooms you could build there (usually 3); you must then choose one with choose_room. Opening costs nothing.",
    schema: z.object({ dir, say }),
  },
  choose_room: {
    description: "Build one of the rooms offered behind the door you just opened, turned one of its allowed ways (doorLayouts, such as \"N S\"), and walk into it. Entering costs 1 oil; some rooms also cost a key or coins. Its effect happens as you enter.",
    schema: z.object({ option: z.number().int().min(1).max(4), doors: z.string().optional().describe("One of the option's doorLayouts, e.g. \"N E\". Needed when it has more than one."), say }),
  },
  walk: {
    description: "Walk through rooms already built, one direction per step (N, E, S, W). Each step costs 1 oil. Walking stops at the first step that is not possible.",
    schema: z.object({ route: z.array(dir).min(1).max(20), say }),
  },
  trade: { description: "In a Night Market: trade 2 coins for 3 oil, or 3 coins for a key.", schema: z.object({ what: z.enum(["oil", "key"]), say }) },
  try_code: {
    description: `Try a code on the Vault, standing in the room right below it (c3r2, which needs a N door). A code is 3 different symbols in order, from ${SYMBOLS.join(", ")}. A wrong code costs 3 oil and tells you how many symbols are in the right place.`,
    schema: z.object({ code: z.array(z.enum(SYMBOLS)).length(3), say }),
  },
  end_night: { description: "Give up the rest of this night and start the next one with a fresh, empty house and a full lamp. Clues and guesses are kept.", schema: z.object({ say }) },
} as const;
export type ToolName = keyof typeof toolDefinitions;
