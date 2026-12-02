# Fortnite Chest Tracker · Optimizador de token pirata

Web para contar en tiempo real los cofres que abre el squad. Es una página estática alojada en **GitHub Pages**: no tiene servidor propio, no hay que arrancar nada y no hace falta un PC encendido aparte del que usáis para jugar.

## Cómo funciona
- **Crear sala**: quien la crea es el **host** (perfil 1). La sala se guarda en su navegador.
- **Unirse**: escribe el código de 6 caracteres o abre el enlace de invitación (también puedes pegar el enlace entero en la casilla del código).
- Los navegadores se conectan **directamente entre ellos** (WebRTC). El servicio público gratuito de PeerJS solo se usa para que se encuentren al principio; los datos de la partida no pasan por ahí.
- **El host tiene que tener la web abierta mientras jugáis**. Puede estar en segundo plano o minimizada. Si la cierra, los demás ven «El host se ha desconectado» y se reconectan solos cuando la vuelve a abrir, sin perder datos.

## Publicarla en GitHub Pages (una sola vez, unos 5 minutos)
1. Entra en github.com → **New repository** → ponle un nombre (por ejemplo `cofres`) → **Public** → **Create repository**.
2. En el repositorio vacío pulsa **uploading an existing file** y arrastra **todo el contenido** de esta carpeta (`index.html`, `css/`, `js/`, `vendor/`, `fonts/`, `helper/`, `.github/`, `README.md`). La carpeta `.github` está oculta en Windows: actívalo en el Explorador con *Vista → Mostrar → Elementos ocultos*. Pulsa **Commit changes**.
3. Ve a **Settings → Pages** → en *Build and deployment* elige **Deploy from a branch** → rama **main** y carpeta **/ (root)** → **Save**.
4. Espera 1 o 2 minutos. La web quedará en `https://TU-USUARIO.github.io/cofres/`.

Para actualizarla, sube los archivos nuevos de la misma forma: GitHub Pages se actualiza solo.

## Contar cofres mientras juegas
Con el juego en primer plano el navegador no puede leer el teclado. Esto no se puede saltar desde una web: es una protección de los navegadores para que ninguna página pueda registrar lo que escribes en otras aplicaciones. Hay dos opciones:

### 1. El móvil como mando (sin instalar nada)
En **Ajustes y teclas** aparece un QR. Al escanearlo con el móvil se abre un botón gigante que suma cofres a tu perfil. El móvil vibra al pulsar y la pantalla no se apaga mientras lo usas. Cada perfil tiene su propio QR con una clave secreta, así que nadie puede sumar en el perfil de otro.

### 2. Atajos de teclado en el PC (programa opcional, Windows)
`atajos-cofres.exe` lee **solo las dos teclas que elijas en la web**, aunque estés dentro del juego, y se lo dice a la web abierta en ese mismo PC.

**Generar el .exe** (una vez; lo compila GitHub, no necesitas Python):
- En el repositorio: **Actions** → *Compilar atajos-cofres.exe* → **Run workflow**. Si te pide activar Actions, acéptalo.
- A los 2 o 3 minutos estará en **Releases** (columna derecha del repositorio). El botón «Descargar atajos-cofres.exe» de la web lleva directamente ahí.

**Usarlo**: abre el .exe, déjalo abierto, y en la web ve a **Ajustes y teclas** → marca **Usar el programa de atajos**. Arriba aparecerá «Atajos globales activos».

Es normal que salgan estos avisos:
- Windows SmartScreen («Windows protegió tu PC») porque el .exe no está firmado: *Más información → Ejecutar de todas formas*.
- Algunos antivirus desconfían de cualquier programa que lea teclas. El código fuente está en `helper/atajos.py` por si quieres revisarlo.
- Chrome o Edge pueden preguntar si la web puede «acceder a dispositivos de tu red local»: hay que permitirlo, porque es como habla con el programa (solo en `127.0.0.1`, tu propio PC).

El programa solo acepta conexiones desde tu propio PC y desde webs alojadas en `*.github.io` o `localhost`. No envía nada a internet.

## Datos, sesiones y perfiles
- Los datos viven en el navegador del host. Usad **Guardar datos** de vez en cuando: pide un **nombre de sesión** (por ejemplo `tactica-norte`), que será el nombre del archivo `.fnct` y el que aparezca al comparar.
- **Cargar datos** (host) añade al histórico de la sala las sesiones de un archivo. También sirve para pasar la sala a otro PC.
- **Perfil de jugador** (en *Ajustes y teclas*): foto, nombre, teclas y todo tu historial de cofres. **Guardar mi perfil** lo descarga y **Cargar perfil** (o *Cargar mi perfil guardado* al elegir hueco) lo aplica en cualquier sala. Tu historial personal se suma a tu curva media en tu vista de perfil, pero no a la del equipo.
- **Descargar datos del jugador**: en la vista de cualquier perfil hay un botón para bajar sus datos (el mismo formato que un perfil).

## Sesiones y tácticas
- **La sesión empieza con la primera partida**, no al crear la sala. El tiempo de invitar a los amigos, esperar o hacer una pausa antes de empezar no cuenta. Hasta entonces pone «sesión sin empezar».
- **Cerrar sesión y empezar otra** (host): pide un nombre, **descarga un archivo `.fnct`** con los datos de esa táctica y abre una sesión nueva. Si hay una partida en curso, la termina.
  - Por defecto la sesión nueva empieza con el **histórico en blanco**: la media y el tiempo estimado se calculan solo con las partidas nuevas, como para probar una táctica distinta.
  - Si marcas **«Es la misma táctica»**, las sesiones cerradas siguen sumando al histórico.
  - **No se borra nada.** Las sesiones cerradas quedan en *Historial* (marcadas «fuera del histórico»), y los datos de cada jugador se conservan: al descargar el perfil de un jugador salen todas las sesiones de la sala. Solo el host puede borrar una sesión, con «Borrar sesión».
  - En *Historial*, el host puede **«Volver a contar en el histórico»** una sesión antigua (o dejar de contarla) cuando quiera.
