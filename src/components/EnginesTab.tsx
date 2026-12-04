import { useState } from "react";
import { TriangleAlert } from "lucide-react";
import {
  AppConfig,
  Endpoint,
  GOOGLE_BASE,
  MAX_VIDEO_SECONDS,
  MIN_HOURS_BETWEEN_VIDEOS,
  PRESET_IDS,
  PRESET_LABEL,
  PROVIDER_LABEL,
  Provider,
  ROLE_IDS,
  ROLE_INFO,
  RoleId,
  emptyEndpoint,
  normalizeConfig,
  presetEndpoint,
} from "../lib/config";
import { LogFn, testTextRole } from "../lib/providers";

interface Props {
  cfg: AppConfig;
  onChange: (cfg: AppConfig) => void;
  log: LogFn;
}

const inputCls = "w-full rounded-lg bg-[#141619] border border-[#2E343B] px-3 py-2 text-xs";
const labelCls = "block text-[11px] text-[#A0AAB5] font-semibold";

function switchProvider(ep: Endpoint, role: RoleId, provider: Provider): Endpoint {
  if (provider === ep.provider) return ep;
  const googleModel = emptyEndpoint("google", role).model;
  const baseIsDefault = !ep.baseUrl.trim() || ep.baseUrl === GOOGLE_BASE;
  const modelIsDefault = !ep.model.trim() || ep.model === googleModel;
  return {
    ...ep,
    provider,
    baseUrl: baseIsDefault ? (provider === "google" ? GOOGLE_BASE : "") : ep.baseUrl,
    model: modelIsDefault ? (provider === "google" ? googleModel : "") : ep.model,
  };
}

