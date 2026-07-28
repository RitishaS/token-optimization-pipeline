// Generates a synthetic support knowledge base + conversation history,
// large enough to realistically simulate a ~100K input-token agent pipeline.
// This models a real scenario: a customer-support agent that, on every turn,
// stuffs its ENTIRE knowledge base + full chat history + raw tool JSON into
// the prompt (the naive/expensive pattern this assignment asks us to fix).

const fs = require("fs");

const TOPICS = [
  "refund policy", "shipping delays", "account login issues", "password reset",
  "subscription billing", "plan upgrade", "plan downgrade", "cancellation flow",
  "API rate limits", "webhook failures", "data export", "GDPR data deletion",
  "two factor authentication", "SSO setup", "invoice generation", "tax calculation",
  "coupon codes", "referral program", "mobile app crashes", "push notifications",
  "email deliverability", "spam filtering", "third party integrations", "Zapier setup",
  "Slack integration", "calendar sync", "timezone handling", "currency conversion",
  "team seat management", "role based permissions", "audit logs", "SSO SAML errors",
  "payment failures", "chargeback disputes", "trial expiration", "usage based billing",
  "storage limits", "file upload errors", "video transcoding", "image compression",
  "search indexing delays", "notification preferences", "dark mode bug", "accessibility",
  "API key rotation", "IP allowlisting", "custom domains", "DNS verification",
  "SSL certificate renewal", "uptime SLA",
];

function paragraph(topic, seed) {
  return `Regarding ${topic}: our support documentation states that customers experiencing issues with ${topic} `
    + `should first check the account dashboard under Settings > ${topic.split(" ")[0]}. `
    + `Common cause #${seed % 7 + 1} involves a mismatch between the cached client state and the server-side record, `
    + `which typically resolves after a hard refresh or re-authentication. If the issue with ${topic} persists beyond `
    + `24 hours, escalate to Tier 2 with the account ID, timestamp, and the last 3 relevant log lines. Historically, `
    + `${(seed * 13) % 40 + 5}% of ${topic} tickets are resolved within one business day once escalated. `
    + `Related KB articles: KB-${1000 + seed}, KB-${2000 + seed}, KB-${3000 + seed}. `
    + `Do not offer manual refunds or credits related to ${topic} without Tier 2 sign-off. `
    + `Note for agents: policy on ${topic} was last revised on a rolling quarterly basis; always confirm the customer's `
    + `plan tier before applying any exception, since Enterprise and Free tier customers are governed by different SLAs for ${topic}.\n\n`;
}

// Build ~50 KB documents, each a few paragraphs, to simulate a real support KB.
const kb = TOPICS.map((topic, i) => {
  let body = `# KB Article: ${topic}\n\n`;
  for (let p = 0; p < 10; p++) body += paragraph(topic, i * 10 + p);
  return { id: `KB-${1000 + i}`, topic, body };
});

fs.writeFileSync("data/knowledge_base.json", JSON.stringify(kb, null, 2));

// Build a long, realistic multi-turn conversation history (this is what a
// real agent session looks like after 20-30 turns of back-and-forth).
const history = [];
for (let i = 0; i < 40; i++) {
  const topic = TOPICS[i % TOPICS.length];
  history.push({
    role: "user",
    content: `Hi, I'm having a problem related to ${topic}. It started a few days ago and I've already tried restarting the app.`,
  });
  history.push({
    role: "assistant",
    content: `Thanks for the details. I checked our system and found a related note about ${topic}. Let me pull up your account and the relevant KB article to confirm the next steps.`,
  });
  history.push({
    role: "tool",
    name: "lookup_account",
    content: JSON.stringify({
      account_id: `acct_${1000 + i}`,
      plan: i % 3 === 0 ? "enterprise" : "pro",
      created_at: "2024-03-01T00:00:00Z",
      last_login: "2026-07-2" + (i % 9) + "T10:00:00Z",
      open_tickets: i % 4,
      raw_debug_blob: "x".repeat(400), // simulates verbose raw tool output agents often forward untouched
    }),
  });
}

fs.writeFileSync("data/conversation_history.json", JSON.stringify(history, null, 2));

console.log("Generated", kb.length, "KB docs and", history.length, "history turns.");
