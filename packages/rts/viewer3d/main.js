// Relay War 3D replay viewer: an angled battlefield camera with animated creatures, in the spirit of
// classic RTS games, with all models, names and art our own. Bundled with three.js into one page by
// src/viewer3d.ts. The page draws the WebGL scene and a 2D HUD onto one canvas; window.sg.capture(t)
// returns that frame. Every frame is a pure function of the time, so renders are repeatable.
import * as THREE from "three";

const REPLAY = window.REPLAY, R = REPLAY.rules, TPS = R.tps;
const params = new URLSearchParams(location.search);
const SPEED = Number(params.get("speed") ?? window.SG_SPEED ?? 4);
const W = 1920, H = 1080;
const SCALE = Number(window.SG_SCALE ?? 1);
const stage = document.getElementById("stage");
stage.width = W * SCALE; stage.height = H * SCALE;
const ctx = stage.getContext("2d");
const CUT = window.CUT ?? null;

const TEAM = ["#d97757", "#10a37f"], TEAM_DARK = ["#5e2d1f", "#06463a"], TEAM_LIGHT = ["#f6c9b6", "#a6ecd6"];
const INK = "#f1efe6", MUTED = "#9a978c", PANEL = "rgba(16,17,21,0.86)", EMBER = "#ffb347", DANGER = "#ff5a4f";
const FONT = "'Inter', 'Helvetica Neue', 'DejaVu Sans', Arial, sans-serif";
const seats = REPLAY.seats, frames = REPLAY.frames, registry = REPLAY.registry;
const lastTick = frames[frames.length - 1].t;
const INTRO = CUT ? CUT.gameStartV : Number(window.SG_INTRO ?? 16), OUTRO = 8;
// Intro beats (seconds): title, then the three ways to win, one card each, then the dive into the match.
const cueOf = (pred, fallback) => (CUT ? CUT.lines.find(pred)?.v0 : undefined) ?? fallback;
const BEATS = CUT
  ? { title: 0, rules: cueOf((l) => l.card === "rules", INTRO * 0.3), cards: ["relay", "array", "spire"].map((h, i) => cueOf((l) => l.highlight?.includes(h), INTRO * (0.4 + 0.15 * i))), dive: INTRO - 3 }
  : { title: 0, rules: 4.5, cards: [5.6, 7.9, 10.2], dive: INTRO - 3 };
const gameSeconds = lastTick / TPS / SPEED;
const duration = CUT ? CUT.duration : INTRO + gameSeconds + OUTRO;
const MATCH_END = CUT ? CUT.gameEndV : INTRO + gameSeconds;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = (t) => 1 - (1 - t) ** 3;
const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const clock = (tick) => `${Math.floor(tick / TPS / 60)}:${String(Math.floor(tick / TPS) % 60).padStart(2, "0")}`;
const typeOf = (id) => registry[id]?.[0];
const teamOf = (id) => registry[id]?.[1];
const TITLES = Object.fromEntries([...Object.entries(REPLAY.units), ...Object.entries(REPLAY.buildings)].map(([k, v]) => [k, v.title]));
const maxHp = (type) => (REPLAY.units[type] ?? REPLAY.buildings[type]).hp;

function tickAt(t) {
  if (!CUT) return clamp(t - INTRO, 0, gameSeconds) * TPS * SPEED;
  let g = 0;
  for (const seg of CUT.segments) { if (t < seg.v0) break; g = seg.v1 <= seg.v0 ? seg.g1 : lerp(seg.g0, seg.g1, Math.min(1, (t - seg.v0) / (seg.v1 - seg.v0))); }
  return Math.min(lastTick, g * TPS);
}

// ---------- Frames ----------
function frameIndex(tick) {
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (frames[mid].t <= tick) lo = mid; else hi = mid - 1; }
  return lo;
}
const maps = new Map();
function frameMap(i) {
  let m = maps.get(i);
  if (!m) { m = new Map(frames[i].e.map((e) => [e[0], e])); maps.set(i, m); if (maps.size > 64) maps.delete(maps.keys().next().value); }
  return m;
}
/** Headings change slowly: look a few frames around for motion. */
function sample(tick) {
  const i = frameIndex(tick), a = frames[i], j = Math.min(i + 1, frames.length - 1), b = frames[j];
  const k = b.t > a.t ? clamp((tick - a.t) / (b.t - a.t), 0, 1) : 0;
  const mb = frameMap(j), mp = frameMap(Math.max(0, i - 2)), mn = frameMap(Math.min(frames.length - 1, i + 3));
  const out = [];
  for (const e of a.e) {
    const n = mb.get(e[0]);
    const x = n ? lerp(e[1], n[1], k) : e[1], y = n ? lerp(e[2], n[2], k) : e[2];
    const p = mp.get(e[0]) ?? e, q = mn.get(e[0]) ?? n ?? e;
    const dx = q[1] - p[1], dy = q[2] - p[2];
    const speed = n ? Math.hypot(n[1] - e[1], n[2] - e[2]) : 0;
    out.push({ id: e[0], type: typeOf(e[0]), team: teamOf(e[0]), x, y, hp: n ? lerp(e[3], n[3], k) : e[3], extra: e[4], heading: Math.hypot(dx, dy) > 0.05 ? Math.atan2(dy, dx) : null, moving: speed > 0.08 });
  }
  return { a, b, k, i, out };
}

// ---------- Events ----------
const deaths = REPLAY.events.filter((e) => e.type === "unit_lost" || e.type === "building_destroyed").map((e) => {
  if (e.type === "unit_lost") return { tick: e.tick, x: e.pos.x, y: e.pos.y, big: e.unit === "warden" || e.unit === "commander", team: e.team, id: e.id, type: e.unit };
  for (let i = frameIndex(e.tick); i >= 0; i--) { const f = frameMap(i).get(e.id); if (f) return { tick: e.tick, x: f[1], y: f[2], big: true, building: true, team: e.team, id: e.id, type: e.building }; }
  return null;
}).filter(Boolean);
const lanceHits = REPLAY.events.filter((e) => e.type === "lance_hit");
function feedLine(e) {
  const n = (t) => seats[t].team;
  switch (e.type) {
    case "relay_captured": return { text: `${n(e.team)} takes relay ${e.relay.toUpperCase()}`, team: e.team };
    case "building_destroyed": return { text: `${n(e.team)} loses a ${TITLES[e.building]}`, team: 1 - e.team };
    case "lance_fired": return { text: `${n(e.team)} calls the ORBITAL LANCE`, team: e.team };
    case "lance_hit": return e.killed.length ? { text: `Lance strike: ${e.killed.length} destroyed`, team: e.team } : null;
    case "uplink": return { text: `${n(e.team)} Uplink ${e.percent}%`, team: e.team };
    case "building_done": return e.building === "outpost" ? { text: `${n(e.team)} opens an Outpost`, team: e.team } : null;
    case "building_started": return e.building === "array" ? { text: `${n(e.team)} starts a SIGNAL ARRAY`, team: e.team } : null;
    case "array_online": return { text: `${n(e.team)} SIGNAL ARRAY ONLINE: ${R.array.holdSeconds} s to win`, team: e.team };
    case "array_countdown": return e.secondsLeft <= 30 ? { text: `${n(e.team)} Array: ${e.secondsLeft} s left`, team: e.team } : null;
    case "commander_down": return { text: `${n(e.team)} COMMANDER DOWN (-${R.commander.uplinkPenalty}% Uplink)`, team: 1 - e.team };
    case "commander_back": return { text: `${n(e.team)} Commander rebuilt`, team: e.team };
    case "shield_up": return { text: `${n(e.team)} raises the Shield Dome`, team: e.team };
    case "match_over": return { text: e.winner === null ? "Draw" : e.reason === "spire" ? `${n(e.winner)} destroys the Spire` : e.reason === "uplink" ? `${n(e.winner)} completes the Uplink` : e.reason === "array" ? `${n(e.winner)} holds the Signal Array` : `${n(e.winner)} wins on time`, team: e.winner };
    default: return null;
  }
}
const feed = REPLAY.events.map((e) => ({ tick: e.tick, line: feedLine(e) })).filter((x) => x.line);
const says = [0, 1].map((seat) => REPLAY.orders.filter((o) => o.seat === seat && o.say));

