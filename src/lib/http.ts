import { Capacitor, CapacitorHttp } from "@capacitor/core";

export class HttpError extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string, label = "HTTP") {
    super(`${label} ${status}: ${body.slice(0, 400)}`);
    this.name = "HttpError";
    this.status = status;
    this.body = body;
  }
}

export interface NetInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | FormData;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Plan B en Android: si el WebView bloquea la llamada por CORS, se repite con HTTP nativo. */
async function nativeFetch(url: string, init: NetInit): Promise<Response> {
  const headers = init.headers || {};
  const hasJson = Object.keys(headers).some((h) => h.toLowerCase() === "content-type" && /json/i.test(headers[h]));
  let data: unknown = undefined;
  if (typeof init.body === "string") {
    if (hasJson) {
      try {
        data = JSON.parse(init.body);
      } catch {
        data = init.body;
      }
    } else data = init.body;
  }
  const res = await CapacitorHttp.request({
    url,
    method: init.method || "GET",
    headers,
    data,
    responseType: "blob",
    connectTimeout: 30000,
    readTimeout: 180000,
  });
  const raw = typeof res.data === "string" ? res.data : "";
  const bytes = raw ? b64ToBytes(raw) : new Uint8Array(0);
  const nullBody = res.status === 204 || res.status === 304;
  return new Response(nullBody ? null : (bytes as unknown as BodyInit), {
    status: res.status,
    headers: res.headers as HeadersInit,
  });
}

const LOOPBACK = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

/** Pista extra cuando el servidor que no responde es uno local (p. ej. FreeLLMAPI en Termux). */
function offlineHint(url: string): string {
  try {
    return LOOPBACK.test(new URL(url).host) ? " Si usas FreeLLMAPI local, enciende su servidor en Termux y vuelve a intentar." : "";
  } catch {
    return "";
  }
}

/** fetch con timeout y reintento nativo (Capacitor) cuando el navegador lo bloquea. */
export async function netFetch(url: string, init: NetInit = {}, timeoutMs = 180000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: init.method || "GET",
      headers: init.headers,
      body: init.body,
      signal: ctrl.signal,
    });
  } catch (e) {
    const canRetry = Capacitor.isNativePlatform() && !(init.body instanceof FormData) && !ctrl.signal.aborted;
    if (canRetry) {
      try {
        return await nativeFetch(url, init);
      } catch (e2) {
        throw new Error(`Sin conexión con ${new URL(url).host}: ${String((e2 as Error)?.message || e2)}.${offlineHint(url)}`);
      }
    }
    if (ctrl.signal.aborted) throw new Error(`Tiempo agotado esperando a ${new URL(url).host}.`);
    throw new Error(`Sin conexión con ${new URL(url).host}: ${String((e as Error)?.message || e)}.${offlineHint(url)}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureOk(res: Response, label: string): Promise<Response> {
  if (res.ok) return res;
  const text = await res.text().catch(() => "");
  throw new HttpError(res.status, text, label);
}
