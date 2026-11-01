import { requireMembership } from "@/lib/tenant";
import { createDeck } from "../actions";
import { LANGS } from "@/lib/templates";
import { Field, PageHeader } from "@/components/ui";

export const metadata = { title: "新建方案" };

export default async function NewDeck() {
  const m = await requireMembership();
  return (
    <>
      <PageHeader title="新建方案">先用模板起稿，发布后再慢慢改。所有字段都可以之后在编辑器里修改。</PageHeader>
      <form action={createDeck} className="card max-w-[640px] space-y-6">
        <Field label="方案标题（客户看到的）"><input name="title" required className="input" placeholder="例如：K-Series Kitchen Cabinet Proposal" /></Field>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label="客户公司"><input name="customerName" className="input" placeholder="Müller Küchen GmbH" /></Field>
          <Field label="客户国家 / 地区"><input name="customerCountry" className="input" placeholder="Germany" /></Field>
        </div>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field label="方案主语言">
            <select name="lang" defaultValue={m.org.settings.defaultLang ?? "en"} className="input">{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select>
          </Field>
          <Field label="主题">
            <select name="theme" defaultValue={m.org.settings.defaultTheme ?? "vault"} className="input"><option value="vault">Vault（品牌色 + 衬线）</option><option value="light">Light</option><option value="dark">Dark</option></select>
          </Field>
        </div>
        <button className="btn-primary" type="submit">创建并打开编辑器</button>
      </form>
    </>
  );
}
