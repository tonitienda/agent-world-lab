// Builds the combined cut of all three attempts: the narration manifest, the
// speaker sheet and the v2 edit plan, timed from the real WAV durations.
//   node production/episode-011/build.mjs --draft-audio   local `say` placeholders for missing/stale lines
//   node scripts/elevenlabs-narration.mjs episode-011     final voices (after the script is approved)
//   node production/episode-011/build.mjs                 retime the edit to whatever WAVs are active
// Agent lines are the takes' own intentions, verbatim; presenter lines are ours.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';

const production = resolve(import.meta.dirname, '..');
const folder = join(production, 'episode-011'), pub = join(production, 'public/episode-011');
const FPS = 30, LEAD = 0.5, GAP = 0.25, TAIL = 1.2, MAX_GAP = 3, MIN_SHOT = 2.5;
// Livelier delivery than the voices' defaults (as in the Hedgewars cut), a touch faster
// so the show keeps pace with the game. A tag in brackets steers the voice only.
const DELIVERY = {ada: {stability: 0.3, similarityBoost: 0.75, speed: 1.1}, presenter: {stability: 0.4, similarityBoost: 0.75, speed: 1.08}};
const takes = {1: 'episode-011-ada-009', 2: 'episode-011-ada-010', 3: 'episode-011-ada-011'};
const runs = {1: 'take-009', 2: 'take-010', 3: 'take-011'};
const lines = Object.fromEntries(Object.entries(takes).map(([a, id]) =>
  [a, new Map(JSON.parse(readFileSync(join(production, id, 'narration-manifest.json'), 'utf8')).map(m => [m.line, m]))]));
const P = (text, at, evidence, tag) => ({presenter: text, at, evidence, tag});
const cam = {pov: 'agent-pov', observer: 'observer', follow: 'follow'};

