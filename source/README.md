# Rabbit Punch source

Build (Linux, Android SDK build-tools 35 + platform 35 + NDK):

    export KS_PATH=/path/to/your-keystore.p12 KS_PASS=your-password
    bash .github/build.sh        # -> out/Rabbit-Punch-<version>.apk

`.github/fetch-native.sh` pulls the pinned third-party sources (Ableton Link, demucs.cpp + Eigen).
The official builds are signed with a private key that isn't published.
