export function deviceFromUA(ua: string | null | undefined): string {
  if (!ua) return "未知";
  const u = ua;
  const inApp = /MicroMessenger/i.test(u) ? "微信" : /WhatsApp/i.test(u) ? "WhatsApp" : /Outlook/i.test(u) ? "Outlook" : null;
  const os = /iPhone|iPad/.test(u) ? "iOS" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : /Mac OS X/.test(u) ? "macOS" : /Linux/.test(u) ? "Linux" : "其他";
  const browser = inApp ?? (/Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : /Firefox\//.test(u) ? "Firefox" : "浏览器");
  const kind = /Mobile|iPhone|Android/.test(u) && !/iPad/.test(u) ? "手机" : /iPad|Tablet/.test(u) ? "平板" : "电脑";
  return `${kind} · ${os} ${browser}`;
}
