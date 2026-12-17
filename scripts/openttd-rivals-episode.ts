// Turns one recorded Rival Lines take into an episode: frames, the spoken script, then the video.
//
//   tsx scripts/openttd-rivals-episode.ts frames TAKE_DIR            shots/*.png → data/rival-lines/<take>/frames/*.jpg
//   tsx scripts/openttd-rivals-episode.ts draft production/<episode>  first script.json with every agent line (edit by hand)
//   tsx scripts/openttd-rivals-episode.ts script production/<episode> script.json → narration-manifest.json, recording-sheet.md
//   npm run narration -- <episode>                                    voices → production/public/<episode>/audio
//   tsx scripts/openttd-rivals-episode.ts render production/<episode> [--preview] [--still seconds] [--music file]
//
// script.json: { "take": "episodes/rival-lines/takes/take-001", "lines": [
//   { "presenter": "…", "card": "opening" | "rules" },          before the year
//   { "event": 42 },                                             an agent's own "say" line or rival message, verbatim
//   { "presenter": "…", "day": 120 },                            an editorial line at a game day (days keep running slowly)
//   { "presenter": "…", "card": "result" | "ending" } ] }        after the year
// Agent lines are never rewritten: their text always comes from events.jsonl.
import {execFileSync, spawn} from 'node:child_process';
import {availableParallelism} from 'node:os';
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, join, relative, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {viewerHtml, type Camera, type Cut, type CutLine, type Frame, type Labels, type Shot} from '../packages/openttd/src/rivals-viewer.js';
import {renderStill, renderVideo} from './giantwake-render.js';

const root = resolve(import.meta.dirname, '..');
const {values, positionals} = parseArgs({allowPositionals: true, options: {
  preview: {type: 'boolean', default: false}, still: {type: 'string'}, music: {type: 'string'}, workers: {type: 'string'}, out: {type: 'string'}}});
