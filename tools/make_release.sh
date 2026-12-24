#!/bin/bash
# تجميع نسخة الويندوز الكاملة: runtime/node.exe + launcher.js + app + سكربتات الويندوز ⇒ dist/LavaPOS-<ver>.zip ثم ملف التثبيت dist/LavaPOS-<ver>.exe
# الاستعمال: tools/make_release.sh /path/to/node.exe
set -euo pipefail
R="$(cd "$(dirname "$0")/.." && pwd)"
NODE_EXE="${1:?مسار node.exe مطلوب}"
VER=$(node -e "console.log(require('$R/app/version.json').version)")
OUT="$R/dist/LavaPOS-$VER"
mkdir -p "$R/dist"
test ! -e "$OUT" || { echo "المجلد موجود: $OUT"; exit 1; }
mkdir -p "$OUT/runtime" "$OUT/data"
cp "$NODE_EXE" "$OUT/runtime/node.exe"
cp -r "$R/app" "$OUT/app"
cp "$R/launcher.js" "$OUT/"
cp "$R/windows/"* "$OUT/"
(cd "$R/dist" && python3 -c "import shutil,sys; shutil.make_archive(sys.argv[1], 'zip', '.', sys.argv[2])" "LavaPOS-$VER" "LavaPOS-$VER")
echo "$R/dist/LavaPOS-$VER.zip"
# ملف التثبيت الواحد (EXE) من المجلد نفسه، ~5 دقائق. FAST=1 تجربة سريعة بضغط خفيف (لا تُنشر)
"$R/tools/exe/build_exe.sh" "$OUT" "$R/dist/LavaPOS-$VER.exe"
