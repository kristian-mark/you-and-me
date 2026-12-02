/** Dissolve into a compressed snapshot, restore when both agree, purge after 30 days. */

import {
  UPSERT_KEYS,
  WIPE_ORDER,
  RESTORE_ORDER,
  emptySnapshot,
  filesInSnapshot,
  type PairSnapshot,
} from "@/lib/archive-model";
import {
  SYSTEM_ACTOR,
  archiveStillOpen,
  purgeDeadline,
  restoreBlock,
  retireBreakupRows,
  type NoticeKind,
} from "@/lib/breakup-model";
import { membershipOf, type PairRow } from "@/lib/pair-access";
import {
  assertSafeId,
  eqFilter,
  sbDelete,
  sbInsert,
  sbPatch,
  sbSelect,
  sbSelectAll,
  sbUpsert,
  storageRemove,
} from "@/lib/supabase-app";

export type ArchiveView = {
  id: string;
  pairId: string;
  purgeAt: string;
  reason: "consent" | "auto";
  mine: boolean;
  partner: boolean;
  blocked: string | null;
};

type ArchiveDb = {
  id: string;
  pair_id: string;
  a_user_id: string;
  b_user_id: string;
  dissolved_at: string;
  purge_at: string;
  reason: "consent" | "auto";
  snapshot: string;
  a_restore_at: string | null;
  b_restore_at: string | null;
  restored_at: string | null;
  purged_at: string | null;
};

const ARCHIVE_COLUMNS =
  "id,pair_id,a_user_id,b_user_id,dissolved_at,purge_at,reason,snapshot,a_restore_at,b_restore_at,restored_at,purged_at";

function missing(error: unknown) {
  return error instanceof Error && /supabase 404/.test(error.message);
}

async function optional<T>(load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (missing(error)) return fallback;
    throw error;
  }
}

export async function packSnapshot(data: PairSnapshot) {
  const { gzipSync } = await import("node:zlib");
  return gzipSync(Buffer.from(JSON.stringify(data))).toString("base64");
}

export async function unpackSnapshot(packed: string): Promise<PairSnapshot> {
  const { gunzipSync } = await import("node:zlib");
  const json = gunzipSync(Buffer.from(packed, "base64")).toString("utf8");
  const parsed = JSON.parse(json) as PairSnapshot;
  if (!parsed || parsed.version !== 1 || !parsed.tables) return emptySnapshot(parsed?.pairId ?? "");
  parsed.files = parsed.files ?? { album: [], chat: [], wishes: [] };
  return parsed;
}

export async function notifyPair(pairId: string, actorId: string, kind: NoticeKind, title: string) {
  await optional(
    () =>
      sbInsert("app_pair_notices", {
        id: crypto.randomUUID(),
        pair_id: pairId,
        actor_user_id: actorId,
        kind,
        title: title.slice(0, 160),
        created_at: new Date().toISOString(),
      }),
    undefined,
  );
}

async function rowsOf(table: string, pairId: string) {
  const filter = table === "app_pairs" ? eqFilter("id", pairId) : eqFilter("pair_id", pairId);
  return optional(() => sbSelectAll<Record<string, unknown>>(table, `${filter}&select=*`), []);
}

async function capture(pairId: string): Promise<PairSnapshot> {
  const tables: PairSnapshot["tables"] = {};
  for (const table of RESTORE_ORDER) {
    tables[table] = await rowsOf(table, pairId);
  }
  return { version: 1, pairId, tables, files: filesInSnapshot(tables) };
}

async function wipe(pairId: string) {
  for (const table of WIPE_ORDER) {
    const filter = table === "app_pairs" ? eqFilter("id", pairId) : eqFilter("pair_id", pairId);
    await optional(() => sbDelete(table, filter), undefined);
  }
}

async function unlink(pairId: string) {
  await optional(() => sbPatch("app_profiles", eqFilter("pair_id", pairId), { pair_id: null }), []);
}

async function openArchive(pairId: string) {
  const rows = await optional(
    () =>
      sbSelect<ArchiveDb>(
        "app_pair_archives",
        `${eqFilter("pair_id", pairId)}&restored_at=is.null&purged_at=is.null&select=${ARCHIVE_COLUMNS}&limit=1`,
      ),
    [],
  );
  return rows[0] ?? null;
}

