/** Snapshot shape. Packing stays on the server so the browser never loads zlib. */

export type SnapshotFile = {
  album: string[];
  chat: string[];
  wishes: string[];
};

export type PairSnapshot = {
  version: 1;
  pairId: string;
  tables: Record<string, Record<string, unknown>[]>;
  files: SnapshotFile;
};

export const RESTORE_ORDER = [
  "app_pairs",
  "app_tasks",
  "app_wishes",
  "app_games",
  "app_quiz",
  "app_album_photos",
  "app_albums",
  "app_chat_messages",
  "app_chat_reads",
  "app_daily_open",
  "app_daily_answers",
  "app_activity_reads",
  "app_capsules",
  "app_shared_rows",
  "app_votes",
  "app_breakup_requests",
  "app_pair_notices",
  "app_album_items",
  "app_album_likes",
] as const;

export const WIPE_ORDER = [
  "app_album_items",
  "app_album_likes",
  "app_album_photos",
  "app_albums",
  "app_chat_messages",
  "app_chat_reads",
  "app_tasks",
  "app_wishes",
  "app_games",
  "app_quiz",
  "app_daily_open",
  "app_daily_answers",
  "app_activity_reads",
  "app_capsules",
  "app_shared_rows",
  "app_votes",
  "app_breakup_requests",
  "app_pairs",
] as const;

export const UPSERT_KEYS: Record<string, string> = {
  app_pairs: "id",
  app_tasks: "id",
  app_wishes: "id",
  app_games: "pair_id,game_type",
  app_quiz: "pair_id,user_id",
  app_album_photos: "id",
  app_albums: "id",
  app_album_items: "album_id,photo_id",
  app_album_likes: "photo_id,user_id",
  app_chat_messages: "id",
  app_chat_reads: "pair_id,user_id",
  app_daily_open: "pair_id",
  app_daily_answers: "pair_id,day_key,user_id",
  app_activity_reads: "pair_id,user_id,section,target_id",
  app_capsules: "id",
  app_shared_rows: "pair_id,kind,id",
  app_votes: "id",
  app_breakup_requests: "id",
  app_pair_notices: "id",
};

function pathsFrom(rows: Record<string, unknown>[], keys: string[]) {
  const out: string[] = [];
  for (const row of rows) {
    for (const key of keys) {
      const value = row[key];
      if (typeof value === "string" && value && !value.includes("..") && !value.startsWith("/")) {
        out.push(value);
      }
    }
  }
  return [...new Set(out)];
}

export function filesInSnapshot(tables: PairSnapshot["tables"]): SnapshotFile {
  return {
    album: pathsFrom(tables.app_album_photos ?? [], ["object_path", "thumb_path"]),
    chat: pathsFrom(tables.app_chat_messages ?? [], ["object_path", "thumb_path"]),
    wishes: pathsFrom(tables.app_wishes ?? [], ["photo_path"]),
  };
}

export function emptySnapshot(pairId: string): PairSnapshot {
  return { version: 1, pairId, tables: {}, files: { album: [], chat: [], wishes: [] } };
}
