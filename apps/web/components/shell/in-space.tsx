"use client";
import { useRouter } from "next/navigation";
import { createContext, Fragment, useContext, useEffect, type ReactNode } from "react";

/** The space the admin layout (its sidebar) was rendered for. */
const ShellSpace = createContext("");

export function ShellSpaceProvider({ space, children }: { space: string; children: ReactNode }) {
  return <ShellSpace.Provider value={space}>{children}</ShellSpace.Provider>;
}

/**
 * Wraps a page that shows a space. Another tab can switch spaces between two navigations here, and a navigation renders
 * the page anew but keeps the layout and whatever was typed into inputs that stay in place. So a page of another space
 * starts from scratch, never holding one space's entries over another's save button, and the layout is fetched again.
 */
export function InSpace({ space, children }: { space: string; children: ReactNode }) {
  const shell = useContext(ShellSpace);
  const router = useRouter();
  useEffect(() => {
    if (shell !== space) router.refresh();
  }, [shell, space, router]);
  return <Fragment key={space}>{children}</Fragment>;
}