// ---------- Camera path: follows where the action is, smoothed, deterministic ----------
// ---------- Director ----------
// Activity of each frame (shots, deaths, strikes, captures, construction, armies) is binned into 10-unit cells.
// A "spot" is a 3x3 block of cells, about what the main camera frames. The director holds a spot for at least
// a few seconds and cuts to another only when it is clearly busier; a second director picks the busiest spot
// away from the main one for the inset camera.
const CELL = 10, CW = Math.ceil(R.width / CELL), CH = Math.ceil(R.height / CELL);
const ARMY = new Set(["trooper", "lancer", "warden", "wasp"]);
const activity = frames.map((f, i) => {
  const next = frames[Math.min(i + 1, frames.length - 1)], pts = [];
  for (const sh of next.s) pts.push([sh[1], sh[2], 1]);
  for (const d of deaths) if (d.tick > f.t - 5 && d.tick <= next.t + 5) pts.push([d.x, d.y, d.building ? 8 : 4]);
  for (const h of lanceHits) if (Math.abs(h.tick - f.t) < 30) pts.push([h.pos.x, h.pos.y, 12]);
  for (const st of f.st) pts.push([st[0], st[1], 6]);
  f.r.forEach((r, k) => { if (r[1] > 0 || r[2] > 0) pts.push([R.relays[k].pos.x, R.relays[k].pos.y, 1.5]); });
  for (const e of f.e) { const ty = typeOf(e[0]); if (ARMY.has(ty)) pts.push([e[1], e[2], 0.12]); else if (REPLAY.buildings[ty] && e[4] < 0) pts.push([e[1], e[2], ty === "array" ? 2 : 0.8]); else if (ty === "array") pts.push([e[1], e[2], 3]); else if (ty === "commander") pts.push([e[1], e[2], 0.3]); }
  const cells = new Float32Array(CW * CH);
  for (const [x, y, w] of pts) cells[clamp(Math.floor(y / CELL), 0, CH - 1) * CW + clamp(Math.floor(x / CELL), 0, CW - 1)] += w;
  return { pts, cells };
});
// Smooth over time, looking a little ahead so the camera arrives as a fight starts.
const smoothCells = frames.map((_, i) => {
  const out = new Float32Array(CW * CH);
  for (let j = i - 6; j <= i + 10; j++) {
    if (j < 0 || j >= frames.length) continue;
    const w = Math.exp(-(((j - i - 2) / 6) ** 2)), c = activity[j].cells;
    for (let k = 0; k < out.length; k++) out[k] += c[k] * w;
  }
  return out;
});
function spotScore(i, cx, cy) {
  const c = smoothCells[i]; let s = 0;
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) if (x >= 0 && y >= 0 && x < CW && y < CH) s += c[y * CW + x];
  return s;
}
const HOLD = Math.round((4 * SPEED * TPS) / 5); // frames in about 4 video seconds
const cellOf = (p) => ({ cx: clamp(Math.floor(p.x / CELL), 1, CW - 2), cy: clamp(Math.floor(p.y / CELL), 1, CH - 2) });
function direct(avoid, start) {
  const shots = []; let cur = start, since = 0;
  for (let i = 0; i < frames.length; i++) {
    let best = null, bs = 0.25;
    for (let cy = 1; cy < CH - 1; cy++) for (let cx = 1; cx < CW - 1; cx++) {
      if (avoid && Math.max(Math.abs(cx - avoid[i].cx), Math.abs(cy - avoid[i].cy)) < 4) continue;
      const v = spotScore(i, cx, cy); if (v > bs) { bs = v; best = { cx, cy }; }
    }
    const sc = cur ? spotScore(i, cur.cx, cur.cy) : 0;
    if (best && !cur) { cur = best; since = i; }
    else if (best && Math.max(Math.abs(best.cx - cur.cx), Math.abs(best.cy - cur.cy)) <= 1) { if (bs > sc) cur = best; }
    else if (best && ((i - since >= HOLD && bs > sc * 1.4 + 0.4) || (i - since >= HOLD / 3 && bs > sc * 3 + 2))) { cur = best; since = i; } // a dying spot is left sooner
    if (avoid && cur && Math.max(Math.abs(cur.cx - avoid[i].cx), Math.abs(cur.cy - avoid[i].cy)) < 4) { cur = best; since = i; }
    shots.push(cur ? { cx: cur.cx, cy: cur.cy, score: spotScore(i, cur.cx, cur.cy), since } : null);
  }
  return shots;
}
// Where in the spot the action is: the weighted centre of nearby activity.
function spotTarget(i, shot) {
  if (!shot) return null;
  const x0 = (shot.cx - 1) * CELL, x1 = (shot.cx + 2) * CELL, y0 = (shot.cy - 1) * CELL, y1 = (shot.cy + 2) * CELL;
  let sx = 0, sy = 0, sw = 0;
  for (let j = Math.max(0, i - 4); j <= Math.min(frames.length - 1, i + 6); j++) for (const [x, y, w] of activity[j].pts) if (x >= x0 && x < x1 && y >= y0 && y < y1) { sx += x * w; sy += y * w; sw += w; }
  return sw > 0 ? { x: sx / sw, y: sy / sw } : { x: (shot.cx + 0.5) * CELL, y: (shot.cy + 0.5) * CELL };
}
const mainShots = direct(null, cellOf(R.spires[0]));
const insetShots = direct(mainShots, null);
const mainTargets = mainShots.map((sh, i) => spotTarget(i, sh));
const insetTargets = insetShots.map((sh, i) => spotTarget(i, sh));
// The inset shows only while something is happening there, and stays up for at least HOLD frames.
window.sgDirector = () => ({ mainShots, insetShots, score: (i, cx, cy) => spotScore(i, cx, cy) });
const insetOn = (() => {
  const on = []; let state = false, since = -1e9;
  insetShots.forEach((sh, i) => {
    const v = sh?.score ?? 0;
    if (!state && v >= 2.5) { state = true; since = i; }
    else if (state && i - since >= HOLD && v < 1) state = false;
    on.push(state);
  });
  return on;
})();
function smoothPath(targets, fi, sigma) {
  let sx = 0, sy = 0, sw = 0;
  const c = Math.round(fi), win = Math.ceil(sigma * 2.5);
  for (let i = Math.max(0, c - win); i <= Math.min(frames.length - 1, c + win); i++) {
    const p = targets[i]; if (!p) continue;
    const g = Math.exp(-(((i - fi) / sigma) ** 2)); sx += p.x * g; sy += p.y * g; sw += g;
  }
  return sw > 0 ? { x: sx / sw, y: sy / sw } : { x: R.spires[0].x, y: R.spires[0].y };
}
function cameraAt(tick) { return smoothPath(mainTargets, tick / 5, 5); }
function insetAt(tick) {
  const fi = tick / 5, i = clamp(Math.round(fi), 0, frames.length - 1);
  if (!insetOn[i]) return null;
  // Snap at the inset's own cuts instead of panning across the map.
  const since = insetShots[i].since, local = insetTargets.map((p, j) => (j >= since ? p : null));
  return { ...smoothPath(local, fi, 4), age: (i - Math.max(since, insetOn.lastIndexOf(false, i) + 1)) };
}
const LANDMARKS = [
  ...R.relays.map((r) => ({ name: `Relay ${r.id}`, ...r.pos })),
  { name: "West base", ...R.spires[0] }, { name: "East base", ...R.spires[1] },
  ...R.sites.map((st) => ({ name: `${st.id} site`, ...st.pos })),
];
const placeName = (p) => LANDMARKS.reduce((b, l) => (Math.hypot(l.x - p.x, l.y - p.y) < Math.hypot(b.x - p.x, b.y - p.y) ? l : b)).name.toUpperCase();

// ---------- three.js scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W * SCALE, H * SCALE, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
scene.background = new THREE.Color("#141219");
scene.fog = new THREE.Fog("#141219", 90, 180);
const camera = new THREE.PerspectiveCamera(36, W / H, 1, 400);
const insetCam = new THREE.PerspectiveCamera(36, 16 / 9, 1, 400);
const INSET = { x: 24, y: 420, w: 512, h: 288 };
scene.add(new THREE.HemisphereLight("#b8c4ff", "#3a2a22", 0.9));
const sun = new THREE.DirectionalLight("#ffe7c4", 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 200 });
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);

const mat = (color, opts = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.1, flatShading: true, ...opts });
const TEAM_MATS = [0, 1].map((t) => ({
  skin: mat(TEAM[t], { roughness: 0.55 }),
  dark: mat(TEAM_DARK[t], { roughness: 0.8 }),
  light: mat(TEAM_LIGHT[t], { roughness: 0.5 }),
  glow: new THREE.MeshStandardMaterial({ color: TEAM_LIGHT[t], emissive: TEAM[t], emissiveIntensity: 2.2, flatShading: true }),
  metal: mat("#8d8a92", { roughness: 0.4, metalness: 0.6 }),
  shell: mat("#34333a", { roughness: 0.4, metalness: 0.55 }),
}));
const EYE = new THREE.MeshStandardMaterial({ color: "#fff6d0", emissive: "#ffe38a", emissiveIntensity: 2.5 });
const EMBER_MAT = new THREE.MeshStandardMaterial({ color: "#ffcf80", emissive: "#ff9a2e", emissiveIntensity: 1.8, roughness: 0.3, flatShading: true });

// Terrain: a gently rolling moon surface, coloured by height, with darker rock ridges.
(() => {
  const geo = new THREE.PlaneGeometry(R.width + 40, R.height + 40, 160, 112);
  geo.rotateX(-Math.PI / 2);
  geo.translate(R.width / 2, 0, R.height / 2);
  const pos = geo.attributes.position, colors = [];
  const inRock = (x, z) => R.rocks.some((r) => x > r.x - 0.5 && x < r.x + r.w + 0.5 && z > r.y - 0.5 && z < r.y + r.h + 0.5);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    let h = Math.sin(x * 0.13) * 0.35 + Math.cos(z * 0.17 + x * 0.05) * 0.35 + Math.sin(x * 0.41 + z * 0.37) * 0.12;
    const outside = x < 0 || z < 0 || x > R.width || z > R.height;
    if (outside) h += 2.5 + 2 * hash(i);
    pos.setY(i, h);
    const c = new THREE.Color().setHSL(0.07, 0.12, 0.2 + h * 0.04 + hash(i * 3) * 0.025);
    if (outside) c.setHSL(0.68, 0.1, 0.12);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }));
  ground.receiveShadow = true;
  scene.add(ground);
  // Rocks: clusters of jagged boulders filling each ridge.
  const rockMat = mat("#5b5560", { roughness: 0.9 });
  R.rocks.forEach((r, ri) => {
    const n = Math.max(3, Math.round((r.w * r.h) / 3.5));
    for (let k = 0; k < n; k++) {
      const s = 1.2 + hash(ri * 50 + k) * 1.1;
      const g = new THREE.DodecahedronGeometry(s, 0);
      const m = new THREE.Mesh(g, rockMat);
      m.position.set(r.x + 0.8 + hash(ri * 13 + k) * (r.w - 1.6), s * 0.55, r.y + 0.8 + hash(ri * 17 + k * 3) * (r.h - 1.6));
      m.rotation.set(hash(k) * 3, hash(k + 1) * 3, hash(k + 2) * 3);
      m.scale.set(1, 0.9 + hash(ri + k) * 0.9, 1);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    }
  });
  // Craters and scattered pebbles.
  const pebble = new THREE.IcosahedronGeometry(0.18, 0), pebbleMat = mat("#6a6470");
  for (let i = 0; i < 260; i++) {
    const m = new THREE.Mesh(pebble, pebbleMat);
    m.position.set(hash(i * 7) * R.width, 0.2, hash(i * 11 + 5) * R.height);
    m.scale.setScalar(0.5 + hash(i) * 1.4);
    scene.add(m);
  }
  // Pads: faint platforms.
  const padGeo = new THREE.CylinderGeometry(2.0, 2.2, 0.12, 6), padMat = mat("#625e6a", { roughness: 0.5, metalness: 0.3 });
  for (const team of [0, 1]) for (const p of REPLAY.pads[team]) {
    if (team === 1 && p.site !== "home") continue;
    const m = new THREE.Mesh(padGeo, padMat); m.position.set(p.pos.x, 0.12, p.pos.y); m.receiveShadow = true; scene.add(m);
  }
})();

