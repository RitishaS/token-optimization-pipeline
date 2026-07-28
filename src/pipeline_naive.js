// BEFORE: the naive/expensive pattern.
// On every user turn, this pipeline builds a prompt that includes:
//   1. The ENTIRE knowledge base (all 50 docs), regardless of relevance
//   2. The ENTIRE raw conversation history (all turns, verbatim)
//   3. Raw, unfiltered tool output JSON (including debug blobs)
// This is exactly how a lot of first-draft agent pipelines end up burning
// ~100K input tokens per query: nobody trims anything, so the prompt grows
// unbounded as the session goes on.

const fs = require("fs");
const { encode } = require("gpt-tokenizer");

function buildNaivePrompt(userQuery) {
  const kb = JSON.parse(fs.readFileSync("data/knowledge_base.json", "utf8"));
  const history = JSON.parse(fs.readFileSync("data/conversation_history.json", "utf8"));

  const systemPrompt = `You are a customer support agent. Use the knowledge base below to answer.\n\n`
    + kb.map(doc => `### ${doc.id}\n${doc.body}`).join("\n");

  const historyText = history
    .map(turn => `[${turn.role}] ${turn.content}`)
    .join("\n\n");

  const fullPrompt = `${systemPrompt}\n\n--- CONVERSATION HISTORY ---\n${historyText}\n\n--- CURRENT QUERY ---\n${userQuery}`;

  return fullPrompt;
}

if (require.main === module) {
  const userQuery = "Hi, my API webhook keeps failing intermittently, can you help me figure out why?";
  const prompt = buildNaivePrompt(userQuery);
  const tokens = encode(prompt).length;
  console.log("=== NAIVE PIPELINE ===");
  console.log("Prompt characters:", prompt.length);
  console.log("Input tokens:", tokens);
  fs.writeFileSync("docs/naive_prompt_sample.txt", prompt.slice(0, 3000) + "\n...[truncated for readability]...");
}

module.exports = { buildNaivePrompt };
