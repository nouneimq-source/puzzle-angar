// Лобби: выбор картинки, количество кусочков, создание комнаты
(function () {
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => n.toLocaleString('ru-RU');
  const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

  // ---------- имя ----------
  const ANIMALS = ['Енот', 'Барсук', 'Лис', 'Сова', 'Кот', 'Ёж', 'Выдра', 'Пингвин', 'Панда', 'Капибара', 'Хомяк', 'Лемур'];
  let nick = store.get('pa_name');
  if (!nick) { nick = ANIMALS[(Math.random() * ANIMALS.length) | 0] + '-' + (10 + ((Math.random() * 90) | 0)); store.set('pa_name', nick); }
  $('nick').value = nick;
  // секретный ключ браузера: по нему сервер узнаёт создателя комнаты (главного хоста)
  let uid = store.get('pa_uid');
  if (!/^[a-f0-9]{32}$/.test(uid || '')) { uid = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''); store.set('pa_uid', uid); }
  $('nick').addEventListener('change', () => { const v = $('nick').value.trim(); if (v) store.set('pa_name', v); });
  // аккаунт: вместо поля ника — аватар и ник со ссылкой на профиль
  fetch('/api/me', { cache: 'no-store' }).then((r) => r.json()).then(({ user }) => {
    if (!user) return;
    $('guest').hidden = true;
    const a = $('me-link'); a.hidden = false;
    $('me-nick').textContent = user.nick;
    const av = $('me-ava'); av.style.background = user.color;
    if (user.avatar) { av.style.backgroundImage = `url(${user.avatar})`; av.textContent = ''; } else av.textContent = (user.nick[0] || '?').toUpperCase();
  }).catch(() => {});

  // ---------- выбор источника ----------
  let source = null; // { kind, name, aspect, draw(w,h)->canvas, maxSide }
  let count = 500;
  let mode = store.get('pa_mode') === 'real' ? 'real' : 'normal';
  document.querySelectorAll('.mode-opt').forEach((b) => {
    b.setAttribute('aria-pressed', b.dataset.mode === mode);
    b.addEventListener('click', () => { mode = b.dataset.mode; store.set('pa_mode', mode); document.querySelectorAll('.mode-opt').forEach((x) => x.setAttribute('aria-pressed', x === b)); });
  });

  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.setAttribute('aria-selected', x === t));
    document.querySelectorAll('[data-pane]').forEach((p) => { p.hidden = p.dataset.pane !== t.dataset.tab; });
  }));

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
    if (!file || !file.type.startsWith('image/')) { $('create-hint').textContent = 'Это не картинка. Подойдут JPG, PNG или WebP.'; return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const base = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Моя картинка';
      $('drop-img').src = url; $('drop-img').hidden = false;
      $('drop').classList.add('has'); $('upload-row').classList.add('has');
      $('drop-title').textContent = 'Другое фото';
      $('drop-sub').textContent = `${img.naturalWidth}×${img.naturalHeight}. Нажми или перетащи новое`;
      setSource(imageSource(base, img, img.naturalWidth, img.naturalHeight));
    };
    img.onerror = () => { $('create-hint').textContent = 'Не получилось открыть картинку. Попробуй другой файл.'; };
    img.src = url;
  }
  $('file').addEventListener('change', (e) => loadFile(e.target.files[0]));
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => loadFile(e.dataTransfer.files[0]));
  document.addEventListener('paste', (e) => {
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
    if (f) { document.querySelector('[data-tab=upload]').click(); loadFile(f); }
  });

  function pick(b) { document.querySelectorAll('.tile').forEach((t) => t.setAttribute('aria-pressed', t === b)); }
  function buildTiles(tag, el) {
    for (const item of Gallery.items.filter((i) => i.tag === tag)) {
      const b = document.createElement('button');
      b.className = 'tile'; b.type = 'button'; b.setAttribute('aria-pressed', 'false');
      if (tag === 'gallery') b.dataset.group = 'patterns';
      const c = Gallery.render(item, 240, 160);
      b.appendChild(c);
      const s = document.createElement('span'); s.textContent = item.name; b.appendChild(s);
      if (item.level) { const i = document.createElement('i'); i.textContent = item.level; b.appendChild(i); }
      b.addEventListener('click', () => {
        pick(b); $('credit').hidden = true;
        setSource({ kind: tag, name: item.name, aspect: 3 / 2, maxSide: item.id === 'mandel' ? 2400 : (item.id === 'noise' || item.id === 'sand' ? 3600 : 6144), draw: (w, h) => Gallery.render(item, w, h) });
      });
      el.appendChild(b);
    }
  }
  // фото из галереи: превью сразу, полный размер (2K) грузим по клику
  function buildPhotos(el) {
    for (const ph of window.Photos || []) {
      const b = document.createElement('button');
      b.className = 'tile'; b.type = 'button'; b.setAttribute('aria-pressed', 'false'); b.dataset.group = ph.group;
      const im = document.createElement('img'); im.loading = 'lazy'; im.alt = ''; im.src = `/photos/${ph.group}/${ph.id}-t.jpg`;
      const s = document.createElement('span'); s.textContent = ph.name;
      b.append(im, s);
      b.addEventListener('click', () => {
        pick(b);
        const cr = $('credit'); cr.hidden = false; cr.textContent = '';
        cr.append([ph.title && `«${ph.title}»`, ph.author, ph.license === 'CC0' ? 'лицензия CC0' : ph.license].filter(Boolean).join(', ') + '. ');
        const a = document.createElement('a'); a.href = ph.page; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Источник'; cr.append(a);
        $('create-hint').textContent = 'Загружаем фото…';
        const img = new Image();
        img.onload = () => { if (b.getAttribute('aria-pressed') === 'true') setSource(imageSource(ph.name, img, img.naturalWidth, img.naturalHeight, { kind: ph.group })); };
        img.onerror = () => { $('create-hint').textContent = 'Фото не загрузилось. Проверь интернет и нажми ещё раз.'; };
        img.src = `/photos/${ph.group}/${ph.id}.jpg`;
      });
      el.appendChild(b);
    }
  }
  const GROUPS = [['countries', 'Страны'], ['food', 'Еда'], ['patterns', 'Узоры']];
  let group = store.get('pa_group') || 'countries';
  function showGroup(g) {
    group = g; store.set('pa_group', g);
    document.querySelectorAll('#groups button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.g === g));
    document.querySelectorAll('#tiles-gallery .tile').forEach((t) => { t.hidden = t.dataset.group !== g; });
    $('tiles-gallery').scrollTop = 0;
  }
  for (const [g, name] of GROUPS) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.g = g; b.textContent = name;
    b.addEventListener('click', () => showGroup(g));
    $('groups').appendChild(b);
  }
  // плитки рисуем после первой отрисовки страницы
  requestAnimationFrame(() => setTimeout(() => {
    buildPhotos($('tiles-gallery')); buildTiles('gallery', $('tiles-gallery')); buildTiles('darklay', $('tiles-darklay'));
    if (!GROUPS.some(([g]) => g === group)) group = 'countries';
    showGroup(group);
  }, 30));

  // ---------- улучшение до 2K ----------
  function showEnhance() {
    const box = $('enhance'), btn = $('enhance-btn');
    // улучшать можно любую фотографию: свою или из галереи
    if (!source || !source.el) { box.hidden = true; return; }
    const home = source.kind === 'upload' ? $('upload-row') : $('enhance-slot');
    if (box.parentNode !== home) home.appendChild(box);
    box.hidden = false;
    const p = source.hd ? null : Upscale.plan(source.srcW, source.srcH);
    box.classList.toggle('done', !!source.hd);
    if (source.hd) {
      $('enhance-title').textContent = 'Улучшено до 2K';
      $('enhance-info').textContent = `Было ${source.hd}, стало ${source.srcW}×${source.srcH}. Нейросеть дорисовала детали, пазл соберётся в этом качестве.`;
      btn.textContent = 'Вернуть оригинал'; btn.hidden = false;
    } else if (!p) {
      $('enhance-title').textContent = 'Качество хорошее';
      $('enhance-info').textContent = `${source.srcW}×${source.srcH}, это уже 2K или больше. Улучшать не нужно.`;
      btn.hidden = true;
    } else {
      $('enhance-title').textContent = 'Улучшить до 2K';
      $('enhance-info').textContent = `Сейчас ${source.srcW}×${source.srcH}. Нейросеть увеличит до ${p.ow}×${p.oh} прямо в браузере, кусочки будут чётче.`;
      btn.textContent = 'Улучшить'; btn.hidden = false;
    }
  }
  let cancelEnhance = false;
  $('busy-cancel').addEventListener('click', () => { cancelEnhance = true; $('busy-text').textContent = 'Останавливаем…'; });
  $('enhance-btn').addEventListener('click', async () => {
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
      $('create-hint').textContent = 'Фото улучшено до 2K. Создай комнату и отправь ссылку друзьям.';
    } catch (e) {
      if (e.message !== 'cancel') $('create-hint').textContent = 'Не получилось улучшить фото: ' + e.message + '. Можно собирать и так.';
    } finally {
      $('busy').hidden = true; $('busy-bar').hidden = true; $('busy-cancel').hidden = true;
      $('busy-text').textContent = 'Режем картинку…';
    }
  });

  let srcSeq = 0;
  function setSource(s) {
    source = s; s.seq = s.seq || ++srcSeq;
    if (!$('room-name').dataset.touched) $('room-name').value = s.name;
    $('create').disabled = false;
    $('create-hint').textContent = s.kind === 'darklay' ? 'Darklay. Удачи, она понадобится.' : 'Готово. Создай комнату и отправь ссылку друзьям.';
    if (s.kind === 'darklay' || s.kind === 'gallery') $('credit').hidden = true;
    showEnhance();
    update();
  }
  $('room-name').addEventListener('input', () => { $('room-name').dataset.touched = '1'; });

  // ---------- количество кусочков ----------
  const MIN = 6, MAX = 100000;
  const toCount = (v) => Math.round(MIN * Math.pow(MAX / MIN, v / 1000));
  const toRange = (n) => Math.round(1000 * Math.log(n / MIN) / Math.log(MAX / MIN));
  const PRESETS = [6, 24, 100, 300, 500, 1000, 2000, 5000, 10000, 50000, 100000];
  for (const p of PRESETS) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = fmt(p); b.dataset.n = p;
    b.addEventListener('click', () => { count = p; $('count-range').value = toRange(p); update(); });
    $('presets').appendChild(b);
  }
  $('count-range').value = toRange(count);
  $('count-range').addEventListener('input', (e) => { count = toCount(+e.target.value); update(); });

  function targetSide(n) { return n <= 2000 ? 3072 : n <= 20000 ? 4096 : 6144; }

  function update() {
    const aspect = source ? source.aspect : 3 / 2;
    const g = PG.gridFor(count, aspect);
    $('count-big').innerHTML = '';
    $('count-big').append(fmt(g.count));
    const small = document.createElement('small'); small.textContent = `шт., ${g.cols} × ${g.rows}`; $('count-big').append(small);
    document.querySelectorAll('#presets button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.n === count));
    let side = targetSide(g.count);
    if (source && source.hd) side = Math.max(side, Upscale.TARGET);
    if (source && source.srcW) side = Math.min(side, Math.max(source.srcW, source.srcH));
    if (source && source.maxSide) side = Math.min(side, source.maxSide);
    const px = Math.round(side / Math.max(g.cols, g.rows));
    const hint = $('count-hint');
    const tiny = source && px < 12;
    hint.className = 'hint' + (g.count > 20000 || tiny ? ' warn' : '');
    hint.textContent = tiny ? `Кусочки по ${px} px: картинка станет мозаикой. Возьми меньше кусочков или картинку побольше.` : (g.count > 20000 ? 'Огромный пазл, лучше собирать с компьютера.' : '');
  }

  // ---------- создание комнаты ----------
  $('create').addEventListener('click', async () => {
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
      const res = await fetch('/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('room-name').value.trim() || source.name, cols: g.cols, rows: g.rows, image, thumb, kind: source.kind, mode, uid }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Ошибка');
      if (data.key) { const keys = roomKeys(); keys[data.id] = data.key; store.set('pa-keys', JSON.stringify(keys)); }
      location.href = '/r/' + data.id;
    } catch (e) {
      $('busy').hidden = true;
      $('create-hint').textContent = 'Не удалось создать комнату: ' + e.message;
    }
  });

  function roomKeys() { try { return JSON.parse(store.get('pa-keys') || '{}') || {}; } catch (e) { return {}; } }

  update();
})();
