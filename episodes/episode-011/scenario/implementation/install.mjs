// One Day for a Diamond: install for episode-011 (revision diamond-day-v1).
// Rebuilds x=-24..72, z=-40..40, y=60..125 with console commands and leaves the seed terrain outside.
// A Mineflayer connection as the scenario player keeps chunks loaded, acknowledges teleports and
// confirms that the edits landed. No entity outside the construction box is touched.
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import path from 'node:path';

const REPO = process.env.EMERGENCE_REPO;
if (!REPO) {
  console.error('[install] EMERGENCE_REPO is not set');
  process.exit(2);
}
const require = createRequire(path.join(REPO, 'package.json'));
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const HOST = '127.0.0.1';
const PORT = Number(process.env.MC_PORT ?? 25565);
const PLAYER = process.env.AGENT_ID ?? 'emergence-player';
const VERSION = '1.21.4';
const VOL = { x1: -24, y1: 60, z1: -40, x2: 72, y2: 125, z2: 40 };
const ENTITY_BOX = 'x=-24,y=60,z=-40,dx=96,dy=65,dz=80';
const FILL_LIMIT = 32768;
const SPAWN = { x: 0.5, y: 96, z: 0.5, yaw: -90, pitch: 0 };
const LEAVES = 'oak_leaves[persistent=true]';
const LANTERN = 'lantern[hanging=false]';
const HANGING_LANTERN = 'lantern[hanging=true]';
const TREES = [[6, -9], [10, -5], [-4, 11]];

// Terrace offsets for the hills ringing the camp: 13 levels, each 2 blocks high.
// Index i is how far level i+1 starts outside the clearing edge on that side.
const HILL = {
  west: [0, 1, 1, 2, 2, 3, 4, 4, 5, 6, 6, 7, 8],
  east: [0, 1, 2, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10],
  north: [0, 1, 1, 2, 3, 4, 4, 5, 6, 7, 8, 9, 10],
  south: [0, 0, 1, 2, 3, 3, 4, 5, 6, 6, 7, 8, 9],
};

let commandCount = 0;
const log = (m) => console.log(`[install] ${m}`);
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

function waitForSpawn(bot) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      bot.removeListener('spawn', onSpawn);
      bot.removeListener('kicked', onKicked);
      bot.removeListener('end', onEnd);
      bot.removeListener('error', onError);
    };
    const onSpawn = () => { cleanup(); resolve(); };
    const onKicked = (reason) => { cleanup(); reject(new Error(`kicked before spawn: ${JSON.stringify(reason)}`)); };
    const onEnd = (reason) => { cleanup(); reject(new Error(`connection ended before spawn: ${reason}`)); };
    const onError = (err) => { cleanup(); reject(err); };
    bot.once('spawn', onSpawn);
    bot.once('kicked', onKicked);
    bot.once('end', onEnd);
    bot.once('error', onError);
  });
}

async function closeBot(bot) {
  if (!bot) return;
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
      try { bot.end('install forced close'); } catch { /* already closed */ }
      finish();
    }, 5000);
    bot.once('end', finish);
    try { bot.quit('install complete'); } catch { finish(); }
  });
}

function consoleCommand(command) {
  commandCount += 1;
  return new Promise((resolve, reject) => {
    execFile(
      'docker',
      ['compose', 'exec', '-T', '--user', '1000', 'minecraft', 'mc-send-to-console', command],
      { cwd: REPO, timeout: 60000 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`console command failed (${command}): ${error.message} ${stderr ?? ''}`));
        else resolve(stdout);
      },
    );
  });
}

function clip(b) {
  return {
    x1: Math.max(b.x1, VOL.x1), y1: Math.max(b.y1, VOL.y1), z1: Math.max(b.z1, VOL.z1),
    x2: Math.min(b.x2, VOL.x2), y2: Math.min(b.y2, VOL.y2), z2: Math.min(b.z2, VOL.z2),
  };
}

function splitBox(b) {
  const dx = b.x2 - b.x1 + 1;
  const dy = b.y2 - b.y1 + 1;
  const dz = b.z2 - b.z1 + 1;
  if (dx * dy * dz <= FILL_LIMIT) return [b];
  if (dx >= dy && dx >= dz) {
    const m = b.x1 + Math.floor(dx / 2) - 1;
    return [...splitBox({ ...b, x2: m }), ...splitBox({ ...b, x1: m + 1 })];
  }
  if (dz >= dy) {
    const m = b.z1 + Math.floor(dz / 2) - 1;
    return [...splitBox({ ...b, z2: m }), ...splitBox({ ...b, z1: m + 1 })];
  }
  const m = b.y1 + Math.floor(dy / 2) - 1;
  return [...splitBox({ ...b, y2: m }), ...splitBox({ ...b, y1: m + 1 })];
}

