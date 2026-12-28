// Relay War replay viewer. Plain canvas, no dependencies: the page embeds the replay as window.REPLAY.
// Opened in a browser it plays with simple controls; the recorder drives it frame by frame through
// window.sg.capture(seconds). Every frame is a pure function of the time, so renders are repeatable.
(() => {
  const REPLAY = window.REPLAY, R = REPLAY.rules, TPS = R.tps;
  const params = new URLSearchParams(location.search);
  const SPEED = Number(params.get("speed") ?? window.SG_SPEED ?? 4);
  const W = 1920, H = 1080;
  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");
  const SCALE = Number(window.SG_SCALE ?? 1);
  canvas.width = W * SCALE; canvas.height = H * SCALE;
  const CUT = window.CUT ?? null;

  const MAP = { x: 240, y: 112, s: 12 };
  const TEAM = ["#d97757", "#10a37f"], TEAM_DARK = ["#5e2d1f", "#06463a"], TEAM_LIGHT = ["#f6c9b6", "#a6ecd6"];
  const INK = "#f1efe6", MUTED = "#9a978c", PANEL = "#15161a", EDGE = "#2c2e35", EMBER = "#ffb347", DANGER = "#ff5a4f";
  const FONT = "'Inter', 'Helvetica Neue', 'DejaVu Sans', Arial, sans-serif";
  const seats = REPLAY.seats, frames = REPLAY.frames, registry = REPLAY.registry;
  const lastTick = frames[frames.length - 1].t;
  const INTRO = 5, OUTRO = 8;
  const gameSeconds = lastTick / TPS / SPEED;
  const duration = CUT ? CUT.duration : INTRO + gameSeconds + OUTRO;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ease = (t) => 1 - (1 - t) ** 3;
  const mx = (x) => MAP.x + x * MAP.s, my = (y) => MAP.y + y * MAP.s;
  const clock = (tick) => `${Math.floor(tick / TPS / 60)}:${String(Math.floor(tick / TPS) % 60).padStart(2, "0")}`;
  const hash = (n) => { let x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const typeOf = (id) => registry[id]?.[0];
  const teamOf = (id) => registry[id]?.[1];
  const TITLES = Object.fromEntries([...Object.entries(REPLAY.units), ...Object.entries(REPLAY.buildings)].map(([k, v]) => [k, v.title]));

  function tickAt(t) {
    if (!CUT) return clamp(t - INTRO, 0, gameSeconds) * TPS * SPEED;
    let g = 0;
    for (const seg of CUT.segments) { if (t < seg.v0) break; g = seg.v1 <= seg.v0 ? seg.g1 : lerp(seg.g0, seg.g1, Math.min(1, (t - seg.v0) / (seg.v1 - seg.v0))); }
    return Math.min(lastTick, g * TPS);
  }

  // ---- Frames ----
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
  /** Entities at a tick, positions interpolated; each with heading from motion. */
  function sample(tick) {
    const i = frameIndex(tick), a = frames[i], b = frames[Math.min(i + 1, frames.length - 1)];
    const k = b.t > a.t ? clamp((tick - a.t) / (b.t - a.t), 0, 1) : 0;
    const mb = frameMap(Math.min(i + 1, frames.length - 1)), mprev = frameMap(Math.max(0, i - 1));
    const out = [];
    for (const e of a.e) {
      const n = mb.get(e[0]);
      const x = n ? lerp(e[1], n[1], k) : e[1], y = n ? lerp(e[2], n[2], k) : e[2];
      const p = mprev.get(e[0]);
      const ref = n && (n[1] !== e[1] || n[2] !== e[2]) ? [n[1] - e[1], n[2] - e[2]] : p ? [e[1] - p[1], e[2] - p[2]] : [0, 0];
      out.push({ id: e[0], type: typeOf(e[0]), team: teamOf(e[0]), x, y, hp: n ? lerp(e[3], n[3], k) : e[3], extra: e[4], heading: Math.atan2(ref[1], ref[0]), moving: Math.hypot(ref[0], ref[1]) > 0.05 });
    }
    return { a, b, k, i, out };
  }
  const maxHp = (type) => (REPLAY.units[type] ?? REPLAY.buildings[type]).hp;

  // ---- Events by time ----
  const deaths = REPLAY.events.filter((e) => e.type === "unit_lost" || e.type === "building_destroyed").map((e) => {
    if (e.type === "unit_lost") return { tick: e.tick, x: e.pos.x, y: e.pos.y, big: e.unit === "warden", team: e.team, id: e.id };
    // Buildings: last known position.
    for (let i = frameIndex(e.tick); i >= 0; i--) { const f = frameMap(i).get(e.id); if (f) return { tick: e.tick, x: f[1], y: f[2], big: true, building: true, team: e.team, id: e.id }; }
    return null;
  }).filter(Boolean);
  const lanceHits = REPLAY.events.filter((e) => e.type === "lance_hit");
  const captures = REPLAY.events.filter((e) => e.type === "relay_captured");
  function feedLine(e) {
    const n = (t) => seats[t].team;
    switch (e.type) {
      case "relay_captured": return { text: `${n(e.team)} takes relay ${e.relay.toUpperCase()}`, team: e.team };
      case "building_destroyed": return { text: `${n(e.team)} loses a ${TITLES[e.building]}`, team: 1 - e.team };
      case "lance_fired": return { text: `${n(e.team)} calls the ORBITAL LANCE`, team: e.team };
      case "lance_hit": return e.killed.length ? { text: `Lance strike: ${e.killed.length} destroyed`, team: e.team } : null;
      case "uplink": return { text: `${n(e.team)} Uplink ${e.percent}%`, team: e.team };
      case "building_done": return e.building === "outpost" ? { text: `${n(e.team)} opens an Outpost`, team: e.team } : null;
      case "site_exhausted": return { text: `Site ${e.site} is mined out`, team: null };
      case "match_over": return { text: e.winner === null ? "Draw" : e.reason === "spire" ? `${n(e.winner)} destroys the Spire` : e.reason === "uplink" ? `${n(e.winner)} completes the Uplink` : `${n(e.winner)} wins on time`, team: e.winner };
      default: return null;
    }
  }
  const feed = REPLAY.events.map((e) => ({ tick: e.tick, line: feedLine(e) })).filter((x) => x.line);
  const says = [0, 1].map((seat) => REPLAY.orders.filter((o) => o.seat === seat && o.say));

  // ---- Static terrain, drawn once ----
  const terrain = document.createElement("canvas");
  terrain.width = W * SCALE; terrain.height = H * SCALE;
  (() => {
    const g = terrain.getContext("2d");
    g.scale(SCALE, SCALE);
    const w = R.width * MAP.s, h = R.height * MAP.s;
    const grd = g.createRadialGradient(mx(60), my(36), 50, mx(60), my(36), w * 0.7);
    grd.addColorStop(0, "#2c2a31"); grd.addColorStop(1, "#1a1a20");
    g.fillStyle = grd; g.fillRect(MAP.x, MAP.y, w, h);
    // Dust speckle and craters.
    for (let i = 0; i < 2600; i++) {
      const x = hash(i) * R.width, y = hash(i + 9999) * R.height;
      g.fillStyle = hash(i + 3) > 0.5 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.12)";
      g.fillRect(mx(x), my(y), 2, 2);
    }
    for (let i = 0; i < 46; i++) {
      const x = hash(i * 7 + 1) * R.width, y = hash(i * 13 + 2) * R.height, r = (0.8 + hash(i * 3) * 2.8) * MAP.s;
      g.strokeStyle = "rgba(255,255,255,0.05)"; g.lineWidth = 2; g.beginPath(); g.arc(mx(x), my(y), r, Math.PI * 0.9, Math.PI * 1.9); g.stroke();
      g.fillStyle = "rgba(0,0,0,0.16)"; g.beginPath(); g.arc(mx(x) + 2, my(y) + 2, r * 0.85, 0, 7); g.fill();
    }
    // Subtle grid, like a tactical display.
    g.strokeStyle = "rgba(160,170,200,0.045)"; g.lineWidth = 1;
    for (let x = 0; x <= R.width; x += 6) { g.beginPath(); g.moveTo(mx(x), MAP.y); g.lineTo(mx(x), MAP.y + h); g.stroke(); }
    for (let y = 0; y <= R.height; y += 6) { g.beginPath(); g.moveTo(MAP.x, my(y)); g.lineTo(MAP.x + w, my(y)); g.stroke(); }
    // Rocks: raised ridges with a lit edge.
    for (const [i, r] of R.rocks.entries()) {
      const pts = [];
      const n = 10;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2, jitter = 0.82 + hash(i * 31 + k) * 0.3;
        pts.push([mx(r.x + r.w / 2 + Math.cos(a) * (r.w / 2) * jitter * 1.12), my(r.y + r.h / 2 + Math.sin(a) * (r.h / 2) * jitter * 1.12)]);
      }
      g.fillStyle = "rgba(0,0,0,0.45)"; g.beginPath(); pts.forEach(([x, y], k) => (k ? g.lineTo(x + 6, y + 8) : g.moveTo(x + 6, y + 8))); g.fill();
      const rg = g.createLinearGradient(mx(r.x), my(r.y), mx(r.x + r.w), my(r.y + r.h));
      rg.addColorStop(0, "#56535c"); rg.addColorStop(1, "#2f2d34");
      g.fillStyle = rg; g.beginPath(); pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill();
      g.strokeStyle = "rgba(255,255,255,0.18)"; g.lineWidth = 2; g.stroke();
    }
    // Pads.
    for (const team of [0, 1]) for (const p of REPLAY.pads[team]) {
      if (team === 1 && p.site !== "home") continue;
      g.strokeStyle = "rgba(200,210,230,0.12)"; g.lineWidth = 2; g.setLineDash([5, 5]);
      g.strokeRect(mx(p.pos.x) - 1.8 * MAP.s, my(p.pos.y) - 1.8 * MAP.s, 3.6 * MAP.s, 3.6 * MAP.s); g.setLineDash([]);
    }
    // Site labels.
    g.font = `600 13px ${FONT}`; g.fillStyle = "rgba(255,200,140,0.35)"; g.textAlign = "center";
    for (const s of R.sites) g.fillText(s.id.toUpperCase(), mx(s.pos.x), my(s.pos.y + (s.pos.y < 36 ? 7.5 : -6.5)));
    g.strokeStyle = EDGE; g.lineWidth = 2; g.strokeRect(MAP.x, MAP.y, w, h);
  })();

  // ---- Drawing helpers ----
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
  function hpBar(x, y, w, frac, team) {
    ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.fillRect(x - w / 2, y, w, 4);
    ctx.fillStyle = frac > 0.5 ? TEAM_LIGHT[team] : frac > 0.25 ? "#ffd166" : DANGER; ctx.fillRect(x - w / 2, y, w * frac, 4);
  }

  function drawNodes(frame) {
    REPLAY.nodes.forEach((n, i) => {
      const left = frame.n[i], full = n.ember;
      if (left <= 0) { ctx.fillStyle = "rgba(255,179,71,0.08)"; ctx.beginPath(); ctx.arc(mx(n.pos.x), my(n.pos.y), 6, 0, 7); ctx.fill(); return; }
      const f = 0.45 + 0.55 * (left / full), x = mx(n.pos.x), y = my(n.pos.y);
      const glow = ctx.createRadialGradient(x, y, 2, x, y, 26 * f);
      glow.addColorStop(0, "rgba(255,179,71,0.45)"); glow.addColorStop(1, "rgba(255,179,71,0)");
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, 26 * f, 0, 7); ctx.fill();
      for (let c = 0; c < 3; c++) {
        const a = hash(i * 5 + c) * 6.28, d = 5 * f, sx = x + Math.cos(a) * d, sy = y + Math.sin(a) * d, h = (9 + 6 * hash(i + c)) * f;
        ctx.fillStyle = c === 0 ? "#ffd9a0" : EMBER; ctx.beginPath(); ctx.moveTo(sx, sy - h); ctx.lineTo(sx + h * 0.4, sy); ctx.lineTo(sx, sy + h * 0.35); ctx.lineTo(sx - h * 0.4, sy); ctx.closePath(); ctx.fill();
      }
    });
  }

  function drawRelays(frame, tick, time) {
    R.relays.forEach((r, i) => {
      const [owner, p0, p1] = frame.r[i];
      const x = mx(r.pos.x), y = my(r.pos.y), rad = R.relay.radius * MAP.s;
      const col = owner < 0 ? "#c9c6bd" : TEAM[owner];
      ctx.fillStyle = owner < 0 ? "rgba(200,200,200,0.05)" : owner === 0 ? "rgba(217,119,87,0.10)" : "rgba(16,163,127,0.10)";
      ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.fill();
      ctx.strokeStyle = col; ctx.globalAlpha = 0.55; ctx.lineWidth = 2; ctx.setLineDash([8, 8]); ctx.lineDashOffset = -time * 12;
      ctx.beginPath(); ctx.arc(x, y, rad, 0, 7); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
      const need = R.relay.captureSeconds * TPS;
      [p0, p1].forEach((p, t) => { if (p > 0) { ctx.strokeStyle = TEAM[t]; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(x, y, rad + 6 + t * 9, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * p) / need); ctx.stroke(); } });
      // Pylon.
      ctx.fillStyle = "#0d0e12"; ctx.beginPath(); ctx.moveTo(x, y - 22); ctx.lineTo(x + 13, y + 10); ctx.lineTo(x - 13, y + 10); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.stroke();
      if (owner >= 0) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 5 + i);
        const glow = ctx.createRadialGradient(x, y - 6, 2, x, y - 6, 40 + 10 * pulse);
        glow.addColorStop(0, owner === 0 ? "rgba(217,119,87,0.7)" : "rgba(16,163,127,0.7)"); glow.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y - 6, 40 + 10 * pulse, 0, 7); ctx.fill();
      }
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y - 4, 5, 0, 7); ctx.fill();
      text(r.id.toUpperCase(), x, y + 30, 15, col, 800, "center");
      // Capture flash.
      for (const c of captures) if (c.relay === r.id && tick >= c.tick && tick < c.tick + 30) {
        const k = (tick - c.tick) / 30;
        ctx.strokeStyle = TEAM[c.team]; ctx.globalAlpha = 1 - k; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(x, y, rad + k * 60, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
      }
    });
  }

  function drawBuilding(b, time) {
    const x = mx(b.x), y = my(b.y), spec = REPLAY.buildings[b.type], s = spec.radius * MAP.s, team = b.team;
    const building = b.extra < 0 || (b.extra === 0 && b.hp < spec.hp * 0.16 && b.type !== "spire" && false);
    ctx.save(); ctx.translate(x, y);
    ctx.fillStyle = "rgba(0,0,0,0.45)"; ctx.beginPath(); ctx.ellipse(5, 7, s * 1.05, s * 0.95, 0, 0, 7); ctx.fill();
    if (b.extra < 0) {
      const k = -b.extra / 100;
      ctx.strokeStyle = TEAM_LIGHT[team]; ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.strokeRect(-s, -s, 2 * s, 2 * s); ctx.setLineDash([]);
      ctx.fillStyle = TEAM_DARK[team]; ctx.fillRect(-s, s - 2 * s * k, 2 * s, 2 * s * k);
      ctx.strokeStyle = TEAM[team]; ctx.lineWidth = 2; for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(i * s * 0.6, -s); ctx.lineTo(i * s * 0.6, s); ctx.stroke(); }
      ctx.restore();
      text(`${Math.round(-b.extra)}%`, x, y + s + 18, 12, TEAM_LIGHT[team], 700, "center");
      return;
    }
    const body = (path) => { ctx.fillStyle = TEAM_DARK[team]; path(); ctx.fill(); ctx.strokeStyle = TEAM[team]; ctx.lineWidth = 3; ctx.stroke(); };
    const poly = (n, r, rot = 0) => () => { ctx.beginPath(); for (let i = 0; i < n; i++) { const a = rot + (i / n) * Math.PI * 2; i ? ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath(); };
    switch (b.type) {
      case "spire": {
        body(poly(6, s * 1.05, Math.PI / 6));
        body(poly(6, s * 0.62, Math.PI / 6));
        const pulse = 0.5 + 0.5 * Math.sin(time * 3);
        ctx.fillStyle = TEAM[team]; ctx.globalAlpha = 0.6 + 0.4 * pulse; ctx.beginPath(); ctx.arc(0, 0, s * 0.28, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
        break;
      }
      case "foundry": body(() => { ctx.beginPath(); roundRect(-s, -s * 0.8, 2 * s, 1.6 * s, 5); }); ctx.fillStyle = TEAM[team]; ctx.fillRect(-s * 0.6, -s * 0.2, s * 1.2, s * 0.4); break;
      case "works": body(() => { ctx.beginPath(); roundRect(-s, -s, 2 * s, 2 * s, 4); }); ctx.strokeStyle = TEAM[team]; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-s * 0.6, -s * 0.6); ctx.lineTo(s * 0.6, s * 0.6); ctx.moveTo(s * 0.6, -s * 0.6); ctx.lineTo(-s * 0.6, s * 0.6); ctx.stroke(); break;
      case "aerie": body(() => { ctx.beginPath(); ctx.arc(0, 0, s, 0, 7); }); ctx.strokeStyle = TEAM[team]; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, s * 0.55, 0, 7); ctx.stroke(); ctx.fillStyle = TEAM[team]; ctx.font = `800 ${s * 0.7}px ${FONT}`; ctx.textAlign = "center"; ctx.fillText("H", 0, s * 0.25); break;
      case "depot": body(() => { ctx.beginPath(); roundRect(-s, -s, 2 * s, 2 * s, 3); }); ctx.fillStyle = TEAM[team]; for (let i = 0; i < 3; i++) ctx.fillRect(-s * 0.7, -s * 0.6 + i * s * 0.45, s * 1.4, s * 0.25); break;
      case "turret": {
        body(() => { ctx.beginPath(); ctx.arc(0, 0, s * 1.1, 0, 7); });
        ctx.rotate(b.aim ?? (team === 0 ? 0 : Math.PI)); ctx.fillStyle = TEAM[team]; ctx.fillRect(0, -3, s * 1.6, 6); ctx.beginPath(); ctx.arc(0, 0, s * 0.5, 0, 7); ctx.fill();
        break;
      }
      case "outpost": body(poly(6, s, 0)); ctx.fillStyle = EMBER; ctx.globalAlpha = 0.8; ctx.beginPath(); ctx.arc(0, 0, s * 0.35, 0, 7); ctx.fill(); ctx.globalAlpha = 1; break;
    }
    ctx.restore();
    if (b.extra > 0) { ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, s + 6, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * b.extra) / 100); ctx.stroke(); }
    if (b.hp < spec.hp * 0.999) hpBar(x, y - s - 12, Math.max(30, s * 2), clamp(b.hp / spec.hp, 0, 1), team);
    if (building) return;
  }

  function drawUnit(u, time) {
    const x = mx(u.x), y = my(u.y), team = u.team, col = TEAM[team], light = TEAM_LIGHT[team];
    ctx.save(); ctx.translate(x, y); ctx.scale(1.3, 1.3);
    const h = u.heading;
    switch (u.type) {
      case "drone":
        ctx.rotate(Math.PI / 4); ctx.fillStyle = TEAM_DARK[team]; ctx.fillRect(-4, -4, 8, 8); ctx.strokeStyle = light; ctx.lineWidth = 1.5; ctx.strokeRect(-4, -4, 8, 8);
        if (u.extra) { ctx.fillStyle = EMBER; ctx.fillRect(-2, -2, 4, 4); }
        break;
      case "trooper":
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, 7); ctx.fill(); ctx.strokeStyle = "#0b0b0d"; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.rotate(h); ctx.fillStyle = light; ctx.fillRect(3, -1.5, 6, 3);
        break;
      case "lancer":
        ctx.rotate(h); ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-7, -7); ctx.lineTo(-4, 0); ctx.lineTo(-7, 7); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = light; ctx.lineWidth = 1.5; ctx.stroke(); ctx.fillStyle = "#0b0b0d"; ctx.fillRect(-2, -2, 9, 4);
        break;
      case "warden":
        ctx.rotate(h); ctx.fillStyle = TEAM_DARK[team]; roundRect(-10, -10, 20, 20, 5); ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.stroke();
        ctx.fillStyle = col; ctx.fillRect(2, -3, 13, 6); ctx.beginPath(); ctx.arc(0, 0, 5, 0, 7); ctx.fill();
        break;
      case "wasp": {
        ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.save(); ctx.translate(7, 11); ctx.rotate(h); ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-8, -9); ctx.lineTo(-3, 0); ctx.lineTo(-8, 9); ctx.closePath(); ctx.fill(); ctx.restore();
        ctx.rotate(h); ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-8, -9); ctx.lineTo(-3, 0); ctx.lineTo(-8, 9); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = light; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 40 + x); ctx.fillStyle = light; ctx.fillRect(-10, -1, 4, 2); ctx.globalAlpha = 1;
        break;
      }
    }
    ctx.restore();
    const max = maxHp(u.type);
    if (u.hp < max * 0.999 && u.type !== "drone") hpBar(x, y - (u.type === "warden" ? 17 : 12), u.type === "warden" ? 24 : 14, clamp(u.hp / max, 0, 1), team);
  }

  function drawShots(state, tick) {
    // Shots recorded in frame b were fired between a.t and b.t; spread them over that interval.
    const { a, b } = state;
    const span = Math.max(1, b.t - a.t);
    const pos = new Map(state.out.map((e) => [e.id, e]));
    b.s.forEach(([from, tx, ty, kind], i) => {
      const at = a.t + ((i * 7919) % span) + 0.5, age = tick - at;
      const src = pos.get(from);
      if (!src || age < 0) return;
      const sx = mx(src.x), sy = my(src.y), ex = mx(tx), ey = my(ty);
      if (kind === 1) {
        // Shell: an arcing glow, then an impact ring.
        const k = clamp(age / 4, 0, 1);
        if (k < 1) {
          const px = lerp(sx, ex, k), py = lerp(sy, ey, k) - Math.sin(k * Math.PI) * 30;
          ctx.fillStyle = "#fff1c2"; ctx.beginPath(); ctx.arc(px, py, 3.5, 0, 7); ctx.fill();
        } else if (age < 8) {
          const r = (age - 4) / 4;
          ctx.strokeStyle = `rgba(255,200,120,${1 - r})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(ex, ey, 6 + r * R.units.lancer.splash * MAP.s, 0, 7); ctx.stroke();
        }
      } else if (age < 2.5) {
        ctx.strokeStyle = kind === 2 ? TEAM_LIGHT[teamOf(from)] : "#fff6d8"; ctx.globalAlpha = 1 - age / 2.5;
        ctx.lineWidth = kind === 2 ? 3 : 1.5; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke(); ctx.globalAlpha = 1;
        ctx.fillStyle = "#fff6d8"; ctx.beginPath(); ctx.arc(ex, ey, 2.5, 0, 7); ctx.fill();
      }
    });
  }

  function drawExplosions(tick) {
    for (const d of deaths) {
      const age = tick - d.tick, life = d.building ? 25 : 10;
      if (age < 0 || age > life) continue;
      const k = age / life, x = mx(d.x), y = my(d.y), r = (d.building ? 60 : d.big ? 28 : 16) * ease(k);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r + 1);
      g.addColorStop(0, `rgba(255,250,220,${1 - k})`); g.addColorStop(0.5, `rgba(255,150,60,${0.8 * (1 - k)})`); g.addColorStop(1, "rgba(255,80,30,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r + 1, 0, 7); ctx.fill();
      for (let i = 0; i < (d.building ? 10 : 5); i++) {
        const a = hash(d.tick * 13 + i + d.x) * 6.28, dd = r * (0.8 + hash(i + d.y) * 0.8);
        ctx.fillStyle = `rgba(255,210,150,${1 - k})`; ctx.fillRect(x + Math.cos(a) * dd, y + Math.sin(a) * dd, 3, 3);
      }
    }
  }

  function drawStrikes(frame, tick, time) {
    for (const [x, y, left, team] of frame.st) {
      const cx = mx(x), cy = my(y), r = R.lance.radius * MAP.s, pulse = 0.5 + 0.5 * Math.sin(time * 18);
      ctx.fillStyle = `rgba(255,60,50,${0.12 + 0.12 * pulse})`; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
      ctx.strokeStyle = DANGER; ctx.lineWidth = 3; ctx.setLineDash([10, 6]); ctx.lineDashOffset = time * 30; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(cx - r - 10, cy); ctx.lineTo(cx + r + 10, cy); ctx.moveTo(cx, cy - r - 10); ctx.lineTo(cx, cy + r + 10); ctx.stroke();
      text(`${Math.max(0, left / TPS).toFixed(1)}`, cx, cy - r - 16, 18, DANGER, 800, "center");
    }
    for (const h of lanceHits) {
      const age = tick - h.tick;
      if (age < -1 || age > 22) continue;
      const cx = mx(h.pos.x), cy = my(h.pos.y), r = R.lance.radius * MAP.s;
      if (age < 6) {
        const w = (1 - Math.abs(age - 2) / 6) * 46;
        const beam = ctx.createLinearGradient(cx - w, 0, cx + w, 0);
        beam.addColorStop(0, "rgba(255,255,255,0)"); beam.addColorStop(0.5, "rgba(255,255,255,0.95)"); beam.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = beam; ctx.fillRect(cx - w, MAP.y, 2 * w, cy - MAP.y);
      }
      const k = clamp(age / 22, 0, 1);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * (0.6 + k));
      g.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - k)})`); g.addColorStop(0.6, `rgba(255,140,60,${0.6 * (1 - k)})`); g.addColorStop(1, "rgba(255,60,30,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r * (0.6 + k), 0, 7); ctx.fill();
      ctx.strokeStyle = `rgba(255,230,200,${1 - k})`; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, cy, r * (0.5 + 1.4 * k), 0, 7); ctx.stroke();
    }
  }

  // ---- HUD ----
  function topBar(frame, tick) {
    ctx.fillStyle = PANEL; ctx.fillRect(0, 0, W, 96);
    ctx.fillStyle = EDGE; ctx.fillRect(0, 96, W, 2);
    text(REPLAY.title.toUpperCase(), 32, 40, 26, INK, 900);
    text("THE AGENT TERRARIUM", 32, 68, 14, MUTED, 700);
    text(clock(tick), W / 2, 62, 40, INK, 800, "center");
    // Uplink tug: two bars growing toward the clock.
    const bw = 520, by = 30, bh = 30;
    for (const t of [0, 1]) {
      const x0 = t === 0 ? W / 2 - 90 - bw : W / 2 + 90;
      ctx.fillStyle = "#24262d"; roundRect(x0, by, bw, bh, 8); ctx.fill();
      const v = frame.uplink[t] / 100;
      ctx.fillStyle = TEAM[t];
      if (t === 0) { roundRect(x0 + bw * (1 - v), by, bw * v, bh, 8); } else { roundRect(x0, by, bw * v, bh, 8); }
      if (v > 0) ctx.fill();
      const name = `${seats[t].team.toUpperCase()}  UPLINK ${Math.floor(frame.uplink[t])}%`;
      text(name, t === 0 ? x0 + 12 : x0 + bw - 12, by + 21, 15, INK, 800, t === 0 ? "left" : "right");
      // Relays held.
      const held = frame.r.filter((r) => r[0] === t).length;
      for (let i = 0; i < 3; i++) {
        const cx = t === 0 ? x0 + bw - 30 - i * 26 : x0 + 30 + i * 26;
        ctx.fillStyle = i < held ? TEAM[t] : "#3a3c44"; ctx.beginPath(); ctx.moveTo(cx, by + bh + 10); ctx.lineTo(cx + 8, by + bh + 24); ctx.lineTo(cx - 8, by + bh + 24); ctx.closePath(); ctx.fill();
      }
    }
  }

  function sidePanel(team, frame, state, tick) {
    const x = team === 0 ? 0 : W - MAP.x + 0, w = MAP.x - 16, px = team === 0 ? 14 : W - w - 2;
    ctx.fillStyle = PANEL; roundRect(px, MAP.y, w - 12, R.height * MAP.s, 12); ctx.fill();
    ctx.fillStyle = TEAM[team]; ctx.fillRect(px, MAP.y, w - 12, 6);
    const cx = px + 16;
    text(seats[team].name, cx, MAP.y + 44, 28, INK, 800);
    text(`${seats[team].team.toUpperCase()}${seats[team].label && seats[team].label !== "cpu" ? ` · ${seats[team].label}` : ""}`, cx, MAP.y + 68, 13, TEAM_LIGHT[team], 700);
    let y = MAP.y + 106;
    const stat = (label, value, color = INK) => { text(label, cx, y, 13, MUTED, 700); text(value, px + w - 28, y, 20, color, 800, "right"); y += 34; };
    stat("EMBER", String(frame.ember[team]), EMBER);
    stat("SUPPLY", `${frame.supply[team][0]}/${frame.supply[team][1]}`);
    const lance = frame.lance[team];
    stat("ORBITAL LANCE", lance > 0 ? `${Math.ceil(lance / TPS)} s` : "READY", lance > 0 ? MUTED : DANGER);
    y += 6; text("FORCES", cx, y, 13, MUTED, 700); y += 10;
    const counts = {};
    for (const e of state.out) if (e.team === team) counts[e.type] = (counts[e.type] ?? 0) + 1;
    for (const type of ["drone", "trooper", "lancer", "warden", "wasp"]) {
      y += 30;
      const n = counts[type] ?? 0;
      ctx.save(); ctx.globalAlpha = n ? 1 : 0.35; drawUnit({ type, team, x: (cx + 12 - MAP.x) / MAP.s, y: (y - 6 - MAP.y) / MAP.s, hp: maxHp(type), heading: 0, extra: 0 }, 0);
      text(TITLES[type], cx + 34, y, 16, INK, 600); text(String(n), px + w - 28, y, 20, INK, 800, "right"); ctx.restore();
    }
    y += 26; text("BUILDINGS", cx, y, 13, MUTED, 700); y += 8;
    const bcount = {};
    for (const e of state.out) if (e.team === team && REPLAY.buildings[e.type] && e.extra >= 0) bcount[e.type] = (bcount[e.type] ?? 0) + 1;
    const list = Object.entries(bcount).filter(([k]) => k !== "spire").map(([k, n]) => `${TITLES[k]}${n > 1 ? ` ×${n}` : ""}`);
    for (const line of wrap(list.join(" · ") || "—", w - 44, 15)) { y += 22; text(line, cx, y, 15, INK, 500); }
    // Latest spoken line.
    const said = says[team].filter((o) => o.tick <= tick).at(-1);
    if (said) {
      y = Math.max(y + 26, MAP.y + 560);
      text(`SAID AT ${clock(said.tick)}`, cx, y, 12, MUTED, 700);
      const lines = wrap(`“${said.say}”`, w - 44, 17, 500).slice(0, 9);
      for (const line of lines) { y += 24; text(line, cx, y, 17, TEAM_LIGHT[team], 500); }
    }
  }

  function feedPanel(tick) {
    const recent = feed.filter((f) => f.tick <= tick && tick - f.tick < 12 * TPS * SPEED / 2).slice(-4);
    let y = MAP.y + 18;
    for (const f of recent) {
      const age = (tick - f.tick) / TPS / SPEED;
      ctx.globalAlpha = clamp(1.5 - age / 4, 0, 1) * clamp(age * 4, 0, 1);
      ctx.font = `700 17px ${FONT}`;
      const w = ctx.measureText(f.line.text).width + 30;
      const x = MAP.x + R.width * MAP.s / 2 - w / 2;
      ctx.fillStyle = "rgba(12,13,16,0.82)"; roundRect(x, y, w, 32, 8); ctx.fill();
      ctx.fillStyle = f.line.team === null ? INK : TEAM[f.line.team]; ctx.fillRect(x, y, 5, 32);
      text(f.line.text, x + w / 2 + 2, y + 22, 17, INK, 700, "center");
      ctx.globalAlpha = 1; y += 38;
    }
  }

  function subtitle(t) {
    if (!CUT) return;
    const line = CUT.lines.find((l) => t >= l.v0 && t < l.v1);
    if (!line) return;
    const team = seats.findIndex((s) => s.name === line.who);
    const lines = wrap(line.text, 1200, 26, 600);
    const h = 26 + lines.length * 34, y = MAP.y + R.height * MAP.s - h - 16;
    ctx.fillStyle = "rgba(10,11,14,0.86)"; roundRect(W / 2 - 660, y, 1320, h, 12); ctx.fill();
    if (team >= 0) { ctx.fillStyle = TEAM[team]; ctx.fillRect(W / 2 - 660, y, 6, h); }
    lines.forEach((l, i) => text(l, W / 2, y + 40 + i * 34, 26, INK, 600, "center"));
  }

  function intro(t) {
    const a = t < INTRO - 1 ? 1 : clamp(INTRO - t, 0, 1);
    ctx.fillStyle = `rgba(8,9,12,${0.92 * a})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    text(REPLAY.title.toUpperCase(), W / 2, 420, 92, INK, 900, "center");
    text("A real-time strategy duel between two AI agents", W / 2, 480, 26, MUTED, 600, "center");
    text(seats[0].name, W / 2 - 60, 600, 54, TEAM[0], 800, "right");
    text("vs", W / 2, 600, 30, MUTED, 700, "center");
    text(seats[1].name, W / 2 + 60, 600, 54, TEAM[1], 800, "left");
    text(seats[0].team, W / 2 - 60, 640, 20, TEAM_LIGHT[0], 700, "right");
    text(seats[1].team, W / 2 + 60, 640, 20, TEAM_LIGHT[1], 700, "left");
    text("Destroy the enemy Spire, or hold the relays until your Uplink hits 100%.", W / 2, 760, 24, INK, 500, "center");
    ctx.globalAlpha = 1;
  }

  function outro(t) {
    const res = REPLAY.result;
    if (!res) return;
    const a = clamp(t / 1.2, 0, 1);
    ctx.fillStyle = `rgba(8,9,12,${0.82 * a})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    const win = res.winner;
    text(win === null ? "DRAW" : `${seats[win].name.toUpperCase()} WINS`, W / 2, 470, 96, win === null ? INK : TEAM[win], 900, "center");
    const why = res.reason === "spire" ? "Enemy Spire destroyed" : res.reason === "uplink" ? "Uplink complete" : res.reason === "time" ? "Time: higher Uplink" : "";
    text(`${why} · ${clock(res.ticks)}`, W / 2, 540, 30, INK, 600, "center");
    ctx.globalAlpha = 1;
  }

  function renderAt(t) {
    const tick = tickAt(t), time = t;
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    ctx.fillStyle = "#0c0d10"; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(terrain, 0, 0, W, H);
    const state = sample(tick), frame = state.a;
    ctx.save(); ctx.beginPath(); ctx.rect(MAP.x, MAP.y, R.width * MAP.s, R.height * MAP.s); ctx.clip();
    drawNodes(frame);
    drawRelays(frame, tick, time);
    const buildings = state.out.filter((e) => REPLAY.buildings[e.type]);
    const ground = state.out.filter((e) => REPLAY.units[e.type] && e.type !== "wasp");
    const air = state.out.filter((e) => e.type === "wasp");
    // Turrets aim at their latest shot.
    for (const b of buildings) if (b.type === "turret") { const sh = state.b.s.find((s) => s[0] === b.id); if (sh) b.aim = Math.atan2(sh[2] - b.y, sh[1] - b.x); }
    for (const b of buildings) drawBuilding(b, time);
    for (const u of ground) drawUnit(u, time);
    drawShots(state, tick);
    drawExplosions(tick);
    for (const u of air) drawUnit(u, time);
    drawStrikes(frame, tick, time);
    ctx.restore();
    topBar(frame, tick);
    sidePanel(0, frame, state, tick); sidePanel(1, frame, state, tick);
    feedPanel(tick);
    subtitle(t);
    if (!CUT) {
      if (t < INTRO) intro(t);
      if (t > INTRO + gameSeconds) outro(t - INTRO - gameSeconds);
    }
  }

  window.sg = { duration, renderAt, capture(t, quality = 0.92) { renderAt(t); return canvas.toDataURL("image/jpeg", quality); } };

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
})();
