const categories = ["Açaí", "Hot dogs", "Milk-shake", "Sorvetes", "Adicionais", "Bebidas", "Promoções", "Vitamina de açaí", "Bomboniere"];
const orderStatuses = ["Recebido", "Em preparo", "Pronto para retirada", "Saiu para entrega", "Entregue", "Cancelado"];
const pendingStatus = "Aguardando confirmação";
const viewTitles = { orders: "Pedidos", menu: "Cardápio e estoque", printing: "Impressão", whatsapp:"WhatsApp", notifications:"Notificações do app", settings:"Configurações da loja" };
const printLabels = {
  waiting: "Aguardando", printing: "Enviando", sent: "Enviado ao Windows",
  failed: "Falhou", review: "Conferir na loja", cancelled: "Cancelado"
};
const sessionKey = "sm-admin-token";
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const id = name => document.getElementById(name);
const escape = value => String(value ?? "").replace(/[&<>"']/g, char => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]
));
const normalized = value => String(value || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
const editor = id("editor");
const productForm = id("product-form");
let view = "orders";
let products = [];
let orders = [];
let printerChoices = [];
let printerSelection = null, printerChanging = false, printerRevision = 0;
let editing = null;
let pendingPhoto;
let ordersLoading = false;
let orderScope = "today", orderPage = 0, orderRequest = 0, orderSearchTimer;
let orderStats = {}, ordersHaveMore = false;
let isStoreOpen, changingAvailability = false, availabilityRequest = 0;

function showLogin(message = "") {
  sessionStorage.removeItem(sessionKey);
  if (editor.open) editor.close();
  id("dashboard").hidden = true;
  id("login").hidden = false;
  id("login-message").textContent = message;
  id("password").focus();
}

async function request(path, { method = "GET", body } = {}) {
  const session = sessionStorage.getItem(sessionKey);
  const response = await fetch("/api/admin/" + path, {
    method,
    headers: {
      ...(session ? { authorization: "Bearer " + session } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json();
  if (response.status === 401 && path !== "login") showLogin("Sessão expirada. Entre novamente.");
  if (!response.ok) throw new Error(data.error || "Não foi possível concluir a operação.");
  return data;
}

function notify(message = "", isError = false) {
  const status = id("status-message");
  status.classList.toggle("error", isError);
  status.textContent = message;
}

function showDashboard() {
  id("login").hidden = true;
  id("dashboard").hidden = false;
  void setView(Object.hasOwn(viewTitles, location.hash.slice(1)) ? location.hash.slice(1) : "orders");
}

async function setView(next) {
  view = next;
  history.replaceState(null, "", "#" + next);
  id("heading").textContent = viewTitles[next];
  document.querySelectorAll("[data-view]").forEach(button => {
    const active = button.dataset.view === next;
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
    id(button.dataset.view + "-view").hidden = !active;
  });
  id("heading").focus();
  await refresh();
}

async function refresh() {
  const current = view;
  notify();
  try {
    if (current === "menu") {
      products = await request("catalog");
      renderProducts();
    } else if (current === "printing") {
      if (!printerChanging) await refreshPrinting(true);
    } else if (current === "whatsapp") {
      renderWhatsApp(await request("whatsapp"));
    } else if (current === "notifications") {
      const {total} = await request("push/promotion");
      id("promotion-audience").textContent = total + (total === 1 ? " aparelho inscrito em promoções." : " aparelhos inscritos em promoções.");
      id("promotion-notice").querySelector("button").disabled = total === 0;
    } else if (current === "settings") {
      renderStoreSettings(await request("store-profile"));
    } else {
      await Promise.all([refreshOrders(),refreshAvailability()]);
    }
  } catch (error) {
    if (current === view) notify(error.message, true);
  }
}

id("promotion-notice").onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = form.elements.message.value.trim();
  if (!message || !confirm("Enviar esta promoção aos aparelhos inscritos?")) return;
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    const {queued} = await request("push/promotion",{method:"POST",body:{message}});
    form.reset();
    notify(queued ? "Promoção entrou na fila de envio." : "Nenhum aparelho inscrito em promoções.");
  } catch (error) { notify(error.message,true); }
  finally { button.disabled = false; }
};

const storeForm = id("store-settings");
const storeFields = ["name","address","area","city","phone","instagram","facebook","primary","accent","heroMode","heroGreeting","heroTitle","heroPromotion"];
const bannerMode = storeForm.elements.heroMode;
const promotionField = storeForm.elements.heroPromotion;
function updateBannerFields() {
  promotionField.required = bannerMode.value === "promotion";
}
bannerMode.onchange = updateBannerFields;
const montesClarosNeighborhoods = [
  "Acácias","Alcides Rabelo","Alice Maia","Amazonas","Antônio Pimenta","Aparecida","Augusta Mota","Bela Paisagem","Bela Vista",
  "Canelas","Canelas II","Cândida Câmara","Carmelo","Centro","Chácara Ceres","Cidade Nova","Cidade Santa Maria","Clarice Athayde Vieira",
  "Cohab Santos Dumont","Distrito Industrial","Edgar Pereira","Esplanada do Aeroporto","Floresta","Funcionários","Guarujá","Ibituruna",
  "Independência","Interlagos","Jaraguá","Jaraguá I","Jaraguá II","Jaraguá III","Jardim Alegre","Jardim América","Jardim Brasil",
  "Jardim Eldorado","Jardim Liberdade","Jardim Niemeyer","Jardim Panorama I","Jardim Panorama II","Jardim Primavera","Jardim São Geraldo",
  "Jardim São Luís","JK","Major Prates","Maracanã","Melo","Monte Carmelo I","Monte Carmelo II","Morada do Parque","Morada do Sol",
  "Morrinhos","Nova América","Nova Suíça","Novo Horizonte","Parque Pampulha","Planalto","Portal dos Ipês","Raul José Pereira",
  "Raul Lourenço","Renascença","Roxo Verde","Santa Cecília","Santa Laura","Santa Lúcia II","Santa Rita","Santo Inácio","Santos Reis",
  "São Bento","São Geraldo","São João","São José","São Judas","São Lucas","Sumaré","Tancredo Neves","Todos os Santos","Universitário",
  "Vera Cruz","Vila Aliança","Vila Atlântida","Vila Guilhermina","Vila Oliveira","Vila Real","Vila Regina","Vila Tupã","Village do Lago","Village do Lago II"
];
const neighborhoodList = id("delivery-neighborhoods");
const neighborhoodSearch = id("delivery-search");
const neighborhoodStatus = id("delivery-rate-status");
const customNeighborhood = id("new-neighborhood");
let deliveryDraft = new Map();
let neighborhoodCatalog;
const fullNeighborhoods = fetch("./bairros-montes-claros.json").then(response => {
  if (!response.ok) return [];
  return response.json().then(data => data.neighborhoods.map(([name]) => name));
}).catch(() => []);

function updateNeighborhoodCount(message = "") {
  const count = [...deliveryDraft.values()].filter(row => row.active).length;
  neighborhoodStatus.textContent = message || (count === 1 ? "1 bairro marcado para entrega." : count + " bairros marcados para entrega.");
}

function renderNeighborhoods() {
  const known = new Map([...deliveryDraft].map(([key,row])=>[key,row.neighborhood]));
  if (normalized(storeForm.elements.city.value).startsWith("montes claros")) {
    for (const name of neighborhoodCatalog || montesClarosNeighborhoods) {
      if (!known.has(normalized(name))) known.set(normalized(name),name);
    }
  }
  const query = normalized(neighborhoodSearch.value);
  const rows = [...known].filter(([key])=>key.includes(query)).sort((a,b)=>a[1].localeCompare(b[1],"pt-BR"));
  neighborhoodList.innerHTML = rows.map(([key,name]) => {
    const row = deliveryDraft.get(key);
    return '<div class="delivery-neighborhood-row" data-neighborhood="' + escape(name) + '">' +
      '<label class="check"><input type="checkbox"' + (row?.active ? ' checked' : '') + '> ' + escape(name) + '</label>' +
      '<input data-fee type="text" inputmode="decimal" maxlength="8" placeholder="R$" aria-label="Taxa de ' + escape(name) +
      '" value="' + escape(row?.fee || "") + '"' + (row?.active ? '' : ' disabled hidden') + '></div>';
  }).join("") || '<p class="muted">Nenhum bairro encontrado.</p>';
  updateNeighborhoodCount();
}

neighborhoodList.oninput = event => {
  const element = event.target;
  const row = element.closest("[data-neighborhood]");
  if (!row) return;
  const neighborhood = row.dataset.neighborhood;
  const fee = row.querySelector("[data-fee]");
  const active = row.querySelector('input[type="checkbox"]').checked;
  fee.hidden = fee.disabled = !active;
  deliveryDraft.set(normalized(neighborhood),{neighborhood,active,fee:fee.value.trim()});
  if (element.type === "checkbox") updateNeighborhoodCount();
};
neighborhoodSearch.oninput = storeForm.elements.city.onchange = renderNeighborhoods;
id("add-delivery-neighborhood").onclick = () => {
  const neighborhood = customNeighborhood.value.trim().replace(/\s+/g," ");
  if (!neighborhood || /[=\r\n]/.test(neighborhood)) {
    updateNeighborhoodCount("Informe o nome do bairro.");
    customNeighborhood.focus();
    return;
  }
  const key = normalized(neighborhood);
  const current = deliveryDraft.get(key);
  deliveryDraft.set(key,{neighborhood:current?.neighborhood || neighborhood,active:true,fee:current?.fee || ""});
  customNeighborhood.value = "";
  neighborhoodSearch.value = neighborhood;
  renderNeighborhoods();
  neighborhoodList.querySelector("[data-fee]:not(:disabled)")?.focus();
};
function getDeliveryRates() {
  const rates = [];
  for (const {neighborhood,active,fee} of deliveryDraft.values()) {
    if (!active && !fee) continue;
    const amount = Number(fee.replace(",","."));
    if (!/^\d+(?:[,.]\d{1,2})?$/.test(fee) || amount > 500) {
      if (!active) continue;
      neighborhoodSearch.value = neighborhood;
      renderNeighborhoods();
      neighborhoodList.querySelector("[data-fee]:not(:disabled)")?.focus();
      throw new Error("Informe uma taxa válida para " + neighborhood + ". Use 0,00 para entrega grátis.");
    }
    rates.push({neighborhood,cents:Math.round(amount*100),active});
  }
  return rates;
}
let pendingLogo, customLogo;
let readingLogo = false;
function renderStoreSettings(profile) {
  pendingLogo = undefined;
  customLogo = profile.customLogo;
  for (const name of storeFields) storeForm.elements[name].value = profile[name] ?? "";
  bannerMode.value = profile.heroMode || "phrase";
  updateBannerFields();
  storeForm.elements.minimum.value = (profile.minimumCents / 100).toFixed(2);
  deliveryDraft = new Map((profile.deliveryRates || []).map(rate=>[normalized(rate.neighborhood),{
    neighborhood:rate.neighborhood,active:rate.active !== false,fee:(rate.cents/100).toFixed(2).replace(".",",")
  }]));
  neighborhoodSearch.value = customNeighborhood.value = "";
  renderNeighborhoods();
  if (!neighborhoodCatalog) void fullNeighborhoods.then(names => {
    neighborhoodCatalog = [...montesClarosNeighborhoods,...names];
    if (view === "settings") renderNeighborhoods();
  });
  storeForm.elements.shakeFlavors.value = (profile.shakeFlavors || ["Abacaxi ao vinho"]).join("\n");
  storeForm.elements.acceptingOrders.checked = profile.acceptingOrders;
  renderAvailability(profile.acceptingOrders);
  id("store-logo-preview").src = profile.logo;
  id("store-logo-input").value = "";
}

function logoColors(image) {
  const sample = document.createElement("canvas");
  sample.width = sample.height = 64;
  const context = sample.getContext("2d",{willReadFrequently:true});
  context.drawImage(image,0,0,64,64);
  const {data} = context.getImageData(0,0,64,64);
  const buckets = new Map();
  for (let i=0;i<data.length;i+=4) {
    const rgb = [data[i],data[i+1],data[i+2]];
    const high = Math.max(...rgb), low = Math.min(...rgb), chroma = high-low;
    if (data[i+3]<128 || chroma<30 || high<55) continue;
    const key = rgb.map(value => Math.round(value/48)).join(",");
    const entry = buckets.get(key) || {rgb:[0,0,0],count:0,weight:0};
    rgb.forEach((value,channel) => { entry.rgb[channel] += value; });
    entry.count++;
    entry.weight += chroma/255;
    buckets.set(key,entry);
  }
  const colors = [...buckets.values()].sort((a,b) => b.weight-a.weight)
    .map(entry => entry.rgb.map(value => Math.round(value/entry.count)));
  const primary = colors[0] || [66,66,70];
  const accent = colors.find(rgb => rgb.reduce((sum,value,i) => sum+Math.abs(value-primary[i]),0)>170)
    || primary.map(value => Math.round(value*0.55+114));
  const hex = rgb => "#" + rgb.map(value => value.toString(16).padStart(2,"0")).join("");
  return [hex(primary),hex(accent)];
}

id("store-logo-input").onchange = async event => {
  const file = event.currentTarget.files[0];
  if (!file) return;
  if (!["image/png","image/webp","image/jpeg"].includes(file.type) || file.size > 10_000_000) {
    notify("Escolha um PNG, WebP ou JPEG de até 10 MB.",true);
    return;
  }
  const source = URL.createObjectURL(file);
  const button = storeForm.querySelector('button[type="submit"]');
  readingLogo = button.disabled = event.currentTarget.disabled = true;
  const input = event.currentTarget;
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1,800/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width = Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
    canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
    const logo = canvas.toDataURL("image/webp",0.82);
    if (logo.length>300000) throw new Error("A imagem comprimida ainda está grande. Tente um logo menor.");
    pendingLogo = logo;
    [storeForm.elements.primary.value,storeForm.elements.accent.value] = logoColors(canvas);
    id("store-logo-preview").src = logo;
    notify("Logo e cores sugeridas. Salve para publicar.");
  } catch (error) {
    notify(error.message || "Não foi possível ler o logo.",true);
  } finally {
    URL.revokeObjectURL(source);
    readingLogo = button.disabled = input.disabled = false;
  }
};
id("store-logo-reset").onclick = () => {
  if (readingLogo) return;
  pendingLogo = "";
  customLogo = false;
  storeForm.elements.primary.value = "#461044";
  storeForm.elements.accent.value = "#ffd52f";
  id("store-logo-input").value = "";
  id("store-logo-preview").src = "/logo-sensacao-mix.webp";
};
storeForm.onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  if (readingLogo) return;
  button.disabled = true;
  try {
    const fields = new FormData(storeForm);
    const body = Object.fromEntries(storeFields.map(name => [name,fields.get(name)]));
    const deliveryRates = getDeliveryRates();
    const shakeFlavors = String(fields.get("shakeFlavors") || "").split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    const profile = await request("store-profile",{method:"PUT",body:{...body,logoData:pendingLogo,customLogo,
      minimumCents:Math.round(Number(fields.get("minimum"))*100), acceptingOrders:fields.has("acceptingOrders"),deliveryRates,shakeFlavors}});
    renderStoreSettings(profile);
    window.applyStoreProfile?.(profile);
    notify("Configurações publicadas no cardápio.");
  } catch (error) { notify(error.message,true); }
  finally { button.disabled = false; }
};

function renderWhatsApp({config,connected,activity,phoneId,displayPhone}) {
  const connectionFields = id("whatsapp-connect").elements;
  connectionFields.phoneId.value = phoneId || "";
  connectionFields.phoneId.required = !phoneId;
  const fields = id("whatsapp-options").elements;
  fields.enabled.disabled = !connected;
  fields.enabled.checked = connected && config.enabled;
  for (const key of ["welcome","received","preparing","outgoing","delivered"]) fields[key].value = config[key];
  fields.trackingButton.checked = config.trackingButton;
  id("whatsapp-connection").textContent = connected
    ? displayPhone ? "Número validado na Meta: " + displayPhone + "." : "Credenciais cadastradas. Valide e salve o token aqui se quiser atualizar a conexão."
    : "Conexão pendente. Cole o token e informe o ID do número no formulário abaixo.";
  const stages = {received:"Recebido",preparing:"Em preparo",outgoing:"Saiu para entrega",delivered:"Concluído"};
  const states = {pending:"Aguardando",sending:"Enviando",accepted:"Aceito pela Meta",failed:"Falhou",review:"Conferir envio",skipped:"Ignorado"};
  id("whatsapp-activity").innerHTML = activity.length ? activity.map(entry => `<article class="print-job">
    <div class="print-job-heading"><strong>${escape(stages[entry.stage])} • #${escape(entry.order_id)}</strong>
    <span class="badge">${escape(states[entry.state])}</span></div>
    <p>${dateTime.format(entry.created_at)}${entry.detail ? " • " + escape(entry.detail) : ""}</p>
    </article>`).join("") : "<p>Nenhum aviso enviado até agora.</p>";
}

id("whatsapp-connect").onsubmit = async event => {
  event.preventDefault();
  const fields = event.currentTarget.elements;
  const button = event.submitter;
  const result = id("whatsapp-connect-result");
  result.hidden = false;
  result.textContent = "Validando o número na Meta…";
  button.disabled = true;
  try {
    await request("whatsapp",{method:"POST",body:{token:fields.token.value,phoneId:fields.phoneId.value.trim()}});
    fields.token.value = "";
    renderWhatsApp(await request("whatsapp"));
    result.textContent = "Conexão salva. Ative os avisos após a aprovação dos modelos de mensagem na Meta.";
  } catch (error) { result.textContent = error.message; }
  finally { button.disabled = false; }
};

id("whatsapp-options").onsubmit = async event => {
  event.preventDefault();
  const fields = event.currentTarget.elements;
  const button = event.submitter;
  button.disabled = true;
  try {
    await request("whatsapp",{method:"PUT",body:{enabled:fields.enabled.checked,welcome:fields.welcome.value,
      received:fields.received.value,preparing:fields.preparing.value,outgoing:fields.outgoing.value,
      delivered:fields.delivered.value,trackingButton:fields.trackingButton.checked}});
    renderWhatsApp(await request("whatsapp"));
    notify("Configurações do WhatsApp salvas.");
  } catch (error) { notify(error.message,true); }
  finally { button.disabled = false; }
};

function renderStats(element, stats) {
  element.innerHTML = stats.map(([value, label]) => '<div class="stat"><strong>' + value +
    "</strong><span>" + escape(label) + "</span></div>").join("");
}

function availability(product) {
  return !product.active ? "hidden" : product.stock === 0 ? "soldout" : "available";
}

function renderProducts() {
  const query = normalized(id("product-search").value);
  const category = id("category-filter").value;
  const filter = id("availability-filter").value;
  const visible = products.filter(product => (!category || product.cat === category) &&
    (!filter || availability(product) === filter) &&
    normalized(product.name + " " + product.desc).includes(query));
  renderStats(id("menu-stats"), [
    [products.filter(p => availability(p) === "available").length, "À venda"],
    [products.filter(p => availability(p) === "soldout").length, "Sem estoque"],
    [products.filter(p => !p.active).length, "Ocultos"]
  ]);
  const labels = { available: "À venda", soldout: "Sem estoque", hidden: "Oculto" };
  id("product-list").innerHTML = visible.map(product => {
    const state = availability(product);
    return `<article class="product-row">
      <div class="product-thumb">${product.photo ? `<img src="${escape(product.photo)}" alt="" loading="lazy">` : escape(product.icon)}</div>
      <div class="product-name"><strong>${escape(product.name)}</strong><small>${escape(product.cat)} · ${escape(product.desc)}</small></div>
      <strong>${currency.format(product.price)}</strong>
      <div class="product-availability"><span class="badge ${state}">${labels[state]}</span>
      <small class="stock">${product.stock === null ? "Sem limite de estoque" : product.stock + " un. em estoque"}</small></div>
      <div class="product-actions"><button type="button" class="secondary" data-edit="${escape(product.id)}">Editar</button>
      <button type="button" data-toggle="${escape(product.id)}">${product.active ? "Ocultar" : "Mostrar"}</button></div>
    </article>`;
  }).join("") || '<p class="empty">Nenhum produto encontrado.</p>';
}

function previewPhoto(source) {
  const photo = id("photo-preview");
  photo.hidden = !source;
  id("photo-empty").hidden = !!source;
  id("photo-remove").disabled = !source;
  if (source) photo.src = source;
  else photo.removeAttribute("src");
}

function openEditor(product = null) {
  editing = product;
  pendingPhoto = undefined;
  productForm.reset();
  id("editor-title").textContent = product ? "Editar produto" : "Novo produto";
  id("product-error").textContent = "";
  productForm.elements.name.value = product?.name || "";
  productForm.elements.desc.value = product?.desc || "";
  productForm.elements.cat.value = product?.cat || id("category-filter").value || categories[0];
  productForm.elements.price.value = product ? product.price.toFixed(2).replace(".", ",") : "";
  productForm.elements.stock.value = product?.stock ?? "";
  productForm.elements.active.checked = product?.active ?? true;
  previewPhoto(product?.photo);
  editor.showModal();
  productForm.elements.name.focus();
}

async function compressPhoto(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Escolha uma imagem JPG, PNG ou WebP.");
  if (file.size > 20 * 1024 * 1024) throw new Error("Escolha uma imagem de até 20 MB.");
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 840 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", .82);
  } finally {
    URL.revokeObjectURL(source);
  }
}

