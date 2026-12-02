import assert from "node:assert/strict";
import test from "node:test";
import { budgetFromWire, budgetToWire, mergeBudget, presentVote } from "./shared-model.ts";
import type { BudgetState } from "./couple-store.ts";

function budget(patch: Partial<BudgetState> = {}): BudgetState {
  return {
    currency: "RUB",
    txs: [],
    categories: [],
    accounts: [],
    monthLimit: null,
    monthLimitFrom: null,
    catLimits: {},
    limitLog: [],
    recurring: [],
    alerts: [],
    ...patch,
  };
}

test("a partner choice stays hidden until both have voted", () => {
  const row = {
    id: "v1",
    authorUserId: "user-a",
    question: "Куда?",
    options: [
      { id: "sea", text: "Море" },
      { id: "city", text: "Город" },
    ],
    choices: { "user-b": "sea" },
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  const waiting = presentVote(row, "user-a", "user-b");
  assert.equal(waiting.partnerChoice, null);
  assert.equal(waiting.partnerVoted, true);
  assert.equal(waiting.myChoice, null);
  const open = presentVote({ ...row, choices: { "user-a": "city", "user-b": "sea" } }, "user-a", "user-b");
  assert.equal(open.myChoice, "city");
  assert.equal(open.partnerChoice, "sea");
});

test("budget payers survive a round trip and a first sync keeps both phones", () => {
  const local = budget({
    txs: [
      {
        id: "t1",
        kind: "expense",
        amount: 10,
        currency: "RUB",
        categoryId: "groceries",
        date: "2026-12-01",
        paidBy: "me",
        note: "",
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    ],
  });
  const wire = budgetToWire(local, "user-a", "user-b");
  const back = budgetFromWire(wire, "user-b", "user-a");
  assert.equal(back.txs[0]?.paidBy, "partner");
  const remote = budget({
    txs: [
      {
        id: "t2",
        kind: "income",
        amount: 5,
        currency: "RUB",
        categoryId: "salary",
        date: "2026-12-02",
        paidBy: "me",
        note: "",
        createdAt: "2026-12-02T00:00:00.000Z",
      },
    ],
  });
  const merged = mergeBudget(local, remote, null, "2026-12-02T00:00:00.000Z");
  assert.equal(merged.upload, true);
  assert.deepEqual(merged.next.txs.map((tx) => tx.id).sort(), ["t1", "t2"]);
  const newer = mergeBudget(local, remote, "2026-12-03T00:00:00.000Z", "2026-12-02T00:00:00.000Z");
  assert.equal(newer.upload, true);
  assert.deepEqual(newer.next.txs.map((tx) => tx.id), ["t1"]);
});
