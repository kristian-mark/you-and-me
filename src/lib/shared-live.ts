import { useCouple, type BudgetState, type CheckList, type EventItem, type LoyaltyCard, type Note, type NoteFolder, type Person, type VotePoll } from "@/lib/couple-store";
import { absorbUnpaired } from "@/lib/pair-end";
import { planRemoteSync, type SyncRow } from "@/lib/pair-sync";
import { castPairVote, listPairShared, savePairShared, savePairVote } from "@/lib/shared-server";
import {
  budgetFromWire,
  budgetHasContent,
  budgetToWire,
  cardFromPayload,
  cardToPayload,
  eventFromPayload,
  folderFromPayload,
  listFromPayload,
  listToPayload,
  mergeBudget,
  noteFromPayload,
  noteToPayload,
  personFromPayload,
  voteToLocal,
  type SharedRow,
  type VoteDto,
} from "@/lib/shared-model";

type Row = SyncRow & { updatedAt?: string };

const inflight = new Set<string>();

function idsFor(kind: string, deleted: string[]) {
  const prefix = `${kind}:`;
  return deleted.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
}

function signature(rows: Row[]) {
  return rows
    .map((row) => `${row.id}\0${row.updatedAt ?? ""}`)
    .sort()
    .join("\n");
}

async function pushRow(kind: string, id: string, payload: Record<string, unknown>, deleted = false) {
  const key = `${kind}:${id}:${deleted ? "x" : "s"}`;
  if (inflight.has(key)) return null;
  inflight.add(key);
  try {
    return await savePairShared({ data: { kind, id, payload, deleted } });
  } finally {
    inflight.delete(key);
  }
}

function applyPlan<T extends Row>(local: T[], remote: T[], deletedIds: string[]) {
  const plan = planRemoteSync(local, remote, deletedIds);
  return plan;
}

