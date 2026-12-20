const $ = (s) => document.querySelector(s);
let user, config, thread = crypto.randomUUID(), busy = false;

// Text always goes in as text, never as HTML.
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith("on") ? n.addEventListener(k.slice(2), v) : k in n ? (n[k] = v) : n.setAttribute(k, v);
  n.append(...kids.filter((k) => k != null && k !== false));
  return n;
}
async function api(path, body) {
  const form = body instanceof FormData;
  const r = await fetch("/api" + path, body === undefined ? {} : { method: "POST", body: form ? body : JSON.stringify(body), headers: form ? {} : { "Content-Type": "application/json" } });
  if (r.ok) return r.headers.get("content-type")?.startsWith("audio") ? r.blob() : r.json();
  const detail = (await r.json().catch(() => ({}))).detail;
  throw new Error(typeof detail === "string" ? detail : "Something went wrong. Please try again.");
}
const hint = (t = "") => { $("#hint").textContent = t; };

const day = (iso, opts = { weekday: "short", day: "numeric", month: "short" }) => new Date(iso + "T00:00").toLocaleDateString("en-GB", opts);
const span = (a, b) => (a === b ? day(a) : `${day(a)} to ${day(b)}`);
const capital = (s) => s[0].toUpperCase() + s.slice(1);
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

const TASKS = {
  "Leave": [["See all my leave balances", "What is my leave balance?"], ["How much notice do I need?", "How much notice do I need for annual leave?"], ["Can I carry leave over?", "Can I carry over unused leave?"], ["Sick leave rules", "How many sick days do we get?"]],
  "IT help": [["My laptop won't start", "My laptop won't start. Please help."], ["I forgot my password", "I forgot my password"], ["The VPN isn't connecting", "The VPN shows error 809"], ["Something else is broken", null]],
  "Pay and work": [["When is salary paid?", "When is salary paid?"], ["Claim an expense", "How do I claim expenses?"], ["Work from home rules", "What is the rule for working from home?"], ["What health insurance covers", "What does the health insurance cover?"]],
};
function showReceipt(on) { $("#receipt").hidden = !on; $("#bar").hidden = !on; }
async function startScreen() {
  thread = crypto.randomUUID(); showReceipt(false);
  hint(`Demo date: ${config.today}. ${config.models.length ? "Unclear questions and policy answers use " + config.models[0] + "." : "No model key set, so answers quote the policy directly."}`);
  const facts = el("dl", { className: "facts" }, el("span", { className: "muted" }, "Loading your summary")), start = el("input", { type: "date", min: config.date, required: true }), end = el("input", { type: "date", min: config.date, required: true });
  start.onchange = () => { end.min = start.value; if (!end.value || end.value < start.value) end.value = start.value; };
  const dates = el("form", { className: "dates", onsubmit: (e) => { e.preventDefault(); ask(`Can I take ${start.value} to ${end.value} off?`); } },
    el("h2", {}, "Check dates for leave"), el("label", {}, "First day", start), el("label", {}, "Last day", end), el("button", {}, "Check dates"));
  const tasks = el("div", { className: "tasks" }, ...Object.entries(TASKS).map(([title, items]) => el("section", {}, el("h2", {}, title),
    el("ul", {}, ...items.map(([label, q]) => el("li", {}, el("button", { onclick: () => (q ? ask(q) : describe()) }, label)))))));
  $("#log").replaceChildren(el("div", { className: "start" }, el("h1", {}, `Hello ${user.name.split(" ")[0]}`), facts, dates, tasks));
  try {
    const h = await api("/home"), bal = Object.fromEntries(h.balances.map((b) => [b.leave_type, b.left]));
    const fact = (k, v, note) => el("div", {}, el("dt", {}, k), el("dd", {}, v, note ? el("small", {}, " " + note) : ""));
    facts.replaceChildren(fact("Annual leave left", plural(bal.annual ?? 0, "day"), `and ${bal.casual ?? 0} casual, ${bal.sick ?? 0} sick`),
      fact("Next leave", h.next_leave ? span(h.next_leave.start_date, h.next_leave.end_date) : "None booked", h.next_leave?.status === "pending" ? "waiting for approval" : ""),
      h.next_holiday ? fact("Next company holiday", day(h.next_holiday.day), h.next_holiday.name) : "", fact("Open tickets", String(h.open_tickets)));
  } catch (e) { facts.replaceChildren(e.message); }
}
function describe() { $("#text").placeholder = "Describe what is wrong, for example: my screen flickers"; $("#text").focus(); }

