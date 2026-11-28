// One Day for a Diamond: verifier for episode-011 (revision diamond-day-v1).
// Reads the installed world through a Mineflayer connection as the scenario player.
// It never edits blocks, teleports or changes player state. Path checks are PLANNED with
// mineflayer-pathfinder (walk-only movements) and are not executed.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.EMERGENCE_REPO;
const SCENARIO_DIR = process.env.EMERGENCE_SCENARIO_DIR;
const REPORT_PATH = process.env.EMERGENCE_VALIDATION_REPORT;
const HOST = '127.0.0.1';
const PORT = Number(process.env.MC_PORT ?? 25565);
const PLAYER = process.env.AGENT_ID ?? 'emergence-player';
const VERSION = '1.21.4';
const VOL = { x1: -24, y1: 60, z1: -40, x2: 72, y2: 125, z2: 40 };
const SPAWN = { x: 0.5, y: 96, z: 0.5 };
const TARGET_KEY = 'assay-pad';
const TARGET = { x: -7.5, y: 96, z: 0.5 };
const REQUIRED_CAPS = ['observe', 'move_to', 'mine', 'place', 'craft', 'smelt'];
const TIME_TOLERANCE = 2400;

const TREES = [[6, -9], [10, -5], [-4, 11]];
const COAL = [[34, 77, -4], [34, 77, -3], [34, 77, 2], [34, 77, 3]];
const IRON = [[41, 77, -12], [41, 77, -13], [39, 77, -25], [40, 77, -25]];
const DIAMONDS = [[60, 76, 0], [39, 77, 31]];

const COMMON = new Set(['air', 'cave_air', 'stone', 'dirt', 'grass_block', 'lava', 'cobblestone', 'coarse_dirt',
  'gravel', 'andesite', 'stone_bricks', 'cracked_stone_bricks', 'gold_block', 'emerald_block', 'oak_log',
  'coal_ore', 'iron_ore', 'diamond_ore']);
const TRACKED = new Set(['diamond_ore', 'iron_ore', 'coal_ore', 'oak_log', 'lava', 'lantern', 'water']);
const FORBIDDEN = new Set(['water', 'bubble_column', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass', 'chest',
  'trapped_chest', 'barrel', 'ender_chest', 'hopper', 'dispenser', 'dropper', 'furnace', 'blast_furnace', 'smoker',
  'crafting_table', 'brewing_stand', 'decorated_pot', 'chiseled_bookshelf', 'crafter', 'spawner', 'trial_spawner',
  'vault', 'suspicious_sand', 'suspicious_gravel', 'bedrock', 'barrier', 'command_block', 'chain_command_block',
  'repeating_command_block', 'structure_block', 'jigsaw', 'end_portal_frame', 'end_portal', 'reinforced_deepslate',
  'light', 'raw_iron_block', 'iron_block', 'diamond_block', 'iron_bars', 'iron_door', 'iron_trapdoor', 'anvil',
  'chipped_anvil', 'damaged_anvil', 'cauldron', 'water_cauldron', 'lava_cauldron', 'powder_snow_cauldron', 'ladder',
  'scaffolding']);
const ALLOWED_ORES = new Set(['coal_ore', 'iron_ore', 'diamond_ore']);

function isForbidden(n) {
  return FORBIDDEN.has(n) || n.endsWith('shulker_box') || (n.endsWith('_ore') && !ALLOWED_ORES.has(n));
}
function isLogName(n) {
  return n.endsWith('_log') || n.endsWith('_wood') || n.endsWith('_stem') || n.endsWith('_hyphae');
}

const CATS = ['spawn', 'target', 'resources', 'capabilities', 'recorder'];
const state = Object.fromEntries(CATS.map((c) => [c, { ran: false, ok: true }]));
const evidence = [];
let fatal = null;

function check(cat, cond, msg) {
  state[cat].ran = true;
  if (!cond) state[cat].ok = false;
  evidence.push(`${cond ? 'PASS' : 'FAIL'} [${cat}] ${msg}`);
  return Boolean(cond);
}

