/* Fortnite Chest Tracker — interfaz */
'use strict';
const $ = (id) => document.getElementById(id);
const COLORS = ['#f5c542', '#38c6f4', '#f472b6', '#34d399'];
const MIN_MATCHES_FOR_ETA = Stats.MIN_MATCHES;
const REF_COLORS = ['#a78bfa', '#fb923c', '#f472b6', '#22d3ee', '#a3e635', '#e879f9', '#facc15', '#60a5fa'];
const HELPER_URL = 'http://127.0.0.1:47800';
const CODE_RE = /^[A-Z0-9]{6}$/;

// ---------- almacenamiento local ----------
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { console.warn('localStorage', e); } },
  del(k) { try { localStorage.removeItem(k); } catch { /* nada */ } },
};
let clientId = store.get('fc_client');
if (!clientId) { clientId = Engine.uid() + Engine.uid(); store.set('fc_client', clientId); }

const params = new URLSearchParams(location.search);
const ROOM_ID = (params.get('sala') || '').toUpperCase();
const baseUrl = () => location.origin + location.pathname;
const inviteLink = (code) => `${baseUrl()}?sala=${code}${params.get('peer') ? '&peer=' + params.get('peer') : ''}`;

let net = null, room = null, me = { slot: -1, key: null, host: false }, occupied = [true, false, false, false], offset = 0;
let view = 'global'; // 'global' | 0..3 | 'history'

// ---------- utilidades ----------
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') e.style.cssText = v; else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
function svgUse(id, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  if (cls) s.setAttribute('class', cls);
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', '#' + id); s.append(u); return s;
}
let toastTimer;
function toast(msg, err) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2800);
}
function banner(msg, err) {
  const b = $('netBanner');
  if (!msg) return b.classList.add('hidden');
  b.textContent = msg; b.className = 'banner' + (err ? ' err' : '');
}
function fmt(ms) {
  const neg = ms < 0; ms = Math.abs(ms);
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  const out = h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
  return (neg ? '-' : '') + out;
}
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1).replace('.', ',') : '—');
const pname = (i) => (room ? room.profiles[i].name : `Jugador ${i + 1}`);
const keyLabel = (code) => (code ? code.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ') : '—');
const act = (a) => net && net.send({ t: 'action', a });

function addRecent(code, host) {
  const list = store.get('fc_recent', []).filter((r) => r.code !== code);
  list.unshift({ code, host, at: Date.now() });
  store.set('fc_recent', list.slice(0, 6));
}

// ================= ARRANQUE =================
function boot() {
  if (params.has('comparar')) return startCompare();
  if (!CODE_RE.test(ROOM_ID)) return showLanding();
  if (params.get('mando') !== null) return startController();
  $('app').classList.remove('hidden');
  $('roomCode').textContent = ROOM_ID;
  const handlers = {
    onState, onError: (m) => toast(m, true), onInfo: (m) => toast(m),
    onPersist: persistDebounced, onStatus, onFatal: (m) => banner(m, true),
  };
  if (store.get('fc_host_' + ROOM_ID)) {
    const saved = Engine.restore(store.get('fc_room_' + ROOM_ID), ROOM_ID) || Engine.newRoom(ROOM_ID);
    net = new Net.HostNet(ROOM_ID, saved, clientId, handlers);
    addRecent(ROOM_ID, true);
  } else {
    net = new Net.GuestNet(ROOM_ID, clientId, handlers);
    addRecent(ROOM_ID, false);
    banner('Conectando con la sala…');
  }
  net.start();
  renderRefChips();
  $('histCompare').href = baseUrl() + '?comparar' + (params.get('peer') ? '&peer=' + params.get('peer') : '');
  if (store.get('fc_helper')) connectHelper();
}

let persistTimer;
function persistDebounced(r) {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => store.set('fc_room_' + ROOM_ID, r), 400);
}
window.addEventListener('beforeunload', () => { if (net && net.isHost) store.set('fc_room_' + ROOM_ID, net.room); });

function onStatus(s) {
  const host = net && net.isHost;
  if (s === 'online') banner(null);
  else if (s === 'connecting') banner('Conectando con la sala…');
  else if (s === 'not-found') banner(`No se encuentra la sala ${ROOM_ID}. Comprueba el código o espera a que el host abra la web. Reintentando…`, true);
  else if (s === 'host-away') banner('El host se ha desconectado (¿ha cerrado la web?). Reintentando…', true);
  else if (s === 'reconnecting') banner(host ? 'Sin conexión a internet o al servicio de conexión. Reintentando…' : 'Reconectando…', true);
}

