#!/bin/bash
# Essais sur émulateur : tests, puis redémarrage avec le téléphone encore verrouillé.
set -x
P=io.github.chrissorbadere.alarmes
O=/tmp/essais; mkdir -p $O
# Mise à jour réelle : version publiée 1.25, une alarme créée à la main, puis nouvel APK signé par-dessus
if [ -f /tmp/ancien.apk ] && [ -f /tmp/nouveau.apk ]; then
  adb root; sleep 4; adb wait-for-device
  adb shell settings put global auto_time 0; adb shell date 122206002026
  adb install /tmp/ancien.apk; adb shell pm grant $P android.permission.POST_NOTIFICATIONS
  adb shell am start -n $P/.MainActivity; sleep 15
  adb shell input tap 949 1945; sleep 3; adb exec-out screencap -p > $O/v1-editeur.png
  adb shell input tap 930 190; sleep 3; adb exec-out screencap -p > $O/v1-liste.png
  adb shell dumpsys alarm | grep -E "RTC_WAKEUP.*$P" | sort -u > $O/maj.txt
  adb install -r /tmp/nouveau.apk 2>&1 | tee -a $O/maj.txt; sleep 6
  echo "== après mise à jour, appli pas encore ouverte" >> $O/maj.txt
  adb shell dumpsys alarm | grep -E "RTC_WAKEUP.*$P" | sort -u >> $O/maj.txt
  adb shell am start -n $P/.MainActivity; sleep 15; adb exec-out screencap -p > $O/v2-liste.png
  adb shell input tap 949 1945; sleep 3; adb exec-out screencap -p > $O/v2-editeur.png
  adb shell dumpsys alarm | grep -E "RTC_WAKEUP.*$P" | sort -u >> $O/maj.txt
  adb uninstall $P; adb shell settings put global auto_time 1
fi
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb install -r android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell settings put global stay_on_while_plugged_in 3
adb shell cmd notification set_dnd off
T=io.github.chrissorbadere.alarmes.AlarmesTest
for t in a_deuxAlarmesMemeHeure b_uneAlarme c_changementDeFuseau d_programmeLong; do
  adb shell am instrument -w -e class $T#$t $P.test/androidx.test.runner.AndroidJUnitRunner | tee -a $O/tests.txt
done
adb pull /sdcard/deux.png $O/ ; adb pull /sdcard/une.png $O/
adb shell am start -n $P/.MainActivity; sleep 15; adb exec-out screencap -p > $O/appli.png
adb logcat -d | grep -iE "Capacitor|chromium.*(Uncaught|Error)|AndroidRuntime|LiveUpdate" | tail -60 > $O/logcat.txt
adb shell am force-stop $P
adb shell am instrument -w -e class $T#z_avantRedemarrage $P.test/androidx.test.runner.AndroidJUnitRunner | tee -a $O/tests.txt
adb shell locksettings set-pin 1234
adb reboot; adb wait-for-device
until [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]; do sleep 2; done
sleep 25
{ echo "== état utilisateur"; adb shell dumpsys activity | grep -m3 -iE "RUNNING_(UN)?LOCKED"; echo "== alarmes du paquet"; adb shell dumpsys alarm | grep -E "RTC_WAKEUP.*$P" | sort -u | head; } | tee $O/redemarrage.txt
for i in $(seq 1 40); do adb shell dumpsys activity services $P | grep -q "AlarmService" && break; sleep 8; done
sleep 4; adb exec-out screencap -p > $O/verrouille.png
{ echo "== service"; adb shell dumpsys activity services $P | grep -E "ServiceRecord|isForeground"; adb shell dumpsys activity | grep -m3 -iE "RUNNING_(UN)?LOCKED"; adb logcat -d -s Alarmes | tail -30; } | tee -a $O/redemarrage.txt
# tout est visible dans les annotations du workflow
grep -E "OK \(|FAILURES|Error|délai|at io.github" $O/tests.txt | head -20 | while IFS= read -r l; do echo "::notice::$l"; done
while IFS= read -r l; do echo "::notice::$l"; done < <(cut -c1-300 $O/redemarrage.txt | head -40)
[ "$(grep -c 'OK (1 test)' $O/tests.txt)" = 5 ]
