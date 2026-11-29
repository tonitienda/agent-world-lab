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
import {TILE, terrainLayer, bordersLayer, unitsLayer, cityArt, crownArt, combatArt, highlightArt, actionIcon} from './freeciv-art.js';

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
  label?: string; text?: string; seconds: number; source?: string;
  /** Map tile the camera zooms to, and an optional clash to draw there. */
  focus?: {x: number; y: number}; clash?: {from?: {x: number; y: number}; to: {x: number; y: number}; won: boolean};
  /** A city that just changed hands or was founded: pulsed and labelled on the map. */
  highlight?: {x: number; y: number; label: string; color: string; from?: string}};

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
      if (before && before.owner !== city.owner) turnBeats.push({turn, kind: 'presenter', rank: 0, seconds: isCrown ? 5 : 4, source: 'timeline', focus: {x: city.x, y: city.y},
        highlight: {x: city.x, y: city.y, label: isCrown ? 'CROWN TAKEN' : 'CAPTURED', color: colorOf.get(playerName(snap, city.owner)) ?? '#fff', from: colorOf.get(playerName(prev, before.owner))},
        text: isCrown ? `${playerName(snap, city.owner)} takes the ${city.name} from ${playerName(prev, before.owner)}. It counts as ${snap.crown!.worth} cities.`
          : `${playerName(snap, city.owner)} captures ${city.name} from ${playerName(prev, before.owner)}.`});
    }
    for (const p of snap.players) if (!p.alive && prev.players.find(q => q.id === p.id)?.alive) turnBeats.push({turn, kind: 'presenter', rank: 0, seconds: 3.5, text: `${p.name} has lost every city.`, source: 'timeline'});
  }
  // The agents' own words during the previous turn (events are stamped with the turn they were made in).
  // Where an action happened, from the args and the world at the start of the turn it was made in.
  const then = prev ?? snap;
  const where = (e: Event): Pick<Beat, 'focus' | 'clash' | 'highlight'> => {
    const unit = then.units.find(u => u.id === e.args?.unit);
    if (e.tool === 'attack' && Number.isFinite(e.args?.x)) {
      const to = {x: e.args.x, y: e.args.y};
      return {focus: to, clash: {from: unit && {x: unit.x, y: unit.y}, to, won: /won/i.test(String(e.result?.result ?? ''))}};
    }
    if (e.tool === 'found_city') {
      const c = snap.cities.find(c => c.name === e.args?.name) ?? (unit && {x: unit.x, y: unit.y});
      return c ? {focus: {x: c.x, y: c.y}, highlight: {x: c.x, y: c.y, label: 'NEW CITY', color: colorOf.get(e.leader) ?? '#fff'}} : {};
    }
    if (e.tool === 'move' && Number.isFinite(e.args?.x)) return {focus: unit ? {x: Math.round((unit.x + e.args.x) / 2), y: Math.round((unit.y + e.args.y) / 2)} : {x: e.args.x, y: e.args.y}};
    if (e.tool === 'fortify' && unit) return {focus: {x: unit.x, y: unit.y}};
    return {};
  };
  for (const [n, e] of events.entries()) {
    if (e.turn !== turn - 1) continue;
    const src = `events.jsonl#${n + 1}`;
    if (e.message && agents.includes(e.leader)) turnBeats.push({turn, kind: 'message', rank: 1, speaker: e.leader, to: e.message.to, text: e.message.text, seconds: hold(e.message.text), source: src});
    if (e.diary) turnBeats.push({turn, kind: 'diary', rank: 1.5, speaker: e.leader, text: e.diary, seconds: hold(e.diary), source: src});
    if (e.narration && importance[e.tool] !== undefined) {
      const ok = e.result?.ok !== false;
      // Older takes carry URL-encoded city names in results (fixed in the client).
      const outcome = e.tool === 'attack' && e.result?.result ? ` (${String(e.result.result).replace(/(%[0-9A-F]{2})+/g, m => { try { return decodeURIComponent(m); } catch { return m; } })})` : '';
      if (ok || importance[e.tool]! <= 1) turnBeats.push({turn, kind: 'agent', rank: importance[e.tool]!, speaker: e.leader, label: e.tool.replace('_', ' '), text: e.narration + outcome, seconds: hold(e.narration + outcome), source: src, ...(ok ? where(e) : {})});
    }
    if (e.reaction) turnBeats.push({turn, kind: 'agent', rank: 3, speaker: e.leader, label: 'end of turn', text: e.reaction, seconds: hold(e.reaction), source: src});
  }
  // Keep each turn short: the strongest few lines, in the order they happened.
  const keep = new Set([...turnBeats].map((b, k) => ({b, k})).sort((a, b) => a.b.rank - b.b.rank || a.k - b.k).slice(0, 4).map(x => x.k));
  const chosen = turnBeats.filter((_, k) => keep.has(k));
  // Words without a place of their own (messages, diary, reactions) keep the camera where the turn's action is.
  for (let k = 0; k < chosen.length; k++) if (!chosen[k]!.focus) chosen[k]!.focus = chosen.slice(0, k).reverse().find(b => b.focus)?.focus ?? chosen.slice(k + 1).find(b => b.focus && !b.clash)?.focus;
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
const W = terrain.width * TILE, H = terrain.height * TILE;
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const terrainSvg = terrainLayer(terrain);
// The map box on screen is 1280x800; the camera is an SVG viewBox over the map in map pixels.
type Camera = [number, number, number, number];
const FULL: Camera = [0, 0, W, H];
const ZOOM = 0.42;
function cameraFor(beat: Beat): Camera {
  if (!beat.focus || ['title', 'rules', 'result', 'map'].includes(beat.kind)) return FULL;
  const w = W * ZOOM, h = H * ZOOM;
  const x = Math.max(0, Math.min(W - w, (beat.focus.x + 0.5) * TILE - w / 2)), y = Math.max(0, Math.min(H - h, (beat.focus.y + 0.5) * TILE - h / 2));
  return [x, y, w, h];
}

