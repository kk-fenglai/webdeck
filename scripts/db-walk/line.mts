// Temporary: a line to Postgres that breaks when told to. GET :6544/<how>   ok | cut (commits are run, their answers lost) | cutwrite (the same for a write of its own) | drop (commits never arrive) | refuse (nobody there) | silent
import { createServer, connect, type Socket } from "node:net";
import { createServer as http } from "node:http";
let how = "ok";
const open = new Set<Socket>();
createServer((near) => {
  if (how === "refuse") return void near.destroy();
  const far = connect(5432, "127.0.0.1");
  open.add(near);
  let lost = false;
  const end = () => { open.delete(near); near.destroy(); far.destroy(); };
  near.on("error", end).on("close", end).on("data", (d) => {
    if (how === "silent") return;
    if (/(?<![a-z])commit\0/.test(d.toString("latin1"))) { if (how === "drop") return end(); if (how === "cut") lost = true; }
    if (how === "cutwrite" && /(?:insert into|update|delete from) "/.test(d.toString("latin1"))) lost = true;
    far.write(d);
  });
  far.on("error", end).on("close", end).on("data", (d) => { if (lost) end(); else if (how !== "silent") near.write(d); });
}).listen(6543, "127.0.0.1");
http((req, res) => { how = req.url!.slice(1); if (how === "refuse") for (const s of open) s.destroy(); res.end(how); }).listen(6544, "127.0.0.1");
