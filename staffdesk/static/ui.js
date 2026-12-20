// Small building blocks shared by the chat and the dashboards. Text always goes in as text, never as HTML.
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith("on") ? n.addEventListener(k.slice(2), v) : k in n ? (n[k] = v) : n.setAttribute(k, v);
  n.append(...kids.flat(Infinity).filter((k) => k != null && k !== false && k !== ""));
  return n;
}
const NS = "http://www.w3.org/2000/svg";
export function svg(tag, attrs, ...kids) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}
const ICONS = {
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4", left: "M15 5l-7 7 7 7", right: "M9 5l7 7-7 7", wallet: "M4 7h15v12H4zM4 7l11-3v3M15 13h1",
  home: "M4 11 12 4l8 7v9h-5v-6H9v6H4z", list: "M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1", chart: "M4 20V10M10 20V4M16 20v-7M21 20H3",
  gap: "M6 3h9l4 4v14H6zM10 11a2 2 0 1 1 3 1.7c-.7.4-1 .800-1 1.5M12 17.5v.1", wrench: "M14.5 6a4 4 0 0 1 5-1l-3 3 1.5 1.5 3-3a4 4 0 0 1-5.5 5L8 19a2 2 0 0 1-3-3l7.5-7.5a4 4 0 0 1 2-2.5z",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4", ticket: "M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4zM14 7v10", calendar: "M5 6h14v14H5zM5 10h14M9 3v4M15 3v4",
  people: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-4 2.5-6 6-6s6 2 6 6M16 5.5a3 3 0 0 1 0 5.5M17.5 14.5c2.2.8 3.5 2.6 3.5 5.5", clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  alert: "M12 4 2.5 20h19zM12 10v4M12 17v.1", laptop: "M5 5h14v10H5zM2 19h20", check: "M5 12.5 10 17 19 7", sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19",
};
export const icon = (name) => svg("svg", { viewBox: "0 0 24 24", class: "icon", "aria-hidden": "true" }, svg("path", { d: ICONS[name] ?? ICONS.list }));

const parse = (iso) => new Date(iso + "T00:00");
export const day = (iso, opts = { weekday: "short", day: "numeric", month: "short" }) => parse(iso).toLocaleDateString("en-GB", opts);
export const short = (iso) => day(iso, { day: "numeric", month: "short" });
export const span = (a, b) => (a === b ? day(a) : `${day(a)} to ${day(b)}`);
export const capital = (s) => s[0].toUpperCase() + s.slice(1);
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export function ring(value, max, label, note, tone = "violet", size = 96) {
  const r = 40, around = 2 * Math.PI * r, part = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const arc = svg("circle", { cx: 50, cy: 50, r, class: "arc", "stroke-dasharray": `${part * around} ${around}`, transform: "rotate(-90 50 50)" });
  if (!part) arc.remove();
  const text = svg("text", { x: 50, y: 51, class: "ring-value" }); text.textContent = label;
  const chart = svg("svg", { viewBox: "0 0 100 100", width: size, height: size, role: "img", "aria-label": `${label} ${note}` }, svg("circle", { cx: 50, cy: 50, r, class: "track" }), part ? arc : "", text);
  return el("div", { className: "ring " + tone }, chart, el("span", {}, note));
}
export const LEAVE_TONE = { annual: "violet", casual: "amber", sick: "teal" };
export function segmented(names, current, pick, label) {
  const box = el("div", { className: "segmented", role: "group", "aria-label": label });
  const draw = (now) => box.replaceChildren(...names.map((n) => el("button", { type: "button", "aria-pressed": String(n === now), onclick: () => { draw(n); pick(n); } }, n)));
  draw(current);
  return box;
}
export const table = (heads, rows) => el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, heads.map((h) => el("th", {}, h)))), el("tbody", {}, rows.map((r) => el("tr", {}, r.map((c) => el("td", {}, c instanceof Node ? c : String(c))))))));

