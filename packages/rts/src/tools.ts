import { z } from "zod";
import { BUILDINGS, UNITS } from "./rules.js";

const units = Object.keys(UNITS) as [string, ...string[]];
const trainable = units.filter((u) => u !== "commander") as [string, ...string[]];
const buildings = (Object.keys(BUILDINGS) as string[]).filter((b) => b !== "spire") as [string, ...string[]];
const actions = ["attack", "move", "hold", "capture", "retreat"] as const;
const place = {
  relay: z.string().optional().describe("A named place: relay north, center or south; a site (northwest, southwest, northeast, southeast); home; enemy-base."),
  x: z.number().optional(), y: z.number().optional(),
  target: z.string().optional().describe("Id of an enemy unit or building you can see (attack only)."),
};

export const toolDefinitions = {
  observe: {
    description: "Look at the match as your side sees it, without spending a round. Every orders call already returns this view, so you rarely need it.",
    schema: z.object({}),
  },
  orders: {
    description:
      "Give your orders for the next 10 seconds of game time. The call returns when both players have ordered and the 10 seconds have been played, with what happened and the new view. " +
      "Every field is optional; leave out what you do not want to change. Units keep their last order until you give a new one. " +
      "Army actions: attack (go to a place or target and fight everything met on the way), move (go there, shooting only what is in range), hold (stand at a place and fight), capture (go to a relay and stay on it), retreat (back to your base). " +
      "If you stay silent for two minutes the round goes ahead without you.",
    schema: z.object({
      build: z.array(z.object({ structure: z.enum(buildings), where: z.string().optional().describe("A pad id (B3, northwest-2) or a site name. Default: a free home pad; Outposts need a site.") })).max(4).optional(),
      train: z.array(z.object({ unit: z.enum(trainable), count: z.number().int().min(1).max(10) })).max(5).optional().describe("Units to queue. Paid now; trained one after another."),
      drones: z.array(z.object({ site: z.string().describe("home or an expansion site"), count: z.union([z.number().int().min(1), z.literal("all")]).optional() })).max(3).optional()
        .describe("Send Drones to mine at a site. count all also makes it the site for new Drones."),
      army: z.array(z.object({
        units: z.union([z.literal("army"), z.enum(units), z.array(z.string())]).describe("army (all fighting units not ordered by an earlier line), a unit type, or a list of unit ids."),
        action: z.enum(actions), ...place,
      })).max(6).optional(),
      rally: z.object({ action: z.enum(actions), ...place }).optional().describe("The order every newly trained fighting unit starts with."),
      shield: z.boolean().optional().describe("Raise your Commander's Shield Dome now: your units near it take half damage for 8 s. Recharges in 45 s."),
      strike: z.object({ x: z.number().optional(), y: z.number().optional(), target: z.string().optional() }).optional().describe("Fire the Orbital Lance at a point or a visible unit. It lands 3 s later and hurts your own units too."),
      say: z.string().min(3).max(220).describe("One spoken line for the audience, in your character's voice: what you are doing and why, or a reaction. Plain language, no ids or coordinates. The enemy never hears it."),
    }),
  },
} as const;
export type ToolName = keyof typeof toolDefinitions;
