// AI split-sheet drafter. Reads a messy co-writing agreement and returns a
// structured draft the writers review and sign. The model never signs and
// never moves money — see AI_USAGE.md.
const KEY = process.env.OPENROUTER_API_KEY || "";
const MODEL = process.env.CREDITS_AI_MODEL || "anthropic/claude-sonnet-5.5";

const SYSTEM = `You convert a messy songwriter co-writing agreement into a split sheet.
Return ONLY compact JSON, no prose:
{"title": string, "writers": [{"name": string, "shareBps": integer, "role": string}]}
Rules: shareBps are integer basis points that MUST sum to exactly 10000.
Infer roles (topline, beat, lyrics, production) when stated. If percentages are
given, convert to basis points. If no title is stated, use "Untitled".`;

export function aiAvailable() {
  return KEY.length > 0;
}

export async function aiDraft(text) {
  if (!KEY) return { error: "AI key not configured", available: false };
  const body = {
    model: MODEL,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: String(text).slice(0, 4000) },
    ],
    temperature: 0,
    max_tokens: 500,
  };
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", "authorization": "Bearer " + KEY },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) return { error: "model provider: " + String(j.error?.message || r.status).slice(0, 160) };
  const content = j?.choices?.[0]?.message?.content || "";
  let draft;
  try {
    draft = JSON.parse(content.replace(/^```json\s*|\s*```$/g, "").trim());
  } catch {
    const m = content.match(/\{[\s\S]*\}/);
    if (!m) return { error: "could not parse model output", raw: content.slice(0, 200) };
    draft = JSON.parse(m[0]);
  }
  // normalise + validate the sum; the writers still edit and sign on-chain
  let sum = 0;
  for (const w of draft.writers || []) { w.shareBps = Math.max(0, Math.round(Number(w.shareBps) || 0)); sum += w.shareBps; }
  draft.sumBps = sum;
  draft.valid = sum === 10000;
  draft.model = MODEL;
  return draft;
}
