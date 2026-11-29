// First-cut video for a recorded Freeciv mini-war take: a turn-by-turn map
// time-lapse built from the trusted world snapshots, with the agents' own
// narration, messages and diary lines as captions, and presenter cards for the
// rules, captured cities and the result. No voices yet: this is the review cut
// that decides which lines go to ElevenLabs.
//
//   node --import tsx scripts/freeciv-video.ts data/freeciv-sessions/<take> [--music path.mp3]
//
// Writes <take>/video/beats.json and news.json (the edit decision list, with every caption's
// source event), frames/*.png and <take>/video/first-cut.mp4.
import {readFile, mkdir, writeFile, rm} from 'node:fs/promises';
import {existsSync, readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {basename, join, resolve} from 'node:path';
import {createRequire} from 'node:module';
import {characterLook, leaderLook, portraitSvg} from './freeciv-portraits.js';
import {TILE, terrainLayer, bordersLayer, unitsLayer, cityArt, crownArt, combatArt, highlightArt, actionIcon} from './freeciv-art.js';
import {type Battle, type Callout, UNITS, unitsNamed, parseBattle, calloutsLayer, unitCards, battlePanel, EXPLAIN_CSS} from './freeciv-explain.js';
import {type News, worldNews, reportsOf} from './freeciv-news.js';

// Playwright is not a repository dependency: use the machine's install (NODE_PATH), as hedgewars-cut does.
const {chromium} = createRequire(import.meta.url)('playwright') as {chromium: {launch(): Promise<any>}};

const dir = resolve(process.argv[2] ?? '');
const musicArg = process.argv.indexOf('--music');
const music = musicArg > 0 ? process.argv[musicArg + 1] : resolve('production/public/episode-003/music/clean-soul.mp3');
// Final mode: the spoken script in production/<episode>/narration-manifest.json drives the edit,
// each beat lasts as long as its measured ElevenLabs clip, and the output is 4K at 60 fps.
const finalArg = process.argv.indexOf('--final');
const production = finalArg > 0 ? resolve(process.argv[finalArg + 1]!) : undefined;
if (!existsSync(join(dir, 'timeline.jsonl'))) throw new Error(`No timeline.jsonl in ${dir}`);

type Snapshot = {turn: number; players: {id: number; name: string; cities: number; score: number; gold: number; alive: boolean}[];
  cities: {owner: number; id: number; name: string; x: number; y: number; size: number; walls?: boolean}[];
  units: {owner: number; id: number; type: string; x: number; y: number}[]; borders: [number, number, number][]; relations: number[][];
  crown?: {id: number; name: string; x: number; y: number; worth: number; holder?: number}};
type Event = {turn: number; leader: string; tool: string; args: any; narration?: string; reaction?: string; diary?: string; message?: {to: string; text: string}; result: any};
type Beat = {turn: number; kind: 'title' | 'rules' | 'agent' | 'message' | 'diary' | 'presenter' | 'map' | 'result' | 'opening' | 'ending'; speaker?: string; to?: string;
  label?: string; text?: string; seconds: number; source?: string;
  /** Map tile the camera zooms to, and an optional clash to draw there. */
  focus?: {x: number; y: number}; clash?: {from?: {x: number; y: number}; to: {x: number; y: number}; won: boolean};
  /** A city that just changed hands or was founded: pulsed and labelled on the map. */
  highlight?: {x: number; y: number; label: string; color: string; from?: string};
  /** Final mode: the narration clip spoken over this beat (master line number and file). */
  clip?: {line: number; file?: string; duration: number};
  /** Final mode explainers: what the line points at, units named for the first time, the fight, and the Crown siege so far. */
  span?: {w: number; h: number}; callouts?: Callout[]; cards?: string[]; battle?: Battle; siege?: {assaults: number; held: number}};

const lines = (text: string) => text.split('\n').filter(Boolean);
// One snapshot per turn (the runner takes an extra one at the very end): keep the latest.
const timeline: Snapshot[] = [...new Map((lines(await readFile(join(dir, 'timeline.jsonl'), 'utf8')).map(l => JSON.parse(l)) as Snapshot[]).map(s => [s.turn, s])).values()];
const events: Event[] = existsSync(join(dir, 'events.jsonl')) ? lines(await readFile(join(dir, 'events.jsonl'), 'utf8')).map(l => JSON.parse(l)) : [];
const terrain = JSON.parse(await readFile(join(dir, 'terrain.json'), 'utf8')) as {width: number; height: number; tiles: [number, number, string][]};
const scenario = JSON.parse(await readFile(join(dir, 'scenario.json'), 'utf8')) as {turns: number; seats: {leader: string; family: string}[]; crown?: {name: string; worth: number; guardian: string; defenders?: string[]}};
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
// What the Crown's guardian starts with, from the scenario (not from memory: episode 12 called it "walled" and it wasn't).
const guardText = (() => {
  const d = scenario.crown?.defenders ?? [];
  return [...new Set(d)].map(t => { const n = d.filter(x => x === t).length; return `${n} ${n > 1 ? (t === 'Phalanx' ? 'Phalanxes' : t + 's') : t}`; }).join(' and ');
})();
// World news (every civilization, computer players included) from the trusted snapshots.
const news: News[] = worldNews(timeline, {agents: scenario.seats.map(s => s.leader), guardian: scenario.crown?.guardian, reports: reportsOf(events)});
const newsById = new Map(news.map(n => [n.id, n]));
const hold = (t: string) => Math.min(6, Math.max(2.4, 1.2 + words(t) * 0.27));
const beats: Beat[] = [];
const agents = scenario.seats.map(s => s.leader);
beats.push({turn: timeline[0]!.turn, kind: 'title', seconds: 4,
  text: `${agents.join(' vs ')}`, label: scenario.seats.map(s => `${s.leader} · ${models[s.leader] ?? (s.family === 'claude' ? 'Claude' : 'Codex')}`).join('   ·   ')});
beats.push({turn: timeline[0]!.turn, kind: 'rules', seconds: 6.5,
  text: `Four civilizations share one small continent: two AI agents and two computer players. ${scenario.turns} turns. Most cities at the end wins, and there is only one winner.`});
if (scenario.crown) beats.push({turn: timeline[0]!.turn, kind: 'rules', seconds: 6,
  text: `In the middle of the map stands the ${scenario.crown.name}, a city held by the ${scenario.crown.guardian}${guardText ? ` with ${guardText}` : ''}. Whoever holds it at the end counts it as ${scenario.crown.worth} cities.`});

const importance: Record<string, number> = {attack: 1, declare_war: 1, propose_treaty: 1, respond_treaty: 1, found_city: 2, move: 4, set_production: 4, set_research: 4, fortify: 5, automate: 5};
for (let i = 0; i < timeline.length; i++) {
  const snap = timeline[i]!, prev = timeline[i - 1];
  const turn = snap.turn;
  if (turn > scenario.turns + 1) break;
  const turnBeats: (Beat & {rank: number})[] = [];
  // Game reports from the world news: captures and eliminations always; what the computer players did
  // (new cities, wars, treaties, taking the lead) so the viewers follow them too. Agent-to-agent treaties
  // and the agents' own new cities are left to the agents' own lines.
  const laterNews: (Beat & {rank: number})[] = [];
  const NEWS_RANK: Partial<Record<News['kind'], number>> = {crown: 0, captured: 0, destroyed: 0, eliminated: 0, war: 0.5, lead: 0.5, founded: 0.5, killed: 1, alliance: 1, repelled: 2, peace: 1.5, ceasefire: 2.5};
  for (const n of news) {
    if (n.turn !== turn || NEWS_RANK[n.kind] === undefined) continue;
    const always = NEWS_RANK[n.kind] === 0;
    if (!always && !n.cpu) continue;
    // Captures lead the turn; what the computer players did comes after the agents' words ("Meanwhile, ...").
    (always ? turnBeats : laterNews).push({turn, kind: 'presenter', rank: NEWS_RANK[n.kind]!, seconds: always ? 4 : 3.2, source: `news ${n.id} (${n.source})`, text: n.text, focus: n.focus,
      highlight: n.highlight && {x: n.highlight.x, y: n.highlight.y, label: n.highlight.label, color: colorOf.get(n.highlight.owner) ?? '#fff', from: n.highlight.from && colorOf.get(n.highlight.from)}});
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
  turnBeats.push(...laterNews);
  // Keep each turn short: the strongest few lines, in the order they happened.
  // At most two lines per speaker in a turn, so one agent can't take every slot.
  const perSpeaker = new Map<string, number>();
  const ranked = [...turnBeats].map((b, k) => ({b, k})).sort((a, b) => a.b.rank - b.b.rank || a.k - b.k)
    .filter(({b}) => { const who = b.speaker ?? 'report'; perSpeaker.set(who, (perSpeaker.get(who) ?? 0) + 1); return perSpeaker.get(who)! <= 2; });
  const keep = new Set(ranked.slice(0, 4).map(x => x.k));
  const chosen = turnBeats.filter((_, k) => keep.has(k));
  // A computer player's news right after the agents spoke: "Meanwhile, ...".
  for (let k = 1; k < chosen.length; k++) if (chosen[k]!.kind === 'presenter' && chosen[k - 1]!.speaker && chosen[k]!.text && !chosen[k]!.text!.includes(chosen[k - 1]!.speaker!) && !/^Meanwhile/.test(chosen[k]!.text!))
    chosen[k]!.text = `Meanwhile, ${chosen[k]!.text}`;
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
// Balance: neither agent may have more than 15% more spoken words than the other. Drop the
// least important lines (never attacks or declarations of war) of whoever talks more.
const airtime = () => new Map(agents.map(a => [a, beats.filter(b => b.speaker === a).reduce((n, b) => n + words(b.text ?? ''), 0)]));
for (;;) {
  const t = airtime(), [a, b] = agents.map(x => t.get(x) ?? 0) as [number, number];
  if (Math.max(a, b) <= 1.15 * Math.min(a, b) || Math.min(a, b) === 0) break;
  const loud = a > b ? agents[0] : agents[1];
  const drop = beats.map((x, i) => ({x: x as Beat & {rank?: number}, i})).filter(({x}) => x.speaker === loud && (x.rank ?? 0) >= 1 && !['attack', 'declare war'].includes(x.label ?? ''))
    .sort((p, q) => q.x.rank! - p.x.rank! || words(q.x.text ?? '') - words(p.x.text ?? ''))[0];
  if (!drop) break;
  beats.splice(drop.i, 1);
}
console.log(`airtime (words): ${[...airtime()].map(([k, v]) => `${k} ${v}`).join(', ')}`);
for (const b of beats) delete (b as {rank?: number}).rank;
const last = timeline.at(-1)!;
beats.push({turn: last.turn, kind: 'result', seconds: 8, text: result ? `${result.winner} wins with ${result.standings[0].cities} cities` : 'Final standings'});

type Line = {line: number; audio: string; speaker: string; voice: string; text: string; card?: string; turn?: number; kind?: string; tool?: string; source?: string;
  /** A presenter line read from the world news: the item id in video/news.json (its turn, place and city highlight). */
  news?: string};
if (production) {
  const manifest = JSON.parse(await readFile(join(production, 'narration-manifest.json'), 'utf8')) as Line[];
  const audioDir = resolve('production/public', basename(production), 'audio');
  const probe = (file: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], {encoding: 'utf8'}));
  const missing = manifest.filter(l => !existsSync(join(audioDir, l.audio))).length;
  if (missing) console.log(`${missing}/${manifest.length} narration clips missing in ${audioDir}: using estimated lengths and no voices (a timing draft).`);
  const clipOf = (l: Line) => {
    const file = join(audioDir, l.audio);
    return existsSync(file) ? {line: l.line, file, duration: probe(file)} : {line: l.line, duration: 0.9 + words(l.text.replace(/\[[^\]]*\]/g, '')) * 0.36};
  };
  const snapAt = (turn: number) => [...timeline].reverse().find(s => s.turn <= turn) ?? timeline[0]!;
  const placeOf = (e: Event): Pick<Beat, 'focus' | 'clash' | 'highlight'> => {
    const then = snapAt(e.turn), after = snapAt(e.turn + 1), unit = then.units.find(u => u.id === e.args?.unit);
    if (e.tool === 'attack' && Number.isFinite(e.args?.x)) {
      const to = {x: e.args.x, y: e.args.y};
      return {focus: to, clash: {from: unit && {x: unit.x, y: unit.y}, to, won: /won/i.test(String(e.result?.result ?? ''))}};
    }
    if (e.tool === 'found_city') {
      const c = after.cities.find(c => c.name === e.args?.name) ?? (unit && {x: unit.x, y: unit.y});
      return c ? {focus: {x: c.x, y: c.y}, highlight: {x: c.x, y: c.y, label: 'NEW CITY', color: colorOf.get(e.leader) ?? '#fff'}} : {};
    }
    if (e.tool === 'move' && Number.isFinite(e.args?.x)) return {focus: {x: e.args.x, y: e.args.y}};
    return {};
  };
  const crownFocus = last.crown ? {x: last.crown.x, y: last.crown.y} : undefined;
  const GAP = 0.75;
  beats.length = 0;
  let shownTurn = timeline[0]!.turn;
  for (const l of manifest) {
    const clip = clipOf(l);
    if (l.card) {
      const turn = l.card === 'result' || l.card === 'ending' ? last.turn : timeline[0]!.turn;
      beats.push({turn, kind: l.card as Beat['kind'], text: l.text.replace(/\[[^\]]*\]\s*/g, ''), clip,
        seconds: l.card === 'ending' ? Math.max(20, clip.duration + 2) : clip.duration + (l.card === 'opening' ? 1.6 : 1.2), source: `narration-manifest.json#${l.line}`});
      continue;
    }
    const item = l.news ? newsById.get(l.news) : undefined;
    if (l.news && !item) throw new Error(`narration line ${l.line}: no news item ${l.news}`);
    // A news line may be reworded, but it must name everyone the fact is about.
    if (item) for (const who of item.actors) if (!l.text.includes(who.split(' ').at(-1)!)) console.log(`news check: line ${l.line} (${item.id}) does not name ${who}: "${item.text}"`);
    const n = Number(/#(\d+)/.exec(l.source ?? '')?.[1]);
    const e = item ? undefined : Number.isFinite(n) ? events[n - 1] : undefined;
    const turn = e ? e.turn + 1 : item ? item.turn : (l.turn ?? shownTurn);
    // Let the map tick through the turns between two spoken lines.
    for (let t = shownTurn + 1; t < turn; t++) beats.push({turn: t, kind: 'map', seconds: 0.45});
    shownTurn = Math.max(shownTurn, turn);
    const text = l.text.replace(/\[[^\]]*\]\s*/g, '');
    if (item) {
      beats.push({turn, kind: 'presenter', text, clip, seconds: clip.duration + GAP, focus: item.focus ?? crownFocus, source: `news ${item.id} (${item.source})`,
        highlight: item.highlight && {x: item.highlight.x, y: item.highlight.y, label: item.highlight.label, color: colorOf.get(item.highlight.owner) ?? '#fff', from: item.highlight.from && colorOf.get(item.highlight.from)}});
      continue;
    }
    if (!e) { beats.push({turn, kind: 'presenter', text, clip, seconds: clip.duration + GAP, focus: crownFocus, source: `narration-manifest.json#${l.line}`}); continue; }
    const kind: Beat['kind'] = l.kind === 'diary' ? 'diary' : l.kind === 'message' ? 'message' : 'agent';
    const label = l.kind === 'reaction' ? 'end of turn' : kind === 'agent' ? e.tool.replace('_', ' ') : undefined;
    beats.push({turn, kind, speaker: e.leader, to: e.message?.to, label, text, clip, seconds: clip.duration + GAP, source: l.source, ...(l.kind === 'action' ? placeOf(e) : {})});
  }
  // Lines without a place of their own keep the camera where the nearest action is (in the same turn), else the Crown during the war.
  for (let k = 0; k < beats.length; k++) {
    const b = beats[k]!;
    if (b.focus || ['map', 'opening', 'rules', 'result', 'ending'].includes(b.kind)) continue;
    const near = beats.slice(Math.max(0, k - 3), k + 3).find(o => o.focus && o.turn === b.turn && !o.clash);
    b.focus = near?.focus ?? (b.turn >= 22 ? crownFocus : undefined);
  }
  explain(manifest);
  // The siege tally stays on screen between lines once the fighting has started.
  let tally: Beat['siege'];
  for (const b of beats) { if (b.siege) tally = b.siege; else if (tally && !['result', 'ending'].includes(b.kind)) b.siege = tally; }
  // FREECIV_PREVIEW=12,18,29: render only those narration lines (a quick look at the explainers, not a cut).
  const only = process.env.FREECIV_PREVIEW?.split(',').map(Number);
  if (only) { const keep = beats.filter(b => b.clip && only.includes(b.clip.line)); beats.length = 0; beats.push(...keep); }
}

