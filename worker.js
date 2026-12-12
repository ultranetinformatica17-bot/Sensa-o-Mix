import { DEFAULT_PRODUCTS, MENUME_PRODUCTS } from "./catalog-defaults.js";
import { printSchema, adminPrint, agentPrint } from "./printing.js";
import { normalizePhone, signedInCustomer, accountRequest } from "./customer-accounts.js";
import { whatsappSchema, whatsappPublic, whatsappAdmin, enqueueWhatsApp, messageStages, deliverWhatsApp } from "./whatsapp.js";
import { profileSchema, readProfile, readLogo, saveProfile, setOrderAvailability, neighborhoodKey } from "./store-profile.js";
import { optionsFor, toppingGroup, priceItem } from "./order-options.js";
import { referencePhoto, photoCredit } from "./catalog-photos.js";
import { pushSchema, pushRequest, deliverPush } from "./order-push.js";
const ORDER_STATUSES = ["Recebido", "Em preparo", "Pronto para retirada", "Saiu para entrega", "Entregue", "Cancelado"];
const pendingStatus = "Aguardando confirmação";
const refusedStatus = "Recusado";
const localDay = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"});
const orderNameSql = Object.entries({a:"áàâãä",e:"éèêë",i:"íìîï",o:"óòôõö",u:"úùûü",c:"ç"})
  .reduce((expression,[base,accents]) => [...accents + accents.toUpperCase()].reduce(
    (name,accent) => `replace(${name},'${accent}','${base}')`, expression), "lower(o.customer_name)");
