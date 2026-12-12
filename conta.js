const id = name => document.getElementById(name);
const form = id("auth");
const encoder = new TextEncoder();
const money = new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
const dateTime = new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"});
const query = new URLSearchParams(location.search);
const returning = query.get("voltar") === "pedido";
const openingLogin = query.get("acao") === "entrar";
const linkedOrder = query.get("pedido");
let signedIn = false;
let needsDevice = false;
let mode = "andamento";
let page = 1;
let revision = 0;
let busy = false;
if (returning) id("menu-link").href = "./#finalizar";

async function api(route,body) {
  const response = await fetch("/api/customer/" + route, body === undefined ? {} : {
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Não foi possível acessar sua conta. Tente novamente.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function showDeviceOrders(message = "") {
  revision++;
  signedIn = false;
  page = 1;
  id("loading").hidden = true;
  id("account").hidden = false;
  id("old-account").hidden = false;
  id("old-account").open = returning || openingLogin;
  if (openingLogin && !message) form.elements.phone.focus();
  id("logout-customer").hidden = id("account-devices").hidden = true;
  id("greeting").textContent = "Pedidos feitos neste navegador.";
  id("customer-orders").replaceChildren();
  id("pair-code").textContent = "";
  form.reset();
  needsDevice = false;
  configureForm();
  id("auth-error").textContent = message;
  void loadOrders();
}

function showAccount(customer) {
  signedIn = true;
  page = 1;
  id("loading").hidden = true;
  id("old-account").hidden = true;
  id("logout-customer").hidden = id("account-devices").hidden = false;
  id("account").hidden = false;
  id("greeting").textContent = "Olá, " + customer.name + "!";
  void loadOrders();
}

function configureForm() {
  id("code-field").hidden = id("legacy").hidden = !needsDevice;
  form.elements.code.disabled = !needsDevice;
  form.elements.password.disabled = !needsDevice || !id("legacy").open;
  id("submit-auth").textContent = "Entrar";
}

async function deriveProof(password,phone) {
  const key = await crypto.subtle.importKey("raw",encoder.encode(password),"PBKDF2",false,["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name:"PBKDF2",hash:"SHA-256",salt:encoder.encode("sensacao-mix/conta/v1/" + phone),iterations:600000
  },key,256);
  return Array.from(new Uint8Array(bits),byte => byte.toString(16).padStart(2,"0")).join("");
}

function node(tag,value,className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (value !== undefined) el.textContent = value;
  return el;
}

function renderOrders(entries,hasMore) {
  const cards = entries.map(order => {
    const card = node("article",undefined,"surface");
    const title = node("div",undefined,"order-head");
    title.append(node("h2","Pedido #" + order.id),node("strong",money.format(order.total),"account-total"));
    const status = order.status === "Entregue" && order.fulfillment === "pickup" ? "Retirado" : order.status;
    const items = node("ul");
    for (const item of order.items || []) items.append(node("li",item.qty + " × " + item.name + (item.options?.length ? " · " + item.options.join(", ") : "")));
    const fulfillment = order.fulfillment === "pickup" ? "Retirada" : order.fulfillment === "delivery" ? "Entrega" : "";
    card.append(title,node("p",status,"account-status"),
      node("p",[dateTime.format(new Date(order.createdAt)),fulfillment].filter(Boolean).join(" · "),"order-meta"));
    if (items.childElementCount) card.append(items);
    if (window.orderApp && !["Entregue","Cancelado","Recusado"].includes(order.status) && /^SM[A-F0-9]{20}$/.test(order.id)) {
      card.append(window.orderApp.watchButton(order.id));
    }
    return card;
  });
  id("customer-orders").replaceChildren(...(cards.length ? cards : [
    node("p",linkedOrder !== null ? "Pedido não encontrado." :
      mode === "historico" ? "Nenhum pedido finalizado por aqui." : "Nenhum pedido em andamento por aqui.","empty")
  ]));
  id("pager").hidden = page === 1 && !hasMore;
  id("page-number").textContent = "Página " + page;
  id("older-page").disabled = page === 1;
  id("newer-page").disabled = !hasMore;
}

async function readOrder(orderId) {
  const response = await fetch("/api/orders/" + encodeURIComponent(orderId),{cache:"no-store"});
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Não foi possível consultar o pedido.");
  return response.json();
}

async function readDeviceOrders() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem("sm-order-ids") || "[]"); } catch {}
  const ids = Array.isArray(saved) ? [...new Set(saved.filter(value => typeof value === "string" && /^SM[A-Z0-9]{6,32}$/i.test(value)))].slice(0,30) : [];
  const results = await Promise.allSettled(ids.map(readOrder));
  if (results.length && results.every(result => result.status === "rejected")) {
    throw new Error("Não foi possível consultar seus pedidos agora.");
  }
  const orders = results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
  return {
    orders:orders.filter(order => ["Entregue","Cancelado","Recusado"].includes(order.status) === (mode === "historico")),
    hasMore:false,
    incomplete:results.some(result => result.status === "rejected")
  };
}

