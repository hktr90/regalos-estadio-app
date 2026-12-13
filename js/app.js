import { buildModel } from './model.js';
import { repartir } from './reparto.js';
import { crearSupabase, crearDemo } from './backend.js';
import { dibujarEstadio, dibujarSeccion, colorDupla } from './mapa.js';

const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Math.round(n).toLocaleString('es-MX');
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
  del(k) { try { localStorage.removeItem(k); } catch { } }
};
const hhmm = d => new Date(d).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
const hace = ms => { const m = Math.floor(ms / 60000); return m < 1 ? 'hace <1 min' : m < 60 ? `hace ${m} min` : `hace ${Math.floor(m / 60)} h ${m % 60} min`; };
const cssId = s => s.replace(/[^A-Za-z0-9]/g, '_');

let M, B;
const S = {
  me: ls.get('rg_me', null), pin: ls.get('rg_pin', null), modoAdmin: false, errPin: '', db: ls.get('rg_cache', null), queue: ls.get('rg_queue', []),
  online: navigator.onLine, tab: 'mis', sec: null, preview: null, toast: '', filtro: '', cargando: true, errorCarga: '', pendRender: false, parejas: null
};

/* ---------- derivados ---------- */
function derivar() {
  const db = S.db, d = {};
  d.persona = new Map(db.personas.map(p => [p.id, p]));
  d.asig = new Map(db.asignacion.map(a => [a.fila_id, a.dupla]));
  d.av = new Map(db.avance.map(a => [a.fila_id, { hecho: a.hecho, por: a.hecho_por, en: a.hecho_en ? new Date(a.hecho_en).getTime() : 0 }]));
  S.queue.forEach(o => d.av.set(o.fila, { hecho: o.hecho, por: o.persona, en: o.ts, pend: true }));
  d.hecha = id => { const a = d.av.get(id); return !!(a && a.hecho); };
  d.miembros = new Map();
  db.personas.filter(p => p.activo && p.dupla != null).forEach(p => { if (!d.miembros.has(p.dupla)) d.miembros.set(p.dupla, []); d.miembros.get(p.dupla).push(p); });
  d.duplas = [...new Set(db.asignacion.map(a => a.dupla))].sort((a, b) => a - b);
  d.inicio = db.evento && db.evento.inicio ? new Date(db.evento.inicio).getTime() : null;
  d.min = d.inicio ? (Date.now() - d.inicio) / 60000 : null;
  d.factor = d.min == null ? 0 : Math.max(0, Math.min(1, (d.min - 20) / 220));
  const st = new Map();
  M.filas.forEach(f => {
    const du = d.asig.get(f.id); if (du == null) return;
    if (!st.has(du)) st.set(du, { dupla: du, asignado: 0, hecho: 0, filas: 0, hechas: 0, ultima: 0 });
    const s = st.get(du); s.asignado += f.regalos; s.filas++;
    if (d.hecha(f.id)) { s.hecho += f.regalos; s.hechas++; s.ultima = Math.max(s.ultima, d.av.get(f.id).en); }
  });
  d.stats = st;
  d.totalHecho = 0; d.filasHechas = 0;
  M.filas.forEach(f => { if (d.hecha(f.id)) { d.totalHecho += f.regalos; d.filasHechas++; } });
  d.yo = d.persona.get(S.me);
  return d;
}
const nombresDupla = (d, du) => { const ms = d.miembros.get(du); return ms && ms.length ? ms.map(p => p.nombre).join(' + ') : '(equipo anterior)'; };
const etiquetaDupla = (d, du) => `Dupla ${du} · ${nombresDupla(d, du)}`;
const filasDe = (d, dupla) => M.filas.filter(f => d.asig.get(f.id) === dupla);

