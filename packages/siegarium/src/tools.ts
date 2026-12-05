import { z } from "zod";
import { CLASSES, ITEMS } from "./rules.js";
import type { HeroClass, ItemId } from "./types.js";

const say = z.string().min(3).max(220).describe(
  "One spoken line for the audience, in your character's voice, said as you give this order: what you are about to try and why, or a reaction to what just happened. " +
  "Plain conversational language, no coordinates, ids or numbers of ticks. The enemy never hears it.");
const note = z.string().max(220).optional().describe("A private note to your partner, delivered with the result of this round. Use it to coordinate: who goes where, when to strike together, a warning. The enemy cannot read it.");
const classes = Object.keys(CLASSES) as [HeroClass, ...HeroClass[]];
const items = Object.keys(ITEMS) as [ItemId, ...ItemId[]];

export const toolDefinitions = {
  pick_hero: {
    description: "Choose your hero class for this match. The draft is blind: all four players choose at once and the call returns when everyone has chosen. Partners must play different classes: if your partner got there first you are told at once and choose again.",
    schema: z.object({ class: z.enum(classes), say: say.describe("One spoken line for the audience about why you chose this hero.") }),
  },
  observe: {
    description: "Look at the match as your team sees it, without spending a round. Every order already returns this same view, so you rarely need it.",
    schema: z.object({}),
  },
  order: {
    description:
      "Give your hero its order for the next 5 seconds of game time. The call returns when all four players have ordered and the round has been played, with what happened and the new view. " +
      "Your hero carries the order out on its own, attacking enemies in reach. Stances: " +
      "push (walk down a lane with your minions and fight what you meet; it backs out of tower range when no allied minion is there to take the shots), " +
      "attack (chase one enemy unit by id wherever it goes, even under a tower), " +
      "move (walk to x,y, then fight from there), hold (stand and fight), " +
      "retreat (walk to your base to heal and shop; no fighting on the way), capture (go and stand on the Lantern). " +
      "Abilities listed in cast fire during the round as soon as they are ready and their target is in range. If you stay silent for two minutes your hero repeats its last order.",
    schema: z.object({
      stance: z.enum(["push", "attack", "move", "hold", "retreat", "capture"]),
      lane: z.enum(["top", "bot"]).optional().describe("push: which lane. Defaults to the nearer one."),
      target: z.string().optional().describe("attack: id of a visible enemy hero, minion, Giant, tower or exposed Core."),
      x: z.number().optional().describe("move: destination x"),
      y: z.number().optional().describe("move: destination y"),
      focus: z.enum(["auto", "heroes", "minions", "structures"]).optional().describe("What to hit first among enemies in reach. auto finishes weak heroes, then minions, then heroes, then structures."),
      cast: z.array(z.object({
        ability: z.union([z.literal(1), z.literal(2)]),
        target: z.string().optional().describe("Unit id, for abilities that take a target. Omit to let the ability choose."),
        x: z.number().optional(),
        y: z.number().optional(),
      })).max(2).optional().describe("Abilities to use this round."),
      buy: z.array(z.enum(items)).max(4).optional().describe("Items to buy, in order. Bought at once if you are at your base or waiting to respawn; otherwise bought when you arrive there during this order, so it pairs well with retreat."),
      say,
      note,
    }),
  },
} as const;
export type ToolName = keyof typeof toolDefinitions;
