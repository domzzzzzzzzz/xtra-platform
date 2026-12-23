#!/usr/bin/env bash
# Tests the app and builds android/build/xtra-door.apk with Ubuntu's own packages, no Android Studio:
#   sudo apt-get install -y openjdk-21-jdk-headless aapt apksigner zipalign dalvik-exchange libandroid-23-java junit4
# Signing: KEYSTORE=/path/to.keystore KEYSTORE_PASSWORD=... (key alias "xtra"). Without them a throwaway key is used:
# fine for checking the build, but phones refuse it as an update of the real app.
set -euo pipefail
cd "$(dirname "$0")"
PLATFORM=/usr/lib/android-sdk/platforms/android-23/android.jar
JUNIT=/usr/share/java/junit4.jar:/usr/share/java/hamcrest-core.jar
rm -rf build; mkdir -p build/{gen,classes,test}

javac --release 8 -Xlint:-options -d build/test src/com/xtratickets/door/{Bytes,Ndef,SmartTap}.java -cp "$JUNIT" test/*.java
java -cp "build/test:$JUNIT" org.junit.runner.JUnitCore com.xtratickets.door.SmartTapTest
[ "${1:-}" = test ] && exit 0

aapt package -f -m -J build/gen -M AndroidManifest.xml -S res -I "$PLATFORM"
javac -source 8 -target 8 -Xlint:-options -bootclasspath "$PLATFORM" -d build/classes $(find src build/gen -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output=build/classes.dex build/classes
aapt package -f -M AndroidManifest.xml -S res -I "$PLATFORM" -F build/raw.apk
(cd build && aapt add raw.apk classes.dex >/dev/null)
zipalign -f 4 build/raw.apk build/aligned.apk
if [ -z "${KEYSTORE:-}" ]; then
  export KEYSTORE=build/test.keystore KEYSTORE_PASSWORD=throwaway
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEYSTORE_PASSWORD" -alias xtra -keyalg RSA -keysize 2048 -validity 365 -dname CN=test 2>/dev/null
fi
export KEYSTORE_PASSWORD
apksigner sign --ks "$KEYSTORE" --ks-key-alias xtra --ks-pass env:KEYSTORE_PASSWORD --min-sdk-version 26 --out build/xtra-door.apk build/aligned.apk
apksigner verify --min-sdk-version 26 build/xtra-door.apk
ls -l build/xtra-door.apk
