"use strict";

const PX = 1.4;
const PAD = 12;

const DAY_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const DAY_FULL = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];

const CATEGORIES = [
  { id: "study", label: "Учёба", color: "#2f4d6b" },
  { id: "sport", label: "Спорт", color: "#c4471a" },
  { id: "art", label: "Творчество", color: "#a15c2a" },
  { id: "music", label: "Музыка", color: "#5a3d73" },
  { id: "lang", label: "Языки", color: "#1d6a62" },
  { id: "other", label: "Другое", color: "#5c564e" },
];

const QUESTIONS = [
  {
    text: "Какое настроение прямо сейчас?",
    options: ["Тяжёлое", "Так себе", "Обычное", "Хорошее", "Отличное"],
  },
  {
    text: "Сколько сил на занятия после уроков?",
    options: ["Почти нет", "Мало", "Средне", "Хватает", "Много"],
  },
  {
    text: "Насколько легко начать дело?",
    options: ["Очень трудно", "Трудно", "Нормально", "Легко", "Сразу берусь"],
  },
  {
    text: "Каким вышел день в школе?",
    options: ["Вымотал", "Тяжёлый", "Обычный", "Спокойный", "Лёгкий"],
  },
];

const EXAMPLES = [
  ["Английский", 45, "lang", [0, 2, 4]],
  ["Бассейн", 60, "sport", [1, 3]],
  ["Рисование", 50, "art", [0, 2]],
  ["Гитара", 40, "music", [1, 4]],
  ["Математический кружок", 40, "study", [3]],
];

let seq = 1;

function uid() {
  seq += 1;
  return `a${Date.now().toString(36)}${seq}`;
}

function todayIndex() {
  return (new Date().getDay() + 6) % 7;
}

