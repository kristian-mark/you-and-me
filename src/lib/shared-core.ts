/** Lists, notes, events, cards, people, budget, and secret votes for a pair. */

import { requirePairId } from "@/lib/pair-access";
import { SHARED_KINDS, presentVote, type SharedKind, type SharedRow, type VoteDto } from "@/lib/shared-model";
import { assertSafeId, eqFilter, sbInsert, sbPatch, sbSelect, sbUpsert } from "@/lib/supabase-app";

type SharedDb = {
  pair_id: string;
  kind: string;
  id: string;
  author_user_id: string;
  payload: unknown;
  updated_at: string;
  deleted: boolean;
};

type VoteDb = {
  id: string;
  pair_id: string;
  author_user_id: string;
  question: string;
  options: unknown;
  choices: unknown;
  created_at: string;
  updated_at: string;
  deleted: boolean;
};

function readObject(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readOptions(value: unknown) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? safeArray(value) : [];
  return list
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => ({ id: typeof item.id === "string" ? item.id : "", text: typeof item.text === "string" ? item.text : "" }))
    .filter((item) => item.id && item.text)
    .slice(0, 12);
}

function safeArray(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function readChoices(value: unknown) {
  const object = readObject(value);
  const out: Record<string, string> = {};
  for (const [key, choice] of Object.entries(object)) {
    if (typeof choice === "string" && choice) out[key] = choice;
  }
  return out;
}

function isKind(value: string): value is SharedKind {
  return (SHARED_KINDS as readonly string[]).includes(value);
}

export async function listShared(userId: string, pairId: string, partnerId: string | null) {
  const [rows, votes] = await Promise.all([
    sbSelect<SharedDb>(
      "app_shared_rows",
      `${eqFilter("pair_id", pairId)}&select=*&order=updated_at.desc&limit=500`,
    ),
    sbSelect<VoteDb>("app_votes", `${eqFilter("pair_id", pairId)}&select=*&order=created_at.desc&limit=100`),
  ]);
  const shared: SharedRow[] = rows
    .filter((row) => isKind(row.kind))
    .map((row) => ({
      id: row.id,
      kind: row.kind as SharedKind,
      authorUserId: row.author_user_id,
      updatedAt: row.updated_at,
      deleted: row.deleted || undefined,
      payload: readObject(row.payload),
    }));
  const polls: VoteDto[] = votes.map((row) =>
    presentVote(
      {
        id: row.id,
        authorUserId: row.author_user_id,
        question: row.question,
        options: readOptions(row.options),
        choices: readChoices(row.choices),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deleted: row.deleted || undefined,
      },
      userId,
      partnerId,
    ),
  );
  return { rows: shared, votes: polls };
}

export async function saveSharedRow(
  userId: string,
  input: { kind?: string; id?: string; payload?: unknown; deleted?: boolean },
) {
  const pairId = assertSafeId(await requirePairId(userId));
  const kind = input.kind ?? "";
  if (!isKind(kind)) throw new Error("Не тот раздел");
  const id = assertSafeId(input.id ?? "");
  const payload = readObject(input.payload);
  const encoded = JSON.stringify(payload);
  if (encoded.length > 200_000) throw new Error("Слишком большой раздел");
  const existing = (
    await sbSelect<SharedDb>(
      "app_shared_rows",
      `${eqFilter("pair_id", pairId)}&${eqFilter("kind", kind)}&${eqFilter("id", id)}&select=*&limit=1`,
    )
  )[0];
  const updatedAt = new Date().toISOString();
  await sbUpsert(
    "app_shared_rows",
    {
      pair_id: pairId,
      kind,
      id,
      author_user_id: existing?.author_user_id ?? userId,
      payload,
      updated_at: updatedAt,
      deleted: Boolean(input.deleted),
    },
    "pair_id,kind,id",
  );
  return { id, kind, updatedAt, deleted: Boolean(input.deleted) };
}

export async function saveVote(
  userId: string,
  input: { id?: string; question?: string; options?: { id?: string; text?: string }[]; deleted?: boolean },
) {
  const pairId = assertSafeId(await requirePairId(userId));
  const id = input.id ? assertSafeId(input.id) : crypto.randomUUID();
  const existing = (await sbSelect<VoteDb>("app_votes", `${eqFilter("id", id)}&select=*&limit=1`))[0];
  if (existing && existing.pair_id !== pairId) throw new Error("Чужой опрос");
  const updatedAt = new Date().toISOString();
  if (existing) {
    if (input.deleted && !existing.deleted) {
      await sbPatch("app_votes", `${eqFilter("id", id)}&${eqFilter("pair_id", pairId)}`, {
        deleted: true,
        updated_at: updatedAt,
      });
    }
    return id;
  }
  const question = (input.question ?? "").trim();
  const options = (input.options ?? [])
    .map((option) => ({ id: (option.id ?? "").trim(), text: (option.text ?? "").trim() }))
    .filter((option) => option.text)
    .map((option) => ({ id: option.id && /^[A-Za-z0-9_-]{1,80}$/.test(option.id) ? option.id : crypto.randomUUID(), text: option.text.slice(0, 120) }))
    .slice(0, 12);
  if (!question || question.length > 200 || options.length < 2) throw new Error("Опрос не собрался");
  try {
    await sbInsert("app_votes", {
      id,
      pair_id: pairId,
      author_user_id: userId,
      question,
      options,
      choices: {},
      created_at: updatedAt,
      updated_at: updatedAt,
      deleted: false,
    });
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "ConflictError") throw error;
  }
  return id;
}

export async function castVote(userId: string, input: { id?: string; optionId?: string }) {
  const pairId = assertSafeId(await requirePairId(userId));
  const id = assertSafeId(input.id ?? "");
  const optionId = assertSafeId(input.optionId ?? "");
  const existing = (await sbSelect<VoteDb>("app_votes", `${eqFilter("id", id)}&select=*&limit=1`))[0];
  if (!existing || existing.pair_id !== pairId || existing.deleted) throw new Error("Опрос не найден");
  const options = readOptions(existing.options);
  if (!options.some((option) => option.id === optionId)) throw new Error("Нет такого варианта");
  const choices = readChoices(existing.choices);
  if (choices[userId]) return id;
  choices[userId] = optionId;
  await sbPatch("app_votes", `${eqFilter("id", id)}&${eqFilter("pair_id", pairId)}`, {
    choices,
    updated_at: new Date().toISOString(),
  });
  return id;
}
