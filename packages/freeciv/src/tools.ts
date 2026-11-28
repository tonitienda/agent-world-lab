import {z} from 'zod';

const narration = z.string().min(3).max(200).describe('One short public first-person line for viewers about what you are doing and why');
const unit = z.number().int().describe('Unit id from observe');
const xy = {x: z.number().int().min(0), y: z.number().int().min(0)};

/** The tools one civilization sees. The same definitions feed the MCP adapter and the session. */
export const toolDefinitions = {
  observe: {
    description: 'See your civilization without acting: turn, standings (city counts are public; score and gold only with an embassy), your cities and units with ids, '
      + 'what you can build and research, foreign cities and units you can see, diplomacy and open proposals, new messages, game reports, and a text map. '
      + 'Coordinates: x grows to the right (columns), y grows downwards (rows).',
    schema: z.object({}),
  },
  found_city: {
    description: 'Found a city with a Settlers unit where it stands. Cities must be on land and not right next to another city.',
    schema: z.object({unit, name: z.string().min(1).max(30), narration}),
  },
  set_production: {
    description: 'Choose what a city builds next, by exact name from canBuild (a unit such as "Warriors" or a building such as "Barracks"). Shields already spent carry over.',
    schema: z.object({city: z.number().int().describe('City id from observe'), item: z.string().min(1), narration}),
  },
  set_research: {
    description: 'Choose a technology to research, by exact name. A technology whose prerequisites you lack becomes your goal and its prerequisites are researched first.',
    schema: z.object({technology: z.string().min(1), narration}),
  },
  move: {
    description: 'Send a unit to a tile over known terrain. Long trips continue automatically over the next turns. The destination may not hold foreign units or cities: use attack for that.',
    schema: z.object({unit, ...xy, narration}),
  },
  attack: {
    description: 'Attack the foreign units or city on an ADJACENT tile (needs war with its owner). Attacking an undefended enemy city captures it. Returns who won.',
    schema: z.object({unit, ...xy, narration}),
  },
  fortify: {
    description: 'Fortify a military unit where it stands (defends better, best inside a city).',
    schema: z.object({unit, narration}),
  },
  automate: {
    description: 'Hand a unit to the game\'s own automation: "explore" (explorers, scouts) or "work" (workers improving land).',
    schema: z.object({unit, mode: z.enum(['explore', 'work']), narration}),
  },
  send_message: {
    description: 'Send a chat message to one player by name (private) or to "everyone" (public). Other leaders read these; the viewers do too. You may bluff.',
    schema: z.object({to: z.string().min(1), text: z.string().min(1).max(300)}),
  },
  propose_treaty: {
    description: 'Open talks with a player you have met and propose a treaty, which you accept on your side. It takes effect when they accept. '
      + 'Pacts go war -> ceasefire -> peace (ceasefire expires after a few turns unless peace follows); alliance needs peace. '
      + 'embassy_exchange gives each side an embassy (lets you see their score and gold).',
    schema: z.object({
      to: z.string().min(1),
      clauses: z.array(z.object({
        type: z.enum(['ceasefire', 'peace', 'alliance', 'embassy_exchange', 'shared_vision', 'give_gold', 'ask_gold']),
        amount: z.number().int().min(1).optional().describe('Gold amount for give_gold / ask_gold'),
      })).min(1).max(5),
      narration,
    }),
  },
  respond_treaty: {
    description: 'Accept or reject the open treaty proposal from a player (see diplomacy[].proposal in observe).',
    schema: z.object({from: z.string().min(1), accept: z.boolean(), narration}),
  },
  declare_war: {
    description: 'Break your current treaty with a player. From ceasefire or armistice this means war at once; from peace or alliance it steps down one level.',
    schema: z.object({on: z.string().min(1), narration}),
  },
  end_turn: {
    description: 'Finish your turn. Units with movement orders keep going. Waits until every leader has finished and the next turn begins, then returns the new observe view '
      + 'with what happened (status "waiting" means the others are still playing: call wait_for_turn).',
    schema: z.object({
      reaction: z.string().min(3).max(200).optional().describe('One short public first-person line for viewers about how this turn went'),
      diary: z.string().min(3).max(300).optional()
        .describe('A private aside ONLY the viewers hear, never the other players: what you really think of your rivals and what you are planning'),
    }),
  },
  wait_for_turn: {
    description: 'Wait for the next turn after end_turn returned status "waiting".',
    schema: z.object({}),
  },
} as const;

export type ToolName = keyof typeof toolDefinitions;
