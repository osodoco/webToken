/* Perfiles: foto, guardar/cargar perfil (nombre, teclas, foto e historial) y descarga de datos de un jugador.
   Un archivo de perfil es un .fnct con kind "profile"; también se puede usar en "Comparar sesiones". */
'use strict';

// ---------- construir el archivo de perfil de un jugador ----------
// draft: valores que se ven en Ajustes aunque aún no se hayan pulsado «Guardar» (nombre, foto, teclas)
function profilePayload(slot, draft) {
  const p = room.profiles[slot];
  const fromRoom = allSessions().map((s) => ({
    id: s.id, name: s.name, startedAt: s.startedAt, endedAt: s.endedAt || serverNow(), pausedMs: s.pausedMs || 0,
    matches: s.matches.filter((m) => m.end).map((m) => ({ ...m, chests: m.chests.filter((c) => c[0] === slot).map((c) => [0, c[1]]) })),
  })).filter((s) => s.matches.length);
  const ids = new Set(fromRoom.map((s) => s.id));
  const previous = ((room.playerHistory && room.playerHistory[slot]) || []).filter((s) => !ids.has(s.id));
  return {
    app: 'fortnite-chest-tracker', v: 2, kind: 'profile', savedAt: Date.now(),
    name: (draft && draft.name) || p.name,
    binds: (draft && draft.binds) || p.binds,
    photo: draft && draft.photo !== undefined ? draft.photo : (room.photos && room.photos[slot]) || null,
    history: [...previous, ...fromRoom].sort((a, b) => a.startedAt - b.startedAt),
  };
}
async function downloadProfile(slot, askName, draft) {
  let fileName = (draft && draft.name) || room.profiles[slot].name;
  if (askName) {
    fileName = await askText('Nombre del archivo de perfil', fileName, 'Incluye nombre, foto, teclas y todo tu historial de cofres.');
    if (!fileName) return;
  }
  const payload = profilePayload(slot, draft);
  Stats.download(await Stats.encode(payload), fileName);
  toast(`Descargado «${fileName}» (${payload.history.reduce((a, s) => a + s.matches.length, 0)} partidas)`);
}
$('playerDlBtn').onclick = () => { if (typeof view === 'number') downloadProfile(view, false); };
$('profileSave').onclick = () => downloadProfile(me.slot, true, {
  name: $('nameInput').value.trim().slice(0, 20), binds: { ...draftBinds }, photo: draftPhoto,
});

// ---------- cargar un perfil ----------
let pendingProfile = null;
function profileMessage(data) {
  return { t: 'loadProfile', name: data.name, binds: data.binds, photo: data.photo, history: data.history };
}
async function pickProfile() {
  return new Promise((resolve) => {
    const input = $('profileInput');
    input.onchange = async () => {
      const f = input.files[0]; input.value = '';
      if (!f) return resolve(null);
      try {
        const data = await Stats.readFile(f);
        if (data.kind !== 'profile') throw new Error('Ese archivo es de una sala, no de un perfil');
        resolve(data);
      } catch (err) { toast(err.message || 'No se pudo leer el archivo', true); resolve(null); }
    };
    input.click();
  });
}
$('profileLoad').onclick = async () => {
  const data = await pickProfile();
  if (!data) return;
  act(profileMessage(data));
  $('settingsModal').classList.add('hidden');
};
$('slotProfileBtn').onclick = async () => {
  const data = await pickProfile();
  if (!data) return;
  pendingProfile = data;
  $('slotProfileName').textContent = `Perfil «${data.name || data.fileName}» listo: elige tu hueco para aplicarlo`;
};
// lo llama onState: en cuanto el jugador tiene perfil asignado, se aplica el perfil elegido
function applyPendingProfile() {
  if (pendingProfile && me.slot >= 0) { act(profileMessage(pendingProfile)); pendingProfile = null; $('slotProfileName').textContent = ''; }
}

// ---------- foto de perfil ----------
let draftPhoto; // undefined = sin cambios, null = quitar, string = nueva
function renderPhotoPreview() {
  const box = $('photoPreview'); box.textContent = '';
  const current = draftPhoto !== undefined ? draftPhoto : room.photos && room.photos[me.slot];
  box.style.cssText = `background:radial-gradient(circle at 35% 30%, #fff8, ${COLORS[me.slot]});--ring:${COLORS[me.slot]}`;
  if (current) box.append(el('img', { src: current, alt: '' }));
  else box.append((($('nameInput').value || pname(me.slot)).trim()[0] || '?').toUpperCase());
}
function openPhotoDraft() { draftPhoto = undefined; renderPhotoPreview(); }
function commitPhotoDraft() { if (draftPhoto !== undefined) act({ t: 'photo', photo: draftPhoto }); draftPhoto = undefined; }
$('nameInput').addEventListener('input', () => { if (!room.photos || !room.photos[me.slot]) renderPhotoPreview(); });
$('photoBtn').onclick = () => $('photoInput').click();
$('photoDel').onclick = () => { draftPhoto = null; renderPhotoPreview(); };
$('photoInput').onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { draftPhoto = await shrinkImage(f, 128); renderPhotoPreview(); }
  catch { toast('No se pudo leer la imagen', true); }
};
// recorta al centro y reduce a 128×128 JPEG para que pese poco (se envía a todos los de la sala)
function shrinkImage(file, size) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const cv = document.createElement('canvas'); cv.width = cv.height = size;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      let q = 0.85, out = cv.toDataURL('image/jpeg', q);
      while (out.length > 70000 && q > 0.3) { q -= 0.15; out = cv.toDataURL('image/jpeg', q); }
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('imagen')); };
    img.src = url;
  });
}
