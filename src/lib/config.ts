// Configuración de DirectorIA: proveedores por rol, límites y marcas.

export type Provider = "google" | "openai_compatible" | "custom";
export type RoleId = "director" | "auditor" | "image" | "video";

export interface Endpoint {
  provider: Provider;
  baseUrl: string;
  apiKey: string;
  /** Uno o varios modelos separados por coma: se prueban en orden (fallback entre modelos). */
  model: string;
  /** Solo "custom": ruta del endpoint (vacío = la ruta estándar del rol). */
  path: string;
  /** Solo "custom": nombre de la cabecera con la clave (por defecto Authorization). */
  authHeader: string;
  /** Solo "custom": prefijo de la clave (por defecto "Bearer"; vacío = clave sola). */
  authScheme: string;
}

export interface RoleCfg {
  primary: Endpoint;
  useBackup: boolean;
  backup: Endpoint;
}

export interface AppConfig {
  roles: Record<RoleId, RoleCfg>;
  videoSeconds: number;
  dailyQuotaHours: number;
  useLastFrame: boolean;
}

export interface Brand {
  id: string;
  brandName: string;
  location: string;
  contactLine: string;
  wardrobe: string;
  color: string;
}

// Límites del negocio (no se pueden saltar desde Motores).
export const MAX_VIDEO_SECONDS = 10;
export const MIN_HOURS_BETWEEN_VIDEOS = 24;

export const GOOGLE_BASE = "https://generativelanguage.googleapis.com/v1beta";

export const ROLE_IDS: RoleId[] = ["director", "auditor", "image", "video"];

export const ROLE_INFO: Record<RoleId, { label: string; hint: string; defaultPath: string }> = {
  director: { label: "Directora (texto)", hint: "Planea la escena y escribe los prompts.", defaultPath: "/chat/completions" },
  auditor: { label: "Auditor (visión)", hint: "Revisa manos, objetos, PVC y continuidad.", defaultPath: "/chat/completions" },
  image: { label: "Imagen", hint: "Genera la imagen inicial y la final.", defaultPath: "/images/generations" },
  video: { label: "Video", hint: "Genera el video de 10 s (gasta el cupo diario).", defaultPath: "/videos" },
};

export const PROVIDER_LABEL: Record<Provider, string> = {
  google: "Google (Gemini / Veo)",
  openai_compatible: "Compatible OpenAI / FreeLLMAPI",
  custom: "Personalizado",
};

const GOOGLE_MODELS: Record<RoleId, string> = {
  director: "gemini-2.5-flash",
  auditor: "gemini-2.5-flash",
  image: "gemini-2.5-flash-image",
  video: "veo-3.1-fast-generate-preview",
};

export function emptyEndpoint(provider: Provider, role: RoleId): Endpoint {
  return {
    provider,
    baseUrl: provider === "google" ? GOOGLE_BASE : "",
    apiKey: "",
    model: provider === "google" ? GOOGLE_MODELS[role] : "",
    path: "",
    authHeader: "Authorization",
    authScheme: "Bearer",
  };
}

/* ───────── Proveedores de fábrica (solo falta pegar la API key en Motores) ───────── */
export const FREELLMAPI_BASE = "http://127.0.0.1:3001/v1";
export const OPENAI_BASE = "https://api.openai.com/v1";

export type PresetId = "freellmapi" | "gemini" | "openai";
export const PRESET_IDS: PresetId[] = ["freellmapi", "gemini", "openai"];
export const PRESET_LABEL: Record<PresetId, string> = {
  freellmapi: "FreeLLMAPI",
  gemini: "Google Gemini",
  openai: "ChatGPT (OpenAI)",
};

// Modelos iniciales editables en Motores. Video queda vacío fuera de Google: pon el nombre exacto de tu cuenta.
const OPENAI_MODELS: Record<RoleId, string> = {
  director: "gpt-4o-mini",
  auditor: "gpt-4o-mini",
  image: "gpt-image-1",
  video: "",
};
const FREELLMAPI_MODELS: Record<RoleId, string> = { director: "auto", auditor: "auto", image: "", video: "" };

