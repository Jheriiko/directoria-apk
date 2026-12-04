// Detecta el servidor local de FreeLLMAPI y deja sus datos como valores por defecto de la compilación.
// Lo ejecuta directoria-termux.sh antes de `npm run build`. NUNCA rompe el build: siempre termina con código 0.
//
// Resultado: escribe .env.production.local (VITE_FREELLMAPI_*) si el servidor responde y la clave es válida;
// si no, borra el que generó antes y la app se compila exactamente como siempre (Google por defecto).
//
// Entradas (variables de entorno, todas opcionales):
//   DIRECTORIA_FLA        auto (por defecto) | off | force (siembra aunque el servidor esté apagado)
//   DIRECTORIA_EMBED_KEY  1 (por defecto) | 0 (no incrusta la clave en el APK; se pega luego en Motores)
//   FREELLMAPI_HOME       carpeta de instalación (por defecto ~/freellmapi)
//   FREELLMAPI_HOST       127.0.0.1 por defecto (dentro del teléfono, la app y Termux comparten loopback)
//   FREELLMAPI_PORT       por defecto: PORT de su .env, y si no 3001
//   FREELLMAPI_API_KEY    clave unificada freellmapi-… (si no está, se busca en .env y freeapi.db)
//   FREELLMAPI_MODEL_DIRECTOR / _AUDITOR / _IMAGE   por defecto auto / auto / (vacío = imagen se queda en Google)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const env = process.env;
const MARK = "# generado por scripts/freellmapi-detect.mjs - se regenera en cada compilación, no lo edites";
const OUT = path.resolve(env.DIRECTORIA_ENV_FILE || ".env.production.local");
const mode = (env.DIRECTORIA_FLA || "auto").trim().toLowerCase();
const embed = !/^(0|false|no|off)$/i.test((env.DIRECTORIA_EMBED_KEY ?? "1").trim());
const home = env.FREELLMAPI_HOME || path.join(os.homedir(), "freellmapi");
const KEY_RE = /freellmapi-[A-Za-z0-9_-]{12,}/g;

const say = (m) => console.log(`   [freellmapi] ${m}`);
const mask = (k) => (k.length > 14 ? `${k.slice(0, 13)}…${k.slice(-4)}` : "…");

function removeGenerated() {
  try {
    if (fs.existsSync(OUT) && fs.readFileSync(OUT, "utf8").includes(MARK)) fs.unlinkSync(OUT);
  } catch {
    /* sin permisos: no pasa nada */
  }
}

function readText(file, maxBytes = 2_000_000) {
  try {
    if (fs.statSync(file).size > maxBytes) return "";
    return fs.readFileSync(file, "latin1");
  } catch {
    return "";
  }
}

function dotenvValue(file, name) {
  const m = readText(file).match(new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
}

/** Busca freeapi.db hasta 4 niveles dentro de la instalación (sin entrar en node_modules ni .git). */
function findDbs(root, depth = 4) {
  const found = [];
  const walk = (dir, d) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isFile() && e.name === "freeapi.db") found.push(full);
      else if (e.isDirectory() && d > 0 && e.name !== "node_modules" && e.name !== ".git") walk(full, d - 1);
    }
  };
  walk(root, depth);
  return found;
}

async function probe(base, key) {
  try {
    const r = await fetch(`${base}/v1/models`, {
      headers: key ? { Authorization: `Bearer ${key}` } : {},
      signal: AbortSignal.timeout(3000),
    });
    await r.arrayBuffer().catch(() => {});
    return { up: true, status: r.status };
  } catch (e) {
    return { up: false, error: e?.cause?.code || e?.name || "error" };
  }
}

const okModel = (m) => /^[\w.:/+, -]{1,120}$/.test(m);
function modelFor(name, fallback) {
  const v = (env[name] || "").trim();
  if (!v) return fallback;
  if (okModel(v)) return v;
  say(`${name} tiene caracteres no válidos; se usa "${fallback || "(vacío)"}".`);
  return fallback;
}