function categoryById(id) {
  return CATEGORIES.find((item) => item.id === id) || CATEGORIES[CATEGORIES.length - 1];
}

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function toMinutes(value) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatClock(mins) {
  const normalized = ((mins % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function formatScore(score) {
  return score.toFixed(1).replace(".", ",");
}

function ruLessons(count) {
  const n10 = count % 10;
  const n100 = count % 100;
  if (n10 === 1 && n100 !== 11) return `${count} занятие`;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return `${count} занятия`;
  return `${count} занятий`;
}

function validTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function exampleActivities() {
  return EXAMPLES.map(([title, minutes, category, days]) => ({
    id: uid(),
    title,
    minutes,
    category,
    days: days.slice(),
  }));
}

function profileFromScore(score) {
  const t = (score - 1) / 4;
  const breakMin = Math.round(40 - t * 32);
  let title;
  let text;
  if (score >= 4.2) {
    title = "Хорошее настроение";
    text = "Занятия встают ближе к началу дня, перерывы короткие.";
  } else if (score >= 3.4) {
    title = "Довольно бодро";
    text = "Старт в первой половине окна, паузы небольшие.";
  } else if (score >= 2.6) {
    title = "Ровное состояние";
    text = "День ближе к середине окна: не с самого начала и не у позднего вечера.";
  } else if (score >= 1.8) {
    title = "Мало сил";
    text = "Старт сдвигается к вечеру, между делами длинные паузы.";
  } else {
    title = "Тяжёлый день";
    text = "Занятия стоят ближе к вечеру, перерывы самые длинные.";
  }
  return { t, breakMin, title, text, score };
}

function buildDay(dayActivities, score, windowStart, windowEnd) {
  const startMin = toMinutes(windowStart);
  const endMin = toMinutes(windowEnd);
  const profile = profileFromScore(score);
  if (endMin <= startMin) {
    return { ok: false, reason: "range", profile, startMin, endMin };
  }
  if (!dayActivities.length) {
    return { ok: false, reason: "empty", profile, startMin, endMin };
  }

  const work = dayActivities.reduce((sum, activity) => sum + activity.minutes, 0);
  const gaps = Math.max(0, dayActivities.length - 1);
  let gap = profile.breakMin;
  let note = null;
  const room = endMin - startMin - work;
  if (room < 0) {
    gap = 0;
    note = "overflow";
  } else if (gaps > 0 && gap * gaps > room) {
    gap = Math.floor(room / gaps);
    note = "compressed";
  }

  const total = work + gap * gaps;
  const late = endMin - total;
  const raw = startMin + (late - startMin) * (1 - profile.t);
  let begin = Math.round(raw);
  if (late >= startMin) {
    const snap = Math.round(raw / 5) * 5;
    if (snap >= startMin && snap <= late) begin = snap;
    else begin = Math.max(startMin, Math.min(Math.round(raw), late));
  } else {
    begin = startMin;
    note = "overflow";
  }

  const items = [];
  let cursor = begin;
  dayActivities.forEach((activity, index) => {
    items.push({
      kind: "activity",
      start: cursor,
      end: cursor + activity.minutes,
      activity,
    });
    cursor += activity.minutes;
    if (index < dayActivities.length - 1 && gap > 0) {
      items.push({ kind: "break", start: cursor, end: cursor + gap, minutes: gap });
      cursor += gap;
    }
  });

  return {
    ok: true,
    profile,
    items,
    startMin,
    endMin,
    begin,
    finish: cursor,
    gap,
    note,
  };
}

function sanitizeActivity(raw) {
  if (!raw || typeof raw.title !== "string") return null;
  const title = raw.title.trim().slice(0, 48);
  if (!title) return null;
  const minutes = Math.max(20, Math.min(180, Math.round(Number(raw.minutes) || 45)));
  const category = CATEGORIES.some((item) => item.id === raw.category) ? raw.category : "other";
  const days = Array.isArray(raw.days)
    ? [...new Set(raw.days.map(Number).filter((day) => day >= 0 && day <= 6))].sort((a, b) => a - b)
    : [];
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : uid(),
    title,
    minutes,
    category,
    days,
  };
}

const USERS_KEY = "posle-users";
const SESSION_KEY = "posle-session";

const state = {
  activities: [],
  answers: [null, null, null, null],
  windowStart: "14:30",
  windowEnd: "21:00",
  selectedDay: todayIndex(),
  hint: true,
  editingId: null,
  quizOpen: true,
  user: null,
};

function userKey(login) {
  return login.toLocaleLowerCase("ru");
}

function readUsers() {
  try {
    const data = JSON.parse(localStorage.getItem(USERS_KEY) || "{}");
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

function writeUsers(users) {
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
}

function freshProfile(password) {
  return {
    password,
    activities: exampleActivities(),
    answers: [null, null, null, null],
    windowStart: "14:30",
    windowEnd: "21:00",
    selectedDay: todayIndex(),
    hint: true,
  };
}

function applyRemote(data) {
  const activities = Array.isArray(data.activities)
    ? data.activities.map(sanitizeActivity).filter(Boolean)
    : [];
  const answers = Array.isArray(data.answers) && data.answers.length === 4
    ? data.answers.map((value) => (value >= 1 && value <= 5 ? value : null))
    : [null, null, null, null];
  state.activities = activities;
  state.answers = answers;
  state.windowStart = validTime(data.windowStart) ? data.windowStart : "14:30";
  state.windowEnd = validTime(data.windowEnd) ? data.windowEnd : "21:00";
  state.selectedDay = Number.isInteger(data.selectedDay) && data.selectedDay >= 0 && data.selectedDay <= 6
    ? data.selectedDay
    : todayIndex();
  state.hint = data.hint === true;
  state.editingId = null;
  state.quizOpen = answers.some((value) => value == null);
  document.getElementById("win-start").value = state.windowStart;
  document.getElementById("win-end").value = state.windowEnd;
}

function save() {
  if (!state.user) return;
  const users = readUsers();
  const key = userKey(state.user.login);
  const prev = users[key];
  if (!prev) return;
  users[key] = {
    password: prev.password,
    activities: state.activities,
    answers: state.answers,
    windowStart: state.windowStart,
    windowEnd: state.windowEnd,
    selectedDay: state.selectedDay,
    hint: state.hint,
  };
  writeUsers(users);
}

function showGate() {
  state.user = null;
  document.getElementById("gate").hidden = false;
  document.getElementById("app").hidden = true;
}

function showApp(user) {
  state.user = user;
  document.getElementById("who-name").textContent = user.login;
  document.getElementById("gate").hidden = true;
  document.getElementById("app").hidden = false;
}

function commit() {
  save();
  render();
}

function scoreOf(answers) {
  if (answers.some((value) => value == null)) return null;
  return answers.reduce((sum, value) => sum + value, 0) / answers.length;
}

function activitiesForSelectedDay() {
  return state.activities.filter((activity) => activity.days.includes(state.selectedDay));
}

function resetEditor() {
  state.editingId = null;
  document.getElementById("editor").reset();
  document.getElementById("editor-title").textContent = "Новое занятие";
  document.getElementById("save-activity").textContent = "Добавить";
  document.getElementById("cancel-edit").hidden = true;
  document.getElementById("form-error").textContent = "";
}

function renderWeek() {
  const today = todayIndex();
  document.getElementById("week").innerHTML = DAY_SHORT.map((label, index) => {
    const count = state.activities.filter((activity) => activity.days.includes(index)).length;
    const selected = index === state.selectedDay;
    return `<button type="button" role="tab" data-day="${index}" aria-selected="${selected}" class="${index === today ? "today" : ""}">
      <strong>${label}</strong>
      <small>${count ? ruLessons(count) : "пусто"}</small>
    </button>`;
  }).join("");
}

function renderQuiz() {
  const progress = document.getElementById("quiz-progress");
  const answered = state.answers.filter((value) => value != null).length;
  progress.textContent = answered === 4 ? "Все четыре ответа есть" : `Отвечено ${answered} из 4`;
  const root = document.getElementById("quiz");
  const score = scoreOf(state.answers);
  const fills = `<div class="fills">
      <span class="sub">Можно ответить самому или подставить готовый день:</span>
      <button type="button" data-fill="good">Подставить хорошее</button>
      <button type="button" data-fill="bad">Подставить плохое</button>
    </div>`;

  if (score != null && !state.quizOpen) {
    const profile = profileFromScore(score);
    root.innerHTML = `<div class="summary">
        <div>
          <p class="eyebrow">Результат</p>
          <p class="score-title">${esc(profile.title)}</p>
          <p class="note">${esc(profile.text)}</p>
        </div>
        <div class="score-box">
          <strong>${formatScore(score)}</strong>
          <span>из 5</span>
        </div>
      </div>
      <div class="fills">
        <button type="button" data-fill="good">Подставить хорошее</button>
        <button type="button" data-fill="bad">Подставить плохое</button>
        <button type="button" data-action="edit-quiz">Изменить ответы</button>
        <button type="button" data-action="reset-quiz">Сбросить тест</button>
      </div>`;
    return;
  }

  root.innerHTML = `<div class="q-grid">${QUESTIONS.map((question, index) => `
      <div>
        <div class="q-title">${esc(question.text)}</div>
        <div class="opts">
          ${question.options.map((option, optionIndex) => {
            const value = optionIndex + 1;
            const pressed = state.answers[index] === value;
            return `<button type="button" class="opt" data-q="${index}" data-v="${value}" aria-pressed="${pressed}">${esc(option)}</button>`;
          }).join("")}
        </div>
      </div>`).join("")}
    </div>
    ${fills}`;
}

function renderActivities() {
  document.getElementById("hint").hidden = !state.hint;
  document.getElementById("clear-all").hidden = state.activities.length === 0;
  document.getElementById("restore").hidden = state.activities.length > 0;
  const list = document.getElementById("activity-list");
  if (!state.activities.length) {
    list.innerHTML = `<li class="placeholder">Список пуст. Добавь занятие — оно встанет на выбранный день.</li>`;
    return;
  }
  list.innerHTML = state.activities.map((activity, index) => {
    const category = categoryById(activity.category);
    const on = activity.days.includes(state.selectedDay);
    const editing = state.editingId === activity.id;
    const days = DAY_SHORT.map((label, day) => {
      const pressed = activity.days.includes(day);
      return `<button type="button" data-day="${day}" aria-pressed="${pressed}" aria-label="${label}">${label}</button>`;
    }).join("");
    return `<li class="item${on ? " is-on" : ""}${editing ? " is-editing" : ""}" data-id="${esc(activity.id)}">
      <div class="item-main">
        <span class="swatch" style="--c:${category.color}"></span>
        <div>
          <span class="item-title">${esc(activity.title)}</span>
          <span class="meta">${activity.minutes} мин · ${esc(category.label)}${on ? " · в этот день" : ""}</span>
        </div>
        <div class="item-actions">
          <div class="icon-row">
            <button type="button" class="mini" data-action="up" aria-label="Раньше в дне" ${index === 0 ? "disabled" : ""}>↑</button>
            <button type="button" class="mini" data-action="down" aria-label="Позже в дне" ${index === state.activities.length - 1 ? "disabled" : ""}>↓</button>
          </div>
          <button type="button" class="mini" data-action="edit">Изменить</button>
          <button type="button" class="danger" data-action="delete">Удалить</button>
        </div>
      </div>
      <div class="day-toggles">${days}</div>
    </li>`;
  }).join("");
}

function renderMood(score) {
  const caption = document.getElementById("sun-caption");
  const scoreNode = document.getElementById("sun-score");
  if (score == null) {
    document.documentElement.style.setProperty("--mood", "0.55");
    caption.textContent = "Ждёт тест";
    scoreNode.textContent = "Солнце сдвинется после ответов";
    return;
  }
  const profile = profileFromScore(score);
  document.documentElement.style.setProperty("--mood", profile.t.toFixed(3));
  caption.textContent = profile.title;
  scoreNode.textContent = `Балл ${formatScore(score)} из 5`;
}

function renderStats(plan, score) {
  const stats = document.getElementById("stats");
  const note = document.getElementById("plan-note");
  if (!plan || !plan.ok) {
    stats.innerHTML = `
      <li><span>Начало</span><strong>—</strong></li>
      <li><span>Пауза</span><strong>—</strong></li>
      <li><span>Конец</span><strong>—</strong></li>`;
    if (score == null) {
      note.textContent = "Сначала четыре вопроса. По баллу программа выбирает, насколько рано начать и какой длины сделать перерывы.";
    } else if (plan && plan.reason === "range") {
      note.textContent = "Поставь конец дня позже начала.";
    } else if (plan && plan.reason === "empty") {
      note.textContent = plan.profile.text;
    } else {
      note.textContent = "";
    }
    return;
  }
  stats.innerHTML = `
    <li><span>Начало</span><strong>${formatClock(plan.begin)}</strong></li>
    <li><span>Пауза</span><strong>${plan.gap ? `${plan.gap} мин` : "—"}</strong></li>
    <li><span>Конец</span><strong>${formatClock(plan.finish)}</strong></li>`;
  note.textContent = plan.profile.text;
}

function renderSchedule() {
  const dayName = DAY_FULL[state.selectedDay];
  const todays = activitiesForSelectedDay();
  const kicker = document.getElementById("schedule-kicker");
  kicker.textContent = `${dayName.charAt(0).toUpperCase()}${dayName.slice(1)} · ${todays.length ? ruLessons(todays.length) : "нет занятий"}`;
  const score = scoreOf(state.answers);
  renderMood(score);
  const schedule = document.getElementById("schedule");
  if (score == null) {
    renderStats(null, null);
    schedule.innerHTML = `<div class="placeholder">Ответь на тест — и занятия выбранного дня сами встанут по времени. Хороший балл поднимает их выше, плохой опускает к вечеру.</div>`;
    return;
  }
  const plan = buildDay(todays, score, state.windowStart, state.windowEnd);
  renderStats(plan, score);
  if (!plan.ok) {
    const message = plan.reason === "range"
      ? "Конец дня должен быть позже начала."
      : "На этот день ничего не отмечено. Поставь день на карточке или добавь занятие — оно попадёт сюда.";
    schedule.innerHTML = `<div class="placeholder">${message}</div>`;
    return;
  }

  const displayEnd = Math.max(plan.endMin, plan.finish);
  const height = (displayEnd - plan.startMin) * PX + PAD * 2;
  const marks = [];
  const firstMark = Math.ceil(plan.startMin / 30) * 30;
  for (let minute = firstMark; minute <= displayEnd; minute += 30) {
    const top = PAD + (minute - plan.startMin) * PX;
    marks.push(`<span class="mark" style="top:${top}px"></span>`);
  }
  const labels = [];
  const labelStart = plan.startMin % 30 === 0 ? plan.startMin : firstMark;
  for (let minute = labelStart; minute <= displayEnd; minute += 30) {
    if (minute < plan.startMin) continue;
    const top = PAD + (minute - plan.startMin) * PX;
    labels.push(`<span style="top:${top}px">${formatClock(minute)}</span>`);
  }
  if (plan.startMin % 30 !== 0) {
    labels.unshift(`<span style="top:${PAD}px">${formatClock(plan.startMin)}</span>`);
  }

  const free = [];
  if (plan.begin - plan.startMin >= 25) {
    const top = PAD;
    const blockHeight = (plan.begin - plan.startMin) * PX;
    free.push(`<div class="free" style="top:${top}px;height:${blockHeight}px">свободно до ${formatClock(plan.begin)}</div>`);
  }
  if (plan.endMin - plan.finish >= 25) {
    const top = PAD + (plan.finish - plan.startMin) * PX;
    const blockHeight = (plan.endMin - plan.finish) * PX;
    free.push(`<div class="free" style="top:${top}px;height:${blockHeight}px">свободно до ${formatClock(plan.endMin)}</div>`);
  }

  const blocks = plan.items.map((item) => {
    const top = PAD + (item.start - plan.startMin) * PX;
    const blockHeight = Math.max(8, (item.end - item.start) * PX - 4);
    if (item.kind === "break") {
      const pill = blockHeight < 22 ? " pill" : "";
      const label = `<span>перерыв ${item.minutes} мин</span>`;
      return `<div class="block break${pill}" style="top:${top}px;height:${blockHeight}px" role="listitem">${label}</div>`;
    }
    const category = categoryById(item.activity.category);
    const compact = blockHeight < 36 ? " tiny" : blockHeight < 58 ? " compact" : "";
    return `<div class="block activity${compact}" style="top:${top}px;height:${blockHeight}px;--c:${category.color}" role="listitem">
      <span class="when">${formatClock(item.start)}–${formatClock(item.end)}</span>
      <strong>${esc(item.activity.title)}</strong>
      <em class="kind">${esc(category.label)} · ${item.activity.minutes} мин</em>
    </div>`;
  }).join("");

  let nowLine = "";
  if (state.selectedDay === todayIndex()) {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    if (nowMin >= plan.startMin && nowMin <= displayEnd) {
      const top = PAD + (nowMin - plan.startMin) * PX;
      nowLine = `<div class="now" style="top:${top}px"><i>сейчас ${formatClock(nowMin)}</i></div>`;
    }
  }

  let warning = "";
  if (plan.note === "overflow") {
    warning = `<div class="warn">Даже без пауз день длиннее окна. Сдвинь «закончить до» позже или сократи занятия.</div>`;
  } else if (plan.note === "compressed") {
    warning = `<div class="warn">Паузы короче, чем просит настроение: иначе занятия не укладываются до конца окна.</div>`;
  }

  schedule.innerHTML = `${warning}
    <div class="timeline" role="list" aria-label="Расписание на ${dayName}">
      <div class="gutter">${labels.join("")}</div>
      <div class="track" style="height:${height}px">${marks.join("")}${free.join("")}${blocks}${nowLine}</div>
    </div>`;
}

function render() {
  renderWeek();
  renderQuiz();
  renderActivities();
  renderSchedule();
}

function startEdit(id) {
  const activity = state.activities.find((item) => item.id === id);
  if (!activity) return;
  state.editingId = id;
  document.getElementById("title").value = activity.title;
  document.getElementById("minutes").value = String(activity.minutes);
  document.getElementById("category").value = activity.category;
  document.getElementById("editor-title").textContent = "Изменить занятие";
  document.getElementById("save-activity").textContent = "Сохранить";
  document.getElementById("cancel-edit").hidden = false;
  document.getElementById("form-error").textContent = "";
  render();
  document.getElementById("title").focus();
}

function moveActivity(id, direction) {
  const index = state.activities.findIndex((item) => item.id === id);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= state.activities.length) return;
  const [item] = state.activities.splice(index, 1);
  state.activities.splice(next, 0, item);
  state.hint = false;
  commit();
}

function toggleDay(id, day) {
  const activity = state.activities.find((item) => item.id === id);
  if (!activity) return;
  if (activity.days.includes(day)) activity.days = activity.days.filter((value) => value !== day);
  else activity.days = activity.days.concat(day).sort((a, b) => a - b);
  state.hint = false;
  commit();
}

function removeActivity(id) {
  state.activities = state.activities.filter((item) => item.id !== id);
  if (state.editingId === id) resetEditor();
  state.hint = false;
  commit();
}

document.getElementById("week").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  state.selectedDay = Number(button.dataset.day);
  commit();
});

document.getElementById("quiz").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.fill === "good") {
    state.answers = [5, 5, 5, 5];
    state.quizOpen = false;
    commit();
    return;
  }
  if (button.dataset.fill === "bad") {
    state.answers = [1, 1, 1, 1];
    state.quizOpen = false;
    commit();
    return;
  }
  if (button.dataset.action === "edit-quiz") {
    state.quizOpen = true;
    render();
    return;
  }
  if (button.dataset.action === "reset-quiz") {
    state.answers = [null, null, null, null];
    state.quizOpen = true;
    commit();
    return;
  }
  if (button.dataset.q != null) {
    state.answers[Number(button.dataset.q)] = Number(button.dataset.v);
    if (state.answers.every((value) => value != null)) state.quizOpen = false;
    commit();
  }
});

