import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  ARCHIVE_MS,
  BREAKUP_ATTEMPTS,
  BREAKUP_WINDOW_MS,
  COOLDOWN_PREFIX,
  attemptLabel,
  breakupErrorText,
  countdownLabel,
  cooldownUntil,
  formatCooldown,
  retireBreakupRows,
  failedAttempts,
  purgeDeadline,
  requestPlan,
  restoreBlock,
  settlePending,
  settleRefusal,
  type BreakupRow,
} from "./breakup-model.ts";

const HOUR = 60 * 60 * 1000;

function row(patch: Partial<BreakupRow> & Pick<BreakupRow, "id" | "status">): BreakupRow {
  return {
    pairId: "pair-1",
    requesterId: "user-a",
    attempt: 1,
    createdAt: "2026-12-01T00:00:00.000Z",
    deadlineAt: "2026-12-02T00:00:00.000Z",
    resolvedAt: null,
    ...patch,
  };
}

test("a request waits out the 24h cooldown after a failure", () => {
  const failed = row({
    id: "r1",
    status: "refused",
    resolvedAt: "2026-12-01T12:00:00.000Z",
  });
  const now = Date.parse("2026-12-02T11:00:00.000Z");
  const blocked = requestPlan([failed], "user-a", now);
  assert.equal(blocked.ok, false);
  const open = requestPlan([failed], "user-a", Date.parse("2026-12-02T12:00:01.000Z"));
  assert.equal(open.ok, true);
  if (open.ok) assert.equal(open.attempt, 2);
  assert.equal(requestPlan([failed], "user-b", now).ok, true);
});

test("silence past the deadline is a failed attempt and the third dissolves", () => {
  const pending = row({ id: "r3", status: "pending", attempt: 3, deadlineAt: "2026-12-03T00:00:00.000Z" });
  const earlier = [
    row({ id: "r1", status: "expired", attempt: 1, resolvedAt: "2026-12-01T00:00:00.000Z" }),
    row({ id: "r2", status: "refused", attempt: 2, resolvedAt: "2026-12-02T00:00:00.000Z" }),
  ];
  const quiet = settlePending([pending], Date.parse("2026-12-02T00:00:00.000Z"));
  assert.equal(quiet.expired, null);
  const due = settlePending([...earlier, pending], Date.parse("2026-12-03T00:00:01.000Z"));
  assert.equal(due.expired?.status, "expired");
  assert.equal(due.dissolve, true);
  assert.equal(failedAttempts(due.rows, "user-a").length, 3);
});

test("a refusal on the third attempt dissolves and a cancel does not count", () => {
  const rows = [
    row({ id: "r1", status: "expired", attempt: 1, resolvedAt: "2026-12-01T00:00:00.000Z" }),
    row({ id: "r2", status: "cancelled", attempt: 2, resolvedAt: "2026-12-02T00:00:00.000Z" }),
    row({ id: "r3", status: "pending", attempt: 2 }),
  ];
  assert.equal(failedAttempts(rows, "user-a").length, 1);
  const refused = settleRefusal(rows, "r3", Date.parse("2026-12-02T06:00:00.000Z"));
  assert.equal(refused.dissolve, false);
  assert.equal(refused.refused?.status, "refused");
  const third = settleRefusal(
    [
      row({ id: "a", status: "expired", attempt: 1, resolvedAt: "2026-12-01T00:00:00.000Z" }),
      row({ id: "b", status: "refused", attempt: 2, resolvedAt: "2026-12-02T00:00:00.000Z" }),
      row({ id: "c", status: "pending", attempt: 3 }),
    ],
    "c",
    Date.parse("2026-12-03T00:00:00.000Z"),
  );
  assert.equal(third.dissolve, true);
});

