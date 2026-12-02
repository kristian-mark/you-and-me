import { requestPairBreakup } from "@/lib/breakup-server";

/** Starts a breakup request. It does not delete the pair. */
export async function leaveSharedPair() {
  await requestPairBreakup();
}
