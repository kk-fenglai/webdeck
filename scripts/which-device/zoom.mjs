// Temporary: a window made narrow and zoomed, in real Chrome and real Firefox with a window of their own.
import { execFileSync, spawn } from "node:child_process";
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), key = (...k) => execFileSync("xdotool", ["key", "--clearmodifiers", ...k]);
for (const [name, bin, args] of [["chrome", "google-chrome", ["--no-first-run", "--no-default-browser-check", "--user-data-dir=/tmp/c1"]], ["chrome-touch", "google-chrome", ["--no-first-run", "--no-default-browser-check", "--touch-events=enabled", "--user-data-dir=/tmp/c2"]], ["firefox", "firefox", ["--no-remote", "--profile", execFileSync("mktemp", ["-d", `${process.env.HOME}/fxXXXX`]).toString().trim()]]]) {
  const p = spawn(bin, [...args, `http://localhost:8099/?d=${name}-100`], { stdio: "ignore" }); await wait(name === "firefox" ? 30000 : 12000);
  const id = execFileSync("xdotool", ["search", "--onlyvisible", "--name", name.startsWith("chrome") ? "Chrome" : "Firefox"]).toString().trim().split("\n").at(-1);
  execFileSync("xdotool", ["windowfocus", id]); execFileSync("xdotool", ["windowsize", id, "520", "760"]); await wait(1500);
  key("ctrl+l"); execFileSync("xdotool", ["type", `http://localhost:8099/?d=${name}-narrow`]); key("Return"); await wait(3000);
  for (let i = 0; i < 9; i++) { key("ctrl+plus"); await wait(300); }
  key("ctrl+l"); execFileSync("xdotool", ["type", `http://localhost:8099/?d=${name}-zoomed`]); key("Return"); await wait(4000);
  execFileSync("import", ["-window", "root", `/tmp/shots/${name}.png`]); p.kill("SIGKILL"); await wait(1500);
}
