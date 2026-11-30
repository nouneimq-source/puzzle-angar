// Профиль: вход и регистрация, свой профиль с редактированием, чужой профиль только для чтения.
(function () {
  const $ = (id) => document.getElementById(id);
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; };
  const fmt = (n) => (n || 0).toLocaleString('ru-RU');
  const date = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  const main = $('main');
  const next = new URLSearchParams(location.search).get('next');
  const safeNext = next && /^\/[a-z0-9/_-]*$/i.test(next) ? next : null;
  const PALETTE = ['#b8dc7e', '#4cc9f0', '#f72585', '#7ae582', '#b388ff', '#ff7b54', '#00f5d4', '#ffd6e0', '#e9ff70', '#5e9eff', '#ff4d6d', '#c0fdfb'];
  const plural = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; };

  async function api(url, opts) {
    const r = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' }, cache: 'no-store' }, opts));
    let data = {}; try { data = await r.json(); } catch (e) {}
    if (!r.ok) throw new Error(data.error || 'Ошибка');
    return data;
  }

  // ---------- вход, регистрация, восстановление ----------
  function authView(tab) {
    main.innerHTML = '';
    const card = h('div', 'card auth');
    const tabs = h('div', 'auth-tabs');
    for (const [id, name] of [['login', 'Вход'], ['register', 'Регистрация'], ['recover', 'Забыл пароль']]) {
      const b = h('button', '', name); b.type = 'button'; b.setAttribute('aria-selected', tab === id); b.onclick = () => authView(id); tabs.appendChild(b);
    }
    card.appendChild(tabs);
    const f = h('form', 'grid');
    const field = (label, name, type, extra) => { const l = h('label', '', label); const i = h('input'); i.type = type || 'text'; i.name = name; Object.assign(i, extra || {}); l.appendChild(i); f.appendChild(l); return i; };
    const err = h('div', 'err');
    if (tab === 'login') {
      field('Логин', 'login', 'text', { autocomplete: 'username', required: true });
      field('Пароль', 'password', 'password', { autocomplete: 'current-password', required: true });
    } else if (tab === 'register') {
      field('Логин (латиница, цифры, _)', 'login', 'text', { autocomplete: 'username', required: true, minLength: 3, maxLength: 20, pattern: '[A-Za-z0-9_]{3,20}' });
      field('Ник, его видят другие', 'nick', 'text', { maxLength: 24, value: localStorage.getItem('pa_name') || '' });
      field('Пароль, минимум 6 символов', 'password', 'password', { autocomplete: 'new-password', required: true, minLength: 6 });
    } else {
      f.appendChild(h('p', 'note', 'Введи логин и код восстановления, который сайт показал при регистрации.'));
      field('Логин', 'login', 'text', { autocomplete: 'username', required: true });
      field('Код восстановления', 'code', 'text', { required: true, placeholder: 'XXXX-XXXX-XXXX-XXXX-XXXX' });
      field('Новый пароль', 'password', 'password', { autocomplete: 'new-password', required: true, minLength: 6 });
    }
    const btn = h('button', 'btn primary', tab === 'login' ? 'Войти' : tab === 'register' ? 'Создать аккаунт' : 'Сменить пароль');
    f.append(err, btn);
    f.onsubmit = async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      const body = Object.fromEntries(new FormData(f));
      try {
        const d = await api('/api/auth/' + tab, { method: 'POST', body: JSON.stringify(body) });
        if (d.recovery) showCode(d.recovery, () => done(d.user)); else done(d.user);
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    };
    card.appendChild(f);
    if (tab !== 'recover') card.appendChild(h('p', 'note', 'Можно и без аккаунта: на главной просто введи ник и собирай. Аккаунт нужен, чтобы сохранялись ник, цвет, аватар, статистика и настройки стола.'));
    main.appendChild(card);
  }
  function done(user) {
    if (safeNext) location.href = safeNext; else ownView(user);
  }
  function showCode(code, then) {
    const bg = h('div', 'modal-bg'), c = h('div', 'card');
    c.append(h('h2', '', 'Код восстановления'), h('p', 'note', 'Сохрани его: без почты это единственный способ вернуть аккаунт, если забудешь пароль. Сайт покажет код только один раз.'), h('div', 'code', code));
    const row = h('div', 'row-btns');
    const cp = h('button', 'btn', 'Скопировать'); cp.onclick = () => navigator.clipboard && navigator.clipboard.writeText(code).then(() => { cp.textContent = 'Скопировано'; });
    const ok = h('button', 'btn primary', 'Я сохранил'); ok.onclick = () => { bg.remove(); then(); };
    row.append(cp, ok); c.appendChild(row); bg.appendChild(c); document.body.appendChild(bg);
  }

  // ---------- общие блоки профиля ----------
  function avatarEl(u, editable) {
    const a = h('div', 'avatar' + (editable ? ' edit' : ''));
    a.style.setProperty('--pc', u.color); a.style.background = u.color;
    if (u.avatar) a.style.backgroundImage = `url(${u.avatar})`; else a.textContent = (u.nick[0] || '?').toUpperCase();
    return a;
  }
  function statsEl(u) {
    const s = h('div', 'stats');
    for (const [n, a, b, c] of [[u.stats.puzzles, 'пазл собран', 'пазла собрано', 'пазлов собрано'], [u.stats.pieces, 'кусочек поставлен', 'кусочка поставлено', 'кусочков поставлено'], [u.stats.played || 0, 'комната', 'комнаты', 'комнат']]) {
      const st = h('div', 'stat'); st.append(h('b', '', fmt(n)), h('span', '', plural(n || 0, a, b, c))); s.appendChild(st);
    }
    return s;
  }
  function historyEl(u) {
    const sec = h('section'); sec.appendChild(h('h2', '', 'Собранные пазлы'));
    const list = h('div', 'hist');
    if (!u.history || !u.history.length) list.appendChild(h('div', 'empty', 'Пока ни одного. Самое время собрать первый.'));
    for (const it of u.history || []) {
      const r = h('a', 'hrow'); r.href = '/r/' + it.room;
      const img = h('img'); img.src = '/img/' + it.thumb; img.alt = ''; img.loading = 'lazy'; img.onerror = () => { img.style.visibility = 'hidden'; };
      const t = h('div'); t.append(h('b', '', it.name), h('small', '', `${fmt(it.pieces)} ${plural(it.pieces, 'кусочек', 'кусочка', 'кусочков')}, ${date(it.at)}`));
      r.append(img, t, h('small', '', it.mine ? `сам соединил ${fmt(it.mine)}` : ''));
      list.appendChild(r);
    }
    sec.appendChild(list); return sec;
  }

  // ---------- чужой профиль ----------
  function publicView(u) {
    main.innerHTML = '';
    document.title = u.nick + ' · Puzzle Angar';
    const g = h('div', 'prof');
    const side = h('div', 'side'); side.append(avatarEl(u, false), h('div', 'nick', u.nick), h('div', 'login', '@' + u.login + ', с ' + date(u.created)));
    if (u.bio) side.appendChild(h('div', 'bio', u.bio));
    const body = h('div'); body.append(statsEl(u), historyEl(u));
    g.append(side, body); main.appendChild(g);
  }

  // ---------- свой профиль ----------
  let me = null;
  function ownView(u) {
    me = u; main.innerHTML = '';
    document.title = 'Профиль · Puzzle Angar';
    const g = h('div', 'prof');
    const side = h('div', 'side');
    const av = avatarEl(u, true); av.title = 'Сменить аватар'; av.onclick = () => $('ava-file').click();
    side.append(av, h('div', 'nick', u.nick), h('div', 'login', '@' + u.login));
    const avBtns = h('div', 'row-btns');
    const up = h('button', 'pact', 'Загрузить аватар'); up.onclick = () => $('ava-file').click();
    avBtns.appendChild(up);
    if (u.avatar) { const rm = h('button', 'pact', 'Убрать'); rm.onclick = async () => { ownView((await api('/api/me/avatar', { method: 'POST', body: JSON.stringify({ remove: true }) })).user); }; avBtns.appendChild(rm); }
    side.appendChild(avBtns);
    const pub = h('a', 'note', 'Как видят другие'); pub.href = '/u/' + u.login; side.appendChild(pub);

    const body = h('div');
    body.appendChild(statsEl(u));

    // редактирование
    const sec = h('section', 'card'); sec.appendChild(h('h2', '', 'Профиль'));
    const eg = h('div', 'edit-grid');
    const nl = h('label', '', 'Ник'); const nick = h('input'); nick.type = 'text'; nick.maxLength = 24; nick.value = u.nick; nl.appendChild(nick);
    const cl = h('label', '', 'Цвет в игре: так тебя видят другие, когда ты держишь кусочек и двигаешь курсор');
    const colors = h('div', 'colors'); let color = u.color;
    const pick = h('input'); pick.type = 'color'; pick.value = color; pick.title = 'Любой цвет';
    const mark = () => colors.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.c === color));
    for (const c of PALETTE) { const b = h('button'); b.type = 'button'; b.dataset.c = c; b.style.background = c; b.title = c; b.onclick = () => { color = c; pick.value = c; mark(); }; colors.appendChild(b); }
    pick.oninput = () => { color = pick.value; mark(); };
    colors.appendChild(pick); mark(); cl.appendChild(colors);
    const bl = h('label', '', 'О себе'); const bio = h('textarea'); bio.maxLength = 600; bio.value = u.bio || ''; bio.placeholder = 'Пара слов о себе: любимые пазлы, рекорды, во сколько обычно собираешь'; bl.appendChild(bio);
    const msg = h('div', 'err');
    const save = h('button', 'btn primary', 'Сохранить');
    save.onclick = async () => {
      msg.className = 'err'; msg.textContent = '';
      try { const d = await api('/api/me', { method: 'PATCH', body: JSON.stringify({ nick: nick.value, color, bio: bio.value }) }); ownView(d.user); }
      catch (ex) { msg.textContent = ex.message; }
    };
    eg.append(nl, cl, bl, msg, save);
    sec.appendChild(eg);
    body.appendChild(sec);

    body.appendChild(historyEl(u));
    body.appendChild(roomsEl(u));

    // аккаунт
    const acc = h('section', 'card');
    const det = h('details'); det.style.borderTop = '0'; det.style.paddingTop = '0';
    det.appendChild(h('summary', '', 'Сменить пароль'));
    const pf = h('form', 'grid'); pf.style.marginTop = '12px';
    const op = h('input'); op.type = 'password'; op.placeholder = 'Старый пароль'; op.autocomplete = 'current-password';
    const np = h('input'); np.type = 'password'; np.placeholder = 'Новый пароль, минимум 6 символов'; np.autocomplete = 'new-password';
    const pm = h('div', 'err'); const pb = h('button', 'btn', 'Сменить пароль');
    pf.append(op, np, pm, pb);
    pf.onsubmit = async (e) => {
      e.preventDefault(); pm.className = 'err'; pm.textContent = '';
      try { await api('/api/me', { method: 'PATCH', body: JSON.stringify({ oldPassword: op.value, password: np.value }) }); pm.className = 'err ok'; pm.textContent = 'Пароль сменён'; op.value = np.value = ''; }
      catch (ex) { pm.textContent = ex.message; }
    };
    det.appendChild(pf); acc.appendChild(det);
    const out = h('button', 'btn danger', 'Выйти из аккаунта'); out.style.marginTop = '14px';
    out.onclick = async () => { await api('/api/auth/logout', { method: 'POST', body: '{}' }); location.href = '/'; };
    acc.appendChild(out);
    body.appendChild(acc);

    g.append(side, body); main.appendChild(g);
  }

  // мои комнаты: созданные можно удалить
  function roomsEl(u) {
    const sec = h('section'); sec.appendChild(h('h2', '', 'Мои комнаты'));
    const list = h('div', 'hist'); sec.appendChild(list);
    const rooms = u.rooms || [];
    if (!rooms.length) list.appendChild(h('div', 'empty', 'Здесь появятся комнаты, которые ты создал или где играл.'));
    for (const it of rooms) {
      fetch('/api/rooms/' + it.id).then((r) => (r.ok ? r.json() : null)).then((r) => {
        if (!r) return;
        const row = h('div', 'hrow');
        const img = h('img'); img.src = '/img/' + r.thumb; img.alt = ''; img.loading = 'lazy';
        const t = h('div'); t.append(h('b', '', r.name), h('small', '', `${fmt(r.pieces)} ${plural(r.pieces, 'кусочек', 'кусочка', 'кусочков')}, ${r.completedAt ? 'собран' : Math.floor(r.progress * 100) + '%'}${it.created ? ', ты создатель' : ''}`));
        const acts = h('div', 'acts');
        const go = h('a', 'btn primary', r.completedAt ? 'Посмотреть' : 'Собирать'); go.href = '/r/' + r.id; acts.appendChild(go);
        if (it.created) {
          let armed = null; const del = h('button', 'btn danger', 'Удалить');
          del.onclick = async () => {
            if (!armed) { del.textContent = 'Точно?'; armed = setTimeout(() => { armed = null; del.textContent = 'Удалить'; }, 3000); return; }
            const res = await fetch('/api/rooms/' + r.id, { method: 'DELETE' });
            if (res.ok) row.remove(); else del.textContent = 'Не вышло';
          };
          acts.appendChild(del);
        }
        row.append(img, t, acts); list.appendChild(row);
      }).catch(() => {});
    }
    return sec;
  }

  // аватар: обрезаем по центру в квадрат 256×256 прямо в браузере
  $('ava-file').addEventListener('change', (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !f.type.startsWith('image/')) return;
    const img = new Image(), url = URL.createObjectURL(f);
    img.onload = async () => {
      const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const ctx = c.getContext('2d'); ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, S, S);
      URL.revokeObjectURL(url);
      try { ownView((await api('/api/me/avatar', { method: 'POST', body: JSON.stringify({ image: c.toDataURL('image/jpeg', 0.86) }) })).user); }
      catch (ex) { alert(ex.message); }
    };
    img.src = url;
  });

  // ---------- что показать ----------
  (async () => {
    const m = /^\/u\/([a-z0-9_]{3,20})\/?$/.exec(location.pathname);
    let user = null;
    try { user = (await api('/api/me')).user; } catch (e) {}
    if (m && (!user || user.login !== m[1])) {
      try { publicView(await api('/api/users/' + m[1])); } catch (e) { main.innerHTML = ''; main.appendChild(h('div', 'empty', 'Такого игрока нет.')); }
      return;
    }
    if (user) ownView(user); else authView('login');
  })();
})();