function mapSvg(snap: Snapshot, beat: Beat): string {
  const color = (id: number) => colorOf.get(playerName(snap, id)) ?? '#ccc';
  const cityTiles = new Set(snap.cities.map(c => `${c.x},${c.y}`));
  const cities = snap.cities.map(c => cityArt(c, color(c.owner), {walls: snap.crown?.id === c.id})).join('');
  const crown = snap.crown ? crownArt(snap.crown.x, snap.crown.y) : '';
  const clash = beat.clash ? combatArt(beat.clash.from, beat.clash.to, beat.clash.won) : '';
  const [vx, vy, vw, vh] = cameraFor(beat);
  return `<svg id="m" width="1280" height="800" viewBox="${vx} ${vy} ${vw} ${vh}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">`
    + `<rect x="-400" y="-400" width="${W + 800}" height="${H + 800}" fill="#1b3650"/>${terrainSvg}${bordersLayer(snap.borders, color)}`
    + `${unitsLayer(snap.units, cityTiles, color)}${cities}${crown}${clash}${beat.highlight ? highlightArt(beat.highlight) : ''}</svg>`;
}

const RELATION = ['armistice', 'war', 'ceasefire', 'peace', 'alliance', 'no contact', 'team'];
function standings(snap: Snapshot, beat: Beat): string {
  // City-count changes since the previous turn, shown as +1 / -1 while that turn is on screen.
  const before = [...timeline].reverse().find(s => s.turn < snap.turn);
  const delta = (p: Snapshot['players'][number]) => before ? p.cities - (before.players.find(q => q.id === p.id)?.cities ?? 0) : 0;
  void beat;
  const a = snap.players.find(p => p.name === agents[0]), b = snap.players.find(p => p.name === agents[1]);
  const rel = a && b ? snap.relations.find(([x, y]) => (x === a.id && y === b.id) || (x === b.id && y === a.id)) : undefined;
  const rows = [...snap.players].sort((p, q) => q.cities - p.cities).map(p => `<div class="row"><span class="dot" style="background:${colorOf.get(p.name)}"></span>`
    + `<span class="pname">${esc(p.name)}${agents.includes(p.name) ? ' <small>AI agent</small>' : p.name === scenario.crown?.guardian ? ' <small>guardian</small>' : ' <small>computer</small>'}${snap.crown?.holder === p.id ? ' 👑' : ''}</span>${delta(p) ? `<span class="delta ${delta(p) > 0 ? 'up' : 'down'}">${delta(p) > 0 ? '+' : ''}${delta(p)}</span>` : ''}<span class="num">${p.cities}</span></div>`).join('');
  return `<div class="panel"><div class="ptitle">Cities</div>${rows}${rel ? `<div class="rel">${esc(agents[0]!)} & ${esc(agents[1]!)}: <b>${RELATION[rel[2]]}</b></div>` : ''}</div>`;
}

