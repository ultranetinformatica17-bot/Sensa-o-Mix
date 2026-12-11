const cookieName = "__Host-sm_customer";
const deviceCookie = "__Host-sm_device";
const sessionSeconds = 30 * 24 * 60 * 60;
const deviceSeconds = 180 * 24 * 60 * 60;
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
const hash = async value => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const randomHex = length => hex(crypto.getRandomValues(new Uint8Array(length)));

export function normalizePhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.startsWith("55") && (digits.length === 12 || digits.length === 13) ? digits.slice(2) : digits;
}

async function initAccounts(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS customer_accounts(id TEXT PRIMARY KEY,phone TEXT UNIQUE NOT NULL,name TEXT NOT NULL,salt TEXT NOT NULL,verifier TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS customer_sessions(token_hash TEXT PRIMARY KEY,account_id TEXT NOT NULL,expires_at INTEGER NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS customer_sessions_expiry ON customer_sessions(expires_at)"),
    db.prepare("CREATE TABLE IF NOT EXISTS customer_devices(token_hash TEXT PRIMARY KEY,account_id TEXT NOT NULL,expires_at INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS customer_pairing(account_id TEXT PRIMARY KEY,token_hash TEXT NOT NULL,expires_at INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS customer_order_access(order_id TEXT PRIMARY KEY,account_id TEXT NOT NULL,created_at TEXT NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS customer_order_history ON customer_order_access(account_id,created_at DESC,order_id DESC)"),
    db.prepare("CREATE TABLE IF NOT EXISTS customer_auth_rate(key TEXT PRIMARY KEY,bucket INTEGER NOT NULL,attempts INTEGER NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS customer_auth_rate_bucket ON customer_auth_rate(bucket)")
  ]);
}

function cookieToken(request, name = cookieName) {
  const value = (request.headers.get("cookie") || "").split(";").map(part => part.trim()).find(part => part.startsWith(name + "="))?.slice(name.length+1);
  return /^[0-9a-f]{64}$/.test(value || "") ? value : "";
}

export async function signedInCustomer(request, db, initialized = false) {
  const token = cookieToken(request);
  if (!token) return null;
  if (!initialized) await initAccounts(db);
  return await db.prepare(`SELECT a.id,a.name,a.phone FROM customer_sessions s
    JOIN customer_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>?`)
    .bind(await hash(token), Date.now()).first() || null;
}

function withCookie(response, token, seconds, name = cookieName) {
  response.headers.append("set-cookie", `${name}=${token}; Max-Age=${seconds}; Path=/; Secure; HttpOnly; SameSite=Lax`);
  return response;
}

async function rememberDevice(request, db, accountId, response) {
  const previous = cookieToken(request, deviceCookie);
  const token = randomHex(32);
  const now = Date.now();
  const statements = [
    db.prepare("DELETE FROM customer_devices WHERE expires_at<=?").bind(now),
    db.prepare("INSERT INTO customer_devices(token_hash,account_id,expires_at) VALUES(?,?,?)")
      .bind(await hash(token),accountId,now+deviceSeconds*1000)
  ];
  if (previous) statements.push(db.prepare("DELETE FROM customer_devices WHERE token_hash=?").bind(await hash(previous)));
  await db.batch(statements);
  return withCookie(response,token,deviceSeconds,deviceCookie);
}

async function createSession(request, db, customer, json) {
  const token = randomHex(32);
  const now = Date.now();
  const previous = cookieToken(request);
  const statements = [
    db.prepare("DELETE FROM customer_sessions WHERE expires_at<=?").bind(now),
    db.prepare("INSERT INTO customer_sessions(token_hash,account_id,expires_at) VALUES(?,?,?)")
      .bind(await hash(token), customer.id, now + sessionSeconds * 1000)
  ];
  if (previous) statements.push(db.prepare("DELETE FROM customer_sessions WHERE token_hash=?").bind(await hash(previous)));
  await db.batch(statements);
  return withCookie(json({customer:{name:customer.name,phone:customer.phone}}), token, sessionSeconds);
}

async function verifier(proof, salt) {
  // The browser first derives the proof with 600,000 rounds per normalized phone.
  // The Worker adds a separate random salt and a second, independent derivation.
  const key = await crypto.subtle.importKey("raw", encoder.encode(proof), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({
    name:"PBKDF2", hash:"SHA-256", salt:encoder.encode(salt), iterations:24000
  }, key, 256));
}

function sameValue(expected, supplied) {
  let diff = expected.length ^ supplied.length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return diff === 0;
}

async function allowedAttempt(request, db, action, phone) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  const bucket = Math.floor(Date.now() / (15 * 60_000));
  const keys = await Promise.all([hash(action + ":ip:" + ip), hash(action + ":phone:" + phone)]);
  const updates = keys.map(key => db.prepare(`INSERT INTO customer_auth_rate(key,bucket,attempts) VALUES(?,?,1)
    ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN bucket=excluded.bucket THEN min(attempts+1,10000) ELSE 1 END,
    bucket=excluded.bucket RETURNING attempts`).bind(key,bucket));
  const [byIp, byPhone] = await db.batch([
    ...updates, db.prepare("DELETE FROM customer_auth_rate WHERE bucket<?").bind(bucket-4)
  ]);
  return byIp.results[0].attempts <= (action === "register" ? 8 : 25) && byPhone.results[0].attempts <= 8;
}

