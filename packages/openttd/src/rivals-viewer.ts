// The Rival Lines episode page: OpenTTD world screenshots under a camera, with company scoreboards,
// a net-worth race, captions and cards drawn on one canvas. Rendered frame by frame by
// scripts/giantwake-render.ts (window.sg.capture), so every frame is a pure function of video time.

export type Camera = {x: number; y: number; w: number};
export type Shot = {v0: number; v1: number; c0: number; c1: number; cam: Camera; label?: string};
export type CutLine = {v0: number; v1: number; who: string; text: string; kind: 'say' | 'broadcast' | 'message' | 'presenter' | 'news'; card?: string;
  tool?: string; cost?: number; to?: string; changed?: boolean; final?: boolean; headline?: string; day?: number};
export type Plan = {plan: string; expected: number; by: number; changed: boolean; turn: number} | null;
export type Cut = {duration: number; shots: Shot[]; lines: CutLine[]; result?: any};
export type Frame = {index: number; day: number; turn: number; phase: string; plans?: Plan[];
  companies: {name: string; net_worth: number; balance: number; loan: number; vehicles: number; crashed: number; income: number;
    delivered: Record<string, number>}[];
  vehicles: {kind: string; x: number; y: number; moving: boolean}[][]};
export type Labels = {name: string; x: number; y: number; kind: 'industry' | 'town' | 'hq'; side?: number; from?: number}[];

export function viewerHtml(data: {frames: Frame[]; images: string[]; cut: Cut; labels: Labels; mapSize: number; imageScale?: number; northHeight: number;
  imageSize: {w: number; h: number}; seats: {name: string; family: string; company: string; colour: string}[]; days: number; turns: number}, scale = 2): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#000}canvas{display:block}</style></head>
<body><canvas id="c" width="${1920 * scale}" height="${1080 * scale}"></canvas><script>
const D = ${JSON.stringify(data)};
const S = ${scale};
const W = 1920, H = 1080;
const canvas = document.getElementById('c'), ctx = canvas.getContext('2d');
const cache = new Map();
function image(i) {
  if (cache.has(i)) return cache.get(i);
  const img = new Image(); img.src = D.images[i];
  const p = img.decode().then(() => img);
  cache.set(i, p);
  if (cache.size > 8) cache.delete(cache.keys().next().value);
  return p;
}
const K = D.imageScale || 1;
const project = (x, y) => ({x: K * 32 * (y - x + D.mapSize - 2), y: K * (16 * (x + y) + 16 - 8 * D.northHeight - (32 - 8 * D.northHeight - 150))});
const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
const money = n => (n < 0 ? '−' : '') + '£' + Math.abs(Math.round(n)).toLocaleString('en-GB');
const COLOURS = D.seats.map(s => s.colour);

function at(t) {
  const shots = D.cut.shots;
  let k = shots.findIndex(s => t < s.v1);
  if (k < 0) k = shots.length - 1;
  const s = shots[k];
  const f = s.v1 > s.v0 ? Math.min(1, Math.max(0, (t - s.v0) / (s.v1 - s.v0))) : 0;
  const frame = Math.round(s.c0 + (s.c1 - s.c0) * f);
  // The camera eases from the previous shot's camera over the first 0.7 s of a shot.
  const prev = k > 0 ? shots[k - 1].cam : s.cam;
  const e = ease((t - s.v0) / 0.7);
  const cam = {x: prev.x + (s.cam.x - prev.x) * e, y: prev.y + (s.cam.y - prev.y) * e, w: prev.w * Math.pow(s.cam.w / prev.w, e)};
  return {frame, cam, shot: s};
}

