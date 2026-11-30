// Puzzle Angar — «живые» пазлы в меню: заголовок, окно создания и пасхалки собраны из кусочков,
// которые можно таскать по странице. Каждый кусок — обёртка на всю площадь пазла с clip-path по своей форме
// и своей копией содержимого, поэтому на куске остаётся настоящий кусок интерфейса.
// После обновления страницы всё снова собрано.
window.PuzzleMenu = (function () {
  const coarse = matchMedia('(pointer: coarse)').matches;

  // ---------- звук: тихий стук, когда кусок встаёт на место ----------
  let actx = null;
  function knock(big) {
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const t = actx.currentTime, n = Math.floor(actx.sampleRate * 0.04), b = actx.createBuffer(1, n, actx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 4);
      const s = actx.createBufferSource(); s.buffer = b;
      const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = big ? 600 : 950; f.Q.value = 1.3;
      const g = actx.createGain(); g.gain.value = 0.05;
      s.connect(f).connect(g).connect(actx.destination); s.start(t);
      const o = actx.createOscillator(), og = actx.createGain();
      o.frequency.setValueAtTime(big ? 150 : 210, t); o.frequency.exponentialRampToValueAtTime(big ? 90 : 120, t + 0.04);
      og.gain.setValueAtTime(0.05, t); og.gain.exponentialRampToValueAtTime(0.0005, t + 0.1);
      o.connect(og).connect(actx.destination); o.start(t); o.stop(t + 0.12);
    } catch (e) {}
  }
  function chime() {
    try {
      if (!actx) return;
      const t = actx.currentTime;
      [[0, 523], [0.09, 659], [0.18, 784]].forEach(([dt, f]) => {
        const o = actx.createOscillator(), g = actx.createGain();
        o.frequency.value = f; g.gain.setValueAtTime(0.0001, t + dt); g.gain.linearRampToValueAtTime(0.035, t + dt + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 0.7);
        o.connect(g).connect(actx.destination); o.start(t + dt); o.stop(t + dt + 0.75);
      });
    } catch (e) {}
  }

  // ---------- форма кусочка: SVG-путь в пикселях ----------
  // Обход по часовой; e = +1 выступ наружу, −1 паз, 0 ровный край. Пропорции как у кусочков на столе.
  function edge(px, py, qx, qy, nx, ny, e, T) {
    if (!e) return `L${qx} ${qy}`;
    const len = Math.hypot(qx - px, qy - py), tx = (qx - px) / len, ty = (qy - py) / len;
    const mx = (px + qx) / 2, my = (py + qy) / 2;
    const r = T, nw = T * 0.6, cy = T * 1.48, ny0 = cy - Math.sqrt(r * r - nw * nw);
    const s = e > 0 ? 1 : -1;
    const ax = mx - tx * nw, ay = my - ty * nw, bx = mx + tx * nw, by = my + ty * nw;
    const a2x = ax + nx * s * ny0, a2y = ay + ny * s * ny0, b2x = bx + nx * s * ny0, b2y = by + ny * s * ny0;
    const f = (v) => +v.toFixed(2);
    return `L${f(ax)} ${f(ay)} L${f(a2x)} ${f(a2y)} A${f(r)} ${f(r)} 0 1 ${s > 0 ? 1 : 0} ${f(b2x)} ${f(b2y)} L${f(bx)} ${f(by)} L${qx} ${qy}`;
  }
  function piecePath(x0, y0, x1, y1, E, T) {
    return `M${x0} ${y0} ` + edge(x0, y0, x1, y0, 0, -1, E[0], T) + ' ' + edge(x1, y0, x1, y1, 1, 0, E[1], T) + ' ' +
      edge(x1, y1, x0, y1, 0, 1, E[2], T) + ' ' + edge(x0, y1, x0, y0, -1, 0, E[3], T) + ' Z';
  }
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function edges(cols, rows, seed) {
    const R = rng(seed), h = [], v = [];
    for (let r = 0; r < rows - 1; r++) for (let c = 0; c < cols; c++) h[r * cols + c] = R() < 0.5 ? 1 : -1;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols - 1; c++) v[r * cols + c] = R() < 0.5 ? 1 : -1;
    const E = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const p = r * cols + c;
      E.push([r > 0 ? -h[(r - 1) * cols + c] : 0, c < cols - 1 ? v[p] : 0, r < rows - 1 ? h[p] : 0, c > 0 ? -v[p - 1] : 0]);
    }
    return E;
  }

  let zTop = 10;
  const all = [];

  // host: контейнер на месте пазла. make(i) -> копия содержимого для i-го кусочка.
  // opt: { cols, rows, seed, tab, dragAll, onAssembled, onClick, noTouchDrag }
  function create(host, make, opt) {
    const P = { host, pieces: [], cols: opt.cols, rows: opt.rows, E: edges(opt.cols, opt.rows, opt.seed || 7), opt, scattered: false, wasBroken: false };
    host.classList.add('pz-host');
    host.addEventListener('dragstart', (e) => e.preventDefault());
    const n = opt.cols * opt.rows;
    for (let i = 0; i < n; i++) {
      const shadow = document.createElement('div'); shadow.className = 'pz-shadow';
      const clip = document.createElement('div'); clip.className = 'pz-clip';
      const content = make(i);
      clip.appendChild(content); shadow.appendChild(clip); host.appendChild(shadow);
      const pc = { i, shadow, clip, content, dx: 0, dy: 0 };
      pc.g = new Set([pc]); // группа: куски, склеенные между собой не на своём месте, двигаются вместе
      P.pieces.push(pc);
      bindDrag(P, pc);
    }
    // высота хоста = высота содержимого (копии одинаковые, меряем первую)
    const ro = new ResizeObserver(() => layout(P));
    ro.observe(P.pieces[0].content);
    ro.observe(host);
    layout(P);
    all.push(P);
    if (opt.dblScatter) host.addEventListener('dblclick', (e) => { e.preventDefault(); P.scattered ? assemble(P) : scatter(P); });
    return P;
  }

  function layout(P) {
    const W = P.host.clientWidth, H = P.pieces[0].content.offsetHeight;
    if (!W || !H) return;
    P.host.style.height = H + 'px';
    const T = P.opt.tab || Math.max(6, Math.min(W / P.cols, H / P.rows) * 0.11);
    for (const pc of P.pieces) {
      const c = pc.i % P.cols, r = (pc.i / P.cols) | 0;
      const x0 = Math.round(c * W / P.cols), x1 = Math.round((c + 1) * W / P.cols);
      const y0 = Math.round(r * H / P.rows), y1 = Math.round((r + 1) * H / P.rows);
      pc.clip.style.clipPath = `path('${piecePath(x0, y0, x1, y1, P.E[pc.i], T)}')`;
      pc.home = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
    }
  }

  function place(pc, dx, dy, anim) {
    pc.dx = dx; pc.dy = dy;
    pc.shadow.style.transition = anim ? 'transform .45s cubic-bezier(.2,.8,.2,1)' : '';
    pc.shadow.style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : '';
    pc.shadow.classList.toggle('moved', !!(dx || dy));
  }
  const atHome = (P) => P.pieces.every((pc) => !pc.dx && !pc.dy);
  function checkDone(P) {
    if (!atHome(P)) { P.wasBroken = true; return; }
    P.host.classList.remove('pz-broken');
    if (P.wasBroken) { P.wasBroken = false; P.scattered = false; if (P.opt.onAssembled) P.opt.onAssembled(P); }
  }

  const NO_DRAG = 'button, input, select, textarea, a, label, canvas, img, .tile, [data-nodrag]';
  const SNAP = 22, HOME = 26;
  const single = (pc) => { pc.g = new Set([pc]); };
  // соседи кусочка по сетке пазла
  function neighbors(P, pc) {
    const c = pc.i % P.cols, r = (pc.i / P.cols) | 0, out = [];
    if (c > 0) out.push(P.pieces[pc.i - 1]);
    if (c < P.cols - 1) out.push(P.pieces[pc.i + 1]);
    if (r > 0) out.push(P.pieces[pc.i - P.cols]);
    if (r < P.rows - 1) out.push(P.pieces[pc.i + P.cols]);
    return out;
  }
  // Стыковка после того, как отпустили группу G.
  // У кусков в правильном взаимном положении одинаковый сдвиг (dx, dy), поэтому сравниваем сдвиги.
  function settle(P, G) {
    let snapped = false;
    for (let guard = 0; guard < 50; guard++) {
      let joined = false;
      outer: for (const m of G) for (const n of neighbors(P, m)) {
        if (G.has(n)) continue;
        if (Math.abs(n.dx - m.dx) >= SNAP || Math.abs(n.dy - m.dy) >= SNAP) continue;
        if (!n.dx && !n.dy) {
          // сосед стоит на своём месте: вся группа встаёт на свои места и распадается на отдельные куски
          for (const x of G) { place(x, 0, 0, true); single(x); }
          knock(P.opt.big); return;
        }
        // склеиваем с группой соседа там, где она лежит
        const ddx = n.dx - m.dx, ddy = n.dy - m.dy;
        for (const x of G) place(x, x.dx + ddx, x.dy + ddy, true);
        for (const x of n.g) G.add(x);
        for (const x of G) x.g = G;
        snapped = joined = true;
        break outer;
      }
      if (!joined) break;
    }
    const a = [...G][0];
    if (Math.abs(a.dx) < HOME && Math.abs(a.dy) < HOME) { for (const x of G) { place(x, 0, 0, true); single(x); } snapped = true; }
    if (snapped) knock(P.opt.big);
  }
  function bindDrag(P, pc) {
    const el = pc.clip;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (coarse && P.opt.noTouchDrag) return;
      if (!P.opt.dragAll && e.target.closest(NO_DRAG)) return;
      // у целиком перетаскиваемых пазлов не даём браузеру начать выделение текста или своё перетаскивание
      if (P.opt.dragAll) e.preventDefault();
      const sx = e.clientX, sy = e.clientY;
      const G = pc.g, start = [...G].map((x) => [x, x.dx, x.dy]);
      let moving = false;
      const move = (ev) => {
        const mx = ev.clientX - sx, my = ev.clientY - sy;
        if (!moving) {
          if (Math.hypot(mx, my) < 5) return;
          moving = true;
          try { el.setPointerCapture(e.pointerId); } catch (err) {}
          const z = ++zTop;
          for (const x of G) { x.shadow.style.zIndex = z; x.shadow.classList.add('drag'); }
          P.host.classList.add('pz-broken');
          document.body.classList.add('pz-dragging');
        }
        ev.preventDefault();
        for (const [x, ox, oy] of start) place(x, ox + mx, oy + my, false);
      };
      const up = (ev) => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
        document.body.classList.remove('pz-dragging');
        if (!moving) { if (P.opt.onClick && atHome(P)) P.opt.onClick(P, ev); return; }
        for (const x of G) x.shadow.classList.remove('drag');
        settle(P, G);
        checkDone(P);
      };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }

  // разбросать кусочки по видимой части страницы
  function scatter(P) {
    const r = P.host.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = innerHeight;
    for (const pc of P.pieces) {
      const tx = 40 + Math.random() * (vw - 80), ty = 40 + Math.random() * (vh - 80);
      place(pc, Math.round(tx - (r.left + pc.home.cx)), Math.round(ty - (r.top + pc.home.cy)), true);
      pc.shadow.style.zIndex = ++zTop; single(pc);
    }
    P.scattered = true; P.wasBroken = true; P.host.classList.add('pz-broken');
    knock(true);
  }
  function assemble(P) {
    P.pieces.forEach((pc, k) => { single(pc); setTimeout(() => place(pc, 0, 0, true), k * 30); });
    setTimeout(() => { knock(P.opt.big); checkDone(P); }, P.pieces.length * 30 + 300);
  }

  return { create, scatter, assemble, chime, knock, coarse };
})();
