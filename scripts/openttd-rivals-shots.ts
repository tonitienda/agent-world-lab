// Renders whole-world screenshots of saved Rival Lines checkpoints with one dedicated OpenTTD
// server: load each save over the admin port, then take a giant screenshot of it.
//
//   node --import tsx scripts/openttd-rivals-shots.ts RUN_DIR [--every N] [--zoom normal|out]
//
// Writes RUN_DIR/shots/frame-NNNN.png (skips existing files). Uses the same OPENTTD_BINARY,
// OPENTTD_ASSETS and OPENTTD_OPENGFX overrides as the runtime; defaults to the macOS app.
import {spawn} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, rename, stat, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {existsSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {dirname, join, resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {AdminClient} from '../packages/openttd/src/admin.js';
import {availablePort} from '../packages/openttd/src/runtime.js';

const root = resolve(import.meta.dirname, '..');
const {values, positionals} = parseArgs({allowPositionals: true, options: {every: {type: 'string', default: '1'}, only: {type: 'string'}, workers: {type: 'string', default: '3'}}});
const run = resolve(positionals[0] ?? '');
if (!positionals[0] || !existsSync(join(run, 'checkpoints.jsonl'))) throw new Error('Usage: openttd-rivals-shots.ts RUN_DIR');
const binary = process.env.OPENTTD_BINARY ?? join(root, 'data/openttd-runtime/OpenTTD.app/Contents/MacOS/openttd');
const assets = process.env.OPENTTD_ASSETS ?? resolve(dirname(binary), '../Resources');
const gfx = process.env.OPENTTD_OPENGFX ?? join(root, 'data/openttd-runtime/opengfx-8.0.tar');

const out = join(run, 'shots');
await mkdir(out, {recursive: true});
const checkpoints = (await readFile(join(run, 'checkpoints.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
const every = Number(values.every);
const only = values.only ? new Set(values.only.split(',').map(Number)) : undefined;
const wanted = checkpoints.filter((c, i) => (only ? only.has(c.index) : i % every === 0 || c.phase !== 'day' || i === checkpoints.length - 1))
  .filter(c => !existsSync(join(out, c.save.replace('.sav', '.png'))));
const workers = Math.max(1, Math.min(Number(values.workers), wanted.length));
let done = 0;
// Each worker runs its own server on a contiguous slice of checkpoints.
await Promise.all(Array.from({length: workers}, (_, w) =>
  shoot(wanted.slice(Math.floor(wanted.length * w / workers), Math.floor(wanted.length * (w + 1) / workers)))));
console.log(`Wrote ${done} screenshots to ${out}`);

async function shoot(list: typeof wanted) {
  if (!list.length) return;
  const home = await mkdtemp(join(tmpdir(), 'rivals-shots-'));
  await mkdir(join(home, 'baseset'), {recursive: true});
  for (const d of ['lang', 'baseset']) await cp(join(assets, d), join(home, d), {recursive: true});
  for (const d of ['game', 'ai']) {
    await cp(join(assets, d), join(home, d), {recursive: true});
    await cp(join(root, 'packages/openttd', d), join(home, d), {recursive: true});
  }
  if ((await stat(gfx)).isDirectory()) await cp(gfx, join(home, 'baseset/opengfx'), {recursive: true});
  else await cp(gfx, join(home, 'baseset/opengfx.tar'));
  // The console's load command only opens files from the personal save folder.
  await symlink(run, join(home, 'save'));
  const adminPort = await availablePort();
  let gamePort = await availablePort();
  while (gamePort === adminPort) gamePort = await availablePort();
  const password = randomBytes(16).toString('hex');
  await writeFile(join(home, 'openttd.cfg'), `[network]
server_admin_port = ${adminPort}
server_port = ${gamePort}
admin_password = ${password}
allow_insecure_admin_login = true
server_game_type = local
pause_on_join = false
[misc]
transparency_options = 0
display_opt = FULL_DETAIL
[gui]
autosave = off
[server_bind_addresses]
127.0.0.1 =
`, {mode: 0o600});
  const child = spawn(binary, ['-D', `127.0.0.1:${gamePort}`, '-c', join(home, 'openttd.cfg'), '-x', '-g', join(run, list[0].save),
    '-s', 'null', '-m', 'null', '-b', '8bpp-optimized'], {cwd: home, stdio: 'pipe'});
  let logs = '';
  child.stdout.on('data', b => { logs += b; });
  child.stderr.on('data', b => { logs += b; });
  try {
    for (let i = 0; i < 200 && !/starting game|Map generated/i.test(logs); i++) await delay(100);
    await delay(500);
    const admin = new AdminClient(adminPort, password);
    await admin.connect();
    for (const c of list) {
      const name = c.save.replace('.sav', '');
      if (c !== list[0]) {
        // The server announces a loaded game to admin clients with a fresh welcome packet.
        const events = (admin as any).events as import('node:events').EventEmitter;
        const loaded = new Promise<void>(ok => { const t = setTimeout(ok, 10_000); events.once('packet:104', () => { clearTimeout(t); ok(); }); });
        const reply = await admin.rcon(`load ${c.save}`);
        if (reply.some(l => /cannot|not found|failed/i.test(l))) throw new Error(reply.join(' | '));
        await loaded;
      }
      await admin.rcon('pause');
      await admin.rcon(`screenshot giant ${name}`);
      const made = join(home, 'screenshot', name + '.png');
      for (let i = 0; i < 300; i++) {
        const bytes = await readFile(made).catch(() => undefined);
        if (bytes && bytes.length > 12 && bytes.subarray(-8, -4).toString() === 'IEND') break;
        await delay(50);
      }
      await rename(made, join(out, name + '.png'));
      if (++done % 25 === 0) console.log(`${done}/${wanted.length} screenshots`);
    }
    admin.close();
  } finally {
    child.stdin.end('quit\n');
    await delay(500);
    child.kill('SIGKILL');
  }
}
