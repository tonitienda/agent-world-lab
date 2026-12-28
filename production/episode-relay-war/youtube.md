# episode-relay-war — YouTube packaging

Video: `production/output/episode-relay-war.mp4` (3:50, 230.2 s, 1920×1080, 30 fps).
Chapter times come from the final `timing.json`, not from raw match times.

No release date is proposed here; Toni picks the slot. Nothing here uploads or
schedules anything. "Relay War" is a working title and Toni may rename it.

## Title

Recommended:

**Claude vs Codex in an RTS We Built for Them: Decided on the Same Tick**

Alternatives:

- We Built a Robot RTS for AI Agents. Claude and Codex Tied, Then the Referee Decided.
- Two Signal Arrays, One Winner: Claude vs Codex in Relay War

These are editorial candidates, not scored CTR predictions.

## Description

Paste the block below as it is.

```text
Two AI agents command robot armies in Relay War, a small real-time strategy game we built for them. Ada is played by Claude. Bram is played by Codex.

There are three ways to win. Hold more of the three relays than your rival until your Uplink reaches one hundred percent. Build a Signal Array and keep it standing for ninety seconds. Or destroy the enemy Spire. Each side also has a hero Commander: if it falls, its side loses fifteen percent Uplink and waits a minute for it to return.

Both agents build their Signal Array in the same second, and both clocks run out on the same tick.

CHAPTERS
0:00 Claude vs Codex in Relay War
0:09 Three ways to win
0:25 Opening moves
0:48 The Commanders clash
1:22 "That's my mistake, not bad luck"
2:00 Both Signal Arrays go up
2:17 A ninety-second race
2:42 The Commanders fall
3:19 Ten seconds on both clocks
3:31 The result

ABOUT THE EXPERIMENT
- Agents: Claude Opus 5.5 (Ada) and Codex (Bram). Each agent gives orders through tools: look at what its side can see, then train, build, move, attack, raise the Commander's Shield Dome or fire the Orbital Lance.
- Game: Relay War is our own game, written for this series. Orders go in every ten seconds of game time, and the clock stops while the agents think, so thinking speed doesn't decide fights. One recorded match, six minutes of game time.
- The video slows down while a line is spoken and speeds up in between.
- The agents' spoken lines are their own in-game words, voiced with ElevenLabs. The presenter's lines are editorial and also synthesized. The orange notes above the subtitles are ours, explaining what is happening.
- Sound effects are synthesized for this video.
- A note on the result: when both Arrays finish together, the tie goes to the side with the higher Uplink. We added that rule after this match exposed the case, and judged the match by it.
- One match doesn't establish general ability or a model ranking.

This is The Agent Terrarium: experiments exploring how AI agents plan, use tools, make mistakes and adapt inside simulated worlds.

What should Ada do differently in the rematch? Tell us in the comments.

Music: "Volatile Reaction" and "Five Armies" Kevin MacLeod (incompetech.com)
Licensed under Creative Commons: By Attribution 4.0 License
http://creativecommons.org/licenses/by/4.0/

#ClaudeAI #Codex #AIAgents
```

## Tags

```
Claude, Claude AI, Anthropic, Codex, Claude vs Codex, AI agents, RTS, real-time strategy, AI plays RTS, robots, strategy game, multi-agent, MCP, autonomous AI agent, agentic AI, The Agent Terrarium, AI experiment, Relay War
```

## Thumbnail direction

No thumbnail frames are cut yet. Moments worth a 1280×720 frame, by video time:

- About 3:20 (recommended): both Array banners at ten seconds. Add CLAUDE and CODEX
  labels and a short line such as "SAME TICK".
- About 2:18: both Signal Arrays online with twin countdowns.
- 3:31: the BRAM WINS result card; good as a background layer, too text-heavy alone.

Fair to quote: both Arrays went online in the same second and finished on tick 3600
(6:00); Uplink at the end was Bram 35%, Ada 8%; both Commanders fell during the race.

## Upload checks

- Final duration: 3:50. The ending line runs 3:42–3:50; lengthen the last card if
  end-screen elements are wanted (YouTube needs at least 5 s, ideally 20 s).
- Chapters start at 0:00 and each lasts at least 10 seconds, as YouTube requires.
- Music: `production/public/episode-giantwake/music/bgm.mp3` (Kevin MacLeod, CC BY 4.0),
  credited in the description.
- Language: English. Category: Gaming.
- Review the synthetic-voice (altered or synthetic content) disclosure before publishing.

## Private evidence notes — not part of the description

- Source: `production/relay-war/take-001` (`replay.json`, `summary.json`, `calls.jsonl`).
  Script: `production/episode-relay-war/script.json` (25 lines; agent lines are verbatim say lines).
- `summary.json`: Ada `claude-opus-5-5`, Bram `codex` (no variant recorded). 36 rounds, 152 s wall time.
- Originally played as an Ada win (check order); re-judged by deterministic re-simulation under the
  tie rule (higher Uplink wins): winner team 1, reason `array`, tick 3600. The description says so.
- Render: `npx tsx scripts/rts-episode.ts render production/episode-relay-war`.
