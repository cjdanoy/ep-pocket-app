#!/bin/bash
# Builds EP-Pocket-<v>.apk, including the native parts (Ableton Link Audio,
# the demucs stem splitter and the AAudio monitor).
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
  "$TC/$T-clang" -std=c99 -O2 -shared -fPIC -I out/libpo32/core/include \
    out/libpo32/core/src/po32.c out/libpo32/core/src/po32_patch_import.c out/libpo32/core/src/po32_synth.c app/jni/po32_jni.c \
    -o "out/lib/$A/libpo32.so" -lm -Wl,-z,max-page-size=16384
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
  if [ "$A" = arm64-v8a ]; then   # offline voice (whisper.cpp): arm64 only, the R1 is arm64
    W=out/whisper.cpp; WB=out/wbuild-$A
    cmake -S $W -B $WB -DCMAKE_TOOLCHAIN_FILE=$NDK/build/cmake/android.toolchain.cmake -DANDROID_ABI=$A -DANDROID_PLATFORM=android-26 \
      -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_EXAMPLES=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF \
      -DGGML_OPENMP=OFF -DGGML_NATIVE=OFF -DGGML_LLAMAFILE=OFF > out/wcmake.log 2>&1 || { tail -40 out/wcmake.log; exit 1; }
    cmake --build $WB -j4 --target whisper > out/wbuild.log 2>&1 || { tail -60 out/wbuild.log; exit 1; }
    "$TC/$T-clang++" -std=c++17 -O2 -shared -fPIC -I $W/include -I $W/ggml/include app/jni/voice_jni.cpp \
      -Wl,--start-group $(find $WB -name '*.a') -Wl,--end-group -o "out/lib/$A/libvoice.so" -static-libstdc++ -llog -lm -Wl,-z,max-page-size=16384
  fi
  "$TC/llvm-strip" --strip-unneeded out/lib/$A/*.so
  ls -la out/lib/$A/
done
(cd out && zip -qr base.apk lib)
sign out/base.apk "out/EP-Pocket-$V.apk"
# ---- Eepy Pal 3: the same app as its own install (package com.danoy.eepypal3) with the big-screen layout for phones ----
sed -e 's/com.danoy.eppocket.screen/com.danoy.eepypal3.screen/' -e 's/<application android:label="Eepy Pal"/<application android:label="Eepy Pal 3"/' -e '/android:name=".HomeActivity"/s/android:enabled="true"/android:enabled="false"/' -e '/android:name=".SideButton"/s/android:enabled="true"/android:enabled="false"/' app/AndroidManifest.xml > out/Manifest3.xml      # a phone keeps its own home screen
grep 'name=".HomeActivity"' out/Manifest3.xml | grep -q 'enabled="false"'
grep 'name=".SideButton"' out/Manifest3.xml | grep -q 'enabled="false"'
grep -q 'android:label="Eepy Pal 3"' out/Manifest3.xml
"$BT/aapt2" link -I "$JAR" --manifest out/Manifest3.xml -A app/assets --rename-manifest-package com.danoy.eepypal3 \
  --min-sdk-version 26 --target-sdk-version 34 --version-code "$CODE" --version-name "$V" \
  -o out/v3.apk out/res.zip
(cd out && zip -q v3.apk classes.dex && zip -qr v3.apk lib)
sign out/v3.apk "out/EP-Pocket-3-$V.apk"
echo "BUILD OK $V (+ Eepy Pal 3)"
