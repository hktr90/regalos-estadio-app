// Algoritmo de reparto: bloques continuos de filas con ~mismos regalos por persona.
// Entrada:
//   pend:      filas pendientes en orden de colocación [{id, tribuna, regalos, orden}]
//   personas:  activas [{id, dupla|null}]  (dupla = número actual, para conservar parejas)
//   prevOrden: Map filaId -> dupla actual (para ordenar unidades de forma estable)
//   duplaMiembros: Map dupla -> [personaId] (estado actual, para reutilizar números)
//   maxDupla:  número de dupla más alto usado hasta hoy
// Salida: { unidades:[{dupla, miembros, tribuna, filas, regalos}], personaDupla: Map }
export function repartir({ pend, personas, prevDuplaDeFila = new Map(), maxDupla = 0 }) {
  // 1) Formar unidades: se conserva una dupla si sus dos miembros siguen activos.
  const activos = new Map(personas.map(p => [p.id, p]));
  const porDupla = new Map();
  personas.forEach(p => { if (p.dupla != null) { if (!porDupla.has(p.dupla)) porDupla.set(p.dupla, []); porDupla.get(p.dupla).push(p.id); } });
  const unidades = [], sueltos = [];
  for (const [d, ms] of porDupla) {
    if (ms.length === 2) unidades.push({ prev: d, miembros: ms });
    else sueltos.push(...ms);
  }
  personas.forEach(p => { if (p.dupla == null) sueltos.push(p.id); });
  // Los sueltos se emparejan entre sí; si sobra uno, trabaja solo.
  for (let i = 0; i < sueltos.length; i += 2) {
    const ms = sueltos.slice(i, i + 2);
    unidades.push({ prev: ms.length === 1 ? null : null, miembros: ms });
  }
  if (!unidades.length) return { unidades: [], personaDupla: new Map() };

  // 2) Orden estable de unidades: por la primera fila pendiente que tienen hoy.
  const firstOrden = new Map();
  pend.forEach(f => { const d = prevDuplaDeFila.get(f.id); if (d != null && !firstOrden.has(d)) firstOrden.set(d, f.orden); });
  unidades.forEach((u, i) => { u.key = u.prev != null && firstOrden.has(u.prev) ? firstOrden.get(u.prev) : 1e9 + i; });
  unidades.sort((a, b) => a.key - b.key);
  unidades.forEach(u => { u.w = u.miembros.length; });

  // 3) Cuántas unidades (en peso) van a T1 y cuántas a T2, proporcional a regalos pendientes.
  const G = { T1: 0, T2: 0 };
  pend.forEach(f => { G[f.tribuna] += f.regalos; });
  const W = unidades.reduce((a, u) => a + u.w, 0);
  let best = 0, bestCost = Infinity, w1 = 0;
  for (let k = 0; k <= unidades.length; k++) {
    if (k > 0) w1 += unidades[k - 1].w;
    const w2 = W - w1;
    const c1 = G.T1 === 0 ? 0 : (w1 === 0 ? Infinity : G.T1 / w1);
    const c2 = G.T2 === 0 ? 0 : (w2 === 0 ? Infinity : G.T2 / w2);
    const cost = Math.max(c1, c2);
    if (cost < bestCost - 1e-9) { bestCost = cost; best = k; }
  }
  const grupos = { T1: unidades.slice(0, best), T2: unidades.slice(best) };

  // 4) Cortar cada tribuna en bloques continuos.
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

  // 5) Numerar: se reutiliza el número de dupla si el equipo es idéntico; si no, uno nuevo.
  const usados = new Set(); let next = maxDupla;
  const todos = grupos.T1.concat(grupos.T2);
  todos.forEach(u => {
    const igual = u.prev != null && u.miembros.length === 2 && !usados.has(u.prev);
    if (igual) { u.dupla = u.prev; usados.add(u.prev); }
  });
  todos.forEach(u => { if (u.dupla == null) u.dupla = ++next; });
  const personaDupla = new Map();
  todos.forEach(u => u.miembros.forEach(m => personaDupla.set(m, u.dupla)));
  return { unidades: todos, personaDupla };
}
