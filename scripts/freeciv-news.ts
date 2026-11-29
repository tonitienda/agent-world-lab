// World news for a recorded Freeciv take: what every civilization did, the
// computer players included, derived only from the trusted per-turn snapshots
// in timeline.jsonl. The edit uses these as "Game report" lines ("Meanwhile,
// Kan Ek' founds Pa' Chan"), so the presenter never states something the game
// did not record. Each item carries its source snapshot.
//
//   node --import tsx scripts/freeciv-news.ts <take>    # prints the news and writes <take>/video/news.json

export type NewsSnapshot = {turn: number; players: {id: number; name: string; cities: number; score: number; alive: boolean}[];
  cities: {owner: number; id: number; name: string; x: number; y: number; size: number; walls?: boolean}[];
  /** [plr1, plr2, Freeciv diplstate type, client that saw it (newer takes)]. */
  relations: (number[])[]; crown?: {id: number; name: string; worth: number}};

export type News = {
  id: string; turn: number;
  kind: 'founded' | 'captured' | 'crown' | 'destroyed' | 'eliminated' | 'contact' | 'war' | 'ceasefire' | 'peace' | 'alliance' | 'lead' | 'killed' | 'repelled';
  /** Civilizations involved, the one acting first. */
  actors: string[];
  /** True when a computer player is involved: the news the agents' own words don't cover. */
  cpu: boolean;
  text: string;
  focus?: {x: number; y: number};
  highlight?: {x: number; y: number; label: string; owner: string; from?: string};
  /** Snapshot(s) the fact comes from: timeline turn numbers. */
  source: string;
};

// Freeciv 3.1 enum diplstate_type.
/** "Kan Ek'" -> "Kan Ek's", "Ada" -> "Ada's". */
const poss = (name: string) => name.endsWith("'") ? `${name}s` : `${name}'s`;
/** Unit names that are already plural (Horsemen, Workers) take no article. */
const aUnit = (unit: string) => /(s|men)$/.test(unit) ? unit : `${/^[AEIOU]/.test(unit) ? 'an' : 'a'} ${unit}`;

const DS = {armistice: 0, war: 1, ceasefire: 2, peace: 3, alliance: 4, noContact: 5, team: 6};

/** A game report an agent's client received (events.jsonl `result.news`), stamped with the turn it arrived in. */
export type Report = {turn: number; leader: string; text: string; source: string};

/** The game's own reports from the agents' events: what happened to them between two snapshots. */
export function reportsOf(events: {turn: number; leader: string; result?: any}[]): Report[] {
  const out: Report[] = [], seen = new Set<string>();
  events.forEach((e, n) => {
    const lines = Array.isArray(e.result?.news) ? e.result.news as unknown[] : [];
    for (const text of lines) {
      if (typeof text !== 'string' || text.startsWith('(server prompt)')) continue;
      // The same report shows up in end_turn and the next observe.
      const key = `${e.leader}|${text}`;
      if (seen.has(`${e.turn}|${key}`) || seen.has(`${e.turn - 1}|${key}`)) continue;
      seen.add(`${e.turn}|${key}`);
      out.push({turn: e.turn, leader: e.leader, text, source: `events.jsonl#${n + 1}`});
    }
  });
  return out;
}

