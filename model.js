export const START = 13 * 60 + 30;
export const USERS = Array.from({ length: 8 }, (_, i) => "成员 " + String(i + 1).padStart(2, "0"));
export const LEVELS = ["普通", "一般紧急", "特别紧急"];
export const CAPACITY = 24;

function job(id, name, user, submitted, duration, memory, level = 0, extra = {}) {
  return { id, name, user, submitted, duration, memory, level, bypasses: 0, ...extra };
}

export function seed() {
  return {
    time: START, nextJob: 108, nextBooking: 203,
    cards: [
      ["图像去噪训练", 1, 35, 19, 0], ["点云特征提取", 2, 60, 17, 0],
      ["小样本训练", 5, 110, 21, 0], ["检查点验证", 3, 15, 12, 1],
    ].map(([name, user, remaining, memory, repeats], i) => ({
      id: i + 1, end: START + remaining,
      running: job(null, name, user, START - 30, remaining + 30, memory),
      lastUser: user, streak: 1 + repeats, streakMinutes: 30 + remaining + repeats * 15,
    })),
    queue: [
      job(103, "多模态模型训练", 0, START - 125, 90, 20),
      job(105, "数据增强验证", 2, START - 55, 45, 12, 0, { latest: 16 * 60 }),
      job(106, "检查点回归测试", 3, START - 30, 25, 8, 0, { bypasses: 1 }),
      job(107, "消融实验补跑", 6, START - 10, 25, 16, 2, {
        deadline: 14 * 60 + 40, reason: "汇报材料当天 14:40 截止，补跑缺少的消融对照。",
      }),
    ],
    bookings: [
      { id: 201, cards: [1, 2], user: 4, from: 15 * 60 + 30, to: 16 * 60 + 30, purpose: "模型复现" },
      { id: 202, cards: [4], user: 7, from: 16 * 60, to: 17 * 60, purpose: "共享数据预处理" },
    ],
    finished: 0,
  };
}

export const time = (m) => {
  const hours = Math.floor(m / 60) % 24;
  const value = String(hours).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
  return m >= 1440 ? "次日 " + value : value;
};
const earliest = (a, b) => a.submitted - b.submitted || a.id - b.id;
export const isProtected = (j, now) => now - j.submitted >= 120 || j.bypasses >= 2;

export function points(j, card, now, slot = now) {
  const waiting = Math.min(24, Math.floor((now - j.submitted) / 10) * 2);
  const jump = j.bypasses >= 1 ? 8 : 0;
  const duration = j.duration <= 30 ? 6 : j.duration <= 60 ? 4 : j.duration <= 120 ? 2 : j.duration <= 240 ? 1 : 0;
  const urgent = [0, 15, 30][j.level];
  const streak = card?.lastUser === j.user && card.end === slot
    ? -Math.min(24, card.streak * 6 + Math.floor(card.streakMinutes / 30) * 2) : 0;
  return { waiting, jump, duration, urgent, streak, total: waiting + jump + duration + urgent + streak };
}

export function ordered(queue, card, now, slot = now) {
  return queue.toSorted((a, b) => {
    const aGuard = isProtected(a, now), bGuard = isProtected(b, now);
    if (aGuard !== bGuard) return aGuard ? -1 : 1;
    if (aGuard) return earliest(a, b);
    return points(b, card, now, slot).total - points(a, card, now, slot).total || earliest(a, b);
  });
}

const overlap = (a, b, c, d) => a < d && c < b;
const calendar = (bookings, card) => bookings.filter((b) => b.cards.includes(card)).toSorted((a, b) => a.from - b.from);

export function earliestSlot(bookings, card, start, duration) {
  for (const b of calendar(bookings, card)) {
    if (overlap(start, start + duration, b.from, b.to)) start = b.to;
  }
  return start;
}

