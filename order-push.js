const encoder = new TextEncoder();
const hour = 3600000;
const ttl = 6 * hour;
const statuses = {
  "Aguardando confirmação": "Pedido enviado. Aguardando a confirmação da loja.",
  Recebido: "A loja aceitou seu pedido.",
  "Em preparo": "Seu pedido está em preparo.",
  "Pronto para retirada": "Seu pedido está pronto para retirada.",
  "Saiu para entrega": "Seu pedido saiu para entrega.",
  Entregue: "Seu pedido foi entregue. Obrigado pela preferência!",
  Recusado: "A loja não conseguiu aceitar seu pedido.",
  Cancelado: "Seu pedido foi cancelado."
};

export function pushSchema(db) {
  return [
    db.prepare("CREATE TABLE IF NOT EXISTS push_key(slot INTEGER PRIMARY KEY, public_key TEXT NOT NULL, private_key TEXT NOT NULL)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS push_devices(endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL,
      auth TEXT NOT NULL, promotions INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS push_watches(order_id TEXT NOT NULL, endpoint TEXT NOT NULL,
      PRIMARY KEY (order_id,endpoint))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS push_outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL,
      order_id TEXT, status TEXT, message TEXT, created_at INTEGER NOT NULL, due_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, claim TEXT)`),
    db.prepare("CREATE INDEX IF NOT EXISTS push_outbox_due ON push_outbox(due_at,id)"),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS push_status_changed AFTER UPDATE OF status ON orders
      WHEN OLD.status<>NEW.status BEGIN
        INSERT INTO push_outbox(endpoint,order_id,status,created_at,due_at)
        SELECT endpoint,NEW.id,NEW.status,unixepoch()*1000,unixepoch()*1000 FROM push_watches WHERE order_id=NEW.id;
      END`),
    db.prepare(`CREATE TRIGGER IF NOT EXISTS push_watch_added AFTER INSERT ON push_watches BEGIN
      INSERT INTO push_outbox(endpoint,order_id,status,created_at,due_at)
      SELECT NEW.endpoint,id,status,unixepoch()*1000,unixepoch()*1000 FROM orders WHERE id=NEW.order_id;
    END`)
  ];
}

function b64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
function from64(value) {
  return Uint8Array.from(atob(value.replaceAll("-","+").replaceAll("_","/")), char => char.charCodeAt(0));
}
function join(...parts) {
  const result = new Uint8Array(parts.reduce((size,part) => size + part.byteLength,0));
  let offset = 0;
  for (const part of parts) { result.set(new Uint8Array(part),offset); offset += part.byteLength; }
  return result;
}
function endpointUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) return null;
  const host = url.hostname;
  if (host === "fcm.googleapis.com" && /^\/(fcm\/send|wp)\/.+/.test(url.pathname)) return url;
  if (host === "updates.push.services.mozilla.com" && url.pathname.startsWith("/wpush/")) return url;
  if (host === "web.push.apple.com" || host.endsWith(".web.push.apple.com")) return url;
  if (host === "wns.windows.com" || host.endsWith(".notify.windows.com")) return url;
  return null;
}

async function serverKey(db) {
  const select = db.prepare("SELECT * FROM push_key WHERE slot=1");
  let row = await select.first();
  if (row) return row;
  const keys = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const raw = await crypto.subtle.exportKey("raw",keys.publicKey);
  const privateKey = await crypto.subtle.exportKey("jwk",keys.privateKey);
  await db.prepare("INSERT OR IGNORE INTO push_key VALUES(1,?,?)").bind(b64(raw),JSON.stringify(privateKey)).run();
  return select.first();
}

async function hkdf(ikm,salt,info,length) {
  const key = await crypto.subtle.importKey("raw",ikm,"HKDF",false,["deriveBits"]);
  return crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},key,length * 8);
}

