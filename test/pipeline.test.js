const test = require("node:test");
const assert = require("node:assert");
const { retrieveTopK, summarizeOlderTurns, compactToolOutput } = require("../src/pipeline_optimized");

test("retrieveTopK returns at most k docs", () => {
  const kb = [
    { id: "A", topic: "webhook failures", body: "webhook failures happen sometimes" },
    { id: "B", topic: "refund policy", body: "refund policy details" },
    { id: "C", topic: "login issues", body: "login issues and password reset" },
  ];
  const result = retrieveTopK(kb, "my webhook keeps failing", 2);
  assert.strictEqual(result.length, 2);
});

test("retrieveTopK prioritizes the most relevant doc", () => {
  const kb = [
    { id: "A", topic: "webhook failures", body: "webhook webhook webhook failures" },
    { id: "B", topic: "refund policy", body: "refund policy details" },
  ];
  const result = retrieveTopK(kb, "webhook failure help", 1);
  assert.strictEqual(result[0].id, "A");
});

test("summarizeOlderTurns handles empty input", () => {
  assert.strictEqual(summarizeOlderTurns([]), "(no prior context)");
});

test("summarizeOlderTurns produces a shorter string than the raw turns it replaces", () => {
  const turns = Array.from({ length: 20 }, (_, i) => ({
    role: "user",
    content: `Hi, I'm having a problem related to shipping delays. Ticket ${i}.`,
  }));
  const rawLength = turns.map(t => t.content).join("\n").length;
  const summary = summarizeOlderTurns(turns);
  assert.ok(summary.length < rawLength);
});

test("compactToolOutput strips debug/internal fields", () => {
  const raw = JSON.stringify({
    account_id: "acct_1",
    plan: "pro",
    open_tickets: 2,
    raw_debug_blob: "x".repeat(500),
    internal_trace_id: "abc-123",
  });
  const compacted = JSON.parse(compactToolOutput(raw));
  assert.strictEqual(compacted.account_id, "acct_1");
  assert.strictEqual(compacted.plan, "pro");
  assert.strictEqual(compacted.raw_debug_blob, undefined);
  assert.strictEqual(compacted.internal_trace_id, undefined);
});