/** Final mode: resolve each line's callouts, unit cards, battle and siege tally (see production/<ep>/callouts.json). */
function explain(manifest: Line[]) {
  const file = join(production!, 'callouts.json');
  const spec: Record<string, any[]> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const snapAt = (turn: number) => [...timeline].reverse().find(s => s.turn <= turn) ?? timeline[0]!;
  const crown = last.crown;
  const terrainAt = new Map(terrain.tiles.map(([x, y, t]) => [`${x},${y}`, t]));
  const isCrownAttack = (e: Event) => e.tool === 'attack' && crown && e.args?.x === crown.x && e.args?.y === crown.y;
  const seen = new Set<string>();
  let lastEvent = -1;
  for (const b of beats) {
    if (!b.clip || ['opening', 'rules', 'result', 'ending'].includes(b.kind)) continue;
    const l = manifest.find(m => m.line === b.clip!.line)!;
    const n = Number(/#(\d+)/.exec(l.source ?? '')?.[1]);
    if (Number.isFinite(n)) lastEvent = n - 1;
    const e = Number.isFinite(n) ? events[n - 1] : undefined;
    const snap = snapAt(b.turn), name = (id: number) => playerName(snap, id), col = (who: string) => colorOf.get(who) ?? '#ccc';
    // The siege so far: attacks on the Crown up to this line, and how many the guard won.
    const fights = events.slice(0, lastEvent + 1).filter(isCrownAttack);
    if (fights.length) b.siege = {assaults: fights.length, held: fights.filter(f => !/won/i.test(String(f.result?.result ?? ''))).length};
    // The fight itself.
    const news = e?.tool === 'attack' ? (e.result?.news ?? []).map(String).find((t: string) => /attacking/.test(t)) : undefined;
    const fight = news && parseBattle(news);
    if (fight && e) {
      const before = snapAt(e.turn), at = `${e.args.x},${e.args.y}`;
      const city = before.cities.find(c => c.x === e.args.x && c.y === e.args.y);
      const defOwner = city ? name(city.owner) : name(before.units.find(u => u.x === e.args.x && u.y === e.args.y)?.owner ?? -1);
      b.battle = {att: {...fight.att, owner: e.leader, color: col(e.leader)}, def: {...fight.def, owner: defOwner, color: col(defOwner)},
        won: fight.won, terrain: terrainAt.get(at) ?? '', city: !!city};
      seen.add(fight.att.type); seen.add(fight.def.type);
    }
    // Unit cards for units this line names for the first time.
    const fresh = unitsNamed(b.text ?? '').filter(t => UNITS[t] && !seen.has(t)).slice(0, 2);
    fresh.forEach(t => seen.add(t));
    if (fresh.length && !b.battle) b.cards = fresh;
    // Callouts.
    const out: Callout[] = [];
    for (const c of spec[String(l.line)] ?? []) {
      if (c.crown && crown) {
        const inside = snap.units.filter(u => u.x === crown.x && u.y === crown.y);
        const count = (t: string) => inside.filter(u => u.type === t).length;
        const guard = [...new Set(inside.map(u => u.type))].map(t => `${count(t)} ${t === 'Phalanx' && count(t) > 1 ? 'Phalanxes' : t}`).join(', ');
        out.push({x: crown.x, y: crown.y, color: '#f5c542', label: c.label ?? `The Crown, held by ${guard}`});
      } else if (c.city) {
        const city = snap.cities.find(x => x.name === c.city);
        if (city) out.push({x: city.x, y: city.y, color: col(name(city.owner)), label: c.label ?? city.name});
        else console.log(`callouts: line ${l.line}: no city ${c.city} at turn ${snap.turn}`);
      } else if (c.unit) {
        const owner = snap.players.find(p => p.name === c.owner)?.id;
        const target = crown ?? {x: 0, y: 0};
        const unit = snap.units.filter(u => u.type === c.unit && u.owner === owner)
          .sort((p, q) => Math.max(Math.abs(p.x - target.x), Math.abs(p.y - target.y)) - Math.max(Math.abs(q.x - target.x), Math.abs(q.y - target.y)))[0];
        if (!unit) { console.log(`callouts: line ${l.line}: no ${c.owner} ${c.unit} at turn ${snap.turn}`); continue; }
        const stack = snap.units.filter(u => u.x === unit.x && u.y === unit.y && u.owner === owner && u.type === c.unit).length;
        out.push({x: unit.x, y: unit.y, color: col(c.owner), label: c.label ?? `${c.owner === 'James Madison' ? 'Madison' : c.owner}: ${stack} ${stack > 1 && c.unit === 'Phalanx' ? 'Phalanxes' : c.unit}`,
          to: c.to === 'crown' && crown ? {x: crown.x, y: crown.y} : undefined});
      }
    }
    if (out.length) {
      b.callouts = out;
      // Frame every callout: the camera centres on them (and on the action, if any).
      const pts = [...out.flatMap(c => [c, ...(c.to ? [c.to] : [])]), ...(b.focus ? [b.focus] : [])];
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
      b.focus = {x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2};
      b.span = {w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1};
    }
  }
}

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
  // Zoom in, but not so far that a line's callouts leave the frame (with two tiles of margin and room for the panels below).
  const fit = beat.span ? Math.max((beat.span.w + 4) * TILE / W, (beat.span.h + 6) * TILE / H) : 0;
  const z = Math.min(1, Math.max(ZOOM, fit)), w = W * z, h = H * z;
  const x = Math.max(0, Math.min(W - w, (beat.focus.x + 0.5) * TILE - w / 2)), y = Math.max(0, Math.min(H - h, (beat.focus.y + 0.5) * TILE - h / 2));
  return [x, y, w, h];
}