function forecast(queue, state, chosen, target) {
  const ready = state.cards.map((card) => Math.max(state.time, card.end));
  const starts = new Map();
  if (chosen) {
    ready[target.id - 1] = state.time + chosen.duration;
    starts.set(chosen.id, state.time);
  }
  for (const j of queue) {
    if (j === chosen) continue;
    const startsByCard = state.cards.map((card, i) => earliestSlot(state.bookings, card.id, ready[i], j.duration));
    const start = Math.min(...startsByCard);
    ready[startsByCard.indexOf(start)] = start + j.duration;
    starts.set(j.id, start);
  }
  return starts;
}

function canHonor(queue, current, next) {
  return queue.every((j) => j.latest == null || next.get(j.id) <= Math.max(j.latest, current.get(j.id)));
}

export function plan(state, card) {
  const queue = state.queue;
  const fifo = queue.toSorted(earliest);
  const baseline = forecast(fifo, state);
  const canUse = (j) => earliestSlot(state.bookings, card.id, state.time, j.duration) === state.time;
  const acceptable = (j) => canUse(j) && canHonor(queue, baseline, forecast(fifo, state, j, card));
  const ranks = ordered(queue, card, state.time);
  const guarded = ranks.filter((j) => isProtected(j, state.time));
  const chosen = guarded.length
    ? guarded.find(acceptable) ?? fifo.find((j) => !guarded.includes(j) && acceptable(j))
    : ranks.find(acceptable);
  return { chosen, first: fifo.find(canUse) };
}

export function book(state, booking) {
  if (!booking.cards.length || !Number.isInteger(booking.from) || !Number.isInteger(booking.to)
    || booking.from < state.time || booking.from >= booking.to) return "请选择有效的卡和开始、结束时间。";
  for (const id of booking.cards) {
    const card = state.cards[id - 1];
    if (card.end > booking.from) return "GPU " + id + " 预计运行至 " + time(card.end) + "，请选择更晚的时段。";
    const conflict = state.bookings.find((b) => b.cards.includes(id) && overlap(booking.from, booking.to, b.from, b.to));
    if (conflict) return "GPU " + id + " 已约 " + time(conflict.from) + "–" + time(conflict.to) + "，请修改时段。";
  }
  const queue = state.queue.toSorted(earliest);
  const next = { ...state, bookings: [...state.bookings, booking] };
  if (!canHonor(queue, forecast(queue, state), forecast(queue, next))) return "这段预约会推迟已有的最迟开工承诺，请选择其他时段。";
  return null;
}

export function step(state) {
  const now = state.time;
  const candidate = state.cards.some((card) => card.end <= now && plan(state, card).chosen);
  if (!candidate) {
    const boundaries = [...state.cards.map((card) => card.end), ...state.bookings.flatMap((b) => [b.from, b.to])];
    const next = Math.min(...boundaries.filter((t) => t > now));
    if (!Number.isFinite(next)) return { launched: [], changed: false };
    state.time = next;
  }
  const finished = state.cards.filter((card) => card.running && card.end <= state.time);
  for (const card of finished) card.running = null;
  state.finished += finished.length;
  const launched = [], displaced = [];
  for (const card of state.cards.filter((card) => !card.running)) {
    const { chosen, first } = plan(state, card);
    if (!chosen) continue;
    const contiguous = card.end === state.time && card.lastUser === chosen.user;
    if (first?.submitted < chosen.submitted && first.user !== chosen.user) displaced.push(first);
    card.running = chosen;
    card.streak = contiguous ? card.streak + 1 : 1;
    card.streakMinutes = contiguous ? card.streakMinutes + chosen.duration : chosen.duration;
    card.lastUser = chosen.user;
    card.end = state.time + chosen.duration;
    state.queue = state.queue.filter((j) => j !== chosen);
    launched.push({ job: chosen, card: card.id });
  }
  for (const j of displaced) if (state.queue.includes(j)) j.bypasses += 1;
  return { launched, finished, changed: true };
}

export function estimates(state) {
  const copy = structuredClone(state);
  const starts = new Map();
  while (copy.queue.length) {
    const moved = step(copy);
    if (!moved.changed) break;
    for (const { job, card } of moved.launched) starts.set(job.id, { time: copy.time, card });
  }
  return starts;
}