function panel(x, y, w, h, colour) {
  ctx.fillStyle = 'rgba(20,20,19,0.86)'; roundRect(x, y, w, h, 14); ctx.fill();
  ctx.fillStyle = colour; roundRect(x, y, w, 8, 4); ctx.fill();
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function text(s, x, y, size, colour, weight = 600, align = 'left') {
  ctx.font = weight + ' ' + size + 'px "Inter","Helvetica Neue",Arial,sans-serif'; ctx.fillStyle = colour; ctx.textAlign = align; ctx.fillText(s, x, y);
}
function wrap(s, maxWidth, size, weight = 500) {
  ctx.font = weight + ' ' + size + 'px "Inter","Helvetica Neue",Arial,sans-serif';
  const words = s.split(/\\s+/), lines = []; let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxWidth && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  return lines;
}

function world(img, cam, fr) {
  const sw = cam.w, sh = cam.w * 9 / 16;
  const sx = cam.x - sw / 2, sy = cam.y - sh / 2;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  const k = W / sw, kt = k * K;
  const toScreen = (x, y) => { const p = project(x, y); return {x: (p.x - sx) * k, y: (p.y - sy) * k}; };
  // Vehicle markers in company colours, so viewers can tell whose train is whose.
  fr.vehicles.forEach((list, c) => list.forEach(v => {
    const p = toScreen(v.x + 0.5, v.y + 0.5);
    const r = Math.max(5, Math.min(13, 7 * kt));
    ctx.beginPath(); ctx.arc(p.x, p.y - 14 * Math.min(kt, 2), r, 0, Math.PI * 2);
    ctx.fillStyle = COLOURS[c]; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#faf9f5'; ctx.stroke();
  }));
  // Place labels.
  for (const l of D.labels) {
    if (l.from !== undefined && fr.index < l.from) continue;
    const p = toScreen(l.x + 1.5, l.y + 1.5);
    if (p.x < -200 || p.x > W + 200 || p.y < -50 || p.y > H + 50) continue;
    const size = l.kind === 'town' ? 22 : 18;
    ctx.font = '700 ' + size + 'px "Inter","Helvetica Neue",Arial,sans-serif';
    const tw = ctx.measureText(l.name).width;
    ctx.fillStyle = l.kind === 'hq' ? COLOURS[l.side] : 'rgba(20,20,19,0.78)';
    roundRect(p.x - tw / 2 - 10, p.y - 60, tw + 20, size + 14, 8); ctx.fill();
    text(l.name, p.x, p.y - 60 + size + 2, size, '#faf9f5', 700, 'center');
  }
}

function scoreboard(fr) {
  const order = [1, 0]; // Bram's company sits on the left of the isometric view, Ada's on the right.
  order.forEach((c, slot) => {
    const seat = D.seats[c], co = fr.companies[c];
    const x = slot === 0 ? 30 : W - 30 - 430, y = 26;
    panel(x, y, 430, 176, COLOURS[c]);
    text(seat.name + ' · ' + seat.family, x + 22, y + 46, 28, '#faf9f5', 700);
    text(seat.company, x + 22, y + 74, 18, '#b0aea5', 500);
    text('NET WORTH', x + 22, y + 112, 15, '#b0aea5', 700);
    text(money(co.net_worth), x + 22, y + 152, 40, co.net_worth >= 0 ? '#faf9f5' : '#e8a598', 800);
    text('CASH', x + 268, y + 112, 15, '#b0aea5', 700);
    text(money(co.balance), x + 268, y + 140, 24, '#faf9f5', 700);
    text(co.vehicles + ' vehicle' + (co.vehicles === 1 ? '' : 's') + (co.crashed ? ' · ' + co.crashed + ' wrecked' : ''), x + 268, y + 166, 16, '#b0aea5', 600);
  });
  // Each company's current plan and forecast, from its latest broadcast: the commentary lane, always on screen.
  order.forEach((c, slot) => {
    const plan = fr.plans && fr.plans[c];
    if (!plan) return;
    const x = slot === 0 ? 30 : W - 30 - 430, y = 214, co = fr.companies[c];
    let lines = wrap(plan.plan, 386, 18);
    if (lines.length > 8) { lines = lines.slice(0, 8); lines[7] = lines[7].replace(/\s*\S*$/, '') + ' …'; }
    const h = 132 + lines.length * 24;
    panel(x, y, 430, h, COLOURS[c]);
    text('THE PLAN', x + 22, y + 36, 15, '#b0aea5', 800);
    if (plan.changed && plan.turn === fr.turn + 1 || plan.changed && plan.turn === fr.turn) {
      ctx.fillStyle = '#e3b341'; roundRect(x + 120, y + 18, 118, 26, 6); ctx.fill();
      text('NEW PLAN', x + 179, y + 37, 15, '#141413', 900, 'center');
    }
    lines.forEach((l, i) => text(l, x + 22, y + 64 + i * 24, 18, '#faf9f5', 500));
    const fy = y + 64 + lines.length * 24 + 20;
    text('Forecast ' + money(plan.expected) + ' by day ' + plan.by, x + 22, fy, 17, '#b0aea5', 700);
    const due = fr.day >= plan.by, gap = co.net_worth - plan.expected;
    const status = due ? (gap >= 0 ? 'beat it by ' + money(gap) : 'missed by ' + money(-gap)) : (plan.by - fr.day) + ' days to go';
    text(status, x + 22, fy + 24, 17, due ? (gap >= 0 ? '#8fd18a' : '#e8a598') : '#b0aea5', 800);
  });
  // Clock and the coal-mine split.
  const cx = W / 2;
  panel(cx - 170, 26, 340, 92, '#6a9bcc');
  text('Day ' + Math.min(fr.day, D.days) + ' of ' + D.days, cx, 70, 30, '#faf9f5', 800, 'center');
  text('Turn ' + Math.min(fr.turn + 1, D.turns) + ' of ' + D.turns, cx, 100, 17, '#b0aea5', 600, 'center');
  const a = fr.companies[0].delivered.mine_coal || 0, b = fr.companies[1].delivered.mine_coal || 0;
  if (a + b > 0) {
    const bw = 340, bx = cx - bw / 2, by = 130;
    panel(bx, by, bw, 50, '#141413');
    text('Northern coal mine split', cx, by + 26, 14, '#b0aea5', 700, 'center');
    const share = b / (a + b);
    ctx.fillStyle = COLOURS[1]; ctx.fillRect(bx + 14, by + 33, (bw - 28) * share, 9);
    ctx.fillStyle = COLOURS[0]; ctx.fillRect(bx + 14 + (bw - 28) * share, by + 33, (bw - 28) * (1 - share), 9);
  }
  // Net-worth race since day 0.
  const series = D.frames.filter(f => f.phase === 'day' || f.index === 0).filter(f => f.index <= fr.index);
  if (series.length > 2) {
    const gx = 30, gy = H - 210, gw = 360, gh = 150;
    panel(gx, gy, gw, gh, '#788c5d');
    text('Net worth race', gx + 16, gy + 32, 16, '#b0aea5', 700);
    const all = D.frames.filter(f => f.phase === 'day').flatMap(f => f.companies.map(c => c.net_worth));
    const lo = Math.min(0, ...all), hi = Math.max(1, ...all);
    const X = d => gx + 16 + (gw - 32) * d / D.days, Y = v => gy + gh - 16 - (gh - 62) * (v - lo) / (hi - lo);
    ctx.strokeStyle = 'rgba(250,249,245,0.25)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(gx + 16, Y(0)); ctx.lineTo(gx + gw - 16, Y(0)); ctx.stroke();
    [0, 1].forEach(c => {
      ctx.strokeStyle = COLOURS[c]; ctx.lineWidth = 3.5; ctx.beginPath();
      series.forEach((f, i) => { const p = [X(f.day), Y(f.companies[c].net_worth)]; i ? ctx.lineTo(...p) : ctx.moveTo(...p); });
      ctx.stroke();
    });
  }
}

function caption(line, t) {
  const fade = Math.min(1, (t - line.v0) / 0.25, (line.v1 + 0.3 - t) / 0.3);
  ctx.globalAlpha = Math.max(0, fade);
  const seat = D.seats.find(s => s.name.toLowerCase() === line.who);
  const colour = seat ? COLOURS[D.seats.indexOf(seat)] : '#6a9bcc';
  const name = seat ? seat.name + ' · ' + seat.family : 'Narrator';
  const maxW = 1000, lines = wrap(line.text, maxW, 30);
  const h = 70 + lines.length * 40, w = maxW + 60, x = W / 2 - w / 2, y = H - 40 - h;
  panel(x, y, w, h, colour);
  if (line.kind === 'news') {
    const nl = wrap(line.text, maxW, 30), nh = 74 + nl.length * 40, ny = H - 40 - nh;
    panel(x, ny, w, nh, '#c0392b');
    text('BREAKING NEWS · DAY ' + line.day, x + 30, ny + 44, 20, '#ff8a7a', 900);
    text(line.headline || '', x + w - 30, ny + 44, 20, '#faf9f5', 800, 'right');
    nl.forEach((l, i) => text(l, x + 30, ny + 90 + i * 40, 30, '#faf9f5', 600));
    ctx.globalAlpha = 1;
    return;
  }
  const tag = line.kind === 'message' ? name + '  →  message to ' + line.to : line.kind === 'say' && line.tool ? name + '  ' + line.tool
    : line.kind === 'broadcast' ? name + (line.final ? '  ·  final word' : line.changed ? '  ·  changes plan' : '  ·  on air') : name;
  text(tag, x + 30, y + 44, 20, colour, 800);
  lines.forEach((l, i) => text(l, x + 30, y + 88 + i * 40, 30, '#faf9f5', 500));
  if (line.cost) text('−' + money(line.cost).replace('−', ''), x + w - 30, y + 44, 20, '#e8a598', 800, 'right');
  ctx.globalAlpha = 1;
}

function card(line, t, fr) {
  ctx.fillStyle = line.card === 'result' || line.card === 'ending' ? 'rgba(20,20,19,0.88)' : 'rgba(20,20,19,0.72)'; ctx.fillRect(0, 0, W, H);
  const k = line.card;
  if (k === 'opening') {
    text('RIVAL LINES', W / 2, 330, 96, '#faf9f5', 900, 'center');
    text(D.days > 400 ? 'Two transport companies. ' + (['', 'One', 'Two', 'Three', 'Four', 'Five'][Math.round(D.days / 360)] || Math.round(D.days / 360)) + ' years. Surprises on the way. Highest net worth wins.'
      : 'Two transport companies. One shared coal mine. One year.', W / 2, 400, 34, '#b0aea5', 500, 'center');
    D.seats.forEach((s, i) => {
      const x = W / 2 + (i === 0 ? 260 : -260);
      panel(x - 220, 470, 440, 150, COLOURS[i]);
      text(s.name, x, 540, 52, '#faf9f5', 800, 'center');
      text(s.family + ' · ' + s.company, x, 590, 24, '#b0aea5', 600, 'center');
    });
    text('vs', W / 2, 560, 40, '#faf9f5', 800, 'center');
  } else if (k === 'rules') {
    text('THE RULES', W / 2, 250, 56, '#faf9f5', 900, 'center');
    const rules = ['Both companies borrow £200,000 and build at the same time', 'The game runs in turns of 15 days; 24 turns make a year',
      'Shared coal mine: the better-served station gets the bigger share', 'Highest net worth on day 360 wins (cash − loan + vehicles)'];
    rules.forEach((r, i) => { panel(W / 2 - 520, 300 + i * 100, 1040, 80, i % 2 ? COLOURS[1] : COLOURS[0]); text(r, W / 2, 352 + i * 100, 30, '#faf9f5', 600, 'center'); });
  } else if (k === 'result' || k === 'ending') {
    const r = D.cut.result;
    text(k === 'ending' ? 'THANKS FOR WATCHING' : 'DAY ' + D.days + ' · FINAL NET WORTH', W / 2, 250, 52, '#faf9f5', 900, 'center');
    if (k === 'result' && r) {
      // Bars grow from a zero line, so a loss reads as a loss.
      const hi = Math.max(0, ...r.companies.map(c => c.net_worth)), lo = Math.min(0, ...r.companies.map(c => c.net_worth));
      const span = Math.max(1, hi - lo), zero = W / 2 - 520 + 1040 * (-lo / span);
      r.companies.forEach((c, i) => {
        const y = 340 + i * 170, seat = D.seats[i];
        text(seat.name + ' · ' + seat.family, W / 2 - 520, y + 30, 34, '#faf9f5', 800);
        const len = 1040 * c.net_worth / span * Math.min(1, (t - line.v0) / 1.2);
        ctx.fillStyle = COLOURS[i]; ctx.fillRect(Math.min(zero, zero + len), y + 50, Math.abs(len), 46);
        ctx.fillStyle = '#faf9f5'; ctx.fillRect(zero - 1.5, y + 44, 3, 58);
        text(money(c.net_worth), W / 2 + 520, y + 30, 34, '#faf9f5', 800, 'right');
        const parts = [[c.delivered.coal, ' t coal'], [c.delivered.wood, ' t wood'], [c.delivered.iron_ore, ' t iron ore'], [c.delivered.steel, ' t steel'],
          [c.delivered.goods, ' crates of goods'], [c.delivered.passengers, ' passengers']].filter(p => p[0] > 0).map(p => p[0].toLocaleString('en-GB') + p[1]);
        text(parts.join(' · ') || 'nothing delivered', W / 2 - 520, y + 130, 22, '#b0aea5', 600);
      });
      if (r.winner) text(r.winner + ' wins', W / 2, 760, 56, COLOURS[D.seats.findIndex(s => s.name === r.winner)], 900, 'center');
    }
    if (k === 'ending') text('The Agent Terrarium', W / 2, 330, 34, '#b0aea5', 600, 'center');
  }
  const lines = wrap(line.text, 1200, 30);
  lines.forEach((l, i) => text(l, W / 2, H - 150 + i * 40 - (lines.length - 1) * 20, 30, '#faf9f5', 500, 'center'));
}

window.sg = {
  duration: D.cut.duration,
  async capture(t, quality) {
    const {frame, cam} = at(t);
    const img = await image(frame);
    const fr = D.frames[frame];
    ctx.setTransform(S, 0, 0, S, 0, 0);
    world(img, cam, fr);
    const line = D.cut.lines.find(l => t >= l.v0 && t < l.v1 + 0.3);
    const cardLine = D.cut.lines.find(l => l.card && t >= l.v0 - 0.4 && t < l.v1 + 0.5);
    if (cardLine) card(cardLine, t, fr);
    else { scoreboard(fr); if (line) caption(line, t); }
    return canvas.toDataURL('image/jpeg', quality);
  },
};
if (!location.search.includes('capture')) { let t0 = performance.now(); const tick = async () => { await window.sg.capture((performance.now() - t0) / 1000 % D.cut.duration, 0.5); requestAnimationFrame(tick); }; tick(); }
</script></body></html>`;
}
