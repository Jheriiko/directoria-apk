import {
  AppConfig,
  Endpoint,
  GOOGLE_BASE,
  PROVIDER_LABEL,
  ROLE_INFO,
  RoleCfg,
  RoleId,
} from "./config";
import { ensureOk, HttpError, netFetch } from "./http";
import { AUDITOR_SYSTEM, DIRECTOR_OPTIONS_SYSTEM, DIRECTOR_SYSTEM, Plan, sceneLock, videoPrompt } from "./rules";

export type LogLevel = "info" | "ok" | "warn" | "error";
export type LogFn = (level: LogLevel, msg: string) => void;

export interface ImgData {
  b64: string;
  mime: string;
}

export interface AuditResult {
  passed: boolean;
  score: number;
  violations: string[];
  fix: string;
}

export type VideoJob =
  | { kind: "google"; ep: Endpoint; model: string; operation: string }
  | { kind: "openai"; ep: Endpoint; model: string; id: string; url: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

/* ───────────────────────── utilidades ───────────────────────── */

const enc = encodeURIComponent;

function errText(e: unknown): string {
  return String((e as Error)?.message || e);
}

export function isQuotaError(e: unknown): boolean {
  if (e instanceof HttpError && e.status === 429) return true;
  return /\b429\b|RESOURCE_EXHAUSTED|limit:\s*0|quota/i.test(errText(e));
}

function trimBase(u: string): string {
  return u.trim().replace(/\/+$/, "");
}

function authHeaders(ep: Endpoint): Record<string, string> {
  const key = ep.apiKey.trim();
  if (ep.provider === "google") return { "x-goog-api-key": key };
  if (!key) return {};
  if (ep.provider === "openai_compatible") return { Authorization: `Bearer ${key}` };
  const header = (ep.authHeader || "Authorization").trim() || "Authorization";
  const scheme = (ep.authScheme ?? "Bearer").trim();
  return { [header]: scheme ? `${scheme} ${key}` : key };
}

function roleUrl(ep: Endpoint, role: RoleId, override?: string): string {
  if (ep.provider === "custom" && ep.path.trim()) {
    const p = ep.path.trim();
    if (/^https?:\/\//i.test(p)) return p;
    return trimBase(ep.baseUrl) + (p.startsWith("/") ? p : `/${p}`);
  }
  return trimBase(ep.baseUrl) + (override || ROLE_INFO[role].defaultPath);
}

function mimeFromB64(b64: string, fallback = "image/png"): string {
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("iVBOR")) return "image/png";
  if (b64.startsWith("UklGR")) return "image/webp";
  return fallback;
}

function blobToB64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function b64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes as unknown as BlobPart], { type: mime });
}

function extractJson(text: string): Json {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("La IA no devolvió JSON.");
  return JSON.parse(m[0]) as Json;
}

/* ───────────────────────── fallback ───────────────────────── */

interface Candidate {
  ep: Endpoint;
  model: string;
  label: string;
}

function splitModels(models: string): string[] {
  return models
    .split(/[,;\n]+/)
    .map((m) => m.trim())
    .filter(Boolean);
}

/** Orden de intentos: modelos del proveedor principal y luego los del respaldo. */
function candidatesFor(role: RoleCfg): { list: Candidate[]; skipped: string[] } {
  const list: Candidate[] = [];
  const skipped: string[] = [];
  const eps: { ep: Endpoint; tag: string }[] = [{ ep: role.primary, tag: "principal" }];
  if (role.useBackup) eps.push({ ep: role.backup, tag: "respaldo" });
  for (const { ep, tag } of eps) {
    const where = `${PROVIDER_LABEL[ep.provider]} (${tag})`;
    if (ep.provider === "google" && !ep.apiKey.trim()) {
      skipped.push(`${where}: falta la API key`);
      continue;
    }
    if (ep.provider !== "google" && !ep.baseUrl.trim()) {
      skipped.push(`${where}: falta la URL base`);
      continue;
    }
    const models = splitModels(ep.model);
    if (models.length === 0) {
      skipped.push(`${where}: falta el modelo`);
      continue;
    }
    for (const model of models) {
      const host = (() => {
        try {
          return new URL(ep.baseUrl || GOOGLE_BASE).host;
        } catch {
          return ep.baseUrl;
        }
      })();
      list.push({ ep, model, label: `${host} · ${model}` });
    }
  }
  return { list, skipped };
}