function EndpointFields({ role, ep, onChange }: { role: RoleId; ep: Endpoint; onChange: (e: Endpoint) => void }) {
  const [show, setShow] = useState(false);
  const set = (patch: Partial<Endpoint>) => onChange({ ...ep, ...patch });
  const isGoogle = ep.provider === "google";
  return (
    <div className="space-y-2.5">
      <div className="space-y-1">
        <label className={labelCls}>Proveedores listos (cargan URL y modelo; tu API key se conserva)</label>
        <div className="grid grid-cols-3 gap-1.5">
          {PRESET_IDS.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => onChange(presetEndpoint(id, role, ep))}
              className="py-2 rounded-lg bg-[#2E343B] text-[10px] font-bold leading-tight"
            >
              {PRESET_LABEL[id]}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-1">
        <label className={labelCls}>Proveedor</label>
        <select
          value={ep.provider}
          onChange={(e) => onChange(switchProvider(ep, role, e.target.value as Provider))}
          className={inputCls}
        >
          {(Object.keys(PROVIDER_LABEL) as Provider[]).map((p) => (
            <option key={p} value={p}>
              {PROVIDER_LABEL[p]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <label className={labelCls}>URL base</label>
        <input
          value={ep.baseUrl}
          onChange={(e) => set({ baseUrl: e.target.value })}
          placeholder={isGoogle ? GOOGLE_BASE : "https://tu-servidor.com/v1"}
          autoCapitalize="none"
          autoCorrect="off"
          className={inputCls}
        />
      </div>
      <div className="space-y-1">
        <label className={labelCls}>
          API key {isGoogle ? "(se envía en x-goog-api-key)" : "(se envía como Authorization: Bearer)"}
        </label>
        <div className="flex gap-2">
          <input
            type={show ? "text" : "password"}
            value={ep.apiKey}
            onChange={(e) => set({ apiKey: e.target.value })}
            autoCapitalize="none"
            autoCorrect="off"
            className={inputCls}
          />
          <button type="button" onClick={() => setShow(!show)} className="px-3 rounded-lg bg-[#2E343B] text-[11px] font-bold">
            {show ? "Ocultar" : "Ver"}
          </button>
        </div>
      </div>
      <div className="space-y-1">
        <label className={labelCls}>Modelo (varios separados por coma = se prueban en orden)</label>
        <input
          value={ep.model}
          onChange={(e) => set({ model: e.target.value })}
          placeholder={isGoogle ? emptyEndpoint("google", role).model : "nombre-del-modelo, otro-modelo"}
          autoCapitalize="none"
          autoCorrect="off"
          className={inputCls}
        />
      </div>
      {ep.provider === "custom" && (
        <div className="space-y-2.5 p-2.5 rounded-lg border border-[#2E343B] bg-[#141619]">
          <div className="space-y-1">
            <label className={labelCls}>Ruta del endpoint</label>
            <input
              value={ep.path}
              onChange={(e) => set({ path: e.target.value })}
              placeholder={ROLE_INFO[role].defaultPath}
              autoCapitalize="none"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className={labelCls}>Cabecera de la clave</label>
              <input value={ep.authHeader} onChange={(e) => set({ authHeader: e.target.value })} className={inputCls} />
            </div>
            <div className="space-y-1">
              <label className={labelCls}>Prefijo (vacío = solo la clave)</label>
              <input value={ep.authScheme} onChange={(e) => set({ authScheme: e.target.value })} className={inputCls} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function EnginesTab({ cfg, onChange, log }: Props) {
  const [testing, setTesting] = useState<RoleId | null>(null);

  const setRole = (role: RoleId, patch: Partial<AppConfig["roles"][RoleId]>) =>
    onChange({ ...cfg, roles: { ...cfg.roles, [role]: { ...cfg.roles[role], ...patch } } });

  const copyToOthers = (from: RoleId) => {
    const src = cfg.roles[from].primary;
    const roles = { ...cfg.roles };
    for (const r of ROLE_IDS) {
      if (r === from) continue;
      const cur = roles[r].primary;
      roles[r] = { ...roles[r], primary: { ...cur, provider: src.provider, baseUrl: src.baseUrl, apiKey: src.apiKey } };
    }
    onChange({ ...cfg, roles });
    log("info", `URL y API key de "${ROLE_INFO[from].label}" copiadas a los demás roles (los modelos no cambian).`);
  };

  const test = async (role: "director" | "auditor") => {
    setTesting(role);
    try {
      const where = await testTextRole(normalizeConfig(cfg), role, log);
      log("ok", `${ROLE_INFO[role].label}: conexión correcta con ${where}.`);
      window.alert(`Conexión correcta: ${where}`);
    } catch (e) {
      log("error", String((e as Error)?.message || e));
      window.alert(`Falló la prueba. Mira la consola en Estudio.\n\n${String((e as Error)?.message || e).slice(0, 300)}`);
    } finally {
      setTesting(null);
    }
  };

  return (
    <section className="space-y-4">
      <div className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-4 space-y-1">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">Motores</h2>
        <p className="text-[11px] text-[#A0AAB5]">
          Cada rol usa su propio proveedor. Si falla el modelo o el proveedor (por ejemplo 429 o limit: 0), la app prueba el
          siguiente modelo y luego el proveedor de respaldo.
        </p>
      </div>

      {ROLE_IDS.map((role) => {
        const rc = cfg.roles[role];
        return (
          <div key={role} className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-4 space-y-3">
            <div>
              <div className="text-xs font-extrabold text-[#F57C00]">{ROLE_INFO[role].label}</div>
              <div className="text-[11px] text-[#A0AAB5]">{ROLE_INFO[role].hint}</div>
            </div>
            <EndpointFields role={role} ep={rc.primary} onChange={(primary) => setRole(role, { primary })} />

            <label className="flex items-center gap-2 text-xs font-bold pt-1">
              <input type="checkbox" checked={rc.useBackup} onChange={(e) => setRole(role, { useBackup: e.target.checked })} />
              Usar proveedor de respaldo
            </label>
            {rc.useBackup && (
              <div className="p-3 rounded-lg border border-[#2E343B] bg-[#141619] space-y-2">
                <div className="text-[11px] font-bold text-[#D4AF37]">Respaldo</div>
                <EndpointFields role={role} ep={rc.backup} onChange={(backup) => setRole(role, { backup })} />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => copyToOthers(role)}
                className="py-2 rounded-lg bg-[#2E343B] text-[11px] font-bold"
              >
                Copiar URL y clave a los demás
              </button>
              {role === "director" || role === "auditor" ? (
                <button
                  type="button"
                  disabled={testing !== null}
                  onClick={() => test(role)}
                  className="py-2 rounded-lg bg-[#141619] border border-[#2E343B] text-[11px] font-bold disabled:opacity-40"
                >
                  {testing === role ? "Probando…" : "Probar conexión"}
                </button>
              ) : (
                <div className="text-[10px] text-[#A0AAB5] flex items-center">Sin prueba: gastaría cupo.</div>
              )}
            </div>
          </div>
        );
      })}

      <div className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-4 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">Video</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className={labelCls}>Segundos del video (máx. {MAX_VIDEO_SECONDS})</label>
            <input
              type="number"
              inputMode="numeric"
              value={cfg.videoSeconds}
              onChange={(e) => onChange({ ...cfg, videoSeconds: Number(e.target.value) })}
              onBlur={() => onChange(normalizeConfig(cfg))}
              className={inputCls}
            />
          </div>
          <div className="space-y-1">
            <label className={labelCls}>Horas entre videos (mín. {MIN_HOURS_BETWEEN_VIDEOS})</label>
            <input
              type="number"
              inputMode="numeric"
              value={cfg.dailyQuotaHours}
              onChange={(e) => onChange({ ...cfg, dailyQuotaHours: Number(e.target.value) })}
              onBlur={() => onChange(normalizeConfig(cfg))}
              className={inputCls}
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs font-bold">
          <input type="checkbox" checked={cfg.useLastFrame} onChange={(e) => onChange({ ...cfg, useLastFrame: e.target.checked })} />
          Enviar también la imagen final al modelo de video (solo Google)
        </label>
      </div>

      <div className="p-3 rounded-lg bg-[#141619] border border-[#2E343B] text-[11px] text-[#A0AAB5] flex items-start gap-2">
        <TriangleAlert className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
        <span>
          Usa los nombres EXACTOS de modelo de tu cuenta. Las claves quedan guardadas solo en este teléfono. Para video con
          proveedores compatibles con OpenAI se usa la ruta /videos (estilo Sora); si tu proveedor usa otra, elige
          “Personalizado” y cambia la ruta. Los endpoints sin HTTPS pueden no funcionar según la versión de Android.
        </span>
      </div>
    </section>
  );
}