document.getElementById("activity-list").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const item = button.closest(".item");
  if (!item) return;
  const id = item.dataset.id;
  if (button.dataset.day != null) {
    toggleDay(id, Number(button.dataset.day));
    return;
  }
  if (button.dataset.action === "delete") removeActivity(id);
  else if (button.dataset.action === "edit") startEdit(id);
  else if (button.dataset.action === "up") moveActivity(id, -1);
  else if (button.dataset.action === "down") moveActivity(id, 1);
});

document.getElementById("editor").addEventListener("submit", (event) => {
  event.preventDefault();
  const title = document.getElementById("title").value.trim();
  const minutes = Number(document.getElementById("minutes").value);
  const category = document.getElementById("category").value;
  const error = document.getElementById("form-error");
  if (!title) {
    error.textContent = "Напиши название.";
    return;
  }
  if (!Number.isFinite(minutes) || minutes < 20 || minutes > 180) {
    error.textContent = "Длительность от 20 до 180 минут.";
    return;
  }
  error.textContent = "";
  if (state.editingId) {
    const activity = state.activities.find((item) => item.id === state.editingId);
    if (activity) {
      activity.title = title.slice(0, 48);
      activity.minutes = Math.round(minutes);
      activity.category = categoryById(category).id;
    }
  } else {
    state.activities.push({
      id: uid(),
      title: title.slice(0, 48),
      minutes: Math.round(minutes),
      category: categoryById(category).id,
      days: [state.selectedDay],
    });
  }
  state.hint = false;
  resetEditor();
  commit();
});

