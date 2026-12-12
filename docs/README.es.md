# Antigravity Suite

[简体中文](../README.md) · [English](README.en.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español**

> **Mejora Google Antigravity en macOS: interfaz bilingüe al instante, alertas en el Dock al cambiar de ventana, control remoto ultrarrápido con tarjetas de preguntas y permisos, y compactación preventiva sin congelamientos.**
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
- En modo chino, la opción **Guardar automáticamente títulos en chino** viene activada por defecto (configurable en **`⚙️` → `🌐 Idioma y apariencia`**): traduce y guarda los resúmenes en inglés en los metadatos de la conversación para sincronizar escritorio, búsqueda y móvil sin sobrescribir títulos renombrados manualmente.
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
- **Espacio de trabajo y gestión de chats**: Agrupa y reordena proyectos (el orden manual conserva el orden completo, y la vista normal pliega proyectos vacíos al fondo; además pliega automáticamente los proyectos sin actividad en 48 horas, salvo los activos/en ejecución/en espera o desplegados manualmente), crea o edita proyectos multicarpetas y conserva localmente la última conversación activa tras reinicios sin volver al foco del escritorio; incluye una entrada unificada de **Ajustes remotos** en la esquina inferior derecha de la barra lateral izquierda (agrupa el tema Sistema/Claro/Oscuro junto con 5 pestañas —Apariencia y entrada, Pantalla, Chat y barra lateral, Sincronización con escritorio y Notificaciones/Canales— para regular la barra rápida superior del compositor y atajos sincronizados, reglas de placeholder, tecla de envío, densidad de texto, ajustes por dispositivo y controles sincronizados como compresión automática 240K o Auto-Accept seguro); en móvil la barra superior compacta coloca el contexto y el cajón unificado **Cuota / Uso** (con filtro por origen, desglose de entrada/caché/salida, tendencias diarias/semanales/mensuales y una pestaña **Proyectos** con registro persistente de tokens por proyecto incluyendo chats archivados e históricos, filtros de rango/archivo y desglose desplegable por conversación) bajo el indicador de túnel sin activar por error el cajón lateral al deslizar, mientras que en tablet/escritorio permite fijar o soltar ambos paneles laterales (**Fijo / Cajón**) con protección anticompresión; usa el menú `⋯` (o pulsación larga en móvil) para renombrar, fijar, marcar como no leído/leído, copiar ID de conversación, archivar con confirmación y restaurar, o eliminar permanentemente tras confirmación de alto riesgo; incluye búsqueda global filtrable por proyecto (`Cmd/Ctrl + K`), autocompletado de `/` y `@`, **cita rápida (Quote) al seleccionar texto** de respuestas del asistente, panel **BTW** (`/btw`) y cajón de **subagentes y cuenta regresiva en vivo de tareas en segundo plano**, además de vista previa de archivos/código/HTML, cambio de modelo/razonamiento, **edición con reenvío y reversión de mensajes ya enviados (conservando por defecto los cambios locales de código, con doble confirmación si se revierte el código)** y gestión de cola (`Enter` salta de línea y `Cmd/Ctrl + Enter` envía, configurable en Ajustes).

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
- **Cuotas y telemetría claras**: Muestra uso de contexto, ventanas de **Gemini 4 / Claude** (5 horas y semanal), velocidad y costo estimado, e incluye vistas **Estadísticas Token / Por proyecto / Costo API** en el panel de uso (con registro persistente por proyecto incluyendo conversaciones archivadas e históricas y detalle desplegable por chat) — o activa la vista mínima en **`⚙️` → `🌐 Language & Appearance`** (planes en **`⚙️` → `📊 Plan & Subscription`**).
- **Seguridad estricta**: Resalta comandos destructivos con borde rojo. **Incluso con la confirmación automática segura activada, nunca pulsa automáticamente comandos peligrosos, tarjetas interactivas de preguntas ni diálogos de permisos.**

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
| **Menú contextual en enlaces de archivos** | Clic derecho en enlaces de archivos/carpetas del chat | Abre un **menú contextual con clic derecho** para previsualizar rutas locales decodificadas, copiar ruta completa, carpeta o `path:line`, y mostrar directamente en Finder |
| **Grupos de proyectos y carpetas de chats (doble interruptor)** | Barra lateral / Cajón móvil / **`⚙️` → `Módulos de función`** | Ambos vienen desactivados por defecto (usuarios con carpetas previas las conservan automáticamente) y se sincronizan entre escritorio y móvil: **Grupos de proyectos** agrupa proyectos con encabezados plegables sin sangría; **Carpetas de chats** organiza conversaciones entre proyectos en su propia pestaña móvil, con protección anti-borrado y doble respaldo local |
| **Ajustes unificados y 5 temas** | **`⚙️`** arriba a la derecha | Centraliza interruptores y sincroniza el tema claro/oscuro con el móvil |

- **Actualización sin reiniciar**: Cuando haya nueva versión en GitHub verás un punto rojo en **`⚙️`**; pulsa **Update Now** (o ejecuta `ag-context-meter update`) para aplicar en vivo (solo instalaciones con `git clone`).

---

## Instalación en 1 minuto (macOS)

Compatible con **macOS** + **Google Antigravity (`2.32.x–2.36+`)** y **Node.js `22.4.0+`**.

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
ag-context-meter auto-off
rm -f ~/Library/LaunchAgents/com.$(id -un).ag-live-helper.plist
rm -rf ~/Applications/"Antigravity 增强启动器.app" ~/.local/bin/ag-context-meter ~/.local/share/antigravity-suite ~/.local/share/antigravity-context-viewer
```
*(El nombre `Antigravity 增强启动器.app` corresponde al lanzador real creado si se usó esa opción y debe mantenerse literal para borrarlo.)*

```bash
# Paso 2 (Opcional): Borrar cachés, ajustes locales y AntigravityDockOverlay.app
rm -rf ~/Library/Application\ Support/AntigravityContextMeter ~/.config/antigravity-context-meter
```

---

## Principios de seguridad

- **Aplicación oficial intacta**: Todo el código antiguo de modificación de paquetes y parches binarios se ha eliminado por completo; todo se ejecuta en memoria sin alterar binarios ni firmas de Apple, respaldado por pruebas automáticas de cumplimiento.
- **Control de canales y código de 48 caracteres**: Los canales apagados rechazan conexiones, cada petición verifica una clave aleatoria renovable en **`⚙️` → `📱 Remote`**, las pestañas se aíslan y los tokens propios nunca salen del equipo.
- **Datos locales y límites de `$HOME`**: La exploración y edición están estrictamente confinadas a `$HOME` y los espacios registrados, bloqueando carpetas del sistema y credenciales (`.ssh`, `.gnupg`, `1Password`, `Antigravity.app`).

---

## Notas avanzadas y para desarrolladores

<details>
<summary>⚙️ Opciones de instalación, CLI completo y utilidades para desarrolladores</summary>

- **Opciones**: `--no-auto` (sin inicio automático; usa `ag-context-meter install-launcher` para crear un lanzador en `~/Applications`), `--no-remote` (apaga el servidor remoto).
- **Comandos extra**: `live [--no-remote]`, `open` / `launch [--force]`, `check`, `status --json`, `remote --tunnel on|off --reset-token --json`, `install-launcher`, `upstreams`.
- **Utilidades de desarrollo**: lanzador **`>_ CLI`** (`agy`) y proxy opcional en **`⚙️` → `🧰 Terminal & Network`**.
- **Windows / Linux**: Inicia Antigravity con `--remote-debugging-port=9222` y ejecuta `node cli.js live` (`node cli.js dispose` para desmontar).

</details>

<details>
<summary>🔧 Mecánica técnica, lista de alto riesgo y túneles Cloudflare propios</summary>

- **Umbrales de compactación**: El anillo se calibra a `512K` y la barra inferior alerta a `240K / 328K` o ante caídas de caché con `/compact` automático en reposo.
- **Vista previa y túneles**: Renderizado GFM Markdown seguro (`#L109`, **Vista previa / Código / Actualizar**), enlaces de artefacto `<agent-embed>` clicables que abren la vista previa HTML/SVG aislada en el panel de archivos (con sincronización de tema e inlineado de Tailwind para redes móviles), selector de modelos `Orchestrator` en 3 niveles, guía lateral de mensajes, plegado automático al fondo para proyectos vacíos (sin contar conversaciones archivadas) y gestión multicarpetas. Para dominios propios o proxy inverso externo usa el modo alojado externo sin token (no requiere `cloudflared` ni token de túnel) o apunta **Public Hostname** a `http://127.0.0.1:18765` en Cloudflare Zero Trust (si ves `*.cloudflareaccess.com` o `/#/NoAuth`, vuelve al túnel rápido sin inicio de sesión).
- **Comandos bloqueados por alto riesgo**: `rm -rf`, `git reset --hard`, `git clean -f`, `git push`, `sudo`, `kill -9`, `DROP/DELETE`, `op item`.
- **Cola de espera de bloqueos externos y reanudación automática (opcional)**: Desactivada por defecto si no se configura; al definir `lockWaitQueue` (o `AG_LOCK_WAITQ_ENABLED=1`, `AG_LOCKS_DIR`, `AG_WAITQ_DIR`), el host remoto vigila la liberación de `.lock`, aplica FIFO global y comprobaciones de sesión inactiva para reanudar automáticamente conversaciones en espera, mostrando un panel superior de cola y avisos push.
- **Pruebas**: Ejecuta `npm run test:suite` para verificar pruebas unitarias, de privacidad y de cumplimiento.

</details>

### Agradecimientos y licencia

Gracias a los colaboradores principales [@hubo1989](https://github.com/hubo1989) y [@Shens](https://github.com/Shens) por sus mejoras en emparejamiento QR, control remoto y rendimiento en escritorio. Para más detalles y proyectos base, consulta el **[README en chino simplificado](../README.md)** o el **[README en inglés](README.en.md)**. Licencia [MIT License](../LICENSE).