async function ask(text) {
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
  busy = true; $("#send").disabled = $("#mic").disabled = true; hint("Checking policies and records");
  document.querySelectorAll(".card button").forEach((b) => (b.disabled = true)); // only the newest card can be approved
  try {
    const r = await call();
    q.replaceChildren(r.question, r.heard_by ? el("small", {}, `Heard by ${r.heard_by}`) : "");
    hint(); answer(r);
    if (spoken) speak(r.answer_id);
  } catch (e) { hint(e.message); if (spoken) q.remove(); }
  busy = false; $("#send").disabled = $("#mic").disabled = false;
}
function answer(r) {
  const a = el("div", { className: "a" }, el("p", {}, r.answer));
  const show = () => { document.querySelectorAll(".a.chosen").forEach((x) => x.classList.remove("chosen")); a.classList.add("chosen"); receipt(r); };
  if (r.pending) a.append(card(r));
  a.append(el("div", { className: "row" }, el("button", { className: "link", onclick: show }, "Why this answer"), el("button", { className: "link", onclick: () => speak(r.answer_id) }, "Listen")));
  $("#log").append(a); show(); a.scrollIntoView({ block: "end" });
}
function card(r) {
  const leave = r.pending.kind === "leave", send = el("button", {}, leave ? "Send request" : "Create ticket"), no = el("button", { className: "quiet" }, "Cancel");
  const actions = el("div", { className: "actions" }, send, no), status = el("p", { role: "status" });
  const values = Object.entries(r.pending.fields).map(([k, v]) => [k, v, el("dd")]);
  const box = el("div", { className: "card" }, el("h3", {}, leave ? "Leave request, ready for your approval" : "Ticket, ready for your approval"),
    el("dl", {}, ...values.flatMap(([k, , dd]) => [el("dt", {}, k), dd])), actions);
  // Fill the form field by field so the person sees what is being prepared.
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  values.forEach(([, v, dd], i) => (still ? (dd.textContent = v) : setTimeout(() => (dd.textContent = v), 180 * (i + 1))));
  const decide = async (approve) => {
    send.disabled = no.disabled = true;
    try { status.textContent = (await api("/approve", { thread, answer_id: r.answer_id, approve })).answer; } catch (e) { status.textContent = e.message; }
    actions.replaceWith(status);
  };
  send.onclick = () => decide(true); no.onclick = () => decide(false);
  return box;
}
function receipt(r) {
  const c = r.receipt, slip = el("div", { className: "slip" }, el("h2", {}, "Why this answer"), el("small", {}, `Written from: ${r.mode}`));
  const part = (title, rows, into = slip) => rows.length && into.append(el("h3", {}, title), ...rows);
  const leader = (k, v) => el("div", { className: "leader" }, k, el("i"), el("b", {}, v));
  part("What the policy says", c.policy.map((p) => el("div", {}, el("blockquote", {}, p.quote), el("small", {}, `${p.doc} ${p.clause}, version ${p.version}. In force from ${p.from}${p.to ? " to " + p.to : ""}.`))));
  part("Your records", c.records.map((x) => leader(x.label, x.value)));
  part("How it adds up", c.calculation.map((x) => el("div", { className: "sum" }, x)));
  const stopped = c.checks.some((x) => !x.ok), more = el("details", { open: stopped || (!c.policy.length && !c.records.length) }, el("summary", {}, "Safety checks and timing"));
  part("Checks", c.checks.map((x) => el("div", { className: "check" + (x.ok ? "" : " no") }, el("b", {}, x.ok ? "Pass" : "Stop"), el("span", {}, x.name, el("br"), el("small", {}, x.detail)))), more);
  part("Time", c.steps.map((x) => leader(x.name, `${x.ms} ms`)), more);
  slip.append(more); $("#receipt").replaceChildren(slip); showReceipt(true);
}

