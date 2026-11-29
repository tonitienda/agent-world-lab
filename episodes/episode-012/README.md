# Episode 012 — One Continent, One Winner (Freeciv mini-war)

Working title. Use **One Continent, One Winner** on screen; the episode id stays in
paths and metadata only (see [narration and rounds](../../docs/narration-and-rounds.md)).

## Challenge

Two AI agents and two built-in Freeciv AIs share one small continent. After
**40 turns** the civilization with the **most cities** wins; ties go to the higher
Freeciv score. There is exactly one winner, so any alliance between the agents has
an expiry date. Captured cities count, and a civilization that loses every city is out.

What makes it watchable is the mix the other episodes don't have:

- **Social play.** The agents talk in private and in public, sign real treaties,
  and can break them. First contact starts at war (Freeciv's classic rule), so
  peace is something they have to negotiate.
- **Dramatic irony.** Every `end_turn` can carry a *diary* line that only the
  viewers hear. A friendly message to the rival next to a diary line saying
  "they'll never see it coming" is the core beat of the format.
- **A readable scoreboard.** City counts are public to every player and drawn
  on screen every turn, so the audience always knows who's ahead.

## Seats

| Seat | Character | Plays | Notes |
| --- | --- | --- | --- |
| 1 | Ada (`ada`) | Claude | Babylonians |
| 2 | Bram (`bram`) | Codex | Carthaginians; `--rival claude` seats Juno (Claude) instead when no Codex player is available |
| 3, 4 | Freeciv AI | built-in, Novice | Names come from Freeciv's leader lists |

Each agent gets only its own MCP tool server (`src/mcp/freeciv.ts`) and the brief
in `goal()` in `scripts/freeciv-session.ts`, which includes its character voice
from `characters/roster.json`.

## Rules and settings

The machine-readable scenario is `DEFAULT_SCENARIO` in
[packages/freeciv/src/scenario.ts](../../packages/freeciv/src/scenario.ts); each
take writes the exact one it used to `scenario.json`.

- Freeciv 3.1.4, civ2civ3 ruleset (the server default; not classic), flat 32×20 map, seed 15, landmass 50 (take-002
  used seed 11, landmass 60). The runner checks that every start position shares one
  continent and stops otherwise (a first take on landmass 45 put Ada alone on an island).
- **The Crown**: a city on the land tile nearest the map centre (at least four tiles
  from every start), held by a guardian seat (the Keepers) with two Phalanxes. It
  counts as 3 cities for whoever holds it at the end. The guardian is an unconnected
  human seat, so it never moves or attacks (it does keep building) and nobody waits
  for it (`turnblock` off); it can't win. A mid-game AI seat would stall turn 1.
- Start units: 2 Settlers, Workers, Explorer, a defender and a Horsemen.
- No huts, no barbarians, no other victory conditions, no autosaves.
- Turns end when both agents call `end_turn` (AIs don't wait). A turn also ends
  after 15 minutes regardless, so a stalled agent can't freeze the game. If an
  agent's process exits early, the runner keeps ending its turns.

## What an agent can see and do

`observe` (and the view `end_turn` returns) gives: turn and last turn, standings,
own cities with production progress, own units with ids, what it can build and
research, foreign cities and units it can see, diplomacy and open proposals, new
messages, the game's own reports (combat, growth, captures), and a text map of
the tiles it has explored. Its knowledge is its own Freeciv client's fogged view.

**Information choice (settled with Toni, standard Freeciv):** city counts of every civilization are
public, because they are the scoreboard. Score and gold of another civilization
are visible only with an embassy, which makes `embassy_exchange` worth asking for.
This is `standings()` in `packages/freeciv/src/match.ts` and `rivalView()` in
`briefing.ts`.

Tools: `found_city`, `set_production`, `set_research`, `move` (multi-turn route
over known land), `attack` (adjacent tile; captures an empty city), `fortify`,
`automate` (explore / work), `send_message` (private or to everyone),
`propose_treaty` (ceasefire, peace, alliance, embassy exchange, shared vision,
gold), `respond_treaty`, `declare_war`, `end_turn`, `wait_for_turn`. Every action
takes a `narration` line; `end_turn` takes a `reaction` and an optional `diary`.

## Story beats for the edit

1. **Cold open** (presenter): four civilizations, one continent, 40 turns, one winner.
2. **Settling**: first cities and the agents' opening plans. Keep it short.
3. **First contact**: the moment two civilizations meet, starting at war.
4. **The negotiation**: messages between the agents next to their diary lines.
5. **The turn**: the first attack, a captured city, or a broken treaty.
6. **The race**: the city count tightening in the last turns.
7. **Result** (presenter): final standings and one closing line from each agent.

Presenter lines are editorial and must not be attributed to an agent. Agent lines
are taken verbatim from `events.jsonl` (`narration`, `reaction`, `diary`,
`message`), and the first cut records the source line of each caption in
`video/beats.json`.

## Running it

```sh
# One-time: build the server (Docker), or set FREECIV_SERVER_BIN to a local
# freeciv-server built with the same patch as packages/freeciv/Dockerfile.
npm run freeciv:build

npm run freeciv:session -- --self-test            # scripted players, no models
npm run freeciv:session -- --play                 # Ada (Claude) vs Bram (Codex)
npm run freeciv:session -- --play --rival claude  # Ada vs Juno, both Claude
node --import tsx scripts/freeciv-video.ts data/freeciv-sessions/<take>   # first cut
```

The first cut is a turn-by-turn map time-lapse (from the trusted world snapshots
in `timeline.jsonl`) with the agents' words as captions and music. Voices
(ElevenLabs, `production/voices.json`) and the Motion Canvas edit come after the
lines are chosen.

## First test take (2026-11-28)

`take-002`, run in a cloud sandbox with a native server build: Ada (Claude Opus 5.5)
vs **Juno (Claude Sonnet 5.5)** standing in for Bram, because Codex was not
available there. 40 turns, about 25 minutes, about $3.60 of model usage.

- Ada offered Juno a ceasefire on first contact, then peace and embassies, while
  her diary told the viewers that peace "buys me time to out-settle everyone".
- Nobody attacked anybody until turn 36, when Juno declared war on the Vikings
  and captured Hlaðir. A second assault on Heiðabýr failed.
- Ada founded her fifth city on the last turn and won the tie with the two AIs on
  score (27 vs 22 and 20). Juno had the highest score (40) but only four cities.

Lessons for the next take: the agents are too peaceful for a "mini-war" because
settling is the safest route to more cities. Consider fewer free city sites, an
objective city in the middle of the map, or Codex as the rival.
An earlier take (landmass 45) put Ada alone on an island and was stopped.

## Second take: the Crown (2026-11-29)

`take-003` (files in [takes/take-003](takes/take-003)), run on Toni's Mac so that
Bram could be **Codex**; Ada was Claude Opus 5.5 (about $3.30). 40 turns in about
9 minutes.

- Ada and Bram offered each other a ceasefire on the same turn, signed peace on
  turn 4 and an alliance on turn 22, with a deal to split the Crown "by who brings
  more units". Ada's diary meanwhile planned to let Bram bleed first.
- Assaults on turns 24, 28 and 38: a dozen archers, bows and horses died at the gate.
  The Phalanx was promoted to hardened ("we're feeding it veterancy"). On turn 39 a
  wounded Warrior survived Bram's last bow and the Crown held.
- The two computer players kept settling and finished 5-5 (Kan Ek' won on score);
  Ada 4, Bram 3. Ada's last diary: "Bram and I threw a dozen units at one gate while
  the AIs simply built towns."

Lessons: the Crown made the agents fight, together, which is a better story than
take-002. It may be too hard to take (Phalanxes behind walls at the start of the tech
tree); one Phalanx, or worth 2, would make capture plausible. Consider fewer or
weaker computer players so an agent can win.

## For the next Freeciv episode (2026-11-29)

Toni's notes after the episode 12 release: follow what the computer players do, and hear Bram about as much as Ada.

- **World news.** `scripts/freeciv-news.ts` turns the trusted snapshots into news items for every
  civilization: new cities, captures, destroyed cities, eliminations, first contact, war, ceasefire,
  peace, alliance and a new leader on city count (run it on a take to print them; it writes
  `video/news.json`). The first cut reads the computer players' news as "Game report" lines
  ("Meanwhile, Kan Ek' founds Pa' Chan."). In the final script a presenter line can carry
  `"news": "<id>"` to take that item's turn, map focus and city highlight; the render warns if the line
  doesn't name everyone the fact is about.
- **Balanced airtime.** The first cut keeps at most two lines per speaker in a turn and then drops the
  least important lines of whichever agent has more than 15% more spoken words. Both cuts print the
  spoken words per speaker. On take-003 the first cut went from Ada 523 / Bram 307 to 335 / 296; the
  hand-picked episode 12 script was 390 / 129.
- **Fuller lines.** The brief asks both agents for one or two full spoken sentences per action and reaction
  (Codex wrote half as much as Claude in take-003, often in shorthand like "Offer checked.").
- **Facts only.** Snapshots now record city walls, and the map draws walls only where they exist. The rules
  text and title card describe the Crown's guard from the scenario. Episode 12 called the Crown "walled"
  and it had no walls. Relations rows now record which client saw them, so news about two computer
  players isn't thrown off by a stale report.
- Take-003 already had computer-player stories (Kan Ek' and Madison at war on turn 19, both offering
  Ada alliances), but Novice AIs never attacked anyone. Stronger AIs are needed for captures.
