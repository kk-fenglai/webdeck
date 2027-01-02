import Link from "next/link";
import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { notifyChannels } from "@/lib/db/schema";
import { liveTokens } from "@/lib/api-auth";
import { latestUsed, liveConnections } from "@/lib/connect/connections";
import { isPersonal } from "@/lib/spaces";
import { currentUser, requireMembership } from "@/lib/tenant";
import { PASSWORD_MIN } from "@/lib/password";
import { accountDoor, waitFor } from "@/lib/password-tries";
import { tooManyTries } from "@/lib/too-many-tries";
import { Field, PageHeader } from "@/components/ui";
import { getI18n } from "@/lib/i18n/server";
import { InSpace } from "@/components/shell/in-space";
import { ApiTokens } from "@/components/api-tokens";
import { withContact } from "@/components/contact";
import { PasswordLinkForm } from "@/components/password-link";
import { RevokeTokens, tokenList, UnbindProviders } from "@/components/revoke-tokens";
import { DialogButton, SettingsRow, SettingsSection, SubmitOnChange, Switch, smallBtn } from "@/components/settings-list";
import { FormInput, SaveButton, SaveForm } from "@/components/save-form";
import { profileFields } from "@/lib/form-fields";
import { errorInUrl, msg, sentence } from "@/lib/i18n/errors";
import { loginUrl } from "@/lib/next-path";
import { boundTo, namesOf } from "@/lib/oauth/accounts";
import { ALL, offered, PROVIDERS } from "@/lib/oauth/providers";
import { ProviderMark } from "@/components/provider-buttons";
import { appUrl } from "@/lib/urls";
import { mayManageRobot, robotAddress, ROBOT_KEYWORD, testNote, WRONG_ADDRESS } from "@/lib/webhook";
import { mailAlertsOn } from "@/lib/notify";
import { imagesThisMonth } from "@/lib/pages/images";
import { addChannel, removeChannel, testChannel, toggleEmail } from "../actions";
import { bindProvider, cancelEmailChange, requestEmailChange, setLanguage, setPassword, unbindProvider, updateProfile } from "./actions";

export async function generateMetadata() { return { title: (await getI18n()).t("个人账号") }; }
export const dynamic = "force-dynamic";

const EMAIL_NOTES: Record<string, string> = {
  sent: "确认邮件已发出。打开新邮箱里的链接并点「确认修改」后，登录邮箱才会修改。",
  wrong: "当前密码不正确。",
  invalid: "这个邮箱地址无效。",
  same: "新邮箱和现在的登录邮箱相同。",
  taken: "这个邮箱已经被另一个账号使用。",
  send: "确认邮件发送失败，请稍后再试。",
  unsure: "不确定确认邮件有没有发出去。请先看看新邮箱，也看看垃圾邮件；没有收到，就取消修改后再试一次。",
};
/** Why Google or Microsoft was not added. A wrong password is said in the dialog instead. */
const LINK_NOTES: Record<string, string> = {
  down: "现在连不上 {who}，没有绑定。请稍后再试。",
  cancelled: "你在 {who} 那边取消了，没有绑定。",
  failed: "没有绑定 {who}。请再试一次。",
  unknown: "没有收到保存结果，不能确定有没有绑定 {who}。请刷新页面看一看，如果还没有绑定，再试一次。",
  taken: "这个 {who} 账号已经绑定在另一个 Allpage 账号上，所以没有绑定。要换到这里：先退出，用这个 {who} 账号登录，在「个人账号」按提示解绑它，再回到这个账号绑定。",
  already: "你已经绑定了一个 {who} 账号。要换一个，请先解绑。",
};
/** Notes that mean no change was asked for: shown inside the reopened dialog, not above the page. Once one waits to be confirmed there is no dialog. */
const EMAIL_FAILURES = new Set(["wrong", "wait", "invalid", "same", "taken"]);

