// Modelo del estadio: construye secciones y filas con regalo a partir de estadio.json.
// Funciona igual en el navegador y en Node (scripts/seed.mjs, pruebas).
export function buildModel(data) {
  const secs = [], by = {}, filas = [], filaBy = {};
  let orden = 0;
  for (const tier of ['T1', 'T2']) {
    for (const s of data[tier]) {
      s.tier = tier; s.gifts = 0;
      s.rows.forEach(r => { r.n = r.c.filter(c => typeof c[1] === 'number').length; });
      // Orden de trabajo: de la fila más cercana a la cancha (última) hacia arriba.
      for (let i = s.rows.length - 1; i >= 0; i--) {
        const r = s.rows[i];
        if (!r.t) continue;
        const f = { id: s.id + '|' + r.l, seccion: s.id, tribuna: tier, letra: r.l, regalos: r.n, orden: ++orden };
        filas.push(f); filaBy[f.id] = f; s.gifts += r.n;
      }
      secs.push(s); by[s.id] = s;
    }
  }
  return { secs, by, filas, filaBy, total: filas.reduce((a, f) => a + f.regalos, 0) };
}
