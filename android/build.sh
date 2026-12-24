#!/bin/bash
# يبني تطبيق أندرويد من كود نسخة الحاسبة: build.sh [مجلد app]. الإصدار من version.json نفسه
set -euo pipefail; cd "$(dirname "$0")"; SRC="${1:-../app}"; TC=toolchain; O=build
V=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['version'])" "$SRC/version.json"); V="${2:-$V}"; VC=$(python3 -I -c "import sys;a,b,c=map(int,sys.argv[1].split('.'));print(a*10000+b*100+c)" "$V")
python3 web/build_web.py "$SRC" $O/web "$V"; rm -rf $O/classes $O/dex $O/gen; mkdir -p $O/classes $O/dex $O/gen $O/dist
# مفتاح التوقيع: مرة واحدة ويبقى؛ توقيع آخر = لا يقبل أندرويد التحديث
if [ ! -f keys/pos.jks ]; then umask 077; python3 -I -c "import secrets;print(secrets.token_urlsafe(24))" > keys/pass; keytool -genkeypair -keystore keys/pos.jks -alias pos -keyalg RSA -keysize 3072 -validity 12000 -storepass:file keys/pass -keypass:file keys/pass -dname "CN=Lava Tools, O=Lava Tools, C=IQ"; umask 022; fi
aapt2 compile --dir app/res -o $O/res.zip
aapt2 link -o $O/u.apk -I $TC/android.jar --manifest app/AndroidManifest.xml -A $O/web --java $O/gen --min-sdk-version 26 --target-sdk-version 34 --version-code "$VC" --version-name "$V" $O/res.zip
java -m jdk.compiler/com.sun.tools.javac.Main -source 8 -target 8 -encoding UTF-8 -nowarn -bootclasspath $TC/android.jar:$TC/stubs -d $O/classes $(find app/java $O/gen -name '*.java') 2>&1 | grep -vE "^(Note|warning|[0-9]+ warning)" || true
[ -f $O/classes/autos/lavatools/pos/MainActivity.class ] || { echo "فشل الترجمة"; exit 1; }
java -cp $TC/r8.jar com.android.tools.r8.D8 --release --min-api 26 --lib $TC/android.jar --output $O/dex $(find $O/classes -name '*.class'); (cd $O/dex; zip -qj ../u.apk classes.dex)
zipalign -f -p 4 $O/u.apk $O/a.apk; F=$O/dist/LavaPOS-$V.apk; apksigner sign --ks keys/pos.jks --ks-key-alias pos --ks-pass file:keys/pass --min-sdk-version 26 --out "$F" $O/a.apk; apksigner verify --min-sdk-version 26 "$F"
ls -la "$F"; aapt2 dump badging "$F" | grep -E "^package|sdkVersion|permission|label:"
