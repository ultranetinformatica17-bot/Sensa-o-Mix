import { normalizePhone } from "./customer-accounts.js";

export const messageStages = { "Aguardando confirmação":"received", "Recebido":"received", "Em preparo":"preparing", "Saiu para entrega":"outgoing", "Entregue":"delivered" };
const defaults = {
  enabled:false, welcome:"Bem-vindo à Sensação Mix!",
  received:"sensacao_pedido_confirmacao", preparing:"sensacao_pedido_preparo", outgoing:"sensacao_pedido_entrega",
  delivered:"sensacao_pedido_finalizado", trackingButton:true
};
const validPhoneId = value => typeof value === "string" && /^\d{5,30}$/.test(value);
const graph = "https://graph.facebook.com/v27.0/";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encodeBytes = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decodeBytes = value => Uint8Array.from(atob(value),character=>character.charCodeAt(0));

async function connectionKey(env, dedicated) {
  const secret = dedicated ? env.WHATSAPP_VAULT_KEY :
    env.ADMIN_PASSWORD && env.PRINTER_TOKEN && JSON.stringify([env.ADMIN_PASSWORD,env.PRINTER_TOKEN]);
  if (!secret) return null;
  const material = await crypto.subtle.importKey("raw",encoder.encode(secret),"HKDF",false,["deriveKey"]);
  return crypto.subtle.deriveKey({
    name:"HKDF",hash:"SHA-256",salt:encoder.encode("sensacao-mix/whatsapp/credentials/v1"),
    info:encoder.encode("meta-access-token")
  },material,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}

async function savedConnection(env) {
  return env.DB.prepare("SELECT phone_id,display_phone,ciphertext,iv,dedicated FROM whatsapp_connection WHERE slot=1").first();
}

async function credentials(env, row) {
  if (row) {
    try {
      const key = await connectionKey(env,!!row.dedicated);
      if (!key) return null;
      const plaintext = await crypto.subtle.decrypt({
        name:"AES-GCM",iv:decodeBytes(row.iv),additionalData:encoder.encode(row.phone_id)
      },key,decodeBytes(row.ciphertext));
      return {token:decoder.decode(plaintext),id:row.phone_id};
    } catch { return null; }
  }
  if (env.WHATSAPP_TOKEN && validPhoneId(env.WHATSAPP_PHONE_NUMBER_ID)) {
    return {token:env.WHATSAPP_TOKEN,id:env.WHATSAPP_PHONE_NUMBER_ID};
  }
  return null;
}

export function whatsappSchema(db) {
  return [
    db.prepare("CREATE TABLE IF NOT EXISTS whatsapp_settings(slot INTEGER PRIMARY KEY, config TEXT NOT NULL)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS whatsapp_connection(slot INTEGER PRIMARY KEY,
      phone_id TEXT NOT NULL, display_phone TEXT NOT NULL, ciphertext TEXT NOT NULL, iv TEXT NOT NULL, dedicated INTEGER NOT NULL)`),
    db.prepare("CREATE TABLE IF NOT EXISTS whatsapp_consent(order_id TEXT PRIMARY KEY)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS whatsapp_outbox(order_id TEXT NOT NULL,stage TEXT NOT NULL, state TEXT NOT NULL,
       created_at INTEGER NOT NULL,next_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0, detail TEXT,
       PRIMARY KEY(order_id,stage))`),
    db.prepare("CREATE INDEX IF NOT EXISTS whatsapp_due ON whatsapp_outbox(state,next_at)")
  ];
}

async function settings(db) {
  const row = await db.prepare("SELECT config FROM whatsapp_settings WHERE slot=1").first();
  return row ? {...defaults,trackingButton:false,...JSON.parse(row.config)} : {...defaults};
}

export async function whatsappPublic(env, json, profile) {
  const config = await settings(env.DB);
  const welcome = profile.name !== "Sensação Mix" && config.welcome === defaults.welcome
    ? "Bem-vindo à " + profile.name + "!" : config.welcome;
  return json({...profile,welcome, available:config.enabled && !!await credentials(env,await savedConnection(env))});
}

