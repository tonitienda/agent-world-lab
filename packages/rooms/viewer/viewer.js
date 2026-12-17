// The Shifting House replay viewer: two houses side by side, step by step. Plain canvas, no
// dependencies; the page embeds the replay as window.REPLAY. The recorder drives it frame by frame
// through window.sg.capture(seconds). Every frame is a pure function of the time.
(() => {
  const REPLAY = window.REPLAY, R = REPLAY.rules, ROOMS = REPLAY.rooms;
  const params = new URLSearchParams(location.search);
  const PACE = Number(params.get("pace") ?? window.SG_PACE ?? 1);
  const W = 1920, H = 1080;
  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");
  const SCALE = Number(window.SG_SCALE ?? 1);
  canvas.width = W * SCALE; canvas.height = H * SCALE;
  const FONT = "'Inter', 'Helvetica Neue', 'DejaVu Sans', Arial, sans-serif";
  const SERIF = "Georgia, 'DejaVu Serif', 'Times New Roman', serif";
  const TEAM = ["#d97757", "#10a37f"], TEAM_LIGHT = ["#f6c9b6", "#a6ecd6"];
  const INK = "#f3ead8", MUTED = "#a3978a", NIGHT = "#141019", WALL = "#e8d9b8", GOLD = "#e7b75f";
  const CELL = 100, BOARD_W = CELL * R.cols, BOARD_H = CELL * R.rows;
  const BOARDS = [{ x: 110, y: 205 }, { x: W - 110 - BOARD_W, y: 205 }];
  const seats = REPLAY.seats;
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
  const DIRS = ["N", "E", "S", "W"], BIT = { N: 1, E: 2, S: 4, W: 8 }, STEP = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
  const title = (id) => (id === "entrance" ? "Entrance Hall" : id === "vault" ? "Vault" : ROOMS[id].title);

  // ---- Timeline: steps of both players line up by their own count ----
  const bySeat = [0, 1].map((s) => REPLAY.steps.filter((x) => x.seat === s));
  function stepDur(st) {
    if (!st) return 0;
    let d = { open_door: 1.7, choose_room: 1.6, walk: 0.5 * Math.max(1, st.events.filter((e) => e.type === "moved").length) + 0.3, trade: 1.4, try_code: 2.6, end_night: 1 }[st.tool] ?? 1;
    d += st.events.filter((e) => e.type === "clue").length * 3.2;
    if (st.events.some((e) => e.type === "gained")) d += 0.5;
    if (st.events.some((e) => e.type === "night_started")) d += 2.6;
    if (st.events.some((e) => e.type === "vault_opened")) d += 3;
    return d / PACE;
  }
  const slots = [];
  const K = Math.max(bySeat[0].length, bySeat[1].length);
  const INTRO = 6, OUTRO = 8;
  let tt = INTRO;
  for (let k = 0; k < K; k++) { const d = Math.max(stepDur(bySeat[0][k]), stepDur(bySeat[1][k])); slots.push({ t0: tt, d }); tt += d; }
  const duration = tt + OUTRO;

  // ---- Small helpers ----
  function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function text(s, x, y, size, color, weight = 600, align = "left", font = FONT) { ctx.font = `${weight} ${size}px ${font}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(s, x, y); }
  function wrap(s, maxWidth, size, weight = 500, font = FONT) {
    ctx.font = `${weight} ${size}px ${font}`;
    const words = String(s).split(/\s+/), lines = [];
    let line = "";
    for (const w of words) { const next = line ? `${line} ${w}` : w; if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = w; } else line = next; }
    if (line) lines.push(line);
    return lines;
  }
  const kind = (id) => {
    if (id === "entrance") return "entrance";
    if (id === "vault") return "vault";
    const r = ROOMS[id], g = r.gain ?? {};
    if (g.clues) return "clue";
    if ((g.oil ?? 0) < 0) return "trap";
    if (g.oil) return "oil";
    if (g.keys || g.coins) return "treasure";
    if (r.trade || r.peek) return "special";
    return "plain";
  };
  const FLOOR = { entrance: ["#5b4632", "#3e2f22"], vault: ["#2a2230", "#1b1620"], clue: ["#4f3d6b", "#33284a"], trap: ["#5e2b2b", "#3c1b1b"], oil: ["#6b4a22", "#47301a"], treasure: ["#555027", "#38351a"], special: ["#2f5048", "#1f3631"], plain: ["#45403b", "#2f2b28"] };

  // ---- Symbols ----
  function symbol(name, x, y, s, color) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s / 40, s / 40); ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.lineJoin = "round";
    switch (name) {
      case "Moon": ctx.beginPath(); ctx.arc(0, 0, 16, 0.6, Math.PI * 2 - 0.6, false); ctx.arc(8, -2, 13, Math.PI * 2 - 1.1, 1.1, true); ctx.closePath(); ctx.fill(); break;
      case "Key": ctx.beginPath(); ctx.arc(-9, 0, 8, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(-1, 0); ctx.lineTo(17, 0); ctx.moveTo(11, 0); ctx.lineTo(11, 7); ctx.moveTo(16, 0); ctx.lineTo(16, 6); ctx.stroke(); break;
      case "Crown": ctx.beginPath(); ctx.moveTo(-16, 12); ctx.lineTo(-16, -6); ctx.lineTo(-8, 3); ctx.lineTo(0, -12); ctx.lineTo(8, 3); ctx.lineTo(16, -6); ctx.lineTo(16, 12); ctx.closePath(); ctx.fill(); break;
      case "Fish": ctx.beginPath(); ctx.ellipse(-3, 0, 13, 8, 0, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(18, -9); ctx.lineTo(18, 9); ctx.closePath(); ctx.fill(); ctx.fillStyle = NIGHT; ctx.beginPath(); ctx.arc(-9, -2, 2, 0, 7); ctx.fill(); break;
      case "Bell": ctx.beginPath(); ctx.moveTo(-13, 10); ctx.quadraticCurveTo(-12, -14, 0, -14); ctx.quadraticCurveTo(12, -14, 13, 10); ctx.closePath(); ctx.fill(); ctx.beginPath(); ctx.arc(0, 13, 4, 0, 7); ctx.fill(); break;
      case "Star": ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 7 : 17; i ? ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath(); ctx.fill(); break;
    }
    ctx.restore();
  }
  function icon(kindName, x, y, s) {
    ctx.save(); ctx.translate(x, y);
    switch (kindName) {
      case "oil": ctx.fillStyle = GOLD; ctx.beginPath(); ctx.moveTo(0, -s); ctx.quadraticCurveTo(s * 0.9, s * 0.2, 0, s * 0.8); ctx.quadraticCurveTo(-s * 0.9, s * 0.2, 0, -s); ctx.fill(); break;
      case "clue": ctx.fillStyle = "#d9c9f5"; ctx.fillRect(-s * 0.7, -s * 0.8, s * 1.4, s * 1.6); ctx.fillStyle = "#4f3d6b"; for (let i = 0; i < 3; i++) ctx.fillRect(-s * 0.45, -s * 0.45 + i * s * 0.4, s * 0.9, s * 0.12); break;
      case "trap": ctx.strokeStyle = "#ff8a7a"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-s * 0.6, -s * 0.6); ctx.lineTo(s * 0.6, s * 0.6); ctx.moveTo(s * 0.6, -s * 0.6); ctx.lineTo(-s * 0.6, s * 0.6); ctx.stroke(); break;
      case "treasure": ctx.fillStyle = GOLD; ctx.beginPath(); ctx.arc(0, 0, s * 0.7, 0, 7); ctx.fill(); ctx.fillStyle = "#8a6a2a"; ctx.beginPath(); ctx.arc(0, 0, s * 0.4, 0, 7); ctx.fill(); break;
      case "special": ctx.strokeStyle = "#9fe0c9"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, s * 0.6, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, -s * 0.9); ctx.lineTo(0, s * 0.9); ctx.moveTo(-s * 0.9, 0); ctx.lineTo(s * 0.9, 0); ctx.stroke(); break;
    }
    ctx.restore();
  }

  // ---- Rooms ----
  function drawRoom(id, doors, x, y, size, alpha = 1, fresh = 0) {
    const k = kind(id), [c1, c2] = FLOOR[k], s = size, pad = s * 0.06;
    ctx.save(); ctx.globalAlpha = alpha;
    const g = ctx.createLinearGradient(x, y, x + s, y + s); g.addColorStop(0, c1); g.addColorStop(1, c2);
    ctx.fillStyle = g; ctx.fillRect(x + pad, y + pad, s - 2 * pad, s - 2 * pad);
    // Warm lamplight in the middle of the floor.
    const glow = ctx.createRadialGradient(x + s / 2, y + s / 2, 2, x + s / 2, y + s / 2, s * 0.6);
    glow.addColorStop(0, "rgba(255,210,140,0.16)"); glow.addColorStop(1, "rgba(255,210,140,0)");
    ctx.fillStyle = glow; ctx.fillRect(x + pad, y + pad, s - 2 * pad, s - 2 * pad);
    // Walls with door gaps.
    ctx.strokeStyle = WALL; ctx.lineWidth = Math.max(2, s * 0.045); ctx.lineCap = "square";
    const gap = s * 0.28, x0 = x + pad, y0 = y + pad, x1 = x + s - pad, y1 = y + s - pad, mxp = x + s / 2, myp = y + s / 2;
    const side = (ax, ay, bx, by, open, cx, cy, horiz) => {
      ctx.beginPath();
      if (!open) { ctx.moveTo(ax, ay); ctx.lineTo(bx, by); }
      else if (horiz) { ctx.moveTo(ax, ay); ctx.lineTo(cx - gap / 2, cy); ctx.moveTo(cx + gap / 2, cy); ctx.lineTo(bx, by); }
      else { ctx.moveTo(ax, ay); ctx.lineTo(cx, cy - gap / 2); ctx.moveTo(cx, cy + gap / 2); ctx.lineTo(bx, by); }
      ctx.stroke();
    };
    side(x0, y0, x1, y0, doors & 1, mxp, y0, true);
    side(x1, y0, x1, y1, doors & 2, x1, myp, false);
    side(x0, y1, x1, y1, doors & 4, mxp, y1, true);
    side(x0, y0, x0, y1, doors & 8, x0, myp, false);
    ctx.fillStyle = "rgba(232,217,184,0.55)";
    if (doors & 1) ctx.fillRect(mxp - gap / 2, y0 - 2, gap, 4);
    if (doors & 4) ctx.fillRect(mxp - gap / 2, y1 - 2, gap, 4);
    if (doors & 2) ctx.fillRect(x1 - 2, myp - gap / 2, 4, gap);
    if (doors & 8) ctx.fillRect(x0 - 2, myp - gap / 2, 4, gap);
    if (id === "vault") {
      ctx.strokeStyle = GOLD; ctx.lineWidth = s * 0.04; ctx.beginPath(); ctx.arc(mxp, myp, s * 0.26, 0, 7); ctx.stroke();
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(mxp + Math.cos(a) * s * 0.12, myp + Math.sin(a) * s * 0.12); ctx.lineTo(mxp + Math.cos(a) * s * 0.22, myp + Math.sin(a) * s * 0.22); ctx.stroke(); }
    } else if (s >= 70) {
      const lines = wrap(title(id), s - 16, s * 0.14, 700);
      lines.slice(0, 2).forEach((l, i) => text(l, mxp, y + s * 0.34 + i * s * 0.16, s * 0.14, INK, 700, "center"));
      icon(k, mxp, y + s * 0.72, s * 0.1);
      const cost = id !== "entrance" && ROOMS[id]?.cost;
      if (cost) { ctx.fillStyle = "#1a1418"; roundRect(x + s - pad - s * 0.36, y + pad + 3, s * 0.32, s * 0.17, 4); ctx.fill(); text(`${cost.keys ? `${cost.keys}k` : `${cost.coins}c`}`, x + s - pad - s * 0.2, y + pad + s * 0.15, s * 0.12, GOLD, 800, "center"); }
    }
    if (fresh > 0) { ctx.strokeStyle = `rgba(255,236,190,${fresh})`; ctx.lineWidth = 4; ctx.strokeRect(x + 2, y + 2, s - 4, s - 4); }
    ctx.restore();
  }

  // ---- Board state at a time ----
  /** What seat shows at video time t: the step in progress and how far into it. */
  function stateAt(seat, t) {
    const steps = bySeat[seat];
    let k = -1, tau = 0;
    for (let i = 0; i < slots.length; i++) { if (t >= slots[i].t0) { k = i; tau = t - slots[i].t0; } }
    if (k >= steps.length) { k = steps.length - 1; tau = 1e9; }
    const prev = k <= 0 ? REPLAY.start : steps[k - 1].after;
    const step = k >= 0 ? steps[k] : null;
    if (k > 0 && !step) return { snap: steps[steps.length - 1].after, step: null, tau: 0, prev };
    return { snap: step ? step.after : REPLAY.start, step, tau, prev: k < 0 ? REPLAY.start : prev };
  }

  function boardFrame(seat, bx, by) {
    ctx.fillStyle = "#0e0b12"; roundRect(bx - 14, by - 14, BOARD_W + 28, BOARD_H + 28, 14); ctx.fill();
    ctx.strokeStyle = "rgba(231,183,95,0.25)"; ctx.lineWidth = 2; ctx.stroke();
    for (let y = 0; y < R.rows; y++) for (let x = 0; x < R.cols; x++) {
      ctx.strokeStyle = "rgba(243,234,216,0.07)"; ctx.setLineDash([4, 6]); ctx.lineWidth = 1;
      ctx.strokeRect(bx + x * CELL + 6, by + y * CELL + 6, CELL - 12, CELL - 12); ctx.setLineDash([]);
    }
    for (let x = 0; x < R.cols; x++) text(`c${x + 1}`, bx + x * CELL + CELL / 2, by - 22, 13, MUTED, 700, "center");
    for (let y = 0; y < R.rows; y++) text(`r${y + 1}`, seat === 0 ? bx - 22 : bx + BOARD_W + 22, by + y * CELL + CELL / 2 + 5, 13, MUTED, 700, "center");
  }

  function pawn(seat, px, py, bob) {
    ctx.fillStyle = "rgba(0,0,0,0.4)"; ctx.beginPath(); ctx.ellipse(px + 3, py + 16, 16, 6, 0, 0, 7); ctx.fill();
    const glow = ctx.createRadialGradient(px, py, 2, px, py, 46); glow.addColorStop(0, "rgba(255,214,150,0.35)"); glow.addColorStop(1, "rgba(255,214,150,0)");
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(px, py, 46, 0, 7); ctx.fill();
    ctx.fillStyle = TEAM[seat]; ctx.beginPath(); ctx.arc(px, py - bob, 15, 0, 7); ctx.fill();
    ctx.strokeStyle = "#fff4e0"; ctx.lineWidth = 3; ctx.stroke();
    text(seats[seat].name[0], px, py - bob + 6, 17, "#fff", 800, "center");
  }

  function drawCards(options, cx, cy, appear, chosenIndex, pick) {
    const n = options.length, cw = 150, ch = 196, gapX = 16, total = n * cw + (n - 1) * gapX;
    options.forEach((o, i) => {
      const a = clamp(appear * n - i * 0.6, 0, 1);
      if (a <= 0) return;
      let x = cx - total / 2 + i * (cw + gapX), y = cy - ch / 2 + (1 - ease(a)) * 40;
      let alpha = a;
      if (chosenIndex !== null) {
        if (i === chosenIndex) { y -= 14 * clamp(pick * 3, 0, 1); }
        else alpha *= 1 - clamp(pick * 2, 0, 0.75);
      }
      ctx.save(); ctx.globalAlpha = alpha;
      ctx.fillStyle = "rgba(0,0,0,0.55)"; roundRect(x + 6, y + 8, cw, ch, 10); ctx.fill();
      ctx.fillStyle = "#231c27"; roundRect(x, y, cw, ch, 10); ctx.fill();
      ctx.strokeStyle = chosenIndex === i && pick > 0 ? GOLD : "rgba(243,234,216,0.35)"; ctx.lineWidth = chosenIndex === i && pick > 0 ? 4 : 2; ctx.stroke();
      drawRoom(o.room, o.doors[0], x + 25, y + 12, 100);
      const blurb = wrap(ROOMS[o.room].blurb, cw - 18, 12, 500).slice(0, 4);
      blurb.forEach((l, j) => text(l, x + cw / 2, y + 132 + j * 15, 12, "#d9cdb8", 500, "center"));
      text(String(i + 1), x + 14, y + 22, 15, GOLD, 800, "center");
      ctx.restore();
    });
  }

  function popup(textStr, x, y, age, color) {
    if (age < 0 || age > 1.6) return;
    const a = clamp(1.6 - age, 0, 1);
    ctx.globalAlpha = a; text(textStr, x, y - age * 30, 26, color, 800, "center"); ctx.globalAlpha = 1;
  }

  function drawSeat(seat, t) {
    const { snap, step, tau, prev } = stateAt(seat, t);
    const { x: bx, y: by } = BOARDS[seat];
    boardFrame(seat, bx, by);
    const cellXY = (x, y) => [bx + x * CELL, by + y * CELL];
    const center = (x, y) => [bx + x * CELL + CELL / 2, by + y * CELL + CELL / 2];
    let rooms = snap.rooms, px, py, bob = 0;
    const tool = step?.tool, ev = step?.events ?? [];
    const nightChange = ev.find((e) => e.type === "night_started");
    const transitionStart = nightChange ? stepDur(step) * PACE - 2.6 : Infinity;
    const T = tau * PACE;
    // Rooms before the step, plus any room placed during it, for the part before a night change.
    const placedEv = ev.find((e) => e.type === "room_placed");
    const moves = ev.filter((e) => e.type === "moved");
    const beforeNight = T < transitionStart;
    if (step && (beforeNight || !nightChange)) {
      rooms = prev.rooms.slice();
      if (placedEv && T > 0.9) rooms.push([placedEv.x, placedEv.y, placedEv.room, placedEv.doors]);
    }
    if (nightChange && !beforeNight) rooms = snap.rooms;
    for (const [x, y, id, doors] of rooms) {
      const [cx, cy] = cellXY(x, y);
      const fresh = placedEv && placedEv.x === x && placedEv.y === y && beforeNight ? clamp(1 - (T - 0.9) / 0.8, 0, 1) : 0;
      drawRoom(id, doors, cx, cy, CELL, 1, fresh);
    }
    // Pawn position.
    let pos = [prev.x, prev.y];
    if (step && !(nightChange && !beforeNight)) {
      if (tool === "walk") {
        const k = Math.min(moves.length, T / 0.5);
        const i = Math.floor(k), f = ease(k - i);
        const path = [[prev.x, prev.y], ...moves.map((m) => [m.x, m.y])];
        const a = path[Math.min(i, path.length - 1)], b = path[Math.min(i + 1, path.length - 1)];
        const [ax, ay] = center(a[0], a[1]), [bxx, byy] = center(b[0], b[1]);
        px = lerp(ax, bxx, f); py = lerp(ay, byy, f); bob = Math.abs(Math.sin(k * Math.PI)) * 6;
      } else if (tool === "choose_room" && moves.length) {
        const f = ease(clamp((T - 1.0) / 0.5, 0, 1));
        const [ax, ay] = center(prev.x, prev.y), [bxx, byy] = center(moves[0].x, moves[0].y);
        px = lerp(ax, bxx, f); py = lerp(ay, byy, f); bob = Math.sin(f * Math.PI) * 8;
      } else { [px, py] = center(snap.x, snap.y); if (nightChange) [px, py] = center(prev.x, prev.y); }
    } else [px, py] = center(snap.x, snap.y);
    if (nightChange && !beforeNight) [px, py] = center(snap.x, snap.y);
    if (!snap.won || tool === "try_code") pawn(seat, px, py, bob);
    // Draft cards: over the board while a door is open.
    const pending = step ? (tool === "choose_room" ? prev.pending : snap.pending) : snap.pending;
    if (pending && (tool !== "choose_room" || T < 1.1)) {
      const [tx, ty] = center(pending.x, pending.y);
      // Highlight the target space.
      ctx.strokeStyle = GOLD; ctx.lineWidth = 3; ctx.setLineDash([8, 6]); ctx.strokeRect(tx - CELL / 2 + 6, ty - CELL / 2 + 6, CELL - 12, CELL - 12); ctx.setLineDash([]);
      const cy = clamp(ty < by + BOARD_H / 2 ? ty + 170 : ty - 170, by + 110, by + BOARD_H - 110);
      const appear = tool === "open_door" ? clamp(T / 1.1, 0, 1) : 1;
      const chosen = tool === "choose_room" ? Number(step.args.option) - 1 : null;
      const pick = tool === "choose_room" ? clamp(T / 0.9, 0, 1) : 0;
      ctx.fillStyle = `rgba(8,6,10,${0.45 * appear})`; ctx.fillRect(bx - 14, by - 14, BOARD_W + 28, BOARD_H + 28);
      drawCards(pending.options, bx + BOARD_W / 2, cy, appear, chosen, pick);
    }
    // Gains and payments.
    const gained = ev.find((e) => e.type === "gained");
    if (gained && beforeNight) {
      const age = T - (tool === "choose_room" ? 1.5 : 0.3);
      const parts = [gained.oil ? `${gained.oil > 0 ? "+" : ""}${gained.oil} oil` : null, gained.keys ? `+${gained.keys} key` : null, gained.coins ? `+${gained.coins} coins` : null].filter(Boolean).join("  ");
      popup(parts, px, py - 30, age, (gained.oil ?? 0) < 0 ? "#ff8a7a" : GOLD);
    }
    // Clue card.
    const clues = ev.filter((e) => e.type === "clue");
    clues.forEach((c, i) => {
      const start = (tool === "choose_room" ? 1.7 : 0.6) + (gained ? 0.4 : 0) + i * 3.2, age = T - start;
      if (age < 0 || age > 3.1) return;
      const a = clamp(Math.min(age / 0.3, (3.1 - age) / 0.3), 0, 1);
      ctx.save(); ctx.globalAlpha = a;
      const cw = BOARD_W - 30, ch = 170, x = bx + 15, y = by + BOARD_H / 2 - ch / 2;
      ctx.fillStyle = "#efe3c6"; roundRect(x, y, cw, ch, 10); ctx.fill();
      ctx.strokeStyle = "#7a5a2a"; ctx.lineWidth = 3; ctx.stroke();
      text(`CLUE ${c.index + 1}`, x + cw / 2, y + 36, 18, "#6b4a22", 800, "center");
      wrap(c.text, cw - 50, 28, 600, SERIF).forEach((l, j) => text(l, x + cw / 2, y + 82 + j * 34, 28, "#2a1d12", 600, "center", SERIF));
      ctx.restore();
    });
    // Vault code attempts.
    if (tool === "try_code") {
      const g = ev.find((e) => e.type === "guess");
      const [vx, vy] = center(R.vault.x, R.vault.y);
      const x0 = bx + BOARD_W / 2 - 150, y0 = by + 130;
      ctx.fillStyle = "rgba(10,8,12,0.92)"; roundRect(x0 - 20, y0 - 20, 340, 150, 14); ctx.fill();
      ctx.strokeStyle = GOLD; ctx.lineWidth = 2; ctx.stroke();
      g.code.forEach((sym, i) => {
        const reveal = clamp((T - i * 0.35) / 0.4, 0, 1);
        ctx.fillStyle = "#2a2230"; roundRect(x0 + i * 105, y0, 90, 80, 10); ctx.fill();
        ctx.globalAlpha = reveal; symbol(sym, x0 + i * 105 + 45, y0 + 40, 44, INK); ctx.globalAlpha = 1;
      });
      if (T > 1.3) {
        const ok = g.placed === R.codeLength;
        text(ok ? "THE VAULT OPENS" : `${g.placed} of 3 in place · -${R.wrongCode} oil`, x0 + 150, y0 + 116, 22, ok ? GOLD : "#ff8a7a", 800, "center");
        if (ok) { const k = clamp((T - 1.3) / 1.5, 0, 1); ctx.strokeStyle = `rgba(231,183,95,${1 - k})`; ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(vx, vy, 20 + k * 260, 0, 7); ctx.stroke(); }
      }
    }
    if (snap.won && !(tool === "try_code" && T < 1.3)) {
      const [vx, vy] = center(R.vault.x, R.vault.y);
      const g = ctx.createRadialGradient(vx, vy, 4, vx, vy, 150); g.addColorStop(0, "rgba(255,220,140,0.75)"); g.addColorStop(1, "rgba(255,220,140,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(vx, vy, 150, 0, 7); ctx.fill();
      pawn(seat, vx, vy, 0);
    }
    // Night change.
    if (nightChange) {
      const age = T - transitionStart;
      if (age > 0 && age < 2.6) {
        const a = age < 0.8 ? age / 0.8 : age > 1.8 ? (2.6 - age) / 0.8 : 1;
        ctx.fillStyle = `rgba(6,4,8,${0.95 * a})`; ctx.fillRect(bx - 14, by - 14, BOARD_W + 28, BOARD_H + 28);
        ctx.globalAlpha = a;
        const ended = ev.find((e) => e.type === "night_ended");
        text(ended?.why === "oil" ? "The lamp runs dry." : ended?.why === "stuck" ? "No door left to open." : "Night given up.", bx + BOARD_W / 2, by + BOARD_H / 2 - 40, 24, MUTED, 600, "center");
        text(`NIGHT ${nightChange.night}`, bx + BOARD_W / 2, by + BOARD_H / 2 + 20, 56, INK, 800, "center", SERIF);
        text("The house is empty again. The notebook stays.", bx + BOARD_W / 2, by + BOARD_H / 2 + 62, 18, MUTED, 500, "center");
        ctx.globalAlpha = 1;
      }
    }
    // Header: name, night, oil, keys, coins.
    const shown = nightChange && beforeNight ? { ...snap, night: prev.night, oil: 0 } : snap;
    const hx = bx - 14, hy = 40;
    ctx.fillStyle = TEAM[seat]; ctx.fillRect(hx, hy, 6, 120);
    text(seats[seat].name, hx + 22, hy + 38, 36, INK, 800);
    text(`${seats[seat].team.toUpperCase()}${seats[seat].label && seats[seat].label !== "cpu" ? ` · ${seats[seat].label}` : ""}`, hx + 22, hy + 62, 13, TEAM_LIGHT[seat], 700);
    text(`NIGHT ${shown.night} OF ${R.nights}`, hx + BOARD_W + 28, hy + 34, 16, MUTED, 800, "right");
    // Lamp oil bar.
    const ox = hx + 22, oy = hy + 84, ow = BOARD_W - 30;
    ctx.fillStyle = "#231c27"; roundRect(ox, oy, ow, 22, 11); ctx.fill();
    const frac = clamp(shown.oil / 30, 0, 1);
    const og = ctx.createLinearGradient(ox, 0, ox + ow, 0); og.addColorStop(0, "#c9822e"); og.addColorStop(1, "#ffd27a");
    if (frac > 0) { ctx.fillStyle = og; roundRect(ox, oy, Math.max(22, ow * frac), 22, 11); ctx.fill(); }
    text(`LAMP OIL ${shown.oil}`, ox + 12, oy + 16, 14, "#1a1418", 800);
    text(`${shown.keys} key${shown.keys === 1 ? "" : "s"} · ${shown.coins} coins · ${shown.oilSpent} oil burned`, hx + BOARD_W + 28, hy + 62, 15, INK, 600, "right");
    // Spoken line under the board.
    const said = bySeat[seat].slice(0, Math.max(0, bySeat[seat].indexOf(step) + 1)).filter((s) => s.say).at(-1);
    if (said) {
      const lines = wrap(`“${said.say}”`, BOARD_W + 20, 19, 500).slice(0, 3);
      lines.forEach((l, i) => text(l, bx + BOARD_W / 2, by + BOARD_H + 48 + i * 25, 19, TEAM_LIGHT[seat], 500, "center"));
    }
  }

  // ---- Middle column: the notebook ----
  function notebook(t) {
    const x = BOARDS[0].x + BOARD_W + 40, w = BOARDS[1].x - x - 40, y = 205;
    text(REPLAY.title.toUpperCase(), x + w / 2, 70, 34, INK, 800, "center", SERIF);
    text("THE AGENT TERRARIUM", x + w / 2, 98, 13, MUTED, 700, "center");
    ctx.fillStyle = "#1c1620"; roundRect(x, y - 14, w, BOARD_H + 28, 14); ctx.fill();
    text("THE NOTEBOOK", x + w / 2, y + 22, 15, GOLD, 800, "center");
    const found = [0, 1].map((s) => stateAt(s, t).snap.clues);
    let yy = y + 58;
    REPLAY.clues.forEach((c, i) => {
      const who = [0, 1].filter((s) => found[s] > i);
      const lines = wrap(c, w - 70, 15, 500, SERIF);
      ctx.globalAlpha = who.length ? 1 : 0.35;
      text(`${i + 1}`, x + 22, yy + 2, 14, MUTED, 800, "center");
      if (who.length) lines.forEach((l, j) => text(l, x + 40, yy + j * 19 + 2, 15, INK, 500, "left", SERIF));
      else { ctx.fillStyle = "#3a3040"; roundRect(x + 40, yy - 12, w - 70, 16, 4); ctx.fill(); }
      [0, 1].forEach((s) => { ctx.fillStyle = found[s] > i ? TEAM[s] : "#3a3040"; ctx.beginPath(); ctx.arc(x + w - 30 + s * 14, yy - 3, 5, 0, 7); ctx.fill(); });
      ctx.globalAlpha = 1;
      yy += Math.max(1, who.length ? lines.length : 1) * 19 + 12;
    });
    // The symbols.
    yy = Math.max(yy + 20, y + BOARD_H - 120);
    text("SYMBOLS", x + w / 2, yy, 13, MUTED, 800, "center");
    ["Moon", "Key", "Crown", "Fish", "Bell", "Star"].forEach((s, i) => { symbol(s, x + w / 2 + (i - 2.5) * 62, yy + 42, 36, "#d9cdb8"); text(s, x + w / 2 + (i - 2.5) * 62, yy + 82, 12, MUTED, 600, "center"); });
  }

  function intro(t) {
    const a = t < INTRO - 1 ? 1 : clamp(INTRO - t, 0, 1);
    ctx.fillStyle = `rgba(8,6,10,${0.94 * a})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    text(REPLAY.title, W / 2, 400, 96, INK, 700, "center", SERIF);
    text("Every night the house is empty. Every door you open builds a room.", W / 2, 470, 26, MUTED, 500, "center");
    text("Find the clues. Open the Vault.", W / 2, 510, 26, MUTED, 500, "center");
    text(seats[0].name, W / 2 - 60, 640, 54, TEAM[0], 800, "right");
    text("vs", W / 2, 640, 30, MUTED, 700, "center");
    text(seats[1].name, W / 2 + 60, 640, 54, TEAM[1], 800, "left");
    ctx.globalAlpha = 1;
  }
  function outro(t) {
    const res = REPLAY.result;
    if (!res) return;
    const a = clamp(t / 1.2, 0, 1);
    ctx.fillStyle = `rgba(8,6,10,${0.95 * a})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = a;
    const win = res.winner;
    text(win === null ? (res.scores.every((s) => !s.won) ? "THE VAULT STAYS SHUT" : "A DEAD HEAT") : `${seats[win].name.toUpperCase()} WINS`, W / 2, 400, 90, win === null ? INK : TEAM[win], 800, "center", SERIF);
    res.scores.forEach((s, i) => text(`${seats[i].name}: ${s.won ? `Vault opened on night ${s.night}, ${s.oilSpent} oil burned` : "Vault not opened"}`, W / 2, 500 + i * 44, 28, i === 0 ? TEAM_LIGHT[0] : TEAM_LIGHT[1], 600, "center"));
    text(`The code: ${REPLAY.secret.join(" · ")}`, W / 2, 640, 30, GOLD, 700, "center");
    ctx.globalAlpha = 1;
  }

  function renderAt(t) {
    ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#17111d"); bg.addColorStop(1, "#0b080e");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    notebook(t);
    drawSeat(0, t); drawSeat(1, t);
    if (t < INTRO) intro(t);
    if (t > duration - OUTRO) outro(t - (duration - OUTRO));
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
