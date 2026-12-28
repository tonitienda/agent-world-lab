// A scripted player: good enough to test the rules and stand in for an agent. It sees only what a
// player sees (clues found, guesses made, the house so far).
import { House } from "./engine.js";
import { BIT, ROOMS, RULES as R, doorsText, type Dir } from "./rules.js";

export type Move =
  | { tool: "open_door"; dir: Dir }
  | { tool: "choose_room"; option: number; doors: string }
  | { tool: "walk"; route: Dir[] }
  | { tool: "trade"; what: "oil" | "key" }
  | { tool: "try_code"; code: string[] }
  | { tool: "end_night" };

export type BotStyle = "careful" | "bold";

export function botMove(h: House, style: BotStyle = "careful"): Move {
  const candidates = h.candidates();
  const confident = candidates.length === 1 || (style === "bold" && candidates.length <= 3) || (candidates.length <= 3 && h.oil <= 6) || (h.night === R.nights && candidates.length <= 4);
  if (h.pending) {
    const p = h.pending;
    let best = { score: -Infinity, option: 1, doors: "" };
    p.options.forEach((o, i) => {
      const spec = ROOMS[o.room];
      if ((spec.cost?.keys ?? 0) > h.keys || (spec.cost?.coins ?? 0) > h.coins) return;
      const g = spec.gain ?? {};
      const cluesLeft = h.cluesFound < h.clueList.length;
      for (const mask of o.doors) {
        const north = mask & BIT.N ? 2 : 0;
        const needN = p.x === R.vault.x && p.y === R.vault.y + 1 ? (mask & BIT.N ? 6 : -6) : 0;
        const exits = [1, 2, 4, 8].filter((b) => mask & b).length;
        const score = (style === "bold" ? Math.sin(i * 7 + mask) * 2 : 0) + (cluesLeft ? (g.clues ?? 0) * 5 : 0) + (g.oil ?? 0) * (h.oil < 8 ? 1 : 0.5) + (g.keys ?? 0) * 1.5 + (g.coins ?? 0) * 0.3 + north + needN + exits * 0.8 - (spec.cost?.keys ?? 0) * 1.5 - (spec.cost?.coins ?? 0) * 0.3;
        if (score > best.score) best = { score, option: i + 1, doors: doorsText(mask) };
      }
    });
    return { tool: "choose_room", option: best.option, doors: best.doors };
  }
  if (h.canTryCode() && confident) return { tool: "try_code", code: candidates[0] };
  if (ROOMS[h.room.room]?.trade && h.coins >= R.trade.oilFor && h.oil < 8) return { tool: "trade", what: "oil" };
  const below = h.grid[R.vault.y + 1][R.vault.x];
  if (confident && below && below.doors & BIT.N) {
    const route = h.routeTo(R.vault.x, R.vault.y + 1);
    if (route && route.length > 0 && route.length < h.oil) return { tool: "walk", route };
  }
  const doors = h.frontier();
  if (!doors.length) return { tool: "end_night" };
  // Toward the Vault while clues keep coming; shorter routes first.
  doors.sort((a, b) => (a.y + (a.dir === "N" ? -1 : a.dir === "S" ? 1 : 0)) * 1.2 + a.route.length - ((b.y + (b.dir === "N" ? -1 : b.dir === "S" ? 1 : 0)) * 1.2 + b.route.length));
  const d = doors[0];
  if (d.route.length) return { tool: "walk", route: d.route };
  return { tool: "open_door", dir: d.dir };
}
