import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import type { ImgData } from "./providers";

const MAX_SIDE = 1536;
const ACCEPTED = /^image\/(png|jpe?g|webp|gif|bmp)$/i;

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo leer la imagen (¿formato no soportado?)."));
    img.src = src;
  });
}

/**
 * Carga una imagen local (galería o archivo) y la deja lista para la API:
 * reduce el lado largo a 1536 px y la recodifica como JPEG para que pese poco.
 */
export async function imageFromFile(file: File): Promise<ImgData> {
  if (file.type && !ACCEPTED.test(file.type)) {
    throw new Error(`Formato ${file.type || "desconocido"} no soportado. Usa PNG, JPG o WebP (convierte HEIC antes).`);
  }
  const dataUrl = await readAsDataUrl(file);
  const img = await loadImage(dataUrl);
  const w0 = img.naturalWidth || img.width;
  const h0 = img.naturalHeight || img.height;
  if (!w0 || !h0) throw new Error("La imagen no tiene dimensiones válidas.");
  const scale = Math.min(1, MAX_SIDE / Math.max(w0, h0));
  const w = Math.round(w0 * scale);
  const h = Math.round(h0 * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo procesar la imagen en este dispositivo.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const out = canvas.toDataURL("image/jpeg", 0.92);
  return { b64: out.split(",")[1] || "", mime: "image/jpeg" };
}

/** Guarda el archivo en Documentos (Android) o lo descarga (navegador). */
export async function saveFile(blob: Blob, name: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const b64 = (await readAsDataUrl(blob)).split(",")[1] || "";
    await Filesystem.writeFile({ path: name, data: b64, directory: Directory.Documents });
    return `Documentos/${name}`;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return name;
}

/**
 * Postproducción: dibuja el rótulo (marca + contacto) sobre el video ya generado.
 * El texto y el teléfono se agregan AQUÍ, nunca dentro del video de la IA.
 */
export async function overlayLabel(
  video: Blob,
  brand: string,
  contact: string,
  color: string,
  onProgress: (pct: number) => void
): Promise<{ blob: Blob; ext: string }> {
  if (typeof MediaRecorder === "undefined") throw new Error("Este dispositivo no soporta MediaRecorder.");
  const url = URL.createObjectURL(video);
  const el = document.createElement("video");
  el.src = url;
  el.playsInline = true;
  el.preload = "auto";
  await new Promise<void>((resolve, reject) => {
    el.onloadedmetadata = () => resolve();
    el.onerror = () => reject(new Error("No se pudo leer el video generado."));
  });
  const W = el.videoWidth || 720;
  const H = el.videoHeight || 1280;
  const k = Math.min(W, H) / 720;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const stream = canvas.captureStream(30);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const src: MediaStream | undefined = (el as any).captureStream ? (el as any).captureStream() : undefined;
  src?.getAudioTracks().forEach((t) => stream.addTrack(t));
  const mime =
    ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) ||
    "video/webm";
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5e6 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  const draw = () => {
    ctx.drawImage(el, 0, 0, W, H);
    const y = H - 150 * k;
    ctx.fillStyle = "rgba(20,22,25,0.92)";
    ctx.fillRect(36 * k, y, W - 72 * k, 110 * k);
    ctx.fillStyle = color;
    ctx.fillRect(36 * k, y, 12 * k, 110 * k);
    ctx.fillStyle = "#D4AF37";
    ctx.font = `bold ${22 * k}px sans-serif`;
    ctx.fillText(brand, 64 * k, y + 42 * k);
    ctx.fillStyle = "#F4F6F8";
    ctx.font = `bold ${22 * k}px sans-serif`;
    ctx.fillText(contact, 64 * k, y + 84 * k);
  };
  const ended = new Promise<void>((resolve) => {
    el.onended = () => resolve();
  });
  rec.start(250);
  await el.play();
  const loop = () => {
    if (el.ended) return;
    draw();
    if (el.duration) onProgress(Math.min(99, Math.round((el.currentTime / el.duration) * 100)));
    requestAnimationFrame(loop);
  };
  loop();
  await ended;
  draw();
  const stopped = new Promise<void>((resolve) => {
    rec.onstop = () => resolve();
  });
  rec.stop();
  await stopped;
  URL.revokeObjectURL(url);
  onProgress(100);
  return { blob: new Blob(chunks, { type: mime }), ext: "webm" };
}
