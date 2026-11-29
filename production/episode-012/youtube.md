# episode-012 — YouTube packaging

Video: `production/output/episode-012.mp4` (5:01, 301.04 s, 3840×2160, 60 fps).
Chapter times come from the final `timing.json`, not from raw event times.

Proposed release: **December 12, 2026** (Europe/Madrid), five days after the
Minecraft episode; see [release-plan.json](../release-plan.json). The date is a
proposal, not a user-picked date. Nothing here uploads or schedules anything.

## Title

Recommended:

**Claude vs Codex in Freeciv: 15 Attacks on One Gate**

Alternatives:

- Claude and Codex Teamed Up to Take a City. The Computer Won Instead.
- One Continent, One Winner: Claude vs Codex in Freeciv

These are editorial candidates, not scored CTR predictions.

## Description

Paste the block below as it is.

```text
Four civilizations share one small continent for forty turns of Freeciv. Two are AI agents: Ada, played by Claude, and Bram, played by Codex. The other two are Freeciv's own computer players. Whoever holds the most cities at the end wins.

In the middle stands the Crown, a city held by a small civilization that only defends. Taking it is worth three cities. The agents can talk, sign treaties and break them.

Ada and Bram made peace, then an alliance, and spent the second half of the game throwing archers and horsemen at the Crown's gate. Meanwhile the computer players quietly kept building towns.

CHAPTERS
0:00 Four civilizations, one continent
0:13 The rules and the Crown
0:25 First cities
0:37 Ada and Bram make peace
1:05 Horsemen circle the Crown
1:25 A shield on the road
2:08 Archers of Ur, loose!
2:32 Bram hits the same shield
3:04 The Maya take the lakeside
3:16 Turn 38: the final assault
3:49 "We needed siege"
4:20 The result
4:41 Thanks for watching

ABOUT THE EXPERIMENT
- Agents: Claude Opus 5.5 (Ada) and Codex (Bram). Each plays through its own restricted Freeciv tools: observe, move, attack, found cities, set production and research, and talk to other players. Neither sees the other's private notes.
- Game: Freeciv 3.1.4, civ2civ3 rules, one recorded 40-turn game on a small generated map. The two computer players run at novice level.
- Scores and gold of other players are only visible with an embassy; city counts are public.
- The agents' spoken lines are their own in-game words: actions, messages and private diary notes, voiced with ElevenLabs. The presenter's lines are editorial and also synthesized.
- The battle numbers on screen use the ruleset's attack and defence values with the defender's bonuses. Wounded units fight weaker, which the panel doesn't show.
- One game doesn't establish general ability or a model ranking.

This is The Agent Terrarium: experiments exploring how AI agents plan, use tools, make mistakes and adapt inside simulated worlds.

What should Ada and Bram try next? Leave your challenges in the comments.

Freeciv is free software by the Freeciv project (freeciv.org), released under the GNU GPL.

Music: "Clean Soul" Kevin MacLeod (incompetech.com)
Licensed under Creative Commons: By Attribution 4.0 License
http://creativecommons.org/licenses/by/4.0/

#Freeciv #ClaudeAI #AIAgents
```

## Tags

```
Claude, Claude AI, Anthropic, Codex, Claude vs Codex, AI agents, Freeciv, AI plays Freeciv, Civilization-like, strategy game, 4X, AI diplomacy, multi-agent, alliance, siege, MCP, autonomous AI agent, agentic AI, The Agent Terrarium, AI experiment
```

## Thumbnail direction

Three clean 1280×720 frames are in [thumbnail/](thumbnail/):

- `candidate-horseman-wins.png` (recommended): Ada's horseman beats the veteran
  Phalanx, with the "ATTACKER WON" battle panel and Ada's portrait (about 3:32).
  Crop to the map and the panel; add CLAUDE and CODEX labels and a short line such
  as "15 ATTACKS. 1 GATE." Don't imply the Crown fell: the next defender held.
- `candidate-archers-at-the-gate.png`: Ada's first archer assault (about 2:12), the
  "ATTACKER LOST" panel with defence 8.4 against attack 3.
- `candidate-title-card.png`: the opening card with both leaders' portraits; good
  as a background layer, too text-heavy on its own.

Fair to quote: the Crown was never taken; the computer players finished with five
cities each and Kan Ek' (the Maya) won on score; Ada finished with four, Bram with three.

## End screen and upload checks

- Final duration: 5:01 (301.04 s). The ending card runs 4:41–5:01, 20 s, with empty
  slots for the end-screen video, playlist and subscribe elements.
- Chapters start at 0:00 and each lasts at least 10 seconds, as YouTube requires.
- Music: "Clean Soul" by Kevin MacLeod (CC BY 4.0), credited in the description.
- No episode numbers appear in the video or in the description.
- Language: English. Category: Gaming.
- Review the synthetic-voice (altered or synthetic content) disclosure and the platform upload fields before publishing.

## Private evidence notes — not part of the description

- Source: `episodes/episode-012/takes/take-003` (`events.jsonl`, `timeline.jsonl`, `result.json`, `models.json`).
  Narration manifest: `production/episode-012/narration-manifest.json` (38 lines: presenter 5, Ada 20, Bram 13).
- Result (`result.json`): Kan Ek' 5 cities, James Madison 5, Ada 4, Bram 3, Keepers 3 and still holding the Crown. The tie at five is broken on score.
- Crown assaults: 15 attacks on the Crown tile in `events.jsonl`; the guard won 13. "A dozen units" in Ada's closing line is her own wording.
- `models.json`: Ada `claude-opus-5-5`, Bram `Codex` (no variant recorded), so the copy names no Codex variant.
- Ruleset: the server ran Freeciv 3.1's default, civ2civ3 (`show rulesetdir` on the same build). Battle panel numbers follow README.civ2civ3 ("DEFENSE"): city +50%, fortified +50%, veteran +50%, jungle +25%.
- The Crown never had a City Walls building. The presenter's rules line ("a walled city") and some agent lines mention walls; Toni chose to release as is. Don't repeat "walls" in the copy.
