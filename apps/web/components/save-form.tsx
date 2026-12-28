"use client";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, useTransition, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { unstable_isUnrecognizedActionError, unstable_rethrow, useRouter } from "next/navigation";
import { useLang, useT } from "@/components/i18n";
import { choose, edit, editsOf, forget, notSaved, renew, saved, sending, shown, type Edits, type Fields, type FormSaved, type FormState } from "@/lib/form-edits";
import { msg, sentence, type Message } from "@/lib/i18n/errors";

/** What a field is called when both sides changed it, and how its value reads: a tick, words for each value ("*" for any other), or not at all. */
export type FieldLabel = { label: string; as?: "box" | "secret" | Record<string, string> };

type Form = {
  value: (name: string) => string;
  /** What the person made of a field; undefined while it is untouched. */
  mine: (name: string) => string | undefined;
  base: Fields;
  set: (changes: Fields) => void;
  /** Takes back what the person made of a field. */
  forget: (name: string) => void;
  /** Why the last save was refused, when that is about this field. */
  problem: (name: string) => string | null;
  /** An input that shows its `problem` says so while it is on the page; without one the form shows it. Returns what takes that back. */
  showsProblem: (name: string) => () => void;
  changed: boolean; saving: boolean;
};
const Ctx = createContext<Form | null>(null);
export function useSaveForm(): Form {
  const form = useContext(Ctx);
  if (!form) throw new Error("only inside a SaveForm");
  return form;
}

const noSubscribe = () => () => {};
/** False until the page answers clicks: a form sent before that would go nowhere. */
export const useReady = () => useSyncExternalStore(noSubscribe, () => true, () => false);

/** For what a save answers: it stands below the button, which can be the last thing on the screen. */
export const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/**
 * A form that several people may have open. It sends what was changed here and what that said before, so nobody's save
 * takes back another field, and asks when both changed the same one. Its inputs are the ones below, by field name.
 */
