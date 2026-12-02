import assert from "node:assert/strict";
import test from "node:test";
import { NotPairedError, isNotPairedError, looksPaired } from "./not-paired.ts";

test("a not-paired server error is recognizable after it crosses the server function", () => {
  assert.equal(isNotPairedError(new NotPairedError()), true);
  assert.equal(isNotPairedError(new Error("not_paired")), true);
  assert.equal(isNotPairedError({ message: 'Server error: "not_paired"' }), true);
  assert.equal(isNotPairedError(new Error("Сначала соединитесь парой")), false);
  assert.equal(isNotPairedError(new Error("Чат не ответил")), false);
});

test("a persisted pair still looks paired until the phone clears it", () => {
  assert.equal(looksPaired({ joined: true, pairCode: null, partnerUserId: null }), true);
  assert.equal(
    looksPaired({
      joined: false,
      pairCode: "119e8ad5-a2fe-4b12-b9e1-d4a0cf2e55e5",
      partnerUserId: null,
    }),
    true,
  );
  assert.equal(looksPaired({ joined: false, pairCode: null, partnerUserId: "user-b" }), true);
  assert.equal(looksPaired({ joined: false, pairCode: null, partnerUserId: null }), false);
});