async function saveProduct(event) {
  event.preventDefault();
  const data = new FormData(productForm);
  const priceValue = data.get("price").trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(priceValue) || Number(priceValue) <= 0) {
    id("product-error").textContent = "Informe um preço válido, como 19,90.";
    return;
  }
  const stock = data.get("stock") === "" ? null : Number(data.get("stock"));
  const body = {
    id: editing?.id, name: data.get("name"), desc: data.get("desc"), cat: data.get("cat"),
    priceCents: Math.round(Number(priceValue) * 100), active: data.get("active") === "on", photo: pendingPhoto
  };
  if (!editing || stock !== editing.stock) body.stock = stock;
  const button = event.submitter;
  button.disabled = true;
  id("product-error").textContent = "";
  try {
    await request("catalog", { method: "PUT", body });
    editor.close();
    await refresh();
    notify("Produto salvo. O cardápio público já usa a nova configuração.");
  } catch (error) {
    id("product-error").textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function renderAvailability(open) {
  isStoreOpen = open;
  const status = id("order-store-status");
  status.textContent = open ? "Loja aberta · Recebendo pedidos" : "Loja fechada · Pedidos pausados";
  status.dataset.open = String(open);
  const button = id("toggle-store");
  button.textContent = open ? "Fechar loja" : "Abrir loja";
  button.disabled = changingAvailability;
}

async function refreshAvailability() {
  if (changingAvailability) return;
  const generation = ++availabilityRequest;
  const {acceptingOrders} = await request("store-profile");
  if (generation === availabilityRequest) renderAvailability(acceptingOrders);
}

id("toggle-store").onclick = async () => {
  if (changingAvailability || typeof isStoreOpen !== "boolean") return;
  const open = !isStoreOpen;
  changingAvailability = true;
  ++availabilityRequest;
  id("toggle-store").disabled = true;
  try {
    const {acceptingOrders} = await request("store-availability",{method:"PATCH",body:{acceptingOrders:open}});
    renderAvailability(acceptingOrders);
    storeForm.elements.acceptingOrders.checked = acceptingOrders;
    notify(acceptingOrders ? "Loja aberta para novos pedidos." : "Loja fechada para novos pedidos.");
  } catch (error) { notify(error.message,true); }
  finally {
    changingAvailability = false;
    id("toggle-store").disabled = false;
  }
};

async function refreshOrders() {
  const generation = ++orderRequest;
  const params = new URLSearchParams({scope:orderScope,page:orderPage,
    q:id("order-search").value.trim(),status:id("order-filter").value});
  ordersLoading = true;
  try {
    const result = await request("orders?" + params);
    if (generation !== orderRequest) return;
    orders = result.orders;
    orderStats = result.stats;
    ordersHaveMore = result.hasMore;
    renderOrders();
  } catch (error) {
    if (generation === orderRequest) throw error;
  } finally {
    if (generation === orderRequest) ordersLoading = false;
  }
}

function renderOrders() {
  id("order-stats").hidden = orderScope !== "today";
  for (const button of id("order-stats").querySelectorAll("[data-status]")) {
    const count = button.querySelector("span");
    if (count) count.textContent = orderStats[button.dataset.status] || 0;
    button.setAttribute("aria-pressed",String(button.dataset.status === id("order-filter").value));
  }
  id("order-pages").hidden = orderPage === 0 && !ordersHaveMore;
  id("order-prev").disabled = orderPage === 0;
  id("order-next").disabled = !ordersHaveMore;
  id("order-page").textContent = "Página " + (orderPage + 1);
  id("order-list").innerHTML = orders.map(order => {
    const pending = order.status === pendingStatus;
    const refused = order.status === "Recusado";
    const printState = order.printState || (order.printedAt ? "sent" : order.status === "Cancelado" ? "cancelled" : "waiting");
    const point = order.point;
    const map = point && Number.isFinite(point.lat) && Number.isFinite(point.lng)
      ? `<a class="text-link" href="https://maps.google.com/?q=${point.lat},${point.lng}" target="_blank" rel="noopener">Ver ponto no mapa ↗</a>` : "";
    return `<article class="surface order-card">
      <header class="order-head"><div><h2>${escape(order.customer.name)}</h2><p class="order-meta">#${escape(order.id)} · ${dateTime.format(new Date(order.createdAt))}</p></div>
      <div><strong>${currency.format(order.total)}</strong>${order.deliveryFee != null ? '<p class="order-meta">Entrega: ' + currency.format(order.deliveryFee) + '</p>' : ''}
      <div><span class="badge ${printState === "sent" ? "available" : ""}">${pending || refused ? order.status : printLabels[printState] || "Aguardando"}</span></div></div></header>
      <p>${escape(order.customer.phone)} · ${escape(order.payment)} · ${order.fulfillment === "pickup" ? "Retirada" : "Entrega"}</p>
      <p>${escape(order.address)}${order.reference ? " · " + escape(order.reference) : ""} ${map}</p>
      <ul>${order.items.map(item => `<li>${item.qty}× ${escape(item.name)}${item.options?.length ? " · " + escape(item.options.join(", ")) : ""}</li>`).join("")}</ul>
      ${order.note ? `<p><strong>Observação:</strong> ${escape(order.note)}</p>` : ""}
      ${pending ? `<footer class="order-footer">
        <button type="button" class="primary" data-decision="accept" data-decision-order="${escape(order.id)}">Aceitar pedido</button>
        <button type="button" class="secondary" data-decision="refuse" data-decision-order="${escape(order.id)}">Recusar pedido</button>
      </footer>` : refused ? "" : `<footer class="order-footer"><label>Status do pedido<select data-order="${escape(order.id)}">${orderStatuses.map(value => `<option ${order.status === value ? "selected" : ""}>${value}</option>`).join("")}</select></label>
      <button type="button" class="secondary" data-print-order="${escape(order.id)}" ${order.status === "Cancelado" || printState === "printing" ? "disabled" : ""}>${order.printedAt ? "Reimprimir" : "Imprimir pedido"}</button></footer>`}
    </article>`;
  }).join("") || '<p class="empty">' + (orderScope === "today" && !id("order-search").value && !id("order-filter").value
    ? "Nenhum pedido recebido hoje." : "Nenhum pedido encontrado.") + '</p>';
}

async function refreshPrinting(updateOptions = false) {
  const revision = ++printerRevision;
  const [printers, state] = await Promise.all([request("printers"), request("print-settings")]);
  if (view !== "printing" || revision !== printerRevision) return;
  renderPrinters(printers);
  renderPrintState(state, updateOptions);
  return printers;
}

function renderPrinters({ devices, selection }) {
  printerSelection = selection;
  id("printer-remove").hidden = !selection;
  const select = id("printer");
  printerChoices = devices.flatMap(device => device.names.map(name => ({ id: device.id, label: device.label, name })));
  select.replaceChildren(new Option("Escolher impressora", ""));
  printerChoices.forEach((choice, index) => select.add(new Option(choice.name + " · " + choice.label, String(index))));
  const selectedIndex = printerChoices.findIndex(choice => choice.id === selection?.device_id && choice.name === selection.printer_name);
  select.value = selectedIndex < 0 ? "" : String(selectedIndex);
  id("paper").value = selection?.layout || "driver";
  id("printer-form").hidden = printerChoices.length === 0;
  id("printer-status").textContent = selectedIndex >= 0 ? "Impressora selecionada: " + selection.printer_name :
    printerChoices.length ? "Escolha a impressora que vai receber os novos pedidos." :
    "Nenhuma impressora online. Inicie o agente no computador da loja e clique em Buscar impressoras.";
}

function renderPrintState(state, updateOptions = false) {
  if (updateOptions) {
    id("print-enabled").checked = state.enabled;
    id("print-copies").value = String(state.copies);
  }
  const device = state.device;
  if (device) {
    const report = device.seenAt ? " Último contato: " + dateTime.format(new Date(device.seenAt)) + "." : "";
    id("printer-status").textContent = device.printer + " · " + (device.name || "Computador da loja") +
      (device.online ? (device.queueReady ? " online." : " online. Atualize o agente para usar a nova fila.") : " offline ou impressora indisponível.") + report;
  }
  id("print-test").disabled = !device?.queueReady || state.queue.some(job => job.kind === "test" && ["waiting","printing"].includes(job.state));
  id("print-unqueued").textContent = state.unqueued
    ? state.unqueued + (state.unqueued === 1 ? " pedido aguardando o agente." : " pedidos aguardando o agente.")
    : "Nenhum pedido novo aguardando o agente.";
  id("print-activity").innerHTML = state.queue.map(job => `<article class="print-job">
    <div class="print-job-heading"><strong>${escape(job.label)} ${job.order_id ? "#" + escape(job.order_id) : ""}</strong>
    <span class="badge ${job.state === "sent" ? "available" : ""}">${printLabels[job.state] || "Aguardando"}</span></div>
    <small>${dateTime.format(new Date(job.created_at))}</small>
    ${job.error ? `<small>${escape(job.error)}</small>` : ""}
    </article>`).join("") || "<small>O histórico de comandos aparece aqui.</small>";
}

categories.forEach(category => {
  id("category-filter").add(new Option(category));
  productForm.elements.cat.add(new Option(category));
});
[pendingStatus,...orderStatuses,"Recusado"].forEach(status => id("order-filter").add(new Option(status)));
document.querySelectorAll("[data-view]").forEach(button => button.onclick = () => setView(button.dataset.view));
id("refresh").onclick = refresh;
id("new-product").onclick = () => openEditor();
id("editor-close").onclick = () => editor.close();
id("product-search").oninput = id("category-filter").onchange = id("availability-filter").onchange = renderProducts;
function loadOrderPage(page, delay = 0) {
  clearTimeout(orderSearchTimer);
  orderPage = page;
  ++orderRequest;
  ordersLoading = true;
  id("order-pages").hidden = true;
  id("order-list").innerHTML = '<p class="empty">Carregando pedidos…</p>';
  orderSearchTimer = setTimeout(() => refreshOrders().catch(error => {
    notify(error.message,true);
    id("order-list").innerHTML = '<p class="empty">Não foi possível consultar os pedidos.</p>';
  }), delay);
}
document.querySelectorAll("[data-scope]").forEach(button => {
  button.onclick = () => {
    if (orderScope === button.dataset.scope) return;
    orderScope = button.dataset.scope;
    id("order-filter").value = "";
    id("history-status").hidden = orderScope !== "history";
    document.querySelectorAll("[data-scope]").forEach(tab => tab.setAttribute("aria-pressed",String(tab === button)));
    id("order-stats").hidden = orderScope !== "today";
    loadOrderPage(0);
  };
});
id("order-stats").onclick = event => {
  const button = event.target.closest("button[data-status]");
  if (!button || id("order-filter").value === button.dataset.status) return;
  id("order-filter").value = button.dataset.status;
  for (const entry of id("order-stats").querySelectorAll("button")) entry.setAttribute("aria-pressed",String(entry === button));
  loadOrderPage(0);
};
id("order-search").oninput = () => loadOrderPage(0,250);
id("order-filter").onchange = () => loadOrderPage(0);
id("order-prev").onclick = () => loadOrderPage(orderPage - 1);
id("order-next").onclick = () => loadOrderPage(orderPage + 1);
productForm.onsubmit = saveProduct;
id("photo-remove").onclick = () => { pendingPhoto = ""; id("photo-input").value = ""; previewPhoto(""); };
id("photo-input").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  const context = editing;
  const save = productForm.querySelector("[type=submit]");
  save.disabled = true;
  try {
    const photo = await compressPhoto(file);
    if (!editor.open || editing !== context || event.target.files[0] !== file) return;
    pendingPhoto = photo;
    previewPhoto(photo);
    id("product-error").textContent = "";
  } catch (error) {
    id("product-error").textContent = error.message;
  } finally {
    save.disabled = false;
  }
};
id("product-list").onclick = async event => {
  const button = event.target.closest("button");
  if (!button) return;
  const product = products.find(candidate => candidate.id === (button.dataset.edit || button.dataset.toggle));
  if (!product) return;
  if (button.dataset.edit) return openEditor(product);
  button.disabled = true;
  try {
    await request("catalog/availability", { method: "PATCH", body: { id: product.id, active: !product.active } });
    product.active = !product.active;
    renderProducts();
    notify(product.active ? (product.stock === 0 ? "Produto habilitado. Reponha o estoque para colocá-lo à venda." : "Produto disponível no cardápio.") : "Produto ocultado do cardápio.");
  } catch (error) { notify(error.message, true); }
  finally { button.disabled = false; }
};
id("order-list").onchange = async event => {
  const select = event.target.closest("[data-order]");
  if (!select) return;
  const order = orders.find(candidate => candidate.id === select.dataset.order);
  select.disabled = true;
  try {
    const result = await request("status", { method: "PATCH", body: { id: order.id, status: select.value } });
    if (!result.ok) throw new Error("Pedido não encontrado.");
    order.status = select.value;
    renderOrders();
    notify("Status atualizado.");
  } catch (error) { select.value = order.status; notify(error.message, true); }
  finally { select.disabled = false; }
};
id("order-list").onclick = async event => {
  const decision = event.target.closest("[data-decision]");
  if (decision) {
    const accept = decision.dataset.decision === "accept";
    if (!accept && !window.confirm("Recusar este pedido? O cliente verá a recusa no acompanhamento.")) return;
    const buttons = decision.closest("footer").querySelectorAll("button");
    buttons.forEach(button => { button.disabled = true; });
    try {
      await request("order-decision",{method:"POST",body:{id:decision.dataset.decisionOrder,accept}});
      await refreshOrders();
      notify(accept ? "Pedido aceito." : "Pedido recusado.");
    } catch (error) {
      await refreshOrders();
      notify(error.message,true);
    } finally { buttons.forEach(button => { button.disabled = false; }); }
    return;
  }
  const button = event.target.closest("[data-print-order]");
  if (!button) return;
  const order = orders.find(candidate => candidate.id === button.dataset.printOrder);
  if (!order) return;
  if ((order.printedAt || ["failed","review"].includes(order.printState)) &&
    !window.confirm("Confira as vias que já saíram na impressora. Enviar mais uma impressão deste pedido?")) return;
  button.disabled = true;
  try {
    await request("print-requests", {method:"POST", body:{kind:"reprint",orderId:order.id}});
    notify("Pedido enviado para a fila. Acompanhe na aba Impressão.");
    await refreshOrders();
  } catch (error) { notify(error.message, true); }
  finally { button.disabled = false; }
};
async function changePrinter(method, body, message) {
  if (printerChanging) return;
  printerChanging = true;
  id("printer-find-status").textContent = "";
  ++printerRevision;
  const controls = ["printer-save","printer-remove","printer-find","printer","paper"].map(id);
  controls.forEach(control => { control.disabled = true; });
  try {
    await request("printers", { method, body });
    await refreshPrinting();
    if (view === "printing") notify(message);
  } catch (error) { if (view === "printing") notify(error.message, true); }
  finally {
    printerChanging = false;
    controls.forEach(control => { control.disabled = false; });
  }
}