function mapSvg(snap: Snapshot, beat: Beat, camera?: Camera, size = 'width="1280" height="800"'): string {
  const color = (id: number) => colorOf.get(playerName(snap, id)) ?? '#ccc';
  const cityTiles = new Set(snap.cities.map(c => `${c.x},${c.y}`));
  const cities = snap.cities.map(c => cityArt(c, color(c.owner), {walls: !!c.walls})).join('');
  const crown = snap.crown ? crownArt(snap.crown.x, snap.crown.y) : '';
  const clash = beat.clash ? combatArt(beat.clash.from, beat.clash.to, beat.clash.won) : '';
  const [vx, vy, vw, vh] = camera ?? cameraFor(beat);
  return `<svg id="m" ${size} viewBox="${vx} ${vy} ${vw} ${vh}" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">`
    + `<rect x="-400" y="-400" width="${W + 800}" height="${H + 800}" fill="#1b3650"/>${terrainSvg}${bordersLayer(snap.borders, color)}`
    + `${unitsLayer(snap.units, cityTiles, color)}${cities}${crown}${clash}${beat.highlight ? highlightArt(beat.highlight) : ''}`
    + `${calloutsLayer(beat.callouts ?? [], beat.clash ? [beat.clash.to] : [], W, H)}</svg>`;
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

// Portraits: painted leader busts. Agents use their character palette from
// characters/roster.json; other civilizations get a generated leader in their colour.
const roster = JSON.parse(await readFile(resolve('characters/roster.json'), 'utf8')).characters as {id: string; hair_style: string; pattern: string; palette: Record<string, string>}[];
const portraitCache = new Map<string, string>();
function portraitLook(name: string) {
  const color = colorOf.get(name) ?? '#888';
  const seat = (scenario.seats as {leader: string; character?: string}[]).find(s => s.leader === name);
  const character = seat && roster.find(c => c.id === (seat.character ?? seat.leader.toLowerCase()));
  return character ? characterLook(character, color) : leaderLook(name, color, name === scenario.crown?.guardian);
}
function portrait(name: string | undefined, kind: string): string {
  if (!name) return `<div class="face herald">${actionIcon('report', 54)}</div>`;
  if (!portraitCache.has(name)) {
    const color = colorOf.get(name) ?? '#888';
    const seat = (scenario.seats as {leader: string; character?: string}[]).find(s => s.leader === name);
    const character = seat && roster.find(c => c.id === (seat.character ?? seat.leader.toLowerCase()));
    portraitCache.set(name, portraitSvg(portraitLook(name), 136, `p${portraitCache.size}`));
  }
  return `<div class="face">${portraitCache.get(name)}${kind === 'diary' ? '<div class="hush"></div>' : ''}</div>`;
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
.cap{position:absolute;left:1370px;top:500px;width:510px;background:#faf9f5;color:#141413;border-left:12px solid;border-radius:14px;padding:20px 26px 24px}
.head{display:flex;align-items:center;gap:18px;margin-bottom:14px;position:relative}
.face{width:136px;height:136px;border-radius:14px;position:relative;overflow:hidden;flex:none;box-shadow:0 3px 10px #0006}.face svg{display:block}
.face .px{position:absolute;left:0;top:0;width:96px;height:96px;background-size:768px 768px;image-rendering:pixelated}
.face.crest{background:#ece6d6}.face.herald{border:4px solid #8a6d1c;background:#f7e3a0;display:flex;align-items:center;justify-content:center}
.hush{position:absolute;inset:0;background:linear-gradient(#0000 55%,#000a)}
.badge{position:absolute;left:106px;top:100px;width:44px;height:44px;border-radius:50%;border:3px solid #141413;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px #0007}
.cap .who{font-size:30px;font-weight:800;filter:brightness(0.75)}.arrow{color:#6b6a65;font-weight:400;font-size:20px;margin-top:4px}
.delta{font-size:22px;font-weight:800;border-radius:8px;padding:2px 8px;margin-right:12px}.delta.up{background:#2f7a3a;color:#fff}.delta.down{background:#a03a2a;color:#fff}
.cap .say{font-size:30px;line-height:1.3}.cap.diary{background:#2a2622;color:#f5f0e6}.cap.diary .who{filter:none}.cap.diary .say{font-style:italic}
.cap.presenter{background:#f0c75e}.card{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;background:#141413ee;padding:120px}
.card h1{font-size:96px;margin:0 0 30px}.card p{font-size:40px;line-height:1.4;max-width:1300px;color:#e8e4da}.card .sub{font-size:30px;color:#b0aea5}`;

// ---- title screens in the Tycoon style (dark shell, mono labels, fact tiles) ----
const ACCENT = '#E8B54A', PANEL = '#0E131B', BORDER = '#1E2633', MUTED = '#8B95A5', WHITE = '#E9EDF2';
const CARD_CSS = `.shell{position:absolute;inset:0;background:#090C12;font-family:Inter,'DejaVu Sans',sans-serif;color:${WHITE}}
.brand{position:absolute;left:112px;top:78px;display:flex;gap:14px;align-items:center}.lbl{font-family:'JetBrains Mono',monospace;letter-spacing:2px;text-transform:uppercase;font-size:15px;font-weight:600;color:${MUTED}}
.lbl.acc{color:${ACCENT}}.lbl.w{color:${WHITE}}.tr{position:absolute;right:112px;top:78px}
.ttl{position:absolute;left:112px;font-weight:700}.fact{position:absolute;background:${PANEL};border:1px solid ${BORDER};border-radius:12px;padding:22px}
.fact .v{font-size:30px;font-weight:700;margin-top:14px}.rule{position:absolute;left:112px;width:1696px;top:962px;height:1px;background:${BORDER}}
.foot{position:absolute;top:986px}.foot .v{font-size:20px;margin-top:8px}
.win{position:absolute;left:1068px;top:179px;width:740px;height:680px;border-radius:38px;border:1px solid ${BORDER};overflow:hidden;background:${PANEL}}
.win .m{position:absolute;inset:0;opacity:.42}.win .wl{position:absolute;left:32px;top:30px}.win .wr{position:absolute;right:32px;top:30px}
.duo{position:absolute;left:40px;right:40px;bottom:36px;display:flex;gap:20px}.duo .who{flex:1;background:#090C12dd;border:1px solid ${BORDER};border-radius:18px;padding:16px;display:flex;gap:16px;align-items:center}
.duo .who .n{font-size:30px;font-weight:700}.st{position:absolute;left:112px;top:470px;width:860px}
.st .r{display:flex;align-items:center;gap:18px;background:${PANEL};border:1px solid ${BORDER};border-radius:12px;padding:7px 18px;margin-bottom:9px}
.st .r .nm{font-size:28px;font-weight:700;flex:1}.st .r .k{font-size:15px;color:${MUTED};font-family:'JetBrains Mono',monospace;letter-spacing:1px;text-transform:uppercase}
.st .r .c{font-size:36px;font-weight:800;width:60px;text-align:right}.st .r .bar{height:10px;border-radius:5px}`;
const brandHtml = (right: string) => `<div class="brand"><svg width="30" height="20" viewBox="115 77 32 26"><path d="M119 98V87a10 10 0 0 1 20 0v11m-24 3h28" fill="none" stroke="${ACCENT}" stroke-width="2"/></svg><span class="lbl w">The Agent Terrarium</span></div><div class="tr lbl acc">${right}</div>`;
const fact = (x: number, y: number, w: number, k: string, v: string) => `<div class="fact" style="left:${x}px;top:${y}px;width:${w}px;height:112px"><div class="lbl acc">${esc(k)}</div><div class="v">${esc(v)}</div></div>`;
const foot = (x: number, k: string, v: string) => `<div class="foot" style="left:${x}px"><div class="lbl">${esc(k)}</div><div class="v">${esc(v)}</div></div>`;
const modelOf = (leader: string) => models[leader] ?? (scenario.seats.find(s => s.leader === leader)?.family === 'codex' ? 'Codex' : 'Claude');
function titleCard(beat: Beat): string {
  const first = timeline[0]!, agentsLine = scenario.seats.map(s => `${s.leader} · ${modelOf(s.leader)}`).join('  vs  ');
  const footer = `<div class="rule"></div>${foot(112, 'Agents', scenario.seats.map(s => s.leader).join(' vs '))}${foot(537, 'World', 'Freeciv 3.1.4 · civ2civ3 rules')}`
    + `${foot(962, 'Deadline', `${scenario.turns} turns`)}${foot(1387, 'Victory', 'Most cities · one winner')}`;
  if (beat.kind === 'opening' || beat.kind === 'rules') {
    const opening = beat.kind === 'opening';
    const crown = scenario.crown;
    const window = `<div class="win"><div class="m">${mapSvg(first, {...beat, kind: 'map', clash: undefined, highlight: undefined}, opening || !last.crown ? undefined : cameraFor({turn: 1, kind: 'agent', seconds: 0, focus: {x: last.crown.x, y: last.crown.y}}), 'width="100%" height="100%"')}</div>`
      + `<div class="wl lbl w">Observation window</div><div class="wr lbl acc">Turn 1 / ${scenario.turns}</div>`
      + `<div class="duo">${scenario.seats.map(s => `<div class="who">${portrait(s.leader, 'agent')}<div><div class="n" style="color:${colorOf.get(s.leader)}">${esc(s.leader)}</div><div class="lbl">${esc(modelOf(s.leader))}</div></div></div>`).join('')}</div></div>`;
    const body = opening
      ? `<div class="ttl lbl acc" style="top:222px">Specimen · Freeciv mini-war</div><div class="ttl" style="top:258px;font-size:96px;line-height:1.05">One Continent,<br>One Winner</div>`
        + `<div class="ttl" style="top:478px;font-size:29px;font-weight:400;color:#C4CAD5">Two AI agents, two computer rivals, one shared continent.</div>`
        + fact(112, 555, 420, 'Civilizations', '4 + the Crown') + fact(551, 555, 420, 'Turns', String(scenario.turns))
        + fact(112, 681, 420, 'Diplomacy', 'Talk · treaties · war') + fact(551, 681, 420, 'Winner', 'Most cities')
      : `<div class="ttl lbl acc" style="top:222px">Rules</div><div class="ttl" style="top:258px;font-size:84px;line-height:1.05">Most cities<br>after ${scenario.turns} turns</div>`
        + `<div class="ttl" style="top:478px;font-size:29px;font-weight:400;color:#C4CAD5;width:880px">${esc(agentsLine)}</div>`
        + fact(112, 555, 420, crown?.name ?? 'Crown', `Worth ${crown?.worth ?? 3} cities`) + fact(551, 555, 420, 'Held by', `${crown?.guardian ?? 'a guardian'}${guardText ? ` · ${guardText}` : ''}`)
        + fact(112, 681, 420, 'Ties', 'Higher score wins') + fact(551, 681, 420, 'Secrets', 'Diaries only you hear');
    return `<div class="shell">${brandHtml('Strategy')}${body}${window}${footer}</div>`;
  }
  const standingsRows = (result?.standings ?? []).map((st: any) => {
    const p = last.players.find(q => q.name === st.name), c = colorOf.get(st.name) ?? '#888';
    const kind = agents.includes(st.name) ? `AI agent · ${modelOf(st.name)}` : st.name === scenario.crown?.guardian ? 'guardian' : 'computer';
    return `<div class="r"><div style="width:64px;height:64px;border-radius:10px;overflow:hidden">${portraitSvg(portraitLook(st.name), 64, `s${p?.id ?? 0}`)}</div>`
      + `<div style="flex:1"><div class="nm">${esc(st.name)} ${st.holdsCrown ? '👑' : ''}</div><div class="k">${esc(kind)} · score ${p?.score ?? '?'}</div>`
      + `<div class="bar" style="width:${st.cities * 60}px;background:${c};margin-top:8px"></div></div><div class="c">${st.cities}</div></div>`;
  }).join('');
  if (beat.kind === 'result') {
    const top = result?.standings?.[0], tie = (result?.standings ?? []).filter((x: any) => x.cities === top?.cities).length > 1;
    return `<div class="shell">${brandHtml(`Result · Turn ${scenario.turns} / ${scenario.turns}`)}<div class="ttl lbl acc" style="top:222px">Final standings · cities</div>`
      + `<div class="ttl" style="top:262px;font-size:84px">${esc(result?.winner ?? '?')} wins${tie ? ' on score' : ''}</div>`
      + `<div class="ttl" style="top:380px;font-size:29px;font-weight:400;color:#C4CAD5">${tie ? `Tied at ${top.cities} cities, the higher Freeciv score breaks it.` : ''}</div>`
      + `<div class="st" style="top:436px">${standingsRows}</div>`
      + `<div class="win"><div class="m" style="opacity:.6">${mapSvg(last, {...beat, kind: 'map', clash: undefined, highlight: undefined}, undefined, 'width="100%" height="100%"')}</div><div class="wl lbl w">The continent at the end</div><div class="wr lbl acc">Turn ${scenario.turns}</div></div>${footer}</div>`;
  }
  // Ending: thanks, and room for two YouTube suggestions and a subscribe element (see production/templates/end-screen-guides.svg).
  return `<div class="shell">${brandHtml('Thanks for watching')}<div class="ttl lbl acc" style="top:234px">One Continent, One Winner</div>`
    + `<div class="ttl" style="top:270px;font-size:80px;line-height:1.05">The Crown<br>never fell.</div>`
    + fact(112, 507, 260, 'Winner', result?.winner ?? '?') + fact(390, 507, 260, scenario.seats[0]!.leader, `${result?.standings?.find((x: any) => x.name === scenario.seats[0]!.leader)?.cities ?? '?'} cities`)
    + fact(668, 507, 260, scenario.seats[1]!.leader, `${result?.standings?.find((x: any) => x.name === scenario.seats[1]!.leader)?.cities ?? '?'} cities`)
    + `<div style="position:absolute;left:112px;top:658px;width:816px;height:1px;background:${BORDER}"></div>`
    + `<div class="ttl" style="top:712px;font-size:41px">What should ${esc(agents.join(' and '))} try next?</div><div class="ttl" style="top:782px;font-size:27px;font-weight:400;color:#C4CAD5">Leave your challenges in the comments.</div>`
    + `<div style="position:absolute;left:1048px;top:194px;width:760px;height:428px;border-radius:18px;background:${PANEL}"></div>`
    + `<div style="position:absolute;left:1048px;top:652px;width:400px;height:225px;border-radius:18px;background:${PANEL}"></div>`
    + `<div style="position:absolute;left:1539px;top:664px;width:198px;height:198px;border-radius:50%;background:${PANEL}"></div>`
    + `<div class="rule"></div>${foot(112, 'The Agent Terrarium', 'Thanks for watching')}${foot(537, 'World', 'Freeciv 3.1.4')}</div>`;
}

function page(beat: Beat): string {
  if (['opening', 'rules', 'result', 'ending'].includes(beat.kind) && production)
    return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}${CARD_CSS}</style></head><body>${titleCard(beat)}</body></html>`;
  const snap = [...timeline].reverse().find(s => s.turn <= beat.turn) ?? timeline[0]!;
  const base = `<div class="top">Turn ${Math.min(snap.turn, scenario.turns)} of ${scenario.turns}<small>Freeciv mini-war</small></div><div class="map">${mapSvg(snap, beat)}<div class="vignette"></div></div>${standings(snap, beat)}`;
  let overlay = caption(beat)
    + (beat.battle ? battlePanel(beat.battle) : beat.cards ? unitCards(beat.cards, beat.speaker ? colorOf.get(beat.speaker) ?? '#888' : '#888') : '')
    + (beat.siege ? `<div class="siege">Crown assaults <b>${beat.siege.assaults}</b> · guard won <b>${beat.siege.held}</b></div>` : '');
  if (beat.kind === 'title') overlay = `<div class="card"><h1>${esc(beat.text!)}</h1><p class="sub">${esc(beat.label!)}</p><p>A Freeciv mini-war</p></div>`;
  if (beat.kind === 'rules') overlay = `<div class="card"><p>${esc(beat.text!)}</p></div>`;
  if (beat.kind === 'result') {
    const score = new Map(last.players.map(p => [p.name, p.score]));
    const tie = (result?.standings ?? []).filter((s: any) => s.cities === result.standings[0].cities).length > 1;
    const rows = (result?.standings ?? []).map((s: any) => `${esc(s.name)}: ${s.cities} ${s.cities === 1 ? 'city' : 'cities'}${tie ? `, score ${score.get(s.name) ?? '?'}` : ''}`).join('<br>')
      + (tie ? '<br><span class="sub">Tied on cities: the higher score wins</span>' : '');
    overlay = `<div class="card"><h1>${esc(beat.text!)}</h1><p>${rows}</p></div>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}${EXPLAIN_CSS}</style></head><body>${base}${overlay}</body></html>`;
}

const outDir = join(dir, 'video');
await rm(join(outDir, 'frames'), {recursive: true, force: true});
await mkdir(join(outDir, 'frames'), {recursive: true});
await writeFile(join(outDir, 'beats.json'), JSON.stringify(beats, null, 1));
await writeFile(join(outDir, 'news.json'), JSON.stringify(news, null, 1));
{
  // Who is heard, in spoken words: the two agents should be within about 15% of each other.
  const heard = new Map<string, number>();
  for (const b of beats) if (b.text && b.kind !== 'map') heard.set(b.speaker ?? 'presenter', (heard.get(b.speaker ?? 'presenter') ?? 0) + words(b.text));
  const [a, b] = agents.map(x => heard.get(x) ?? 0) as [number, number];
  console.log(`spoken words: ${[...heard].map(([k, v]) => `${k} ${v}`).join(', ')}${Math.max(a, b) > 1.15 * Math.min(a, b) ? `  <- ${a > b ? agents[0] : agents[1]} is heard much more; rebalance the script` : ''}`);
}
const browser = await chromium.launch();
const tab = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: production ? 2 : 1});
const list: string[] = [];
// A camera move eases from the previous beat's view to this one over MOVE frames, then the beat holds.
const FPS = production ? 60 : 30, MOVE = Math.round(FPS * 0.4);
const starts: number[] = [];
let elapsed = 0;
const ease = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
let camera = FULL, n = 0;
const frame = async (seconds: number) => {
  const file = join(outDir, 'frames', `${String(n++).padStart(5, '0')}.png`);
  await tab.screenshot({path: file});
  list.push(`file '${file}'`, `duration ${seconds.toFixed(4)}`);
  elapsed += seconds;
};
for (const beat of beats) {
  starts.push(elapsed);
  await tab.setContent(page(beat));
  await tab.evaluate('document.fonts.ready');
  const target = cameraFor(beat);
  const moving = target.some((v, k) => Math.abs(v - camera[k]!) > 1) && !['title', 'rules', 'result', 'opening', 'ending'].includes(beat.kind);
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
    for (let f = 0; f < Math.round(FPS * 0.6); f++) {
      const t = f / (Math.round(FPS * 0.6) - 1), r1 = 22 + 70 * t, r2 = 22 + 70 * Math.max(0, t - 0.35) / 0.65;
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
const total = elapsed;
const video = join(outDir, production ? 'final.mp4' : 'first-cut.mp4');
if (production) {
  // Speech: every clip starts shortly after its beat (after the camera has arrived). Music: a bed under
  // the whole video, ducked by the speech, rising for the end screen, then fading out.
  const voiced = beats.map((b, i) => ({b, at: starts[i]! + (['opening', 'rules', 'result', 'ending'].includes(b.kind) ? 0.6 : 0.45)})).filter(x => x.b.clip?.file);
  const inputs = voiced.flatMap(x => ['-i', x.b.clip!.file!]);
  const delays = voiced.map((x, k) => `[${k + 1}:a]aresample=48000,aformat=channel_layouts=mono,adelay=${Math.round(x.at * 1000)}:all=1[v${k}]`).join(';');
  const endAt = starts[beats.findIndex(b => b.kind === 'ending')] ?? total - 20;
  const speech = voiced.length ? `${delays};${voiced.map((_, k) => `[v${k}]`).join('')}amix=inputs=${voiced.length}:normalize=0:dropout_transition=0,apad,atrim=duration=${total.toFixed(3)},asplit=2[sp][key];` : '';
  const musicIn = voiced.length + 1;
  const bed = `[${musicIn}:a]aresample=48000,aformat=channel_layouts=stereo,volume='if(lt(t,${endAt.toFixed(2)}),0.30,0.55)':eval=frame,atrim=duration=${total.toFixed(3)},afade=t=out:st=${Math.max(0, total - 4).toFixed(2)}:d=4[bed];`;
  const mix = voiced.length
    ? `${speech}${bed}[bed][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=400[duck];[sp]pan=stereo|c0=c0|c1=c0,volume=1.4[spk];[duck][spk]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.89:level=disabled[mix]`
    : `${bed.slice(0, -1).replace('[bed]', '[mix]')}`;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(outDir, 'frames.txt'), ...inputs, '-stream_loop', '-1', '-i', music,
    '-filter_complex', mix, '-map', '0:v', '-map', '[mix]', '-vf', `fps=${FPS},format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
    '-c:a', 'aac', '-b:a', '256k', '-t', total.toFixed(3), '-movflags', '+faststart', video], {stdio: 'inherit'});
  await writeFile(join(outDir, 'timing.json'), JSON.stringify(beats.map((b, i) => ({start: +starts[i]!.toFixed(3), seconds: b.seconds, kind: b.kind, turn: b.turn, speaker: b.speaker, line: b.clip?.line, source: b.source})), null, 1));
} else {
  const audio = existsSync(music) ? ['-stream_loop', '-1', '-i', music, '-filter_complex', `[1:a]volume=0.35,afade=t=out:st=${Math.max(0, total - 3).toFixed(1)}:d=3[a]`, '-map', '0:v', '-map', '[a]', '-shortest', '-c:a', 'aac', '-b:a', '160k'] : [];
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', join(outDir, 'frames.txt'), ...audio,
    '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-movflags', '+faststart', video], {stdio: 'inherit'});
}
console.log(`${beats.length} beats, ${total.toFixed(0)} s -> ${video}`);