async function connectWhatsApp(request, env, json, readJson) {
  const { token: inputToken, phoneId } = await readJson(request,6000);
  const token = typeof inputToken === "string" ? inputToken.trim() : "";
  if (!/^[A-Za-z0-9._~+/=-]{20,4096}$/.test(token)) {
    return json({error:"Cole o token de acesso do WhatsApp da Meta."},400);
  }
  const row = await savedConnection(env);
  const id = phoneId || row?.phone_id || env.WHATSAPP_PHONE_NUMBER_ID;
  if (!validPhoneId(id)) return json({error:"Informe o ID do número de telefone que aparece na Meta."},400);
  const dedicated = !!env.WHATSAPP_VAULT_KEY;
  const key = await connectionKey(env,dedicated);
  if (!key) return json({error:"O painel ainda não tem proteção para guardar o token. A conexão não foi alterada."},503);
  let response, data;
  try {
    response = await fetch(graph + id + "?fields=id,display_phone_number",{
      headers:{authorization:"Bearer " + token},signal:AbortSignal.timeout(8000),redirect:"error"
    });
    data = await response.json();
  } catch { return json({error:"Não foi possível consultar a Meta agora. Tente novamente."},502); }
  if (!response.ok || data?.id !== id || typeof data?.display_phone_number !== "string" || !data.display_phone_number.trim()) {
    const message = data?.error?.code === 190 ? "A Meta recusou o token. Confira se ele ainda está válido." :
      "A Meta não confirmou o número. Confira o ID e as permissões do token para esse WhatsApp.";
    return json({error:message},422);
  }
  const display = data.display_phone_number.trim().slice(0,60);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(id)},key,encoder.encode(token));
  await env.DB.prepare(`INSERT OR REPLACE INTO whatsapp_connection(slot,phone_id,display_phone,ciphertext,iv,dedicated)
    VALUES(1,?,?,?,?,?)`).bind(id,display,encodeBytes(encrypted),encodeBytes(iv),Number(dedicated)).run();
  return json({ok:true,phoneId:id,displayPhone:display});
}

export async function whatsappAdmin(request, env, json, readJson) {
  const db = env.DB;
  if (request.method === "POST") return connectWhatsApp(request,env,json,readJson);
  if (request.method === "GET") {
    const [config,outbox,connection] = await Promise.all([
      settings(db),
      db.prepare(`SELECT order_id,stage,state,detail,created_at FROM whatsapp_outbox
        ORDER BY created_at DESC,rowid DESC LIMIT 25`).all(),
      savedConnection(env)
    ]);
    return json({config,connected:!!await credentials(env,connection),phoneId:connection?.phone_id ||
      (validPhoneId(env.WHATSAPP_PHONE_NUMBER_ID) ? env.WHATSAPP_PHONE_NUMBER_ID : ""),
      displayPhone:connection?.display_phone || "",activity:outbox.results});
  }
  if (request.method === "PUT") {
    const input = await readJson(request,4000);
    const welcome = typeof input.welcome === "string" ? input.welcome.trim() : "";
    const keys = ["received","preparing","outgoing"];
    const previous = await settings(db);
    const delivered = input.delivered ?? previous.delivered;
    const trackingButton = input.trackingButton ?? (input.received === previous.received && previous.trackingButton);
    if (!welcome || welcome.length > 120 || typeof input.enabled !== "boolean" ||
        !keys.every(key => typeof input[key] === "string" && /^[a-z0-9_]{1,100}$/.test(input[key])) ||
        typeof delivered !== "string" || !/^[a-z0-9_]{1,100}$/.test(delivered) || typeof trackingButton !== "boolean") {
      return json({error:"Informe a saudação e os nomes dos modelos, usando letras minúsculas, números e sublinhados."},400);
    }
    if (input.enabled && !await credentials(env,await savedConnection(env))) {
      return json({error:"Conecte seu número da Meta neste painel antes de ativar os envios."},409);
    }
    const config = {enabled:input.enabled,welcome,received:input.received,preparing:input.preparing,outgoing:input.outgoing,delivered,trackingButton};
    await db.prepare("INSERT OR REPLACE INTO whatsapp_settings(slot,config) VALUES(1,?)").bind(JSON.stringify(config)).run();
    return json({ok:true});
  }
}

export function enqueueWhatsApp(db, id, status, transition = false) {
  const now = Date.now();
  const stage = messageStages[status];
  return db.prepare(`INSERT OR IGNORE INTO whatsapp_outbox(order_id,stage,state,created_at,next_at)
    SELECT o.id,?,'pending',?,? FROM orders o JOIN whatsapp_consent c ON c.order_id=o.id
    JOIN whatsapp_settings s ON s.slot=1 AND json_extract(s.config,'$.enabled')=1
    WHERE o.id=? AND o.status${transition ? "<>" : "="}? AND (?!='outgoing' OR o.fulfillment='delivery')
    ${transition ? "AND o.status NOT IN ('Aguardando confirmação','Recusado')" : ""}
    AND (?!='delivered' OR json_extract(s.config,'$.delivered') IS NOT NULL)`)
    .bind(stage,now,now,id,status,stage,stage);
}