// Voice
let recorder, player;
async function speak(id) {
  player?.pause(); speechSynthesis?.cancel();
  try {
    const r = await api("/speech/" + id);
    if (r instanceof Blob) { player = new Audio(URL.createObjectURL(r)); await player.play(); }
    else if ("speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance(r.say), voices = speechSynthesis.getVoices();
      u.voice = voices.find((v) => v.lang === "en-IN") || voices.find((v) => v.lang.startsWith("en")) || null; u.lang = "en-IN";
      speechSynthesis.speak(u);
    } else hint("This browser can't read answers aloud.");
  } catch (e) { hint(e.message); }
}
$("#mic").onclick = async () => {
  if (recorder?.state === "recording") return recorder.stop();
  player?.pause(); speechSynthesis?.cancel(); // talking over an answer stops it
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return hint("The microphone is blocked. Allow it in your browser to speak."); }
  const parts = [], mic = $("#mic"), done = (on) => { mic.setAttribute("aria-pressed", on); mic.textContent = on ? "Stop" : "Speak"; };
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => parts.push(e.data);
  const limit = setTimeout(() => recorder.state === "recording" && recorder.stop(), 25000);
  recorder.onstop = () => {
    clearTimeout(limit); stream.getTracks().forEach((t) => t.stop()); done(false);
    const form = new FormData(); form.append("audio", new Blob(parts, { type: recorder.mimeType }), "question"); form.append("thread", thread);
    reply(question("Listening to your recording"), () => api("/voice", form), true);
  };
  recorder.start(); done(true); hint("Listening. Press Stop when you have finished.");
};

