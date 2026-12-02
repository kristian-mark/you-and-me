import assert from "node:assert/strict";
import test from "node:test";
import { capsuleSealed, presentCapsule, validCapsuleDraft } from "./capsule-model.ts";

const author = "user-a";
const recipient = "user-b";
const opensOn = "2026-12-25";

test("the recipient gets no body before the open date and the author always does", () => {
  const before = Date.parse("2026-12-24T23:59:00.000Z");
  const after = Date.parse("2026-12-25T00:00:00.000Z");
  assert.equal(capsuleSealed(recipient, author, opensOn, before), true);
  assert.equal(capsuleSealed(author, author, opensOn, before), false);
  assert.equal(capsuleSealed(recipient, author, opensOn, after), false);
  const hidden = presentCapsule(
    {
      id: "c1",
      authorUserId: author,
      title: "Для тебя",
      body: "секрет",
      opensOn,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    recipient,
    before,
  );
  assert.equal(hidden.sealed, true);
  assert.equal(hidden.body, "");
  assert.equal(hidden.title, "Для тебя");
  const shown = presentCapsule(
    {
      id: "c1",
      authorUserId: author,
      title: "Для тебя",
      body: "секрет",
      opensOn,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    recipient,
    after,
  );
  assert.equal(shown.body, "секрет");
});

test("a capsule draft needs a title, a body, and a real day", () => {
  assert.equal(validCapsuleDraft({ title: "  ", body: "текст", opensAt: opensOn }), null);
  assert.ok(validCapsuleDraft({ title: "Письмо", body: "текст", opensAt: opensOn }));
  assert.equal(validCapsuleDraft({ title: "Письмо", body: "текст", opensAt: "завтра" }), null);
});
