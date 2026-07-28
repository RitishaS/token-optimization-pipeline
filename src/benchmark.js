// Isolates each optimization so we can attribute token savings (and discuss
// quality tradeoffs) to each change individually, not just the combined effect.

const fs = require("fs");
const { encode } = require("gpt-tokenizer");
const { retrieveTopK, summarizeOlderTurns, compactToolOutput } = require("./pipeline_optimized");

const kb = JSON.parse(fs.readFileSync("data/knowledge_base.json", "utf8"));
const history = JSON.parse(fs.readFileSync("data/conversation_history.json", "utf8"));
const userQuery = "Hi, my API webhook keeps failing intermittently, can you help me figure out why?";

function countTokens(str) {
  return encode(str).length;
}

function fullKbText(docs) {
  return `You are a customer support agent. Use the knowledge base below to answer.\n\n`
    + docs.map(doc => `### ${doc.id}\n${doc.body}`).join("\n");
}

function rawHistoryText(turns) {
  return turns.map(t => `[${t.role}] ${t.content}`).join("\n\n");
}

function compactedHistoryText(turns) {
  return turns.map(t => t.role === "tool" ? `[tool:${t.name}] ${compactToolOutput(t.content)}` : `[${t.role}] ${t.content}`).join("\n\n");
}

// Baseline: everything raw
const baseline = countTokens(fullKbText(kb) + "\n" + rawHistoryText(history));

// OPT 1 only: retrieval (top-3 docs), history still raw + full
const opt1 = countTokens(fullKbText(retrieveTopK(kb, userQuery, 3)) + "\n" + rawHistoryText(history));

// OPT 2 only: full KB, but history summarized (last 4 turns + summary of the rest)
const recent = history.slice(-4);
const older = history.slice(0, -4);
const opt2 = countTokens(fullKbText(kb) + "\n" + summarizeOlderTurns(older) + "\n" + rawHistoryText(recent));

// OPT 3 only: full KB, full history turn count, but tool payloads compacted
const opt3 = countTokens(fullKbText(kb) + "\n" + compactedHistoryText(history));

// All combined (= pipeline_optimized.js output)
const all = countTokens(fullKbText(retrieveTopK(kb, userQuery, 3)) + "\n" + summarizeOlderTurns(older) + "\n" + compactedHistoryText(recent));

console.log("Scenario query:", userQuery);
console.log("");
console.log("Baseline (naive, everything raw):        ", baseline, "tokens");
console.log("+ OPT1 retrieval only (top-3 KB docs):    ", opt1, "tokens  (", pct(baseline, opt1), ")");
console.log("+ OPT2 history summarization only:        ", opt2, "tokens  (", pct(baseline, opt2), ")");
console.log("+ OPT3 tool output compaction only:        ", opt3, "tokens  (", pct(baseline, opt3), ")");
console.log("All 3 combined:                            ", all, "tokens  (", pct(baseline, all), ")");

function pct(base, val) {
  const reduction = ((1 - val / base) * 100).toFixed(1);
  return `-${reduction}%`;
}
