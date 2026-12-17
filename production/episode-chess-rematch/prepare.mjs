// Claude vs Codex rematch (shuffled starts), three games: build the episode from the saved games. Never replays a game.
// node production/episode-chess-duel/prepare.mjs                      silent board videos + voice script (timings estimated)
// node production/episode-chess-duel/prepare.mjs --generate-audio --render   ElevenLabs voices, retimed videos, final MP4
// node production/episode-chess-duel/prepare.mjs --with-audio --render       reuse the committed WAVs (no ElevenLabs calls)
// Game data lives in production/chess-rematch/game-00N/ (replay.json, analysis.json); videos go to data/chess-rematch-episode/.
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const episode = 'episode-chess-rematch';
const production = `production/${episode}`;
const takes = ['game-001', 'game-002', 'game-003'].filter(t => existsSync(resolve(root, 'production/chess-rematch', t, 'replay.json')));
const generateAudio = process.argv.includes('--generate-audio');
const render = process.argv.includes('--render');
// Tight cut: voice reasoning only at real turning points; lines to the opponent always land.
// Codex won games 1 and 2, so game 3 is no decider.
const NEXT = ['Next: colours swap, new shuffle', 'Next: game three, for pride'];
const PACING = {allRationales: false, quietInfo: true, maxRationaleWords: 32, captionVoicedOnly: true, quietSlide: 0.25, quietHold: 0.15};

const run = (args, env = {}) => execFileSync(process.execPath, args, {cwd: root, env: {...process.env, ...env}, stdio: 'inherit'});
const videoDirs = takes.map((_, i) => `data/chess-rematch-episode/game-${i + 1}`);

function recordGames(withVoice) {
  takes.forEach((take, i) => {
    const dir = resolve(root, videoDirs[i]);
    mkdirSync(dir, {recursive: true});
    copyFileSync(resolve(root, 'production/chess-rematch', take, 'analysis.json'), resolve(dir, 'analysis.json'));
    const replay = JSON.parse(readFileSync(resolve(root, 'production/chess-rematch', take, 'replay.json'), 'utf8'));
    const short = p => p.label.replace(/ Opus.*$/, '');
    const last = i === takes.length - 1;
    run(['--import', 'tsx', 'packages/chess/examples/record.ts', dir, resolve(root, 'production/chess-rematch', take, 'replay.json')], {
      CHESS_TITLE: `Rematch · Game ${i + 1} · ${short(replay.players.white)} vs ${short(replay.players.black)}`,
      CHESS_PACING: JSON.stringify(last ? PACING : {...PACING, end: 0}),
      ...(last ? {} : {CHESS_NEXT: NEXT[i]}),
      ...(withVoice ? {CHESS_VOICE: production, CHESS_VOICE_GAME: String(i + 1)} : {CHESS_VOICE: ''}),
    });
  });
  run(['--import', 'tsx', 'scripts/chess-duel-episode.ts', production, ...videoDirs]);
  // Move knocks, check bells, result stings: a stem timed from each game's move events.
  run(['--import', 'tsx', 'scripts/chess-sfx.ts', production, ...videoDirs]);
}

const voiced = process.argv.includes('--with-audio');
if (!voiced) recordGames(false);
if (voiced) recordGames(true);
else if (generateAudio) {
  run(['scripts/elevenlabs-narration.mjs', episode]);
  // Second pass: every card and cue stretches to its real recording, then the script is retimed.
  recordGames(true);
}
if (render) {
  run(['production/tools/episode.mjs'], {EPISODE_ID: episode});
  const plan = JSON.parse(readFileSync(resolve(root, production, 'edit-plan.json'), 'utf8'));
  const [segment] = plan.segments;
  mkdirSync(resolve(root, 'production/output'), {recursive: true});
  const output = resolve(root, `production/output/${episode}.mp4`);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', resolve(root, `production/public/${episode}/video/board.mp4`),
    '-i', resolve(root, `production/public/${episode}/generated/soundtrack.wav`),
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
    '-t', String(segment.duration), '-movflags', '+faststart', output], {stdio: 'inherit'});
  run(['production/tools/check-render.mjs'], {EPISODE_ID: episode});
  console.log(output);
}
