// First cut of a 0 A.D. battle: the rendered footage (scripts/zeroad-render.ts) with the
// commanders' own lines as captions, a live scoreboard (troops, generals, temple, clock),
// game reports when the temple changes hands or a general falls, and title, rules and
// result cards. No voices yet: this is the review cut that decides which lines go to ElevenLabs.
//
//   node --import tsx scripts/zeroad-video.ts production/zeroad-battle/<take> [--music path.mp3] [--target 240] [--final episode-zeroad-battle]
//
// Writes <take>/video/beats.json (the edit decision list, every caption with its source event)
// and <take>/video/first-cut.mp4.
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {characterLook, portraitSvg} from './freeciv-portraits.js';

const {chromium} = createRequire(import.meta.url)('playwright') as {chromium: {launch(): Promise<any>}};
const argv = process.argv.slice(2);
const option = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const dir = resolve(argv[0] ?? '');
const video = join(dir, 'video');
const music = option('--music') ?? resolve('production/public/episode-003/music/clean-soul.mp3');
const target = Number(option('--target') ?? 240);
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const jsonl = (f: string) => read(f).trim().split('\n').map(l => JSON.parse(l));

type Row = [id: number, owner: number, kind: string, x: number, z: number, hp: number, maxHp: number, fighting: number];
type Frame = {time: number; winner: number | null; reason: string | null; units: Row[]; temple: {owner: number; capture: number[]; max: number}};
type Event = {round: number; time: number; leader: string; seat: number; tool: string; args: any; narration?: string; reaction?: string; diary?: string; message?: string; result: any};
const frames: Frame[] = jsonl('timeline.jsonl');
const events: Event[] = jsonl('events.jsonl');
const {scenario} = JSON.parse(read('scenario.json')) as {scenario: {roundSeconds: number; timeLimit: number; seats: {leader: string; nation: string; general: string; family: string; character: string; color: {r: number; g: number; b: number}; army: {count: number; label: string}[]}[]}};
const result = JSON.parse(read('result.json')) as {winner: string; reason: string; time: number; survivors: Record<string, number>; temple: string};
const MODEL_NAMES: Record<string, string> = {'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5'};
const models = existsSync(join(dir, 'models.json')) ? Object.fromEntries(Object.entries(JSON.parse(read('models.json')) as Record<string, string>).map(([k, v]) => [k, MODEL_NAMES[v] ?? v])) : {};
const footage = existsSync(join(video, 'footage.json')) ? JSON.parse(readFileSync(join(video, 'footage.json'), 'utf8')) as {from: number; to: number} : {from: 0, to: 1e9};
const seats = scenario.seats;
const ACCENTS = ['#d97757', '#10a37f'];
const color = (leader?: string) => ACCENTS[seats.findIndex(s => s.leader === leader)] ?? '#f0c75e';
const modelOf = (leader: string) => models[leader] ?? (seats.find(s => s.leader === leader)?.family === 'codex' ? 'Codex' : 'Claude');
const words = (t: string) => t.split(/\s+/).length;
const hold = (t: string) => Math.min(7, Math.max(2.6, 1.0 + words(t) * 0.3));
const ROUND = scenario.roundSeconds * 1000;

// ---- beats ------------------------------------------------------------------
type Beat = {kind: 'title' | 'rules' | 'orders' | 'reaction' | 'diary' | 'message' | 'report' | 'result'; speaker?: string; label?: string; text: string;
  seconds: number; rank: number; game: [number, number]; source?: string; order?: number; at?: number};