test("labels and the recovery window", () => {
  assert.equal(attemptLabel(2), "Попытка 2 из 3");
  assert.equal(BREAKUP_ATTEMPTS, 3);
  const now = Date.parse("2026-12-01T00:00:00.000Z");
  assert.equal(countdownLabel(new Date(now + 5 * HOUR + 30 * 60 * 1000).toISOString(), now), "5 ч 30 мин");
  assert.equal(countdownLabel(new Date(now + 20 * 1000).toISOString(), now), "меньше минуты");
  assert.equal(countdownLabel(new Date(now - 1000).toISOString(), now), "срок вышел");
  assert.equal(
    countdownLabel(new Date(now + BREAKUP_WINDOW_MS + 3 * 60 * 1000).toISOString(), now),
    "24 ч",
  );
  assert.equal(Date.parse(purgeDeadline(now)) - now, ARCHIVE_MS);
  assert.equal(restoreBlock(false, true)?.includes("новой паре"), true);
  assert.equal(restoreBlock(false, false), null);
  assert.ok(cooldownUntil([], "user-a") === null);
  assert.equal(BREAKUP_WINDOW_MS, 24 * HOUR);
});

test("a restored attempt history does not keep the requester stuck", () => {
  const archived = retireBreakupRows(
    [
      row({ id: "r1", status: "expired", attempt: 1, resolvedAt: "2026-12-01T00:00:00.000Z" }),
      row({ id: "r2", status: "refused", attempt: 2, resolvedAt: "2026-12-02T00:00:00.000Z" }),
      row({ id: "r3", status: "expired", attempt: 3, resolvedAt: "2026-12-03T00:00:00.000Z" }),
    ],
    "2026-12-04T00:00:00.000Z",
  );
  assert.equal(archived.every((item) => item.status === "archived"), true);
  assert.equal(failedAttempts(archived, "user-a").length, 0);
  assert.equal(requestPlan(archived, "user-a", Date.parse("2026-12-04T00:00:00.000Z")).ok, true);
});

test("cooldown text keeps the clock time instead of a UTC date", () => {
  const iso = "2026-12-03T03:30:00.000Z";
  const formatted = new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
  assert.equal(formatCooldown(iso), `Следующую попытку можно начать ${formatted}.`);
  assert.equal(breakupErrorText(`${COOLDOWN_PREFIX}${iso}`), formatCooldown(iso));
  assert.equal(breakupErrorText("Запрос на расторжение уже отправлен"), "Запрос на расторжение уже отправлен");
});

test("breakup migrations lock the new tables and stay additive", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const files = [
    ["migrations/0011_capsules.sql", "supabase/migrations/20261202120000_capsules.sql", "app_capsules"],
    ["migrations/0012_shared.sql", "supabase/migrations/20261202120100_shared.sql", "app_shared_rows"],
    ["migrations/0013_breakup.sql", "supabase/migrations/20261202120200_breakup.sql", "app_breakup_requests"],
    ["migrations/0014_archives.sql", "supabase/migrations/20261202120300_archives.sql", "app_pair_archives"],
    ["migrations/0015_capsule_instant.sql", "supabase/migrations/20261202120400_capsule_instant.sql", "opens_at"],
  ] as const;
  for (const [left, right, table] of files) {
    const a = readFileSync(join(root, left), "utf8");
    const b = readFileSync(join(root, right), "utf8");
    const code = a
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    assert.equal(a, b);
    if (table.startsWith("app_")) {
      assert.match(a, new RegExp(`create table if not exists public.${table}`));
      assert.match(a, /enable row level security/);
      assert.match(a, /force row level security/);
      assert.match(a, /revoke all privileges/);
    } else {
      assert.match(a, new RegExp(table));
      assert.match(a, /'archived'/);
    }
    assert.doesNotMatch(code, /drop table/i);
    assert.doesNotMatch(code, /create policy/i);
  }
  const breakup = readFileSync(join(root, "migrations/0013_breakup.sql"), "utf8");
  assert.match(breakup, /'pair'/);
  assert.match(breakup, /status = 'pending'/);
});
