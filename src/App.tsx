import { ChangeEvent, useMemo, useState } from "react";
import { Clapperboard, Download, Image as ImageIcon, Lock, LockOpen, Play, ShieldCheck, SlidersVertical, Sparkles, Video } from "lucide-react";
import EnginesTab from "./components/EnginesTab";
import ImageCard, { StudioAudit, StudioImg } from "./components/ImageCard";
import {
  AppConfig,
  Brand,
  loadBrands,
  loadConfig,
  loadLastVideo,
  normalizeConfig,
  saveBrands,
  saveConfig,
  saveLastVideo,
} from "./lib/config";
import { imageFromFile, overlayLabel, saveFile } from "./lib/media";
import {
  ImgData,
  LogFn,
  LogLevel,
  VideoJob,
  auditImages,
  generateImage,
  isQuotaError,
  planOptions,
  planScene,
  pollVideo,
  startVideo,
} from "./lib/providers";
import { Plan, sceneLock, shieldPlan } from "./lib/rules";

type Tab = "brief" | "studio" | "settings";
type Which = "start" | "end";

interface LogLine {
  id: string;
  t: string;
  level: LogLevel;
  msg: string;
}

const MANUAL_OK: StudioAudit = { passed: true, score: 0, violations: [], fix: "", manual: true };

const MANUAL_CHECKLIST =
  "Confirma que revisaste la imagen:\n" +
  "• cada mano tiene 5 dedos y no hay manos de más\n" +
  "• sin objetos duplicados, flotando o fusionados\n" +
  "• tubería PVC (nada de cobre)\n" +
  "• sin texto, números, teléfono ni logos\n" +
  "• uniones armadas sin pegante por fuera\n\n¿Aprobar?";

