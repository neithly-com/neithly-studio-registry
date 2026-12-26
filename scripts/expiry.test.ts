import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { daysLeft, reminder } from "./expiry.ts";

const registry = (validUntil: string) =>
  JSON.stringify({ payload: JSON.stringify({ sequence: 1, validUntil }), signature: "x" });
const now = new Date("2027-01-01T00:00:00Z");

describe("the end of the signed registry", () => {
  it("counts the days left, negative once past", () => {
    assert.equal(daysLeft(registry("2027-01-31T00:00:00Z"), now), 30);
    assert.equal(daysLeft(registry("2026-12-30T00:00:00Z"), now), -2);
  });

  it("reminds from 30 days before the end, not before", () => {
    assert.ok(reminder(registry("2027-01-31T00:00:00Z"), now));
    assert.equal(reminder(registry("2027-02-01T00:00:00Z"), now), undefined);
  });

  it("says when it is already past", () => {
    assert.match(reminder(registry("2026-12-30T00:00:00Z"), now)?.body ?? "", /past its date/);
  });

  it("says nothing of a file that holds no date", () => {
    assert.equal(daysLeft("not json", now), undefined);
    assert.equal(daysLeft(JSON.stringify({ payload: "{}" }), now), undefined);
  });
});