/** Endpoint de fábrica de un proveedor para un rol. Conserva la API key (y la cabecera) del que reemplaza. */
export function presetEndpoint(preset: PresetId, role: RoleId, keep?: Endpoint): Endpoint {
  const base = emptyEndpoint(preset === "gemini" ? "google" : "openai_compatible", role);
  if (preset === "freellmapi") {
    base.baseUrl = FREELLMAPI_BASE;
    base.model = FREELLMAPI_MODELS[role];
  } else if (preset === "openai") {
    base.baseUrl = OPENAI_BASE;
    base.model = OPENAI_MODELS[role];
  }
  if (keep) base.apiKey = keep.apiKey;
  return base;
}

export function defaultConfig(): AppConfig {
  const roles = {} as Record<RoleId, RoleCfg>;
  for (const r of ROLE_IDS) {
    roles[r] = {
      primary: emptyEndpoint("google", r),
      useBackup: false,
      backup: presetEndpoint("freellmapi", r),
    };
  }
  return { roles, videoSeconds: MAX_VIDEO_SECONDS, dailyQuotaHours: MIN_HOURS_BETWEEN_VIDEOS, useLastFrame: true };
}

export const DEFAULT_BRANDS: Brand[] = [
  {
    id: "vectra-pasto",
    brandName: "Vectra Acabados",
    location: "Pasto, Nariño",
    contactLine: "Vectra Acabados - Pasto | WhatsApp 3021211347",
    wardrobe: "dark technical work uniform with orange accents, no visible lettering",
    color: "#F57C00",
  },
  {
    id: "linea-blanca-pasto",
    brandName: "Vectra Línea Blanca",
    location: "Pasto, Nariño",
    contactLine: "Vectra Acabados - Pasto | WhatsApp 3021211347",
    wardrobe: "dark technical shirt with gold accents and work gloves, no visible lettering",
    color: "#D4AF37",
  },
];

const KEY_CFG = "directoria_cfg_v3";
const KEY_CFG_V2 = "directoria_cfg_v2";
const KEY_PRESETS = "directoria_presets_v2";
const KEY_LAST_VIDEO = "directoria_last_video_v2";

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* almacenamiento lleno o bloqueado: se ignora */
  }
}

const PROVIDERS: Provider[] = ["google", "openai_compatible", "custom"];

function mergeEndpoint(base: Endpoint, saved: Partial<Endpoint> | undefined): Endpoint {
  if (!saved || typeof saved !== "object") return base;
  const out: Endpoint = { ...base };
  if (saved.provider && PROVIDERS.includes(saved.provider)) out.provider = saved.provider;
  for (const k of ["baseUrl", "apiKey", "model", "path", "authHeader", "authScheme"] as const) {
    if (typeof saved[k] === "string") out[k] = saved[k] as string;
  }
  return out;
}

export function normalizeConfig(cfg: AppConfig): AppConfig {
  const seconds = Math.round(Number(cfg.videoSeconds)) || MAX_VIDEO_SECONDS;
  const hours = Number(cfg.dailyQuotaHours) || MIN_HOURS_BETWEEN_VIDEOS;
  return {
    ...cfg,
    videoSeconds: Math.min(MAX_VIDEO_SECONDS, Math.max(1, seconds)),
    dailyQuotaHours: Math.max(MIN_HOURS_BETWEEN_VIDEOS, hours),
  };
}

/** Migra la configuración v2 (solo Google) a la estructura por roles. */
function migrateV2(old: Record<string, unknown>): AppConfig {
  const cfg = defaultConfig();
  const str = (v: unknown, d: string) => (typeof v === "string" && v.trim() ? v : d);
  const key = str(old.googleKey, "");
  const base = str(old.apiBase, GOOGLE_BASE);
  const models: Record<RoleId, string> = {
    director: str(old.textModel, GOOGLE_MODELS.director),
    auditor: str(old.visionModel, GOOGLE_MODELS.auditor),
    image: str(old.imageModel, GOOGLE_MODELS.image),
    video: str(old.videoModel, GOOGLE_MODELS.video),
  };
  for (const r of ROLE_IDS) {
    cfg.roles[r].primary = { ...cfg.roles[r].primary, apiKey: key, baseUrl: base, model: models[r] };
  }
  if (typeof old.videoSeconds === "number") cfg.videoSeconds = old.videoSeconds;
  if (typeof old.dailyQuotaHours === "number") cfg.dailyQuotaHours = old.dailyQuotaHours;
  if (typeof old.useLastFrame === "boolean") cfg.useLastFrame = old.useLastFrame;
  return cfg;
}

