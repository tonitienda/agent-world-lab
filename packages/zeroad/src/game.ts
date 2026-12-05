import {spawn, execFileSync, type ChildProcess} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync} from 'node:fs';
import {homedir, platform} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

/** Raw RL-interface state: every entity (gaia included) with position, hitpoints, owner and capture points. */
export type RawEntity = {id: number; template: string; position: [number, number]; angle: number; hitpoints?: number; owner: number; capturePoints?: number[]};
export type RawState = {timeElapsed: number; mapSize: number; entities: Record<string, RawEntity>; players: unknown[]; events?: unknown[]};
export type Command = {player: number; command: Record<string, unknown>};

export const MOD_DIR = fileURLToPath(new URL('../mod/terrarium', import.meta.url));

export type GameOptions = {
  /** pyrogenesis binary. Default: ZEROAD_BIN, else the macOS app or /usr/games/pyrogenesis. */
  bin?: string;
  /** Run the game as this user (pyrogenesis refuses to run as root): ZEROAD_RUN_AS. */
  runAs?: string;
  port: number;
  onLine?: (line: string) => void;
};

export function defaultBin(): string {
  if (process.env.ZEROAD_BIN) return process.env.ZEROAD_BIN;
  if (platform() === 'darwin') return '/Applications/0 A.D..app/Contents/MacOS/pyrogenesis';
  return '/usr/games/pyrogenesis';
}

/** 0 A.D.'s per-user data folder (mods, replays) for the user the game runs as. */
export function userDataDir(runAs?: string): string {
  if (process.env.ZEROAD_DATA_DIR) return process.env.ZEROAD_DATA_DIR;
  if (platform() === 'darwin') return join(homedir(), 'Library/Application Support/0ad');
  const home = runAs ? `/home/${runAs}` : homedir();
  return join(home, '.local/share/0ad');
}

/** Copies the terrarium mod (trigger script and replay camera) into the game's mods folder. */
export function installMod(runAs?: string, camera?: string): string {
  const target = join(userDataDir(runAs), 'mods/terrarium');
  rmSync(target, {recursive: true, force: true});
  mkdirSync(join(target, '..'), {recursive: true});
  cpSync(MOD_DIR, target, {recursive: true});
  if (camera) { mkdirSync(join(target, 'terrarium'), {recursive: true}); cpSync(camera, join(target, 'terrarium/camera.json')); }
  if (runAs) execFileSync('chown', ['-R', runAs, join(userDataDir(runAs), 'mods')]);
  return target;
}

/** Replay folders, newest last. */
export function replayDirs(runAs?: string): string[] {
  const root = join(userDataDir(runAs), 'replays');
  if (!existsSync(root)) return [];
  return readdirSync(root).flatMap(v => readdirSync(join(root, v)).map(d => join(root, v, d)))
    .filter(d => existsSync(join(d, 'commands.txt'))).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
}

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * pyrogenesis with its RL interface: the simulation only advances when /step
 * is called, so slow agents never fall behind a real-time game.
 * The interface starts only once a game is running, hence the autostart map.
 */
export class ZeroAD {
  private child?: ChildProcess;
  readonly url: string;
  constructor(readonly options: GameOptions) { this.url = `http://127.0.0.1:${options.port}`; }

  async start(): Promise<void> {
    const bin = this.options.bin ?? defaultBin();
    const args = ['-mod=public', '-mod=terrarium', `-rl-interface=127.0.0.1:${this.options.port}`, '-autostart-nonvisual',
      '-autostart=random/mainland', '-autostart-size=128', '-quickstart'];
    const runAs = this.options.runAs;
    this.child = runAs
      ? spawn('su', [runAs, '-c', `cd ~ && exec ${[bin, ...args].map(quote).join(' ')}`], {stdio: ['ignore', 'pipe', 'pipe']})
      : spawn(bin, args, {stdio: ['ignore', 'pipe', 'pipe']});
    let ready!: () => void, failed!: (e: Error) => void;
    const started = new Promise<void>((a, b) => { ready = a; failed = b; });
    const read = (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split('\n')) {
        if (!line.trim()) continue;
        this.options.onLine?.(line);
        if (line.includes('RL interface listening')) ready();
      }
    };
    this.child.stdout!.on('data', read);
    this.child.stderr!.on('data', read);
    this.child.once('exit', code => failed(new Error(`pyrogenesis exited (${code}) before the RL interface started`)));
    const timer = setTimeout(() => failed(new Error('pyrogenesis did not start its RL interface within 90 s')), 90_000);
    try { await started; } finally { clearTimeout(timer); }
  }

  private async post(path: string, body: string, timeoutMs = 300_000): Promise<string> {
    const response = await fetch(this.url + path, {method: 'POST', body, signal: AbortSignal.timeout(timeoutMs)});
    if (!response.ok) throw new Error(`0 A.D. ${path}: HTTP ${response.status}`);
    return response.text();
  }

  /** Starts a new game from game attributes; the replay is saved. */
  async reset(attributes: unknown): Promise<RawState> {
    return JSON.parse(await this.post('/reset?saveReplay=1&playerID=1', JSON.stringify(attributes)));
  }

  /** Applies the commands, then advances the simulation by one turn (200 ms of game time). */
  async step(commands: Command[] = []): Promise<RawState> {
    return JSON.parse(await this.post('/step', commands.map(c => `${c.player};${JSON.stringify(c.command)}`).join('\n')));
  }

  /** Runs JavaScript inside the simulation and returns its (JSON) value. Read-only use only: it is not in the replay. */
  async evaluate<T = unknown>(code: string): Promise<T> {
    return JSON.parse(await this.post('/evaluate', code));
  }

  async stop(): Promise<void> {
    if (!this.child || this.child.exitCode !== null) return;
    const exited = new Promise(done => this.child!.once('exit', done));
    // `su` does not forward signals to its child everywhere: kill the game by its port too.
    this.child.kill('SIGTERM');
    if (this.options.runAs) try { execFileSync('pkill', ['-f', `rl-interface=127.0.0.1:${this.options.port}`]); } catch { /* already gone */ }
    await Promise.race([exited, new Promise(done => setTimeout(done, 5000))]);
  }
}
