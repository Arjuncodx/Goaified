// Interactive charts, drawn as plain SVG at the size of their panel. No chart library, so nothing loads from the internet.
import { day, el, icon, plural, segmented, short, svg, table } from "./ui.js";

export const TONE = { violet: "#6b4de6", teal: "#0f9d7a", amber: "#e8890c", blue: "#2287e0", pink: "#e0437a", grey: "#a7a3bf" };
const LIGHT = { violet: "#a18cff", teal: "#4fd6b2", amber: "#ffc04d", blue: "#6cbcff", pink: "#ff8bb0", grey: "#cfccdf" };
let serial = 0;
// A vertical gradient for glossy shapes. Returns [the definition, its url].
function gloss(tone, from = 1, to = 1) {
  const id = "g" + ++serial;
  return [svg("linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 }, svg("stop", { offset: 0, "stop-color": LIGHT[tone], "stop-opacity": from }), svg("stop", { offset: 1, "stop-color": TONE[tone], "stop-opacity": to })), `url(#${id})`];
}
const words = (x, y, text, cls = "", anchor = "middle") => { const t = svg("text", { x, y, class: cls, "text-anchor": anchor }); t.textContent = text; return t; };

// ---------- One tooltip for every chart ----------
const tip = el("div", { className: "tip", hidden: true, role: "status" });
document.body.append(tip);
function showTip(e, title, rows) {
  tip.replaceChildren(el("strong", {}, title), ...rows.map(([tone, label, value]) => el("div", {}, tone && el("i", { className: "swatch " + tone }), el("span", {}, label), value != null && el("b", {}, String(value)))));
  tip.hidden = false;
  const box = e.currentTarget.getBoundingClientRect(), x = e.clientX || box.x + box.width / 2, y = e.clientY || box.y;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, x - tip.offsetWidth / 2))}px`;
  tip.style.top = `${y - tip.offsetHeight - 16 < 8 ? y + 20 : y - tip.offsetHeight - 16}px`;
}
const hideTip = () => { tip.hidden = true; };
addEventListener("scroll", hideTip, true);
const hover = (node, title, rows) => { for (const n of ["pointermove", "focus"]) node.addEventListener(n, (e) => showTip(e, title, rows)); for (const n of ["pointerleave", "blur"]) node.addEventListener(n, hideTip); return node; };

export function panel(title, note, controls, ...body) {
  return el("section", { className: "panel" }, el("div", { className: "head" }, el("div", {}, el("h2", {}, title), note && el("p", { className: "muted" }, note)), controls && el("div", { className: "controls" }, controls)), body);
}
// Redraws when the panel changes width, so text never stretches.
function fitted(height, draw) {
  const box = el("div", { className: "plot" }); box.style.minHeight = height + "px";
  let width = 0;
  const go = () => { if (box.clientWidth) { width = box.clientWidth; box.replaceChildren(...[draw(width, height)].flat()); } };
  new ResizeObserver(() => Math.abs(box.clientWidth - width) > 1 && go()).observe(box);
  return { box, go };
}
// A smooth line that never rises above or dips below the real points.
function smooth(p) {
  if (p.length < 3) return "M" + p.map((q) => q.join(" ")).join("L");
  const s = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0])), m = p.map((_, i) => (i === 0 ? s[0] : i === p.length - 1 ? s[i - 1] : s[i - 1] * s[i] <= 0 ? 0 : (2 * s[i - 1] * s[i]) / (s[i - 1] + s[i])));
  return "M" + p[0].join(" ") + p.slice(1).map((q, i) => { const h = (q[0] - p[i][0]) / 3; return `C${p[i][0] + h} ${p[i][1] + h * m[i]} ${q[0] - h} ${q[1] - h * m[i + 1]} ${q.join(" ")}`; }).join("");
}
const roundUp = (n) => { const step = n <= 5 ? 1 : n <= 10 ? 2 : n <= 25 ? 5 : n <= 50 ? 10 : n <= 100 ? 20 : 50; return [Math.max(step, Math.ceil(n / step) * step), step]; };

// ---------- Days: one or more lines or columns, with a moving guide ----------
// series: [{name, key, tone}], rows: [{day, ...}]
export function days(title, note, rows, series, { ranges = [7, 14, 30], range = 14, view = "Line" } = {}) {
  const hidden = new Set();
  const plot = fitted(250, (W, H) => {
    const data = rows.slice(-range), on = series.filter((s) => !hidden.has(s.key));
    if (view === "Table") return table(["Day", ...on.map((s) => s.name)], [...data].reverse().map((r) => [day(r.day), ...on.map((s) => r[s.key])]));
    const [top, step] = roundUp(Math.max(1, ...data.flatMap((r) => on.map((s) => r[s.key])))), left = 34, right = 12, floor = H - 28, slot = (W - left - right) / data.length;
    const x = (i) => left + slot * (i + 0.5), y = (n) => floor - (n / top) * (floor - 14), s = svg("svg", { width: W, height: H, role: "img", "aria-label": `${title}. ${on.map((q) => `${q.name}: ${plural(data.reduce((a, r) => a + r[q.key], 0), "in total", "in total")}`).join(". ")}` });
    for (let n = 0; n <= top; n += step) s.append(svg("path", { d: `M${left} ${y(n)}H${W - right}`, class: "grid" }), words(left - 8, y(n) + 4, n, "soft", "end"));
    const every = Math.ceil(data.length / Math.max(2, Math.floor(W / 74)));
    data.forEach((r, i) => (data.length - 1 - i) % every || s.append(words(x(i), H - 8, i === data.length - 1 ? "Today" : short(r.day), "soft")));
    const guide = svg("path", { class: "guide" }), dots = svg("g", {});
    if (view === "Bars") {
      const wide = Math.min(16, (slot - 4) / Math.max(1, on.length) - 2);
      on.forEach((q, k) => { const [def, fill] = gloss(q.tone); s.append(svg("defs", {}, def)); data.forEach((r, i) => { const h = floor - y(r[q.key]), rad = Math.min(5, h, wide / 2), x0 = x(i) - (on.length * (wide + 2)) / 2 + k * (wide + 2) + 1; if (h > 0) s.append(svg("path", { d: `M${x0} ${floor}v${-(h - rad)}q0 ${-rad} ${rad} ${-rad}h${wide - 2 * rad}q${rad} 0 ${rad} ${rad}v${h - rad}z`, fill, class: "grow" })); }); });
    } else {
      s.append(guide);
      on.forEach((q) => {
        const [def, fill] = gloss(q.tone, 0.42, 0.02), pts = data.map((r, i) => [x(i), y(r[q.key])]), line = smooth(pts);
        s.append(svg("defs", {}, def), svg("path", { d: `${line}L${x(data.length - 1)} ${floor}L${x(0)} ${floor}Z`, fill }), svg("path", { d: line, stroke: TONE[q.tone], class: "stroke", pathLength: 1 }));
      });
      s.append(dots);
    }
    data.forEach((r, i) => {
      const zone = svg("rect", { x: x(i) - slot / 2, y: 0, width: slot, height: floor, fill: "transparent" });
      hover(zone, day(r.day, { weekday: "long", day: "numeric", month: "long" }), on.map((q) => [q.tone, q.name, r[q.key]]));
      zone.addEventListener("pointermove", () => { guide.setAttribute("d", `M${x(i)} 8V${floor}`); dots.replaceChildren(...on.map((q) => svg("circle", { cx: x(i), cy: y(r[q.key]), r: 5.5, fill: TONE[q.tone], class: "mark" }))); });
      s.append(zone);
    });
    s.addEventListener("pointerleave", () => { guide.setAttribute("d", ""); dots.replaceChildren(); });
    return s;
  });
  const keys = el("div", { className: "keys" }, series.map((q) => {
    const b = el("button", { type: "button", className: "key-button", "aria-pressed": "true", title: `Show or hide ${q.name.toLowerCase()}`, onclick: () => { if (!hidden.has(q.key) && hidden.size === series.length - 1) return; hidden.has(q.key) ? hidden.delete(q.key) : hidden.add(q.key); b.setAttribute("aria-pressed", String(!hidden.has(q.key))); plot.go(); } }, el("i", { className: "swatch " + q.tone }), q.name);
    return b;
  }));
  const p = panel(title, note, [segmented(["Line", "Bars", "Table"], view, (v) => { view = v; plot.go(); }, "Show as"), segmented(ranges.map((n) => n + " days"), range + " days", (v) => { range = parseInt(v); plot.go(); }, "Period")], series.length > 1 && keys, plot.box);
  p.classList.add("wide");
  return p;
}

// ---------- Glossy ring of parts ----------
export function donut(title, note, items, { unit = "in total", pick } = {}) {
  const total = items.reduce((a, x) => a + x.n, 0), R = 78, r = 50, C = 100;
  if (!total) return panel(title, note, null, el("p", { className: "muted" }, "Nothing to show yet."));
  const s = svg("svg", { viewBox: "0 0 200 200", class: "donut", role: "img", "aria-label": items.map((x) => `${x.label}: ${x.n}`).join(", ") });
  const big = words(C, 102, total, "big"), small = words(C, 121, unit, "soft"), parts = [];
  const focus = (i) => { big.textContent = i < 0 ? total : items[i].n; small.textContent = i < 0 ? unit : `${Math.round((100 * items[i].n) / total)}%`; parts.forEach((p, k) => p.classList.toggle("dim", i >= 0 && k !== i)); rows.forEach((b, k) => b.classList.toggle("on", k === i)); };
  let at = 0;
  const live = items.filter((x) => x.n).length;
  items.forEach((x, i) => {
    const [def, fill] = gloss(x.tone), gap = live > 1 ? 0.02 : 0, a = (at / total) * 2 * Math.PI + gap, b = ((at += x.n) / total) * 2 * Math.PI - gap, p = (q, t) => `${C + q * Math.sin(t)} ${C - q * Math.cos(t)}`, end = Math.min(b, a + 2 * Math.PI - 0.001), far = end - a > Math.PI ? 1 : 0;
    const g = svg("path", { d: x.n ? `M${p(R, a)}A${R} ${R} 0 ${far} 1 ${p(R, end)}L${p(r, end)}A${r} ${r} 0 ${far} 0 ${p(r, a)}Z` : "", fill, class: "part" });
    g.addEventListener("pointerenter", () => focus(i)); if (pick) g.addEventListener("click", () => pick(x));
    parts.push(g); s.append(svg("defs", {}, def), g);
  });
  s.addEventListener("pointerleave", () => focus(-1));
  const [shine, light] = [svg("radialGradient", { id: "s" + ++serial, cx: 0.5, cy: 0.12, r: 0.6 }, svg("stop", { offset: 0, "stop-color": "#fff", "stop-opacity": 0.5 }), svg("stop", { offset: 1, "stop-color": "#fff", "stop-opacity": 0 })), `url(#s${serial})`];
  s.append(svg("defs", {}, shine), svg("circle", { cx: C, cy: C, r: (R + r) / 2, fill: "none", stroke: light, "stroke-width": R - r, "pointer-events": "none" }), big, small);
  const rows = items.map((x, i) => el(pick ? "button" : "div", { className: "part-row", ...(pick && { type: "button", onclick: () => pick(x) }), onpointerenter: () => focus(i), onpointerleave: () => focus(-1), onfocus: () => focus(i), onblur: () => focus(-1) }, el("i", { className: "swatch " + x.tone }), el("span", {}, x.label), el("b", {}, String(x.n))));
  return panel(title, note, null, el("div", { className: "donut-box" }, s, el("div", { className: "parts" }, rows)));
}
// At most five colours: the rest are added together as "Other".
export function coloured(items, tones = ["violet", "teal", "amber", "blue", "pink"]) {
  if (items.length <= 5) return items.map((x, i) => ({ ...x, tone: tones[i] }));
  return [...items.slice(0, 4).map((x, i) => ({ ...x, tone: tones[i] })), { label: "Other", n: items.slice(4).reduce((a, x) => a + x.n, 0), tone: "grey" }];
}

