const ALLOWED_STAGES = ["Lead","Interested","Objection","Ready_to_Buy","Closed","Follow_up","Support_or_Complaint"];
const ALLOWED_PRIORITY = ["high","medium","low"];
const ALLOWED_OBJECTIONS = ["none","price","shipping","trust","sizing","timing","other"];
const ALLOWED_SENTIMENTS = ["positive","neutral","negative","urgent"];

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}
function parseBody(body) {
  if (typeof body === "string") { try { return JSON.parse(body); } catch { return null; } }
  return body && typeof body === "object" && !Array.isArray(body) ? body : null;
}
async function getAdmin(req) {
  const match = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
  if (!match) return null;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  const adminEmail = String(process.env.FB_ADMIN_EMAIL || "").trim().toLowerCase();
  if (!url || !key || !process.env.SUPABASE_SERVICE_ROLE_KEY || !adminEmail) return null;
  const response = await fetch(url.replace(/\/$/, "") + "/auth/v1/user", {
    headers: { apikey: key, Authorization: "Bearer " + match[1] }
  });
  if (!response.ok) return null;
  const user = await response.json().catch(() => null);
  if (!user || String(user.email || "").toLowerCase() !== adminEmail) return null;
  return { token: match[1], url: url.replace(/\/$/, ""), key: process.env.SUPABASE_SERVICE_ROLE_KEY };
}
module.exports = async function handler(req, res) {
  if (!["GET","POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST");
    return send(res, 405, { error: "method_not_allowed" });
  }
  let admin;
  try { admin = await getAdmin(req); } catch { admin = null; }
  if (!admin) return send(res, 401, { error: "unauthorized", message: "سجّل الدخول بحساب الإدارة المعتمد." });

  const headers = { apikey: admin.key, Authorization: "Bearer " + admin.key, "Content-Type": "application/json" };
  if (req.method === "GET") {
    const query = "/rest/v1/fb_conversations?select=id,stage,priority,intent,purchase_readiness,objection_type,sentiment,ai_analysis,sales_angle,next_action,follow_up_window,targeting_signal,needs_human_review,missing_context,last_message_at,contact:fb_contacts(display_name,phone,area_or_address),messages:fb_messages(message_text,sent_at,direction)&order=last_message_at.desc.nullslast&limit=200";
    const response = await fetch(admin.url + query, { headers });
    const rows = await response.json().catch(() => []);
    if (!response.ok) return send(res, 502, { error: "database_read_failed", message: "تعذر قراءة سجل المحادثات من قاعدة البيانات." });
    const conversations = (Array.isArray(rows) ? rows : []).map(row => {
      const contact = Array.isArray(row.contact) ? row.contact[0] : row.contact;
      const messages = Array.isArray(row.messages) ? row.messages : [];
      const last = messages.sort((a,b) => new Date(b.sent_at || 0) - new Date(a.sent_at || 0))[0];
      const ai = row.ai_analysis && typeof row.ai_analysis === "object" ? row.ai_analysis : {};
      const entities = ai.extracted_entities || {};
      return {
        id: row.id, stage: row.stage, priority: row.priority, intent: row.intent,
        purchase_readiness: row.purchase_readiness, objection_type: row.objection_type,
        sentiment: row.sentiment, sales_angle: row.sales_angle, next_action: row.next_action,
        follow_up_window: row.follow_up_window, targeting_signal: row.targeting_signal,
        missing_context: row.missing_context, last_message_at: row.last_message_at,
        name: contact && contact.display_name || entities.name || null,
        phone: contact && contact.phone || entities.phone || null,
        area: contact && contact.area_or_address || entities.area_or_address || null,
        product: entities.product_mentioned || null,
        last_message: last && last.message_text || null
      };
    });
    return send(res, 200, { conversations, count: conversations.length, source: "supabase" });
  }

  const body = parseBody(req.body);
  if (!body || typeof body.id !== "string") return send(res, 400, { error: "invalid_body" });
  const patch = {};
  if (body.stage !== undefined && ALLOWED_STAGES.includes(body.stage)) patch.stage = body.stage;
  if (body.priority !== undefined && ALLOWED_PRIORITY.includes(body.priority)) patch.priority = body.priority;
  if (body.next_action !== undefined && typeof body.next_action === "string" && body.next_action.length <= 1000) patch.next_action = body.next_action;
  if (body.follow_up_window !== undefined && typeof body.follow_up_window === "string" && body.follow_up_window.length <= 120) patch.follow_up_window = body.follow_up_window;
  if (body.needs_human_review !== undefined && typeof body.needs_human_review === "boolean") patch.needs_human_review = body.needs_human_review;
  if (body.analysis && typeof body.analysis === "object" && !Array.isArray(body.analysis)) {
    const a = body.analysis;
    if (!ALLOWED_STAGES.includes(a.stage) || !ALLOWED_PRIORITY.includes(a.priority) ||
        !ALLOWED_OBJECTIONS.includes(a.objection_type) || !ALLOWED_SENTIMENTS.includes(a.sentiment) ||
        !Number.isInteger(a.purchase_readiness) || a.purchase_readiness < 0 || a.purchase_readiness > 100 ||
        !a.extracted_entities || typeof a.extracted_entities !== "object" ||
        !["name","phone","area_or_address","product_mentioned"].every(k => a.extracted_entities[k] === null || typeof a.extracted_entities[k] === "string") ||
        !["intent","sales_angle","next_action","follow_up_window","targeting_signal"].every(k => typeof a[k] === "string") ||
        typeof a.needs_human_review !== "boolean" || !Array.isArray(a.missing_context) ||
        !a.missing_context.every(x => typeof x === "string")) {
      return send(res, 400, { error: "invalid_analysis" });
    }
    Object.assign(patch, {
      stage: a.stage, priority: a.priority, intent: a.intent,
      purchase_readiness: a.purchase_readiness, objection_type: a.objection_type,
      sentiment: a.sentiment, sales_angle: a.sales_angle, next_action: a.next_action,
      follow_up_window: a.follow_up_window, targeting_signal: a.targeting_signal,
      needs_human_review: a.needs_human_review, missing_context: a.missing_context,
      ai_analysis: a, last_analyzed_at: new Date().toISOString()
    });
  }
  if (!Object.keys(patch).length) return send(res, 400, { error: "no_valid_fields" });
  patch.updated_at = new Date().toISOString();
  const response = await fetch(admin.url + "/rest/v1/fb_conversations?id=eq." + encodeURIComponent(body.id), {
    method: "PATCH", headers: { ...headers, Prefer: "return=minimal" }, body: JSON.stringify(patch)
  });
  if (!response.ok) return send(res, 502, { error: "database_update_failed", message: "تعذر حفظ التعديل." });
  return send(res, 200, { success: true });
};
