/// <reference types="vite/client" />

// Valores por defecto de FreeLLMAPI que inyecta scripts/freellmapi-detect.mjs (archivo .env.production.local).
// Si no existen, la app se comporta exactamente igual que antes (Google por defecto).
interface ImportMetaEnv {
  readonly VITE_FREELLMAPI_BASE_URL?: string;
  readonly VITE_FREELLMAPI_API_KEY?: string;
  readonly VITE_FREELLMAPI_MODEL_DIRECTOR?: string;
  readonly VITE_FREELLMAPI_MODEL_AUDITOR?: string;
  readonly VITE_FREELLMAPI_MODEL_IMAGE?: string;
}
