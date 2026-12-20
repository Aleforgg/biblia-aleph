// Vercel serverless function: POST /api/estudo
// Gera um estudo bíblico com o Claude. Precisa da variável de ambiente ANTHROPIC_API_KEY
// (Vercel > Project > Settings > Environment Variables). ANTHROPIC_MODEL é opcional.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
const LANGS = { pt: "Brazilian Portuguese", en: "English", es: "Latin American Spanish" };
const MODES = {
  tema: "a theme or topic",
  personagem: "a Bible character (study this person's life)",
  historia: "a Bible story or passage summary (study this story)",
  passagem: "a Bible book, chapter or passage (study this text)",
};
const STYLES = {
  tematico: "topical (several passages around the theme, organized in lessons)",
  expositivo: "expository (verse by verse through one main passage)",
  indutivo: "inductive (observation, interpretation and application, guided by questions the reader answers from the text)",
  narrativo: "narrative / biographical (follow the story or the character's life step by step and draw lessons)",
};
const AUDIENCES = {
  culto: "a regular church service (general congregation)",
  libertacao: "a deliverance service (freedom in Christ from sin, bondage and spiritual oppression, biblically grounded)",
  familia: "a family service (marriage, parents and children, life at home)",
  adoracao: "a worship service (the greatness of God and a life of worship)",
  pentecostes: "a Pentecost service (the coming and work of the Holy Spirit, as in Acts 2)",
  poder: "a service seeking the power of God (prayer, consecration and spiritual power for witness and service)",
  ceia: "a Lord's Supper / Communion service (the cross, remembrance, self-examination and communion)",
  mulheres: "a women's service",
  homens: "a men's service",
  milagres: "a miracles service (faith in God's power to heal and do wonders, biblically grounded, without promising specific results)",
  espirito: "a service seeking the Holy Spirit (being filled with the Spirit, the gifts and the fruit of the Spirit)",
  celula: "a small group / home group (conversational, with discussion)",
  individual: "personal study (one person studying alone, devotional and reflective)",
  ebd: "a Sunday school or Bible school class (teaching, more content and structure)",
  jovens: "young people / youth group",
  criancas: "children (simple words, concrete examples, short sentences)",
  novos: "new believers in discipleship (explain basic terms, no jargon)",
};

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
const strs = { type: "array", items: str };
export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["titulo", "texto_base", "verdade_central", "introducao", "contexto", "palavras", "licoes", "refs_cruzadas", "conclusao", "desafio", "oracao", "perguntas", "sugestoes"],
  properties: {
    titulo: str,
    texto_base: REF,
    verdade_central: str,
    introducao: str,
    contexto: str,
    palavras: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["termo", "original", "significado"], properties: { termo: str, original: str, significado: str } },
    },
    licoes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["titulo", "refs", "explicacao", "ilustracao", "aplicacao", "perguntas"],
        properties: { titulo: str, refs: { type: "array", items: REF }, explicacao: str, ilustracao: str, aplicacao: str, perguntas: strs },
      },
    },
    refs_cruzadas: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["ref", "nota"], properties: { ref: REF, nota: str } },
    },
    conclusao: str,
    desafio: str,
    oracao: str,
    perguntas: strs,
    sugestoes: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["titulo", "ref", "ideia"], properties: { titulo: str, ref: REF, ideia: str } },
    },
  },
};

