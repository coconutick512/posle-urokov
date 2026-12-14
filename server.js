import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");
const PORT = Number(process.env.PORT) || 3000;
const WEEK = 14 * 24 * 3600 * 1000;

const FILES = {
  "/": "index.html",
  "/index.html": "index.html",
  "/css/app.css": "css/app.css",
  "/js/app.js": "js/app.js",
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

const CATS = new Set(["study", "sport", "art", "music", "lang", "other"]);

const EXAMPLES = [
  ["Английский", 45, "lang", [0, 2, 4]],
  ["Бассейн", 60, "sport", [1, 3]],
  ["Рисование", 50, "art", [0, 2]],
  ["Гитара", 40, "music", [1, 4]],
  ["Математический кружок", 40, "study", [3]],
];

fs.mkdirSync(DATA, { recursive: true });
const db = new DatabaseSync(path.join(DATA, "app.db"));
db.exec("PRAGMA foreign_keys = ON");
db.exec("PRAGMA journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    login TEXT NOT NULL UNIQUE COLLATE NOCASE,
    salt TEXT NOT NULL,
    pass TEXT NOT NULL,
    created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS prefs (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    answers TEXT NOT NULL,
    window_start TEXT NOT NULL,
    window_end TEXT NOT NULL,
    selected_day INTEGER NOT NULL,
    hint INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS activities (
    user_id INTEGER NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    minutes INTEGER NOT NULL,
    category TEXT NOT NULL,
    days TEXT NOT NULL,
    pos INTEGER NOT NULL,
    PRIMARY KEY (user_id, id)
  );
`);

function uid() {
  return crypto.randomBytes(8).toString("hex");
}

function todayIndex() {
  return (new Date().getDay() + 6) % 7;
}

function validTime(value) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function toMinutes(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function hashPass(password, salt) {
  return crypto.scryptSync(password, salt, 32).toString("hex");
}

function checkPass(password, salt, expected) {
  const got = crypto.scryptSync(password, salt, 32);
  const exp = Buffer.from(expected, "hex");
  if (exp.length !== got.length) return false;
  return crypto.timingSafeEqual(got, exp);
}

function tx(fn) {
  db.exec("BEGIN");
  try {
    fn();
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function cookiesOf(req) {
  const out = {};
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sidCookie(sid, maxAge) {
  const secure = process.env.RENDER || process.env.RAILWAY_ENVIRONMENT ? "; Secure" : "";
  return `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 200000) {
        reject(new Error("big"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("json"));
      }
    });
    req.on("error", reject);
  });
}

function send(res, code, data, headers = {}) {
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(JSON.stringify(data));
}

function sendFile(res, rel) {
  const body = fs.readFileSync(path.join(ROOT, rel));
  res.writeHead(200, {
    "content-type": TYPES[path.extname(rel)] || "application/octet-stream",
    "cache-control": "no-cache",
  });
  res.end(body);
}

function userFrom(req) {
  const sid = cookiesOf(req).sid || "";
  if (!/^[a-f0-9]{64}$/.test(sid)) return null;
  return db.prepare(`
    SELECT u.id, u.login
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.id = ? AND s.expires > ?
  `).get(sid, Date.now()) || null;
}

function cleanLogin(value) {
  const login = String(value || "").trim();
  if (!/^[\p{L}\p{N}_-]{3,24}$/u.test(login)) return "";
  return login;
}

function cleanPass(value) {
  const password = String(value || "");
  if (password.length < 4 || password.length > 64) return "";
  return password;
}

function sanitizeActivity(raw) {
  if (!raw || typeof raw !== "object") return null;
  const title = String(raw.title || "").trim().slice(0, 48);
  if (!title) return null;
  const minutes = Math.max(20, Math.min(180, Math.round(Number(raw.minutes) || 45)));
  const category = CATS.has(raw.category) ? raw.category : "other";
  const days = Array.isArray(raw.days)
    ? [...new Set(raw.days.map(Number).filter((day) => day >= 0 && day <= 6))].sort((a, b) => a - b)
    : [];
  const id = typeof raw.id === "string" && /^[a-z0-9]{6,40}$/i.test(raw.id) ? raw.id : uid();
  return { id, title, minutes, category, days };
}

function answersOf(raw) {
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: 4 }, (_, i) => {
    const value = Number(list[i]);
    return value >= 1 && value <= 5 ? value : null;
  });
}

function readState(userId) {
  const pref = db.prepare("SELECT * FROM prefs WHERE user_id = ?").get(userId);
  const rows = db.prepare("SELECT * FROM activities WHERE user_id = ? ORDER BY pos, title").all(userId);
  let answers = [null, null, null, null];
  if (pref) {
    try {
      answers = answersOf(JSON.parse(pref.answers));
    } catch {
      answers = [null, null, null, null];
    }
  }
  return {
    activities: rows.map((row) => {
      let days = [];
      try {
        days = JSON.parse(row.days);
      } catch {
        days = [];
      }
      return sanitizeActivity({
        id: row.id,
        title: row.title,
        minutes: row.minutes,
        category: row.category,
        days,
      });
    }).filter(Boolean),
    answers,
    windowStart: pref && validTime(pref.window_start) ? pref.window_start : "14:30",
    windowEnd: pref && validTime(pref.window_end) ? pref.window_end : "21:00",
    selectedDay: pref && pref.selected_day >= 0 && pref.selected_day <= 6 ? pref.selected_day : todayIndex(),
    hint: !pref || pref.hint === 1,
  };
}

