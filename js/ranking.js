/* Mi ranking — posición del jugador en torneos.myl.cl, dentro del perfil.
   El catálogo NO consulta la API de torneos (está cerrada a otros sitios). Con
   el complemento extras/ranking-myl.user.js (Tampermonkey) instalado, el propio
   navegador del usuario abre la página pública, busca su nombre y devuelve el
   dato por window.postMessage. Sin complemento se muestra el último guardado. */
import * as store from "./store.js";
import { drawRankChart } from "./ranking-chart.js";

const AUTO_MS = 6 * 3600 * 1000;      // actualización automática al abrir el perfil: máx. cada 6 h
const REINTENTO_MS = 30 * 60 * 1000;  // tras un intento fallido, espera antes de repetir solo
const TIMEOUT_MS = 4 * 60 * 1000;     // sin avances en este tiempo = se da por perdida
const RESULTADO_MS = 24 * 3600 * 1000; // un resultado más viejo que esto se ignora
const VERSION_MIN = "1.1.0";          // complemento anterior: pedir que se actualice
const URL_OK = /^https:\/\/torneos\.myl\.cl\/ranking\/season\/\d+\/\d+(\/[\w-]*)?\/?$/;
const SCRIPT_URL = "./extras/ranking-myl.user.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.trunc(Number(v)) : null);
const limpiaUrl = (u) => String(u || "").trim().split(/[?#]/)[0];

let script = null;   // versión del complemento, si respondió
let busqueda = null; // { id, done, pages, timer }
let aviso = "";
let editando = false;
let deps = { toast: () => {}, beforeSave: async () => {} };

const post = (type, data) => window.postMessage({ app: "myl-rank", from: "page", type, data }, location.origin);
const MENSAJES = {
  url: "El enlace de la temporada no es válido.",
  carga: "La página de torneos no cargó el ranking. Prueba más tarde.",
  paginas: "No pude avanzar por las páginas del ranking: puede que torneos haya cambiado su diseño.",
  lectura: "No pude leer la tabla del ranking: puede que torneos haya cambiado su diseño.",
};

function buscar() {
  const p = store.getProfile();
  if (busqueda || !script || !p.rankName || !URL_OK.test(p.rankUrl || "")) return;
  const r = p.rank || {};
  const mismo = r.query === p.rankName && r.url === p.rankUrl;
  busqueda = { id: Math.random().toString(36).slice(2), name: p.rankName, url: p.rankUrl };
  aviso = "";
  store.setSetting("rankTry", Date.now());
  armarTimeout();
  post("search", { id: busqueda.id, url: p.rankUrl, query: p.rankName, name: mismo && r.name ? r.name : p.rankName, page: mismo ? r.page : 0 });
  render();
}
function armarTimeout() {
  clearTimeout(busqueda.timer);
  busqueda.timer = setTimeout(() => { busqueda = null; aviso = "La búsqueda no terminó. Si cerraste la pestaña de torneos, vuelve a intentarlo."; render(); }, TIMEOUT_MS);
}

async function recibir(d) {
  // No exige que la búsqueda siga en memoria: en Android el navegador puede
  // recargar el catálogo mientras se usa la pestaña de torneos. Basta con que el
  // resultado sea de estos mismos datos y reciente.
  const p0 = store.getProfile();
  const propia = busqueda && d && d.id === busqueda.id;
  const calza = d && d.query === p0.rankName && d.url === p0.rankUrl && Date.now() - Number(d.at || 0) < RESULTADO_MS;
  if (!propia && !calza) return;
  const b = propia ? busqueda : { name: p0.rankName, url: p0.rankUrl };
  if (busqueda) clearTimeout(busqueda.timer);
  busqueda = null; aviso = "";
  if (d.error) aviso = MENSAJES[d.error] || MENSAJES.lectura;
  else if (!d.found) {
    const c = Array.isArray(d.candidates) ? d.candidates.slice(0, 8).map(String) : [];
    aviso = c.length
      ? `Hay varios nombres parecidos: ${c.join(", ")}. Escribe el tuyo exactamente como aparece en torneos.`
      : `No encontré a «${b.name}» en esta temporada. Revisa el nombre y el enlace.`;
  } else if (int(d.pos) === null) aviso = MENSAJES.lectura;
  else {
    await deps.beforeSave(); // baja primero lo último de la nube: la subida es del catálogo completo
    const rank = { pos: int(d.pos), points: int(d.points), tournaments: int(d.tournaments), v: int(d.v), e: int(d.e), d: int(d.d),
      total: int(d.total), season: String(d.season || "").slice(0, 120), name: String(d.name || "").slice(0, 120), page: int(d.page) || 1,
      query: b.name, url: b.url, at: Date.now() };
    const hist = Array.isArray(store.getProfile().rankHist) ? store.getProfile().rankHist.slice() : [];
    const ult = hist[hist.length - 1];
    if (!ult || ult.pos !== rank.pos || ult.url !== rank.url) hist.push( // solo subidas y bajadas
      { at: rank.at, pos: rank.pos, points: rank.points, url: rank.url });
    const p1 = store.getProfile(), key = clave(rank.url);
    store.setProfile({ rank, rankHist: hist.slice(-200), rankLog: anotar(registro(p1), rank),
      rankSeasons: { ...(p1.rankSeasons || {}), [key]: rank.season } });
    deps.toast(`Ranking: estás en la posición ${rank.pos}`);
  }
  render();
}

// Registro para el gráfico: la última consulta de cada día. Se guarda compacto:
// [fecha en segundos, posición, puntos, total, "juego/temporada"].
const MAX_DIAS = 1000;
const clave = (url) => (String(url || "").match(/season\/(\d+\/\d+)/) || [])[1] || "";
const dia = (ms) => new Date(ms).toLocaleDateString("sv"); // AAAA-MM-DD local
function anotar(log, r) {
  const x = [Math.round(r.at / 1000), r.pos, r.points, r.total, clave(r.url)];
  const u = log[log.length - 1];
  if (u && u[4] === x[4] && dia(u[0] * 1000) === dia(r.at)) return [...log.slice(0, -1), x];
  return [...log, x].slice(-MAX_DIAS);
}
function registro(p) {
  if (Array.isArray(p.rankLog) && p.rankLog.length) return p.rankLog;
  // Datos anteriores a este registro: se parte de los cambios ya guardados
  let log = [];
  for (const h of Array.isArray(p.rankHist) ? p.rankHist : []) log = anotar(log, { total: null, ...h });
  return p.rank ? anotar(log, p.rank) : log;
}

const fecha = (t) => new Date(t).toLocaleString("es-CL", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
// Cambios de posición de una temporada, del más antiguo al más nuevo; cada uno
// con `d` = puestos ganados (+) o perdidos (−) respecto del anterior.
function cambios(hist, url) {
  const out = [];
  for (const x of hist.filter((h) => h.url === url)) {
    const prev = out[out.length - 1];
    if (prev && prev.pos === x.pos) continue;
    out.push({ ...x, d: prev ? prev.pos - x.pos : 0 });
  }
  return out;
}
const flecha = (d, largo) => d ? `<span class="rank-delta ${d > 0 ? "up" : "down"}">${d > 0 ? "▲" : "▼"}${largo ? (d > 0 ? " subiste" : " bajaste") : ""} ${esc(Math.abs(d))}</span>` : "";

export function render() {
  const box = $("#rank-box");
  if (!box) return;
  const p = store.getProfile(), r = p.rank, hist = Array.isArray(p.rankHist) ? p.rankHist : [];
  const conf = p.rankName && URL_OK.test(p.rankUrl || "");
  if (!conf || editando) {
    box.innerHTML = `
      <label class="field"><span>Tu nombre, como aparece en torneos</span><input id="rank-name" type="text" autocomplete="off" value="${esc(p.rankName)}" placeholder="Nombre y apellidos" /></label>
      <label class="field"><span>Enlace de la temporada</span><input id="rank-url" type="url" autocomplete="off" value="${esc(p.rankUrl)}" placeholder="https://torneos.myl.cl/ranking/season/…" /></label>
      <p class="muted">Abre tu temporada en <a href="https://torneos.myl.cl/ranking" target="_blank" rel="noopener">torneos.myl.cl</a> y copia la dirección. Cuando empiece otra temporada, cámbiala aquí.</p>
      <p id="rank-error" class="profile-error hidden"></p>
      <div class="sync-row"><button class="btn primary" id="rank-save">Guardar</button>${conf ? `<button class="btn" id="rank-cancel">Cancelar</button>` : ""}</div>`;
    $("#rank-save").onclick = () => {
      const name = $("#rank-name").value.replace(/\s+/g, " ").trim(), url = limpiaUrl($("#rank-url").value);
      const err = name.split(" ").length < 2 ? "Escribe al menos nombre y apellido." : !URL_OK.test(url) ? "El enlace debe ser el de una temporada: https://torneos.myl.cl/ranking/season/…" : "";
      if (err) { $("#rank-error").textContent = err; $("#rank-error").classList.remove("hidden"); return; }
      editando = false; aviso = "";
      store.setProfile({ rankName: name, rankUrl: url });
      render(); buscar();
    };
    if ($("#rank-cancel")) $("#rank-cancel").onclick = () => { editando = false; render(); };
    return;
  }
  const vale = r && r.url === p.rankUrl && r.query === p.rankName;
  const todos = cambios(hist, p.rankUrl), ult = todos[todos.length - 1];
  box.innerHTML = `
    ${vale ? `<div class="rank-card">
        <div class="rank-pos"><strong>#${esc(r.pos)}</strong>${r.total ? `<span class="muted">de ${esc(r.total)}</span>` : ""}${ult && ult.d ? flecha(ult.d, true) + `<span class="muted rank-when">el ${fecha(ult.at)}</span>` : ""}</div>
        <div class="rank-stats">${[["Puntos", r.points], ["Torneos", r.tournaments], ["V/E/D", r.v === null ? null : `${r.v}/${r.e}/${r.d}`]].filter((x) => x[1] !== null && x[1] !== undefined).map(([k, v]) => `<span><b>${esc(v)}</b> ${k}</span>`).join("")}</div>
        <div class="muted">${esc(r.name)}${r.season ? " · " + esc(r.season) : ""}<br>Última consulta: ${fecha(r.at)}</div>
      </div>` : `<p class="muted">Aún no hay una posición guardada para <b>${esc(p.rankName)}</b>.</p>`}
    ${busqueda ? `<p class="rank-busy"><i class="ph ph-circle-notch"></i> Buscando en torneos…${busqueda.pages ? ` página ${busqueda.done} de ${busqueda.pages}` : ""}</p>` : ""}
    ${aviso ? `<p class="profile-error">${esc(aviso)}</p>` : ""}
    <div id="rank-chart" class="rank-chart"></div>
    ${todos.length > 1 ? `<details class="rank-hist"><summary>Subidas y bajadas (${todos.length - 1})</summary>${todos.slice(-20).reverse().map((h) => `<div><span class="muted">${fecha(h.at)}</span> <b>#${esc(h.pos)}</b> ${h.d ? flecha(h.d) : `<span class="muted">primer registro</span>`}</div>`).join("")}</details>` : ""}
    ${script ? (script < VERSION_MIN ? `<p class="profile-error">Tienes una versión antigua del complemento (${esc(script)}). <a href="${SCRIPT_URL}" target="_blank" rel="noopener">Toca aquí para actualizarlo</a> y recarga esta página.</p>` : `<p class="muted rank-ok"><i class="ph ph-check-circle"></i> Complemento activo (${esc(script)})</p>`)
      : `<details class="rank-hist"${vale ? "" : " open"}><summary>${vale ? "Este navegador muestra lo guardado. ¿Buscar también desde aquí?" : "Complemento no detectado en este navegador"}</summary><p class="muted">Para que se busque sola instala <a href="https://www.tampermonkey.net/" target="_blank" rel="noopener">Tampermonkey</a> y luego <a href="${SCRIPT_URL}" target="_blank" rel="noopener">el complemento</a>, y recarga esta página. Si ya lo instalaste, revisa que Tampermonkey y el script «Mi ranking MyL» estén activados. En el teléfono solo funciona con Firefox.</p></details>`}
    <div class="sync-row">
      ${script ? `<button class="btn primary" id="rank-go" ${busqueda ? "disabled" : ""}><i class="ph ph-arrows-clockwise"></i> Actualizar ahora</button>` : ""}
      <a class="btn" href="${esc(p.rankUrl)}" target="_blank" rel="noopener">Ver ranking</a>
      <button class="btn" id="rank-edit">Cambiar datos</button>
    </div>`;
  const datos = registro(p).map(([at, pos, points, total, key]) => ({ at: at * 1000, pos, points, total, key }));
  if (datos.length) drawRankChart($("#rank-chart"), datos, p.rankSeasons);
  if ($("#rank-go")) $("#rank-go").onclick = buscar;
  $("#rank-edit").onclick = () => { editando = true; render(); };
}

// Refresco por cambios de datos: no toca el formulario mientras se escribe en él.
export function refresh() { if (!$("#rank-save")) render(); }

// Al abrir el perfil: muestra lo guardado y, si corresponde, busca solo.
export function open() {
  editando = false;
  render();
  post("ping");
  setTimeout(() => {
    if (!script || $("#profile-modal").classList.contains("hidden")) return;
    const p = store.getProfile(), r = p.rank;
    const fresco = r && r.url === p.rankUrl && r.query === p.rankName && Date.now() - r.at < AUTO_MS;
    if (!fresco && Date.now() - (store.getSetting("rankTry") || 0) > REINTENTO_MS) buscar();
  }, 700);
}

export function init(options) {
  deps = { ...deps, ...options };
  let rt; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { if (!$("#profile-modal").classList.contains("hidden")) refresh(); }, 200); });
  // Al volver a esta pestaña, pide el resultado que haya quedado esperando
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") post("ping"); });
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (e.origin !== location.origin || !m || m.app !== "myl-rank" || m.from !== "script") return;
    if (m.type === "pong") { const nuevo = !script; script = String(m.data?.version || "1"); if (nuevo) { post("ping"); refresh(); } }
    else if (m.type === "progress" && busqueda && m.data?.id === busqueda.id) { busqueda.done = int(m.data.done); busqueda.pages = int(m.data.pages); armarTimeout(); refresh(); }
    else if (m.type === "result") recibir(m.data);
  });
}
