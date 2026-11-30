// Puzzle Angar — настройки стола и раскладка интерфейса.
// Всё применяется сразу. У аккаунта сохраняется на сервере, у гостя живёт до закрытия вкладки.
window.ROOMUI = function (api) {
  const $ = (id) => document.getElementById(id);
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

  // ---------- панели, которые можно двигать ----------
  const PANELS = [
    { id: 'title', el: () => document.querySelector('.hud.top .title'), name: 'Название и прогресс', origin: 'top left' },
    { id: 'people', el: () => document.querySelector('.hud.top .people'), name: 'Игроки и «Позвать»', origin: 'top right' },
    { id: 'tools', el: () => document.querySelector('.hud.tools'), name: 'Панель инструментов', origin: 'bottom center', keep: true },
    { id: 'chat', el: () => $('chat'), name: 'Чат', origin: 'bottom left' },
    { id: 'preview', el: () => $('preview'), name: 'Картинка-образец', origin: 'top right' },
    { id: 'help', el: () => $('help'), name: 'Подсказка по клавишам', origin: 'top left' },
  ];
  const cfg = (id) => { const P = api.S.ui.panels; return (P[id] = P[id] || {}); };

  function applyLayout() {
    const S = api.S, W = innerWidth, H = innerHeight;
    document.documentElement.style.setProperty('--hud-alpha', S.ui.opacity);
    for (const P of PANELS) {
      const el = P.el(); if (!el) continue;
      const c = cfg(P.id), sc = S.ui.scale * (c.scale || 1);
      el.classList.toggle('ui-off', !!c.off && !P.keep);
      if (c.x != null && c.y != null) {
        // своё место: левый верхний угол в долях экрана, не даём уехать за край
        el.classList.add('ui-placed');
        el.style.left = Math.round(Math.min(Math.max(0, c.x * W), W - 48)) + 'px';
        el.style.top = Math.round(Math.min(Math.max(0, c.y * H), H - 40)) + 'px';
        el.style.transformOrigin = 'top left';
        el.style.transform = sc !== 1 ? `scale(${sc})` : 'none';
      } else {
        el.classList.remove('ui-placed');
        el.style.left = el.style.top = '';
        el.style.transformOrigin = P.origin.replace('center', 'center');
        el.style.transform = P.id === 'tools' ? `translateX(-50%)${sc !== 1 ? ` scale(${sc})` : ''}` : (sc !== 1 ? `scale(${sc})` : '');
      }
    }
  }
  addEventListener('resize', applyLayout);

  // ---------- режим расстановки: тащишь панель мышью ----------
  let editing = false;
  function setEdit(on) {
    editing = on;
    document.body.classList.toggle('ui-edit', on);
    $('edit-bar').hidden = !on;
    if (on) api.closePops();
  }
  for (const P of PANELS) {
    const el = P.el(); if (!el) continue;
    const tag = h('span', 'ui-tag', P.name); el.appendChild(tag);
    el.addEventListener('pointerdown', (e) => {
      if (!editing) return;
      e.preventDefault(); e.stopPropagation();
      const r = el.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
      el.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const c = cfg(P.id);
        c.x = (ev.clientX - ox) / innerWidth; c.y = (ev.clientY - oy) / innerHeight;
        applyLayout();
      };
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); api.saveSettings(); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    }, true);
    el.addEventListener('click', (e) => { if (editing) { e.preventDefault(); e.stopPropagation(); } }, true);
  }
  $('edit-done').onclick = () => setEdit(false);
  $('edit-reset').onclick = () => { api.S.ui = JSON.parse(JSON.stringify(api.DEF.ui)); applyLayout(); api.saveSettings(); build(); };

  // ---------- названия клавиш ----------
  function keyName(code) {
    if (!code) return 'нет';
    const map = { Space: 'Пробел', Enter: 'Enter', Escape: 'Esc', Equal: '=', Minus: '−', Backquote: '`', Tab: 'Tab', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', AltRight: 'Alt', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', NumpadAdd: 'Num +', NumpadSubtract: 'Num −' };
    if (map[code]) return map[code];
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    if (/^Numpad\d$/.test(code)) return 'Num ' + code.slice(6);
    return code;
  }
  function updateHelp() {
    const k = api.S.keys, help = $('help');
    const kb = (t) => { const e = h('kbd', '', t); return e; };
    help.querySelectorAll('div').forEach((d) => d.remove());
    const rows = [
      [kb('колесо'), ' зум, ', kb('тащи фон'), ' двигать стол'],
      [kb(keyName(k.hint)), ' подсказка, ', kb(keyName(k.edges)), ' края, ', kb(keyName(k.fit)), ' весь стол'],
      [kb('двойной клик'), ' по пустому месту: отметка для друзей'],
    ];
    if (document.body.dataset.mode === 'real') rows.push([kb(keyName(k.rotCW)), ' ', kb(keyName(k.rotCCW)), ' или двойной клик: повернуть кусок']);
    for (const r of rows) { const d = h('div'); d.append(...r); help.insertBefore(d, help.querySelector('.ui-tag')); }
  }

  // ---------- панель настроек ----------
  let tab = 'sound';
  const TABS = [['sound', 'Звук'], ['look', 'Вид'], ['keys', 'Управление'], ['ui', 'Интерфейс']];
  function row(label, control, note) {
    const r = h('label', 'set-row');
    const t = h('span'); t.append(label); if (note) t.appendChild(h('small', '', note));
    r.append(t, control); return r;
  }
  function check(key, onChange) {
    const c = h('input'); c.type = 'checkbox'; c.checked = !!api.S[key];
    c.onchange = () => { api.S[key] = c.checked; api.saveSettings(); api.redraw(); if (onChange) onChange(); };
    return c;
  }
  function range(min, max, step, get, set, fmt) {
    const wrap = h('div', 'vol');
    const head = h('div', 'vol-head'); const val = h('span');
    const r = h('input'); r.type = 'range'; r.min = min; r.max = max; r.step = step; r.value = get();
    const show = () => { val.textContent = fmt(+r.value); };
    r.oninput = () => { set(+r.value); show(); api.redraw(); };
    r.onchange = () => api.saveSettings();
    show(); head.append(val); wrap.append(head, r);
    return { wrap, head };
  }
  function slider(label, min, max, step, get, set, fmt) {
    const { wrap, head } = range(min, max, step, get, set, fmt);
    head.prepend(h('span', 'lbl', label));
    return wrap;
  }

  function build() {
    const root = $('pop-settings'); root.innerHTML = '';
    const top = h('div', 'set-top'); top.appendChild(h('h3', '', 'Настройки'));
    const x = h('button', 'pact', '✕'); x.setAttribute('aria-label', 'Закрыть'); x.onclick = () => api.closePops(); top.appendChild(x);
    root.appendChild(top);
    const tabs = h('div', 'set-tabs'); tabs.setAttribute('role', 'tablist');
    for (const [id, name] of TABS) {
      const b = h('button', '', name); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', tab === id);
      b.onclick = () => { tab = id; build(); }; tabs.appendChild(b);
    }
    root.appendChild(tabs);
    const body = h('div', 'set-body'); root.appendChild(body);
    const S = api.S;

    if (tab === 'sound') {
      body.appendChild(slider('Громкость', 0, 100, 1, () => Math.round(S.vol * 100), (v) => { api.unlockAudio(); S.vol = v / 100; api.sfx.setVolume(); }, (v) => (v ? v + '%' : 'выключен')));
      body.lastChild.querySelector('input').addEventListener('change', () => api.sfx.snap(true));
      body.appendChild(row('Звуки других игроков', check('others'), 'Щелчки, когда соединяют друзья'));
    }

    if (tab === 'look') {
      body.appendChild(h('div', 'set-sub', 'Текстура кусочков'));
      const tex = h('div', 'tex-grid');
      for (const [id, name, note] of [['flat', 'Обычная', 'Плоская, без теней и объёма'], ['matte', 'Матовая', 'Мягкий объём по краю'], ['gloss', 'Глянцевая', 'Блик, как у лакированного пазла'], ['card', 'Картон', 'Зерно бумаги, приглушённый цвет']]) {
        const b = h('button', 'tex tex-' + id); b.type = 'button'; b.setAttribute('aria-pressed', S.texture === id);
        b.append(h('i'), h('b', '', name), h('small', '', note));
        b.onclick = () => { S.texture = id; api.saveSettings(); api.redraw(); build(); };
        tex.appendChild(b);
      }
      body.appendChild(tex);
      body.appendChild(h('div', 'set-sub', 'Стол'));
      const sw = h('div', 'swatches');
      api.BGS.forEach((b, i) => {
        const btn = h('button', 'swatch'); btn.type = 'button'; btn.title = b.name; btn.setAttribute('aria-label', 'Стол: ' + b.name); btn.setAttribute('aria-pressed', (S.bg | 0) === i);
        btn.style.background = `linear-gradient(135deg, ${b.bg} 50%, ${b.board} 50%)`;
        btn.onclick = () => { S.bg = i; api.saveSettings(); api.redraw(); build(); };
        sw.appendChild(btn);
      });
      body.appendChild(sw);
      body.appendChild(slider('Яркость подсказки на поле', 5, 60, 1, () => Math.round(S.hint * 100), (v) => { S.hint = v / 100; }, (v) => v + '%'));
      body.appendChild(row('Курсоры друзей', check('cursors')));
      body.appendChild(row('Имена у курсоров', check('names')));
      body.appendChild(slider('Размер курсоров', 60, 200, 5, () => Math.round(S.cursorSize * 100), (v) => { S.cursorSize = v / 100; }, (v) => v + '%'));
      body.appendChild(row('Всплывающие сообщения чата', check('chatToasts')));
    }

    if (tab === 'keys') {
      const note = h('p', 'note', 'Нажми на клавишу справа и потом новую. Esc отменяет, Backspace убирает клавишу.');
      body.appendChild(note);
      for (const [act, name] of Object.entries(api.ACTIONS)) {
        const b = h('button', 'keycap', keyName(S.keys[act])); b.type = 'button';
        b.onclick = () => {
          b.textContent = 'нажми клавишу…'; b.classList.add('wait');
          api.startCapture((e) => {
            api.stopCapture();
            if (e.code !== 'Escape') {
              const code = e.code === 'Backspace' ? '' : e.code;
              // клавиша была у другого действия — снимаем её там
              if (code) for (const a of Object.keys(S.keys)) if (S.keys[a] === code) S.keys[a] = '';
              S.keys[act] = code; api.saveSettings(); updateHelp();
            }
            build();
          });
        };
        body.appendChild(row(name, b));
      }
      body.appendChild(h('div', 'set-sub', 'Повороты (режим «Реализм»)'));
      body.appendChild(row('Крутить колесом мыши', check('wheelRotate'), 'Пока держишь кусок, колесо поворачивает его, а не меняет масштаб'));
      body.appendChild(row('Поворот двойным кликом', check('dblRotate')));
      const rst = h('button', 'pact', 'Вернуть клавиши по умолчанию'); rst.type = 'button';
      rst.onclick = () => { S.keys = Object.assign({}, api.DEF.keys); api.saveSettings(); updateHelp(); build(); };
      body.appendChild(rst);
    }

    if (tab === 'ui') {
      const ed = h('button', 'btn primary', 'Расставить панели мышью'); ed.type = 'button';
      ed.onclick = () => setEdit(true);
      body.appendChild(ed);
      body.appendChild(slider('Размер всего интерфейса', 60, 160, 5, () => Math.round(S.ui.scale * 100), (v) => { S.ui.scale = v / 100; applyLayout(); }, (v) => v + '%'));
      body.appendChild(slider('Непрозрачность панелей', 30, 100, 1, () => Math.round(S.ui.opacity * 100), (v) => { S.ui.opacity = v / 100; applyLayout(); }, (v) => v + '%'));
      body.appendChild(h('div', 'set-sub', 'Панели'));
      for (const P of PANELS) {
        const c = cfg(P.id);
        const box = h('div', 'panel-cfg');
        const headRow = h('div', 'panel-head');
        headRow.appendChild(h('b', '', P.name));
        if (!P.keep) {
          const cb = h('input'); cb.type = 'checkbox'; cb.checked = !c.off; cb.title = 'Показывать';
          cb.onchange = () => { c.off = !cb.checked; applyLayout(); api.saveSettings(); };
          const l = h('label', 'mini'); l.append(cb, ' показывать'); headRow.appendChild(l);
        }
        if (c.x != null) { const back = h('button', 'pact', 'на место'); back.type = 'button'; back.onclick = () => { delete c.x; delete c.y; applyLayout(); api.saveSettings(); build(); }; headRow.appendChild(back); }
        box.appendChild(headRow);
        const { wrap, head } = range(50, 200, 5, () => Math.round((c.scale || 1) * 100), (v) => { c.scale = v / 100; applyLayout(); }, (v) => 'размер ' + v + '%');
        wrap.classList.add('compact'); box.appendChild(wrap);
        body.appendChild(box);
      }
      const rst = h('button', 'pact', 'Вернуть интерфейс как был'); rst.type = 'button';
      rst.onclick = () => { S.ui = JSON.parse(JSON.stringify(api.DEF.ui)); applyLayout(); api.saveSettings(); build(); };
      body.appendChild(rst);
    }

    const foot = h('div', 'note set-foot');
    if (api.isAccount()) foot.textContent = 'Настройки сохраняются в твоём аккаунте.';
    else { foot.append('Без аккаунта настройки живут, пока открыта вкладка. '); const a = h('a', '', 'Войти или создать аккаунт'); a.href = '/profile?next=' + encodeURIComponent(location.pathname); foot.appendChild(a); }
    root.appendChild(foot);
  }

  api.apply = () => { applyLayout(); updateHelp(); build(); api.sfx.setVolume(); api.redraw(); };
  api.setEdit = setEdit;
  api.updateHelp = updateHelp;
  build();
};