export default async function Account({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const m = await requireMembership();
  const space = m.org.id;
  const sp = await searchParams;
  const { lang, t, fmtDate } = await getI18n();
  const me = await currentUser();
  const isAdmin = m.member.role === "admin";
  const hasPassword = Boolean(me?.passwordHash);
  const pending = hasPassword && me?.pendingEmail && me.pendingEmailExpires && me.pendingEmailExpires > new Date() ? me.pendingEmail : null;
  const wait = sp.pw === "wait" || sp.em === "wait" || sp.link === "wait" ? await waitFor(accountDoor(m.user.email, me?.sessionVersion, await headers())) : null;
  const waits = wait && tooManyTries(lang, wait, "wait");
  const pwError = sp.pw === "wait" ? waits : sp.pw === "wrong" ? t("当前密码不正确。") : sp.pw === "short" ? t("新密码至少 {n} 位。", { n: PASSWORD_MIN }) : sp.pw === "mismatch" ? t("两次输入的新密码不一致。") : null;
  const emailNote = sp.em === "wait" ? waits : sp.em && EMAIL_NOTES[sp.em] ? t(EMAIL_NOTES[sp.em]) : null;
  const linkBy = ALL.find((p) => p === sp.by), linkNote = linkBy && sp.link && LINK_NOTES[sp.link] ? t(LINK_NOTES[sp.link], { who: PROVIDERS[linkBy].name }) : null;
  const linkError = sp.link === "wait" ? waits : sp.link === "wrong" ? t("Allpage 的当前密码不正确。") : null;
  const tested = testNote(sp.test, lang, t);
  const [tokens, apps] = await Promise.all([liveTokens(m.user.id), liveConnections(m.user.id)]), latest = latestUsed(apps);
  const bound = await boundTo(m.user.id), who = namesOf(bound), here = offered(await headers());
  // only what is so now, whatever the address says
  const linkDone = linkBy && sp.saved === (bound.includes(linkBy) ? "linked" : "unlinked") ? t(sp.saved === "linked" ? "已绑定 {who}。以后可以直接用它登录。" : "已解绑 {who}。不能再用它登录这个账号。", { who: PROVIDERS[linkBy].name }) : null;
  const channels = await db.select().from(notifyChannels).where(eq(notifyChannels.orgId, m.org.id));
  const emailOn = mailAlertsOn(channels, m.user.id);
  const myImages = await imagesThisMonth(m.org.id, m.user.id);
  const hooks = channels.filter((c) => c.type !== "email" && (!c.userId || c.userId === m.user.id || isAdmin));

  const profileForm = (
    <SaveForm fields={profileFields(m.user)} labels={{ name: { label: t("名字") } }} save={updateProfile.bind(null, space)} className="space-y-5">
      <Field label={t("名字")}><FormInput name="name" className="input" placeholder="Lin Wei" autoFocus /></Field>
      <div className="flex justify-end"><SaveButton className="btn-primary h-10">{t("保存")}</SaveButton></div>
    </SaveForm>
  );
  const error = errorInUrl(sp.error);
  const notAdded = error?.code === "robot.wecom" || error?.code === "robot.dingtalk" ? error : null;
  const unset = <span className="text-placeholder">{t("未填写")}</span>;
  const emailFailed = sp.em && EMAIL_FAILURES.has(sp.em);

  return (
    <InSpace space={space}>
      <div className="mx-auto max-w-[720px]">
        <PageHeader title={t("个人账号")} eyebrow={m.user.email}>{t("你的资料、登录方式、界面语言和提醒。")}</PageHeader>
        {sp.saved && <p className="mb-6 note">{linkDone ?? t("已保存。")}</p>}
        {error && !notAdded && <p className="mb-6 note-warn">{sentence(lang, error)}</p>}
        {emailNote && !emailFailed && <p className="mb-6 note">{emailNote}</p>}
        {linkNote && <p role="alert" className="mb-6 note-warn">{linkNote}</p>}
        {tested && <p className="mb-6 note">{tested}</p>}

        <SettingsSection title={t("常规")} description={t("同事在工程和看板里看到你的名字。个人空间发出去的页面也用它署名。")}>
          <SettingsRow label={t("名字")}>
            <span className="text-text">{m.user.name || unset}</span>
            <DialogButton label={t("编辑")} title={t("名字")}>{profileForm}</DialogButton>
          </SettingsRow>
          <SettingsRow label={t("界面语言")} sub={t("记在你的账号上，换一台设备登录也一样。")}>
            <form action={setLanguage}>
              <SubmitOnChange>
                <select name="lang" defaultValue={lang} aria-label={t("界面语言")} className="h-8 cursor-pointer rounded-full border border-line bg-white px-3 text-sm text-text outline-none hover:bg-surface focus:border-line-strong">
                  <option value="zh">中文</option>
                  <option value="en">English</option>
                </select>
              </SubmitOnChange>
            </form>
          </SettingsRow>
          <SettingsRow label={t("本月 AI 图片")}>
            <span className="text-text">{t("{n} 张", { n: myImages })}</span>
          </SettingsRow>
        </SettingsSection>

        <SettingsSection title={t("登录与安全")}>
          <SettingsRow label={t("登录邮箱")} sub={pending ? t("等待 {email} 确认，{date} 前有效。", { email: pending, date: fmtDate(me!.pendingEmailExpires!) }) : null}>
            <span className="text-text">{m.user.email}</span>
            {pending ? (
              <form action={cancelEmailChange}><button className={smallBtn} type="submit">{t("取消修改")}</button></form>
            ) : (
              <DialogButton label={t("修改")} title={t("修改登录邮箱")} defaultOpen={Boolean(emailFailed) || sp.em === "none"}>
                {hasPassword ? (
                  <form action={requestEmailChange} className="space-y-5">
                    <p className="text-[13px] leading-[1.5] text-muted">{t("现在用 {email} 登录。改成新邮箱前，要先打开发到新邮箱的链接，并点「确认修改」。", { email: m.user.email })}</p>
                    {emailFailed && <p className="note-warn">{emailNote}</p>}
                    <Field label={t("新邮箱")}><input name="email" type="email" className="input" autoComplete="email" required autoFocus /></Field>
                    <Field label={t("当前密码")}><input name="current" type="password" className="input" autoComplete="current-password" required /></Field>
                    <div className="flex justify-end"><button className="btn-primary h-10" type="submit">{t("发送确认邮件")}</button></div>
                  </form>
                ) : (
                  <div className="space-y-5">
                    <div className="space-y-3 text-[13px] leading-[1.5] text-muted">
                      <p>{t("你的账号还没有密码。请先设置密码，再修改登录邮箱。这样别人就算用了你已登录的设备，也不能把账号改到他的邮箱。")}</p>
                      <p>{t("我们会把设置密码的链接发到 {email}。设好以后，再回到这里修改。", { email: m.user.email })}</p>
                      <p>{withContact(isPersonal(m) ? "{email} 已经收不到信？我们没有办法确认是你本人，所以不能在这里修改。请写信到 {contact}。" : "{email} 已经收不到信？请联系公司管理员，邀请你的新邮箱加入。加入后是一个新账号，原来的工程仍在原账号里。", t, { email: m.user.email })}</p>
                    </div>
                    <PasswordLinkForm />
                  </div>
                )}
              </DialogButton>
            )}
          </SettingsRow>
          <SettingsRow label={t("登录密码")} sub={hasPassword ? null : t("还没有设置密码。设置后可以用邮箱 + 密码登录，邮件链接登录照常可用。")}>
            <span className="text-text">{hasPassword ? "••••••••" : t("未设置")}</span>
            <DialogButton label={t(hasPassword ? "修改" : "设置")} title={t(hasPassword ? "修改密码" : "设置密码")} defaultOpen={Boolean(pwError) || sp.pw === "none"}>
              {hasPassword ? (
                <form action={setPassword} className="space-y-5">
                  <p className="text-[13px] leading-[1.5] text-muted">{t("保存后，其他设备都要重新登录，这台设备不用。登录连接的 AI 应用也要重新连接。")}</p>
                  {pwError && <p className="note-warn">{pwError}</p>}
                  <div>
                    <Field label={t("当前密码")}><input name="current" type="password" className="input" autoComplete="current-password" required autoFocus /></Field>
                    <p className="mt-2 text-right text-[14px]"><Link href={loginUrl("/settings/account", { mode: "forgot" })} className="link">{t("忘记密码？")}</Link></p>
                  </div>
                  <Field label={t("新密码（至少 {n} 位）", { n: PASSWORD_MIN })}><input name="password" type="password" className="input" minLength={PASSWORD_MIN} autoComplete="new-password" required /></Field>
                  <Field label={t("确认新密码")}><input name="confirm" type="password" className="input" minLength={PASSWORD_MIN} autoComplete="new-password" required /></Field>
                  <RevokeTokens t={t} tokens={tokenList(tokens, t, fmtDate)} />
                  <UnbindProviders t={t} who={who} />
                  <div className="flex justify-end"><button className="btn-primary h-10" type="submit">{t("修改密码")}</button></div>
                </form>
              ) : (
                <div className="space-y-5">
                  <p className="text-[13px] leading-[1.5] text-muted">{t("为了确认是你本人，我们会把一个链接发到 {email}。打开链接就能设置密码。保存后，其他设备都要重新登录，登录连接的 AI 应用也要重新连接。", { email: m.user.email })}</p>
                  {!me?.emailVerified && <UnbindProviders t={t} who={who} goes />}
                  <PasswordLinkForm />
                </div>
              )}
            </DialogButton>
          </SettingsRow>
          {ALL.filter((p) => bound.includes(p) || here.includes(p)).map((p) => {
            const name = PROVIDERS[p].name, on = bound.includes(p), title = t(on ? "解绑 {who}" : "绑定 {who}", { who: name });
            return (
              <SettingsRow key={p} label={<span className="flex items-center gap-2"><ProviderMark by={p} />{name}</span>} sub={on ? t("可以直接用 {who} 账号登录。", { who: name }) : null}>
                <span className="text-text">{t(on ? "已绑定" : "未绑定")}</span>
                <DialogButton label={t(on ? "解绑" : "绑定")} title={title} defaultOpen={linkBy === p && (Boolean(linkError) || sp.link === "none")}>
                  {hasPassword ? (
                    <form action={on ? unbindProvider : bindProvider} className="space-y-5">
                      <input type="hidden" name="by" value={p} />
                      <p className="text-[13px] leading-[1.5] text-muted">{on
                        ? t("解绑后不能再用 {who} 登录，要用密码或邮件链接。其他设备都要重新登录，这台设备不用。登录连接的 AI 应用也要重新连接。", { who: name })
                        : t("输入 Allpage 的当前密码后，会去 {who} 选择账号，再回到这里。绑定后就能直接用它登录，原来的登录办法照常可用。", { who: name })}</p>
                      {linkError && <p className="note-warn">{linkError}</p>}
                      <Field label={t("Allpage 的当前密码")}><input name="current" type="password" className="input" autoComplete="current-password" required autoFocus /></Field>
                      <div className="flex justify-end"><button className="btn-primary h-10" type="submit">{title}</button></div>
                    </form>
                  ) : (
                    <div className="space-y-5">
                      <p className="text-[13px] leading-[1.5] text-muted">{t(on ? "解绑前请先设置密码，不然以后可能进不了账号。我们会把设置密码的链接发到 {email}。" : "绑定前请先设置密码，这样别人就算用了你已登录的设备，也不能绑上他自己的账号。我们会把设置密码的链接发到 {email}。", { email: m.user.email })}</p>
                      {!me?.emailVerified && <UnbindProviders t={t} who={who} goes />}
                      <PasswordLinkForm />
                    </div>
                  )}
                </DialogButton>
              </SettingsRow>
            );
          })}
        </SettingsSection>

        <SettingsSection title={t("我的提醒")} description={t("有人首次打开你发布的内容时，60 秒内通知你。")}>
          <SettingsRow label={t("邮件提醒")} sub={t("发到 {email}", { email: m.user.email })}>
            <form action={toggleEmail.bind(null, space)}><SubmitOnChange><Switch name="enabled" defaultChecked={emailOn} label={t("邮件提醒")} /></SubmitOnChange></form>
          </SettingsRow>
          {hooks.map((c) => (
            <SettingsRow key={c.id} label={<>{t(c.type === "wecom" ? "企业微信" : "钉钉")} <span className="text-muted">· {t(c.userId ? "仅我" : "全公司")}</span></>} sub={robotAddress(c.type, c.config.webhook ?? "") ? `${c.config.webhook?.slice(0, 48)}…` : sentence(lang, msg(WRONG_ADDRESS))}>
              {mayManageRobot(c, m) && <>
                <form action={testChannel.bind(null, space)}><input type="hidden" name="channelId" value={c.id} /><button className={smallBtn} type="submit">{t("测试")}</button></form>
                <form action={removeChannel.bind(null, space)}><input type="hidden" name="channelId" value={c.id} /><button className={smallBtn} type="submit">{t("删除")}</button></form>
              </>}
            </SettingsRow>
          ))}
          {/* The sentence with the former name is temporary: it goes with the last step of the rename, the internal names. */}
          <SettingsRow label={t("群机器人")} sub={<>{t("把提醒发到企业微信或钉钉群。")}{hooks.some((c) => c.type === "dingtalk") && <span className="block">{t("以前在钉钉把关键词设成 WebDeck 的，请到钉钉改成 Allpage，否则可能收不到提醒。")}</span>}</>}>
            <DialogButton label={t("添加")} title={t("添加群机器人")} defaultOpen={Boolean(notAdded)}>
              <form action={addChannel.bind(null, space)} className="space-y-5">
                {notAdded && <p className="note-warn">{sentence(lang, notAdded)}</p>}
                <div className="grid gap-4 sm:grid-cols-[120px_1fr]">
                  <Field label={t("类型")}><select name="type" className="input" defaultValue={notAdded?.code === "robot.dingtalk" ? "dingtalk" : "wecom"}><option value="wecom">{t("企业微信")}</option><option value="dingtalk">{t("钉钉")}</option></select></Field>
                  <Field label={t("Webhook 地址")} hint={t("群设置 → 群机器人 → 添加 → 复制 Webhook。钉钉机器人安全设置请选「自定义关键词：{keyword}」。", { keyword: ROBOT_KEYWORD })}><input name="webhook" className="input" placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…" required /></Field>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-[14px]">
                  <label className="flex items-center gap-2"><input type="radio" name="scope" value="me" defaultChecked /> {t("只提醒我发布的")}</label>
                  {isAdmin && <label className="flex items-center gap-2"><input type="radio" name="scope" value="org" /> {t("全公司发布的都发到这里")}</label>}
                  <button className="btn-primary ml-auto h-10" type="submit">{t("添加")}</button>
                </div>
              </form>
            </DialogButton>
          </SettingsRow>
        </SettingsSection>

        <ApiTokens apps={apps.map((a) => ({ id: a.id, app: a.app, space: a.space, createdAt: fmtDate(a.createdAt), lastUsedAt: a.lastUsedAt ? fmtDate(a.lastUsedAt) : null, latest: a.id === latest }))} space={space} endpoint={appUrl("/api/mcp")} tokens={tokens.filter((k) => k.orgId === space).map((k) => ({ id: k.id, name: k.name, prefix: k.prefix, createdAt: fmtDate(k.createdAt), lastUsedAt: k.lastUsedAt ? fmtDate(k.lastUsedAt) : null }))} />
      </div>
    </InSpace>
  );
}
