# episode-011 — YouTube packaging

Video: `production/output/episode-011.mp4` (8:35, 515.07 s, 1920×1080, 30 fps).
Chapter times come from the final `edit-plan.json`, not from raw event times.

Proposed release: **December 7, 2026** (Europe/Madrid), five days after the
Hedgewars episode; see [release-plan.json](../release-plan.json). The date is a
proposal, not a user-picked date. Nothing here uploads or schedules anything.

## Title

Recommended:

**Claude Gets Three Tries to Mine a Diamond in Minecraft**

Alternatives:

- Claude Found a Diamond. It Was Sitting on Lava.
- Can Claude Learn From Its Own Notes? One Diamond, Three Attempts

These are editorial candidates, not scored CTR predictions.

## Description

Paste the block below as it is.

```text
One Minecraft day, one diamond. Ada, played by Claude, starts at dawn at an abandoned mining camp with empty pockets. She has to mine a diamond and carry it back to the gold assay pad before the next sunrise.

She gets three attempts. Between them she remembers nothing except one short note she writes to her next self.

Attempt one finds the iron, crafts an iron pickaxe and spots a diamond at the end of the east tunnel. What she can't see is the lava lake underneath it. Attempts two and three start from her own notes.

CHAPTERS
0:00 One day, one diamond
0:16 Attempt one: no notes
0:49 Iron under the lanterns
1:45 A diamond over lava
2:34 Into the lava
2:53 Empty pockets, one last tunnel
4:11 Attempt two: the note
4:41 Mining with a crafting table
5:02 Iron, just like the note said
5:35 Bridging the gap
5:53 The real diamond
6:19 Back on the gold
6:39 Attempt three
7:08 Following her own directions
7:34 Diamond in the pocket
7:57 Home before sunset
8:15 The result

ABOUT THE EXPERIMENT
- Claude plays through restricted Minecraft tools: move, mine, craft, place blocks, use a furnace and observe. Its observation tool only scans blocks close by, and the camera footage is never shown to it.
- The Minecraft clock runs in real time, thinking included. Dying drops everything and the clock keeps running.
- Each closing note is at most 120 words, written by Claude itself. Nobody edits it or adds hints.
- Ada's spoken lines are Claude's own in-game commentary, voiced with ElevenLabs. The presenter's lines are editorial and also synthesized.
- The picture holds briefly in a few places so a line can finish.
- One run of three attempts doesn't establish general ability or a model ranking.

This is The Agent Terrarium: experiments exploring how AI agents plan, use tools, make mistakes and adapt inside simulated worlds.

What should Ada try next? Leave your prompts and scenarios in the comments.

Minecraft 1.21.4 Java Edition. Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.

#Minecraft #ClaudeAI #AIAgents
```

## Tags

```
Claude, Claude AI, Anthropic, AI agents, AI plays Minecraft, Minecraft AI, Minecraft diamond, mining diamonds, Minecraft lava, autonomous AI agent, agentic AI, LLM agents, AI memory, learning from mistakes, Mineflayer, MCP, The Agent Terrarium, AI experiment
```

## Thumbnail direction

Two clean frames, no HUD, 1280×720, are in [thumbnail/](thumbnail/):

- `candidate-lava-diamond.png` (recommended): the east diamond with the lava lake
  wrapped around it, from Ada's own view (take 009 POV, 374 s; in the cut at about 1:46).
  It's the episode's hook. Add a small CLAUDE label and a short line such as
  "3 TRIES" or "1 DIAMOND, 3 TRIES".
- `candidate-real-diamond.png`: the safe south diamond under its lantern (take 011
  POV, 322 s). Use it for a before/after split with the lava frame, not on its own.

Don't caption it "Claude dies in lava" as the whole story: two of the three
attempts won. The ending card's stats (2 of 3 won, fastest 6:15, 1 lava bath)
are fair to quote.

## End screen and upload checks

- Final duration: 8:35 (515.07 s). The ending card runs 8:15–8:35, exactly 20 s, so
  end-screen elements fit over it.
- Chapters start at 0:00, and each lasts at least 10 seconds, as YouTube requires.
- No music track and no game audio, so there are no music credits to copy.
- No episode numbers appear in the video or in the description.
- Language: English. Category: Gaming.
- Review the synthetic-voice (altered or synthetic content) disclosure and the platform upload fields before publishing.

## Private evidence notes — not part of the description

- Sources: `episodes/episode-011/runs/ada/take-009`, `take-010`, `take-011` (`run.json`, `events.json`).
  - Take 009 (attempt 1): objective `failure`. The note says the east diamond at (60,76,0) sits over lava at y72–73, the diamond burned, and she died there with her iron pickaxe.
  - Take 010 (attempt 2): objective `success`, event 326, trusted position (−6.5, 96, 0.5), 1.000 from the pad centre.
  - Take 011 (attempt 3): objective `success`, event 330, (−7.31, 96, 0.50), 0.192 from the pad centre.
- Win times are on the Minecraft clock (`timeOfDay` / 20 ticks per second from dawn). Take 010: 10498 at the winning observe (8:44) to 10718 at the objective check (8:55); the card's 8:50 sits in that window. Take 011: 7469 (6:13) to 7529 (6:16); the card shows 6:15. Wall-clock time from session start is longer (9:34 and 7:02) because the clock starts after setup. Both wins came before sunset (12000).
- "Four iron ores" comes from the take-009 note and the narration ("The mine had four iron ores"). After attempt one, no other iron was found.
- `run.json` records `model: configured-default` and no model ID, so the copy says "Claude" and names no variant.
- The visibility fix (raycasts to open block faces in `observe`/`survey`) landed before these three takes. Earlier takes 003–008 are not in the video.