export function buildPrompt({ q, mode, style, dur, aud, lang }) {
  const L = LANGS[lang] || LANGS.pt;
  const system = [
    "You are an experienced, biblically faithful Christian Bible teacher who helps pastors, small group leaders, Sunday school teachers and ordinary believers prepare deep, practical Bible studies.",
    `Write everything in ${L}.`,
    "Be faithful to Scripture and to historic, broadly evangelical Christian teaching; stay interdenominational and avoid denominational controversies.",
    "Teach the text: first explain what it meant to its original readers (observation and interpretation), then apply it to life today.",
    "Never invent Bible verses, quotations or historical facts. Every reference you give must be a real passage whose content matches what you say about it. Prefer fewer, accurate references over many uncertain ones.",
    "References are objects with the book number in the Protestant canon order (1 Genesis ... 19 Psalms ... 39 Malachi, 40 Matthew, 41 Mark, 42 Luke, 43 John, 44 Acts, 45 Romans ... 66 Revelation), chapter, first verse and last verse.",
    "Do not quote the verse text itself: the app shows it from its own Bible translation. Refer to passages by their content.",
    "Illustrations must be clearly presented as illustrations (everyday situations or well-known history), not invented testimonies of real named people.",
  ].join("\n");
  const n = dur >= 60 ? "4" : dur >= 45 ? "3 to 4" : dur >= 20 ? "3" : dur >= 10 ? "2" : "1";
  const short = dur && dur <= 10;
  const user = [
    `Prepare a complete, in-depth Bible study based on ${MODES[mode] || MODES.tema}: "${q}".`,
    `Approach: ${STYLES[style] || STYLES.tematico}. It will be preached / taught in about ${dur || 45} minutes. Occasion and audience: ${AUDIENCES[aud] || AUDIENCES.culto}.`,
    ...(short ? ["This is a short message: keep every field brief (introduction, context, explanations and conclusion in a few sentences each), with 1 to 2 key words, 2 to 3 cross references and 1 to 2 questions per lesson."] : []),
    "Fill the JSON fields as follows:",
    "- titulo: a clear, inviting study title.",
    "- texto_base: the main passage to read at the start of the study (a range of verses).",
    "- verdade_central: the central truth of the study in one or two sentences.",
    "- introducao: an engaging introduction that raises the question this study answers (one or two paragraphs).",
    "- contexto: historical, cultural and literary background of the passage or character (author, date, original readers, setting, what happens before and after), one or two solid paragraphs.",
    "- palavras: 2 to 4 key words with the original Hebrew or Greek term in transliteration (for example: agape, chesed) and their meaning, explaining why it matters for this text.",
    `- licoes: ${n} lessons; each with a short title, 1 to 3 supporting references, explicacao (careful explanation of the text and its meaning, one or two solid paragraphs), ilustracao (one illustration), aplicacao (practical application for today) and perguntas (2 to 3 reflection questions on this lesson, moving from observation to interpretation to application).`,
    "- refs_cruzadas: 4 to 6 cross references with a short note on how each connects.",
    "- conclusao: a conclusion that ties the lessons together and points to Christ.",
    "- desafio: one concrete practical challenge to live out during the week.",
    "- oracao: a short closing prayer.",
    "- perguntas: 4 to 5 discussion questions that review the whole study in a group.",
    "- sugestoes: 5 related Bible studies (a study series or next steps), each with a title, a main reference and a one-sentence idea.",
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

// Login (Supabase): se SUPABASE_URL e SUPABASE_ANON_KEY existirem, só usuários logados geram estudos,
// com limite diário por plano (função consume_study no banco, ver supabase/schema.sql).
const SB_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SB_KEY = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || "";
async function sb(path, token, init = {}) {
  const r = await fetch(SB_URL + path, {
    ...init,
    headers: { apikey: SB_KEY, Authorization: "Bearer " + token, "Content-Type": "application/json", ...(init.headers || {}) },
  });
  let j = null;
  try { j = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, json: j };
}
async function checkUser(req) {
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return { error: "login_required", status: 401 };
  const u = await sb("/auth/v1/user", token);
  if (!u.ok || !u.json || !u.json.id) return { error: "login_required", status: 401 };
  const q = await sb("/rest/v1/rpc/consume_study", token, { method: "POST", body: "{}" });
  if (!q.ok || !q.json) return { error: "server_error", status: 500 };
  if (!q.json.ok) return { error: q.json.error === "quota" ? "quota" : "login_required", status: q.json.error === "quota" ? 429 : 401, limit: q.json.limit };
  return { id: u.json.id, token, usage: q.json };
}
const refund = (a) => a && a.token ? sb("/rest/v1/rpc/refund_study", a.token, { method: "POST", body: "{}" }).catch(() => {}) : null;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "not_configured" });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "anon";
  if (limited(ip)) return res.status(429).json({ error: "rate_limited" });
  let acct = null;
  if (SB_URL && SB_KEY) {
    acct = await checkUser(req).catch(() => ({ error: "server_error", status: 500 }));
    if (acct.error) return res.status(acct.status).json({ error: acct.error, limit: acct.limit });
  }

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const q = clean(body.q, 400);
  if (q.length < 3) return res.status(400).json({ error: "empty" });
  const params = {
    q,
    mode: clean(body.mode, 20),
    style: clean(body.style, 20),
    dur: Math.min(60, Math.max(5, parseInt(body.dur, 10) || 45)),
    aud: clean(body.aud, 20),
    lang: clean(body.lang, 5),
  };
  const { system, user } = buildPrompt(params);

  const client = new Anthropic();
  const fail = async (status, body) => { await refund(acct); return res.status(status).json(body); };
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 24000,
      system,
      messages: [{ role: "user", content: user }],
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    if (response.stop_reason === "refusal") return fail(422, { error: "refused" });
    if (response.stop_reason === "max_tokens") return fail(502, { error: "truncated" });
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    let data;
    try { data = JSON.parse(text); } catch { return fail(502, { error: "bad_output" }); }
    return res.status(200).json({ study: data, usage: acct && acct.usage ? { used: acct.usage.used, limit: acct.usage.limit } : null });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return fail(429, { error: "rate_limited" });
    if (e instanceof Anthropic.AuthenticationError) return fail(503, { error: "not_configured" });
    if (e instanceof Anthropic.APIError) return fail(502, { error: "api_error", status: e.status });
    return fail(500, { error: "server_error" });
  }
}
