// Questions on a free page: reading them from the page's HTML, checking a reader's answers, counting them, and the
// script that gives the page its name field and submit button.
import { decodeEntities } from "@webdeck/deck";
import { attr, openTagSpans } from "./slots";

export type Option = { value: string; label: string };
export type Question = { id: string; text: string; multiple: boolean; options: Option[] };
/** Question id → the chosen option values. */
export type Answers = Record<string, string[]>;

export const MAX_QUESTIONS = 50;
export const MAX_OPTIONS = 30;
export const MAX_NAME = 60;
const MAX_TEXT = 300;
const ID = /^[a-z0-9_-]{1,40}$/;

/** Visible text of an HTML fragment: tags dropped, entities decoded, whitespace collapsed, capped. One pass. */
function textOf(fragment: string): string {
  let out = "";
  for (let i = 0; i < fragment.length; i++) {
    const c = fragment[i];
    if (c === "<" && /[a-z/!]/i.test(fragment[i + 1] ?? "")) {
      const end = fragment.indexOf(">", i);
      if (end < 0) break;
      out += " ";
      i = end;
    } else out += c;
    if (out.length > MAX_TEXT * 4) break;
  }
  return decodeEntities(out).replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}

/** [openEnd, closeStart] of each `<name>…</name>` in order; elements of this kind do not nest. A missing close ends the scan. */
function elements(html: string, name: string): [number, number][] {
  const out: [number, number][] = [];
  const close = new RegExp(`</${name}\\s*>`, "gi");
  let after = 0;
  for (const [start, end] of openTagSpans(html, name)) {
    if (start < after) continue;
    close.lastIndex = end;
    const m = close.exec(html);
    if (!m) break;
    out.push([end, m.index]);
    after = m.index + m[0].length;
  }
  return out;
}

function questionOf(id: string, body: string): Question | null {
  const legend = elements(body, "legend")[0];
  const labels = elements(body, "label");
  const options: Option[] = [];
  const types = new Set<string>();
  let l = 0;
  for (const [start, end] of openTagSpans(body, "input")) {
    const tag = body.slice(start, end);
    const type = (attr(tag, "type") ?? "").toLowerCase();
    if (type !== "radio" && type !== "checkbox") continue;
    types.add(type);
    const value = attr(tag, "value") ?? "";
    if (!ID.test(value) || options.some((o) => o.value === value) || options.length >= MAX_OPTIONS) continue;
    while (l < labels.length && labels[l][1] < start) l++;
    const label = l < labels.length && labels[l][0] <= start ? textOf(body.slice(labels[l][0], labels[l][1])) : "";
    options.push({ value, label: label || value });
  }
  if (types.size !== 1 || !options.length) return null;
  return { id, text: legend ? textOf(body.slice(legend[0], legend[1])) : "", multiple: types.has("checkbox"), options };
}

/**
 * The questions a page asks: each `<fieldset data-wd-question="id">` with radio (single choice) or checkbox (multiple
 * choice) inputs. Fieldsets with a bad or repeated id, no usable option, or both input types are left out.
 */
export function parseQuestions(html: string): Question[] {
  const out: Question[] = [];
  const close = /<\/fieldset\s*>/gi;
  let after = 0;
  for (const [start, end] of openTagSpans(html, "fieldset")) {
    if (start < after) continue;
    close.lastIndex = end;
    const m = close.exec(html);
    if (!m) break;
    after = m.index + m[0].length;
    const id = attr(html.slice(start, end), "data-wd-question");
    if (id === null || !ID.test(id) || out.some((q) => q.id === id)) continue;
    const q = questionOf(id, html.slice(end, m.index));
    if (q) out.push(q);
    if (out.length >= MAX_QUESTIONS) break;
  }
  return out;
}

export const normalizeName = (name: string) => name.replace(/\s+/g, " ").trim();
/** Two submissions come from the same person when their names match this way. */
export const nameKey = (name: string) => normalizeName(name).toLowerCase();