async function main() {
  if (mode === "off") {
    removeGenerated();
    say("desactivado (DIRECTORIA_FLA=off): la app se compila con Google por defecto.");
    return;
  }

  const host = (env.FREELLMAPI_HOST || "127.0.0.1").trim().replace(/^0\.0\.0\.0$/, "127.0.0.1");
  if (!/^[\w.-]+$/.test(host)) {
    removeGenerated();
    say(`FREELLMAPI_HOST no válido ("${host}"): se omite.`);
    return;
  }

  // Puerto: variable → PORT del .env de freellmapi → 3001
  const ports = [];
  const addPort = (p) => {
    const n = Number(p);
    if (Number.isInteger(n) && n > 0 && n < 65536 && !ports.includes(n)) ports.push(n);
  };
  if (env.FREELLMAPI_PORT) addPort(env.FREELLMAPI_PORT);
  else {
    addPort(dotenvValue(path.join(home, ".env"), "PORT"));
    addPort(dotenvValue(path.join(home, "server", ".env"), "PORT"));
    addPort(3001);
  }
  if (ports.length === 0) {
    removeGenerated();
    say("FREELLMAPI_PORT no válido: se omite.");
    return;
  }

  // ¿Quién responde?
  let base = "";
  let first = null;
  for (const port of ports) {
    const b = `http://${host}:${port}`;
    const r = await probe(b, "");
    if (r.up) {
      base = b;
      first = r;
      break;
    }
  }
  const installed = fs.existsSync(home);
  if (!base && mode !== "force") {
    removeGenerated();
    say(`servidor apagado (probé ${host}:${ports.join(", ")}${installed ? "" : `; no existe ${home}`}).`);
    say("→ se compila SIN valores de FreeLLMAPI (Google por defecto). Enciéndelo y repite si lo quieres integrado.");
    return;
  }
  if (!base) base = `http://${host}:${ports[0]}`;

  // Clave: explícita → .env → freeapi.db. Solo se usa una clave de archivos si el servidor la acepta.
  const explicit = (env.FREELLMAPI_API_KEY || "").trim();
  const fromFiles = [];
  const pushKeys = (text) => {
    for (const k of text.match(KEY_RE) || []) if (!fromFiles.includes(k) && k !== explicit) fromFiles.push(k);
  };
  pushKeys(readText(path.join(home, ".env")));
  pushKeys(readText(path.join(home, "server", ".env")));
  for (const db of findDbs(home)) pushKeys(readText(db, 64_000_000));

  let apiKey = "";
  let keyNote = "";
  if (first?.up && first.status === 200) {
    keyNote = "el servidor no exige clave";
  } else if (first?.up && ![401, 403].includes(first.status)) {
    if (mode !== "force") {
      removeGenerated();
      say(`el puerto ${base.split(":").pop()} respondió HTTP ${first.status} en /v1/models; no parece FreeLLMAPI. Se omite.`);
      return;
    }
  } else if (first?.up) {
    const candidates = [explicit, ...fromFiles.slice(0, 8)].filter(Boolean);
    for (const k of candidates) {
      const r = await probe(base, k);
      if (r.up && r.status === 200) {
        apiKey = k;
        keyNote = k === explicit ? "clave de FREELLMAPI_API_KEY validada" : `clave encontrada en ${home} y validada`;
        break;
      }
    }
    if (!apiKey && mode !== "force") {
      removeGenerated();
      say(`el servidor responde en ${base} pero ninguna clave sirve (${candidates.length} probadas).`);
      say("→ copia la clave unificada (freellmapi-…) del panel y expórtala: FREELLMAPI_API_KEY=… (o en ~/.config/directoria/directoria.env).");
      return;
    }
  }
  if (!apiKey && mode === "force") {
    apiKey = explicit;
    keyNote = explicit ? "clave de FREELLMAPI_API_KEY SIN validar (modo force)" : "sin clave (modo force)";
  }

  const models = {
    director: modelFor("FREELLMAPI_MODEL_DIRECTOR", "auto"),
    auditor: modelFor("FREELLMAPI_MODEL_AUDITOR", "auto"),
    image: modelFor("FREELLMAPI_MODEL_IMAGE", ""),
  };

  const lines = [MARK, `VITE_FREELLMAPI_BASE_URL=${base}/v1`];
  if (apiKey && embed) lines.push(`VITE_FREELLMAPI_API_KEY=${apiKey}`);
  lines.push(`VITE_FREELLMAPI_MODEL_DIRECTOR=${models.director}`, `VITE_FREELLMAPI_MODEL_AUDITOR=${models.auditor}`);
  if (models.image) lines.push(`VITE_FREELLMAPI_MODEL_IMAGE=${models.image}`);
  fs.writeFileSync(OUT, lines.join("\n") + "\n", { mode: 0o600 });
  try {
    fs.chmodSync(OUT, 0o600);
  } catch {
    /* sistemas de archivos sin permisos POSIX */
  }

  say(`activo en ${base}/v1 (${keyNote}).`);
  say(`por defecto en la app → Directora: ${models.director} · Auditor: ${models.auditor} · Imagen: ${models.image || "Google (sin FREELLMAPI_MODEL_IMAGE)"} · Video: Google.`);
  if (apiKey && embed) say(`clave ${mask(apiKey)} incrustada en el APK: no compartas ese APK. (DIRECTORIA_EMBED_KEY=0 para no incrustarla.)`);
  else if (apiKey) say("clave NO incrustada (DIRECTORIA_EMBED_KEY=0): pégala una vez en Motores.");
  else if (first?.status !== 200) say("sin clave: pégala en Motores > API key.");
}

try {
  await main();
} catch (e) {
  removeGenerated();
  say(`aviso: la detección falló (${e?.message || e}); se compila sin valores de FreeLLMAPI.`);
}
process.exit(0);
