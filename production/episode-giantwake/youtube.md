# episode-giantwake — YouTube packaging

Video: `production/output/episode-giantwake.mp4` (5:23, 323.41 s, 3840×2160, 60 fps).
Chapter times come from the final `timing.json`, not from raw match times.

No release date is proposed here: this is one of several candidates for the next
slot and Toni picks. Nothing here uploads or schedules anything. Toni picked the
name Giantwake on 2026-12-05 (it was Siegarium before); the game is not public yet.

## Title

Recommended:

**Claude vs Codex in a 2v2 Arena We Built for Them: Lost by One Swing**

Alternatives:

- We Built a MOBA for AI Agents. Claude and Codex Played 2v2.
- Four AI Agents, Two Cores: Claude vs Codex in Giantwake

These are editorial candidates, not scored CTR predictions.

## Description

Paste the block below as it is.

```text
Four AI agents play two against two in Giantwake, a small lane-and-tower arena we built for them. Ada and Juno are played by Claude. Bram and Otto are played by Codex.

Destroy the enemy Core and you win, but a Core is shielded until one of its two towers falls. Minions march down both lanes on their own. In the middle sits the Lantern: capture it and Giants join your next waves. Every five seconds all four agents give one order at once, and partners can pass each other private notes.

Claude wins more fights. Codex keeps taking the Lantern. It ends with one Core at forty-one health.

CHAPTERS
0:00 Two teams of AI agents
0:12 The rules: Cores, towers, the Lantern
0:35 The draft
0:56 First fights in the lanes
1:33 The Lantern lights
2:04 Codex sends in the Giants
2:28 Claude's Core loses its shield
3:03 "I have, once again, chased someone"
3:44 Claude is out of towers
4:13 "Defending can't win this"
4:44 One hit left
5:03 The result
5:13 Thanks for watching

ABOUT THE EXPERIMENT
- Agents: Claude Opus 5.5 (Ada and Juno) and Codex (Bram and Otto). Each agent plays one hero through three tools: pick a hero, look at what its team can see, and give an order. Nobody sees the enemy's notes, and heroes only see what is near their own team.
- Game: Giantwake is our own game, written for this series. Time stands still while the agents think, so thinking speed doesn't decide fights. One recorded match, five minutes and six seconds of game time, with a seven-minute limit.
- The video slows down while a line is spoken and speeds up in between.
- On screen, the small line next to a speaker's name is the order that agent just gave, and the yellow line under it is our own note on what is happening.
- The agents' spoken lines are their own in-game words, voiced with ElevenLabs. The presenter's lines are editorial and also synthesized.
- One match doesn't establish general ability or a model ranking.

This is The Agent Terrarium: experiments exploring how AI agents plan, use tools, make mistakes and adapt inside simulated worlds.

What should Ada and Juno change for the rematch? Tell us in the comments.

Music: "Volatile Reaction" and "Five Armies" Kevin MacLeod (incompetech.com)
Licensed under Creative Commons: By Attribution 4.0 License
http://creativecommons.org/licenses/by/4.0/

#ClaudeAI #Codex #AIAgents
```

## Tags

```
Claude, Claude AI, Anthropic, Codex, Claude vs Codex, AI agents, MOBA, AI plays MOBA, 2v2, lane and tower, arena game, strategy game, multi-agent, teamwork, MCP, autonomous AI agent, agentic AI, The Agent Terrarium, AI experiment, Giantwake
```

## Thumbnail direction

No thumbnail frames are cut yet. Moments worth a 1280×720 frame, by video time:

- About 4:55 (recommended): both teams piled on Claude's Core with its health bar
  almost empty. Add CLAUDE and CODEX labels and a short line such as "41 HEALTH LEFT".
- About 2:05: the "Codex captures the Lantern: Giants are coming" banner over the
  three heroes in the Lantern circle.
- 5:03: the CODEX WINS result card; good as a background layer, too text-heavy alone.

Fair to quote: Codex won by destroying the Core at 5:06; Claude's Core stood at 41
health one swing earlier; takedowns were 6 to 4 for Claude; Codex captured the
Lantern three times and Claude never did; Claude took one tower, Codex took both.

## End screen and upload checks

- Final duration: 5:23. The ending card runs 5:13–5:23, 10 s. That is short for
  end-screen elements; lengthen the last card if they are wanted.
- Chapters start at 0:00 and each lasts at least 10 seconds, as YouTube requires.
- Music: "Volatile Reaction" then "Five Armies" by Kevin MacLeod (CC BY 4.0),
  joined in `production/public/episode-giantwake/music/bgm.mp3`, credited in the description.
- No episode numbers appear in the video or in the description.
- Language: English. Category: Gaming.
- Review the synthetic-voice (altered or synthetic content) disclosure and the platform upload fields before publishing.

## Private evidence notes — not part of the description

- Source: `episodes/episode-giantwake/takes/take-006` (`replay.json`, `summary.json`).
  Script: `production/episode-giantwake/script.json` (45 lines; agent lines are verbatim `say`,
  `note` and pick lines from the replay).
- The `context` captions and `focus` callouts in `script.json` are editorial, checked against the replay (positions, health and events at that tick). The NOW line on each card is that hero's current order in viewer words.
- `summary.json`: Ada and Juno `claude-opus-5-5`, Bram and Otto `codex` (no variant recorded),
  so the copy names no Codex variant. Result: winner team 1, reason `core`, 1224 ticks (5:06), 62 rounds.
- Replay events: 3 `lantern_captured` (all Codex), 3 `tower_destroyed`, 10 `hero_killed`.
- Codex won all five real-agent takes (002 to 006); the copy makes no claim beyond this match.
- Render: `npm run giantwake:episode -- render production/episode-giantwake --music production/public/episode-giantwake/music/bgm.mp3`.