// Ember nodes: glowing crystal clusters that shrink as they are mined.
const nodeMeshes = REPLAY.nodes.map((n, i) => {
  const g = new THREE.Group();
  for (let k = 0; k < 4; k++) {
    const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.6 + hash(i * 9 + k) * 0.5, 0), EMBER_MAT);
    c.scale.set(0.6, 1.8 + hash(i + k) * 1.2, 0.6);
    c.position.set((hash(i * 3 + k) - 0.5) * 1.6, 0.9, (hash(i * 5 + k) - 0.5) * 1.6);
    c.rotation.set((hash(k + i) - 0.5) * 0.6, hash(k) * 3, (hash(k + 2 * i) - 0.5) * 0.6);
    c.castShadow = true;
    g.add(c);
  }
  g.position.set(n.pos.x, 0, n.pos.y);
  scene.add(g);
  return g;
});
const emberLights = [];
for (const site of [...R.sites.map((s) => s.pos), R.spires[0], R.spires[1]]) {
  const l = new THREE.PointLight("#ff9a2e", 12, 14, 1.6);
  const isHome = site === R.spires[0] || site === R.spires[1];
  l.position.set(isHome ? (site.x < 60 ? 5 : 115) : site.x, 2, isHome ? 36 : site.y + (site.y < 36 ? -2 : 2));
  scene.add(l); emberLights.push(l);
}

