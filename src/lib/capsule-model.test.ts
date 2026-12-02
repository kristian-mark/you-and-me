import assert from "node:assert/strict";
import test from "node:test";
import {
  authorMidnight,
  canChangeCapsule,
  capsuleSealed,
  legacyOpenInstant,
  presentCapsule,
  validCapsuleDraft,
} from "./capsule-model.ts";

const author = "user-a";
const recipient = "user-b";
const day = "2026-12-02";

test("Chicago local midnight stays sealed at 6pm the evening before", () => {
  const chicago = authorMidnight(day, 6 * 60);
  assert.equal(new Date(chicago).toISOString(), "2026-12-02T06:00:00.000Z");
  const eveningBefore = Date.parse("2026-12-02T00:00:00.000Z");
  assert.equal(capsuleSealed(recipient, author, chicago, eveningBefore), true);
  assert.equal(capsuleSealed(recipient, author, chicago, chicago), false);
  assert.equal(capsuleSealed(author, author, chicago, eveningBefore), false);
});

test("Tokyo local midnight is earlier than UTC midnight and still hides the body before then", () => {
  const tokyo = authorMidnight(day, -9 * 60);
  assert.equal(new Date(tokyo).toISOString(), "2026-12-01T15:00:00.000Z");
  assert.equal(capsuleSealed(recipient, author, tokyo, Date.parse("2026-12-01T14:59:00.000Z")), true);
  assert.equal(capsuleSealed(recipient, author, tokyo, tokyo), false);
});

test("a date-only legacy row does not open at UTC midnight", () => {
  const legacy = legacyOpenInstant(day);
  assert.equal(new Date(legacy).toISOString(), "2026-12-03T00:00:00.000Z");
  const hidden = presentCapsule(
    {
      id: "c1",
      authorUserId: author,
      title: "Для тебя",
      body: "секрет",
      opensOn: day,
      opensAtMs: legacy,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    recipient,
    Date.parse("2026-12-02T00:00:00.000Z"),
  );
  assert.equal(hidden.sealed, true);
  assert.equal(hidden.body, "");
  assert.equal(hidden.opensAt, day);
});

test("only the author can change a capsule", () => {
  assert.equal(canChangeCapsule(author, author), true);
  assert.equal(canChangeCapsule(recipient, author), false);
  assert.equal(canChangeCapsule("", author), false);
});

test("a capsule draft accepts a calendar day or an exact instant", () => {
  assert.equal(validCapsuleDraft({ title: "  ", body: "текст", opensOn: day }), null);
  const dated = validCapsuleDraft({ title: "Письмо", body: "текст", opensOn: day, opensAt: day });
  assert.equal(dated?.opensOn, day);
  assert.equal(dated?.opensAt, "2026-12-03T00:00:00.000Z");
  const instant = validCapsuleDraft({
    title: "Письмо",
    body: "текст",
    opensOn: day,
    opensAt: "2026-12-02T06:00:00.000Z",
  });
  assert.equal(instant?.opensAt, "2026-12-02T06:00:00.000Z");
  assert.equal(validCapsuleDraft({ title: "Письмо", body: "текст", opensAt: "завтра" }), null);
});
