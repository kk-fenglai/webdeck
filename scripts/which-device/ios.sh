# Temporary: Safari on iPhone and iPad simulators.
xcrun simctl list devicetypes | grep -E "iPhone|iPad" | tail -40; xcrun simctl list runtimes | grep iOS
rt=$(xcrun simctl list runtimes -j | python3 -c 'import json,sys;r=[x for x in json.load(sys.stdin)["runtimes"] if x["platform"]=="iOS" and x["isAvailable"]];print(r[-1]["identifier"])')
one() { id=$(xcrun simctl create "t$3" "$1" $rt) || { echo "N $1 | cannot be made"; return; }; xcrun simctl boot $id; xcrun simctl bootstatus $id >/dev/null; sleep 20; for i in 1 2; do xcrun simctl openurl $id "http://localhost:8099/?d=$2"; sleep 25; done; xcrun simctl io $id screenshot /tmp/shots/$2.png; xcrun simctl shutdown $id; }
IFS='|'; n=0; for t in $1; do n=$((n+1)); one "$t" "$(echo "$t" | tr -c 'A-Za-z0-9\n' '_')" $n; done
