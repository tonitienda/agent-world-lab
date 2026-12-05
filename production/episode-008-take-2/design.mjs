// Adapt the Detonarium redesign artboards to this take's cast: Claude and three
// Hunter bots. The design bundle stays untouched; Hunter 3 reuses Hunter 1's art
// recoloured, since the redesign only draws two Hunters.
// Usage: node production/episode-008-take-2/design.mjs [stats.json]
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from '../../packages/minecraft-recorder/node_modules/playwright/index.mjs';

const root = resolve(import.meta.dirname, '../..');
const source = JSON.parse(await readFile(resolve(import.meta.dirname, 'source.json'), 'utf8'));
const design = resolve(root, 'packages/detonarium/design/Detonarium Redesign.html');
const generated = resolve(root, 'production/public/episode-008-take-2/generated');
const stats = process.argv[2] ? JSON.parse(await readFile(process.argv[2], 'utf8')) : null;
const names = ['Claude', 'Hunter 1', 'Hunter 2', 'Hunter 3'];
const colors = source.playerColors;
await mkdir(generated, {recursive: true});
const browser = await chromium.launch({args: ['--allow-file-access-from-files']});
try {
  const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 2});
  await page.goto(pathToFileURL(design).href);
  async function artboard(title) {
    const frame = page.locator(`iframe[title="${title}"]`).contentFrame();
    await frame.locator('#dc-root svg').first().waitFor({state: 'attached'});
    await frame.locator('body').evaluate(() => document.fonts.ready.then(() => null));
    return {frame, surface: frame.locator('#dc-root > .sc-host > div').first()};
  }
  const intro = await artboard('Game intro card');
  // Intro card seats, in DOM order: Ada (Claude), Hunter 1, Bram, Hunter 2.
  const [claude, hunter1, , hunter2] = await intro.frame.locator('#dc-root svg').evaluateAll(nodes => nodes.map(n => n.innerHTML));
  const sprites = [claude, hunter1, hunter2, hunter1.replace(/#b79cf0/gi, colors[3])];
  await writeFile(resolve(generated, 'cast-sprites.json'), JSON.stringify(sprites));
  await intro.frame.locator('#dc-root').evaluate((root, {sprites, colors}) => {
    const leaves = [...root.querySelectorAll('*')].filter(node => !node.children.length);
    const leaf = text => leaves.find(node => node.textContent === text);
    // Look every label up before renaming, since "Hunter 2" moves to Bram's seat.
    const [ada, bram, codex, oldHunter2] = ['Ada', 'Bram', 'CODEX', 'Hunter 2'].map(leaf);
    ada.textContent = 'Claude';
    bram.textContent = 'Hunter 2';
    codex.textContent = 'BOT';
    oldHunter2.textContent = 'Hunter 3';
    // Name plates keep the artboard's per-seat accent; match them to the in-game seat colours.
    // The plate's outline is a box-shadow in the subtitle's accent colour, so swap that colour.
    [ada, leaf('Hunter 1'), bram, oldHunter2].forEach((name, seat) => {
      const plate = name.parentElement.parentElement, subtitle = plate.lastElementChild;
      const accent = getComputedStyle(subtitle).color;
      plate.style.boxShadow = plate.style.boxShadow.split(accent).join(colors[seat]);
      plate.style.borderColor = colors[seat];
      subtitle.style.color = colors[seat];
    });
    const svgs = root.querySelectorAll('svg');
    svgs[2].innerHTML = sprites[2];
    svgs[3].innerHTML = sprites[3];
    leaf('GAME 2').textContent = 'FOUR-WAY SHOWDOWN';
    leaf('FREE FOR ALL · 4 PLAYERS · EVERY BOMB FOR ITSELF').textContent = 'FREE FOR ALL · 11 × 11 ARENA';
    leaf('A fresh arena. The same objective.').textContent = 'Claude and three Hunters enter the arena.';
  }, {sprites, colors});
  await intro.surface.screenshot({path: resolve(generated, 'opening.png'), animations: 'disabled'});
  if (stats) {
    const ending = await artboard('Victory / end card');
    await ending.frame.locator('#dc-root').evaluate((root, {stats, sprites, names, colors}) => {
      const leaf = text => [...root.querySelectorAll('*')].find(node => !node.children.length && node.textContent === text);
      const [, ...loserSprites] = root.querySelectorAll('svg');
      const markers = ['Bram', 'Hunter 1', 'Hunter 2'].map(leaf);
      const result = leaf('CLAUDE OPUS 5.5');
      if (stats.winner !== 0) throw Error('This card layout assumes Claude won.');
      result.parentElement.previousElementSibling.innerHTML = 'CLAUDE<br>WINS';
      result.style.background = colors[0];
      leaf('GAME 1 · LAST STANDING').textContent = 'FREE FOR ALL · LAST STANDING';
      leaf('[TICK]').textContent = stats.ticks;
      for (const value of [stats.knockouts, stats.bombs]) leaf('[N]').textContent = value;
      [1, 2, 3].forEach((id, i) => {
        loserSprites[i].innerHTML = sprites[id];
        markers[i].textContent = names[id];
      });
    }, {stats, sprites, names, colors});
    await ending.surface.screenshot({path: resolve(generated, 'ending.png'), animations: 'disabled'});
  }
} finally {
  await browser.close();
}
