/** Map shared rows between the phone (me / partner) and the server (user ids). */

import type { BudgetState, CheckList, EventItem, LoyaltyCard, Note, NoteFolder, Person, VotePoll } from "@/lib/couple-store";

export const SHARED_KINDS = ["list", "note", "folder", "event", "card", "person", "budget"] as const;
export type SharedKind = (typeof SHARED_KINDS)[number];

export type SharedRow = {
  id: string;
  kind: SharedKind;
  authorUserId: string;
  updatedAt: string;
  deleted?: boolean;
  payload: Record<string, unknown>;
};

export type VoteDto = {
  id: string;
  authorUserId: string;
  question: string;
  options: { id: string; text: string }[];
  myChoice: string | null;
  partnerChoice: string | null;
  partnerVoted: boolean;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
};

const emptyBudget = (): BudgetState => ({
  currency: "USD",
  txs: [],
  categories: [],
  accounts: [],
  monthLimit: null,
  monthLimitFrom: null,
  catLimits: {},
  limitLog: [],
  recurring: [],
  alerts: [],
});

function side(userId: string | null | undefined, myId: string): "me" | "partner" {
  return userId && userId === myId ? "me" : "partner";
}

function asText(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function listToPayload(list: CheckList, myId: string, partnerId: string | null) {
  return {
    title: list.title,
    details: list.details,
    anyoneCanDone: list.anyoneCanDone,
    createdAt: list.createdAt,
    items: list.items.map((item) => ({
      id: item.id,
      text: item.text,
      done: item.done,
      date: item.date ?? null,
      addedByUserId: item.addedBy === "me" ? myId : partnerId,
    })),
  };
}

export function listFromPayload(id: string, payload: Record<string, unknown>, updatedAt: string, myId: string): CheckList {
  const items = Array.isArray(payload.items) ? payload.items : [];
  return {
    id,
    title: asText(payload.title),
    details: asText(payload.details),
    anyoneCanDone: Boolean(payload.anyoneCanDone),
    createdAt: asText(payload.createdAt) || updatedAt,
    updatedAt,
    items: items
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => {
        const addedBy = side(asText(item.addedByUserId), myId);
        return {
          id: asText(item.id),
          text: asText(item.text),
          done: Boolean(item.done),
          date: asText(item.date) || undefined,
          addedBy,
        };
      })
      .filter((item) => item.id && item.text),
  };
}

export function noteToPayload(note: Note, myId: string) {
  return {
    title: note.title,
    body: note.body,
    folderId: note.folderId ?? null,
    tags: note.tags,
    createdAt: note.createdAt,
    authorUserId: note.author === "me" ? myId : null,
  };
}

export function noteFromPayload(id: string, payload: Record<string, unknown>, updatedAt: string, myId: string): Note {
  const tags = Array.isArray(payload.tags) ? payload.tags.filter((tag): tag is string => typeof tag === "string") : [];
  return {
    id,
    title: asText(payload.title),
    body: asText(payload.body),
    folderId: asText(payload.folderId) || undefined,
    tags,
    createdAt: asText(payload.createdAt) || updatedAt,
    author: side(asText(payload.authorUserId), myId) === "me" ? "me" : "partner",
    updatedAt,
  };
}

export function folderFromPayload(id: string, payload: Record<string, unknown>, updatedAt: string): NoteFolder {
  return { id, title: asText(payload.title), color: asText(payload.color) || "#8b8b92", updatedAt };
}

export function eventFromPayload(id: string, payload: Record<string, unknown>, updatedAt: string): EventItem {
  return { id, title: asText(payload.title), date: asText(payload.date), updatedAt };
}

export function cardToPayload(card: LoyaltyCard, myId: string) {
  return {
    title: card.title,
    number: card.number,
    kind: card.kind,
    color: card.color,
    ownerUserId: card.owner === "partner" ? null : card.owner === "me" ? myId : null,
  };
}

export function cardFromPayload(id: string, payload: Record<string, unknown>, updatedAt: string, myId: string): LoyaltyCard {
  const kind = payload.kind === "code128" || payload.kind === "qr" || payload.kind === "ean13" ? payload.kind : "ean13";
  const ownerId = asText(payload.ownerUserId);
  return {
    id,
    title: asText(payload.title),
    number: asText(payload.number),
    kind,
    color: asText(payload.color) || "#3f8f46",
    owner: ownerId ? (ownerId === myId ? "me" : "partner") : undefined,
    updatedAt,
  };
}

export function personFromPayload(id: string, payload: Record<string, unknown>, updatedAt: string): Person {
  return {
    id,
    name: asText(payload.name),
    date: asText(payload.date),
    relation: asText(payload.relation),
    note: asText(payload.note),
    noYear: Boolean(payload.noYear),
    updatedAt,
  };
}

function userSide(stored: string | null | undefined, myId: string, partnerId: string | null, fallback: "me" | "partner") {
  if (stored && stored === myId) return "me" as const;
  if (stored && partnerId && stored === partnerId) return "partner" as const;
  return fallback;
}

export function budgetToWire(budget: BudgetState, myId: string, partnerId: string | null): Record<string, unknown> {
  const mapPaid = (paidBy: "me" | "partner") => (paidBy === "me" ? myId : partnerId);
  return {
    ...budget,
    txs: budget.txs.map((tx) => ({ ...tx, paidByUserId: mapPaid(tx.paidBy) })),
    recurring: (budget.recurring ?? []).map((row) => ({ ...row, paidByUserId: mapPaid(row.paidBy) })),
  };
}

