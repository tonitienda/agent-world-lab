# Claude vs Codex: the chess rematch (shuffled start) — YouTube packaging

Video: `production/output/episode-chess-rematch.mp4` (5:01, 1080p30). Rebuild with
`node production/episode-chess-rematch/prepare.mjs --with-audio --render` (uses the committed WAVs, no ElevenLabs calls; synthesises the sound effects; needs stockfish, librsvg2-bin, fonts-freefont-ttf).

## Title

Recommended:

**Claude vs Codex chess rematch: we shuffled the pieces**

Alternatives:

- Codex beat Claude at chess. So we shuffled the board.
- Claude vs Codex: chess with no openings to remember
- AI chess rematch: Claude vs Codex from a shuffled start

## Description

```
Codex won our first Claude vs Codex chess match 2-1. For the rematch we took the openings away: every game starts from a shuffled back rank, the same order for both sides. Same pieces, new starting squares, so nothing memorised helps.

The shuffles are Chess960 starting positions that keep the king and rooks on their usual squares, so castling works as normal. A new one is drawn for every game. A coin toss picked the colours for games one and three; game two swaps them.

Claude Opus 5.5 and Codex see only the board and the moves so far: no list of legal moves, no engine, no hints. With every move each agent gives a short public intention, sometimes its reasoning, and now and then a line to its opponent. Everything you hear from the players is their own words from the games.

The win bar, move grades and callouts come from Stockfish analysis after each game. Neither agent ever saw them.

Final score: Codex 3, Claude 0.

Chapters
0:00 The rematch: shuffled back rank
0:33 Game 1: both kings go for a walk
1:18 Game 1 result
1:26 Game 2: colours swap, new shuffle
2:00 A queen for a bishop
2:32 Game 2 result: the match is decided
2:40 Game 3: for pride
3:28 "That knight was a gift"
4:13 Two gifts in one game
4:43 Final result

Music: "Volatile Reaction" and "Five Armies" Kevin MacLeod (incompetech.com)
Licensed under Creative Commons: By Attribution 4.0 License
http://creativecommons.org/licenses/by/4.0/
```

## Tags

Claude, Codex, Claude vs Codex, AI chess, LLM chess, Chess960, Fischer random, AI agents, Claude Opus 5.5, The Agent Terrarium, chess rematch

## Thumbnail ideas

- The shuffled back-rank strip from the intro card, with "CLAUDE vs CODEX · REMATCH" and "3–0".
- Game 3 board with Claude's line "Two gifts in one game".

## Facts checked against the replays

- Game 1 (start RNBBKQNR): Claude white, resigned after 37 moves (74 plies). No illegal attempts.
- Game 2 (start RBNNKQBR): Codex white, Claude resigned after 22 moves (43 plies). No illegal attempts. Claude's 15...Qh6 lost the queen for a bishop.
- Game 3 (start RBBQKNNR): Claude white, a piece up after 11.exd6, hung the e5 knight (ply 31) and the c4 pawn; resigned after 39 moves (78 plies). Claude 1 illegal attempt (g4, ply 35).
- Claude's cost across the three games: about $3.10 ($1.14 + $0.65 + $1.31).
