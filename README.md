# EP Pocket

A Rabbit R1 (Android) companion for the Teenage Engineering EP-133 K.O. II: chords, pads, sequencer,
sampler, a built-in synth and drum synth, Euclidean and generative drums, K.O. II sample manager, clip grabbing, on-device stem splitting,
SP-1 stem packs, Ableton Link tempo sync and Link Audio from the iPad, and K.O. II USB-audio monitoring.

**Download:** [EP-Pocket.apk](https://github.com/cjdanoy/ep-pocket-app/raw/main/EP-Pocket.apk)

Current version: 2.8.0. Installs over any earlier version and keeps your sounds and settings.
(`Rabbit-Punch.apk` is the same file, kept so that link still works.)

Free software under the GPL v3 or later: full source in [`source/`](source), licenses in [NOTICE.md](NOTICE.md).
Not made by or affiliated with teenage engineering, rabbit, Ableton or Meta.

## Using the R1's side button (CipherOS)

On CipherOS the side button is the power key, and Android never hands the power key to apps. To use it in EP Pocket, remap it once (this needs a root/userdebug build; if `adb root` says it can't run as root, this won't work on your install):

```bash
cd ~/Downloads/platform-tools && ./adb root && sleep 2 && ./adb shell 'mkdir -p /data/system/devices/keylayout && printf "key 116   F1   WAKE\n" > /data/system/devices/keylayout/mtk-pmic-keys.kl && printf "key 114   F1   WAKE\nkey 116   F1   WAKE\n" > /data/system/devices/keylayout/mtk-kpd.kl && chmod 644 /data/system/devices/keylayout/*.kl && restorecon -R /data/system/devices' && ./adb reboot
```

After that the button still wakes the screen, but it no longer sleeps it or opens the power menu (use the quick-settings power button instead). EP Pocket picks it up automatically. To undo:

```bash
cd ~/Downloads/platform-tools && ./adb root && sleep 2 && ./adb shell rm /data/system/devices/keylayout/mtk-pmic-keys.kl /data/system/devices/keylayout/mtk-kpd.kl && ./adb reboot
```
