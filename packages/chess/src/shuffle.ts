/**
 * Shuffled starts for rematches: Chess960 back ranks that keep the king on e1 and the rooks on a1 and h1.
 * In those 18 positions Chess960 castling lands exactly where standard castling does, so ordinary
 * chess.js rules, SAN, FEN castling rights and UCI engines all stay valid. Both sides get the same
 * (mirrored) order. The standard start is one of the 18 and is never drawn.
 */
const LIGHT = [1, 3, 5]; // b, d, f (a1 is dark)
const DARK = [2, 6]; // c, g

/** Every eligible back rank from white's side, a-file first, e.g. "RQNBKNBR". */
export function shuffledBackRanks(): string[] {
  const ranks: string[] = [];
  for (const light of LIGHT)
    for (const dark of DARK) {
      const free = [1, 2, 3, 5, 6].filter((f) => f !== light && f !== dark);
      for (const queen of free) {
        const rank = ["R", "", "", "", "K", "", "", "R"];
        rank[light] = rank[dark] = "B";
        rank[queen] = "Q";
        for (const f of free) if (f !== queen) rank[f] = "N";
        const text = rank.join("");
        if (text !== "RNBQKBNR") ranks.push(text);
      }
    }
  return ranks;
}

export function shuffledStartFen(backRank: string): string {
  if (!shuffledBackRanks().includes(backRank)) throw Error(`${backRank} is not an eligible shuffled back rank`);
  return `${backRank.toLowerCase()}/pppppppp/8/8/8/8/PPPPPPPP/${backRank} w KQkq - 0 1`;
}

/** Draws one shuffled back rank (`random` in [0, 1)). */
export function drawShuffledStart(random: () => number = Math.random): { backRank: string; fen: string } {
  const ranks = shuffledBackRanks();
  const backRank = ranks[Math.floor(random() * ranks.length)];
  return { backRank, fen: shuffledStartFen(backRank) };
}

/** "rook, queen, knight, bishop, king, knight, bishop, rook" for prompts and captions. */
export function describeBackRank(backRank: string): string {
  const names: Record<string, string> = { R: "rook", N: "knight", B: "bishop", Q: "queen", K: "king" };
  return [...backRank].map((p, i) => `${names[p]} on ${"abcdefgh"[i]}1`).join(", ");
}