id("printer-find").onclick = async () => {
  const button = id("printer-find");
  const status = id("printer-find-status");
  button.disabled = true;
  status.textContent = "Buscando impressoras… aguardando o agente no computador da loja.";
  try {
    let result = await refreshPrinting();
    if (!result || printerChanging) return;
    const started = result.checkedAt;
    for (let retry = 0; retry < 5 && !result.devices.some(device => device.seen_at >= started); retry++) {
      await new Promise(resolve => setTimeout(resolve,3500));
      if (view !== "printing" || printerChanging) return;
      result = await refreshPrinting();
      if (!result || printerChanging) return;
    }
    const fresh = result.devices.some(device => device.seen_at >= started);
    const count = result.devices.reduce((sum,device) => sum + device.names.length,0);
    if (!result.devices.length) {
      status.textContent = "Nenhum agente online. No computador da loja, confira se o ícone Sensação Mix está perto do relógio do Windows.";
    } else if (!fresh) {
      status.textContent = "O agente não respondeu à busca agora. A lista mostra as impressoras do último contato. Confira o agente e tente novamente.";
    } else if (!count) {
      status.textContent = "Agente online, mas nenhuma impressora encontrada. Confira se o Windows reconhece a impressora.";
    } else {
      status.textContent = count === 1 ? "1 impressora encontrada. Selecione e salve para usar." :
        count + " impressoras encontradas. Escolha uma e salve para usar.";
    }
  } catch (error) {
    if (view === "printing") status.textContent = error.message;
  } finally { button.disabled = false; }
};
id("printer-remove").onclick = () => {
  const selected = printerSelection;
  if (!selected || !window.confirm("Remover a impressora atual? Os pedidos ficam na fila até você selecionar outra.")) return;
  return changePrinter("DELETE",{deviceId:selected.device_id,printerName:selected.printer_name,layout:selected.layout},
    "Impressora removida. Selecione a nova impressora quando estiver disponível.");
};
id("printer-form").onsubmit = event => {
  event.preventDefault();
  const choice = printerChoices[Number(id("printer").value)];
  if (!choice || !id("printer").value) return;
  return changePrinter("PUT",{deviceId:choice.id,printerName:choice.name,layout:id("paper").value},"Impressora salva.");
};
id("print-options").onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    await request("print-settings", {method:"PUT", body:{enabled:id("print-enabled").checked,copies:Number(id("print-copies").value)}});
    notify("Preferências de impressão salvas.");
  } catch (error) { notify(error.message, true); }
  finally { button.disabled = false; }
};
id("print-test").onclick = async () => {
  const button = id("print-test");
  button.disabled = true;
  try {
    await request("print-requests", {method:"POST", body:{kind:"test"}});
    notify("Teste na fila. Confira a comanda no computador da loja.");
    renderPrintState(await request("print-settings"));
  } catch (error) { button.disabled = false; notify(error.message, true); }
};
id("login-form").onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  id("login-message").textContent = "";
  try {
    const { token } = await request("login", { method: "POST", body: { password: id("password").value } });
    sessionStorage.setItem(sessionKey, token);
    id("password").value = "";
    showDashboard();
  } catch (error) { id("login-message").textContent = error.message; }
  finally { button.disabled = false; }
};
id("logout").onclick = async () => {
  try { await request("logout", { method: "POST" }); }
  finally { showLogin(); }
};
setInterval(() => {
  if (view === "printing" && !document.hidden && !id("dashboard").hidden) {
    const revision = printerRevision;
    if (!printerChanging) request("print-settings").then(state => {
      if (view === "printing" && revision === printerRevision) renderPrintState(state);
    }).catch(() => {});
  }
  if (view === "orders" && !document.hidden && !id("dashboard").hidden) {
    refreshAvailability().catch(() => {});
    if (orderScope === "today" && !ordersLoading && !id("order-list").contains(document.activeElement) &&
        !id("order-list").querySelector(":disabled")) refreshOrders().catch(() => {});
  }
}, 12000);
if (sessionStorage.getItem(sessionKey)) showDashboard();
else showLogin();
