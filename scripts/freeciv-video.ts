// First-cut video for a recorded Freeciv mini-war take: a turn-by-turn map
// time-lapse built from the trusted world snapshots, with the agents' own
// narration, messages and diary lines as captions, and presenter cards for the
// rules, captured cities and the result. No voices yet: this is the review cut
// that decides which lines go to ElevenLabs.
//
//   node --import tsx scripts/freeciv-video.ts data/freeciv-sessions/<take> [--music path.mp3]
//
// Writes <take>/video/beats.json (the edit decision list, with every caption's
// source event), frames/*.png and <take>/video/first-cut.mp4.
import {readFile, mkdir, writeFile, rm} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join, resolve} from 'node:path';
import {createRequire} from 'node:module';

// Playwright is not a repository dependency: use the machine's install (NODE_PATH), as hedgewars-cut does.
const {chromium} = createRequire(import.meta.url)('playwright') as {chromium: {launch(): Promise<any>}};

const dir = resolve(process.argv[2] ?? '');
const musicArg = process.argv.indexOf('--music');
const music = musicArg > 0 ? process.argv[musicArg + 1] : resolve('production/public/episode-003/music/clean-soul.mp3');
if (!existsSync(join(dir, 'timeline.jsonl'))) throw new Error(`No timeline.jsonl in ${dir}`);

type Snapshot = {turn: number; players: {id: number; name: string; cities: number; score: number; gold: number; alive: boolean}[];
  cities: {owner: number; id: number; name: string; x: number; y: number; size: number}[];
  units: {owner: number; id: number; type: string; x: number; y: number}[]; borders: [number, number, number][]; relations: [number, number, number][];
  crown?: {id: number; name: string; x: number; y: number; worth: number; holder?: number}};
type Event = {turn: number; leader: string; tool: string; args: any; narration?: string; reaction?: string; diary?: string; message?: {to: string; text: string}; result: any};
type Beat = {turn: number; kind: 'title' | 'rules' | 'agent' | 'message' | 'diary' | 'presenter' | 'map' | 'result'; speaker?: string; to?: string;
  label?: string; text?: string; seconds: number; source?: string};

const lines = (text: string) => text.split('\n').filter(Boolean);
// One snapshot per turn (the runner takes an extra one at the very end): keep the latest.
const timeline: Snapshot[] = [...new Map((lines(await readFile(join(dir, 'timeline.jsonl'), 'utf8')).map(l => JSON.parse(l)) as Snapshot[]).map(s => [s.turn, s])).values()];
const events: Event[] = existsSync(join(dir, 'events.jsonl')) ? lines(await readFile(join(dir, 'events.jsonl'), 'utf8')).map(l => JSON.parse(l)) : [];
const terrain = JSON.parse(await readFile(join(dir, 'terrain.json'), 'utf8')) as {width: number; height: number; tiles: [number, number, string][]};
const scenario = JSON.parse(await readFile(join(dir, 'scenario.json'), 'utf8')) as {turns: number; seats: {leader: string; family: string}[]; crown?: {name: string; worth: number; guardian: string}};
const result = existsSync(join(dir, 'result.json')) ? JSON.parse(await readFile(join(dir, 'result.json'), 'utf8')) : undefined;
const MODEL_NAMES: Record<string, string> = {'claude-opus-5-5': 'Claude Opus 5.5', 'claude-sonnet-5-5': 'Claude Sonnet 5.5'};
const models = existsSync(join(dir, 'models.json'))
  ? Object.fromEntries(Object.entries(JSON.parse(await readFile(join(dir, 'models.json'), 'utf8')) as Record<string, string>).map(([k, v]) => [k, MODEL_NAMES[v] ?? v]))
  : {} as Record<string, string>;

// ---- colours: agents in their family accents, AIs in muted tones ----------
const agentColors = ['#d97757', '#6a9bcc'];
const aiColors = ['#9c8fbf', '#8fa36a', '#b59f3b', '#7a8a99'];
const names = timeline[0]!.players.filter(p => !p.name.startsWith('AI*')).map(p => p.name);
const colorOf = new Map<string, string>();
let ai = 0;
for (const name of names) colorOf.set(name, scenario.seats.findIndex(s => s.leader === name) >= 0 ? agentColors[scenario.seats.findIndex(s => s.leader === name)]! : aiColors[ai++ % aiColors.length]!);
const playerName = (snap: Snapshot, id: number) => snap.players.find(p => p.id === id)?.name ?? '?';

