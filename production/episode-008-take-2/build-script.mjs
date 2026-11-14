// Write the take's narration manifest, speaker files and recording sheet from one table.
// Agent lines are verbatim `intention` text from game-2/session/calls.json (tick = the call's tickStart).
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
const dir = import.meta.dirname;
const calls = 'game-2/session/calls.json';
const rows = [
  {card: 'opening', voice: 'presenter', text: 'Claude against three Hunter bots. Eleven tiles across. Last one standing wins.', source: 'Presenter script'},
  {game: 2, tick: 2, speaker: 'claude', role: 'decision', text: 'Bomb for the crates right and below.', source: `${calls} · call 1, tick 2`},
  {game: 2, tick: 64, voice: 'presenter', role: 'outcome', text: "Hunter One is caught by its own bomb. Three players left.", source: 'Presenter script · replay tick 64 (eliminated by its own bomb)'},
  {game: 2, tick: 109, speaker: 'claude', role: 'decision', text: 'Centre of the board: most exits, last to fall.', source: `${calls} · call 59, tick 109`},
  {game: 2, tick: 125, speaker: 'claude', role: 'decision', text: 'Hitching my bomb to their fuse, full row and column.', source: `${calls} · call 63, tick 125`},
  {game: 2, tick: 164, speaker: 'claude', role: 'decision', text: "They're busy on the west side. Fine by me.", source: `${calls} · call 75, tick 164`},
  {game: 2, tick: 192, speaker: 'claude', role: 'decision', text: 'Moving inward ahead of the collapse.', source: `${calls} · call 77, tick 192`},
  {game: 2, tick: 218, speaker: 'claude', role: 'decision', text: 'Hunter 3 is in a dead end. Going to cork it.', source: `${calls} · call 89, tick 218`},
  {game: 2, tick: 234, speaker: 'claude', role: 'decision', text: "My fuse ends now. Let's see if the door held.", source: `${calls} · call 102, tick 234`},
  {game: 2, tick: 243, speaker: 'claude', role: 'decision', text: 'Toward the centre; whoever holds it last wins.', source: `${calls} · call 106, tick 243`},
  {game: 2, tick: 250, speaker: 'claude', role: 'decision', text: 'Second door shut: row 7 now has no way out.', source: `${calls} · call 113, tick 250`},
  {card: 'ending', voice: 'presenter', text: 'Hunter Two is caught between two blasts, one of them its own. Claude is the last one standing. Thanks for watching The Agent Terrarium.', source: 'Presenter script · replay tick 254 (eliminated by Claude and itself)'},
];
const manifest = rows.map((r, i) => ({...r, voice: r.voice ?? 'agent', line: i + 1, audio: `${i + 1}_Chapter_1.wav`}));
const who = m => m.voice === 'presenter' ? 'presenter' : m.speaker;
writeFileSync(join(dir, 'narration-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(join(dir, 'narration.txt'), manifest.map(m => m.text).join('\n') + '\n');
writeFileSync(join(dir, 'audio-files.txt'), manifest.map(m => m.audio).join('\n') + '\n');
for (const s of ['claude', 'presenter']) {
  const mine = manifest.filter(m => who(m) === s);
  writeFileSync(join(dir, `narration-${s}.txt`), mine.map(m => `${m.line}. ${m.text}`).join('\n') + '\n');
  writeFileSync(join(dir, `audio-files-${s}.txt`), mine.map(m => m.audio).join('\n') + '\n');
}
const voice = {claude: 'Elsa', presenter: 'Bella'};
const count = s => manifest.filter(m => who(m) === s).length;
writeFileSync(join(dir, 'recording-sheet.md'), `# Episode 008 take 2 recording sheet

Source: data/detonarium-sessions/2026-11-04T08-01-19-704Z, game 2 (seed 2). Claude Opus 5.5 vs three Hunter bots.
AGENT lines are Claude's own recorded \`intention\` text, verbatim. PRESENTER lines are editor-written.
Counts: AGENT ${count('claude')} · PRESENTER ${count('presenter')} · total ${manifest.length}.

| Line | Speaker | ElevenLabs voice | WAV | Text | Source |
| --- | --- | --- | --- | --- | --- |
${manifest.map(m => `| ${m.line} | ${who(m) === 'presenter' ? 'PRESENTER' : 'AGENT (Claude)'} | ${voice[who(m)]} | ${m.audio} | ${m.text} | ${m.source} |`).join('\n')}
`);
console.log(`${manifest.length} lines`);
