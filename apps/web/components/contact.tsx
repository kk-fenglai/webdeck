import { Fragment } from "react";
import type { T, Vars } from "@/lib/i18n/core";

/** Where people write to when nothing on the site can help them. The one place that has it. */
export const CONTACT = "hello@zolzy.dev";

/** A sentence whose `{contact}` is a link that starts a mail to it. */
export const withContact = (sentence: string, t: T, vars?: Vars) => t(sentence, vars).split("{contact}").map((words, i) => (
  <Fragment key={i}>{i > 0 && <a href={`mailto:${CONTACT}`} className="link">{CONTACT}</a>}{words}</Fragment>
));