// Other screens
const table = (heads, rows) => el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, ...heads.map((h) => el("th", {}, h)))), el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((c) => el("td", {}, c instanceof Node ? c : String(c))))))));
const STATUS = { pending: ["wait", "Waiting for manager"], approved: ["done", "Approved"], rejected: ["", "Rejected"], cancelled: ["", "Cancelled"], open: ["wait", "Open"], resolved: ["done", "Resolved"] };
const state = (s) => el("span", { className: "status " + (STATUS[s]?.[0] ?? "") }, STATUS[s]?.[1] ?? s);
// One measure per chart, so one colour; every value is written beside its bar.
const bars = (rows) => { const top = Math.max(1, ...rows.map((r) => r.max ?? r.n)); return el("dl", { className: "bars" }, ...rows.map((r) => { const i = el("i"); i.style.width = `${(100 * r.n) / top}%`; return el("div", { title: r.tip ?? "" }, el("dt", {}, r.label), el("dd", { className: "track" }, i), el("dd", {}, r.text ?? String(r.n))); })); };
const chart = (title, note, body) => el("section", {}, el("h2", {}, title), el("p", { className: "muted" }, note), body);
const VIEWS = {
  async requests(box) {
    const r = await api("/requests");
    box.replaceChildren(el("h1", {}, "My requests"),
      el("h2", {}, "Leave"), r.leave.length ? table(["Dates", "Type", "Days", "Status"], r.leave.map((x) => [span(x.start_date, x.end_date), capital(x.leave_type), x.days, state(x.status)])) : el("p", { className: "muted" }, "No leave requests yet. Check dates on the Home screen to start one."),
      el("h2", {}, "Tickets"), r.tickets.length ? table(["No.", "Subject", "Raised", "Priority", "Status"], r.tickets.map((x) => [x.id, x.subject, day(x.created), x.priority, state(x.status)])) : el("p", { className: "muted" }, "No tickets yet. Describe a problem on the Home screen to raise one."));
  },
  async insights(box) {
    const d = await api("/insights"), detail = el("div");
    const LISTS = {
      risk: () => [el("h2", {}, "Leave that will be lost"), table(["Name", "Team", "Days lost if not used"], d.risk.map((p) => [p.name, p.team, p.lost]))],
      waiting: () => [el("h2", {}, "Requests waiting for a manager"), table(["Name", "Team", "Dates", "Days"], d.waiting.map((p) => [p.name, p.team, span(p.start_date, p.end_date), p.days]))],
    };
    const look = (view) => { if (view === "gaps") return open("gaps"); detail.replaceChildren(...LISTS[view]()); detail.scrollIntoView({ behavior: "smooth", block: "start" }); };
    const answered = d.questions ? Math.round((100 * (d.questions - d.unanswered)) / d.questions) : 0;
    box.replaceChildren(el("h1", {}, "Insights"), el("p", { className: "muted" }, `Counted from company records on ${config.today}.`),
      el("h2", {}, "Needs your attention"),
      d.attention.length ? el("ul", { className: "alerts" }, ...d.attention.map((a) => el("li", {}, el("div", {}, el("strong", {}, a.title), el("span", { className: "muted" }, a.detail)), a.view && el("button", { className: "quiet", onclick: () => look(a.view) }, a.view === "gaps" ? "Open gaps" : "See who")))) : el("p", {}, "Nothing needs attention today."),
      detail,
      el("div", { className: "charts" },
        chart("People on leave", "Different people away each week, approved or waiting", bars(d.weeks.map((w) => ({ label: day(w.start, { day: "numeric", month: "short" }), n: w.away, tip: w.names.join(", ") || "Nobody away" })))),
        chart("Annual leave used", "Share of this leave year's allowance, by team", bars(d.teams.map((t) => ({ label: t.team, n: t.share, max: 100, text: `${t.share}%`, tip: `${t.used} of ${t.entitled} days, ${t.people} people` })))),
        chart("IT tickets", "Raised in the last 90 days, by category", d.tickets.length ? bars(d.tickets.slice(0, 7).map((t) => ({ label: t.category, n: t.raised, text: `${t.raised}, ${t.still_open} open` }))) : el("p", {}, "No tickets in this period.")),
        chart("What people ask StaffDesk", d.questions ? `${answered}% of ${plural(d.questions, "HR or IT question")} got an answer` : "Questions will appear here as people ask them", bars(d.topics.map((t) => ({ label: t.topic, n: t.n }))))));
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
  const item = el("div", { className: "item" }), write = el("button", { className: "quiet" }, "Draft a clause");
  item.append(el("h3", {}, g.title), el("p", { className: "muted" }, `Asked ${g.asked} ${g.asked === 1 ? "time" : "times"}${g.questions.length > 1 ? ". Also: " + g.questions.filter((q) => q !== g.title).slice(0, 3).join(" / ") : ""}`), write);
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
async function open(view) {
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.id !== view));
  document.querySelectorAll("nav button").forEach((b) => (b.dataset.view === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  if (VIEWS[view]) try { await VIEWS[view]($("#" + view)); } catch (e) { $("#" + view).replaceChildren(el("p", {}, e.message)); }
}
async function signIn(id) {
  user = await api("/login", { emp_id: id });
  document.querySelectorAll("[data-hr]").forEach((b) => (b.hidden = user.role !== "hr"));
  open("ask"); startScreen();
}

document.querySelectorAll("nav button").forEach((b) => (b.onclick = () => { open(b.dataset.view); if (b.dataset.view === "ask" && !busy) startScreen(); }));
$("#new").onclick = () => busy || startScreen();
$("#form").onsubmit = (e) => { e.preventDefault(); ask($("#text").value); };
$("#text").onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask($("#text").value); } };
config = await api("/config");
user = await api("/me").catch(() => null);
$("#persona").append(...config.personas.map((p) => el("option", { value: p.emp_id, selected: p.emp_id === (user?.emp_id ?? "E102") }, `${p.name}, ${p.emp_id} (${p.title})`)));
$("#persona").onchange = (e) => signIn(e.target.value);
await signIn($("#persona").value);
