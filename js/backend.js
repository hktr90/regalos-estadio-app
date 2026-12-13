// Dos backends con la misma interfaz: Supabase y demo local (localStorage).
import { repartir } from './reparto.js';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
export class AppError extends Error { constructor(m) { super(m); this.app = true; } }

/* ---------------- Supabase ---------------- */
export function crearSupabase(cfg) {
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { realtime: { params: { eventsPerSecond: 10 } } });
  const chk = ({ data, error }) => {
    if (error) { if (error.code) throw new AppError(error.message); throw new Error('red: ' + error.message); }
    return data;
  };
  let pin = null;
  const rpc = (fn, args) => sb.rpc(fn, args).then(chk);
  const sel = t => sb.from(t).select('*').range(0, 4999).then(chk);
  return {
    modo: 'supabase',
    setPin: p => { pin = p; },
    verificar: (id, p) => rpc('admin_verificar', { p_admin: id, p_pin: p }),
    async cargar() {
      const [personas, asignacion, avance, ev] = await Promise.all([sel('personas'), sel('asignacion'), sel('avance'), sel('evento')]);
      return { personas, asignacion, avance, evento: ev[0] || { inicio: null } };
    },
    marcar: o => rpc('marcar', { p_persona: o.persona, p_fila: o.fila, p_hecho: o.hecho, p_op: o.op, p_ts: new Date(o.ts).toISOString(), p_pin: pin }),
    altaPersona: (a, nombre, esAdmin) => rpc('admin_alta_persona', { p_admin: a, p_pin: pin, p_nombre: nombre, p_es_admin: esAdmin }),
    actualizarPersona: (a, id, p) => rpc('admin_actualizar_persona', { p_admin: a, p_pin: pin, p_id: id, p_activo: p.activo, p_es_admin: p.es_admin }),
    setInicio: (a, iso) => rpc('admin_iniciar_evento', { p_admin: a, p_pin: pin, p_inicio: iso }),
    aplicarReparto: (a, personas, asig) => rpc('admin_aplicar_reparto', { p_admin: a, p_pin: pin, p_personas: personas, p_asig: asig }),
    mover: (a, filas, dupla) => rpc('admin_mover', { p_admin: a, p_pin: pin, p_filas: filas, p_dupla: dupla }),
    // cb(ev) recibe cada cambio ya aplicable: {table, type, row, old}. estado(st) avisa si el canal está vivo.
    suscribir(cb, estado) {
      const ch = sb.channel('rg');
      ['avance', 'asignacion', 'personas', 'evento'].forEach(tb => ch.on('postgres_changes', { event: '*', schema: 'public', table: tb }, p => cb({ table: tb, type: p.eventType, row: p.new, old: p.old })));
      ch.subscribe(st => estado && estado(st));
    }
  };
}