document.getElementById("cancel-edit").addEventListener("click", () => {
  resetEditor();
  render();
});

document.getElementById("clear-all").addEventListener("click", () => {
  if (!state.activities.length) return;
  if (!confirm("Удалить все занятия из списка?")) return;
  state.activities = [];
  state.hint = false;
  resetEditor();
  commit();
});

document.getElementById("restore").addEventListener("click", () => {
  state.activities = exampleActivities();
  state.hint = true;
  resetEditor();
  commit();
});

function onWindowChange() {
  const startInput = document.getElementById("win-start");
  const endInput = document.getElementById("win-end");
  const start = startInput.value.trim();
  const end = endInput.value.trim();
  if (!validTime(start) || !validTime(end) || toMinutes(end) <= toMinutes(start)) {
    startInput.value = state.windowStart;
    endInput.value = state.windowEnd;
    return;
  }
  state.windowStart = start;
  state.windowEnd = end;
  commit();
}

document.getElementById("win-start").addEventListener("change", onWindowChange);
document.getElementById("win-end").addEventListener("change", onWindowChange);

let gateMode = "in";

function setGateMode(mode) {
  gateMode = mode;
  const up = mode === "up";
  document.getElementById("tab-in").setAttribute("aria-pressed", String(!up));
  document.getElementById("tab-up").setAttribute("aria-pressed", String(up));
  document.getElementById("gate-pass2-label").hidden = !up;
  document.getElementById("gate-submit").textContent = up ? "Создать" : "Войти";
  document.getElementById("gate-pass").autocomplete = up ? "new-password" : "current-password";
  document.getElementById("gate-error").textContent = "";
}

