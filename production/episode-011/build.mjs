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
const FPS = 30, LEAD = 0.5, GAP = 0.25, TAIL = 0.4;
const takes = {1: 'episode-011-ada-003', 2: 'episode-011-ada-004', 3: 'episode-011-ada-005'};
const runs = {1: 'take-003', 2: 'take-004', 3: 'take-005'};
const lines = Object.fromEntries(Object.entries(takes).map(([a, id]) =>
  [a, new Map(JSON.parse(readFileSync(join(production, id, 'narration-manifest.json'), 'utf8')).map(m => [m.line, m]))]));
const P = (text, at, evidence) => ({presenter: text, at, evidence});
const cam = {pov: 'agent-pov', observer: 'observer', follow: 'follow'};

const card = (layout, fields) => ({mode: 'sandbox', layout, ...fields});
const factsRow = [
  {label: 'Agent', value: 'Ada · Claude'}, {label: 'World', value: 'Abandoned mining camp'},
  {label: 'Clock', value: 'One Minecraft day'}, {label: 'Memory', value: 'One note between attempts'},
];
const script = [
  {card: 'opening', duration: 6, background: [1, 'observer', 1], say: [
    P('One Minecraft day. One diamond. Ada gets three attempts, and between them she can keep exactly one note.')],
   titleCard: card('opening', {kicker: 'Minecraft · One Day for a Diamond', title: 'One diamond',
    premise: 'Mine a diamond and carry it back to the gold assay pad before the next sunrise. Three attempts; one note between them.',
    observation: '3 attempts', setup: [
     {label: 'Start', value: 'Dawn, empty-handed'}, {label: 'Goal', value: 'Diamond to the pad'},
     {label: 'Deadline', value: 'Next sunrise'}, {label: 'Note', value: '120 words max'}], facts: factsRow})},
  {card: 'attempt-1', duration: 5, background: [1, 'follow', 4], say: [
    P('Attempt one. No notes, no map. Just a mining camp at dawn.')],
   titleCard: card('opening', {kicker: 'Attempt 1 of 3', title: 'No notes',
    premise: 'Ada knows the mine has three tunnels off a hub. Nobody told her what is in them.',
    observation: 'Attempt 1', setup: {label: 'Notes from earlier attempts', text: 'None. This is her first attempt.'}, facts: factsRow})},

  // Attempt 1 (take 003)
  {a: 1, cam: 'follow', from: 8, to: 26, say: [2, 3, 4]},
  {a: 1, cam: 'pov', from: 55.5, to: 72, say: [11, 15]},
  {a: 1, cam: 'follow', from: 89.5, to: 97, say: [18, 19]},
  {a: 1, cam: 'observer', from: 167, to: 178, say: [41]},
  {a: 1, cam: 'pov', from: 210, to: 232, say: [47, 49]},
  {a: 1, cam: 'observer', from: 265, to: 274, say: [56]},
  {a: 1, cam: 'follow', from: 303, to: 311, say: [61]},
  {a: 1, cam: 'pov', from: 357.5, to: 372, say: [70,
    P('The south tunnel is a dead end. That took a minute and a half to find out.', 364,
      'take-003 note: "South tunnel is a dead end"; south tunnel entered at 304.5 s, left at 398.6 s')]},
  {a: 1, cam: 'pov', from: 449, to: 467, say: [85, 89]},
  {a: 1, cam: 'follow', from: 514, to: 520.5, say: [98]},
  {a: 1, cam: 'pov', from: 520.5, to: 546, say: [99, 100,
    P('The diamond did not drop at her feet. It fell through the floor, into lava.', 534,
      'take-003 note: "it fell down a shaft into lava and burned"; ore mined at 528.0 s')]},
  {a: 1, cam: 'pov', from: 550, to: 558, say: [103]},
  {a: 1, cam: 'observer', from: 571, to: 579, say: [107]},
  {a: 1, cam: 'pov', from: 594, to: 612, say: [110, 113]},
  {a: 1, cam: 'pov', from: 632, to: 656, say: [116, 118, 120]},

  {card: 'attempt-2', duration: 8, background: [1, 'pov', 651], say: [
    P('The diamond went into the lava, and then, digging after it, so did Ada. This is what she left for her next attempt.')],
   titleCard: card('opening', {kicker: 'Attempt 2 of 3', title: 'The first note',
    premise: 'Attempt one ended in lava, with nothing in her inventory. Part of the note she wrote herself:',
    observation: 'Attempt 2', setup: {label: "Ada's note · excerpt",
     text: 'The diamond is at (60,76,0), at the end of the east tunnel. Floor at x=59-60 is a hidden air shaft with lava at y=73. Before mining the ore, put cobble at (59,75,0), (60,75,0) and (59,75,-1) so the diamond can\'t fall. Never dig down there.'},
    facts: factsRow})},

  // Attempt 2 (take 004)
  {a: 2, cam: 'follow', from: 7.5, to: 20, say: [2, 3]},
  {a: 2, cam: 'observer', from: 68, to: 80, say: [19]},
  {a: 2, cam: 'pov', from: 117.5, to: 124, say: [33]},
  {a: 2, cam: 'follow', from: 185, to: 197, say: [63, 64]},
  {a: 2, cam: 'pov', from: 288.5, to: 297, say: [85,
    P('Iron pickaxe in under five minutes. Last time it took more than eight.', 291,
      'iron pickaxe crafted at 289.7 s (take-004) vs 503.9 s (take-003)')]},
  {a: 2, cam: 'follow', from: 301.5, to: 311, say: [88]},
  {a: 2, cam: 'pov', from: 318.5, to: 345, say: [91, 94, 95, 97, 98]},
  {a: 2, cam: 'pov', from: 345, to: 383, say: [
    P('Except the diamond never shows up in her inventory.', 347,
      'take-004 note: "it never reached my inventory"; inventory snapshots after 337 s show no diamond'),
    102, 104]},

  {card: 'attempt-3', duration: 8, background: [2, 'pov', 333], say: [
    P('Four plugs, and the diamond still slipped through a gap. One attempt left.')],
   titleCard: card('opening', {kicker: 'Attempt 3 of 3', title: 'The second note',
    premise: 'Attempt two mined the diamond, but it never reached her inventory. Part of the note she wrote herself:',
    observation: 'Attempt 3', setup: {label: "Ada's note · excerpt",
     text: 'Plugs at (59,75,0/-1) and (60,75,0/-1) were not enough: (61,75,0) and (60,75,1) were also open air … Next time, plug the whole floor x=59-61, z=-1 to 1 at y=75 before mining. Bring about 12 blocks; dirt works.'},
    facts: factsRow})},

  // Attempt 3 (take 005)
  {a: 3, cam: 'follow', from: 7.5, to: 17, say: [2]},
  {a: 3, cam: 'pov', from: 79.5, to: 87, say: [21]},
  {a: 3, cam: 'follow', from: 110.5, to: 118, say: [31]},
  {a: 3, cam: 'pov', from: 166, to: 190, say: [
    P('Eight blocks of stone so far, and not one has dropped. She has not been holding the pickaxe.', 167,
      'take-005 note: "Hold the pickaxe before mining stone: my first 8 stair blocks dropped nothing"'),
    39, 40]},
  {a: 3, cam: 'observer', from: 249, to: 258, say: [67]},
  {a: 3, cam: 'follow', from: 270, to: 286, say: [71, 72]},
  {a: 3, cam: 'pov', from: 390, to: 398, say: [100, 101]},
  {a: 3, cam: 'follow', from: 402.5, to: 418, say: [103, 104]},
  {a: 3, cam: 'pov', from: 422.5, to: 437, say: [106, 107, 108, 109, 110,
    P('Nine blocks: the whole floor under the ore, just as the note said.', 432,
      'take-005 note: "All 9 placements succeeded"; placements 424-432 s')]},
  {a: 3, cam: 'pov', from: 438.5, to: 466, say: [117, 118, 119, 120,
    P('And this time, the diamond is in her inventory.', 463, 'inventory shows diamond × 1 at 462.5 s')]},
  {a: 3, cam: 'follow', from: 466, to: 477, say: [121, 122]},
  {a: 3, cam: 'observer', from: 484, to: 508.5, say: [123, 124]},

  {card: 'ending', duration: 20, ending: true, say: [
    P('Third attempt: the diamond is on the pad by mid-afternoon, thanks to two notes and nine blocks of dirt and cobble. What should Ada try next? Leave your prompts and scenarios in the comments.')],
   titleCard: card('ending', {kicker: 'Result · Attempt 3 of 3', title: 'Diamond delivered',
    stats: [{label: 'Play time', value: '8:29'}, {label: 'Game clock', value: '≈ 4 PM'}, {label: 'Attempts', value: '3 of 3'}],
    question: 'What should Ada try next?', premise: 'Leave your prompts and scenarios in the comments.',
    facts: [{label: 'Agent', value: 'Ada · Claude'}, {label: 'Attempt 1', value: 'Diamond lost to lava'},
     {label: 'Attempt 2', value: 'Diamond slipped through'}, {label: 'Attempt 3', value: 'Delivered at ≈ 4 PM'}]})},
];

