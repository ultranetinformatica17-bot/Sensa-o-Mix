const id = name => document.getElementById(name);
const form = id("auth");
const loginMode = id("login-mode");
const registerMode = id("register-mode");
const encoder = new TextEncoder();
const money = new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
const dateTime = new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"});
const returning = new URLSearchParams(location.search).get("voltar") === "pedido";
let register = new URLSearchParams(location.search).get("cadastro") === "1";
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

function showAuth(message = "") {
  revision++;
  id("loading").hidden = true;
  id("account").hidden = true;
  id("customer-orders").replaceChildren();
  id("pair-code").textContent = "";
  form.reset();
  needsDevice = false;
  configureForm();
  id("auth-error").textContent = message;
  form.hidden = false;
}

function showAccount(customer) {
  id("loading").hidden = true;
  form.hidden = true;
  id("account").hidden = false;
  id("greeting").textContent = "Olá, " + customer.name + "!";
  void loadOrders();
}

function configureForm() {
  id("auth-title").textContent = register ? "Criar sua conta" : "Entrar na sua conta";
  id("name-field").hidden = !register;
  form.elements.name.required = register;
  id("device-info").textContent = register ? "Use seu próprio telefone. Este aparelho será lembrado para os próximos acessos." :
    "Já tem conta? Use o telefone com DDD. É a primeira vez? Escolha Criar conta.";
  id("code-field").hidden = id("legacy").hidden = register || !needsDevice;
  form.elements.code.disabled = register || !needsDevice;
  form.elements.password.disabled = register || !needsDevice || !id("legacy").open;
  id("submit-auth").textContent = register ? "Cadastrar" : "Entrar";
  loginMode.setAttribute("aria-pressed",String(!register));
  registerMode.setAttribute("aria-pressed",String(register));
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
    for (const item of order.items) items.append(node("li",item.qty + " × " + item.name + (item.options?.length ? " · " + item.options.join(", ") : "")));
    card.append(title,node("p",status,"account-status"),
      node("p",dateTime.format(new Date(order.createdAt)) + " · " + (order.fulfillment === "pickup" ? "Retirada" : "Entrega"),"order-meta"),items);
    return card;
  });
  id("customer-orders").replaceChildren(...(cards.length ? cards : [
    node("p",mode === "historico" ? "Você ainda não tem compras finalizadas nesta conta." : "Você não tem pedidos em andamento nesta conta.","empty")
  ]));
  id("pager").hidden = page === 1 && !hasMore;
  id("page-number").textContent = "Página " + page;
  id("older-page").disabled = page === 1;
  id("newer-page").disabled = !hasMore;
}

async function loadOrders(silent = false) {
  const current = ++revision;
  if (!silent) id("account-message").textContent = "Carregando pedidos…";
  try {
    const {orders,hasMore} = await api("orders?tipo=" + mode + "&pagina=" + page);
    if (current !== revision) return;
    id("account-message").textContent = "";
    if (!orders.length && page > 1) {
      page--;
      await loadOrders(silent);
      return;
    }
    renderOrders(orders,hasMore);
  } catch (error) {
    if (current !== revision) return;
    if (error.status === 401) showAuth(error.message);
    else if (!silent) id("account-message").textContent = error.message;
  }
}

function selectAuthMode(createAccount) {
  if (register === createAccount) return;
  register = createAccount;
  needsDevice = false;
  id("legacy").open = false;
  configureForm();
  form.elements.password.value = "";
  form.elements.code.value = "";
  id("auth-error").textContent = "";
  (register ? form.elements.name : form.elements.phone).focus();
}
loginMode.onclick = () => selectAuthMode(false);
registerMode.onclick = () => selectAuthMode(true);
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
  submit.disabled = loginMode.disabled = registerMode.disabled = true;
  submit.textContent = "Aguarde…";
  id("auth-error").textContent = "";
  try {
    const password = form.elements.password.disabled ? "" : form.elements.password.value;
    const proof = password ? await deriveProof(password,phone) : undefined;
    const code = form.elements.code.disabled ? undefined : form.elements.code.value;
    const {customer} = await api(register ? "register" : "login",{phone,proof,code,name:form.elements.name.value});
    form.reset();
    if (returning) location.replace("./#finalizar");
    else showAccount(customer);
  } catch (error) {
    if (!register && error.status === 401) {
      needsDevice = true;
      id("auth-error").textContent = code ? "Código inválido ou vencido. Gere outro no aparelho conectado." :
        "Conta ainda não reconhecida neste aparelho. Se for seu primeiro acesso, escolha Criar conta.";
    } else id("auth-error").textContent = error.message;
  }
  finally {
    busy = false;
    submit.disabled = loginMode.disabled = registerMode.disabled = false;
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
    register = false;
    showAuth("Você saiu da sua conta.");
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
api("session").then(({customer}) => {
  if (customer && returning) location.replace("./#finalizar");
  else if (customer) showAccount(customer);
  else showAuth();
}).catch(error => showAuth(error.message));