async function listAdminOrders(db, params) {
  const scope = params.get("scope");
  const conditions = [];
  const args = [];
  const paginated = scope === "today" || scope === "history";
  let stats = {};
  if (paginated) {
    const start = new Date(localDay.format(new Date()) + "T00:00:00-03:00");
    const boundary = start.toISOString();
    if (scope === "today") {
      const end = new Date(start.getTime() + 86400000).toISOString();
      conditions.push("((o.created_at >= ? AND o.created_at < ?) OR o.status=?)");
      args.push(boundary,end,pendingStatus);
      const counts = await db.prepare("SELECT status,COUNT(*) AS count FROM orders WHERE (created_at >= ? AND created_at < ?) OR status=? GROUP BY status")
        .bind(boundary,end,pendingStatus).all();
      stats = Object.fromEntries(counts.results.map(row => [row.status,row.count]));
    } else {
      conditions.push("o.created_at < ?");
      args.push(boundary);
    }
    const status = params.get("status");
    if (ORDER_STATUSES.includes(status) || [pendingStatus,refusedStatus].includes(status)) {
      conditions.push("o.status=?");
      args.push(status);
    }
    const query = (params.get("q") || "").trim().slice(0,120);
    if (query) {
      const phone = /^[+()\d .-]+$/.test(query) ? query.replace(/\D/g,"").replace(/^55(?=\d{10,11}$)/,"") : query;
      conditions.push(`(instr(${orderNameSql},?) > 0 OR instr(lower(o.id),?) > 0 OR instr(o.customer_phone,?) > 0)`);
      args.push(query.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase(),query.toLowerCase().replace(/^#/,"") || query,phone || query);
    }
  }
  const page = Math.max(0,Math.min(100000,Number.parseInt(params.get("page"),10) || 0));
  const limit = paginated ? 50 : 200;
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const rows = await db.prepare(`SELECT o.*,d.fee_cents,d.neighborhood,(SELECT j.state FROM print_jobs j WHERE j.order_id=o.id
    ORDER BY j.created_at DESC,j.rowid DESC LIMIT 1) AS print_state FROM orders o LEFT JOIN order_delivery d ON d.order_id=o.id ${where}
    ORDER BY (o.status='Aguardando confirmação') DESC,o.created_at DESC,o.id DESC LIMIT ? OFFSET ?`)
    .bind(...args,limit + Number(paginated),paginated ? page*limit : 0).all();
  const orders = rows.results.slice(0,limit).map(row => ({
    id: row.id, createdAt: row.created_at, status: row.status, total: row.total_cents / 100, printedAt: row.printed_at, printState: row.print_state,
    customer: { name: row.customer_name, phone: row.customer_phone }, fulfillment: row.fulfillment,
    address: row.address, reference: row.reference, point: JSON.parse(row.point_json || "null"),
    payment: row.payment, note: row.note, items: JSON.parse(row.items_json),
    deliveryFee: row.fee_cents == null ? null : row.fee_cents / 100
  }));
  return paginated ? {orders,stats,hasMore:rows.results.length > limit} : orders;
}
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
    db.prepare("CREATE TABLE IF NOT EXISTS order_delivery(order_id TEXT PRIMARY KEY,neighborhood TEXT NOT NULL,fee_cents INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS order_stock_reservations(order_id TEXT PRIMARY KEY,quantities TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,expires_at TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS printer_devices(id TEXT PRIMARY KEY,label TEXT NOT NULL,names_json TEXT NOT NULL,seen_at INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS printer_selection(slot INTEGER PRIMARY KEY,device_id TEXT NOT NULL,printer_name TEXT NOT NULL,layout TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS catalog(id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL,category TEXT NOT NULL,price_cents INTEGER NOT NULL,active INTEGER NOT NULL DEFAULT 1,stock INTEGER CHECK(stock IS NULL OR stock >= 0),icon TEXT NOT NULL DEFAULT '',tag TEXT NOT NULL DEFAULT '')"),
    db.prepare("CREATE TABLE IF NOT EXISTS product_photos(product_id TEXT PRIMARY KEY,data_url TEXT NOT NULL,updated_at TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS catalog_updates(id TEXT PRIMARY KEY)"),
    ...printSchema(db), ...whatsappSchema(db), profileSchema(db), ...pushSchema(db)
  ]);
}
const CATEGORIES = ["Açaí", "Hot dogs", "Milk-shake", "Sorvetes", "Adicionais", "Bebidas", "Promoções", "Vitamina de açaí", "Bomboniere"];
const ICONS = ["🥣", "🌭", "🥤", "🍨", "🍓", "🥤", "✨"];
function insertCatalog(db, products, update) {
  const query = `INSERT OR IGNORE INTO catalog(id,name,description,category,price_cents,icon,tag)
    SELECT json_extract(value,'$.id'),json_extract(value,'$.name'),json_extract(value,'$.desc'),
    json_extract(value,'$.cat'),json_extract(value,'$.price'),json_extract(value,'$.icon'),json_extract(value,'$.tag')
    FROM json_each(?)`;
  const data = JSON.stringify(products);
  return update
    ? db.prepare(query + " WHERE NOT EXISTS (SELECT 1 FROM catalog_updates WHERE id=?)").bind(data,update)
    : db.prepare(query).bind(data);
}
async function initCatalog(db) {
  if (!await db.prepare("SELECT id FROM catalog LIMIT 1").first()) await insertCatalog(db,DEFAULT_PRODUCTS).run();
  const update = "menume-catalog-dec-2026";
  if (!await db.prepare("SELECT id FROM catalog_updates WHERE id=?").bind(update).first()) {
    await db.batch([
      insertCatalog(db,MENUME_PRODUCTS,update),
      db.prepare("INSERT OR IGNORE INTO catalog_updates(id) VALUES(?)").bind(update)
    ]);
  }
}
async function readCatalog(db, admin = false) {
  await initCatalog(db);
  const {shakeFlavors} = await readProfile(db);
  const scope = admin ? "" : "WHERE c.active=1 AND (c.stock IS NULL OR c.stock>0)";
  const rows = await db.prepare(`SELECT c.*,p.updated_at AS photo_version FROM catalog c
    LEFT JOIN product_photos p ON p.product_id=c.id ${scope} ORDER BY c.rowid`).all();
  return rows.results.filter(row => admin || !optionsFor(row.id,shakeFlavors).unavailable).map(row => ({
    id: row.id, name: row.name, desc: row.description, cat: row.category,
    price: row.price_cents / 100, icon: row.icon, tag: row.tag, customization:optionsFor(row.id,shakeFlavors), toppingGroup:toppingGroup(row),
    photo: row.photo_version ? "/api/catalog-photo/" + encodeURIComponent(row.id) + "?v=" + encodeURIComponent(row.photo_version) : referencePhoto(row.id),
    ...(row.photo_version ? {} : {photoCredit:photoCredit(row.id)}),
    ...(optionsFor(row.id,shakeFlavors).choice === "Base" ? { cupuacuPhoto:referencePhoto("cupuaçu") } : {}),
    ...(admin ? { active: !!row.active, stock: row.stock } : {})
  }));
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
function notifyOnWhatsApp(env, ctx) {
  ctx?.waitUntil(deliverWhatsApp(env).catch(() => console.error("Falha ao processar a fila do WhatsApp.")));
}
function runPush(env) {
  return readProfile(env.DB).then(store => deliverPush(env.DB,store.name));
}
function notifyOnPush(env,ctx) {
  ctx?.waitUntil(runPush(env).catch(() => console.error("Falha ao processar notificações do app.")));
}
async function fetchHandler(request, env, ctx) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (!url.pathname.startsWith("/api/")) {
    const asset = await env.ASSETS.fetch(request);
    if (url.pathname === "/" || url.pathname.endsWith(".html")) {
      return new HTMLRewriter().on("body", { element(el) { el.append('<script src="/live.js?v=app36" defer></script>', { html: true }); } }).transform(asset);
    }
    return asset;
  }
  if (!env.DB) return json({ error: "O banco D1 não está conectado." }, 503);
  try {
    await initDb(env.DB);
    if (url.pathname.startsWith("/api/push/")) {
      const route = url.pathname.slice("/api/push/".length);
      const response = await pushRequest(request,env.DB,route,json,readJson);
      if (route === "subscribe" && response.ok) notifyOnPush(env,ctx);
      return response;
    }
    if (url.pathname.startsWith("/api/customer/")) return await accountRequest(request,env.DB,url,json,readJson);
    if (url.pathname === "/api/loja" && request.method === "GET") {
      return whatsappPublic(env,json,await readProfile(env.DB));
    }
    if (url.pathname === "/api/loja/logo" && request.method === "GET") return readLogo(env.DB);
    if (url.pathname === "/api/health" && request.method === "GET") return json({ ok: true, database: "connected" });
    if (url.pathname === "/api/menu" && request.method === "GET") return json(await readCatalog(env.DB));
    const photoRoute = url.pathname.match(/^\/api\/catalog-photo\/([a-z0-9-]+)$/i);
    if (photoRoute && request.method === "GET") {
      const photo = await env.DB.prepare("SELECT data_url FROM product_photos WHERE product_id=?").bind(photoRoute[1]).first();
      if (!photo) return new Response(null, { status: 404 });
      const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photo.data_url);
      if (!match) return new Response(null, { status: 404 });
      return new Response(Uint8Array.from(atob(match[2]), byte => byte.charCodeAt(0)), {
        headers: { "content-type": match[1], "x-content-type-options": "nosniff", "cache-control": "public, max-age=60" }
      });
    }

    if (url.pathname === "/api/orders" && request.method === "POST") {
      const input = await readJson(request);
      const customer = input.customer || {};
      const name = String(customer.name || "").trim().slice(0, 120);
      const phone = normalizePhone(customer.phone);
      const account = await signedInCustomer(request,env.DB);
      if (input.useAccount && !account) return json({error:"Sua sessão expirou. Entre novamente para salvar o pedido no histórico."}, 401);
      if (account && (request.headers.get("origin") !== url.origin || phone !== account.phone)) {
        return json({error:"Use o telefone da conta para finalizar este pedido."}, 400);
      }
      const fulfillment = input.fulfillment === "pickup" ? "pickup" : "delivery";
      let address = fulfillment === "pickup" ? "Retirada no local" : String(input.address || "").trim().slice(0, 240);
      const requested = Array.isArray(input.items) ? input.items : [];
      if (!requested.length || requested.length > 40) return json({error:"Confira os itens da sacola."}, 400);
      const store = await readProfile(env.DB);
      if (!store.acceptingOrders) return json({error:"A loja está fechada para novos pedidos.",closed:true}, 400);
      let deliveryRate;
      if (fulfillment === "delivery" && store.deliveryRates.length) {
        const chosen = neighborhoodKey(input.deliveryNeighborhood);
        deliveryRate = store.deliveryRates.find(rate => rate.active !== false && neighborhoodKey(rate.neighborhood) === chosen);
        if (!deliveryRate) return json({error:"A loja não atende este bairro. Escolha outro endereço ou retire na loja.",deliveryChanged:true},409);
        if (input.deliveryFeeCents !== deliveryRate.cents) {
          return json({error:"A taxa de entrega mudou. Confira o novo valor antes de confirmar.",deliveryChanged:true},409);
        }
        if (address.length >= 5 && !address.split(/[,;–—]/).some(part=>neighborhoodKey(part) === chosen)) {
          address = address.slice(0,155) + " — " + deliveryRate.neighborhood;
        }
      } else if (fulfillment === "delivery" && input.deliveryNeighborhood) {
        return json({error:"As condições de entrega mudaram. Confira o pedido antes de confirmar.",deliveryChanged:true},409);
      }
      await initCatalog(env.DB);
      const ids = [...new Set(requested.flatMap(item => [item?.id,...(Array.isArray(item?.addons) ? item.addons.slice(0,26) : [])])
        .filter(id => typeof id === "string" && id.length <= 80))];
      const { results } = await env.DB.prepare("SELECT id,name,price_cents,active,stock,category FROM catalog WHERE id IN (SELECT value FROM json_each(?))")
        .bind(JSON.stringify(ids)).all();
      const catalog = new Map(results.map(product => [product.id, product]));
      const quantities = new Map();
      const baseQuantities = new Map();
      const items = [];
      for (const item of requested) {
        const id = String(item?.id || "").slice(0, 80), product = catalog.get(id);
        const qty = Number(item?.qty);
        if (!product?.active || toppingGroup(product) || !Number.isInteger(qty) || qty < 1 || qty > 30) {
          return json({error:"Há um item indisponível ou inválido. Revise a sacola."}, 409);
        }
        const baseQty = (baseQuantities.get(id) || 0) + qty;
        if (baseQty > 30) return json({error:"Escolha até 30 unidades de " + product.name + "."},409);
        baseQuantities.set(id,baseQty);
        let configured;
        try { configured = priceItem(item,product,catalog,store.shakeFlavors); }
        catch (error) { return json({error:error.message},409); }
        for (const [stockId,units] of configured.stock) {
          const totalQty = (quantities.get(stockId) || 0) + qty*units;
          const stockItem = catalog.get(stockId);
          if (stockItem.stock !== null && totalQty > stockItem.stock) {
            return json({error:"Estoque insuficiente para " + stockItem.name + "."},409);
          }
          quantities.set(stockId,totalQty);
        }
        if (Math.round(Number(item.price) * 100) !== configured.unitCents) {
          return json({error:"O preço de " + product.name + " mudou. Revise a sacola antes de confirmar."}, 409);
        }
        const itemName = configured.labels[0] === "Base: Cupuaçu" ? product.name.replace(/^Açaí/i,"Cupuaçu") : product.name;
        items.push({id,name:itemName,qty,price:configured.unitCents/100,options:configured.labels});
      }
      const cents = items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.qty, 0);
      const payment = String(input.payment || "Pix na entrega");
      if (name.length < 2 || !/^[1-9]\d{9,10}$/.test(phone) || (fulfillment === "delivery" && address.length < 5) || !items.length || cents <= 0 || cents > 500000) {
        return json({ error: "Confira nome, telefone, endereço e itens do pedido." }, 400);
      }
      if (!["Pix na entrega", "Dinheiro", "Cartão na entrega"].includes(payment)) return json({ error: "Forma de pagamento inválida." }, 400);
      if (cents<store.minimumCents) return json({error:"O subtotal precisa atingir o pedido mínimo anunciado no cardápio."},400);
      const totalCents = cents + (deliveryRate?.cents || 0);
      const id = "SM" + crypto.randomUUID().replace(/-/g,"").slice(0,20).toUpperCase();
      const now = new Date().toISOString();
      const updateStock = [...quantities].map(([productId, qty]) => env.DB.prepare(
        "UPDATE catalog SET stock=CASE WHEN active=0 OR price_cents<>? THEN -1 ELSE stock-? END WHERE id=?"
      ).bind(catalog.get(productId).price_cents, qty, productId));
      try {
        await env.DB.batch([
          env.DB.prepare(`INSERT INTO order_stock_reservations(order_id,quantities)
            SELECT ?,json_group_object(q.key,q.value) FROM json_each(?) q JOIN catalog c ON c.id=q.key WHERE c.stock IS NOT NULL`)
            .bind(id,JSON.stringify(Object.fromEntries(quantities))),
          ...updateStock,
          env.DB.prepare("INSERT INTO customers(phone,name,created_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(phone) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at").bind(phone, name, now, now),
          env.DB.prepare(`INSERT INTO orders(id,customer_phone,customer_name,fulfillment,address,reference,point_json,payment,note,items_json,total_cents,status,created_at,printed_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,CASE WHEN (SELECT json_extract(profile,'$.acceptingOrders') FROM store_profile WHERE slot=1)=0 THEN NULL ELSE ? END,?,NULL)`)
            .bind(id, phone, name, fulfillment, address, String(input.reference || "").slice(0, 200), JSON.stringify(input.point || null), payment, String(input.note || "").slice(0, 500), JSON.stringify(items), totalCents, pendingStatus, now),
          ...(deliveryRate ? [env.DB.prepare("INSERT INTO order_delivery(order_id,neighborhood,fee_cents) VALUES(?,?,?)")
            .bind(id,deliveryRate.neighborhood,deliveryRate.cents)] : []),
          ...(account ? [env.DB.prepare("INSERT INTO customer_order_access(order_id,account_id,created_at) VALUES(?,?,?)").bind(id,account.id,now)] : []),
          ...(input.whatsappConsent === true ? [
            env.DB.prepare("INSERT INTO whatsapp_consent(order_id) VALUES(?)").bind(id),
            enqueueWhatsApp(env.DB,id,pendingStatus)
          ] : [])
        ]);
      } catch (error) {
        if (/NOT NULL constraint failed: orders\.status/i.test(String(error))) {
          return json({error:"A loja está fechada para novos pedidos.",closed:true}, 409);
        }
        if (/CHECK constraint/i.test(String(error))) return json({error:"O estoque ou o preço mudou. Revise a sacola."}, 409);
        throw error;
      }
      if (input.whatsappConsent === true) notifyOnWhatsApp(env,ctx);
      return json({ ok: true, order: { id, createdAt: now, status: pendingStatus, total: totalCents / 100 } }, 201);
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
      if (url.pathname === "/api/admin/push/promotion") {
        const response = await pushRequest(request,env.DB,"promotion",json,readJson,true);
        if (request.method === "POST" && response.ok) notifyOnPush(env,ctx);
        return response;
      }
      if (url.pathname === "/api/admin/whatsapp" && ["GET","POST","PUT"].includes(request.method)) return await whatsappAdmin(request,env,json,readJson);
      if (url.pathname === "/api/admin/store-profile") {
        if (request.method === "GET") return json(await readProfile(env.DB));
        if (request.method === "PUT") return saveProfile(request,env.DB,json,readJson);
      }
      if (url.pathname === "/api/admin/store-availability" && request.method === "PATCH") {
        const {acceptingOrders} = await readJson(request,500);
        if (typeof acceptingOrders !== "boolean") return json({error:"Informe se a loja está aberta."},400);
        return json(await setOrderAvailability(env.DB,acceptingOrders));
      }
      const printResponse = await adminPrint(request, env.DB, url.pathname, json, readJson);
      if (printResponse) return printResponse;
      if (url.pathname === "/api/admin/logout" && request.method === "POST") {
        const token = request.headers.get("authorization").replace(/^Bearer\s+/i, "");
        await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await sha256(token)).run();
        return json({ ok: true });
      }
      if (url.pathname === "/api/admin/catalog" && request.method === "GET") return json(await readCatalog(env.DB, true));
      if (url.pathname === "/api/admin/catalog" && request.method === "PUT") {
        await initCatalog(env.DB);
        const input = await readJson(request, 800000);
        const current = input.id ? await env.DB.prepare("SELECT id,category,icon,tag,stock FROM catalog WHERE id=?")
          .bind(String(input.id)).first() : null;
        if (input.id && !current) return json({error:"Produto não encontrado."}, 404);
        const name = String(input.name || "").trim(), desc = String(input.desc || "").trim();
        const categoryIndex = CATEGORIES.indexOf(input.cat);
        const price = input.priceCents;
        const stock = input.stock ?? null;
        if (!name || name.length > 120 || desc.length > 1000 || categoryIndex < 0 ||
          !Number.isInteger(price) || price < 1 || price > 500000 || typeof input.active !== "boolean" ||
          (stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > 999999))) {
          return json({error:"Confira nome, categoria, preço e estoque."}, 400);
        }
        if (input.photo !== undefined && (typeof input.photo !== "string" || input.photo.length > 700000 ||
          (input.photo !== "" && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(input.photo)))) {
          return json({error:"A foto enviada é inválida ou está muito grande."}, 400);
        }
        const id = current?.id || crypto.randomUUID();
        const icon = current?.category === input.cat ? current.icon : ICONS[categoryIndex] || (input.cat === "Bomboniere" ? "🍬" : "🥤");
        const tag = input.cat === "Promoções" ? current?.tag || "Oferta" : "";
        const now = new Date().toISOString();
        let product;
        if (current && input.stock === undefined) {
          product = env.DB.prepare("UPDATE catalog SET name=?,description=?,category=?,price_cents=?,active=?,icon=?,tag=? WHERE id=?")
            .bind(name, desc, input.cat, price, Number(input.active), icon, tag, id);
        } else {
          product = env.DB.prepare(`INSERT INTO catalog(id,name,description,category,price_cents,active,stock,icon,tag) VALUES(?,?,?,?,?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,category=excluded.category,
            price_cents=excluded.price_cents,active=excluded.active,stock=excluded.stock,icon=excluded.icon,tag=excluded.tag`)
            .bind(id, name, desc, input.cat, price, Number(input.active), stock, icon, tag);
        }
        const updates = [product];
        if (input.photo === "") updates.push(env.DB.prepare("DELETE FROM product_photos WHERE product_id=?").bind(id));
        else if (input.photo) {
          updates.push(env.DB.prepare(`INSERT INTO product_photos(product_id,data_url,updated_at) VALUES(?,?,?)
            ON CONFLICT(product_id) DO UPDATE SET data_url=excluded.data_url,updated_at=excluded.updated_at`)
            .bind(id, input.photo, now));
        }
        await env.DB.batch(updates);
        return json({ ok: true, id });
      }
      if (url.pathname === "/api/admin/catalog/availability" && request.method === "PATCH") {
        const { id, active } = await readJson(request, 5000);
        if (typeof id !== "string" || typeof active !== "boolean") return json({error:"Disponibilidade inválida."}, 400);
        const update = await env.DB.prepare("UPDATE catalog SET active=? WHERE id=?").bind(Number(active), id).run();
        return update.meta.changes ? json({ok:true}) : json({error:"Produto não encontrado."}, 404);
      }
      if (url.pathname === "/api/admin/printers") {
        if (request.method === "GET") {
          const checkedAt = Date.now();
          const devices = await env.DB.prepare("SELECT id,label,names_json,seen_at FROM printer_devices WHERE seen_at > ? ORDER BY label")
            .bind(checkedAt - 90000).all();
          const selection = await env.DB.prepare("SELECT device_id,printer_name,layout FROM printer_selection WHERE slot=1 AND device_id!=''").first();
          return json({ devices: devices.results.map(({ names_json, ...device }) => ({ ...device, names: JSON.parse(names_json) })), selection: selection || null, checkedAt });
        }
        if (request.method === "PUT") {
          const { deviceId, printerName, layout } = await readJson(request, 5000);
          const device = await env.DB.prepare("SELECT names_json FROM printer_devices WHERE id=? AND seen_at>?")
            .bind(String(deviceId || ""), Date.now() - 90000).first();
          if (!device || !JSON.parse(device.names_json).includes(printerName) || !["thermal80", "driver"].includes(layout)) {
            return json({ error: "Selecione uma impressora disponível e o formato do papel." }, 400);
          }
          await env.DB.batch([
            env.DB.prepare(`UPDATE print_jobs SET state='cancelled',finished_at=?,error='A impressora foi trocada. Envie um novo teste.'
              WHERE kind='test' AND state='waiting' AND NOT EXISTS(
                SELECT 1 FROM printer_selection WHERE slot=1 AND device_id=? AND printer_name=? AND layout=?)`)
              .bind(Date.now(), deviceId, printerName, layout),
            env.DB.prepare("INSERT OR REPLACE INTO printer_selection(slot,device_id,printer_name,layout) VALUES(1,?,?,?)")
              .bind(deviceId, printerName, layout)
          ]);
          return json({ ok: true });
        }
        if (request.method === "DELETE") {
          const { deviceId, printerName, layout } = await readJson(request, 5000);
          if (typeof deviceId !== "string" || !deviceId || typeof printerName !== "string" || !printerName || !["thermal80","driver"].includes(layout)) {
            return json({ error: "Impressora selecionada inválida." }, 400);
          }
          // Keep the slot reserved so discovery cannot undo an explicit removal.
          const [cleared] = await env.DB.batch([
            env.DB.prepare("UPDATE printer_selection SET device_id='',printer_name='',layout='driver' WHERE slot=1 AND device_id=? AND printer_name=? AND layout=?")
              .bind(deviceId, printerName, layout),
            env.DB.prepare(`UPDATE print_jobs SET state='cancelled',finished_at=?,error='A impressora foi removida. Envie um novo teste.'
              WHERE kind='test' AND state='waiting' AND EXISTS(SELECT 1 FROM printer_selection WHERE slot=1 AND device_id='')`)
              .bind(Date.now())
          ]);
          if (!cleared.meta.changes) return json({ error: "A impressora selecionada mudou. Atualize a lista e confira a seleção." }, 409);
          return json({ ok: true });
        }
      }
      if (url.pathname === "/api/admin/orders" && request.method === "GET") {
        return json(await listAdminOrders(env.DB,url.searchParams));
      }
      if (url.pathname === "/api/admin/order-decision" && request.method === "POST") {
        const { id, accept } = await readJson(request, 5000);
        if (typeof id !== "string" || typeof accept !== "boolean") return json({error:"Informe o pedido e a decisão."},400);
        const next = accept ? "Recebido" : refusedStatus;
        const statements = [];
        if (!accept) statements.push(env.DB.prepare(`UPDATE catalog SET stock=stock+(
          SELECT q.value FROM order_stock_reservations r,json_each(r.quantities) q WHERE r.order_id=? AND q.key=catalog.id)
          WHERE stock IS NOT NULL AND id IN (
            SELECT q.key FROM order_stock_reservations r,json_each(r.quantities) q
            JOIN orders o ON o.id=r.order_id WHERE r.order_id=? AND o.status=?)`).bind(id,id,pendingStatus));
        statements.push(
          env.DB.prepare("DELETE FROM order_stock_reservations WHERE order_id=? AND EXISTS(SELECT 1 FROM orders WHERE id=? AND status=?)")
            .bind(id,id,pendingStatus),
          env.DB.prepare("UPDATE orders SET status=? WHERE id=? AND status=?").bind(next,id,pendingStatus)
        );
        const results = await env.DB.batch(statements);
        if (!results.at(-1).meta.changes) return json({error:"Este pedido já foi analisado. Atualize a lista."},409);
        notifyOnPush(env,ctx);
        return json({ok:true,status:next});
      }
      if (url.pathname === "/api/admin/status" && request.method === "PATCH") {
        const input = await readJson(request, 5000);
        if (!ORDER_STATUSES.includes(input.status)) return json({ error: "Status inválido." }, 400);
        const id = String(input.id || "");
        const update = env.DB.prepare("UPDATE orders SET status=? WHERE id=? AND status NOT IN (?,?)").bind(input.status, id,pendingStatus,refusedStatus);
        let result;
        if (Object.hasOwn(messageStages,input.status)) {
          [,result] = await env.DB.batch([enqueueWhatsApp(env.DB,id,input.status,true),update]);
          notifyOnWhatsApp(env,ctx);
        } else {
          result = input.status === "Cancelado" ? (await env.DB.batch([
          update, env.DB.prepare("UPDATE print_jobs SET state='cancelled' WHERE order_id=? AND state='waiting'").bind(id)
          ]))[0] : await update.run();
        }
        if (!result.meta.changes) return json({error:"Aceite ou recuse o pedido pendente antes de mudar o status."},409);
        notifyOnPush(env,ctx);
        return json({ok:true});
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
    if (url.pathname.startsWith("/api/print/")) {
      if (!env.PRINTER_TOKEN || request.headers.get("authorization") !== "Bearer " + env.PRINTER_TOKEN) {
        return json({error:"Impressora não autorizada."}, 401);
      }
      const printResponse = await agentPrint(request, env.DB, url.pathname, json, readJson);
      if (printResponse) return printResponse;
    }
    if (url.pathname === "/api/print/device" && request.method === "POST") {
      if (!env.PRINTER_TOKEN || request.headers.get("authorization") !== "Bearer " + env.PRINTER_TOKEN) {
        return json({ error: "Impressora não autorizada." }, 401);
      }
      const { id, label, names, version, preferred } = await readJson(request, 32000);
      if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id) || !Array.isArray(names)) {
        return json({ error: "Dispositivo inválido." }, 400);
      }
      const printers = [...new Set(names.filter(name => typeof name === "string" && name.length > 0 && name.length <= 256))].slice(0, 80);
      const now = Date.now();
      const updates = [env.DB.prepare("INSERT OR REPLACE INTO printer_devices(id,label,names_json,seen_at) VALUES(?,?,?,?)")
        .bind(id, String(label || "Computador da loja").slice(0, 100), JSON.stringify(printers), now)];
      if (version === 2 || version === 3) {
        updates.push(env.DB.prepare("INSERT OR REPLACE INTO print_agents(device_id,seen_at) VALUES(?,?)").bind(id, now));
      }
      if (version === 3 && printers.includes(preferred?.name) && ["thermal80","driver"].includes(preferred.layout)) {
        updates.push(env.DB.prepare("INSERT OR IGNORE INTO printer_selection(slot,device_id,printer_name,layout) VALUES(1,?,?,?)")
          .bind(id, preferred.name, preferred.layout));
      }
      await env.DB.batch(updates);
      const selection = await env.DB.prepare("SELECT printer_name,layout FROM printer_selection WHERE slot=1 AND device_id=?").bind(id).first();
      return json({ selection: selection && printers.includes(selection.printer_name) ? selection : null });
    }
    if (url.pathname === "/api/print/orders" && request.method === "GET") {
      if (!env.PRINTER_TOKEN || request.headers.get("authorization") !== "Bearer " + env.PRINTER_TOKEN) return json({ error: "Impressora não autorizada." }, 401);
      const settings = await env.DB.prepare("SELECT enabled FROM print_options WHERE slot=1").first();
      if (settings?.enabled === 0) return json([]);
      const rows = await env.DB.prepare("SELECT * FROM orders WHERE printed_at IS NULL AND status NOT IN ('Cancelado',?,?) AND NOT EXISTS (SELECT 1 FROM print_jobs WHERE order_id=orders.id) ORDER BY created_at LIMIT 10").bind(pendingStatus,refusedStatus).all();
      return json((rows.results || []).map(row => ({
        id: row.id, createdAt: row.created_at, total: row.total_cents / 100,
        customer: { name: row.customer_name, phone: row.customer_phone }, fulfillment: row.fulfillment,
        address: row.address, reference: row.reference, payment: row.payment, note: row.note, items: JSON.parse(row.items_json)
      })));
    }
    if (url.pathname === "/api/print/ack" && request.method === "POST") {
      if (!env.PRINTER_TOKEN || request.headers.get("authorization") !== "Bearer " + env.PRINTER_TOKEN) return json({ error: "Impressora não autorizada." }, 401);
      const input = await readJson(request, 5000);
      await env.DB.prepare("UPDATE orders SET printed_at=? WHERE id=? AND printed_at IS NULL AND status NOT IN (?,?)").bind(new Date().toISOString(), String(input.id || ""),pendingStatus,refusedStatus).run();
      return json({ ok: true });
    }
    return json({ error: "Rota não encontrada." }, 404);
  } catch (error) {
    return json({ error: error && error.message ? error.message : "Erro interno." }, 500);
  }
}
export default {
  fetch:fetchHandler,
  async scheduled(controller,env) {
    if (!env.DB) return;
    await env.DB.batch([...whatsappSchema(env.DB),...pushSchema(env.DB)]);
    await Promise.all([deliverWhatsApp(env,10),runPush(env)]);
  }
};