async function readLinkedOrder() {
  const order = /^SM[A-F0-9]{20}$/.test(linkedOrder) ? await readOrder(linkedOrder) : null;
  return {orders:order ? [order] : [],hasMore:false};
}

async function loadOrders(silent = false) {
  const current = ++revision;
  if (!silent) id("account-message").textContent = "Carregando pedidos…";
  try {
    const {orders,hasMore,incomplete} = await (linkedOrder !== null ? readLinkedOrder() :
      signedIn ? api("orders?tipo=" + mode + "&pagina=" + page) : readDeviceOrders());
    if (current !== revision) return;
    id("account-message").textContent = incomplete ? "Alguns pedidos não puderam ser atualizados." : "";
    if (!orders.length && page > 1) {
      page--;
      await loadOrders(silent);
      return;
    }
    renderOrders(orders,hasMore);
  } catch (error) {
    if (current !== revision) return;
    if (error.status === 401) showDeviceOrders(error.message);
    else if (!silent) id("account-message").textContent = error.message;
  }
}

id("legacy").ontoggle = configureForm;
form.onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  let phone = form.elements.phone.value.replace(/\D/g,"");
  if (phone.startsWith("55") && [12,13].includes(phone.length)) phone = phone.slice(2);
  if (!/^[1-9]\d{9,10}$/.test(phone)) {
    id("auth-error").textContent = "Informe seu telefone com DDD.";
    return;
  }
  busy = true;
  const submit = id("submit-auth");
  submit.disabled = true;
  submit.textContent = "Aguarde…";
  id("auth-error").textContent = "";
  try {
    const password = form.elements.password.disabled ? "" : form.elements.password.value;
    const proof = password ? await deriveProof(password,phone) : undefined;
    const code = form.elements.code.disabled ? undefined : form.elements.code.value;
    const {customer} = await api("login",{phone,proof,code});
    form.reset();
    if (returning) location.replace("./#finalizar");
    else showAccount(customer);
  } catch (error) {
    if (error.status === 401) {
      needsDevice = true;
      id("auth-error").textContent = code ? "Código inválido ou vencido. Gere outro no aparelho conectado." :
        "Conta ainda não reconhecida neste aparelho. Você pode voltar ao cardápio e pedir como visitante.";
    } else id("auth-error").textContent = error.message;
  }
  finally {
    busy = false;
    submit.disabled = false;
    configureForm();
  }
};
document.querySelectorAll("[data-order-view]").forEach(button => {
  button.onclick = () => {
    mode = button.dataset.orderView;
    page = 1;
    document.querySelectorAll("[data-order-view]").forEach(other => other.setAttribute("aria-pressed",String(other === button)));
    id("customer-orders").replaceChildren();
    void loadOrders();
  };
});
id("older-page").onclick = () => { page--; void loadOrders(); };
id("newer-page").onclick = () => { page++; void loadOrders(); };
id("refresh-account").onclick = () => loadOrders();
id("pair-device").onclick = async () => {
  const button = id("pair-device");
  button.disabled = true;
  try {
    const {code} = await api("pairing",{});
    id("pair-code").textContent = code;
  } catch (error) { id("pair-code").textContent = error.message; }
  finally { button.disabled = false; }
};
async function logout(button,forget) {
  button.disabled = true;
  try {
    if (!forget) await api("remember",{});
    await api("logout",{forget});
    showDeviceOrders("Você saiu da sua conta.");
  }
  catch (error) { id("account-message").textContent = error.message; }
  finally { button.disabled = false; }
}
id("logout-customer").onclick = event => logout(event.currentTarget,false);
id("forget-device").onclick = event => logout(event.currentTarget,true);
setInterval(() => {
  if (!document.hidden && !id("account").hidden && mode === "andamento") void loadOrders(true);
},15000);
configureForm();
if (linkedOrder !== null) {
  id("loading").hidden = true;
  id("account").hidden = false;
  id("account-tabs").hidden = true;
  id("account-title").textContent = "Acompanhe seu pedido";
  void loadOrders();
} else {
  api("session").then(({customer}) => {
    if (customer && returning) location.replace("./#finalizar");
    else if (customer) showAccount(customer);
    else showDeviceOrders();
  }).catch(error => showDeviceOrders(error.message));
}