async function archivesFor(userId: string) {
  const [asA, asB] = await Promise.all([
    optional(
      () =>
        sbSelect<ArchiveDb>(
          "app_pair_archives",
          `${eqFilter("a_user_id", userId)}&select=${ARCHIVE_COLUMNS}&order=dissolved_at.desc&limit=5`,
        ),
      [],
    ),
    optional(
      () =>
        sbSelect<ArchiveDb>(
          "app_pair_archives",
          `${eqFilter("b_user_id", userId)}&select=${ARCHIVE_COLUMNS}&order=dissolved_at.desc&limit=5`,
        ),
      [],
    ),
  ]);
  const seen = new Set<string>();
  const out: ArchiveDb[] = [];
  for (const row of [...asA, ...asB]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    out.push(row);
  }
  return out;
}

function otherPair(pairId: string | null | undefined, archivePairId: string) {
  return Boolean(pairId && pairId !== archivePairId);
}

export async function toArchiveView(row: ArchiveDb, userId: string): Promise<ArchiveView> {
  const partnerId = row.a_user_id === userId ? row.b_user_id : row.a_user_id;
  const me = await membershipOf(userId);
  const partner = await membershipOf(partnerId);
  const mine = row.a_user_id === userId ? Boolean(row.a_restore_at) : Boolean(row.b_restore_at);
  const partnerPressed = row.a_user_id === userId ? Boolean(row.b_restore_at) : Boolean(row.a_restore_at);
  return {
    id: row.id,
    pairId: row.pair_id,
    purgeAt: row.purge_at,
    reason: row.reason,
    mine,
    partner: partnerPressed,
    blocked: restoreBlock(
      otherPair(me?.pairId, row.pair_id),
      otherPair(partner?.pairId, row.pair_id),
    ),
  };
}

export async function newestArchive(userId: string, now = Date.now()) {
  const rows = await archivesFor(userId);
  const open = rows
    .filter((row) => archiveStillOpen({ restoredAt: row.restored_at, purgedAt: row.purged_at, purgeAt: row.purge_at }, now))
    .sort((a, b) => Date.parse(b.dissolved_at) - Date.parse(a.dissolved_at));
  return open[0] ?? null;
}

export async function archiveViewFor(userId: string): Promise<ArchiveView | null> {
  const row = await newestArchive(userId);
  if (!row) return null;
  return toArchiveView(row, userId);
}

async function purgeOne(row: ArchiveDb) {
  try {
    const snap = await unpackSnapshot(row.snapshot);
    await storageRemove("album", snap.files.album);
    await storageRemove("chat", snap.files.chat);
    await storageRemove("wishes", snap.files.wishes);
  } catch {
    // A damaged snapshot still has to expire.
  }
  await optional(() => sbDelete("app_pair_notices", eqFilter("pair_id", row.pair_id)), undefined);
  await sbPatch("app_pair_archives", eqFilter("id", row.id), {
    purged_at: new Date().toISOString(),
    snapshot: "",
  });
}

export async function purgeDueArchives(userId: string) {
  const rows = await archivesFor(userId);
  const now = Date.now();
  for (const row of rows) {
    if (row.purged_at || row.restored_at) continue;
    if (Date.parse(row.purge_at) > now) continue;
    await purgeOne(row);
  }
}

export async function dissolvePair(pairId: string, reason: "consent" | "auto", actorId: string | null) {
  const safe = assertSafeId(pairId);
  const pair = (
    await optional(() => sbSelect<PairRow>("app_pairs", `${eqFilter("id", safe)}&select=*`), [])
  )[0];
  if (!pair?.a_user_id || !pair.b_user_id) {
    await unlink(safe);
    return null;
  }
  const existing = await openArchive(safe);
  if (!existing) {
    const snapshot = await capture(safe);
    const now = Date.now();
    try {
      await sbInsert("app_pair_archives", {
        id: crypto.randomUUID(),
        pair_id: safe,
        a_user_id: pair.a_user_id,
        b_user_id: pair.b_user_id,
        dissolved_at: new Date(now).toISOString(),
        purge_at: purgeDeadline(now),
        reason,
        snapshot: await packSnapshot(snapshot),
      });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "ConflictError") throw error;
    }
    if (reason === "auto") await notifyPair(safe, SYSTEM_ACTOR, "dissolve_auto", "Пара расторгнута");
    else if (actorId) await notifyPair(safe, actorId, "dissolve", "Пара расторгнута");
  }
  await unlink(safe);
  await wipe(safe);
  return openArchive(safe);
}