// Callers pass ordered bounds; an inverted range means an intentionally empty strip.
async function fill(x1, y1, z1, x2, y2, z2, block, mode = '') {
  if (x1 > x2 || y1 > y2 || z1 > z2) return;
  const b = clip({ x1, y1, z1, x2, y2, z2 });
  if (b.x1 > b.x2 || b.y1 > b.y2 || b.z1 > b.z2) return;
  for (const s of splitBox(b)) {
    await consoleCommand(`fill ${s.x1} ${s.y1} ${s.z1} ${s.x2} ${s.y2} ${s.z2} ${block}${mode ? ' ' + mode : ''}`);
  }
}

async function setblock(x, y, z, block) {
  if (x < VOL.x1 || x > VOL.x2 || y < VOL.y1 || y > VOL.y2 || z < VOL.z1 || z > VOL.z2) {
    throw new Error(`setblock outside the construction volume: ${x} ${y} ${z}`);
  }
  await consoleCommand(`setblock ${x} ${y} ${z} ${block}`);
}

const stairFloor = (x) => 95 - (x - 14);

function hillRect(i) {
  return {
    xmin: -16 - HILL.west[i], xmax: 16 + HILL.east[i],
    zmin: -16 - HILL.north[i], zmax: 16 + HILL.south[i],
  };
}

async function buildBase() {
  log('base layers: stone 60..91, dirt 92..94, grass 95, air 96..125');
  await fill(VOL.x1, 60, VOL.z1, VOL.x2, 91, VOL.z2, 'stone');
  await fill(VOL.x1, 92, VOL.z1, VOL.x2, 94, VOL.z2, 'dirt');
  await fill(VOL.x1, 95, VOL.z1, VOL.x2, 95, VOL.z2, 'grass_block');
  await fill(VOL.x1, 96, VOL.z1, VOL.x2, 125, VOL.z2, 'air');
}

async function buildHills() {
  log('terraced hills around the clearing');
  const levels = HILL.west.length;
  for (let i = 0; i < levels; i += 1) {
    const R = hillRect(i);
    const yTop = 97 + 2 * i;
    const yBot = yTop - 1;
    await fill(VOL.x1, yBot, VOL.z1, VOL.x2, yTop, R.zmin - 1, 'stone');
    await fill(VOL.x1, yBot, R.zmax + 1, VOL.x2, yTop, VOL.z2, 'stone');
    await fill(VOL.x1, yBot, R.zmin, R.xmin - 1, yTop, R.zmax, 'stone');
    await fill(R.xmax + 1, yBot, R.zmin, VOL.x2, yTop, R.zmax, 'stone');
  }
  for (let i = 0; i < levels; i += 1) {
    const I = hillRect(i);
    const O = i < levels - 1 ? hillRect(i + 1) : { xmin: VOL.x1, xmax: VOL.x2, zmin: VOL.z1, zmax: VOL.z2 };
    const yTop = 97 + 2 * i;
    const strips = [
      [O.xmin, O.zmin, O.xmax, I.zmin - 1],
      [O.xmin, I.zmax + 1, O.xmax, O.zmax],
      [O.xmin, I.zmin, I.xmin - 1, I.zmax],
      [I.xmax + 1, I.zmin, O.xmax, I.zmax],
    ];
    for (const [ax, az, bx, bz] of strips) {
      await fill(ax, yTop - 3, az, bx, yTop - 1, bz, 'dirt');
      await fill(ax, yTop, az, bx, yTop, bz, 'grass_block');
    }
  }
}

async function buildTree(x, z) {
  await fill(x - 2, 99, z - 2, x + 2, 100, z + 2, LEAVES);
  for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) await setblock(x + dx, 100, z + dz, 'air');
  await fill(x - 1, 101, z - 1, x + 1, 101, z + 1, LEAVES);
  await fill(x - 1, 102, z, x + 1, 102, z, LEAVES);
  await fill(x, 102, z - 1, x, 102, z + 1, LEAVES);
  await fill(x, 96, z, x, 100, z, 'oak_log[axis=y]');
}

async function buildCamp() {
  log('camp clearing, pad, props and trees');
  await fill(-16, 92, -16, 16, 94, 16, 'dirt');
  await fill(-16, 95, -16, 16, 95, 16, 'grass_block');
  await fill(-16, 96, -16, 16, 125, 16, 'air');
  await fill(-6, 95, 0, 13, 95, 0, 'coarse_dirt');
  await fill(6, 95, -7, 6, 95, -1, 'coarse_dirt');
  await fill(-4, 95, 1, -4, 95, 8, 'coarse_dirt');
  await fill(2, 95, 3, 3, 95, 5, 'gravel');
  await fill(11, 95, -1, 13, 95, 1, 'gravel');
  await fill(-9, 95, -1, -7, 95, 1, 'gold_block');
  await setblock(-3, 96, -4, 'campfire[lit=false]');
  await fill(-13, 96, -11, -13, 97, -8, 'stone_bricks');
  await fill(3, 96, 14, 6, 96, 14, 'stone_bricks');
  await setblock(3, 97, 14, 'stone_bricks');
  await setblock(4, 97, 14, 'cracked_stone_bricks');
  for (const [x, z] of TREES) await buildTree(x, z);
}

