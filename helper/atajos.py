"""
atajos-cofres — atajos de teclado globales para Fortnite Chest Tracker.

Ábrelo (doble clic en atajos-cofres.exe) y déjalo abierto mientras jugáis. Escucha
solo las dos teclas que tengas configuradas en la web (sumar cofre / deshacer),
aunque estés dentro del juego, y avisa a la web que tengas abierta en ESTE PC.

No necesita configuración: las teclas se eligen en la web (Ajustes y teclas).
Solo acepta conexiones de este mismo ordenador (127.0.0.1) y de páginas
alojadas en *.github.io o en localhost.
"""
import argparse
import json
import queue
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    from pynput import keyboard, mouse
except ImportError:
    sys.exit("Falta pynput:  pip install pynput")

PORT = 47800
ap = argparse.ArgumentParser(description="Atajos globales de Fortnite Chest Tracker")
ap.add_argument("--origin", action="append", default=[], help="origen extra permitido, p. ej. https://midominio.com")
args = ap.parse_args()
ALLOWED = [
    re.compile(r"^https://[a-z0-9-]+\.github\.io$"),
    re.compile(r"^http://(localhost|127\.0\.0\.1)(:\d+)?$"),
] + [re.compile("^" + re.escape(o.rstrip("/")) + "$") for o in args.origin]


def origin_ok(origin):
    return bool(origin) and any(p.match(origin) for p in ALLOWED)


# ---------------- estado ----------------
binds = {"chest": "F8", "undo": "F7"}
clients = []  # colas de los navegadores conectados
lock = threading.Lock()


def broadcast(action):
    with lock:
        targets = list(clients)
    for q in targets:
        q.put(action)
    print(("+1 cofre" if action == "chest" else "deshacer"), "·", time.strftime("%H:%M:%S"),
          "" if targets else "(no hay ninguna web conectada)")


# ---------------- servidor local ----------------
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def cors(self):
        origin = self.headers.get("Origin", "")
        if origin_ok(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        return origin_ok(origin)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def deny(self):
        self.send_response(403)
        self.end_headers()

    def do_GET(self):
        if self.path == "/ping":
            self.send_response(200)
            self.cors()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"ok":true,"app":"atajos-cofres"}')
            return
        if self.path != "/events":
            return self.deny()
        if not origin_ok(self.headers.get("Origin", "")):
            print("Conexión rechazada desde", self.headers.get("Origin") or "origen desconocido")
            return self.deny()
        self.send_response(200)
        self.cors()
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        q = queue.Queue()
        with lock:
            clients.append(q)
        print("Web conectada:", self.headers.get("Origin"))
        try:
            self.wfile.write(b": hola\n\n")
            self.wfile.flush()
            while True:
                try:
                    action = q.get(timeout=15)
                    self.wfile.write(("data: " + json.dumps({"action": action}) + "\n\n").encode())
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            with lock:
                if q in clients:
                    clients.remove(q)
            print("Web desconectada")

    def do_POST(self):
        if self.path != "/binds" or not origin_ok(self.headers.get("Origin", "")):
            return self.deny()
        length = min(int(self.headers.get("Content-Length") or 0), 1024)
        try:
            data = json.loads(self.rfile.read(length) or b"{}")
            new = {k: str(data.get(k, ""))[:24] for k in ("chest", "undo")}
        except (ValueError, AttributeError):
            self.send_response(400)
            self.cors()
            self.end_headers()
            return
        global binds
        if new != binds and all(new.values()):
            binds = new
            print(f"Teclas: +1 cofre = {binds['chest']}   deshacer = {binds['undo']}")
        self.send_response(204)
        self.cors()
        self.end_headers()


# ---------------- teclas ----------------
K = keyboard.Key
SPECIAL = {
    "Space": K.space, "Tab": K.tab, "CapsLock": K.caps_lock, "Enter": K.enter, "Backspace": K.backspace,
    "ShiftLeft": K.shift_l, "ShiftRight": K.shift_r, "ControlLeft": K.ctrl_l, "ControlRight": K.ctrl_r,
    "AltLeft": K.alt_l, "AltRight": K.alt_gr, "Insert": getattr(K, "insert", None), "Delete": K.delete,
    "Home": K.home, "End": K.end, "PageUp": K.page_up, "PageDown": K.page_down,
    "ArrowUp": K.up, "ArrowDown": K.down, "ArrowLeft": K.left, "ArrowRight": K.right,
    "Pause": getattr(K, "pause", None), "ScrollLock": getattr(K, "scroll_lock", None),
}
MOUSE = {"Mouse3": mouse.Button.middle, "Mouse4": getattr(mouse.Button, "x1", None), "Mouse5": getattr(mouse.Button, "x2", None)}
PUNCT = {"Backquote": "`", "Minus": "-", "Equal": "=", "BracketLeft": "[", "BracketRight": "]", "Backslash": "\\",
         "Semicolon": ";", "Quote": "'", "Comma": ",", "Period": ".", "Slash": "/"}


def matches_key(code, key):
    """Compara un KeyboardEvent.code del navegador con una tecla de pynput."""
    if not code:
        return False
    if code.startswith("F") and code[1:].isdigit():
        return key == getattr(K, code.lower(), object())
    if code in SPECIAL:
        return SPECIAL[code] is not None and key == SPECIAL[code]
    ch = getattr(key, "char", None)
    vk = getattr(key, "vk", None)
    if code.startswith("Numpad") and code[6:].isdigit():
        return vk == 96 + int(code[6:])
    if code.startswith("Key") and len(code) == 4:
        return (ch or "").lower() == code[3].lower() or vk == ord(code[3].upper())
    if code.startswith("Digit"):
        return ch == code[5:] or vk == ord(code[5:])
    if code in PUNCT:
        return ch == PUNCT[code]
    return False


pressed = set()


def on_press(key):
    for action in ("chest", "undo"):
        if matches_key(binds[action], key) and key not in pressed:
            pressed.add(key)
            broadcast(action)


def on_release(key):
    pressed.discard(key)


def on_click(x, y, button, is_pressed):
    if is_pressed:
        for action in ("chest", "undo"):
            b = MOUSE.get(binds[action])
            if b is not None and button == b:
                broadcast(action)


def main():
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        print(f"El puerto {PORT} está ocupado: ¿ya tienes atajos-cofres abierto?")
        input("Pulsa Enter para cerrar…")
        return
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    keyboard.Listener(on_press=on_press, on_release=on_release, daemon=True).start()
    mouse.Listener(on_click=on_click, daemon=True).start()
    print("=" * 56)
    print("  ATAJOS COFRES — déjalo abierto mientras jugáis")
    print("=" * 56)
    print("1. En la web: Ajustes y teclas -> activa 'Usar el programa de atajos'")
    print("2. Las teclas se configuran en la web.")
    print(f"Teclas actuales: +1 cofre = {binds['chest']}   deshacer = {binds['undo']}")
    print("Cierra esta ventana para salir.\n")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
