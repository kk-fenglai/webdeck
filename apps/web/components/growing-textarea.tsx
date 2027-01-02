"use client";
import { useLayoutEffect, useRef, type ComponentProps, type RefObject } from "react";
import { isPhone } from "@/lib/pages/phone";
import { sendsOnEnter } from "@/lib/ui/enter-key";

/** A message box that is as tall as its text, up to the caller's max-height, then scrolls. Enter submits its form. */
export function GrowingTextarea({ value, className = "", box: given, ...rest }: Omit<ComponentProps<"textarea">, "value" | "ref" | "rows" | "onKeyDown"> & { value: string; box?: RefObject<HTMLTextAreaElement | null> }) {
  const own = useRef<HTMLTextAreaElement>(null);
  const box = given ?? own;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    let width = -1;
    const fit = () => {
      width = el.clientWidth;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    // a narrower box wraps the same text into more lines; one inside a closed panel has no width, and no height to read, until it opens
    const watch = new ResizeObserver(() => { if (el.clientWidth !== width) fit(); });
    watch.observe(el);
    return () => watch.disconnect();
  }, [value, box]);
  return (
    <textarea ref={box} rows={1} value={value} {...rest} className={`min-w-0 flex-1 resize-none bg-transparent outline-none placeholder:text-placeholder ${className}`}
      onKeyDown={(e) => { if (sendsOnEnter(e, { phone: isPhone() })) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
  );
}