// Charts show one measure in one colour, with every value written out. rows: {label, n, text?, detail?}
function barView(rows, max, pick) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.n));
  return el("div", { className: "bars" }, rows.map((r) => {
    const fill = el("i"); fill.style.width = `${(100 * r.n) / top}%`;
    return el(pick ? "button" : "div", { className: "bar", ...(pick && { onclick: () => pick(r), type: "button" }), title: r.detail ?? "" }, el("span", {}, r.label), el("span", { className: "track" }, fill), el("span", { className: "n" }, r.text ?? String(r.n)));
  }));
}
function lineView(rows, max, pick) {
  const W = 560, H = 200, top = max ?? Math.max(1, ...rows.map((r) => r.n)), x = (i) => 24 + (i * (W - 48)) / Math.max(1, rows.length - 1), y = (n) => H - 34 - (n / top) * (H - 70);
  const points = rows.map((r, i) => [x(i), y(r.n)]), path = "M" + points.map((p) => p.join(" ")).join("L");
  const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "line", role: "img", "aria-label": rows.map((r) => `${r.label}: ${r.n}`).join(", ") },
    svg("path", { d: `M12 ${H - 34}H${W - 12}`, class: "axis" }), svg("path", { d: `${path}L${x(rows.length - 1)} ${H - 34}L24 ${H - 34}Z`, class: "area" }), svg("path", { d: path, class: "stroke" }));
  rows.forEach((r, i) => {
    const t = svg("title", {}); t.textContent = `${r.label}: ${r.text ?? r.n}. ${r.detail ?? ""}`;
    const value = svg("text", { x: points[i][0], y: points[i][1] - 12 }), name = svg("text", { x: points[i][0], y: H - 12, class: "soft" });
    value.textContent = r.n; name.textContent = r.label;
    const g = svg("g", { class: pick ? "pick" : "" }, svg("rect", { x: points[i][0] - 24, y: 0, width: 48, height: H, fill: "transparent" }), svg("circle", { cx: points[i][0], cy: points[i][1], r: 5 }), value, name, t);
    if (pick) g.addEventListener("click", () => pick(r));
    s.append(g);
  });
  return s;
}
export function chart(title, note, rows, { views = ["Bars", "Table"], max, heads = ["Name", "Value"], pick, tone = "violet" } = {}) {
  const body = el("div"), out = el("div", { role: "status", className: "picked" });
  const chosen = pick && ((r) => out.replaceChildren(...[pick(r)].flat()));
  const draw = (v) => body.replaceChildren(!rows.length ? el("p", { className: "muted" }, "Nothing to show yet.") : v === "Table" ? table(heads, rows.map((r) => [r.label, r.text ?? r.n])) : v === "Line" ? lineView(rows, max, chosen) : barView(rows, max, chosen));
  draw(views[0]);
  return el("section", { className: "panel tone " + tone }, el("div", { className: "head" }, el("div", {}, el("h2", {}, title), el("p", { className: "muted" }, note)), rows.length ? segmented(views, views[0], draw, "Show as") : ""), body, out);
}
export function tabs(items) {
  const body = el("div"), names = Object.keys(items), go = (n) => body.replaceChildren(...[items[n]()].flat());
  const bar = segmented(names, names[0], go, "Sections"); bar.classList.add("tabs"); go(names[0]);
  return { bar, body, go: (n) => [...bar.children].find((b) => b.textContent === n).click() };
}
// Each person chooses which panels they see. Remembered in this browser.
export function customise(key, panels) {
  const store = "staffdesk.hidden." + key;
  let off; try { off = new Set(JSON.parse(localStorage.getItem(store)) ?? []); } catch { off = new Set(); }
  const grid = el("div", { className: "panels" }), draw = () => grid.replaceChildren(...panels.filter((p) => !off.has(p[0])).map((p) => p[1]));
  draw();
  const menu = el("details", { className: "choose" }, el("summary", {}, "Choose what to show"), el("div", {}, panels.map(([name]) => el("label", {}, el("input", { type: "checkbox", checked: !off.has(name), onchange: (e) => { e.target.checked ? off.delete(name) : off.add(name); localStorage.setItem(store, JSON.stringify([...off])); draw(); } }), name))));
  return [menu, grid];
}

