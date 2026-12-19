// GET /api/config: entrega ao site o endereço e a chave PÚBLICA do Supabase.
// Variáveis no Vercel: SUPABASE_URL e SUPABASE_ANON_KEY (a "anon" ou "publishable key", nunca a service_role).
export default function handler(req, res) {
  res.setHeader("Cache-Control", "public, max-age=300");
  const url = process.env.SUPABASE_URL || "";
  const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || "";
  res.status(200).json(url && key ? { auth: "supabase", url, key } : { auth: "none" });
}
