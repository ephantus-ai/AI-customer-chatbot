const chatEl = document.getElementById("chat");
const formEl = document.getElementById("form");
const inputEl = document.getElementById("message");
const statusEl = document.getElementById("status");

let sessionId = null;
let sending = false;

function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function addMessage({ role, content }) {
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;
  wrap.innerHTML = escapeHtml(content);
  chatEl.appendChild(wrap);
  chatEl.scrollTop = chatEl.scrollHeight;
  return wrap;
}

function addMeta({ intent, confidence, sources }) {
  const meta = document.createElement("div");
  meta.className = "meta";
  const conf = typeof confidence === "number" ? `${Math.round(confidence * 100)}%` : "—";
  meta.innerHTML = `
    <span>Intent: ${escapeHtml(intent || "—")}</span>
    <span>Confidence: ${escapeHtml(conf)}</span>
    <span>Sources: ${escapeHtml((sources || []).join(", ") || "—")}</span>
  `;
  chatEl.appendChild(meta);
  chatEl.scrollTop = chatEl.scrollHeight;
}

function addFollowUps(followUps) {
  if (!followUps || !Array.isArray(followUps) || followUps.length === 0) return;

  const quick = document.createElement("div");
  quick.className = "quick";
  for (const fu of followUps.slice(0, 5)) {
    const btn = document.createElement("div");
    btn.className = "pill";
    btn.textContent = fu;
    btn.onclick = () => {
      inputEl.value = fu;
      inputEl.focus();
      formEl.requestSubmit();
    };
    quick.appendChild(btn);
  }
  chatEl.appendChild(quick);
  chatEl.scrollTop = chatEl.scrollHeight;
}

async function sendMessage(message) {
  sending = true;
  inputEl.disabled = true;
  formEl.querySelector("button").disabled = true;
  statusEl.textContent = "Thinking...";

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, sessionId }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || "Request failed.");
    }

    sessionId = data.sessionId || sessionId;
    addMessage({ role: "user", content: message });
    addMessage({ role: "assistant", content: data.answer || "No answer returned." });
    addMeta({ intent: data.intent, confidence: data.confidence, sources: data.sources });
    addFollowUps(data.follow_ups);
  } catch (e) {
    addMessage({ role: "assistant", content: `Error: ${e?.message || String(e)}` });
  } finally {
    sending = false;
    inputEl.disabled = false;
    formEl.querySelector("button").disabled = false;
    statusEl.textContent = "";
    inputEl.value = "";
    inputEl.focus();
  }
}

formEl.addEventListener("submit", (e) => {
  e.preventDefault();
  if (sending) return;
  const message = inputEl.value.trim();
  if (!message) return;
  // Clear immediately for better UX.
  inputEl.value = "";
  sendMessage(message);
});

// Initial greeting.
addMessage({
  role: "assistant",
  content:
    "Hi! I’m your AI customer support bot. Ask a question about billing, shipping, returns, or troubleshooting.",
});