const [command, target] = positionals;
if (!['frames', 'draft', 'script', 'render'].includes(command) || !target) throw new Error('usage: openttd-rivals-episode.ts frames|draft|script|render <dir>');
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const jsonl = (file: string) => readFileSync(file, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const framesDir = (take: string) => join(root, 'data/rival-lines', basename(take), 'frames');

if (command === 'frames') {
  const take = resolve(target), shots = join(take, 'shots'), out = framesDir(take);
  mkdirSync(out, {recursive: true});
  const files = readdirSync(shots).filter(f => f.endsWith('.png'));
  const todo = files.filter(f => !existsSync(join(out, f.replace('.png', '.jpg'))));
  let made = 0;
  const convert = (f: string) => new Promise<void>((ok, fail) => spawn('ffmpeg', ['-loglevel', 'error', '-y', '-i', join(shots, f), '-q:v', '4', join(out, f.replace('.png', '.jpg'))], {stdio: 'inherit'})
    .once('close', code => code === 0 ? ok() : fail(new Error(`ffmpeg ${f} exited ${code}`))));
  await Promise.all(Array.from({length: Math.min(4, availableParallelism())}, async () => { while (todo.length) { await convert(todo.shift()!); made++; } }));
  console.log(`${made} new JPEG frames (${files.length} screenshots) → ${relative(root, out)}`);
  process.exit(0);
}

const folder = resolve(target), episode = basename(folder);
type ScriptLine = {presenter?: string; card?: string; event?: number; day?: number; settings?: {stability: number; similarityBoost: number}};
type Script = {take: string; lines: ScriptLine[]};
type ManifestLine = {speaker: string; voice: 'presenter' | 'agent'; text: string; kind: 'presenter' | 'say' | 'message'; card?: string; day?: number;
  event?: number; tool?: string; source?: string; line: number; audio: string; voiceSettings: {stability: number; similarityBoost: number}};

const scriptFile = join(folder, 'script.json');
if (command === 'draft') {
  if (existsSync(scriptFile)) throw new Error(`${relative(root, scriptFile)} exists; edit it by hand`);
  const take = process.argv[4] ?? 'episodes/rival-lines/takes/take-001';
  const events = jsonl(resolve(root, take, 'events.jsonl')).filter((e: any) => !('patch' in e));
  const lines: ScriptLine[] = [{presenter: 'TODO opening', card: 'opening'}, {presenter: 'TODO rules', card: 'rules'},
    ...events.filter((e: any) => (e.args?.say || (e.tool === 'message_rival' && e.args?.text))).map((e: any) => ({event: e.id})),
    {presenter: 'TODO result', card: 'result'}, {presenter: 'Thanks for watching The Agent Terrarium.', card: 'ending'}];
  mkdirSync(folder, {recursive: true});
  writeFileSync(scriptFile, JSON.stringify({take, lines}, null, 2) + '\n');
  console.log(`${lines.length} lines → ${relative(root, scriptFile)}`);
  process.exit(0);
}

const script: Script = json(scriptFile);
const take = resolve(root, script.take);
const events = jsonl(join(take, 'events.jsonl'));
const checkpointOf = new Map<number, number>();
for (const e of events) if ('patch' in e && e.checkpoint !== undefined) checkpointOf.set(e.patch, e.checkpoint);
const eventList = events.filter((e: any) => !('patch' in e));
const fixture = json(join(take, 'fixture.json'));
const seats = fixture.seats as {name: string; company: number; label: string; companyName: string}[];
const nameOf = (seat: number) => seats[seat].name.toLowerCase();

function buildManifest(): ManifestLine[] {
  let phase: 'before' | 'year' | 'after' = 'before';
  return script.lines.map((l, i) => {
    const n = i + 1, where = (what: string) => new Error(`script.json line ${n}: ${what}`);
    const base = {line: n, audio: `${n}_Chapter_1.wav`, voiceSettings: l.settings ?? {stability: 0.4, similarityBoost: 0.75}};
    if (l.presenter !== undefined) {
      if (l.card === 'opening' || l.card === 'rules') { if (phase !== 'before') throw where('opening and rules cards come first'); }
      else if (l.card) phase = 'after';
      else { if (l.day === undefined) throw where('a presenter line during the year needs "day"'); if (phase === 'after') throw where('after the result'); phase = 'year'; }
      return {speaker: 'presenter', voice: 'presenter' as const, text: l.presenter, kind: 'presenter' as const, ...(l.card ? {card: l.card} : {day: l.day}), ...base};
    }
    const e = eventList.find((x: any) => x.id === l.event);
    const text = e?.tool === 'message_rival' ? e.args.text : e?.args?.say;
    if (!e || !text) throw where(`event ${l.event} has no spoken line`);
    if (phase === 'after') throw where('agent lines come before the result card');
    phase = 'year';
    return {speaker: nameOf(e.seat), voice: 'agent' as const, text, kind: e.tool === 'message_rival' ? 'message' as const : 'say' as const,
      event: e.id, tool: e.tool, day: e.day, source: `${script.take}/events.jsonl#${e.id} (${e.tool})`, ...base};
  });
}

const manifestFile = join(folder, 'narration-manifest.json');
if (command === 'script') {
  const manifest = buildManifest();
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  const count = (who: string) => manifest.filter(m => m.speaker === who).length;
  const sheet = ['# Rival Lines: recording sheet', '',
    `${manifest.length} clips: presenter ${count('presenter')}, ${seats.map(s => `${s.name} ${count(s.name.toLowerCase())}`).join(', ')}. ` +
    `Agent lines are verbatim from the take (\`${script.take}\`); presenter lines are editorial.`, '',
    ...manifest.flatMap(m => [`**${m.line}. ${m.voice === 'presenter' ? 'PRESENTER' : `AGENT · ${m.speaker}`}** · ${m.card ? `card: ${m.card}` : `day ${m.day}`}${m.kind === 'message' ? ' · message to rival' : ''} · \`${m.audio}\`  `,
      `> ${m.text}  `, ...(m.source ? [`<sub>${m.source}</sub>`] : []), ''])];
  writeFileSync(join(folder, 'recording-sheet.md'), sheet.join('\n'));
  console.log(`${manifest.length} lines, ${manifest.reduce((n, m) => n + m.text.split(/\s+/).length, 0)} words → ${relative(root, manifestFile)}`);
  process.exit(0);
}

// ---- render ----
const manifest: ManifestLine[] = json(manifestFile);
if (JSON.stringify(manifest) !== JSON.stringify(buildManifest())) throw new Error('narration-manifest.json is out of date: run the script step again');
const audioDir = join(root, 'production/public', episode, 'audio');
const audioMeta = existsSync(join(folder, 'elevenlabs-audio.json')) ? (json(join(folder, 'elevenlabs-audio.json')).clips as {line: number; text: string; duration: number}[]) : [];
const voiced = manifest.every(m => existsSync(join(audioDir, m.audio)) && audioMeta.find(c => c.line === m.line)?.text === m.text);
if (!voiced && !values.preview && !values.still) throw new Error('voices are missing or do not match the script: generate them first, or pass --preview');
const seconds = (m: ManifestLine) => voiced ? audioMeta.find(c => c.line === m.line)!.duration : Math.max(1.8, m.text.split(/\s+/).length / 2.7 + 0.5);

const checkpoints = jsonl(join(take, 'checkpoints.jsonl'));
const frameFiles = framesDir(take);
const frames: Frame[] = checkpoints.map((c: any) => ({index: c.index, day: c.day, turn: c.turn, phase: c.phase,
  companies: c.overview.companies.map((x: any) => ({name: x.name, net_worth: x.net_worth, balance: x.balance, loan: x.loan, vehicles: x.vehicles,
    crashed: x.crashed, income: x.income, delivered: x.delivered})),
  vehicles: c.overview.vehicles.map((list: any[]) => list.filter(v => v.state !== 'crashed').map(v => ({kind: v.kind, x: v.position.x, y: v.position.y, moving: v.speed > 0})))}));
const images = checkpoints.map((c: any) => join(frameFiles, c.save.replace('.sav', '.jpg')));
const missing = images.filter((f: string) => !existsSync(f));
if (missing.length) throw new Error(`${missing.length} frames missing (first ${missing[0]}): run openttd-rivals-shots.ts and the frames step`);
const project = (x: number, y: number) => ({x: 32 * (y - x + 128 - 2), y: 16 * (x + y) + 134});
const camAt = (x: number, y: number, w: number): Camera => ({...project(x, y), w});
const WIDE = camAt(62, 52, 5600), NETWORK = camAt(62, 48, 3600);

// Where each agent line sits in the world: its build checkpoint, else the last checkpoint before it.
function anchor(m: ManifestLine): number {
  if (m.event !== undefined) {
    if (checkpointOf.has(m.event)) return checkpointOf.get(m.event)!;
    let last = 0;
    for (const e of events) {
      if ('patch' in e) { if (e.checkpoint !== undefined && e.patch < m.event) last = Math.max(last, e.checkpoint); continue; }
      if (e.id >= m.event) break;
    }
    const turnEnd = checkpoints.filter((c: any) => c.phase === 'day' && c.turn < (eventList.find((e: any) => e.id === m.event).turn - 1) + 1 && c.turn === eventList.find((e: any) => e.id === m.event).turn - 2);
    return Math.max(last, turnEnd.length ? turnEnd.at(-1).index : 0);
  }
  return checkpoints.find((c: any) => c.phase === 'day' && c.day >= m.day!)?.index ?? checkpoints.length - 1;
}
function focus(m: ManifestLine): Camera {
  const e = m.event !== undefined ? eventList.find((x: any) => x.id === m.event) : undefined;
  const a = e?.args ?? {};
  if (a.focus) return camAt(a.focus.x, a.focus.y, 1900);
  if (a.points) { const p = a.points; return camAt((p[0].x + p.at(-1).x) / 2, (p[0].y + p.at(-1).y) / 2, 2600); }
  if (typeof a.x === 'number') return camAt(a.x, a.y, 1900);
  if (typeof a.depot_x === 'number') return camAt(a.depot_x, a.depot_y, 1900);
  return NETWORK;
}

const ACTION: Record<string, string> = {build_rail: 'lays track', build_rail_station: 'builds a station', build_rail_depot: 'builds a depot',
  buy_train: 'buys a train', start_stop_vehicle: 'starts a train', add_order: 'changes orders', send_to_depot: 'recalls a train',
  sell_vehicle: 'sells a train', set_loan: 'repays the bank', end_turn: 'ends the turn', build_road: 'builds road', buy_road_vehicle: 'buys a truck'};
const DAY = 0.16, BUILD = 0.12, SLOW_DAY = 0.55, GAP = 0.3;
const cut: Cut = {duration: 0, shots: [], lines: [], result: json(join(take, 'result.json'))};
let v = 0.4, c = 0;
const shot = (dur: number, c0: number, c1: number, cam: Camera) => { cut.shots.push({v0: v, v1: v + dur, c0, c1, cam}); v += dur; };
const say = (m: ManifestLine, cam: Camera, from: number, to: number) => {
  const d = seconds(m);
  const e = m.event !== undefined ? eventList.find((x: any) => x.id === m.event) : undefined;
  cut.lines.push({v0: v, v1: v + d, who: m.speaker, text: m.text.replace(/\[[^\]]*\]\s*/g, ''), kind: m.kind, ...(m.card ? {card: m.card} : {}),
    ...(e && m.kind === 'say' ? {tool: ACTION[e.tool] ?? '', ...(e.result?.cost ? {cost: e.result.cost} : {})} : {}),
    ...(m.kind === 'message' ? {to: seats[1 - e.seat].name} : {})} as CutLine);
  shot(d + GAP, from, to, cam);
};
const before = manifest.filter(m => m.card === 'opening' || m.card === 'rules');
const during = manifest.filter(m => !m.card);
const after = manifest.filter(m => m.card === 'result' || m.card === 'ending');
for (const m of before) say(m, WIDE, 0, 0);
v += 0.4;
// Walk the checkpoints in order; days run quickly, builds flash by, and the world waits for each line.
const steps = (from: number, to: number) => {
  for (let i = from; i <= to; i++) {
    const cp = checkpoints[i];
    const last = cut.shots.at(-1);
    const dur = cp.phase === 'day' ? DAY : BUILD;
    const cam = cp.phase === 'day' ? NETWORK : last?.cam ?? NETWORK;
    if (last && last.c1 === i - 1 && last.cam === cam && !cut.lines.some(l => l.v1 > last.v0 && l.v0 < last.v1)) { last.c1 = i; last.v1 += dur; v += dur; }
    else shot(dur, i, i, cam);
  }
};
for (const m of during) {
  const a = Math.max(anchor(m), c);
  if (a > c) steps(c + 1, a);
  c = a;
  if (m.kind === 'presenter') {
    const days = Math.max(0, Math.round((seconds(m) + GAP) / SLOW_DAY));
    const to = Math.min(checkpoints.length - 1, checkpoints.findIndex((cp: any, i: number) => i > c && cp.phase === 'day' && cp.day >= checkpoints[c].day + days) || c);
    say(m, NETWORK, c, Math.max(c, to));
    c = Math.max(c, to);
  } else say(m, focus(m), c, c);
}
steps(c + 1, checkpoints.length - 1);
c = checkpoints.length - 1;
shot(1.6, c, c, WIDE);
for (const m of after) say(m, WIDE, c, c);
cut.duration = v + 2;

