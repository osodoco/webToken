/* Cálculos compartidos: curva media, salida recomendada (histórica + ritmo en vivo),
   resúmenes para comparar y formato de archivo .fnct. */
'use strict';
(function (global) {
  const BIN = 30000;             // tramos de 30 s para la curva media
  const MIN_MATCHES = 3;         // partidas terminadas necesarias para recomendar
  const DEFAULT_MM = 75000;      // matchmaking supuesto si aún no hay datos
  const WINDOW = 120000;         // ventana para medir el ritmo en vivo (2 min)
  const STEP = 15000;

  const perMin = (n, ms) => (ms > 0 ? n / (ms / 60000) : 0);
  const chestsOf = (m, who) => (who === 'global' ? m.chests : m.chests.filter((c) => c[0] === who));
  const validMatches = (sessions) => sessions.flatMap((s) => s.matches.filter((m) => m.end && !m.excluded && m.dur > 0));

  /**
   * Curva media de cofres acumulados (condicionada a las partidas que seguían vivas en cada tramo)
   * y momento óptimo para salir: el T que maximiza cofres(T) / (T + M).
   */
  function estimateFrom(matches, who = 'global') {
    const ms = matches.filter((m) => m.end && !m.excluded && m.dur > 0);
    const mmList = matches.filter((m) => !m.excluded && m.mm != null).map((m) => m.mm);
    const M = mmList.length ? mmList.reduce((a, b) => a + b, 0) / mmList.length : DEFAULT_MM;
    const res = { ready: false, n: ms.length, M, mmMeasured: mmList.length > 0, curve: [] };
    if (!ms.length) return res;
    const bins = Math.ceil(Math.max(...ms.map((m) => m.dur)) / BIN);
    const counts = new Array(bins).fill(0);
    for (const m of ms) for (const c of chestsOf(m, who)) { const k = Math.floor(c[1] / BIN); if (k < bins) counts[k]++; }
    let cum = 0, best = null;
    for (let k = 0; k < bins; k++) {
      const alive = ms.filter((m) => m.dur > k * BIN).length;
      if (!alive) break;
      cum += counts[k] / alive;
      const T = (k + 1) * BIN;
      res.curve.push({ t: T, c: cum, alive });
      if (alive >= 2) { const v = cum / (T + M); if (!best || v > best.v) best = { v, T, c: cum }; }
    }
    if (best && ms.length >= MIN_MATCHES) {
      Object.assign(res, { ready: true, T: best.T, expected: best.c, longRate: best.v * 60000 });
      res.lostInMM = res.longRate * (M / 60000);
    }
    return res;
  }

  /** Cofres esperados acumulados en el instante t (interpolación lineal de la curva media). */
  function curveAt(e, t) {
    if (t <= 0 || !e.curve.length) return 0;
    let prev = { t: 0, c: 0 };
    for (const p of e.curve) {
      if (t <= p.t) return prev.c + ((p.c - prev.c) * (t - prev.t)) / (p.t - prev.t);
      prev = p;
    }
    return prev.c;
  }

  /** Ritmo esperado (cofres/min) en los próximos 2 minutos a partir de t, según el historial. */
  function marginal(e, t) {
    const end = e.curve.length ? e.curve[e.curve.length - 1].t : 0;
    const w = Math.min(WINDOW, end - t);
    if (w < BIN) return 0;
    return (curveAt(e, t + w) - curveAt(e, t)) / (w / 60000);
  }

  /**
   * Recomendación en vivo. Combina:
   *  - El óptimo histórico T*: a partir de ahí la media ya no compensa frente a una partida nueva,
   *    por bien que vaya esta (un buen ritmo nunca alarga T*).
   *  - El ritmo real de los últimos 2 min comparado con lo que suele pasar en ese tramo (factor k ≤ 1).
   *    Si con ese ritmo lo que queda por sacar baja de lo que rinde una partida nueva (R), toca salir antes.
   */
  function live(e, chestTimes, elapsed) {
    if (!e.ready) return null;
    const R = e.longRate;
    const out = { T: e.T, Tstatic: e.T, R, k: 1, liveRate: null, histRate: null, early: false };
    if (elapsed >= WINDOW) {
      const got = chestTimes.filter((t) => t > elapsed - WINDOW && t <= elapsed).length;
      const exp = curveAt(e, elapsed) - curveAt(e, elapsed - WINDOW);
      out.liveRate = perMin(got, WINDOW);
      out.histRate = perMin(exp, WINDOW);
      // +1 suaviza el ruido con pocos cofres; solo se ajusta a la baja
      out.k = Math.min(1, (got + 1) / (exp + 1));
    }
    if (out.k < 1) {
      for (let t = elapsed; t < e.T; t += STEP) {
        if (out.k * marginal(e, t) < R) { out.T = Math.max(t, elapsed); out.early = true; break; }
      }
    }
    out.nowMarginal = out.k * marginal(e, elapsed);
    return out;
  }

  /** Resumen de un conjunto de sesiones (para comparar archivos o jugadores). */
  function summarize(sessions, who = 'global') {
    const ms = validMatches(sessions);
    const chests = ms.reduce((a, m) => a + chestsOf(m, who).length, 0);
    const time = ms.reduce((a, m) => a + m.dur, 0);
    const mm = ms.map((m) => m.mm).filter((x) => x != null);
    const totalTime = sessions.reduce((a, s) => {
      const own = s.matches.filter((m) => m.end && !m.excluded);
      if (s.endedAt && s.startedAt) return a + Math.max(0, s.endedAt - s.startedAt - (s.pausedMs || 0));
      return a + own.reduce((x, m) => x + m.dur + (m.mm || 0), 0);
    }, 0);
    return {
      sessions: sessions.filter((s) => s.matches.length).length, matches: ms.length, chests, time, totalTime,
      cpm: perMin(chests, time), avgPerMatch: ms.length ? chests / ms.length : 0,
      avgDur: ms.length ? time / ms.length : 0, avgMM: mm.length ? mm.reduce((a, b) => a + b, 0) / mm.length : null,
      est: estimateFrom(ms, who),
    };
  }

  // ---------- tiempo hasta el token ----------
  // Cada cofre es un intento independiente con probabilidad p = 1/N. El token se comparte en el escuadrón.
  const TOKEN_ODDS = 137500;     // orientativo (guías de la comunidad); sube en las Horas del Tesoro
  const lnMiss = (N) => Math.log1p(-1 / N);                       // ln(1 - p)
  const chestsForProb = (q, N) => Math.log(1 - q) / lnMiss(N);    // cofres para llegar a probabilidad q
  const probAfter = (n, N) => 1 - Math.exp(n * lnMiss(N));        // probabilidad tras n cofres
  // probabilidad de token en una sesión: normMin minutos a 1/N y boostMin minutos a 1/boostN, con `rate` cofres/min
  const probInSession = (rate, normMin, N, boostMin = 0, boostN = N) =>
    1 - Math.exp(rate * (normMin * lnMiss(N) + boostMin * lnMiss(boostN)));
  // cofres/min reales: incluye la cola entre partidas (mm medio, o DEFAULT_MM si no hay datos)
  function effectiveRate(sum, withQueue = true) {
    if (!sum.matches || !sum.chests) return 0;
    const t = sum.time + (withQueue ? sum.matches * (sum.avgMM != null ? sum.avgMM : DEFAULT_MM) : 0);
    return t > 0 ? sum.chests / (t / 60000) : 0;
  }

  // ---------- archivo .fnct ----------
  // "FNCT" | versión (1 byte) | compresión (1 byte: 1 = gzip) | JSON
  // JSON: { kind: "room", name, sessions } o { kind: "profile", name, binds, photo, history }
  const MAGIC = [0x46, 0x4e, 0x43, 0x54];
  async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
  async function encode(payload) {
    let body = new TextEncoder().encode(JSON.stringify(payload)), gz = 0;
    if ('CompressionStream' in global) { body = await pipe(body, new CompressionStream('gzip')); gz = 1; }
    const out = new Uint8Array(6 + body.length); out.set(MAGIC); out[4] = 1; out[5] = gz; out.set(body, 6);
    return out;
  }
  async function decode(buf) {
    if (!MAGIC.every((b, i) => buf[i] === b) || buf[4] !== 1) throw new Error('No es un archivo .fnct válido');
    let body = buf.slice(6);
    if (buf[5] === 1) body = await pipe(body, new DecompressionStream('gzip'));
    const data = JSON.parse(new TextDecoder().decode(body));
    if (!data || typeof data !== 'object') throw new Error('Archivo vacío');
    data.kind = data.kind === 'profile' ? 'profile' : 'room';
    return data;
  }
  async function readFile(file) {
    const data = await decode(new Uint8Array(await file.arrayBuffer()));
    data.fileName = file.name.replace(/\.fnct$/i, '').slice(0, 60);
    data.dataset = data.kind === 'profile' ? (Array.isArray(data.history) ? data.history : []) : (Array.isArray(data.sessions) ? data.sessions : []);
    return data;
  }
  function download(bytes, fileName) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    a.download = fileName.replace(/[\\/:*?"<>|]+/g, '_') + '.fnct';
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  global.Stats = { BIN, MIN_MATCHES, WINDOW, perMin, chestsOf, estimateFrom, curveAt, marginal, live, summarize, TOKEN_ODDS, chestsForProb, probAfter, probInSession, effectiveRate, encode, decode, readFile, download };
})(window);