const key = (x, y, z) => `${x},${y},${z}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withDeadline(promise, ms, label) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

async function waitFor(predicate, ms, label, interval = 200) {
  const start = Date.now();
  for (;;) {
    let value = false;
    try { value = predicate(); } catch { value = false; }
    if (value) return;
    if (Date.now() - start > ms) throw new Error(`${label} not reached within ${ms} ms`);
    await sleep(interval);
  }
}

function waitForSpawn(b) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      b.removeListener('spawn', onSpawn);
      b.removeListener('kicked', onKicked);
      b.removeListener('end', onEnd);
      b.removeListener('error', onError);
    };
    const onSpawn = () => { cleanup(); resolve(); };
    const onKicked = (reason) => { cleanup(); reject(new Error(`kicked before spawn: ${JSON.stringify(reason)}`)); };
    const onEnd = (reason) => { cleanup(); reject(new Error(`connection ended before spawn: ${reason}`)); };
    const onError = (err) => { cleanup(); reject(err); };
    b.once('spawn', onSpawn);
    b.once('kicked', onKicked);
    b.once('end', onEnd);
    b.once('error', onError);
  });
}

async function closeBot(b) {
  if (!b) return;
  await new Promise((resolve) => {
    let finished = false;
    let timer = null;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      try { b.end('verify forced close'); } catch { /* already closed */ }
      finish();
    }, 5000);
    b.once('end', finish);
    try { b.quit('verify complete'); } catch { finish(); }
  });
}

let bot = null;
let Vec3 = null;

function blockAt(x, y, z) { return bot.blockAt(new Vec3(x, y, z)); }
function nameAt(x, y, z) { const b = blockAt(x, y, z); return b ? b.name : 'unloaded'; }
function isAirName(n) { return n === 'air' || n === 'cave_air' || n === 'void_air'; }
function props(b) { try { return b.getProperties() ?? {}; } catch { return {}; } }
const airPred = (b) => Boolean(b) && isAirName(b.name);
const solidPred = (b) => Boolean(b) && b.boundingBox === 'block';
const namePred = (n) => (b) => Boolean(b) && b.name === n;

function checkBox(cat, label, x1, y1, z1, x2, y2, z2, predicate, describe) {
  let bad = 0;
  let total = 0;
  let first = null;
  for (let x = x1; x <= x2; x += 1) {
    for (let y = y1; y <= y2; y += 1) {
      for (let z = z1; z <= z2; z += 1) {
        total += 1;
        const b = blockAt(x, y, z);
        if (!predicate(b)) {
          bad += 1;
          if (!first) first = `${key(x, y, z)}=${b ? b.name : 'unloaded'}`;
        }
      }
    }
  }
  return check(cat, bad === 0, `${label}: ${total - bad}/${total} ${describe}${first ? `; first mismatch ${first}` : ''}`);
}

async function scanVolume() {
  const v = new Vec3(0, 0, 0);
  const counts = new Map();
  const where = new Map();
  let unloaded = 0;
  let total = 0;
  let waterloggedCount = 0;
  const waterlogged = [];
  let nonPersistentLeaves = 0;
  for (let x = VOL.x1; x <= VOL.x2; x += 1) {
    for (let z = VOL.z1; z <= VOL.z2; z += 1) {
      for (let y = VOL.y1; y <= VOL.y2; y += 1) {
        v.x = x; v.y = y; v.z = z;
        total += 1;
        const b = bot.blockAt(v);
        if (!b) { unloaded += 1; continue; }
        const n = b.name;
        counts.set(n, (counts.get(n) ?? 0) + 1);
        if (TRACKED.has(n) || isForbidden(n) || isLogName(n)) {
          let list = where.get(n);
          if (!list) { list = []; where.set(n, list); }
          if (list.length < 400) list.push([x, y, z]);
        }
        if (n === 'oak_leaves') {
          if (String(props(b).persistent) !== 'true') nonPersistentLeaves += 1;
        } else if (!COMMON.has(n)) {
          if (String(props(b).waterlogged) === 'true') {
            waterloggedCount += 1;
            if (waterlogged.length < 10) waterlogged.push(`${key(x, y, z)}=${n}`);
          }
        }
      }
    }
    await new Promise((r) => setImmediate(r));
  }
  return { counts, where, unloaded, total, waterloggedCount, waterlogged, nonPersistentLeaves };
}

async function planPath(movements, start, goal) {
  const gen = bot.pathfinder.getPathFromTo(movements, start, goal, { timeout: 30000 });
  let result = null;
  const began = Date.now();
  for (;;) {
    const step = gen.next();
    if (step.done) break;
    result = step.value.result;
    if (result.status !== 'partial') break;
    if (Date.now() - began > 45000) break;
    await new Promise((r) => setImmediate(r));
  }
  return result;
}

const near = (a, b, eps = 0.01) => typeof a === 'number' && Math.abs(a - b) <= eps;

async function main() {
  check('recorder', Boolean(REPORT_PATH), `EMERGENCE_VALIDATION_REPORT is set (${REPORT_PATH ?? 'missing'})`);
  if (!REPO) throw new Error('EMERGENCE_REPO is not set');
  const require = createRequire(path.join(REPO, 'package.json'));
  const mineflayer = require('mineflayer');
  ({ Vec3 } = require('vec3'));
  let pf = null;
  try { pf = require('mineflayer-pathfinder'); } catch (e) { check('target', false, `mineflayer-pathfinder could not be loaded: ${e.message}`); }
  let mcData = null;
  try { mcData = require('minecraft-data')(VERSION); } catch { mcData = null; }

  const manifestPath = path.join(SCENARIO_DIR ?? '.', 'manifest.json');
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    check('recorder', true, `manifest.json parsed from ${manifestPath}`);
  } catch (e) {
    check('recorder', false, `manifest.json unreadable at ${manifestPath}: ${e.message}`);
  }
  if (manifest) {
    const s = manifest.spawn ?? {};
    check('recorder', near(s.x, SPAWN.x) && near(s.y, SPAWN.y) && near(s.z, SPAWN.z), `manifest spawn ${JSON.stringify(s)} matches (0.5, 96, 0.5)`);
    const t = manifest.targets?.[TARGET_KEY];
    check('recorder', Boolean(t) && near(t.x, TARGET.x) && near(t.y, TARGET.y) && near(t.z, TARGET.z), `manifest target ${TARGET_KEY} ${JSON.stringify(t)} matches (-7.5, 96, 0.5)`);
    check('recorder', manifest.install === 'implementation/install.mjs' && manifest.verify === 'implementation/verify.mjs', 'manifest install/verify paths are relative bundle files');
    const caps = Array.isArray(manifest.required_capabilities) ? manifest.required_capabilities : [];
    const missingCaps = REQUIRED_CAPS.filter((c) => !caps.includes(c));
    check('capabilities', missingCaps.length === 0, `manifest required_capabilities ${JSON.stringify(caps)} include ${REQUIRED_CAPS.join(', ')}${missingCaps.length ? `; missing ${missingCaps.join(', ')}` : ''}`);
  }

  bot = mineflayer.createBot({ host: HOST, port: PORT, username: PLAYER, version: VERSION, auth: 'offline', viewDistance: 'far' });
  bot.on('error', (e) => console.error(`[verify] bot error: ${e.message}`));
  // Mineflayer 4.39 maps the 1.21.4 difficulty packet wrongly (the protocol
  // already decodes it to a name, which it then looks up as an index), so
  // bot.game.difficulty stays undefined. Read the decoded packet directly.
  let packetDifficulty;
  bot._client.on('difficulty', (p) => {
    packetDifficulty = typeof p.difficulty === 'number' ? ['peaceful', 'easy', 'normal', 'hard'][p.difficulty] : p.difficulty;
  });
  const difficulty = () => bot.game?.difficulty ?? packetDifficulty;
  await withDeadline(waitForSpawn(bot), 60000, 'spawn');
  bot.physicsEnabled = false;
  if (!mcData) mcData = bot.registry;
  await waitFor(() => typeof bot.health === 'number' && typeof bot.food === 'number', 15000, 'health packet');
  await waitFor(() => bot.time && typeof bot.time.timeOfDay === 'number', 15000, 'time packet');
  try { await waitFor(() => Boolean(difficulty()), 15000, 'difficulty packet'); } catch { /* reported below */ }
  await sleep(3000);

  // Spawn and player state, read before anything else could change it.
  const p = bot.entity.position;
  check('spawn', Math.abs(p.x - SPAWN.x) < 0.3 && Math.abs(p.y - SPAWN.y) < 0.3 && Math.abs(p.z - SPAWN.z) < 0.3,
    `player position ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} vs spawn 0.5 96 0.5`);
  const dirX = -Math.sin(bot.entity.yaw);
  const dirZ = -Math.cos(bot.entity.yaw);
  check('spawn', dirX > 0.98 && Math.abs(bot.entity.pitch) < 0.2,
    `facing vector x=${dirX.toFixed(3)} z=${dirZ.toFixed(3)} pitch=${bot.entity.pitch.toFixed(3)} (east is x=+1)`);
  check('spawn', bot.game.gameMode === 'survival', `game mode ${bot.game.gameMode}`);
  check('spawn', bot.health >= 19.99 && bot.food >= 20, `health ${bot.health}, food ${bot.food}`);
  const items = bot.inventory.slots.filter(Boolean);
  check('spawn', items.length === 0, `inventory slots occupied: ${items.length}${items.length ? ' (' + items.map((i) => i.name).join(', ') + ')' : ''}`);
  check('spawn', difficulty() === 'easy', `difficulty ${difficulty()} (bot.game.difficulty ${bot.game.difficulty}, packet ${packetDifficulty})`);
  const tod = bot.time.timeOfDay;
  check('spawn', tod >= 0 && tod <= TIME_TOLERANCE, `timeOfDay ${tod} (installed as 0 with the clock stopped until the take starts; tolerance ${TIME_TOLERANCE})`);
  check('spawn', !bot.isRaining && !(bot.thunderState > 0), `weather clear (isRaining=${bot.isRaining}, thunderState=${bot.thunderState})`);
  evidence.push(`INFO [spawn] client-reported doDaylightCycle=${bot.time.doDaylightCycle}; gamerules themselves are not readable from the client`);

  // Chunk loading for the whole construction volume.
  const points = [];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  for (let cx = Math.floor(VOL.x1 / 16); cx <= Math.floor(VOL.x2 / 16); cx += 1) {
    for (let cz = Math.floor(VOL.z1 / 16); cz <= Math.floor(VOL.z2 / 16); cz += 1) {
      points.push([clamp(cx * 16 + 8, VOL.x1, VOL.x2), 64, clamp(cz * 16 + 8, VOL.z1, VOL.z2)]);
    }
  }
  let chunksLoaded = true;
  try {
    await waitFor(() => points.every(([x, y, z]) => blockAt(x, y, z) !== null), 60000, 'construction-volume chunks', 500);
  } catch { chunksLoaded = false; }
  check('recorder', chunksLoaded, `${points.length} chunk columns covering the construction volume are loaded from spawn`);
  check('recorder', blockAt(-8, 95, 0) !== null && blockAt(0, 95, 0) !== null, 'spawn and assay-pad chunks are loaded');
  check('recorder', Boolean(bot.players[PLAYER] && bot.players[PLAYER].entity), `player ${PLAYER} is listed with an entity`);
  check('recorder', typeof bot.time.timeOfDay === 'number', 'world clock (timeOfDay) is readable for the session timer');

  // Full-volume scan.
  const scan = await scanVolume();
  const { counts, where } = scan;
  const sum = (names) => names.reduce((s, n) => s + (counts.get(n) ?? 0), 0);
  const sample = (n) => (where.get(n) ?? []).slice(0, 6).map((a) => key(...a)).join(' ');
  check('resources', scan.unloaded === 0, `scanned ${scan.total} blocks of x=-24..72, y=60..125, z=-40..40; unloaded ${scan.unloaded}`);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([n, c]) => `${n}=${c}`).join(', ');
  evidence.push(`INFO [resources] block census: ${top}`);

  // Trees: 15 logs exactly.
  let logsOk = true;
  for (const [x, z] of TREES) {
    for (let y = 96; y <= 100; y += 1) {
      const b = blockAt(x, y, z);
      if (!b || b.name !== 'oak_log' || String(props(b).axis) !== 'y') logsOk = false;
    }
  }
  check('resources', logsOk, '15 oak_log[axis=y] trunk blocks at (6,-9), (10,-5), (-4,11), y=96..100');
  const logTotal = [...counts.entries()].filter(([n]) => isLogName(n)).reduce((s, [, c]) => s + c, 0);
  check('resources', logTotal === 15, `log/wood/stem blocks in the volume: ${logTotal} (expected 15)`);
  check('resources', (counts.get('oak_leaves') ?? 0) > 0 && scan.nonPersistentLeaves === 0, `oak_leaves ${counts.get('oak_leaves') ?? 0}, non-persistent ${scan.nonPersistentLeaves}`);

  // Ores.
  const allAt = (list, n) => list.every(([x, y, z]) => nameAt(x, y, z) === n);
  check('resources', allAt(COAL, 'coal_ore'), 'coal_ore at (34,77,-4), (34,77,-3), (34,77,2), (34,77,3)');
  check('resources', sum(['coal_ore', 'deepslate_coal_ore']) === 4, `coal ore total ${sum(['coal_ore', 'deepslate_coal_ore'])} (expected 4)`);
  check('resources', allAt(IRON, 'iron_ore'), 'iron_ore at (41,77,-12), (41,77,-13) [first vein] and (39,77,-25), (40,77,-25) [end wall]');
  check('resources', sum(['iron_ore', 'deepslate_iron_ore', 'raw_iron_block', 'iron_block']) === 4, `iron-bearing blocks total ${sum(['iron_ore', 'deepslate_iron_ore', 'raw_iron_block', 'iron_block'])} (expected 4): ${sample('iron_ore')}`);
  check('resources', allAt(DIAMONDS, 'diamond_ore'), 'diamond_ore at (60,76,0) [A] and (39,77,31) [B]');
  check('resources', sum(['diamond_ore', 'deepslate_diamond_ore', 'diamond_block']) === 2, `diamond blocks total ${sum(['diamond_ore', 'deepslate_diamond_ore', 'diamond_block'])} (expected 2): ${sample('diamond_ore')}`);

  // Forbidden material and hazards.
  const forbiddenFound = [...counts.entries()].filter(([n]) => isForbidden(n));
  check('resources', forbiddenFound.length === 0, `forbidden blocks (water, containers, unbreakables, iron/diamond blocks, other ores, ladders): ${forbiddenFound.length ? forbiddenFound.map(([n, c]) => `${n}=${c} at ${sample(n)}`).join('; ') : 'none'}`);
  check('resources', scan.waterloggedCount === 0, `waterlogged blocks: ${scan.waterloggedCount}${scan.waterlogged.length ? ' ' + scan.waterlogged.join(' ') : ''}`);
  checkBox('resources', 'lava chamber sources x=59..66, y=71..73, z=-4..4', 59, 71, -4, 66, 73, 4,
    (b) => Boolean(b) && b.name === 'lava' && String(props(b).level) === '0', 'lava source blocks');
  check('resources', (counts.get('lava') ?? 0) === 216, `lava blocks in the volume: ${counts.get('lava') ?? 0} (expected 216, chamber only)`);
  checkBox('resources', 'air under Diamond A (60,74..75,0)', 60, 74, 0, 60, 75, 0, airPred, 'air');
  checkBox('resources', 'open chamber air x=59..66, y=74..75, z=-4..4', 59, 74, -4, 66, 75, 4, airPred, 'air');
  const lanternA = blockAt(60, 77, 1);
  check('resources', Boolean(lanternA) && lanternA.name === 'lantern' && String(props(lanternA).hanging) === 'true' && nameAt(60, 78, 1) === 'stone', 'hanging lantern at (60,77,1) on the stone stalactite');
  check('resources', nameAt(60, 77, 0) === 'stone' && nameAt(60, 78, 0) === 'stone' && nameAt(60, 79, 0) === 'stone' && nameAt(60, 80, 0) === 'stone', 'Diamond A hangs from a stone stalactite (60,77..80,0)');
  const eye = { x: 58.5, y: 77.62, z: 0.5 };
  const reach = Math.hypot(60.5 - eye.x, 76.5 - eye.y, 0.5 - eye.z);
  check('resources', reach <= 4.5 && isAirName(nameAt(59, 76, 0)) && isAirName(nameAt(59, 77, 0)), `Diamond A centre is ${reach.toFixed(2)} blocks from the eye of a player on the ledge end (58,76,0), clear line through (59,76..77,0)`);
  check('resources', nameAt(40, 77, 31) === 'lantern' && isSolidAt(39, 76, 31), 'Diamond B has a lantern at (40,77,31) and solid stone below at (39,76,31)');
  const southLanterns = (where.get('lantern') ?? []).filter(([x, y, z]) => x >= 37 && x <= 42 && y >= 69 && y <= 80 && z > 10 && z <= 32);
  check('resources', southLanterns.length === 1 && key(...southLanterns[0]) === key(40, 77, 31), `light sources in the south tunnel past z=10: ${southLanterns.map((a) => key(...a)).join(' ') || 'none'} (only the Diamond B lantern expected)`);
  const fire = blockAt(-3, 96, -4);
  check('resources', Boolean(fire) && fire.name === 'campfire' && String(props(fire).lit) === 'false', 'unlit campfire at (-3,96,-4)');

  // Camp and route geometry.
  checkBox('target', 'assay pad gold x=-9..-7, y=95, z=-1..1', -9, 95, -1, -7, 95, 1, namePred('gold_block'), 'gold_block');
  checkBox('target', 'standing space above target (-8,96..97,0)', -8, 96, 0, -8, 97, 0, airPred, 'air');
  checkBox('target', 'emerald pillar (-10,96..98,0)', -10, 96, 0, -10, 98, 0, namePred('emerald_block'), 'emerald_block');
  checkBox('target', 'arch west pillar (14,96..98,-2)', 14, 96, -2, 14, 98, -2, namePred('stone_bricks'), 'stone_bricks');
  checkBox('target', 'arch east pillar (14,96..98,1)', 14, 96, 1, 14, 98, 1, namePred('stone_bricks'), 'stone_bricks');
  checkBox('target', 'arch lintel (14,99,-2..1)', 14, 99, -2, 14, 99, 1, namePred('stone_bricks'), 'stone_bricks');
  let stairBad = [];
  for (let x = 14; x <= 34; x += 1) {
    const f = 95 - (x - 14);
    for (const z of [-1, 0]) {
      if (nameAt(x, f, z) !== 'stone') stairBad.push(`floor ${key(x, f, z)}=${nameAt(x, f, z)}`);
      for (let y = f + 1; y <= f + 3; y += 1) if (!isAirName(nameAt(x, y, z))) stairBad.push(`air ${key(x, y, z)}=${nameAt(x, y, z)}`);
      if (nameAt(x, f + 4, z) !== 'stone' && x !== 14) stairBad.push(`ceiling ${key(x, f + 4, z)}=${nameAt(x, f + 4, z)}`);
    }
  }
  check('target', stairBad.length === 0, `stair tunnel x=14..34: stone floor, 3-high air, stone ceiling, 2 wide${stairBad.length ? '; ' + stairBad.slice(0, 4).join(', ') : ''}`);
  checkBox('target', 'hub air x=35..43, y=76..78, z=-4..4', 35, 76, -4, 43, 78, 4, airPred, 'air');
  checkBox('target', 'hub floor y=75', 35, 75, -4, 43, 75, 4, solidPred, 'solid');
  checkBox('target', 'north tunnel air x=39..40, y=76..78, z=-24..-5', 39, 76, -24, 40, 78, -5, airPred, 'air');
  checkBox('target', 'east tunnel air x=44..58, y=76..78, z=-1..0', 44, 76, -1, 58, 78, 0, airPred, 'air');
  checkBox('target', 'east tunnel floor and ledge y=75 to x=58', 44, 75, -1, 58, 75, 0, solidPred, 'solid');
  checkBox('target', 'south tunnel air x=39..40, y=76..78, z=5..30', 39, 76, 5, 40, 78, 30, airPred, 'air');
  checkBox('target', 'pit air x=39..40, y=70..78, z=13..17', 39, 70, 13, 40, 78, 17, airPred, 'air');
  checkBox('target', 'pit floor y=69', 39, 69, 13, 40, 69, 17, solidPred, 'solid');
  checkBox('target', 'pit north edge floor (39..40,75,12) and south landing (39..40,75,18)', 39, 75, 12, 40, 75, 12, solidPred, 'solid');
  checkBox('target', 'south tunnel floor past the pit y=75, z=18..30', 39, 75, 18, 40, 75, 30, solidPred, 'solid');

  // Planned walks (not executed).
  if (pf && typeof pf.pathfinder === 'function') {
    bot.loadPlugin(pf.pathfinder);
    if (typeof bot.pathfinder.getPathFromTo !== 'function') {
      check('target', false, 'installed mineflayer-pathfinder has no getPathFromTo; cannot plan from fixed start points');
    } else {
      const movements = new pf.Movements(bot, mcData);
      movements.canDig = false;
      movements.allow1by1towers = false;
      movements.allowParkour = false;
      movements.allowSprinting = false;
      movements.scafoldingBlocks = [];
      movements.scaffoldingBlocks = [];
      const { GoalBlock, GoalNear } = pf.goals;
      const spawn = new Vec3(SPAWN.x, SPAWN.y, SPAWN.z);
      const hub = new Vec3(39.5, 76, 0.5);
      const routes = [
        ['spawn -> hub floor (39,76,0)', spawn, new GoalNear(39, 76, 0, 1)],
        ['hub -> first iron vein (stand at 40,76,-12)', hub, new GoalNear(40, 76, -12, 1)],
        ['hub -> second iron vein (stand at 40,76,-24)', hub, new GoalNear(40, 76, -24, 1)],
        ['hub -> lava ledge end (58,76,0)', hub, new GoalBlock(58, 76, 0)],
        ['hub -> pit north edge (39,76,12)', hub, new GoalBlock(39, 76, 12)],
        ['hub -> assay pad (-8,96,0)', hub, new GoalNear(-8, 96, 0, 1)],
      ];
      for (const [label, start, goal] of routes) {
        let r = null;
        try { r = await planPath(movements, start, goal); } catch (e) { r = { status: `error: ${e.message}`, path: [] }; }
        const nodes = r?.path ?? [];
        const pure = nodes.every((m) => (m.toBreak?.length ?? 0) === 0 && (m.toPlace?.length ?? 0) === 0);
        const end = nodes.length ? nodes[nodes.length - 1] : null;
        check('target', r?.status === 'success' && pure,
          `${label}: planned ${r?.status ?? 'no result'}, ${nodes.length} nodes, walk-only=${pure}${end ? `, ends at ${Math.floor(end.x)},${Math.floor(end.y)},${Math.floor(end.z)}` : ''} (canDig=false, no scaffolding, not executed)`);
      }
    }
  }

  // Capabilities the world must support for the tool chain.
  check('capabilities', bot.game.gameMode === 'survival', 'survival mode allows mining, placing, crafting and smelting');
  if (mcData && mcData.itemsByName && mcData.blocksByName) {
    const id = (n) => mcData.itemsByName[n]?.id;
    const tools = (n) => Object.keys(mcData.blocksByName[n]?.harvestTools ?? {}).map(Number);
    const can = (blockName, tool) => tools(blockName).includes(id(tool));
    check('capabilities', !mcData.blocksByName.oak_log?.harvestTools, 'oak_log drops by hand');
    check('capabilities', can('stone', 'wooden_pickaxe'), 'stone drops cobblestone with a wooden pickaxe');
    check('capabilities', can('coal_ore', 'wooden_pickaxe'), 'coal_ore drops with a wooden pickaxe');
    check('capabilities', can('iron_ore', 'stone_pickaxe') && !can('iron_ore', 'wooden_pickaxe'), 'iron_ore needs a stone pickaxe or better');
    check('capabilities', can('diamond_ore', 'iron_pickaxe') && !can('diamond_ore', 'stone_pickaxe'), 'diamond_ore needs an iron pickaxe or better');
    const recipes = mcData.recipes ?? {};
    for (const item of ['oak_planks', 'stick', 'crafting_table', 'wooden_pickaxe', 'stone_pickaxe', 'furnace', 'iron_pickaxe']) {
      check('capabilities', Array.isArray(recipes[id(item)]) && recipes[id(item)].length > 0, `crafting recipe data exists for ${item}`);
    }
  } else {
    check('capabilities', false, 'minecraft-data for 1.21.4 unavailable; harvest and recipe checks not run');
  }
}

function isSolidAt(x, y, z) { const b = blockAt(x, y, z); return Boolean(b) && b.boundingBox === 'block'; }

try {
  await main();
} catch (e) {
  fatal = e;
  evidence.push(`FAIL [fatal] ${e && e.message ? e.message : e}`);
} finally {
  await closeBot(bot);
}

const report = {
  spawn: !fatal && state.spawn.ran && state.spawn.ok,
  target: !fatal && state.target.ran && state.target.ok,
  resources: !fatal && state.resources.ran && state.resources.ok,
  capabilities: !fatal && state.capabilities.ran && state.capabilities.ok,
  recorder: !fatal && state.recorder.ran && state.recorder.ok,
  reachability: 'manual review required',
  evidence,
};
try {
  if (REPORT_PATH) fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  else console.log(JSON.stringify(report, null, 2));
} catch (e) {
  console.error(`[verify] could not write report: ${e.message}`);
  process.exit(1);
}
for (const line of evidence) console.log(`[verify] ${line}`);
process.exit(CATS.every((c) => report[c]) ? 0 : 1);