// ---- the edit ---------------------------------------------------------------
const words = (t: string) => t.split(/\s+/).length;
const hold = (t: string) => Math.min(6, Math.max(2.4, 1.2 + words(t) * 0.27));
const beats: Beat[] = [];
const agents = scenario.seats.map(s => s.leader);
beats.push({turn: timeline[0]!.turn, kind: 'title', seconds: 4,
  text: `${agents.join(' vs ')}`, label: scenario.seats.map(s => `${s.leader} · ${models[s.leader] ?? (s.family === 'claude' ? 'Claude' : 'Codex')}`).join('   ·   ')});
beats.push({turn: timeline[0]!.turn, kind: 'rules', seconds: 6.5,
  text: `Four civilizations share one small continent: two AI agents and two computer players. ${scenario.turns} turns. Most cities at the end wins, and there is only one winner.`});
if (scenario.crown) beats.push({turn: timeline[0]!.turn, kind: 'rules', seconds: 6,
  text: `In the middle of the map stands the ${scenario.crown.name}, a walled city held by the ${scenario.crown.guardian}. Whoever holds it at the end counts it as ${scenario.crown.worth} cities.`});

const importance: Record<string, number> = {attack: 1, declare_war: 1, propose_treaty: 1, respond_treaty: 1, found_city: 2, move: 4, set_production: 4, set_research: 4, fortify: 5, automate: 5};
for (let i = 0; i < timeline.length; i++) {
  const snap = timeline[i]!, prev = timeline[i - 1];
  const turn = snap.turn;
  if (turn > scenario.turns + 1) break;
  const turnBeats: (Beat & {rank: number})[] = [];
  // Presenter cards from the trusted world state: captures and destroyed civilizations.
  if (prev) {
    for (const city of snap.cities) {
      const before = prev.cities.find(c => c.id === city.id);
      const isCrown = snap.crown?.id === city.id;
      if (before && before.owner !== city.owner) turnBeats.push({turn, kind: 'presenter', rank: 0, seconds: isCrown ? 4.5 : 3.5, source: 'timeline',
        text: isCrown ? `${playerName(snap, city.owner)} takes the ${city.name} from ${playerName(prev, before.owner)}. It counts as ${snap.crown!.worth} cities.`
          : `${playerName(snap, city.owner)} captures ${city.name} from ${playerName(prev, before.owner)}.`});
    }
    for (const p of snap.players) if (!p.alive && prev.players.find(q => q.id === p.id)?.alive) turnBeats.push({turn, kind: 'presenter', rank: 0, seconds: 3.5, text: `${p.name} has lost every city.`, source: 'timeline'});
  }
  // The agents' own words during the previous turn (events are stamped with the turn they were made in).
  for (const [n, e] of events.entries()) {
    if (e.turn !== turn - 1) continue;
    const src = `events.jsonl#${n + 1}`;
    if (e.message && agents.includes(e.leader)) turnBeats.push({turn, kind: 'message', rank: 1, speaker: e.leader, to: e.message.to, text: e.message.text, seconds: hold(e.message.text), source: src});
    if (e.diary) turnBeats.push({turn, kind: 'diary', rank: 1.5, speaker: e.leader, text: e.diary, seconds: hold(e.diary), source: src});
    if (e.narration && importance[e.tool] !== undefined) {
      const ok = e.result?.ok !== false;
      // Older takes carry URL-encoded city names in results (fixed in the client).
      const outcome = e.tool === 'attack' && e.result?.result ? ` (${String(e.result.result).replace(/(%[0-9A-F]{2})+/g, m => { try { return decodeURIComponent(m); } catch { return m; } })})` : '';
      if (ok || importance[e.tool]! <= 1) turnBeats.push({turn, kind: 'agent', rank: importance[e.tool]!, speaker: e.leader, label: e.tool.replace('_', ' '), text: e.narration + outcome, seconds: hold(e.narration + outcome), source: src});
    }
    if (e.reaction) turnBeats.push({turn, kind: 'agent', rank: 3, speaker: e.leader, label: 'end of turn', text: e.reaction, seconds: hold(e.reaction), source: src});
  }
  // Keep each turn short: the strongest few lines, in the order they happened.
  const keep = new Set([...turnBeats].map((b, k) => ({b, k})).sort((a, b) => a.b.rank - b.b.rank || a.k - b.k).slice(0, 4).map(x => x.k));
  const chosen = turnBeats.filter((_, k) => keep.has(k));
  if (!chosen.length) beats.push({turn, kind: 'map', seconds: 0.9});
  else beats.push(...chosen);
}
// Fit the target length: drop the least important lines first (later turns keep ties, they carry the ending).
const TARGET = Number(process.env.FREECIV_VIDEO_SECONDS ?? 300);
const length = () => beats.reduce((sum, b) => sum + b.seconds, 0);
while (length() > TARGET) {
  const candidates = beats.map((b, i) => ({b: b as Beat & {rank?: number}, i})).filter(x => x.b.rank !== undefined && x.b.rank > 0);
  if (!candidates.length) break;
  const worst = candidates.sort((a, b) => b.b.rank! - a.b.rank! || a.b.turn - b.b.turn)[0]!;
  const sameTurn = beats.filter(b => b.turn === worst.b.turn && b.kind !== 'map');
  beats.splice(worst.i, 1, ...(sameTurn.length === 1 ? [{turn: worst.b.turn, kind: 'map' as const, seconds: 0.9}] : []));
}
for (const b of beats) delete (b as {rank?: number}).rank;
const last = timeline.at(-1)!;
beats.push({turn: last.turn, kind: 'result', seconds: 8, text: result ? `${result.winner} wins with ${result.standings[0].cities} cities` : 'Final standings'});