const beats: Beat[] = [];
// The footage under a line: the round its orders play out in; reactions look back at the round just played.
const windowOf = (e: Event, kind: Beat['kind']): [number, number] => {
  const start = Math.max(footage.from, (e.round - 1) * ROUND + 200);
  return kind === 'reaction' || kind === 'diary' ? [Math.max(footage.from, start - ROUND / 2), start + ROUND / 2] : [start, start + ROUND];
};
for (const [n, e] of events.entries()) {
  const src = `events.jsonl#${n + 1}`;
  if (e.narration && (e.tool === 'give_orders' || e.tool === 'train' || e.tool === 'split_squad'))
    beats.push({kind: 'orders', speaker: e.leader, label: e.tool === 'train' ? 'trains troops' : 'orders', text: e.narration, seconds: hold(e.narration), rank: e.tool === 'give_orders' ? 1 : 3, game: windowOf(e, 'orders'), source: src});
  if (e.message) beats.push({kind: 'message', speaker: e.leader, label: `to ${seats.find(s => s.leader !== e.leader)!.leader}`, text: e.message, seconds: hold(e.message), rank: 0.5, game: windowOf(e, 'orders'), source: src});
  if (e.reaction) beats.push({kind: 'reaction', speaker: e.leader, label: 'after the round', text: e.reaction, seconds: hold(e.reaction), rank: 2, game: windowOf(e, 'reaction'), source: src});
  if (e.diary) beats.push({kind: 'diary', speaker: e.leader, label: 'diary · only you can hear this', text: e.diary, seconds: hold(e.diary), rank: 1.5, game: windowOf(e, 'diary'), source: src});
}
// Game reports from the trusted timeline: the temple changing hands and a general falling.
for (let i = 1; i < frames.length; i++) {
  const a = frames[i - 1]!, b = frames[i]!;
  if (a.temple.owner !== b.temple.owner) {
    const text = b.temple.owner ? `${seats[b.temple.owner - 1]!.leader} takes the temple.` : 'The temple falls back to neutral.';
    beats.push({kind: 'report', text, seconds: 3, rank: 0, at: b.time, game: [Math.max(footage.from, b.time - 4000), b.time + 2000], source: `timeline t=${b.time}`});
  }
  for (const [p, seat] of seats.entries()) {
    const had = a.units.some(u => u[1] === p + 1 && u[2] === 'general'), has = b.units.some(u => u[1] === p + 1 && u[2] === 'general');
    if (had && !has) beats.push({kind: 'report', text: `${seat.general} has fallen. ${seats[1 - p]!.leader} wins the battle.`, seconds: 4.5, rank: 0, at: b.time + 1, game: [Math.max(footage.from, b.time - 6000), b.time + 1500], source: `timeline t=${b.time}`});
  }
}
beats.forEach((b, i) => b.order = i);
// Pick per round: each commander's best line (a message, then orders, then a diary, then a reaction),
// then add more diaries and messages while there is time, then trim the longest rounds if over.
const fixed = 6 + 7 + 8; // title, rules, result
const roundOf = (b: Beat) => Math.floor(b.game[0] / ROUND);
const chosen = new Set(beats.filter(b => b.kind === 'report'));
const PREF: Record<string, number> = {message: 0, diary: 1, orders: 2, reaction: 3};
const byRound = new Map<string, Beat[]>();
for (const b of beats) if (b.speaker) {
  const key = `${roundOf(b)}:${b.speaker}`;
  byRound.set(key, [...(byRound.get(key) ?? []), b]);
}
for (const list of byRound.values()) chosen.add(list.sort((a, b) => PREF[a.kind]! - PREF[b.kind]! || a.rank - b.rank)[0]!);
const total = () => [...chosen].reduce((a, b) => a + b.seconds, 0) + fixed;
const airtime = (leader: string) => [...chosen].filter(b => b.speaker === leader).reduce((a, b) => a + b.seconds, 0);
for (const extra of beats.filter(b => (b.kind === 'diary' || b.kind === 'message') && !chosen.has(b)).sort((a, b) => a.seconds - b.seconds)) {
  if (total() + extra.seconds > target) continue;
  const lines = [...chosen].filter(b => roundOf(b) === roundOf(extra)).length;
  if (lines < 3) chosen.add(extra);
}
while (total() > target) {
  const [ada, bram] = seats.map(s => airtime(s.leader));
  const heavier = ada! > bram! * 1.1 ? seats[0]!.leader : bram! > ada! * 1.1 ? seats[1]!.leader : undefined;
  const count = (b: Beat) => [...chosen].filter(c => roundOf(c) === roundOf(b)).length;
  const candidates = [...chosen].filter(b => b.kind !== 'report' && (!heavier || b.speaker === heavier))
    .sort((a, b) => count(b) - count(a) || PREF[b.kind]! - PREF[a.kind]! || b.seconds - a.seconds);
  if (!candidates.length) break;
  chosen.delete(candidates[0]!);
}
const edit: Beat[] = [
  {kind: 'title', text: `${seats[0]!.leader} vs ${seats[1]!.leader}`, seconds: 6, rank: 0, game: [footage.from, footage.from + 6000]},
  {kind: 'rules', text: '', seconds: 7, rank: 0, game: [footage.from + 1000, footage.from + 12000]},
  ...[...chosen].sort((a, b) => (a.at ?? a.game[0]) - (b.at ?? b.game[0]) || a.order! - b.order!),
  {kind: 'result', text: '', seconds: 8, rank: 0, game: [Math.max(footage.from, result.time - 3000), Math.min(footage.to, result.time)]},
];
// Lines in one round share its footage in order, so the picture keeps moving forward.
for (let i = 0; i < edit.length;) {
  let k = i;
  while (k + 1 < edit.length && edit[k + 1]!.game[0] === edit[i]!.game[0] && edit[k + 1]!.game[1] === edit[i]!.game[1]) k++;
  const [a, b] = edit[i]!.game, n = k - i + 1;
  for (let m = 0; m < n; m++) edit[i + m]!.game = [a + (b - a) * m / n, a + (b - a) * (m + 1) / n];
  i = k + 1;
}
// --final <episode>: each beat lasts as long as its recorded line (narration-manifest + ElevenLabs audio).
const finalEpisode = option('--final');
const voice: (string | undefined)[] = [];
if (finalEpisode) {
  const manifest = JSON.parse(readFileSync(resolve('production', finalEpisode, 'narration-manifest.json'), 'utf8')) as {beat: number; text: string; speaker: string; audio: string}[];
  for (const [i, b] of edit.entries()) {
    const line = manifest.find(l => l.beat === i);
    if (!line) throw Error(`No narration line for beat ${i}`);
    if (line.speaker !== 'presenter' && line.text !== b.text) throw Error(`Beat ${i} changed since the manifest was written`);
    const file = resolve('production/public', finalEpisode, 'audio', line.audio);
    const d = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {encoding: 'utf8'}));
    voice[i] = file;
    b.seconds = Math.max(b.kind === 'title' || b.kind === 'rules' || b.kind === 'result' ? 5 : 2.5, d + 0.55);
  }
}
mkdirSync(video, {recursive: true});
writeFileSync(join(video, 'beats.json'), JSON.stringify(edit, null, 1));
if (argv.includes('--plan')) { console.log(edit.map(b => `${(b.game[0] / 1000).toFixed(0).padStart(4)}s ${b.kind.padEnd(8)} ${(b.speaker ?? '').padEnd(5)} ${b.seconds.toFixed(1)}  ${b.text.slice(0, 110)}`).join('\n')); }
console.log(`${edit.length} beats, ${edit.reduce((a, b) => a + b.seconds, 0).toFixed(0)} s; airtime ${seats.map(s => `${s.leader} ${airtime(s.leader).toFixed(0)} s`).join(', ')}`);

