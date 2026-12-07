const ORDER_STATUSES = ["Recebido", "Em preparo", "Pronto para retirada", "Saiu para entrega", "Entregue", "Cancelado"];
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "access-control-allow-headers": "Content-Type,Authorization",
  "access-control-max-age": "86400"
};
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const sha256 = async value => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
};
const newToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map(x => x.toString(16).padStart(2, "0")).join("");
async function initDb(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS customers(phone TEXT PRIMARY KEY,name TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,customer_phone TEXT NOT NULL,customer_name TEXT NOT NULL,fulfillment TEXT NOT NULL,address TEXT NOT NULL,reference TEXT NOT NULL,point_json TEXT,payment TEXT NOT NULL,note TEXT NOT NULL,items_json TEXT NOT NULL,total_cents INTEGER NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,printed_at TEXT)"),
    db.prepare("CREATE INDEX IF NOT EXISTS orders_created_idx ON orders(created_at DESC)"),
    db.prepare("CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,expires_at TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS product_photos(product_id TEXT PRIMARY KEY,data_url TEXT NOT NULL,updated_at TEXT NOT NULL)")
  ]);
}
async function readJson(request, max = 120000) {
  const raw = await request.text();
  if (raw.length > max) throw new Error("Conteúdo muito grande.");
  return JSON.parse(raw || "{}");
}
async function adminOk(request, db) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const row = await db.prepare("SELECT expires_at FROM sessions WHERE token_hash=?").bind(await sha256(token)).first();
  return !!row && row.expires_at > new Date().toISOString();
}
async function fetchHandler(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!url.pathname.startsWith("/api/")) {
    const asset = await env.ASSETS.fetch(request);
    if (url.pathname === "/" || url.pathname.endsWith(".html")) {
      return new HTMLRewriter().on("body", { element(el) { el.append('<script src="/live.js" defer></script>', { html: true }); } }).transform(asset);
    }
    return asset;
  }
  if (!env.DB) return json({ error: "O banco D1 não está conectado." }, 503);
  try {
    await initDb(env.DB);
    if (url.pathname === "/api/health" && request.method === "GET") return json({ ok: true, database: "connected" });

    if (url.pathname === "/api/orders" && request.method === "POST") {
      const input = await readJson(request);
      const customer = input.customer || {};
      const name = String(customer.name || "").trim().slice(0, 120);
      const phone = String(customer.phone || "").replace(/\D/g, "").slice(0, 20);
      const fulfillment = input.fulfillment === "pickup" ? "pickup" : "delivery";
      const address = fulfillment === "pickup" ? "Retirada no local" : String(input.address || "").trim().slice(0, 240);
      const items = Array.isArray(input.items) ? input.items.slice(0, 40).map(item => ({
        id: String(item.id || "").slice(0, 80), name: String(item.name || "").trim().slice(0, 120),
        qty: Math.min(30, Math.max(1, Number(item.qty) || 1)), price: Math.max(0, Math.min(1000, Number(item.price) || 0)),
        options: Array.isArray(item.options) ? item.options.slice(0, 20) : []
      })) : [];
      const cents = items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.qty, 0);
      const payment = String(input.payment || "Pix na entrega");
      if (name.length < 2 || phone.length < 10 || (fulfillment === "delivery" && address.length < 5) || !items.length || cents <= 0 || cents > 500000) {
        return json({ error: "Confira nome, telefone, endereço e itens do pedido." }, 400);
      }
      if (!["Pix na entrega", "Dinheiro", "Cartão na entrega"].includes(payment)) return json({ error: "Forma de pagamento inválida." }, 400);
      const id = "SM" + Date.now().toString(36).toUpperCase() + [...crypto.getRandomValues(new Uint8Array(2))].map(n => n.toString(16)).join("").toUpperCase();
      const now = new Date().toISOString();
      await env.DB.prepare("INSERT INTO customers(phone,name,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(phone) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at").bind(phone, name, now, now).run();
      await env.DB.prepare("INSERT INTO orders(id,customer_phone,customer_name,fulfillment,address,reference,point_json,payment,note,items_json,total_cents,status,created_at,printed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)")
        .bind(id, phone, name, fulfillment, address, String(input.reference || "").slice(0, 200), JSON.stringify(input.point || null), payment, String(input.note || "").slice(0, 500), JSON.stringify(items), cents, "Recebido", now).run();
      return json({ ok: true, order: { id, createdAt: now, status: "Recebido", total: cents / 100 } }, 201);
    }

    const publicOrder = url.pathname.match(/^\/api\/orders\/([A-Z0-9]+)$/i);
    if (publicOrder && request.method === "GET") {
      const row = await env.DB.prepare("SELECT id,status,created_at,total_cents FROM orders WHERE id=?").bind(publicOrder[1]).first();
      return row ? json({ id: row.id, status: row.status, createdAt: row.created_at, total: row.total_cents / 100 }) : json({ error: "Pedido não encontrado." }, 404);
    }

    if (url.pathname === "/api/admin/login" && request.method === "POST") {
      if (!env.ADMIN_PASSWORD) return json({ error: "Configure ADMIN_PASSWORD nos segredos do Worker." }, 503);
      const input = await readJson(request, 5000);
      if (String(input.password || "") !== env.ADMIN_PASSWORD) return json({ error: "Senha incorreta." }, 401);
      const token = newToken(), expires = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
      await env.DB.prepare("INSERT INTO sessions(token_hash,expires_at) VALUES(?,?)").bind(await sha256(token), expires).run();
      return json({ token, expires });
    }

    if (url.pathname.startsWith("/api/admin/")) {
      if (!await adminOk(request, env.DB)) return json({ error: "Sessão expirada. Entre novamente." }, 401);
      if (url.pathname === "/api/admin/orders" && request.method === "GET") {
        const rows = await env.DB.prepare("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200").all();
        return json((rows.results || []).map(row => ({
          id: row.id, createdAt: row.created_at, status: row.status, total: row.total_cents / 100,
          customer: { name: row.customer_name, phone: row.customer_phone }, fulfillment: row.fulfillment,
          address: row.address, reference: row.reference, point: JSON.parse(row.point_json || "null"),
          payment: row.payment, note: row.note, items: JSON.parse(row.items_json)
        })));
      }
      if (url.pathname === "/api/admin/status" && request.method === "PATCH") {
        const input = await readJson(request, 5000);
        if (!ORDER_STATUSES.includes(input.status)) return json({ error: "Status inválido." }, 400);
        const result = await env.DB.prepare("UPDATE orders SET status=? WHERE id=?").bind(input.status, String(input.id || "")).run();
        return json({ ok: result.meta.changes > 0 });
      }
      if (url.pathname === "/api/admin/photos" && request.method === "GET") {
        const rows = await env.DB.prepare("SELECT product_id,data_url FROM product_photos").all();
        return json(Object.fromEntries((rows.results || []).map(row => [row.product_id, row.data_url])));
      }
      if (url.pathname === "/api/admin/photos" && request.method === "POST") {
        const input = await readJson(request, 2400000);
        const id = String(input.id || "").slice(0, 80), data = String(input.data || "");
        if (!id || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 1800000) return json({ error: "Foto inválida ou maior que 1,3 MB." }, 400);
        await env.DB.prepare("INSERT INTO product_photos(product_id,data_url,updated_at) VALUES(?,?,?) ON CONFLICT(product_id) DO UPDATE SET data_url=excluded.data_url,updated_at=excluded.updated_at").bind(id, data, new Date().toISOString()).run();
        return json({ ok: true });
      }
      const remove = url.pathname.match(/^\/api\/admin\/photos\/([a-z0-9-]+)$/i);
      if (remove && request.method === "DELETE") {
        await env.DB.prepare("DELETE FROM product_photos WHERE product_id=?").bind(remove[1]).run();
        return json({ ok: true });
      }
      return json({ error: "Rota administrativa não encontrada." }, 404);
    }

    if (url.pathname === "/api/photos" && request.method === "GET") {
      const rows = await env.DB.prepare("SELECT product_id,data_url FROM product_photos").all();
      return json(Object.fromEntries((rows.results || []).map(row => [row.product_id, row.data_url])));
    }
    if (url.pathname === "/api/print/orders" && request.method === "GET") {
      if (!env.PRINTER_TOKEN || request.headers.get("authorization") !== "Bearer " + env.PRINTER_TOKEN) return json({ error: "Impressora não autorizada." }, 401);
      const rows = await env.DB.prepare("SELECT * FROM orders WHERE printed_at IS NULL AND status!='Cancelado' ORDER BY created_at LIMIT 10").all();
      return json((rows.results || []).map(row => ({
        id: row.id, createdAt: row.created_at, total: row.total_cents / 100,
        customer: { name: row.customer_name, phone: row.customer_phone }, fulfillment: row.fulfillment,
        address: row.address, reference: row.reference, payment: row.payment, note: row.note, items: JSON.parse(row.items_json)
      })));
    }
    if (url.pathname === "/api/print/ack" && request.method === "POST") {
      if (!env.PRINTER_TOKEN || request.headers.get("authorization") !== "Bearer " + env.PRINTER_TOKEN) return json({ error: "Impressora não autorizada." }, 401);
      const input = await readJson(request, 5000);
      await env.DB.prepare("UPDATE orders SET printed_at=? WHERE id=? AND printed_at IS NULL").bind(new Date().toISOString(), String(input.id || "")).run();
      return json({ ok: true });
    }
    return json({ error: "Rota não encontrada." }, 404);
  } catch (error) {
    return json({ error: error && error.message ? error.message : "Erro interno." }, 500);
  }
}
export default { fetch: fetchHandler };