// Relays: tall pylons with a ring; colour and light follow the owner.
const relayParts = R.relays.map((r) => {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3, 1, 8), mat("#2e2c35", { metalness: 0.5 }));
  base.position.y = 0.5; base.castShadow = true; base.receiveShadow = true;
  const neutral = mat("#9b978c", { metalness: 0.4 });
  const mast = new THREE.Group();
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2, leg = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.4, 7.5, 5), neutral);
    leg.position.set(Math.cos(a) * 1.0, 4.2, Math.sin(a) * 1.0); leg.rotation.set(-Math.sin(a) * 0.17, 0, Math.cos(a) * 0.17); leg.castShadow = true; mast.add(leg);
  }
  const halo = new THREE.Mesh(new THREE.TorusGeometry(1.8, 0.12, 6, 32), neutral); halo.rotation.x = Math.PI / 2; halo.position.y = 8.6; mast.add(halo);
  const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 1), new THREE.MeshStandardMaterial({ color: "#ddd", emissive: "#999", emissiveIntensity: 1, flatShading: true }));
  orb.position.y = 8.6;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(R.relay.radius, 0.12, 6, 64), new THREE.MeshBasicMaterial({ color: "#9b978c", transparent: true, opacity: 0.6 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.3;
  const capture = [0, 1].map((t) => { const m = new THREE.Mesh(new THREE.RingGeometry(R.relay.radius + 0.4 + t * 0.7, R.relay.radius + 0.9 + t * 0.7, 64, 1, 0, 0.01), new THREE.MeshBasicMaterial({ color: TEAM[t], side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; m.position.y = 0.35; return m; });
  const light = new THREE.PointLight("#ffffff", 0, 22, 1.5); light.position.y = 9;
  g.add(base, mast, orb, ring, ...capture, light);
  g.position.set(r.pos.x, 0, r.pos.y);
  scene.add(g);
  return { g, mast, orb, ring, capture, light };
});

// ---------- Robots ----------
// Each builder returns a group whose named parts the animator moves. Faces +x.
function part(geo, material, x, y, z, parent, cast = true) { const m = new THREE.Mesh(geo, material); m.position.set(x, y, z); m.castShadow = cast; parent.add(m); return m; }
const G = {
  sphere: (r, w = 8, h = 6, ...rest) => new THREE.SphereGeometry(r, w, h, ...rest),
  box: (x, y, z) => new THREE.BoxGeometry(x, y, z),
  cone: (r, h, s = 6) => new THREE.ConeGeometry(r, h, s),
  cyl: (a, b, h, s = 6) => new THREE.CylinderGeometry(a, b, h, s),
};
const geoCache = new Map();
const cg = (key, f) => { if (!geoCache.has(key)) geoCache.set(key, f()); return geoCache.get(key); };
const ROTOR_MAT = new THREE.MeshBasicMaterial({ color: "#e8e6df", transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });

// A two-segment mechanical leg: thigh from the hip, shin bent back to a flat foot. `knee` > 0 bends like a dog's hind leg.
function leg(parent, M, x, z, len, thick, key, knee = 0.5) {
  const hip = new THREE.Group(); hip.position.set(x, len, z); parent.add(hip);
  const up = len / (2 * Math.cos(knee)), low = up;
  part(cg(`hipj${key}`, () => G.sphere(thick * 1.25, 6, 5)), M.shell, 0, 0, 0, hip);
  const thigh = part(cg(`thigh${key}`, () => { const g = G.box(thick * 1.5, up, thick * 1.5); g.translate(0, -up / 2, 0); return g; }), M.skin, 0, 0, 0, hip);
  thigh.rotation.z = knee;
  const kj = new THREE.Group(); kj.position.set(Math.sin(knee) * up, -Math.cos(knee) * up, 0); hip.add(kj);
  part(cg(`kneej${key}`, () => G.sphere(thick, 6, 5)), M.light, 0, 0, 0, kj);
  const shin = part(cg(`shin${key}`, () => { const g = G.cyl(thick * 0.55, thick * 0.4, low, 5); g.translate(0, -low / 2, 0); return g; }), M.shell, 0, 0, 0, kj);
  shin.rotation.z = -knee * 2;
  part(cg(`foot${key}`, () => G.box(thick * 2.4, thick * 0.6, thick * 1.8)), M.dark, 0, -len + thick * 0.3, 0, hip, false);
  return hip;
}
function wheel(parent, M, x, y, z, r, w, key) {
  const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g);
  part(cg(`tyre${key}`, () => G.cyl(r, r, w, 10).rotateX(Math.PI / 2)), M.shell, 0, 0, 0, g);
  part(cg(`hub${key}`, () => G.box(r * 1.2, r * 0.35, w * 1.08)), M.light, 0, 0, 0, g, false);
  return g;
}

const BUILD = {
  // A six-wheeled hauler rover with a sensor mast; carries glowing Ember in its open bed.
  drone(M) {
    const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
    part(cg("dchassis", () => G.box(1.9, 0.45, 1.0)), M.skin, 0, 0.6, 0, body);
    part(cg("dcab", () => G.box(0.6, 0.45, 0.85)), M.dark, 0.6, 1.0, 0, body);
    part(cg("dvisor", () => G.box(0.05, 0.14, 0.7)), EYE, 0.91, 1.05, 0, body, false);
    part(cg("dbed", () => G.box(0.9, 0.18, 0.9)), M.shell, -0.35, 0.9, 0, body);
    part(cg("dmast", () => G.cyl(0.04, 0.04, 0.7, 4)), M.shell, 0.45, 1.5, 0.3, body);
    part(cg("dlamp", () => G.sphere(0.08, 4, 3)), M.glow, 0.45, 1.85, 0.3, body, false);
    const wheels = [];
    for (const side of [-1, 1]) for (const k of [-0.65, 0, 0.65]) wheels.push(wheel(body, M, k, 0.32, side * 0.6, 0.32, 0.22, "d"));
    const cargo = part(cg("dcargo", () => new THREE.OctahedronGeometry(0.32, 0)), EMBER_MAT, -0.35, 1.3, 0, body);
    return { g, body, wheels, cargo, wheelR: 0.32, stride: 12, height: 0 };
  },
  // A humanoid rifle robot: visor head, armoured torso, backpack power cell.
  trooper(M) {
    const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
    part(cg("tpelvis", () => G.box(0.4, 0.3, 0.6)), M.shell, 0, 1.3, 0, body);
    part(cg("ttorso", () => G.box(0.55, 0.75, 0.8)), M.skin, 0.02, 1.85, 0, body);
    part(cg("tchest", () => G.box(0.1, 0.25, 0.4)), M.light, 0.3, 1.95, 0, body);
    part(cg("tpack", () => G.box(0.3, 0.55, 0.55)), M.dark, -0.4, 1.9, 0, body);
    part(cg("tcell", () => G.cyl(0.1, 0.1, 0.45, 6)), M.glow, -0.58, 1.9, 0, body, false);
    const head = part(cg("thead", () => G.box(0.4, 0.34, 0.36)), M.dark, 0.05, 2.45, 0, body);
    part(cg("tvisor", () => G.box(0.06, 0.1, 0.3)), EYE, 0.26, 2.48, 0, body, false);
    const arms = [-1, 1].map((side) => {
      const sh = new THREE.Group(); sh.position.set(0.05, 2.1, side * 0.52); body.add(sh);
      part(cg("tshoulder", () => G.box(0.36, 0.3, 0.3)), M.skin, 0, 0, 0, sh);
      part(cg("tupper", () => G.box(0.16, 0.5, 0.16).translate(0, -0.3, 0)), M.shell, 0, 0, 0, sh);
      part(cg("tfore", () => G.box(0.5, 0.15, 0.15).translate(0.25, 0, 0)), M.shell, 0, -0.55, 0, sh);
      if (side > 0) {
        part(cg("trifle", () => G.box(1.0, 0.16, 0.12)), M.dark, 0.55, -0.48, -0.1, sh);
        part(cg("tmuzzle", () => G.box(0.12, 0.08, 0.08)), M.glow, 1.08, -0.48, -0.1, sh, false);
      }
      return sh;
    });
    const legs = [-1, 1].map((side) => leg(body, M, -0.02, side * 0.22, 1.2, 0.12, "t", -0.25));
    return { g, body, legs, arms, head, stride: 10, height: 0 };
  },
  // A four-legged walker (dog-like gait) carrying a mortar on its back.
  lancer(M) {
    const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
    part(cg("lbody", () => G.box(2.1, 0.55, 0.95)), M.skin, 0, 1.75, 0, body);
    part(cg("lbelly", () => G.box(1.6, 0.25, 0.7)), M.shell, 0, 1.38, 0, body);
    part(cg("lhead", () => G.box(0.45, 0.35, 0.6)), M.dark, 1.2, 1.8, 0, body);
    part(cg("leye", () => G.box(0.05, 0.08, 0.45)), EYE, 1.43, 1.85, 0, body, false);
    const sac = part(cg("lcell", () => G.cyl(0.22, 0.22, 0.8, 8).rotateX(Math.PI / 2)), M.glow, -0.75, 2.2, 0, body);
    const neck = new THREE.Group(); neck.position.set(0.15, 2.05, 0); body.add(neck);
    part(cg("lmount", () => G.box(0.7, 0.35, 0.7)), M.dark, 0, 0.15, 0, neck);
    part(cg("lbarrel", () => G.cyl(0.2, 0.26, 1.9, 8).translate(0, 1.0, 0)), M.shell, 0, 0.2, 0, neck);
    part(cg("lmuzzle", () => G.cyl(0.27, 0.27, 0.2, 8)), M.light, 0, 2.1, 0, neck);
    neck.rotation.z = -0.55;
    const legs = [];
    for (const k of [0.75, -0.75]) for (const side of [-1, 1]) legs.push(leg(body, M, k, side * 0.55, 1.5, 0.17, "l", k > 0 ? -0.45 : 0.45));
    return { g, body, legs, neck, sac, stride: 9, height: 0 };
  },
  // A heavy tracked tank-bot with a front shield and twin cannons.
  warden(M) {
    const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
    const wheels = [];
    for (const side of [-1, 1]) {
      part(cg("wtrack", () => G.box(3.6, 0.9, 0.7)), M.shell, 0, 0.55, side * 1.25, body);
      part(cg("wguard", () => G.box(3.8, 0.12, 0.8)), M.skin, 0, 1.05, side * 1.25, body);
      for (const k of [-1.2, -0.4, 0.4, 1.2]) wheels.push(wheel(body, M, k, 0.5, side * 1.62, 0.36, 0.08, "w"));
    }
    part(cg("whull", () => G.box(3.2, 0.9, 1.9)), M.skin, 0, 1.3, 0, body);
    const turret = new THREE.Group(); turret.position.set(-0.2, 2.0, 0); body.add(turret);
    part(cg("wturret", () => G.box(1.7, 0.7, 1.5)), M.dark, 0, 0.1, 0, turret);
    for (const z of [-0.32, 0.32]) part(cg("wgun", () => G.cyl(0.13, 0.15, 1.8, 6).rotateZ(-Math.PI / 2)), M.shell, 1.6, 0.15, z, turret);
    part(cg("weye", () => G.box(0.05, 0.12, 0.9)), EYE, 0.86, 0.3, 0, turret, false);
    part(cg("wlight", () => G.box(0.4, 0.12, 0.4)), M.glow, -0.4, 0.5, 0, turret, false);
    const horn = part(cg("wshield", () => G.box(0.25, 1.1, 2.3)), M.light, 1.75, 1.3, 0, body);
    horn.rotation.z = -0.35;
    return { g, body, wheels, horn, turret, wheelR: 0.36, stride: 6, height: 0 };
  },
  // The Commander: a tall battle mech with shoulder cannons, a glowing core and a command mast.
  commander(M) {
    const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
    part(cg("cpelvis", () => G.box(0.6, 0.45, 1.0)), M.shell, 0, 2.0, 0, body);
    part(cg("ctorso", () => G.box(1.0, 1.1, 1.5)), M.skin, 0, 2.85, 0, body);
    part(cg("ccore", () => G.sphere(0.25, 8, 6)), M.glow, 0.52, 2.95, 0, body, false);
    part(cg("cplate", () => G.box(0.15, 0.6, 1.2)), M.light, 0.52, 2.55, 0, body);
    const head = part(cg("chead", () => G.box(0.55, 0.42, 0.55)), M.dark, 0.1, 3.65, 0, body);
    part(cg("cvisor", () => G.box(0.06, 0.12, 0.45)), EYE, 0.38, 3.68, 0, body, false);
    part(cg("cmast", () => G.cyl(0.03, 0.03, 1.4, 4)), M.shell, -0.4, 4.2, 0.4, body);
    part(cg("cbeacon", () => G.sphere(0.12, 6, 4)), M.glow, -0.4, 4.95, 0.4, body, false);
    const arms = [-1, 1].map((side) => {
      const sh = new THREE.Group(); sh.position.set(0, 3.15, side * 0.95); body.add(sh);
      part(cg("cpad", () => G.box(0.7, 0.45, 0.5)), M.skin, 0, 0.1, 0, sh);
      part(cg("cupper", () => G.box(0.25, 0.75, 0.25).translate(0, -0.45, 0)), M.shell, 0, 0, 0, sh);
      part(cg("ccannon", () => G.cyl(0.14, 0.18, 1.3, 6).rotateZ(-Math.PI / 2)), M.dark, 0.55, -0.85, 0, sh);
      part(cg("cmuzzle", () => G.cyl(0.1, 0.1, 0.12, 6).rotateZ(-Math.PI / 2)), M.glow, 1.22, -0.85, 0, sh, false);
      return sh;
    });
    for (const side of [-1, 1]) part(cg("cpod", () => G.box(0.5, 0.35, 0.4)), M.dark, -0.2, 3.65, side * 0.75, body);
    const legs = [-1, 1].map((side) => leg(body, M, 0, side * 0.42, 2.0, 0.2, "c", -0.3));
    return { g, body, legs, arms, head, stride: 7, height: 0 };
  },
  // A quad-rotor gunship.
  wasp(M) {
    const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
    part(cg("apod", () => { const s = G.sphere(0.6, 8, 6); s.scale(1.6, 0.55, 0.9); return s; }), M.skin, 0, 0, 0, body);
    part(cg("aeye", () => G.box(0.08, 0.1, 0.5)), EYE, 0.92, 0.05, 0, body, false);
    part(cg("agun", () => G.cyl(0.08, 0.1, 1.1, 5).rotateZ(-Math.PI / 2)), M.dark, 0.6, -0.35, 0, body);
    const rotors = [];
    for (const [x, z] of [[0.9, 0.9], [0.9, -0.9], [-0.9, 0.9], [-0.9, -0.9]]) {
      const arm = part(cg("aarm", () => G.box(1.3, 0.1, 0.14)), M.shell, x / 2, 0.05, z / 2, body);
      arm.rotation.y = -Math.atan2(z, x);
      part(cg("amotor", () => G.cyl(0.14, 0.14, 0.25, 6)), M.dark, x, 0.12, z, body);
      part(cg("aguard", () => new THREE.TorusGeometry(0.62, 0.05, 4, 16).rotateX(Math.PI / 2)), M.light, x, 0.22, z, body);
      const r = new THREE.Group(); r.position.set(x, 0.26, z); body.add(r);
      part(cg("ablur", () => new THREE.CircleGeometry(0.58, 16).rotateX(-Math.PI / 2)), ROTOR_MAT, 0, 0, 0, r, false);
      part(cg("ablade", () => G.box(1.1, 0.02, 0.1)), M.dark, 0, 0.01, 0, r, false);
      rotors.push(r);
    }
    return { g, body, rotors, stride: 0, height: 6 };
  },
};

// Buildings: machined structures with a team-coloured glow.
function buildingModel(type, team) {
  const M = TEAM_MATS[team], g = new THREE.Group(), r = REPLAY.buildings[type].radius;
  const add = (geo, m, x, y, z) => part(geo, m, x, y, z, g);
  switch (type) {
    case "spire": {
      add(G.cyl(r * 1.1, r * 1.3, 1.2, 8), M.shell, 0, 0.6, 0);
      add(G.cyl(r * 0.8, r * 0.9, 1.6, 8), M.skin, 0, 2.0, 0);
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + Math.PI / 4; const s = add(G.box(0.4, 9, 0.4), M.dark, Math.cos(a) * 1.3, 6.5, Math.sin(a) * 1.3); s.rotation.set(Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12); }
      for (const y of [4.5, 7.5]) add(G.cyl(1.4, 1.4, 0.3, 8), M.skin, 0, y, 0);
      const core = add(G.sphere(1.0, 10, 8), M.glow, 0, 8.5, 0);
      const dish = add(G.sphere(1.3, 10, 6, 0, Math.PI * 2, 0, Math.PI / 3), M.light, 0, 10.6, 0); dish.rotation.x = Math.PI;
      const light = new THREE.PointLight(TEAM[team], 30, 30, 1.6); light.position.y = 9; g.add(light);
      g.userData.core = core;
      break;
    }
    case "foundry": {
      add(G.box(r * 1.7, 2.2, r * 1.5), M.skin, 0, 1.1, 0);
      add(G.box(r * 1.75, 0.3, r * 1.55), M.metal, 0, 2.3, 0);
      add(G.cyl(0.45, 0.55, 3.2, 8), M.dark, r * 0.45, 3.2, -r * 0.35);
      add(G.cyl(0.5, 0.5, 0.2, 8), M.glow, r * 0.45, 4.85, -r * 0.35);
      for (let k = 0; k < 3; k++) add(G.box(0.08, 0.3, 0.9), M.glow, r * 0.86, 0.8 + k * 0.45, 0);
      break;
    }
    case "works": {
      const hall = add(G.cyl(r * 0.9, r * 0.9, r * 2, 10, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), M.skin, 0, 0.2, 0); hall.rotation.y = Math.PI / 2;
      add(G.box(r * 2, 0.4, r * 1.9), M.shell, 0, 0.2, 0);
      add(G.box(0.1, r * 0.8, r * 1.1), M.glow, r * 0.98, r * 0.45, 0);
      for (let k = 0; k < 3; k++) add(G.box(0.25, r * 0.25, r * 2.05), M.dark, (k - 1) * r * 0.6, r * 0.95, 0);
      break;
    }
    case "aerie": {
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + Math.PI / 4; add(G.box(0.35, 3.2, 0.35), M.shell, Math.cos(a) * r * 0.65, 1.6, Math.sin(a) * r * 0.65); }
      add(G.cyl(r * 1.05, r * 1.05, 0.35, 8), M.skin, 0, 3.3, 0);
      add(new THREE.TorusGeometry(r * 0.6, 0.12, 4, 24).rotateX(Math.PI / 2), M.glow, 0, 3.5, 0);
      add(G.box(1.2, 1.4, 1.2), M.dark, 0, 0.7, 0);
      break;
    }
    case "depot": {
      add(G.box(2.4, 0.9, 1.1), M.skin, 0, 0.45, -0.6); add(G.box(2.4, 0.9, 1.1), M.dark, 0, 0.45, 0.6); add(G.box(2.2, 0.9, 1.1), M.skin, 0.1, 1.35, 0);
      add(G.box(0.08, 0.15, 1.0), M.glow, 1.22, 1.5, 0);
      break;
    }
    case "turret": {
      add(G.cyl(0.8, 1.1, 1.6, 6), M.shell, 0, 0.8, 0);
      const head = new THREE.Group(); head.position.y = 2.1; g.add(head);
      part(G.box(1.3, 0.8, 1.1), M.skin, 0, 0, 0, head);
      for (const z of [-0.25, 0.25]) part(G.cyl(0.12, 0.14, 1.6, 6).rotateZ(-Math.PI / 2), M.dark, 1.3, 0.05, z, head);
      part(G.box(0.05, 0.12, 0.6), EYE, 0.67, 0.2, 0, head, false);
      g.userData.head = head; break;
    }
    case "array": {
      add(G.cyl(r * 1.1, r * 1.3, 0.8, 6), M.shell, 0, 0.4, 0);
      for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + Math.PI / 4; const l = add(G.box(0.3, 7, 0.3), M.dark, Math.cos(a) * 1.1, 4.2, Math.sin(a) * 1.1); l.rotation.set(Math.sin(a) * 0.12, 0, -Math.cos(a) * 0.12); }
      const rings = [];
      for (let k = 0; k < 3; k++) { const ring = add(new THREE.TorusGeometry(1.5 - k * 0.25, 0.1, 4, 24), M.glow, 0, 2.6 + k * 1.9, 0); ring.rotation.x = Math.PI / 2; rings.push(ring); }
      const dish = add(G.sphere(1.9, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2.6), M.light, 0, 8.6, 0); dish.rotation.x = Math.PI;
      add(G.sphere(0.35, 8, 6), M.glow, 0, 8.9, 0);
      const beamGeo = new THREE.CylinderGeometry(0.5, 0.9, 60, 12, 1, true); beamGeo.translate(0, 38, 0);
      const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: TEAM_LIGHT[team], transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      g.add(beam); beam.visible = false;
      g.userData.rings = rings; g.userData.beam = beam;
      break;
    }
    case "outpost": {
      add(G.cyl(r * 0.9, r * 1.1, 1, 8), M.shell, 0, 0.5, 0);
      add(G.box(0.5, 5, 0.5), M.skin, 0, 3.5, 0);
      add(G.cyl(0.9, 0.9, 0.2, 8), M.dark, 0, 5.2, 0);
      add(G.sphere(0.5, 8, 6), M.glow, 0, 6.2, 0); break;
    }
  }
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}
const scaffoldMat = new THREE.MeshStandardMaterial({ color: "#ffffff", wireframe: true, transparent: true, opacity: 0.35 });