// ---------- Half dial for one share ----------
export function gauge(title, note, share, tone, foot) {
  const [def, fill] = gloss(tone), arc = "M22 100A78 78 0 0 1 178 100";
  const s = svg("svg", { viewBox: "0 0 200 130", class: "gauge", role: "img", "aria-label": `${share}%` }, svg("defs", {}, def), svg("path", { d: arc, class: "groove" }), share > 0 ? svg("path", { d: arc, stroke: TONE[tone], class: "needle", pathLength: 100, "stroke-dasharray": `${Math.min(100, share)} 200` }) : "", words(100, 92, share + "%", "big"), words(22, 128, "0%", "soft"), words(178, 128, "100%", "soft"));
  return panel(title, note, null, s, el("p", { className: "under" }, foot));
}

// ---------- Teams by day ----------
export function heat(title, note, data, limit) {
  const out = el("div", { className: "picked", role: "status" }), n = data.days.length;
  const level = (k) => (k > limit ? "over" : "l" + Math.min(k, 3));
  const grid = el("div", { className: "heat" }, el("span"), data.days.map((d) => el("span", { className: "heat-day" }, day(d, { weekday: "short" }), el("b", {}, day(d, { day: "numeric" })))),
    data.rows.flatMap((r) => [el("span", { className: "heat-team" }, r.team), ...r.names.map((names, i) => {
      const when = day(data.days[i], { weekday: "long", day: "numeric", month: "long" });
      return hover(el("button", { type: "button", className: "heat-cell " + level(names.length), "aria-label": `${r.team}, ${when}: ${names.length} away`, onclick: () => out.replaceChildren(el("strong", {}, `${r.team}, ${when}`), el("p", {}, names.length ? names.join(", ") : "Nobody is away.")) }, names.length ? String(names.length) : ""), `${r.team}, ${when}`, names.length ? names.map((x) => [null, x]) : [[null, "Nobody is away"]]);
    })]));
  grid.style.gridTemplateColumns = `minmax(76px, auto) repeat(${n}, minmax(30px, 1fr))`;
  const p = panel(title, note, null, el("div", { className: "scroll" }, grid), el("p", { className: "legend" }, el("span", { className: "key l1" }, "1 away"), el("span", { className: "key l2" }, "2 away"), el("span", { className: "key l3" }, "3 or more"), el("span", { className: "key over" }, `Over the team limit of ${limit}`)), out);
  p.classList.add("wide");
  return p;
}