async function runWithFallback<T>(
  roleName: string,
  role: RoleCfg,
  log: LogFn,
  fn: (ep: Endpoint, model: string) => Promise<T>
): Promise<{ value: T; ep: Endpoint; model: string }> {
  const { list, skipped } = candidatesFor(role);
  if (list.length === 0) {
    throw new Error(`${roleName}: configura el proveedor en la pestaña Motores (${skipped.join("; ") || "sin datos"}).`);
  }
  const errors: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    try {
      const value = await fn(c.ep, c.model);
      if (errors.length > 0) log("ok", `${roleName}: respondió ${c.label} tras fallar los anteriores.`);
      return { value, ep: c.ep, model: c.model };
    } catch (e) {
      const msg = errText(e);
      errors.push(`${c.label}: ${msg.slice(0, 220)}`);
      const next = list[i + 1];
      const why = isQuotaError(e) ? "cupo agotado (429)" : "falló";
      log("warn", `${roleName}: ${c.label} ${why}${next ? ` → probando ${next.label}` : ""}. ${msg.slice(0, 160)}`);
    }
  }
  throw new Error(`${roleName}: fallaron todos los proveedores. ${errors.join(" | ")}`);
}

/* ───────────────────────── Google ───────────────────────── */

async function googleJson(ep: Endpoint, path: string, body?: unknown): Promise<Json> {
  const res = await netFetch(trimBase(ep.baseUrl || GOOGLE_BASE) + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(ep) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  await ensureOk(res, "Google HTTP");
  return (await res.json()) as Json;
}

function googleText(data: Json): string {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!parts) {
    throw new Error(`Respuesta vacía de Google${data?.promptFeedback ? ": " + JSON.stringify(data.promptFeedback) : ""}`);
  }
  return (parts as Json[]).map((p) => p.text || "").join("");
}

async function googleChat(ep: Endpoint, model: string, system: string, text: string, images: ImgData[], temp: number) {
  const parts: Json[] = images.map((i) => ({ inlineData: { mimeType: i.mime, data: i.b64 } }));
  parts.push({ text });
  const data = await googleJson(ep, `/models/${enc(model)}:generateContent`, {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: temp, responseMimeType: "application/json" },
  });
  return googleText(data);
}

async function googleImage(ep: Endpoint, model: string, prompt: string, aspect: string, ref?: ImgData): Promise<ImgData> {
  const parts: Json[] = [];
  if (ref) parts.push({ inlineData: { mimeType: ref.mime, data: ref.b64 } });
  parts.push({ text: prompt });
  const data = await googleJson(ep, `/models/${enc(model)}:generateContent`, {
    contents: [{ role: "user", parts }],
    generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } },
  });
  const found = ((data?.candidates?.[0]?.content?.parts as Json[]) || []).find((p) => p.inlineData?.data);
  if (!found) {
    throw new Error(
      `El modelo de imagen no devolvió imagen${data?.promptFeedback ? ": " + JSON.stringify(data.promptFeedback) : ""}`
    );
  }
  return { b64: found.inlineData.data, mime: found.inlineData.mimeType || "image/png" };
}

async function googleStartVideo(
  ep: Endpoint,
  model: string,
  cfg: AppConfig,
  plan: Plan,
  start: ImgData,
  end: ImgData,
  aspect: string
): Promise<VideoJob> {
  const instance: Json = {
    prompt: videoPrompt(plan, cfg.videoSeconds),
    image: { bytesBase64Encoded: start.b64, mimeType: start.mime },
  };
  if (cfg.useLastFrame) instance.lastFrame = { bytesBase64Encoded: end.b64, mimeType: end.mime };
  const data = await googleJson(ep, `/models/${enc(model)}:predictLongRunning`, {
    instances: [instance],
    parameters: { aspectRatio: aspect, durationSeconds: cfg.videoSeconds, negativePrompt: plan.negativePrompt },
  });
  if (!data?.name) throw new Error("Google no devolvió el ID de la operación de video.");
  return { kind: "google", ep, model, operation: String(data.name) };
}

