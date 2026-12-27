import type { ReactNode } from "react";

/** A translated sentence with a button in the place it keeps for one as "{button}". */
export function WithButton({ sentence, button }: { sentence: string; button: ReactNode }) {
  const [before, after] = sentence.split("{button}");
  return <>{before}{button}{after}</>;
}