async function linkUser(userId: string, pairId: string) {
  const me = await membershipOf(userId);
  if (me?.pairId === pairId) return true;
  if (me?.pairId) return false;
  const linked = await sbPatch("app_profiles", `${eqFilter("user_id", userId)}&pair_id=is.null`, {
    pair_id: pairId,
  });
  return linked.length > 0;
}

async function restoreRows(snapshot: PairSnapshot) {
  for (const table of RESTORE_ORDER) {
    const key = UPSERT_KEYS[table];
    const rows = snapshot.tables[table] ?? [];
    for (const row of rows) {
      await sbUpsert(table, row, key);
    }
  }
}

export async function pressRestore(userId: string) {
  await purgeDueArchives(userId);
  const row = await newestArchive(userId);
  if (!row) throw new Error("Восстанавливать нечего");
  const view = await toArchiveView(row, userId);
  if (view.blocked) throw new Error(view.blocked);
  const mineKey = row.a_user_id === userId ? "a_restore_at" : "b_restore_at";
  const already = row.a_user_id === userId ? row.a_restore_at : row.b_restore_at;
  if (!already) {
    await sbPatch("app_pair_archives", eqFilter("id", row.id), { [mineKey]: new Date().toISOString() });
    await notifyPair(row.pair_id, userId, "restore_ask", "Хочет восстановить пару");
  }
  const fresh = (
    await sbSelect<ArchiveDb>("app_pair_archives", `${eqFilter("id", row.id)}&select=${ARCHIVE_COLUMNS}`)
  )[0];
  if (!fresh?.a_restore_at || !fresh.b_restore_at) {
    return { restored: false, archive: await toArchiveView(fresh ?? row, userId) };
  }
  const again = await toArchiveView(fresh, userId);
  if (again.blocked) throw new Error(again.blocked);
  if (!fresh.restored_at) {
    const snapshot = await unpackSnapshot(fresh.snapshot);
    const reopened = {
      ...snapshot,
      tables: {
        ...snapshot.tables,
        app_breakup_requests: retireBreakupRows(snapshot.tables.app_breakup_requests ?? [], new Date().toISOString()),
      },
    };
    await restoreRows(reopened);
    const linkedA = await linkUser(fresh.a_user_id, fresh.pair_id);
    const linkedB = await linkUser(fresh.b_user_id, fresh.pair_id);
    if (!linkedA || !linkedB) {
      throw new Error(
        "Восстановить не получится: кто-то из вас уже в новой паре. Прежние данные хранятся до срока и потом удалятся.",
      );
    }
    await sbPatch("app_pair_archives", eqFilter("id", fresh.id), {
      restored_at: new Date().toISOString(),
      snapshot: "",
    });
    await notifyPair(fresh.pair_id, userId, "restore_done", "Пара снова вместе");
  }
  return { restored: true, archive: null as ArchiveView | null };
}

export async function latestUnpairedNotice(userId: string) {
  const archives = await archivesFor(userId);
  let best: { id: string; actor_user_id: string; kind: string; title: string; created_at: string } | null = null;
  for (const archive of archives) {
    if (archive.purged_at) continue;
    const rows = await optional(
      () =>
        sbSelect<{ id: string; actor_user_id: string; kind: string; title: string; created_at: string }>(
          "app_pair_notices",
          `${eqFilter("pair_id", archive.pair_id)}&actor_user_id=neq.${encodeURIComponent(userId)}&select=id,actor_user_id,kind,title,created_at&order=created_at.desc&limit=1`,
        ),
      [],
    );
    const row = rows[0];
    if (!row) continue;
    if (!best || Date.parse(row.created_at) > Date.parse(best.created_at)) best = row;
  }
  return best;
}

export async function noticesForPair(pairId: string) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  return optional(
    () =>
      sbSelect<{ id: string; actor_user_id: string; kind: string; title: string; created_at: string }>(
        "app_pair_notices",
        `${eqFilter("pair_id", pairId)}&created_at=gte.${encodeURIComponent(since)}&select=id,actor_user_id,kind,title,created_at&order=created_at.desc&limit=40`,
      ),
    [],
  );
}
