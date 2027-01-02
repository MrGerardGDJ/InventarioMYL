/* Gráfico de «Mi ranking»: posición o puntos en el tiempo. SVG propio, una sola
   serie. Cada punto es la última consulta de un día; en Posición el eje va
   invertido (arriba = mejor). Las temporadas no se unen entre sí. */
const DIA = 86400000;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const RANGOS = [["30", "30 días"], ["180", "6 meses"], ["all", "Todo"]];
const vista = { metric: "pos", range: "all" };

const f = (t, o) => new Date(t).toLocaleDateString("es-CL", o);
function paso(span, n) { // escalón redondo para el eje Y
  const r = Math.max(span, 1) / n, p = 10 ** Math.floor(Math.log10(r)), m = r / p;
  return Math.max(1, (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p);
}

// datos: [{ at, pos, points, total, key }] en orden; nombres: key → temporada
export function drawRankChart(box, datos, nombres = {}) {
  const pos = vista.metric === "pos";
  const val = (d) => (pos ? d.pos : d.points);
  const ahora = Date.now();
  const desde = vista.range === "all" ? -Infinity : ahora - Number(vista.range) * DIA;
  const D = datos.filter((d) => d.at >= desde && Number.isFinite(val(d)) && val(d) !== null);
  const pill = (attr, v, t, on) => `<button class="pill${on ? " active" : ""}" ${attr}="${v}" aria-pressed="${on}">${t}</button>`;
  box.innerHTML = `
    <div class="rc-controls">
      <div class="pill-row">${pill("data-rc-range", ...RANGOS[0], vista.range === "30")}${pill("data-rc-range", ...RANGOS[1], vista.range === "180")}${pill("data-rc-range", ...RANGOS[2], vista.range === "all")}</div>
      <div class="pill-row">${pill("data-rc-metric", "pos", "Posición", pos)}${pill("data-rc-metric", "points", "Puntos", !pos)}</div>
    </div>
    <div class="rc-sum"></div><div class="rc-plot"></div>`;
  box.querySelectorAll("[data-rc-range]").forEach((b) => { b.onclick = () => { vista.range = b.dataset.rcRange; drawRankChart(box, datos, nombres); }; });
  box.querySelectorAll("[data-rc-metric]").forEach((b) => { b.onclick = () => { vista.metric = b.dataset.rcMetric; drawRankChart(box, datos, nombres); }; });
  const plot = box.querySelector(".rc-plot"), sum = box.querySelector(".rc-sum");
  if (!D.length) { plot.innerHTML = `<p class="muted">No hay consultas en este período.</p>`; return; }

  const fin = D[D.length - 1], misma = D.filter((d) => d.key === fin.key), ini = misma[0];
  const mejor = misma.reduce((a, b) => ((pos ? val(b) < val(a) : val(b) > val(a)) ? b : a));
  const neto = pos ? val(ini) - val(fin) : val(fin) - val(ini);
  sum.innerHTML = `<span>${pos ? "Mejor posición" : "Máximo"}: <b>${pos ? "#" : ""}${esc(val(mejor))}</b> <span class="muted">${f(mejor.at, { day: "numeric", month: "short" })}</span></span>` +
    (misma.length > 1 ? `<span>En el período: <b>${neto > 0 ? "▲ " : neto < 0 ? "▼ " : ""}${esc(Math.abs(neto))} ${pos ? (Math.abs(neto) === 1 ? "puesto" : "puestos") : "pts"}</b></span>` : "");

  const W = Math.max(260, plot.clientWidth || 340), H = 210, L = 42, R = 14, T = 26, B = 26;
  const t0 = Math.min(D[0].at, ahora - 7 * DIA), t1 = Math.max(ahora, fin.at);
  const vs = D.map(val); let lo = Math.min(...vs), hi = Math.max(...vs);
  const s = paso(hi - lo || Math.max(4, hi * 0.1), 3);
  lo = Math.floor((lo - s * 0.2) / s) * s; hi = Math.ceil((hi + s * 0.2) / s) * s;
  lo = Math.max(pos ? 1 : 0, lo);
  const X = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
  const Y = (v) => { const k = (v - lo) / (hi - lo || 1); return T + (pos ? k : 1 - k) * (H - T - B); };
  const ticks = []; if (pos && lo === 1) ticks.push(1);
  for (let v = Math.ceil(lo / s) * s; v <= hi; v += s) if (v > 0 || !pos) { if (!(ticks.length && Math.abs(Y(v) - Y(ticks[ticks.length - 1])) < 14)) ticks.push(v); }
  const largo = t1 - t0 > 330 * DIA, nx = W < 420 ? 3 : 5;
  const fx = Array.from({ length: nx }, (_, i) => t0 + ((t1 - t0) * i) / (nx - 1));
  const grupos = []; // tramos por temporada
  for (const d of D) { const g = grupos[grupos.length - 1]; if (g && g[0].key === d.key) g.push(d); else grupos.push([d]); }
  // Con muchos registros se dibujan solo los puntos que caben sin encimarse
  // (el primero y el último de cada tramo siempre); la línea y el detalle al
  // tocar siguen teniendo todos.
  const marcas = grupos.flatMap((g) => {
    const m = [], z = g[g.length - 1];
    for (const d of g) if (d !== z && X(z.at) - X(d.at) >= 11 && (!m.length || X(d.at) - X(m[m.length - 1].at) >= 11)) m.push(d);
    return [...m, z];
  });
  const finY = Y(val(fin));
  plot.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" tabindex="0" aria-label="${pos ? "Posición" : "Puntos"} en el tiempo: ${D.length} registros, último ${esc(val(fin))}. Usa las flechas para recorrerlos.">
    ${ticks.map((v) => `<line class="rc-grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="rc-tick" x="${L - 7}" y="${Y(v) + 3.5}" text-anchor="end">${pos ? "#" : ""}${v}</text>`).join("")}
    ${fx.map((t, i) => `<text class="rc-tick" x="${X(t)}" y="${H - 7}" text-anchor="${i === 0 ? "start" : i === nx - 1 ? "end" : "middle"}">${f(t, largo ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" })}</text>`).join("")}
    ${grupos.slice(1).map((g) => `<line class="rc-season" x1="${X(g[0].at) - 5}" x2="${X(g[0].at) - 5}" y1="${T}" y2="${H - B}"/>`).join("")}
    ${grupos.map((g) => (g.length > 1 ? `<path class="rc-line" d="M${g.map((d) => `${X(d.at).toFixed(1)} ${Y(val(d)).toFixed(1)}`).join("L")}"/>` : "")).join("")}
    ${marcas.map((d) => `<circle class="rc-dot" cx="${X(d.at).toFixed(1)}" cy="${Y(val(d)).toFixed(1)}" r="4.5"/>`).join("")}
    <text class="rc-last" x="${X(fin.at) + 3}" y="${finY - 11}" text-anchor="end">${pos ? "#" : ""}${esc(val(fin))}</text>
    <line class="rc-cross" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="rc-focus" r="6.5" visibility="hidden"/>
  </svg><div class="rc-tip" hidden></div>
  <p class="muted rc-note">${pos ? "Arriba es mejor. " : ""}Un punto por día con consulta.${grupos.length > 1 ? " La línea punteada separa temporadas." : ""}${D.length === 1 ? " Este es tu punto de partida: la línea aparecerá con la próxima consulta de otro día." : ""}</p>`;

  const svg = plot.querySelector("svg"), tip = plot.querySelector(".rc-tip"), cross = svg.querySelector(".rc-cross"), foco = svg.querySelector(".rc-focus");
  let i = -1;
  const ver = (n) => {
    i = Math.max(0, Math.min(D.length - 1, n));
    const d = D[i], x = X(d.at), y = Y(val(d)), prev = i && D[i - 1].key === d.key ? D[i - 1] : null;
    const dif = prev ? prev.pos - d.pos : 0;
    cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.setAttribute("visibility", "visible");
    foco.setAttribute("cx", x); foco.setAttribute("cy", y); foco.setAttribute("visibility", "visible");
    tip.innerHTML = `<b>#${esc(d.pos)}</b>${d.total ? ` <span>de ${esc(d.total)}</span>` : ""}${dif ? ` <span>${dif > 0 ? "▲" : "▼"} ${Math.abs(dif)}</span>` : ""}<div>${d.points ?? "—"} puntos</div><div>${f(d.at, { day: "numeric", month: "short", year: "numeric" })}</div>${grupos.length > 1 && nombres[d.key] ? `<div>${esc(nombres[d.key])}</div>` : ""}`;
    tip.hidden = false;
    const k = svg.getBoundingClientRect().width / W, tw = tip.offsetWidth, px = x * k;
    tip.style.left = Math.max(0, Math.min(W * k - tw, px > (W * k) / 2 ? px - tw - 12 : px + 12)) + "px";
    tip.style.top = (y < H / 2 ? H - B - tip.offsetHeight - 2 : T) + "px";
  };
  const nada = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); foco.setAttribute("visibility", "hidden"); };
  const mover = (e) => {
    const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) * W) / r.width;
    let n = 0; D.forEach((d, j) => { if (Math.abs(X(d.at) - x) < Math.abs(X(D[n].at) - x)) n = j; });
    ver(n);
  };
  svg.addEventListener("pointermove", mover); svg.addEventListener("pointerdown", mover);
  svg.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") nada(); });
  svg.addEventListener("blur", nada);
  svg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") ver((i < 0 ? D.length : i) - 1); else if (e.key === "ArrowRight") ver(i + 1); else if (e.key === "Escape") nada(); else return;
    e.preventDefault();
  });
}
