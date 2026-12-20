import { capital, chart, customise, day, el, icon, plural, ring, short, span, table, tabs, tile, visual } from "./ui.js";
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
async function startScreen() {
  thread = crypto.randomUUID(); showReceipt(false); $("#bar").hidden = true;
  hint(`Demo date: ${config.today}. ${config.models.length ? "Unclear questions and policy answers use " + config.models[0] + "." : "No model key set, so answers quote the policy directly."}`);
  const summary = el("div", { className: "summary" }, el("p", { className: "muted" }, "Loading your summary"));
  const start = el("input", { type: "date", min: config.date, required: true }), end = el("input", { type: "date", min: config.date, required: true });
  start.onchange = () => { end.min = start.value; if (!end.value || end.value < start.value) end.value = start.value; };
  const dates = el("form", { className: "panel dates", onsubmit: (e) => { e.preventDefault(); ask(`Can I take ${start.value} to ${end.value} off?`); } },
    el("h2", {}, "Check dates for leave"), el("label", {}, "First day", start), el("label", {}, "Last day", end), el("button", {}, "Check dates"));
  const tasks = Object.entries(TASKS).map(([title, items]) => [title, el("section", { className: "panel task" }, el("h2", {}, title), el("ul", {}, items.map(([label, q]) => el("li", {}, el("button", { onclick: () => ask(q) }, label)))))]);
  $("#log").replaceChildren(el("div", { className: "start" }, el("h1", {}, `Hello ${user.name.split(" ")[0]}`), summary, customise("home", [["Check dates", dates], ...tasks])));
  try {
    const h = await api("/home"), bal = Object.fromEntries(h.balances.map((b) => [b.leave_type, b])), a = bal.annual ?? { left: 0, entitled: 0 };
    summary.replaceChildren(ring(a.left, a.entitled, String(a.left), `annual leave days left of ${a.entitled}`),
      tile({ name: "sun", tone: "blue", value: bal.casual?.left ?? 0, label: "casual days left", onclick: () => ask("How many casual leave days do I have left?") }),
      tile({ name: "check", tone: "green", value: bal.sick?.left ?? 0, label: "sick days left", onclick: () => ask("How many sick leave days do I have left?") }),
      tile({ name: "calendar", tone: "violet", value: h.next_leave ? short(h.next_leave.start_date) : "None", label: h.next_leave ? (h.next_leave.status === "pending" ? "next leave, waiting" : "next leave") : "leave booked", onclick: () => open("requests") }),
      h.next_holiday && tile({ name: "people", tone: "amber", value: short(h.next_holiday.day), label: h.next_holiday.name }),
      tile({ name: "ticket", tone: h.open_tickets ? "red" : "green", value: h.open_tickets, label: h.open_tickets === 1 ? "open ticket" : "open tickets", onclick: () => open("requests") }));
  } catch (e) { summary.replaceChildren(e.message); }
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
const alerts = (items, go, words) => el("section", { className: "panel" }, el("h2", {}, "Needs your attention"), items.length ? el("ul", { className: "alerts" }, items.map((a) => el("li", {}, icon("alert"), el("div", {}, el("strong", {}, a.title), el("span", { className: "muted" }, a.detail)), a.view && el("button", { className: "quiet", onclick: () => go(a.view) }, words(a.view))))) : el("p", {}, "Nothing needs attention today."));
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
    const weeks = (views) => chart("People on leave", "Different people away each week, approved or waiting. Pick a week to see who.", d.weeks.map((w) => ({ label: short(w.start), n: w.away, detail: w.names.join(", "), names: w.names })), { views, heads: ["Week of", "People away"], pick: (r) => [el("strong", {}, `Week of ${r.label}`), names(r.names)] });
    const used = () => chart("Annual leave used", "Share of this leave year's allowance", d.teams.map((x) => ({ label: x.team, n: x.share, text: `${x.share}%`, detail: `${x.used} of ${x.entitled} days, ${x.people} people` })), { max: 100, heads: ["Team", "Used"], pick: (r) => el("p", {}, `${r.label}: ${r.detail}`) });
    const tickets = () => chart("IT tickets, whole company", "Raised in the last 90 days, by category", d.tickets.map((x) => ({ label: x.category, n: x.raised, text: `${x.raised}, ${x.still_open} open` })), { heads: ["Category", "Raised"] });
    const answered = d.questions ? Math.round((100 * (d.questions - d.unanswered)) / d.questions) : 0;
    const topics = () => chart("What people ask, whole company", d.questions ? `${answered}% of ${plural(d.questions, "HR or IT question")} got an answer` : "Appears as people ask questions", d.topics.map((x) => ({ label: x.topic, n: x.n })), { heads: ["Topic", "Questions"] });
    const risk = () => el("section", { className: "panel" }, el("h2", {}, "Leave that could be lost on 31 March"), d.risk.length ? table(["Name", "Team", "Days over the limit"], d.risk.map((p) => [p.name, p.team, p.lost])) : el("p", { className: "muted" }, "Nobody is over the carry-over limit."));
    const waiting = () => el("section", { className: "panel" }, el("h2", {}, "Requests waiting for a manager"), d.waiting.length ? table(["Name", "Team", "Dates", "Days"], d.waiting.map((p) => [p.name, p.team, span(p.start_date, p.end_date), p.days])) : el("p", { className: "muted" }, "Nothing is waiting."));
    const go = (v) => (v === "gaps" ? open("gaps") : t.go("Leave"));
    const t = tabs({ Overview: () => [alerts(d.attention, go, (v) => (v === "gaps" ? "Open gaps" : "See who")), ...customise("insights", [["People on leave", weeks(["Line", "Bars", "Table"])], ["Annual leave used", used()], ["IT tickets", tickets()], ["What people ask", topics()]])], Leave: () => [waiting(), risk(), weeks(["Bars", "Line", "Table"])], Questions: () => topics() });
    box.replaceChildren(el("div", { className: "title" }, el("h1", {}, "Insights"), el("label", {}, "Team ", pick)), el("div", { className: "summary" }, ring(d.used_share, 100, d.used_share + "%", "of annual leave used so far"),
      tile({ name: "people", tone: "blue", value: d.weeks[0].away, label: "away week of " + short(d.weeks[0].start) }), tile({ name: "clock", tone: "amber", value: d.waiting.length, label: "requests waiting", onclick: () => t.go("Leave") }),
      tile({ name: "alert", tone: "red", value: d.risk.length, label: "could lose leave", onclick: () => t.go("Leave") }), tile({ name: "calendar", tone: "green", value: d.no_leave_left, label: "have no leave left" }), tile({ name: "gap", tone: "violet", value: d.gaps, label: "policy gaps", onclick: () => open("gaps") })), t.bar, t.body);
  },
  async it(box, section = "Overview") {
    const d = await api("/it"), filter = { text: "", status: "unresolved", category: "" };
    const list = el("div"), draw = () => {
      const found = d.tickets.filter((x) => (filter.status === "all" || (filter.status === "unresolved" ? x.status !== "resolved" : filter.status === "high" ? x.status !== "resolved" && ["High", "Urgent"].includes(x.priority) : x.status === filter.status)) && (!filter.category || x.category === filter.category) && (x.subject + x.description + x.name).toLowerCase().includes(filter.text.toLowerCase()));
      list.replaceChildren(el("p", { className: "muted", role: "status" }, plural(found.length, "ticket")), ...found.slice(0, 40).map((x) => {
        const note = el("span", { role: "status", className: "bad" }), pick = el("select", { "aria-label": `Status of ticket ${x.id}`, onchange: async () => {
          try { await api("/it/ticket", { id: x.id, status: pick.value }); VIEWS.it(box, "Ticket queue"); } catch (e) { note.textContent = e.message; pick.value = x.status; }
        } }, ["open", "in progress", "resolved"].map((s) => el("option", { value: s, selected: s === x.status }, STATUS[s][1])));
        return el("details", { className: "ticket" }, el("summary", {}, el("strong", {}, x.subject), el("small", { className: "muted" }, `${x.name}, ${x.team}. ${x.category}, ${x.priority.toLowerCase()} priority, ${x.age ? plural(x.age, "day") + " old" : "today"}`), state(x.status)), el("p", {}, x.description), el("label", {}, "Change status ", pick), note);
      }));
    };
    const queue = () => {
      draw();
      const choose = (key, options) => el("select", { "aria-label": key, onchange: (e) => { filter[key] = e.target.value; draw(); } }, options.map(([v, t]) => el("option", { value: v, selected: filter[key] === v }, t)));
      return [el("div", { className: "filters" }, el("input", { type: "search", placeholder: "Search tickets or people", value: filter.text, "aria-label": "Search", oninput: (e) => { filter.text = e.target.value; draw(); } }), choose("status", [["unresolved", "Not resolved"], ["high", "High priority, not resolved"], ["open", "Open"], ["in progress", "In progress"], ["resolved", "Resolved"], ["all", "All"]]), choose("category", [["", "All categories"], ...d.categories.map((c) => [c.category, c.category])])), list];
    };
    const devices = () => el("section", { className: "panel" }, el("h2", {}, "Warranty ended or ending within 90 days"), d.devices.length ? table(["Device", "Person", "Team", "Warranty until"], d.devices.map((x) => [`${x.model} (${x.asset_tag})`, x.name, x.team, el("span", { className: x.expired ? "bad" : "" }, day(x.warranty_until, { day: "numeric", month: "short", year: "numeric" }) + (x.expired ? ", ended" : ""))])) : el("p", { className: "muted" }, "Every device is covered for at least 90 more days."));
    const go = (v) => { if (v === "devices") return t.go("Devices"); filter.status = v === "high" ? "high" : "unresolved"; filter.category = v === "high" ? "" : v; t.go("Ticket queue"); };
    const months = chart("Tickets raised", "Each month, with this month so far", d.months.map((m) => ({ label: day(m.month + "-01", { month: "short" }), n: m.raised })), { views: ["Line", "Bars", "Table"], heads: ["Month", "Raised"] });
    const kinds = chart("Unresolved by category", "Pick a category to open its tickets", d.categories.map((c) => ({ label: c.category, n: c.live, text: `${c.live} of ${c.raised}` })), { heads: ["Category", "Unresolved"], pick: (r) => { go(r.label); return ""; } });
    const t = tabs({ Overview: () => [alerts(d.attention, go, (v) => (v === "devices" ? "See devices" : "Open tickets")), ...customise("it", [["Tickets raised", months], ["Unresolved by category", kinds]])], "Ticket queue": queue, Devices: devices });
    box.replaceChildren(el("h1", {}, "IT desk"), el("div", { className: "summary" }, ring(d.resolved_share, 100, d.resolved_share + "%", "of tickets resolved"), tile({ name: "ticket", tone: "blue", value: d.live, label: "not resolved", onclick: () => go("") }),
      tile({ name: "alert", tone: "red", value: d.high, label: "high priority", onclick: () => go("high") }), tile({ name: "clock", tone: "amber", value: plural(d.average_age, "day"), label: "average wait so far" }), tile({ name: "laptop", tone: "violet", value: d.expired, label: "out of warranty", onclick: () => t.go("Devices") })), t.bar, t.body);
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
$("#new").onclick = () => busy || startScreen();
$("#form").onsubmit = (e) => { e.preventDefault(); ask($("#text").value); };
$("#text").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask($("#text").value); } };
config = await api("/config");
user = await api("/me").catch(() => null);
if (user) enter(); else { $("#signin").hidden = false; $("#login").username.focus(); }
