# Agent Cost Pipeline — Assignment Submission

This repo covers all three parts of the assignment: token/cost optimization,
debugging a flaky multi-step agent pipeline, and CI/CD + deployment
discipline. Everything here runs — the token counts in Part 1 are measured
with a real tokenizer (`gpt-tokenizer`), not estimated.

```
src/pipeline_naive.js       Part 1 — "before": naive, expensive pipeline
src/pipeline_optimized.js   Part 1 — "after": optimized pipeline
src/benchmark.js            Part 1 — isolates each optimization's individual savings
src/server.js                Part 3 — the service CI/CD deploys
data/generate_kb.js          generates the synthetic knowledge base + chat history
docs/debugging-playbook.md   Part 2 — full debugging walkthrough
.github/workflows/ci-cd.yml  Part 3 — GitHub Actions pipeline
test/                        unit + HTTP tests run by CI
```

## Setup

```bash
npm install
npm run demo:naive        # Part 1 "before" token count
npm run demo:optimized    # Part 1 "after" token count
npm run benchmark         # Part 1 per-optimization breakdown
npm run lint
npm test
```

---

## Part 1 — Token/cost optimization

**Scenario modeled:** a support agent that, on every turn, stuffs its full
knowledge base (50 KB articles), the full raw conversation history, and raw
tool-call JSON into the prompt — the exact pattern that produces a ~100K
input-token bill per query as a session grows. `data/generate_kb.js`
generates this synthetic-but-realistic dataset so the numbers below are
measured, not hand-waved.

### Optimizations implemented

**1. Retrieval instead of full-context stuffing** (`retrieveTopK` in
`pipeline_optimized.js`). Instead of forwarding all 50 KB docs regardless of
relevance, score them against the query and keep only the top-3. In
production this would be embedding-based vector search; the mechanism is
swappable, the token-saving principle is what matters — only fetch what's
relevant to *this* query.

**2. Rolling summary instead of full raw history** (`summarizeOlderTurns`).
Keep the last 4 turns verbatim (recency matters most for coherence) and
collapse everything older into a short generated summary instead of
forwarding it token-for-token every single turn.

**3. Compact tool output** (`compactToolOutput`). Strip fields the model
never needed in the first place (debug blobs, internal trace IDs) and keep
only the 2-3 fields relevant to the decision at hand.

### Before / after (measured with `gpt-tokenizer`, same sample query)

Sample query: *"Hi, my API webhook keeps failing intermittently, can you
help me figure out why?"*

| Pipeline | Input tokens | Reduction |
|---|---|---|
| Naive (before) | **103,871** | — |
| + retrieval only | 12,800 | -87.7% |
| + history summarization only | 97,225 | -6.4% |
| + tool output compaction only | 100,403 | -3.3% |
| **All three combined (after)** | **6,042** | **-94.2%** |

Run `npm run benchmark` to reproduce these numbers directly.

### Quality tradeoffs

- **Retrieval (biggest lever, biggest risk):** if the retrieval scoring
  misses the actually-relevant doc (query phrased very differently from the
  KB text, or the answer spans two unrelated docs), the agent will
  confidently answer from the wrong or incomplete context. This is the one
  that needs real evaluation (precision/recall on a labeled query set) before
  trusting it in production — the toy keyword-overlap scorer here is a stand-in
  for a real embedding-based retriever, which handles paraphrasing far better.
- **History summarization:** small risk of losing a specific detail the
  customer mentioned several turns ago that turns out to matter later (e.g.
  an exact error code) if it wasn't preserved by the summary. Mitigation: keep
  named entities / IDs / error codes explicitly listed in the summary rather
  than only a prose gist.
- **Tool output compaction:** lowest risk of the three — it's deterministic
  field-dropping, not a lossy judgment call, as long as the dropped fields
  are genuinely never used downstream. The only real risk is compacting a
  field that a *future* prompt version needs, which is why it's implemented
  as an explicit allowlist rather than a blanket truncation.