// ================= INICIO =================
function showLanding() {
  $('landing').classList.remove('hidden');
  const recent = store.get('fc_recent', []);
  const box = $('recent'); box.textContent = '';
  if (recent.length) {
    box.append(el('h4', {}, 'Salas recientes'));
    for (const r of recent) {
      box.append(el('a', { href: inviteLink(r.code) }, el('b', {}, r.code),
        el('span', { class: 'muted small' }, (r.host ? 'Host · ' : '') + new Date(r.at).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' }))));
    }
  }
}
$('compareBtn').onclick = () => { location.href = baseUrl() + '?comparar' + (params.get('peer') ? '&peer=' + params.get('peer') : ''); };
$('createBtn').onclick = () => {
  const code = Engine.randCode();
  store.set('fc_host_' + code, true);
  store.set('fc_room_' + code, Engine.newRoom(code));
  location.href = inviteLink(code);
};
$('joinCode').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  let v = $('joinCode').value.trim();
  const fromLink = v.match(/sala=([A-Za-z0-9]{6})/); if (fromLink) v = fromLink[1];
  v = v.toUpperCase();
  if (!CODE_RE.test(v)) return toast('El código tiene 6 letras o números', true);
  location.href = inviteLink(v);
};
// pegar un enlace entero en la casilla también funciona
$('joinCode').addEventListener('paste', (e) => {
  const t = (e.clipboardData || window.clipboardData).getData('text');
  const m = t.match(/sala=([A-Za-z0-9]{6})/);
  if (m) { e.preventDefault(); $('joinCode').value = m[1].toUpperCase(); }
});
$('leaveBtn').onclick = () => { location.href = baseUrl() + (params.get('peer') ? '?peer=' + params.get('peer') : ''); };

// ================= ESTADO =================
let firstState = true;
function onState(msg) {
  offset = msg.now - Date.now();
  const prevCount = room ? matchChests(currentMatch(), 'global').length : 0;
  room = msg.room; me = msg.you; occupied = msg.occupied || occupied; stateVersion++;
  if (!me.host) {
    if (me.slot >= 0) store.set('fc_slot_' + ROOM_ID, me.slot);
    // tras una reconexión (p. ej. el host recarga la página) recupera su perfil automáticamente
    const saved = store.get('fc_slot_' + ROOM_ID);
    if (me.slot < 0 && saved > 0 && !occupied[saved]) net.send({ t: 'claim', slot: saved });
    else if (me.slot < 0 && firstState) openSlotModal();
    if (me.slot >= 0) $('slotModal').classList.add('hidden');
    if (!$('slotModal').classList.contains('hidden')) renderSlotChoices();
  }
  firstState = false;
  applyPendingProfile();
  if (matchChests(currentMatch(), 'global').length > prevCount) { const b = $('chestBtn'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
  pushHelperBinds();
  render();
}

// ---------- modelo ----------
const allSessions = () => (room ? [...room.sessions, room.current] : []);
const serverNow = () => Date.now() + offset;
function currentMatch() {
  if (!room || room.current.phase !== 'match') return null;
  return room.current.matches[room.current.matches.length - 1];
}
function matchElapsed(m) {
  if (m.end) return m.dur;
  let paused = m.pausedMs;
  if (room.paused && room.pauseStartedAt) paused += serverNow() - room.pauseStartedAt;
  return Math.max(0, serverNow() - m.start - paused);
}
function sessionElapsed(s) {
  if (!s.matches.length) return 0; // la sesión empieza con la primera partida
  let paused = s.pausedMs;
  const isCur = s.id === room.current.id;
  if (isCur && room.paused && room.pauseStartedAt) paused += serverNow() - room.pauseStartedAt;
  const end = s.endedAt || (isCur ? serverNow() : s.startedAt);
  return Math.max(0, end - s.startedAt - paused);
}
const matchChests = (m, who) => (!m ? [] : who === 'global' ? m.chests : m.chests.filter((c) => c[0] === who));
const completed = (s) => s.matches.filter((m) => m.end && !m.excluded);
const perMin = (n, ms) => (ms > 0 ? n / (ms / 60000) : 0);

function sessionStats(s, who) {
  const ms = s.matches.filter((m) => !m.excluded);
  let chests = 0, time = 0;
  for (const m of ms) { chests += matchChests(m, who).length; time += matchElapsed(m); }
  const done = ms.filter((m) => m.end);
  const mmList = done.map((m) => m.mm).filter((x) => x != null);
  return {
    chests, time, matches: done.length, cpm: perMin(chests, time),
    avgPerMatch: done.length ? done.reduce((a, m) => a + matchChests(m, who).length, 0) / done.length : 0,
    avgDur: done.length ? done.reduce((a, m) => a + m.dur, 0) / done.length : 0,
    avgMM: mmList.length ? mmList.reduce((a, b) => a + b, 0) / mmList.length : null,
  };
}

// Historial que alimenta la curva media: partidas de la sala + (en un perfil) su historial personal cargado.
let stateVersion = 0;
const estCache = new Map();
const countsInHistory = (s) => s.hist !== false; // las sesiones de una táctica anterior no cuentan
function historyMatches(who) {
  const ms = allSessions().filter(countsInHistory).flatMap((s) => s.matches);
  if (who === 'global' || !room.playerHistory) return ms;
  const own = new Set(allSessions().map((s) => s.id));
  const extra = (room.playerHistory[who] || []).filter((s) => !own.has(s.id))
    .flatMap((s) => s.matches.map((m) => ({ ...m, chests: m.chests.map((c) => [who, c[1]]) })));
  return ms.concat(extra);
}
function estimate(who = 'global') {
  const k = stateVersion + ':' + who;
  if (!estCache.has(k)) { estCache.clear(); estCache.set(k, Stats.estimateFrom(historyMatches(who), who)); }
  return estCache.get(k);
}

// ================= RENDER =================
function render() {
  if (!room) return;
  const lb = $('liveBox');
  const inMatch = room.current.phase === 'match';
  lb.className = 'live-box' + (room.paused ? ' paused' : inMatch ? ' on' : '');
  $('liveText').textContent = room.paused ? 'EN PAUSA' : inMatch ? `EN DIRECTO · #${room.current.matches.length}` : 'LOBBY';

  renderSide();
  const mine = me.slot >= 0;
  $('controls').classList.toggle('hidden', !mine);
  $('hostControls').classList.toggle('hidden', !me.host);
  $('changeSlotBtn').classList.toggle('hidden', !!me.host);
  if (mine) {
    const b = room.profiles[me.slot].binds;
    $('chestHint').textContent = `tecla ${keyLabel(b.chest)} · ${pname(me.slot)}`;
    $('undoHint').textContent = `tecla ${keyLabel(b.undo)}`;
    const can = inMatch && !room.paused;
    $('chestBtn').disabled = !can; $('undoBtn').disabled = !can;
    $('matchBtn').textContent = inMatch ? '⏹ Terminar partida (a matchmaking)' : '▶ Empezar partida';
    $('matchBtn').disabled = room.paused;
    $('pauseBtn').textContent = room.paused ? '▶ Reanudar' : '⏸ Pausa';
  }
  $('statsView').classList.toggle('hidden', view === 'history');
  $('historyView').classList.toggle('hidden', view !== 'history');
  if (view === 'history') renderHistory(); else { tick(); renderCharts(); }
}

function renderSide() {
  const bar = $('sideBar'); bar.textContent = '';
  const cm = currentMatch();
  const team = el('div', { class: 'team-ic' }); team.append(svgUse('i-team'));
  bar.append(el('button', { class: 'side-btn' + (view === 'global' ? ' active' : ''), onclick: () => setView('global'), title: 'Estadísticas del equipo' },
    team, el('span', { class: 'nm' }, 'Equipo'), el('span', { class: 'cnt' }, `${matchChests(cm, 'global').length} cofres`)));
  room.profiles.forEach((p, i) => {
    const av = avatarEl(i);
    av.append(el('span', { class: 'dot' + (occupied[i] ? ' on' : '') }));
    if (i === 0) av.append(svgUse('i-star', 'star'));
    const live = occupied[i] ? el('span', { class: 'live-mini' }, 'EN DIRECTO') : el('span', { class: 'live-mini off' }, 'OFFLINE');
    bar.append(el('button', { class: 'side-btn' + (view === i ? ' active' : ''), onclick: () => setView(i), title: p.name },
      av, el('span', { class: 'nm' }, p.name), i === me.slot ? el('span', { class: 'you' }, 'TÚ') : live,
      el('span', { class: 'cnt' }, `${matchChests(cm, i).length} esta partida`)));
  });
  const hi = el('div', { class: 'team-ic hist' }); hi.append(svgUse('i-history'));
  bar.append(el('button', { class: 'side-btn' + (view === 'history' ? ' active' : ''), onclick: () => setView('history') },
    hi, el('span', { class: 'nm' }, 'Historial'), el('span', { class: 'cnt' }, `${allSessions().reduce((a, s) => a + completed(s).length, 0)} partidas`)));
}
// avatar: foto si la hay, si no la inicial sobre el color del perfil
function avatarEl(i, extraClass) {
  const p = room.profiles[i];
  const photo = room.photos && room.photos[i];
  const av = el('div', { class: 'avatar' + (extraClass ? ' ' + extraClass : ''), style: `background:radial-gradient(circle at 35% 30%, #fff8, ${COLORS[i]});--ring:${COLORS[i]}` });
  if (photo && Engine.validPhoto(photo)) av.append(el('img', { src: photo, alt: '' }));
  else av.append((p.name.trim()[0] || '?').toUpperCase());
  return av;
}
function setView(v) { view = v; resetCharts(); render(); }

function tick() {
  if (!room || view === 'history') return;
  const who = view;
  $('liveSub').textContent = room.current.matches.length ? 'sesión ' + fmt(sessionElapsed(room.current)) : 'sesión sin empezar';
  $('viewTitle').textContent = who === 'global' ? 'Equipo' : `Perfil ${who + 1}: ${pname(who)}`;
  $('playerDlBtn').classList.toggle('hidden', who === 'global');
  if (who !== 'global') $('playerDlBtn').textContent = `⬇ Descargar datos de ${pname(who)}`;
  const cm = currentMatch();
  const n = matchChests(cm, who).length;
  const elapsed = cm ? matchElapsed(cm) : 0;
  $('kMatch').textContent = n;
  $('kMatchSub').textContent = cm ? `partida #${cm.n} · ${fmt(elapsed)} jugados` : 'sin partida en curso';
  $('kCpm').textContent = cm && elapsed > 15000 ? f1(perMin(n, elapsed)) : '—';
  $('kCpmSub').textContent = who === 'global' && cm && elapsed > 15000
    ? room.profiles.map((p, i) => `${p.name.slice(0, 8)} ${f1(perMin(matchChests(cm, i).length, elapsed))}`).join(' · ')
    : 'media en tiempo real de esta partida';
  const st = sessionStats(room.current, who);
  $('kTotal').textContent = st.chests;
  $('kTotalSub').textContent = `${fmt(st.time)} dentro de partida`;
  $('kAvg').textContent = st.time > 15000 ? f1(st.cpm) : '—';
  $('kAvgSub').textContent = st.matches ? `${f1(st.avgPerMatch)} cofres por partida` : '';
  $('kMatches').textContent = st.matches;
  $('kMatchesSub').textContent = st.avgMM != null ? `matchmaking medio ${fmt(st.avgMM)}` : st.avgDur ? `duración media ${fmt(st.avgDur)}` : '';

  const box = $('kEtaBox');
  box.classList.toggle('hidden', who !== 'global');
  if (who !== 'global') return;
  const e = estimate('global');
  box.classList.remove('go', 'leave');
  if (!e.ready) {
    $('kEta').textContent = '—';
    $('kEtaSub').textContent = `Recogiendo datos: ${e.n}/${MIN_MATCHES_FOR_ETA} partidas terminadas`;
  } else if (cm) {
    const rec = liveRec(cm);
    let left = rec.T - elapsed;
    if (rec.early && left < 15000) left = 0; // el ritmo ya no compensa: salir ahora
    $('kEta').textContent = left > 0 ? fmt(left) : '¡A OTRA!';
    box.classList.add(left > 0 ? 'go' : 'leave');
    let why;
    if (rec.early && left <= 0) why = `ritmo bajo: ${f1(rec.liveRate)}/min frente a ${f1(rec.histRate)}/min habitual. Una partida nueva rinde ${f1(rec.R)}/min`;
    else if (rec.early) why = `salir al ${fmt(rec.T)} (adelantado por ritmo bajo: ${f1(rec.liveRate)}/min frente a ${f1(rec.histRate)}/min habitual)`;
    else if (left <= 0) why = `desde el ${fmt(e.T)} la media ya no compensa frente a una partida nueva (${f1(rec.R)}/min)`;
    else why = `salir al ${fmt(e.T)}${rec.liveRate != null ? ` · ritmo ${f1(rec.liveRate)}/min (habitual ${f1(rec.histRate)})` : ''} · cada cola cuesta ≈${f1(e.lostInMM)} cofres`;
    $('kEtaSub').textContent = why + (e.mmMeasured ? '' : ' · cola supuesta');
  } else {
    $('kEta').textContent = fmt(e.T);
    $('kEtaSub').textContent = `momento recomendado para salir de la próxima partida · ≈${f1(e.expected)} cofres · una partida rinde ${f1(e.longRate)}/min contando la cola`;
  }
}
// salida recomendada para la partida en curso (óptimo histórico, adelantado si el ritmo real es peor)
function liveRec(cm) {
  const times = cm.chests.map((c) => c[1]);
  return Stats.live(estimate('global'), times, matchElapsed(cm));
}
setInterval(tick, 250);

// ================= GRÁFICAS =================
Chart.defaults.color = '#8b9bbd';
Chart.defaults.borderColor = '#22365a';
Chart.defaults.font.family = 'system-ui, sans-serif';
const charts = {};
function resetCharts() { for (const k in charts) { charts[k].destroy(); delete charts[k]; } }
function upsert(id, cfg) {
  if (charts[id] && charts[id].config.type === cfg.type) { charts[id].data = cfg.data; charts[id].options = cfg.options; charts[id].update('none'); }
  else { if (charts[id]) charts[id].destroy(); charts[id] = new Chart($(id), cfg); }
}
const baseOpts = (xTitle, yTitle) => ({
  responsive: true, maintainAspectRatio: false, animation: false,
  plugins: { legend: { labels: { boxWidth: 10, boxHeight: 10 } } },
  scales: { x: { title: { display: !!xTitle, text: xTitle } }, y: { beginAtZero: true, title: { display: !!yTitle, text: yTitle } } },
});
function renderCharts() {
  const who = view;
  const ms = room.current.matches.filter((m) => !m.excluded);
  const labels = ms.map((m) => `#${m.n}${m.end ? '' : ' ●'}`);
  const datasets = who === 'global'
    ? room.profiles.map((p, i) => ({ label: p.name, data: ms.map((m) => matchChests(m, i).length), backgroundColor: COLORS[i], stack: 's', borderRadius: 3 }))
    : [{ label: pname(who), data: ms.map((m) => matchChests(m, who).length), backgroundColor: COLORS[who], borderRadius: 3 }];
  const o1 = baseOpts('Partida', 'Cofres'); o1.scales.x.stacked = true; o1.scales.y.stacked = true;
  upsert('chPerMatch', { type: 'bar', data: { labels, datasets }, options: o1 });
  const cpm = ms.map((m) => +perMin(matchChests(m, who).length, matchElapsed(m)).toFixed(2));
  const avg = sessionStats(room.current, who).cpm;
  upsert('chCpm', { type: 'line', data: { labels, datasets: [
    { label: 'Cofres/min', data: cpm, borderColor: '#f5c542', backgroundColor: '#f5c54226', fill: true, tension: .35, pointBackgroundColor: '#f5c542' },
    { label: 'Media sesión', data: ms.map(() => +avg.toFixed(2)), borderColor: '#8b9bbd', borderDash: [5, 5], pointRadius: 0 },
  ] }, options: baseOpts('Partida', 'Cofres/min') });
  renderCurve();
}
function renderCurve() {
  if (view === 'history' || !room) return;
  const who = view;
  const cm = currentMatch() || [...room.current.matches].reverse().find((m) => !m.excluded);
  const e = estimate(who);
  const pts = [{ x: 0, y: 0 }];
  if (cm) {
    matchChests(cm, who).slice().sort((a, b) => a[1] - b[1]).forEach((c, i) => pts.push({ x: c[1] / 60000, y: i + 1 }));
    pts.push({ x: matchElapsed(cm) / 60000, y: pts.length - 1 });
  }
  const ds = [
    { label: cm ? `Partida #${cm.n}${cm.end ? ' (terminada)' : ''}` : 'Sin partida', data: pts, stepped: true, borderColor: who === 'global' ? '#38c6f4' : COLORS[who], backgroundColor: '#38c6f41f', fill: true, pointRadius: 0, borderWidth: 2.5 },
    { label: `Media histórica (${e.n} partidas)`, data: [{ x: 0, y: 0 }, ...e.curve.map((p) => ({ x: p.t / 60000, y: +p.c.toFixed(2) }))], borderColor: '#f5c542', borderDash: [6, 4], pointRadius: 0, tension: .25 },
  ];
  const refs = store.get('fc_refs', []).map((r) => {
    const v = r.views ? (r.views.all || r.views[who]) : { curve: r.curve, T: r.T, expected: r.expected }; // formato antiguo: una sola curva
    return v && v.curve && v.curve.length ? { ...r, ...v } : null;
  }).filter(Boolean);
  const colorOf = (r) => REF_COLORS[store.get('fc_refs', []).findIndex((x) => x.name === r.name) % REF_COLORS.length];
  refs.forEach((r) => ds.push({ label: `${r.name} (${r.n} partidas)`, data: [{ x: 0, y: 0 }, ...r.curve.map((p) => ({ x: p.t / 60000, y: +p.c.toFixed(2) }))],
    borderColor: colorOf(r), borderDash: [3, 3], borderWidth: 1.8, pointRadius: 0, tension: .25 }));
  const top = Math.max(e.expected || 0, pts[pts.length - 1].y, ...refs.map((r) => r.expected || 0)) * 1.15 + 1;
  const vline = (x, label, color, dash) => ds.push({ label, data: [{ x: x / 60000, y: 0 }, { x: x / 60000, y: top }], borderColor: color, borderWidth: 2, borderDash: dash, pointRadius: 0 });
  if (who === 'global' && e.ready) {
    vline(e.T, `Salir recomendado (${fmt(e.T)})`, '#ef4444');
    const cur = currentMatch();
    if (cur) { const rec = liveRec(cur); if (rec.early) vline(rec.T, `Salir por ritmo bajo (${fmt(rec.T)})`, '#fb923c', [8, 4]); }
  }
  refs.forEach((r) => { if (r.T) vline(r.T, `Salir · ${r.name} (${fmt(r.T)})`, colorOf(r), [2, 4]); });
  const o = baseOpts('Minutos en partida', 'Cofres acumulados');
  o.scales.x.type = 'linear'; o.scales.x.min = 0;
  upsert('chCurve', { type: 'line', data: { datasets: ds }, options: o });
}
setInterval(renderCurve, 3000);

// ================= HISTORIAL =================
function renderHistory() {
  const sessions = allSessions().filter((s) => s.matches.length).slice().reverse();
  const isHost = !!me.host;
  const isCur = (s) => s.id === room.current.id;
  const ordered = sessions.slice().reverse();
  const stats = ordered.map((s) => sessionStats(s, 'global'));
  upsert('chSessions', { type: 'bar', data: {
    labels: ordered.map((s) => (s.name ? s.name + ' · ' : '') + new Date(s.startedAt).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' }) + (isCur(s) ? ' (actual)' : '')),
    datasets: [
      { label: 'Cofres/min', data: stats.map((x) => +x.cpm.toFixed(2)), backgroundColor: '#8b5cf6', yAxisID: 'y', borderRadius: 3 },
      { label: 'Cofres por partida', data: stats.map((x) => +x.avgPerMatch.toFixed(1)), backgroundColor: '#f5c542', yAxisID: 'y1', borderRadius: 3 },
    ] }, options: { ...baseOpts('Sesión', 'Cofres/min'), scales: { y: { beginAtZero: true, title: { display: true, text: 'Cofres/min' } }, y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Cofres/partida' } } } } });

  const st = $('sessionTable'); st.textContent = '';
  st.append(el('table', {}, el('tr', {}, ['Sesión', 'Partidas', 'Cofres', 'Cofres/min', 'Cofres/partida', 'Duración media', 'Matchmaking medio', 'Tiempo total'].map((h) => el('th', {}, h))),
    sessions.map((s) => { const x = sessionStats(s, 'global'); return el('tr', {},
      el('td', {}, (s.name ? s.name + ' · ' : '') + new Date(s.startedAt).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) + (isCur(s) ? ' · actual' : s.imported ? ' · cargada' : '') + (!isCur(s) && !countsInHistory(s) ? ' · fuera del histórico' : '')),
      el('td', {}, x.matches), el('td', {}, x.chests), el('td', {}, f1(x.cpm)), el('td', {}, f1(x.avgPerMatch)),
      el('td', {}, x.avgDur ? fmt(x.avgDur) : '—'), el('td', {}, x.avgMM != null ? fmt(x.avgMM) : '—'), el('td', {}, fmt(sessionElapsed(s)))); })));

  const list = $('historyList'); list.textContent = '';
  for (const s of sessions) {
    const head = el('div', { class: 'sess-head' }, el('h3', {}, `${s.name ? `«${s.name}» · ` : ''}Sesión del ${new Date(s.startedAt).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' })}${isCur(s) ? ' (actual)' : ''}`), el('span', { class: 'grow' }));
    if (isHost && !isCur(s)) head.append(el('button', { class: 'btn ghost small', title: 'Si cuenta, esta sesión entra en la media histórica y en el tiempo estimado', onclick: () => act({ t: 'toggleHist', sessionId: s.id }) }, countsInHistory(s) ? 'Dejar de contar en el histórico' : 'Volver a contar en el histórico'));
    if (isHost && !isCur(s)) head.append(el('button', { class: 'btn danger small', onclick: () => { if (confirm('¿Borrar esta sesión del historial? No se puede deshacer.')) act({ t: 'deleteSession', sessionId: s.id }); } }, 'Borrar sesión'));
    const rows = s.matches.slice().reverse().map((m) => {
      const n = m.chests.length, d = matchElapsed(m);
      const tr = el('tr', { class: m.excluded ? 'excluded' : '' },
        el('td', {}, `#${m.n}${m.end ? '' : ' (en curso)'}`),
        el('td', {}, new Date(m.start).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })),
        el('td', {}, fmt(d)), el('td', {}, m.mm != null ? fmt(m.mm) : '—'), el('td', {}, n), el('td', {}, f1(perMin(n, d))),
        el('td', {}, room.profiles.map((p, i) => `${p.name}: ${matchChests(m, i).length}`).join(' · ')));
      const cell = el('td', {});
      if (isHost && m.end) cell.append(el('button', { class: 'btn ghost small', onclick: () => act({ t: 'exclude', sessionId: s.id, matchId: m.id }) }, m.excluded ? 'Restaurar' : 'Descartar'));
      tr.append(cell); return tr;
    });
    list.append(el('div', { class: 'panel' }, head, el('div', { class: 'table-wrap' }, el('table', {}, el('tr', {}, ['Partida', 'Inicio', 'Duración', 'Matchmaking previo', 'Cofres', 'Cofres/min', 'Por perfil', ''].map((h) => el('th', {}, h))), rows))));
  }
  if (!sessions.length) list.append(el('p', { class: 'muted' }, 'Todavía no hay partidas.'));
}

// ================= PERFIL =================
function openSlotModal() { $('slotModal').classList.remove('hidden'); renderSlotChoices(); }
function renderSlotChoices() {
  const c = $('slotChoices'); c.textContent = '';
  room.profiles.forEach((p, i) => {
    const busy = i === 0 || (occupied[i] && me.slot !== i);
    c.append(el('button', { class: 'btn', style: `border-left:5px solid ${COLORS[i]}`, disabled: busy, onclick: () => net.send({ t: 'claim', slot: i }) },
      el('b', {}, p.name), el('span', { class: 'muted small' }, `Perfil ${i + 1}${i === 0 ? ' · host' : busy ? ' · ocupado' : ''}`)));
  });
}
$('spectateBtn').onclick = () => { store.del('fc_slot_' + ROOM_ID); $('slotModal').classList.add('hidden'); };
$('changeSlotBtn').onclick = () => { net.send({ t: 'release' }); store.del('fc_slot_' + ROOM_ID); openSlotModal(); };

// ================= ACCIONES =================
$('chestBtn').onclick = () => act({ t: 'chest' });
$('undoBtn').onclick = () => act({ t: 'undo' });
$('matchBtn').onclick = () => act({ t: 'toggleMatch' });
$('pauseBtn').onclick = () => act({ t: 'togglePause' });
// Cerrar sesión: descarga los datos de la táctica con un nombre y empieza una sesión nueva
$('newSessionBtn').onclick = () => {
  const included = allSessions().filter((s) => s.id === room.current.id || countsInHistory(s));
  if (!included.some((s) => s.matches.length)) return toast('Todavía no hay partidas que guardar', true);
  $('closeName').value = `tactica-${today()}`;
  $('closeKeep').checked = false;
  $('closeModal').classList.remove('hidden'); setTimeout(() => $('closeName').select(), 30);
};
$('closeCancel').onclick = () => $('closeModal').classList.add('hidden');
$('closeForm').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('closeName').value.trim();
  if (!name) return;
  const keep = $('closeKeep').checked;
  // qué sesiones forman los datos de esta táctica (las que cuentan en el histórico + la actual)
  const ids = new Set(allSessions().filter((s) => s.id === room.current.id || countsInHistory(s)).map((s) => s.id));
  $('closeModal').classList.add('hidden');
  act({ t: 'newSession', keepHistory: keep, name });          // cierra la partida en curso si la hay y archiva la sesión
  const sessions = room.sessions.filter((s) => ids.has(s.id)).map((s) => ({ ...s, name: s.name || name, hist: true }));
  if (sessions.length) {
    const payload = { app: 'fortnite-chest-tracker', v: 2, kind: 'room', name, savedAt: Date.now(), room: ROOM_ID,
      profiles: room.profiles.map((p) => ({ name: p.name })), sessions };
    Stats.download(await Stats.encode(payload), name);
  }
  view = 'global'; resetCharts(); render();
  toast(keep ? `Sesión guardada como «${name}»; sigue contando en el histórico` : `Sesión guardada como «${name}». Empieza una nueva con el histórico en blanco`);
};
$('copyLink').onclick = async () => {
  const link = inviteLink(ROOM_ID);
  try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } catch { prompt('Copia el enlace:', link); }
};

// teclas y botones del ratón (con la web en primer plano)
const eventCode = (e) => (e.type === 'keydown' ? e.code : ({ 1: 'Mouse3', 3: 'Mouse4', 4: 'Mouse5' }[e.button] || null));
let binding = null, draftBinds = null;
function onInput(e) {
  const code = eventCode(e);
  if (binding) {
    if (!code) return;
    e.preventDefault();
    if (code !== 'Escape') draftBinds[binding] = code;
    binding = null; renderBindButtons(); return;
  }
  if (!room || me.slot < 0 || !$('settingsModal').classList.contains('hidden')) return;
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  const b = room.profiles[me.slot].binds;
  if (code === b.chest) { e.preventDefault(); if (!e.repeat) act({ t: 'chest' }); }
  else if (code === b.undo) { e.preventDefault(); if (!e.repeat) act({ t: 'undo' }); }
}
document.addEventListener('keydown', onInput);
document.addEventListener('mousedown', (e) => { if (e.button !== 0 && e.button !== 2) onInput(e); });
document.addEventListener('mouseup', (e) => { if (e.button === 3 || e.button === 4) e.preventDefault(); });

// ================= AJUSTES =================
function controllerLink() {
  return `${baseUrl()}?sala=${ROOM_ID}&mando=${me.slot}&k=${encodeURIComponent(me.key || '')}${params.get('peer') ? '&peer=' + params.get('peer') : ''}`;
}
function renderBindButtons() {
  $('bindChest').textContent = binding === 'chest' ? 'Pulsa una tecla…' : keyLabel(draftBinds.chest);
  $('bindUndo').textContent = binding === 'undo' ? 'Pulsa una tecla…' : keyLabel(draftBinds.undo);
  $('bindChest').classList.toggle('listening', binding === 'chest');
  $('bindUndo').classList.toggle('listening', binding === 'undo');
}
function helperDownloadUrl() {
  // En GitHub Pages: https://USUARIO.github.io/REPO/ -> https://github.com/USUARIO/REPO/releases/latest
  const h = location.hostname;
  if (h.endsWith('.github.io')) {
    const user = h.split('.')[0];
    const repo = location.pathname.split('/').filter(Boolean)[0] || `${user}.github.io`;
    return `https://github.com/${user}/${repo}/releases/latest`;
  }
  return 'https://github.com';
}
$('settingsBtn').onclick = () => {
  const p = room.profiles[me.slot];
  draftBinds = { ...p.binds }; binding = null;
  $('nameInput').value = p.name;
  renderBindButtons();
  const link = controllerLink();
  $('ctlLink').value = link;
  try {
    const qr = qrcode(0, 'M'); qr.addData(link); qr.make();
    $('qrBox').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); // SVG generado localmente
  } catch (e) { $('qrBox').textContent = 'QR no disponible'; }
  $('helperDl').href = helperDownloadUrl();
  $('helperToggle').checked = !!store.get('fc_helper');
  openPhotoDraft();
  $('settingsModal').classList.remove('hidden');
};
$('bindChest').onclick = (e) => { e.stopPropagation(); binding = 'chest'; renderBindButtons(); };
$('bindUndo').onclick = (e) => { e.stopPropagation(); binding = 'undo'; renderBindButtons(); };
$('settingsCancel').onclick = () => { binding = null; $('settingsModal').classList.add('hidden'); };
$('settingsSave').onclick = () => {
  const name = $('nameInput').value.trim();
  if (name && name !== room.profiles[me.slot].name) act({ t: 'rename', name });
  act({ t: 'binds', binds: draftBinds });
  commitPhotoDraft();
  $('settingsModal').classList.add('hidden');
};
$('copyCtl').onclick = () => navigator.clipboard.writeText($('ctlLink').value).then(() => toast('Enlace del mando copiado'));
$('helperToggle').onchange = (e) => { store.set('fc_helper', e.target.checked); e.target.checked ? connectHelper() : disconnectHelper(); };

// ================= PROGRAMA DE ATAJOS (opcional) =================
// atajos-cofres.exe escucha las teclas en todo Windows y avisa a esta página por http://127.0.0.1:47800
let helperES = null, lastPushed = '';
function setHelperStatus(ok, text) {
  const pill = $('helperPill');
  pill.className = 'pill' + (ok ? ' ok' : '') + (store.get('fc_helper') && text ? '' : ' hidden');
  pill.textContent = text;
  $('helperStatus').textContent = text;
}
function connectHelper() {
  disconnectHelper();
  setHelperStatus(false, 'Atajos: buscando el programa…');
  helperES = new EventSource(HELPER_URL + '/events');
  helperES.onopen = () => { lastPushed = ''; setHelperStatus(true, 'Atajos globales activos'); pushHelperBinds(); };
  helperES.onerror = () => setHelperStatus(false, 'Atajos: abre atajos-cofres.exe');
  helperES.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (me.slot >= 0 && (m.action === 'chest' || m.action === 'undo')) act({ t: m.action });
  };
}
function disconnectHelper() { if (helperES) { helperES.close(); helperES = null; } setHelperStatus(false, ''); }
function pushHelperBinds() {
  if (!helperES || helperES.readyState !== 1 || !room || me.slot < 0) return;
  const b = JSON.stringify(room.profiles[me.slot].binds);
  if (b === lastPushed) return;
  lastPushed = b;
  // text/plain para que sea una petición simple (sin preflight)
  fetch(HELPER_URL + '/binds', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: b }).catch(() => { lastPushed = ''; });
}

// ================= GUARDAR / CARGAR (.fnct) =================
// Pide un texto con un diálogo propio (devuelve null si se cancela)
function askText(title, def, help) {
  return new Promise((resolve) => {
    $('askTitle').textContent = title; $('askHelp').textContent = help || ''; $('askInput').value = def || '';
    $('askModal').classList.remove('hidden'); setTimeout(() => $('askInput').select(), 30);
    const done = (v) => { $('askModal').classList.add('hidden'); $('askForm').onsubmit = null; $('askCancel').onclick = null; resolve(v); };
    $('askForm').onsubmit = (e) => { e.preventDefault(); done($('askInput').value.trim() || null); };
    $('askCancel').onclick = () => done(null);
  });
}
const today = () => new Date().toISOString().slice(0, 10);
$('saveBtn').onclick = async () => {
  const name = await askText('Nombre de la sesión', `sesion-${today()}`, 'Será el nombre del archivo y el que aparezca al comparar. Ejemplo: tactica-norte');
  if (!name) return;
  const cur = { ...room.current, matches: room.current.matches.filter((m) => m.end) };
  if (!cur.endedAt) cur.endedAt = serverNow();
  const sessions = [...room.sessions, cur].filter((s) => s.matches.length).map((s) => ({ ...s, name: s.name || name }));
  const payload = { app: 'fortnite-chest-tracker', v: 2, kind: 'room', name, savedAt: Date.now(), room: ROOM_ID,
    profiles: room.profiles.map((p) => ({ name: p.name })),
    totalTimeMs: sessions.reduce((t, x) => t + sessionElapsed(x.id === room.current.id ? room.current : x), 0), sessions };
  Stats.download(await Stats.encode(payload), name);
  toast(`Guardado «${name}» (${sessions.length} sesiones)`);
};
$('loadBtn').onclick = () => $('loadInput').click();
$('loadInput').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const data = await Stats.readFile(file);
    if (data.kind === 'profile') throw new Error('Es un archivo de perfil: cárgalo desde Ajustes y teclas → Cargar perfil');
    const label = data.name || data.fileName;
    act({ t: 'import', sessions: data.dataset.map((x) => ({ ...x, name: x.name || label })), profiles: data.profiles });
  } catch (err) { toast(err.message || 'No se pudo leer el archivo', true); }
};