/* ---------- red / cola ---------- */
let flushing = false, retryT, ultimoFull = 0, rtOk = false;
const guardarQueue = () => ls.set('rg_queue', S.queue);
async function refrescar() {
  try { S.db = await B.cargar(); ultimoFull = Date.now(); ls.set('rg_cache', S.db); S.online = true; S.errorCarga = ''; }
  catch (e) { S.online = false; if (!S.db) S.errorCarga = 'No se pudo conectar y no hay datos guardados en este teléfono.'; }
  S.cargando = false; render();
}
async function flush() {
  if (flushing || !S.queue.length) return;
  flushing = true;
  try {
    while (S.queue.length) {
      const o = S.queue[0];
      try { await B.marcar(o); S.online = true; }
      catch (e) {
        if (e.app) aviso('Aviso: ' + e.message);
        else { S.online = false; clearTimeout(retryT); retryT = setTimeout(flush, 8000); render(); return; }
      }
      S.queue.shift(); guardarQueue();
      // Aplicar la marca localmente: no hace falta volver a descargar nada.
      const av = S.db.avance, i = av.findIndex(x => x.fila_id === o.fila), nuevo = { fila_id: o.fila, hecho: o.hecho, hecho_por: o.persona, hecho_en: new Date(o.ts).toISOString() };
      if (i >= 0) { if (new Date(av[i].hecho_en) <= o.ts) av[i] = nuevo; } else av.push(nuevo);
      ls.set('rg_cache', S.db);
    }
  } finally { flushing = false; }
  render();
}
// Cambio recibido en tiempo real: se aplica directo al estado local (sin descargar todo otra vez).
function aplicar(ev) {
  const db = S.db; if (!db) return;
  if (ev.table === 'evento') { if (ev.row) db.evento = ev.row; }
  else {
    const k = ev.table === 'personas' ? 'id' : 'fila_id', arr = db[ev.table];
    if (ev.type === 'DELETE') { const i = arr.findIndex(x => x[k] === ev.old[k]); if (i >= 0) arr.splice(i, 1); }
    else if (ev.row) { const i = arr.findIndex(x => x[k] === ev.row[k]); if (i >= 0) arr[i] = ev.row; else arr.push(ev.row); }
  }
  ls.set('rg_cache', db); render();
}
window.addEventListener('online', () => { S.online = true; flush(); refrescar(); });
window.addEventListener('offline', () => { S.online = false; render(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { flush(); refrescar(); } });

function marcar(fila, hecho) {
  S.queue.push({ op: uuid(), fila, hecho, ts: Date.now(), persona: S.me }); guardarQueue();
  if (navigator.vibrate) navigator.vibrate(hecho ? 40 : [20, 30, 20]);
  renderYa(); flush();
}
let toastT;
function aviso(t) { S.toast = t; clearTimeout(toastT); toastT = setTimeout(() => { S.toast = ''; render(); }, 3500); render(); }

/* ---------- componentes ---------- */
const barra = (p, color) => `<div class="bar"><i style="width:${Math.min(100, p * 100).toFixed(1)}%;${color ? 'background:' + color : ''}"></i></div>`;
function estadoMeta(hecho, meta, asignado) { const dif = hecho - meta; if (dif >= 0) return 'ok'; return -dif <= asignado * 0.10 ? 'warn' : 'bad'; }
function sync() {
  const n = S.queue.length;
  if (n) return `<span class="pill warn">Pendiente de sincronizar (${n})</span>`;
  if (!S.online) return `<span class="pill bad">Sin conexión</span>`;
  return `<span class="pill ok">Sincronizado</span>`;
}

/* ---------- pantallas ---------- */
const listaNombres = (ps, f) => {
  const r = ps.filter(p => p.nombre.toLowerCase().includes(f));
  return r.length ? r.map(p => `<button class="nom" data-act="entrar" data-id="${p.id}">${esc(p.nombre)}${p.es_admin ? ' <small>admin</small>' : ''}</button>`).join('') : `<p class="mut">${S.cargando ? 'Cargando…' : 'Sin resultados. Pide al admin que te dé de alta.'}</p>`;
};
function vLogin() {
  const act = (S.db ? S.db.personas : []).filter(p => p.activo).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  if (S.modoAdmin) {
    const ads = act.filter(p => p.es_admin);
    return `<div class="login"><h1>Final Chivas</h1><p class="mut">Acceso de administrador</p>
    <input id="pin" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN de admin" value="">
    ${S.errPin ? `<p class="bad-t">${esc(S.errPin)}</p>` : ''}
    <div class="nombres">${ads.map(p => `<button class="nom" data-act="entrar-admin" data-id="${p.id}">${esc(p.nombre)} <small>admin</small></button>`).join('') || '<p class="mut">Sin admins.</p>'}</div>
    <button class="btn ghost small-b" data-act="vol-admin" style="margin-top:14px">← Volver</button></div>`;
  }
  const ps = act.filter(p => !p.es_admin);
  return `<div class="login"><h1>Final Chivas</h1><p class="mut">Toca tu nombre para entrar</p>
  <input id="buscar" type="search" placeholder="Buscar mi nombre…" autocomplete="off" value="${esc(S.filtro)}">
  <div id="lista" class="nombres">${listaNombres(ps, S.filtro.trim().toLowerCase())}</div>
  <button class="btn ghost small-b" data-act="soy-admin" style="margin-top:14px">Soy admin</button>
  ${S.errorCarga ? `<p class="bad-t">${esc(S.errorCarga)}</p>` : ''}
  ${B.modo === 'demo' ? '<p class="mut small">MODO DEMO: PIN de admin 1234. Datos solo en este navegador.</p>' : ''}</div>`;
}

function vMis(d) {
  const yo = d.yo, du = yo.dupla;
  if (du == null || !d.stats.has(du)) return `<div class="card"><h2>Sin filas asignadas</h2><p class="mut">Todavía no tienes filas. Avisa al admin.</p></div>`;
  const s = d.stats.get(du), socios = (d.miembros.get(du) || []).filter(p => p.id !== yo.id);
  const meta = s.asignado * d.factor, est = d.min == null ? '' : estadoMeta(s.hecho, meta, s.asignado);
  const filas = filasDe(d, du), sigue = filas.find(f => !d.hecha(f.id));
  let h = `<div class="card prog"><div class="row"><div><b class="big">${nf(s.hecho)}</b> <span class="mut">/ ${nf(s.asignado)} regalos</span></div><div class="mut">${s.hechas}/${s.filas} filas</div></div>
    ${barra(s.hecho / s.asignado)}
    <div class="row small"><span>${d.min == null ? 'El reloj aún no inicia' : d.min < 20 ? 'Arranque (pegado desde 0:20)' : `Meta ahora: <b class="${est}-t">${nf(meta)}</b> (${s.hecho - meta >= 0 ? '+' : ''}${nf(s.hecho - meta)})`}</span>
    <span>${socios.length ? 'Con: ' + esc(socios.map(p => p.nombre).join(', ')) : 'Solo tú'}</span></div>
    ${socios.length ? '<p class="mut small">Cada quien empieza en un extremo de la fila y se encuentran a la mitad. Cualquiera de los dos marca la fila.</p>' : ''}</div>`;
  if (sigue) h += `<button class="btn ghost full" data-act="siguiente">Ir a la siguiente: ${esc(sigue.seccion)} · fila ${esc(sigue.letra)} ↓</button>`;
  else h += `<div class="card ok-bg">¡Terminaste todas tus filas! Avisa al admin para apoyar a otra dupla.</div>`;
  let cur = null;
  filas.forEach(f => {
    if (f.seccion !== cur) { cur = f.seccion; h += `<div class="sech" data-act="sec" data-id="${cur}"><b>${cur}</b><span>${esc(M.by[cur].zone)}</span><u>Ver mapa</u></div>`; }
    const av = d.av.get(f.id);
    if (d.hecha(f.id)) h += `<div class="fila hecha"><div class="let">${esc(f.letra)}</div><div class="inf"><b>✓ Fila ${esc(f.letra)} terminada</b><small>${f.regalos} regalos${av.pend ? ' · sin sincronizar' : ''}</small></div><button class="btn small-b ghost" data-act="deshacer" data-id="${esc(f.id)}">Deshacer</button></div>`;
    else h += `<div class="fila${sigue && sigue.id === f.id ? ' next' : ''}" id="f_${cssId(f.id)}"><div class="let" style="background:${colorDupla(du)}">${esc(f.letra)}</div><div class="inf"><b>${f.regalos} regalos</b><small>${cur} · fila ${esc(f.letra)}</small></div><button class="btn big-b" data-act="hecho" data-id="${esc(f.id)}">Terminé esta fila</button></div>`;
  });
  return h;
}
const vMapaPeg = () => `<div class="card"><h2>Estadio</h2><p class="mut small">Tus secciones están resaltadas. Toca una para ver sus butacas.</p><svg id="mapa" viewBox="-215 -315 430 630"></svg></div>`;
function pintarMapaPeg(d) {
  const du = d.yo.dupla, svg = document.getElementById('mapa'); if (!svg) return;
  const mias = new Set(filasDe(d, du).map(f => f.seccion));
  dibujarEstadio(svg, M, s => { const m = mias.has(s.id); return { fill: m ? '#c8102e' : '#ececec', txt: m ? '#fff' : '#999', hl: false, tip: s.id }; }, id => { S.sec = id; renderYa(); });
}

function ritmo(d) {
  const ahora = Date.now(), vent = 15 * 60000; let g = 0;
  M.filas.forEach(f => { const a = d.av.get(f.id); if (a && a.hecho && a.en > ahora - vent) g += f.regalos; });
  const mins = d.min == null ? 15 : Math.max(1, Math.min(15, d.min));
  return g / mins;
}
function vPanel(d) {
  const tot = M.total, r = ritmo(d), falta = tot - d.totalHecho;
  const eta = falta <= 0 ? 'Listo' : r > 0 ? hhmm(Date.now() + falta / r * 60000) : '—';
  let h = `<div class="kpis"><div class="kpi"><b>${nf(d.totalHecho)}</b><span>de ${nf(tot)} regalos</span></div><div class="kpi"><b>${(d.totalHecho / tot * 100).toFixed(1)}%</b><span>avance</span></div>
  <div class="kpi"><b>${d.filasHechas}/${M.filas.length}</b><span>filas</span></div><div class="kpi"><b>${r.toFixed(1)}/min</b><span>ritmo (15 min)</span></div>
  <div class="kpi"><b>${eta}</b><span>término estimado${d.inicio ? ' · plan ' + hhmm(d.inicio + 300 * 60000) : ''}</span></div><div class="kpi"><b>${d.min == null ? '—' : Math.floor(d.min / 60) + ':' + String(Math.floor(d.min % 60)).padStart(2, '0')}</b><span>tiempo transcurrido</span></div></div>`;
  h += `<div class="card"><h2>Mapa por avance</h2><svg id="mapa" viewBox="-215 -315 430 630"></svg><p class="mut small">Más rojo = más completada. Toca una sección.</p></div>`;
  const ahora = Date.now(), filasT = [...d.stats.values()].sort((a, b) => a.dupla - b.dupla);
  h += `<div class="card"><h2>Por dupla</h2><div class="tw"><table><tr><th>Dupla</th><th>Asig.</th><th>Hecho</th><th>%</th><th>Meta</th><th>Dif.</th><th>Última</th></tr>`;
  filasT.forEach(s => {
    const meta = s.asignado * d.factor, est = d.min == null ? '' : estadoMeta(s.hecho, meta, s.asignado), pend = s.hechas < s.filas;
    const parado = d.min != null && d.min > 20 && pend && (ahora - (s.ultima || d.inicio + 20 * 60000)) > 20 * 60000;
    h += `<tr><td class="l"><span class="tag" style="background:${colorDupla(s.dupla)}">${s.dupla}</span> ${esc(nombresDupla(d, s.dupla))}</td><td>${nf(s.asignado)}</td><td>${nf(s.hecho)}</td><td>${(s.hecho / s.asignado * 100).toFixed(0)}%</td><td>${d.min == null ? '–' : nf(meta)}</td><td class="${est}-t">${d.min == null ? '–' : (s.hecho - meta >= 0 ? '+' : '') + nf(s.hecho - meta)}</td><td class="${parado ? 'bad-t' : ''}">${s.ultima ? hace(ahora - s.ultima) : '—'}${parado ? '' : ''}</td></tr>`;
  });
  return h + `</table></div></div>`;
}
function pintarMapaPanel(d) {
  const svg = document.getElementById('mapa'); if (!svg) return;
  const hecho = {}; M.filas.forEach(f => { if (d.hecha(f.id)) hecho[f.seccion] = (hecho[f.seccion] || 0) + f.regalos; });
  dibujarEstadio(svg, M, s => {
    if (!s.gifts) return { fill: '#f0f0f0', txt: '#bbb', tip: s.id + ' · sin regalos' };
    const p = (hecho[s.id] || 0) / s.gifts;
    return { fill: `hsl(350,${p ? 85 : 0}%,${96 - p * 52}%)`, txt: p > .45 ? '#fff' : '#555', tip: `${s.id}: ${(p * 100).toFixed(0)}% (${hecho[s.id] || 0}/${s.gifts})` };
  }, id => { S.sec = id; renderYa(); });
}

function vPersonas() {
  const ps = [...S.db.personas].sort((a, b) => (b.activo - a.activo) || a.nombre.localeCompare(b.nombre, 'es'));
  let h = `<div class="card"><h2>Alta de persona</h2><form id="alta" class="frm"><input name="n" placeholder="Nombre completo" required autocomplete="off"><label class="chk"><input type="checkbox" name="a"> Admin</label><button class="btn">Agregar</button></form>
  <p class="mut small">Para darle filas a quien llegue, usa la pestaña Reparto.</p></div><div class="card"><h2>${ps.filter(p => p.activo).length} personas activas</h2>`;
  ps.forEach(p => { h += `<div class="prow${p.activo ? '' : ' off'}"><div><b>${esc(p.nombre)}</b><small>${p.dupla != null && p.activo ? 'Dupla ' + p.dupla : 'sin dupla'}</small></div>
    <label class="chk"><input type="checkbox" data-act="tact" data-id="${p.id}" ${p.activo ? 'checked' : ''}> Activo</label><label class="chk"><input type="checkbox" data-act="tadm" data-id="${p.id}" ${p.es_admin ? 'checked' : ''}> Admin</label></div>`; });
  return h + '</div>';
}

// Parejas elegidas por el admin: Map personaId -> compañeroId|null (se inicia con las duplas actuales).
function initParejas() {
  const act = S.db.personas.filter(p => p.activo), ids = new Set(act.map(p => p.id));
  if (!S.parejas) S.parejas = new Map();
  for (const k of [...S.parejas.keys()]) { const v = S.parejas.get(k); if (!ids.has(k)) S.parejas.delete(k); else if (v && !ids.has(v)) S.parejas.set(k, null); }
  const por = new Map(); act.forEach(p => { if (p.dupla != null) { if (!por.has(p.dupla)) por.set(p.dupla, []); por.get(p.dupla).push(p.id); } });
  act.forEach(p => { if (!S.parejas.has(p.id)) S.parejas.set(p.id, null); });
  for (const ms of por.values()) if (ms.length === 2 && !S.parejas.get(ms[0]) && !S.parejas.get(ms[1])) { S.parejas.set(ms[0], ms[1]); S.parejas.set(ms[1], ms[0]); }
}
function setPareja(a, b) {
  const P = S.parejas;
  [a, b].forEach(x => { if (!x) return; const o = P.get(x); if (o) P.set(o, null); P.set(x, null); });
  if (b) { P.set(a, b); P.set(b, a); }
}
function autoParejas() {
  const libres = S.db.personas.filter(p => p.activo && !S.parejas.get(p.id)).map(p => p.id);
  for (let i = 0; i + 1 < libres.length; i += 2) setPareja(libres[i], libres[i + 1]);
}
function calcularReparto(d) {
  initParejas();
  const activos = S.db.personas.filter(p => p.activo).map(p => { const o = S.parejas.get(p.id); return { id: p.id, dupla: p.dupla, grupo: o ? [p.id, o].sort().join('+') : null }; });
  const pend = M.filas.filter(f => !d.hecha(f.id));
  return repartir({ pend, personas: activos, prevDuplaDeFila: d.asig, maxDupla: Math.max(0, ...S.db.asignacion.map(a => a.dupla), ...S.db.personas.map(p => p.dupla || 0)) });
}
function vReparto(d) {
  initParejas();
  const act = S.db.personas.filter(p => p.activo).sort((x, y) => x.nombre.localeCompare(y.nombre, 'es'));
  const nPar = act.filter(p => S.parejas.get(p.id)).length / 2, nSolos = act.filter(p => !S.parejas.get(p.id)).length;
  const filasPar = act.map(p => { const o = S.parejas.get(p.id); return `<div class="prow"><div><b>${esc(p.nombre)}</b></div><select data-act="pareja" data-id="${p.id}"><option value="">— solo —</option>${act.filter(q => q.id !== p.id).map(q => `<option value="${q.id}"${o === q.id ? ' selected' : ''}>${esc(q.nombre)}</option>`).join('')}</select></div>`; }).join('');
  const secOpts = M.secs.filter(s => s.gifts).map(s => `<option>${s.id}</option>`).join('');
  const duOpts = d.duplas.filter(x => d.miembros.has(x)).map(x => `<option value="${x}">${esc(etiquetaDupla(d, x))}</option>`).join('');
  let h = `<div class="card"><h2>Duplas: quién trabaja con quién</h2><p class="mut small">${act.length} personas activas · ${nPar} duplas · ${nSolos} solo${nSolos === 1 ? '' : 's'}. Elige el compañero de cada quien (se guarda en ambos).</p>
  <div class="row" style="margin-bottom:6px"><button class="btn ghost small-b" data-act="autopar">Emparejar a los que están solos</button></div>${filasPar}</div>
  <div class="card"><h2>Reparto de filas</h2><p class="mut small">Reparte las filas <b>pendientes</b> según las duplas de arriba, con los mismos regalos por persona. Las terminadas no se mueven.</p>
  <button class="btn" data-act="calc">Calcular vista previa</button></div>`;
  if (S.preview) {
    const r = S.preview, nPend = M.filas.filter(f => !d.hecha(f.id)).length;
    h += `<div class="card"><h2>Vista previa</h2><p class="mut small">${nPend} filas pendientes → ${r.unidades.length} equipos · por persona: de ${nf(Math.min(...r.unidades.map(u => u.regalos / u.miembros.length)))} a ${nf(Math.max(...r.unidades.map(u => u.regalos / u.miembros.length)))} regalos (T1 y T2 se parten según cuántas personas haya en cada tribuna)</p><div class="tw"><table><tr><th>Dupla</th><th>Quién</th><th>Trib.</th><th>Filas</th><th>Regalos</th><th>Por persona</th><th>Rango</th></tr>`;
    r.unidades.forEach(u => {
      const nm = u.miembros.map(id => (d.persona.get(id) || {}).nombre).join(' + '), rng = u.filas.length ? u.filas[0].replace('|', ' ') + ' → ' + u.filas[u.filas.length - 1].replace('|', ' ') : '—';
      h += `<tr><td><span class="tag" style="background:${colorDupla(u.dupla)}">${u.dupla}</span></td><td class="l">${esc(nm)}</td><td>${u.tribuna}</td><td>${u.filas.length}</td><td>${nf(u.regalos)}</td><td><b>${nf(u.regalos / u.miembros.length)}</b></td><td class="l small">${esc(rng)}</td></tr>`;
    });
    h += `</table></div><div class="row"><button class="btn" data-act="aplicar">Aplicar reparto</button><button class="btn ghost" data-act="cancelar">Cancelar</button></div></div>`;
  }
  h += `<div class="card"><h2>Reasignación manual</h2><p class="mut small">Mueve las filas <b>pendientes</b> de un rango de secciones a otra dupla. (Una sola fila: ábrela en el mapa.)</p>
  <div class="frm col"><label>De sección <select id="m1">${secOpts}</select></label><label>a sección <select id="m2">${secOpts}</select></label><label>→ dupla <select id="m3">${duOpts}</select></label>
  <button class="btn" data-act="mover">Mover</button></div></div>`;
  return h;
}

function vEvento(d) {
  const ini = d.inicio ? new Date(d.inicio) : null;
  const loc = ini ? new Date(ini.getTime() - ini.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  return `<div class="card"><h2>Reloj del evento</h2><p>${ini ? 'Inicio: <b>' + ini.toLocaleString('es-MX') + '</b>' : 'Aún no iniciado'}</p>
  <button class="btn" data-act="iniciar">Iniciar ahora (hora 0)</button>
  <div class="frm" style="margin-top:12px"><input type="datetime-local" id="ini" value="${loc}"><button class="btn ghost" data-act="guardarini">Fijar hora</button><button class="btn ghost" data-act="quitarini">Quitar</button></div></div>
  <div class="card"><h2>Exportar</h2><button class="btn" data-act="csv">Descargar CSV de avance</button></div>
  ${B.modo === 'demo' ? '<div class="card"><h2>Modo demo</h2><p class="mut small">Datos de ejemplo guardados solo en este navegador.</p><button class="btn ghost" data-act="reiniciar">Reiniciar demo</button></div>' : ''}`;
}
function csv(d) {
  const rows = [];
  M.filas.forEach(f => { const a = d.av.get(f.id); if (a && a.hecho) rows.push([(d.persona.get(a.por) || {}).nombre || '', f.seccion, f.letra, f.regalos, new Date(a.en).toISOString()]); });
  rows.sort((a, b) => a[4].localeCompare(b[4]));
  rows.unshift(['persona', 'seccion', 'fila', 'regalos', 'hora_marcado']);
  const txt = '﻿' + rows.map(r => r.map(c => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' })); a.download = 'avance-regalos.csv'; a.click();
}

function vSeccion(d) {
  const sec = M.by[S.sec], yo = d.yo, admin = yo.es_admin;
  const filas = M.filas.filter(f => f.seccion === sec.id);
  const mapa = dibujarSeccion(sec, r => {
    const id = sec.id + '|' + r.l, du = d.asig.get(id), hecha = d.hecha(id), mia = du != null && du === yo.dupla;
    return { bg: hecha ? '#111' : colorDupla(du), estado: hecha ? 'hecha' : (mia || admin ? 'mia' : 'otra'), label: `Fila ${r.l} · ${du != null ? etiquetaDupla(d, du) : 'sin asignar'}${hecha ? ' · TERMINADA' : ''}` };
  });
  const duOpts = d.duplas.filter(x => d.miembros.has(x));
  let lista = '';
  filas.forEach(f => {
    const du = d.asig.get(f.id), hecha = d.hecha(f.id), mia = du === yo.dupla, a = d.av.get(f.id);
    lista += `<div class="mrow"><span class="tag" style="background:${hecha ? '#111' : colorDupla(du)}">${esc(f.letra)}</span><div class="inf"><b>${f.regalos} regalos</b><small>${du != null ? esc(etiquetaDupla(d, du)) : 'sin asignar'}${hecha ? ' · ✓ ' + esc((d.persona.get(a.por) || {}).nombre || '') + ' ' + hhmm(a.en) : ''}</small></div>`;
    if (mia || admin) lista += hecha ? `<button class="btn small-b ghost" data-act="deshacer" data-id="${esc(f.id)}">Deshacer</button>` : `<button class="btn small-b" data-act="hecho" data-id="${esc(f.id)}">Terminé</button>`;
    if (admin && !hecha) lista += `<select class="mini" data-act="movef" data-id="${esc(f.id)}"><option value="">mover…</option>${duOpts.map(x => `<option value="${x}">D${x}</option>`).join('')}</select>`;
    lista += '</div>';
  });
  return `<div class="modal"><div class="msheet"><div class="mhead"><div><small class="mut">${sec.tier === 'T1' ? 'TRIBUNA INFERIOR' : 'TRIBUNA SUPERIOR'} · ${esc(sec.zone)}</small><h2>Sección ${sec.id}</h2></div><button class="btn ghost" data-act="cerrar">Cerrar</button></div>
  <div class="gridwrap" id="gw">${mapa}</div>
  <p class="mut small">Rojo = fila con regalo · negro = terminada · tenue = de otra dupla.</p>${lista || '<p class="mut">Esta sección no lleva regalos.</p>'}</div></div>`;
}

/* ---------- render ---------- */
function tabs(d) {
  const t = [['mis', '', 'Mis filas'], ['mapa', '', 'Mapa']];
  if (d.yo.es_admin) t.push(['panel', '', 'Panel'], ['personas', '', 'Gente'], ['reparto', '', 'Reparto'], ['evento', '', 'Evento']);
  return `<nav class="tabs">${t.map(x => `<button class="${S.tab === x[0] ? 'on' : ''}" data-act="tab" data-id="${x[0]}">${x[2]}</button>`).join('')}</nav>`;
}
let forzado = false;
const escribiendo = () => { const a = document.activeElement; return a && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && $app.contains(a); };
function render() {
  if (escribiendo() && !forzado) { S.pendRender = true; return; }
  S.pendRender = false;
  if (!B) return;
  if (!S.db) { $app.innerHTML = S.errorCarga ? `<div class="login"><h1>Sin conexión</h1><p>${esc(S.errorCarga)}</p><button class="btn" data-act="reintentar">Reintentar</button></div>` : '<div class="login"><h1>Cargando…</h1></div>'; return; }
  const d = derivar();
  if (d.yo && d.yo.es_admin && !S.pin) { S.me = null; ls.del('rg_me'); d.yo = null; }
  if (!d.yo) { if (S.me) { S.me = null; ls.del('rg_me'); } $app.innerHTML = vLogin(); return; }
  if (!d.yo.es_admin && !['mis', 'mapa'].includes(S.tab)) S.tab = 'mis';
  const body = { mis: vMis, mapa: vMapaPeg, panel: vPanel, personas: vPersonas, reparto: vReparto, evento: vEvento }[S.tab](d);
  const scroll = window.scrollY, gw = document.getElementById('gw'), gws = gw ? gw.scrollLeft : null, ms = document.querySelector('.msheet'), mst = ms ? ms.scrollTop : 0;
  $app.innerHTML = `<header class="top"><div><b>${esc(d.yo.nombre)}</b>${d.yo.es_admin ? ' <small class="adm">admin</small>' : ''}<div>${sync()}</div></div><button class="btn ghost small-b" data-act="salir">Cambiar</button></header>
  <main>${body}</main>${tabs(d)}${S.sec ? vSeccion(d) : ''}${S.toast ? `<div class="toast">${esc(S.toast)}</div>` : ''}`;
  if (S.tab === 'mapa') pintarMapaPeg(d);
  if (S.tab === 'panel') pintarMapaPanel(d);
  document.body.classList.toggle('noscroll', !!S.sec);
  const g2 = document.getElementById('gw');
  if (g2) { g2.scrollLeft = gws != null ? gws : (g2.scrollWidth - g2.clientWidth) / 2; const m2 = document.querySelector('.msheet'); if (m2) m2.scrollTop = mst; }
  window.scrollTo(0, scroll);
}
function renderYa() { forzado = true; try { render(); } finally { forzado = false; } }
document.addEventListener('focusout', () => setTimeout(() => { if (S.pendRender && !escribiendo()) render(); }, 80));

/* ---------- eventos ---------- */
document.addEventListener('input', e => {
  if (e.target.id !== 'buscar') return;
  S.filtro = e.target.value;
  const ps = S.db.personas.filter(p => p.activo).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  document.getElementById('lista').innerHTML = listaNombres(ps, S.filtro.trim().toLowerCase());
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'alta') return; e.preventDefault();
  const f = e.target, n = f.n.value.trim(); if (!n) return;
  try { await B.altaPersona(S.me, n, f.a.checked); f.reset(); await refrescar(); aviso('Agregado: ' + n); renderYa(); } catch (er) { aviso('Error: ' + er.message); }
});
document.addEventListener('change', async e => {
  const t = e.target, a = t.dataset.act; if (!a) return;
  try {
    if (a === 'tact' || a === 'tadm') {
      const p = S.db.personas.find(x => x.id === t.dataset.id);
      await B.actualizarPersona(S.me, p.id, { activo: a === 'tact' ? t.checked : p.activo, es_admin: a === 'tadm' ? t.checked : p.es_admin });
      t.blur(); await refrescar(); renderYa();
    } else if (a === 'pareja') {
      setPareja(t.dataset.id, t.value || null); S.preview = null; t.blur(); renderYa();
    } else if (a === 'movef' && t.value) {
      await B.mover(S.me, [t.dataset.id], +t.value); t.blur(); await refrescar(); renderYa(); aviso('Fila movida');
    }
  } catch (er) { aviso('Error: ' + er.message); }
});
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b || /SELECT|INPUT/.test(b.tagName)) return;
  const a = b.dataset.act, id = b.dataset.id, d = S.db ? derivar() : null;
  try {
    switch (a) {
      case 'entrar': S.me = id; ls.set('rg_me', id); S.tab = 'mis'; renderYa(); break;
      case 'soy-admin': S.modoAdmin = true; S.errPin = ''; renderYa(); break;
      case 'vol-admin': S.modoAdmin = false; S.errPin = ''; renderYa(); break;
      case 'entrar-admin': {
        const v = (document.getElementById('pin') || {}).value || '';
        if (!v) { S.errPin = 'Escribe el PIN'; renderYa(); break; }
        try { B.setPin(v); const ok = await B.verificar(id, v); if (!ok) throw new Error('x'); S.pin = v; ls.set('rg_pin', v); S.me = id; ls.set('rg_me', id); S.tab = 'mis'; S.modoAdmin = false; S.errPin = ''; }
        catch (er) { B.setPin(null); S.errPin = er.code || er.message === 'x' ? 'PIN incorrecto' : 'Sin conexión, intenta de nuevo'; }
        renderYa(); break;
      }
      case 'salir': S.pin = null; ls.del('rg_pin'); B.setPin(null); S.me = null; ls.del('rg_me'); S.sec = null; S.tab = 'mis'; renderYa(); break;
      case 'tab': S.tab = id; S.sec = null; renderYa(); window.scrollTo(0, 0); break;
      case 'hecho': marcar(id, true); break;
      case 'deshacer': marcar(id, false); break;
      case 'sec': S.sec = id; renderYa(); break;
      case 'cerrar': S.sec = null; renderYa(); break;
      case 'siguiente': { const f = filasDe(d, d.yo.dupla).find(x => !d.hecha(x.id)); const el = f && document.getElementById('f_' + cssId(f.id)); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); break; }
      case 'reintentar': await refrescar(); break;
      case 'autopar': initParejas(); autoParejas(); S.preview = null; renderYa(); break;
      case 'calc': S.preview = calcularReparto(d); renderYa(); break;
      case 'cancelar': S.preview = null; renderYa(); break;
      case 'aplicar': {
        const r = S.preview; if (!r) break;
        if (!confirm(`¿Aplicar el reparto? ${r.unidades.length} equipos recibirán las filas pendientes.`)) break;
        const asig = []; r.unidades.forEach(u => u.filas.forEach(f => asig.push({ fila_id: f, dupla: u.dupla })));
        await B.aplicarReparto(S.me, [...r.personaDupla].map(([pid, dupla]) => ({ id: pid, dupla })), asig);
        S.preview = null; await refrescar(); aviso('Reparto aplicado'); break;
      }
      case 'mover': {
        const s1 = document.getElementById('m1').value, s2 = document.getElementById('m2').value, du = +document.getElementById('m3').value;
        const o1 = M.filas.find(f => f.seccion === s1).orden, o2 = [...M.filas].reverse().find(f => f.seccion === s2).orden;
        const lo = Math.min(o1, o2), hi = Math.max(o1, o2);
        const fs = M.filas.filter(f => f.orden >= lo && f.orden <= hi && !d.hecha(f.id)).map(f => f.id);
        if (!du || !fs.length) { aviso('Nada que mover'); break; }
        if (!confirm(`¿Mover ${fs.length} filas pendientes a la dupla ${du}?`)) break;
        await B.mover(S.me, fs, du); await refrescar(); aviso(`${fs.length} filas movidas`); break;
      }
      case 'iniciar': await B.setInicio(S.me, new Date().toISOString()); await refrescar(); aviso('Reloj iniciado'); break;
      case 'guardarini': { const v = document.getElementById('ini').value; if (v) { await B.setInicio(S.me, new Date(v).toISOString()); await refrescar(); } break; }
      case 'quitarini': await B.setInicio(S.me, null); await refrescar(); break;
      case 'csv': csv(d); break;
      case 'reiniciar': if (confirm('¿Borrar todos los datos demo?')) { B.reiniciar(); ls.del('rg_queue'); ls.del('rg_cache'); ls.del('rg_me'); location.reload(); } break;
    }
  } catch (er) { aviso('Error: ' + er.message); }
});

