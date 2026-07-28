// AFTER: three concrete, composable optimizations applied to the same
// scenario as pipeline_naive.js. Each one is independently toggleable so the
// quality tradeoff of each can be measured in isolation (see benchmark.js).
//
// OPT #1 — Retrieval instead of full KB stuffing:
//   Score all KB docs against the query with simple TF keyword overlap and
//   only include the top-K most relevant docs. (In production this would be
//   a real embedding-based vector search; the mechanism doesn't matter here,
//   the token-saving principle does: only fetch what's relevant to THIS query.)
//
// OPT #2 — Rolling summary instead of full raw history:
//   Keep the last N turns verbatim (recent context matters most for
//   coherence) and collapse everything older into a short rolling summary
//   instead of forwarding it token-for-token.
//
// OPT #3 — Compact tool output:
//   Strip fields the model doesn't need to answer (raw debug blobs, internal
//   metadata) and keep only the fields relevant to the decision at hand.

const fs = require("fs");
const { encode } = require("gpt-tokenizer");

function scoreDoc(doc, queryTerms) {
  const text = (doc.topic + " " + doc.body).toLowerCase();
  return queryTerms.reduce((score, term) => score + (text.split(term).length - 1), 0);
}

function retrieveTopK(kb, userQuery, k = 3) {
  const queryTerms = userQuery.toLowerCase().split(/\W+/).filter(w => w.length > 3);
  return kb
    .map(doc => ({ doc, score: scoreDoc(doc, queryTerms) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map(x => x.doc);
}

function summarizeOlderTurns(olderTurns) {
  if (olderTurns.length === 0) return "(no prior context)";
  const topicsMentioned = new Set();
  for (const t of olderTurns) {
    const m = t.content && t.content.match(/related to ([a-z ]+)\./i);
    if (m) topicsMentioned.add(m[1].trim());
  }
  return `Earlier in this session (${olderTurns.length} turns, summarized): customer previously raised issues about `
    + `${[...topicsMentioned].join(", ") || "various topics"}. Each was addressed via the standard KB flow; `
    + `no unresolved escalations remain from this portion of the conversation.`;
}

function compactToolOutput(rawJsonString) {
  const parsed = JSON.parse(rawJsonString);
  // Keep only fields an agent actually needs to reason about the ticket.
  const { account_id, plan, open_tickets } = parsed;
  return JSON.stringify({ account_id, plan, open_tickets });
}

function buildOptimizedPrompt(userQuery, { keepLastN = 4, topK = 3 } = {}) {
  const kb = JSON.parse(fs.readFileSync("data/knowledge_base.json", "utf8"));
  const history = JSON.parse(fs.readFileSync("data/conversation_history.json", "utf8"));

  // OPT #1: retrieval instead of full KB
  const relevantDocs = retrieveTopK(kb, userQuery, topK);
  const systemPrompt = `You are a customer support agent. Use the knowledge base below to answer.\n\n`
    + relevantDocs.map(doc => `### ${doc.id}\n${doc.body}`).join("\n");

  // OPT #2: rolling summary + last N turns verbatim
  const recentTurns = history.slice(-keepLastN);
  const olderTurns = history.slice(0, -keepLastN);
  const summary = summarizeOlderTurns(olderTurns);

  // OPT #3: compact tool output within the kept recent turns
  const recentText = recentTurns
    .map(turn => {
      if (turn.role === "tool") {
        return `[tool:${turn.name}] ${compactToolOutput(turn.content)}`;
      }
      return `[${turn.role}] ${turn.content}`;
    })
    .join("\n\n");

  const fullPrompt = `${systemPrompt}\n\n--- SESSION SUMMARY ---\n${summary}\n\n`
    + `--- RECENT TURNS ---\n${recentText}\n\n--- CURRENT QUERY ---\n${userQuery}`;

  return fullPrompt;
}

if (require.main === module) {
  const userQuery = "Hi, my API webhook keeps failing intermittently, can you help me figure out why?";
  const prompt = buildOptimizedPrompt(userQuery);
  const tokens = encode(prompt).length;
  console.log("=== OPTIMIZED PIPELINE ===");
  console.log("Prompt characters:", prompt.length);
  console.log("Input tokens:", tokens);
  fs.writeFileSync("docs/optimized_prompt_sample.txt", prompt);
}

module.exports = { buildOptimizedPrompt, retrieveTopK, summarizeOlderTurns, compactToolOutput };