// ================= MEDIAS DE REFERENCIA (otras sesiones en la gráfica) =================
// Se guarda solo la curva resumida en este navegador; no se envía a los demás.
function renderRefChips() {
  const box = $('refChips'); box.textContent = '';
  store.get('fc_refs', []).forEach((r, i) => box.append(el('span', { class: 'chip', style: `--c:${REF_COLORS[i % REF_COLORS.length]}` },
    r.name, el('button', { title: 'Quitar', onclick: () => { const l = store.get('fc_refs', []); l.splice(i, 1); store.set('fc_refs', l); renderRefChips(); renderCurve(); } }, '✕'))));
}
$('refAdd').onclick = () => $('refInput').click();
$('refInput').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  const list = store.get('fc_refs', []);
  for (const f of files) {
    try {
      const data = await Stats.readFile(f);
      const sum = Stats.summarize(data.dataset);
      if (!sum.matches) { toast(`«${data.fileName}» no tiene partidas terminadas`, true); continue; }
      const pack = (who) => { const e = Stats.estimateFrom(data.dataset.flatMap((x) => x.matches), who);
        return { curve: e.curve.map((p) => ({ t: p.t, c: +p.c.toFixed(3) })), T: e.ready ? e.T : null, expected: e.expected || (e.curve.length ? e.curve[e.curve.length - 1].c : 0) }; };
      // archivo de sala: una curva por vista (equipo y cada jugador). Archivo de jugador: una sola (sus cofres)
      const views = data.kind === 'profile' ? { all: pack('global') } : { global: pack('global'), 0: pack(0), 1: pack(1), 2: pack(2), 3: pack(3) };
      list.push({ name: data.fileName, n: sum.matches, kind: data.kind, views });
    } catch (err) { toast(`${f.name}: ${err.message}`, true); }
  }
  store.set('fc_refs', list.slice(-8));
  if (files.length) toast(`${files.length > 1 ? 'Sesiones añadidas' : 'Sesión añadida'} a la gráfica`);
  renderRefChips(); renderCurve();
};