if (argv.includes('--plan')) process.exit(0);

// ---- overlays ---------------------------------------------------------------
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const roster = JSON.parse(readFileSync(resolve('characters/roster.json'), 'utf8')).characters as {id: string; hair_style: string; pattern: string; palette: Record<string, string>}[];
const portrait = (leader: string, size: number) => {
  const seat = seats.find(s => s.leader === leader)!;
  return portraitSvg(characterLook(roster.find(c => c.id === seat.character)!, color(leader)), size, `p-${leader}-${size}`);
};
const frameAt = (t: number) => frames.reduce((best, f) => Math.abs(f.time - t) < Math.abs(best.time - t) ? f : best, frames[0]!);
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
function hud(t: number): string {
  const f = frameAt(t);
  const side = (p: number) => {
    const seat = seats[p]!, units = f.units.filter(u => u[1] === p + 1), g = units.find(u => u[2] === 'general');
    const hp = g ? Math.round(g[5] / g[6] * 100) : 0;
    return `<div class="side ${p ? 'right' : ''}" style="--c:${color(seat.leader)}"><div class="face">${portrait(seat.leader, 84)}</div>`
      + `<div class="info"><div class="nm">${seat.leader} <small>${esc(seat.nation)} · ${esc(modelOf(seat.leader))}</small></div>`
      + `<div class="troops"><b>${units.length - (g ? 1 : 0)}</b> troops</div>`
      + `<div class="gen">${esc(seat.general)} <span class="bar"><i style="width:${hp}%"></i></span> ${g ? hp + '%' : 'fallen'}</div></div></div>`;
  };
  const owner = f.temple.owner, cap = f.temple.capture, max = f.temple.max || 1;
  const templeColor = owner ? color(seats[owner - 1]!.leader) : '#d8d2c2';
  const stake = (p: number) => Math.round((cap[p] ?? 0) / max * 100);
  return `<div class="hud">${side(0)}<div class="mid"><div class="clk">${clock(t)} <small>/ ${clock(scenario.timeLimit * 1000)}</small></div>`
    + `<div class="tmp" style="border-color:${templeColor}">TEMPLE · ${owner ? esc(seats[owner - 1]!.leader) : 'neutral'}`
    + `<div class="capbar"><i style="width:${stake(1)}%;background:${color(seats[0]!.leader)}"></i><i style="width:${stake(0)}%;background:#d8d2c2"></i><i style="width:${stake(2)}%;background:${color(seats[1]!.leader)}"></i></div></div></div>${side(1)}</div>`;
}
function captionHtml(b: Beat): string {
  if (b.kind === 'report') return `<div class="report">${esc(b.text)}</div>`;
  const c = color(b.speaker);
  return `<div class="cap ${b.kind}" style="--c:${c}"><div class="face big">${portrait(b.speaker!, 120)}</div><div class="body">`
    + `<div class="who">${esc(b.speaker!)} <span>${esc(b.label ?? '')}</span></div><div class="say">${b.kind === 'message' ? '“' : ''}${esc(b.text)}${b.kind === 'message' ? '”' : ''}</div></div></div>`;
}
function cardHtml(b: Beat): string {
  if (b.kind === 'title') return `<div class="card"><div class="kick">THE AGENT TERRARIUM · 0 A.D.</div><h1>${esc(seats[0]!.leader)} <em>vs</em> ${esc(seats[1]!.leader)}</h1>`
    + `<div class="duo">${seats.map(s => `<div class="who" style="--c:${color(s.leader)}"><div class="face">${portrait(s.leader, 150)}</div><div><div class="n">${esc(s.leader)}</div><div class="m">${esc(modelOf(s.leader))}</div><div class="m">commands ${esc(s.nation)} · general ${esc(s.general)}</div></div></div>`).join('')}</div></div>`;
  if (b.kind === 'rules') return `<div class="card"><div class="kick">THE RULES</div><p>Two armies, one temple. Kill the enemy general and you win on the spot.</p>`
    + `<p>Otherwise, whoever holds the temple after ${scenario.timeLimit / 60} minutes wins.</p><p class="sub">The game pauses every ${scenario.roundSeconds} seconds for orders.</p></div>`;
  const loser = seats.find(s => s.leader !== result.winner);
  const how = result.reason === 'general' ? `${loser?.general ?? 'The enemy general'} fell` : result.reason === 'temple' ? 'held the temple at the end' : 'nobody held the temple';
  return `<div class="card"><div class="kick">RESULT</div><h1>${result.winner === 'nobody' ? 'A draw' : `${esc(result.winner)} wins`}</h1><p>${esc(how)} at ${clock(result.time)}.</p>`
    + `<div class="duo">${seats.map(s => `<div class="who" style="--c:${color(s.leader)}"><div class="face">${portrait(s.leader, 120)}</div><div><div class="n">${esc(s.leader)}</div><div class="m">${result.survivors[s.leader]} troops left · ${esc(modelOf(s.leader))}</div></div></div>`).join('')}</div></div>`;
}
const CSS = `*{box-sizing:border-box}body{margin:0;width:1920px;height:1080px;background:transparent;font-family:'DejaVu Sans',sans-serif;color:#f5f0e6;overflow:hidden}
.hud{position:absolute;left:0;right:0;top:0;height:150px;display:flex;justify-content:space-between;align-items:flex-start;padding:22px 30px;background:linear-gradient(#000b,#0000)}
.side{display:flex;gap:16px;align-items:center;width:640px}.side.right{flex-direction:row-reverse;text-align:right}
.face{border-radius:14px;overflow:hidden;flex:none;box-shadow:0 3px 10px #0008;border:3px solid var(--c,#fff)}.face svg{display:block}
.nm{font-size:30px;font-weight:800;color:var(--c)}.nm small{font-size:19px;color:#e8e4da;font-weight:400;margin-left:8px}
.troops{font-size:22px;margin-top:2px}.troops b{font-size:30px}.gen{font-size:19px;margin-top:4px}
.bar{display:inline-block;width:150px;height:12px;background:#0008;border-radius:6px;vertical-align:middle;overflow:hidden;border:1px solid #fff6}.bar i{display:block;height:100%;background:var(--c)}
.mid{text-align:center;margin-top:4px}.clk{font-size:46px;font-weight:800;text-shadow:0 2px 6px #000}.clk small{font-size:22px;color:#d8d4c8}
.tmp{margin-top:6px;font-size:18px;letter-spacing:2px;background:#000a;border:3px solid;border-radius:10px;padding:6px 16px}
.capbar{display:flex;height:10px;margin-top:6px;border-radius:5px;overflow:hidden;width:260px}.capbar i{display:block;height:100%}
.cap{position:absolute;left:260px;right:260px;bottom:60px;display:flex;gap:22px;align-items:center;background:#faf9f5f2;color:#141413;border-left:14px solid var(--c);border-radius:16px;padding:20px 28px;box-shadow:0 8px 30px #0009}
.cap .who{font-size:28px;font-weight:800;color:var(--c);filter:brightness(.8)}.cap .who span{font-size:19px;color:#6b6a65;font-weight:400;margin-left:10px;filter:none}
.cap .say{font-size:33px;line-height:1.3;margin-top:6px}.cap.diary{background:#2a2622f2;color:#f5f0e6}.cap.diary .say{font-style:italic}.cap.diary .who span{color:#b0aea5}
.cap.message{background:#fff8e6f2}
.report{position:absolute;left:50%;bottom:90px;transform:translateX(-50%);background:#f0c75e;color:#141413;font-size:40px;font-weight:800;padding:18px 40px;border-radius:14px;box-shadow:0 8px 30px #0009;white-space:nowrap}
.card{position:absolute;inset:0;background:#090c12d9;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:100px}
.kick{font-family:'DejaVu Sans Mono',monospace;letter-spacing:4px;color:#e8b54a;font-size:24px;margin-bottom:24px}.card h1{font-size:104px;margin:0 0 30px}.card h1 em{font-style:normal;color:#8b95a5;font-size:64px}
.card p{font-size:44px;line-height:1.35;max-width:1400px;margin:10px 0}.card .sub{font-size:32px;color:#b0aea5}
.duo{display:flex;gap:60px;margin-top:40px}.duo .who{display:flex;gap:22px;align-items:center;text-align:left;background:#0e131b;border:2px solid var(--c);border-radius:20px;padding:20px 30px}
.camtag{position:absolute;left:30px;top:160px;font-size:20px;letter-spacing:2px;background:#000a;border-left:8px solid var(--c);border-radius:8px;padding:6px 14px}
.inset{position:absolute;left:1456px;top:158px;width:444px;height:252px;border:3px solid var(--c);border-radius:10px;box-shadow:0 4px 16px #000a}.inset span{position:absolute;left:0;bottom:-34px;font-size:18px;letter-spacing:2px;background:#000a;padding:4px 10px;border-radius:6px}
.duo .n{font-size:44px;font-weight:800;color:var(--c)}.duo .m{font-size:24px;color:#d8d4c8;margin-top:6px}`;