/* ---------- arranque ---------- */
async function main() {
  M = buildModel(await (await fetch('datos/estadio.json')).json());
  const cfg = window.RG_CONFIG || {};
  const demo = new URLSearchParams(location.search).has('demo'); // ?demo=1 → pruebas con datos locales, sin tocar producción
  B = !demo && cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && window.supabase ? crearSupabase(cfg) : crearDemo(M);
  B.setPin(S.pin);
  if (B.modo === 'demo') { ls.del('rg_cache'); S.db = null; document.title += ' (DEMO)'; }
  render();
  await refrescar();
  // Descarga completa solo al abrir, al reconectar el canal y como respaldo cada 10 min (o 20 s si el canal está caído).
  B.suscribir(ev => (ev ? aplicar(ev) : refrescar()), st => { const ok = st === 'SUBSCRIBED'; if (ok && !rtOk && ultimoFull) refrescar(); rtOk = ok; });
  setInterval(() => { if (!rtOk || Date.now() - ultimoFull > 600000) refrescar(); }, 20000);
  flush();
  setInterval(() => { if (S.db && S.me && ['panel', 'mis'].includes(S.tab) && !S.sec) render(); }, 20000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
}
main().catch(e => { $app.innerHTML = '<div class="login"><h1>Error</h1><p>' + esc(e.message) + '</p></div>'; });
window.__rg = { S, derivar, refrescar, get M() { return M; }, get B() { return B; } };