// ---- rendering -----------------------------------------------------------------
const TILE = 40, W = terrain.width * TILE, H = terrain.height * TILE;
const TERRAIN_COLOR: Record<string, string> = {'Deep Ocean': '#1d3a57', Ocean: '#285178', Lake: '#3a6d96', Inaccessible: '#111',
  Grassland: '#6f9a4e', Plains: '#9aa35a', Desert: '#d6c28a', Tundra: '#a9ada0', Glacier: '#e8eef0', Forest: '#3f6b3a', Jungle: '#3d7a4f',
  Swamp: '#5c6e4f', Hills: '#8e8a5a', Mountains: '#7d7469'};
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const terrainSvg = terrain.tiles.map(([x, y, name]) => `<rect x="${x * TILE}" y="${y * TILE}" width="${TILE}" height="${TILE}" fill="${TERRAIN_COLOR[name] ?? '#555'}"/>`).join('')
  + terrain.tiles.filter(([, , n]) => n === 'Hills' || n === 'Mountains').map(([x, y, n]) => `<path d="M${x * TILE + 8} ${y * TILE + 30} L${x * TILE + 20} ${y * TILE + (n === 'Mountains' ? 8 : 16)} L${x * TILE + 32} ${y * TILE + 30}" fill="none" stroke="#00000055" stroke-width="3"/>`).join('')
  + terrain.tiles.filter(([, , n]) => n === 'Forest' || n === 'Jungle').map(([x, y]) => `<circle cx="${x * TILE + 14}" cy="${y * TILE + 18}" r="7" fill="#2b4f2a"/><circle cx="${x * TILE + 26}" cy="${y * TILE + 24}" r="7" fill="#2b4f2a"/>`).join('');

