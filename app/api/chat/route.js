import { ok, bad } from "@/lib/api";
import { buildSystemPrompt } from "@/lib/chat-context";
import { safeFetch, OutboundBlockedError } from "@/lib/diode";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { logOutboundBlocked } from "@/lib/security-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BASE_URL = (process.env.LLM_BASE_URL || "https://api.deepseek.com/v1").replace(/\/+$/, "");
const MODEL = process.env.LLM_MODEL || "deepseek-chat";
const MAX_HISTORY = 12; // messages sent to the model (plus the system prompt)
const MAX_CHARS = 2000; // per-message cap
const REQUEST_TIMEOUT_MS = 30000;

function sanitize(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && (m.role === "user" || m.role === "assistant"))
    .slice(-MAX_HISTORY)
    .map((m) => ({
      role: m.role,
      content: String(m.content ?? "").slice(0, MAX_CHARS).trim(),
    }))
    .filter((m) => m.content.length > 0);
}

export async function POST(req) {
  const limited = rateLimit(`chat:${clientIp(req)}`, { limit: 30, windowMs: 10 * 60_000 });
  if (!limited.allowed) {
    return bad("You've sent too many messages. Please try again in a few minutes.", 429);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return bad("Invalid request body.");
  }

  const history = sanitize(body?.messages);
  if (history.length === 0 || history[history.length - 1].role !== "user") {
    return bad("Please send a message.");
  }

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return ok({
      reply:
        "I'm not connected to the AI service yet (no DEEPSEEK_API_KEY configured). " +
        "Meanwhile, you can find banking and Trust details at /trust-info, " +
        "the sale terms at /terms, project status at /status, or contact us at /contact.",
    });
  }

  try {
    const system = await buildSystemPrompt();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let data;
    try {
      let res;
      try {
        res = await safeFetch(`${BASE_URL}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: MODEL,
            temperature: 0.3,
            max_tokens: 700,
            stream: false,
            messages: [{ role: "system", content: system }, ...history],
          }),
          signal: controller.signal,
        });
      } catch (e) {
        // A blocked host here means LLM_BASE_URL points somewhere the allowlist does
        // not cover, which is either a misconfiguration or someone repointing it.
        if (e instanceof OutboundBlockedError) {
          await logOutboundBlocked({ hostname: e.hostname, pathname: "/api/chat" });
          return bad("The assistant is not reachable from this deployment. Please contact the Trust directly.");
        }
        throw e;
      }
      data = await res.json().catch(() => null);
      if (!res.ok) {
        console.error("[chat] provider error", res.status, data?.error?.message || "");
        return bad("The assistant is temporarily unavailable. Please try again shortly, or contact the Trust directly.");
      }
    } finally {
      clearTimeout(timer);
    }

    const reply = data?.choices?.[0]?.message?.content?.trim();
    if (!reply) {
      return bad("The assistant returned an empty reply. Please try again.");
    }
    return ok({ reply });
  } catch (e) {
    if (e?.name === "AbortError") {
      return bad("The assistant took too long to respond. Please try again.");
    }
    console.error("[chat] unexpected error", e?.message || e);
    return bad("Something went wrong. Please try again, or contact the Trust directly.");
  }
}
