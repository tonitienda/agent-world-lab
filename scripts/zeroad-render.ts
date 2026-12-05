// Renders a recorded 0 A.D. battle to video from its replay, with a camera that
// follows the fighting. The replay plays in the real game (software rendering
// under Xvfb in the cloud), slowed down so every game second gets enough frames,
// and the capture is sped back up: the output runs at game speed, so footage
// time = game time (plus `--from`).
//
//   node --import tsx scripts/zeroad-render.ts data/zeroad-sessions/<take> [--size 1920x1080] [--rate 0.12] [--from 0 --to 360]
//
// Needs Xvfb, ffmpeg and 0 A.D. 0.0.26 (the version that recorded the replay). ZEROAD_RUN_AS as in zeroad-session.ts.
// Writes <take>/video/camera.json and <take>/video/footage.mp4.
import {spawn, execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {installMod, defaultBin} from '../packages/zeroad/src/game.js';

const argv = process.argv.slice(2);
const option = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const dir = resolve(argv[0] ?? '');
const [width, height] = (option('--size') ?? '1920x1080').split('x').map(Number) as [number, number];
const rate = Number(option('--rate') ?? (width > 1300 ? 0.12 : 0.2));
const runAs = process.env.ZEROAD_RUN_AS || undefined;
if (!existsSync(join(dir, 'replay/commands.txt'))) throw new Error(`No replay in ${dir}`);

type Row = [id: number, owner: number, kind: string, x: number, z: number, hp: number, maxHp: number, fighting: number];
type Frame = {time: number; units: Row[]; temple: {x: number; z: number}; players: Record<string, {base?: {x: number; z: number}}>};
const frames: Frame[] = readFileSync(join(dir, 'timeline.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const first = frames[0]!, last = frames.at(-1)!;
const from = Number(option('--from') ?? 0) * 1000, to = Math.min(Number(option('--to') ?? 1e9) * 1000, last.time);

// The viewer looks from Ada's camp (player 1) towards Bram's: Ada at the bottom, Bram at the top.
const camp1 = first.players['1']?.base ?? {x: 384, z: 200}, camp2 = first.players['2']?.base ?? {x: 384, z: 560};
const heading = Math.atan2(camp2.x - camp1.x, camp2.z - camp1.z);

type Shot = {t: number; x: number; z: number; zoom: number};
const centroid = (rows: Row[]) => ({x: rows.reduce((a, r) => a + r[3], 0) / rows.length, z: rows.reduce((a, r) => a + r[4], 0) / rows.length});
function clusters(rows: Row[], gap: number): Row[][] {
  const out: Row[][] = [], seen = new Set<number>();
  for (const r of rows) {
    if (seen.has(r[0])) continue;
    const c = [r]; seen.add(r[0]);
    for (let i = 0; i < c.length; i++) for (const s of rows) if (!seen.has(s[0]) && Math.hypot(s[3] - c[i]![3], s[4] - c[i]![4]) < gap) { seen.add(s[0]); c.push(s); }
    out.push(c);
  }
  return out.sort((a, b) => b.length - a.length);
}
/** Where to look each game second: the biggest fight, else the space between the armies. */
const raw: Shot[] = frames.map(f => {
  const fighting = f.units.filter(u => u[7]);
  if (fighting.length >= 3) {
    const main = clusters(fighting, 35)[0]!;
    const c = centroid(main);
    const spread = Math.max(...main.map(u => Math.hypot(u[3] - c.x, u[4] - c.z)));
    return {t: f.time, ...c, zoom: Math.min(110, Math.max(55, spread * 1.3 + 40))};
  }
  const armies = [1, 2].map(p => f.units.filter(u => u[1] === p)).filter(a => a.length);
  const cs = armies.map(a => centroid(clusters(a, 40)[0]!));
  const c = cs.length ? {x: cs.reduce((a, p) => a + p.x, 0) / cs.length, z: cs.reduce((a, p) => a + p.z, 0) / cs.length} : f.temple;
  const apart = cs.length === 2 ? Math.hypot(cs[0]!.x - cs[1]!.x, cs[0]!.z - cs[1]!.z) : 100;
  return {t: f.time, ...c, zoom: Math.min(160, Math.max(85, apart * 0.5))};
});
// Smooth over about six seconds, and never pan faster than 25 m per game second.
const smooth: Shot[] = [];
for (let i = 0; i < raw.length; i++) {
  const w = raw.slice(Math.max(0, i - 3), i + 4);
  const target = {t: raw[i]!.t, x: w.reduce((a, s) => a + s.x, 0) / w.length, z: w.reduce((a, s) => a + s.z, 0) / w.length, zoom: w.reduce((a, s) => a + s.zoom, 0) / w.length};
  const prev = smooth.at(-1);
  if (prev) {
    const dt = (target.t - prev.t) / 1000, d = Math.hypot(target.x - prev.x, target.z - prev.z), max = 25 * dt;
    if (d > max) { target.x = prev.x + (target.x - prev.x) * max / d; target.z = prev.z + (target.z - prev.z) * max / d; }
  }
  smooth.push(target);
}
const keys = smooth.filter((_, i) => i % 2 === 0).map(s => ({t: s.t, x: Math.round(s.x), z: Math.round(s.z), zoom: Math.round(s.zoom),
  // A slow sway keeps the picture alive; closer shots look a little flatter.
  rotY: +(heading + 0.25 * Math.sin(s.t / 40_000 * Math.PI)).toFixed(3), rotX: +(0.52 + (s.zoom - 55) / 105 * 0.2).toFixed(3)}));

const video = join(dir, 'video');
mkdirSync(video, {recursive: true});
const raw30 = join(video, 'capture.mkv');
const log = join(video, 'render.log');
const retimeOnly = argv.includes('--retime-only');
var gameLog: () => string;
if (!retimeOnly) {
const camera = {simRate: rate, end: to, statusBars: true, focusFactor: 1, keys};
writeFileSync(join(video, 'camera.json'), JSON.stringify(camera));
installMod(runAs, join(video, 'camera.json'));

// The game runs as another user in the cloud: give it a readable copy of the replay.
const replayDir = runAs ? `/tmp/zeroad-render-${process.pid}` : join(dir, 'replay');
if (runAs) { cpSync(join(dir, 'replay'), replayDir, {recursive: true}); chmodSync(replayDir, 0o755); }
const display = 90 + (process.pid % 9);
const gameLogFile = `/tmp/zeroad-render-${process.pid}.log`;
const gameCmd = [defaultBin(), '-mod=public', '-mod=terrarium', '-quickstart', `-xres=${width}`, `-yres=${height}`, `-replay-visual=${join(replayDir, 'commands.txt')}`];
const shell = `xvfb-run -n ${display} -f /tmp/zeroad-xauth-${display} -s '-screen 0 ${width}x${height}x24' ${gameCmd.map(a => `'${a}'`).join(' ')} > ${gameLogFile} 2>&1`;
console.log(`rendering ${((to - from) / 1000).toFixed(0)} s of battle at sim rate ${rate} (${width}x${height}); expect ~${Math.round((to / 1000) / rate / 60)} min`);
const game = runAs ? spawn('su', [runAs, '-c', `cd ~ && ${shell}`], {stdio: 'ignore'}) : spawn('bash', ['-c', shell], {stdio: 'ignore'});
gameLog = () => existsSync(gameLogFile) ? readFileSync(gameLogFile, 'utf8') : '';
const started = Date.now();
while (!gameLog().includes('TERRARIUM start')) {
  if (Date.now() - started > 180_000 || game.exitCode !== null) throw new Error(`The replay did not start: ${gameLog().slice(-800)}`);
  await new Promise(r => setTimeout(r, 100));
}
// Capture the screen at 30 fps until the game exits (it quits itself at camera.end), stamping
// every frame with the wall clock so it can be matched to the game time the GUI logged.
const ffmpeg = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-use_wallclock_as_timestamps', '1', '-f', 'x11grab', '-draw_mouse', '0', '-framerate', '30',
  '-video_size', `${width}x${height}`, '-i', `:${display}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-bf', '0', '-copyts', raw30],
  {env: {...process.env, XAUTHORITY: `/tmp/zeroad-xauth-${display}`}, stdio: 'inherit'});
await new Promise(done => game.once('exit', done));
ffmpeg.kill('SIGINT');
await new Promise(done => ffmpeg.once('exit', done));
writeFileSync(log, gameLog());
const fps = gameLog().split('\n').filter(l => l.includes('fps=')).map(l => Number(/fps=(\d+)/.exec(l)?.[1]));
console.log(`game rendered at ${Math.min(...fps)}-${Math.max(...fps)} fps (${(fps.reduce((a, b) => a + b, 0) / fps.length).toFixed(1)} avg)`);
} else gameLog = () => readFileSync(log, 'utf8');

// Game time at each wall-clock moment, from the GUI's log.
const sync = gameLog().split('\n').map(l => /TERRARIUM sync (\d+) (\d+)/.exec(l)).filter(m => m).map(m => [Number(m![1]) / 1000, Number(m![2])] as [number, number]);
if (sync.length < 10) throw new Error('The game logged no timing; is the terrarium mod current?');
const gameTimeAt = (wall: number): number => {
  let lo = 0, hi = sync.length - 1;
  if (wall <= sync[0]![0]) return sync[0]![1];
  if (wall >= sync[hi]![0]) return sync[hi]![1];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (sync[mid]![0] <= wall) lo = mid; else hi = mid; }
  // Game time moves in 200 ms turns; the renderer interpolates within a turn, so do we.
  const [w0, t0] = sync[lo]!, [w1, t1] = sync[hi]!;
  return t0 + (t1 - t0) * (wall - w0) / Math.max(1e-6, w1 - w0);
};
const walls = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=pts_time', '-of', 'csv=p=0', raw30], {maxBuffer: 1 << 28})
  .toString().trim().split('\n').map(Number);
const times = walls.map(gameTimeAt);
// For each output frame (30 per game second), the last captured frame at or before that game time.
const picks: number[] = [];
let j = 0;
for (let t = from; t <= to; t += 1000 / 30) {
  while (j + 1 < times.length && times[j + 1]! <= t) j++;
  picks.push(j);
}
console.log(`${walls.length} captured frames -> ${picks.length} frames at game speed (${new Set(picks).size} distinct)`);
// Stream the capture through: decode, keep the picked frames (repeating some), encode at 30 fps.
const frameBytes = width * height * 3;
const decode = spawn('ffmpeg', ['-loglevel', 'error', '-i', raw30, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], {stdio: ['ignore', 'pipe', 'inherit']});
const encode = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-r', '30', '-i', '-',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', join(video, 'footage.mp4')], {stdio: ['pipe', 'inherit', 'inherit']});
// One frame buffer filled chunk by chunk (concatenating chunks would copy megabytes per chunk).
let index = -1, pick = 0, filled = 0;
let frame = Buffer.allocUnsafe(frameBytes);
const write = (data: Buffer) => new Promise<void>(done => encode.stdin!.write(data) ? done() : encode.stdin!.once('drain', done));
outer: for await (const chunk of decode.stdout!) {
  let offset = 0;
  const data = chunk as Buffer;
  while (offset < data.length) {
    const n = Math.min(frameBytes - filled, data.length - offset);
    data.copy(frame, filled, offset, offset + n);
    filled += n; offset += n;
    if (filled < frameBytes) continue;
    index++; filled = 0;
    let used = false;
    while (pick < picks.length && picks[pick] === index) { await write(frame); used = true; pick++; }
    if (used) frame = Buffer.allocUnsafe(frameBytes);
    if (pick >= picks.length) { decode.kill(); break outer; }
  }
}
encode.stdin!.end();
await new Promise(done => encode.once('exit', done));
writeFileSync(join(video, 'footage.json'), JSON.stringify({from, to, fps: 30, size: [width, height], note: 'footage time t s shows game time from + t s'}));
console.log(`footage: ${join(video, 'footage.mp4')}`);