// ---------- Pools that live across frames ----------
const live = new Map(); // id -> { kind, obj, parts }
function ensure(e) {
  let o = live.get(e.id);
  if (o) return o;
  if (REPLAY.buildings[e.type]) {
    const obj = buildingModel(e.type, e.team);
    const scaffold = new THREE.Mesh(new THREE.CylinderGeometry(REPLAY.buildings[e.type].radius, REPLAY.buildings[e.type].radius, 6, 8, 4, true), scaffoldMat);
    scaffold.position.y = 3; scene.add(scaffold);
    scene.add(obj);
    o = { kind: "building", obj, scaffold };
  } else {
    const parts = BUILD[e.type](TEAM_MATS[e.team]);
    parts.g.scale.setScalar(e.type === "drone" ? 1.2 : e.type === "warden" ? 1.05 : e.type === "trooper" ? 1.6 : e.type === "commander" ? 1.25 : 1.3);
    scene.add(parts.g);
    o = { kind: "unit", obj: parts.g, parts, yaw: e.team === 0 ? 0 : Math.PI };
  }
  o.seen = 0;
  live.set(e.id, o);
  return o;
}
let renderStamp = 0;

const shotPool = [], shellPool = [], boomPool = [];
const bulletMats = [0, 1].map((t) => new THREE.LineBasicMaterial({ color: TEAM_LIGHT[t], transparent: true }));
const shellMat = new THREE.MeshStandardMaterial({ color: "#fff0b0", emissive: "#ffb347", emissiveIntensity: 3 });
const boomMat = new THREE.MeshBasicMaterial({ color: "#ffb070", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
const ringMat = new THREE.MeshBasicMaterial({ color: "#ffd9a8", transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
function pooled(pool, make, n) { while (pool.length < n) { const o = make(); scene.add(o); pool.push(o); } pool.forEach((o, i) => (o.visible = i < n)); return pool; }
const flashLights = Array.from({ length: 4 }, () => { const l = new THREE.PointLight("#ffa060", 0, 18, 1.4); scene.add(l); return l; });

// Orbital Lance: a warning disc and a beam from the sky.
const lanceDisc = new THREE.Mesh(new THREE.RingGeometry(R.lance.radius - 0.4, R.lance.radius, 64), new THREE.MeshBasicMaterial({ color: DANGER, transparent: true, side: THREE.DoubleSide, depthWrite: false }));
lanceDisc.rotation.x = -Math.PI / 2; lanceDisc.position.y = 0.4; scene.add(lanceDisc);
const lanceFill = new THREE.Mesh(new THREE.CircleGeometry(R.lance.radius, 48), new THREE.MeshBasicMaterial({ color: DANGER, transparent: true, opacity: 0.15, depthWrite: false }));
lanceFill.rotation.x = -Math.PI / 2; lanceFill.position.y = 0.35; scene.add(lanceFill);
const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.8, 120, 16, 1, true), new THREE.MeshBasicMaterial({ color: "#fff4e0", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
scene.add(beam);
const beamLight = new THREE.PointLight("#ffe0b0", 0, 60, 1.2); scene.add(beamLight);

// ---------- Update the scene for a tick ----------
const domes = [0, 1].map((t) => { const m = new THREE.Mesh(new THREE.SphereGeometry(R.commander.shield.radius, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: TEAM_LIGHT[t], transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })); m.visible = false; scene.add(m); return m; });
function updateScene(tick, time) {
  renderStamp++;
  const state = sample(tick), frame = state.a;
  domes.forEach((d, t) => {
    const up = frame.cm?.[t]?.[0] ?? 0, c = state.out.find((e) => e.type === "commander" && e.team === t);
    d.visible = up > 0 && !!c;
    if (d.visible) { d.position.set(c.x, 0, c.y); const k = clamp(up / 10, 0, 1); d.scale.setScalar(0.6 + 0.4 * Math.min(1, (R.commander.shield.seconds * TPS - up) / 5)); d.material.opacity = 0.12 + 0.1 * Math.sin(time * 6) * k + 0.08 * k; }
  });
  // Nodes shrink.
  REPLAY.nodes.forEach((n, i) => { const f = frame.n[i] / n.ember; nodeMeshes[i].visible = f > 0; nodeMeshes[i].scale.setScalar(0.45 + 0.55 * f); });
  // Relays.
  R.relays.forEach((r, i) => {
    const [owner, p0, p1] = frame.r[i], p = relayParts[i];
    const col = new THREE.Color(owner < 0 ? "#9b978c" : TEAM[owner]);
    p.orb.material.color.copy(col); p.orb.material.emissive.copy(col); p.orb.material.emissiveIntensity = owner < 0 ? 0.4 : 2.2 + Math.sin(time * 4 + i) * 0.6;
    p.ring.material.color.copy(col); p.light.color.copy(col);
    p.mast.children.forEach((c) => { c.material = owner < 0 ? c.material : TEAM_MATS[owner].dark; });
    p.mast.children.at(-1).rotation.z = time * 0.8; p.light.intensity = owner < 0 ? 0 : 60;
    p.orb.position.y = 8.6 + Math.sin(time * 1.5 + i) * 0.3;
    const need = R.relay.captureSeconds * TPS;
    [p0, p1].forEach((v, t) => { const m = p.capture[t]; m.visible = v > 0; if (v > 0) { m.geometry.dispose(); m.geometry = new THREE.RingGeometry(R.relay.radius + 0.4 + t * 0.7, R.relay.radius + 1.0 + t * 0.7, 64, 1, Math.PI / 2, -(Math.PI * 2 * v) / need); } });
  });
  // Units and buildings.
  const shotsBy = new Map();
  for (const s of state.b.s) shotsBy.set(s[0], s);
  for (const e of state.out) {
    const o = ensure(e);
    o.seen = renderStamp;
    if (o.kind === "building") {
      const spec = REPLAY.buildings[e.type];
      o.obj.position.set(e.x, 0, e.y);
      const building = e.extra < 0;
      const k = building ? -e.extra / 100 : 1;
      o.obj.scale.set(1, Math.max(0.08, k), 1);
      o.scaffold.visible = building; o.scaffold.position.set(e.x, 3, e.y);
      if (o.obj.userData.rings) { o.obj.userData.rings.forEach((rg, i) => (rg.rotation.z = time * (1 + i) * (building ? 0.2 : 1.2))); const on = !building; o.obj.userData.beam.visible = on; if (on) o.obj.userData.beam.material.opacity = 0.25 + 0.2 * Math.sin(time * (4 + e.extra / 10)); }
      if (o.obj.userData.core) o.obj.userData.core.position.y = 8.5 + Math.sin(time * 2) * 0.3;
      if (o.obj.userData.head) { const sh = shotsBy.get(e.id); if (sh) o.aim = Math.atan2(sh[2] - e.y, sh[1] - e.x); o.obj.userData.head.rotation.y = -(o.aim ?? (e.team === 0 ? 0 : Math.PI)); }
      void spec;
      continue;
    }
    const P = o.parts;
    // Turn smoothly toward the heading (or the target when shooting).
    const sh = shotsBy.get(e.id);
    let want = e.heading;
    if (sh && !e.moving) want = Math.atan2(sh[2] - e.y, sh[1] - e.x);
    if (want !== null && want !== undefined) o.yaw = want;
    o.obj.position.set(e.x, P.height + (P.height ? Math.sin(time * 3 + e.x) * 0.4 : 0), e.y);
    o.obj.rotation.y = -o.yaw;
    const phase = time * (P.stride || 1) + hash(e.id.length * 31 + e.x) * 6;
    const walk = e.moving ? 1 : 0;
    if (P.legs) P.legs.forEach((l, i) => { l.rotation.z = Math.sin(phase + ((i + (i >> 1)) % 2) * Math.PI) * 0.45 * walk; });
    if (P.legs) P.body.position.y = Math.abs(Math.sin(phase)) * 0.1 * walk;
    if (P.wheels) P.wheels.forEach((w) => { w.rotation.z = -(walk ? time * 2.2 * P.stride / 3 : 0); });
    if (P.wheels) P.body.position.y = walk ? Math.sin(time * 23 + e.x) * 0.03 : 0;
    if (P.rotors) { P.rotors.forEach((r, i) => (r.rotation.y = time * 40 * (i % 3 ? 1 : -1))); P.body.rotation.z = e.moving ? -0.18 : Math.sin(time * 2 + e.y) * 0.04; }
    if (P.cargo) { P.cargo.visible = e.extra === 1; P.cargo.rotation.y = time * 2; }
    if (P.neck) P.neck.rotation.z = -0.55 + (sh ? 0.25 : 0) + Math.sin(time * 1.3 + e.x) * 0.05;
    if (P.sac) P.sac.material === TEAM_MATS[e.team].glow && (P.sac.scale.y = 1 + Math.sin(time * 4 + e.y) * 0.05);
    if (P.arms) P.arms.forEach((a, i) => { a.rotation.z = sh ? 0.15 + (i ? hash(tick + e.x) * 0.08 : 0) : Math.sin(phase + i * Math.PI) * 0.35 * walk; });
    if (P.turret) P.turret.position.x = -0.2 - (sh ? hash(tick + e.y) * 0.15 : 0);
  }
  for (const [id, o] of live) if (o.seen !== renderStamp) { o.obj.visible = false; if (o.scaffold) o.scaffold.visible = false; if (!state.out.length || deathTickOf(id) !== null) {} } else o.obj.visible = true;
  // Shots of the coming frame, spread over the interval.
  const { a, b } = state, span = Math.max(1, b.t - a.t);
  const pos = new Map(state.out.map((e) => [e.id, e]));
  const bullets = [], shells = [];
  b.s.forEach(([from, tx, ty, kind], i) => {
    const at = a.t + ((i * 7919) % span) + 0.5, age = tick - at, src = pos.get(from);
    if (!src || age < 0) return;
    const sy = src.type === "wasp" ? 6 : REPLAY.buildings[src.type] ? (src.type === "spire" ? 8 : 2.5) : src.type === "warden" || src.type === "commander" ? 2.6 : src.type === "lancer" ? 3.5 : 1.8;
    if (kind === 1) { const k = age / 4; if (k < 1) shells.push([lerp(src.x, tx, k), sy + Math.sin(k * Math.PI) * 6, lerp(src.y, ty, k)]); else if (age < 9) bullets.push({ boom: true, x: tx, y: ty, k: (age - 4) / 5 }); }
    else if (age < 2.5) bullets.push({ from: [src.x, sy, src.y], to: [tx, 1.2, ty], team: src.team, a: 1 - age / 2.5, laser: kind === 2 });
  });
  const lines = bullets.filter((x) => !x.boom), booms = bullets.filter((x) => x.boom);
  pooled(shotPool, () => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(6), 3)); return new THREE.Line(g, bulletMats[0]); }, lines.length).forEach((l, i) => {
    const s = lines[i]; if (!s) return;
    const p = l.geometry.attributes.position; p.setXYZ(0, ...s.from); p.setXYZ(1, ...s.to); p.needsUpdate = true; l.geometry.computeBoundingSphere();
    l.material = bulletMats[s.team];
  });
  pooled(shellPool, () => new THREE.Mesh(new THREE.SphereGeometry(0.35, 6, 5), shellMat), shells.length).forEach((m, i) => { if (shells[i]) m.position.set(...shells[i]); });
  // Explosions: shell impacts and deaths.
  const blasts = booms.map((x) => ({ x: x.x, y: x.y, r: 1 + x.k * REPLAY.units.lancer.splash, a: 1 - x.k, h: 0.6 }));
  for (const d of deaths) { const age = tick - d.tick, life = d.building ? 30 : 12; if (age >= 0 && age < life) { const k = age / life; blasts.push({ x: d.x, y: d.y, r: (d.building ? 6 : d.big ? 3 : 1.8) * ease(k) + 0.3, a: 1 - k, h: d.building ? 2.5 : 1 }); } }
  pooled(boomPool, () => new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), boomMat.clone()), blasts.length).forEach((m, i) => { const b2 = blasts[i]; if (!b2) return; m.position.set(b2.x, b2.h, b2.y); m.scale.setScalar(b2.r); m.material.opacity = b2.a * 0.9; });
  const big = blasts.slice().sort((p, q) => q.r * q.a - p.r * p.a);
  flashLights.forEach((l, i) => { const b2 = big[i]; l.intensity = b2 ? 80 * b2.a * Math.min(1, b2.r / 2) : 0; if (b2) l.position.set(b2.x, 3, b2.y); });
  // Lance.
  const st = frame.st[0];
  lanceDisc.visible = lanceFill.visible = !!st;
  if (st) { lanceDisc.position.set(st[0], 0.4, st[1]); lanceFill.position.set(st[0], 0.35, st[1]); lanceFill.material.opacity = 0.12 + 0.12 * (0.5 + 0.5 * Math.sin(time * 18)); lanceDisc.rotation.z = time; }
  const hit = lanceHits.find((h) => tick - h.tick > -2 && tick - h.tick < 22);
  beam.visible = !!hit; beamLight.intensity = 0;
  if (hit) { const age = tick - hit.tick, k = clamp(age / 22, 0, 1); beam.position.set(hit.pos.x, 60, hit.pos.y); beam.material.opacity = (1 - k) * 0.9; beam.scale.set(1 + k * 1.5, 1, 1 + k * 1.5); beamLight.intensity = 400 * (1 - k); beamLight.position.set(hit.pos.x, 4, hit.pos.y); }
  return state;
}
function deathTickOf() { return null; }

