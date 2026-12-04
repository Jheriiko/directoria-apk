import { useRef } from "react";
import { CircleCheck, Image as ImageIcon, RefreshCw, Upload } from "lucide-react";
import type { AuditResult, ImgData } from "../lib/providers";

export type StudioAudit = AuditResult & { manual?: boolean };

export interface StudioImg extends ImgData {
  dataUrl: string;
  audit?: StudioAudit;
  /** Mensaje cuando el auditor no pudo correr (permite revisión manual). */
  auditError?: string;
  approved: boolean;
  source: "api" | "local";
}

interface Props {
  title: string;
  img: StudioImg | null;
  disabled: boolean;
  /** El botón Generar depende de cupo/estado; las cargas locales no. */
  canGenerate?: boolean;
  onRegen: () => void;
  onApprove: () => void;
  onFile: (file: File) => void;
  onManualApprove: () => void;
}

export default function ImageCard({ title, img, disabled, canGenerate = true, onRegen, onApprove, onFile, onManualApprove }: Props) {
  const galleryRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ""; // permite elegir la misma imagen otra vez
    if (f) onFile(f);
  };

  const audit = img?.audit;
  const canApprove = !disabled && !!img && !!audit?.passed && !img.approved;

  return (
    <div className="bg-[#1d2127] border border-[#2E343B] rounded-xl p-3.5 space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-extrabold text-[#F57C00]">{title}</span>
        <span className="flex items-center gap-2">
          {img && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#2E343B] text-[#A0AAB5]">
              {img.source === "local" ? "Imagen local" : "Generada por API"}
            </span>
          )}
          {img?.approved && (
            <span className="text-[11px] text-emerald-400 flex items-center gap-1">
              <CircleCheck className="w-3.5 h-3.5" /> Aprobada
            </span>
          )}
        </span>
      </div>

      {img ? (
        <>
          <img src={img.dataUrl} alt={title} className="w-full max-h-80 object-contain rounded-lg bg-black" />
          {audit && (
            <div
              className={`text-[11px] p-2 rounded-lg border ${
                audit.passed
                  ? "border-emerald-500/40 text-emerald-300 bg-emerald-950/30"
                  : "border-amber-500/40 text-amber-200 bg-amber-950/30"
              }`}
            >
              <strong>
                {audit.manual ? "Revisión manual: APROBADA" : `Auditoría: ${audit.passed ? "PASÓ" : "FALLÓ"} (${audit.score}/100)`}
              </strong>
              {audit.violations.map((v, i) => (
                <div key={i}>• {v}</div>
              ))}
            </div>
          )}
          {img.auditError && !audit && (
            <div className="text-[11px] p-2 rounded-lg border border-amber-500/40 text-amber-200 bg-amber-950/30 space-y-1.5">
              <div>No se pudo auditar: {img.auditError.slice(0, 200)}</div>
              <button
                type="button"
                disabled={disabled}
                onClick={onManualApprove}
                className="w-full py-2 rounded-lg bg-[#2E343B] text-[#F4F6F8] text-[11px] font-bold disabled:opacity-40"
              >
                Revisé la imagen yo: aprobar manualmente
              </button>
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-[#A0AAB5]">Aún no hay imagen: genérala por API o súbela desde tu teléfono.</p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={disabled || !canGenerate}
          onClick={onRegen}
          className="py-2.5 rounded-lg bg-[#2E343B] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
        >
          <RefreshCw className="w-3.5 h-3.5" /> {img ? "Regenerar" : "Generar"}
        </button>
        <button
          type="button"
          disabled={!canApprove}
          onClick={onApprove}
          className="py-2.5 rounded-lg bg-[#F57C00] text-[#141619] text-xs font-extrabold disabled:opacity-40"
        >
          Aprobar
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => galleryRef.current?.click()}
          className="py-2.5 rounded-lg bg-[#141619] border border-[#2E343B] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
        >
          <ImageIcon className="w-3.5 h-3.5" /> Galería
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => fileRef.current?.click()}
          className="py-2.5 rounded-lg bg-[#141619] border border-[#2E343B] text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-40"
        >
          <Upload className="w-3.5 h-3.5" /> Archivo
        </button>
      </div>
      <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={pick} />
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={pick}
      />
    </div>
  );
}
