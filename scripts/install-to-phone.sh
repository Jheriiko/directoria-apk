#!/usr/bin/env bash
# Copia el APK a /sdcard/Download del teléfono (USB con depuración activada) y lo instala.
set -euo pipefail
APK="${1:-$(ls out/DirectorIA-v*-debug.apk | tail -1)}"
adb push "$APK" /sdcard/Download/"$(basename "$APK")"
adb install -r "$APK" || echo "Si falla por firma distinta: desinstala la app anterior y vuelve a instalar."
echo "Listo: /sdcard/Download/$(basename "$APK")"
