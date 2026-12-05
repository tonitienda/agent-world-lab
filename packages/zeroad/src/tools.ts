import {z} from 'zod';

const narration = z.string().min(3).max(240).describe('One or two spoken sentences for the viewers: what you are doing and why, in your own voice');
const order = z.object({
  squad: z.string().describe('One of your squads by name (your_squads[].squad)'),
  action: z.enum(['move', 'attack_move', 'attack', 'capture_temple', 'garrison_temple', 'leave_temple', 'hold', 'retreat', 'formation', 'escort_general'])
    .describe('move: march to the target without seeking fights (defends itself). attack_move: advance and fight every enemy met on the way. '
      + 'attack: go for a target (an enemy group id like e1 attack-moves to it; enemy_general hunts the general himself). '
      + 'capture_temple: take the temple (units stand around it and convert it; more units capture faster; enemies near it slow you). '
      + 'A temple nobody stands by slowly turns neutral again. garrison_temple: put the squad inside a temple you hold (keeps it yours, units inside are safe); '
      + 'leave_temple: everyone inside comes out. '
      + 'hold: stop and stand your ground. retreat: run back to your camp without fighting. formation: change formation. '
      + 'escort_general: follow and guard your general.'),
  target: z.string().optional().describe('A place name (temple, temple_north, temple_south, temple_east, temple_west, my_camp, enemy_camp), an enemy group id (e1...), enemy_general, or one of your squads'),
  x: z.number().optional().describe('Instead of target: map x in metres'),
  z: z.number().optional().describe('Instead of target: map z in metres'),
  formation: z.string().optional().describe('For action formation: line, box, column, wedge, skirmish, testudo (Rome only), phalanx, none'),
});

/** The tools one commander sees. The same definitions feed the MCP adapter and the session. */
export const toolDefinitions = {
  observe: {
    description: 'See the battlefield without acting: game time, your squads (size, health, position, what they are doing), enemy groups (e1, e2, ... with position), '
      + 'both generals, the temple and who is capturing it, your camp (resources, what it can train), recent news, messages, and a text map. Coordinates are metres: x east, z north.',
    schema: z.object({}),
  },
  give_orders: {
    description: 'Give orders to one or more squads at once for this round. Orders replace what a squad was doing. They take effect when the round runs.',
    schema: z.object({orders: z.array(order).min(1).max(12), narration}),
  },
  split_squad: {
    description: 'Split units off a squad into a new squad you name, e.g. to send 4 cavalry around a flank. Optionally pick only one kind: infantry melee, infantry ranged, cavalry.',
    schema: z.object({squad: z.string(), count: z.number().int().min(1), new_name: z.string(), kind: z.enum(['infantry melee', 'infantry ranged', 'cavalry']).optional(), narration}),
  },
  merge_squads: {
    description: 'Merge one squad into another.',
    schema: z.object({from: z.string(), into: z.string(), narration}),
  },
  train: {
    description: 'Train reinforcements at your camp with your resources (by name from camp.can_train). They take a while, then join the squad "recruits" in front of your camp.',
    schema: z.object({unit: z.string(), count: z.number().int().min(1).max(10), narration}),
  },
  send_message: {
    description: 'Send a message to the enemy commander. They read it; the viewers do too. You may taunt, bluff, offer or threaten.',
    schema: z.object({text: z.string().min(1).max(300)}),
  },
  end_round: {
    description: 'Finish your orders for this round. When both commanders have ended the round, the battle runs for a few seconds of game time; '
      + 'this returns the new view when it is your round again. Give a reaction to how the last round went, and often a diary line (private, only the viewers see it).',
    schema: z.object({reaction: z.string().min(3).max(240).describe('One or two spoken sentences reacting to the battle so far'),
      diary: z.string().max(240).optional().describe('Private aside to the viewers only: what you really think and plan')}),
  },
  wait_for_round: {
    description: 'If end_round returned status "waiting" (the other commander is still thinking), call this to keep waiting for the next round.',
    schema: z.object({}),
  },
};

export type ToolName = keyof typeof toolDefinitions;