export type Submission = { name: string; answers: Answers };
export type SubmissionError = "name" | "invalid" | "empty";

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/**
 * A reader's submission checked against the page's questions: a name of 1 to 60 characters, only known questions and
 * options, one option for a single-choice question, and at least one question answered. An empty list means unanswered.
 */
export function parseSubmission(body: unknown, questions: readonly Question[]): ({ ok: true } & Submission) | { ok: false; error: SubmissionError } {
  if (!isPlainObject(body)) return { ok: false, error: "invalid" };
  const name = typeof body.name === "string" ? normalizeName(body.name) : "";
  if (!name || name.length > MAX_NAME) return { ok: false, error: "name" };
  if (!isPlainObject(body.answers)) return { ok: false, error: "invalid" };
  const answers: Answers = {};
  for (const [id, chosen] of Object.entries(body.answers)) {
    const q = questions.find((x) => x.id === id);
    if (!q || !Array.isArray(chosen) || chosen.length > MAX_OPTIONS * 2) return { ok: false, error: "invalid" };
    const values = [...new Set(chosen)];
    if (!values.every((v) => typeof v === "string" && q.options.some((o) => o.value === v))) return { ok: false, error: "invalid" };
    if (!q.multiple && values.length > 1) return { ok: false, error: "invalid" };
    if (values.length) answers[id] = values as string[];
  }
  if (!Object.keys(answers).length) return { ok: false, error: "empty" };
  return { ok: true, name, answers };
}

export type ResponseRow = { name: string; answers: Answers; createdAt: Date };
export type QuestionTally = { question: Question; respondents: number; options: (Option & { count: number })[] };

/**
 * Counts each person's latest submission (`rows` newest first; people are told apart by nameKey). Choices that are
 * no longer options of the question are not counted.
 */