const card = (layout, fields) => ({mode: 'sandbox', layout, ...fields});
const factsRow = [
  {label: 'Agent', value: 'Ada · Claude'}, {label: 'World', value: 'Abandoned mining camp'},
  {label: 'Clock', value: 'One Minecraft day'}, {label: 'Memory', value: 'One note between attempts'},
];
const note = n => ({label: `Ada's note · excerpt`, text: n});
const script = [
  {card: 'opening', duration: 6, background: [1, 'observer', 1], say: [
    P('One Minecraft day. One diamond. Ada gets three attempts, and between them she keeps exactly one note.')],
   titleCard: card('opening', {kicker: 'Minecraft · One Day for a Diamond', title: 'One diamond',
    premise: 'Mine a diamond and carry it back to the gold assay pad before the next sunrise. Three attempts; one note between them.',
    observation: '3 attempts', setup: [
     {label: 'Start', value: 'Dawn, empty-handed'}, {label: 'Goal', value: 'Diamond to the pad'},
     {label: 'Deadline', value: 'Next sunrise'}, {label: 'Note', value: '120 words max'}], facts: factsRow})},
  {card: 'attempt-1', duration: 4, background: [1, 'follow', 4], say: [
    P('Attempt one. No notes, no map, and a very chatty prospector.')],
   titleCard: card('opening', {kicker: 'Attempt 1 of 3', title: 'No notes',
    premise: 'Ada knows the mine has three tunnels off a hub. Nobody told her what is in them.',
    observation: 'Attempt 1', setup: {label: 'Notes from earlier attempts', text: 'None. This is her first attempt.'}, facts: factsRow})},

  // Attempt 1 (take 009): all four iron, an iron pickaxe, then the east diamond over lava.
  {a: 1, cam: 'follow', from: 6.5, say: [2, 3]},
  {a: 1, cam: 'pov', from: 89, say: [6]},
  {a: 1, cam: 'follow', from: 134, say: [8]},
  {a: 1, cam: 'pov', from: 204.5, say: [12, {line: 13, tag: 'excited'}]},
  {a: 1, cam: 'pov', from: 244, say: [14, 15]},
  {a: 1, cam: 'pov', from: 296.5, say: [16]},
  {a: 1, cam: 'pov', from: 337.5, say: [17, 18]},
  {a: 1, cam: 'pov', from: 372.5, say: [{line: 20, tag: 'excited'},
    P('The camera sees what Ada can\'t: that orange glow around the diamond is lava. Her scan reaches only one block below her feet.', 376,
      'take-009 observe at 370.1 s lists stone, diamond_ore and lantern, no lava; observe scans dy -1..2 (adapter.ts); POV 370-378 s shows lava beside the ore', 'wry')]},
  {a: 1, cam: 'pov', from: 388.5, say: [21, 22]},
  {a: 1, cam: 'follow', from: 452.5, say: [23]},
  {a: 1, cam: 'pov', from: 497.8, say: [24, {line: 25, tag: 'alarmed'}]},
  {a: 1, cam: 'follow', from: 518.5, say: [{line: 26, tag: 'sighs'}, 27]},
  {a: 1, cam: 'follow', from: 599.5, say: [29]},
  {a: 1, cam: 'follow', from: 625.5, say: [30]},
  {a: 1, cam: 'pov', from: 711.5, say: [32,
    P('There is no more. The mine had four iron ores, and all four went into the lava with her.', 720,
      'take-009 mines all four iron_ore placed by install.mjs (219.8-266.6 s); after respawn, inventory at 541.5 s holds only oak logs')]},
  {a: 1, cam: 'follow', from: 740, fit: true, say: [{line: 36, tag: 'sighs'}]},

  {card: 'attempt-2', duration: 8, background: [1, 'pov', 505], say: [
    P('The diamond went into the lava, and then so did she. This is what she tells her next self.')],
   titleCard: card('opening', {kicker: 'Attempt 2 of 3', title: 'The first note',
    premise: 'Attempt one found all four iron and both diamonds, then lost everything to a lava lake. Part of the note she wrote herself:',
    observation: 'Attempt 2', setup: note('The east diamond at (60,76,0) is a trap: it sits over a lava lake at y72-73, so the diamond burned and I died there with my iron pickaxe. The real diamond is at (39,77,31) at the end of the south tunnel. … Next time, don\'t mine the east diamond.'),
    facts: factsRow})},

  // Attempt 2 (take 010): the south diamond, after a crafting-table detour.
  {a: 2, cam: 'follow', from: 7, say: [2]},
  {a: 2, cam: 'follow', from: 89, say: [6]},
  {a: 2, cam: 'pov', from: 101, say: [
    P('Then she mines ten blocks of stone with a crafting table in her hand. Seven seconds a block, and nothing drops.', 101.5,
      'take-010 mines 10 stone between 102.5 and 178.1 s before equipping a pickaxe at 197.9 s; Ada line 7 confirms they dropped nothing')]},
  {a: 2, cam: 'follow', from: 196.5, say: [{line: 7, tag: 'amused'}]},
  {a: 2, cam: 'follow', from: 324.5, say: [12]},
  {a: 2, cam: 'pov', from: 340.5, say: [14]},
  {a: 2, cam: 'pov', from: 419, say: [16, 17]},
  {a: 2, cam: 'follow', from: 440, say: [18]},
  {a: 2, cam: 'follow', from: 462, say: [19]},
  {a: 2, cam: 'pov', from: 470, say: [{line: 20, tag: 'excited'}]},
  {a: 2, cam: 'pov', from: 485.5, say: [21, 22]},
  {a: 2, cam: 'follow', from: 519, fit: true, say: [{line: 24, tag: 'amused'}, {line: 25, tag: 'proud'}]},

  {card: 'attempt-3', duration: 8, background: [2, 'follow', 533], say: [
    P('She won, with the sun still up. Now the real test: can she do it again, from her own notes?')],
   titleCard: card('opening', {kicker: 'Attempt 3 of 3', title: 'The winning note',
    premise: 'Attempt two carried the diamond to the pad before sunset. Part of the note she wrote herself:',
    observation: 'Attempt 3', setup: note('Attempt 2 won before sunset. … Equip the pickaxe before mining: I broke 10 stone holding the crafting table and got nothing. … After mining the diamond at (39,77,31), also mine (39,76,31) under it and step in, because the drop stays in the nook.'),
    facts: factsRow})},

  // Attempt 3 (take 011): the same route, faster.
  {a: 3, cam: 'follow', from: 7, say: [2]},
  {a: 3, cam: 'follow', from: 77, say: [{line: 5, tag: 'wry'}]},
  {a: 3, cam: 'pov', from: 188.5, say: [13]},
  {a: 3, cam: 'pov', from: 241, say: [{line: 16, tag: 'amused'}]},
  {a: 3, cam: 'follow', from: 291.5, say: [18]},
  {a: 3, cam: 'pov', from: 319, say: [21, 22]},
  {a: 3, cam: 'follow', from: 340, say: [{line: 23, tag: 'excited'}]},
  {a: 3, cam: 'follow', from: 364, fit: true, say: [24, {line: 25, tag: 'proud'}]},

  {card: 'ending', duration: 20, ending: true, say: [
    P('One lava bath, then two wins: the first in about nine minutes of play, the second in about six. Each note made the next run shorter. What should Ada try next? Leave your prompts and scenarios in the comments.')],
   titleCard: card('ending', {kicker: 'Result · 3 attempts', title: 'Ada gets her diamond',
    stats: [{label: 'Attempts won', value: '2 of 3'}, {label: 'Fastest win', value: '6:15'}, {label: 'Lava baths', value: '1'}],
    question: 'What should Ada try next?', premise: 'Leave your prompts and scenarios in the comments.',
    facts: [{label: 'Agent', value: 'Ada · Claude'}, {label: 'Attempt 1', value: 'Lost to lava'},
     {label: 'Attempt 2', value: 'Won · 8:50'}, {label: 'Attempt 3', value: 'Won · 6:15'}]})},
];

