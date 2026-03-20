const path = require("path");
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const { OpenAI } = require("openai");

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

const PORT = process.env.PORT || 3000;
const MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const KB_PATH = process.env.KB_PATH || path.join(__dirname, "data", "faq.json");

const openai =
  process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim().length > 0
    ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
    : null;

const sessions = new Map(); // sessionId -> { history: [{role, content}], createdAt }

function loadKnowledgeBase() {
  // Lazy-load so the server can start even if KB is missing.
  try {
    // eslint-disable-next-line global-require
    return require(KB_PATH);
  } catch (e) {
    return { items: [] };
  }
}

function tokenize(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function scoreText(query, text) {
  const q = new Set(tokenize(query));
  const t = new Set(tokenize(text));
  if (q.size === 0 || t.size === 0) return 0;
  // Jaccard similarity: |intersection| / |union|
  let intersection = 0;
  for (const w of q) if (t.has(w)) intersection++;
  return intersection / (q.size + t.size - intersection);
}

function retrieveRelevantItems(message, limit = 4) {
  const kb = loadKnowledgeBase();
  const items = Array.isArray(kb.items) ? kb.items : [];

  const scored = items
    .map((it) => {
      const haystack = `${it.title || ""}\n${it.answer || ""}\n${(it.tags || []).join(" ")}`;
      return { it, score: scoreText(message, haystack) };
    })
    .sort((a, b) => b.score - a.score);

  const top = scored.filter((x) => x.score > 0).slice(0, limit);
  return top;
}

function buildPrompt({ message, relevantItems }) {
  const supportPolicy = [
    "You are a helpful AI customer support assistant.",
    "Use a friendly, concise tone.",
    "If the knowledge base has relevant info, use it. Otherwise, say you don't have enough information and ask 1-2 clarifying questions.",
    "Do not invent policies, order numbers, or guarantees.",
    "If the user asks for something outside the KB, suggest next steps and what info you need.",
    "Always respond in plain text.",
  ].join("\n");

  const kbSection =
    relevantItems.length > 0
      ? relevantItems
          .map((x, idx) => {
            const title = x.title ? `Title: ${x.title}` : `Doc ${idx + 1}`;
            const tags = x.tags && x.tags.length > 0 ? `Tags: ${x.tags.join(", ")}` : "";
            return [title, tags, `Answer: ${x.answer}`].filter(Boolean).join("\n");
          })
          .join("\n\n---\n\n")
      : "No relevant knowledge base items found for this request.";

  // Ask the model to output structured fields so the UI can show extras.
  // We still keep it forgiving: if parsing fails, we fall back to raw content.
  return [
    `Support policy:\n${supportPolicy}`,
    "",
    `Knowledge base:\n${kbSection}`,
    "",
    "User message:",
    message,
    "",
    "Respond with this JSON format (no markdown):",
    "{",
    '  "answer": string,',
    '  "follow_ups": string[],',
    '  "intent": string,',
    '  "confidence": number,',
    '  "sources": string[]',
    "}",
    "",
    "Rules:",
    "- confidence must be a number between 0 and 1.",
    "- intent should be one of: Billing, Shipping, Returns, Technical Support, Account, General, Other.",
    "- sources should be the KB item ids (strings) you used; empty array if none.",
  ].join("\n");
}

function parseModelJson(text) {
  try {
    const trimmed = text.trim();
    // Some models might wrap in ```json ... ```; strip if present.
    const maybe = trimmed.replace(/^```json\s*/i, "").replace(/^```\s*$/, "");
    return JSON.parse(maybe);
  } catch {
    return null;
  }
}

app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => res.json({ ok: true }));

app.post("/api/chat", async (req, res) => {
  const { message, sessionId } = req.body || {};
  if (!message || typeof message !== "string") {
    return res.status(400).json({ error: "Missing required field: message" });
  }

  const sid = sessionId && typeof sessionId === "string" ? sessionId : `local-${Date.now()}`;
  if (!sessions.has(sid)) sessions.set(sid, { history: [], createdAt: Date.now() });
  const session = sessions.get(sid);

  // Keep history reasonably small.
  const history = session.history.slice(-8);

  const relevant = retrieveRelevantItems(message, 4);
  const relevantItems = relevant.map((x) => ({
    id: String(x.it.id || x.it.title || `kb-${Math.random()}`),
    title: x.it.title,
    answer: x.it.answer,
    tags: x.it.tags || [],
  }));

  if (!openai) {
    return res.json({
      sessionId: sid,
      answer:
        "Demo mode: set `OPENAI_API_KEY` in your `.env` to get real answers. Meanwhile, I can still help by asking a couple clarifying questions about your issue.",
      follow_ups: ["What product or service is this about?", "What outcome are you hoping for (e.g., refund, troubleshooting, shipping status)?"],
      intent: "Other",
      confidence: 0.2,
      sources: [],
    });
  }

  const systemPrompt = buildPrompt({ message, relevantItems });
  const messages = [
    { role: "system", content: "You are a helpful assistant." },
    ...history,
    { role: "user", content: systemPrompt },
  ];

  try {
    const completion = await openai.chat.completions.create({
      model: MODEL,
      temperature: 0.2,
      messages,
    });

    const content = completion?.choices?.[0]?.message?.content || "";
    const parsed = parseModelJson(content);

    let answerPayload = parsed;
    if (
      !answerPayload ||
      typeof answerPayload.answer !== "string" ||
      !Array.isArray(answerPayload.follow_ups) ||
      typeof answerPayload.confidence !== "number"
    ) {
      // Fallback if the model returns non-JSON.
      answerPayload = {
        answer: content.trim(),
        follow_ups: [],
        intent: "Other",
        confidence: relevantItems.length > 0 ? 0.55 : 0.25,
        sources: relevantItems.map((x) => x.id),
      };
    } else {
      // Normalize sources ids based on KB ids used.
      answerPayload.sources = Array.isArray(answerPayload.sources)
        ? answerPayload.sources.map(String)
        : [];
    }

    // Update in-memory history (store the raw user message and assistant answer).
    session.history.push({ role: "user", content: message });
    session.history.push({ role: "assistant", content: answerPayload.answer });

    return res.json({
      sessionId: sid,
      ...answerPayload,
    });
  } catch (e) {
    const errMsg = String(e?.message || e);

    // If the OpenAI request fails due to quota/auth, return a helpful fallback
    // instead of a hard 500 so the UI can continue the conversation.
    if (errMsg.includes("429") || errMsg.includes("401")) {
      // Helpful for debugging without exposing any secrets.
      // eslint-disable-next-line no-console
      console.error("OpenAI request failed:", errMsg);
      return res.json({
        sessionId: sid,
        answer:
          "OpenAI request failed (quota/auth). Switching to demo mode: I can still help by asking a couple clarifying questions about your issue.",
        follow_ups: [
          "What product or service is this about?",
          "What outcome are you hoping for (e.g., refund, troubleshooting, shipping status)?",
        ],
        intent: "Other",
        confidence: 0.2,
        sources: relevantItems.map((x) => x.id),
      });
    }

    return res.status(500).json({
      error: "Failed to generate an answer.",
      details: process.env.NODE_ENV === "production" ? undefined : errMsg,
    });
  }
});

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`AI support bot listening on http://localhost:${PORT}`);
});

