/* Lógica de la sala. La ejecuta el navegador del host (perfil 1), que es la "fuente de verdad". */
'use strict';
(function (global) {
  const SLOTS = 4;
  const HOST = 0;
  const MIN_CLICK_GAP_MS = 120;
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function randCode(n = 6) {
    const b = crypto.getRandomValues(new Uint8Array(n));
    let s = '';
    for (let i = 0; i < n; i++) s += ALPHABET[b[i] % ALPHABET.length];
    return s;
  }
  const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (x) => x.toString(16).padStart(2, '0')).join('');
  const clampStr = (s, max) => String(s ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
  const num = (v) => (Number.isFinite(v) ? v : null);

  function newSession(now) {
    return { id: uid(), startedAt: now, endedAt: null, pausedMs: 0, matches: [], phase: 'lobby', lobbySince: now, lobbyPausedMs: 0 };
  }
  function newRoom(code, now = Date.now()) {
    return {
      id: code,
      createdAt: now,
      profiles: Array.from({ length: SLOTS }, (_, i) => ({ name: `Jugador ${i + 1}`, binds: { chest: 'F8', undo: 'F7' } })),
      keys: Array.from({ length: SLOTS }, () => uid()), // claves para usar el móvil como mando (privadas)
      paused: false,
      pauseStartedAt: null,
      current: newSession(now),
      sessions: [],
      photos: Array(SLOTS).fill(null),                      // foto de perfil (data URL pequeña)
      playerHistory: Array.from({ length: SLOTS }, () => []), // historial personal cargado desde un archivo de perfil
      sessionsRev: 0, // cambia cuando cambia el historial archivado (para no reenviarlo siempre)
    };
  }

  const currentMatch = (room) => (room.current.phase === 'match' ? room.current.matches[room.current.matches.length - 1] : null);
  function activeElapsed(room, m, now) {
    let paused = m.pausedMs;
    if (room.paused && room.pauseStartedAt) paused += now - room.pauseStartedAt;
    return Math.max(0, now - m.start - paused);
  }

  const lastClick = new Map(); // roomId:slot -> ms (no se guarda)

  const actions = {
    chest(room, slot, msg, now) {
      if (room.paused) return 'La sesión está en pausa';
      const m = currentMatch(room);
      if (!m) return 'No hay ninguna partida en curso';
      const k = room.id + ':' + slot;
      if (now - (lastClick.get(k) || 0) < MIN_CLICK_GAP_MS) return null;
      lastClick.set(k, now);
      m.chests.push([slot, activeElapsed(room, m, now)]);
    },
    undo(room, slot) {
      const m = currentMatch(room);
      if (!m) return 'No hay ninguna partida en curso';
      for (let i = m.chests.length - 1; i >= 0; i--) if (m.chests[i][0] === slot) { m.chests.splice(i, 1); return; }
    },
    toggleMatch(room, slot, msg, now) {
      if (slot !== HOST) return 'Solo el perfil 1 (host) puede cambiar de partida';
      if (room.paused) return 'Quita la pausa antes de cambiar de partida';
      const s = room.current;
      if (s.phase === 'match') {
        const m = currentMatch(room);
        m.end = now; m.dur = activeElapsed(room, m, now);
        s.phase = 'lobby'; s.lobbySince = now; s.lobbyPausedMs = 0;
      } else {
        // la sesión empieza a contar con su primera partida: la preparación (invitar, esperar) no cuenta
        if (!s.matches.length) { s.startedAt = now; s.pausedMs = 0; }
        const prev = s.matches[s.matches.length - 1];
        const mm = prev ? Math.max(0, now - s.lobbySince - s.lobbyPausedMs) : null;
        s.matches.push({ id: uid(), n: s.matches.length + 1, start: now, end: null, dur: null, pausedMs: 0, mm, chests: [], excluded: false });
        s.phase = 'match';
      }
    },
    togglePause(room, slot, msg, now) {
      if (slot !== HOST) return 'Solo el perfil 1 (host) puede pausar';
      const s = room.current;
      if (!room.paused) { room.paused = true; room.pauseStartedAt = now; return; }
      const d = now - room.pauseStartedAt;
      s.pausedMs += d;
      if (s.phase === 'match') currentMatch(room).pausedMs += d; else s.lobbyPausedMs += d;
      room.paused = false; room.pauseStartedAt = null;
    },
    newSession(room, slot, msg, now) {
      if (slot !== HOST) return 'Solo el host puede cerrar la sesión';
      if (room.paused) actions.togglePause(room, slot, msg, now);
      if (room.current.phase === 'match') actions.toggleMatch(room, slot, msg, now);
      // keepHistory = misma táctica: las sesiones cerradas siguen contando en el histórico (media y tiempo estimado).
      // Si no, empieza un histórico en blanco; nada se borra: las sesiones cerradas quedan en el Historial y en los perfiles.
      const keep = !!msg.keepHistory;
      if (!keep) room.sessions.forEach((x) => { x.hist = false; });
      room.current.endedAt = now;
      room.current.hist = keep;
      if (msg.name) room.current.name = clampStr(msg.name, 60);
      if (room.current.matches.length) room.sessions.push(room.current);
      room.sessionsRev++;
      room.current = newSession(now);
    },
    exclude(room, slot, msg) {
      if (slot !== HOST) return 'Solo el host puede descartar partidas';
      const s = [room.current, ...room.sessions].find((x) => x.id === msg.sessionId);
      const m = s && s.matches.find((x) => x.id === msg.matchId);
      if (!m) return 'Partida no encontrada';
      m.excluded = !m.excluded;
      if (s !== room.current) room.sessionsRev++;
    },
    toggleHist(room, slot, msg) {
      if (slot !== HOST) return 'Solo el host puede cambiar esto';
      const s = room.sessions.find((x) => x.id === msg.sessionId);
      if (!s) return 'Sesión no encontrada';
      s.hist = s.hist === false;
      room.sessionsRev++;
    },
    deleteSession(room, slot, msg) {
      if (slot !== HOST) return 'Solo el host puede borrar sesiones';
      const i = room.sessions.findIndex((x) => x.id === msg.sessionId);
      if (i < 0) return 'Sesión no encontrada';
      room.sessions.splice(i, 1); room.sessionsRev++;
    },
    rename(room, slot, msg) {
      const name = clampStr(msg.name, 20);
      if (!name) return 'Nombre vacío';
      room.profiles[slot].name = name;
    },
    binds(room, slot, msg) {
      const b = msg.binds || {};
      room.profiles[slot].binds = { chest: clampStr(b.chest, 24) || 'F8', undo: clampStr(b.undo, 24) || 'F7' };
    },
    photo(room, slot, msg) {
      if (msg.photo === null) { room.photos[slot] = null; room.sessionsRev++; return; }
      if (!validPhoto(msg.photo)) return 'Imagen no válida';
      room.photos[slot] = msg.photo; room.sessionsRev++;
    },
    loadProfile(room, slot, msg) {
      const name = clampStr(msg.name, 20);
      if (name) room.profiles[slot].name = name;
      if (msg.binds) actions.binds(room, slot, { binds: msg.binds });
      if (validPhoto(msg.photo)) room.photos[slot] = msg.photo;
      const known = new Set([room.current.id, ...room.sessions.map((s) => s.id), ...room.playerHistory[slot].map((s) => s.id)]);
      let added = 0;
      for (const raw of (Array.isArray(msg.history) ? msg.history : []).slice(0, 300)) {
        const s = sanitizeSession(raw);
        if (!s || known.has(s.id)) continue;
        s.matches.forEach((m) => { m.chests = m.chests.filter((c) => c[0] === 0); });
        if (!s.matches.length) continue;
        room.playerHistory[slot].push(s); known.add(s.id); added++;
      }
      room.playerHistory[slot].sort((a, b) => a.startedAt - b.startedAt);
      room.sessionsRev++;
      return { info: `Perfil cargado${added ? ` con ${added} sesiones de historial` : ''}` };
    },
    import(room, slot, msg) {
      if (slot !== HOST) return 'Solo el host puede cargar datos';
      const incoming = Array.isArray(msg.sessions) ? msg.sessions.slice(0, 500) : null;
      if (!incoming) return 'Archivo no válido';
      const known = new Set([room.current.id, ...room.sessions.map((s) => s.id)]);
      let added = 0;
      for (const raw of incoming) {
        const s = sanitizeSession(raw);
        if (!s || known.has(s.id) || !s.matches.length) continue;
        s.hist = true; // cargar datos = añadirlos al histórico
        room.sessions.push(s); known.add(s.id); added++;
      }
      room.sessions.sort((a, b) => a.startedAt - b.startedAt);
      room.sessionsRev++;
      if (Array.isArray(msg.profiles) && room.current.matches.length === 0) {
        msg.profiles.slice(0, SLOTS).forEach((p, i) => { const n = clampStr(p && p.name, 20); if (n) room.profiles[i].name = n; });
      }
      return { info: `Cargadas ${added} sesiones` };
    },
  };

  const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  const validPhoto = (p) => typeof p === 'string' && p.length < 80000 && PHOTO_RE.test(p);

  function sanitizeSession(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const matches = (Array.isArray(raw.matches) ? raw.matches : []).slice(0, 2000).map((m, i) => {
      if (!m || num(m.start) === null || num(m.dur) === null) return null;
      const chests = (Array.isArray(m.chests) ? m.chests : []).slice(0, 5000)
        .filter((c) => Array.isArray(c) && Number.isInteger(c[0]) && c[0] >= 0 && c[0] < SLOTS && num(c[1]) !== null)
        .map((c) => [c[0], Math.max(0, c[1])]);
      return { id: clampStr(m.id, 32) || uid(), n: i + 1, start: m.start, end: num(m.end), dur: Math.max(0, m.dur), pausedMs: num(m.pausedMs) || 0, mm: num(m.mm), chests, excluded: !!m.excluded };
    }).filter(Boolean);
    return { id: clampStr(raw.id, 40) || uid(), name: clampStr(raw.name, 60) || undefined, startedAt: num(raw.startedAt) || Date.now(), endedAt: num(raw.endedAt), pausedMs: num(raw.pausedMs) || 0, matches, phase: 'lobby', lobbySince: 0, lobbyPausedMs: 0, imported: true };
  }

  /** Aplica una acción. Devuelve { error } , { info } o {}. */
  function apply(room, slot, msg, now = Date.now()) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= SLOTS) return { error: 'Perfil no válido' };
    const fn = Object.prototype.hasOwnProperty.call(actions, msg && msg.t) ? actions[msg.t] : null;
    if (!fn) return { error: 'Acción desconocida' };
    const res = fn(room, slot, msg, now);
    if (typeof res === 'string') return { error: res };
    return res || {};
  }

  /** Carga una sala guardada (localStorage) comprobando su forma. */
  function restore(raw, code) {
    if (!raw || raw.id !== code || !raw.current || !Array.isArray(raw.sessions)) return null;
    raw.sessionsRev = (raw.sessionsRev || 0) + 1;
    if (!Array.isArray(raw.photos)) raw.photos = Array(SLOTS).fill(null);
    if (!Array.isArray(raw.playerHistory)) raw.playerHistory = Array.from({ length: SLOTS }, () => []);
    return raw;
  }

  global.Engine = { SLOTS, HOST, randCode, uid, newRoom, apply, restore, currentMatch, ALPHABET, validPhoto };
})(window);