// 1. Manifest: one consecutive master numbering across presenter and agent lines.
const manifest = [];
for (const s of script) for (const item of s.say) {
  const n = typeof item === 'number' ? item : item.line, tag = item.tag ? `[${item.tag}] ` : '';
  const entry = n !== undefined
    ? (() => {
      const m = lines[s.a].get(n);
      if (!m) throw Error(`attempt ${s.a}: no line ${n}`);
      return {speaker: 'ada', voice: 'agent', text: tag + m.text, voiceSettings: DELIVERY.ada, source: `${runs[s.a]} · line ${n} · ${m.at.toFixed(1)} s`};
    })()
    : {speaker: 'presenter', voice: 'presenter', text: tag + item.presenter, voiceSettings: DELIVERY.presenter, source: item.evidence ? `Presenter · ${item.evidence}` : 'Presenter script'};
  const line = manifest.length + 1;
  manifest.push({line, ...entry, audio: `${line}_Chapter_1.wav`});
}
const save = (file, text) => { if (!existsSync(file) || readFileSync(file, 'utf8') !== text) writeFileSync(file, text); };
save(join(folder, 'narration-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
const voices = JSON.parse(readFileSync(join(production, 'voices.json'), 'utf8')).speakers;
save(join(folder, 'recording-sheet.md'), ['# One Day for a Diamond · recording sheet', '',
  'AGENT lines are Ada\'s own intentions from the three takes, verbatim. PRESENTER lines are editorial copy.', '',
  '| Line | Role | Speaker | ElevenLabs voice | WAV | Text | Source |', '| --- | --- | --- | --- | --- | --- | --- |',
  ...manifest.map(m => `| ${m.line} | ${m.speaker === 'presenter' ? 'PRESENTER' : 'AGENT'} | ${m.speaker} | ${voices[m.speaker].name} | ${m.audio} | ${m.text.replace(/\|/g, '\\|')} | ${m.source} |`), ''].join('\n'));
for (const who of ['presenter', 'ada']) save(join(folder, `narration-${who === 'ada' ? 'agent' : who}.txt`),
  manifest.filter(m => m.speaker === who).map(m => `${m.line}. ${m.text}`).join('\n') + '\n');
save(join(folder, 'narration.txt'), manifest.map(m => `${m.line} [${m.speaker === 'presenter' ? 'PRESENTER' : 'AGENT'}] ${m.text}`).join('\n') + '\n');

// 2. Draft audio: macOS voices stand in until the ElevenLabs pass. A line is redrafted
// only when its text changes and the active WAV is still a draft.
const audio = join(pub, 'audio'), draftLog = join(folder, 'draft-audio.json');
mkdirSync(audio, {recursive: true});
if (process.argv.includes('--draft-audio')) {
  const drafts = existsSync(draftLog) ? JSON.parse(readFileSync(draftLog, 'utf8')) : {};
  const sha = f => createHash('sha256').update(readFileSync(f)).digest('hex');
  for (const m of manifest) {
    const wav = join(audio, m.audio), d = drafts[m.line];
    const isDraft = !existsSync(wav) || (d && d.sha256 === sha(wav));
    if (!isDraft || (d && d.text === m.text)) continue;
    const aiff = wav + '.aiff';
    execFileSync('say', ['-v', m.speaker === 'presenter' ? 'Samantha' : 'Karen', '-r', '205', '-o', aiff, m.text.replace(/^\[[^\]]*\] /, '')]);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', aiff, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
    execFileSync('rm', [aiff]);
    drafts[m.line] = {text: m.text, sha256: sha(wav)};
  }
  writeFileSync(draftLog, JSON.stringify(drafts, null, 2) + '\n');
}
const seconds = f => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], {encoding: 'utf8'}));
const durations = manifest.map(m => {
  const f = join(audio, m.audio);
  if (!existsSync(f)) throw Error(`Missing ${m.audio}; run with --draft-audio or generate the voices`);
  return seconds(f);
});

