#!/bin/bash
# يبني ملف التثبيت: build_exe.sh <مجلد LavaPOS-<الإصدار>> <الملف الناتج.exe>
# makensis و NSISDIR من مجلد nsis/ هنا (بلا تنصيب على السيرفر)
set -euo pipefail
X=$(cd "$(dirname "$0")" && pwd); N=$X/../nsis; SRC=$(cd "$1" && pwd); OUT=$(realpath -m "$2"); ART=$(mktemp -d); trap 'rm -rf "$ART"' EXIT
VER=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['version'])" "$SRC/app/version.json")
python3 "$X/make_assets.py" "$SRC" "$ART" >&2
export LC_ALL=C.UTF-8 NSISDIR="${NSISDIR:-$N/official/nsis-3.11}"
nice -n "${NICE:-5}" "${MAKENSIS:-$N/makensis}" -V2 -WX ${FAST:+-DFAST} ${SANDBOX:+-DSANDBOX} -INPUTCHARSET UTF8 -DVERSION="$VER" -DSRC="$SRC" -DART="$ART" -DOUT="$OUT" "$X/LavaPOS.nsi"
ls -la "$OUT"
