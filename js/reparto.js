// Algoritmo de reparto: bloques continuos de filas con ~mismos regalos POR PERSONA.
// Entrada:
//   pend:      filas pendientes en orden de colocación [{id, tribuna, regalos, orden}]
//   personas:  activas [{id, dupla|null, grupo?}]
//              - dupla: número actual (para conservar numeración)
//              - grupo: si se manda (en alguna persona), manda sobre todo: las personas con el mismo
//                valor de grupo forman una dupla (máx. 2); grupo null/undefined = trabaja solo.
//                Sin grupo, se conservan las duplas actuales completas y el resto se empareja solo.
//   prevDuplaDeFila: Map filaId -> dupla actual (para ordenar unidades de forma estable)
//   maxDupla:  número de dupla más alto usado hasta hoy
// Salida: { unidades:[{dupla, miembros, tribuna, filas, regalos, w}], personaDupla: Map }
export function repartir({ pend, personas, prevDuplaDeFila = new Map(), maxDupla = 0 }) {
  // 1) Formar unidades (equipos).
  const unidades = [];
  if (personas.some(p => p.grupo != null)) {
    const g = new Map();
    personas.forEach(p => { const k = p.grupo != null ? 'g' + p.grupo : 's' + p.id; if (!g.has(k)) g.set(k, []); g.get(k).push(p); });
    for (const ms of g.values()) {
      const ds = new Set(ms.map(m => m.dupla));
      unidades.push({ prev: ds.size === 1 && !ds.has(null) && !ds.has(undefined) ? ms[0].dupla : null, miembros: ms.map(m => m.id) });
    }
  } else {
    const porDupla = new Map(), sueltos = [];
    personas.forEach(p => { if (p.dupla != null) { if (!porDupla.has(p.dupla)) porDupla.set(p.dupla, []); porDupla.get(p.dupla).push(p.id); } });
    for (const [d, ms] of porDupla) { if (ms.length === 2) unidades.push({ prev: d, miembros: ms }); else sueltos.push(...ms); }
    personas.forEach(p => { if (p.dupla == null) sueltos.push(p.id); });
    for (let i = 0; i < sueltos.length; i += 2) unidades.push({ prev: null, miembros: sueltos.slice(i, i + 2) });
  }
  if (!unidades.length) return { unidades: [], personaDupla: new Map() };

  // 2) Orden estable de unidades: por la primera fila pendiente que tienen hoy.
  const firstOrden = new Map();
  pend.forEach(f => { const d = prevDuplaDeFila.get(f.id); if (d != null && !firstOrden.has(d)) firstOrden.set(d, f.orden); });
  unidades.forEach((u, i) => { u.key = u.prev != null && firstOrden.has(u.prev) ? firstOrden.get(u.prev) : 1e9 + i; u.w = u.miembros.length; });
  unidades.sort((a, b) => a.key - b.key);

  // 3) Cuántos equipos van a T1 y cuántos a T2 (por tamaño 2 y 1) para igualar la carga POR PERSONA.
  const G = { T1: 0, T2: 0 };
  pend.forEach(f => { G[f.tribuna] += f.regalos; });
  const dos = unidades.filter(u => u.w >= 2), uno = unidades.filter(u => u.w < 2);
  const W = unidades.reduce((a, u) => a + u.w, 0);
  let best = null;
  for (let a = 0; a <= dos.length; a++) for (let b = 0; b <= uno.length; b++) {
    const w1 = dos.slice(0, a).reduce((s, u) => s + u.w, 0) + b, w2 = W - w1;
    const c1 = G.T1 === 0 ? 0 : (w1 === 0 ? Infinity : G.T1 / w1);
    const c2 = G.T2 === 0 ? 0 : (w2 === 0 ? Infinity : G.T2 / w2);
    const cost = Math.max(c1, c2), spread = Math.abs(c1 - c2);
    if (!best || cost < best.cost - 1e-9 || (Math.abs(cost - best.cost) < 1e-9 && spread < best.spread)) best = { cost, spread, a, b };
  }
  const t1 = new Set([...dos.slice(0, best.a), ...uno.slice(0, best.b)]);
  const grupos = { T1: unidades.filter(u => t1.has(u)), T2: unidades.filter(u => !t1.has(u)) };

  // 4) Cortar cada tribuna en bloques continuos con regalos proporcionales al tamaño del equipo.
  for (const t of ['T1', 'T2']) {
    const us = grupos[t]; us.forEach(u => { u.tribuna = t; u.filas = []; u.regalos = 0; });
    const rows = pend.filter(f => f.tribuna === t);
    if (!us.length || !rows.length) continue;
    const Wt = us.reduce((a, u) => a + u.w, 0);
    const bound = []; let c = 0;
    us.forEach(u => { c += u.w; bound.push(G[t] * c / Wt); });
    let ui = 0, acc = 0;
    rows.forEach(f => {
      const mid = acc + f.regalos / 2;
      while (ui < us.length - 1 && mid > bound[ui]) ui++;
      us[ui].filas.push(f.id); us[ui].regalos += f.regalos; acc += f.regalos;
    });
  }

  // 5) Numerar: se reutiliza el número de dupla si existía; si no, uno nuevo.
  const usados = new Set(); let next = maxDupla;
  const todos = grupos.T1.concat(grupos.T2);
  todos.forEach(u => { if (u.prev != null && !usados.has(u.prev)) { u.dupla = u.prev; usados.add(u.prev); } });
  todos.forEach(u => { if (u.dupla == null) { do { next++; } while (usados.has(next)); u.dupla = next; usados.add(next); } });
  const personaDupla = new Map();
  todos.forEach(u => u.miembros.forEach(m => personaDupla.set(m, u.dupla)));
  return { unidades: todos, personaDupla };
}
