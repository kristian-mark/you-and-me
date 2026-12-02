/** A capsule opens at 00:00 UTC on opensAt. Until then the recipient gets no body. */

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function capsuleOpensAt(opensOn: string) {
  if (!DAY.test(opensOn)) return Number.NaN;
  return Date.parse(`${opensOn}T00:00:00.000Z`);
}

export function capsuleSealed(viewerId: string, authorId: string, opensOn: string, now: number) {
  if (!viewerId || !authorId) return true;
  if (viewerId === authorId) return false;
  const openAt = capsuleOpensAt(opensOn);
  return !Number.isFinite(openAt) || now < openAt;
}

export type CapsuleRecord = {
  id: string;
  authorUserId: string;
  title: string;
  body: string;
  opensOn: string;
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
  createdAt: string;
  updatedAt: string;
  sealed: boolean;
  deleted?: boolean;
};

export function presentCapsule(row: CapsuleRecord, viewerId: string, now: number): CapsuleDto {
  const sealed = capsuleSealed(viewerId, row.authorUserId, row.opensOn, now);
  return {
    id: row.id,
    authorUserId: row.authorUserId,
    title: row.title,
    body: sealed ? "" : row.body,
    opensAt: row.opensOn,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sealed,
    deleted: row.deleted || undefined,
  };
}

export function validCapsuleDraft(input: { title?: string; body?: string; opensAt?: string }) {
  const title = (input.title ?? "").trim();
  const body = (input.body ?? "").trim();
  const opensAt = (input.opensAt ?? "").trim();
  if (!title || title.length > 120) return null;
  if (!body || body.length > 20000) return null;
  if (!Number.isFinite(capsuleOpensAt(opensAt))) return null;
  return { title, body, opensAt };
}