export function SaveForm({ fields, labels, save, onSaved, className, children }: {
  fields: Fields; labels: Record<string, FieldLabel>; save: (edits: Edits) => Promise<FormSaved>;
  onSaved?: () => void; className?: string; children: ReactNode;
}) {
  const t = useT();
  const { lang } = useLang();
  const router = useRouter();
  const [state, setState] = useState<FormState>({ base: fields, mine: {} });
  const latest = useRef(state);
  useEffect(() => { latest.current = state; }, [state]);
  const [saving, start] = useTransition();
  const [done, setDone] = useState(false);
  const [refused, setRefused] = useState<{ error: Message; field?: string } | null>(null);
  const [theirs, setTheirs] = useState<Fields>({});
  // a name is here once for each of its inputs
  const [showing, setShowing] = useState<string[]>([]);
  const showsProblem = useCallback((name: string) => {
    setShowing((names) => [...names, name]);
    return () => setShowing((names) => names.filter((_, i) => i !== names.indexOf(name)));
  }, []);
  const read = JSON.stringify(fields);
  const [seen, setSeen] = useState(read);
  if (read !== seen) {
    setSeen(read);
    setState((s) => renew(s, fields));
  }

  const send = (s: FormState) => {
    const sent = editsOf(s);
    setState(sending(s, sent));
    setDone(false);
    setRefused(null);
    setTheirs({});
    start(() => answer(sent));
  };
  const answer = async (sent: Edits) => {
    const r = await save(sent).catch((e): FormSaved => {
      unstable_rethrow(e);
      return { ok: false, error: msg(unstable_isUnrecognizedActionError(e) ? "form.outdated" : "form.unanswered") };
    });
    if (!r.ok) {
      setState(notSaved);
      setRefused(r);
      setTheirs(r.theirs ?? {});
      return;
    }
    setState((now) => saved(now, sent, r.fields));
    if (r.to) router.push(r.to, { scroll: false }); else setDone(true);
    // what was typed since then is not saved yet, so the form stays for it
    if (!Object.keys(saved(latest.current, sent, r.fields).mine).length) onSaved?.();
  };
  /** The answer for the last of them sends the form again. */
  const decide = (name: string, side: "mine" | "theirs") => {
    const next = choose(state, name, theirs[name], side);
    const left = Object.fromEntries(Object.entries(theirs).filter(([other]) => other !== name));
    setState(next);
    setTheirs(left);
    if (!Object.keys(left).length) send(next);
  };

  const labelOf = (name: string): FieldLabel => labels[name] ?? { label: name.replace(/^spec:/, "") };
  const words = (name: string, value: string) => {
    const { as } = labelOf(name);
    if (as === "box") return t(value ? "已勾选" : "没有勾选");
    if (typeof as === "object") return as[value] ?? as["*"] ?? value;
    return value || t("空着");
  };
  const form: Form = {
    value: (name) => shown(state, name), mine: (name) => (Object.hasOwn(state.mine, name) ? state.mine[name] : undefined), base: state.base,
    set: (changes) => { setDone(false); setState((s) => edit(s, changes)); },
    forget: (name) => setState((s) => forget(s, name)),
    problem: (name) => (refused?.field === name ? sentence(lang, refused.error) : null), showsProblem,
    changed: Object.keys(state.mine).length > 0, saving,
  };
  return (
    <Ctx.Provider value={form}>
      <form className={className} onSubmit={(e) => { e.preventDefault(); if (!saving) send(state); }}>
        {children}
        {refused && !(refused.field && showing.includes(refused.field)) && (
          <div ref={intoView} role="alert" className="note-warn basis-full space-y-3">
            <p>{sentence(lang, refused.error)}</p>
            {Object.keys(theirs).map((name) => (
              <div key={name} className="flex flex-wrap items-center gap-2">
                <span className="basis-full font-normal wrap-anywhere">
                  {labelOf(name).as === "secret" ? t("「{name}」在别处也改过。", { name: labelOf(name).label })
                    : t("「{name}」：别处改成了「{theirs}」，你填的是「{mine}」。", { name: labelOf(name).label, theirs: words(name, theirs[name]), mine: words(name, shown(state, name)) })}
                </span>
                <button type="button" className="btn-ghost h-8 px-3" onClick={() => decide(name, "mine")}>{t("用我的")}</button>
                <button type="button" className="btn-ghost h-8 px-3" onClick={() => decide(name, "theirs")}>{t("用最新的")}</button>
              </div>
            ))}
          </div>
        )}
        {done && <p ref={intoView} role="status" className="note basis-full">{t("已保存。")}</p>}
      </form>
    </Ctx.Provider>
  );
}

/** Fields that cannot be filled in before the page answers: the form would not know of it, and empty them again at the next change. */
export function FieldsWhenReady({ children }: { children: ReactNode }) {
  return <fieldset className="contents" disabled={!useReady()}>{children}</fieldset>;
}

export function FormInput({ name, ...rest }: InputHTMLAttributes<HTMLInputElement> & { name: string }) {
  const form = useSaveForm();
  const { showsProblem } = form;
  useEffect(() => showsProblem(name), [showsProblem, name]);
  const problem = form.problem(name), why = useId();
  return (
    <>
      <input {...rest} name={name} value={form.value(name)} onChange={(e) => form.set({ [name]: e.target.value })} aria-invalid={problem ? true : undefined} aria-describedby={problem ? why : undefined} />
      {problem && <span id={why} ref={intoView} role="alert" className="note-warn mt-1 block">{problem}</span>}
    </>
  );
}

export function FormSelect({ name, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { name: string }) {
  const form = useSaveForm();
  return <select {...rest} name={name} value={form.value(name)} onChange={(e) => form.set({ [name]: e.target.value })} />;
}

export function FormCheck({ name, className }: { name: string; className?: string }) {
  const form = useSaveForm();
  return <input type="checkbox" name={name} className={className} checked={form.value(name) === "on"} onChange={(e) => form.set({ [name]: e.target.checked ? "on" : "" })} />;
}

export function SaveButton({ className = "btn-primary", pendingLabel, disabled, children }: { className?: string; pendingLabel?: string; disabled?: boolean; children: ReactNode }) {
  const t = useT();
  const { saving } = useSaveForm();
  const ready = useReady();
  return <button type="submit" className={className} disabled={disabled || saving || !ready} aria-busy={saving}>{saving ? pendingLabel ?? t("保存中…") : children}</button>;
}
