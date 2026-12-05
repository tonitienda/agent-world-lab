// Giantwake replay viewer. Plain canvas, no dependencies: the page embeds the replay as
// window.REPLAY. Opened in a browser it plays with simple controls; the recorder drives it
// frame by frame through window.sg.capture(seconds).
(() => {
  const REPLAY = window.REPLAY, RULES = REPLAY.rules, TPS = RULES.tps;
  const params = new URLSearchParams(location.search);
  const SPEED = Number(params.get("speed") ?? window.SG_SPEED ?? 1.5);
  const W = 1920, H = 1080;
  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");
  // The final cut renders the same 1920x1080 layout at a higher pixel density.
  const SCALE = Number(window.SG_SCALE ?? 1);
  canvas.width = W * SCALE; canvas.height = H * SCALE;
  // A cut (from scripts/giantwake-episode.ts) maps video time to game time and carries the spoken lines.
  const CUT = window.CUT ?? null;
  const MAP = { x: 345, y: 104, s: 12.3 };
  const TEAM = ["#d97757", "#10a37f"], TEAM_DARK = ["#7a3d2a", "#0a5c48"], TEAM_LIGHT = ["#f3c2b0", "#9be3cd"];
  const INK = "#f4f1e8", MUTED = "#a39f93", PANEL = "#1d1b17", PANEL_EDGE = "#34312a", GOLD = "#e9c46a";
  const FONT = "'Inter', 'Helvetica Neue', 'DejaVu Sans', Arial, sans-serif";
  const CLASS_TITLE = { bulwark: "Bulwark", slinger: "Slinger", mender: "Mender", sapper: "Sapper" };
  const ITEM_NAME = { blade: "Blade", plate: "Plate", boots: "Boots", hourglass: "Hourglass", siegekit: "Siege Kit" };
  const ABILITIES = { bulwark: ["Slam", "Guard"], slinger: ["Long Shot", "Dash"], mender: ["Mend", "Snare"], sapper: ["Charge", "Rally"] };
  const COOLDOWN = { bulwark: [12, 18], slinger: [10, 14], mender: [10, 13], sapper: [12, 20] };

  const seats = REPLAY.seats, frames = REPLAY.frames;
  const seatOf = Object.fromEntries(seats.map((s, i) => [s.hero, i]));
  const lastTick = frames[frames.length - 1].t;
  const INTRO = 8, OUTRO = 9;
  const gameSeconds = lastTick / TPS / SPEED;
  const duration = CUT ? CUT.duration : INTRO + gameSeconds + OUTRO;
  /** Video seconds to game ticks. */
  function tickAt(t) {
    if (!CUT) return Math.min(gameSeconds, Math.max(0, t - INTRO)) * TPS * SPEED;
    let g = 0;
    for (const seg of CUT.segments) { if (t < seg.v0) break; g = seg.v1 <= seg.v0 ? seg.g1 : lerp(seg.g0, seg.g1, Math.min(1, (t - seg.v0) / (seg.v1 - seg.v0))); }
    return Math.min(lastTick, g * TPS);
  }
  /** Game ticks to video seconds (cut only): when a moment of the match is on screen. */
  function videoAt(tick) {
    const g = tick / TPS;
    for (const seg of CUT.segments) if (g <= seg.g1) return seg.g1 <= seg.g0 ? seg.v0 : lerp(seg.v0, seg.v1, Math.max(0, (g - seg.g0) / (seg.g1 - seg.g0)));
    return CUT.gameEndV;
  }
  const lineAt = (t) => (CUT ? CUT.lines.find((l) => t >= l.v0 && t < l.v1 + 0.25) ?? null : null);

  const mx = (x) => MAP.x + x * MAP.s, my = (y) => MAP.y + y * MAP.s;
  const clock = (tick) => `${Math.floor(tick / TPS / 60)}:${String(Math.floor(tick / TPS) % 60).padStart(2, "0")}`;
  const teamOfId = (id) => (id in seatOf ? seats[seatOf[id]].team : Number(/\d/.exec(id)[0]));
  const kindOfId = (id) => (id in seatOf ? "hero" : id.startsWith("core") ? "core" : id.startsWith("tower") ? "tower" : id[0] === "g" ? "giant" : "minion");
  const heroName = (id) => (id in seatOf ? seats[seatOf[id]].name : id);
  const ease = (t) => 1 - (1 - t) ** 3;
  function lerp(a, b, t) { return a + (b - a) * t; }
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  // ---- Event captions (viewer wording) ----
  function label(id) {
    if (!id) return "the minions";
    const kind = kindOfId(id), team = REPLAY.teams[teamOfId(id)];
    if (kind === "hero") return heroName(id);
    if (kind === "tower") return `${team}'s ${id.endsWith("top") ? "top" : "bottom"} tower`;
    if (kind === "core") return `${team}'s Core`;
    return kind === "giant" ? `${team}'s Giant` : `a ${team} minion`;
  }
  function feedLine(e) {
    switch (e.type) {
      case "hero_killed": return { text: `${heroName(e.hero)} is taken down by ${label(e.by)}`, team: 1 - teamOfId(e.hero), big: false };
      case "tower_destroyed": return { text: `${REPLAY.teams[e.team]}'s ${e.lane === "top" ? "top" : "bottom"} tower falls`, team: 1 - e.team, big: true };
      case "core_exposed": return { text: `${REPLAY.teams[e.team]}'s Core loses its shield`, team: 1 - e.team, big: false };
      case "lantern_captured": return { text: `${REPLAY.teams[e.team]} captures the Lantern: Giants are coming`, team: e.team, big: true };
      case "lantern_lit": return { text: "The Lantern is lit again", team: null, big: false };
      case "giant_slain": return { text: `${REPLAY.teams[e.team]}'s Giant is slain`, team: 1 - e.team, big: false };
      case "match_over": return { text: e.winner === null ? "Time is up: a draw" : e.reason === "core" ? `${REPLAY.teams[e.winner]} destroys the Core` : `Time is up: ${REPLAY.teams[e.winner]} wins on ${e.reason === "towers" ? "towers" : e.reason === "core_health" ? "Core health" : "takedowns"}`, team: e.winner, big: true };
      default: return null;
    }
  }
  const feed = REPLAY.events.map((e) => ({ e, line: feedLine(e) })).filter((x) => x.line).map((x) => ({ tick: x.e.tick, ...x.line }));
  const says = seats.map((_, seat) => REPLAY.orders.filter((o) => o.seat === seat && (o.say || o.note)));

  // ---- Frame lookup with interpolation ----
  function sample(tick) {
    const i = Math.min(frames.length - 1, Math.max(0, Math.floor(tick)));
    const a = frames[i], b = frames[Math.min(frames.length - 1, i + 1)], f = Math.min(1, Math.max(0, tick - i));
    const next = new Map(b.u.map((u) => [u[0], u]));
    const units = new Map();
    for (const u of a.u) {
      const n = next.get(u[0]);
      const jump = !n || ((u[5] | n[5]) & 16) || Math.hypot(n[1] - u[1], n[2] - u[2]) > 12;
      units.set(u[0], { id: u[0], x: jump ? u[1] : lerp(u[1], n[1], f), y: jump ? u[2] : lerp(u[2], n[2], f), hp: jump || !n ? u[3] : lerp(u[3], n[3], f), maxHp: u[4], flags: u[5] });
    }
    return { a, b, f, units, i };
  }

  // ---- Drawing helpers ----
  function rounded(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  function text(str, x, y, size, color, opts = {}) {
    ctx.font = `${opts.weight ?? 500} ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = opts.align ?? "left";
    ctx.textBaseline = opts.baseline ?? "alphabetic";
    if (opts.stroke) { ctx.lineWidth = opts.strokeWidth ?? 4; ctx.strokeStyle = opts.stroke; ctx.lineJoin = "round"; ctx.strokeText(str, x, y); }
    ctx.fillText(str, x, y);
  }
  function wrap(str, maxWidth, size, weight = 500) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    const lines = [];
    let line = "";
    for (const word of String(str).split(/\s+/)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (ctx.measureText(tryLine).width > maxWidth && line) { lines.push(line); line = word; } else line = tryLine;
    }
    if (line) lines.push(line);
    return lines;
  }
  function bar(x, y, w, h, frac, color, back = "#00000088") {
    rounded(x, y, w, h, h / 2); ctx.fillStyle = back; ctx.fill();
    if (frac > 0) { rounded(x, y, Math.max(h, w * Math.min(1, frac)), h, h / 2); ctx.fillStyle = color; ctx.fill(); }
  }
  let seed = 7;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  // ---- Static map, drawn once ----
  const ground = document.createElement("canvas");
  ground.width = W * SCALE; ground.height = H * SCALE;
  (() => {
    const g = ground.getContext("2d");
    g.scale(SCALE, SCALE);
    const mw = RULES.width * MAP.s, mh = RULES.height * MAP.s;
    g.save();
    g.beginPath(); g.roundRect(MAP.x, MAP.y, mw, mh, 22); g.clip();
    const grad = g.createRadialGradient(mx(50), my(30), 60, mx(50), my(30), 760);
    grad.addColorStop(0, "#2c3a26"); grad.addColorStop(1, "#1a2318");
    g.fillStyle = grad; g.fillRect(MAP.x, MAP.y, mw, mh);
    // Moss and pebbles.
    for (let i = 0; i < 520; i++) {
      const x = MAP.x + rand() * mw, y = MAP.y + rand() * mh, r = 2 + rand() * 7;
      g.fillStyle = rand() < 0.5 ? "#34462c55" : "#16201455";
      g.beginPath(); g.ellipse(x, y, r * 1.6, r, rand() * 3, 0, 7); g.fill();
    }
    // Lanes: packed earth.
    for (const lane of ["top", "bot"]) {
      const path = RULES.lanes[lane];
      for (const [width, color] of [[5.6 * MAP.s, "#3d3626"], [4.6 * MAP.s, "#4d4430"]]) {
        g.strokeStyle = color; g.lineWidth = width; g.lineJoin = "round"; g.lineCap = "round";
        g.beginPath(); path.forEach((p, i) => (i ? g.lineTo(mx(p.x), my(p.y)) : g.moveTo(mx(p.x), my(p.y)))); g.stroke();
      }
    }
    for (let i = 0; i < 260; i++) {
      const lane = RULES.lanes[rand() < 0.5 ? "top" : "bot"], k = 1 + Math.floor(rand() * 1) , t = rand();
      const a = lane[k], b = lane[k + 1];
      g.fillStyle = "#5d533b66";
      g.beginPath(); g.arc(mx(lerp(a.x, b.x, t)) + (rand() - 0.5) * 20, my(lerp(a.y, b.y, t)) + (rand() - 0.5) * 44, 1.5 + rand() * 2.5, 0, 7); g.fill();
    }
    // Garden plants between the lanes.
    for (let i = 0; i < 90; i++) {
      const x = 22 + rand() * 56, y = 17 + rand() * 26;
      if (Math.hypot(x - 50, y - 30) < 9) continue;
      const r = (0.5 + rand() * 1.1) * MAP.s;
      g.fillStyle = ["#3f5a33", "#33502c", "#4a6639"][Math.floor(rand() * 3)] + "aa";
      for (let k = 0; k < 5; k++) { g.beginPath(); g.ellipse(mx(x), my(y), r, r * 0.38, (k * Math.PI) / 5 + rand(), 0, 7); g.fill(); }
    }
    // Base aprons.
    for (const team of [0, 1]) {
      const c = RULES.cores[team];
      const glow = g.createRadialGradient(mx(c.x), my(c.y), 10, mx(c.x), my(c.y), RULES.hero.baseRadius * MAP.s);
      glow.addColorStop(0, TEAM[team] + "55"); glow.addColorStop(1, TEAM[team] + "00");
      g.fillStyle = glow; g.beginPath(); g.arc(mx(c.x), my(c.y), RULES.hero.baseRadius * MAP.s, 0, 7); g.fill();
    }
    g.restore();
    g.strokeStyle = "#4a4638"; g.lineWidth = 3; g.beginPath(); g.roundRect(MAP.x, MAP.y, mw, mh, 22); g.stroke();
  })();

  // ---- Units ----
  function glyph(cls, x, y, r) {
    ctx.strokeStyle = "#1b1915"; ctx.fillStyle = "#1b1915"; ctx.lineWidth = r * 0.22; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath();
    if (cls === "bulwark") { ctx.moveTo(x - r * 0.5, y - r * 0.5); ctx.lineTo(x + r * 0.5, y - r * 0.5); ctx.lineTo(x + r * 0.5, y + r * 0.05); ctx.quadraticCurveTo(x + r * 0.4, y + r * 0.55, x, y + r * 0.7); ctx.quadraticCurveTo(x - r * 0.4, y + r * 0.55, x - r * 0.5, y + r * 0.05); ctx.closePath(); ctx.stroke(); }
    else if (cls === "slinger") { ctx.moveTo(x - r * 0.55, y + r * 0.45); ctx.lineTo(x + r * 0.5, y - r * 0.5); ctx.moveTo(x + r * 0.05, y - r * 0.55); ctx.lineTo(x + r * 0.5, y - r * 0.5); ctx.lineTo(x + r * 0.5, y - r * 0.05); ctx.stroke(); }
    else if (cls === "mender") { ctx.moveTo(x, y - r * 0.55); ctx.lineTo(x, y + r * 0.55); ctx.moveTo(x - r * 0.55, y); ctx.lineTo(x + r * 0.55, y); ctx.stroke(); }
    else { ctx.arc(x - r * 0.08, y + r * 0.12, r * 0.42, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(x + r * 0.2, y - r * 0.2); ctx.lineTo(x + r * 0.55, y - r * 0.6); ctx.stroke(); }
  }

  function drawStructure(u, shielded, time) {
    const team = teamOfId(u.id), x = mx(u.x), y = my(u.y), down = u.flags & 16;
    if (u.id.startsWith("core")) {
      const r = 3 * MAP.s;
      if (down) { ctx.fillStyle = "#2a2722"; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); text("✕", x, y + 14, 44, "#6b665a", { align: "center", weight: 800 }); return; }
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.2);
      const g = ctx.createRadialGradient(x, y, 4, x, y, r * 1.9);
      g.addColorStop(0, TEAM[team] + "aa"); g.addColorStop(1, TEAM[team] + "00");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 1.9, 0, 7); ctx.fill();
      ctx.fillStyle = TEAM_DARK[team]; ctx.strokeStyle = TEAM_LIGHT[team]; ctx.lineWidth = 4;
      ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 + Math.PI / 6; ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = TEAM[team]; ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 + Math.PI / 6; ctx.lineTo(x + Math.cos(a) * r * (0.5 + 0.06 * pulse), y + Math.sin(a) * r * (0.5 + 0.06 * pulse)); } ctx.closePath(); ctx.fill();
      if (shielded) { ctx.strokeStyle = `rgba(190, 225, 255, ${0.55 + 0.25 * pulse})`; ctx.lineWidth = 4; ctx.setLineDash([14, 8]); ctx.lineDashOffset = -time * 14; ctx.beginPath(); ctx.arc(x, y, r * 1.35, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
      bar(x - 46, y + r + 12, 92, 9, u.hp / u.maxHp, TEAM[team]);
    } else {
      const r = 2 * MAP.s;
      if (down) { ctx.fillStyle = "#2a2722"; ctx.beginPath(); ctx.arc(x, y, r * 0.9, 0, 7); ctx.fill(); ctx.strokeStyle = "#57534a"; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(x - 12, y - 12); ctx.lineTo(x + 12, y + 12); ctx.moveTo(x + 12, y - 12); ctx.lineTo(x - 12, y + 12); ctx.stroke(); return; }
      ctx.strokeStyle = TEAM[team] + "30"; ctx.lineWidth = 2; ctx.setLineDash([6, 10]); ctx.beginPath(); ctx.arc(x, y, RULES.tower.range * MAP.s, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = TEAM_DARK[team]; ctx.strokeStyle = TEAM_LIGHT[team]; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = TEAM[team]; ctx.beginPath(); ctx.arc(x, y, r * 0.4, 0, 7); ctx.fill();
      bar(x - 36, y + r + 8, 72, 8, u.hp / u.maxHp, TEAM[team]);
    }
  }

  // Minions are small arrowheads that point the way their team marches; Giants are big horned heads with a label.
  function minionShape(x, y, r, dir) {
    ctx.beginPath(); ctx.moveTo(x + dir * r * 1.25, y); ctx.lineTo(x - dir * r * 0.95, y - r); ctx.lineTo(x - dir * r * 0.35, y); ctx.lineTo(x - dir * r * 0.95, y + r); ctx.closePath();
  }
  function giantShape(x, y, r, team) {
    ctx.fillStyle = TEAM_LIGHT[team]; ctx.strokeStyle = "#141310"; ctx.lineWidth = Math.max(2, r * 0.12); ctx.lineJoin = "round";
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(x + side * r * 0.35, y - r * 0.75); ctx.lineTo(x + side * r * 1.05, y - r * 1.45); ctx.lineTo(x + side * r * 0.95, y - r * 0.35); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    ctx.fillStyle = TEAM[team]; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#141310"; for (const side of [-1, 1]) { ctx.beginPath(); ctx.arc(x + side * r * 0.36, y - r * 0.12, r * 0.14, 0, 7); ctx.fill(); }
    ctx.lineWidth = Math.max(2, r * 0.13); ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(x - r * 0.38, y + r * 0.42); ctx.lineTo(x + r * 0.38, y + r * 0.42); ctx.stroke();
  }
  function drawCreep(u, time) {
    const team = teamOfId(u.id), giant = u.id[0] === "g", x = mx(u.x), y = my(u.y), r = (giant ? 2.1 : 0.85) * MAP.s;
    if (u.flags & 4) { ctx.strokeStyle = GOLD; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, r + 5, 0, 7); ctx.stroke(); }
    if (giant) {
      ctx.fillStyle = "#00000055"; ctx.beginPath(); ctx.ellipse(x, y + r * 0.9, r, r * 0.35, 0, 0, 7); ctx.fill();
      giantShape(x, y + Math.sin(time * 5 + u.x) * 1.5, r, team);
      bar(x - 30, y - r * 1.5 - 12, 60, 8, u.hp / u.maxHp, TEAM_LIGHT[team], "#000000aa");
      text("GIANT", x, y - r * 1.5 - 17, 15, TEAM_LIGHT[team], { align: "center", weight: 800, stroke: "#141310" });
    } else {
      ctx.fillStyle = TEAM[team]; ctx.strokeStyle = "#141310"; ctx.lineWidth = 2.5; ctx.lineJoin = "round";
      minionShape(x, y, r, team === 0 ? 1 : -1); ctx.fill(); ctx.stroke();
      if (u.hp < u.maxHp) bar(x - 10, y - r - 8, 20, 4, u.hp / u.maxHp, TEAM_LIGHT[team]);
    }
    if (u.flags & 1) text("✦", x, y - r - 6, 16, "#ffe37a", { align: "center" });
  }

  function drawHero(u, time) {
    const seat = seatOf[u.id], s = seats[seat], team = s.team, x = mx(u.x), y = my(u.y), r = 1.75 * MAP.s;
    if (u.flags & 16) return;
    ctx.fillStyle = "#00000055"; ctx.beginPath(); ctx.ellipse(x, y + r * 0.85, r * 0.9, r * 0.35, 0, 0, 7); ctx.fill();
    if (u.flags & 8) { ctx.fillStyle = "rgba(140, 200, 255, 0.22)"; ctx.strokeStyle = "rgba(170, 215, 255, 0.9)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, r + 9, 0, 7); ctx.fill(); ctx.stroke(); }
    ctx.fillStyle = TEAM[team]; ctx.strokeStyle = INK; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = TEAM_LIGHT[team]; ctx.beginPath(); ctx.arc(x, y, r * 0.74, 0, 7); ctx.fill();
    glyph(s.cls, x, y, r * 0.8);
    if (u.flags & 2) { ctx.strokeStyle = "#8fe07a"; ctx.lineWidth = 4; ctx.setLineDash([5, 5]); ctx.beginPath(); ctx.arc(x, y + r * 0.5, r * 0.9, 0, 7); ctx.stroke(); ctx.setLineDash([]); }
    if (u.flags & 1) for (let i = 0; i < 3; i++) { const a = time * 5 + (i * 2 * Math.PI) / 3; text("✦", x + Math.cos(a) * r, y - r - 4 + Math.sin(a) * 5, 18, "#ffe37a", { align: "center" }); }
    bar(x - 30, y - r - 18, 60, 8, u.hp / u.maxHp, u.hp / u.maxHp < 0.3 ? "#e5484d" : "#7ddc6f", "#000000aa");
  }

  // Name tags are drawn last, above everything, and step aside so they never cover each other.
  // A hero that is down keeps a grey tag at its own Core, so a voice always has a place on the map.
  function heroTags(frame, units, speaker) {
    const placed = [], spots = {};
    const hit = (a, b) => a.x < b.x + b.w + 4 && b.x < a.x + a.w + 4 && a.y < b.y + b.h + 3 && b.y < a.y + a.h + 3;
    const list = seats.map((s, seat) => ({ s, seat, u: units.get(s.hero) })).filter((t) => t.u).sort((a, b) => (a.s.hero === speaker) - (b.s.hero === speaker) || a.u.y - b.u.y);
    for (const { s, seat, u } of list) {
      const down = u.flags & 16, talking = s.hero === speaker, size = talking ? 21 : 17, r = 1.75 * MAP.s;
      const str = down ? `${s.name} · back in ${Math.ceil(frame.h[seat][2] / TPS)}s` : s.name;
      ctx.font = `800 ${size}px ${FONT}`;
      const w = ctx.measureText(str).width + 20, h = size + 10;
      const core = RULES.cores[s.team];
      const ax = down ? mx(core.x) : mx(u.x), ay = down ? my(core.y) + 3 * MAP.s + 34 : my(u.y);
      const box = { x: Math.min(MAP.x + RULES.width * MAP.s - w - 6, Math.max(MAP.x + 6, ax - w / 2)), y: down ? ay : ay - r - 24 - h, w, h };
      const step = down || box.y < MAP.y + 6 ? 1 : -1;
      if (box.y < MAP.y + 6) box.y = ay + r + 10;
      const start = box.y;
      for (let guard = 0; guard < 8 && placed.some((p) => hit(box, p)); guard++) box.y += step * (h + 4);
      if (box.y < MAP.y + 6) { box.y = down ? start : ay + r + 10; for (let guard = 0; guard < 8 && placed.some((p) => hit(box, p)); guard++) box.y += h + 4; }
      placed.push(box);
      spots[s.hero] = { x: down ? box.x + w / 2 : ax, y: down ? box.y + h / 2 : ay, down };
      ctx.globalAlpha = down ? 0.8 : 1;
      rounded(box.x, box.y, w, h, h / 2); ctx.fillStyle = talking ? INK : down ? "#2a2722" : "#141310e0"; ctx.fill();
      ctx.strokeStyle = TEAM[s.team]; ctx.lineWidth = talking ? 4 : 2; ctx.stroke();
      text(str, box.x + w / 2, box.y + h - 8, size, talking ? "#141310" : down ? MUTED : INK, { align: "center", weight: 800 });
      ctx.globalAlpha = 1;
    }
    return spots;
  }

  // ---- What a hero is doing: its current order in viewer words, and where that points ----
  const ordersBySeat = seats.map((_, seat) => REPLAY.orders.filter((o) => o.seat === seat));
  function orderAt(seat, tick) { let cur = null; for (const o of ordersBySeat[seat]) { if (o.tick > tick) break; cur = o; } return cur; }
  const laneWord = (lane) => (lane === "top" ? "top" : "bottom");
  function placeName(x, y, team) {
    const spots = [[RULES.lantern.pos, "the Lantern"], [RULES.cores[team], `${REPLAY.teams[team]}'s Core`], [RULES.cores[1 - team], `${REPLAY.teams[1 - team]}'s Core`]];
    for (const lane of ["top", "bot"]) for (const t of [0, 1]) spots.push([RULES.towers[lane][t], `${REPLAY.teams[t]}'s ${laneWord(lane)} tower`]);
    let best = null, bd = 13;
    for (const [p, name] of spots) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = name; } }
    return best ?? (y < 20 ? "the top lane" : y > 40 ? "the bottom lane" : "the garden");
  }
  function intent(seat, tick, units) {
    const s = seats[seat], u = units.get(s.hero), o = orderAt(seat, tick)?.order;
    if (!u || (u.flags & 16)) return { text: "Down, waiting to come back", pos: null };
    if (!o) return { text: "Getting ready", pos: null };
    const enemy = 1 - s.team;
    if (o.stance === "attack" && o.target) {
      const t = units.get(o.target), kind = kindOfId(o.target);
      const pos = t && !(t.flags & 16) ? { x: t.x, y: t.y } : null;
      if (kind === "hero") return { text: `Chasing ${heroName(o.target)}`, pos };
      return { text: `Attacking ${label(o.target)}`, pos };
    }
    if (o.stance === "capture") return { text: "Going for the Lantern", pos: RULES.lantern.pos };
    if (o.stance === "retreat") return { text: o.buy?.length ? "Going home to heal and shop" : "Going home to heal", pos: RULES.cores[s.team] };
    if (o.stance === "push") {
      const lane = o.lane ?? (u.y < 30 ? "top" : "bot"), tower = units.get(`tower${enemy}${lane}`);
      const pos = tower && !(tower.flags & 16) ? RULES.towers[lane][enemy] : RULES.cores[enemy];
      return { text: `Pushing the ${laneWord(lane)} lane`, pos };
    }
    if (o.stance === "move" && o.x !== undefined) return { text: `Moving to ${placeName(o.x, o.y, s.team)}`, pos: { x: o.x, y: o.y } };
    return { text: "Holding position", pos: null };
  }
  function legend() {
    const x = MAP.x + 16, y = MAP.y + RULES.height * MAP.s - 46, w = 392, h = 32;
    ctx.globalAlpha = 0.9; rounded(x, y, w, h, 16); ctx.fillStyle = "#141310cc"; ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = "#141310"; ctx.lineWidth = 2; ctx.lineJoin = "round";
    ctx.fillStyle = TEAM[0]; minionShape(x + 22, y + 16, 8, 1); ctx.fill(); ctx.stroke();
    ctx.fillStyle = TEAM[1]; minionShape(x + 44, y + 16, 8, -1); ctx.fill(); ctx.stroke();
    text("minions", x + 60, y + 21, 15, INK, { weight: 700 });
    giantShape(x + 150, y + 18, 9, 1); text("Giant", x + 168, y + 21, 15, INK, { weight: 700 });
    ctx.fillStyle = "#141310"; ctx.strokeStyle = "#ffb04a"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x + 236, y + 16, 7, 0, 7); ctx.fill(); ctx.stroke();
    text("bomb", x + 250, y + 21, 15, INK, { weight: 700 });
    ctx.fillStyle = TEAM_DARK[0]; ctx.strokeStyle = TEAM_LIGHT[0]; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x + 314, y + 7); ctx.lineTo(x + 323, y + 16); ctx.lineTo(x + 314, y + 25); ctx.lineTo(x + 305, y + 16); ctx.closePath(); ctx.fill(); ctx.stroke();
    text("tower", x + 330, y + 21, 15, INK, { weight: 700 });
  }

  // ---- Effects from events ----
  const effects = [];
  const float = (tick, id, str, color) => effects.push({ tick, ticks: 5, draw(p, units) { const u = units.get(id); if (!u || (u.flags & 16)) return; ctx.globalAlpha = 1 - p * p; text(str, mx(u.x), my(u.y) - 52 - 26 * ease(p), 22, color, { align: "center", weight: 800, stroke: "#141310" }); ctx.globalAlpha = 1; } });
  const ring = (tick, pos, radius, color, ticks = 3, fill = false) => effects.push({ tick, ticks, draw(p) { ctx.globalAlpha = 1 - p; ctx.strokeStyle = color; ctx.lineWidth = 6 * (1 - p) + 2; ctx.beginPath(); ctx.arc(mx(pos.x), my(pos.y), radius * MAP.s * (0.25 + 0.75 * ease(p)), 0, 7); if (fill) { ctx.fillStyle = color + "44"; ctx.fill(); } ctx.stroke(); ctx.globalAlpha = 1; } });
  for (const e of REPLAY.events) {
    if (e.type === "cast") {
      const cls = seats[seatOf[e.hero]].cls, key = `${cls}${e.ability}`;
      float(e.tick, e.hero, e.name, INK);
      if (key === "bulwark1") ring(e.tick, e.pos, 4.5, "#ffe37a", 3, true);
      if (key === "bulwark2") ring(e.tick, e.pos, 6, "#aad7ff", 4);
      if (key === "sapper2") ring(e.tick, e.pos, 9, GOLD, 5);
      if (key === "slinger1") effects.push({ tick: e.tick, ticks: 3, draw(p, units) { const from = units.get(e.hero); if (!from) return; ctx.globalAlpha = 1 - p; ctx.strokeStyle = "#fff3c4"; ctx.lineWidth = 7 * (1 - p) + 1; ctx.beginPath(); ctx.moveTo(mx(from.x), my(from.y)); ctx.lineTo(mx(e.pos.x), my(e.pos.y)); ctx.stroke(); ctx.globalAlpha = 1; } }), ring(e.tick, e.pos, 2, "#fff3c4", 3, true);
      if (key === "slinger2") effects.push({ tick: e.tick, ticks: 3, draw(p, units) { const to = units.get(e.hero); if (!to) return; ctx.globalAlpha = 0.8 * (1 - p); ctx.strokeStyle = TEAM_LIGHT[teamOfId(e.hero)]; ctx.lineWidth = 16; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(mx(e.pos.x), my(e.pos.y)); ctx.lineTo(mx(to.x), my(to.y)); ctx.stroke(); ctx.globalAlpha = 1; } });
      if (key === "mender1") effects.push({ tick: e.tick, ticks: 5, draw(p, units) { const t = units.get(e.target); if (!t) return; ctx.globalAlpha = 1 - p; for (let i = 0; i < 4; i++) text("+", mx(t.x) + (i - 1.5) * 13, my(t.y) - 10 - 40 * p - (i % 2) * 12, 30, "#8ff08a", { align: "center", weight: 800, stroke: "#141310" }); ctx.globalAlpha = 1; } });
      if (key === "mender2") ring(e.tick, e.pos, 2.4, "#8fe07a", 4, true);
    } else if (e.type === "bomb_exploded") {
      ring(e.tick, e.pos, 4.5, "#ffb04a", 4, true);
      ring(e.tick, e.pos, 2.5, "#fff0c0", 2, true);
    } else if (e.type === "hero_killed") {
      ring(e.tick, e.pos, 5, "#ff5d5d", 5, true);
      effects.push({ tick: e.tick, ticks: 14, draw(p) { ctx.globalAlpha = 1 - p * p; text(`${heroName(e.hero)} down`, mx(e.pos.x), my(e.pos.y) - 20 - 30 * ease(p), 26, "#ff8f8f", { align: "center", weight: 800, stroke: "#141310" }); text("✕", mx(e.pos.x), my(e.pos.y) + 12, 34, "#ff5d5d", { align: "center", weight: 800, stroke: "#141310" }); ctx.globalAlpha = 1; } });
    } else if (e.type === "tower_destroyed") {
      const pos = RULES.towers[e.lane][e.team];
      ring(e.tick, pos, 9, "#ffb04a", 8, true); ring(e.tick + 1, pos, 6, "#fff0c0", 6, true); ring(e.tick + 3, pos, 11, "#ff7a4a", 8);
    } else if (e.type === "level_up") float(e.tick, e.hero, `Level ${e.level}`, GOLD);
    else if (e.type === "bought") float(e.tick, e.hero, `+ ${ITEM_NAME[e.item]}`, GOLD);
    else if (e.type === "lantern_captured") ring(e.tick, RULES.lantern.pos, 12, TEAM[e.team], 10, true);
    else if (e.type === "match_over" && e.reason === "core") { const pos = RULES.cores[1 - e.winner]; for (let i = 0; i < 5; i++) ring(e.tick + i * 2, pos, 8 + i * 3, i % 2 ? "#fff0c0" : "#ffb04a", 10, true); }
  }

  function drawLantern(frame, time) {
    const [p0, p1, dormant] = frame.l, x = mx(RULES.lantern.pos.x), y = my(RULES.lantern.pos.y), r = RULES.lantern.radius * MAP.s;
    ctx.strokeStyle = dormant ? "#6b665a55" : "#f6dfa0aa"; ctx.lineWidth = 3; ctx.setLineDash([10, 8]);
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    if (!dormant) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 3);
      const g = ctx.createRadialGradient(x, y, 2, x, y, r * (1.3 + 0.2 * pulse));
      g.addColorStop(0, "#ffe9a8cc"); g.addColorStop(0.35, "#f6c95a55"); g.addColorStop(1, "#f6c95a00");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r * 1.5, 0, 7); ctx.fill();
    }
    ctx.fillStyle = dormant ? "#3a372f" : "#ffe9a8"; ctx.strokeStyle = "#141310"; ctx.lineWidth = 3;
    rounded(x - 11, y - 16, 22, 30, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#141310"; ctx.fillRect(x - 8, y - 22, 16, 5);
    for (const [team, p] of [[0, p0], [1, p1]]) {
      if (p <= 0) continue;
      ctx.strokeStyle = TEAM[team]; ctx.lineWidth = 9; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(x, y, r + 8, -Math.PI / 2, -Math.PI / 2 + (2 * Math.PI * p) / RULES.lantern.captureTicks); ctx.stroke();
    }
    text(dormant ? `Lantern dark · ${Math.ceil(dormant / TPS)}s` : "Lantern", x, y + r + 26, 18, dormant ? MUTED : "#f6dfa0", { align: "center", weight: 700, stroke: "#141310" });
  }

  function drawShots(frame, f, units) {
    for (const [from, to] of frame.s) {
      const a = units.get(from), b = units.get(to);
      if (!a || !b) continue;
      const kind = kindOfId(from), team = teamOfId(from);
      const cls = kind === "hero" ? seats[seatOf[from]].cls : null;
      const ranged = kind === "tower" || kind === "core" || cls === "slinger" || cls === "mender";
      ctx.globalAlpha = 1 - f * 0.6;
      if (ranged) {
        const px = lerp(mx(a.x), mx(b.x), f), py = lerp(my(a.y), my(b.y), f), back = Math.max(0, f - 0.35);
        ctx.strokeStyle = TEAM_LIGHT[team]; ctx.lineWidth = kind === "hero" ? 5 : 6; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(lerp(mx(a.x), mx(b.x), back), lerp(my(a.y), my(b.y), back)); ctx.lineTo(px, py); ctx.stroke();
      } else {
        const ang = Math.atan2(b.y - a.y, b.x - a.x), reachPx = (kind === "minion" ? 9 : 16);
        ctx.strokeStyle = kind === "minion" ? TEAM_LIGHT[team] + "cc" : "#ffffff"; ctx.lineWidth = kind === "minion" ? 2.5 : 4.5; ctx.lineCap = "round";
        ctx.beginPath(); ctx.arc(mx(b.x) - Math.cos(ang) * 6, my(b.y) - Math.sin(ang) * 6, reachPx, ang - 1.1 + f * 2.2 - 0.8, ang - 1.1 + f * 2.2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ---- HUD ----
  function heroCard(seat, x, y, w, h, frame, units, tick) {
    const s = seats[seat], team = s.team, st = frame.h[seat], u = units.get(s.hero);
    const [level, gold, respawn, cd1, cd2, kills, deaths, assists, items] = st;
    rounded(x, y, w, h, 16); ctx.fillStyle = PANEL; ctx.fill(); ctx.strokeStyle = PANEL_EDGE; ctx.lineWidth = 2; ctx.stroke();
    ctx.save(); rounded(x, y, w, h, 16); ctx.clip(); ctx.fillStyle = TEAM[team]; ctx.fillRect(x, y, w, 8); ctx.restore();
    const down = u && (u.flags & 16);
    // Portrait
    const px = x + 46, py = y + 58;
    ctx.globalAlpha = down ? 0.35 : 1;
    ctx.fillStyle = TEAM[team]; ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(px, py, 28, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = TEAM_LIGHT[team]; ctx.beginPath(); ctx.arc(px, py, 21, 0, 7); ctx.fill();
    glyph(s.cls, px, py, 23);
    ctx.globalAlpha = 1;
    text(s.name, x + 86, y + 54, 32, INK, { weight: 800 });
    text(`${CLASS_TITLE[s.cls]} · level ${level}`, x + 86, y + 80, 18, TEAM_LIGHT[team], { weight: 600 });
    // Health
    const hp = u ? u.hp : 0, maxHp = u ? u.maxHp : 1;
    bar(x + 18, y + 104, w - 36, 16, down ? 0 : hp / maxHp, hp / maxHp < 0.3 ? "#e5484d" : "#7ddc6f", "#00000066");
    text(down ? `Back in ${Math.ceil(respawn / TPS)}s` : `${Math.round(hp)} / ${maxHp}`, x + w / 2, y + 117, 13, down ? "#ff8f8f" : INK, { align: "center", weight: 800, stroke: "#141310", strokeWidth: 3 });
    // Abilities
    const aw = (w - 46) / 2;
    [cd1, cd2].forEach((cd, i) => {
      const ax = x + 18 + i * (aw + 10), ay = y + 132, total = COOLDOWN[s.cls][i] * TPS;
      rounded(ax, ay, aw, 30, 8); ctx.fillStyle = "#2b2822"; ctx.fill();
      ctx.save(); rounded(ax, ay, aw, 30, 8); ctx.clip(); ctx.fillStyle = cd > 0 ? "#4a453a" : TEAM_DARK[team]; ctx.fillRect(ax, ay, aw * (1 - Math.min(1, cd / total)), 30); ctx.restore();
      text(ABILITIES[s.cls][i], ax + aw / 2, ay + 21, 16, cd > 0 ? MUTED : INK, { align: "center", weight: 700 });
    });
    // Stats
    ctx.fillStyle = GOLD; ctx.beginPath(); ctx.arc(x + 28, y + 190, 9, 0, 7); ctx.fill();
    text(String(gold), x + 44, y + 197, 20, GOLD, { weight: 700 });
    text(`${kills} / ${deaths} / ${assists}`, x + w - 18, y + 197, 20, INK, { align: "right", weight: 700 });
    text("takedowns / falls / assists", x + w - 18, y + 215, 11, MUTED, { align: "right" });
    // Items
    let ix = x + 18, iy = y + 228;
    const owned = new Map();
    for (const item of items ? items.split(",") : []) owned.set(item, (owned.get(item) ?? 0) + 1);
    for (const [item, count] of owned) {
      const label = count > 1 ? `${ITEM_NAME[item]} ×${count}` : ITEM_NAME[item]; ctx.font = `600 13px ${FONT}`;
      const tw = ctx.measureText(label).width + 16;
      if (ix + tw > x + w - 14) { ix = x + 18; iy += 26; }
      rounded(ix, iy, tw, 21, 10); ctx.fillStyle = "#3a3529"; ctx.fill();
      text(label, ix + 8, iy + 15, 13, GOLD, { weight: 600 });
      ix += tw + 6;
    }
    // What the hero is doing right now
    if (tick > 0) {
      const now = intent(seat, tick, units);
      rounded(x + 14, y + 284, w - 28, 30, 8); ctx.fillStyle = "#26231d"; ctx.fill();
      text("NOW", x + 24, y + 304, 12, MUTED, { weight: 800 });
      let size = 16;
      for (ctx.font = `700 ${size}px ${FONT}`; size > 12 && ctx.measureText(now.text).width > w - 84; ctx.font = `700 ${size}px ${FONT}`) size -= 0.5;
      text(now.text, x + 62, y + 305, size, down ? MUTED : TEAM_LIGHT[team], { weight: 700 });
    }
    // Speech
    if (CUT) {
      // The final cut shows only what is spoken: this hero's current or latest voiced line.
      const mine = CUT.lines.filter((l) => l.who === s.hero && l.v0 <= videoT);
      const cur = mine[mine.length - 1];
      if (cur) {
        const speaking = videoT < cur.v1 + 0.25;
        if (speaking) { rounded(x + 3, y + 3, w - 6, h - 6, 14); ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.stroke(); }
        let cy = y + 342;
        if (cur.kind === "note") { text(`to ${seats[seat ^ 1].name}, privately`, x + 20, cy - 4, 14, TEAM_LIGHT[team], { weight: 700 }); cy += 22; }
        ctx.globalAlpha = speaking ? 1 : 0.45;
        for (const l of wrap(`“${cur.text}”`, w - 40, 18, 600).slice(0, 6)) { text(l, x + 20, cy, 18, INK, { weight: 600 }); cy += 23; }
        ctx.globalAlpha = 1;
      }
      return;
    }
    const said = says[seat].filter((o) => o.tick <= tick);
    const lastSay = [...said].reverse().find((o) => o.say), lastNote = [...said].reverse().find((o) => o.note);
    let ty = y + 342;
    const pick = tick <= 0 && s.pickSay ? s.pickSay : null;
    const line = pick ?? lastSay?.say;
    if (line) {
      const fresh = lastSay && !pick ? Math.min(1, (tick - lastSay.tick) / 3) : 1;
      const lines = wrap(`“${line}”`, w - 40, 19, 600).slice(0, 5);
      ctx.globalAlpha = 0.45 + 0.55 * fresh;
      for (const l of lines) { text(l, x + 20, ty, 19, INK, { weight: 600 }); ty += 25; }
      ctx.globalAlpha = 1;
    }
    if (lastNote && tick - lastNote.tick < 60 && ty < y + h - 40) {
      ty += 6;
      const lines = wrap(`to ${seats[seat ^ 1].name}: ${lastNote.note}`, w - 40, 15, 500).slice(0, Math.max(1, Math.floor((y + h - 14 - ty) / 20)));
      for (const l of lines) { text(l, x + 20, ty, 15, TEAM_LIGHT[team], { weight: 500 }); ty += 20; }
    }
  }

  function topBar(frame, units, tick) {
    rounded(10, 10, W - 20, 82, 16); ctx.fillStyle = PANEL; ctx.fill(); ctx.strokeStyle = PANEL_EDGE; ctx.lineWidth = 2; ctx.stroke();
    text(clock(Math.max(0, tick)), W / 2, 62, 46, INK, { align: "center", weight: 800 });
    text(`GIANTWAKE · ${clock(RULES.maxTicks)} limit`, W / 2, 82, 12, MUTED, { align: "center", weight: 600 });
    for (const team of [0, 1]) {
      const dir = team === 0 ? 1 : -1, edge = team === 0 ? 34 : W - 34, align = team === 0 ? "left" : "right";
      const kills = seats.map((s, i) => (s.team === team ? frame.h[i][5] : 0)).reduce((a, b) => a + b, 0);
      text(REPLAY.teams[team].toUpperCase(), edge, 64, 40, TEAM[team], { align, weight: 800 });
      ctx.font = `800 40px ${FONT}`;
      const nameW = ctx.measureText(REPLAY.teams[team].toUpperCase()).width;
      text(seats.filter((s) => s.team === team).map((s) => s.name).join(" & "), edge + dir * (nameW + 18), 62, 20, MUTED, { align, weight: 600 });
      text(String(kills), W / 2 - dir * 150, 66, 46, TEAM[team], { align: "center", weight: 800 });
      text("takedowns", W / 2 - dir * 150, 84, 11, MUTED, { align: "center" });
      // Towers and Core
      const bx = W / 2 - dir * 330;
      ["top", "bot"].forEach((lane, i) => {
        const t = units.get(`tower${team}${lane}`), up = t && !(t.flags & 16), tx = bx - dir * (i * 34), ty = 40;
        ctx.fillStyle = up ? TEAM[team] : "#3a372f"; ctx.beginPath(); ctx.moveTo(tx, ty - 13); ctx.lineTo(tx + 13, ty); ctx.lineTo(tx, ty + 13); ctx.lineTo(tx - 13, ty); ctx.closePath(); ctx.fill();
      });
      const core = units.get(`core${team}`);
      const cx = bx - dir * 17;
      bar(cx - 60, 62, 120, 10, core ? core.hp / core.maxHp : 0, TEAM[team], "#00000066");
      text("towers · Core", cx, 86, 11, MUTED, { align: "center" });
    }
  }

  function feedPanel(tick) {
    const x = MAP.x, y = 854, w = RULES.width * MAP.s, h = 216;
    rounded(x, y, w, h, 16); ctx.fillStyle = PANEL; ctx.fill(); ctx.strokeStyle = PANEL_EDGE; ctx.lineWidth = 2; ctx.stroke();
    if (CUT) {
      const line = lineAt(videoT);
      if (line) {
        const seat = seatOf[line.who], color = seat === undefined ? "#f6dfa0" : TEAM[seats[seat].team];
        const name = seat === undefined ? "NARRATOR" : seats[seat].name.toUpperCase() + (line.kind === "note" ? `  →  ${seats[seat ^ 1].name.toUpperCase()}, PRIVATELY` : "");
        ctx.font = `800 17px ${FONT}`;
        const cw = ctx.measureText(name).width + 28;
        rounded(x + 28, y + 22, cw, 30, 15); ctx.fillStyle = color; ctx.fill();
        text(name, x + 42, y + 43, 17, "#141310", { weight: 800 });
        if (seat !== undefined && tick > 0 && videoT >= CUT.gameStartV && videoT <= CUT.gameEndV) text(intent(seat, tick, lastUnits).text, x + 28 + cw + 14, y + 44, 19, TEAM_LIGHT[seats[seat].team], { weight: 700 });
        let top = y + 92;
        if (line.context) { text(wrap(line.context, w - 60, 19, 600)[0], x + 30, y + 80, 19, "#d9c88f", { weight: 600 }); top = y + 118; }
        const lines = wrap(line.text, w - 60, 31, 700).slice(0, 4);
        const size = lines.length > 3 ? (line.context ? 23 : 26) : line.context && lines.length > 2 ? 27 : 31;
        wrap(line.text, w - 60, size, 700).slice(0, 4).forEach((l, i) => text(l, x + 30, top + i * (size + 7), size, INK, { weight: 700 }));
        return;
      }
    }
    const recent = feed.filter((f) => f.tick <= tick).slice(-5);
    if (recent.length === 0) { text("Destroy the enemy Core. It is shielded until one of its towers falls.", x + w / 2, y + 118, 22, MUTED, { align: "center", weight: 600 }); return; }
    recent.forEach((f, i) => {
      const age = (tick - f.tick) / TPS, newest = i === recent.length - 1;
      const ly = y + h - 26 - (recent.length - 1 - i) * 38;
      ctx.globalAlpha = newest ? 1 : Math.max(0.35, 0.85 - (recent.length - 1 - i) * 0.15);
      text(clock(f.tick), x + 28, ly, 18, MUTED, { weight: 600 });
      ctx.fillStyle = f.team === null ? "#f6dfa0" : TEAM[f.team]; ctx.beginPath(); ctx.arc(x + 92, ly - 7, 7, 0, 7); ctx.fill();
      text(f.text, x + 112, ly, newest ? 26 : 22, newest && age < 3 ? INK : "#d3cfc3", { weight: newest ? 800 : 600 });
      ctx.globalAlpha = 1;
    });
  }

  function banner(tick) {
    // In a cut the banner lasts 3.2 seconds of video, however slowly the match is running under it.
    const ageOf = (f) => (CUT ? (videoT - videoAt(f.tick)) / 3.2 : (tick - f.tick) / (3.2 * TPS * SPEED));
    const b = [...feed].reverse().find((f) => f.big && f.tick <= tick && ageOf(f) < 1);
    if (!b) return;
    const age = Math.max(0, ageOf(b)), a = age < 0.1 ? age / 0.1 : age > 0.8 ? (1 - age) / 0.2 : 1;
    const cx = MAP.x + (RULES.width * MAP.s) / 2, cy = MAP.y + 250;
    ctx.globalAlpha = Math.max(0, a);
    ctx.font = `800 44px ${FONT}`;
    const w = ctx.measureText(b.text).width + 80;
    rounded(cx - w / 2, cy - 46, w, 72, 36); ctx.fillStyle = "#141310e6"; ctx.fill(); ctx.strokeStyle = b.team === null ? "#f6dfa0" : TEAM[b.team]; ctx.lineWidth = 4; ctx.stroke();
    text(b.text, cx, cy + 5, 44, INK, { align: "center", weight: 800 });
    ctx.globalAlpha = 1;
  }

  function intro(t) {
    const a = t < INTRO - 1 ? 1 : Math.max(0, INTRO - t);
    ctx.globalAlpha = a * 0.86; ctx.fillStyle = "#0f0e0c"; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = a;
    text("GIANTWAKE", W / 2, 190, 110, INK, { align: "center", weight: 800 });
    text("Two lanes · four heroes · one Core each", W / 2, 244, 30, MUTED, { align: "center", weight: 600 });
    seats.forEach((s, i) => {
      const appear = Math.min(1, Math.max(0, (t - 0.6 - i * 0.5) / 0.5));
      const cw = 400, x = [90, 510, 1010, 1430][i], y = 330 + (1 - ease(appear)) * 30;
      ctx.globalAlpha = a * appear;
      rounded(x, y, cw, 420, 20); ctx.fillStyle = PANEL; ctx.fill(); ctx.strokeStyle = TEAM[s.team]; ctx.lineWidth = 4; ctx.stroke();
      ctx.fillStyle = TEAM[s.team]; ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x + cw / 2, y + 90, 56, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = TEAM_LIGHT[s.team]; ctx.beginPath(); ctx.arc(x + cw / 2, y + 90, 42, 0, 7); ctx.fill();
      glyph(s.cls, x + cw / 2, y + 90, 46);
      text(s.name, x + cw / 2, y + 196, 46, INK, { align: "center", weight: 800 });
      text(CLASS_TITLE[s.cls], x + cw / 2, y + 232, 26, TEAM_LIGHT[s.team], { align: "center", weight: 700 });
      text(`Team ${REPLAY.teams[s.team]}`, x + cw / 2, y + 260, 16, MUTED, { align: "center", weight: 600 });
      if (s.pickSay) wrap(`“${s.pickSay}”`, cw - 48, 20, 600).slice(0, 5).forEach((l, k) => text(l, x + cw / 2, y + 304 + k * 27, 20, INK, { align: "center", weight: 600 }));
    });
    ctx.globalAlpha = 1;
  }

  function outro(t, frame) {
    const a = Math.min(1, t / 1.2);
    if (t < 1.5) return;
    const p = Math.min(1, (t - 1.5) / 0.8);
    ctx.globalAlpha = p * 0.8; ctx.fillStyle = "#0f0e0c"; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = p;
    const r = REPLAY.result, win = r.winner;
    text(win === null ? "DRAW" : `${REPLAY.teams[win].toUpperCase()} WINS`, W / 2, 300, 120, win === null ? INK : TEAM[win], { align: "center", weight: 800 });
    text(r.reason === "core" ? `Core destroyed at ${clock(r.ticks)}` : r.reason === "draw" ? "Level on towers, Core health and takedowns" : `Time limit reached · decided on ${r.reason === "towers" ? "towers standing" : r.reason === "core_health" ? "Core health" : "takedowns"}`, W / 2, 360, 30, MUTED, { align: "center", weight: 600 });
    seats.forEach((s, i) => {
      const st = frame.h[i], y = 470 + i * 96 + (i >= 2 ? 30 : 0), x = W / 2 - 520;
      rounded(x, y, 1040, 80, 16); ctx.fillStyle = PANEL; ctx.fill(); ctx.strokeStyle = TEAM[s.team]; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = TEAM[s.team]; ctx.beginPath(); ctx.arc(x + 48, y + 40, 26, 0, 7); ctx.fill(); ctx.fillStyle = TEAM_LIGHT[s.team]; ctx.beginPath(); ctx.arc(x + 48, y + 40, 20, 0, 7); ctx.fill(); glyph(s.cls, x + 48, y + 40, 21);
      text(s.name, x + 92, y + 50, 34, INK, { weight: 800 });
      text(`${CLASS_TITLE[s.cls]} · level ${st[0]}`, x + 250, y + 50, 24, TEAM_LIGHT[s.team], { weight: 600 });
      text(`${plural(st[5], "takedown")} · ${plural(st[6], "fall")} · ${plural(st[7], "assist")}`, x + 1016, y + 50, 24, INK, { align: "right", weight: 700 });
    });
    ctx.globalAlpha = 1;
    void a;
  }

  // ---- One video frame ----
  // ---- Final cut: cards before and after the match, and what a line points at ----
  function callout(x, y, r, labelText, time, color = "#f6dfa0") {
    const pulse = 0.5 + 0.5 * Math.sin(time * 4);
    ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(mx(x), my(y), r * MAP.s + 6 + 8 * pulse, 0, 7); ctx.stroke();
    ctx.font = `800 24px ${FONT}`;
    const w = ctx.measureText(labelText).width + 28, ly = my(y) - r * MAP.s - 52;
    const lx = Math.min(MAP.x + RULES.width * MAP.s - w - 8, Math.max(MAP.x + 8, mx(x) - w / 2));
    rounded(lx, ly, w, 36, 18); ctx.fillStyle = "#141310ee"; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
    text(labelText, lx + w / 2, ly + 26, 24, INK, { align: "center", weight: 800 });
  }
  function focusOn(line, time, units) {
    for (const id of line.focus ?? []) {
      if (id === "lantern") { callout(RULES.lantern.pos.x, RULES.lantern.pos.y, RULES.lantern.radius, "The Lantern", time); continue; }
      const giants = /^giants([01])$/.exec(id);
      const targets = giants ? [...units.values()].filter((u) => u.id[0] === "g" && teamOfId(u.id) === Number(giants[1]) && !(u.flags & 16)) : [units.get(id)].filter(Boolean);
      for (const u of targets) {
        const kind = kindOfId(u.id);
        if ((u.flags & 16) && kind === "hero") continue;
        const name = kind === "hero" ? `${heroName(u.id)}, ${Math.max(0, Math.round(u.hp))} health` : kind === "giant" ? `${REPLAY.teams[teamOfId(u.id)]}'s Giant` : `${label(u.id)}${u.flags & 16 ? " (fallen)" : `, ${Math.max(0, Math.round(u.hp))} health`}`;
        callout(u.x, u.y, kind === "core" ? 4 : kind === "tower" ? 2.6 : 2.4, name, time, TEAM[teamOfId(u.id)]);
      }
    }
  }
  function highlights(line, time) {
    for (const h of line.highlight ?? []) {
      if (h === "cores") for (const team of [0, 1]) callout(RULES.cores[team].x, RULES.cores[team].y, 4, `${REPLAY.teams[team]}'s Core`, time, TEAM[team]);
      if (h === "towers") for (const lane of ["top", "bot"]) for (const team of [0, 1]) callout(RULES.towers[lane][team].x, RULES.towers[lane][team].y, 2.6, "Tower", time, TEAM[team]);
      if (h === "lantern") callout(RULES.lantern.pos.x, RULES.lantern.pos.y, RULES.lantern.radius, "The Lantern", time);
      if (h === "lanes") { text("TOP LANE", mx(50), my(10) + 9, 26, "#f6dfa0", { align: "center", weight: 800, stroke: "#141310", strokeWidth: 6 }); text("BOTTOM LANE", mx(50), my(50) + 9, 26, "#f6dfa0", { align: "center", weight: 800, stroke: "#141310", strokeWidth: 6 }); }
    }
  }
  function cutCards(t, frame) {
    if (t < CUT.gameStartV) {
      const card = [...CUT.lines].reverse().find((l) => l.card && l.v0 <= t) ?? CUT.lines[0];
      const fade = Math.min(1, (CUT.gameStartV - t) / 0.6);
      if (card.card === "opening") {
        ctx.globalAlpha = fade; ctx.fillStyle = "#0f0e0c"; ctx.globalAlpha = 0.9 * fade; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = fade;
        text("GIANTWAKE", W / 2, 470, 150, INK, { align: "center", weight: 800 });
        ctx.fillStyle = TEAM[0]; ctx.fillRect(W / 2 - 330, 510, 320, 8); ctx.fillStyle = TEAM[1]; ctx.fillRect(W / 2 + 10, 510, 320, 8);
        text(`${REPLAY.teams[0]}  vs  ${REPLAY.teams[1]}`, W / 2, 590, 44, MUTED, { align: "center", weight: 700 });
        text("Two lanes · four heroes · one Core each", W / 2, 650, 28, MUTED, { align: "center", weight: 600 });
        ctx.globalAlpha = 1;
      } else if (card.card === "draft") {
        ctx.globalAlpha = 0.86 * fade; ctx.fillStyle = "#0f0e0c"; ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = fade; text("THE DRAFT", W / 2, 200, 84, INK, { align: "center", weight: 800 });
        text("Each agent picks a hero without seeing the others", W / 2, 252, 28, MUTED, { align: "center", weight: 600 });
        seats.forEach((s, i) => {
          const pick = CUT.lines.find((l) => l.card === "draft" && l.who === s.hero);
          const shown = pick && pick.v0 <= t, active = pick && t >= pick.v0 && t < pick.v1 + 0.25;
          const cw = 400, x = [90, 510, 1010, 1430][i], y = 330;
          ctx.globalAlpha = fade * (shown ? 1 : 0.35);
          rounded(x, y, cw, 440, 20); ctx.fillStyle = PANEL; ctx.fill(); ctx.strokeStyle = active ? INK : TEAM[s.team]; ctx.lineWidth = active ? 7 : 4; ctx.stroke();
          ctx.fillStyle = TEAM[s.team]; ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x + cw / 2, y + 90, 56, 0, 7); ctx.fill(); ctx.stroke();
          ctx.fillStyle = TEAM_LIGHT[s.team]; ctx.beginPath(); ctx.arc(x + cw / 2, y + 90, 42, 0, 7); ctx.fill();
          if (shown) glyph(s.cls, x + cw / 2, y + 90, 46); else text("?", x + cw / 2, y + 112, 60, "#1b1915", { align: "center", weight: 800 });
          text(s.name, x + cw / 2, y + 196, 46, INK, { align: "center", weight: 800 });
          text(shown ? CLASS_TITLE[s.cls] : "choosing…", x + cw / 2, y + 232, 26, TEAM_LIGHT[s.team], { align: "center", weight: 700 });
          text(`Team ${REPLAY.teams[s.team]}`, x + cw / 2, y + 260, 16, MUTED, { align: "center", weight: 600 });
          if (shown) wrap(`“${pick.text}”`, cw - 48, 20, 600).slice(0, 6).forEach((l, k) => text(l, x + cw / 2, y + 304 + k * 27, 20, INK, { align: "center", weight: 600 }));
        });
        ctx.globalAlpha = 1;
      }
    } else if (t > CUT.gameEndV) outro(t - CUT.gameEndV, frame);
  }

  let videoT = 0, lastUnits = new Map();
  function renderAt(t) {
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    videoT = t;
    const tick = tickAt(t);
    const { a: frame, f, units } = sample(tick);
    lastUnits = units;
    const time = t;
    ctx.fillStyle = "#12110e"; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(ground, 0, 0, W, H);
    ctx.save();
    rounded(MAP.x, MAP.y, RULES.width * MAP.s, RULES.height * MAP.s, 22); ctx.clip();
    drawLantern(frame, time);
    const all = [...units.values()];
    for (const u of all) if (kindOfId(u.id) === "tower" || kindOfId(u.id) === "core") drawStructure(u, kindOfId(u.id) === "core" && ["top", "bot"].every((l) => !((units.get(`tower${teamOfId(u.id)}${l}`)?.flags ?? 0) & 16)), time);
    for (const [bx, by, fuse] of frame.b) {
      ctx.strokeStyle = "#ffb04a88"; ctx.lineWidth = 2; ctx.setLineDash([5, 6]); ctx.beginPath(); ctx.arc(mx(bx), my(by), 4.5 * MAP.s, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#141310"; ctx.strokeStyle = "#ffb04a"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(mx(bx), my(by), 9 + 3 * Math.sin(time * 18), 0, 7); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = "#ffe37a"; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(mx(bx), my(by), 16, -Math.PI / 2, -Math.PI / 2 + (2 * Math.PI * (fuse - f)) / 6); ctx.stroke();
    }
    for (const u of all) { const k = kindOfId(u.id); if ((k === "minion" || k === "giant") && !(u.flags & 16)) drawCreep(u, time); }
    for (const u of all) if (kindOfId(u.id) === "hero") drawHero(u, time);
    drawShots(frame, f, units);
    for (const fx of effects) { const age = tick - fx.tick; if (age >= 0 && age < fx.ticks) fx.draw(age / fx.ticks, units); }
    const spoken = lineAt(t), inMatch = !CUT || (t >= CUT.gameStartV && t <= CUT.gameEndV);
    const speakerSeat = spoken && inMatch ? seatOf[spoken.who] : undefined;
    if (speakerSeat !== undefined) {
      const who = units.get(spoken.who), now = intent(speakerSeat, tick, units);
      if (who && !(who.flags & 16)) {
        // Where the speaker is headed: a dashed arrow to the target of its order.
        if (now.pos && Math.hypot(now.pos.x - who.x, now.pos.y - who.y) > 5) {
          const ax = mx(who.x), ay = my(who.y), bx = mx(now.pos.x), by = my(now.pos.y), ang = Math.atan2(by - ay, bx - ax), gap = 1.75 * MAP.s + 16;
          const ex = bx - Math.cos(ang) * 22, ey = by - Math.sin(ang) * 22;
          ctx.strokeStyle = TEAM_LIGHT[seats[speakerSeat].team]; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.globalAlpha = 0.85;
          ctx.setLineDash([12, 10]); ctx.lineDashOffset = -time * 40;
          ctx.beginPath(); ctx.moveTo(ax + Math.cos(ang) * gap, ay + Math.sin(ang) * gap); ctx.lineTo(ex, ey); ctx.stroke(); ctx.setLineDash([]);
          ctx.beginPath(); ctx.moveTo(ex + Math.cos(ang) * 16, ey + Math.sin(ang) * 16); ctx.lineTo(ex + Math.cos(ang + 2.5) * 14, ey + Math.sin(ang + 2.5) * 14); ctx.lineTo(ex + Math.cos(ang - 2.5) * 14, ey + Math.sin(ang - 2.5) * 14); ctx.closePath(); ctx.fill();
          ctx.globalAlpha = 1;
        }
        const pulse = 0.5 + 0.5 * Math.sin(time * 6);
        ctx.strokeStyle = INK; ctx.lineWidth = 5; ctx.setLineDash([10, 7]); ctx.lineDashOffset = -time * 30;
        ctx.beginPath(); ctx.arc(mx(who.x), my(who.y), 1.75 * MAP.s + 12 + 3 * pulse, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    if (spoken) highlights(spoken, time);
    const spots = inMatch ? heroTags(frame, units, speakerSeat !== undefined ? spoken.who : null) : {};
    if (spoken && inMatch) focusOn(spoken, time, units);
    if (inMatch) legend();
    ctx.restore();
    banner(tick);
    topBar(frame, units, tick);
    const cw = 322, ch = 478;
    heroCard(0, 10, 104, cw, ch, frame, units, tick); heroCard(1, 10, 104 + ch + 10, cw, ch, frame, units, tick);
    heroCard(2, W - cw - 10, 104, cw, ch, frame, units, tick); heroCard(3, W - cw - 10, 104 + ch + 10, cw, ch, frame, units, tick);
    feedPanel(tick);
    // A thin line from the speaker's card to where that hero is on the map.
    if (speakerSeat !== undefined && spots[spoken.who]) {
      const spot = spots[spoken.who], left = speakerSeat < 2, cx = left ? 10 + cw : W - cw - 10, cy = 104 + (speakerSeat % 2) * (ch + 10) + 58;
      ctx.strokeStyle = INK; ctx.globalAlpha = 0.6; ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(spot.x + (left ? -1 : 1) * (spot.down ? 0 : 1.75 * MAP.s + 16), spot.y); ctx.stroke();
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(cx, cy, 6, 0, 7); ctx.fill(); ctx.globalAlpha = 1;
    }
    if (CUT) cutCards(t, frame);
    else {
      if (t < INTRO) intro(t);
      if (t > INTRO + gameSeconds) outro(t - INTRO - gameSeconds, frame);
    }
  }

  window.sg = { duration, renderAt, capture(t, quality = 0.92) { renderAt(t); return canvas.toDataURL("image/jpeg", quality); } };

  // ---- Interactive playback ----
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
