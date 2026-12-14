// Odoo product lookup for quotations and installation jobs (read-only). Secrets: ODOO_URL, ODOO_DB, ODOO_API_KEY.
// action "search" { kind: "machine" | "service", q }:
//   machine -> storable products (name + model number), needs 2+ characters
//   service -> service products under the Odoo product category named in Settings (app_settings.installation.odoo_service_category); q is optional
// Deploy with Verify JWT OFF (the function checks the user itself, like the "odoo" function).
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Content-Type": "application/json",
};
const out = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: cors });
const URL_ = (Deno.env.get("ODOO_URL") ?? "").trim().replace(/\/+$/, "");
const DB = (Deno.env.get("ODOO_DB") ?? "").trim();
const KEY = (Deno.env.get("ODOO_API_KEY") ?? "").trim();
const MF = "x_studio_model_number"; // "Model Number" field added in Odoo Studio

async function odoo(model: string, method: string, body: Record<string, unknown> = {}) {
  const r = await fetch(`${URL_}/json/2/${model}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `bearer ${KEY}`, "X-Odoo-Database": DB },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let j: any = null; try { j = JSON.parse(text); } catch (_) { /* not json */ }
  if (!r.ok) throw new Error(`${model}.${method}: ${r.status} ${(j?.message ?? text).toString().slice(0, 300)}`);
  return j;
}
async function odooCtx() {
  const who = await odoo("res.users", "context_get");
  const me = await odoo("res.users", "search_read", { domain: [["id", "=", who.uid]], fields: ["company_ids"], limit: 1 });
  const ids: number[] = me?.[0]?.company_ids ?? [];
  return ids.length ? { allowed_company_ids: ids } : {};
}
const item = (p: any) => ({ id: p.id, name: p.name ?? "", model: p[MF] || p.default_code || "", unit: p.uom_id?.[1] ?? "", category: p.categ_id?.[1] ?? "" });
const wordsOf = (q: string) => q.split(/\s+/).filter(Boolean).slice(0, 4);

async function search(kind: string, q: string, category: string) {
  const ctx = await odooCtx();
  const fields = ["default_code", "name", MF, "uom_id", "categ_id"];
  if (kind === "service") {
    if (!category) return { ok: true, kind, items: [], category: "", category_missing: true };
    let cats = await odoo("product.category", "search_read", { domain: [["name", "=ilike", category]], fields: ["complete_name"], limit: 10, context: ctx });
    if (!cats.length) cats = await odoo("product.category", "search_read", { domain: [["complete_name", "=ilike", category]], fields: ["complete_name"], limit: 10, context: ctx });
    if (!cats.length) return { ok: true, kind, items: [], category, category_missing: true };
    const domain: unknown[] = [["type", "=", "service"], ["categ_id", "child_of", cats.map((c: any) => c.id)]];
    for (const w of wordsOf(q)) domain.push("|", "|", ["product_tmpl_id." + MF, "ilike", w], ["default_code", "ilike", w], ["name", "ilike", w]);
    const rows = await odoo("product.product", "search_read", { domain, limit: 200, order: "name", fields, context: ctx });
    return { ok: true, kind, category: cats[0].complete_name, items: rows.map(item) };
  }
  if (q.length < 2) return { error: "Type at least 2 letters or digits of the model" };
  const domain: unknown[] = [["is_storable", "=", true]];
  for (const w of wordsOf(q)) domain.push("|", "|", "|", ["product_tmpl_id." + MF, "ilike", w], ["default_code", "ilike", w], ["name", "ilike", w], ["barcode", "ilike", w]);
  const rows = await odoo("product.product", "search_read", { domain, limit: 40, order: "name", fields, context: ctx });
  return { ok: true, kind: "machine", items: rows.map(item) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return out({ error: "Please sign in again" }, 401);
    const { data: me } = await admin.from("users").select("role, active").eq("id", user.id).maybeSingle();
    if (!me?.active) return out({ error: "Your account is not active" }, 403);
    let ok = ["admin", "head"].includes(me.role);
    for (const p of ["quote.create", "inst.manage", "inst.view"]) { if (ok) break; ok = (await userClient.rpc("has_perm", { p })).data === true; }
    if (!ok) { const { data: mine } = await admin.from("installations").select("id").eq("assigned_to", user.id).limit(1); ok = !!mine?.length; }
    if (!ok) return out({ error: "You do not have access to the product list" }, 403);
    const missing = [["ODOO_URL", URL_], ["ODOO_DB", DB], ["ODOO_API_KEY", KEY]].filter((x) => !x[1]).map((x) => x[0]);
    if (missing.length) return out({ ok: false, error: "Odoo is not configured (" + missing.join(", ") + ")" });
    if ((body.action ?? "search") !== "search") return out({ error: "unknown action" }, 400);
    const { data: cfg } = await admin.from("app_settings").select("value").eq("key", "installation").maybeSingle();
    const r: any = await search(body.kind === "service" ? "service" : "machine", String(body.q ?? "").trim(), String(cfg?.value?.odoo_service_category ?? "").trim());
    return out(r, r.error ? 400 : 200);
  } catch (e) {
    return out({ ok: false, error: String((e as Error).message ?? e) }, 500);
  }
});