// ================= RESUMEN ANIMADO =================
let replayRAF = null;
function lastCompletedMatch() {
  for (const s of [room.current, ...room.sessions.slice().reverse()]) {
    const m = s.matches.slice().reverse().find((x) => x.end);
    if (m) return m;
  }
  return null;
}
$('replayBtn').onclick = () => {
  const m = lastCompletedMatch();
  if (!m) return toast('Todavía no hay ninguna partida terminada', true);
  const who = view === 'history' ? 'global' : view;
  $('replayModal').classList.remove('hidden');
  playReplay(m, who);
  $('replayAgain').onclick = () => playReplay(m, who);
};
$('replayClose').onclick = () => { cancelAnimationFrame(replayRAF); $('replayModal').classList.add('hidden'); };
function playReplay(m, who) {
  cancelAnimationFrame(replayRAF);
  const cv = $('replayCanvas'), ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height, P = { l: 50, r: 20, t: 70, b: 40 };
  const chests = matchChests(m, who).slice().sort((a, b) => a[1] - b[1]);
  const dur = Math.max(m.dur, 1000), total = chests.length, yMax = Math.max(total, 1) * 1.15;
  const DURATION = Math.min(12000, 4000 + total * 250);
  const slots = who === 'global' ? [0, 1, 2, 3] : [who];
  $('replayTitle').textContent = `Resumen partida #${m.n} · ${who === 'global' ? 'equipo' : pname(who)}`;
  const perMinute = {}; chests.forEach((c) => { const k = Math.floor(c[1] / 60000); perMinute[k] = (perMinute[k] || 0) + 1; });
  const bestMin = Object.entries(perMinute).sort((a, b) => b[1] - a[1])[0];
  const box = $('replayStats'); box.textContent = '';
  [['Cofres', total], ['Duración', fmt(m.dur)], ['Cofres/min', f1(perMin(total, m.dur))], ['Mejor minuto', bestMin ? `min ${+bestMin[0] + 1}: ${bestMin[1]}` : '—']]
    .forEach(([k, v]) => box.append(el('div', {}, el('span', { class: 'muted small' }, k), el('b', {}, v))));
  const X = (t) => P.l + (t / dur) * (W - P.l - P.r);
  const Y = (c) => H - P.b - (c / yMax) * (H - P.t - P.b);
  const t0 = performance.now();
  function frame(now) {
    const p = Math.min(1, (now - t0) / DURATION), tNow = p * dur;
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = '#22365a'; ctx.lineWidth = 1; ctx.font = '11px system-ui'; ctx.fillStyle = '#8b9bbd';
    for (let mnt = 0; mnt * 60000 <= dur; mnt++) { const x = X(mnt * 60000); ctx.beginPath(); ctx.moveTo(x, P.t); ctx.lineTo(x, H - P.b); ctx.stroke(); ctx.fillText(`${mnt}'`, x - 4, H - P.b + 16); }
    ctx.beginPath(); ctx.moveTo(P.l, H - P.b); ctx.lineTo(W - P.r, H - P.b); ctx.stroke();
    for (const s of slots) {
      const cs = chests.filter((c) => c[0] === s);
      if (!cs.length) continue;
      ctx.strokeStyle = COLORS[s]; ctx.lineWidth = who === 'global' ? 2 : 3;
      ctx.beginPath(); ctx.moveTo(X(0), Y(0)); let n = 0;
      for (const c of cs) { if (c[1] > tNow) break; ctx.lineTo(X(c[1]), Y(n)); n++; ctx.lineTo(X(c[1]), Y(n)); }
      ctx.lineTo(X(tNow), Y(n)); ctx.stroke();
    }
    let n = 0;
    if (who === 'global') { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(X(0), Y(0)); }
    for (const c of chests) { if (c[1] > tNow) break; if (who === 'global') { ctx.lineTo(X(c[1]), Y(n)); ctx.lineTo(X(c[1]), Y(n + 1)); } n++; }
    if (who === 'global') { ctx.lineTo(X(tNow), Y(n)); ctx.stroke(); }
    chests.forEach((c, i) => {
      const age = (tNow - c[1]) / dur * DURATION;
      if (age < 0 || age > 600) return;
      ctx.fillStyle = COLORS[c[0]] + Math.round((1 - age / 600) * 255).toString(16).padStart(2, '0');
      ctx.beginPath(); ctx.arc(X(c[1]), Y(i + 1), 4 + age / 40, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = '#eef2fb'; ctx.font = '400 40px "Bebas Neue", Impact, sans-serif'; ctx.fillText(`${n} cofres`, P.l, 48);
    ctx.font = '14px system-ui'; ctx.fillStyle = '#8b9bbd';
    ctx.fillText(`${fmt(tNow)} / ${fmt(dur)}   ·   ${f1(perMin(n, Math.max(tNow, 1)))} cofres/min`, P.l + 170, 42);
    if (who === 'global') slots.forEach((s, i) => { ctx.fillStyle = COLORS[s]; ctx.fillText(`${pname(s)}: ${chests.filter((c) => c[0] === s && c[1] <= tNow).length}`, W - 420 + i * 100, 42); });
    if (p < 1) replayRAF = requestAnimationFrame(frame);
  }
  replayRAF = requestAnimationFrame(frame);
}

// ================= MODO MANDO (móvil) =================
function startController() {
  const slot = parseInt(params.get('mando'), 10);
  const key = params.get('k') || '';
  $('controller').classList.remove('hidden');
  let ctlRoom = null, ctlOffset = 0, wakeLock = null;
  const status = (txt, live) => { const s = $('ctlStatus'); s.textContent = txt; s.className = 'live-mini' + (live ? '' : ' off'); };
  status('CONECTANDO', false);
  const update = () => {
    if (!ctlRoom) return;
    $('ctlName').textContent = ctlRoom.profiles[slot] ? ctlRoom.profiles[slot].name : '—';
    const cm = ctlRoom.current.phase === 'match' ? ctlRoom.current.matches[ctlRoom.current.matches.length - 1] : null;
    $('ctlCount').textContent = cm ? cm.chests.filter((c) => c[0] === slot).length : 0;
    const can = !!cm && !ctlRoom.paused;
    $('ctlChest').disabled = !can; $('ctlUndo').disabled = !can;
    $('ctlInfo').textContent = ctlRoom.paused ? 'Sesión en pausa' : cm ? `Partida #${cm.n} · equipo ${cm.chests.length} cofres` : 'Esperando a que el host empiece la partida';
    status(ctlRoom.paused ? 'PAUSA' : cm ? 'EN DIRECTO' : 'LOBBY', !!cm && !ctlRoom.paused);
  };
  const ctlNet = new Net.GuestNet(ROOM_ID, clientId + '-mando', {
    onState: (msg) => { ctlOffset = msg.now - Date.now(); ctlRoom = msg.room; update(); },
    onError: (m) => toast(m, true), onInfo: (m) => toast(m), onPersist() {}, onFatal: (m) => toast(m, true),
    onStatus: (s) => { if (s !== 'online') status(s === 'not-found' || s === 'host-away' ? 'SIN HOST' : 'CONECTANDO', false); },
  }, { slot, key });
  ctlNet.start();
  const fire = (t) => {
    ctlNet.send({ t: 'action', a: { t } });
    if (navigator.vibrate) navigator.vibrate(t === 'chest' ? 35 : [20, 40, 20]);
    if (!wakeLock && navigator.wakeLock) navigator.wakeLock.request('screen').then((w) => { wakeLock = w; w.addEventListener('release', () => { wakeLock = null; }); }).catch(() => {});
  };
  $('ctlChest').addEventListener('pointerdown', (e) => { e.preventDefault(); if (!$('ctlChest').disabled) { fire('chest'); const b = $('ctlChest'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); } });
  $('ctlUndo').onclick = () => fire('undo');
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wakeLock = null; });
}


