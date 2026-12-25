import type { Lang } from "@/lib/i18n/core";

const minutes = (n: number) => `${n} minute${n === 1 ? "" : "s"}`;
/** What someone reads who typed too many wrong passwords, or asked for too many reset mails, by what else they can do. */
const SAYS = {
  mail: { zh: (n: number) => `密码输错次数太多。请等 ${n} 分钟再试，也可以改用邮件链接登录。`, en: (n: number) => `Too many wrong passwords. Wait ${minutes(n)} and try again, or sign in with an email link.` },
  ask: { zh: (n: number) => `密码输错次数太多。请等 ${n} 分钟再试，或向发给你链接的人确认密码。`, en: (n: number) => `Too many wrong passwords. Wait ${minutes(n)} and try again, or ask the person who sent you the link for the password.` },
  reset: { zh: (n: number) => `请求次数太多。请等 ${n} 分钟再试，也可以先看看已经收到的邮件。`, en: (n: number) => `Too many requests. Wait ${minutes(n)} and try again, or check the mail you already have.` },
  wait: { zh: (n: number) => `密码输错次数太多。请等 ${n} 分钟再试。`, en: (n: number) => `Too many wrong passwords. Wait ${minutes(n)} and try again.` },
};
export const tooManyTries = (lang: Lang, n: number, or: keyof typeof SAYS) => SAYS[or][lang](n);