const work = join(video, 'cut');
rmSync(work, {recursive: true, force: true});
mkdirSync(work, {recursive: true});
const browser = await chromium.launch();
const tab = await browser.newPage({viewport: {width: 1920, height: 1080}});
const clips: string[] = [];
// Two cameras (zeroad-render.ts --cam 1 / --cam 2): each line plays on its speaker's camera with the
// other side's camera inset, and the footage runs on continuously from beat to beat, its speed eased
// (0.6x to 1.5x) so each line drifts back towards the moment it was said.
const camFiles = [1, 2].map(c => join(video, `cam${c}`, 'footage.mp4'));
const twoCams = existsSync(camFiles[0]!) && existsSync(camFiles[1]!) && !argv.includes('--one-cam');
const isCard = (b: Beat) => b.kind === 'title' || b.kind === 'rules' || b.kind === 'result';
const plan: {start: number; speed: number; cam: number}[] = [];
{
  let at = footage.from, cam = 0;
  for (const [i, b] of edit.entries()) {
    const next = edit[i + 1] ? edit[i + 1]!.game[0] : result.time;
    if (b.kind === 'result') at = Math.max(footage.from, Math.min(at, result.time - 3000));
    const speed = b.kind === 'result' ? 0.6 : Math.min(1.5, Math.max(0.6, (next - at) / 1000 / b.seconds));
    if (b.speaker) cam = seats.findIndex(s => s.leader === b.speaker);
    else if (b.kind === 'report' && /fallen/.test(b.text)) cam = seats.findIndex(s => b.text.startsWith(s.general));
    plan.push({start: at, speed, cam});
    at = Math.min(footage.to - 1000, at + b.seconds * speed * 1000);
  }
}
const camTag = (cam: number) => twoCams ? `<div class="camtag" style="--c:${color(seats[cam]!.leader)}">${esc(seats[cam]!.leader.toUpperCase())}'S CAMERA</div>`
  + `<div class="inset" style="--c:${color(seats[1 - cam]!.leader)}"><span>${esc(seats[1 - cam]!.leader.toUpperCase())}</span></div>` : '';