async function buildMine() {
  log('stair tunnel x=14..34 (floor 95 -> 75)');
  for (let x = 14; x <= 34; x += 1) {
    const f = stairFloor(x);
    await fill(x, f, -2, x, f + 4, 1, 'stone');
  }
  for (let x = 14; x <= 34; x += 1) {
    const f = stairFloor(x);
    await fill(x, f + 1, -1, x, f + 3, 0, 'air');
  }
  await fill(14, 96, -2, 14, 98, -2, 'stone_bricks');
  await fill(14, 96, 1, 14, 98, 1, 'stone_bricks');
  await fill(14, 99, -2, 14, 99, 1, 'stone_bricks');
  for (const x of [15, 20, 25, 30]) await setblock(x, stairFloor(x) + 3, -2, LANTERN);

  log('hub x=35..43, z=-4..4, floor 75, air 76..79');
  await fill(35, 76, -4, 43, 79, 4, 'air');
  for (const [x, z] of [[36, -3], [42, -3], [36, 3], [42, 3]]) await setblock(x, 79, z, HANGING_LANTERN);
  for (const z of [-4, -3, 2, 3]) await setblock(34, 77, z, 'coal_ore');
  await setblock(34, 77, -2, LANTERN);
  await setblock(34, 77, 1, LANTERN);

  log('north tunnel (iron)');
  await fill(39, 76, -24, 40, 78, -5, 'air');
  await setblock(41, 77, -12, 'iron_ore');
  await setblock(41, 77, -13, 'iron_ore');
  await setblock(39, 77, -25, 'iron_ore');
  await setblock(40, 77, -25, 'iron_ore');
  await setblock(38, 77, -7, LANTERN);
  await setblock(41, 77, -11, LANTERN);
  await setblock(41, 77, -24, LANTERN);

  log('east tunnel and lava chamber');
  await fill(44, 76, -1, 58, 78, 0, 'air');
  await setblock(46, 77, -2, LANTERN);
  await setblock(51, 77, 1, LANTERN);
  await fill(59, 74, -4, 66, 79, 4, 'air');
  await fill(60, 77, 0, 60, 79, 0, 'stone');
  await fill(60, 78, 1, 60, 79, 1, 'stone');
  await setblock(60, 76, 0, 'diamond_ore');
  await setblock(60, 77, 1, HANGING_LANTERN);
  await fill(59, 71, -4, 66, 73, 4, 'lava');

  log('south tunnel, collapsed pit and Diamond B');
  await fill(39, 76, 5, 40, 78, 30, 'air');
  await fill(39, 70, 13, 40, 75, 17, 'air');
  await fill(38, 70, 13, 38, 75, 17, 'cobblestone');
  await fill(41, 70, 13, 41, 75, 17, 'cobblestone');
  await setblock(39, 72, 18, 'andesite');
  await setblock(40, 73, 12, 'andesite');
  await setblock(38, 77, 7, LANTERN);
  await setblock(41, 77, 10, LANTERN);
  await setblock(39, 77, 31, 'diamond_ore');
  await setblock(40, 77, 31, LANTERN);
}

async function teleportAndAck(bot, x, y, z, yaw, pitch) {
  const moved = new Promise((resolve) => bot.once('forcedMove', resolve));
  await consoleCommand(`tp ${PLAYER} ${x} ${y} ${z} ${yaw} ${pitch}`);
  await withDeadline(moved, 20000, `teleport acknowledgement to ${x} ${y} ${z}`);
  const target = new Vec3(x, y, z);
  await waitFor(() => bot.entity.position.distanceTo(target) < 0.25, 5000, `teleport position ${x} ${y} ${z}`);
}

const SENTINELS = [
  [-10, 98, 0, 'emerald_block'],
  [-8, 95, 0, 'gold_block'],
  [6, 100, -9, 'oak_log'],
  [34, 77, -4, 'coal_ore'],
  [40, 77, -25, 'iron_ore'],
  [60, 76, 0, 'diamond_ore'],
  [62, 72, 0, 'lava'],
  [40, 70, 15, 'air'],
  [39, 77, 31, 'diamond_ore'],
];