// One picture per answer. `ask` sends a question, `fixed` withdraws the prepared ticket.
export function visual(v, { ask, today, fixed }) {
  const views = {
    balances() {
      const body = el("div"), draw = (as) => body.replaceChildren(as === "Table" ? table(["Type", "Given", "Used", "Left"], v.items.map((b) => [capital(b.leave_type), b.entitled, b.used, b.left]))
        : el("div", { className: "rings" }, v.items.map((b) => ring(b.left, b.entitled, String(b.left), `${capital(b.leave_type)}, of ${b.entitled}`, LEAVE_TONE[b.leave_type]))));
      draw("Rings");
      return [el("div", { className: "head" }, el("h3", {}, v.who ? `Leave left for ${v.who}` : "Leave you have left"), segmented(["Rings", "Table"], "Rings", draw, "Show as")), body];
    },
    calendar() {
      let from = null, to = null;
      const go = el("button", { type: "button", hidden: true, onclick: () => ask(`What about ${from} to ${to} for ${v.leave_type} leave, can I take those days off?`) }), cells = v.cells.map((c) => el("button", {
        type: "button", className: `cell ${c.state}`, disabled: c.date < today, "aria-label": `${day(c.date)}${c.note ? ", " + c.note : ""}${c.state === "leave" ? ", uses leave" : c.state === "weekend" ? ", weekend" : ""}`, title: c.note || "",
        onclick: () => {
          if (!from || to !== from || c.date < from) from = to = c.date; else to = c.date;
          cells.forEach((b, i) => b.classList.toggle("picked", v.cells[i].date >= from && v.cells[i].date <= to));
          go.hidden = false; go.textContent = `Check ${from === to ? short(from) : short(from) + " to " + short(to)}`;
        },
      }, String(parse(c.date).getDate()), c.note ? el("small", {}, c.note) : ""));
      const used = el("i"), left = Math.max(0, v.left); used.style.width = `${v.balance > 0 ? (100 * left) / v.balance : 0}%`;
      return [el("h3", {}, `${day(v.cells[0].date, { month: "long", year: "numeric" })}`), el("div", { className: "month" }, ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => el("span", { className: "muted" }, d)), cells),
        el("p", { className: "legend" }, el("span", { className: "key leave" }, "Uses leave"), el("span", { className: "key holiday" }, "Company holiday"), el("span", { className: "key weekend" }, "Weekend")),
        el("div", { className: "meter" }, el("span", {}, `${v.balance} days now`), el("span", { className: "track" }, used), el("b", {}, `${v.left} left after`)), el("p", { className: "muted" }, "Pick a first and last day to try other dates."), go];
    },
    steps() {
      const count = el("p", { className: "muted", role: "status" }), boxes = v.items.map(() => el("input", { type: "checkbox", onchange: () => tell() })), tell = () => { count.textContent = `${boxes.filter((b) => b.checked).length} of ${boxes.length} done`; };
      tell();
      const done = fixed && el("button", { type: "button", className: "quiet", onclick: () => { done.disabled = true; fixed(); } }, "That fixed it");
      return [el("h3", {}, "Try this first"), el("ol", { className: "steps" }, v.items.map((t, i) => el("li", {}, el("label", {}, boxes[i], el("span", {}, t))))), count, done];
    },
    figures() {
      const groups = new Map(); v.items.forEach((f) => groups.set(f.label, [...(groups.get(f.label) ?? []), f.value]));
      return [el("h3", {}, "Key figures"), el("div", { className: "figures" }, [...groups].map(([text, values]) => el("div", {}, el("b", {}, values.join(" / ")), el("span", {}, text))))];
    },
    progress() {
      const path = v.what === "tickets" ? ["open", "in progress", "resolved"] : ["pending", "approved"], names = { open: "Raised", "in progress": "In progress", resolved: "Resolved", pending: "Sent", approved: "Approved" };
      return [el("h3", {}, v.what === "tickets" ? "Your tickets" : "Your leave requests"), v.items.map((x) => { const at = path.indexOf(x.status); return el("div", { className: "track-row" }, el("div", {}, el("strong", {}, x.title), el("small", { className: "muted" }, `${x.note}, ${x.to ? span(x.date, x.to) : "raised " + day(x.date)}`)), at < 0 ? el("span", {}, capital(x.status)) : el("ol", { className: "path" }, path.map((p, i) => el("li", { className: i <= at ? "on" : "", ...(i === at && { "aria-current": "step" }) }, names[p])))); })];
    },
    holidays() {
      return [el("h3", {}, "Company holidays"), table(["Holiday", "Date"], v.items.map((h) => [h.name, day(h.day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })]))];
    },
    devices() {
      return [el("h3", {}, "Your equipment"), v.items.map((d) => { const bar = el("i"); bar.style.width = d.used + "%"; return el("div", { className: "device" }, icon("laptop"), el("div", {}, el("strong", {}, d.model), el("small", { className: "muted" }, `${d.tag}, ${d.kind}`), el("span", { className: "track" + (d.expired ? " late" : "") }, bar), el("small", {}, d.expired ? `Warranty ended ${day(d.until, { day: "numeric", month: "short", year: "numeric" })}` : `Warranty until ${day(d.until, { day: "numeric", month: "short", year: "numeric" })}`))); })];
    },
  };
  return views[v.kind] ? el("div", { className: "visual" }, views[v.kind]()) : "";
}
