# Temporary: Chrome on an Android emulator, as it is, with "Desktop site" ticked, unfolded and folded.
name=$1; fold=$2; at="http://localhost:8099"
adb root >/dev/null 2>&1; sleep 3; adb wait-for-device
adb reverse tcp:8099 tcp:8099
adb shell "echo 'chrome --disable-fre --no-default-browser-check --no-first-run --disable-notifications' > /data/local/tmp/chrome-command-line; chmod 644 /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb shell dumpsys package com.android.chrome | grep -m1 versionName; adb shell wm size; adb shell wm density
open() { adb shell am start -a android.intent.action.VIEW -d "'$at/?d=$1'" -p com.android.chrome >/dev/null; sleep ${2:-15}; }
tap() { adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1; adb pull /sdcard/u.xml /tmp/u.xml >/dev/null 2>&1; python3 - "$1" <<'P'
import re,sys,subprocess
s=open('/tmp/u.xml').read()
for n in re.findall(r'<node [^>]*>',s):
    if re.search(sys.argv[1],n,re.I):
        x=list(map(int,re.findall(r'\d+',re.search(r'bounds="([^"]*)"',n)[1])));subprocess.run(['adb','shell','input','tap',str((x[0]+x[2])//2),str((x[1]+x[3])//2)]);print('tapped',sys.argv[1]);break
else: print('not there:',sys.argv[1],re.findall(r'(?:text|content-desc)="([^"]+)"',s)[:40])
P
sleep 3; }
open "$name" 40; adb exec-out screencap -p > /tmp/shots/$name-1.png
tap 'text="(No thanks|Not now|Got it|Accept[^"]*|Use without an account|Skip)"'
open "$name-again" 12
if [ "$fold" = fold ]; then
  adb shell cmd device_state print-states; for s in 0 1 2 3; do adb shell cmd device_state state $s; sleep 5; adb shell wm size; open "$name-state-$s" 12; done; adb shell cmd device_state state reset; sleep 4
fi
tap 'content-desc="(More options|Customize and control[^"]*)"'; adb shell input swipe 700 1500 700 500 300; sleep 2
tap 'text="Desktop site"'; sleep 10; adb exec-out screencap -p > /tmp/shots/$name-2.png
open "$name-desktop-site" 12; adb exec-out screencap -p > /tmp/shots/$name-3.png
