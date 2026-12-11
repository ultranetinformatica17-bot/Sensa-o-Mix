export function printSchema(db) {
  return [
    db.prepare("CREATE TABLE IF NOT EXISTS print_options(slot INTEGER PRIMARY KEY, enabled INTEGER NOT NULL, copies INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS print_agents(device_id TEXT PRIMARY KEY,seen_at INTEGER NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS print_jobs(id TEXT PRIMARY KEY,order_id TEXT,kind TEXT NOT NULL,created_at INTEGER NOT NULL,state TEXT NOT NULL,target TEXT,device_id TEXT,claim TEXT,claimed_at INTEGER,finished_at INTEGER,error TEXT)"),
    db.prepare("CREATE INDEX IF NOT EXISTS print_jobs_order_idx ON print_jobs(order_id,created_at DESC)"),
    db.prepare("CREATE INDEX IF NOT EXISTS print_jobs_pending_idx ON print_jobs(state,created_at)")
  ];
}

const options = async db => await db.prepare("SELECT enabled,copies FROM print_options WHERE slot=1").first() || { enabled: 1, copies: 1 };
const selection = async db => db.prepare(`SELECT p.device_id,p.printer_name,p.layout,d.label,d.names_json,d.seen_at,a.seen_at AS agent_seen_at
  FROM printer_selection p LEFT JOIN printer_devices d ON d.id=p.device_id
  LEFT JOIN print_agents a ON a.device_id=p.device_id WHERE p.slot=1 AND p.device_id!=''`).first();
const online = printer => printer && Date.now() - printer.seen_at < 90000 &&
  JSON.parse(printer.names_json || "[]").includes(printer.printer_name);
const supportsQueue = printer => online(printer) && Date.now() - printer.agent_seen_at < 90000;
const labels = { test: "Teste de impressão", order: "Pedido automático", reprint: "Impressão manual" };
const leaseMs = 120000;

async function markExpired(db) {
  await db.prepare("UPDATE print_jobs SET state='review',error=? WHERE state='printing' AND claimed_at<?")
    .bind("O computador parou de responder. Confira se a comanda saiu antes de imprimir outra via.", Date.now() - leaseMs).run();
}

export async function adminPrint(request, db, path, json, readJson) {
  if (path === "/api/admin/print-settings") {
    if (request.method === "GET") {
      await markExpired(db);
      const [printer, config, queue, pending] = await Promise.all([
        selection(db),
        options(db),
        db.prepare("SELECT id,order_id,kind,created_at,state,error,finished_at FROM print_jobs ORDER BY created_at DESC,rowid DESC LIMIT 20").all(),
        db.prepare(`SELECT count(*) AS count FROM orders o WHERE o.printed_at IS NULL
          AND o.status NOT IN ('Cancelado','Aguardando confirmação','Recusado') AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.order_id=o.id)`).first()
      ]);
      return json({
        enabled: !!config.enabled, copies: config.copies,
        device: printer ? { name: printer.label, printer: printer.printer_name, online: !!online(printer), queueReady: supportsQueue(printer), seenAt: printer.seen_at || null } : null,
        unqueued: pending.count,
        queue: queue.results.map(job => ({ ...job, label: labels[job.kind] }))
      });
    }
    if (request.method === "PUT") {
      const { enabled, copies } = await readJson(request, 2000);
      if (typeof enabled !== "boolean" || !Number.isInteger(copies) || copies < 1 || copies > 3) {
        return json({error:"Escolha de uma a três vias e informe se a impressão automática está ativa."}, 400);
      }
      await db.prepare("INSERT OR REPLACE INTO print_options(slot,enabled,copies) VALUES(1,?,?)")
        .bind(Number(enabled), copies).run();
      return json({ok:true});
    }
  }
  if (path === "/api/admin/print-requests" && request.method === "POST") {
    const { kind, orderId } = await readJson(request, 3000);
    const printer = await selection(db);
    if (!online(printer)) return json({error:"Selecione uma impressora online antes de enviar."}, 409);
    if (!supportsQueue(printer)) return json({error:"Atualize o agente de impressão no computador da loja."}, 409);
    await markExpired(db);
    const id = crypto.randomUUID();
    const now = Date.now();
    if (kind === "test") {
      const result = await db.prepare(`INSERT INTO print_jobs(id,kind,created_at,state,target)
        SELECT ?,'test',?,'waiting',? WHERE EXISTS(
          SELECT 1 FROM printer_selection WHERE slot=1 AND device_id=? AND printer_name=? AND layout=?)
        AND NOT EXISTS(
          SELECT 1 FROM print_jobs WHERE kind='test' AND target=? AND state IN ('waiting','printing'))`)
        .bind(id, now, printer.device_id, printer.device_id, printer.printer_name, printer.layout, printer.device_id).run();
      if (!result.meta.changes) return json({error:"Já há uma comanda de teste na fila ou a impressora mudou. Atualize o painel."}, 409);
    } else if (kind === "reprint" && typeof orderId === "string") {
      const result = await db.prepare(`INSERT INTO print_jobs(id,order_id,kind,created_at,state,target)
        SELECT ?,id,'reprint',?,'waiting',? FROM orders WHERE id=? AND status NOT IN ('Cancelado','Aguardando confirmação','Recusado')
        AND NOT EXISTS(SELECT 1 FROM print_jobs WHERE order_id=? AND state IN ('waiting','printing'))`)
        .bind(id, now, printer.device_id, orderId, orderId).run();
      if (!result.meta.changes) return json({error:"Pedido não encontrado ou já aguardando impressão."}, 409);
    } else {
      return json({error:"Solicitação de impressão inválida."}, 400);
    }
    return json({id, state:"waiting"}, 201);
  }
}

