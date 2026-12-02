/** Machine signal for pair-scoped server routes. Not a sentence to show in the UI. */
export const NOT_PAIRED = "not_paired";

export function looksPaired(state: {
  joined: boolean;
  pairCode: string | null;
  partnerUserId: string | null;
}) {
  return state.joined || Boolean(state.pairCode) || Boolean(state.partnerUserId);
}

export class NotPairedError extends Error {
  constructor() {
    super(NOT_PAIRED);
    this.name = "NotPairedError";
  }
}

function messageOf(error: unknown) {
  if (error instanceof Error) return error.message;
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }
  return "";
}

/** True when a server function says this account is not in a live pair. */
export function isNotPairedError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  if ("name" in error && error.name === "NotPairedError") return true;
  const text = messageOf(error).trim();
  if (!text || text.length > 200) return false;
  return text === NOT_PAIRED || /(?:^|[^a-z_])not_paired(?:[^a-z_]|$)/i.test(text);
}