// ---------- Camera ----------
function aim(cam, x, y, dist, pitch, yaw) {
  const tx = clamp(x, 18, R.width - 18), tz = clamp(y + 4, 14, R.height - 4);
  cam.position.set(tx + Math.sin(yaw) * dist * Math.cos(pitch), dist * Math.sin(pitch), tz + Math.cos(yaw) * dist * Math.cos(pitch));
  cam.lookAt(tx, 0, tz);
  return { tx, tz };
}
function placeCamera(tick, t) {
  let c = cameraAt(tick);
  // Intro: a slow sweep in from the whole map.
  const wide = { x: 60, y: 40 };
  let dist = 58;
  let yawExtra = 0;
  if (t < INTRO + 3) {
    // Intro flyover: the whole map, then each way to win where it happens, then down into the action.
    const stops = INTRO >= 10 ? [
      [0, 60, 40, 135, 0.35], [BEATS.cards[0] - 0.6, 60, 40, 135, 0], [BEATS.cards[0] + 0.4, R.relays[1].pos.x, R.relays[1].pos.y, 62, 0],
      [BEATS.cards[1] - 0.2, R.relays[1].pos.x, R.relays[1].pos.y, 58, 0], [BEATS.cards[1] + 0.8, R.spires[0].x + 10, R.spires[0].y, 60, 0],
      [BEATS.cards[2] - 0.2, R.spires[0].x + 10, R.spires[0].y, 56, 0], [BEATS.cards[2] + 0.8, R.spires[1].x - 4, R.spires[1].y, 58, 0],
      [BEATS.dive, R.spires[1].x - 4, R.spires[1].y, 54, 0],
    ] : [[0, 60, 40, 130, 0]];
    let i = 0; while (i < stops.length - 1 && stops[i + 1][0] <= t) i++;
    const [t0, x0, y0, d0] = stops[i], next = stops[Math.min(i + 1, stops.length - 1)];
    const k = next === stops[i] ? 0 : ease(clamp((t - t0) / Math.max(0.01, next[0] - t0), 0, 1));
    const fly = { x: lerp(x0, next[1], k), y: lerp(y0, next[2], k) }, fd = lerp(d0, next[3], k);
    yawExtra = t < BEATS.cards[0] ? (BEATS.cards[0] - t) * 0.06 : 0;
    const kd = ease(clamp((t - (INTRO >= 10 ? BEATS.dive : INTRO - 1)) / 4, 0, 1));
    c = { x: lerp(fly.x, c.x, kd), y: lerp(fly.y, c.y, kd) }; dist = lerp(fd, dist, kd);
  }
  const v = aim(camera, c.x, c.y, dist, 0.82, Math.sin(t * 0.05) * 0.12 + yawExtra);
  sun.position.set(v.tx - 30, 60, v.tz - 20); sun.target.position.set(v.tx, 0, v.tz);
  return v;
}

// ---------- HUD ----------
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function text(s, x, y, size, color, weight = 600, align = "left") { ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(s, x, y); }
function wrap(s, maxWidth, size, weight = 500) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const words = s.split(/\s+/), lines = [];
  let line = "";
  for (const w of words) { const next = line ? `${line} ${w}` : w; if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = w; } else line = next; }
  if (line) lines.push(line);
  return lines;
}
const v3 = new THREE.Vector3();
function project(x, h, z) { v3.set(x, h, z).project(camera); return v3.z < 1 ? [(v3.x * 0.5 + 0.5) * W, (-v3.y * 0.5 + 0.5) * H] : null; }

