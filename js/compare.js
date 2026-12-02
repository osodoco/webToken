/* Modo "Comparar sesiones": carga varios .fnct (de sala o de jugador) y los compara. No necesita sala ni conexión. */
'use strict';

const cmpSets = []; // { name, kind, sum }
const cmpColor = (i) => REF_COLORS[i % REF_COLORS.length];

function startCompare() {
  $('compare').classList.remove('hidden');
  renderCompare();
}
$('cmpBack').onclick = () => { location.href = baseUrl() + (params.get('peer') ? '?peer=' + params.get('peer') : ''); };
$('cmpAdd').onclick = () => $('cmpInput').click();
$('cmpInput').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  for (const f of files) {
    try {
      const data = await Stats.readFile(f);
      const sum = Stats.summarize(data.dataset);
      if (!sum.matches) { toast(`«${data.fileName}» no tiene partidas terminadas`, true); continue; }
      let name = data.fileName, n = 2;
      while (cmpSets.some((x) => x.name === name)) name = `${data.fileName} (${n++})`;
      cmpSets.push({ name, kind: data.kind, sum });
    } catch (err) { toast(`${f.name}: ${err.message}`, true); }
  }
  renderCompare();
};

function renderCompare() {
  const chips = $('cmpChips'); chips.textContent = '';
  cmpSets.forEach((d, i) => chips.append(el('span', { class: 'chip', style: `--c:${cmpColor(i)}` },
    `${d.name}`, el('small', {}, d.kind === 'profile' ? 'jugador' : 'sala'),
    el('button', { title: 'Quitar', onclick: () => { cmpSets.splice(i, 1); resetCharts(); renderCompare(); } }, '✕'))));
  $('cmpEmpty').classList.toggle('hidden', cmpSets.length > 0);
  $('cmpBody').classList.toggle('hidden', cmpSets.length === 0);
  if (!cmpSets.length) return;

  // tabla resumen (★ = mejor valor de la columna)
  const cols = [
    ['Partidas', (s) => s.matches, (v) => v, 'max'],
    ['Cofres', (s) => s.chests, (v) => v, 'max'],
    ['Cofres/min', (s) => s.cpm, f1, 'max'],
    ['Cofres/partida', (s) => s.avgPerMatch, f1, 'max'],
    ['Duración media', (s) => s.avgDur, (v) => (v ? fmt(v) : '—'), null],
    ['Matchmaking medio', (s) => s.avgMM, (v) => (v != null ? fmt(v) : '—'), 'min'],
    ['Tiempo total', (s) => s.totalTime, (v) => fmt(v), null],
    ['Salir recomendado', (s) => (s.est.ready ? s.est.T : null), (v) => (v ? fmt(v) : 'faltan datos'), null],
    ['Rinde con cola', (s) => (s.est.ready ? s.est.longRate : null), (v) => (v ? f1(v) + '/min' : '—'), 'max'],
  ];
  const best = cols.map(([, get, , dir]) => {
    if (!dir || cmpSets.length < 2) return null;
    const vals = cmpSets.map((d) => get(d.sum)).filter((v) => v != null);
    if (vals.length < 2 || vals.every((v) => v === vals[0])) return null; // sin estrella si todos empatan
    return dir === 'max' ? Math.max(...vals) : Math.min(...vals);
  });
  const t = $('cmpTable'); t.textContent = '';
  t.append(el('table', {}, el('tr', {}, el('th', {}, 'Archivo'), cols.map((c) => el('th', {}, c[0]))),
    cmpSets.map((d, i) => el('tr', {},
      el('td', {}, el('span', { class: 'swatch', style: `background:${cmpColor(i)}` }), d.name),
      cols.map(([, get, show], j) => { const v = get(d.sum); return el('td', { class: best[j] != null && v === best[j] ? 'best' : '' }, show(v) + (best[j] != null && v === best[j] ? ' ★' : '')); })))));

  // barras
  const labels = cmpSets.map((d) => d.name);
  const colors = cmpSets.map((_, i) => cmpColor(i));
  const bar = (id, values, yTitle) => {
    const o = baseOpts('', yTitle); o.plugins.legend.display = false;
    upsert(id, { type: 'bar', data: { labels, datasets: [{ data: values, backgroundColor: colors, borderRadius: 4 }] }, options: o });
  };
  bar('cmpChests', cmpSets.map((d) => d.sum.chests), 'Cofres');
  bar('cmpCpm', cmpSets.map((d) => +d.sum.cpm.toFixed(2)), 'Cofres/min');
  bar('cmpMatches', cmpSets.map((d) => d.sum.matches), 'Partidas');
  bar('cmpTime', cmpSets.map((d) => +(d.sum.totalTime / 3600000).toFixed(2)), 'Horas');

  // curvas medias con su salida recomendada
  const ds = [];
  const top = Math.max(1, ...cmpSets.map((d) => (d.sum.est.curve.length ? d.sum.est.curve[d.sum.est.curve.length - 1].c : 0))) * 1.1;
  cmpSets.forEach((d, i) => {
    ds.push({ label: `${d.name} (${d.sum.matches} partidas)`, data: [{ x: 0, y: 0 }, ...d.sum.est.curve.map((p) => ({ x: p.t / 60000, y: +p.c.toFixed(2) }))],
      borderColor: cmpColor(i), borderWidth: 2.5, pointRadius: 0, tension: .25 });
    if (d.sum.est.ready) ds.push({ label: `Salir · ${d.name} (${fmt(d.sum.est.T)})`, data: [{ x: d.sum.est.T / 60000, y: 0 }, { x: d.sum.est.T / 60000, y: top }],
      borderColor: cmpColor(i), borderDash: [6, 4], borderWidth: 1.8, pointRadius: 0 });
  });
  const o = baseOpts('Minutos en partida', 'Cofres acumulados (media)');
  o.scales.x.type = 'linear'; o.scales.x.min = 0;
  upsert('cmpCurves', { type: 'line', data: { datasets: ds }, options: o });
}
