"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { useLang } from "@/components/i18n";
import { addressIn } from "@/lib/i18n/address";

/** A link on a public page. From a Chinese address it leads to the Chinese address of another, and loads anew any page that goes by the reader's own language. */
export function SiteLink({ href, ...props }: { href: string; className?: string; "aria-label"?: string; children: ReactNode }) {
  const { byAddress } = useLang();
  if (!byAddress) return <Link href={href} {...props} />;
  const chinese = addressIn("zh", href);
  return chinese ? <Link href={chinese} {...props} /> : <a href={href} {...props} />;
}