document.getElementById("tab-in").addEventListener("click", () => setGateMode("in"));
document.getElementById("tab-up").addEventListener("click", () => setGateMode("up"));

document.getElementById("gate-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const login = document.getElementById("gate-login").value.trim();
  const password = document.getElementById("gate-pass").value;
  const again = document.getElementById("gate-pass2").value;
  const error = document.getElementById("gate-error");
  if (!/^[\p{L}\p{N}_-]{3,24}$/u.test(login)) {
    error.textContent = "Имя: 3–24 буквы или цифры.";
    return;
  }
  if (password.length < 4 || password.length > 64) {
    error.textContent = "Пароль: от 4 до 64 символов.";
    return;
  }
  if (gateMode === "up" && password !== again) {
    error.textContent = "Пароли не совпадают.";
    return;
  }
  error.textContent = "";
  const users = readUsers();
  const key = userKey(login);
  if (gateMode === "up") {
    if (users[key]) {
      error.textContent = "Такое имя уже есть.";
      return;
    }
    users[key] = freshProfile(password);
    users[key].name = login;
    writeUsers(users);
  } else {
    const found = users[key];
    if (!found || found.password !== password) {
      error.textContent = "Неверное имя или пароль.";
      return;
    }
  }
  localStorage.setItem(SESSION_KEY, key);
  document.getElementById("gate-pass").value = "";
  document.getElementById("gate-pass2").value = "";
  openApp();
});

document.getElementById("logout").addEventListener("click", () => {
  localStorage.removeItem(SESSION_KEY);
  location.reload();
});

function openApp() {
  const key = localStorage.getItem(SESSION_KEY);
  const profile = key ? readUsers()[key] : null;
  if (!profile) {
    localStorage.removeItem(SESSION_KEY);
    showGate();
    return;
  }
  applyRemote(profile);
  resetEditor();
  showApp({ login: profile.name || key });
  render();
}

openApp();
