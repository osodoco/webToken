/* Red P2P con PeerJS (WebRTC). El host abre la sala con un id fijo y los demás se conectan a él. */
'use strict';
(function (global) {
  const PREFIX = 'cofres-fn-v1-';
  const MAX_CLIENTS = 16;

  function peerOptions() {
    const opts = {
      debug: 1,
      config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] },
    };
    // Para pruebas con un servidor PeerJS propio: ?peer=localhost:9000
    const custom = new URLSearchParams(location.search).get('peer');
    if (custom && /^[\w.-]+:\d+$/.test(custom)) {
      const [host, port] = custom.split(':');
      Object.assign(opts, { host, port: +port, path: '/', secure: location.protocol === 'https:' });
    }
    return opts;
  }

  function publicState(room, you, includeSessions) {
    // los datos pesados (historial, fotos) solo se envían cuando cambian
    const { keys, sessions, photos, playerHistory, ...rest } = room;
    const heavy = includeSessions ? { sessions, photos, playerHistory } : { sessions: null, photos: null, playerHistory: null };
    return { t: 'state', now: Date.now(), room: { ...rest, ...heavy }, you };
  }

  // ---------------- HOST ----------------
  class HostNet {
    constructor(code, room, clientId, handlers) {
      this.code = code; this.room = room; this.clientId = clientId; this.h = handlers;
      this.clients = new Map(); // peerId -> { conn, clientId, controllerSlot, sentRev }
      this.occupants = [clientId, null, null, null];
      this.isHost = true;
    }
    start() {
      const peer = new Peer(PREFIX + this.code, peerOptions());
      this.peer = peer;
      peer.on('open', () => { this.h.onStatus('online'); this.emitLocal(); });
      peer.on('connection', (conn) => this.accept(conn));
      peer.on('disconnected', () => { this.h.onStatus('reconnecting'); setTimeout(() => !peer.destroyed && peer.reconnect(), 1500); });
      peer.on('error', (e) => {
        if (e.type === 'unavailable-id') this.h.onFatal('Esta sala ya está abierta como host en otra pestaña o dispositivo.');
        else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error') this.h.onStatus('reconnecting');
        else console.warn('PeerJS', e.type, e);
      });
      this.emitLocal();
    }
    accept(conn) {
      if (this.clients.size >= MAX_CLIENTS) { conn.on('open', () => conn.close()); return; }
      const c = { conn, clientId: null, controllerSlot: -1, sentRev: -1 };
      conn.on('open', () => this.clients.set(conn.peer, c));
      conn.on('data', (msg) => this.handle(c, msg));
      const drop = () => {
        if (!this.clients.has(conn.peer)) return;
        this.clients.delete(conn.peer);
        const stillThere = [...this.clients.values()].some((o) => o.clientId === c.clientId);
        const i = this.occupants.indexOf(c.clientId);
        if (i > 0 && !stillThere) { this.occupants[i] = null; this.changed(false); }
      };
      conn.on('close', drop); conn.on('error', drop);
    }
    slotOf(c) { const i = this.occupants.indexOf(c.clientId); return i; }
    reply(c, o) { try { c.conn.open && c.conn.send(o); } catch (e) { console.warn(e); } }
    handle(c, msg) {
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
      if (msg.t === 'hello') {
        c.clientId = String(msg.clientId || '').slice(0, 64) || Engine.uid();
        if (c.clientId === this.clientId) c.clientId += '-dup'; // nadie puede hacerse pasar por el host
        const ctl = msg.controller;
        if (ctl && Number.isInteger(ctl.slot) && this.room.keys[ctl.slot] && ctl.key === this.room.keys[ctl.slot]) c.controllerSlot = ctl.slot;
        else if (ctl) this.reply(c, { t: 'error', msg: 'El código QR del mando ya no es válido. Genera uno nuevo.' });
        return this.sendState(c);
      }
      if (!c.clientId) return;
      if (msg.t === 'claim') {
        const want = msg.slot;
        if (!Number.isInteger(want) || want < 1 || want >= Engine.SLOTS) return this.reply(c, { t: 'error', msg: 'El perfil 1 es del host' });
        const holder = this.occupants[want];
        const online = holder && [...this.clients.values()].some((o) => o.clientId === holder);
        if (holder && holder !== c.clientId && online) return this.reply(c, { t: 'error', msg: 'Ese perfil ya está ocupado' });
        const cur = this.slotOf(c);
        if (cur > 0) this.occupants[cur] = null;
        this.occupants[want] = c.clientId;
        return this.changed(false);
      }
      if (msg.t === 'release') { const cur = this.slotOf(c); if (cur > 0) this.occupants[cur] = null; return this.changed(false); }
      if (msg.t === 'action' && msg.a && typeof msg.a === 'object') {
        let slot = this.slotOf(c);
        if (slot < 0 && c.controllerSlot >= 0 && ['chest', 'undo'].includes(msg.a.t)) slot = c.controllerSlot;
        if (slot < 0) return this.reply(c, { t: 'error', msg: 'Elige un perfil primero' });
        const out = Engine.apply(this.room, slot, msg.a);
        if (out.error) this.reply(c, { t: 'error', msg: out.error });
        else { if (out.info) this.reply(c, { t: 'info', msg: out.info }); this.changed(true); }
      }
    }
    // acciones del propio host
    send(msg) {
      if (msg.t !== 'action') return;
      const out = Engine.apply(this.room, 0, msg.a);
      if (out.error) this.h.onError(out.error);
      else { if (out.info) this.h.onInfo(out.info); this.changed(true); }
    }
    youFor(c) {
      const slot = this.slotOf(c);
      return { slot, key: slot >= 0 ? this.room.keys[slot] : null, controllerSlot: c.controllerSlot, host: false };
    }
    sendState(c) {
      const include = c.sentRev !== this.room.sessionsRev;
      c.sentRev = this.room.sessionsRev;
      const st = publicState(this.room, this.youFor(c), include);
      st.occupied = this.occupied();
      this.reply(c, st);
    }
    occupied() {
      const onlineIds = new Set([...this.clients.values()].map((o) => o.clientId));
      return this.occupants.map((id, i) => i === 0 || (!!id && onlineIds.has(id)));
    }
    emitLocal() {
      const st = publicState(this.room, { slot: 0, key: this.room.keys[0], controllerSlot: -1, host: true }, true);
      st.occupied = this.occupied();
      this.h.onState(st);
    }
    changed(persist) {
      if (persist) this.h.onPersist(this.room);
      this.emitLocal();
      for (const c of this.clients.values()) if (c.clientId) this.sendState(c);
    }
    destroy() { this.peer && this.peer.destroy(); }
  }

  // ---------------- INVITADO ----------------
  class GuestNet {
    constructor(code, clientId, handlers, controller) {
      this.code = code; this.clientId = clientId; this.h = handlers; this.controller = controller || null;
      this.heavy = { sessions: [], photos: [], playerHistory: [[], [], [], []] }; this.isHost = false; this.conn = null; this.retry = null; this.ever = false;
    }
    start() {
      const peer = new Peer(peerOptions());
      this.peer = peer;
      peer.on('open', () => this.connect());
      peer.on('disconnected', () => setTimeout(() => !peer.destroyed && peer.reconnect(), 1500));
      peer.on('error', (e) => {
        if (e.type === 'peer-unavailable') {
          this.h.onStatus(this.ever ? 'host-away' : 'not-found');
          this.scheduleRetry();
        } else if (['network', 'server-error', 'socket-error'].includes(e.type)) this.h.onStatus('reconnecting');
        else console.warn('PeerJS', e.type, e);
      });
    }
    scheduleRetry() { clearTimeout(this.retry); this.retry = setTimeout(() => this.connect(), 3000); }
    connect() {
      if (this.peer.destroyed || this.peer.disconnected) return this.scheduleRetry();
      if (this.conn && this.conn.open) return;
      this.h.onStatus('connecting');
      const conn = this.peer.connect(PREFIX + this.code, { reliable: true });
      this.conn = conn;
      const timeout = setTimeout(() => { if (!conn.open) { conn.close(); this.scheduleRetry(); } }, 12000);
      conn.on('open', () => {
        clearTimeout(timeout); this.ever = true;
        this.h.onStatus('online');
        conn.send({ t: 'hello', clientId: this.clientId, controller: this.controller });
      });
      conn.on('data', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'state') {
          if (Array.isArray(msg.room.sessions)) this.heavy = { sessions: msg.room.sessions, photos: msg.room.photos || [], playerHistory: msg.room.playerHistory || [[], [], [], []] };
          Object.assign(msg.room, this.heavy);
          this.h.onState(msg);
        } else if (msg.t === 'error') this.h.onError(String(msg.msg));
        else if (msg.t === 'info') this.h.onInfo(String(msg.msg));
      });
      conn.on('close', () => { clearTimeout(timeout); if (this.conn === conn) { this.h.onStatus('host-away'); this.scheduleRetry(); } });
    }
    send(msg) {
      if (this.conn && this.conn.open) this.conn.send(msg);
      else this.h.onError('Sin conexión con el host');
    }
    destroy() { clearTimeout(this.retry); this.peer && this.peer.destroy(); }
  }

  global.Net = { HostNet, GuestNet, PREFIX };
})(window);
