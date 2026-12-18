#!/bin/bash
# Builds Rabbit Punch twice: Rabbit-Punch-<v>.apk (no native code) and
# Rabbit-Punch-Link-<v>.apk (adds Ableton Link Audio, GPLv2+).
set -euo pipefail
V=$(grep -rhoP "VERSION\s*=\s*'\K[0-9.]+" app/assets | head -1)
CODE=$(echo "$V" | awk -F. '{print $1*10000+$2*100+$3}')
BT="$ANDROID_HOME/build-tools/35.0.0"
JAR="$ANDROID_HOME/platforms/android-35/android.jar"
echo "Version $V ($CODE)"
rm -rf out && mkdir -p out/classes
"$BT/aapt2" compile --dir app/res -o out/res.zip
"$BT/aapt2" link -I "$JAR" --manifest app/AndroidManifest.xml -A app/assets \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$CODE" --version-name "$V" \
  -o out/base.apk out/res.zip
javac --release 8 -Xlint:-options -Xlint:-deprecation -encoding UTF-8 -cp "$JAR" -d out/classes app/src/*.java
"$BT/d8" --lib "$JAR" --min-api 26 --output out $(find out/classes -name '*.class')
(cd out && zip -q base.apk classes.dex)
sign() { "$BT/zipalign" -f -p 4 "$1" "$1.al"; "$BT/apksigner" sign --ks "${KS_PATH:-app/signing.p12}" --ks-pass env:KS_PASS --out "$2" "$1.al"; "$BT/apksigner" verify "$2"; }
# ---- native libraries: Ableton Link Audio + stem splitter ----
NDK="${ANDROID_NDK_LATEST_HOME:-${ANDROID_NDK_HOME:-}}"
[ -n "$NDK" ] || { echo "NDK missing"; exit 1; }
bash .github/fetch-native.sh out
TC="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"
DM=out/demucs.cpp
for ABI in arm64-v8a:aarch64-linux-android26 armeabi-v7a:armv7a-linux-androideabi26; do
  A=${ABI%%:*}; T=${ABI#*:}
  mkdir -p "out/lib/$A" "out/obj/$A"
  "$TC/$T-clang++" -std=c++17 -O2 -shared -fPIC -Wno-multichar -DLINK_PLATFORM_LINUX=1 -DLINK_PLATFORM_UNIX=1 \
    -I out/link/include -I out/link/modules/asio-standalone/include \
    app/jni/linkaudio_jni.cpp -o "out/lib/$A/liblinkaudio.so" -static-libstdc++ -latomic -Wl,-z,max-page-size=16384
  FL="-std=c++17 -O3 -DNDEBUG -fPIC -fno-math-errno -freciprocal-math -fno-signed-zeros -I $DM/src -I $DM/vendor/eigen -I app/jni"
  [ "$A" = armeabi-v7a ] && FL="$FL -mfpu=neon"
  OBJS=""
  for f in $DM/src/*.cpp app/jni/stems_jni.cpp; do
    o="out/obj/$A/$(basename "$f" .cpp).o"; "$TC/$T-clang++" $FL -c "$f" -o "$o" & OBJS="$OBJS $o"
  done
  wait
  "$TC/$T-clang++" -shared $OBJS -o "out/lib/$A/libstems.so" -static-libstdc++ -latomic -Wl,-z,max-page-size=16384
  "$TC/$T-clang++" -std=c++17 -O2 -shared -fPIC -D__ANDROID_UNAVAILABLE_SYMBOLS_ARE_WEAK__ -Werror=unguarded-availability \
    app/jni/monitor_jni.cpp -o "out/lib/$A/libmonitor.so" -laaudio -static-libstdc++ -Wl,-z,max-page-size=16384
  "$TC/llvm-strip" --strip-unneeded out/lib/$A/*.so
  ls -la out/lib/$A/
done
(cd out && zip -qr base.apk lib)
sign out/base.apk "out/Rabbit-Punch-$V.apk"
echo "BUILD OK $V"
