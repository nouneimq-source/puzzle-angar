// Лобби: выбор картинки, количество кусочков, создание комнаты.
// Окно создания разрезано на 4 куска пазла. У каждого куска своя копия окна (roots),
// а состояние общее: любое действие в любом куске применяется ко всем копиям.
(function () {
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => n.toLocaleString('ru-RU');
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

  // ---------- имя и аккаунт ----------
  const ANIMALS = ['Енот', 'Барсук', 'Лис', 'Сова', 'Кот', 'Ёж', 'Выдра', 'Пингвин', 'Панда', 'Капибара', 'Хомяк', 'Лемур'];
  let nick = store.get('pa_name');
  if (!nick) { nick = ANIMALS[(Math.random() * ANIMALS.length) | 0] + '-' + (10 + ((Math.random() * 90) | 0)); store.set('pa_name', nick); }
  $('nick').value = nick;
  // секретный ключ браузера: по нему сервер узнаёт создателя комнаты (главного хоста)
  let uid = store.get('pa_uid');
  if (!/^[a-f0-9]{32}$/.test(uid || '')) { uid = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); store.set('pa_uid', uid); }
  $('nick').addEventListener('change', () => { const v = $('nick').value.trim(); if (v) store.set('pa_name', v); });
  fetch('/api/me', { cache: 'no-store' }).then((r) => r.json()).then(({ user }) => {
    if (!user) return;
    $('guest').hidden = true;
    $('me-link').hidden = false;
    $('me-nick').textContent = user.nick;
    const av = $('me-ava'); av.style.background = user.color;
    if (user.avatar) { av.style.backgroundImage = `url(${user.avatar})`; av.textContent = ''; } else av.textContent = (user.nick[0] || '?').toUpperCase();
  }).catch(() => {});

  // ---------- копии окна ----------
  const tpl = $('card-tpl').content.firstElementChild;
  const roots = [0, 1, 2, 3].map(() => tpl.cloneNode(true));
  const Q = (k) => roots.map((r) => r.querySelector(`[data-k="${k}"]`)).filter(Boolean);
  const QA = (sel) => roots.flatMap((r) => [...r.querySelectorAll(sel)]);
  const each = (k, fn) => Q(k).forEach(fn);
  const text = (k, t) => each(k, (e) => { e.textContent = t; });
  const hint = (t) => text('create-hint', t);

  // ---------- состояние ----------
  let source = null; // { kind, name, aspect, draw(w,h)->canvas, maxSide, el?, srcW?, srcH? }
  let count = 500;
  let mode = store.get('pa_mode') === 'real' ? 'real' : 'normal';
  let tab = 'upload';
  let selTile = null;
  let nameTouched = false;

  function renderTabs() {
    QA('.tab').forEach((t) => t.setAttribute('aria-selected', t.dataset.tab === tab));
    QA('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
  }
  function renderMode() { QA('.mode-opt').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode)); }
  function renderSel() { QA('.tile').forEach((t) => t.setAttribute('aria-pressed', t.dataset.id === selTile)); }

  // источник из картинки/canvas: центрированная обрезка под пропорции сетки
  function imageSource(name, el, iw, ih, extra) {
    return Object.assign({
      kind: 'upload', name, aspect: iw / ih, srcW: iw, srcH: ih, el,
      draw(w, h) {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
        const a = w / h, ia = iw / ih;
        let sw = iw, sh = ih, sx = 0, sy = 0;
        if (ia > a) { sw = sh * a; sx = (iw - sw) / 2; } else { sh = sw / a; sy = (ih - sh) / 2; }
        ctx.drawImage(el, sx, sy, sw, sh, 0, 0, w, h);
        return c;
      }
    }, extra);
  }

  function loadFile(file) {
    if (!file || !file.type.startsWith('image/')) { hint('Это не картинка. Подойдут JPG, PNG или WebP.'); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const base = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Моя картинка';
      each('drop-img', (e) => { e.src = url; e.hidden = false; });
      each('drop', (e) => e.classList.add('has')); each('upload-row', (e) => e.classList.add('has'));
      text('drop-title', 'Другое фото');
      text('drop-sub', `${img.naturalWidth}×${img.naturalHeight}. Нажми или перетащи новое`);
      selTile = null; renderSel();
      setSource(imageSource(base, img, img.naturalWidth, img.naturalHeight));
    };
    img.onerror = () => hint('Не получилось открыть картинку. Попробуй другой файл.');
    img.src = url;
  }
  document.addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    if (f) { tab = 'upload'; renderTabs(); loadFile(f); }
  });

  // ---------- галерея ----------
  const GROUPS = [['countries', 'Страны'], ['food', 'Еда'], ['patterns', 'Узоры']];
  let group = store.get('pa_group') || 'countries';
  if (!GROUPS.some(([g]) => g === group)) group = 'countries';
  function showGroup(g) {
    group = g; store.set('pa_group', g);
    QA('[data-k="groups"] button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.g === g));
    QA('[data-k="tiles-gallery"] .tile').forEach((t) => { t.hidden = t.dataset.group !== g; });
    each('tiles-gallery', (e) => { e.scrollTop = 0; });
  }
  function setCredit(ph) {
    each('credit', (cr) => {
      if (!ph) { cr.hidden = true; return; }
      cr.hidden = false; cr.textContent = '';
      cr.append([ph.title && `«${ph.title}»`, ph.author, ph.license === 'CC0' ? 'лицензия CC0' : ph.license].filter(Boolean).join(', ') + '. ');
      const a = mk('a', '', 'Источник'); a.href = ph.page; a.target = '_blank'; a.rel = 'noopener'; cr.append(a);
    });
  }
  function choosePattern(tag, item) {
    selTile = tag + ':' + item.id; renderSel(); setCredit(null);
    setSource({ kind: tag, name: item.name, aspect: 3 / 2, maxSide: item.id === 'mandel' ? 2400 : (item.id === 'noise' || item.id === 'sand' ? 3600 : 6144), draw: (w, h) => Gallery.render(item, w, h) });
  }
  function choosePhoto(ph) {
    const id = 'ph:' + ph.id; selTile = id; renderSel(); setCredit(ph);
    hint('Загружаем фото…');
    const img = new Image();
    img.onload = () => { if (selTile === id) setSource(imageSource(ph.name, img, img.naturalWidth, img.naturalHeight, { kind: ph.group })); };
    img.onerror = () => hint('Фото не загрузилось. Проверь интернет и нажми ещё раз.');
    img.src = `/photos/${ph.group}/${ph.id}.jpg`;
  }
  // плитки: узоры рисуем один раз и копируем картинку в каждую копию окна
  function buildTiles() {
    const pre = {};
    for (const item of Gallery.items) pre[item.id] = Gallery.render(item, 240, 160);
    for (const r of roots) {
      const gal = r.querySelector('[data-k="tiles-gallery"]'), dk = r.querySelector('[data-k="tiles-darklay"]');
      for (const ph of window.Photos || []) {
        const b = mk('button', 'tile'); b.type = 'button'; b.dataset.group = ph.group; b.dataset.id = 'ph:' + ph.id;
        const im = mk('img'); im.loading = 'lazy'; im.alt = ''; im.src = `/photos/${ph.group}/${ph.id}-t.jpg`;
        b.append(im, mk('span', '', ph.name));
        b.addEventListener('click', () => choosePhoto(ph));
        gal.appendChild(b);
      }
      for (const item of Gallery.items) {
        const b = mk('button', 'tile'); b.type = 'button'; b.dataset.id = item.tag + ':' + item.id;
        if (item.tag === 'gallery') b.dataset.group = 'patterns';
        const c = mk('canvas'); c.width = 240; c.height = 160; c.getContext('2d').drawImage(pre[item.id], 0, 0);
        b.append(c, mk('span', '', item.name));
        if (item.level) b.appendChild(mk('i', '', item.level));
        b.addEventListener('click', () => choosePattern(item.tag, item));
        (item.tag === 'darklay' ? dk : gal).appendChild(b);
      }
      const gr = r.querySelector('[data-k="groups"]');
      for (const [g, name] of GROUPS) { const b = mk('button', '', name); b.type = 'button'; b.dataset.g = g; b.addEventListener('click', () => showGroup(g)); gr.appendChild(b); }
    }
    showGroup(group); renderSel();
  }

  // ---------- улучшение до 2K ----------
  function showEnhance() {
    for (const r of roots) {
      const box = r.querySelector('[data-k="enhance"]');
      if (!source || !source.el) { box.hidden = true; continue; }
      const home = r.querySelector(source.kind === 'upload' ? '[data-k="upload-row"]' : '[data-k="enhance-slot"]');
      if (box.parentNode !== home) home.appendChild(box);
      box.hidden = false;
    }
    if (!source || !source.el) return;
    const p = source.hd ? null : Upscale.plan(source.srcW, source.srcH);
    each('enhance', (b) => b.classList.toggle('done', !!source.hd));
    if (source.hd) {
      text('enhance-title', 'Улучшено до 2K');
      text('enhance-info', `Было ${source.hd}, стало ${source.srcW}×${source.srcH}. Нейросеть дорисовала детали, пазл соберётся в этом качестве.`);
      each('enhance-btn', (b) => { b.textContent = 'Вернуть оригинал'; b.hidden = false; });
    } else if (!p) {
      text('enhance-title', 'Качество хорошее');
      text('enhance-info', `${source.srcW}×${source.srcH}, это уже 2K или больше. Улучшать не нужно.`);
      each('enhance-btn', (b) => { b.hidden = true; });
    } else {
      text('enhance-title', 'Улучшить до 2K');
      text('enhance-info', `Сейчас ${source.srcW}×${source.srcH}. Нейросеть увеличит до ${p.ow}×${p.oh} прямо в браузере, кусочки будут чётче.`);
      each('enhance-btn', (b) => { b.textContent = 'Улучшить'; b.hidden = false; });
    }
  }
  let cancelEnhance = false;
  $('busy-cancel').addEventListener('click', () => { cancelEnhance = true; $('busy-text').textContent = 'Останавливаем…'; });
  async function enhance() {
    if (!source || !source.el) return;
    if (source.hd) { setSource(source.orig); return; }
    const orig = source;
    cancelEnhance = false;
    $('busy').hidden = false; $('busy-bar').hidden = false; $('busy-cancel').hidden = false;
    $('busy-fill').style.width = '0';
    try {
      const c = await Upscale.run(orig.el, orig.srcW, orig.srcH, (f, t) => {
        $('busy-fill').style.width = (f * 100).toFixed(1) + '%';
        if (!cancelEnhance) $('busy-text').textContent = t;
      }, () => cancelEnhance);
      if (source !== orig) return; // пока считали, выбрали другую картинку
      setSource(imageSource(orig.name, c, c.width, c.height, { hd: `${orig.srcW}×${orig.srcH}`, orig, kind: orig.kind }));
      hint('Фото улучшено до 2K. Создай комнату и отправь ссылку друзьям.');
    } catch (e) {
      if (e.message !== 'cancel') hint('Не получилось улучшить фото: ' + e.message + '. Можно собирать и так.');
    } finally {
      $('busy').hidden = true; $('busy-bar').hidden = true; $('busy-cancel').hidden = true;
      $('busy-text').textContent = 'Режем картинку…';
    }
  }

  let srcSeq = 0;
  function setSource(s) {
    source = s; s.seq = s.seq || ++srcSeq;
    if (!nameTouched) each('room-name', (e) => { e.value = s.name; });
    each('create', (b) => { b.disabled = false; });
    hint(s.kind === 'darklay' ? 'Darklay. Удачи, она понадобится.' : 'Готово. Создай комнату и отправь ссылку друзьям.');
    if (s.kind === 'darklay' || s.kind === 'gallery') setCredit(null);
    showEnhance();
    update();
  }

  // ---------- количество кусочков ----------
  const MIN = 6, MAX = 100000;
  const toCount = (v) => Math.round(MIN * Math.pow(MAX / MIN, v / 1000));
  const toRange = (n) => Math.round(1000 * Math.log(n / MIN) / Math.log(MAX / MIN));
  const PRESETS = [6, 24, 100, 300, 500, 1000, 2000, 5000, 10000, 50000, 100000];
  for (const r of roots) {
    const box = r.querySelector('[data-k="presets"]');
    for (const p of PRESETS) { const b = mk('button', '', fmt(p)); b.type = 'button'; b.dataset.n = p; b.dataset.act = 'preset'; box.appendChild(b); }
  }
  each('range', (e) => { e.value = toRange(count); });
  function targetSide(n) { return n <= 2000 ? 3072 : n <= 20000 ? 4096 : 6144; }

  function update() {
    const aspect = source ? source.aspect : 3 / 2;
    const g = PG.gridFor(count, aspect);
    each('count-big', (e) => { e.textContent = ''; e.append(fmt(g.count)); e.appendChild(mk('small', '', `шт., ${g.cols} × ${g.rows}`)); });
    QA('[data-k="presets"] button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.n === count));
    let side = targetSide(g.count);
    if (source && source.hd) side = Math.max(side, Upscale.TARGET);
    if (source && source.srcW) side = Math.min(side, Math.max(source.srcW, source.srcH));
    if (source && source.maxSide) side = Math.min(side, source.maxSide);
    const px = Math.round(side / Math.max(g.cols, g.rows));
    const tiny = source && px < 12;
    each('count-hint', (h) => {
      h.className = 'hint' + (g.count > 20000 || tiny ? ' warn' : '');
      h.textContent = tiny ? `Кусочки по ${px} px: картинка станет мозаикой. Возьми меньше кусочков или картинку побольше.` : (g.count > 20000 ? 'Огромный пазл, лучше собирать с компьютера.' : '');
    });
  }

  // ---------- создание комнаты ----------
  async function create() {
    if (!source) return;
    const g = PG.gridFor(count, source.aspect);
    let side = targetSide(g.count);
    if (source.hd) side = Math.max(side, Upscale.TARGET);
    if (source.srcW) side = Math.min(side, Math.max(source.srcW, source.srcH));
    if (source.maxSide) side = Math.min(side, source.maxSide);
    let W = g.cols >= g.rows ? side : Math.round(side * g.cols / g.rows);
    let H = g.cols >= g.rows ? Math.round(side * g.rows / g.cols) : side;
    // Safari на iPhone не создаёт canvas больше ~16 млн пикселей
    const MAXPX = 16000000;
    if (W * H > MAXPX) { const k = Math.sqrt(MAXPX / (W * H)); W = Math.floor(W * k); H = Math.floor(H * k); }
    $('busy').hidden = false; $('busy-text').textContent = 'Режем картинку…';
    await new Promise((r) => setTimeout(r, 50));
    try {
      const full = source.draw(W, H);
      const image = full.toDataURL('image/jpeg', 0.9);
      if (!image || image.length < 100) throw new Error('браузер не смог подготовить картинку, попробуй меньше кусочков');
      const tw = 480, th = Math.round(480 * H / W);
      const t = document.createElement('canvas'); t.width = tw; t.height = th;
      t.getContext('2d').drawImage(full, 0, 0, tw, th);
      const thumb = t.toDataURL('image/jpeg', 0.8);
      $('busy-text').textContent = 'Загружаем в ангар…';
      const name = Q('room-name')[0].value.trim() || source.name;
      const res = await fetch('/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, cols: g.cols, rows: g.rows, image, thumb, kind: source.kind, mode, uid }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      if (data.key) { const keys = roomKeys(); keys[data.id] = data.key; store.set('pa-keys', JSON.stringify(keys)); }
      location.href = '/r/' + data.id;
    } catch (e) {
      $('busy').hidden = true;
      hint('Не удалось создать комнату: ' + e.message);
    }
  }
  function roomKeys() { try { return JSON.parse(store.get('pa-keys') || '{}') || {}; } catch (e) { return {}; } }

  // ---------- события: из любой копии ----------
  for (const r of roots) {
    r.addEventListener('click', (e) => {
      const t = e.target.closest('[data-act]'); if (!t) return;
      const act = t.dataset.act;
      if (act === 'tab') { tab = t.dataset.tab; renderTabs(); }
      else if (act === 'mode') { mode = t.dataset.mode; store.set('pa_mode', mode); renderMode(); }
      else if (act === 'preset') { count = +t.dataset.n; each('range', (x) => { x.value = toRange(count); }); update(); }
      else if (act === 'enhance') enhance();
      else if (act === 'create') create();
    });
    r.addEventListener('input', (e) => {
      const k = e.target.dataset.k;
      if (k === 'range') { count = toCount(+e.target.value); each('range', (x) => { if (x !== e.target) x.value = e.target.value; }); update(); }
      else if (k === 'room-name') { nameTouched = true; each('room-name', (x) => { if (x !== e.target) x.value = e.target.value; }); }
    });
    r.addEventListener('change', (e) => { if (e.target.dataset.k === 'file') { loadFile(e.target.files[0]); e.target.value = ''; } });
    r.addEventListener('keydown', (e) => { if (e.target.dataset.k === 'room-name' && e.key === 'Enter') create(); });
    const drop = r.querySelector('[data-k="drop"]');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); each('drop', (d) => d.classList.add('over')); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); each('drop', (d) => d.classList.remove('over')); }));
    drop.addEventListener('drop', (e) => loadFile(e.dataTransfer.files[0]));
    // прокрутка списка плиток одинаковая во всех копиях
    r.querySelectorAll('.tiles').forEach((tl) => tl.addEventListener('scroll', () => {
      const k = tl.dataset.k; each(k, (x) => { if (x !== tl && Math.abs(x.scrollTop - tl.scrollTop) > 1) x.scrollTop = tl.scrollTop; });
    }, { passive: true }));
  }

  renderTabs(); renderMode(); update();

  // ---------- пазлы меню ----------
  PuzzleMenu.create($('card-puzzle'), (i) => roots[i], { cols: 2, rows: 2, seed: 41, tab: 26, noTouchDrag: true, big: true });
  PuzzleMenu.create($('title-puzzle'), () => $('title-tpl').content.firstElementChild.cloneNode(true), {
    cols: 6, rows: 2, seed: 17, dragAll: true, dblScatter: true, onAssembled: () => PuzzleMenu.chime(),
  });
  // пасхалка: значок Discord из 9 кусочков. Ссылку на сервер вписать сюда.
  const DISCORD_URL = '';
  const eggHost = mk('div', 'egg pz-drag'); const eggNote = mk('div', 'egg-note');
  $('eggs-left').append(eggHost, eggNote);
  PuzzleMenu.create(eggHost, () => $('egg-discord-tpl').content.firstElementChild.cloneNode(true), {
    cols: 3, rows: 3, seed: 5, tab: 7, dragAll: true, dblScatter: true,
    onClick: () => { if (DISCORD_URL) open(DISCORD_URL, '_blank', 'noopener'); else eggNote.textContent = 'Сервер в Discord скоро откроется'; },
    onAssembled: () => { PuzzleMenu.chime(); eggHost.classList.remove('glow'); void eggHost.offsetWidth; eggHost.classList.add('glow'); eggNote.textContent = 'Собрал! Пасхалка найдена'; },
  });

  // плитки рисуем после первой отрисовки страницы
  requestAnimationFrame(() => setTimeout(buildTiles, 30));
})();
