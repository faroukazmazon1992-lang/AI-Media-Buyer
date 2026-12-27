module.exports = function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).end(JSON.stringify({ error: "method_not_allowed" }));
    return;
  }
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    res.status(503).end(JSON.stringify({ error: "supabase_not_configured", message: "إعدادات Supabase غير مكتملة على Vercel." }));
    return;
  }
  res.status(200).end(JSON.stringify({ url, publishableKey }));
};
