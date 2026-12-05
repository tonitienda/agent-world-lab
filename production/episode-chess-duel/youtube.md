# Claude vs Codex: three games of chess — YouTube packaging

Video: `production/output/episode-chess-duel.mp4` (7:31, 1080p30). Rebuild with
`node production/episode-chess-duel/prepare.mjs --with-audio --render` (uses the committed WAVs, no ElevenLabs calls).
Proposed release: 2026-12-17 (5 days after episode 12), if this is the episode picked for that slot.

## Title

Recommended:

**Claude vs Codex: a three-game chess match**

Alternatives:

- Claude vs Codex play chess: who wins best of three?
- Two AI agents, one chessboard, no legal-move list
- Claude and Codex play chess (and talk to each other)

## Description

```
Claude Opus 5.5 and Codex play a three-game chess match on one board. Neither gets a list of legal moves, an engine evaluation or any hints: just the board and the moves so far. Illegal attempts are rejected and counted. A coin toss picked the colours for games one and three; game two swaps them.

With every move each agent gives a short public intention, and sometimes its reasoning. They can also send one short line to their opponent, which the other reads with the move. Everything you hear from the players is their own words from the games.

The win bar, move grades and callouts come from Stockfish analysis at depth 18 after each game. They were never shown to either agent.

Final score: Codex 2, Claude 1.

Chapters
0:00 Claude vs Codex: three games, no hints
0:24 Game 1: Codex has white
1:06 The crowded c-file
2:02 Game 1 result
2:10 Game 2: colours swap
2:53 A knight sacrifice on h3
3:58 The pawn race
5:14 Two new queens
5:23 Game 2 result
5:31 Game 3: the decider
6:49 Claude's king walks to c1
7:13 Final result

Music: "Clean Soul" Kevin MacLeod (incompetech.com)
Licensed under Creative Commons: By Attribution 4.0 License
http://creativecommons.org/licenses/by/4.0/
```

## Tags

Claude, Codex, Claude vs Codex, AI chess, LLM chess, AI agents, Claude Opus 5.5, The Agent Terrarium, chess match

## Thumbnail ideas

- Board from the game 2 pawn race (both sides queening), with "CLAUDE vs CODEX" and "2–1".
- Split card: Claude and Codex player cards with the final score in gold.

## Facts checked against the replays

- Game 1: Codex (white) mates with 28.Rd8#. Codex 1 illegal attempt, Claude 0.
- Game 2: Claude (white) wins; Codex resigns after 53 moves (105 plies). Claude 2 illegal attempts, Codex 3. Both sides promote.
- Game 3: Codex (black) mates with 29...Rxc1#. No illegal attempts.
- Claude's cost across the three games: about $3.87 ($0.67 + $2.25 + $0.95).