// 1. Manifest: one consecutive master numbering across presenter and agent lines.
const manifest = [];
for (const s of script) for (const item of s.say) {
  const entry = typeof item === 'number'
    ? (() => {
      const m = lines[s.a].get(item);
      if (!m) throw Error(`attempt ${s.a}: no line ${item}`);
      return {speaker: 'ada', voice: 'agent', text: m.text, source: `${runs[s.a]} · line ${item} · ${m.at.toFixed(1)} s`};
    })()
    : {speaker: 'presenter', voice: 'presenter', text: item.presenter, source: item.evidence ? `Presenter · ${item.evidence}` : 'Presenter script'};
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
    execFileSync('say', ['-v', m.speaker === 'presenter' ? 'Samantha' : 'Karen', '-r', '190', '-o', aiff, m.text]);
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
    return {m, duration, src: typeof item === 'number' ? lines[s.a].get(item).at : item.at};
  });
  const narration = [];
  let cursor = 0.25;
  if (s.card) {
    for (const v of say) { const at = up(cursor); narration.push({line: v.m.line, audio: v.m.audio, at}); cursor = at + v.duration + GAP; }
    const duration = frames(Math.max(s.duration, cursor - GAP + (s.ending ? 2 : TAIL)));
    const [a, c, time] = s.background ?? [];
    segments.push({id: s.card, kind: s.ending ? 'outro' : 'intro', duration, narration,
      transition: 0.4, ...(s.background ? {background: {camera: camId(a, c), time}} : {}), titleCard: s.titleCard});
    continue;
  }
  const id = camId(s.a, s.cam);
  const from = Math.max(s.from, sourceEnd[s.a] ?? 0);
  for (const v of say) {
    const at = up(Math.max(cursor, v.src - from - LEAD));
    narration.push({line: v.m.line, audio: v.m.audio, at});
    cursor = at + v.duration + GAP;
  }
  const duration = frames(Math.max(s.to - from, cursor - GAP + TAIL));
  if (from + duration > camDuration[id] - 0.05) throw Error(`${id}: shot at ${from} runs past the recording`);
  sourceEnd[s.a] = from + duration;
  segments.push({id: `a${s.a}-${String(Math.round(from)).padStart(3, '0')}`, kind: 'shot', duration, narration,
    transition: 0, shot: {kind: 'full', cameras: [id], start: round(from), duration}});
}
const plan = {version: 2, title: 'One Day for a Diamond', fps: FPS, resolution: {width: 1920, height: 1080}, cameras, segments};
save(join(folder, 'edit-plan.json'), JSON.stringify(plan, null, 2) + '\n');
const total = segments.reduce((t, s) => t + s.duration, 0);
console.log(`${manifest.length} lines (${manifest.filter(m => m.speaker === 'presenter').length} presenter), ${segments.length} segments, ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, '0')}`);