const final = !values.preview;
const outDir = join(root, 'production/output');
mkdirSync(outDir, {recursive: true});
const labels: Labels = [
  {name: 'Coal mine', x: fixture.mine.position.x, y: fixture.mine.position.y, kind: 'industry'},
  {name: 'Power station', x: fixture.power.position.x, y: fixture.power.position.y, kind: 'industry'},
  {name: 'Sawmill', x: fixture.sawmill.position.x, y: fixture.sawmill.position.y, kind: 'industry'},
  ...fixture.forests.map((f: any, i: number) => ({name: `${seats[i].name}'s forest`, x: f.position.x, y: f.position.y, kind: 'industry' as const})),
  ...[...fixture.towns, ...fixture.other_towns].map((t: any) => ({name: t.name, x: t.position.x, y: t.position.y, kind: 'town' as const})),
  ...fixture.hq.map((p: any, i: number) => ({name: `${seats[i].name} HQ`, x: p.x, y: p.y, kind: 'hq' as const, side: i})),
];
const html = viewerHtml({frames, images, cut, labels, mapSize: 128, northHeight: 0, imageSize: {w: 8065, h: 4183},
  seats: seats.map(s => ({name: s.name, family: s.company === 0 ? 'Claude' : 'Codex', company: s.companyName, colour: s.company === 0 ? '#d97757' : '#10a37f'})),
  days: fixture.spec.days, turns: Math.ceil(fixture.spec.days / fixture.spec.turnDays)}, final ? 2 : 1);