export default function App() {
  const [tab, setTab] = useState<Tab>("brief");
  const [cfgRaw, setCfgRaw] = useState<AppConfig>(() => loadConfig());
  const [brands, setBrands] = useState<Brand[]>(() => loadBrands());
  const [brandId, setBrandId] = useState<string>(() => loadBrands()[0].id);
  const [aspect, setAspect] = useState<"9:16" | "16:9">("9:16");
  const [brief, setBrief] = useState(
    "Reel promocional de plomería PVC para Vectra Acabados en Pasto: el técnico muestra un codo PVC a cámara"
  );
  const [newName, setNewName] = useState("");
  const [newContact, setNewContact] = useState("");

  const [plan, setPlan] = useState<Plan | null>(null);
  const [options, setOptions] = useState<Plan[] | null>(null);
  const [refImg, setRefImg] = useState<(ImgData & { dataUrl: string; name: string }) | null>(null);
  const [startImg, setStartImg] = useState<StudioImg | null>(null);
  const [endImg, setEndImg] = useState<StudioImg | null>(null);
  const [cont, setCont] = useState<StudioAudit | null>(null);
  const [contError, setContError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [lastVideo, setLastVideo] = useState<string | null>(() => loadLastVideo());
  const [rawVideo, setRawVideo] = useState<Blob | null>(null);
  const [rawUrl, setRawUrl] = useState<string | null>(null);
  const [labeled, setLabeled] = useState<{ blob: Blob; ext: string; url: string } | null>(null);

  // Todo lo que se ejecuta usa la configuración ya normalizada (máx. 10 s, mín. 24 h).
  const cfg = useMemo(() => normalizeConfig(cfgRaw), [cfgRaw]);
  const brand = brands.find((b) => b.id === brandId) || brands[0];

  const hoursSince = lastVideo ? Math.max(0, (Date.now() - new Date(lastVideo).getTime()) / 36e5) : null;
  const locked = hoursSince !== null && hoursSince < cfg.dailyQuotaHours;

  const ready =
    !!plan &&
    !!startImg?.approved &&
    !!endImg?.approved &&
    !!startImg.audit?.passed &&
    !!endImg.audit?.passed &&
    !!cont?.passed &&
    !locked;

  const log: LogFn = (level, msg) =>
    setLogs((l) => [
      ...l,
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        t: new Date().toLocaleTimeString("es-CO", { hour12: false }),
        level,
        msg,
      },
    ]);

  const updateCfg = (c: AppConfig) => {
    setCfgRaw(c);
    saveConfig(c);
  };

  const addBrand = () => {
    if (!newName.trim() || !newContact.trim()) return;
    const b: Brand = {
      id: `p_${Date.now()}`,
      brandName: newName.trim(),
      location: "Pasto, Nariño",
      contactLine: newContact.trim(),
      wardrobe: "dark technical work uniform, no visible lettering",
      color: brand.color,
    };
    const next = [...brands, b];
    setBrands(next);
    saveBrands(next);
    setBrandId(b.id);
    setNewName("");
    setNewContact("");
  };

  const resetStudio = () => {
    setStartImg(null);
    setEndImg(null);
    setCont(null);
    setContError(null);
    setRawVideo(null);
    setRawUrl(null);
    setLabeled(null);
  };

  const toStudioImg = (d: { b64: string; mime: string }, source: "api" | "local"): StudioImg => ({
    ...d,
    dataUrl: `data:${d.mime};base64,${d.b64}`,
    approved: false,
    source,
  });

  const setImg = (which: Which, img: StudioImg | null | ((p: StudioImg | null) => StudioImg | null)) =>
    which === "start" ? setStartImg(img) : setEndImg(img);

  const label = (w: Which) => (w === "start" ? "inicial" : "final");

  /* ───────────── Encargo: foto de referencia ───────────── */
  const onPickRef = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const d = await imageFromFile(file);
      setRefImg({ ...d, dataUrl: `data:${d.mime};base64,${d.b64}`, name: file.name || "foto" });
      log("info", `Foto de referencia cargada (${file.name || "sin nombre"}).`);
    } catch (err) {
      log("error", `No se pudo cargar la foto de referencia: ${String((err as Error)?.message || err)}`);
    }
  };

  /* ───────────── Encargo: planear ───────────── */
  const adoptPlan = (raw: Plan) => {
    const { plan: p, fixes } = shieldPlan(raw);
    fixes.forEach((f) => log("warn", `Blindaje: ${f}`));
    resetStudio();
    setPlan(p);
    log("ok", "Escena lista. Genera la imagen inicial o súbela desde tu teléfono.");
  };

  const doPlan = async () => {
    if (!brief.trim() || busy) return;
    setTab("studio");
    setBusy("La directora está pensando 3 escenas…");
    resetStudio();
    setOptions(null);
    try {
      let opts: Plan[] = [];
      try {
        opts = await planOptions(cfg, brief, brand, aspect, log, refImg || undefined);
      } catch (e) {
        log("warn", `No pude generar opciones (${String((e as Error)?.message || e).slice(0, 160)}). Planeo una sola escena.`);
      }
      if (opts.length > 1) {
        setPlan(null);
        setOptions(opts);
        log("ok", `${opts.length} escenas listas: elige una en Estudio.`);
      } else {
        const raw = opts[0] ?? (await planScene(cfg, brief, brand, aspect, log, refImg || undefined));
        setOptions(null);
        adoptPlan(raw);
      }
    } catch (e) {
      log("error", `Planeación falló: ${String((e as Error)?.message || e)}`);
    } finally {
      setBusy(null);
    }
  };

  /* ───────────── Estudio: generar por API ───────────── */
  const generate = async (which: Which) => {
    if (!plan || busy) return;
    if (which === "end" && !startImg?.approved) {
      log("warn", "Primero aprueba la imagen inicial.");
      return;
    }
    setCont(null);
    setContError(null);
    let fix = "";
    try {
      for (let attempt = 1; attempt <= 3; attempt++) {
        setBusy(`Generando imagen ${label(which)} (intento ${attempt}/3)…`);
        const base = which === "start" ? plan.startImagePrompt : plan.endImagePrompt;
        const prompt =
          (which === "end"
            ? "Use the attached image as the exact reference for the same person, outfit, location, lighting, camera and props. Generate the FINAL frame of the action. "
            : refImg
              ? "Use the attached photo only as a visual reference for the real setting, materials and products; do not reproduce any text, logos, phone numbers or people from it. "
              : "") +
          `${base} ${sceneLock(plan)} Photorealistic, natural anatomy, each hand with exactly five fingers.` +
          (fix ? ` CORRECTION REQUIRED: ${fix}` : "") +
          ` Avoid: ${plan.negativePrompt}.`;
        let data;
        try {
          data = await generateImage(cfg, prompt, aspect, which === "end" && startImg ? startImg : which === "start" && refImg ? refImg : undefined, log);
        } catch (e) {
          log("error", `Imagen falló: ${String((e as Error)?.message || e)}`);
          if (isQuotaError(e)) {
            log("warn", "Cupo de imagen agotado (429 / limit: 0). Usa Galería o Archivo en esta tarjeta para subir la imagen y seguir.");
          }
          return;
        }
        const img = toStudioImg(data, "api");
        setImg(which, img);
        setBusy(`Auditando la imagen (intento ${attempt}/3)…`);
        let audit: StudioAudit;
        try {
          audit = await auditImages(cfg, [data], plan, `Auditar fotograma ${label(which)}`, log);
        } catch (e) {
          setImg(which, { ...img, auditError: String((e as Error)?.message || e) });
          log("error", `No se pudo auditar: ${String((e as Error)?.message || e)}. Puedes aprobar por revisión manual.`);
          return;
        }
        setImg(which, { ...img, audit });
        if (audit.passed) {
          log("ok", `Imagen ${label(which)} pasó la auditoría (${audit.score}/100).`);
          return;
        }
        log("warn", `Intento ${attempt} falló: ${audit.violations.join(" | ")}`);
        fix = audit.fix;
      }
      log("error", "No pasó la auditoría en 3 intentos. Pulsa Regenerar, ajusta el encargo o sube otra imagen.");
    } finally {
      setBusy(null);
    }
  };

  /* ───────────── Estudio: imagen local ───────────── */
  const uploadLocal = async (which: Which, file: File) => {
    if (!plan || busy) return;
    if (which === "end" && !startImg?.approved) {
      log("warn", "Primero aprueba la imagen inicial.");
      return;
    }
    setCont(null);
    setContError(null);
    try {
      setBusy(`Cargando imagen ${label(which)}…`);
      const data = await imageFromFile(file);
      const img = toStudioImg(data, "local");
      setImg(which, img);
      log("info", `Imagen ${label(which)} cargada desde el teléfono (${file.name || "sin nombre"}).`);
      setBusy("El auditor revisa la imagen…");
      try {
        const audit = await auditImages(cfg, [data], plan, `Auditar fotograma ${label(which)}`, log);
        setImg(which, { ...img, audit });
        log(
          audit.passed ? "ok" : "warn",
          audit.passed
            ? `Imagen ${label(which)} pasó la auditoría (${audit.score}/100).`
            : `La imagen ${label(which)} no pasó: ${audit.violations.join(" | ")}`
        );
      } catch (e) {
        setImg(which, { ...img, auditError: String((e as Error)?.message || e) });
        log("error", `No se pudo auditar: ${String((e as Error)?.message || e)}. Puedes aprobar por revisión manual.`);
      }
    } catch (e) {
      log("error", `No se pudo cargar la imagen: ${String((e as Error)?.message || e)}`);
    } finally {
      setBusy(null);
    }
  };

  const approve = (which: Which) => {
    setImg(which, (p) => (p ? { ...p, approved: true } : p));
    setCont(null);
    setContError(null);
  };

  const manualApprove = (which: Which) => {
    if (!window.confirm(MANUAL_CHECKLIST)) return;
    setImg(which, (p) => (p ? { ...p, audit: MANUAL_OK, auditError: undefined, approved: true } : p));
    setCont(null);
    log("warn", `Imagen ${label(which)} aprobada por revisión manual (el auditor no estaba disponible).`);
  };

  /* ───────────── Continuidad ───────────── */
  const checkContinuity = async () => {
    if (!plan || !startImg || !endImg || busy) return;
    setBusy("El auditor revisa la continuidad inicio vs final…");
    setContError(null);
    try {
      const r = await auditImages(cfg, [startImg, endImg], plan, "Continuidad: primera imagen INICIO, segunda FINAL", log);
      setCont(r);
      log(r.passed ? "ok" : "warn", r.passed ? `Continuidad aprobada (${r.score}/100).` : `Continuidad falló: ${r.violations.join(" | ")}`);
    } catch (e) {
      setContError(String((e as Error)?.message || e));
      log("error", `Auditoría de continuidad falló: ${String((e as Error)?.message || e)}. Puedes aprobarla por revisión manual.`);
    } finally {
      setBusy(null);
    }
  };

  const manualContinuity = () => {
    if (
      !window.confirm(
        "Confirma que comparaste inicio y final: misma persona, ropa, lugar, luz, cámara y objeto en la misma mano, sin objetos que aparezcan o desaparezcan.\n\n¿Aprobar continuidad?"
      )
    )
      return;
    setCont(MANUAL_OK);
    setContError(null);
    log("warn", "Continuidad aprobada por revisión manual.");
  };

  /* ───────────── Disparar video ───────────── */
  const fire = async () => {
    if (!plan || !startImg || !endImg || !ready || busy) return;
    if (!window.confirm(`Esto gasta tu único video de ${cfg.dailyQuotaHours}h. ¿Disparar ahora?`)) return;
    setBusy("Enviando el video al proveedor…");
    let job: VideoJob | null = null;
    try {
      job = await startVideo(cfg, plan, startImg, endImg, aspect, log);
      const now = new Date().toISOString();
      saveLastVideo(now);
      setLastVideo(now);
      log("info", `Video aceptado (${job.kind === "google" ? "Google" : "compatible"} · ${job.model}). Operación: ${job.kind === "google" ? job.operation : job.id}`);
      const blob = await pollVideo(job, (s) => setBusy(s));
      setRawVideo(blob);
      setRawUrl(URL.createObjectURL(blob));
      log("ok", "Video recibido.");
      try {
        setBusy("Aplicando rótulo y contacto…");
        const out = await overlayLabel(blob, brand.brandName.toUpperCase(), brand.contactLine, brand.color, (p) =>
          setBusy(`Aplicando rótulo… ${p}%`)
        );
        setLabeled({ ...out, url: URL.createObjectURL(out.blob) });
        log("ok", "Reel con rótulo listo.");
      } catch (e) {
        log("error", `Rótulo falló (el video original sí está a salvo, guárdalo): ${String((e as Error)?.message || e)}`);
      }
    } catch (e) {
      log("error", `Video falló: ${String((e as Error)?.message || e)}`);
    } finally {
      setBusy(null);
    }
  };

  const save = async (blob: Blob, name: string) => {
    try {
      const where = await saveFile(blob, name);
      log("ok", `Guardado en ${where}`);
      window.alert(`Guardado en ${where}`);
    } catch (e) {
      log("error", `No se pudo guardar: ${String((e as Error)?.message || e)}`);
    }
  };

  const check = (ok: boolean | undefined) => (ok ? "✅" : "⬜");

  const tabs = [
    { id: "brief" as const, label: "Encargo", icon: Play },
    { id: "studio" as const, label: "Estudio", icon: Clapperboard },
    { id: "settings" as const, label: "Motores", icon: SlidersVertical },
  ];

  return (
    <div className="min-h-screen bg-[#141619] text-[#F4F6F8] flex flex-col pb-20">
      <header className="px-4 py-3 bg-[#1b1f24] border-b border-[#2E343B] flex items-center justify-between sticky top-0 z-20">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#F57C00] flex items-center justify-center text-[#141619]">
            <Clapperboard className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-extrabold leading-none">
              DIRECTOR<span className="text-[#F57C00]">IA</span>
            </h1>
            <p className="text-[11px] text-[#A0AAB5] mt-0.5">Ensaya con imágenes, dispara 1 video</p>
          </div>
        </div>
        <span className="text-[11px] px-2.5 py-1 rounded-full bg-[#2E343B] text-[#D4AF37] font-semibold flex items-center gap-1">
          {locked ? <Lock className="w-3 h-3" /> : <LockOpen className="w-3 h-3" />}
          {locked ? `Video en espera ${(cfg.dailyQuotaHours - (hoursSince || 0)).toFixed(1)}h` : "Video disponible"}
        </span>
      </header>

      {busy && <div className="px-4 py-2 text-xs bg-[#F57C00] text-[#141619] font-bold sticky top-[60px] z-10">{busy}</div>}

      <main className="flex-1 p-4 max-w-2xl w-full mx-auto space-y-4">
        {tab === "brief" && (
          <section className="space-y-4">
            <div className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-4 space-y-3">
              <label className="block text-xs font-bold uppercase tracking-wider text-[#D4AF37]">1. Idea del reel (una acción simple)</label>
              <textarea
                rows={3}
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                className="w-full rounded-lg bg-[#141619] border border-[#2E343B] p-3 text-sm focus:outline-none focus:border-[#F57C00]"
              />
              <div className="grid grid-cols-2 gap-2">
                {(["9:16", "16:9"] as const).map((a) => (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setAspect(a)}
                    className={`py-2.5 rounded-lg text-xs font-bold border ${
                      aspect === a ? "bg-[#F57C00] text-[#141619] border-[#F57C00]" : "bg-[#141619] text-[#A0AAB5] border-[#2E343B]"
                    }`}
                  >
                    {a === "9:16" ? "Vertical 9:16" : "Horizontal 16:9"}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-4 space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">Foto de referencia (opcional)</div>
              <p className="text-[11px] text-[#A0AAB5]">
                La directora la usa para tomar el lugar, los materiales y el objeto reales. No se copian textos, logos ni personas.
              </p>
              {refImg ? (
                <div className="flex items-center gap-3">
                  <img src={refImg.dataUrl} alt="Referencia" className="w-16 h-16 rounded-lg object-cover border border-[#2E343B]" />
                  <div className="flex-1 text-[11px] text-[#A0AAB5] truncate">{refImg.name}</div>
                  <button type="button" onClick={() => setRefImg(null)} className="px-3 py-2 rounded-lg bg-[#2E343B] text-[11px] font-bold">
                    Quitar
                  </button>
                </div>
              ) : (
                <label className="block w-full text-center py-2.5 rounded-lg bg-[#2E343B] text-xs font-bold cursor-pointer">
                  Elegir de galería o archivos
                  <input type="file" accept="image/*" className="hidden" onChange={onPickRef} />
                </label>
              )}
            </div>

            <div className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">2. Marca</span>
                <ShieldCheck className="w-4 h-4 text-[#F57C00]" />
              </div>
              {brands.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setBrandId(b.id)}
                  className={`w-full text-left p-3 rounded-lg border ${
                    b.id === brandId ? "bg-[#2E343B]/70 border-[#F57C00]" : "bg-[#141619] border-[#2E343B]"
                  }`}
                >
                  <div className="font-bold text-sm">{b.brandName}</div>
                  <p className="text-xs text-[#A0AAB5] mt-1">{b.contactLine}</p>
                </button>
              ))}
              <div className="pt-2 border-t border-[#2E343B] space-y-2">
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nombre de marca nueva"
                  className="w-full rounded-lg bg-[#141619] border border-[#2E343B] px-2.5 py-2 text-xs"
                />
                <div className="flex gap-2">
                  <input
                    value={newContact}
                    onChange={(e) => setNewContact(e.target.value)}
                    placeholder="Contacto exacto del rótulo"
                    className="flex-1 rounded-lg bg-[#141619] border border-[#2E343B] px-2.5 py-2 text-xs"
                  />
                  <button type="button" onClick={addBrand} className="px-3 py-2 rounded-lg bg-[#2E343B] text-xs font-bold">
                    Guardar
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={doPlan}
              disabled={!!busy}
              className="w-full py-4 rounded-xl bg-[#F57C00] text-[#141619] font-black text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Sparkles className="w-5 h-5" /> PLANEAR 3 ESCENAS (NO GASTA VIDEO)
            </button>
          </section>
        )}

        {tab === "studio" && (
          <section className="space-y-4">
            {options && !plan && (
              <div className="space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">Elige la escena</h2>
                {options.map((o, i) => (
                  <div key={i} className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-4 space-y-1.5 text-xs">
                    <div className="font-extrabold text-[#F57C00] text-sm">
                      {i + 1}. {o.title || `Opción ${i + 1}`}
                    </div>
                    {o.summary && <p>{o.summary}</p>}
                    <p className="text-[#A0AAB5]"><strong>Lugar:</strong> {o.location}</p>
                    <p className="text-[#A0AAB5]"><strong>Objeto:</strong> {o.activeProp}</p>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => adoptPlan(o)}
                      className="w-full mt-2 py-2.5 rounded-lg bg-[#F57C00] text-[#141619] font-black text-xs disabled:opacity-50"
                    >
                      USAR ESTA ESCENA
                    </button>
                  </div>
                ))}
              </div>
            )}

            {plan && (
              <div className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-4 space-y-1.5 text-xs">
                <h2 className="font-bold uppercase tracking-wider text-[#D4AF37]">Biblia de escena</h2>
                {plan.title && <p><strong>Escena:</strong> {plan.title}</p>}
                <p><strong>Lugar:</strong> {plan.location}</p>
                <p><strong>Persona:</strong> {plan.characterIdentity}</p>
                <p>
                  <strong>Objeto activo:</strong> {plan.activeProp} ({plan.hand === "left_hand" ? "mano izquierda" : "mano derecha"})
                </p>
                <p className="text-[#A0AAB5]"><strong>Movimiento:</strong> {plan.motionPrompt}</p>
                <p className="text-[#A0AAB5]"><strong>Locución sugerida:</strong> {plan.voiceover}</p>
                {options && options.length > 1 && (
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => {
                      setPlan(null);
                      resetStudio();
                    }}
                    className="w-full mt-2 py-2 rounded-lg bg-[#2E343B] text-[11px] font-bold disabled:opacity-50"
                  >
                    Elegir otra escena (se pierden las imágenes de esta)
                  </button>
                )}
              </div>
            )}

            {plan && (
              <>
                <ImageCard
                  title="IMAGEN INICIAL"
                  img={startImg}
                  disabled={!!busy}
                  onRegen={() => generate("start")}
                  onApprove={() => approve("start")}
                  onFile={(f) => uploadLocal("start", f)}
                  onManualApprove={() => manualApprove("start")}
                />
                <ImageCard
                  title="IMAGEN FINAL"
                  img={endImg}
                  disabled={!!busy || !startImg?.approved}
                  onRegen={() => generate("end")}
                  onApprove={() => approve("end")}
                  onFile={(f) => uploadLocal("end", f)}
                  onManualApprove={() => manualApprove("end")}
                />

                <div className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-3.5 space-y-2.5">
                  <span className="text-xs font-extrabold text-[#F57C00] flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5" /> CONTINUIDAD INICIO vs FINAL
                  </span>
                  <button
                    type="button"
                    onClick={checkContinuity}
                    disabled={!!busy || !startImg?.approved || !endImg?.approved}
                    className="w-full py-2.5 rounded-lg bg-[#2E343B] text-xs font-bold disabled:opacity-40"
                  >
                    Auditar continuidad
                  </button>
                  {contError && !cont && (
                    <button
                      type="button"
                      onClick={manualContinuity}
                      disabled={!!busy}
                      className="w-full py-2 rounded-lg bg-[#141619] border border-[#2E343B] text-[11px] font-bold disabled:opacity-40"
                    >
                      El auditor no respondió: aprobar continuidad manualmente
                    </button>
                  )}
                  {cont && (
                    <div
                      className={`text-[11px] p-2 rounded-lg border ${
                        cont.passed
                          ? "border-emerald-500/40 text-emerald-300 bg-emerald-950/30"
                          : "border-amber-500/40 text-amber-200 bg-amber-950/30"
                      }`}
                    >
                      <strong>{cont.manual ? "Revisión manual: APROBADA" : `${cont.passed ? "PASÓ" : "FALLÓ"} (${cont.score}/100)`}</strong>
                      {cont.violations.map((v, i) => (
                        <div key={i}>• {v}</div>
                      ))}
                      {!cont.passed && cont.fix && <div className="mt-1">Sugerencia: {cont.fix}</div>}
                    </div>
                  )}
                </div>

                <div className={`rounded-xl p-4 space-y-2 border ${ready ? "border-[#F57C00] bg-[#1d2127]" : "border-[#2E343B] bg-[#1d2127]"}`}>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">Compuerta del video</div>
                  <ul className="text-[11px] text-[#A0AAB5] space-y-0.5">
                    <li>{check(startImg?.approved && startImg.audit?.passed)} Imagen inicial auditada y aprobada</li>
                    <li>{check(endImg?.approved && endImg.audit?.passed)} Imagen final auditada y aprobada</li>
                    <li>{check(cont?.passed)} Continuidad aprobada</li>
                    <li>{check(!locked)} Cupo de video disponible</li>
                  </ul>
                  <button
                    type="button"
                    onClick={fire}
                    disabled={!ready || !!busy}
                    className={`w-full py-4 rounded-xl font-black text-sm flex items-center justify-center gap-2 ${
                      ready && !busy ? "bg-[#F57C00] text-[#141619]" : "bg-[#2E343B] text-[#A0AAB5] cursor-not-allowed"
                    }`}
                  >
                    <Video className="w-5 h-5" /> DISPARAR VIDEO DEL DÍA
                  </button>
                </div>
              </>
            )}

            {rawUrl && (
              <div className="bg-[#1d2127] border border-[#F57C00] rounded-xl p-4 space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#F57C00]">Video generado</h2>
                <video src={labeled?.url || rawUrl} controls playsInline className="w-full rounded-lg bg-black max-h-96" />
                {labeled && (
                  <button
                    type="button"
                    onClick={() => save(labeled.blob, `DirectorIA_rotulado_${Date.now()}.${labeled.ext}`)}
                    className="w-full py-3 rounded-lg bg-[#D4AF37] text-[#141619] font-extrabold text-xs flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" /> GUARDAR REEL CON RÓTULO (WebM)
                  </button>
                )}
                {rawVideo && (
                  <button
                    type="button"
                    onClick={() => save(rawVideo, `DirectorIA_original_${Date.now()}.mp4`)}
                    className="w-full py-3 rounded-lg bg-[#2E343B] text-xs font-bold flex items-center justify-center gap-2"
                  >
                    <Download className="w-4 h-4" /> GUARDAR VIDEO ORIGINAL (MP4)
                  </button>
                )}
              </div>
            )}

            <div className="bg-[#0e1013] border border-[#2E343B] rounded-xl p-3 space-y-1.5 max-h-60 overflow-y-auto font-mono text-[11px]">
              <div className="text-[#A0AAB5] font-bold pb-1 border-b border-[#2E343B]">CONSOLA</div>
              {logs.length === 0 && <p className="text-[#A0AAB5]">Pulsa Planear en la pestaña Encargo.</p>}
              {logs.map((l) => (
                <div key={l.id} className="leading-snug break-words">
                  <span className="text-[#A0AAB5]">[{l.t}]</span>{" "}
                  <span
                    className={
                      l.level === "error"
                        ? "text-red-400"
                        : l.level === "warn"
                        ? "text-amber-300"
                        : l.level === "ok"
                        ? "text-emerald-400"
                        : "text-[#F4F6F8]"
                    }
                  >
                    {l.msg}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === "settings" && <EnginesTab cfg={cfgRaw} onChange={updateCfg} log={log} />}
      </main>

      <nav className="fixed bottom-0 inset-x-0 bg-[#1b1f24] border-t border-[#2E343B] grid grid-cols-3 z-20">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`py-3 flex flex-col items-center gap-1 text-xs font-bold ${tab === t.id ? "text-[#F57C00]" : "text-[#A0AAB5]"}`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
