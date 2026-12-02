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
  renderToken();
}

// ---------- tiempo hasta el token ----------
const TOK_Q = [0.01, 0.10, 0.50, 0.90];
const tokCfg = Object.assign({ N: Stats.TOKEN_ODDS, dur: 2, boostH: 0, boostN: 68750, basis: 'queue' }, store.get('fc_token', {}));
function fmtLong(min) {
  if (!Number.isFinite(min)) return '—';
  if (min < 1) return '<1 min';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  if (h >= 48) { const d = Math.floor(h / 24); return `${d} d ${h % 24} h`; }
  return h ? `${h} h ${m} min` : `${m} min`;
}
const fmtN = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const fmtPct = (p) => (p < 0.001 ? '<0,1 %' : p > 0.999 ? '>99,9 %' : (p * 100).toFixed(p < 0.1 ? 1 : 0).replace('.', ',') + ' %');

function readTokInputs() {
  const num = (id, d, min) => { const v = parseFloat($(id).value); return Number.isFinite(v) && v >= min ? v : d; };
  tokCfg.N = Math.max(2, num('tokOdds', Stats.TOKEN_ODDS, 2));
  tokCfg.dur = num('tokDur', 0, 0);
  tokCfg.boostN = Math.max(2, num('tokBoostN', 68750, 2));
  tokCfg.boostH = Math.min(num('tokBoostH', 0, 0), tokCfg.dur);
  tokCfg.basis = $('tokBasis').value;
  store.set('fc_token', tokCfg);
}
function syncTokInputs() {
  $('tokOdds').value = tokCfg.N; $('tokDur').value = tokCfg.dur; $('tokBoostH').value = tokCfg.boostH;
  $('tokBoostN').value = tokCfg.boostN; $('tokBasis').value = tokCfg.basis;
  $('tokPreset').value = ['137500', '68750'].includes(String(tokCfg.N)) ? String(tokCfg.N) : 'custom';
}
['tokOdds', 'tokDur', 'tokBoostH', 'tokBoostN'].forEach((id) => { $(id).oninput = () => { readTokInputs(); if (id === 'tokOdds') syncTokInputs.preset(); renderToken(); }; });
syncTokInputs.preset = () => { $('tokPreset').value = ['137500', '68750'].includes(String(tokCfg.N)) ? String(tokCfg.N) : 'custom'; };
$('tokBasis').onchange = () => { readTokInputs(); renderToken(); };
$('tokPreset').onchange = () => {
  if ($('tokPreset').value !== 'custom') { $('tokOdds').value = $('tokPreset').value; readTokInputs(); renderToken(); }
  else $('tokOdds').focus();
};
syncTokInputs();

function renderToken() {
  if (!cmpSets.length) return;
  const N = tokCfg.N, durMin = tokCfg.dur * 60, boostMin = tokCfg.boostH * 60, normMin = durMin - boostMin;
  const rates = cmpSets.map((d) => Stats.effectiveRate(d.sum, tokCfg.basis === 'queue'));
  const need = TOK_Q.map((q) => Stats.chestsForProb(q, N));
  const mins = need.map((n) => rates.map((r) => (r > 0 ? n / r : Infinity)));

  const t = $('tokTable'); t.textContent = '';
  const best = (vals) => { const v = vals.filter(Number.isFinite); return v.length > 1 && !v.every((x) => x === v[0]) ? Math.min(...v) : null; };
  const rows = TOK_Q.map((q, i) => {
    const b = best(mins[i]);
    return el('tr', {}, el('td', {}, `${Math.round(q * 100)} %`), el('td', {}, fmtN(need[i])),
      mins[i].map((m) => el('td', { class: b != null && m === b ? 'best' : '' }, fmtLong(m) + (b != null && m === b ? ' ★' : ''))));
  });
  if (durMin > 0) {
    const probs = rates.map((r) => Stats.probInSession(r, normMin, N, boostMin, tokCfg.boostN));
    const bp = (() => { const v = probs; return v.length > 1 && !v.every((x) => x === v[0]) ? Math.max(...v) : null; })();
    rows.push(el('tr', { class: 'sep' }, el('td', {}, `En ${tokCfg.dur} h de sesión`), el('td', {}, '—'),
      probs.map((p) => el('td', { class: bp != null && p === bp ? 'best' : '' }, fmtPct(p) + (bp != null && p === bp ? ' ★' : '')))));
    rows.push(el('tr', {}, el('td', {}, 'Cofres en esa sesión'), el('td', {}, '—'), rates.map((r) => el('td', {}, fmtN(r * durMin)))));
  }
  rows.push(el('tr', { class: 'sep' }, el('td', {}, 'Ritmo usado'), el('td', {}, '—'), rates.map((r) => el('td', {}, r ? f1(r) + ' cofres/min' : 'sin datos'))));
  t.append(el('table', {}, el('tr', {}, el('th', {}, 'Probabilidad de tenerlo'), el('th', {}, 'Cofres abiertos'),
    cmpSets.map((d, i) => el('th', {}, el('span', { class: 'swatch', style: `background:${cmpColor(i)}` }), d.name))), rows));

  // curva: probabilidad acumulada frente a horas
  const hMax = Math.max(...mins[3].filter(Number.isFinite), 1) / 60 * 1.05;
  const U = hMax > 72 ? 24 : 1, uName = U === 24 ? 'Días' : 'Horas'; // eje en días si es muy largo
  const ds = [];
  cmpSets.forEach((d, i) => {
    if (!rates[i]) return;
    const pts = [];
    for (let k = 0; k <= 80; k++) { const h = hMax * k / 80; pts.push({ x: +(h / U).toFixed(3), y: +(Stats.probAfter(rates[i] * h * 60, N) * 100).toFixed(2) }); }
    ds.push({ label: d.name, data: pts, borderColor: cmpColor(i), borderWidth: 2.5, pointRadius: 0, tension: .2 });
    ds.push({ label: '· marcas ' + d.name, data: TOK_Q.map((q, j) => ({ x: +(mins[j][i] / 60 / U).toFixed(3), y: q * 100 })), borderColor: cmpColor(i),
      backgroundColor: cmpColor(i), showLine: false, pointRadius: 5, pointStyle: 'rectRot' });
  });
  if (tokCfg.dur > 0 && tokCfg.dur <= hMax) ds.push({ label: `· sesión ${tokCfg.dur} h`, data: [{ x: tokCfg.dur / U, y: 0 }, { x: tokCfg.dur / U, y: 100 }],
    borderColor: '#8b9bbd', borderDash: [6, 4], borderWidth: 1.5, pointRadius: 0 });
  const o = baseOpts(uName + ' jugando', 'Probabilidad de tener el token (%)');
  o.scales.x.type = 'linear'; o.scales.x.min = 0; o.scales.y.max = 100;
  o.plugins.legend.labels.filter = (it) => !it.text.startsWith('·');
  upsert('tokCurve', { type: 'line', data: { datasets: ds }, options: o });

  const profiles = cmpSets.some((d) => d.kind === 'profile');
  $('tokNote').textContent = `Cada cofre es un intento independiente (1 entre ${fmtN(N)}), así que la probabilidad sube con los cofres pero nunca llega al 100 %. `
    + 'El token se comparte con el escuadrón, por eso cuentan los cofres de los cuatro. '
    + (profiles ? 'Los archivos de jugador solo incluyen los cofres de esa persona, así que su tiempo sale mayor que el del escuadrón. ' : '')
    + 'La probabilidad real no es oficial: cámbiala arriba si hay una hora de poder.';
}
