// Vercel serverless function: POST /api/sermao
// Gera um esboço de sermão com o Claude. Precisa da variável de ambiente ANTHROPIC_API_KEY
// (Vercel > Project > Settings > Environment Variables). ANTHROPIC_MODEL é opcional.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
const LANGS = { pt: "Brazilian Portuguese", en: "English", es: "Latin American Spanish" };
const MODES = {
  tema: "a theme or topic",
  personagem: "a Bible character (preach on this person's life)",
  historia: "a Bible story or passage summary (preach on this story)",
};
const STYLES = { expositivo: "expository (verse by verse through one main passage)", tematico: "topical (several passages around the theme)", narrativo: "narrative (retell the story with dramatic flow and lessons)" };
const AUDIENCES = { igreja: "a general church congregation", jovens: "young people / youth group", criancas: "children (simple words, concrete examples)", celula: "a small group / home group (more conversational, with discussion)", evangelistico: "an evangelistic meeting with many non-Christians" };

const REF = {
  type: "object",
  additionalProperties: false,
  required: ["livro", "cap", "v1", "v2"],
  properties: {
    livro: { type: "integer", description: "Book number 1-66, Protestant canon order (1 Genesis ... 39 Malachi, 40 Matthew ... 66 Revelation)" },
    cap: { type: "integer" },
    v1: { type: "integer", description: "first verse" },
    v2: { type: "integer", description: "last verse (same as v1 for a single verse)" },
  },
};
const str = { type: "string" };
export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["titulo", "texto_base", "ideia_central", "introducao", "pontos", "estudo", "conclusao", "apelo", "oracao", "perguntas", "sugestoes"],
  properties: {
    titulo: str,
    texto_base: REF,
    ideia_central: str,
    introducao: str,
    pontos: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["titulo", "refs", "explicacao", "ilustracao", "aplicacao"],
        properties: { titulo: str, refs: { type: "array", items: REF }, explicacao: str, ilustracao: str, aplicacao: str },
      },
    },
    estudo: {
      type: "object",
      additionalProperties: false,
      required: ["contexto", "palavras", "refs_cruzadas"],
      properties: {
        contexto: str,
        palavras: {
          type: "array",
          items: { type: "object", additionalProperties: false, required: ["termo", "original", "significado"], properties: { termo: str, original: str, significado: str } },
        },
        refs_cruzadas: {
          type: "array",
          items: { type: "object", additionalProperties: false, required: ["ref", "nota"], properties: { ref: REF, nota: str } },
        },
      },
    },
    conclusao: str,
    apelo: str,
    oracao: str,
    perguntas: { type: "array", items: str },
    sugestoes: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["titulo", "ref", "ideia"], properties: { titulo: str, ref: REF, ideia: str } },
    },
  },
};

export function buildPrompt({ q, mode, style, dur, aud, lang }) {
  const L = LANGS[lang] || LANGS.pt;
  const system = [
    "You are an experienced, biblically faithful Christian preacher and Bible teacher who helps pastors and lay leaders prepare sermons.",
    `Write everything in ${L}.`,
    "Be faithful to Scripture and to historic, broadly evangelical Christian teaching; stay interdenominational and avoid denominational controversies.",
    "Never invent Bible verses, quotations or historical facts. Every reference you give must be a real passage whose content matches what you say about it. Prefer fewer, accurate references over many uncertain ones.",
    "References are objects with the book number in the Protestant canon order (1 Genesis ... 19 Psalms ... 39 Malachi, 40 Matthew, 41 Mark, 42 Luke, 43 John, 44 Acts, 45 Romans ... 66 Revelation), chapter, first verse and last verse.",
    "Do not quote the verse text itself: the app shows it from its own Bible translation. Refer to passages by their content.",
    "Illustrations must be clearly presented as illustrations (everyday situations or well-known history), not invented testimonies of real named people.",
  ].join("\n");
  const user = [
    `Prepare a complete sermon outline based on ${MODES[mode] || MODES.tema}: "${q}".`,
    `Style: ${STYLES[style] || STYLES.tematico}. Preaching time: about ${dur || 30} minutes. Audience: ${AUDIENCES[aud] || AUDIENCES.igreja}.`,
    "Fill the JSON fields as follows:",
    "- titulo: a strong, preachable title.",
    "- texto_base: the main passage (a range of verses).",
    "- ideia_central: the big idea in one or two sentences.",
    "- introducao: an engaging introduction (one or two paragraphs).",
    `- pontos: ${dur >= 45 ? "3 to 4" : "3"} main points; each with a short title, 1 to 3 supporting references, explicacao (exegesis and meaning, a solid paragraph), ilustracao (one illustration) and aplicacao (practical application for today).`,
    "- estudo.contexto: historical, cultural and literary background of the passage or character (author, date, setting, what happens before and after).",
    "- estudo.palavras: 2 to 4 key words with the original Hebrew or Greek term in transliteration (for example: agape, chesed) and their meaning.",
    "- estudo.refs_cruzadas: 4 to 6 cross references with a short note on how each connects.",
    "- conclusao: a conclusion that ties the points together.",
    "- apelo: a pastoral call to response.",
    "- oracao: a short closing prayer.",
    "- perguntas: 4 to 5 questions for a small group Bible study on this sermon.",
    "- sugestoes: 5 related sermon ideas (a sermon series or follow-up themes), each with a title, a main reference and a one-sentence idea.",
  ].join("\n");
  return { system, user };
}

function clean(s, max) {
  return String(s || "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, max);
}

// Limite simples por instância, para evitar abuso do gerador (não substitui o limite de gastos no console da Anthropic)
const hits = new Map();
function limited(ip) {
  const now = Date.now(), win = 60 * 60 * 1000, max = 20;
  const list = (hits.get(ip) || []).filter((t) => now - t < win);
  list.push(now);
  hits.set(ip, list);
  return list.length > max;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "not_configured" });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "anon";
  if (limited(ip)) return res.status(429).json({ error: "rate_limited" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const q = clean(body.q, 400);
  if (q.length < 3) return res.status(400).json({ error: "empty" });
  const params = {
    q,
    mode: clean(body.mode, 20),
    style: clean(body.style, 20),
    dur: Math.min(60, Math.max(10, parseInt(body.dur, 10) || 30)),
    aud: clean(body.aud, 20),
    lang: clean(body.lang, 5),
  };
  const { system, user } = buildPrompt(params);

  const client = new Anthropic();
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    if (response.stop_reason === "refusal") return res.status(422).json({ error: "refused" });
    if (response.stop_reason === "max_tokens") return res.status(502).json({ error: "truncated" });
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    let data;
    try { data = JSON.parse(text); } catch { return res.status(502).json({ error: "bad_output" }); }
    return res.status(200).json({ sermon: data });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: "rate_limited" });
    if (e instanceof Anthropic.AuthenticationError) return res.status(503).json({ error: "not_configured" });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: "api_error", status: e.status });
    return res.status(500).json({ error: "server_error" });
  }
}