const clean = value => String(value ?? "").replace(/\s+/g," ").trim();
const price = new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
function parameters(job) {
  const values = [clean(job.customer_name).slice(0,120) || "cliente",job.order_id];
  if (job.stage === "received") {
    const summary = JSON.parse(job.items_json).map(item => {
      const options = (item.options || []).filter(option => !option.startsWith("Obs.: ")).join(", ");
      return item.qty + "× " + clean(item.name) + (options ? " (" + clean(options) + ")" : "");
    }).join("; ");
    values.push(summary.length > 750 ? summary.slice(0,747) + "..." : summary,
      clean(price.format(job.total_cents / 100)));
  }
  return values.map(value => ({type:"text",text:value}));
}

async function send(connection, job, config) {
  const phone = normalizePhone(job.customer_phone);
  if (!/^[1-9]\d9\d{8}$/.test(phone)) return {state:"failed",detail:"Informe um celular brasileiro com DDD."};
  try {
    const components = [{type:"body",parameters:parameters(job)}];
    if (job.stage === "received" && config.trackingButton) {
      components.push({type:"button",sub_type:"url",index:"0",parameters:[{type:"text",text:job.order_id}]});
    }
    const response = await fetch(graph + connection.id + "/messages",{
      method:"POST",headers:{authorization:"Bearer " + connection.token,"content-type":"application/json"},
      signal:AbortSignal.timeout(8000),
      body:JSON.stringify({
        messaging_product:"whatsapp",to:"55" + phone,type:"template",
        template:{name:config[job.stage],language:{code:"pt_BR"},
          components}
      })
    });
    const payload = await response.json().catch(() => null);
    if (response.ok && payload?.messages?.[0]?.id) return {state:"accepted",detail:null};
    const code = Number(payload?.error?.code);
    const detail = "Resposta da Meta " + response.status + (code ? " (código " + code + ")" : "") + ".";
    if (response.status === 429 && job.attempts < 3) {
      return {state:"pending",detail,next:Date.now()+job.attempts*120_000};
    }
    return {state:response.ok || response.status >= 500 ? "review" : "failed",detail};
  } catch {
    return {state:"review",detail:"O envio não pôde ser confirmado pela Meta."};
  }
}

export async function deliverWhatsApp(env, limit = 3) {
  const db = env.DB;
  const config = await settings(db);
  if (!config.enabled) return;
  const connection = await credentials(env,await savedConnection(env));
  if (!connection) return;
  const now = Date.now();
  await db.batch([
    db.prepare("UPDATE whatsapp_outbox SET state='review',detail='Envio interrompido; confira no WhatsApp.' WHERE state='sending' AND next_at<=?").bind(now),
    db.prepare("UPDATE whatsapp_outbox SET state='skipped',detail='Pedido cancelado ou aviso vencido.' WHERE state='pending' AND (created_at<? OR order_id IN (SELECT id FROM orders WHERE status IN ('Cancelado','Recusado')))").bind(now-3_600_000)
  ]);
  for (let i=0;i<limit;i++) {
    const claimed = await db.prepare(`UPDATE whatsapp_outbox SET state='sending',next_at=?,attempts=attempts+1
      WHERE rowid=(SELECT w.rowid FROM whatsapp_outbox w WHERE w.state='pending' AND w.next_at<=?
        AND NOT EXISTS (SELECT 1 FROM whatsapp_outbox earlier WHERE earlier.order_id=w.order_id AND
          (earlier.created_at<w.created_at OR (earlier.created_at=w.created_at AND earlier.rowid<w.rowid))
          AND earlier.state IN ('pending','sending')) ORDER BY w.created_at,w.rowid LIMIT 1)
      RETURNING order_id,stage,attempts`).bind(now+120_000,Date.now()).first();
    if (!claimed) return;
    const order = await db.prepare("SELECT customer_name,customer_phone,items_json,total_cents,status FROM orders WHERE id=?").bind(claimed.order_id).first();
    const result = !order || ["Cancelado","Recusado"].includes(order.status)
      ? {state:"skipped",detail:"Pedido cancelado."}
      : await send(connection,{...claimed,...order},config);
    await db.prepare("UPDATE whatsapp_outbox SET state=?,detail=?,next_at=? WHERE order_id=? AND stage=? AND state='sending'")
      .bind(result.state,result.detail,result.next || 0,claimed.order_id,claimed.stage).run();
  }
}