function healthBars(state) {
  for (const e of state.out) {
    const max = maxHp(e.type), f = clamp(e.hp / max, 0, 1);
    if (f > 0.995 || e.type === "drone") continue;
    const isB = !!REPLAY.buildings[e.type];
    const h = isB ? (e.type === "spire" ? 12 : 5) : e.type === "wasp" ? 7.5 : e.type === "warden" ? 4.2 : 3;
    const p = project(e.x, h, e.y);
    if (!p) continue;
    const w = isB ? 70 : e.type === "warden" ? 40 : 26;
    ctx.fillStyle = "rgba(0,0,0,0.65)"; ctx.fillRect(p[0] - w / 2 - 1, p[1] - 1, w + 2, 6);
    ctx.fillStyle = f > 0.5 ? TEAM_LIGHT[e.team] : f > 0.25 ? "#ffd166" : DANGER; ctx.fillRect(p[0] - w / 2, p[1], w * f, 4);
  }
  // Relay labels.
  R.relays.forEach((r) => { const p = project(r.pos.x, 11, r.pos.y); if (p) { ctx.globalAlpha = 0.9; text(`RELAY ${r.id.toUpperCase()}`, p[0], p[1], 16, INK, 800, "center"); ctx.globalAlpha = 1; } });
}

function footprint(cam) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([cx, cy]) => { const r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2(cx, cy), cam); const d = r.ray.direction, o = r.ray.origin; const k = -o.y / (d.y || -1e-6); return [o.x + d.x * k, o.z + d.z * k]; });
}
function insetFrame(ins) {
  const { x, y, w, h } = INSET, pop = clamp(ins.age / 3, 0, 1);
  ctx.strokeStyle = `rgba(255,255,255,${0.35 + 0.65 * (1 - pop)})`; ctx.lineWidth = 3; roundRect(x - 1.5, y - 1.5, w + 3, h + 3, 6); ctx.stroke();
  ctx.fillStyle = "rgba(10,10,14,0.85)"; roundRect(x, y + h - 34, w, 34, 0); ctx.fill();
  ctx.fillStyle = DANGER; ctx.beginPath(); ctx.arc(x + 18, y + h - 17, 5, 0, 7); ctx.fill();
  text(`MEANWHILE · ${placeName(ins)}`, x + 32, y + h - 11, 17, INK, 700);
}
function minimap(frame, state, view, ins) {
  const s = 3.1, w = R.width * s, h = R.height * s, x0 = W - w - 24, y0 = H - h - 24;
  ctx.fillStyle = "rgba(10,10,14,0.88)"; roundRect(x0 - 8, y0 - 8, w + 16, h + 16, 10); ctx.fill();
  ctx.fillStyle = "#24222a"; ctx.fillRect(x0, y0, w, h);
  ctx.fillStyle = "#4a4650"; for (const r of R.rocks) ctx.fillRect(x0 + r.x * s, y0 + r.y * s, r.w * s, r.h * s);
  REPLAY.nodes.forEach((n, i) => { if (frame.n[i] > 0) { ctx.fillStyle = EMBER; ctx.fillRect(x0 + n.pos.x * s - 1.5, y0 + n.pos.y * s - 1.5, 3, 3); } });
  R.relays.forEach((r, i) => { const o = frame.r[i][0]; ctx.strokeStyle = o < 0 ? "#bbb" : TEAM[o]; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x0 + r.pos.x * s, y0 + r.pos.y * s, 7, 0, 7); ctx.stroke(); });
  for (const e of state.out) {
    ctx.fillStyle = TEAM[e.team];
    const b = REPLAY.buildings[e.type];
    if (b) ctx.fillRect(x0 + e.x * s - 4, y0 + e.y * s - 4, 8, 8);
    else ctx.fillRect(x0 + e.x * s - 1.5, y0 + e.y * s - 1.5, 3, 3);
  }
  // Camera footprint.
  for (const [cam, style] of [[camera, "rgba(255,255,255,0.8)"], ...(ins ? [[insetCam, "rgba(255,255,255,0.45)"]] : [])]) {
    ctx.strokeStyle = style; ctx.lineWidth = 1.5; ctx.beginPath();
    footprint(cam).forEach(([x, z], i) => { const px = x0 + clamp(x, -5, R.width + 5) * s, py = y0 + clamp(z, -5, R.height + 5) * s; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.closePath(); ctx.stroke();
  }
  void view;
}

function topBar(frame, tick) {
  const g = ctx.createLinearGradient(0, 0, 0, 120); g.addColorStop(0, "rgba(8,8,11,0.92)"); g.addColorStop(1, "rgba(8,8,11,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 130);
  text(REPLAY.title.toUpperCase(), 32, 44, 28, INK, 900);
  text("THE AGENT TERRARIUM", 32, 70, 14, MUTED, 700);
  text(clock(tick), W / 2, 62, 40, INK, 800, "center");
  const bw = 480, by = 32, bh = 30;
  for (const t of [0, 1]) {
    const x0 = t === 0 ? W / 2 - 90 - bw : W / 2 + 90;
    ctx.fillStyle = "rgba(40,42,50,0.9)"; roundRect(x0, by, bw, bh, 8); ctx.fill();
    const v = frame.uplink[t] / 100;
    ctx.fillStyle = TEAM[t];
    if (v > 0) { if (t === 0) roundRect(x0 + bw * (1 - v), by, bw * v, bh, 8); else roundRect(x0, by, bw * v, bh, 8); ctx.fill(); }
    text(`${seats[t].team.toUpperCase()}  UPLINK ${Math.floor(frame.uplink[t])}%`, t === 0 ? x0 + 12 : x0 + bw - 12, by + 21, 15, INK, 800, t === 0 ? "left" : "right");
    const held = frame.r.filter((r) => r[0] === t).length;
    for (let i = 0; i < 3; i++) { const cx = t === 0 ? x0 + bw - 30 - i * 26 : x0 + 30 + i * 26; ctx.fillStyle = i < held ? TEAM[t] : "#3a3c44"; ctx.beginPath(); ctx.moveTo(cx, by + bh + 10); ctx.lineTo(cx + 8, by + bh + 24); ctx.lineTo(cx - 8, by + bh + 24); ctx.closePath(); ctx.fill(); }
  }
}

function card(team, frame, state, tick) {
  const w = 300, x = team === 0 ? 22 : W - w - 22, y = 120;
  const said0 = says[team].filter((o) => o.tick <= tick).at(-1);
  const sayLines = said0 && !CUT ? wrap(`“${said0.say}”`, w - 32, 15, 500).slice(0, 4) : [];
  ctx.fillStyle = PANEL; roundRect(x, y, w, 190 + sayLines.length * 20 + (sayLines.length ? 10 : 0), 12); ctx.fill();
  ctx.fillStyle = TEAM[team]; ctx.fillRect(x, y, w, 5);
  text(seats[team].name, x + 16, y + 40, 28, INK, 800);
  text(`${seats[team].team.toUpperCase()}${seats[team].label && seats[team].label !== "cpu" ? ` · ${seats[team].label}` : ""}`, x + 16, y + 62, 12, TEAM_LIGHT[team], 700);
  const lance = frame.lance[team];
  text(`EMBER ${frame.ember[team]}`, x + 16, y + 92, 15, EMBER, 800);
  text(`SUPPLY ${frame.supply[team][0]}/${frame.supply[team][1]}`, x + w - 16, y + 92, 15, INK, 800, "right");
  text(lance > 0 ? `LANCE ${Math.ceil(lance / TPS)} s` : "LANCE READY", x + 16, y + 116, 14, lance > 0 ? MUTED : DANGER, 800);
  const counts = {};
  for (const e of state.out) if (e.team === team) counts[e.type] = (counts[e.type] ?? 0) + 1;
  ["drone", "trooper", "lancer", "warden", "wasp"].forEach((type, i) => {
    const cx = x + 16 + (i % 3) * 94, cy = y + 148 + Math.floor(i / 3) * 26;
    ctx.globalAlpha = counts[type] ? 1 : 0.4; text(`${TITLES[type]} ${counts[type] ?? 0}`, cx, cy, 15, INK, 600); ctx.globalAlpha = 1;
  });
  const back = frame.cm?.[team]?.[1] ?? 0;
  text(back > 0 ? `CMDR ${Math.ceil(back / TPS)} s` : (frame.cm?.[team]?.[0] ?? 0) > 0 ? "SHIELD UP" : "COMMANDER", x + 16 + 2 * 94, y + 174, 14, back > 0 ? DANGER : TEAM_LIGHT[team], 800);
  sayLines.forEach((l, i) => text(l, x + 16, y + 200 + i * 20, 15, TEAM_LIGHT[team], 500));
}

let feedTop = 112;
function arrayBanner(state, time) {
  const arrays = state.out.filter((e) => e.type === "array" && e.extra >= 0);
  feedTop = 112 + arrays.length * 58;
  arrays.forEach((a, i) => {
    const left = Math.max(0, ((100 - a.extra) / 100) * R.array.holdSeconds), w = 560, x = W / 2 - w / 2, y = 100 + i * 58;
    ctx.fillStyle = "rgba(12,13,16,0.92)"; roundRect(x, y, w, 50, 10); ctx.fill();
    ctx.fillStyle = TEAM[a.team]; roundRect(x, y + 42, w * (a.extra / 100), 8, 4); ctx.fill();
    ctx.globalAlpha = left < 30 ? 0.75 + 0.25 * Math.sin(time * 10) : 1;
    text(`${seats[a.team].team.toUpperCase()} SIGNAL ARRAY  ·  WINS IN ${Math.floor(left / 60)}:${String(Math.ceil(left) % 60).padStart(2, "0")}`, W / 2, y + 30, 20, left < 30 ? DANGER : INK, 900, "center");
    ctx.globalAlpha = 1;
  });
}
function feedPanel(tick) {
  const recent = feed.filter((f) => f.tick <= tick && tick - f.tick < (6 * TPS * SPEED)).slice(-3);
  let y = feedTop;
  for (const f of recent) {
    const age = (tick - f.tick) / TPS / SPEED;
    ctx.globalAlpha = clamp(1.5 - age / 4, 0, 1) * clamp(age * 4, 0, 1);
    ctx.font = `700 18px ${FONT}`;
    const w = ctx.measureText(f.line.text).width + 34, x = W / 2 - w / 2;
    ctx.fillStyle = "rgba(12,13,16,0.85)"; roundRect(x, y, w, 34, 8); ctx.fill();
    ctx.fillStyle = f.line.team === null ? INK : TEAM[f.line.team]; ctx.fillRect(x, y, 5, 34);
    text(f.line.text, W / 2 + 2, y + 23, 18, INK, 700, "center");
    ctx.globalAlpha = 1; y += 40;
  }
}

function subtitle(t) {
  if (!CUT) return;
  const line = CUT.lines.find((l) => t >= l.v0 && t < l.v1);
  if (!line || t < INTRO) return;
  const team = seats.findIndex((s) => s.name === line.who);
  const lines = wrap(team >= 0 ? `“${line.text}”` : line.text, 1000, 28, 600);
  const h = 26 + lines.length * 36 + (team >= 0 ? 30 : 0), y = H - h - 40;
  if (line.context) {
    const cl = wrap(line.context, 980, 20, 600), ch = 14 + cl.length * 26;
    ctx.fillStyle = "rgba(255,179,71,0.92)"; roundRect(W / 2 - 520, y - ch - 10, 1040, ch, 10); ctx.fill();
    cl.forEach((l, i) => text(l, W / 2, y - ch - 10 + 30 + i * 26, 20, "#1a1408", 700, "center"));
  }
  ctx.fillStyle = "rgba(10,11,14,0.88)"; roundRect(W / 2 - 550, y, 1100, h, 12); ctx.fill();
  if (team >= 0) { ctx.fillStyle = TEAM[team]; ctx.fillRect(W / 2 - 550, y, 6, h); text(`${line.who.toUpperCase()} · ${seats[team].team.toUpperCase()}`, W / 2, y + 32, 16, TEAM_LIGHT[team], 800, "center"); }
  lines.forEach((l, i) => text(l, W / 2, y + 42 + (team >= 0 ? 30 : 0) + i * 36, 28, INK, 600, "center"));
}

function intro(t) {
  const fadeOut = clamp(INTRO - t, 0, 1);
  // Title and match-up.
  const ta = clamp(t / 0.6, 0, 1) * clamp((BEATS.rules + 0.4 - t) / 0.6, 0, 1);
  if (ta > 0) {
    ctx.fillStyle = `rgba(8,9,12,${0.55 * ta})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = ta;
    text(REPLAY.title.toUpperCase(), W / 2, 420, 110, INK, 900, "center");
    text("A real-time strategy duel between two AI agents", W / 2, 484, 28, "#d8d4c8", 600, "center");
    text(seats[0].name, W / 2 - 60, 612, 58, TEAM[0], 800, "right");
    text("vs", W / 2, 612, 32, "#d8d4c8", 700, "center");
    text(seats[1].name, W / 2 + 60, 612, 58, TEAM[1], 800, "left");
    text(seats[0].team.toUpperCase(), W / 2 - 60, 648, 18, TEAM_LIGHT[0], 800, "right");
    text(seats[1].team.toUpperCase(), W / 2 + 60, 648, 18, TEAM_LIGHT[1], 800, "left");
    ctx.globalAlpha = 1;
  }
  if (INTRO < 10 || t < BEATS.rules) return;
  // The rules in one line, then three cards: the ways to win.
  const ra = clamp((t - BEATS.rules) / 0.5, 0, 1) * fadeOut;
  ctx.globalAlpha = ra;
  const g = ctx.createLinearGradient(0, H - 420, 0, H); g.addColorStop(0, "rgba(8,9,12,0)"); g.addColorStop(0.35, "rgba(8,9,12,0.82)"); g.addColorStop(1, "rgba(8,9,12,0.95)");
  ctx.fillStyle = g; ctx.fillRect(0, H - 420, W, 420);
  text("Each side builds a robot army around a hero Commander. Orders every 10 seconds; the clock stops while they think.", W / 2, H - 300, 24, "#e4e0d4", 600, "center");
  text("THREE WAYS TO WIN", W / 2, H - 250, 20, EMBER, 900, "center");
  const cards = [
    ["HOLD THE RELAYS", "Hold more of the three relays to", "charge your Uplink. 100% wins.", "relay"],
    ["SIGNAL ARRAY", "Build one from minute 4. If it", "survives 90 seconds, you win.", "array"],
    ["DESTROY THE SPIRE", "Knock out the enemy", "headquarters.", "spire"],
  ];
  const cw = 500, gap = 40, x0 = W / 2 - (cw * 3 + gap * 2) / 2, y = H - 222;
  cards.forEach(([title, l1, l2, icon], i) => {
    const at = BEATS.cards[i], a = clamp((t - at) / 0.45, 0, 1);
    if (a <= 0) return;
    const active = t >= at && (i === 2 || t < BEATS.cards[i + 1]) && t < BEATS.dive;
    const x = x0 + i * (cw + gap), yy = y + (1 - ease(a)) * 30;
    ctx.globalAlpha = ra * a;
    ctx.fillStyle = active ? "rgba(36,34,40,0.96)" : "rgba(22,22,27,0.9)"; roundRect(x, yy, cw, 150, 14); ctx.fill();
    ctx.strokeStyle = active ? EMBER : "rgba(255,255,255,0.12)"; ctx.lineWidth = active ? 3 : 1.5; roundRect(x, yy, cw, 150, 14); ctx.stroke();
    // Icon.
    const ix = x + 70, iy = yy + 75;
    ctx.fillStyle = EMBER; ctx.strokeStyle = EMBER; ctx.lineWidth = 4;
    if (icon === "relay") { for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(ix - 30 + k * 30, iy + 22); ctx.lineTo(ix - 18 + k * 30, iy + 2); ctx.lineTo(ix - 42 + k * 30, iy + 2); ctx.closePath(); if (k < 2) ctx.fill(); else ctx.stroke(); } ctx.fillRect(ix - 40, iy - 26, 80 * 0.66, 12); ctx.strokeRect(ix - 40, iy - 26, 80, 12); }
    else if (icon === "array") { ctx.beginPath(); ctx.moveTo(ix - 16, iy + 34); ctx.lineTo(ix, iy - 20); ctx.lineTo(ix + 16, iy + 34); ctx.stroke(); ctx.beginPath(); ctx.arc(ix, iy - 26, 20, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke(); ctx.beginPath(); ctx.arc(ix, iy + 6, 34, -0.5 * Math.PI, -0.5 * Math.PI + 2 * Math.PI * clamp((t - at) / 2, 0, 1)); ctx.stroke(); }
    else { ctx.beginPath(); ctx.moveTo(ix, iy - 36); ctx.lineTo(ix + 22, iy + 30); ctx.lineTo(ix - 22, iy + 30); ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.moveTo(ix - 30, iy - 30); ctx.lineTo(ix + 30, iy + 30); ctx.moveTo(ix + 30, iy - 30); ctx.lineTo(ix - 30, iy + 30); ctx.strokeStyle = DANGER; ctx.stroke(); }
    text(title, x + 130, yy + 52, 26, INK, 900);
    text(l1, x + 130, yy + 88, 19, "#d8d4c8", 600);
    text(l2, x + 130, yy + 114, 19, "#d8d4c8", 600);
  });
  ctx.globalAlpha = 1;
}
function outro(t) {
  const res = REPLAY.result;
  if (!res) return;
  const a = clamp(t / 1.2, 0, 1);
  ctx.fillStyle = `rgba(8,9,12,${0.75 * a})`; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = a;
  const win = res.winner;
  text(win === null ? "DRAW" : `${seats[win].name.toUpperCase()} WINS`, W / 2, 470, 100, win === null ? INK : TEAM[win], 900, "center");
  const last = frames[frames.length - 1].e.filter((e) => typeOf(e[0]) === "array" && e[4] >= 99.9).length;
  const why = res.reason === "array" && last >= 2 ? `Both Arrays finished together: ${win === null ? "" : seats[win].name + " "}wins on Uplink` : res.reason === "spire" ? "Enemy Spire destroyed" : res.reason === "uplink" ? "Uplink complete" : res.reason === "array" ? "Signal Array held for 90 s" : res.reason === "time" ? "Time: higher Uplink" : "";
  text(`${why} · ${clock(res.ticks)}`, W / 2, 540, 30, INK, 600, "center");
  ctx.globalAlpha = 1;
}

function renderAt(t) {
  const tick = tickAt(t);
  const view = placeCamera(tick, t);
  const state = updateScene(tick, t);
  renderer.render(scene, camera);
  const ins = t >= INTRO + 3 && t <= MATCH_END ? insetAt(tick) : null;
  if (ins) {
    aim(insetCam, ins.x, ins.y, 44, 0.85, 0.1);
    const g = [INSET.x * SCALE, (H - INSET.y - INSET.h) * SCALE, INSET.w * SCALE, INSET.h * SCALE];
    renderer.autoClear = false; renderer.setScissorTest(true); renderer.setViewport(...g); renderer.setScissor(...g);
    renderer.clear(); renderer.render(scene, insetCam);
    renderer.setScissorTest(false); renderer.setViewport(0, 0, W * SCALE, H * SCALE); renderer.autoClear = true;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(renderer.domElement, 0, 0);
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  healthBars(state);
  topBar(state.a, tick);
  card(0, state.a, state, tick); card(1, state.a, state, tick);
  arrayBanner(state, t);
  feedPanel(tick);
  if (ins) insetFrame(ins);
  minimap(state.a, state, view, ins);
  if (t < INTRO) intro(t);
  if (t > MATCH_END) outro(t - MATCH_END);
  subtitle(t);
}

window.sg = { duration, renderAt, capture(t, quality = 0.92) { renderAt(t); return stage.toDataURL("image/jpeg", quality); } };
const scrub = document.getElementById("scrub"), play = document.getElementById("play");
if (scrub && !params.has("capture")) {
  let t = 0, playing = false, last = 0;
  scrub.max = String(duration);
  const show = () => { scrub.value = String(t); renderAt(t); };
  const loop = (now) => { if (!playing) return; t = Math.min(duration, t + (now - last) / 1000); last = now; show(); if (t >= duration) { playing = false; play.textContent = "Play"; } else requestAnimationFrame(loop); };
  play.onclick = () => { playing = !playing; play.textContent = playing ? "Pause" : "Play"; if (playing) { if (t >= duration) t = 0; last = performance.now(); requestAnimationFrame(loop); } };
  scrub.oninput = () => { t = Number(scrub.value); show(); };
  show();
} else renderAt(0);
