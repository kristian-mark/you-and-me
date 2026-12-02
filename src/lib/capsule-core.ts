/** Capsules live on the server. The recipient's body is removed before it leaves. */

import { canChangeCapsule, openInstant, presentCapsule, validCapsuleDraft, type CapsuleDto } from "@/lib/capsule-model";
import { requirePairId } from "@/lib/pair-access";
import { assertSafeId, eqFilter, sbInsert, sbPatch, sbSelect } from "@/lib/supabase-app";

type Row = {
  id: string;
  pair_id: string;
  author_user_id: string;
  title: string;
  body: string;
  opens_on: string;
  opens_at: string | null;
  created_at: string;
  updated_at: string;
  deleted: boolean;
};

function dayOf(value: string) {
  return value.slice(0, 10);
}

function present(row: Row, userId: string, now: number): CapsuleDto {
  return presentCapsule(
    {
      id: row.id,
      authorUserId: row.author_user_id,
      title: row.title,
      body: row.body,
      opensOn: dayOf(row.opens_on),
      opensAtMs: openInstant(row.opens_at, dayOf(row.opens_on)),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      deleted: row.deleted,
    },
    userId,
    now,
  );
}

async function byId(id: string) {
  const rows = await sbSelect<Row>("app_capsules", `${eqFilter("id", id)}&select=*`);
  return rows[0] ?? null;
}

export async function listCapsules(userId: string, pairId: string) {
  const now = Date.now();
  const rows = await sbSelect<Row>(
    "app_capsules",
    `${eqFilter("pair_id", pairId)}&select=*&order=created_at.desc&limit=200`,
  );
  return rows.map((row) => present(row, userId, now));
}

export async function saveCapsule(
  userId: string,
  input: { id?: string; title?: string; body?: string; opensOn?: string; opensAt?: string; deleted?: boolean },
) {
  const pairId = assertSafeId(await requirePairId(userId));
  const now = Date.now();
  const id = input.id ? assertSafeId(input.id) : crypto.randomUUID();
  const existing = await byId(id);
  if (existing && existing.pair_id !== pairId) throw new Error("Чужая капсула");
  if (existing && !canChangeCapsule(userId, existing.author_user_id)) {
    throw new Error("Эту капсулу может менять только автор");
  }
  if (existing) {
    if (input.deleted && !existing.deleted) {
      const updatedAt = new Date().toISOString();
      await sbPatch("app_capsules", `${eqFilter("id", id)}&${eqFilter("pair_id", pairId)}`, {
        deleted: true,
        updated_at: updatedAt,
      });
      return present({ ...existing, deleted: true, updated_at: updatedAt }, userId, now);
    }
    return present(existing, userId, now);
  }
  if (input.deleted) return null;
  const draft = validCapsuleDraft(input);
  if (!draft) throw new Error("Капсула не собралась");
  const createdAt = new Date().toISOString();
  try {
    await sbInsert("app_capsules", {
      id,
      pair_id: pairId,
      author_user_id: userId,
      title: draft.title,
      body: draft.body,
      opens_on: draft.opensOn,
      opens_at: draft.opensAt,
      created_at: createdAt,
      updated_at: createdAt,
      deleted: false,
    });
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "ConflictError") throw error;
    const again = await byId(id);
    if (!again || again.pair_id !== pairId) throw new Error("Чужая капсула");
    return present(again, userId, now);
  }
  const saved = await byId(id);
  if (!saved) throw new Error("Капсула не сохранилась");
  return present(saved, userId, now);
}

export async function seedCapsules(
  userId: string,
  drafts: { id?: string; title?: string; body?: string; opensOn?: string; opensAt?: string }[],
) {
  const pairId = assertSafeId(await requirePairId(userId));
  for (const draft of drafts.slice(0, 40)) {
    if (!draft.title && !draft.body) continue;
    try {
      await saveCapsule(userId, draft);
    } catch (error) {
      if (error instanceof Error && error.message === "Чужая капсула") throw error;
    }
  }
  return listCapsules(userId, pairId);
}