let bot = null;
let success = false;
try {
  bot = mineflayer.createBot({ host: HOST, port: PORT, username: PLAYER, version: VERSION, auth: 'offline', viewDistance: 'far' });
  bot.on('error', (e) => console.error(`[install] bot error: ${e.message}`));
  await withDeadline(waitForSpawn(bot), 60000, 'initial spawn');
  bot.physicsEnabled = false;
  log(`connected as ${PLAYER}`);

  await consoleCommand('forceload add -24 -40 72 40');
  await consoleCommand('gamerule doDaylightCycle false');
  await consoleCommand('gamerule doMobSpawning false');
  await consoleCommand('time set 0');
  await consoleCommand(`gamemode spectator ${PLAYER}`);
  await teleportAndAck(bot, 0.5, 120, 0.5, -90, 0);

  await buildBase();
  await buildHills();
  await buildCamp();
  await buildMine();
  await consoleCommand(`kill @e[type=!minecraft:player,${ENTITY_BOX}]`);
  await fill(-10, 96, 0, -10, 98, 0, 'emerald_block');
  log(`queued ${commandCount} console commands; waiting for the edits to arrive`);

  const sentinelPos = SENTINELS.map(([x, y, z, n]) => [new Vec3(x, y, z), n]);
  await waitFor(() => sentinelPos.every(([p, n]) => {
    const b = bot.blockAt(p);
    return b && b.name === n;
  }), 300000, 'construction sentinels', 1000);
  log('construction sentinels confirmed');

  await consoleCommand('difficulty easy');
  await consoleCommand('weather clear');
  for (const rule of [
    'doWeatherCycle false', 'doInsomnia false', 'doPatrolSpawning false', 'doTraderSpawning false',
    'doWardenSpawning false', 'mobGriefing false', 'doFireTick false', 'keepInventory false',
    'doImmediateRespawn false', 'naturalRegeneration true', 'spawnRadius 0',
  ]) await consoleCommand(`gamerule ${rule}`);
  await consoleCommand('setworldspawn 0 96 0');

  await teleportAndAck(bot, SPAWN.x, SPAWN.y, SPAWN.z, SPAWN.yaw, SPAWN.pitch);
  await consoleCommand(`gamemode survival ${PLAYER}`);
  await waitFor(() => bot.game.gameMode === 'survival', 15000, 'survival mode');
  await consoleCommand(`clear ${PLAYER}`);
  await consoleCommand(`effect clear ${PLAYER}`);
  await consoleCommand(`xp set ${PLAYER} 0 levels`);
  await consoleCommand(`xp set ${PLAYER} 0 points`);
  await consoleCommand(`effect give ${PLAYER} minecraft:instant_health 1 4 true`);
  await consoleCommand(`effect give ${PLAYER} minecraft:saturation 1 10 true`);
  await waitFor(() => bot.health >= 20 && bot.food >= 20, 20000, 'full health and food');
  await consoleCommand(`effect clear ${PLAYER}`);
  await consoleCommand(`spawnpoint ${PLAYER} 0 96 0`);

  await consoleCommand(`kill @e[type=!minecraft:player,${ENTITY_BOX}]`);
  await consoleCommand('forceload remove -24 -40 72 40');
  await consoleCommand('gamerule doMobSpawning true');
  // The clock stays stopped at dawn: the frozen world and its preview must not
  // drift. The take starts the daylight cycle (environment.minecraft.daylight_cycle).
  await consoleCommand('time set 0');
  await teleportAndAck(bot, SPAWN.x, SPAWN.y, SPAWN.z, SPAWN.yaw, SPAWN.pitch);
  bot.physicsEnabled = true;
  await waitFor(() => bot.entity.onGround, 10000, 'player on ground at spawn');
  await waitFor(() => bot.inventory.slots.every((s) => !s), 10000, 'empty inventory');

  const p = bot.entity.position;
  if (Math.abs(p.x - SPAWN.x) > 0.25 || Math.abs(p.y - SPAWN.y) > 0.25 || Math.abs(p.z - SPAWN.z) > 0.25) {
    throw new Error(`player not at spawn after settling: ${p.x} ${p.y} ${p.z}`);
  }
  if (-Math.sin(bot.entity.yaw) < 0.98) throw new Error(`player not facing east (yaw ${bot.entity.yaw})`);
  await consoleCommand('save-all flush');
  await sleep(2000);
  success = true;
  log(`install complete: ${commandCount} console commands`);
} catch (error) {
  console.error(`[install] FAILED: ${error && error.stack ? error.stack : error}`);
  process.exitCode = 1;
} finally {
  await closeBot(bot);
}

if (success) {
  try {
    await sleep(1500);
    await consoleCommand('save-all flush');
    await sleep(2000);
  } catch (error) {
    console.error(`[install] final save failed: ${error.message}`);
    process.exitCode = 1;
  }
}
process.exit(process.exitCode ?? 0);