function mapSvg(snap: Snapshot): string {
  const color = (id: number) => colorOf.get(playerName(snap, id)) ?? '#ccc';
  const borders = snap.borders.map(([x, y, o]) => `<rect x="${x * TILE}" y="${y * TILE}" width="${TILE}" height="${TILE}" fill="${color(o)}" fill-opacity="0.28"/>`).join('');
  const stacks = new Map<string, {owner: number; n: number; x: number; y: number}>();
  for (const u of snap.units) { const k = `${u.x},${u.y}`; const s = stacks.get(k) ?? {owner: u.owner, n: 0, x: u.x, y: u.y}; s.n++; stacks.set(k, s); }
  const cityTiles = new Set(snap.cities.map(c => `${c.x},${c.y}`));
  const units = [...stacks.values()].filter(s => !cityTiles.has(`${s.x},${s.y}`)).map(s => `<circle cx="${s.x * TILE + 20}" cy="${s.y * TILE + 20}" r="${s.n > 1 ? 11 : 8}" fill="${color(s.owner)}" stroke="#111" stroke-width="2.5"/>`
    + (s.n > 1 ? `<text x="${s.x * TILE + 20}" y="${s.y * TILE + 25}" font-size="13" text-anchor="middle" fill="#111" font-weight="700">${s.n}</text>` : '')).join('');
  const cities = snap.cities.map(c => `<rect x="${c.x * TILE + 4}" y="${c.y * TILE + 4}" width="32" height="32" rx="6" fill="${color(c.owner)}" stroke="#fff" stroke-width="3"/>`
    + `<text x="${c.x * TILE + 20}" y="${c.y * TILE + 27}" font-size="17" text-anchor="middle" fill="#111" font-weight="800">${c.size}</text>`
    + `<text x="${c.x * TILE + 20}" y="${c.y * TILE + 54}" font-size="16" text-anchor="middle" fill="#fff" stroke="#000" stroke-width="4" paint-order="stroke" font-weight="700">${esc(c.name)}</text>`).join('');
  // The Crown: a gold ring and a small crown above its city tile.
  const k = snap.crown, cx = k ? k.x * TILE + 20 : 0, cy = k ? k.y * TILE : 0;
  const crown = k ? `<rect x="${k.x * TILE}" y="${k.y * TILE}" width="40" height="40" rx="8" fill="none" stroke="#f5c542" stroke-width="4"/>`
    + `<path d="M${cx - 13} ${cy - 4} L${cx - 13} ${cy - 18} L${cx - 6} ${cy - 10} L${cx} ${cy - 21} L${cx + 6} ${cy - 10} L${cx + 13} ${cy - 18} L${cx + 13} ${cy - 4} Z" fill="#f5c542" stroke="#000" stroke-width="2"/>` : '';
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${terrainSvg}${borders}${units}${cities}${crown}</svg>`;
}

const RELATION = ['armistice', 'war', 'ceasefire', 'peace', 'alliance', 'no contact', 'team'];
function standings(snap: Snapshot): string {
  const a = snap.players.find(p => p.name === agents[0]), b = snap.players.find(p => p.name === agents[1]);
  const rel = a && b ? snap.relations.find(([x, y]) => (x === a.id && y === b.id) || (x === b.id && y === a.id)) : undefined;
  const rows = [...snap.players].sort((p, q) => q.cities - p.cities).map(p => `<div class="row"><span class="dot" style="background:${colorOf.get(p.name)}"></span>`
    + `<span class="pname">${esc(p.name)}${agents.includes(p.name) ? ' <small>AI agent</small>' : p.name === scenario.crown?.guardian ? ' <small>guardian</small>' : ' <small>computer</small>'}${snap.crown?.holder === p.id ? ' 👑' : ''}</span><span class="num">${p.cities}</span></div>`).join('');
  return `<div class="panel"><div class="ptitle">Cities</div>${rows}${rel ? `<div class="rel">${esc(agents[0]!)} & ${esc(agents[1]!)}: <b>${RELATION[rel[2]]}</b></div>` : ''}</div>`;
}

function caption(beat: Beat): string {
  if (!beat.text || beat.kind === 'map') return '';
  const color = beat.speaker ? colorOf.get(beat.speaker) ?? '#fff' : '#f5f0e6';
  const who = beat.kind === 'message' ? `${esc(beat.speaker!)} <span class="arrow">→ ${esc(beat.to!)}${beat.to === 'everyone' ? '' : ' (private)'}</span>`
    : beat.kind === 'diary' ? `${esc(beat.speaker!)} <span class="arrow">· diary, only you can hear this</span>`
    : beat.kind === 'presenter' ? 'Game report' : `${esc(beat.speaker ?? '')}${beat.label ? ` <span class="arrow">· ${esc(beat.label)}</span>` : ''}`;
  return `<div class="cap ${beat.kind}" style="border-color:${color}"><div class="who" style="color:${color}">${who}</div><div class="say">${beat.kind === 'message' ? '“' : ''}${esc(beat.text)}${beat.kind === 'message' ? '”' : ''}</div></div>`;
}

const CSS = `*{box-sizing:border-box}body{margin:0;width:1920px;height:1080px;background:#141413;color:#f5f0e6;font-family:'DejaVu Sans',sans-serif;overflow:hidden}
.top{position:absolute;left:40px;top:28px;font-size:34px;font-weight:700}.top small{color:#b0aea5;font-weight:400;margin-left:18px;font-size:26px}
.map{position:absolute;left:40px;top:90px;border-radius:10px;overflow:hidden;box-shadow:0 8px 30px #0008}
.panel{position:absolute;left:1370px;top:90px;width:510px;background:#1f1e1c;border-radius:14px;padding:26px}
.ptitle{font-size:24px;color:#b0aea5;margin-bottom:14px;text-transform:uppercase;letter-spacing:2px}
.row{display:flex;align-items:center;font-size:30px;margin:12px 0}.dot{width:26px;height:26px;border-radius:6px;margin-right:16px;border:2px solid #fff}
.pname{flex:1}.pname small{font-size:17px;color:#b0aea5}.num{font-weight:800;font-size:38px}.rel{margin-top:22px;font-size:24px;color:#d8d4c8}
.cap{position:absolute;left:1370px;top:520px;width:510px;background:#faf9f5;color:#141413;border-left:12px solid;border-radius:14px;padding:22px 26px}
.cap .who{font-size:24px;font-weight:800;margin-bottom:10px;filter:brightness(0.75)}.arrow{color:#6b6a65;font-weight:400;font-size:20px}
.cap .say{font-size:30px;line-height:1.3}.cap.diary{background:#2a2622;color:#f5f0e6}.cap.diary .who{filter:none}.cap.diary .say{font-style:italic}
.cap.presenter{background:#f0c75e}.card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:#141413ee;padding:120px}
.card h1{font-size:96px;margin:0 0 30px}.card p{font-size:40px;line-height:1.4;max-width:1300px;color:#e8e4da}.card .sub{font-size:30px;color:#b0aea5}`;

function page(beat: Beat): string {
  const snap = [...timeline].reverse().find(s => s.turn <= beat.turn) ?? timeline[0]!;
  const base = `<div class="top">Turn ${Math.min(snap.turn, scenario.turns)} of ${scenario.turns}<small>Freeciv mini-war</small></div><div class="map">${mapSvg(snap)}</div>${standings(snap)}`;
  let overlay = caption(beat);
  if (beat.kind === 'title') overlay = `<div class="card"><h1>${esc(beat.text!)}</h1><p class="sub">${esc(beat.label!)}</p><p>A Freeciv mini-war</p></div>`;
  if (beat.kind === 'rules') overlay = `<div class="card"><p>${esc(beat.text!)}</p></div>`;
  if (beat.kind === 'result') {
    const score = new Map(last.players.map(p => [p.name, p.score]));
    const tie = (result?.standings ?? []).filter((s: any) => s.cities === result.standings[0].cities).length > 1;
    const rows = (result?.standings ?? []).map((s: any) => `${esc(s.name)}: ${s.cities} ${s.cities === 1 ? 'city' : 'cities'}${tie ? `, score ${score.get(s.name) ?? '?'}` : ''}`).join('<br>')
      + (tie ? '<br><span class="sub">Tied on cities: the higher score wins</span>' : '');
    overlay = `<div class="card"><h1>${esc(beat.text!)}</h1><p>${rows}</p></div>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${base}${overlay}</body></html>`;
}

const outDir = join(dir, 'video');
await rm(join(outDir, 'frames'), {recursive: true, force: true});
await mkdir(join(outDir, 'frames'), {recursive: true});
await writeFile(join(outDir, 'beats.json'), JSON.stringify(beats, null, 1));
const browser = await chromium.launch();
const tab = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1});
const list: string[] = [];
for (const [i, beat] of beats.entries()) {
  await tab.setContent(page(beat));
  const file = join(outDir, 'frames', `${String(i).padStart(4, '0')}.png`);
  await tab.screenshot({path: file});
  list.push(`file '${file}'`, `duration ${beat.seconds.toFixed(2)}`);
}
list.push(`file '${join(outDir, 'frames', `${String(beats.length - 1).padStart(4, '0')}.png`)}'`);
await browser.close();
await writeFile(join(outDir, 'frames.txt'), list.join('\n'));
const total = beats.reduce((s, b) => s + b.seconds, 0);
const video = join(outDir, 'first-cut.mp4');
const audio = existsSync(music) ? ['-stream_loop', '-1', '-i', music, '-filter_complex', `[1:a]volume=0.35,afade=t=out:st=${Math.max(0, total - 3).toFixed(1)}:d=3[a]`, '-map', '0:v', '-map', '[a]', '-shortest', '-c:a', 'aac', '-b:a', '160k'] : [];
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(outDir, 'frames.txt'), ...audio,
  '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-movflags', '+faststart', video], {stdio: 'inherit'});
console.log(`${beats.length} beats, ${total.toFixed(0)} s -> ${video}`);