/* ───────── FreeLLMAPI: valores por defecto sembrados en la compilación ─────────
 * directoria-termux.sh detecta si el servidor local de FreeLLMAPI está encendido y, si lo está, deja sus datos
 * en variables VITE_FREELLMAPI_*. Aquí se aplican SOLO a los roles que siguen sin configurar (Google sin API key)
 * y SOLO una vez; lo que el usuario ya configuró en Motores nunca se pisa. El rol Video no se siembra: la ruta
 * /videos de la app no es la /v1/videos/generations de FreeLLMAPI. */
const KEY_FLA_SEED = "directoria_fla_seed_v1";
const FLA_ROLES: RoleId[] = ["director", "auditor", "image"];

interface FlaSeed {
  baseUrl: string;
  apiKey: string;
  models: Partial<Record<RoleId, string>>;
}

function readFlaSeed(): FlaSeed | null {
  const env = import.meta.env;
  const baseUrl = (env?.VITE_FREELLMAPI_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!baseUrl) return null;
  return {
    baseUrl,
    apiKey: (env?.VITE_FREELLMAPI_API_KEY || "").trim(),
    models: {
      director: (env?.VITE_FREELLMAPI_MODEL_DIRECTOR || "").trim(),
      auditor: (env?.VITE_FREELLMAPI_MODEL_AUDITOR || "").trim(),
      image: (env?.VITE_FREELLMAPI_MODEL_IMAGE || "").trim(),
    },
  };
}

const isPristine = (ep: Endpoint) => ep.provider === "google" && !ep.apiKey.trim();

function readFlaMarker(): string | null {
  try {
    return localStorage.getItem(KEY_FLA_SEED);
  } catch {
    return null;
  }
}

function applyFreeLlmApiSeed(cfg: AppConfig): AppConfig {
  const seed = readFlaSeed();
  if (!seed || readFlaMarker() === seed.baseUrl) return cfg;
  const roles = { ...cfg.roles };
  for (const r of FLA_ROLES) {
    const model = seed.models[r];
    if (!model || !isPristine(roles[r].primary)) continue;
    roles[r] = {
      ...roles[r],
      primary: { ...emptyEndpoint("openai_compatible", r), baseUrl: seed.baseUrl, apiKey: seed.apiKey, model },
    };
  }
  return { ...cfg, roles };
}

/** Tras el primer guardado ya no se vuelve a sembrar (así volver a Google a propósito no se deshace solo). */
function markFlaSeeded() {
  const seed = readFlaSeed();
  if (!seed) return;
  try {
    localStorage.setItem(KEY_FLA_SEED, seed.baseUrl);
  } catch {
    /* almacenamiento bloqueado: se ignora */
  }
}

export function loadConfig(): AppConfig {
  const saved = readJson<Partial<AppConfig> | null>(KEY_CFG, null);
  if (!saved) {
    const old = readJson<Record<string, unknown> | null>(KEY_CFG_V2, null);
    return normalizeConfig(applyFreeLlmApiSeed(old ? migrateV2(old) : defaultConfig()));
  }
  const cfg = defaultConfig();
  for (const r of ROLE_IDS) {
    const s = saved.roles?.[r];
    if (!s) continue;
    cfg.roles[r] = {
      primary: mergeEndpoint(cfg.roles[r].primary, s.primary),
      useBackup: !!s.useBackup,
      backup: mergeEndpoint(cfg.roles[r].backup, s.backup),
    };
  }
  if (typeof saved.videoSeconds === "number") cfg.videoSeconds = saved.videoSeconds;
  if (typeof saved.dailyQuotaHours === "number") cfg.dailyQuotaHours = saved.dailyQuotaHours;
  if (typeof saved.useLastFrame === "boolean") cfg.useLastFrame = saved.useLastFrame;
  return normalizeConfig(applyFreeLlmApiSeed(cfg));
}

export const saveConfig = (cfg: AppConfig) => {
  writeJson(KEY_CFG, cfg);
  markFlaSeeded();
};

export function loadBrands(): Brand[] {
  const b = readJson<Brand[]>(KEY_PRESETS, []);
  return Array.isArray(b) && b.length > 0 ? b : DEFAULT_BRANDS;
}
export const saveBrands = (b: Brand[]) => writeJson(KEY_PRESETS, b);

export const loadLastVideo = (): string | null => readJson<string | null>(KEY_LAST_VIDEO, null);
export const saveLastVideo = (iso: string) => writeJson(KEY_LAST_VIDEO, iso);