function writeState(userId, body) {
  const windowStart = validTime(body.windowStart) ? body.windowStart : "";
  const windowEnd = validTime(body.windowEnd) ? body.windowEnd : "";
  if (!windowStart || !windowEnd || toMinutes(windowEnd) <= toMinutes(windowStart)) return false;
  const selectedDay = Number.isInteger(body.selectedDay) && body.selectedDay >= 0 && body.selectedDay <= 6
    ? body.selectedDay
    : todayIndex();
  const answers = answersOf(body.answers);
  const hint = body.hint === true ? 1 : 0;
  const seen = new Set();
  const activities = [];
  const list = Array.isArray(body.activities) ? body.activities.slice(0, 80) : [];
  for (const raw of list) {
    const item = sanitizeActivity(raw);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    activities.push(item);
  }
  tx(() => {
    db.prepare("DELETE FROM activities WHERE user_id = ?").run(userId);
    const ins = db.prepare(`
      INSERT INTO activities (user_id, id, title, minutes, category, days, pos)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    activities.forEach((item, index) => {
      ins.run(userId, item.id, item.title, item.minutes, item.category, JSON.stringify(item.days), index);
    });
    db.prepare(`
      INSERT INTO prefs (user_id, answers, window_start, window_end, selected_day, hint)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        answers = excluded.answers,
        window_start = excluded.window_start,
        window_end = excluded.window_end,
        selected_day = excluded.selected_day,
        hint = excluded.hint
    `).run(userId, JSON.stringify(answers), windowStart, windowEnd, selectedDay, hint);
  });
  return true;
}

function seed(userId) {
  db.prepare(`
    INSERT INTO prefs (user_id, answers, window_start, window_end, selected_day, hint)
    VALUES (?, ?, '14:30', '21:00', ?, 1)
  `).run(userId, JSON.stringify([null, null, null, null]), todayIndex());
  const ins = db.prepare(`
    INSERT INTO activities (user_id, id, title, minutes, category, days, pos)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  EXAMPLES.forEach((row, index) => {
    ins.run(userId, uid(), row[0], row[1], row[2], JSON.stringify(row[3]), index);
  });
}

function openSession(userId) {
  db.prepare("DELETE FROM sessions WHERE expires <= ?").run(Date.now());
  const sid = crypto.randomBytes(32).toString("hex");
  db.prepare("INSERT INTO sessions (id, user_id, expires) VALUES (?, ?, ?)").run(sid, userId, Date.now() + WEEK);
  return sid;
}

async function register(req, res) {
  const body = await readJson(req);
  const login = cleanLogin(body.login);
  const password = cleanPass(body.password);
  if (!login) return send(res, 400, { error: "Имя: 3–24 буквы или цифры" });
  if (!password) return send(res, 400, { error: "Пароль: от 4 до 64 символов" });
  if (db.prepare("SELECT id FROM users WHERE login = ?").get(login)) {
    return send(res, 409, { error: "Такое имя уже есть" });
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const pass = hashPass(password, salt);
  let userId = 0;
  try {
    tx(() => {
      const info = db.prepare("INSERT INTO users (login, salt, pass, created) VALUES (?, ?, ?, ?)").run(login, salt, pass, Date.now());
      userId = Number(info.lastInsertRowid);
      seed(userId);
    });
  } catch (err) {
    if (String(err).includes("UNIQUE")) return send(res, 409, { error: "Такое имя уже есть" });
    throw err;
  }
  const sid = openSession(userId);
  send(res, 201, { login }, { "set-cookie": sidCookie(sid, WEEK / 1000) });
}

async function login(req, res) {
  const body = await readJson(req);
  const login = cleanLogin(body.login);
  const password = cleanPass(body.password);
  const row = login ? db.prepare("SELECT id, login, salt, pass FROM users WHERE login = ?").get(login) : null;
  const salt = row ? row.salt : "00112233445566778899aabbccddeeff";
  const pass = row ? row.pass : "ab".repeat(32);
  const ok = password && checkPass(password, salt, pass) && row;
  if (!ok) return send(res, 401, { error: "Неверное имя или пароль" });
  const sid = openSession(row.id);
  send(res, 200, { login: row.login }, { "set-cookie": sidCookie(sid, WEEK / 1000) });
}

function logout(req, res) {
  const sid = cookiesOf(req).sid || "";
  if (/^[a-f0-9]{64}$/.test(sid)) db.prepare("DELETE FROM sessions WHERE id = ?").run(sid);
  send(res, 200, { ok: true }, { "set-cookie": sidCookie("", 0) });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const route = `${req.method} ${url.pathname}`;
  try {
    if (route === "GET /health") return send(res, 200, { ok: true });
    if (route === "POST /api/register") return register(req, res);
    if (route === "POST /api/login") return login(req, res);
    if (route === "POST /api/logout") return logout(req, res);
    if (route === "GET /api/me") {
      const user = userFrom(req);
      if (!user) return send(res, 401, { error: "Нужно войти" });
      return send(res, 200, { login: user.login });
    }
    if (route === "GET /api/state") {
      const user = userFrom(req);
      if (!user) return send(res, 401, { error: "Нужно войти" });
      return send(res, 200, readState(user.id));
    }
    if (route === "PUT /api/state") {
      const user = userFrom(req);
      if (!user) return send(res, 401, { error: "Нужно войти" });
      const body = await readJson(req);
      if (!writeState(user.id, body)) return send(res, 400, { error: "Проверь время дня" });
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET" && FILES[url.pathname]) return sendFile(res, FILES[url.pathname]);
    send(res, 404, { error: "Нет такой страницы" });
  } catch (err) {
    if (err.message === "big") return send(res, 413, { error: "Слишком большой запрос" });
    if (err.message === "json") return send(res, 400, { error: "Не понял запрос" });
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: "Ошибка сервера" });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`http://127.0.0.1:${PORT}`);
});
