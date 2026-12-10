// Dibujo del plano del estadio (SVG) y del mapa de butacas de una sección.
export const COLORES = ['#f87171', '#fbbf24', '#a3e635', '#34d399', '#38bdf8', '#c084fc', '#fb923c', '#facc15', '#4ade80', '#22d3ee', '#f472b6', '#818cf8', '#2dd4bf', '#e879f9', '#fca5a5'];
export const colorDupla = d => d == null ? '#3a4459' : COLORES[(d - 1) % COLORES.length];

const A = 78, B = 128, NEXP = 3.2;
const pt = (th, k) => { const c = Math.cos(th), s = Math.sin(th); return [k * A * Math.sign(c) * Math.pow(Math.abs(c), 2 / NEXP), k * B * Math.sign(s) * Math.pow(Math.abs(s), 2 / NEXP)]; };
const SAMP = 3600, TH = [], SL = [0];
for (let i = 0; i <= SAMP; i++) TH.push(i / SAMP * 2 * Math.PI);
for (let i = 1; i <= SAMP; i++) { const a = pt(TH[i - 1], 1), b = pt(TH[i], 1); SL.push(SL[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
const deg = d => ((d % 360) + 360) % 360 * Math.PI / 180;
function arcAt(th) { th = ((th % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); const i = th / (2 * Math.PI) * SAMP, f = Math.floor(i); return SL[f] + (SL[Math.min(f + 1, SAMP)] - SL[f]) * (i - f); }
function thAt(s) { const L = SL[SAMP]; s = ((s % L) + L) % L; let lo = 0, hi = SAMP; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (SL[m] <= s) lo = m; else hi = m; } return TH[lo] + (TH[hi] - TH[lo]) * ((s - SL[lo]) / ((SL[hi] - SL[lo]) || 1)); }
const ZONES = { W: [135, 225], N: [225, 315], E: [315, 405], S: [45, 135] };
const LAYOUT = {
  T1: { r: [1.07, 1.52], W: [35, 36, 37, 38, 1, 2, 3, 4, 5], N: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15], E: [16, 17, 18, 19, 20, 21, 22, 23, 24], S: [25, 26, 27, 28, 29, 30, 31, 32, 33, 34] },
  T2: { r: [1.6, 2.02], W: [44, 45, 46, 47, 48, 1, 2, 3, 4, 5, 6, 7], N: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19], E: [20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31], S: [32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43] }
};
const wedge = (t0, t1, k0, k1) => { const n = 14, o = [], inn = []; for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n; o.push(pt(t, k1)); inn.push(pt(t, k0)); } return 'M' + o.concat(inn.reverse()).map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join('L') + 'Z'; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// info(sec) -> { fill, tip, hl, dim }
export function dibujarEstadio(svg, model, info, onClick) {
  let h = `<rect x="-58" y="-104" width="116" height="208" rx="4" fill="#1d5c3a"/>
  <g fill="none" stroke="#7fc79a" stroke-opacity=".5"><rect x="-58" y="-104" width="116" height="208" rx="4"/><line x1="-58" y1="0" x2="58" y2="0"/><circle r="16"/><rect x="-30" y="-104" width="60" height="28"/><rect x="-30" y="76" width="60" height="28"/></g>
  <g style="font-size:10px;letter-spacing:3px;fill:#8a98b5;text-anchor:middle"><text x="0" y="-296">NORTE</text><text x="0" y="300">SUR</text><text x="-207" y="0" transform="rotate(-90 -207 0)">PONIENTE</text><text x="207" y="0" transform="rotate(90 207 0)">ORIENTE</text></g>`;
  for (const tier of ['T1', 'T2']) {
    const L = LAYOUT[tier], [k0, k1] = L.r;
    for (const z of ['W', 'N', 'E', 'S']) {
      const [a0, a1] = ZONES[z], s0 = arcAt(deg(a0)); let s1 = arcAt(deg(a1)); if (s1 <= s0) s1 += SL[SAMP];
      const list = L[z], n = list.length, gap = (s1 - s0) / n * 0.06;
      list.forEach((num, i) => {
        const id = tier + '-' + String(num).padStart(2, '0'), S = model.by[id]; if (!S) return;
        const t0 = thAt(s0 + (s1 - s0) * i / n + gap); let t1 = thAt(s0 + (s1 - s0) * (i + 1) / n - gap); if (t1 < t0) t1 += 2 * Math.PI;
        const mid = pt((t0 + t1) / 2, (k0 + k1) / 2), inf = info(S);
        h += `<path class="sec${inf.hl ? ' hl' : ''}${inf.dim ? ' dim' : ''}" data-id="${id}" fill="${inf.fill}" d="${wedge(t0, t1, k0, k1)}"><title>${esc(inf.tip || id)}</title></path>`;
        h += `<text class="${inf.dim ? 'dim' : ''}" x="${mid[0].toFixed(1)}" y="${mid[1].toFixed(1)}">${num}</text>`;
      });
    }
  }
  svg.innerHTML = h;
  svg.onclick = e => { const p = e.target.closest('.sec'); if (p && onClick) onClick(p.dataset.id); };
}

// rowInfo(row) -> { bg, estado: 'mia'|'hecha'|'otra'|null, label }
export function dibujarSeccion(S, rowInfo) {
  let minC = 1e9, maxC = 0; S.rows.forEach(r => r.c.forEach(c => { minC = Math.min(minC, c[0]); maxC = Math.max(maxC, c[0]); }));
  const cols = maxC - minC + 1;
  let h = `<div class="vest">PARTE ALTA</div><div class="seats" style="grid-template-columns:26px repeat(${cols},22px) 26px">`;
  S.rows.forEach((r, ri) => {
    const row = ri + 1, inf = r.t ? rowInfo(r) : null, bg = inf ? inf.bg : '';
    const cls = inf ? ' ' + (inf.estado || '') : '';
    const lab = gc => r.t ? `<div class="rl g${cls}" style="grid-row:${row};grid-column:${gc};background:${bg}" title="${esc(inf.label || '')}">${r.l}</div>` : `<div class="rl" style="grid-row:${row};grid-column:${gc}">${r.l}</div>`;
    h += lab(1);
    r.c.forEach((c, ci) => {
      const gc = c[0] - minC + 2, v = c[1];
      if (typeof v === 'number') h += `<div class="s${r.t ? ' on' + cls : ''}" style="grid-row:${row};grid-column:${gc}${r.t ? ';background:' + bg : ''}">${v}</div>`;
      else if (v === 'E') h += `<div class="st" style="grid-row:${row};grid-column:${gc}" title="Escalera"></div>`;
      else { const nx = r.c[ci + 1], span = Math.max(1, Math.min(8, (nx ? nx[0] : maxC + 1) - c[0])); h += `<div class="nt" style="grid-row:${row};grid-column:${gc}/span ${span}" title="${esc(v)}">${esc(v)}</div>`; }
    });
    h += lab(cols + 2);
  });
  return h + '</div><div class="field">CANCHA</div>';
}
