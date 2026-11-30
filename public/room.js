// Puzzle Angar — стол сборки: WebGL2-рендер инстансами, совместная игра через WebSocket
(function () {
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => n.toLocaleString('ru-RU');
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  const roomId = location.pathname.split('/')[2];
  // секретный ключ этого браузера: по нему сервер узнаёт хоста после перезахода
  let uid = store.get('pa_uid');
  if (!/^[a-f0-9]{32}$/.test(uid || '')) { uid = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); store.set('pa_uid', uid); }

  const PCOL = ['#b8dc7e', '#4cc9f0', '#f72585', '#7ae582', '#b388ff', '#ff7b54', '#00f5d4', '#ffd6e0', '#e9ff70', '#5e9eff', '#ff4d6d', '#c0fdfb'];
  const hex2rgb = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
  const BGS = [
    { name: 'Ангар', bg: '#121a15', board: '#1a251e' },
    { name: 'Бетон', bg: '#3a3d3a', board: '#454944' },
    { name: 'Сукно', bg: '#173326', board: '#1e3f30' },
    { name: 'Фанера', bg: '#7a5a3a', board: '#8a6844' },
    { name: 'Бумага', bg: '#e7e3da', board: '#d9d4c8' },
    { name: 'Ночь', bg: '#05060a', board: '#0e1118' },
  ];

  // ---------- состояние ----------
  let meta, N = 0, cols = 0, rows = 0, E, me = null;
  let groupOf, groups = new Map();
  let order, slot, inst;
  const ST = 10; // x, y, col, row, 4 замка, флаг подсветки, поворот
  const players = new Map();
  const cursors = new Map();
  const pings = [];
  const remoteMoving = new Set();
  let stats = {};
  let edgeMode = false, ghost = false;
  // ---------- настройки ----------
  // У аккаунта хранятся на сервере, у гостя — только пока открыта вкладка (sessionStorage).
  const DEF = {
    vol: 0.35, others: true, cursors: true, names: true, chatToasts: true,
    texture: 'matte', bg: 0, hint: 0.22, cursorSize: 1,
    keys: { hint: 'Space', edges: 'KeyE', fit: 'KeyF', pic: 'KeyP', rotCW: 'KeyR', rotCCW: 'KeyQ', chat: 'Enter', zoomIn: 'Equal', zoomOut: 'Minus', settings: 'KeyO' },
    wheelRotate: true, dblRotate: true,
    ui: { scale: 1, opacity: 0.92, panels: {} },
  };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function merge(base, over) {
    if (!over || typeof over !== 'object') return base;
    for (const k of Object.keys(base)) {
      if (!(k in over)) continue;
      if (base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) base[k] = merge(base[k], over[k]);
      else if (typeof over[k] === typeof base[k]) base[k] = over[k];
    }
    return base;
  }
  let S = clone(DEF);
  try { const g = JSON.parse(sessionStorage.getItem('pa_settings') || 'null'); if (g) S = loadSettings(g); } catch (e) {}
  function loadSettings(o) {
    const r = merge(clone(DEF), o);
    if (o && o.ui && o.ui.panels && typeof o.ui.panels === 'object') r.ui.panels = o.ui.panels; // панели — свободный словарь
    return r;
  }
  let account = null, saveT = null;
  function saveSettings() {
    try { sessionStorage.setItem('pa_settings', JSON.stringify(S)); } catch (e) {}
    if (!account) return;
    clearTimeout(saveT);
    saveT = setTimeout(() => { fetch('/api/me/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(S) }).catch(() => {}); }, 700);
  }
  let bgIdx = 0;
  let myRole, maxPlayers = 0, hintHeld = false;
  const colorOf = (p) => (p && /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : PCOL[((p && p.slot) || 0) % 12]);
  // поворот вектора на k четвертей по часовой (y вниз) — те же формулы на сервере
  const rotv = (k, x, y) => { k &= 3; return k === 0 ? [x, y] : k === 1 ? [-y, x] : k === 2 ? [-x, -y] : [y, -x]; };
  const STYLE = { flat: 0, matte: 1, gloss: 2, card: 3 };
  let dLo = Infinity, dHi = -1, needs = true, fullUpload = true;

  // ---------- WebGL (WebGL2, а на старых устройствах — WebGL1) ----------
  const canvas = $('gl'), ov = $('ov'), octx = ov.getContext('2d');
  const glOpts = { antialias: false, alpha: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' };
  let gl = null;
  try { gl = canvas.getContext('webgl2', glOpts); } catch (e) {}
  if (!gl) { try { gl = canvas.getContext('webgl', glOpts) || canvas.getContext('experimental-webgl', glOpts); } catch (e) {} }
  const isGL2 = !!gl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const instExt = gl && !isGL2 ? gl.getExtension('ANGLE_instanced_arrays') : null;
  if (!gl || (!isGL2 && !instExt)) {
    $('load-text').textContent = 'Браузер не смог включить 3D-графику (WebGL). Включи «аппаратное ускорение» в настройках браузера или открой сайт в свежем Chrome, Edge, Firefox или Safari.';
    return;
  }
  const divisor = (i, d) => (isGL2 ? gl.vertexAttribDivisor(i, d) : instExt.vertexAttribDivisorANGLE(i, d));
  const drawInstanced = (n) => (isGL2 ? gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n) : instExt.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, n));

  // Шейдеры на GLSL ES 1.00 — их понимают и WebGL1, и WebGL2
  const PREC = `#ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
  #else
  precision mediump float;
  #endif
  `;
  const VS = `
  attribute vec2 aCorner; attribute vec4 aPos; attribute vec4 aEdge; attribute vec2 aFlag;
  uniform vec2 uCam; uniform float uZoom; uniform vec2 uRes; uniform vec2 uGrid; uniform vec3 uColors[13];
  varying vec2 vLocal; varying vec2 vUV; varying vec4 vEdge; varying float vFlag; varying vec3 vHold;
  const float M = 0.38;
  void main(){
    vLocal = vec2(0.); vUV = vec2(0.); vEdge = vec4(0.); vFlag = 0.; vHold = vec3(0.);
    if (aFlag.x < -0.5) { gl_Position = vec4(-9., -9., 0., 1.); return; }
    vec2 local = mix(vec2(-M), vec2(1.0 + M), aCorner);
    // поворот кусочка на четверти оборота (реализм)
    vec2 lr = local;
    if (aFlag.y > 2.5) lr = vec2(local.y, -local.x);
    else if (aFlag.y > 1.5) lr = -local;
    else if (aFlag.y > 0.5) lr = vec2(-local.y, local.x);
    vec2 s = (aPos.xy + lr - uCam) * uZoom;
    vec2 ndc = s / uRes * 2.0 - 1.0;
    gl_Position = vec4(ndc.x, -ndc.y, 0., 1.);
    vLocal = local; vUV = (aPos.zw + local) / uGrid; vEdge = aEdge; vFlag = aFlag.x;
    if (aFlag.x > 0.5) vHold = uColors[int(aFlag.x + 0.5) - 1];
  }`;
  const FS = PREC + `
  varying vec2 vLocal; varying vec2 vUV; varying vec4 vEdge; varying float vFlag; varying vec3 vHold;
  uniform sampler2D uTex; uniform float uZoom; uniform float uStyle;
  float sdBox(vec2 p, vec2 b){ vec2 d = abs(p) - b; return length(max(d, 0.)) + min(max(d.x, d.y), 0.); }
  float smin(float a, float b, float k){ float h = clamp(.5 + .5 * (b - a) / k, 0., 1.); return mix(b, a, h) - k * h * (1. - h); }
  // форма замка — те же числа, что в geom.js (TAB)
  float tabSd(vec2 q, float sc){ q /= sc; float head = length(q - vec2(0., .2)) - .135; float neck = sdBox(q - vec2(0., .045), vec2(.082, .07)); return smin(head, neck, .035) * sc; }
  float edgeSd(float d, float e, vec2 q){
    if (e == 0.) return d;
    float s = sign(e); float j = abs(e) - 1.;
    float t = tabSd(vec2(q.x, s > 0. ? q.y : -q.y), .97 + .06 * fract(j * 7.31));
    return s > 0. ? min(d, t) : max(d, -t);
  }
  float sd(vec2 p){
    float d = sdBox(p - .5, vec2(.5));
    d = edgeSd(d, vEdge.x, vec2(p.x - .5, -p.y));
    d = edgeSd(d, vEdge.y, vec2(p.y - .5, p.x - 1.));
    d = edgeSd(d, vEdge.z, vec2(p.x - .5, p.y - 1.));
    d = edgeSd(d, vEdge.w, vec2(p.y - .5, -p.x));
    return d;
  }
  void main(){
    float px = 1.0 / uZoom;
    float d = sd(vLocal);
    float a = clamp(0.5 - d / px, 0., 1.);
    if (a <= 0.) discard;
    vec3 col = texture2D(uTex, vUV).rgb;
    float detail = smoothstep(5., 22., uZoom);
    // uStyle: 0 обычная (плоская), 1 матовая, 2 глянцевая, 3 картон
    if (uStyle > 0.5 && detail > 0.) {
      float e = 0.003;
      vec2 g = vec2(sd(vLocal + vec2(e, 0.)) - d, sd(vLocal + vec2(0., e)) - d);
      vec2 n = g / max(length(g), 1e-6);
      float bw = max(0.07, 2.5 * px);
      float rim = 1.0 - clamp(-d / bw, 0., 1.);
      float light = dot(n, vec2(-0.7071, -0.7071));
      float k = uStyle > 1.5 && uStyle < 2.5 ? 0.42 : (uStyle > 2.5 ? 0.18 : 0.28);
      col += rim * light * k * detail;
      col *= 1.0 - (1.0 - clamp(-d / (1.3 * px), 0., 1.)) * 0.4 * detail;
      if (uStyle > 1.5 && uStyle < 2.5) {
        // глянец: блик вдоль верхней левой кромки и мягкий отсвет по диагонали
        float spec = pow(max(light, 0.), 6.) * rim;
        col += vec3(spec * 0.55 * detail);
        float sheen = smoothstep(0.25, 0.0, abs(vLocal.x + vLocal.y - 0.75)) * 0.06;
        col += vec3(sheen * detail);
      }
      if (uStyle > 2.5) {
        // картон: зерно бумаги и чуть приглушённый цвет
        vec2 gp = floor(vUV * 1600.0);
        float nz = fract(sin(dot(gp, vec2(12.9898, 78.233))) * 43758.5453);
        col = mix(col, vec3(dot(col, vec3(.299, .587, .114))), 0.12) * (0.95 + 0.09 * nz);
      }
    } else if (uStyle < 0.5) {
      // обычная: только тонкая линия реза, без объёма и теней
      col *= 1.0 - (1.0 - clamp(-d / (1.0 * px), 0., 1.)) * 0.35 * detail;
    }
    if (vFlag > 0.5) {
      float ring = 1.0 - clamp(-d / max(0.06, 2.5 * px), 0., 1.);
      col = mix(col, vHold, ring * 0.85 + 0.06);
    }
    gl_FragColor = vec4(clamp(col, 0., 1.) * a, a);
  }`;
  const BVS = `
  attribute vec2 aCorner;
  uniform vec2 uCam; uniform float uZoom; uniform vec2 uRes; uniform vec4 uRect;
  varying vec2 vUV;
  void main(){ vec2 w = uRect.xy + aCorner * uRect.zw; vec2 ndc = (w - uCam) * uZoom / uRes * 2. - 1.; gl_Position = vec4(ndc.x, -ndc.y, 0., 1.); vUV = aCorner; }`;
  const BFS = PREC + `
  varying vec2 vUV; uniform sampler2D uTex; uniform vec3 uBoard; uniform float uGhost;
  void main(){ vec3 c = mix(uBoard, texture2D(uTex, vUV).rgb, uGhost); gl_FragColor = vec4(c, 1.); }`;

  function prog(vs, fs, attrs) {
    const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    attrs.forEach((name, i) => gl.bindAttribLocation(p, i, name));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace('[0]', '')] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }
  let P, B;
  try { P = prog(VS, FS, ['aCorner', 'aPos', 'aEdge', 'aFlag']); B = prog(BVS, BFS, ['aCorner']); }
  catch (e) { $('load-text').textContent = 'Видеокарта не справилась с графикой стола: ' + e.message; return; }

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const ibuf = gl.createBuffer();
  const S4 = ST * 4;
  function bindQuad() { gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); }
  function bindPieces() {
    bindQuad();
    gl.bindBuffer(gl.ARRAY_BUFFER, ibuf);
    [[1, 4, 0], [2, 4, 16], [3, 2, 32]].forEach(([i, size, off]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, S4, off); divisor(i, 1); });
  }
  function unbindPieces() { for (let i = 1; i <= 3; i++) { divisor(i, 0); gl.disableVertexAttribArray(i); } }
  const tex = gl.createTexture();
  let texReady = false;

  function loadTexture(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 8192);
        let w = img.naturalWidth, h = img.naturalHeight;
        if (w > max || h > max) { const k = max / Math.max(w, h); w = Math.floor(w * k); h = Math.floor(h * k); }
        // WebGL1 строит мипмапы только для размеров-степеней двойки
        if (!isGL2) { const pot = (v) => { let p = 1; while (p < v) p *= 2; return Math.min(p, max); }; w = pot(w); h = pot(h); }
        let source = img;
        if (w !== img.naturalWidth || h !== img.naturalHeight) {
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          const cx = c.getContext('2d'); cx.imageSmoothingQuality = 'high'; cx.drawImage(img, 0, 0, w, h); source = c;
        }
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        texReady = true; needs = true;
        resolve();
      };
      img.onerror = () => reject(new Error('Картинка не загрузилась. Проверь интернет и обнови страницу.'));
      img.src = src;
    });
  }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); toast('Графика перезапускается…'); });
  canvas.addEventListener('webglcontextrestored', () => location.reload());

  // ---------- камера ----------
  const cam = { x: 0, y: 0, z: 40 };
  let dpr = 1, W = 1, H = 1;
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = Math.round(innerWidth * dpr); H = Math.round(innerHeight * dpr);
    canvas.width = ov.width = W; canvas.height = ov.height = H;
    needs = true;
  }
  addEventListener('resize', resize); resize();
  const toWorld = (sx, sy) => [cam.x + sx * dpr / cam.z, cam.y + sy * dpr / cam.z];
  function zoomAt(sx, sy, k) {
    const [wx, wy] = toWorld(sx, sy);
    const minZ = Math.min(W, H) / (Math.max(cols, rows) * 6 + 40);
    cam.z = Math.max(minZ, Math.min(600 * dpr, cam.z * k));
    cam.x = wx - sx * dpr / cam.z; cam.y = wy - sy * dpr / cam.z;
    needs = true;
  }
  function fit() {
    if (!N) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let s = 0; s < N; s++) {
      const k = s * ST; if (inst[k + 8] < -0.5) continue;
      const x = inst[k], y = inst[k + 1];
      if (x - 1 < x0) x0 = x - 1; if (y - 1 < y0) y0 = y - 1; if (x > x1) x1 = x; if (y > y1) y1 = y;
    }
    x0 = Math.min(x0, 0); y0 = Math.min(y0, 0); x1 = Math.max(x1 + 1, cols); y1 = Math.max(y1 + 1, rows);
    const padTop = 70 * dpr, padBot = 70 * dpr, pad = 20 * dpr;
    cam.z = Math.min((W - pad * 2) / (x1 - x0), (H - padTop - padBot) / (y1 - y0));
    cam.x = (x0 + x1) / 2 - W / 2 / cam.z;
    cam.y = (y0 + y1) / 2 - (H + padTop - padBot) / 2 / cam.z;
    needs = true;
  }

  // ---------- кусочки ----------
  const isEdgePiece = (p) => { const c = p % cols, r = (p / cols) | 0; return c === 0 || r === 0 || c === cols - 1 || r === rows - 1; };
  function flagFor(G) {
    if (edgeMode && !G.edge) return -1;
    if (G.flash) return 13;
    if (G.holder) { const pl = players.get(G.holder); return 1 + (pl ? (pl.slot || 0) % 12 : 0); }
    return 0;
  }
  function mark(s) { if (s < dLo) dLo = s; if (s > dHi) dHi = s; needs = true; }
  function writeGroup(G) {
    const f = flagFor(G);
    const rot = G.rot || 0;
    for (const p of G.pieces) {
      const s = slot[p], k = s * ST;
      const [ox, oy] = rotv(rot, p % cols, (p / cols) | 0);
      inst[k] = G.x + ox; inst[k + 1] = G.y + oy; inst[k + 8] = f; inst[k + 9] = rot;
      mark(s);
    }
  }
  function buildAll() {
    for (let s = 0; s < N; s++) {
      const p = order[s], k = s * ST, G = groups.get(groupOf[p]);
      const c = p % cols, r = (p / cols) | 0;
      slot[p] = s;
      const [ox, oy] = rotv(G.rot || 0, c, r);
      inst[k] = G.x + ox; inst[k + 1] = G.y + oy; inst[k + 2] = c; inst[k + 3] = r; inst[k + 9] = G.rot || 0;
      inst[k + 4] = E[p * 4]; inst[k + 5] = E[p * 4 + 1]; inst[k + 6] = E[p * 4 + 2]; inst[k + 7] = E[p * 4 + 3];
      inst[k + 8] = flagFor(G);
    }
    fullUpload = true; needs = true;
  }
  function toTop(gid) {
    const G = groups.get(gid); if (!G) return;
    const n = G.pieces.length;
    let already = true;
    for (const p of G.pieces) if (slot[p] < N - n) { already = false; break; }
    if (already) return;
    const no = new Int32Array(N); let w = 0;
    for (let s = 0; s < N; s++) { const p = order[s]; if (groupOf[p] !== gid) no[w++] = p; }
    for (const p of G.pieces) no[w++] = p;
    order = no;
    buildAll();
  }
  function toBottom(gid) {
    const G = groups.get(gid); if (!G) return;
    const no = new Int32Array(N); let w = 0;
    for (const p of G.pieces) no[w++] = p;
    for (let s = 0; s < N; s++) { const p = order[s]; if (groupOf[p] !== gid) no[w++] = p; }
    order = no;
    buildAll();
  }
  function hitTest(wx, wy) {
    const M = PG.TAB.margin;
    for (let s = N - 1; s >= 0; s--) {
      const k = s * ST;
      if (inst[k + 8] < -0.5) continue;
      // в систему координат кусочка: обратный поворот
      const [u, v] = rotv((4 - inst[k + 9]) & 3, wx - inst[k], wy - inst[k + 1]);
      if (u < -M || v < -M || u > 1 + M || v > 1 + M) continue;
      const p = order[s];
      // зафиксированные на поле кусочки не берутся: клик по ним двигает стол
      if (PG.pieceSd(E, p, u, v) < 0.02) return groups.get(groupOf[p]).locked ? -1 : p;
    }
    return -1;
  }
  function progress() { return N <= 1 ? 1 : (N - groups.size) / (N - 1); }
  function updateProgress() {
    const pr = progress();
    $('bar').style.width = (pr * 100).toFixed(2) + '%';
    $('prog-text').textContent = `${(pr * 100).toFixed(pr < 0.1 && pr > 0 ? 1 : 0)}% · ${fmt(groups.size)} ${plural(groups.size, 'кусок', 'куска', 'кусков')} на столе`;
  }
  function plural(n, a, b, c) { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; }

  function applyInit(m) {
    me = m.you; meta = m.meta; cols = meta.cols; rows = meta.rows; N = cols * rows;
    E = PG.makeEdges(cols, rows, m.seed);
    groupOf = new Int32Array(m.state.groupOf);
    groups = new Map();
    const g = m.state.groups;
    const gs = m.state.v === 3 ? 5 : m.state.v === 2 ? 4 : 3;
    for (let i = 0; i < g.length; i += gs) groups.set(g[i], { x: g[i + 1], y: g[i + 2], pieces: [], holder: null, edge: false, flash: false, tx: 0, ty: 0, locked: gs >= 4 && g[i + 3] === 1, rot: gs === 5 ? g[i + 4] & 3 : 0 });
    for (let p = 0; p < N; p++) { const G = groups.get(groupOf[p]); G.pieces.push(p); if (!G.edge && isEdgePiece(p)) G.edge = true; }
    for (let i = 0; i < m.holders.length; i += 2) { const G = groups.get(m.holders[i]); if (G) G.holder = m.holders[i + 1]; }
    setPlayers(m.players);
    stats = m.stats || {};
    // порядок: зафиксированное на поле — в самом низу, дальше одиночки, большие группы сверху
    const ids = [...groups.keys()].sort((a, b) => { const A = groups.get(a), B2 = groups.get(b); return (B2.locked - A.locked) || (A.pieces.length - B2.pieces.length); });
    order = new Int32Array(N); let w = 0;
    for (const id of ids) for (const p of groups.get(id).pieces) order[w++] = p;
    slot = new Int32Array(N);
    inst = new Float32Array(N * ST);
    buildAll();
    gl.bindBuffer(gl.ARRAY_BUFFER, ibuf); gl.bufferData(gl.ARRAY_BUFFER, inst, gl.DYNAMIC_DRAW); fullUpload = false;
    document.title = meta.name + ' · Puzzle Angar';
    $('name').textContent = meta.name;
    $('mode-chip').textContent = meta.mode === 'normal' ? 'Обычный' : 'Реализм';
    $('mode-chip').title = meta.mode === 'normal' ? 'Кусок на своём месте фиксируется' : 'Никаких подсказок: всё как в жизни';
    document.body.dataset.mode = meta.mode;
    if (window.__roomApi && window.__roomApi.updateHelp) window.__roomApi.updateHelp();
    updateProgress();
  }

  // ---------- сеть ----------
  let ws = null, connected = false, firstInit = true, myName = store.get('pa_name') || '';
  // Связь: сначала WebSocket; если сеть (VPN, прокси, фильтр) его не пропускает — обычные HTTP-запросы
  let mode = 'ws', wsFails = 0, poll = null;
  function connect() { if (mode === 'ws') connectWS(); else connectPoll(); }
  function onOpen() { connected = true; $('conn').hidden = true; send({ t: 'hello', name: myName, uid }); }
  function onLost() {
    connected = false; dragging = null;
    if (deleted) return;
    $('conn').hidden = false; setTimeout(connect, 1500);
  }
  function connectWS() {
    let openedAt = 0;
    let sock;
    try { sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?room=' + roomId); }
    catch (e) { mode = 'poll'; return connectPoll(); }
    ws = sock;
    const timer = setTimeout(() => { if (!openedAt) sock.close(); }, 6000);
    sock.onopen = () => { openedAt = Date.now(); clearTimeout(timer); onOpen(); };
    sock.onclose = () => {
      clearTimeout(timer);
      if (ws !== sock) return;
      ws = null;
      // не открылся или оборвался почти сразу — значит, сеть режет WebSocket
      if (!openedAt || Date.now() - openedAt < 8000) wsFails++; else wsFails = 0;
      if (wsFails >= 2 || (!openedAt && wsFails >= 1)) mode = 'poll';
      onLost();
    };
    sock.onmessage = (ev) => onMsg(JSON.parse(ev.data));
  }
  async function connectPoll() {
    const P = { cid: null, alive: true, out: [], timer: null, chain: Promise.resolve() };
    poll = P;
    try {
      const r = await fetch('/poll/open?room=' + roomId, { method: 'POST' });
      if (r.status === 404) { onMsg({ t: 'error', error: 'Комната не найдена' }); return; }
      if (!r.ok) throw new Error('open');
      P.cid = (await r.json()).cid;
      onOpen();
      while (P.alive) {
        const rr = await fetch('/poll/recv?cid=' + P.cid, { cache: 'no-store' });
        if (!rr.ok) throw new Error('recv');
        for (const m of await rr.json()) { if (m.t === 'closed') throw new Error('closed'); onMsg(m); }
      }
    } catch (e) {
      if (poll === P) { P.alive = false; poll = null; onLost(); }
    }
  }
  function send(o) {
    if (mode === 'ws') { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); return; }
    const P = poll; if (!P || !P.cid) return;
    P.out.push(o);
    if (P.timer) return;
    P.timer = setTimeout(() => {
      P.timer = null;
      const batch = P.out; P.out = [];
      // запросы идут строго по очереди, чтобы «взял — двигал — отпустил» не перепутались
      P.chain = P.chain.then(() => fetch('/poll/send?cid=' + P.cid, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(batch) })).catch(() => {});
    }, 70);
  }
  let deleted = false;

  function onMsg(m) {
    switch (m.t) {
      case 'init':
        applyInit(m);
        if (firstInit) { firstInit = false; fit(); texPromise.then(() => { $('ov-load').hidden = true; }).catch((e) => { $('load-text').textContent = e.message; }); if (meta.completedAt) toast('Этот пазл уже собран. Можно любоваться.'); }
        break;
      case 'players': setPlayers(m.players); break;
      case 'grab': {
        const G = groups.get(m.g); if (!G) return;
        if (dragging && dragging.gid === m.g) dragging = null;
        G.holder = m.by; G.tx = G.x; G.ty = G.y; toTop(m.g); writeGroup(G);
        break;
      }
      case 'deny': {
        const G = groups.get(m.g);
        if (dragging && dragging.gid === m.g) dragging = null;
        if (G && m.x !== undefined) { G.x = m.x; G.y = m.y; writeGroup(G); }
        if (m.locked) { if (G) { G.locked = true; G.holder = null; writeGroup(G); } break; }
        const pl = G && players.get(G.holder);
        toast(pl ? `Этот кусок держит ${pl.name}` : 'Этот кусок сейчас занят');
        break;
      }
      case 'move': {
        const G = groups.get(m.g); if (!G) return;
        // повернули: без плавного перелёта, сразу на новое место
        if ((m.r || 0) !== (G.rot || 0)) { G.rot = m.r || 0; G.x = m.x; G.y = m.y; remoteMoving.delete(m.g); writeGroup(G); break; }
        G.tx = m.x; G.ty = m.y; remoteMoving.add(m.g); needs = true;
        break;
      }
      case 'drop': onDrop(m); break;
      case 'arrange': {
        const a = m.g;
        for (let i = 0; i < a.length; i += 3) {
          const G = groups.get(a[i]); if (!G || (dragging && dragging.gid === a[i])) continue;
          G.x = a[i + 1]; G.y = a[i + 2]; remoteMoving.delete(a[i]); writeGroup(G);
        }
        toast((m.by === me ? 'Ты разложил' : m.name + ' разложил') + ' кусочки по порядку');
        break;
      }
      case 'cursor': { const c = cursors.get(m.id) || { x: m.x, y: m.y }; c.tx = m.x; c.ty = m.y; c.t = performance.now(); cursors.set(m.id, c); needs = true; break; }
      case 'ping': pings.push({ x: m.x, y: m.y, id: m.id, t: performance.now() }); needs = true; sfx.ping(m.id === me); break;
      case 'chat': addMsg(m); break;
      case 'room': maxPlayers = m.max || 0; renderPeople(); break;
      case 'sysme': toast(m.text); break;
      case 'kicked': deleted = true; $('load-text').textContent = `${m.by} выгнал тебя из комнаты. Вернуться можно через 10 минут.`; $('ov-load').hidden = false; break;
      case 'sys': addSys(m.text); break;
      case 'done': stats = m.stats || stats; celebrate(); break;
      case 'deleted': deleted = true; $('load-text').textContent = 'Комнату удалили.'; $('ov-load').hidden = false; break;
      case 'error': deleted = true; $('load-text').textContent = m.error; $('ov-load').hidden = false; break;
    }
  }

  function onDrop(m) {
    const G = groups.get(m.g); if (!G) return;
    if (m.by !== me || !dragging || dragging.gid !== m.g) { G.x = m.x; G.y = m.y; if (m.r !== undefined) G.rot = m.r; }
    G.holder = null; remoteMoving.delete(m.g);
    let into = m.g;
    for (const [from, to] of m.merges) {
      const F = groups.get(from), T = groups.get(to); if (!F || !T) continue;
      for (const p of F.pieces) { groupOf[p] = to; T.pieces.push(p); }
      T.edge = T.edge || F.edge;
      groups.delete(from); remoteMoving.delete(from);
      into = to;
    }
    if (m.stats) stats = m.stats;
    const fin = groups.get(into);
    let justLocked = false;
    if (m.fin && fin && m.fin[0] === into) {
      fin.x = m.fin[1]; fin.y = m.fin[2]; if (m.fin[4] !== undefined) fin.rot = m.fin[4];
      if (m.fin[3] === 1) { justLocked = true; fin.locked = true; }
    }
    if (justLocked) {
      toBottom(into);
      fin.flash = true; writeGroup(fin);
      setTimeout(() => { if (groups.get(into) === fin) { fin.flash = false; writeGroup(fin); } }, 260);
      sfx.lock(m.by === me);
      updateProgress();
    } else if (m.merges.length) {
      toTop(into);
      fin.flash = true; writeGroup(fin);
      setTimeout(() => { if (groups.get(into) === fin) { fin.flash = false; writeGroup(fin); } }, 260);
      sfx.snap(m.by === me);
      updateProgress();
    } else writeGroup(fin);
  }

  // ---------- игроки ----------
  const ROLE = { owner: 'Главный хост', cohost: 'Хост' };
  function setPlayers(list) {
    players.clear();
    for (const p of list) players.set(p.id, p);
    for (const id of [...cursors.keys()]) if (!players.has(id)) cursors.delete(id);
    const mine = players.get(me);
    const was = myRole;
    myRole = mine ? mine.role || null : (myRole === undefined ? undefined : null);
    $('arrange').hidden = !myRole;
    if (was !== undefined && was !== myRole) {
      if (myRole === 'owner') toast('Теперь ты главный хост комнаты');
      else if (myRole === 'cohost' && !was) toast('Тебя сделали хостом комнаты');
      else if (!myRole && was) toast('Ты больше не хост');
    }
    const box = $('avatars'); box.innerHTML = '';
    const arr = [...players.values()].sort((a, b) => (b.id === me) - (a.id === me));
    arr.slice(0, 6).forEach((p) => {
      const d = document.createElement('div'); d.className = 'av' + (p.id === me ? ' me' : '') + (p.role ? ' host' : '');
      d.style.background = colorOf(p); d.textContent = (p.name[0] || '?').toUpperCase();
      if (p.avatar) { d.style.backgroundImage = `url(${p.avatar})`; d.style.backgroundSize = 'cover'; d.textContent = ''; d.style.borderColor = colorOf(p); } d.title = p.name + (p.id === me ? ' (ты)' : '') + (p.role ? ', ' + ROLE[p.role].toLowerCase() : '');
      d.addEventListener('click', () => togglePop('pop-people'));
      box.appendChild(d);
    });
    if (arr.length > 6) { const d = document.createElement('div'); d.className = 'av more'; d.textContent = '+' + (arr.length - 6); d.addEventListener('click', () => togglePop('pop-people')); box.appendChild(d); }
    renderPeople();
    if (N) for (const G of groups.values()) if (G.holder) writeGroup(G);
  }
  function actBtn(text, cls, fn) { const b = document.createElement('button'); b.type = 'button'; b.className = 'pact' + (cls ? ' ' + cls : ''); b.textContent = text; b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); }); return b; }
  // кнопка, которую надо нажать дважды (кик, передача хоста)
  function confirmBtn(text, sure, cls, fn) {
    let armed = null;
    return actBtn(text, cls, (b) => {
      if (!armed) { b.textContent = sure; b.classList.add('armed'); armed = setTimeout(() => { armed = null; b.textContent = text; b.classList.remove('armed'); }, 2500); return; }
      clearTimeout(armed); fn();
    });
  }
  function renderPeople() {
    const pl = $('plist'); pl.innerHTML = '';
    const list = [...players.values()].sort((a, b) => ((b.role === 'owner') - (a.role === 'owner')) || (!!b.role - !!a.role));
    for (const p of list) {
      const r = document.createElement('div'); r.className = 'prow';
      const sw = document.createElement('i'); sw.className = 'sw'; sw.style.background = colorOf(p);
      if (p.avatar) { sw.className = 'sw ava'; sw.style.backgroundImage = `url(${p.avatar})`; sw.style.boxShadow = `0 0 0 2px ${colorOf(p)}`; }
      const b = document.createElement('b');
      if (p.login) { const a = document.createElement('a'); a.href = '/u/' + p.login; a.target = '_blank'; a.rel = 'noopener'; a.textContent = p.name; a.title = 'Профиль'; b.appendChild(a); b.append(p.id === me ? ' (ты)' : ''); }
      else b.textContent = p.name + (p.id === me ? ' (ты)' : '');
      r.append(sw, b);
      if (p.role) { const t = document.createElement('em'); t.className = 'role ' + p.role; t.textContent = ROLE[p.role]; r.appendChild(t); }
      pl.appendChild(r);
      // действия хоста над другими игроками
      if (myRole && p.id !== me && p.role !== 'owner') {
        const acts = document.createElement('div'); acts.className = 'pacts';
        if (!p.role) acts.appendChild(actBtn('Сделать хостом', '', () => send({ t: 'cohost', id: p.id, on: true })));
        else acts.appendChild(actBtn('Забрать хоста', '', () => send({ t: 'cohost', id: p.id, on: false })));
        if (myRole === 'owner' || !p.role) acts.appendChild(confirmBtn(myRole === 'owner' ? 'Передать комнату' : 'Отдать своего хоста', 'Точно? Ты перестанешь быть хостом', '', () => send({ t: 'transfer', id: p.id })));
        acts.appendChild(confirmBtn('Выгнать', 'Выгнать на 10 минут?', 'danger', () => send({ t: 'kick', id: p.id })));
        pl.appendChild(acts);
      }
    }
    // лимит игроков
    $('limit-row').hidden = !myRole && !maxPlayers;
    $('limit-val').textContent = maxPlayers ? `не больше ${maxPlayers}` : 'без ограничений';
    $('limit-ctl').hidden = !myRole;
    const sl = $('slist'); sl.innerHTML = '';
    const ent = Object.entries(stats).sort((a, b) => b[1] - a[1]);
    if (!ent.length) { const n = document.createElement('div'); n.className = 'note'; n.textContent = 'Пока никто ничего не соединил.'; sl.appendChild(n); }
    for (const [name, n] of ent.slice(0, 20)) {
      const r = document.createElement('div'); r.className = 'prow';
      const b = document.createElement('b'); b.textContent = name; const s2 = document.createElement('span'); s2.textContent = fmt(n);
      r.append(b, s2); sl.appendChild(r);
    }
  }
  $('limit-minus').onclick = () => send({ t: 'limit', n: maxPlayers ? (maxPlayers <= 2 ? 0 : maxPlayers - 1) : Math.max(2, players.size) });
  $('limit-plus').onclick = () => send({ t: 'limit', n: maxPlayers ? maxPlayers + 1 : Math.max(2, players.size) + 1 });
  $('limit-off').onclick = () => send({ t: 'limit', n: 0 });

  // ---------- управление ----------
  const board = $('board');
  const pointers = new Map();
  let dragging = null, panning = null, pinch = null;
  let lastMoveSent = 0, lastCursorSent = 0, pendingMove = null;
  let lastPointer = null;

  board.addEventListener('pointerdown', (e) => {
    if (!N) return;
    board.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    closePops();
    unlockAudio();
    if (pointers.size === 2 && !dragging) {
      panning = null;
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: cam.z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      return;
    }
    if (pointers.size > 1) return;
    if (e.button === 2) return;
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    const p = hitTest(wx, wy);
    if (p >= 0) {
      const gid = groupOf[p], G = groups.get(gid);
      if (G.holder && G.holder !== me) {
        const pl = players.get(G.holder); toast(pl ? `Этот кусок держит ${pl.name}` : 'Этот кусок сейчас занят');
        return;
      }
      dragging = { gid, pid: e.pointerId, ox: wx - G.x, oy: wy - G.y, sx: e.clientX, sy: e.clientY };
      G.holder = me; toTop(gid); writeGroup(G);
      send({ t: 'grab', g: gid });
      board.classList.add('grabbing');
    } else {
      panning = { pid: e.pointerId, x: e.clientX, y: e.clientY };
      board.classList.add('grabbing');
    }
  });
  board.addEventListener('pointermove', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
    const pt = pointers.get(e.pointerId);
    if (pt) { pt.x = e.clientX; pt.y = e.clientY; }
    const now = performance.now();
    if (now - lastCursorSent > 60 && N) { lastCursorSent = now; const [wx, wy] = toWorld(e.clientX, e.clientY); send({ t: 'cursor', x: +wx.toFixed(3), y: +wy.toFixed(3) }); }
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      cam.x -= (mx - pinch.mx) * dpr / cam.z; cam.y -= (my - pinch.my) * dpr / cam.z;
      zoomAt(mx, my, (pinch.z * d / pinch.d) / cam.z);
      pinch.mx = mx; pinch.my = my;
      return;
    }
    if (dragging && e.pointerId === dragging.pid) moveDragged(e.clientX, e.clientY);
    else if (panning && e.pointerId === panning.pid) {
      cam.x -= (e.clientX - panning.x) * dpr / cam.z; cam.y -= (e.clientY - panning.y) * dpr / cam.z;
      panning.x = e.clientX; panning.y = e.clientY; needs = true;
    }
  });
  const canRotate = () => meta && meta.mode === 'real';
  // поворот группы вокруг точки (px, py) на четверть оборота
  function turn(G, dir, px, py) {
    const k = dir > 0 ? 1 : 3;
    const [dx, dy] = rotv(k, G.x - px, G.y - py);
    G.x = px + dx; G.y = py + dy; G.rot = ((G.rot || 0) + k) & 3;
  }
  // повернуть то, что держим, или кусок под курсором
  function rotateAt(dir, cx, cy) {
    if (!canRotate()) { toast('Крутить кусочки можно в режиме «Реализм»'); return; }
    const [wx, wy] = toWorld(cx, cy);
    if (dragging) {
      const G = groups.get(dragging.gid); if (!G) return;
      turn(G, dir, wx, wy); dragging.ox = wx - G.x; dragging.oy = wy - G.y;
      writeGroup(G); sfx.turn();
      send({ t: 'move', g: dragging.gid, x: +G.x.toFixed(4), y: +G.y.toFixed(4), r: G.rot });
      return;
    }
    const p = hitTest(wx, wy); if (p < 0) return;
    const gid = groupOf[p], G = groups.get(gid);
    if (G.locked || (G.holder && G.holder !== me)) return;
    send({ t: 'grab', g: gid });
    turn(G, dir, wx, wy); toTop(gid); writeGroup(G); sfx.turn();
    send({ t: 'drop', g: gid, x: +G.x.toFixed(4), y: +G.y.toFixed(4), r: G.rot });
  }
  function moveDragged(cx, cy) {
    const G = groups.get(dragging.gid); if (!G) { dragging = null; return; }
    const [wx, wy] = toWorld(cx, cy);
    G.x = wx - dragging.ox; G.y = wy - dragging.oy;
    writeGroup(G);
    const now = performance.now();
    if (now - lastMoveSent > 40) { lastMoveSent = now; send({ t: 'move', g: dragging.gid, x: +G.x.toFixed(4), y: +G.y.toFixed(4), r: G.rot || 0 }); }
  }
  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (dragging && e.pointerId === dragging.pid) {
      const G = groups.get(dragging.gid);
      if (G) send({ t: 'drop', g: dragging.gid, x: +G.x.toFixed(4), y: +G.y.toFixed(4), r: G.rot || 0 });
      dragging = null;
    }
    if (panning && e.pointerId === panning.pid) panning = null;
    if (!pointers.size) board.classList.remove('grabbing');
  }
  board.addEventListener('pointerup', endPointer);
  board.addEventListener('pointercancel', endPointer);
  board.addEventListener('contextmenu', (e) => e.preventDefault());
  board.addEventListener('dblclick', (e) => {
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    if (hitTest(wx, wy) < 0) send({ t: 'ping', x: +wx.toFixed(3), y: +wy.toFixed(3) });
    else if (S.dblRotate && canRotate()) rotateAt(1, e.clientX, e.clientY);
  });
  let wheelAcc = 0, wheelT = 0;
  board.addEventListener('wheel', (e) => {
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    // пока держишь кусок в реализме, колесо крутит его, а не масштаб
    if (dragging && S.wheelRotate && canRotate() && !e.ctrlKey) {
      wheelAcc += dy; const now = performance.now();
      if (Math.abs(wheelAcc) >= 40 && now - wheelT > 110) { rotateAt(wheelAcc > 0 ? 1 : -1, e.clientX, e.clientY); wheelAcc = 0; wheelT = now; }
      return;
    }
    if (e.ctrlKey || !e.shiftKey) zoomAt(e.clientX, e.clientY, Math.exp(-dy * 0.0015));
    if (dragging && lastPointer) moveDragged(lastPointer.x, lastPointer.y);
  }, { passive: false });

  // клавиши: действие -> код клавиши (e.code, не зависит от раскладки), меняются в настройках
  const ACTIONS = {
    hint: 'Подсказка, пока держишь', edges: 'Только края', fit: 'Весь стол', pic: 'Картинка-образец',
    rotCW: 'Повернуть по часовой', rotCCW: 'Повернуть против часовой', chat: 'Открыть чат',
    zoomIn: 'Приблизить', zoomOut: 'Отдалить', settings: 'Настройки',
  };
  let capture = null; // ждём новую клавишу для действия
  addEventListener('keydown', (e) => {
    if (capture) { e.preventDefault(); capture(e); return; }
    if (e.key === 'Escape') { closePops(); if (document.body.classList.contains('ui-edit')) setEdit(false); return; }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    const act = Object.keys(S.keys).find((a) => S.keys[a] && S.keys[a] === e.code);
    if (!act) return;
    e.preventDefault();
    const px = lastPointer ? lastPointer.x : innerWidth / 2, py = lastPointer ? lastPointer.y : innerHeight / 2;
    if (act === 'hint') { if (!hintHeld) { hintHeld = true; needs = true; } }
    else if (e.repeat) return;
    else if (act === 'zoomIn') zoomAt(innerWidth / 2, innerHeight / 2, 1.25);
    else if (act === 'zoomOut') zoomAt(innerWidth / 2, innerHeight / 2, 0.8);
    else if (act === 'fit') fit();
    else if (act === 'edges') $('edges').click();
    else if (act === 'pic') $('pic').click();
    else if (act === 'rotCW') rotateAt(1, px, py);
    else if (act === 'rotCCW') rotateAt(-1, px, py);
    else if (act === 'settings') togglePop('pop-settings');
    else if (act === 'chat') { $('chat').hidden = false; $('chat-btn').setAttribute('aria-pressed', 'true'); $('unread').hidden = true; $('chat-input').focus(); }
  });
  addEventListener('keyup', (e) => { if (e.code === S.keys.hint && hintHeld) { hintHeld = false; needs = true; } });
  addEventListener('blur', () => { if (hintHeld) { hintHeld = false; needs = true; } });

  // ---------- кнопки ----------
  $('zin').onclick = () => zoomAt(innerWidth / 2, innerHeight / 2, 1.35);
  $('zout').onclick = () => zoomAt(innerWidth / 2, innerHeight / 2, 1 / 1.35);
  $('fit').onclick = fit;
  let arrangeArmed = null;
  $('arrange').onclick = () => {
    if (!arrangeArmed) {
      toast('Нажми «Разложить» ещё раз: все свободные кусочки встанут рядами вокруг поля');
      $('arrange').setAttribute('aria-pressed', 'true');
      arrangeArmed = setTimeout(() => { arrangeArmed = null; $('arrange').setAttribute('aria-pressed', 'false'); }, 3000);
      return;
    }
    clearTimeout(arrangeArmed); arrangeArmed = null; $('arrange').setAttribute('aria-pressed', 'false');
    send({ t: 'arrange' });
  };
  $('edges').onclick = () => {
    edgeMode = !edgeMode; $('edges').setAttribute('aria-pressed', edgeMode);
    for (const G of groups.values()) writeGroup(G);
    toast(edgeMode ? 'Показаны только кусочки с краем' : 'Показаны все кусочки');
  };
  $('ghost').onclick = () => { ghost = !ghost; $('ghost').setAttribute('aria-pressed', ghost); needs = true; };
  $('pic').onclick = () => { const h = !$('preview').hidden; $('preview').hidden = h; $('pic').setAttribute('aria-pressed', !h); if (!h) closePops(); };
  $('set-btn').onclick = () => togglePop('pop-settings');
  $('chat-btn').onclick = () => { const h = !$('chat').hidden; $('chat').hidden = h; $('chat-btn').setAttribute('aria-pressed', !h); if (!h) { $('unread').hidden = true; $('chat-input').focus(); } };
  $('chat-form').addEventListener('submit', (e) => { e.preventDefault(); const t = $('chat-input').value.trim(); if (t) send({ t: 'chat', text: t }); $('chat-input').value = ''; });

  function closePops() { document.querySelectorAll('.pop').forEach((p) => { p.hidden = true; }); }
  function togglePop(id) { const el = $(id); const h = !el.hidden; closePops(); el.hidden = h; if (!h) { $('preview').hidden = true; $('pic').setAttribute('aria-pressed', 'false'); } if (id === 'pop-people') renderPeople(); }
  $('invite').onclick = () => {
    togglePop('pop-invite');
    $('invite-link').value = location.href;
    const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
    $('invite-note').className = 'note' + (local ? ' warn' : '');
    $('invite-note').textContent = local
      ? 'Это адрес только для твоего компьютера. Друзьям нужен адрес из окна сервера («в локальной сети») или ссылка туннеля, см. README.'
      : 'Отправь ссылку. Кто откроет, сразу попадёт к этому столу.';
  };
  $('copy').onclick = () => {
    const inp = $('invite-link');
    const ok = () => { $('copy').textContent = 'Скопировано'; setTimeout(() => { $('copy').textContent = 'Копировать'; }, 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(inp.value).then(ok, () => { inp.select(); });
    else { inp.select(); try { document.execCommand('copy'); ok(); } catch (e) {} }
  };
  $('done-close').onclick = () => { $('ov-done').hidden = true; };

  // ---------- чат и тосты ----------
  function addMsg(m) {
    const d = document.createElement('div'); d.className = 'm';
    const b = document.createElement('b'); b.textContent = m.name; b.style.color = colorOf(m);
    const s = document.createElement('span'); s.textContent = m.text;
    d.append(b, s); pushMsg(d);
    if ($('chat').hidden) { $('unread').hidden = false; if (m.id !== me && S.chatToasts) toast(m.name + ': ' + m.text); }
    if (m.id !== me) sfx.chat();
  }
  function addSys(text) { const d = document.createElement('div'); d.className = 'sys'; d.textContent = text; pushMsg(d); if ($('chat').hidden && S.chatToasts) toast(text); }
  function pushMsg(el) { const box = $('msgs'); box.appendChild(el); while (box.children.length > 80) box.firstChild.remove(); box.scrollTop = box.scrollHeight; }
  function toast(text) {
    const t = document.createElement('div'); t.className = 'toast chip'; t.textContent = text;
    $('toasts').appendChild(t); while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
    setTimeout(() => t.remove(), 2600);
  }

  // ---------- звук ----------
  // Звуки синтезируются на лету. Идея: металлический ангар. Короткий глухой стук картона,
  // за ним едва слышное эхо пустого помещения. Всё тихо, громкость в настройках.
  let actx = null;
  function unlockAudio() { if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); sfx.init(); } catch (e) {} } if (actx && actx.state === 'suspended') actx.resume(); }
  const sfx = (() => {
    let master, wet, dry;
    // импульс «ангара»: тёмное затухание и редкие отражения от металлических стен
    function hall() {
      const len = Math.floor(actx.sampleRate * 1.6), buf = actx.createBuffer(2, len, actx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch); let lp = 0;
        for (let i = 0; i < len; i++) { lp += ((Math.random() * 2 - 1) - lp) * 0.18; d[i] = lp * Math.pow(1 - i / len, 3.2) * 0.9; }
        for (const ms of [23, 41, 67, 97, 131]) { const k = Math.floor(actx.sampleRate * ms / 1000) + ch * 7; if (k < len) d[k] += 0.35 * (1 - ms / 200); }
      }
      return buf;
    }
    function init() {
      master = actx.createGain(); master.connect(actx.destination);
      dry = actx.createGain(); dry.connect(master);
      const conv = actx.createConvolver(); conv.buffer = hall();
      wet = actx.createGain(); wet.gain.value = 0.22;
      const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
      wet.connect(lp).connect(conv).connect(master);
      setVolume();
    }
    function setVolume() { if (master) master.gain.value = S.vol * S.vol * 0.55; }
    const ok = (mine) => actx && master && S.vol > 0 && (mine || S.others);
    const out = (node) => { node.connect(dry); node.connect(wet); };
    // глухой стук: короткий шум через полосовой фильтр и низкое «тук»
    function knock(t, freq, q, gain, len, body) {
      const n = Math.floor(actx.sampleRate * len), buf = actx.createBuffer(1, n, actx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 4);
      const src = actx.createBufferSource(); src.buffer = buf;
      const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
      const g = actx.createGain(); g.gain.value = gain;
      src.connect(f).connect(g); out(g); src.start(t);
      if (body) {
        const o = actx.createOscillator(), og = actx.createGain();
        o.type = 'sine'; o.frequency.setValueAtTime(body * 1.6, t); o.frequency.exponentialRampToValueAtTime(body, t + 0.03);
        og.gain.setValueAtTime(gain * 0.9, t); og.gain.exponentialRampToValueAtTime(0.0005, t + 0.09);
        o.connect(og); out(og); o.start(t); o.stop(t + 0.1);
      }
    }
    // тихий металлический призвук, как если задеть стойку
    function ring(t, freq, gain, dur) {
      const o = actx.createOscillator(), o2 = actx.createOscillator(), g = actx.createGain(), g2 = actx.createGain();
      o.frequency.value = freq; o2.frequency.value = freq * 2.76; g2.gain.value = 0.3;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); o2.connect(g2).connect(g); out(g);
      o.start(t); o2.start(t); o.stop(t + dur); o2.stop(t + dur);
    }
    const jit = () => 0.94 + Math.random() * 0.12;
    return {
      init, setVolume,
      snap(mine) { if (!ok(mine)) return; const t = actx.currentTime, k = mine ? 1 : 0.45; knock(t, 900 * jit(), 1.4, 0.8 * k, 0.035, 120 * jit()); },
      lock(mine) { if (!ok(mine)) return; const t = actx.currentTime, k = mine ? 1 : 0.45; knock(t, 700 * jit(), 1.2, 0.7 * k, 0.04, 95); knock(t + 0.055, 1500 * jit(), 2, 0.35 * k, 0.02, 0); ring(t + 0.055, 1180 * jit(), 0.05 * k, 0.5); },
      chat() { if (!ok(false)) return; knock(actx.currentTime, 3200, 3, 0.25, 0.012, 0); },
      turn() { if (!ok(true)) return; knock(actx.currentTime, 1900, 2.5, 0.22, 0.018, 0); },
      ping(mine) { if (!ok(mine)) return; ring(actx.currentTime, 660, 0.09, 0.9); },
      done() { if (!ok(true)) return; const t = actx.currentTime; [[0, 220], [0.14, 330], [0.28, 440], [0.42, 587]].forEach(([dt, f]) => ring(t + dt, f, 0.08, 1.8)); },
    };
  })();

  // ---------- финал ----------
  const confetti = [];
  function celebrate() {
    const ent = Object.entries(stats).sort((a, b) => b[1] - a[1]);
    $('done-text').textContent = `${fmt(N)} ${plural(N, 'кусочек', 'кусочка', 'кусочков')} на своих местах. Кто сколько соединил:`;
    const list = $('done-list'); list.innerHTML = '';
    ent.slice(0, 10).forEach(([name, n], i) => {
      const r = document.createElement('div'); r.className = 'prow';
      const b = document.createElement('b'); b.textContent = (i === 0 ? '🏆 ' : `${i + 1}. `) + name; const s = document.createElement('span'); s.textContent = fmt(n);
      r.append(b, s); list.appendChild(r);
    });
    $('ov-done').hidden = false;
    for (let i = 0; i < 220; i++) confetti.push({ x: Math.random() * W, y: -Math.random() * H * 0.5, vx: (Math.random() - 0.5) * 4 * dpr, vy: (2 + Math.random() * 4) * dpr, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: PCOL[i % 12], s: (4 + Math.random() * 6) * dpr });
    sfx.done();
    fit();
  }

  // ---------- кадр ----------
  function frame() {
    requestAnimationFrame(frame);
    const now = performance.now();
    // плавное движение чужих кусков
    for (const gid of remoteMoving) {
      const G = groups.get(gid); if (!G) { remoteMoving.delete(gid); continue; }
      G.x += (G.tx - G.x) * 0.45; G.y += (G.ty - G.y) * 0.45;
      if (Math.abs(G.tx - G.x) < 0.001 && Math.abs(G.ty - G.y) < 0.001) { G.x = G.tx; G.y = G.ty; remoteMoving.delete(gid); }
      writeGroup(G);
    }
    for (const c of cursors.values()) {
      if (Math.abs(c.tx - c.x) > 0.001 || Math.abs(c.ty - c.y) > 0.001) { c.x += (c.tx - c.x) * 0.35; c.y += (c.ty - c.y) * 0.35; needs = true; }
    }
    // автопрокрутка у края экрана, когда тащишь кусок
    if (dragging && lastPointer) {
      const m = 36, sp = 9 * dpr / cam.z; let dx = 0, dy = 0;
      if (lastPointer.x < m) dx = -sp; else if (lastPointer.x > innerWidth - m) dx = sp;
      if (lastPointer.y < m) dy = -sp; else if (lastPointer.y > innerHeight - m) dy = sp;
      if (dx || dy) { cam.x += dx; cam.y += dy; moveDragged(lastPointer.x, lastPointer.y); }
    }
    if (pings.length || confetti.length) needs = true;
    for (const c of cursors.values()) { const age = now - c.t; if (age > 9000 && age < 12500) { needs = true; break; } }
    if (!needs || !texReady || !N) return;
    needs = false;
    draw(now);
  }

  function draw(now) {
    gl.viewport(0, 0, W, H);
    bgIdx = Math.max(0, Math.min(BGS.length - 1, S.bg | 0));
    const bg = hex2rgb(BGS[bgIdx].bg);
    gl.clearColor(bg[0], bg[1], bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    // поле сборки
    gl.disable(gl.BLEND);
    gl.useProgram(B.p); unbindPieces(); bindQuad();
    gl.uniform2f(B.u.uCam, cam.x, cam.y); gl.uniform1f(B.u.uZoom, cam.z); gl.uniform2f(B.u.uRes, W, H);
    gl.uniform4f(B.u.uRect, 0, 0, cols, rows); gl.uniform3fv(B.u.uBoard, hex2rgb(BGS[bgIdx].board)); gl.uniform1f(B.u.uGhost, ghost || hintHeld ? S.hint : 0);
    gl.uniform1i(B.u.uTex, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // кусочки
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(P.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, ibuf);
    if (fullUpload) { gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst); fullUpload = false; dLo = Infinity; dHi = -1; }
    else if (dHi >= dLo) { gl.bufferSubData(gl.ARRAY_BUFFER, dLo * S4, inst.subarray(dLo * ST, (dHi + 1) * ST)); dLo = Infinity; dHi = -1; }
    gl.uniform2f(P.u.uCam, cam.x, cam.y); gl.uniform1f(P.u.uZoom, cam.z); gl.uniform2f(P.u.uRes, W, H); gl.uniform2f(P.u.uGrid, cols, rows);
    gl.uniform1i(P.u.uTex, 0);
    const colors = new Float32Array(13 * 3);
    PCOL.forEach((h, i) => colors.set(hex2rgb(h), i * 3));
    for (const pl of players.values()) colors.set(hex2rgb(colorOf(pl)), ((pl.slot || 0) % 12) * 3);
    colors.set([1, 1, 1], 36);
    gl.uniform1f(P.u.uStyle, STYLE[S.texture] !== undefined ? STYLE[S.texture] : 1);
    gl.uniform3fv(P.u.uColors, colors);
    bindPieces();
    drawInstanced(N);
    unbindPieces();
    drawOverlay(now);
  }

  function drawOverlay(now) {
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, W, H);
    const sx = (x) => (x - cam.x) * cam.z, sy = (y) => (y - cam.y) * cam.z;
    // рамка поля
    const light = BGS[bgIdx].name === 'Бумага';
    octx.strokeStyle = light ? '#0000004d' : '#ffffff40'; octx.lineWidth = 1.5 * dpr; octx.setLineDash([8 * dpr, 6 * dpr]);
    octx.strokeRect(sx(0), sy(0), cols * cam.z, rows * cam.z); octx.setLineDash([]);
    // отметки
    for (let i = pings.length - 1; i >= 0; i--) {
      const pg = pings[i], age = (now - pg.t) / 1600;
      if (age > 1) { pings.splice(i, 1); continue; }
      const pl = players.get(pg.id), col = pl ? colorOf(pl) : '#fff';
      octx.strokeStyle = col; octx.globalAlpha = 1 - age; octx.lineWidth = 3 * dpr;
      for (const k of [0, 0.3]) { const a = Math.max(0, age - k); octx.beginPath(); octx.arc(sx(pg.x), sy(pg.y), (10 + a * 60) * dpr, 0, Math.PI * 2); octx.stroke(); }
      octx.globalAlpha = 1;
    }
    // курсоры друзей
    octx.font = `700 ${12 * dpr}px Manrope, system-ui, sans-serif`;
    for (const [id, c] of cursors) {
      const pl = players.get(id); if (!pl || id === me || !S.cursors) continue;
      const age = now - c.t; if (age > 12000) continue;
      const x = sx(c.x), y = sy(c.y), col = colorOf(pl), cz = S.cursorSize * dpr;
      octx.globalAlpha = age > 9000 ? 1 - (age - 9000) / 3000 : 1;
      octx.fillStyle = col; octx.strokeStyle = '#0008'; octx.lineWidth = 1.2 * dpr;
      octx.beginPath(); octx.moveTo(x, y); octx.lineTo(x + 4 * cz, y + 16 * cz); octx.lineTo(x + 7.5 * cz, y + 9.5 * cz); octx.lineTo(x + 14 * cz, y + 8 * cz); octx.closePath(); octx.fill(); octx.stroke();
      if (S.names) {
        const tw = octx.measureText(pl.name).width;
        octx.fillRect(x + 12 * cz, y + 14 * cz, tw + 12 * dpr, 18 * dpr);
        octx.fillStyle = '#111'; octx.fillText(pl.name, x + 12 * cz + 6 * dpr, y + 14 * cz + 13 * dpr);
      }
      octx.globalAlpha = 1;
    }
    // конфетти
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i]; c.x += c.vx; c.y += c.vy; c.vy += 0.05 * dpr; c.r += c.vr;
      if (c.y > H + 20) { confetti.splice(i, 1); continue; }
      octx.save(); octx.translate(c.x, c.y); octx.rotate(c.r); octx.fillStyle = c.c; octx.fillRect(-c.s / 2, -c.s / 4, c.s, c.s / 2); octx.restore();
    }
  }

  // ---------- старт ----------
  let texPromise;
  async function start() {
    let info;
    try {
      const res = await fetch('/api/rooms/' + roomId);
      if (!res.ok) throw new Error('Комната не найдена');
      info = await res.json();
    } catch (e) { $('load-text').innerHTML = ''; $('load-text').append(e.message + '. '); const a = document.createElement('a'); a.href = '/'; a.textContent = 'В лобби'; $('load-text').append(a); return; }
    $('name').textContent = info.name;
    $('preview-img').src = '/img/' + info.image;
    texPromise = loadTexture('/img/' + info.image);
    texPromise.catch((e) => { $('load-text').textContent = e.message; });
    // аккаунт: ник, цвет и настройки из профиля, имя спрашивать не нужно
    try { const r = await fetch('/api/me', { cache: 'no-store' }); account = (await r.json()).user; } catch (e) {}
    if (account) { myName = account.nick; if (account.settings) S = loadSettings(account.settings); }
    applySettings();
    const go = () => { $('ov-name').hidden = true; $('ov-load').hidden = false; $('load-text').textContent = `Раскладываем ${fmt(info.pieces)} ${plural(info.pieces, 'кусочек', 'кусочка', 'кусочков')}…`; connect(); };
    if (!myName) {
      $('name-login').hidden = false;
      $('name-login-a').href = '/profile?next=' + encodeURIComponent(location.pathname);
      $('ov-load').hidden = true; $('ov-name').hidden = false;
      $('name-thumb').src = '/img/' + info.thumb;
      $('name-title').textContent = info.name;
      $('name-input').focus();
      $('name-form').addEventListener('submit', (e) => { e.preventDefault(); myName = $('name-input').value.trim().slice(0, 24); if (!myName) return; store.set('pa_name', myName); unlockAudio(); go(); });
    } else go();
    if (store.get('pa_help_seen')) $('help').hidden = true;
    setTimeout(() => { $('help').hidden = true; store.set('pa_help_seen', '1'); }, 15000);
    requestAnimationFrame(frame);
  }
  // ---------- панель настроек и раскладка интерфейса ----------
  ROOMUI(window.__roomApi = {
    get S() { return S; }, set S(v) { S = v; }, DEF, BGS, ACTIONS, sfx, unlockAudio, saveSettings, toast, closePops,
    redraw: () => { needs = true; }, rewriteAll: () => { for (const G of groups.values()) writeGroup(G); },
    startCapture: (fn) => { capture = fn; }, stopCapture: () => { capture = null; }, isAccount: () => !!account,
  });
  function applySettings() { window.__roomApi.apply(); }
  function setEdit(on) { window.__roomApi.setEdit(on); }
  start();
})();
