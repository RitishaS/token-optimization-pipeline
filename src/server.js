// Minimal service that exposes the optimized pipeline over HTTP.
// This is the artifact CI/CD (Part 3) deploys to staging/production.
const express = require("express");
const { buildOptimizedPrompt } = require("./pipeline_optimized");
const { encode } = require("gpt-tokenizer");

const app = express();
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok", version: process.env.APP_VERSION || "dev" });
});

app.post("/query", (req, res) => {
  const userQuery = req.body && req.body.query;
  if (!userQuery || typeof userQuery !== "string") {
    return res.status(400).json({ error: "Missing 'query' string in request body" });
  }
  const prompt = buildOptimizedPrompt(userQuery);
  res.json({ prompt_tokens: encode(prompt).length, prompt_preview: prompt.slice(0, 300) });
});

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log(`Listening on port ${port}`));
}

module.exports = app;
