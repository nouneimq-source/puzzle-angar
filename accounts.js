// Puzzle Angar — аккаунты: регистрация, вход, профиль, аватар, статистика, настройки.
// Пароли хранятся только как хеш scrypt с солью. Вход держится на случайном токене в cookie
// (HttpOnly, SameSite=Lax); на сервере лежит только его sha256.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function accounts(DATA) {
  const FILE = path.join(DATA, 'users.json');
  const AV_DIR = path.join(DATA, 'avatars');
  fs.mkdirSync(AV_DIR, { recursive: true });

  // db: { users: { id: user }, sessions: { sha256(token): { uid, exp } } }
  let db = { users: {}, sessions: {} };
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) {}
  db.users = db.users || {}; db.sessions = db.sessions || {};
  let saveTimer = null;
  function save(now) {
    const write = () => { saveTimer = null; const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, FILE); };
    if (now) { if (saveTimer) clearTimeout(saveTimer); write(); return; }
    if (!saveTimer) saveTimer = setTimeout(write, 3000);
  }
  const byLogin = new Map();
  for (const u of Object.values(db.users)) byLogin.set(u.login, u);

  const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
  const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  function checkPw(u, pw) {
    const h = Buffer.from(hashPw(pw, u.salt), 'hex'), want = Buffer.from(u.hash, 'hex');
    return h.length === want.length && crypto.timingSafeEqual(h, want);
  }
  const SESSION_DAYS = 180;
  function newSession(u) {
    const token = crypto.randomBytes(32).toString('base64url');
    db.sessions[sha(token)] = { uid: u.id, exp: Date.now() + SESSION_DAYS * 864e5 };
    save(true);
    return token;
  }
  function recoveryCode() {
    const a = crypto.randomBytes(10).toString('hex').toUpperCase();
    return a.match(/.{4}/g).join('-');
  }

  // ограничение попыток входа: не больше 10 за 10 минут с одного адреса
  const attempts = new Map();
  function limited(ip) {
    const now = Date.now(), a = (attempts.get(ip) || []).filter((t) => now - t < 600000);
    attempts.set(ip, a);
    return a.length >= 10;
  }
  function hit(ip) { const a = attempts.get(ip) || []; a.push(Date.now()); attempts.set(ip, a); }
  setInterval(() => { const now = Date.now(); for (const [ip, a] of attempts) if (!a.some((t) => now - t < 600000)) attempts.delete(ip); for (const [k, s] of Object.entries(db.sessions)) if (s.exp < now) delete db.sessions[k]; }, 600000).unref();

  function parseCookies(h) {
    const out = {};
    for (const part of String(h || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
    return out;
  }
  function userFromReq(req) {
    const t = parseCookies(req.headers.cookie).pa_s;
    if (!t) return null;
    const s = db.sessions[sha(t)];
    if (!s || s.exp < Date.now()) return null;
    return db.users[s.uid] || null;
  }
  function cookie(req, token, maxAge) {
    const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : '';
    return `pa_s=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
  }

  const COLOR_RE = /^#[0-9a-f]{6}$/i;
  const PALETTE = ['#b8dc7e', '#4cc9f0', '#f72585', '#7ae582', '#b388ff', '#ff7b54', '#00f5d4', '#ffd6e0', '#e9ff70', '#5e9eff', '#ff4d6d', '#c0fdfb'];
  const cleanNick = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 24);

  // что видят все (профиль, игроки в комнате)
  function publicUser(u) {
    return { id: u.id, login: u.login, nick: u.nick, color: u.color, avatar: u.avatar ? '/avatar/' + u.avatar : null, bio: u.bio || '', created: u.created, stats: { pieces: u.stats.pieces, puzzles: u.stats.puzzles, played: u.stats.played }, history: (u.history || []).slice(0, 30) };
  }
  // что видит сам владелец
  function privateUser(u) { return Object.assign(publicUser(u), { settings: u.settings || null, rooms: (u.rooms || []).slice(0, 60) }); }

  // created: создал эту комнату, joined: уже заходил в неё играть (для счётчика комнат)
  function rememberRoom(u, id, created, joined) {
    const old = (u.rooms || []).find((r) => r.id === id) || {};
    u.rooms = (u.rooms || []).filter((r) => r.id !== id);
    u.rooms.unshift({ id, created: !!(created || old.created), joined: !!(joined || old.joined), at: Date.now() });
    if (u.rooms.length > 100) u.rooms.length = 100;
    save();
  }
  function addPieces(u, n) { u.stats.pieces += n; save(); }
  function finishPuzzle(u, entry) {
    u.stats.puzzles += 1;
    u.history = [entry].concat((u.history || []).filter((h) => h.room !== entry.room)).slice(0, 50);
    save();
  }
  function playedRoom(u) { u.stats.played = (u.stats.played || 0) + 1; save(); }

  // ---------- HTTP API ----------
  // Возвращает true, если запрос обработан.
  async function handle(req, res, p, { json, readBody }) {
    if (!p.startsWith('/api/auth/') && !p.startsWith('/api/me') && !p.startsWith('/api/users/')) return false;
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const body = async (limit) => {
      // только JSON: обычная форма с чужого сайта так не отправится
      if (!/^application\/json/.test(req.headers['content-type'] || '')) throw Object.assign(new Error('bad_type'), { code: 415 });
      return JSON.parse((await readBody(req, limit)).toString('utf8') || '{}');
    };
    const me = userFromReq(req);

    if (p === '/api/auth/register' && req.method === 'POST') {
      if (limited(ip)) return json(res, 429, { error: 'Слишком много попыток. Подожди 10 минут.' }), true;
      const b = await body(4096); hit(ip);
      const login = String(b.login || '').trim().toLowerCase();
      if (!/^[a-z0-9_]{3,20}$/.test(login)) return json(res, 400, { error: 'Логин: от 3 до 20 латинских букв, цифр или _' }), true;
      if (byLogin.has(login)) return json(res, 409, { error: 'Такой логин уже занят' }), true;
      const pw = String(b.password || '');
      if (pw.length < 6 || pw.length > 200) return json(res, 400, { error: 'Пароль: минимум 6 символов' }), true;
      const salt = crypto.randomBytes(16).toString('hex');
      const code = recoveryCode(), rsalt = crypto.randomBytes(16).toString('hex');
      const u = {
        id: crypto.randomBytes(6).toString('hex'), login, nick: cleanNick(b.nick) || login,
        salt, hash: hashPw(pw, salt), rsalt, rhash: hashPw(code, rsalt),
        key: crypto.randomBytes(16).toString('hex'), // ключ хоста: права в комнатах на всех устройствах
        color: COLOR_RE.test(b.color || '') ? b.color.toLowerCase() : PALETTE[(Math.random() * PALETTE.length) | 0],
        avatar: null, bio: '', created: Date.now(), stats: { pieces: 0, puzzles: 0, played: 0 }, history: [], rooms: [], settings: null,
      };
      db.users[u.id] = u; byLogin.set(login, u);
      const token = newSession(u);
      res.setHeader('Set-Cookie', cookie(req, token, SESSION_DAYS * 86400));
      return json(res, 200, { user: privateUser(u), recovery: code }), true;
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
      if (limited(ip)) return json(res, 429, { error: 'Слишком много попыток. Подожди 10 минут.' }), true;
      const b = await body(4096); hit(ip);
      const u = byLogin.get(String(b.login || '').trim().toLowerCase());
      // проверяем пароль даже для несуществующего логина, чтобы по времени ответа нельзя было угадать логины
      const ok = u ? checkPw(u, String(b.password || '')) : (hashPw('x', 'y'), false);
      if (!ok) return json(res, 401, { error: 'Неверный логин или пароль' }), true;
      const token = newSession(u);
      res.setHeader('Set-Cookie', cookie(req, token, SESSION_DAYS * 86400));
      return json(res, 200, { user: privateUser(u) }), true;
    }
    if (p === '/api/auth/recover' && req.method === 'POST') {
      if (limited(ip)) return json(res, 429, { error: 'Слишком много попыток. Подожди 10 минут.' }), true;
      const b = await body(4096); hit(ip);
      const u = byLogin.get(String(b.login || '').trim().toLowerCase());
      const code = String(b.code || '').trim().toUpperCase();
      const ok = u ? (() => { const h = Buffer.from(hashPw(code, u.rsalt), 'hex'), w = Buffer.from(u.rhash, 'hex'); return h.length === w.length && crypto.timingSafeEqual(h, w); })() : false;
      if (!ok) return json(res, 401, { error: 'Неверный логин или код восстановления' }), true;
      const pw = String(b.password || '');
      if (pw.length < 6 || pw.length > 200) return json(res, 400, { error: 'Новый пароль: минимум 6 символов' }), true;
      u.salt = crypto.randomBytes(16).toString('hex'); u.hash = hashPw(pw, u.salt);
      const next = recoveryCode(); u.rsalt = crypto.randomBytes(16).toString('hex'); u.rhash = hashPw(next, u.rsalt);
      for (const [k, s] of Object.entries(db.sessions)) if (s.uid === u.id) delete db.sessions[k]; // выход на всех устройствах
      const token = newSession(u);
      res.setHeader('Set-Cookie', cookie(req, token, SESSION_DAYS * 86400));
      return json(res, 200, { user: privateUser(u), recovery: next }), true;
    }
    if (p === '/api/auth/logout' && req.method === 'POST') {
      const t = parseCookies(req.headers.cookie).pa_s;
      if (t) { delete db.sessions[sha(t)]; save(true); }
      res.setHeader('Set-Cookie', cookie(req, '', 0));
      return json(res, 200, { ok: true }), true;
    }

    const um = /^\/api\/users\/([a-z0-9_]{3,20})$/.exec(p);
    if (um && req.method === 'GET') {
      const u = byLogin.get(um[1]);
      return (u ? json(res, 200, publicUser(u)) : json(res, 404, { error: 'Игрок не найден' })), true;
    }

    if (p === '/api/me' && req.method === 'GET') return json(res, 200, { user: me ? privateUser(me) : null }), true;
    if (!me) return json(res, 401, { error: 'Нужно войти в аккаунт' }), true;

    if (p === '/api/me' && req.method === 'PATCH') {
      const b = await body(8192);
      if (b.nick !== undefined) { const n = cleanNick(b.nick); if (!n) return json(res, 400, { error: 'Ник не может быть пустым' }), true; me.nick = n; }
      if (b.color !== undefined) { if (!COLOR_RE.test(b.color)) return json(res, 400, { error: 'Цвет в формате #rrggbb' }), true; me.color = b.color.toLowerCase(); }
      if (b.bio !== undefined) me.bio = String(b.bio).slice(0, 600);
      if (b.password !== undefined) {
        if (!checkPw(me, String(b.oldPassword || ''))) return json(res, 403, { error: 'Старый пароль не подошёл' }), true;
        const pw = String(b.password); if (pw.length < 6 || pw.length > 200) return json(res, 400, { error: 'Пароль: минимум 6 символов' }), true;
        me.salt = crypto.randomBytes(16).toString('hex'); me.hash = hashPw(pw, me.salt);
      }
      save(true);
      return json(res, 200, { user: privateUser(me) }), true;
    }
    if (p === '/api/me/settings' && req.method === 'PUT') {
      const b = await body(32 * 1024);
      me.settings = b && typeof b === 'object' ? b : null;
      save();
      return json(res, 200, { ok: true }), true;
    }
    if (p === '/api/me/avatar' && req.method === 'POST') {
      const b = await body(600 * 1024);
      if (b.remove) { if (me.avatar) fs.rm(path.join(AV_DIR, me.avatar), () => {}); me.avatar = null; save(true); return json(res, 200, { user: privateUser(me) }), true; }
      const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/s.exec(b.image || '');
      if (!m) return json(res, 400, { error: 'Нужна картинка JPG, PNG или WebP' }), true;
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 400 * 1024) return json(res, 413, { error: 'Аватар слишком большой' }), true;
      const name = me.id + '-' + crypto.randomBytes(4).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
      fs.writeFileSync(path.join(AV_DIR, name), buf);
      if (me.avatar) fs.rm(path.join(AV_DIR, me.avatar), () => {});
      me.avatar = name; save(true);
      return json(res, 200, { user: privateUser(me) }), true;
    }
    return json(res, 404, { error: 'Не найдено' }), true;
  }

  return { handle, userFromReq, publicUser, rememberRoom, addPieces, finishPuzzle, playedRoom, AV_DIR, flush: () => save(true), PALETTE };
};
