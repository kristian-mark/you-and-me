/** Server side of the breakup state machine. Any call settles an overdue request. */

import { formatRuDay } from "@/lib/dates";
import { membershipOf } from "@/lib/pair-access";
import { assertSafeId, eqFilter, sbInsert, sbSelect, sbUpsert } from "@/lib/supabase-app";
import {
  archiveViewFor,
  dissolvePair,
  latestUnpairedNotice,
  notifyPair,
  purgeDueArchives,
} from "@/lib/archive-core";
import {
  SYSTEM_ACTOR,
  pendingRequest,
  requestPlan,
  settlePending,
  settleRefusal,
  type BreakupRow,
  type BreakupStatus,
  type BreakupView,
} from "@/lib/breakup-model";

type RequestDb = {
  id: string;
  pair_id: string;
  requester_id: string;
  status: BreakupStatus;
  attempt: number;
  created_at: string;
  deadline_at: string;
  resolved_at: string | null;
};

function missing(error: unknown) {
  return error instanceof Error && /supabase 404/.test(error.message);
}

function toRow(row: RequestDb): BreakupRow {
  return {
    id: row.id,
    pairId: row.pair_id,
    requesterId: row.requester_id,
    status: row.status,
    attempt: Number(row.attempt) || 1,
    createdAt: row.created_at,
    deadlineAt: row.deadline_at,
    resolvedAt: row.resolved_at,
  };
}

async function loadRequests(pairId: string) {
  try {
    const rows = await sbSelect<RequestDb>(
      "app_breakup_requests",
      `${eqFilter("pair_id", pairId)}&select=*&order=created_at.asc&limit=20`,
    );
    return rows.map(toRow);
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

async function writeRequest(row: BreakupRow) {
  await sbUpsert(
    "app_breakup_requests",
    {
      id: row.id,
      pair_id: row.pairId,
      requester_id: row.requesterId,
      status: row.status,
      attempt: row.attempt,
      created_at: row.createdAt,
      deadline_at: row.deadlineAt,
      resolved_at: row.resolvedAt,
    },
    "id",
  );
}

function viewOf(row: BreakupRow, userId: string): BreakupView {
  return {
    requestId: row.id,
    requesterId: row.requesterId,
    attempt: row.attempt,
    deadlineAt: row.deadlineAt,
    mine: row.requesterId === userId,
  };
}

export async function touchPair(userId: string): Promise<{ pairId: string | null; pending: BreakupView | null }> {
  await purgeDueArchives(userId);
  const me = await membershipOf(userId);
  const pair = me?.pair;
  if (!me?.pairId || !pair?.a_user_id || !pair.b_user_id) return { pairId: null, pending: null };
  if (pair.a_user_id !== userId && pair.b_user_id !== userId) return { pairId: null, pending: null };
  const rows = await loadRequests(me.pairId);
  const settled = settlePending(rows, Date.now());
  if (settled.expired) {
    await writeRequest(settled.expired);
    if (settled.dissolve) {
      await dissolvePair(me.pairId, "auto", null);
      return { pairId: null, pending: null };
    }
    await notifyPair(me.pairId, SYSTEM_ACTOR, "expire", "Срок запроса вышел");
  }
  const pending = pendingRequest(settled.rows);
  return { pairId: me.pairId, pending: pending ? viewOf(pending, userId) : null };
}

export async function pairLife(userId: string) {
  const touched = await touchPair(userId);
  const archive = touched.pairId ? null : await archiveViewFor(userId);
  const notice = touched.pairId ? null : await latestUnpairedNotice(userId);
  return { ...touched, archive, notice };
}

export async function requestBreakup(userId: string) {
  const state = await touchPair(userId);
  if (!state.pairId) throw new Error("Сначала соединитесь парой");
  const rows = await loadRequests(state.pairId);
  const plan = requestPlan(rows, userId, Date.now());
  if (!plan.ok) {
    const until = "until" in plan && plan.until ? formatRuDay(plan.until.slice(0, 10), "long") : "";
    throw new Error(until ? `${plan.message} — ${until}` : plan.message);
  }
  const now = new Date().toISOString();
  const row: BreakupRow = {
    id: crypto.randomUUID(),
    pairId: state.pairId,
    requesterId: userId,
    status: "pending",
    attempt: plan.attempt,
    createdAt: now,
    deadlineAt: plan.deadlineAt,
    resolvedAt: null,
  };
  try {
    await sbInsert("app_breakup_requests", {
      id: row.id,
      pair_id: row.pairId,
      requester_id: row.requesterId,
      status: row.status,
      attempt: row.attempt,
      created_at: row.createdAt,
      deadline_at: row.deadlineAt,
      resolved_at: null,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "ConflictError") {
      throw new Error("Запрос на расторжение уже отправлен");
    }
    throw error;
  }
  await notifyPair(state.pairId, userId, "request", "Просит расторгнуть пару");
  return viewOf(row, userId);
}

async function requirePending(userId: string) {
  const state = await touchPair(userId);
  if (!state.pairId || !state.pending) throw new Error("Нет запроса на расторжение");
  const rows = await loadRequests(state.pairId);
  const pending = rows.find((row) => row.id === state.pending?.requestId && row.status === "pending");
  if (!pending) throw new Error("Нет запроса на расторжение");
  return { pairId: assertSafeId(state.pairId), pending, rows };
}

export async function confirmBreakup(userId: string) {
  const { pairId, pending } = await requirePending(userId);
  if (pending.requesterId === userId) throw new Error("Подтверждает партнёр");
  await writeRequest({ ...pending, status: "confirmed", resolvedAt: new Date().toISOString() });
  await dissolvePair(pairId, "consent", userId);
}

export async function refuseBreakup(userId: string) {
  const { pairId, pending, rows } = await requirePending(userId);
  if (pending.requesterId === userId) throw new Error("Отказаться может партнёр");
  const settled = settleRefusal(rows, pending.id, Date.now());
  if (!settled.refused) throw new Error("Нет запроса на расторжение");
  await writeRequest(settled.refused);
  await notifyPair(pairId, userId, "refuse", "Отказ от расторжения");
  if (settled.dissolve) await dissolvePair(pairId, "auto", null);
}

export async function cancelBreakup(userId: string) {
  const { pairId, pending } = await requirePending(userId);
  if (pending.requesterId !== userId) throw new Error("Отменить может тот, кто отправил запрос");
  await writeRequest({ ...pending, status: "cancelled", resolvedAt: new Date().toISOString() });
  await notifyPair(pairId, userId, "cancel", "Расторжение отменено");
}
