# DirectorIA (com.vectra.directoria)

App Android (Capacitor + React + Tailwind) para planear y generar reels de 10 s de Vectra Acabados (Pasto).

## Reglas que la app aplica
- Tema oscuro; pestañas **Encargo**, **Estudio** y **Motores**.
- Video máximo **10 s** y mínimo **24 h** entre videos (se corrige solo aunque se escriba otro valor).
- Compuerta: imagen inicial y final auditadas y aprobadas + continuidad aprobada + cupo disponible.
- Vectra Acabados: solo PVC (nada de cobre), una sola mano o lado anclado, sin pegante por fuera en uniones armadas,
  sin texto ni teléfono dentro del video. El rótulo con WhatsApp 3021211347 se dibuja después, en postproducción.

## Motores por rol
Directora (texto), Auditor (visión), Imagen y Video tienen cada uno: proveedor (`google`, `openai_compatible`, `custom`),
URL base, API key y modelo, más un proveedor de respaldo opcional. Varios modelos separados por coma se prueban en orden.
- Google: cabecera `x-goog-api-key`.
- Compatible OpenAI / FreeLLMAPI: `Authorization: Bearer <key>` en `/chat/completions`, `/images/generations`, `/videos`.
- Personalizado: igual, pero con ruta, cabecera y prefijo configurables.

## Estudio
Cada imagen (inicial/final) se puede generar por API o cargar desde Galería/Archivo; la imagen local pasa por el mismo
auditor. Si el auditor tampoco responde, hay aprobación manual con lista de verificación.

## Compilar
```bash
npm install
npm run build
npx cap add android      # solo la primera vez
npm run android:debug    # sync + parche + gradle assembleDebug
```
En GitHub: `.github/workflows/android-apk.yml` compila y sube el APK como artefacto (`DirectorIA-v2_1_0-debug.apk`).
Para copiarlo al teléfono: `scripts/install-to-phone.sh out/DirectorIA-v2_1_0-debug.apk` (usa `adb push` a `/sdcard/Download`).

## FreeLLMAPI local: valores por defecto (Termux)
`directoria-termux.sh` ya no necesita parámetros: antes de compilar ejecuta `scripts/freellmapi-detect.mjs`, que
1. busca el servidor en `127.0.0.1:<PORT>` (PORT de `~/freellmapi/.env`, y si no `3001`) con `GET /v1/models`;
2. valida la clave unificada `freellmapi-…` (variable `FREELLMAPI_API_KEY`, o la encontrada en `~/freellmapi/.env` / `freeapi.db`; solo se usa si el servidor la acepta);
3. si todo responde, escribe `.env.production.local` (`VITE_FREELLMAPI_*`), que Vite incrusta en la compilación.

La app lo aplica **una sola vez** y **solo a los roles sin configurar** (Google sin API key): Directora y Auditor usan `auto`;
Imagen solo si defines `FREELLMAPI_MODEL_IMAGE`; Video nunca (la ruta `/videos` de la app no es la `/v1/videos/generations` de FreeLLMAPI).
Si el servidor está apagado no cambia nada: se compila con Google por defecto. Lo que ya tengas en Motores no se pisa.
Para sembrar de nuevo en una instalación existente, borra los datos de la app.

| Variable | Por defecto |
|---|---|
| `DIRECTORIA_FLA` | `auto` (`off` = ignorar FreeLLMAPI, `force` = integrar aunque esté apagado) |
| `FREELLMAPI_HOME` / `_HOST` / `_PORT` | `~/freellmapi` / `127.0.0.1` / PORT del `.env` o `3001` |
| `FREELLMAPI_API_KEY` | autodetectada y validada |
| `FREELLMAPI_MODEL_DIRECTOR` / `_AUDITOR` / `_IMAGE` | `auto` / `auto` / vacío |
| `DIRECTORIA_EMBED_KEY` | `1` (`0` = no incrustar la clave en el APK) |

Se pueden exportar o guardar en `~/.config/directoria/directoria.env` (el script lo crea comentado la primera vez).
**Seguridad:** con `DIRECTORIA_EMBED_KEY=1` la clave queda dentro del APK; no lo compartas.

## Firma
El APK se firma con la firma debug estándar de Gradle. `directoria-debug.p12` solo se localiza y se verifica (sha256), nunca se modifica.
Para firmar con él: `DIRECTORIA_P12_PASS_FILE=<archivo con la contraseña>` (alias autodetectado con `keytool`, o `DIRECTORIA_P12_ALIAS`).
`DIRECTORIA_DRY_RUN=1 bash directoria-termux.sh` revisa todo sin compilar.