async function encryptMessage(text, device) {
  const clientRaw = from64(device.p256dh);
  const client = await crypto.subtle.importKey("raw",clientRaw,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const sender = await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const senderRaw = new Uint8Array(await crypto.subtle.exportKey("raw",sender.publicKey));
  const secret = await crypto.subtle.deriveBits({name:"ECDH",public:client},sender.privateKey,256);
  const context = join(encoder.encode("WebPush: info\0"),clientRaw,senderRaw);
  const ikm = await hkdf(secret,from64(device.auth),context,32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw",
    await hkdf(ikm,salt,encoder.encode("Content-Encoding: aes128gcm\0"),16),"AES-GCM",false,["encrypt"]);
  const iv = await hkdf(ikm,salt,encoder.encode("Content-Encoding: nonce\0"),12);
  const message = await crypto.subtle.encrypt({name:"AES-GCM",iv},key,join(encoder.encode(text),Uint8Array.of(2)));
  return join(salt,Uint8Array.of(0,0,16,0,senderRaw.length),senderRaw,message);
}

async function sendPush(device, message, publicKey, key) {
  const endpoint = endpointUrl(device.endpoint);
  if (!endpoint) return 410;
  const payload = {aud:endpoint.origin,exp:Math.floor(Date.now()/1000)+hour/1000,sub:"mailto:ultranetinformatica17@gmail.com"};
  const unsigned = b64(encoder.encode('{"typ":"JWT","alg":"ES256"}')) + "." + b64(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,encoder.encode(unsigned));
  const token = unsigned + "." + b64(signature);
  const response = await fetch(endpoint, {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(8000),
    headers:{Authorization:`vapid t=${token}, k=${publicKey}`,TTL:String(ttl/1000),
      "Content-Encoding":"aes128gcm","Content-Type":"application/octet-stream"},
    body:await encryptMessage(JSON.stringify(message),device)
  });
  return response.status;
}

export async function pushRequest(request, db, route, reply, readJson, admin = false) {
  if (route === "key" && request.method === "GET") {
    return reply({publicKey:(await serverKey(db)).public_key});
  }
  if (admin && route === "promotion") {
    if (request.method === "GET") {
      const {total} = await db.prepare("SELECT COUNT(*) AS total FROM push_devices WHERE promotions=1").first();
      return reply({total});
    }
    if (request.method !== "POST") return reply({error:"Método inválido."},405);
    const {message:input} = await readJson(request,2000);
    const message = typeof input === "string" ? input.trim().slice(0,160) : "";
    if (!message) return reply({error:"Escreva a mensagem da promoção."},400);
    const now = Date.now();
    const result = await db.prepare(`INSERT INTO push_outbox(endpoint,message,created_at,due_at)
      SELECT endpoint,?,?,? FROM push_devices WHERE promotions=1`).bind(message,now,now).run();
    return reply({queued:result.meta.changes});
  }
  if (route !== "subscribe" || request.method !== "POST") return reply({error:"Rota não encontrada."},404);
  if (request.headers.get("Origin") !== new URL(request.url).origin) return reply({error:"Abra o cardápio para continuar."},403);
  const {subscription,orderId,promotions,unsubscribe} = await readJson(request,6000);
  const endpoint = endpointUrl(subscription?.endpoint)?.href;
  const {p256dh,auth} = subscription?.keys || {};
  if (!endpoint || typeof p256dh !== "string" || typeof auth !== "string" ||
    !/^[A-Za-z0-9_-]{87}$/.test(p256dh) || !/^[A-Za-z0-9_-]{22}$/.test(auth)) {
    return reply({error:"Este navegador não tem uma assinatura de notificações válida."},400);
  }
  const now = Date.now();
  if (unsubscribe === true) {
    const match = "endpoint=? AND EXISTS(SELECT 1 FROM push_devices WHERE endpoint=? AND auth=? AND p256dh=?)";
    await db.batch([
      db.prepare("DELETE FROM push_outbox WHERE " + match).bind(endpoint,endpoint,auth,p256dh),
      db.prepare("DELETE FROM push_watches WHERE " + match).bind(endpoint,endpoint,auth,p256dh),
      db.prepare("DELETE FROM push_devices WHERE endpoint=? AND auth=? AND p256dh=?").bind(endpoint,auth,p256dh)
    ]);
    return reply({ok:true});
  }
  const changes = [db.prepare(`INSERT INTO push_devices(endpoint,p256dh,auth,promotions,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET promotions=coalesce(?,push_devices.promotions),updated_at=excluded.updated_at
    WHERE push_devices.auth=excluded.auth AND push_devices.p256dh=excluded.p256dh`)
    .bind(endpoint,p256dh,auth,Number(promotions === true),now,typeof promotions === "boolean" ? Number(promotions) : null)];
  if (typeof orderId === "string" && /^SM[A-F0-9]{20}$/.test(orderId)) {
    changes.push(db.prepare(`INSERT OR IGNORE INTO push_watches(order_id,endpoint)
      SELECT o.id,d.endpoint FROM orders o JOIN push_devices d ON d.endpoint=?
      WHERE o.id=? AND o.created_at>=? AND d.auth=? AND d.p256dh=? LIMIT 1`)
      .bind(endpoint,orderId,new Date(now-7*24*hour).toISOString(),auth,p256dh));
  }
  const [device] = await db.batch(changes);
  if (!device.meta.changes) return reply({error:"Ative as notificações novamente neste aparelho."},409);
  return reply({ok:true});
}

export async function deliverPush(db, storeName, count = 10) {
  const now = Date.now();
  await db.prepare("DELETE FROM push_outbox WHERE created_at<?").bind(now-ttl).run();
  const claim = crypto.randomUUID();
  const claimed = await db.prepare(`UPDATE push_outbox SET claim=?,due_at=?,attempts=attempts+1 WHERE id IN (
    SELECT id FROM push_outbox WHERE due_at<=? ORDER BY id LIMIT ?) RETURNING *`)
    .bind(claim,now+2*60000,now,count).all();
  if (!claimed.results.length) return;
  const stored = await serverKey(db);
  const key = await crypto.subtle.importKey("jwk",JSON.parse(stored.private_key),{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  await Promise.all(claimed.results.map(async job => {
    const device = await db.prepare("SELECT * FROM push_devices WHERE endpoint=?").bind(job.endpoint).first();
    const remove = () => db.prepare("DELETE FROM push_outbox WHERE id=? AND claim=?").bind(job.id,claim).run();
    if (!device || (!job.order_id && !device.promotions)) return remove();
    const message = {title:storeName,body:job.message || statuses[job.status] || "Seu pedido foi atualizado.",
      orderId:job.order_id,tag:job.order_id ? job.order_id + "-" + job.id : "promocao-" + job.id};
    let status = 0;
    try { status = await sendPush(device,message,stored.public_key,key); } catch { /* Retry transient connection failures. */ }
    if (status === 404 || status === 410) {
      await db.batch([
        db.prepare("DELETE FROM push_watches WHERE endpoint=?").bind(job.endpoint),
        db.prepare("DELETE FROM push_devices WHERE endpoint=?").bind(job.endpoint),
        db.prepare("DELETE FROM push_outbox WHERE endpoint=?").bind(job.endpoint)
      ]);
    } else if ((status >= 200 && status < 300) || (status >= 400 && status < 500 && status !== 429) || job.attempts >= 5) {
      await remove();
    } else {
      await db.prepare("UPDATE push_outbox SET claim=NULL,due_at=? WHERE id=? AND claim=?")
        .bind(now + Math.min(hour,60000*2**job.attempts),job.id,claim).run();
    }
  }));
}
