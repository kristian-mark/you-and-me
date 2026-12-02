import { beginSelfLeave, endLocalPair, finishSelfLeave } from "@/lib/pair-end";
import { leavePairRemote } from "@/lib/pair-server";

export async function leaveSharedPair() {
  beginSelfLeave();
  try {
    await leavePairRemote();
    endLocalPair("self");
  } finally {
    finishSelfLeave();
  }
}