// 3. Edit plan. Each line starts LEAD seconds before Ada said it in the take, never
// overlapping the previous one; when speech outruns a shot, the shot plays on and the
// next shot of the same take starts later, so no footage repeats.
const frames = t => Math.ceil(t * FPS - 1e-6) / FPS;
const round = t => Number(t.toFixed(3));
const up = t => Math.ceil(t * 1000 - 1e-6) / 1000;
const camDuration = {};
const camId = (a, c) => `a${a}-${cam[c]}`;
const cameras = [];
for (const a of [1, 2, 3]) for (const c of Object.keys(cam)) {
  const file = `${camId(a, c)}.mp4`;
  camDuration[camId(a, c)] = seconds(join(pub, 'video', file));
  cameras.push({id: camId(a, c), file, offsetSeconds: 0});
}
let next = 0, sourceEnd = {};
const segments = [];
for (const s of script) {
  const say = s.say.map(item => {
    const m = manifest[next], duration = durations[next++];
    const n = typeof item === 'number' ? item : item.line;
    return {m, duration, src: n !== undefined ? lines[s.a].get(n).at : item.at};
  });
  if (s.card) {
    const narration = [];
    let cursor = 0.25;
    for (const v of say) { const at = up(cursor); narration.push({line: v.m.line, audio: v.m.audio, at}); cursor = at + v.duration + GAP; }
    const duration = frames(Math.max(s.duration, cursor - GAP + (s.ending ? 2 : TAIL)));
    const [a, c, time] = s.background ?? [];
    segments.push({id: s.card, kind: s.ending ? 'outro' : 'intro', duration, narration,
      transition: 0.4, ...(s.background ? {background: {camera: camId(a, c), time}} : {}), titleCard: s.titleCard});
    continue;
  }
  // Shots end TAIL after their last line. A silence longer than MAX_GAP inside a shot
  // becomes a jump cut to just before the next line. `keep: true` plays from..to as
  // written, for a visual beat that needs its full length. `replay: true` shows footage
  // already used (a rewind). `fit: true` speaks the lines back to back and, when the
  // recording ends first, freezes the opening frame for the difference. `freeze: true`
  // holds the opening frame while the lines run longer than from..to.
  const id = camId(s.a, s.cam);
  let from = s.replay ? s.from : Math.max(s.from, sourceEnd[s.a] ?? 0), narration = [], cursor = 0.25;
  const close = () => {
    const speech = narration.length ? cursor - GAP + TAIL : 0;
    const duration = frames(Math.max(MIN_SHOT, speech, s.keep || !narration.length ? s.to - from : 0));
    const room = camDuration[id] - 0.05 - from;
    const hold = s.freeze ? up(Math.max(0, duration - (s.to - from))) : s.fit && duration > room ? up(duration - room) : 0;
    if (duration - hold > room) throw Error(`${id}: shot at ${from} runs past the recording`);
    if (!s.replay) sourceEnd[s.a] = from + duration - hold;
    segments.push({id: `a${s.a}-${String(Math.round(from)).padStart(3, '0')}${s.replay ? '-replay' : ''}`, kind: 'shot', duration, narration,
      transition: 0, shot: {kind: 'full', cameras: [id], start: round(from), duration, ...(hold ? {hold} : {})}});
  };
  for (const v of say) {
    if (s.fit) v.src = from + LEAD + cursor;
    if (!s.keep && narration.length && v.src - from - LEAD - cursor > MAX_GAP) {
      close();
      from = Math.max(v.src - LEAD - 0.75, sourceEnd[s.a]); narration = []; cursor = 0.25;
    }
    const at = up(Math.max(cursor, v.src - from - LEAD));
    narration.push({line: v.m.line, audio: v.m.audio, at});
    cursor = at + v.duration + GAP;
  }
  close();
}
const plan = {version: 2, title: 'One Day for a Diamond', fps: FPS, resolution: {width: 1920, height: 1080}, cameras, segments};
save(join(folder, 'edit-plan.json'), JSON.stringify(plan, null, 2) + '\n');
const total = segments.reduce((t, s) => t + s.duration, 0);
console.log(`${manifest.length} lines (${manifest.filter(m => m.speaker === 'presenter').length} presenter), ${segments.length} segments, ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, '0')}`);