/* ---------------- Demo local ---------------- */
export function crearDemo(model) {
  const KEY = 'rg_demo_db';
  const leer = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
  const guardar = db => { localStorage.setItem(KEY, JSON.stringify(db)); bc && bc.postMessage('x'); };
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('rg_demo') : null;
  const asigDe = (db, personas) => {
    const act = personas.filter(p => p.activo);
    const prev = new Map(db.asignacion.map(a => [a.fila_id, a.dupla]));
    const hechas = new Set(db.avance.filter(a => a.hecho).map(a => a.fila_id));
    return repartir({ pend: model.filas.filter(f => !hechas.has(f.id)), personas: act, prevDuplaDeFila: prev, maxDupla: Math.max(0, ...db.asignacion.map(a => a.dupla)) });
  };
  function init() {
    let db = leer();
    if (db) return db;
    const nombres = ['Héctor Muñoz', 'Ana', 'Beto', 'Carla', 'Diego', 'Elena', 'Fer', 'Gina', 'Hugo', 'Iris', 'Javi', 'Karen', 'Luis', 'Mara', 'Nico', 'Omar', 'Paty', 'Quique', 'Rosa', 'Sergio', 'Tania', 'Ulises', 'Vero'];
    db = { personas: nombres.map((n, i) => ({ id: uuid(), nombre: n, es_admin: i === 0, activo: true, dupla: null })), asignacion: [], avance: [], evento: { inicio: null }, ops: [] };
    const r = asigDe(db, db.personas);
    db.personas.forEach(p => { p.dupla = r.personaDupla.get(p.id) ?? null; });
    r.unidades.forEach(u => u.filas.forEach(f => db.asignacion.push({ fila_id: f, dupla: u.dupla })));
    guardar(db); return db;
  }
  const PIN_DEMO = '1234'; let pinD = null;
  const demoAdmin = id => { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); return !!(d && d.personas.some(p => p.id === id && p.es_admin)); };
  const admin = (db, id) => { if (!db.personas.some(p => p.id === id && p.es_admin && p.activo)) throw new AppError('Solo admin'); };
  const tx = fn => { const db = init(); const r = fn(db); guardar(db); return Promise.resolve(r); };
  return {
    modo: 'demo',
    cargar: () => Promise.resolve(structuredClone(init())),
    setPin: p => { pinD = p; },
    verificar: async (id, p) => p === PIN_DEMO && demoAdmin(id),
    marcar: o => tx(db => {
      const per = db.personas.find(p => p.id === o.persona && p.activo); if (!per) throw new AppError('Persona no válida');
      const asg = db.asignacion.find(a => a.fila_id === o.fila); if (!asg) throw new AppError('Fila sin asignar');
      if (!per.es_admin && per.dupla !== asg.dupla) throw new AppError('Esa fila no es de tu dupla');
      if (db.ops.includes(o.op)) return; db.ops.push(o.op);
      const ex = db.avance.find(a => a.fila_id === o.fila);
      if (ex && new Date(ex.hecho_en) > new Date(o.ts)) return;
      const nuevo = { fila_id: o.fila, hecho: o.hecho, hecho_por: o.persona, hecho_en: new Date(Math.min(o.ts, Date.now())).toISOString() };
      if (ex) Object.assign(ex, nuevo); else db.avance.push(nuevo);
    }),
    altaPersona: (a, nombre, esAdmin) => tx(db => { admin(db, a); let p = db.personas.find(x => x.nombre === nombre.trim()); if (p) p.activo = true; else db.personas.push({ id: uuid(), nombre: nombre.trim(), es_admin: esAdmin, activo: true, dupla: null }); }),
    actualizarPersona: (a, id, d) => tx(db => { admin(db, a); Object.assign(db.personas.find(p => p.id === id), d); }),
    setInicio: (a, iso) => tx(db => { admin(db, a); db.evento.inicio = iso; }),
    aplicarReparto: (a, personas, asig) => tx(db => {
      admin(db, a);
      db.personas.forEach(p => { if (!p.activo) p.dupla = null; });
      personas.forEach(x => { db.personas.find(p => p.id === x.id).dupla = x.dupla; });
      const hechas = new Set(db.avance.filter(v => v.hecho).map(v => v.fila_id));
      asig.forEach(x => { if (hechas.has(x.fila_id)) return; const e = db.asignacion.find(y => y.fila_id === x.fila_id); if (e) e.dupla = x.dupla; else db.asignacion.push({ fila_id: x.fila_id, dupla: x.dupla }); });
    }),
    mover: (a, filas, dupla) => tx(db => { admin(db, a); filas.forEach(f => { const e = db.asignacion.find(y => y.fila_id === f); if (e) e.dupla = dupla; else db.asignacion.push({ fila_id: f, dupla }); }); }),
    suscribir(cb, estado) { estado && estado('SUBSCRIBED'); if (bc) bc.onmessage = () => cb(); window.addEventListener('storage', e => { if (e.key === KEY) cb(); }); },
    reiniciar() { localStorage.removeItem(KEY); }
  };
}