export function tally(questions: readonly Question[], rows: readonly ResponseRow[]): { people: number; questions: QuestionTally[] } {
  const seen = new Set<string>();
  const latest = rows.filter((r) => {
    const key = nameKey(r.name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    people: latest.length,
    questions: questions.map((q) => {
      const answered = latest.map((r) => r.answers[q.id]).filter((v) => Array.isArray(v) && v.length);
      return {
        question: q,
        respondents: answered.length,
        options: q.options.map((o) => ({ ...o, count: answered.filter((v) => v.includes(o.value)).length })),
      };
    }),
  };
}

/** A submission's answers as text, in question order: option labels where the question still has them, else the raw values. */
export function describeAnswers(questions: readonly Question[], answers: Answers): { id: string; text: string; labels: string[] }[] {
  const known = questions.filter((q) => answers[q.id]?.length).map((q) => ({
    id: q.id, text: q.text || q.id,
    labels: answers[q.id].map((v) => q.options.find((o) => o.value === v)?.label ?? v),
  }));
  const gone = Object.keys(answers).filter((id) => answers[id]?.length && !questions.some((q) => q.id === id))
    .map((id) => ({ id, text: id, labels: answers[id] }));
  return [...known, ...gone];
}

// theme-lint:off — styles drawn inside the user's page, which inherit its colours
// Used in a shadow root, where the page's own rules for label, input, button or * do not reach. "all:unset" clears what they
// set on the host itself and keeps what is inherited: the font and the text colour of the page around it.
const RUNTIME_CSS = `:host{all:unset!important;display:flex!important;flex-wrap:wrap!important;gap:12px!important;align-items:flex-end!important;margin-top:24px!important}label{display:flex;flex-direction:column;gap:6px;flex:1 1 240px;min-width:0}input,button{font:inherit;color:inherit;letter-spacing:inherit;background:transparent;border:1px solid currentColor;border-radius:8px;min-height:44px;box-sizing:border-box;padding:10px 14px;margin:0}input{width:100%}button{padding:10px 24px;cursor:pointer}button:disabled{opacity:.6;cursor:default}p{flex:1 1 100%;margin:0;min-height:1.5em}@media (pointer:coarse){input{font-size:max(1em,16px)}}@media (max-width:480px){button{width:100%}}`;
// theme-lint:on

const RUNTIME_TEXT = {
  zh: {
    name: "你的名字", submit: "提交", needName: "请先填写你的名字", none: "请至少回答一个问题", sending: "正在提交…",
    done: "已提交，可以修改后再次提交",
    preview: "这是预览，回答不会提交", rate: "提交太频繁了，请过几分钟再试", full: "这个页面收到的回答已经满了",
    closed: "这个链接已经关闭，回答没有提交", invalid: "回答没能提交，请刷新页面后再试", network: "没有收到结果，不能确定有没有提交上。请检查网络，再提交一次",
  },
  en: {
    name: "Your name", submit: "Submit", needName: "Please enter your name first", none: "Please answer at least one question", sending: "Submitting…",
    done: "Submitted. You can change your answers and submit again.",
    preview: "This is a preview. Answers are not sent from here.", rate: "Too many submissions. Please try again in a few minutes.", full: "This page can't take more answers.",
    closed: "This link is closed. Your answers were not sent.", invalid: "Your answers could not be sent. Please reload the page and try again.", network: "We didn't hear back, so we can't tell whether your answers were sent. Check your network and submit again.",
  },
} as const;

/**
 * Runs inside the sandboxed page (opaque origin: no storage, no network). It adds the name field and submit button,
 * then hands the answers to the wrapper page by postMessage and waits for its `wd:answers:done`.
 */
export const SURVEY_RUNTIME = `(function(){var qs=document.querySelectorAll("fieldset[data-wd-question]");if(!qs.length)return;var T=/^zh/i.test(document.documentElement.lang||"")?${JSON.stringify(RUNTIME_TEXT.zh)}:${JSON.stringify(RUNTIME_TEXT.en)};var E=["preview","rate","full","closed","invalid","network"];function el(t,p){var e=document.createElement(t);if(p)p.appendChild(e);return e}var box=el("div"),root=box.attachShadow({mode:"open"});el("style",root).textContent=${JSON.stringify(RUNTIME_CSS)};var lab=el("label",root);el("span",lab).textContent=T.name;var inp=el("input",lab);inp.type="text";inp.required=true;inp.maxLength=${MAX_NAME};inp.autocomplete="name";var btn=el("button",root);btn.type="button";btn.textContent=T.submit;var st=el("p",root);st.setAttribute("role","status");st.setAttribute("aria-live","polite");var host=document.querySelector("[data-wd-survey]"),last=qs[qs.length-1];if(host)host.appendChild(box);else last.parentNode.insertBefore(box,last.nextSibling);var n=0,pending=0,timer=0;function say(s){st.textContent=s}function finish(id,ok,err){if(!pending||id!==pending)return;pending=0;clearTimeout(timer);btn.disabled=false;say(ok?T.done:T[E.indexOf(err)>=0?err:"network"])}btn.addEventListener("click",function(){var name=inp.value.replace(/\\s+/g," ").trim();if(!name){inp.focus();say(T.needName);return}var a={},any=false;for(var i=0;i<qs.length;i++){var f=qs[i],ins=f.querySelectorAll("input[type=radio],input[type=checkbox]"),v=[];for(var j=0;j<ins.length;j++)if(ins[j].checked&&ins[j].value)v.push(ins[j].value);if(v.length){a[f.getAttribute("data-wd-question")]=v;any=true}}if(!any){say(T.none);return}pending=++n;btn.disabled=true;say(T.sending);var id=pending;timer=setTimeout(function(){finish(id,false,"network")},15000);parent.postMessage({type:"wd:answers",id:id,name:name,answers:a},"*")});addEventListener("message",function(e){if(e.source!==parent)return;var d=e.data;if(!d||d.type!=="wd:answers:done")return;finish(d.id,d.ok===true,d.error)})})()`;