for (const [i, b] of edit.entries()) {
  if (twoCams) {
    const p = plan[i]!;
    const html = isCard(b) ? cardHtml(b) : hud(p.start) + camTag(p.cam) + captionHtml(b);
    await tab.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>${html}</body></html>`);
    const png = join(work, `o${String(i).padStart(3, '0')}.png`);
    await tab.screenshot({path: png, omitBackground: true});
    const clip = join(work, `c${String(i).padStart(3, '0')}.mp4`);
    const ss = ((p.start - footage.from) / 1000).toFixed(3), sp = p.speed.toFixed(4);
    const filter = isCard(b)
      ? `[0:v]setpts=(PTS-STARTPTS)/${sp},fps=30,tpad=stop_mode=clone:stop_duration=${b.seconds}[v];[v][2:v]overlay=0:0,format=yuv420p[out]`
      : `[0:v]setpts=(PTS-STARTPTS)/${sp},fps=30,tpad=stop_mode=clone:stop_duration=${b.seconds}[m];[1:v]setpts=(PTS-STARTPTS)/${sp},fps=30,scale=444:252,tpad=stop_mode=clone:stop_duration=${b.seconds}[p];[m][p]overlay=1456:158[mp];[mp][2:v]overlay=0:0,format=yuv420p[out]`;
    // Stop reading before the very end, where the game shows its replay-finished dialog.
    const len = Math.max(0.2, (footage.to - 500 - p.start) / 1000).toFixed(3);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', ss, '-t', len, '-i', camFiles[p.cam]!, '-ss', ss, '-t', len, '-i', camFiles[1 - p.cam]!, '-loop', '1', '-i', png,
      '-filter_complex', filter, '-map', '[out]', '-t', b.seconds.toFixed(3), '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', clip]);
    clips.push(clip);
    process.stdout.write(`\rbeat ${i + 1}/${edit.length}`);
    continue;
  }
  const html = b.kind === 'title' || b.kind === 'rules' || b.kind === 'result' ? cardHtml(b) : hud(b.game[0]) + captionHtml(b);
  await tab.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body>${html}</body></html>`);
  const png = join(work, `o${String(i).padStart(3, '0')}.png`);
  await tab.screenshot({path: png, omitBackground: true});
  // The footage for this beat, stretched or squeezed to the line's length (within reason).
  const [a, z] = b.game.map(t => (t - footage.from) / 1000) as [number, number];
  const span = Math.max(0.5, z - a), speed = Math.min(2.5, Math.max(0.45, span / b.seconds));
  const clip = join(work, `c${String(i).padStart(3, '0')}.mp4`);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', a.toFixed(3), '-i', join(video, 'footage.mp4'), '-loop', '1', '-i', png,
    '-filter_complex', `[0:v]setpts=(PTS-STARTPTS)/${speed.toFixed(4)},fps=30,tpad=stop_mode=clone:stop_duration=${b.seconds}[v];[v][1:v]overlay=0:0:shortest=0,format=yuv420p[out]`,
    '-map', '[out]', '-t', b.seconds.toFixed(3), '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', clip]);
  clips.push(clip);
  process.stdout.write(`\rbeat ${i + 1}/${edit.length}`);
}
await browser.close();
console.log('');
writeFileSync(join(work, 'list.txt'), clips.map(c => `file '${c}'`).join('\n'));
const silent = join(work, 'silent.mp4');
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(work, 'list.txt'), '-c', 'copy', silent]);
const out = join(video, finalEpisode ? 'final.mp4' : 'first-cut.mp4');
const length = edit.reduce((a, b) => a + b.seconds, 0);
if (finalEpisode) {
  // Voices start 0.25 s into their beat; the music sits under them.
  const inputs: string[] = [], parts: string[] = [];
  let at = 0;
  for (const [i, b] of edit.entries()) {
    inputs.push('-i', voice[i]!);
    const ms = Math.round((at + 0.25) * 1000);
    parts.push(`[${i + 2}:a]aresample=48000,adelay=${ms}|${ms},apad[v${i}]`);
    at += b.seconds;
  }
  const mix = `${edit.map((_, i) => `[v${i}]`).join('')}amix=inputs=${edit.length}:normalize=0:duration=longest[voices]`;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', silent, '-stream_loop', '-1', '-i', music, ...inputs, '-filter_complex',
    `${parts.join(';')};${mix};[1:a]aresample=48000,volume=0.12,afade=t=out:st=${(length - 3).toFixed(2)}:d=3[m];[voices][m]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000[a]`,
    '-map', '0:v', '-map', '[a]', '-t', length.toFixed(2), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', out]);
} else if (existsSync(music)) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', silent, '-stream_loop', '-1', '-i', music, '-filter_complex',
  `[1:a]volume=0.35,afade=t=out:st=${(length - 3).toFixed(2)}:d=3[a]`, '-map', '0:v', '-map', '[a]', '-t', length.toFixed(2), '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', out]);
else execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', silent, '-c', 'copy', out]);
console.log(`${finalEpisode ? 'final cut' : 'first cut'}: ${out} (${length.toFixed(0)} s)`);
