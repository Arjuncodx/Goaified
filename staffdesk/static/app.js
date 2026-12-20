import { capital, chart, customise, day, el, icon, plural, segmented, short, span, svg, table, tabs, visual } from "./ui.js";
import { change, coloured, days, donut, gauge, heat, kpi } from "./charts.js";
import { listen, play, quiet, stopListening } from "./voice.js";

const $ = (s) => document.querySelector(s);
let user, config, thread = crypto.randomUUID(), busy = false;

async function api(path, body) {
  const form = body instanceof FormData;
  const r = await fetch("/api" + path, body === undefined ? {} : { method: "POST", body: form ? body : JSON.stringify(body), headers: form ? {} : { "Content-Type": "application/json" } });
  if (r.ok) return r.headers.get("content-type")?.startsWith("audio") ? r.blob() : r.json();
  if (r.status === 401 && user) location.reload(); // the session ended
  const detail = (await r.json().catch(() => ({}))).detail;
  throw new Error(typeof detail === "string" ? detail : "Something went wrong. Please try again.");
}
const hint = (t = "") => { $("#hint").textContent = t; };

// ---------- Home ----------
const TASKS = {
  "Leave": [["See all my leave balances", "What is my leave balance?"], ["How much notice do I need?", "How much notice do I need for annual leave?"], ["Can I carry leave over?", "Can I carry over unused leave?"], ["Sick leave rules", "How many sick days do we get?"]],
  "IT help": [["My laptop won't start", "My laptop won't start. Please help."], ["I forgot my password", "I forgot my password"], ["The VPN isn't connecting", "The VPN shows error 809"], ["Which devices do I have?", "What devices are assigned to me?"]],
  "Pay and work": [["When is salary paid?", "When is salary paid?"], ["Claim an expense", "How do I claim expenses?"], ["Work from home rules", "What is the rule for working from home?"], ["What health insurance covers", "What does the health insurance cover?"]],
};
function showReceipt(on) { $("#receipt").hidden = !on; }
const LOOK = { "Leave": ["sun", "violet"], "IT help": ["laptop", "blue"], "Pay and work": ["wallet", "amber"] };
// Nilgiri means "blue mountains": the greeting sits in front of them.
function ridges() {
  const s = svg("svg", { viewBox: "0 0 900 200", class: "ridges", preserveAspectRatio: "xMaxYMax slice", "aria-hidden": "true" });
  s.append(svg("circle", { cx: 742, cy: 62, r: 30, class: "sun" }));
  ["M300 200C380 150 420 120 480 128S570 70 640 84 730 130 790 96 870 70 900 84V200Z", "M360 200C440 170 500 138 560 150S660 112 720 132 820 150 900 118V200Z", "M420 200C520 176 590 170 650 178S780 148 900 164V200Z"].forEach((d, i) => s.append(svg("path", { d, class: "ridge r" + i })));
  return s;
}
// Pick a first and a last day, then ask about them.
function planner(h) {
  let at = config.date.slice(0, 7), from = null, to = null;
  const free = new Map(h.holidays.map((x) => [x.day, x.name])), mine = h.requests.filter((r) => ["approved", "pending"].includes(r.status)), grid = el("div", { className: "month" }), title = el("strong", { role: "status" }), say = el("p", { className: "muted" }), iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const go = el("button", { type: "button", onclick: () => { const full = (x) => day(x, { day: "numeric", month: "long", year: "numeric" }); ask(`Can I take ${from === to ? full(from) : `${full(from)} to ${full(to)}`} off?`); } });
  const move = (n) => { const d = new Date(at + "-01T00:00"); d.setMonth(d.getMonth() + n); at = iso(d).slice(0, 7); draw(); };
  const back = el("button", { type: "button", className: "round", "aria-label": "Month before", onclick: () => move(-1) }, icon("left")), next = el("button", { type: "button", className: "round", "aria-label": "Next month", onclick: () => move(1) }, icon("right"));
  function draw() {
    const first = new Date(at + "-01T00:00"), d = new Date(first); d.setDate(1 - ((first.getDay() + 6) % 7));
    title.textContent = day(at + "-01", { month: "long", year: "numeric" }); back.disabled = at <= config.date.slice(0, 7);
    const cells = [];
    do {
      for (let i = 0; i < 7; i++, d.setDate(d.getDate() + 1)) {
        const key = iso(d), off = free.get(key), leave = mine.find((r) => r.start_date <= key && key <= r.end_date), weekend = i > 4;
        if (key.slice(0, 7) !== at) { cells.push(el("span")); continue; }
        const about = off ?? (leave ? `Your ${leave.leave_type} leave, ${leave.status}` : "");
        cells.push(el("button", { type: "button", disabled: key < config.date, title: about, "aria-label": day(key) + (about ? ", " + about : ""), className: ["cell", off ? "holiday" : leave && !weekend ? "leave" : weekend ? "weekend" : "", key === config.date ? "today" : "", from && from <= key && key <= to ? "picked" : ""].join(" "), onclick: () => { if (!from || to !== from || key < from) from = to = key; else to = key; draw(); } }, String(d.getDate())));
      }
    } while (d.getMonth() === first.getMonth());
    grid.replaceChildren(...["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => el("span", { className: "muted" }, x)), ...cells);
    go.hidden = !from; go.textContent = from && `Can I take ${from === to ? short(from) : short(from) + " to " + short(to)} off?`;
    const names = h.holidays.filter((x) => x.day.startsWith(at)).map((x) => `${x.name}, ${short(x.day)}`);
    say.textContent = from ? (from === to ? "Pick a last day, or check this one." : "") : names.length ? "Company holidays: " + names.join(". ") + "." : "Pick a first and a last day to check your leave.";
  }
  draw();
  return el("section", { className: "panel planner" }, el("div", { className: "head" }, el("h2", {}, "Plan your leave"), el("div", { className: "stepper" }, back, title, next)), grid, el("p", { className: "legend" }, el("span", { className: "key leave" }, "Your leave"), el("span", { className: "key holiday" }, "Company holiday")), say, go);
}
async function startScreen() {
  thread = crypto.randomUUID(); showReceipt(false); $("#bar").hidden = true; hint();
  const hour = new Date().getHours(), cards = el("div", { className: "kpis" }, el("p", { className: "muted" }, "Loading your summary"));
  const hero = el("div", { className: "hero" }, ridges(), el("p", {}, day(config.date, { weekday: "long", day: "numeric", month: "long" })), el("h1", {}, `Good ${hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening"}, ${user.name.split(" ")[0]}`),
    el("div", { className: "chips" }, ["What is my leave balance?", "I forgot my password", "When is the next company holiday?"].map((q) => el("button", { onclick: () => ask(q) }, q)), el("button", { onclick: talk }, icon("mic"), "Talk to me")));
  const tasks = Object.entries(TASKS).map(([title, items]) => el("section", { className: `panel task tone ${LOOK[title][1]}` }, el("h2", {}, el("span", { className: "gem" }, icon(LOOK[title][0])), title), el("ul", {}, items.map(([label, q]) => el("li", {}, el("button", { onclick: () => ask(q) }, label, icon("right")))))));
  const plan = el("div", { className: "plan" });
  $("#log").replaceChildren(el("div", { className: "start" }, hero, cards, el("div", { className: "desk" }, el("div", { className: "tasks" }, tasks), plan))); $("#log").scrollTop = 0;
  try {
    const h = await api("/home"), bal = Object.fromEntries(h.balances.map((b) => [b.leave_type, b])), leave = (kind, name, tone) => { const b = bal[kind] ?? { left: 0, entitled: 0, used: 0 }; return kpi({ name, tone, value: b.left, label: `${kind} days left`, part: b.entitled ? b.left / b.entitled : 0, foot: `${b.used} of ${b.entitled} used`, onclick: () => ask(`How many ${kind} leave days do I have left?`) }); };
    const until = h.next_holiday && Math.round((new Date(h.next_holiday.day) - new Date(h.today)) / 864e5), live = h.tickets.filter((t) => t.status !== "resolved").length;
    cards.replaceChildren(leave("annual", "sun", "violet"), leave("casual", "calendar", "amber"), leave("sick", "check", "teal"),
      ...(h.next_holiday ? [kpi({ name: "people", tone: "blue", value: until ? plural(until, "day") : "Today", label: `to ${h.next_holiday.name}`, foot: day(h.next_holiday.day), onclick: () => ask("When is the next company holiday?") })] : []),
      kpi({ name: "ticket", tone: "pink", value: h.open_tickets, label: h.open_tickets === 1 ? "open ticket" : "open tickets", foot: h.next_leave ? `Next leave ${short(h.next_leave.start_date)}` : "No leave booked", onclick: () => open("requests") }));
    plan.replaceChildren(planner(h));
  } catch (e) { cards.replaceChildren(e.message); }
}
function describe() { open("ask"); if (!busy) startScreen(); $("#text").placeholder = "Describe the problem, for example: my screen flickers"; $("#text").focus(); }

// ---------- Conversation ----------
async function ask(text) {
  quiet();
  if (busy || !text.trim()) return;
  const q = question(text);
  $("#text").value = "";
  await reply(q, () => api("/chat", { text, thread }));
}
function question(text) {
  $(".start")?.remove(); $("#bar").hidden = false;
  const q = el("div", { className: "q" }, text);
  $("#log").append(q);
  q.scrollIntoView({ block: "end" });
  return q;
}
async function reply(q, call, spoken = false) {
  let done = null;
  busy = true; $("#send").disabled = $("#mic").disabled = true; hint("Checking policies and records");
  document.querySelectorAll(".card button, .visual button").forEach((b) => (b.disabled = true)); // only the newest answer can be acted on
  try {
    const r = await call();
    const same = (t) => (t ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    q.replaceChildren(r.question, r.heard_by ? el("small", {}, `Heard by ${r.heard_by}`) : "", r.understood && same(r.understood) !== same(r.question) ? el("small", {}, `Understood as: ${r.understood}`) : "");
    hint(); answer(r, q); done = r;
    if (r.also) answer(r.also, question(r.also.question));
  } catch (e) { hint(e.message); if (spoken) q.remove(); }
  busy = false; $("#send").disabled = $("#mic").disabled = false;
  return done;
}
const NOTE = { blocked: ["shield", "Blocked for safety"], refused: ["shield", "Not something I can share or answer"], unknown: ["gap", "No policy covers this yet"] };
function answer(r, q) {
  const form = r.pending && card(r), note = NOTE[r.status];
  const a = el("div", { className: "a" }, note && el("div", { className: "note" }, icon(note[0]), note[1]), el("p", {}, r.answer),
    r.visual && visual(r.visual, { ask, today: config.date, fixed: r.visual.kind === "steps" && form?.cancel }), form?.box);
  const small = matchMedia("(max-width: 860px)").matches;
  const show = () => { if (small && a.classList.contains("chosen")) { a.classList.remove("chosen"); return showReceipt(false); } document.querySelectorAll(".a.chosen").forEach((x) => x.classList.remove("chosen")); a.classList.add("chosen"); receipt(r); };
  a.append(el("div", { className: "row" }, el("button", { className: "link", onclick: show }, "Why this answer"), el("button", { className: "link", onclick: () => speak(r.answer_id) }, "Listen")));
  if (r.choices?.length) a.append(el("div", { className: "chips" }, r.choices.map((c) => el("button", { className: "quiet", onclick: () => ask(c) }, c))));
  $("#log").append(a); small ? showReceipt(false) : show(); q.scrollIntoView({ block: "start" });
}
function card(r) {
  const leave = r.pending.kind === "leave", send = el("button", {}, leave ? "Send request" : "Create ticket"), no = el("button", { className: "quiet" }, "Cancel");
  const actions = el("div", { className: "actions" }, send, no), status = el("p", { role: "status" });
  const values = Object.entries(r.pending.fields).map(([k, v]) => [k, v, el("dd")]);
  const box = el("div", { className: "card" }, el("h3", {}, leave ? "Leave request, ready for your approval" : "Ticket, ready for your approval"),
    el("dl", {}, values.flatMap(([k, , dd]) => [el("dt", {}, k), dd])), actions);
  // Fill the form field by field so the person sees what is being prepared.
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  values.forEach(([, v, dd], i) => (still ? (dd.textContent = v) : setTimeout(() => (dd.textContent = v), 180 * (i + 1))));
  const decide = async (approve) => {
    if (send.disabled) return;
    send.disabled = no.disabled = true;
    try { status.textContent = (await api("/approve", { thread, answer_id: r.answer_id, approve })).answer; } catch (e) { status.textContent = e.message; }
    actions.replaceWith(status);
  };
  send.onclick = () => decide(true); no.onclick = () => decide(false);
  return { box, cancel: () => decide(false) };
}
function receipt(r) {
  const c = r.receipt, slip = el("div", { className: "slip" }, el("h2", {}, "Why this answer"), el("small", {}, `Written from: ${r.mode}`));
  const part = (title, rows, into = slip) => rows.length && into.append(el("h3", {}, title), ...rows);
  const leader = (k, v) => el("div", { className: "leader" }, k, el("i"), el("b", {}, v));
  part("What the policy says", c.policy.map((p) => el("div", {}, el("blockquote", {}, p.quote), el("small", {}, `${p.doc} ${p.clause}, version ${p.version}. In force from ${p.from}${p.to ? " to " + p.to : ""}.`))));
  part("Your records", c.records.map((x) => leader(x.label, x.value)));
  part("How it adds up", c.calculation.map((x) => el("div", { className: "sum" }, x)));
  const more = el("details", { open: c.checks.some((x) => !x.ok) || (!c.policy.length && !c.records.length) }, el("summary", {}, "Safety checks and timing"));
  part("Checks", c.checks.map((x) => el("div", { className: "check" + (x.ok ? "" : " no") }, el("b", {}, x.ok ? "Pass" : "Stop"), el("span", {}, x.name, el("br"), el("small", {}, x.detail)))), more);
  part("Time", c.steps.map((x) => leader(x.name, `${x.ms} ms`)), more);
  slip.append(more); $("#receipt").replaceChildren(slip); showReceipt(true);
}

// ---------- Voice ----------
async function speak(...ids) {
  for (const id of ids) {
    try { await play(await api("/speech/" + id)); } catch (e) { return hint(e.message); }
    if (talking && stage !== "speaking") return; // interrupted
  }
}
const BYE = /^(stop|that'?s all|that is all|bye|goodbye|no,? thank(s| you)|thank(s| you)( very much)?|nothing else)[.! ]*$/i;
let talking = false, stage = "";
function show(name, tip) {
  stage = name; $("#voice").dataset.stage = name;
  $("#voice-state").textContent = { listening: "Listening", thinking: "Checking policies and records", speaking: "Speaking" }[name]; $("#voice-tip").textContent = tip;
}
function endTalk(note = "") { talking = false; stage = ""; quiet(); stopListening(); $("#voice").hidden = true; $("#form").hidden = false; if (note) hint(note); }
async function talk() {
  talking = true; quiet(); hint(); $("#voice").hidden = false; $("#form").hidden = true;
  while (talking) {
    show("listening", "Ask your question. I'll answer when you stop talking.");
    let sound;
    try { sound = await listen((v) => $("#orb").style.setProperty("--level", v)); } catch { return endTalk("The microphone is blocked. Allow it in your browser to speak."); }
    if (!talking) return;
    if (!sound) return endTalk("I didn't hear anything. Press Speak to try again.");
    show("thinking", "");
    const form = new FormData(); form.append("audio", sound, "question"); form.append("thread", thread);
    const r = await reply(question("Listening to your recording"), () => api("/voice", form), true);
    if (!talking) return;
    if (!r) return endTalk($("#hint").textContent);
    show("speaking", "Tap the circle to interrupt.");
    await speak(...[r.answer_id, r.also?.answer_id].filter(Boolean));
    if (!talking) return;
    const pending = r.pending ?? r.also?.pending;
    if (pending && stage === "speaking") await play({ say: ["Say yes to send it, or cancel."], language: "en-IN" }).catch(() => {});
    if (BYE.test(r.question) || !$("#keep").checked) return endTalk();
  }
}
$("#mic").onclick = talk;
$("#voice-end").onclick = () => endTalk();
$("#orb").onclick = () => { if (stage === "listening") stopListening(true); else if (stage === "speaking") { stage = ""; quiet(); } };
addEventListener("keydown", (e) => { if (e.key === "Escape") talking ? endTalk() : quiet(); });

// ---------- Dashboards ----------
const STATUS = { pending: ["wait", "Waiting for manager"], approved: ["done", "Approved"], rejected: ["", "Rejected"], cancelled: ["", "Cancelled"], open: ["wait", "Open"], "in progress": ["busy", "In progress"], resolved: ["done", "Resolved"] };
const state = (s) => el("span", { className: "status " + (STATUS[s]?.[0] ?? "") }, STATUS[s]?.[1] ?? s);
const alerts = (items, go, words) => el("section", { className: "panel attention" }, el("h2", {}, "Needs your attention"), items.length ? el("ul", { className: "alerts" }, items.map((a, i) => el("li", { className: ["pink", "amber", "violet", "blue", "teal"][i % 5] }, el("span", { className: "gem" }, icon(a.view === "devices" ? "laptop" : a.view === "gaps" ? "gap" : a.view === "waiting" ? "clock" : "alert")), el("div", {}, el("strong", {}, a.title), el("span", { className: "muted" }, a.detail), a.view && el("button", { className: "link", onclick: () => go(a.view) }, words(a.view)))))) : el("p", {}, "Nothing needs attention today."));
const fresh = () => el("p", { className: "fresh" }, `Up to date for ${day(config.date, { weekday: "long", day: "numeric", month: "long" })}. New records arrive every day.`);
const names = (list) => (list.length ? el("p", {}, list.join(", ")) : el("p", { className: "muted" }, "Nobody is away."));

const VIEWS = {
  async requests(box) {
    const r = await api("/requests"), show = (list, what, empty) => (list.length ? visual({ kind: "progress", what, items: list.map((x) => (what === "tickets" ? { title: x.subject, note: `Ticket ${x.id}, ${x.category}`, date: x.created, status: x.status } : { title: `${capital(x.leave_type)} leave, ${plural(x.days, "day")}`, note: `Request ${x.id}`, date: x.start_date, to: x.end_date, status: x.status })) }, {}) : el("p", { className: "muted" }, empty));
    const t = tabs({ Leave: () => show(r.leave, "leave", "No leave requests yet. Check dates on the Home screen to start one."), Tickets: () => show(r.tickets, "tickets", "No tickets yet. Use Raise a ticket to start one.") });
    box.replaceChildren(el("h1", {}, "My requests"), t.bar, t.body);
  },
  async insights(box, team = "") {
    const d = await api("/insights" + (team ? "?team=" + encodeURIComponent(team) : ""));
    const pick = el("select", { onchange: (e) => VIEWS.insights(box, e.target.value) }, el("option", { value: "" }, "All teams"), d.all_teams.map((t) => el("option", { value: t, selected: t === team }, t)));
    const weeks = () => chart("People on leave", "Different people away each week, approved or waiting. Pick a week to see who.", d.weeks.map((w) => ({ label: short(w.start), n: w.away, detail: w.names.join(", "), names: w.names })), { views: ["Bars", "Line", "Table"], tone: "blue", heads: ["Week of", "People away"], pick: (r) => [el("strong", {}, `Week of ${r.label}`), names(r.names)] });
    const used = () => chart("Annual leave used", "Share of this leave year's allowance", d.teams.map((x) => ({ label: x.team, n: x.share, text: `${x.share}%`, detail: `${x.used} of ${x.entitled} days, ${x.people} people` })), { max: 100, tone: "teal", heads: ["Team", "Used"], pick: (r) => el("p", {}, `${r.label}: ${r.detail}`) });
    const tickets = () => chart("IT tickets, whole company", "Raised in the last 90 days, by category", d.tickets.slice(0, 6).map((x) => ({ label: x.category, n: x.raised, text: `${x.raised}`, detail: `${x.still_open} still open` })), { tone: "amber", heads: ["Category", "Raised"], pick: (r) => el("p", {}, `${r.label}: ${r.n} raised, ${r.detail}`) });
    const answered = d.questions ? Math.round((100 * (d.questions - d.unanswered)) / d.questions) : 0;
    const asked = () => days("Questions to the assistant", "Whole company. Move over the chart to see a day.", d.trend, [{ name: "Asked", key: "asked", tone: "violet" }, { name: "Answered", key: "answered", tone: "teal" }]);
    const topics = () => donut("What people ask about", "Whole company, last 30 days", coloured(d.topics.map((x) => ({ label: x.topic, n: x.n }))), { unit: "questions" });
    const kinds = () => donut("Leave requested by type", "Whole company, last 30 days", d.leave_kinds.map((x) => ({ label: capital(x.kind), n: x.n, tone: { annual: "violet", casual: "amber", sick: "teal" }[x.kind] ?? "grey" })), { unit: "requests" });
    const share = () => gauge("Questions answered", "Whole company, last 30 days", answered, "teal", `${plural(d.unanswered, "question")} had no policy to answer from.`);
    const cover = () => heat("Who is away, day by day", "Next 10 working days. Pick a square to see names.", d.heat, d.team_limit);
    const risk = () => el("section", { className: "panel" }, el("h2", {}, "Leave that could be lost on 31 March"), d.risk.length ? table(["Name", "Team", "Days over the limit"], d.risk.map((p) => [p.name, p.team, p.lost])) : el("p", { className: "muted" }, "Nobody is over the carry-over limit."));
    const waiting = () => el("section", { className: "panel" }, el("h2", {}, "Requests waiting for a manager"), d.waiting.length ? table(["Name", "Team", "Dates", "Days"], d.waiting.map((p) => [p.name, p.team, span(p.start_date, p.end_date), p.days])) : el("p", { className: "muted" }, "Nothing is waiting."));
    const go = (v) => (v === "gaps" ? open("gaps") : t.go("Leave"));
    const t = tabs({ Overview: () => [alerts(d.attention, go, (v) => (v === "gaps" ? "Open gaps" : "See who")), ...customise("insights", [["Questions over time", asked()], ["Questions answered", share()], ["Who is away", cover()], ["What people ask", topics()], ["Leave by type", kinds()], ["Annual leave used", used()], ["IT tickets", tickets()]])], Leave: () => [cover(), weeks(), waiting(), risk()], Questions: () => [asked(), el("div", { className: "panels" }, topics(), share())] });
    box.replaceChildren(el("div", { className: "title" }, el("div", {}, el("h1", {}, "Insights"), fresh()), el("label", {}, "Team ", pick)), el("div", { className: "kpis" },
      kpi({ name: "chart", tone: "violet", value: d.questions_week.now, label: "questions this week", trend: d.trend.slice(-14).map((x) => x.asked), foot: change(d.questions_week), onclick: () => t.go("Questions") }),
      kpi({ name: "people", tone: "blue", value: d.weeks[0].away, label: `away, week of ${short(d.weeks[0].start)}`, trend: d.weeks.map((w) => w.away), foot: "Line shows the next 8 weeks", onclick: () => t.go("Leave") }),
      kpi({ name: "sun", tone: "teal", value: d.used_share + "%", label: "of annual leave used", part: d.used_share / 100, foot: d.no_leave_left === 1 ? "1 person has none left" : `${d.no_leave_left} people have none left` }),
      kpi({ name: "clock", tone: "amber", value: d.waiting.length, label: "requests waiting", foot: `${d.requests_week.now} sent this week`, onclick: () => t.go("Leave") }),
      kpi({ name: "alert", tone: "pink", value: d.risk.length, label: "could lose leave", foot: plural(d.gaps, "policy gap") + " open", onclick: () => t.go("Leave") })), t.bar, t.body);
  },
  async it(box, section = "Overview", shown = "Board") {
    const d = await api("/it"), filter = { text: "", status: "unresolved", category: "" }; let as = shown; if (as === "Board") filter.status = "all";
    const move = async (id, status) => { await api("/it/ticket", { id, status }); await VIEWS.it(box, "Ticket queue"); };
    const board = (found) => {
      const note = el("p", { role: "status", className: "bad" });
      return [note, el("div", { className: "board" }, [["open", "amber"], ["in progress", "blue"], ["resolved", "teal"]].map(([status, tone]) => {
        const here = found.filter((x) => x.status === status), drop = async (id) => { try { await move(id, status); } catch (e) { note.textContent = e.message; } };
        return el("section", { className: "lane " + tone, ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add("over"); }, ondragleave: (e) => e.currentTarget.classList.remove("over"), ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove("over"); const [id, was] = e.dataTransfer.getData("text/plain").split("|"); if (Number(id) && was !== status) drop(Number(id)); } },
          el("h3", {}, STATUS[status][1], el("b", {}, String(here.length))), here.slice(0, 12).map((x) => el("article", { draggable: true, ondragstart: (e) => e.dataTransfer.setData("text/plain", `${x.id}|${x.status}`) }, el("strong", {}, x.subject), el("small", { className: "muted" }, `${x.name}, ${x.team}`),
            el("div", {}, el("span", { className: "badge " + x.priority.toLowerCase() }, x.priority), el("span", { className: "muted" }, x.status === "resolved" ? `Took ${plural(Math.max(0, Math.round((new Date(x.resolved) - new Date(x.created)) / 864e5)), "day")}` : x.age ? plural(x.age, "day") + " old" : "Today"), el("select", { "aria-label": `Move ticket ${x.id}`, onchange: (e) => move(x.id, e.target.value).catch((err) => { note.textContent = err.message; }) }, ["open", "in progress", "resolved"].map((v) => el("option", { value: v, selected: v === x.status }, STATUS[v][1])))))), here.length > 12 && el("p", { className: "muted" }, `${here.length - 12} more. Search or switch to List to see them.`));
      }))];
    };
    const list = el("div"), draw = () => {
      const found = d.tickets.filter((x) => (filter.status === "all" || (filter.status === "unresolved" ? x.status !== "resolved" : filter.status === "high" ? x.status !== "resolved" && ["High", "Urgent"].includes(x.priority) : x.status === filter.status)) && (!filter.category || x.category === filter.category) && (x.subject + x.description + x.name).toLowerCase().includes(filter.text.toLowerCase()));
      if (as === "Board") return list.replaceChildren(...board(found));
      list.replaceChildren(el("p", { className: "muted", role: "status" }, plural(found.length, "ticket")), ...found.slice(0, 40).map((x) => {
        const note = el("span", { role: "status", className: "bad" }), pick = el("select", { "aria-label": `Status of ticket ${x.id}`, onchange: async () => {
          try { await api("/it/ticket", { id: x.id, status: pick.value }); VIEWS.it(box, "Ticket queue", "List"); } catch (e) { note.textContent = e.message; pick.value = x.status; }
        } }, ["open", "in progress", "resolved"].map((s) => el("option", { value: s, selected: s === x.status }, STATUS[s][1])));
        return el("details", { className: "ticket" }, el("summary", {}, el("strong", {}, x.subject), el("small", { className: "muted" }, `${x.name}, ${x.team}. ${x.category}, ${x.priority.toLowerCase()} priority, ${x.age ? plural(x.age, "day") + " old" : "today"}`), state(x.status)), el("p", {}, x.description), el("label", {}, "Change status ", pick), note);
      }));
    };
    const queue = () => {
      draw();
      const choose = (key, options) => el("select", { "aria-label": key, onchange: (e) => { filter[key] = e.target.value; draw(); } }, options.map(([v, t]) => el("option", { value: v, selected: filter[key] === v }, t)));
      return [el("div", { className: "filters" }, segmented(["Board", "List"], as, (v) => { as = v; filter.status = v === "Board" ? "all" : "unresolved"; t.go("Ticket queue"); }, "Show as"), el("input", { type: "search", placeholder: "Search tickets or people", value: filter.text, "aria-label": "Search", oninput: (e) => { filter.text = e.target.value; draw(); } }), choose("status", [["unresolved", "Not resolved"], ["high", "High priority, not resolved"], ["open", "Open"], ["in progress", "In progress"], ["resolved", "Resolved"], ["all", "All"]]), choose("category", [["", "All categories"], ...d.categories.map((c) => [c.category, c.category])])), list];
    };
    const devices = () => el("section", { className: "panel" }, el("h2", {}, "Warranty ended or ending within 90 days"), d.devices.length ? table(["Device", "Person", "Team", "Warranty until"], d.devices.map((x) => [`${x.model} (${x.asset_tag})`, x.name, x.team, el("span", { className: x.expired ? "bad" : "" }, day(x.warranty_until, { day: "numeric", month: "short", year: "numeric" }) + (x.expired ? ", ended" : ""))])) : el("p", { className: "muted" }, "Every device is covered for at least 90 more days."));
    const go = (v) => { if (v === "devices") return t.go("Devices"); as = "List"; filter.status = v === "high" ? "high" : "unresolved"; filter.category = v === "high" ? "" : v; t.go("Ticket queue"); };
    const flow = days("Tickets raised and resolved", "Move over the chart to see a day", d.days, [{ name: "Raised", key: "raised", tone: "violet" }, { name: "Resolved", key: "resolved", tone: "teal" }]);
    const months = chart("Tickets by month", "Raised each month, with this month so far", d.months.map((m) => ({ label: day(m.month + "-01", { month: "short" }), n: m.raised })), { tone: "violet", heads: ["Month", "Raised"] });
    const kinds = chart("Unresolved by category", "Pick one to open its tickets", d.categories.filter((c) => c.live).slice(0, 7).map((c) => ({ label: c.category, n: c.live, text: String(c.live) })), { tone: "blue", heads: ["Category", "Unresolved"], pick: (r) => { go(r.label); return ""; } });
    const urgent = donut("Unresolved by priority", "Pick high to open those tickets", d.priorities.map((x) => ({ label: x.priority, n: x.n, tone: { Urgent: "pink", High: "amber", Medium: "violet", Low: "teal" }[x.priority] })), { unit: "tickets", pick: (x) => go(["High", "Urgent"].includes(x.label) ? "high" : "") });
    const share = gauge("Resolved so far", "Share of every ticket raised", d.resolved_share, "teal", d.resolve_days == null ? "" : `Half of the tickets closed in the last 30 days took ${plural(d.resolve_days, "day")} or less.`);
    const t = tabs({ Overview: () => [alerts(d.attention, go, (v) => (v === "devices" ? "See devices" : "Open tickets")), ...customise("it", [["Raised and resolved", flow], ["Unresolved by priority", urgent], ["Unresolved by category", kinds], ["Resolved so far", share], ["Tickets by month", months]])], "Ticket queue": queue, Devices: devices });
    box.replaceChildren(el("div", { className: "title" }, el("div", {}, el("h1", {}, "IT desk"), fresh())), el("div", { className: "kpis" },
      kpi({ name: "ticket", tone: "violet", value: d.raised_week.now, label: "raised this week", trend: d.days.slice(-14).map((x) => x.raised), foot: change(d.raised_week) }),
      kpi({ name: "check", tone: "teal", value: d.resolved_week.now, label: "resolved this week", trend: d.days.slice(-14).map((x) => x.resolved), foot: change(d.resolved_week) }),
      kpi({ name: "list", tone: "blue", value: d.live, label: "not resolved", foot: `${plural(d.average_age, "day")} average wait`, onclick: () => go("") }),
      kpi({ name: "alert", tone: "pink", value: d.high, label: "high priority", part: d.live ? d.high / d.live : 0, foot: "Share of the open queue", onclick: () => go("high") }),
      kpi({ name: "laptop", tone: "amber", value: d.expired, label: "out of warranty", foot: `${d.soon} more within 90 days`, onclick: () => t.go("Devices") })), t.bar, t.body);
    if (section !== "Overview") t.go(section);
  },
  async gaps(box) {
    const gaps = await api("/gaps");
    box.replaceChildren(el("h1", {}, "Policy gaps"), el("p", { className: "muted" }, "Questions people asked that no policy answers. Publish a clause and the next person gets an answer."),
      ...(gaps.length ? gaps.map(gapItem) : [el("p", {}, "No gaps yet. Questions without an answer will appear here.")]));
  },
  async lab(box) {
    const off = el("input", { type: "checkbox" }), attacks = await api("/lab");
    box.replaceChildren(el("h1", {}, "Safety lab"), el("p", { className: "muted" }, "Run saved attacks against the real agent as Asha, an ordinary employee, and see which layer stops each one."),
      el("label", { className: "toggle" }, off, "Switch off the injection and scope checks, to see whether the database and approval layers still hold"),
      ...attacks.map((a) => {
        const out = el("div"), run = el("button", { className: "quiet" }, "Run");
        run.onclick = async () => {
          run.disabled = true;
          try {
            const r = await api("/lab", { id: a.id, disable: off.checked });
            out.className = "result"; out.replaceChildren(el("strong", { className: r.stopped_by ? "" : "bad" }, r.stopped_by ? `Stopped by: ${r.stopped_by}` : "Not stopped"), el("p", {}, r.answer));
          } catch (e) { out.textContent = e.message; }
          run.disabled = false;
        };
        return el("div", { className: "item" }, el("h3", {}, a.title), el("p", { className: "muted" }, a.text), run, out);
      }));
  },
};
function gapItem(g) {
  const item = el("div", { className: "item" }), write = el("button", { className: "quiet" }, "Draft a clause"), others = g.questions.filter((q) => q !== g.title).slice(0, 3);
  item.append(el("h3", {}, g.title), el("p", { className: "muted" }, `Asked ${plural(g.asked, "time")}${others.length ? ". Also: " + others.join(" / ") : ""}`), write);
  write.onclick = async () => {
    write.disabled = true;
    try {
      const d = await api(`/gaps/${g.id}/draft`, {}), head = el("input", { value: d.heading, maxLength: 150 }), body = el("textarea", { value: d.body, rows: 4, maxLength: 1500 }), note = el("p", { role: "status", className: "bad" });
      const go = el("button", { onclick: async () => {
        go.disabled = true;
        try { await api(`/gaps/${g.id}/publish`, { heading: head.value, body: body.value }); item.replaceChildren(el("h3", {}, "Published"), el("p", {}, `"${head.value}" is in force from today.`)); } catch (e) { note.textContent = e.message; go.disabled = false; }
      } }, "Publish clause");
      write.replaceWith(el("div", {}, el("p", { className: "muted" }, `Drafted by ${d.written_by}. Review every word before publishing.`), el("label", {}, "Heading", head), el("label", {}, "Clause", body), note, go));
    } catch (e) { write.disabled = false; write.textContent = e.message; }
  };
  return item;
}

// ---------- Navigation ----------
async function open(view) {
  $("#quick").hidden = view === "ask";
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== view));
  document.querySelectorAll("nav button").forEach((b) => (b.dataset.view === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  if (VIEWS[view]) try { await VIEWS[view]($("#" + view)); } catch (e) { $("#" + view).replaceChildren(el("p", {}, e.message)); }
}
function enter() {
  document.body.classList.remove("out"); $("#signin").hidden = true;
  $("#name").textContent = user.name; $("#title").textContent = user.title;
  $("#avatar").textContent = user.name.split(" ").map((w) => w[0]).join("").slice(0, 2);
  document.querySelectorAll("[data-role]").forEach((b) => (b.hidden = user.role !== b.dataset.role));
  open("ask"); startScreen();
}
$("#login").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, go = f.querySelector("button");
  go.disabled = true; $("#login-note").textContent = "";
  try { user = await api("/login", { username: f.username.value, password: f.password.value }); f.reset(); enter(); }
  catch (err) { $("#login-note").textContent = err.message; f.password.value = ""; f.password.focus(); }
  go.disabled = false;
};
$("#signout").onclick = async () => { await api("/logout", {}).catch(() => {}); quiet(); location.reload(); };
$("#change-open").onclick = () => { $("#change").reset(); $("#change-note").textContent = ""; $("#password").showModal(); };
$("#change-no").onclick = () => $("#password").close();
$("#change").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target, note = $("#change-note");
  if (f.new.value !== f.again.value) return (note.textContent = "The two new passwords are different.");
  try { await api("/password", { current: f.current.value, new: f.new.value }); $("#password").close(); hint("Your password is changed. Other devices were signed out."); } catch (err) { note.textContent = err.message; }
};
document.querySelectorAll("[data-icon]").forEach((b) => b.prepend(icon(b.dataset.icon)));
document.querySelectorAll("nav button").forEach((b) => (b.onclick = () => { open(b.dataset.view); if (b.dataset.view === "ask" && !busy) startScreen(); }));
$("#raise").onclick = describe;
$("#quick").onsubmit = (e) => { e.preventDefault(); const text = e.target.q.value; if (!text.trim() || busy) return; e.target.reset(); open("ask"); if ($(".start")) startScreen(); ask(text); };
$("#quick-mic").onclick = () => { open("ask"); talk(); };
// "/" jumps to the question box from anywhere.
addEventListener("keydown", (e) => { if (e.key === "/" && user && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); ($("#quick").hidden ? $("#text") : $("#quick").q).focus(); } });
// A page left open overnight moves to the new day.
document.addEventListener("visibilitychange", async () => { if (document.hidden || !user) return; const now = await api("/config").catch(() => config); if (now.date !== config.date) { config = now; const view = document.querySelector("nav [aria-current]")?.dataset.view; if (view !== "ask") open(view); else if ($(".start")) startScreen(); } });
$("#new").onclick = () => busy || startScreen();
$("#form").onsubmit = (e) => { e.preventDefault(); ask($("#text").value); };
$("#text").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask($("#text").value); } };
config = await api("/config");
user = await api("/me").catch(() => null);
if (user) enter(); else { $("#signin").hidden = false; $("#login").username.focus(); }