export async function agentPrint(request, db, path, json, readJson) {
  if (path === "/api/print/next" && request.method === "POST") {
    const { deviceId } = await readJson(request, 2000);
    const printer = await selection(db);
    if (!online(printer) || printer.device_id !== deviceId) return json({ job: null });
    const config = await options(db);
    const now = Date.now();
    // Only the selected computer can reserve jobs, and each reservation is one atomic update.
    if (config.enabled) {
      await db.prepare(`INSERT OR IGNORE INTO print_jobs(id,order_id,kind,created_at,state)
        SELECT 'auto-' || id,id,'order',?,'waiting' FROM orders o WHERE printed_at IS NULL AND status NOT IN ('Cancelado','Aguardando confirmação','Recusado')
        AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.order_id=o.id)
        ORDER BY o.created_at LIMIT 10`).bind(now).run();
    }
    const claim = crypto.randomUUID();
    const job = await db.prepare(`UPDATE print_jobs SET state='printing',device_id=?,claim=?,claimed_at=?
      WHERE id=(SELECT j.id FROM print_jobs j LEFT JOIN orders o ON o.id=j.order_id
        WHERE j.state='waiting' AND (j.kind!='test' OR j.target=?)
        AND (j.kind='test' OR o.status NOT IN ('Cancelado','Aguardando confirmação','Recusado'))
        AND (j.kind!='order' OR (?=1 AND o.printed_at IS NULL))
        ORDER BY j.kind='order',j.created_at,j.rowid LIMIT 1)
      AND EXISTS(SELECT 1 FROM printer_selection WHERE slot=1 AND device_id=? AND printer_name=? AND layout=?)
      AND NOT EXISTS(SELECT 1 FROM print_jobs WHERE device_id=? AND state='printing' AND claimed_at>=?)
      RETURNING id,order_id,kind`).bind(deviceId, claim, now, deviceId, config.enabled, deviceId, printer.printer_name, printer.layout, deviceId, now - leaseMs).first();
    if (!job) return json({job:null});
    const order = job.order_id ? await db.prepare("SELECT * FROM orders WHERE id=?").bind(job.order_id).first() : null;
    const ticket = order ? {
      id: order.id, createdAt: order.created_at, total: order.total_cents / 100,
      customer: {name: order.customer_name, phone: order.customer_phone}, fulfillment: order.fulfillment,
      address: order.address, reference: order.reference, payment: order.payment,
      note: order.note, items: JSON.parse(order.items_json)
    } : {
      id: "TESTE", createdAt: new Date(now).toISOString(), total: 0,
      customer: {name: "Comanda de teste", phone: ""}, fulfillment: "pickup",
      note: "Confira o papel, o alinhamento e a acentuacao. Esta comanda nao e uma venda.",
      payment: "Sem cobranca", items: [{qty: 1, name: "Amostra de impressao", options: []}]
    };
    return json({job:{id:job.id,claim,ticket,copies:job.kind === "test" ? 1 : config.copies,
      selection:{printer_name:printer.printer_name,layout:printer.layout}}});
  }
  if (path === "/api/print/result" && request.method === "POST") {
    const { id, claim, deviceId, state, error } = await readJson(request, 4000);
    if (![id, claim, deviceId].every(value => typeof value === "string") || !["sent","failed"].includes(state)) {
      return json({error:"Resultado inválido."}, 400);
    }
    const now = Date.now();
    const results = await db.batch([
      db.prepare(`UPDATE print_jobs SET state=?,finished_at=?,error=? WHERE id=? AND claim=? AND device_id=?
        AND state IN ('printing','review')`).bind(state, now, state === "failed" ? String(error || "Falha no Windows.").slice(0, 350) : null, id, claim, deviceId),
      db.prepare(`UPDATE orders SET printed_at=COALESCE(printed_at,?) WHERE id=(
        SELECT order_id FROM print_jobs WHERE id=? AND claim=? AND device_id=? AND state='sent')`)
        .bind(new Date(now).toISOString(), id, claim, deviceId)
    ]);
    if (!results[0].meta.changes) {
      const known = await db.prepare("SELECT state FROM print_jobs WHERE id=? AND claim=? AND device_id=?").bind(id, claim, deviceId).first();
      if (known?.state !== state) return json({error:"Este envio já foi encerrado."}, 409);
    }
    return json({ok:true});
  }
}