- **Cargar datos** (host) siempre añade las sesiones al histórico.

## Comparar sesiones
- Desde el inicio, **Comparar sesiones**, o desde *Historial* → *Comparar sesiones guardadas*. No hace falta sala ni conexión.
- Carga varios `.fnct`, de sala o de jugador. Cada archivo es una columna y se llama como el archivo. Verás una tabla resumen (★ = mejor valor), barras de cofres totales, cofres/min, partidas y horas de sesión, y las **medias históricas superpuestas con la salida recomendada de cada una**.
- Dentro de la sala, bajo la gráfica de la partida actual, **＋ Cargar sesiones para comparar medias** deja elegir uno o varios `.fnct` (hasta 8) y dibuja la media histórica y la salida recomendada de cada uno, con su nombre. Es solo para ti: no cambia los datos de la sala ni el tiempo estimado. En la vista de un jugador usa la curva de ese jugador. Con ✕ se quita una referencia. Así puedes tener una sesión «congelada» de base y probar una táctica nueva contra ella.
- No confundir con **Cargar datos** (solo host): ese sí añade las sesiones al historial de la sala y cuenta para el tiempo estimado.

## Tiempo estimado en partida
Combina dos cosas:
1. **El óptimo histórico T\***. Con la curva media de cofres acumulados (tramos de 30 s, contando solo las partidas que seguían vivas) y el matchmaking medio M, T\* es el minuto que maximiza `cofres(T) / (T + M)`, es decir, el rendimiento de una partida nueva contando la cola (R, cofres/min). A partir de T\*, lo que suele quedar por sacar rinde menos que empezar otra, **por buen ritmo que llevéis**: un buen ritmo nunca alarga la recomendación.
2. **El ritmo real**. Se comparan los cofres de los últimos 2 minutos con lo que suele pasar en ese mismo tramo (factor k, como mucho 1). Si con ese ritmo lo que queda por sacar (`k × ritmo histórico de los próximos 2 min`) cae por debajo de R, la salida se adelanta, y si ya ha caído, «¡A OTRA!».

La cuenta atrás es la menor de las dos. El tiempo de bus y aterrizaje ya está dentro de la curva (los primeros tramos tienen pocos cofres) y la cola está en M, así que la fórmula no puede recomendar quedarse un tiempo absurdamente corto. Necesita 3 partidas terminadas.


### Tiempo para conseguir el token

Al comparar sesiones aparece el panel **Tiempo para conseguir el token**. Cada cofre se trata como un intento independiente con probabilidad 1/N (por defecto 1 entre 137.500, dato orientativo de la comunidad; en las Horas del Tesoro se puede poner 1 entre 68.750 o cualquier valor). Con el ritmo de cada sesión (cofres/min reales contando la cola, o solo en partida) se calcula:

- Cuántos cofres y cuánto tiempo hacen falta para tener un **1 %, 10 %, 50 % y 90 %** de probabilidad.
- La **probabilidad de conseguirlo en una sesión** de X horas, con la opción de indicar cuántas de esas horas son «hora de poder» y su probabilidad.
- Una gráfica de probabilidad frente al tiempo, con esos cuatro puntos marcados.

El token se comparte en el escuadrón, así que cuentan los cofres de los cuatro. Los ajustes se guardan en el navegador.

## Si alguien no consigue conectarse
- Comprobad que el host tiene la web abierta y que el código es correcto.
- Algunas redes muy restrictivas (wifi de universidad o empresa, algunos datos móviles) bloquean las conexiones directas entre navegadores. Probad con otra red. Si os pasa a menudo, se puede añadir un servidor TURN.

## Probarla en local
Cualquier servidor estático vale, por ejemplo `python -m http.server 8080` dentro de esta carpeta, y después abre `http://localhost:8080`.

## Formato `.fnct`
`"FNCT"` + versión (1 byte) + compresión (1 byte, 1 = gzip) + JSON. El JSON tiene `kind: "room"` (sesiones del equipo) o `kind: "profile"` (nombre, teclas, foto e historial del jugador).

## Estructura
- `index.html`, `css/style.css`: interfaz.
- `js/engine.js`: reglas de la sala (lo que antes hacía el servidor; ahora lo ejecuta el host).
- `js/net.js`: conexión P2P (host e invitados).
- `js/stats.js`: curva media, salida recomendada (histórica y en vivo), resúmenes y formato `.fnct`.
- `js/app.js`: sala, estadísticas, gráficas, resumen, guardar y cargar, mando y atajos.
- `js/compare.js`: modo comparar sesiones.
- `js/profiles.js`: foto, guardar y cargar perfil, y descarga de datos de un jugador.
- `vendor/`: PeerJS, Chart.js y el generador de QR (copias locales).
- `helper/atajos.py` y `.github/workflows/atajos-exe.yml`: el programa de atajos y su compilación automática.


> **Actualizar la web:** al subir una versión nueva, cambia el `?v=...` de los `<link>` y `<script>` de `index.html` (por ejemplo a la fecha). Así el navegador no se queda con archivos viejos de la caché.