// ---------- Figure cards ----------
export function kpi({ name, tone, value, label, part, trend, foot, onclick }) {
  const extra = [];
  if (part != null) { const fill = el("i"); fill.style.width = `${Math.max(0, Math.min(100, part * 100))}%`; extra.push(el("span", { className: "track" }, fill)); }
  if (trend) {
    const top = Math.max(1, ...trend), pts = trend.map((n, i) => [2 + (i * 96) / (trend.length - 1), 26 - (n / top) * 22]), line = smooth(pts), [def, fill] = gloss(tone, 0.5, 0);
    extra.push(svg("svg", { viewBox: "0 0 100 28", class: "spark", "aria-hidden": "true", preserveAspectRatio: "none" }, svg("defs", {}, def), svg("path", { d: `${line}L98 28L2 28Z`, fill }), svg("path", { d: line, class: "stroke", stroke: TONE[tone], "vector-effect": "non-scaling-stroke" })));
  }
  return el(onclick ? "button" : "div", { className: `kpi ${tone}`, ...(onclick && { onclick, type: "button" }) }, el("span", { className: "gem" }, icon(name)), el("span", { className: "kpi-text" }, el("b", {}, String(value)), el("span", {}, label)), extra, foot && el("small", {}, foot));
}
export function change({ now, before }) {
  return now === before ? "Same as the week before" : `${Math.abs(now - before)} ${now > before ? "more" : "fewer"} than the week before`;
}