export async function refreshPairShared() {
  const state = useCouple.getState();
  if (!state.joined || !state.myUserId || state.localOwnerId !== state.myUserId || !state.pairCode) return false;
  const myId = state.myUserId;
  const partnerId = state.partnerUserId;
  let remote: { rows: SharedRow[]; votes: VoteDto[] };
  try {
    const wire = await listPairShared();
    remote = {
      rows: wire.rows.flatMap((row) => {
        if (!["list", "note", "folder", "event", "card", "person", "budget"].includes(row.kind)) return [];
        let payload: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(row.payload) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>;
        } catch {
          payload = {};
        }
        return [
          {
            id: row.id,
            kind: row.kind as SharedRow["kind"],
            authorUserId: row.authorUserId,
            updatedAt: row.updatedAt,
            deleted: row.deleted,
            payload,
          },
        ];
      }),
      votes: wire.votes,
    };
  } catch (error) {
    absorbUnpaired(error);
    return false;
  }
  if (useCouple.getState().pairCode !== state.pairCode || useCouple.getState().myUserId !== myId) return false;
  const current = useCouple.getState();
  const deleted = current.deletedSharedIds;

  const lists = remote.rows
    .filter((row) => row.kind === "list")
    .map((row) => ({ ...listFromPayload(row.id, row.payload, row.updatedAt, myId), deleted: row.deleted }));
  const notes = remote.rows
    .filter((row) => row.kind === "note")
    .map((row) => ({ ...noteFromPayload(row.id, row.payload, row.updatedAt, myId), deleted: row.deleted }));
  const folders = remote.rows
    .filter((row) => row.kind === "folder")
    .map((row) => ({ ...folderFromPayload(row.id, row.payload, row.updatedAt), deleted: row.deleted }));
  const events = remote.rows
    .filter((row) => row.kind === "event")
    .map((row) => ({ ...eventFromPayload(row.id, row.payload, row.updatedAt), deleted: row.deleted }));
  const cards = remote.rows
    .filter((row) => row.kind === "card")
    .map((row) => ({ ...cardFromPayload(row.id, row.payload, row.updatedAt, myId), deleted: row.deleted }));
  const people = remote.rows
    .filter((row) => row.kind === "person")
    .map((row) => ({ ...personFromPayload(row.id, row.payload, row.updatedAt), deleted: row.deleted }));
  const budgetRow = remote.rows.find((row) => row.kind === "budget" && row.id === "budget" && !row.deleted);

  const listPlan = applyPlan(current.lists, lists.filter((row) => !row.deleted) as CheckList[], idsFor("list", deleted));
  const notePlan = applyPlan(current.notes, notes.filter((row) => !row.deleted) as Note[], idsFor("note", deleted));
  const folderPlan = applyPlan(current.noteFolders, folders.filter((row) => !row.deleted) as NoteFolder[], idsFor("folder", deleted));
  const eventPlan = applyPlan(current.events, events.filter((row) => !row.deleted) as EventItem[], idsFor("event", deleted));
  const cardPlan = applyPlan(current.cards, cards.filter((row) => !row.deleted) as LoyaltyCard[], idsFor("card", deleted));
  const peoplePlan = applyPlan(current.people, people.filter((row) => !row.deleted) as Person[], idsFor("person", deleted));

  const voteRemote = remote.votes.filter((vote) => !vote.deleted).map((vote) => voteToLocal(vote, myId));
  const votePlan = applyPlan(current.votes, voteRemote, idsFor("vote", deleted));

  const patch: Partial<ReturnType<typeof useCouple.getState>> = {};
  if (signature(current.lists) !== signature(listPlan.next)) patch.lists = listPlan.next;
  if (signature(current.notes) !== signature(notePlan.next)) patch.notes = notePlan.next;
  if (signature(current.noteFolders) !== signature(folderPlan.next)) patch.noteFolders = folderPlan.next;
  if (signature(current.events) !== signature(eventPlan.next)) patch.events = eventPlan.next;
  if (signature(current.cards) !== signature(cardPlan.next)) patch.cards = cardPlan.next;
  if (signature(current.people) !== signature(peoplePlan.next)) patch.people = peoplePlan.next;
  if (signature(current.votes) !== signature(votePlan.next)) patch.votes = votePlan.next;

  const budgetRemote = budgetRow
    ? budgetFromWire(budgetRow.payload, myId, partnerId)
    : null;
  const mergedBudget = mergeBudget(current.budget, budgetRemote, current.budgetUpdatedAt, budgetRow?.updatedAt ?? null);
  if (JSON.stringify(mergedBudget.next) !== JSON.stringify(current.budget)) {
    patch.budget = mergedBudget.next;
    if (!mergedBudget.upload) patch.budgetUpdatedAt = budgetRow?.updatedAt ?? current.budgetUpdatedAt;
  }

  if (Object.keys(patch).length) useCouple.setState(patch);

  const uploads: Promise<unknown>[] = [];
  const sent = new Set<string>();

  const queue = <T extends { id: string; updatedAt?: string }>(
    kind: string,
    rows: T[],
    remoteRows: { id: string; updatedAt?: string }[],
    payload: (row: T) => Record<string, unknown>,
  ) => {
    for (const row of rows) {
      const known = remoteRows.find((item) => item.id === row.id);
      if (known && known.updatedAt === row.updatedAt) continue;
      const key = `${kind}:${row.id}`;
      if (sent.has(key)) continue;
      sent.add(key);
      const sentAt = row.updatedAt;
      uploads.push(
        pushRow(kind, row.id, payload(row)).then((saved) => {
          if (!saved || saved.deleted) return;
          const state = useCouple.getState();
          const apply = <T extends { id: string; updatedAt?: string }>(list: T[]) =>
            list.map((item) => (item.id === row.id && item.updatedAt === sentAt ? { ...item, updatedAt: saved.updatedAt } : item));
          if (kind === "list") useCouple.setState({ lists: apply(state.lists) });
          if (kind === "note") useCouple.setState({ notes: apply(state.notes) });
          if (kind === "folder") useCouple.setState({ noteFolders: apply(state.noteFolders) });
          if (kind === "event") useCouple.setState({ events: apply(state.events) });
          if (kind === "card") useCouple.setState({ cards: apply(state.cards) });
          if (kind === "person") useCouple.setState({ people: apply(state.people) });
        }),
      );
    }
  };

  queue("list", listPlan.next, lists, (row) => listToPayload(row, myId, partnerId));
  queue("note", notePlan.next, notes, (row) => noteToPayload(row, myId));
  queue("folder", folderPlan.next, folders, (row) => ({ title: row.title, color: row.color }));
  queue("event", eventPlan.next, events, (row) => ({ title: row.title, date: row.date }));
  queue("card", cardPlan.next, cards, (row) => cardToPayload(row, myId));
  queue("person", peoplePlan.next, people, (row) => ({
    name: row.name,
    date: row.date,
    relation: row.relation,
    note: row.note,
    noYear: row.noYear,
  }));

  const removed: string[] = [];
  for (const kind of ["list", "note", "folder", "event", "card", "person"] as const) {
    for (const id of idsFor(kind, deleted)) {
      const saved = await pushRow(kind, id, {}, true);
      if (saved?.deleted) removed.push(`${kind}:${id}`);
    }
  }

  for (const vote of votePlan.next) {
    const known = voteRemote.find((row) => row.id === vote.id);
    if (!known) {
      uploads.push(
        savePairVote({
          data: {
            id: vote.id,
            question: vote.question,
            options: vote.options,
          },
        }).catch((error: unknown) => {
          absorbUnpaired(error);
        }),
      );
    }
    if (vote.myChoice && vote.myChoice !== known?.myChoice) {
      uploads.push(
        castPairVote({ data: { id: vote.id, optionId: vote.myChoice } }).catch((error: unknown) => {
          absorbUnpaired(error);
        }),
      );
    }
  }
  for (const id of idsFor("vote", deleted)) {
    uploads.push(
      savePairVote({ data: { id, deleted: true } })
        .then(() => {
          removed.push(`vote:${id}`);
        })
        .catch(() => undefined),
    );
  }

  if (mergedBudget.upload && (budgetHasContent(mergedBudget.next) || budgetRow)) {
    uploads.push(
      pushRow("budget", "budget", budgetToWire(mergedBudget.next, myId, partnerId)).then((saved) => {
        if (saved) useCouple.setState({ budgetUpdatedAt: saved.updatedAt });
      }),
    );
  }

  await Promise.all(uploads);
  if (removed.length) {
    const gone = new Set(removed);
    useCouple.setState({
      deletedSharedIds: useCouple.getState().deletedSharedIds.filter((key) => !gone.has(key)),
    });
  }
  return true;
}
