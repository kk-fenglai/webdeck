// Plays a font service that takes the connection and never answers.
import { createServer } from "node:net";
let n = 0;
createServer((s) => { console.log("asked", ++n); s.on("error", () => {}); }).listen(443, "127.0.0.2");
