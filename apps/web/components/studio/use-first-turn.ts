"use client";
import { useEffect, useRef, useState } from "react";
import type { Attachment, Sources } from "@/components/studio/sources";
import type { InternalChoice } from "@/components/studio/internal-columns";
import { dropFirstTurn, readFirstTurn, type FirstTurn } from "@/lib/first-turn";

/**
 * Sends what the composer on /home left for a new project, once, as its first turn. When a file of it has internal columns
 * that nobody has decided about, the turn waits: `asking` holds it until `start` is called, across reloads.
 */
export function useFirstTurn({ deckId, userId, begun, internal, still, send, onLost }: {
  deckId: string; userId: string;
  /** The conversation has a message already. */
  begun: boolean;
  internal: InternalChoice;
  /** The turn is sent, and shown while it waits, without the files removed since. */
  still: Sources["still"];
  send: (turn: FirstTurn) => void;
  /** The files of it that could not be read. */
  onLost: (files: Attachment[]) => void;
}) {
  const [asking, setAsking] = useState<FirstTurn | null>(null);
  // In a ref and sent on a timer, so a dev StrictMode remount (which aborts turns in flight) still sends it.
  const first = useRef<FirstTurn | null | undefined>(undefined);
  const kept = (turn: FirstTurn): FirstTurn => ({ ...turn, attachments: still(turn.attachments) });
  const now = useRef({ internal, kept, send, onLost });
  now.current = { internal, kept, send, onLost };
  const undecided = (turn: FirstTurn) => turn.attachments.map((a) => a.id).filter((id) => now.current.internal.columns[id]?.included === false);
  const take = () => {
    first.current = null;
    setAsking(null);
    try { dropFirstTurn(localStorage, userId, deckId); } catch { /* it could not have been read from there either */ }
  };
  const latest = useRef({ undecided, take });
  latest.current = { undecided, take };

  useEffect(() => {
    if (first.current === undefined) {
      try { first.current = readFirstTurn(localStorage, userId, deckId); } catch { first.current = null; }
      const lost = first.current?.failed ?? [];
      if (lost.length) now.current.onLost(lost.map((f, i) => ({ key: `first-${i}`, id: f.id, name: f.name, status: "failed", error: f.reason })));
    }
    const turn = first.current;
    if (!turn) return;
    const timer = setTimeout(() => {
      if (begun) latest.current.take();
      else if (latest.current.undecided(turn).length) setAsking(turn);
      else { latest.current.take(); now.current.send(now.current.kept(turn)); }
    }, 0);
    return () => clearTimeout(timer);
  }, [deckId, userId, begun]);

  /** Starts the waiting turn, with the internal columns or without. When the choice cannot be saved it goes on waiting. */
  async function start(include: boolean) {
    if (!asking || (include && !(await internal.choose(undecided(asking), true)))) return;
    take();
    send(kept(asking));
  }
  return { asking: begun || !asking ? null : kept(asking), start };
}
