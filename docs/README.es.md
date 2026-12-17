# Antigravity Suite

[简体中文](../README.md) · [English](README.en.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español**

> **Mejora Google Antigravity en macOS y Windows: interfaz bilingüe al instante, alertas en el Dock al cambiar de ventana, control remoto ultrarrápido con tarjetas de preguntas y permisos, y compactación preventiva sin congelamientos.**
> **Se carga solo en memoria en tiempo de ejecución — nunca altera el paquete oficial ni las firmas de Apple, resiste actualizaciones oficiales y se desactiva al instante.**

<p align="center">
  <img src="../assets/mac-preview.png" alt="Vista previa de escritorio en macOS de Antigravity Suite" width="100%">
</p>
<p align="center"><sub>Vista general: cambio rápido de chats, anillo de contexto y cuotas, barra de atajos y navegador flotante</sub></p>

Acceso rápido: [Funciones clave](#funciones-clave) · [Instalación en 1 minuto](#instalación-en-1-minuto-macos) · [Comandos y desinstalación](#comandos-diarios-y-desinstalación) · [Principios de seguridad](#principios-de-seguridad) · [Notas avanzadas](#notas-avanzadas-y-para-desarrolladores)

---

## Funciones clave

### 1. 🇨🇳 Cambio instantáneo chino simplificado / inglés (sin gastar cuota)

- Traduce menús, diálogos, errores, bloques Thinking y títulos automáticos en inglés mediante caché local, **sin consumir tokens del modelo**.
- En modo chino, la opción **Guardar automáticamente títulos en chino** viene activada por defecto (configurable en **`⚙️` → `🌐 Language & Appearance`**): traduce y guarda los resúmenes en inglés como título oficial para sincronizar escritorio, búsqueda y móvil, sin sobrescribir ni traducir títulos renombrados manualmente (incluidos títulos en inglés).
- Mantiene abiertos los bloques Thinking que estés leyendo ante nuevos mensajes.
- Cambia de idioma en cualquier momento desde **`⚙️` → `🌐 Language & Appearance`** sin reiniciar.

### 2. 🔔 Alertas de no leídos y estado en el Dock de macOS

> **Trabaja en otras apps sin volver a cada rato: un vistazo al icono del Dock muestra si sigue generando, si ya respondió o si espera confirmación.**

<p align="center">
  <img src="../assets/dock-preview.jpg" alt="Vista real de notificaciones en el Dock de macOS" width="86%">
</p>

| Estado | Insignia superior | Cápsula inferior (UI real) | Significado |
| :--- | :--- | :--- | :--- |
| Generando sin nuevos no leídos | — | 🔵 `Working` / `生成中` | Ejecutándose en segundo plano |
| Respuestas nuevas completadas | 🔵 Contador azul | 🔵 `Unread` / `新回复` | Sincronizado y deduplicado entre ventanas |
| Acción o tarjeta esperando clic | 🔴 Contador rojo | 🔴 `Approve` / `待审批` | Requiere tu aprobación manual |
| Comando de alto riesgo detectado | 🔴 Alerta roja | 🚨 `High Risk` / `高危待批` | Máxima prioridad hasta resolverlo |

- **Limpia al volver, conserva lo pendiente**: Al regresar a la ventana borra los avisos azules y mantiene los rojos hasta atenderlos (o usa el modo solo insignia en **`⚙️` → `🌐 Language & Appearance`**).
- **Ayudante con firma propia (`macOS 13.0+`)**: Usa la app auxiliar **`AntigravityDockOverlay.app`** para conservar el permiso de Accesibilidad entre reinicios y actualizaciones de la app oficial. Pulsa **Grant Access** en **`⚙️` → `🌐 Language & Appearance`** y marca **`AntigravityDockOverlay`** en Ajustes del Sistema → Accesibilidad (si no aparece en la lista, pulsa **Reveal in Finder** abajo y arrástrala, o usa **Copy App Path** y pégala con `⌘⇧G`; si tras actualizar el ayudante una entrada previa deja de responder, selecciónala, pulsa `-` para quitarla y vuelve a arrastrarla) y pruébalo al instante con **Test Alert**.
- **Lanzador mejorado en el Dock con un clic (sin parches)**: Desde **`⚙️` → `🌐 Language & Appearance`** → **macOS Dock Enhanced Launcher** puedes generar, actualizar, localizar en Finder o quitar del Dock (eliminando también el paquete en `~/Applications`) el lanzador `Antigravity 增强启动器.app` con insignia morada (también disponible con `ag-context-meter install-launcher`).

### 3. 📱 Control remoto ultrarrápido desde móvil o PC (mucho más rápido que el oficial)

> **Supervisa avances, responde y pulsa tarjetas desde cualquier lugar: conexión en milisegundos por Wi-Fi local y túnel cifrado automático fuera de casa.**

<p align="center">
  <img src="../assets/mobile-preview.jpg" alt="Vista previa del control remoto móvil PWA" width="88%">
</p>

- **Escanea y úsalo como app nativa**: Escanea el QR en **`📱 Remote`** y añádelo a tu pantalla de inicio para usarlo a pantalla completa con deslizamiento entre chats, envío de imágenes/archivos, notificaciones Web Push y contador en el icono (con opción para ocultar el contenido).
- **Cambio de conversación instantáneo**: Conexión LAN directa y caché inteligente para saltar entre historiales largos sin esperas y sin interrumpir las tareas activas en el Mac.
- **Responde tarjetas de preguntas y permisos desde el móvil**: Pulsa opciones únicas, múltiples, respuestas personalizadas o solicitudes de permiso directamente desde el teléfono — las tarjetas normales se pliegan por defecto en una barra compacta para leer antes el historial (conservando borradores al plegar/desplegar), mientras que las aprobaciones de alto riesgo se abren por defecto con opción de plegado manual — **incluso si tu ordenador está viendo otra conversación distinta**.
- **Espacios de trabajo, proyectos y chats independientes**: Agrupa y reordena proyectos (plegando automáticamente proyectos vacíos o inactivos durante 48 horas), crea o edita proyectos multicarpetas, inicia nuevos chats directamente en chats independientes, muestra nombres claros para tareas programadas y soporta conversaciones en la nube; conserva tu último chat activo tras reiniciar sin volver al foco del escritorio.
- **Vista previa multimedia y edición/reversión**: Previsualiza documentos, código y páginas web, además de **reproducir audio y vídeo en streaming** (con soporte de barra de progreso); cambia de modelo y profundidad de razonamiento, **edita con reenvío o revierte mensajes ya enviados** (conservando por defecto los cambios locales de código, con doble confirmación para revertir archivos), mantiene los bloques de pensamiento plegados por defecto y traduce al chino solo al pulsar "译文" (compartiendo la caché local del escritorio con cambio entre original y traducción, conservando visibles las tarjetas sin cuerpo y mostrando una barra de recuperación en un clic cuando un turno terminal solo emite pensamiento) y gestiona la cola de mensajes (vista multipanel adaptable en tablet/escritorio con paneles acoplables; `Enter` salta de línea y `Cmd/Ctrl + Enter` envía, configurable en Ajustes).
- **Seguimiento rápido, búsqueda global y tareas**: Usa el menú `⋯` de cada chat (o pulsación larga en móvil) para renombrar, fijar, marcar leído/no leído, copiar ID, archivar/restaurar o eliminar tras confirmación; incluye búsqueda global filtrable por proyecto (`Cmd/Ctrl + K`), autocompletado de `/` y `@`, **cita rápida (Quote) al seleccionar texto**, panel **BTW** (`/btw`, con indicadores en la barra lateral para respuestas pendientes, en curso, con error o novedades que abren el panel directamente) y cajón de **subagentes y cuenta regresiva de tareas en segundo plano**.
- **Barra superior compacta y Ajustes remotos unificados**: En móvil la barra superior agrupa el contexto y el cajón **Cuota / Uso / Proyectos** (filtros por origen y periodo, desglose entrada/caché/salida y totales por proyecto incluyendo chats archivados); la esquina inferior derecha de la barra lateral reúne **Ajustes remotos** (tema, atajos sincronizados, tecla de envío, ajustes por dispositivo y controles sincronizados de compactación y Auto-Accept seguro).

### 4. ⚡ Atajos de texto y optimización en un clic

<p align="center">
  <img src="../assets/composer-preview.png" alt="Atajos del editor, optimización y sugerencias siguientes" width="96%">
</p>

- **14 comandos integrados + 10 plantillas populares**, editables desde **`⚙️` → `⚡ Chat & Efficiency`**.
- **Insertar vs ⚡Enviar**: Si hay borrador escrito, cambia automáticamente a solo insertar para evitar envíos accidentales (**`⌘/Ctrl + clic`** invierte la acción).
- **Optimización y sugerencias siguientes**: Pule prompts coloquiales con un clic (`↩` para deshacer) y acepta sugerencias contextuales al terminar con **`Tab` / `→`**.

### 5. 📊 Compactación preventiva, cuotas y bloqueo de alto riesgo

<p align="center">
  <img src="../assets/quota-preview.png" alt="Anillo de contexto superior, cuotas y barra inferior" width="84%">
</p>

- **Compacta antes de que se congele**: Avisa antes de que el historial largo cause pausas de varios minutos, ofrece **`⚡ /compact`** en un clic y ejecuta compactación automática en reposo (**`⚙️` → `⚡ Chat & Efficiency`**).
- **Cuotas y telemetría claras**: Muestra uso de contexto, ventanas de **Gemini 4 y Claude / GPT** (5 horas y semanal, con respaldo automático a la cuota semanal cuando la ventana de 5 horas está desactivada y agrupación automática de nuevos modelos), velocidad y costo estimado, e incluye vistas **Estadísticas Token / Por proyecto / Costo API** en el panel de uso (resumiendo chats activos, archivados e históricos por proyecto con detalle desplegable) — o activa la vista mínima en **`⚙️` → `🌐 Language & Appearance`** (planes en **`⚙️` → `📊 Plan & Subscription`**).
- **Seguridad estricta**: Resalta comandos destructivos (borrado recursivo, git reset forzado, sudo o modificar/eliminar elementos de bóvedas de contraseñas) con borde rojo. **Incluso con la confirmación automática segura activada, nunca pulsa automáticamente comandos peligrosos, tarjetas interactivas de preguntas ni diálogos de permisos.**

### 6. 🧰 Herramientas prácticas de escritorio y actualización en caliente

<p align="center">
  <img src="../assets/shortcuts-preview.png" alt="Cambio rápido Cmd+1..9 y navegador flotante" width="58%">
</p>

| Herramienta | Atajo / Ubicación | Beneficio |
| :--- | :--- | :--- |
| **Cambio rápido de chat** | `⌘1`–`⌘9` / `⌘⇧[` / `⌘⇧]` / `⌃Tab` | Mantén `⌘` para ver números y saltar a los 9 chats principales |
| **Plegado automático** | **`⚙️` → `⚡ Chat & Efficiency`** | Activa el **plegado de mensajes largos y código** para respuestas antiguas (mantiene abierta la última), sincronizado con el móvil |
| **Navegador flotante** | Borde derecho del chat | Salta al inicio, al final o al turno anterior/siguiente |
| **Edición directa en vista previa** | Panel derecho `Edit` + `⌘S` | Edita y guarda Markdown o código sin salir |
| **Menú contextual en enlaces de archivos** | Clic derecho en enlaces de archivos/carpetas del chat | Abre un **menú contextual con clic derecho** para previsualizar la ruta local decodificada, agrupado en **Mostrar en Finder / Abrir con app predeterminada** y **Copiar archivo (pegar directo en mensajería) / Copiar ruta** (incluye `path:line` si hay número de línea) |
| **Grupos de proyectos y carpetas de chats (doble interruptor)** | Barra lateral / Cajón móvil / **`⚙️` → `🌐 Language & Appearance` → `Desktop Feature Toggles`** | Ambos vienen desactivados por defecto (usuarios con carpetas previas las conservan automáticamente) y se sincronizan entre escritorio y móvil: **Grupos de proyectos** agrupa proyectos plegables por categoría; **Carpetas de chats** organiza conversaciones entre proyectos en su propia pestaña móvil, con protección anti-borrado y doble respaldo local |
| **Ajustes unificados y 5 temas** | **`⚙️`** arriba a la derecha | Centraliza interruptores y sincroniza el tema claro/oscuro con el móvil |

- **Actualización sin reiniciar**: Cuando haya nueva versión en GitHub verás un punto rojo en **`⚙️`**; pulsa **Update Now** (o ejecuta `ag-context-meter update`) para aplicar en vivo (solo instalaciones con `git clone`).

---

## Instalación en 1 minuto (macOS)

Compatible con **macOS / Windows** + **Google Antigravity (`2.32.x–2.41+`)** y **Node.js `22.4.0+`** (las alertas del Dock son exclusivas de macOS).

```bash
git clone https://github.com/iamvicliu/antigravity-suite.git ~/.local/share/antigravity-suite
cd ~/.local/share/antigravity-suite
./scripts/setup-macos-cdp.sh
```

Añade `~/.local/bin` a tu `PATH` si hace falta y verifica el estado:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
ag-context-meter status
```

> Si no ves **`📱 Remote`** ni **`⚙️`** al terminar, **pulsa `⌘Q` para cerrar por completo y vuelve a abrir Antigravity** (o ejecuta `ag-context-meter restart`).

---

## Comandos diarios y desinstalación

> **Diferencia clave**: `stop` desactiva la suite **solo durante esta sesión**; `auto-off` desactiva la carga automática en futuros inicios.

| Comando | Uso |
| :--- | :--- |
| `ag-context-meter status` | Comprueba funciones activas e integridad de la app oficial |
| `ag-context-meter remote` | Muestra enlaces, código QR y estado de túneles en terminal |
| `ag-context-meter update` | Descarga la última versión y la aplica sin reiniciar |
| `ag-context-meter stop` | Desactiva temporalmente la suite en la sesión actual |
| `ag-context-meter auto-off` / `auto-on` | Desactiva o reactiva la carga automática al abrir |
| `ag-context-meter restart` | Reinicia Antigravity con la suite conectada |

**Desinstalación completa (2 pasos, sin tocar la app oficial)**:

```bash
# Paso 1: Desactivar carga automática y eliminar archivos de la suite
~/.local/bin/ag-context-meter auto-off 2>/dev/null || true
rm -f ~/Library/LaunchAgents/com.$(id -un).ag-live-helper.plist ~/Library/Logs/antigravity-hans.log
rm -rf ~/Applications/"Antigravity 增强启动器.app" ~/.local/bin/ag-context-meter ~/.local/share/antigravity-suite ~/.local/share/antigravity-context-viewer
```
*(El nombre `Antigravity 增强启动器.app` corresponde al lanzador real creado si se usó esa opción y debe mantenerse literal para borrarlo.)*

```bash
# Paso 2 (Opcional): Borrar cachés, ajustes locales y AntigravityDockOverlay.app
rm -rf ~/Library/Application\ Support/AntigravityContextMeter ~/.config/antigravity-context-meter
```

---

## Principios de seguridad

- **Aplicación oficial intacta**: Todo se ejecuta estrictamente en memoria en tiempo de ejecución sin alterar binarios oficiales ni firmas de Apple, respaldado por pruebas automáticas de cumplimiento.
- **Control de canales y código de 48 caracteres**: Los canales apagados rechazan conexiones, cada petición verifica una clave aleatoria renovable en **`⚙️` → `📱 Remote`**, las pestañas se aíslan y los tokens propios nunca salen del equipo.
- **Ajustes locales y límites estrictos de directorios**: Preferencias y cachés de traducción se guardan localmente (si activas la traducción automática, solo se envían fragmentos en inglés a Google Translate; desactívala para cero envío externo). El acceso remoto ofrece vista previa de solo lectura (limitada a espacios registrados y carpetas de artefactos de sesión, con selección de nuevos proyectos limitada a `$HOME`), la edición en línea existe solo en la barra lateral de escritorio y siempre se bloquean directorios del sistema y carpetas sensibles (`.ssh`, `.gnupg`, `1Password`, `Antigravity.app`).

---

## Notas avanzadas y para desarrolladores

<details>
<summary>⚙️ Opciones de instalación, CLI completo y utilidades para desarrolladores</summary>

- **Opciones**: `--no-auto` (sin inicio automático; usa `ag-context-meter install-launcher` para crear un lanzador en `~/Applications`), `--no-remote` (apaga el servidor remoto).
- **Comandos extra**: `live [--no-remote]`, `open` / `launch [--force]`, `check`, `status --json`, `remote --tunnel on|off --reset-token --json`, `install-launcher`, `upstreams`.
- **Utilidades de desarrollo**: lanzador **`>_ CLI`** (`agy`) y proxy opcional en **`⚙️` → `🧰 Terminal & Network`**.
- **Windows / Linux**: En Windows ejecuta `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.local\share\antigravity-suite\scripts\setup-windows-cdp.ps1"` para habilitar inicio en un clic sin consola (`--remote-debugging-port=0`) y vigilancia automática opcional (`-NoAuto` para omitir, `-Uninstall` para restaurar). En Linux inicia Antigravity con `--remote-debugging-port=0` y ejecuta `node cli.js live` (`node cli.js dispose` para desmontar).

</details>

<details>
<summary>🔧 Mecánica técnica, lista de alto riesgo y túneles Cloudflare propios</summary>

- **Umbrales de compactación**: El anillo se calibra a `512K` y la barra inferior alerta a `240K / 328K` o ante caídas de caché con `/compact` automático en reposo.
- **Vista previa y túneles**: Renderizado GFM Markdown seguro (`#L109`, **Vista previa / Código / Actualizar**), enlaces de artefacto `<agent-embed>` clicables que abren la vista previa HTML/SVG aislada en el panel de archivos (con sincronización de tema e inlineado de Tailwind para redes móviles), reproducción de audio y vídeo en streaming mediante HTTP Range, selector de modelos `Orchestrator` en 3 niveles, navegador flotante unificado de 5 botones al estilo de escritorio (inicio / turno anterior / siguiente / final / alternar pensamientos), plegado automático al fondo para proyectos vacíos (sin contar conversaciones archivadas) y gestión multicarpetas. Para dominios propios o proxy inverso externo usa el modo alojado externo sin token (no requiere `cloudflared` ni token de túnel) o apunta **Public Hostname** a `http://127.0.0.1:18765` en Cloudflare Zero Trust (si ves `*.cloudflareaccess.com` o `/#/NoAuth`, vuelve al túnel rápido sin inicio de sesión).
- **Comandos bloqueados por alto riesgo**: `rm -rf`, `git reset --hard`, `git clean -f`, `git push`, `sudo`, `kill -9`, `DROP/DELETE`, `op item delete/edit/create`.
- **Cola de espera de bloqueos externos y reanudación automática (opcional)**: Desactivada por defecto si no se configura; al definir `lockWaitQueue` (o `AG_LOCK_WAITQ_ENABLED=1`, `AG_LOCKS_DIR`, `AG_WAITQ_DIR`), el host remoto vigila la liberación de `.lock`, aplica FIFO global y comprobaciones de sesión inactiva para reanudar automáticamente conversaciones en espera, mostrando un panel superior de cola y avisos push.
- **Pruebas**: Ejecuta `npm run test:suite` para verificar pruebas unitarias, de privacidad y de cumplimiento.

</details>

### Agradecimientos y licencia

Este proyecto es una suite comunitaria de código abierto independiente y no está afiliado a Google ni al equipo oficial de Antigravity. Gracias a los colaboradores principales [@hubo1989](https://github.com/hubo1989) y [@Shens](https://github.com/Shens) por sus mejoras en emparejamiento QR, control remoto y rendimiento en escritorio. Para más detalles y proyectos base, consulta el **[README en chino simplificado](../README.md)** o el **[README en inglés](README.en.md)**. Licencia [MIT License](../LICENSE).