async function googlePoll(job: Extract<VideoJob, { kind: "google" }>, onStatus: (s: string) => void): Promise<Blob> {
  const t0 = Date.now();
  while (Date.now() - t0 < 12 * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 10000));
    const op = await googleJson(job.ep, `/${job.operation}`);
    onStatus(`Google está generando el video… (${Math.round((Date.now() - t0) / 60000)} min)`);
    if (!op.done) continue;
    if (op.error) throw new Error(`Google rechazó el video: ${JSON.stringify(op.error).slice(0, 400)}`);
    const resp: Json = op.response || {};
    const video: Json | undefined = resp.generateVideoResponse?.generatedSamples?.[0]?.video || resp.videos?.[0] || resp.video;
    if (video?.bytesBase64Encoded) return b64ToBlob(video.bytesBase64Encoded, video.mimeType || "video/mp4");
    const uri: string | undefined = video?.uri;
    if (!uri) {
      const why = resp.generateVideoResponse?.raiMediaFilteredReasons;
      throw new Error(`El video terminó pero no trae archivo${why ? ": " + JSON.stringify(why) : ""}. Operación: ${job.operation}`);
    }
    const dl = await netFetch(uri, { headers: authHeaders(job.ep) });
    if (!dl.ok) throw new Error(`No se pudo descargar el video (HTTP ${dl.status}). Operación: ${job.operation}`);
    return dl.blob();
  }
  throw new Error(`Se agotó la espera de 12 min. Operación: ${job.operation}`);
}

/* ───────────────────── Compatible OpenAI / personalizado ───────────────────── */

async function oaPostJson(ep: Endpoint, role: RoleId, body: unknown, urlOverride?: string): Promise<Json> {
  const res = await netFetch(urlOverride || roleUrl(ep, role), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(ep) },
    body: JSON.stringify(body),
  });
  await ensureOk(res, "HTTP");
  return (await res.json()) as Json;
}

function oaMessageText(data: Json): string {
  const msg = data?.choices?.[0]?.message;
  const content = msg?.content;
  if (typeof content === "string" && content.trim()) return content;
  if (Array.isArray(content)) {
    const t = (content as Json[]).map((p) => p.text || "").join("");
    if (t.trim()) return t;
  }
  throw new Error(`Respuesta vacía del proveedor${data?.error ? ": " + JSON.stringify(data.error).slice(0, 200) : ""}`);
}