export function worldNews(timeline: NewsSnapshot[], opts: {agents: string[]; guardian?: string; reports?: Report[]}): News[] {
  const news: News[] = [];
  const add = (n: Omit<News, 'id'>) => news.push({id: `n${news.length + 1}`, ...n});
  const nameOf = (snap: NewsSnapshot, id: number) => snap.players.find(p => p.id === id)?.name ?? '?';
  const isCpu = (name: string) => !opts.agents.includes(name) && name !== opts.guardian;
  const real = (snap: NewsSnapshot) => snap.players.filter(p => p.name !== opts.guardian && !p.name.startsWith('AI*'));

  // Relations: one state per pair and snapshot. A client that is party to the pair knows best;
  // otherwise take the most common report. A change counts only once it holds for two snapshots
  // (clients can report a stale state for a turn).
  const pairState = (snap: NewsSnapshot) => {
    const by = new Map<string, number[][]>();
    for (const r of snap.relations) {
      const [a, b] = [Math.min(r[0]!, r[1]!), Math.max(r[0]!, r[1]!)];
      if (a === b) continue;
      by.set(`${a}:${b}`, [...by.get(`${a}:${b}`) ?? [], r]);
    }
    const out = new Map<string, number>();
    for (const [key, rows] of by) {
      const [a, b] = key.split(':').map(Number);
      const own = rows.filter(r => r[3] !== undefined && (r[3] === a || r[3] === b));
      const use = own.length ? own : rows;
      const count = new Map<number, number>();
      for (const r of use) count.set(r[2]!, (count.get(r[2]!) ?? 0) + 1);
      out.set(key, [...count].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0]![0]);
    }
    return out;
  };
  const states = timeline.map(pairState);
  const announced = new Map<string, number>();
  let leader: string | undefined;

  for (let i = 0; i < timeline.length; i++) {
    const snap = timeline[i]!, prev = timeline[i - 1];
    const src = prev ? `timeline turns ${prev.turn}-${snap.turn}` : `timeline turn ${snap.turn}`;
    if (prev) {
      for (const city of snap.cities) {
        const before = prev.cities.find(c => c.id === city.id);
        const owner = nameOf(snap, city.owner);
        if (!before) {
          if (owner === opts.guardian) continue;
          const first = !prev.cities.some(c => c.owner === city.owner);
          add({turn: snap.turn, kind: 'founded', actors: [owner], cpu: isCpu(owner), source: src, focus: {x: city.x, y: city.y},
            highlight: {x: city.x, y: city.y, label: 'NEW CITY', owner},
            text: first ? `${owner} founds a capital, ${city.name}.` : `${owner} founds ${city.name}.`});
        } else if (before.owner !== city.owner) {
          const from = nameOf(prev, before.owner), crown = snap.crown?.id === city.id;
          add({turn: snap.turn, kind: crown ? 'crown' : 'captured', actors: [owner, from], cpu: isCpu(owner) || isCpu(from), source: src,
            focus: {x: city.x, y: city.y}, highlight: {x: city.x, y: city.y, label: crown ? 'CROWN TAKEN' : 'CAPTURED', owner, from},
            text: crown ? `${owner} takes the ${city.name} from ${from}. It counts as ${snap.crown!.worth} cities.` : `${owner} takes ${city.name} from ${from}.`});
        }
      }
      for (const city of prev.cities) {
        if (snap.cities.some(c => c.id === city.id)) continue;
        const owner = nameOf(prev, city.owner);
        add({turn: snap.turn, kind: 'destroyed', actors: [owner], cpu: isCpu(owner), source: src, focus: {x: city.x, y: city.y},
          text: `${city.name}, a city of ${owner}, is destroyed.`});
      }
      for (const p of snap.players) if (!p.alive && prev.players.find(q => q.id === p.id)?.alive)
        add({turn: snap.turn, kind: 'eliminated', actors: [p.name], cpu: isCpu(p.name), source: src, text: `${p.name} has lost every city and is out.`});
    }

    for (const [key, state] of states[i]!) {
      const next = states[i + 1]?.get(key);
      if (state === announced.get(key) || (next !== undefined && next !== state)) continue;
      const before = announced.get(key);
      announced.set(key, state);
      const [a, b] = key.split(':').map(Number);
      const names = [nameOf(snap, a!), nameOf(snap, b!)];
      if (names.some(n => n === opts.guardian || n === '?' || n.startsWith('AI*'))) continue;
      const cpu = names.some(isCpu);
      const pair = `${names[0]} and ${names[1]}`;
      // Freeciv turns an armistice into peace by itself after a while: not news.
      const item = (kind: News['kind'], text: string) => add({turn: snap.turn, kind, actors: names, cpu, source: `timeline turn ${snap.turn}`, text});
      if (state === DS.war && (before === undefined || before === DS.noContact)) item('contact', `${pair} meet for the first time.`);
      else if (state === DS.war) item('war', `${pair} are at war.`);
      else if (state === DS.ceasefire) item('ceasefire', `${pair} agree a ceasefire.`);
      else if (state === DS.armistice || (state === DS.peace && before !== DS.armistice)) item('peace', `${pair} sign a peace treaty.`);
      else if (state === DS.alliance) item('alliance', `${pair} form an alliance.`);
    }

    // The race: a new sole leader on city count.
    const ranked = [...real(snap)].sort((p, q) => q.cities - p.cities);
    const top = ranked[0];
    if (top && top.cities > 0 && top.cities > (ranked[1]?.cities ?? 0) && top.name !== leader) {
      if (leader !== undefined || i > 0) add({turn: snap.turn, kind: 'lead', actors: [top.name], cpu: isCpu(top.name), source: `timeline turn ${snap.turn}`,
        text: `${top.name} now leads with ${top.cities} cities.`});
      leader = top.name;
    }
  }
  // Things the snapshots can miss (a city founded and razed within one turn) or can't see (units killed),
  // from the game's own reports to the agents. Shown on the turn after the report, like the agents' lines.
  const cityAt = (name: string, turn: number) => [...timeline].reverse().find(s => s.turn <= turn + 1 && s.cities.some(c => c.name === name))?.cities.find(c => c.name === name);
  const nationOf = (adjective: string) => {
    const contact = (opts.reports ?? []).map(r => /made contact with the (\w+), ruled by (.+)\./.exec(r.text)).find(m => m && adjective.slice(0, 4) === m[1]!.slice(0, 4));
    return contact?.[2];
  };
  for (const r of opts.reports ?? []) {
    const turn = r.turn + 1, src = `${r.source} (game report to ${r.leader})`;
    let m = /^(.+) has been destroyed by (.+)\.$/.exec(r.text);
    if (m) {
      const [, city, by] = m as unknown as [string, string, string];
      if (news.some(n => n.kind === 'destroyed' && n.text.startsWith(`${city},`) && Math.abs(n.turn - turn) <= 1)) continue;
      const where = cityAt(city, r.turn);
      add({turn, kind: 'destroyed', actors: [by, r.leader], cpu: isCpu(by), source: src, focus: where && {x: where.x, y: where.y},
        text: `${by} razes ${poss(r.leader)} city ${city}.`});
      continue;
    }
    m = /^Your (?:\w+ )?(\w[\w ]*?)\s+lost to an attack by the (\w+) (?:\w+ )?(\w[\w ]*?)\s*\.$/.exec(r.text);
    if (m) {
      const [, unit, adjective, attacker] = m as unknown as [string, string, string, string];
      const by = nationOf(adjective);
      add({turn, kind: 'killed', actors: [by ?? adjective, r.leader], cpu: by ? isCpu(by) : true, source: src,
        text: `${r.leader} loses ${aUnit(unit)} to ${by ? poss(by) : `the ${adjective}`} ${attacker}.`});
      continue;
    }
    m = /^Your (?:\w+ )?(\w[\w ]*?)\s+survived the pathetic attack from the (\w+) (?:\w+ )?(\w[\w ]*?)\s*\.$/.exec(r.text);
    if (m) {
      const [, unit, adjective, attacker] = m as unknown as [string, string, string, string];
      const by = nationOf(adjective);
      add({turn, kind: 'repelled', actors: [r.leader, by ?? adjective], cpu: by ? isCpu(by) : true, source: src,
        text: `${poss(r.leader)} ${unit} holds off ${by ? poss(by) : `the ${adjective}`} ${attacker}.`});
      continue;
    }
    m = /^You have founded (.+)\.$/.exec(r.text);
    if (m && !news.some(n => n.kind === 'founded' && n.text.includes(` ${m![1]}.`) && n.actors[0] === r.leader && Math.abs(n.turn - turn) <= 1)) {
      const where = cityAt(m[1]!, r.turn);
      add({turn, kind: 'founded', actors: [r.leader], cpu: false, source: src, focus: where && {x: where.x, y: where.y}, text: `${r.leader} founds ${m[1]}.`});
    }
  }
  news.sort((a, b) => a.turn - b.turn);
  news.forEach((n, i) => { n.id = `n${i + 1}`; });
  return news;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const {readFile, writeFile, mkdir} = await import('node:fs/promises');
  const {join, resolve} = await import('node:path');
  const dir = resolve(process.argv[2] ?? '');
  const timeline = [...new Map((await readFile(join(dir, 'timeline.jsonl'), 'utf8')).split('\n').filter(Boolean)
    .map(l => JSON.parse(l) as NewsSnapshot).map(s => [s.turn, s])).values()];
  const scenario = JSON.parse(await readFile(join(dir, 'scenario.json'), 'utf8'));
  const events = (await readFile(join(dir, 'events.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map(l => JSON.parse(l));
  const news = worldNews(timeline, {agents: scenario.seats.map((s: {leader: string}) => s.leader), guardian: scenario.crown?.guardian, reports: reportsOf(events)});
  for (const n of news) console.log(`${n.id.padEnd(4)} turn ${String(n.turn).padStart(2)} ${n.cpu ? 'cpu  ' : 'agent'} ${n.kind.padEnd(10)} ${n.text}`);
  await mkdir(join(dir, 'video'), {recursive: true});
  await writeFile(join(dir, 'video', 'news.json'), JSON.stringify(news, null, 1));
}