export function budgetFromWire(raw: Record<string, unknown>, myId: string, partnerId: string | null): BudgetState {
  const base = emptyBudget();
  const txs = Array.isArray(raw.txs) ? raw.txs : [];
  const recurring = Array.isArray(raw.recurring) ? raw.recurring : [];
  return {
    ...base,
    currency: asText(raw.currency) || base.currency,
    txs: txs
      .filter((tx): tx is Record<string, unknown> => Boolean(tx) && typeof tx === "object")
      .map((tx) => {
        const kind: BudgetState["txs"][number]["kind"] = tx.kind === "income" ? "income" : "expense";
        return {
          id: asText(tx.id),
          kind,
          amount: Number(tx.amount) || 0,
          currency: asText(tx.currency) || "USD",
          categoryId: asText(tx.categoryId),
          date: asText(tx.date),
          paidBy: userSide(asText(tx.paidByUserId) || null, myId, partnerId, tx.paidBy === "partner" ? "partner" : "me"),
          note: asText(tx.note),
          createdAt: asText(tx.createdAt),
        };
      })
      .filter((tx) => tx.id),
    categories: Array.isArray(raw.categories) ? (raw.categories as BudgetState["categories"]) : [],
    accounts: Array.isArray(raw.accounts) ? (raw.accounts as BudgetState["accounts"]) : [],
    catLimits: raw.catLimits && typeof raw.catLimits === "object" ? (raw.catLimits as Record<string, number>) : {},
    limitLog: Array.isArray(raw.limitLog) ? (raw.limitLog as BudgetState["limitLog"]) : [],
    recurring: recurring
      .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
      .map((row) => {
        const freq: BudgetState["recurring"][number]["freq"] =
          row.freq === "week" || row.freq === "biweek" || row.freq === "year" ? row.freq : "month";
        return {
          id: asText(row.id),
          kind: row.kind === "income" ? "income" as const : "expense" as const,
          title: asText(row.title),
          amount: Number(row.amount) || 0,
          currency: asText(row.currency) || "USD",
          categoryId: asText(row.categoryId),
          accountId: asText(row.accountId),
          paidBy: userSide(asText(row.paidByUserId) || null, myId, partnerId, row.paidBy === "partner" ? "partner" : "me"),
          freq,
          day: Number(row.day) || 1,
          mode: row.mode === "confirm" ? "confirm" as const : "auto" as const,
          remindAt: asText(row.remindAt),
          lastPosted: asText(row.lastPosted),
        };
      })
      .filter((row) => row.id),
    alerts: Array.isArray(raw.alerts) ? (raw.alerts as BudgetState["alerts"]) : [],
    monthLimit: typeof raw.monthLimit === "number" ? raw.monthLimit : null,
    monthLimitFrom: asText(raw.monthLimitFrom) || null,
  };
}

function byId<T extends { id: string }>(rows: T[]) {
  return new Map(rows.map((row) => [row.id, row]));
}

/** One-time union so two phones that never synced do not erase each other. */
export function mergeBudget(local: BudgetState, remote: BudgetState | null, localAt: string | null, remoteAt: string | null) {
  if (!remote) return { next: local, upload: budgetHasContent(local) };
  const localNewer = Boolean(localAt && remoteAt && Date.parse(localAt) > Date.parse(remoteAt));
  if (localNewer) return { next: local, upload: true };
  if (localAt && remoteAt && Date.parse(remoteAt) > Date.parse(localAt)) return { next: remote, upload: false };
  const txs = [...byId(remote.txs).values()];
  const seenTx = new Set(txs.map((tx) => tx.id));
  let added = false;
  for (const tx of local.txs) {
    if (seenTx.has(tx.id)) continue;
    txs.push(tx);
    added = true;
  }
  const categories = [...byId(remote.categories).values()];
  const seenCat = new Set(categories.map((row) => row.id));
  for (const row of local.categories) {
    if (seenCat.has(row.id)) continue;
    categories.push(row);
    added = true;
  }
  const next: BudgetState = {
    ...remote,
    currency: remote.currency || local.currency,
    txs,
    categories,
    monthLimit: remote.monthLimit ?? local.monthLimit,
    monthLimitFrom: remote.monthLimitFrom ?? local.monthLimitFrom,
  };
  return { next, upload: added };
}

export function budgetHasContent(budget: BudgetState) {
  return Boolean(
    budget.txs.length ||
      budget.categories.length ||
      budget.accounts.length ||
      budget.recurring.length ||
      budget.monthLimit ||
      Object.keys(budget.catLimits ?? {}).length,
  );
}

export function presentVote(
  row: {
    id: string;
    authorUserId: string;
    question: string;
    options: { id: string; text: string }[];
    choices: Record<string, string>;
    createdAt: string;
    updatedAt: string;
    deleted?: boolean;
  },
  myId: string,
  partnerId: string | null,
): VoteDto {
  const mine = row.choices[myId] ?? null;
  const theirs = partnerId ? row.choices[partnerId] ?? null : null;
  const partnerVoted = Boolean(theirs);
  const reveal = Boolean(mine && theirs);
  return {
    id: row.id,
    authorUserId: row.authorUserId,
    question: row.question,
    options: row.options,
    myChoice: mine,
    partnerChoice: reveal ? theirs : null,
    partnerVoted,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deleted: row.deleted,
  };
}

export function voteToLocal(dto: VoteDto, myId: string): VotePoll {
  return {
    id: dto.id,
    question: dto.question,
    options: dto.options,
    createdAt: dto.createdAt,
    createdBy: dto.authorUserId === myId ? "me" : "partner",
    myChoice: dto.myChoice ?? undefined,
    partnerChoice: dto.partnerChoice ?? undefined,
    partnerVoted: dto.partnerVoted,
    updatedAt: dto.updatedAt,
    deleted: dto.deleted,
  };
}