async function oaChat(
  ep: Endpoint,
  role: RoleId,
  model: string,
  system: string,
  text: string,
  images: ImgData[],
  temp: number
): Promise<string> {
  const content: unknown =
    images.length > 0
      ? [
          ...images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.mime};base64,${i.b64}` } })),
          { type: "text", text },
        ]
      : text;
  const body: Json = {
    model,
    temperature: temp,
    messages: [
      { role: "system", content: system },
      { role: "user", content },
    ],
    response_format: { type: "json_object" },
  };
  try {
    return oaMessageText(await oaPostJson(ep, role, body));
  } catch (e) {
    // Muchos proxies gratuitos no aceptan response_format: se reintenta sin él.
    if (e instanceof HttpError && (e.status === 400 || e.status === 422)) {
      delete body.response_format;
      return oaMessageText(await oaPostJson(ep, role, body));
    }
    throw e;
  }
}

function oaSize(aspect: string): string {
  return aspect === "16:9" ? "1536x1024" : "1024x1536";
}

async function oaReadImage(data: Json): Promise<ImgData> {
  const item: Json | undefined = data?.data?.[0];
  if (item?.b64_json) return { b64: item.b64_json, mime: mimeFromB64(item.b64_json) };
  if (item?.url) {
    const res = await netFetch(String(item.url));
    await ensureOk(res, "Descarga de imagen HTTP");
    const b64 = await blobToB64(await res.blob());
    return { b64, mime: mimeFromB64(b64, "image/png") };
  }
  const fromChat: string | undefined = data?.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  if (fromChat?.startsWith("data:")) {
    const b64 = fromChat.split(",")[1] || "";
    return { b64, mime: mimeFromB64(b64) };
  }
  throw new Error(`El proveedor no devolvió imagen${data?.error ? ": " + JSON.stringify(data.error).slice(0, 200) : ""}`);
}

async function oaImage(
  ep: Endpoint,
  model: string,
  prompt: string,
  aspect: string,
  ref: ImgData | undefined,
  log: LogFn
): Promise<ImgData> {
  const fullPrompt = `${prompt} Aspect ratio ${aspect}.`;
  const genUrl = roleUrl(ep, "image");
  if (ref && /generations/.test(genUrl)) {
    try {
      const form = new FormData();
      form.append("model", model);
      form.append("prompt", fullPrompt);
      form.append("n", "1");
      form.append("size", oaSize(aspect));
      form.append("image", b64ToBlob(ref.b64, ref.mime), `ref.${ref.mime.includes("jpeg") ? "jpg" : "png"}`);
      const res = await netFetch(genUrl.replace("generations", "edits"), {
        method: "POST",
        headers: authHeaders(ep),
        body: form,
      });
      await ensureOk(res, "HTTP");
      return await oaReadImage((await res.json()) as Json);
    } catch (e) {
      log("warn", `Imagen: el proveedor no aceptó imagen de referencia (${errText(e).slice(0, 120)}); se genera solo con el texto de continuidad.`);
    }
  }
  try {
    return await oaReadImage(await oaPostJson(ep, "image", { model, prompt: fullPrompt, n: 1, size: oaSize(aspect) }));
  } catch (e) {
    if (e instanceof HttpError && (e.status === 400 || e.status === 422)) {
      return oaReadImage(await oaPostJson(ep, "image", { model, prompt: fullPrompt, n: 1 }));
    }
    throw e;
  }
}

async function oaStartVideo(
  ep: Endpoint,
  model: string,
  cfg: AppConfig,
  plan: Plan,
  start: ImgData,
  aspect: string,
  log: LogFn
): Promise<VideoJob> {
  const url = roleUrl(ep, "video");
  const size = aspect === "16:9" ? "1280x720" : "720x1280";
  const build = (withRef: boolean) => {
    const form = new FormData();
    form.append("model", model);
    form.append("prompt", videoPrompt(plan, cfg.videoSeconds));
    form.append("seconds", String(cfg.videoSeconds));
    form.append("size", size);
    if (withRef) form.append("input_reference", b64ToBlob(start.b64, start.mime), "start.jpg");
    return form;
  };
  const send = async (withRef: boolean) => {
    const res = await netFetch(url, { method: "POST", headers: authHeaders(ep), body: build(withRef) });
    await ensureOk(res, "HTTP");
    return (await res.json()) as Json;
  };
  let data: Json;
  try {
    data = await send(true);
  } catch (e) {
    if (e instanceof HttpError && (e.status === 400 || e.status === 422)) {
      log("warn", "Video: el proveedor rechazó la imagen de referencia; se reintenta solo con el texto.");
      data = await send(false);
    } else throw e;
  }
  if (!data?.id) throw new Error("El proveedor no devolvió el ID del video.");
  return { kind: "openai", ep, model, id: String(data.id), url };
}

async function oaPoll(job: Extract<VideoJob, { kind: "openai" }>, onStatus: (s: string) => void): Promise<Blob> {
  const t0 = Date.now();
  while (Date.now() - t0 < 12 * 60 * 1000) {
    await new Promise((r) => setTimeout(r, 10000));
    const res = await netFetch(`${job.url}/${enc(job.id)}`, { headers: authHeaders(job.ep) });
    await ensureOk(res, "HTTP");
    const st = (await res.json()) as Json;
    onStatus(`El proveedor está generando el video… (${Math.round((Date.now() - t0) / 60000)} min)`);
    const status = String(st.status || "").toLowerCase();
    if (/fail|error|cancel/.test(status)) {
      throw new Error(`El proveedor rechazó el video: ${JSON.stringify(st.error || st).slice(0, 300)}`);
    }
    if (/complete|succe|done/.test(status)) {
      const dl = await netFetch(`${job.url}/${enc(job.id)}/content`, { headers: authHeaders(job.ep) });
      await ensureOk(dl, "Descarga de video HTTP");
      return dl.blob();
    }
  }
  throw new Error(`Se agotó la espera de 12 min. Video: ${job.id}`);
}

/* ───────────────────────── API pública ───────────────────────── */

async function chatJson(
  roleId: "director" | "auditor",
  ep: Endpoint,
  model: string,
  system: string,
  text: string,
  images: ImgData[],
  temp: number
): Promise<string> {
  return ep.provider === "google"
    ? googleChat(ep, model, system, text, images, temp)
    : oaChat(ep, roleId, model, system, text, images, temp);
}

const PLAN_REQUIRED = ["characterIdentity", "wardrobe", "location", "lighting", "camera", "activeProp", "startImagePrompt", "endImagePrompt", "motionPrompt"];

function hasPlanKeys(j: Json): boolean {
  return !!j && PLAN_REQUIRED.every((k) => typeof j[k] === "string" && j[k]);
}

function toPlan(value: Json): Plan {
  return {
    characterIdentity: value.characterIdentity,
    wardrobe: value.wardrobe,
    location: value.location,
    lighting: value.lighting,
    camera: value.camera,
    props: Array.isArray(value.props) && value.props.length ? value.props.map(String) : [value.activeProp],
    activeProp: value.activeProp,
    hand: value.hand === "left_hand" ? "left_hand" : "right_hand",
    startImagePrompt: value.startImagePrompt,
    endImagePrompt: value.endImagePrompt,
    motionPrompt: value.motionPrompt,
    negativePrompt: String(value.negativePrompt || ""),
    voiceover: String(value.voiceover || ""),
    title: value.title ? String(value.title) : undefined,
    summary: value.summary ? String(value.summary) : undefined,
  };
}

function directorInput(
  brief: string,
  brand: { brandName: string; location: string; wardrobe: string },
  aspect: string,
  seconds: number,
  ref?: ImgData
): string {
  return JSON.stringify({
    encargo: brief,
    formato: aspect,
    duracionSegundos: seconds,
    marca: brand.brandName,
    ciudad: brand.location,
    vestuarioBase: brand.wardrobe,
    imagenReferencia: ref ? "adjunta: usala para el lugar, materiales y objeto reales" : "ninguna",
  });
}

/** Si la foto de referencia hace fallar a la Directora (p. ej. su modelo no ve imágenes), se sigue sin ella. */
async function withRefFallback<T>(ref: ImgData | undefined, log: LogFn, fn: (r?: ImgData) => Promise<T>): Promise<T> {
  if (!ref) return fn(undefined);
  try {
    return await fn(ref);
  } catch (e) {
    log("warn", `La Directora no pudo usar la foto de referencia (${String((e as Error)?.message || e).slice(0, 120)}). Sigo sin ella.`);
    return fn(undefined);
  }
}

export async function planScene(
  cfg: AppConfig,
  brief: string,
  brand: { brandName: string; location: string; wardrobe: string },
  aspect: string,
  log: LogFn,
  ref?: ImgData
): Promise<Plan> {
  const userText = directorInput(brief, brand, aspect, cfg.videoSeconds, ref);
  const value = await withRefFallback(ref, log, async (r) => {
    const out = await runWithFallback("Directora", cfg.roles.director, log, async (ep, model) => {
      const j = extractJson(await chatJson("director", ep, model, DIRECTOR_SYSTEM, userText, r ? [r] : [], 0.2));
      for (const k of PLAN_REQUIRED) {
        if (!j[k] || typeof j[k] !== "string") throw new Error(`El plan no trae "${k}".`);
      }
      return j;
    });
    return out.value;
  });
  return toPlan(value);
}

/** Una sola llamada de texto que devuelve hasta 3 escenas distintas para elegir antes de gastar imágenes o video. */
export async function planOptions(
  cfg: AppConfig,
  brief: string,
  brand: { brandName: string; location: string; wardrobe: string },
  aspect: string,
  log: LogFn,
  ref?: ImgData
): Promise<Plan[]> {
  const userText = directorInput(brief, brand, aspect, cfg.videoSeconds, ref);
  const list = await withRefFallback(ref, log, async (r) => {
    const out = await runWithFallback("Directora", cfg.roles.director, log, async (ep, model) => {
      const j = extractJson(await chatJson("director", ep, model, DIRECTOR_OPTIONS_SYSTEM, userText, r ? [r] : [], 0.6));
      const arr: Json[] = Array.isArray(j.options) ? j.options.filter(hasPlanKeys) : hasPlanKeys(j) ? [j] : [];
      if (arr.length === 0) throw new Error("La Directora no devolvió escenas válidas.");
      return arr;
    });
    return out.value;
  });
  return list.slice(0, 3).map(toPlan);
}

export async function auditImages(
  cfg: AppConfig,
  images: ImgData[],
  plan: Plan,
  task: string,
  log: LogFn
): Promise<AuditResult> {
  const userText = JSON.stringify({
    tarea: task,
    objetosPermitidos: plan.props,
    objetoActivo: plan.activeProp,
    manoAsignada: plan.hand,
    escenaEsperada: sceneLock(plan),
  });
  const { value } = await runWithFallback("Auditor", cfg.roles.auditor, log, async (ep, model) => {
    const j = extractJson(await chatJson("auditor", ep, model, AUDITOR_SYSTEM, userText, images, 0.1));
    if (typeof j.passed !== "boolean") throw new Error('Auditoría inválida: falta "passed".');
    return j;
  });
  const violations = Array.isArray(value.violations) ? value.violations.map(String) : [];
  return {
    passed: value.passed === true && violations.length === 0,
    score: Number(value.score) || 0,
    violations,
    fix: String(value.fix || ""),
  };
}

export async function generateImage(
  cfg: AppConfig,
  prompt: string,
  aspect: string,
  ref: ImgData | undefined,
  log: LogFn
): Promise<ImgData> {
  const { value } = await runWithFallback("Imagen", cfg.roles.image, log, (ep, model) =>
    ep.provider === "google" ? googleImage(ep, model, prompt, aspect, ref) : oaImage(ep, model, prompt, aspect, ref, log)
  );
  return value;
}

export async function startVideo(
  cfg: AppConfig,
  plan: Plan,
  start: ImgData,
  end: ImgData,
  aspect: string,
  log: LogFn
): Promise<VideoJob> {
  const { value } = await runWithFallback("Video", cfg.roles.video, log, (ep, model) =>
    ep.provider === "google"
      ? googleStartVideo(ep, model, cfg, plan, start, end, aspect)
      : oaStartVideo(ep, model, cfg, plan, start, aspect, log)
  );
  return value;
}

export function pollVideo(job: VideoJob, onStatus: (s: string) => void): Promise<Blob> {
  return job.kind === "google" ? googlePoll(job, onStatus) : oaPoll(job, onStatus);
}

/** Prueba barata (solo texto) para los roles directora y auditor. Imagen y video no se prueban: gastan cupo. */
export async function testTextRole(cfg: AppConfig, role: "director" | "auditor", log: LogFn): Promise<string> {
  const { ep, model } = await runWithFallback(ROLE_INFO[role].label, cfg.roles[role], log, async (e, m) => {
    const out = await chatJson(role, e, m, 'Responde SOLO este JSON: {"ok": true}', "ping", [], 0);
    extractJson(out);
    return true;
  });
  return `${ep.provider === "google" ? "Google" : new URL(ep.baseUrl).host} · ${model}`;
}