export async function accountRequest(request, db, url, json, readJson) {
  const route = url.pathname.slice("/api/customer/".length);
  if (request.method === "POST") {
    if (request.headers.get("origin") !== url.origin ||
        !request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
      return json({error:"Origem da solicitação inválida."}, 403);
    }
  }
  await initAccounts(db);
  if (route === "session" && request.method === "GET") {
    const customer = await signedInCustomer(request, db, true);
    if (!customer) return json({customer:null});
    const address = await db.prepare(`SELECT o.address,o.reference FROM customer_order_access a JOIN orders o ON o.id=a.order_id
      WHERE a.account_id=? AND o.fulfillment='delivery' AND o.status NOT IN ('Cancelado','Recusado')
      ORDER BY a.created_at DESC LIMIT 1`).bind(customer.id).first();
    return json({customer:{name:customer.name,phone:customer.phone,...address}});
  }
  if (route === "logout" && request.method === "POST") {
    const token = cookieToken(request);
    const {forget} = await readJson(request,1000);
    const device = cookieToken(request,deviceCookie);
    if (token) await db.prepare("DELETE FROM customer_sessions WHERE token_hash=?").bind(await hash(token)).run();
    const response = withCookie(json({ok:true}), "", 0);
    if (forget && device) {
      await db.prepare("DELETE FROM customer_devices WHERE token_hash=?").bind(await hash(device)).run();
      return withCookie(response,"",0,deviceCookie);
    }
    return response;
  }
  if (route === "pairing" && request.method === "POST") {
    const customer = await signedInCustomer(request,db,true);
    if (!customer) return json({error:"Entre na sua conta primeiro."},401);
    const code = randomHex(12);
    await db.prepare(`INSERT INTO customer_pairing(account_id,token_hash,expires_at) VALUES(?,?,?)
      ON CONFLICT(account_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at`)
      .bind(customer.id,await hash(code),Date.now()+10*60_000).run();
    return json({code});
  }
  if ((route === "register" || route === "login") && request.method === "POST") {
    const input = await readJson(request, 4000);
    const phone = normalizePhone(input.phone), proof = String(input.proof ?? ""), code = String(input.code ?? "").trim().toLowerCase();
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!/^[1-9]\d{9,10}$/.test(phone) ||
        (route === "register" && (name.length < 2 || name.length > 120))) {
      return json({error:"Confira os dados e o telefone com DDD."}, 400);
    }
    if (!await allowedAttempt(request, db, route, phone)) return json({error:"Muitas tentativas. Aguarde alguns minutos e tente novamente."}, 429);
    if (route === "register") {
      const customer = {id:crypto.randomUUID(),phone,name};
      const result = await db.prepare("INSERT OR IGNORE INTO customer_accounts(id,phone,name,salt,verifier) VALUES(?,?,?,?,?)")
        .bind(customer.id,phone,name,"","").run();
      if (!result.meta.changes) return json({error:"Não foi possível criar a conta. Se você já se cadastrou, escolha Entrar."}, 409);
      return rememberDevice(request,db,customer.id,await createSession(request,db,customer,json));
    }
    const device = cookieToken(request,deviceCookie);
    const trusted = device && await db.prepare(`SELECT a.id,a.phone,a.name FROM customer_devices d JOIN customer_accounts a ON a.id=d.account_id
      WHERE d.token_hash=? AND d.expires_at>? AND a.phone=?`).bind(await hash(device),Date.now(),phone).first();
    if (trusted) return rememberDevice(request,db,trusted.id,await createSession(request,db,trusted,json));
    const customer = await db.prepare("SELECT id,phone,name,salt,verifier FROM customer_accounts WHERE phone=?").bind(phone).first();
    if (customer && /^[a-f0-9]{24}$/.test(code)) {
      const used = await db.prepare("DELETE FROM customer_pairing WHERE account_id=? AND token_hash=? AND expires_at>?")
        .bind(customer.id,await hash(code),Date.now()).run();
      if (used.meta.changes) return rememberDevice(request,db,customer.id,await createSession(request,db,customer,json));
    }
    if (/^[a-f0-9]{64}$/.test(proof)) {
      const actual = await verifier(proof,customer?.salt || "00000000000000000000000000000000");
      if (customer?.verifier && sameValue(actual,customer.verifier)) {
        return rememberDevice(request,db,customer.id,await createSession(request,db,customer,json));
      }
    }
    return json({error:"Para entrar neste aparelho, use um código gerado na sua conta em outro aparelho.",requiresDevice:true},401);
  }
  if (route === "remember" && request.method === "POST") {
    const customer = await signedInCustomer(request,db,true);
    if (!customer) return json({error:"Entre na sua conta primeiro."},401);
    return rememberDevice(request,db,customer.id,json({ok:true}));
  }
  if (route === "orders" && request.method === "GET") {
    const customer = await signedInCustomer(request, db, true);
    if (!customer) return json({error:"Entre na sua conta para ver seus pedidos."}, 401);
    const page = Number(url.searchParams.get("pagina") || "1");
    if (!Number.isInteger(page) || page < 1 || page > 1000) return json({error:"Página inválida."}, 400);
    const mode = url.searchParams.get("tipo") === "historico" ? "history" : "active";
    const filter = mode === "history" ? "IN" : "NOT IN";
    const {results} = await db.prepare(`SELECT o.id,o.status,o.total_cents,o.fulfillment,o.items_json,o.created_at
      FROM customer_order_access a JOIN orders o ON o.id=a.order_id
      WHERE a.account_id=? AND o.status ${filter} ('Entregue','Cancelado','Recusado')
      ORDER BY a.created_at DESC,a.order_id DESC LIMIT 16 OFFSET ?`).bind(customer.id,(page-1)*15).all();
    return json({hasMore:results.length>15,orders:results.slice(0,15).map(row => ({
      id:row.id,status:row.status,total:row.total_cents/100,fulfillment:row.fulfillment,createdAt:row.created_at,
      items:JSON.parse(row.items_json).map(item => ({name:item.name,qty:item.qty,options:item.options || []}))
    }))});
  }
  return json({error:"Rota da conta não encontrada."}, 404);
}
