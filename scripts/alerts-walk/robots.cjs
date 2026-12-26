// Temporary: loaded into the server. Stands in for WeCom and DingTalk: the robot's made-up key is the error it answers with. Nothing leaves the machine.
const real = globalThis.fetch;
globalThis.fetch = async (to, init) => {
  const url = new URL(to instanceof Request ? to.url : String(to));
  if (!["oapi.dingtalk.com", "qyapi.weixin.qq.com"].includes(url.hostname)) return real(to, init);
  const [what, n] = (url.searchParams.get("key") ?? url.searchParams.get("access_token")).split("-");
  return what === "http" ? new Response("", { status: Number(n) }) : Response.json({ errcode: Number(n) });
};
