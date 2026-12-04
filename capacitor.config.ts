import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.vectra.directoria",
  appName: "DirectorIA",
  webDir: "dist",
  server: { androidScheme: "https" },
  android: { allowMixedContent: true },
};

export default config;
