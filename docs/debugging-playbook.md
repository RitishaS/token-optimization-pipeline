# Part 2 — Debugging an intermittently failing multi-step agent pipeline

Symptoms given: sometimes it **times out**, sometimes it returns **malformed
output**, sometimes it **silently succeeds with wrong data**. Three different
symptoms usually means three different root causes wearing the same
"pipeline is broken" costume, so the first goal is to stop treating this as
one bug.

## Step 1 — Make the failure observable before touching any code

You can't debug what you can't see. First thing I add/check:

- **Structured, per-step logging** — every step in the agent workflow logs a
  single JSON line: `step name, input hash/size, output hash/size, latency_ms,
  model, token usage, retry count, timestamp, request_id`. If this doesn't
  already exist, adding it is step zero — guessing without it just burns time.
- **A `request_id` that's threaded through every step and every log line**,
  so one failing run can be reconstructed end-to-end instead of grepping
  loose fragments.
- **Separate log levels for "the step errored" vs "the step returned but the
  output looks wrong"** — these are different failure classes and get
  conflated constantly.

## Step 2 — Bucket the failures instead of debugging "the pipeline"

I'd pull the last few days of logs/traces and split failures into the three
buckets from the brief, then look at each independently:

### Bucket A — Timeouts
- Check **which step** times out (not "the pipeline" — one specific call).
- Is it the same step every time, or does it move around? Same step →
  points to that step's dependency (slow tool call, rate-limited API,
  unbounded retry loop). Moves around → points to a shared resource
  (connection pool exhaustion, a shared rate limiter, memory pressure).
- Check **input size at the moment of timeout** — this is the first thing
  I'd correlate, because oversized context (ironically, the same class of
  problem as Part 1) silently pushes latency past a timeout threshold that
  was tuned for the "normal" case.
- Check for **retry storms**: a step retrying on transient failure without
  backoff can look like "sometimes it times out" when it's actually "it's
  quietly retrying 5 times and blowing the outer timeout budget."

### Bucket B — Malformed output
- This is almost always a **schema/parsing boundary problem**, not a
  reasoning problem. I'd check:
  - Is the agent's output being parsed with something strict (`JSON.parse`)
    against a prompt that doesn't strictly guarantee JSON? Any prose
    before/after the JSON block breaks naive parsing.
  - Is there a **max_tokens cutoff** truncating output mid-structure? This
    produces exactly "malformed output" intermittently — it only shows up
    when the model's answer happens to run long.
  - Log the **raw, unparsed model output** for failing cases specifically —
    if only the parsed/post-processed result is logged, the actual defect
    (truncation, extra text, wrong delimiter) is invisible.
- Fix pattern: use structured output / tool-call-based responses instead of
  "ask the model to emit JSON in prose," add a validation step with one
  targeted retry ("your last output didn't match schema X, here's the
  error, please resend"), rather than accepting-and-hoping.

### Bucket C — Silent success with wrong data (the dangerous one)
- No error, no crash — this means whatever validation exists is passing
  when it shouldn't. Check first:
  - Is there **any output validation at all**, or does "no exception thrown"
    count as success? If the latter, that's the actual bug, not any single
    run.
  - **Stale/cached context bug**: in multi-step agents, a very common cause
    is step N using a cached or previous-turn value instead of the current
    one — e.g. a tool result from turn 3 still sitting in a shared state
    object read by turn 5. I'd specifically diff "what the step used" vs
    "what was actually current" for a few failing runs.
  - **Off-by-one / wrong-branch routing**: if the pipeline has conditional
    branching (agent decides which tool/path to take), log the *decision*
    and *why* (which condition matched), not just the final output — the
    data can be "wrong" because the agent quietly picked the wrong branch
    on ambiguous input, and that's invisible unless the branch decision
    itself is logged.
- This bucket gets a **regression test written for it immediately** once
  found — silent wrong-data bugs are the ones that recur, because nothing
  was actually broken from the system's point of view.

## Step 3 — Isolate with a repro, not the live pipeline

Once a bucket points to a suspect step:
- Pull the **exact input** from a failing `request_id` and replay just that
  one step in isolation (not the full pipeline) — this immediately tells you
  if the defect is in that step's logic/prompt or in something upstream
  (bad input being passed to a step that's otherwise fine).
- Binary-search multi-step pipelines: run steps 1-2 and stop, inspect state;
  run 1-3, inspect; etc. This finds exactly where state diverges from
  expected, rather than debugging the whole chain at once.
- Check for **non-determinism sensitivity**: rerun the exact same input 5-10
  times. If it fails ~20% of the time on identical input, that's a strong
  signal it's a race condition, a flaky external dependency, or model
  sampling variance interacting badly with a fragile parser — not
  "sometimes the logic is wrong."

## Step 4 — Common root causes I'd check for specifically, given this exact symptom set

The fact that all three symptoms coexist in one pipeline points toward a
shared underlying cause rather than three unrelated bugs:
- **Unbounded/variable context size** feeding into a step (ties directly
  into Part 1) — large input variably pushes latency over timeout
  thresholds *and* increases the chance of hitting a max_tokens cutoff
  (malformed output) *and* increases the chance an irrelevant/stale chunk of
  context gets picked up by a downstream step (wrong data).
- **No idempotency / no output contract enforced between steps** — each
  step trusts the previous step's output shape without validating it.
- **Missing timeouts-with-context**: if step-level timeouts don't carry
  enough state to know *what was in flight* when they fired, every timeout
  looks the same in the logs even if the causes differ.

## Step 5 — What I'd add going forward, once found

- Per-step schema validation with clear, loggable failure reasons (not just
  pass/fail).
- Alerting on latency **and** on output-validation-failure-rate, not just on
  hard errors — this bucket-C class of bug produces zero errors by
  definition.
- A small suite of golden-input regression tests for whatever step turned
  out to be the actual culprit, run in CI (see Part 3) so this doesn't
  reappear silently.
