import { useCouple } from "@/lib/couple-store";
import { isNotPairedError, looksPaired } from "@/lib/not-paired";

export { looksPaired };

export const PARTNER_LEFT_MESSAGE = "Партнёр вышел из пары";

type PairEndReason = "self" | "partner";

const listeners = new Set<(reason: PairEndReason) => void>();
let selfLeave = 0;

export function watchPairEnd(fn: (reason: PairEndReason) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function beginSelfLeave() {
  selfLeave += 1;
}

export function finishSelfLeave() {
  selfLeave = Math.max(0, selfLeave - 1);
}

/**
 * Drop the persisted pair. `partner` is the other person dissolving it.
 * `self` is this phone tapping leave, so the partner-left line stays off.
 */
export function endLocalPair(reason: PairEndReason) {
  const was = looksPaired(useCouple.getState());
  if (was) useCouple.getState().leavePair();
  if (reason === "partner" && !was) return;
  for (const fn of listeners) fn(reason);
}

/** Pair-scoped calls throw `not_paired` once the row is gone. Leave and stop. */
export function absorbUnpaired(error: unknown) {
  if (!isNotPairedError(error)) return false;
  if (selfLeave === 0) endLocalPair("partner");
  return true;
}