// Portraits: agents get their pixel-art face from the character skin (the same
// look as the Minecraft episodes); other civilizations get a heraldic shield.
const skinOf = new Map<string, string>();
for (const seat of scenario.seats as {leader: string; character?: string}[]) {
  const file = resolve('characters/skins', `${seat.character ?? seat.leader.toLowerCase()}.png`);
  if (existsSync(file)) skinOf.set(seat.leader, `data:image/png;base64,${(await readFile(file)).toString('base64')}`);
}
function portrait(name: string | undefined, kind: string): string {
  if (!name) return `<div class="face herald">${actionIcon('report', 54)}</div>`;
  const color = colorOf.get(name) ?? '#888', skin = skinOf.get(name);
  // Skin layout: face at (8,8)-(16,16), hair/hat overlay at (40,8)-(48,16); 12x scale gives a 96px face.
  if (skin) return `<div class="face" style="border-color:${color}"><div class="px" style="background-image:url(${skin});background-position:-96px -96px"></div>`
    + `<div class="px" style="background-image:url(${skin});background-position:-480px -96px"></div>${kind === 'diary' ? '<div class="hush"></div>' : ''}</div>`;
  return `<div class="face crest" style="border-color:${color}"><svg width="96" height="96" viewBox="0 0 96 96"><path d="M20 14h56v34q0 26 -28 36q-28 -10 -28 -36z" fill="${color}" stroke="#1a1a1a" stroke-width="4"/>`
    + `<text x="48" y="60" font-size="34" font-weight="800" text-anchor="middle" fill="#1a1a1a">${esc(name.slice(0, 1))}</text></svg></div>`;
}
const ACTION: Record<string, string> = {attack: 'attack', 'declare war': 'war', 'propose treaty': 'treaty', 'respond treaty': 'treaty', 'found city': 'city', move: 'move',
  fortify: 'fortify', automate: 'automate', 'set production': 'build', 'set research': 'research', 'end of turn': 'turn'};

function caption(beat: Beat): string {
  if (!beat.text || beat.kind === 'map') return '';
  const color = beat.speaker ? colorOf.get(beat.speaker) ?? '#fff' : '#f5f0e6';
  const icon = beat.kind === 'message' ? 'message' : beat.kind === 'diary' ? 'diary' : beat.kind === 'presenter' ? (beat.highlight ? 'captured' : 'report') : ACTION[beat.label ?? ''] ?? 'turn';
  const what = beat.kind === 'message' ? `→ ${esc(beat.to!)}${beat.to === 'everyone' ? '' : ' (private)'}` : beat.kind === 'diary' ? 'diary · only you can hear this'
    : beat.kind === 'presenter' ? '' : esc(beat.label ?? '');
  const name = beat.kind === 'presenter' ? 'Game report' : esc(beat.speaker ?? '');
  return `<div class="cap ${beat.kind}" style="border-color:${color}"><div class="head">${portrait(beat.kind === 'presenter' ? undefined : beat.speaker, beat.kind)}`
    + `<div class="badge" style="background:${beat.kind === 'presenter' ? '#b8361f' : color}">${actionIcon(icon, 30)}</div><div><div class="who" style="color:${color}">${name}</div><div class="arrow">${what}</div></div></div>`
    + `<div class="say">${beat.kind === 'message' ? '“' : ''}${esc(beat.text)}${beat.kind === 'message' ? '”' : ''}</div></div>`;
}

const CSS = `*{box-sizing:border-box}body{margin:0;width:1920px;height:1080px;background:#141413;color:#f5f0e6;font-family:'DejaVu Sans',sans-serif;overflow:hidden}
.top{position:absolute;left:40px;top:28px;font-size:34px;font-weight:700}.top small{color:#b0aea5;font-weight:400;margin-left:18px;font-size:26px}
.map{position:absolute;left:40px;top:90px;width:1280px;height:800px;border-radius:10px;overflow:hidden;box-shadow:0 8px 30px #0008}.map svg{display:block}
.vignette{position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 90px 10px #0009;border-radius:10px}
.panel{position:absolute;left:1370px;top:90px;width:510px;background:#1f1e1c;border-radius:14px;padding:26px}
.ptitle{font-size:24px;color:#b0aea5;margin-bottom:14px;text-transform:uppercase;letter-spacing:2px}
.row{display:flex;align-items:center;font-size:30px;margin:12px 0}.dot{width:26px;height:26px;border-radius:6px;margin-right:16px;border:2px solid #fff}
.pname{flex:1}.pname small{font-size:17px;color:#b0aea5}.num{font-weight:800;font-size:38px}.rel{margin-top:22px;font-size:24px;color:#d8d4c8}
.cap{position:absolute;left:1370px;top:510px;width:510px;background:#faf9f5;color:#141413;border-left:12px solid;border-radius:14px;padding:20px 26px 24px}
.head{display:flex;align-items:center;gap:18px;margin-bottom:14px;position:relative}
.face{width:104px;height:104px;border:4px solid;border-radius:14px;position:relative;overflow:hidden;background:#2a2622;flex:none}
.face .px{position:absolute;left:0;top:0;width:96px;height:96px;background-size:768px 768px;image-rendering:pixelated}
.face.crest{background:#ece6d6}.face.herald{border-color:#8a6d1c;background:#f7e3a0;display:flex;align-items:center;justify-content:center}
.hush{position:absolute;inset:0;background:linear-gradient(#0000 55%,#000a)}
.badge{position:absolute;left:78px;top:70px;width:44px;height:44px;border-radius:50%;border:3px solid #141413;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px #0007}
.cap .who{font-size:30px;font-weight:800;filter:brightness(0.75)}.arrow{color:#6b6a65;font-weight:400;font-size:20px;margin-top:4px}
.delta{font-size:22px;font-weight:800;border-radius:8px;padding:2px 8px;margin-right:12px}.delta.up{background:#2f7a3a;color:#fff}.delta.down{background:#a03a2a;color:#fff}
.cap .say{font-size:30px;line-height:1.3}.cap.diary{background:#2a2622;color:#f5f0e6}.cap.diary .who{filter:none}.cap.diary .say{font-style:italic}
.cap.presenter{background:#f0c75e}.card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:#141413ee;padding:120px}
.card h1{font-size:96px;margin:0 0 30px}.card p{font-size:40px;line-height:1.4;max-width:1300px;color:#e8e4da}.card .sub{font-size:30px;color:#b0aea5}`;

