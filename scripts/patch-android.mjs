// Ajustes al proyecto Android generado por Capacitor (se ejecuta después de `cap sync`).
import fs from "node:fs";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const manifestPath = "android/app/src/main/AndroidManifest.xml";
const gradlePath = "android/app/build.gradle";

let manifest = fs.readFileSync(manifestPath, "utf8");
if (!manifest.includes("android.permission.INTERNET")) {
  manifest = manifest.replace("</manifest>", '    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>');
}
if (!manifest.includes("usesCleartextTraffic")) {
  // Permite proveedores propios o FreeLLMAPI en la red local sin HTTPS.
  manifest = manifest.replace("<application", '<application android:usesCleartextTraffic="true"');
}
fs.writeFileSync(manifestPath, manifest);

let gradle = fs.readFileSync(gradlePath, "utf8");
const [maj, min, pat] = pkg.version.split(".").map(Number);
const code = maj * 10000 + min * 100 + (pat || 0);
gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${code}`).replace(/versionName\s+"[^"]*"/, `versionName "${pkg.version}"`);
fs.writeFileSync(gradlePath, gradle);

console.log(`Android parcheado: versión ${pkg.version} (code ${code}), INTERNET + cleartext.`);