- **A fourth optimization not shown in the token count** (because it doesn't
  reduce prompt size, it reduces *billed* cost): Anthropic's prompt caching
  for the static parts of the prompt (system instructions, tool schemas)
  that repeat identically across turns — near-zero quality tradeoff since
  nothing about the content changes, only how it's billed.

---

## Part 2 — Debugging

Full walkthrough in [`docs/debugging-playbook.md`](docs/debugging-playbook.md).
Summary of the approach: don't debug "the pipeline" as one thing — bucket
the three symptoms (timeout / malformed output / silent wrong data)
separately since they usually share one root cause but need different
detection methods; add structured per-step logging with a threaded
`request_id` first if it doesn't exist; replay a single failing step in
isolation with its exact captured input rather than re-running the whole
chain; rerun identical input 5-10x to check for non-determinism/race
conditions before assuming it's a logic bug.

---

## Part 3 — CI/CD and deployment

Workflow: [`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml)

- **On every push (any branch) and PR to `main`:** install deps, `npm run
  lint`, `npm test`.
- **On merge to `main`:** a second job (gated on the first job passing, and
  on `github.ref == refs/heads/main` with a direct push event — not PRs)
  deploys to a `staging` GitHub Environment. The deploy step is written
  generically (webhook-style, commented example included) since this repo
  has no live infra of its own — swap in the real deploy command for
  wherever `src/server.js` actually gets hosted (Render/Railway/Fly/ECS/etc).
  A post-deploy health check step hits `/health` before considering the
  deploy successful.

### Secrets / API keys

- Stored as **GitHub Environment secrets** scoped to the `staging`
  environment (`Settings → Environments → staging → Secrets`), not repo-level
  secrets — this means a PR from a fork can't read them, and production
  secrets (if a `production` environment existed) stay isolated from staging
  ones.
- Referenced in the workflow only via `${{ secrets.NAME }}` and injected as
  `env:` vars for the single step that needs them — never echoed to logs,
  never written to a file that gets uploaded as an artifact.
- No secrets in `.env` files committed to the repo (`.gitignore` excludes
  `.env`); local development uses a `.env` that's never pushed.
- For cloud deploy targets, prefer **OIDC federation** (GitHub Actions ↔
  AWS/GCP short-lived tokens) over long-lived static cloud credentials
  stored as secrets, where the host supports it.
- Rotate any secret immediately if a workflow run or log ever shows signs of
  accidental exposure — treat that as "assume compromised," not "probably
  fine."

### Rollback plan — first 5 minutes if a deploy breaks production

1. **Don't debug live.** First move is to stop the bleeding, not find root
   cause. Re-run the previous successful deploy job (or re-deploy the last
   known-good tagged commit/artifact) — this is why the workflow tags every
   deploy with its commit SHA, so "roll back" is "redeploy SHA X," not "figure
   out what to revert."
2. **If the deploy target supports instant traffic shifting** (blue/green,
   canary, or a platform with one-click "redeploy previous"), use that
   before touching Git — it's faster than a new CI run.
3. **If not**, `git revert` the merge commit (not a force-push/reset — keep
   history intact) and push to `main`, letting the same CI/CD pipeline
   redeploy the reverted state automatically. This is also why `main` should
   always be deployable — reverting is only a safe rollback if the commit
   before the bad merge was itself green.
4. **Communicate immediately**: post in the team channel that a rollback is
   in progress and why, before it's fully done — so nobody else pushes on
   top of a broken `main` in the meantime.
5. **After service is restored**, only then investigate root cause from
   logs/traces on the broken deploy — with production stable, there's no
   pressure clouding the actual debugging (see Part 2's approach).

---

## Video interview

Per the submission requirements, a video walkthrough covering the reasoning
in each part above still needs to be recorded and submitted alongside this
repo before the July 31, 2026 deadline.
