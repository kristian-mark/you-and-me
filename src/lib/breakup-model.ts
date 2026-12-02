/** Pure rules for a two-sided breakup. The server is the clock. */

export const BREAKUP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const BREAKUP_ATTEMPTS = 3;
export const ARCHIVE_MS = 30 * 24 * 60 * 60 * 1000;
export const BREAKUP_LOCKED = "breakup_locked";
export const SYSTEM_ACTOR = "system";

export const NOTICE_KINDS = [
  "request",
  "refuse",
  "cancel",
  "expire",
  "dissolve",
  "dissolve_auto",
  "restore_ask",
  "restore_done",
] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export type BreakupStatus = "pending" | "confirmed" | "refused" | "expired" | "cancelled" | "archived";

export type BreakupRow = {
  id: string;
  pairId: string;
  requesterId: string;
  status: BreakupStatus;
  attempt: number;
  createdAt: string;
  deadlineAt: string;
  resolvedAt: string | null;
};

export type BreakupView = {
  requestId: string;
  requesterId: string;
  attempt: number;
  deadlineAt: string;
  /** True when the viewer asked to dissolve the pair. */
  mine: boolean;
};

export class BreakupLockedError extends Error {
  constructor() {
    super(BREAKUP_LOCKED);
    this.name = "BreakupLockedError";
  }
}

function messageOf(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return "";
}

export function isBreakupLockedError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  if ("name" in error && error.name === "BreakupLockedError") return true;
  const text = messageOf(error).trim();
  return text === BREAKUP_LOCKED || text.includes(BREAKUP_LOCKED);
}

export function failedAttempts(rows: BreakupRow[], requesterId: string) {
  return rows.filter(
    (row) =>
      row.requesterId === requesterId && (row.status === "refused" || row.status === "expired"),
  );
}

export function pendingRequest(rows: BreakupRow[]) {
  return rows.find((row) => row.status === "pending") ?? null;
}

export function cooldownUntil(rows: BreakupRow[], requesterId: string) {
  const failed = failedAttempts(rows, requesterId);
  let latest = 0;
  for (const row of failed) {
    const at = Date.parse(row.resolvedAt ?? row.deadlineAt);
    if (Number.isFinite(at) && at > latest) latest = at;
  }
  if (!latest) return null;
  return new Date(latest + BREAKUP_WINDOW_MS).toISOString();
}

export function requestPlan(rows: BreakupRow[], requesterId: string, now: number) {
  if (pendingRequest(rows)) {
    return { ok: false as const, message: "Запрос на расторжение уже отправлен" };
  }
  const until = cooldownUntil(rows, requesterId);
  if (until && Date.parse(until) > now) {
    return { ok: false as const, message: "Следующую попытку можно начать через сутки после предыдущей", until };
  }
  const attempt = failedAttempts(rows, requesterId).length + 1;
  if (attempt > BREAKUP_ATTEMPTS) {
    return { ok: false as const, message: "Пара уже должна быть расторгнута" };
  }
  return {
    ok: true as const,
    attempt,
    deadlineAt: new Date(now + BREAKUP_WINDOW_MS).toISOString(),
  };
}

/** A pending request past its deadline expires. The third failure dissolves the pair. */
export function settlePending(rows: BreakupRow[], now: number) {
  const pending = pendingRequest(rows);
  if (!pending || Date.parse(pending.deadlineAt) > now) {
    return { rows, expired: null as BreakupRow | null, dissolve: false };
  }
  const expired: BreakupRow = {
    ...pending,
    status: "expired",
    resolvedAt: new Date(now).toISOString(),
  };
  const next = rows.map((row) => (row.id === pending.id ? expired : row));
  const dissolve = failedAttempts(next, pending.requesterId).length >= BREAKUP_ATTEMPTS;
  return { rows: next, expired, dissolve };
}

export function settleRefusal(rows: BreakupRow[], requestId: string, now: number) {
  const pending = rows.find((row) => row.id === requestId && row.status === "pending") ?? null;
  if (!pending) return { rows, refused: null as BreakupRow | null, dissolve: false };
  const refused: BreakupRow = {
    ...pending,
    status: "refused",
    resolvedAt: new Date(now).toISOString(),
  };
  const next = rows.map((row) => (row.id === pending.id ? refused : row));
  return {
    rows: next,
    refused,
    dissolve: failedAttempts(next, pending.requesterId).length >= BREAKUP_ATTEMPTS,
  };
}

export function attemptLabel(attempt: number) {
  const n = Math.min(BREAKUP_ATTEMPTS, Math.max(1, Math.floor(attempt) || 1));
  return `Попытка ${n} из ${BREAKUP_ATTEMPTS}`;
}

export function countdownLabel(deadlineAt: string, now: number) {
  const raw = Date.parse(deadlineAt) - now;
  if (!Number.isFinite(raw) || raw <= 0) return "срок вышел";
  const ms = Math.min(raw, BREAKUP_WINDOW_MS);
  const totalMin = Math.ceil(ms / 60000);
  if (totalMin <= 1) return "меньше минуты";
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours <= 0) return `${mins} мин`;
  if (mins === 0) return `${hours} ч`;
  return `${hours} ч ${mins} мин`;
}

export const COOLDOWN_PREFIX = "COOLDOWN ";

export function dissolveNotice(reason: "consent" | "auto") {
  if (reason === "auto") return "Пара расторгнута сама: три попытки не сработали.";
  return "Пара расторгнута по согласию.";
}

export function formatCooldown(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Следующую попытку можно начать через сутки после предыдущей.";
  const formatted = new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
  return `Следующую попытку можно начать ${formatted}.`;
}

export function breakupErrorText(message: string) {
  if (!message.startsWith(COOLDOWN_PREFIX)) return message;
  return formatCooldown(message.slice(COOLDOWN_PREFIX.length).trim());
}

/** Restored history must not count. Every old attempt becomes archived. */
export function retireBreakupRows<T extends { status?: string; resolved_at?: unknown }>(rows: T[], nowIso: string): T[] {
  return rows.map((row) => ({
    ...row,
    status: "archived",
    resolved_at: typeof row.resolved_at === "string" && row.resolved_at ? row.resolved_at : nowIso,
  }));
}

export function purgeDeadline(dissolvedAt: number) {
  return new Date(dissolvedAt + ARCHIVE_MS).toISOString();
}

export function archiveStillOpen(row: { restoredAt: string | null; purgedAt: string | null; purgeAt: string }, now: number) {
  if (row.restoredAt || row.purgedAt) return false;
  const purge = Date.parse(row.purgeAt);
  return Number.isFinite(purge) && purge > now;
}

export function restoreBlock(viewerInPair: boolean, partnerInPair: boolean) {
  if (viewerInPair || partnerInPair) {
    return "Восстановить не получится: кто-то из вас уже в новой паре. Прежние данные хранятся до срока и потом удалятся.";
  }
  return null;
}
