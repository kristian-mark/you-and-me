/**
 * A capsule opens at the author's local midnight, stored as an absolute instant.
 * Until that moment the recipient gets no body.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T/;

export function authorMidnight(day: string, timezoneOffsetMinutes: number) {
  if (!DAY.test(day) || !Number.isFinite(timezoneOffsetMinutes)) return Number.NaN;
  const utcMidnight = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(utcMidnight)) return Number.NaN;
  return utcMidnight + timezoneOffsetMinutes * 60 * 1000;
}

/** Local midnight of a calendar day on this phone, as an ISO instant. */
export function localMidnightIso(day: string) {
  const at = authorMidnight(day, new Date().getTimezoneOffset());
  return Number.isFinite(at) ? new Date(at).toISOString() : "";
}

/**
 * A date with no instant (rows saved before the clock fix) waits until the
 * following UTC midnight, which is after local midnight in every zone west of UTC+14.
 */
export function legacyOpenInstant(day: string) {
  const utc = authorMidnight(day, 0);
  if (!Number.isFinite(utc)) return Number.NaN;
  return utc + 24 * 60 * 60 * 1000;
}

export function openInstant(opensAt: string | null | undefined, opensOn: string) {
  const raw = (opensAt ?? "").trim();
  if (INSTANT.test(raw)) {
    const at = Date.parse(raw);
    if (Number.isFinite(at)) return at;
  }
  return legacyOpenInstant(opensOn);
}

export function capsuleSealed(viewerId: string, authorId: string, opensAtMs: number, now: number) {
  if (!viewerId || !authorId) return true;
  if (viewerId === authorId) return false;
  return !Number.isFinite(opensAtMs) || now < opensAtMs;
}

export function canChangeCapsule(viewerId: string, authorId: string) {
  return Boolean(viewerId && authorId && viewerId === authorId);
}

export type CapsuleRecord = {
  id: string;
  authorUserId: string;
  title: string;
  body: string;
  /** Calendar day the author picked, YYYY-MM-DD. */
  opensOn: string;
  /** Absolute open instant. */
  opensAtMs: number;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
};

export type CapsuleDto = {
  id: string;
  authorUserId: string;
  title: string;
  body: string;
  opensAt: string;
  opensAtInstant: string;
  createdAt: string;
  updatedAt: string;
  sealed: boolean;
  deleted?: boolean;
};

export function presentCapsule(row: CapsuleRecord, viewerId: string, now: number): CapsuleDto {
  const sealed = capsuleSealed(viewerId, row.authorUserId, row.opensAtMs, now);
  return {
    id: row.id,
    authorUserId: row.authorUserId,
    title: row.title,
    body: sealed ? "" : row.body,
    opensAt: row.opensOn,
    opensAtInstant: Number.isFinite(row.opensAtMs) ? new Date(row.opensAtMs).toISOString() : "",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sealed,
    deleted: row.deleted || undefined,
  };
}

export function validCapsuleDraft(input: { title?: string; body?: string; opensOn?: string; opensAt?: string }) {
  const title = (input.title ?? "").trim();
  const body = (input.body ?? "").trim();
  const rawOn = (input.opensOn ?? input.opensAt ?? "").trim();
  const opensOn = rawOn.slice(0, 10);
  if (!title || title.length > 120) return null;
  if (!body || body.length > 20000) return null;
  if (!DAY.test(opensOn)) return null;
  const opensAtMs = openInstant(input.opensAt, opensOn);
  if (!Number.isFinite(opensAtMs)) return null;
  return { title, body, opensOn, opensAt: new Date(opensAtMs).toISOString() };
}