const htmlFile = join(outDir, `${episode}${final ? '' : '-preview'}.html`);
writeFileSync(htmlFile, html);
writeFileSync(join(folder, 'timing.json'), JSON.stringify({voiced, duration: cut.duration, lines: cut.lines}, null, 2) + '\n');
console.log(`${cut.lines.length} lines, ${cut.duration.toFixed(1)} s (${voiced ? 'voiced' : 'estimated clip lengths'})`);
if (values.still) {
  const out = resolve(values.out ?? join(outDir, `${episode}-still-${values.still}.jpg`));
  writeFileSync(out, await renderStill(htmlFile, Number(values.still), final ? {width: 3840, height: 2160} : {}));
  console.log(`still → ${out}`);
  process.exit(process.exitCode ?? 0);
}
const silent = join(outDir, `${episode}${final ? '' : '-preview'}.silent.mp4`);
await renderVideo(htmlFile, silent, {...(final ? {fps: 60, width: 3840, height: 2160, crf: 17, quality: 0.95} : {fps: 30}), ...(values.workers ? {workers: Number(values.workers)} : {})});

// Mix: voices at their cut times, music underneath, ducked while someone speaks.
const out = resolve(values.out ?? join(outDir, `${episode}${final ? '' : '-preview'}.mp4`));
const music = resolve(values.music ?? join(root, 'production/public/episode-003/music/clean-soul.mp3'));
const total = cut.duration.toFixed(3);
const clips = voiced ? cut.lines.map(l => ({...l, line: manifest.find(m => m.text.replace(/\[[^\]]*\]\s*/g, '') === l.text)!.line})) : [];
const inputs = clips.flatMap(l => ['-i', join(audioDir, `${l.line}_Chapter_1.wav`)]);
const delays = clips.map((l, k) => `[${k + 1}:a]aresample=48000,aformat=channel_layouts=mono,adelay=${Math.round(l.v0 * 1000)}:all=1[v${k}]`).join(';');
const bed = `[${clips.length + 1}:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.30,atrim=duration=${total},afade=t=out:st=${Math.max(0, cut.duration - 3).toFixed(2)}:d=3`;
const graph = clips.length
  ? `${delays};${clips.map((_, k) => `[v${k}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,apad,atrim=duration=${total},asplit=2[sp][key];` +
    `${bed}[bed];[bed][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[duck];[sp]pan=stereo|c0=c0|c1=c0,volume=1.4[spk];[duck][spk]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.89:level=disabled[mix]`
  : `${bed}[mix]`;
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', silent, ...inputs, '-stream_loop', '-1', '-i', music, '-filter_complex', graph,
  '-map', '0:v', '-map', '[mix]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', total, '-movflags', '+faststart', out], {stdio: 'inherit'});
console.log(`episode → ${out}`);
process.exit(process.exitCode ?? 0);