function page(beat: Beat): string {
  const snap = [...timeline].reverse().find(s => s.turn <= beat.turn) ?? timeline[0]!;
  const base = `<div class="top">Turn ${Math.min(snap.turn, scenario.turns)} of ${scenario.turns}<small>Freeciv mini-war</small></div><div class="map">${mapSvg(snap, beat)}<div class="vignette"></div></div>${standings(snap, beat)}`;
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
// A camera move eases from the previous beat's view to this one over MOVE frames, then the beat holds.
const MOVE = 12, FPS = 30;
const ease = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
let camera = FULL, n = 0;
const frame = async (seconds: number) => {
  const file = join(outDir, 'frames', `${String(n++).padStart(5, '0')}.png`);
  await tab.screenshot({path: file});
  list.push(`file '${file}'`, `duration ${seconds.toFixed(4)}`);
};
for (const beat of beats) {
  await tab.setContent(page(beat));
  const target = cameraFor(beat);
  const moving = target.some((v, k) => Math.abs(v - camera[k]!) > 1) && !['title', 'rules', 'result'].includes(beat.kind);
  if (moving) {
    for (let f = 1; f < MOVE; f++) {
      const t = ease(f / MOVE), box = camera.map((v, k) => v + (target[k]! - v) * t).join(' ');
      await tab.evaluate(`document.getElementById('m').setAttribute('viewBox', '${box}')`);
      await frame(1 / FPS);
    }
    await tab.evaluate(`document.getElementById('m').setAttribute('viewBox', '${target.join(' ')}')`);
  }
  // A city that changed hands pulses: two expanding rings once the camera has arrived.
  let pulsed = 0;
  if (beat.highlight) {
    for (let f = 0; f < 18; f++) {
      const t = f / 17, r1 = 22 + 70 * t, r2 = 22 + 70 * Math.max(0, t - 0.35) / 0.65;
      await tab.evaluate(`(() => { const a = document.getElementById('p1'), b = document.getElementById('p2'); if (!a || !b) return;
        a.setAttribute('r', '${r1}'); a.setAttribute('opacity', '${(1 - t).toFixed(3)}'); b.setAttribute('r', '${r2}'); b.setAttribute('opacity', '${t < 0.35 ? 0 : (1 - t).toFixed(3)}'); })()`);
      await frame(1 / FPS); pulsed += 1 / FPS;
    }
  }
  await frame(Math.max(0.3, beat.seconds - pulsed - (moving ? (MOVE - 1) / FPS : 0)));
  camera = target;
}
list.push(list.at(-2)!);
await browser.close();
await writeFile(join(outDir, 'frames.txt'), list.join('\n'));
const total = beats.reduce((s, b) => s + b.seconds, 0);
const video = join(outDir, 'first-cut.mp4');
const audio = existsSync(music) ? ['-stream_loop', '-1', '-i', music, '-filter_complex', `[1:a]volume=0.35,afade=t=out:st=${Math.max(0, total - 3).toFixed(1)}:d=3[a]`, '-map', '0:v', '-map', '[a]', '-shortest', '-c:a', 'aac', '-b:a', '160k'] : [];
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(outDir, 'frames.txt'), ...audio,
  '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-movflags', '+faststart', video], {stdio: 'inherit'});
console.log(`${beats.length} beats, ${total.toFixed(0)} s -> ${video}`);
