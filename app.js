import { CAPACITY, LEVELS, START, USERS, book, estimates, isProtected, ordered, points, seed, step, time } from "./model.js";

const key = "lab-gpu-queue-demo-v1";
const byId = (id) => document.getElementById(id);
const modal = byId("modal");
const escapeText = (text) => String(text ?? "").replace(/[&<>"']/g, (ch) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[ch]);
function restore() {
  try { return JSON.parse(sessionStorage.getItem(key)) ?? seed(); }
  catch { return seed(); }
}
let state = restore();
let tab = "queue";

function persist() {
  try { sessionStorage.setItem(key, JSON.stringify(state)); } catch {}
}

const gpu = (id) => "GPU " + String(id).padStart(2, "0");
const clockInput = (n) => time(n % 1440);
const parseTime = (str) => {
  if (!str) return null;
  const [hour, minute] = str.split(":").map(Number);
  return hour * 60 + minute;
};
const activeBooking = (card) => state.bookings.find((b) => b.cards.includes(card.id) && b.from <= state.time && state.time < b.to);
const referenceCard = () => state.cards.reduce((a, b) => {
  const ready = (c) => Math.max(state.time, c.end, activeBooking(c)?.to ?? 0);
  return ready(b) < ready(a) ? b : a;
});

function notice(message) {
  const el = byId("notice");
  el.textContent = message;
  el.hidden = !message;
}

function render() {
  const idle = state.cards.filter((card) => !card.running && !activeBooking(card)).length;
  byId("timebar").innerHTML = `<span class="clock">演示时间 <b>${time(state.time)}</b></span><span class="available">${idle} 张空闲</span>`;
  byId("cards").innerHTML = state.cards.map((card) => {
    const booking = activeBooking(card);
    const busy = card.running;
    const used = busy?.memory ?? 0;
    const phase = busy ? "运行中" : booking ? "预约占用" : "空闲";
    const body = busy ? escapeText(busy.name) : booking ? escapeText(booking.purpose) : "可分配";
    const info = busy ? USERS[busy.user] + " · 预计 " + time(card.end) + " 释放"
      : booking ? USERS[booking.user] + " · " + time(booking.to) + " 释放" : "等待队列中的下一项任务";
    return `<article class="card"><div class="card-top"><span class="gpu"><i class="chip"></i>${gpu(card.id)}</span><span class="pill ${busy ? "running" : booking ? "protect" : "free"}">${phase}</span></div>
      <div class="current">${body}</div><div class="muted card-note">${info}</div>
      <div class="memory"><span>显存</span><b>${used} <small>/ ${CAPACITY} GiB</small></b></div>
      <div class="meter" aria-label="显存用量" role="meter" aria-valuemin="0" aria-valuemax="${CAPACITY}" aria-valuenow="${used}"><i style="--used:${100 * used / CAPACITY}%"></i></div></article>`;
  }).join("");

  document.querySelectorAll("[data-tab]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.tab === tab)));
  byId("queue-count").textContent = state.queue.length;
  byId("booking-count").textContent = state.bookings.filter((b) => b.to > state.time).length;
  byId("advance").disabled = !state.cards.some((card) => card.running) && !state.queue.length &&
    !state.bookings.some((booking) => booking.to > state.time);
  byId("content").innerHTML = tab === "queue" ? queueView() : bookingsView();
}

function slot(card) {
  return Math.max(state.time, card.end, activeBooking(card)?.to ?? 0);
}

function queueView() {
  const ref = referenceCard();
  const plan = estimates(state);
  const rows = ordered(state.queue, ref, state.time, slot(ref)).map((j, i) => {
    const predicted = plan.get(j.id);
    const count = points(j, ref, state.time, slot(ref));
    const priority = isProtected(j, state.time) ? "等待保护" : j.requested ? "待核验" : LEVELS[j.level];
    const color = isProtected(j, state.time) ? "protect" : j.requested ? "pending" : j.level ? "hot" : "normal";
    return `<tr><td class="rank">${String(i + 1).padStart(2, "0")}</td>
      <td><strong>${escapeText(j.name)}</strong><small>T-${j.id} · 显存 ≥ ${j.memory} GiB</small></td>
      <td><span class="member">${USERS[j.user]}</span></td><td>${j.duration} 分钟</td>
      <td><span class="pill ${color}">${priority}</span></td>
      <td><button class="score" data-detail="${j.id}" title="查看计分明细">${count.total} 分 <span aria-hidden="true">⤢</span></button></td>
      <td><strong>${predicted ? time(predicted.time) : "待排程"}</strong><small>${predicted ? gpu(predicted.card) : ""}</small></td></tr>`;
  }).join("");
  return `
    <div class="queue-meta"><span>排序参考 <b>${gpu(ref.id)}</b> · 保护组优先，同分先提交</span><button class="link-button" data-rules type="button">优先级规则</button></div>
    <div class="table-scroll" tabindex="0" aria-label="任务队列"><table><thead><tr><th scope="col">顺位</th><th scope="col">任务</th><th scope="col">申请人</th><th scope="col">预计用时</th><th scope="col">优先级</th><th scope="col">得分</th><th scope="col">预计开工</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="7" class="empty">队列已清空。可提交新的演示任务。</td></tr>'}</tbody></table></div>`;
}

function bookingsView() {
  const rows = state.bookings.toSorted((a, b) => a.from - b.from).map((b) => {
    const ended = b.to <= state.time;
    return `<tr><td><strong>${time(b.from)} – ${time(b.to)}</strong></td>
      <td>${b.cards.map(gpu).join("、")}</td><td>${USERS[b.user]}</td><td>${escapeText(b.purpose)}</td>
      <td><span class="pill ${ended ? "normal" : "free"}">${ended ? "已结束" : b.from <= state.time ? "进行中" : "已确认"}</span></td>
      <td>${!ended && b.id >= 203 ? `<button class="link-button" data-cancel="${b.id}" type="button">取消预约</button>` : "—"}</td></tr>`;
  }).join("");
  return `
    <div class="queue-meta"><span>已确认的时段在排程时保留。登记前会核对运行任务和预约冲突。</span></div>
    <div class="table-scroll" tabindex="0" aria-label="预约登记"><table><thead><tr><th scope="col">预约时段</th><th scope="col">设备</th><th scope="col">登记人</th><th scope="col">用途</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="6" class="empty">暂无预约。</td></tr>'}</tbody></table></div>`;
}

function show(title, subtitle, body) {
  modal.innerHTML = `<div class="modal-title"><div><h2 id="dialog-title">${title}</h2><p>${subtitle}</p></div><button type="button" class="close" aria-label="关闭" data-close>×</button></div>${body}`;
  modal.showModal();
}
function memberChoices() {
  return USERS.map((u, i) => `<option value="${i}">${u}</option>`).join("");
}
function controls(label) {
  return `<p id="form-error" class="form-error" role="alert" hidden></p><div class="modal-actions"><button type="button" data-close>取消</button><button class="primary" type="submit">${label}</button></div>`;
}
function application() {
  show("申请任务", "填写预计用时与显存要求，加急由值班员核验后加分。", `
    <form id="job-form">
    <label class="full">任务名称<input name="name" maxlength="40" required placeholder="例如 消融对照组补跑"></label>
    <div class="form-grid">
    <label>申请人<select name="user">${memberChoices()}</select></label>
    <label>预计用时（分钟）<input type="number" name="duration" min="5" max="360" value="30" required></label>
    <label>最低显存（GiB）<input type="number" name="memory" min="1" max="${CAPACITY}" value="12" required></label>
    <label>最迟开工（可选）<input type="time" name="latest"></label>
    <label class="full">紧急程度<select name="level" id="urgency"><option value="0">普通</option><option value="1">一般紧急</option><option value="2">特别紧急</option></select></label>
    <div id="urgency-fields" class="full extra" hidden>
      <label>完成截止时间<input type="time" name="deadline"></label>
      <label>加急理由与依据<textarea name="reason" maxlength="140" rows="3" placeholder="说明为什么着急、什么时候必须完成"></textarea></label>
    </div></div>
    ${controls("提交入队")}</form>`);
}
function reservation() {
  const next = Math.max(START + 60, Math.ceil((state.time + 15) / 15) * 15);
  show("登记预约", "核对所选 GPU 在整段时间内是否可约。", `
    <form id="booking-form"><label>登记人<select name="user">${memberChoices()}</select></label>
    <div class="form-grid">
    <label>开始时间<input type="time" name="from" value="${clockInput(next)}" required></label>
    <label>结束时间<input type="time" name="to" value="${clockInput(next + 60)}" required></label>
    </div>
    <fieldset><legend>选择设备</legend><div class="choices">${state.cards.map((card) => `<label><input type="checkbox" name="card" value="${card.id}"> ${gpu(card.id)}</label>`).join("")}</div></fieldset>
    <label>预约用途<input name="purpose" maxlength="45" required placeholder="例如 复现基线结果"></label>
    ${controls("确认预约")}</form>`);
}
function scoreDetails(j) {
  const ref = referenceCard();
  const score = points(j, ref, state.time, slot(ref));
  const notes = isProtected(j, state.time)
    ? "已进入等待保护组，优先按提交顺序选取。"
    : "以 " + gpu(ref.id) + " 为参考，等卡释放后会重算。";
  const summary = [["等待 " + (state.time - j.submitted) + " 分钟", score.waiting], ["被抢先 " + j.bypasses + " 次", score.jump],
    ["预计运行 " + j.duration + " 分钟", score.duration], ["紧急程度 · " + LEVELS[j.level], score.urgent], ["同卡连续使用扣分", score.streak]];
  show(escapeText(j.name), notes, `
    <dl class="breakdown">${summary.map(([name, value]) => `<div><dt>${name}</dt><dd>${value > 0 ? "+" : ""}${value}</dd></div>`).join("")}
    <div class="score-total"><dt>当前总分</dt><dd>${score.total} 分</dd></div></dl>
    ${j.reason ? `<div class="reason"><b>${j.requested ? "申请加急 · " + LEVELS[j.requested] : "已核验的加急理由"} · ${time(j.deadline)} 截止</b><p>${escapeText(j.reason)}</p></div>` : ""}
    ${j.latest != null ? `<p class="muted">最迟开工承诺 ${time(j.latest)}</p>` : ""}
    <div class="modal-actions">${j.requested ? `<button type="button" data-review="${j.id}" data-approve="no">按普通任务排队</button><button class="primary" type="button" data-review="${j.id}" data-approve="yes">模拟值班员通过</button>` : '<button class="primary" type="button" data-close>关闭</button>'}</div>`);
}
function rules() {
  show("优先级规则", "优先保护已有等待，再按各项加扣分比较。", `
    <ul class="rules"><li><b>等待保护</b> · 等满 120 分钟或被抢先 2 次，进入保护组，按提交顺序优先。</li>
    <li><b>常规计分</b> · 每等 10 分钟 +2（最多 +24），首次被抢先 +8。按预计用时分档，短任务最多 +6。</li>
    <li><b>核验加急</b> · 普通 0，一般紧急 +15，特别紧急 +30。</li>
    <li><b>连续占用</b> · 同人在同卡连续接跑时，每项扣 6，每满 30 分钟再扣 2，总扣分最多 24。</li>
    <li><b>开工检查</b> · 正在运行的任务继续执行。仍须检查看得见的开工承诺和已确认的预约。</li></ul>
    <div class="modal-actions"><button class="primary" data-close type="button">了解</button></div>`);
}
function formError(message) {
  const el = byId("form-error");
  el.textContent = message;
  el.hidden = false;
}

function advance() {
  const result = step(state);
  if (!result.changed) { notice("已没有待处理的事件。"); return; }
  const launched = result.launched.map(({ job: j, card }) => j.name + " 在 " + gpu(card) + " 开工");
  const completed = result.finished?.length ? "完成 " + result.finished.length + " 项任务。" : "";
  notice("已推进至 " + time(state.time) + "。" + completed + (launched.length ? launched.join("；") + "。" : "已更新设备和预约状态。"));
  persist();
  render();
}

document.addEventListener("click", (event) => {
  const b = event.target.closest("button");
  if (!b) return;
  if (b.id === "apply") application();
  if (b.id === "book") reservation();
  if (b.id === "advance") advance();
  if (b.id === "reset") {
    state = seed(); tab = "queue"; persist(); render(); notice("已恢复演示初始状态。");
  }
  if (b.hasAttribute("data-close")) modal.close();
  if (b.dataset.tab) { tab = b.dataset.tab; render(); }
  if (b.hasAttribute("data-rules")) rules();
  if (b.dataset.detail) scoreDetails(state.queue.find((j) => j.id === Number(b.dataset.detail)));
  if (b.dataset.review) {
    const j = state.queue.find((item) => item.id === Number(b.dataset.review));
    j.level = b.dataset.approve === "yes" ? j.requested : 0;
    delete j.requested;
    if (!j.level) { delete j.reason; delete j.deadline; }
    modal.close(); persist(); render();
    notice(j.level ? "已核验为" + LEVELS[j.level] + "，队列已重新计分。" : "已按普通任务排队。");
  }
  if (b.dataset.cancel) {
    state.bookings = state.bookings.filter((item) => item.id !== Number(b.dataset.cancel));
    persist(); render(); notice("预约已取消，所选时段已释放。");
  }
});

modal.addEventListener("change", (event) => {
  if (event.target.id !== "urgency") return;
  const fields = byId("urgency-fields");
  fields.hidden = event.target.value === "0";
  fields.querySelectorAll("input, textarea").forEach((input) => input.required = !fields.hidden);
});

modal.addEventListener("submit", (event) => {
  event.preventDefault();
  const values = new FormData(event.target);
  const user = Number(values.get("user"));
  if (event.target.id === "job-form") {
    const name = values.get("name").trim(), requested = Number(values.get("level"));
    const latest = parseTime(values.get("latest")), deadline = parseTime(values.get("deadline"));
    const reason = values.get("reason").trim(), duration = Number(values.get("duration"));
    if (!name) return formError("请输入任务名称。");
    if (latest != null && latest < state.time) return formError("最迟开工时间不能早于当前演示时间。");
    if (requested && (!reason || deadline == null || deadline < state.time + duration))
      return formError("请填写加急理由，截止时间需留足预计运行时间。");
    const j = { id: state.nextJob, name, user, submitted: state.time, duration, memory: Number(values.get("memory")), level: 0, bypasses: 0 };
    if (latest != null) {
      j.latest = latest;
      const projected = estimates({ ...state, queue: [...state.queue, j] });
      if ((projected.get(j.id)?.time ?? Infinity) > latest) return formError("当前队列无法保证这个最迟开工时间，请放宽开工上限。");
    }
    if (requested) Object.assign(j, { requested, deadline, reason });
    state.queue.push(j); state.nextJob += 1; tab = "queue";
    notice(requested ? "任务已入队，紧急等级待核验。点击队列分数可演示核验。" : "任务已入队，可点击分数查看排序依据。");
  } else if (event.target.id === "booking-form") {
    const purpose = values.get("purpose").trim();
    if (!purpose) return formError("请填写预约用途。");
    const booking = { id: state.nextBooking, cards: values.getAll("card").map(Number), user,
      from: parseTime(values.get("from")), to: parseTime(values.get("to")), purpose };
    const conflict = book(state, booking);
    if (conflict) return formError(conflict);
    state.bookings.push(booking); state.nextBooking += 1; tab = "bookings";
    notice("预约已确认，排程会保留这一时段。");
  }
  modal.close(); persist(); render();
});

render();
