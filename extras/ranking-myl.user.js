// ==UserScript==
// @name         Mi ranking MyL (catálogo)
// @namespace    inventario-myl
// @version      1.1.0
// @description  Busca tu posición en el ranking de torneos.myl.cl y la muestra en tu perfil del catálogo.
// @match        https://mrgerardgdj.github.io/InventarioMYL/*
// @match        https://torneos.myl.cl/ranking/season/*
// @updateURL    https://mrgerardgdj.github.io/InventarioMYL/extras/ranking-myl.user.js
// @downloadURL  https://mrgerardgdj.github.io/InventarioMYL/extras/ranking-myl.user.js
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @grant        window.close
// @run-at       document-idle
// @noframes
// ==/UserScript==
/* Cómo funciona: el catálogo pide una búsqueda → se abre la página pública del
   ranking en otra pestaña → este script avanza con los botones de paginación de
   la propia página y lee la tabla que se ve → devuelve el resultado al catálogo
   y cierra la pestaña. No llama a la API de torneos, no usa tu sesión ni
   contraseñas, y en torneos no hace nada si el catálogo no lo pidió. */
(function () {
  "use strict";
  const VERSION = "1.1.0";
  const URL_OK = /^https:\/\/torneos\.myl\.cl\/ranking\/season\/\d+\/\d+(\/[\w-]*)?\/?$/;
  const JOB_TTL = 10 * 60 * 1000;
  const PAUSA = 700; // ms entre páginas: a ritmo de persona
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- Lado catálogo: puente entre la página y la pestaña de torneos ---------- */
  function catalogo() {
    const post = (type, data) => window.postMessage({ app: "myl-rank", from: "script", type, data }, location.origin);
    const entregar = () => {
      const r = GM_getValue("result", null);
      if (!r) return;
      GM_deleteValue("result");
      post("result", r);
    };
    window.addEventListener("message", (e) => {
      const m = e.data;
      if (e.origin !== location.origin || !m || m.app !== "myl-rank" || m.from !== "page") return;
      if (m.type === "ping") { post("pong", { version: VERSION }); entregar(); return; }
      if (m.type !== "search") return;
      const { url, name, page, id, query } = m.data || {};
      if (!URL_OK.test(url || "") || !name) { post("result", { id, error: "url" }); return; }
      GM_deleteValue("result");
      const job = { id, url, name: String(name), query: String(query || name), page: Number(page) || 0, at: Date.now() };
      GM_setValue("job", job);
      GM_setValue("ultimo", job); // para el botón manual en la página de torneos
      // En Android la pestaña va al frente: en segundo plano el sistema la congela
      GM_openInTab(url, { active: /Android/i.test(navigator.userAgent), insert: true, setParent: true });
    });
    GM_addValueChangeListener("result", (_k, _old, v) => { if (v) entregar(); });
    GM_addValueChangeListener("progress", (_k, _old, v) => { if (v) post("progress", v); });
    post("pong", { version: VERSION });
  }

  /* ---------- Lado torneos: recorrer la tabla ---------- */
  async function torneos() {
    const ruta = (u) => new URL(u).pathname.split("/").slice(0, 5).join("/"); // /ranking/season/juego/temporada
    const sirve = (j) => j && j.url && ruta(j.url) === ruta(location.href);
    let job = null;
    for (let i = 0; i < 10 && !job; i++) { // el pedido puede tardar un poco en llegar a esta pestaña
      const j = GM_getValue("job", null);
      if (sirve(j) && Date.now() - j.at < JOB_TTL) job = j; else await sleep(200);
    }
    if (job) { GM_deleteValue("job"); await correr(job, true); return; } // un pedido = una búsqueda
    const ult = GM_getValue("ultimo", null);
    if (sirve(ult)) cartel("Buscar mi posición para el catálogo", () => correr({ ...ult, id: "manual" }, false));
  }
  async function correr(job, auto) {
    cartel(`Buscando a «${job.name}»… cargando el ranking`);
    let res;
    try { res = await buscar(job); } catch (e) { res = { error: e && e.code ? e.code : "lectura" }; }
    GM_setValue("result", { id: job.id, url: job.url, query: job.query || job.name, at: Date.now(), ...res });
    const otra = () => correr({ ...job, id: "manual" }, false);
    if (res.found) cartel(`Listo: posición #${res.pos}. Vuelve al catálogo.`);
    else if (res.error) cartel(res.error === "carga" ? "El ranking no cargó en esta página. Toca para reintentar." : "No pude leer el ranking. Toca para reintentar.", otra);
    else cartel(`No encontré a «${job.name}». Revisa el nombre en el catálogo.`, otra);
    // En el teléfono, si falló, la pestaña queda abierta para que se vea el motivo
    if (auto && (res.found || !/Android/i.test(navigator.userAgent))) { await sleep(900); window.close(); }
  }
  // Aviso fijo sobre la página de torneos: dice qué está pasando (o es un botón)
  function cartel(texto, accion) {
    let b = document.getElementById("myl-rank-cartel");
    if (!b) {
      b = document.createElement("button"); b.id = "myl-rank-cartel"; b.type = "button";
      Object.assign(b.style, { position: "fixed", left: "12px", right: "12px", bottom: "16px", zIndex: "2147483647", padding: "14px 16px", borderRadius: "12px",
        border: "2px solid #b5abfc", background: "#161826", color: "#fff", font: "600 15px/1.35 system-ui, sans-serif", textAlign: "center", maxWidth: "560px", margin: "0 auto" });
      document.body.appendChild(b);
    }
    b.textContent = texto; b.style.cursor = accion ? "pointer" : "default"; b.onclick = accion || null;
  }

  const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9ñ ]/g, " ").replace(/\s+/g, " ").trim();
  // exacto = mismo nombre completo; parecido = el más corto (2+ palabras) está contenido en el otro
  function parecido(a, b) {
    const A = norm(a).split(" "), B = norm(b).split(" ");
    const [c, l] = A.length <= B.length ? [A, B] : [B, A];
    return c.length >= 2 && c.every((w) => l.includes(w));
  }
  const num = (t) => { const n = parseInt(String(t).replace(/[^\d-]/g, ""), 10); return Number.isFinite(n) ? n : null; };
  const tabla = () => [...document.querySelectorAll("table")].find((t) => /Pos\./.test(t.tHead ? t.tHead.textContent : "") && /Jugador/.test(t.tHead.textContent));
  function paginas() {
    const m = new Map(); let actual = null;
    for (const a of document.querySelectorAll('nav[aria-label="pagination"] a, nav[aria-label="pagination"] button')) {
      const t = a.textContent.trim();
      if (!/^\d+$/.test(t)) continue;
      m.set(+t, a);
      if (a.getAttribute("aria-current") === "page") actual = +t;
    }
    return { m, actual: actual || 1, total: m.size ? Math.max(...m.keys()) : 1 };
  }
  // Posición = la que muestra la tabla de escritorio (la vista de celular de
  // torneos la calcula con 20 por página en vez de 32). Los 3 primeros traen copa.
  function filas() {
    const t = tabla(); if (!t) return [];
    return [...t.tBodies[0].rows].map((tr, i) => {
      const c = [...tr.cells].map((x) => x.textContent.trim());
      const nombre = tr.cells[1] && tr.cells[1].querySelector("p");
      const ved = (c[6] || "").match(/(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)/) || [];
      return { pos: num(c[0]) || i + 1, name: nombre ? nombre.textContent.trim() : c[1], points: num(c[3]), tournaments: num(c[4]), v: num(ved[1]), e: num(ved[2]), d: num(ved[3]) };
    });
  }
  const falla = (code) => Object.assign(new Error(code), { code });
  async function espera(ok, ms, code) {
    const fin = Date.now() + ms;
    while (Date.now() < fin) { if (ok()) return; await sleep(200); }
    throw falla(code);
  }

  async function buscar(job) {
    await espera(() => filas().length > 0, 40000, "carga");
    const txt = document.body.textContent;
    const total = num((txt.match(/([\d.,]+) jugadores en el ranking/) || [])[1]);
    const tit = document.querySelector('[title^="Ranking - "]');
    const season = tit ? tit.title.replace(/^Ranking - /, "") : "";
    const N = paginas().total;
    const vistas = new Set(); const parecidos = [];
    const leer = () => {
      const p = paginas().actual;
      if (vistas.has(p)) return null;
      vistas.add(p);
      cartel(`Buscando a «${job.name}»… página ${vistas.size} de ${N}`);
      GM_setValue("progress", { id: job.id, done: vistas.size, pages: N, at: Date.now() });
      for (const f of filas()) {
        if (norm(f.name) === norm(job.name)) return { ...f, page: p };
        if (parecido(f.name, job.name)) parecidos.push({ ...f, page: p });
      }
      return null;
    };
    const listo = (f) => ({ found: true, ...f, total, season });
    let hit = leer(); if (hit) return listo(hit);
    // Orden: la página donde estaba la última vez y de ahí hacia ambos lados
    const inicio = job.page >= 1 && job.page <= N ? job.page : 1;
    const orden = [inicio];
    for (let d = 1; d < N; d++) { if (inicio - d >= 1) orden.push(inicio - d); if (inicio + d <= N) orden.push(inicio + d); }
    for (const destino of orden) {
      while (!vistas.has(destino)) {
        // salta al número visible más cercano al destino (siempre hay uno más cerca)
        const { m, actual } = paginas();
        const sig = [...m.keys()].filter((n) => n !== actual).sort((a, b) => Math.abs(a - destino) - Math.abs(b - destino))[0];
        if (!sig || Math.abs(sig - destino) >= Math.abs(actual - destino)) throw falla("paginas");
        await sleep(PAUSA);
        m.get(sig).click();
        await espera(() => filas().length > 0 && paginas().actual === sig, 25000, "carga");
        hit = leer(); if (hit) return listo(hit);
      }
    }
    if (parecidos.length === 1) return listo(parecidos[0]);
    return { found: false, total, season, candidates: [...new Set(parecidos.map((f) => f.name))].slice(0, 8) };
  }

  // Al final: las funciones de arriba son const y tienen que existir antes de arrancar
  if (location.hostname === "torneos.myl.cl") torneos(); else catalogo();
})();
