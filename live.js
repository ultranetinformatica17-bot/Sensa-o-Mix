(() => {
  document.querySelector(".demo-label")?.remove();
  const api = path => fetch("/api" + path, { headers: { "content-type": "application/json" } });
  const post = (path, value, token) => fetch("/api" + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(value)
  });
  const money = value => Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const safe = value => String(value == null ? "" : value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  async function readCustomer() {
    const response = await api("/customer/session");
    if (!response.ok) throw new Error("Não foi possível conferir sua conta. Tente novamente.");
    return (await response.json()).customer;
  }
  const storeSettings = window.storeProfile || Promise.resolve({});
  const closedMessage = "A loja está fechada no momento. Você poderá fazer seu pedido assim que ela reabrir.";
  const deliveryQuoteButton = document.getElementById("openDeliveryQuote");
  let deliveryPreference = {};
  try { deliveryPreference = JSON.parse(localStorage.getItem("sm-delivery-preference") || "{}") || {}; } catch {}
  let store = {};
  let storeStateRequest;
  const deliveryRates = () => new Map((store.deliveryRates || []).filter(rate=>rate.active !== false).map(rate=>[rate.neighborhood,rate.cents]));
  const restrictedDelivery = () => Boolean(store.deliveryRates?.length);
  const feeLabel = cents => cents === 0 ? "Grátis" : money(cents/100);
  const deliveryKey = value => String(value || "").trim().normalize("NFD")
    .replace(/\p{Diacritic}/gu,"").toLowerCase().replace(/\s+/g," ");
  const cepDigits = value => String(value || "").replace(/\D/g,"").slice(0,8);
  const formatCep = digits => digits.replace(/^(\d{5})(\d)/,"$1-$2");
  const cityKey = value => deliveryKey(value).split(/[,/]|\s+-\s+/)[0].replace(/\s+[a-z]{2}$/,"").trim();
  let mapNeighborhoods;

  async function findPostalAddress(cep) {
    const read = url => fetch(url,{signal:AbortSignal.timeout(5000)});
    let postal = null;
    try {
      const response = await read("https://brasilapi.com.br/api/cep/v2/" + cep);
      if (response.ok) {
        const {street,neighborhood,city,state,location} = await response.json();
        const {latitude,longitude} = location?.coordinates || {};
        const lat = Number(latitude), lng = Number(longitude);
        const point = latitude && longitude && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? {lat,lng} : null;
        postal = {street,neighborhood,city,state,point};
        if (street && neighborhood && city) return postal;
      }
    } catch {}
    try {
      const response = await read("https://viacep.com.br/ws/" + cep + "/json/");
      if (!response.ok) throw new Error("CEP indisponível");
      const data = await response.json();
      if (data.erro) return postal;
      return {
        street:data.logradouro || postal?.street,
        neighborhood:data.bairro || postal?.neighborhood,
        city:data.localidade || postal?.city,
        state:data.uf || postal?.state,
        point:postal?.point || null
      };
    } catch (error) {
      if (postal) return postal;
      throw error;
    }
  }

  async function resolveDeliveryPostal(cep) {
    const address = await findPostalAddress(cep);
    if (!address) throw new Error("CEP não encontrado. Confira os números e tente novamente.");
    const storeCity = store.city || "Montes Claros, MG";
    const storeState = storeCity.match(/(?:[,/]|\s+-)\s*([a-z]{2})$/i)?.[1].toUpperCase();
    if (cityKey(address.city) !== cityKey(storeCity) || (storeState && address.state && address.state !== storeState)) {
      throw new Error("Este CEP fica fora da cidade atendida pela loja.");
    }
    if (!address.street || !address.neighborhood) {
      throw new Error("Esse CEP não informa a rua e o bairro. Digite o CEP específico da sua rua.");
    }
    return {...address,cep};
  }

  function formatDeliveryAddress(postal,number) {
    return [postal.street,number,postal.neighborhood,"CEP " + formatCep(postal.cep)].join(", ");
  }

  async function neighborhoodMapPoint(neighborhood) {
    if (!mapNeighborhoods) {
      const response = await fetch("/bairros-montes-claros.json");
      if (!response.ok) return null;
      mapNeighborhoods = (await response.json()).neighborhoods;
    }
    const key = deliveryKey(neighborhood).replace(/^bairro\s+/,"");
    const match = mapNeighborhoods.find(([name]) => deliveryKey(name) === key);
    return match ? {lat:match[1],lng:match[2]} : null;
  }

  async function addPostalMapPoint(address) {
    const areaPoint = cityKey(address.city) === "montes claros" ?
      await neighborhoodMapPoint(address.neighborhood).catch(() => null) : null;
    const atPostalPoint = Boolean(address.point && (!areaPoint ||
      Math.hypot(address.point.lat - areaPoint.lat,address.point.lng - areaPoint.lng) <= .015));
    return {...address,atPostalPoint,mapPoint:atPostalPoint ? address.point : areaPoint};
  }

  function showPostalMap(preview, hint, postal) {
    preview.hidden = !postal;
    if (!postal) return;
    const point = postal.mapPoint;
    const mapElement = preview.querySelector("#map");
    mapElement.hidden = !point;
    if (!point) {
      hint.textContent = "Mapa indisponível para este CEP. Confira o endereço acima.";
      return;
    }
    const zoom = postal.atPostalPoint ? 16 : 14;
    hint.textContent = postal.atPostalPoint ? "Localização aproximada do CEP. Confira a rua e o número acima." :
      "Localização aproximada do bairro. Confira o endereço acima.";
    initMap({point,zoom,readOnly:true});
    if (!map) return;
    map.setView(point,zoom);
    marker.setLatLng(point);
    requestAnimationFrame(() => map?.invalidateSize());
  }

  function renderDeliveryQuote() {
    const rates = deliveryRates();
    const hint = document.getElementById("delivery-quote-hint");
    if (deliveryPreference.fulfillment === "pickup") hint.textContent = "Retirada • grátis";
    else if (rates.has(deliveryPreference.neighborhood)) {
      hint.textContent = deliveryPreference.neighborhood + " • " + feeLabel(rates.get(deliveryPreference.neighborhood));
    } else {
      const fees = [...rates.values()];
      hint.textContent = fees.length ? "A partir de " + money(Math.min(...fees)/100) :
        restrictedDelivery() ? "Somente retirada" : "Consultar por CEP";
    }
    deliveryQuoteButton.hidden = false;
  }

  deliveryQuoteButton.onclick = async () => {
    deliveryQuoteButton.disabled = true;
    try {
      await storeSettings;
      await refreshStoreOrderState();
      closeCart();
      window.openModal("Calcular taxa de entrega",`
        <form id="deliveryQuoteForm">
          <div class="delivery-quote-options" role="group" aria-label="Como deseja receber?">
            <label class="pay-option"><input type="radio" name="mode" value="delivery" checked> Entrega</label>
            <label class="pay-option"><input type="radio" name="mode" value="pickup"> Retirada</label>
          </div>
          <div id="quoteAddressFields">
            <div class="quote-search-row">
              <div class="field">
                <label for="quoteCep">CEP</label>
                <div class="quote-search-row">
                  <input id="quoteCep" name="cep" maxlength="9" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000">
                  <button class="quote-search-button" id="quoteFindCep" type="button" aria-label="Buscar CEP" title="Buscar CEP"><span aria-hidden="true">🔍</span></button>
                </div>
              </div>
              <div class="field quote-number">
                <label for="quoteNumber">Número</label>
                <input id="quoteNumber" name="number" maxlength="20" placeholder="Ex. 123">
              </div>
            </div>
            <output id="quoteSearchStatus" class="quote-search-status" aria-live="polite"></output>
            <div id="quoteMapPreview" hidden>
              <div id="map" aria-label="Localização aproximada do endereço"></div>
              <p id="quoteMapHint" class="map-hint"></p>
            </div>
          </div>
          <p class="delivery-quote-result" role="status"></p>
          <button type="submit" class="full-btn">Usar no pedido</button>
        </form>`);
      const form = document.getElementById("deliveryQuoteForm");
      const cep = form.elements.cep;
      const number = form.elements.number;
      const findCep = document.getElementById("quoteFindCep");
      const searchStatus = document.getElementById("quoteSearchStatus");
      const preview = document.getElementById("quoteMapPreview");
      const mapHint = document.getElementById("quoteMapHint");
      const result = form.querySelector(".delivery-quote-result");
      const confirm = form.querySelector('button[type="submit"]');
      const rates = deliveryRates();
      const rateNames = new Map([...rates.keys()].map(name=>[deliveryKey(name),name]));
      const savedPostal = deliveryPreference.postal;
      let resolved = typeof savedPostal?.atPostalPoint === "boolean" ? savedPostal : null;
      let busy = false;
      cep.value = formatCep(cepDigits(savedPostal?.cep));
      number.value = deliveryPreference.number || "";
      if (deliveryPreference.fulfillment === "pickup") form.elements.mode.value = "pickup";
      pickedPoint = null;

      function updateQuote() {
        const pickup = form.elements.mode.value === "pickup";
        const fee = rates.get(resolved?.neighborhood);
        document.getElementById("quoteAddressFields").hidden = pickup;
        cep.disabled = pickup;
        number.disabled = pickup;
        number.required = !pickup;
        findCep.disabled = busy;
        confirm.disabled = !pickup && (!resolved || !number.value.trim() || (restrictedDelivery() && fee == null));
        result.hidden = !pickup && !resolved;
        result.textContent = pickup ? "Retirada grátis" + (store.address ? " · " + [store.address,store.area].filter(Boolean).join(" · ") : "") :
          !restrictedDelivery() ? "Taxa a confirmar com a loja." :
          fee == null ? "A loja não atende este bairro. Escolha outro endereço ou retire na loja." : "Taxa de entrega · " + feeLabel(fee);
        if (!pickup && !preview.hidden) requestAnimationFrame(() => map?.invalidateSize());
      }

      function showPostalAddress() {
        searchStatus.textContent = resolved ? [resolved.street,resolved.neighborhood,resolved.city].join(" · ") : "";
        showPostalMap(preview,mapHint,resolved);
      }

      cep.addEventListener("input", () => {
        cep.value = formatCep(cepDigits(cep.value));
        if (resolved?.cep === cepDigits(cep.value)) return;
        resolved = null;
        showPostalAddress();
      });
      cep.addEventListener("keydown", event => {
        if (event.key === "Enter") {
          event.preventDefault();
          findCep.click();
        }
      });
      findCep.onclick = async () => {
        const digits = cepDigits(cep.value);
        if (digits.length !== 8) {
          searchStatus.textContent = "Digite os 8 números do CEP.";
          cep.focus();
          return;
        }
        if (resolved?.cep === digits) {
          number.focus();
          return;
        }
        busy = true;
        updateQuote();
        searchStatus.textContent = "Buscando CEP…";
        try {
          const address = await addPostalMapPoint(await resolveDeliveryPostal(digits));
          const stillSearching = () => cepDigits(cep.value) === digits && !cep.disabled &&
            form.isConnected && form.closest(".modal-backdrop")?.classList.contains("open");
          if (!stillSearching()) return;
          resolved = {...address,
            neighborhood:rateNames.get(deliveryKey(address.neighborhood)) || address.neighborhood};
          showPostalAddress();
          number.focus();
        } catch (error) {
          searchStatus.textContent = error instanceof TypeError || error.name === "TimeoutError" ?
            "Não foi possível consultar o CEP agora. Tente novamente." : error.message;
        } finally {
          busy = false;
          if (form.isConnected) updateQuote();
        }
      };
      form.oninput = updateQuote;
      form.onchange = () => {
        updateQuote();
        if (form.elements.mode.value === "delivery" && resolved && !map) showPostalAddress();
      };
      form.onsubmit = event => {
        event.preventDefault();
        if (confirm.disabled) return;
        const fulfillment = form.elements.mode.value;
        deliveryPreference = fulfillment === "pickup" ? {...deliveryPreference,fulfillment} : {
          fulfillment,postal:resolved,neighborhood:resolved.neighborhood,street:resolved.street,number:number.value.trim(),
          address:formatDeliveryAddress(resolved,number.value.trim()),
          point:null
        };
        try { localStorage.setItem("sm-delivery-preference",JSON.stringify(deliveryPreference)); } catch {}
        renderDeliveryQuote();
        closeModal();
        deliveryQuoteButton.focus();
      };
      if (!cep.value && deliveryPreference.fulfillment !== "pickup") cep.focus();
      if (form.elements.mode.value === "delivery") showPostalAddress();
      updateQuote();
    } catch {
      window.toast("Não foi possível consultar as taxas de entrega. Tente novamente.");
    } finally { deliveryQuoteButton.disabled = false; }
  };
  const banner = document.querySelector(".hero");
  const bannerGreeting = banner.querySelector(".eyebrow");
  const bannerTitle = banner.querySelector("h1");
  const defaultGreeting = bannerGreeting.textContent;
  const defaultBannerTitle = [...bannerTitle.childNodes].map(node => node.cloneNode(true));
  let shownBannerTitle;

  function renderBanner() {
    const promotion = store.heroMode === "promotion" ? store.heroPromotion : "";
    const title = promotion || store.heroTitle || "";
    banner.dataset.bannerMode = promotion ? "promotion" : "phrase";
    const greeting = promotion ? "Promoção do dia" : store.heroGreeting || store.welcome || defaultGreeting;
    if (bannerGreeting.textContent !== greeting) bannerGreeting.textContent = greeting;
    if (shownBannerTitle === title) return;
    if (title) bannerTitle.textContent = title;
    else bannerTitle.replaceChildren(...defaultBannerTitle);
    shownBannerTitle = title;
  }

  function renderStoreOrderState() {
    const details = document.getElementById("store-order-info");
    const closed = store.acceptingOrders === false;
    details.dataset.closed = String(closed);
    const status = closed ? closedMessage : ["Loja aberta · Aceitando pedidos",
      store.minimumCents ? "Pedido mínimo " + money(store.minimumCents/100) : ""].filter(Boolean).join(" · ");
    if (details.textContent !== status) details.textContent = status;
    renderBanner();
    renderDeliveryQuote();
    renderCart();
  }
  function refreshStoreOrderState() {
    if (!storeStateRequest) {
      storeStateRequest = api("/loja").then(async response => {
        if (!response.ok) throw new Error("Não foi possível consultar se a loja está aberta. Tente novamente.");
        store = {...store,...await response.json()};
        renderStoreOrderState();
      }).finally(() => { storeStateRequest = null; });
    }
    return storeStateRequest;
  }
  storeSettings.then(profile => {
    store = profile;
    renderStoreOrderState();
  });
  const syncStore = () => { if (!document.hidden) refreshStoreOrderState().catch(() => {}); };
  document.addEventListener("visibilitychange",syncStore);
  document.getElementById("mobileCart").addEventListener("click",syncStore);
  setInterval(syncStore,30000);
  window.productPhoto = product => product.photo
    ? '<img class="product-photo" src="' + safe(product.photo) + '" alt="' + safe(product.name) + '" data-placeholder="' +
      safe(product.icon || "") + '" referrerpolicy="no-referrer" loading="lazy">'
    : "<span>" + safe(product.icon) + "</span>";
  document.addEventListener("error",event => {
    if (!event.target.matches?.("img[data-placeholder]")) return;
    const fallback = document.createElement("span");
    fallback.textContent = event.target.dataset.placeholder;
    event.target.replaceWith(fallback);
  },true);
  let catalogRequest;
  let available = new Map();
  const families = [
    {id:"sizes-cup",name:"no copo",pattern:/^acai-(?:cop-\d+|1l)$/,bases:["Açaí","Cupuaçu"]},
    {id:"sizes-bowl",name:"na tigela",pattern:/^acai-tig-\d+$/,bases:["Açaí","Cupuaçu"]},
    {id:"sizes-shake",name:"Milk-shake",pattern:/^shake-\d+$/}
  ];
  const cardsFor = family => (family.bases || [""]).map((base,index) => ({
    id: base ? family.id + "-" + index : family.id,
    name: base ? base + " " + family.name : family.name,
    base, family
  }));
  const familyCards = families.flatMap(cardsFor);
  const itemName = (product,choice) => choice === "Cupuaçu" && product.customization?.choice === "Base"
    ? product.name.replace(/^Açaí/i,"Cupuaçu") : product.name;
  window.menuCards = list => {
    const variants = new Map(families.map(family => [family.id,list.filter(product => family.pattern.test(product.id))]));
    return list.flatMap(product => {
      const family = families.find(entry => entry.pattern.test(product.id));
      if (!family) return [product];
      const sizes = variants.get(family.id);
      if (sizes[0] !== product) return [];
      const photo = sizes.find(size => size.photo)?.photo;
      const cupuacuPhoto = sizes.find(size => size.cupuacuPhoto)?.cupuacuPhoto;
      return familyCards.filter(card => card.family === family).map(card => ({
        ...product,id:card.id,name:card.name,cat:card.base || product.cat,desc:"Escolha o tamanho e personalize seu pedido.",
        price:Math.min(...sizes.map(size => size.price)),from:true,photo:card.base === "Cupuaçu" ? cupuacuPhoto || photo : photo
      }));
    });
  };

  function itemSummary(item, product) {
    const rule = product.customization || {};
    const ids = item.addons || [];
    const extras = new Map();
    let price = Math.round(product.price*100);
    for (const id of ids) {
      const addon = available.get(id);
      if (!addon?.toppingGroup) return {price:price/100,options:["Adicional indisponível. Edite este item."],invalid:true};
      price += Math.round(addon.price*100);
      extras.set(id,(extras.get(id) || 0)+1);
    }
    const options = [];
    const choice = item.choice || rule.defaultChoice;
    const invalid = !!rule.values && !rule.values.includes(choice);
    if (invalid) options.push("Complete a montagem do item.");
    else if (choice && rule.choice) options.push(rule.choice + ": " + choice);
    extras.forEach((count,id) => options.push(count + "× " + toppingName(available.get(id))));
    if (item.note) options.push("Obs.: " + item.note);
    return {price:price/100,options,invalid};
  }
  const toppingName = product => product.name.replace(/^Adicional\s*[·–-]\s*/i,"");
  function renderPhotoCredits(menu) {
    const entries = menu.filter(product => product.photoCredit);
    const panel = document.getElementById("photo-credits");
    if (!panel) return;
    panel.hidden = !entries.length;
    document.getElementById("photo-credit-list").innerHTML = entries.map(product => {
      const {source,author,license} = product.photoCredit;
      const licenseUrl = license === "cc0" ? "https://creativecommons.org/publicdomain/zero/1.0/"
        : license === "public-domain" ? "https://creativecommons.org/publicdomain/mark/1.0/"
        : "https://creativecommons.org/licenses/" + license + "/";
      const licenseName = license === "public-domain" ? "Domínio público" : license === "cc0" ? "CC0" : license && "CC " + license.replace("/", " ").toUpperCase();
      return '<li><a href="' + safe(source) + '" target="_blank" rel="noopener">' + safe(toppingName(product)) +
        '</a> · ' + safe(author) + (licenseName ? ' · <a href="' + safe(licenseUrl) + '" target="_blank" rel="noopener">' + safe(licenseName) + '</a>' : '') + '</li>';
    }).join("");
  }
  const sizeName = product => product.id === "acai-1l" ? "1 litro" : (product.name.match(/\d+\s*ml/i)?.[0] || product.name);

  function quantityControl(label,field,min,max) {
    return '<div class="quantity-stepper" role="group" aria-label="' + safe(label) + '" data-min="' + min + '" data-max="' + max + '">' +
      '<button type="button" data-step="-1" aria-label="Diminuir ' + safe(label) + '">−</button>' +
      '<span data-count aria-live="polite">' + min + '</span>' + field +
      '<button type="button" data-step="1" aria-label="Aumentar ' + safe(label) + '">+</button></div>';
  }

  function configureItem(id,index) {
    const existing = Number.isInteger(index) ? cart[index] : null;
    const card = familyCards.find(entry => entry.id === id);
    const family = card?.family || (existing && families.find(entry => entry.pattern.test(id)));
    const selectedBase = card?.base || (family?.bases && (existing?.choice || family.bases[0])) || "";
    const choices = family ? [...available.values()].filter(product => family.pattern.test(product.id)).sort((a,b)=>a.price-b.price) :
      [available.get(id)].filter(Boolean);
    if (!choices.length || choices[0].toppingGroup) return window.toast("Produto indisponível.");
    if (!existing) closeCart();
    const rule = choices[0].customization || {};
    const toppings = rule.toppings ? [...available.values()].filter(product => product.toppingGroup) : [];
    const group = (key,title,limit) => {
      const entries = toppings.filter(addon => addon.toppingGroup === key);
      return entries.length ? '<fieldset class="compose-group" data-limit="' + limit + '"><legend>' + title +
        '</legend><p class="small-note">Opcional. Escolha até ' + limit + '.</p>' + entries.map(addon =>
          '<div class="compose-addon">' + (addon.photo ? '<span class="addon-photo" aria-hidden="true">' + window.productPhoto(addon) + '</span>' : '') +
          '<span class="addon-description">' + safe(toppingName(addon)) + '<small> + ' + money(addon.price) +
          '</small></span>' + quantityControl(toppingName(addon), '<input type="hidden" value="0" data-addon="' + safe(addon.id) + '">',0,limit) +
          '</div>').join("") + '</fieldset>' : "";
    };
    const initialPhoto = selectedBase === "Cupuaçu" ? choices[0].cupuacuPhoto || choices[0].photo : choices[0].photo;
    window.openModal(existing ? "Editar " + itemName(existing,selectedBase) : card?.name || choices[0].name,
      '<form id="compose-item">' + (initialPhoto ? '<div class="compose-photo">' + window.productPhoto({...choices[0],name:card?.name || itemName(choices[0],selectedBase),photo:initialPhoto}) + '</div>' : '') +
      '<p>' + safe(family ? "Monte uma porção do seu jeito." : choices[0].desc) + '</p>' +
      (family ? '<label class="field">Tamanho<select name="sku" required><option value="">Escolha o tamanho</option>' +
        choices.map(p=>'<option value="' + safe(p.id) + '">' + safe(sizeName(p)) + ' · ' + money(p.price) + '</option>').join("") +
        '</select></label>' : '<input type="hidden" name="sku" value="' + safe(choices[0].id) + '">') +
      (selectedBase ? '<input type="hidden" name="choice" value="' + safe(selectedBase) + '">' : rule.values ? '<label class="field">' + safe(rule.choice) + '<select name="choice" required><option value="">Escolha uma opção</option>' +
        rule.values.map(value=>'<option value="' + safe(value) + '">' + safe(value) + '</option>').join("") + '</select></label>' : '') +
      group("extra","Adicionais",20) + group("fruit","Frutas",6) +
      '<label class="field">Observação do item<textarea name="note" maxlength="180" placeholder="Ex.: sem cebola"></textarea></label>' +
      '<div class="field">Quantidade' + quantityControl("quantidade do item",'<input name="qty" type="hidden" value="1">',1,30) + '</div>' +
      '<div class="total-row"><span>Total do item</span><strong id="compose-total"></strong></div>' +
      '<p id="compose-error" class="small-note" role="alert"></p><button type="submit" class="full-btn">' +
      (existing ? "Salvar alterações" : "Adicionar à sacola") + '</button></form>');
    const form = document.getElementById("compose-item");
    form.closest(".modal").scrollTop = 0;
    if (existing) {
      form.elements.sku.value = existing.id;
      form.elements.note.value = existing.note || "";
      form.elements.qty.value = existing.qty;
      for (const field of form.querySelectorAll("[data-addon]")) {
        field.value = (existing.addons || []).filter(id => id === field.dataset.addon).length;
      }
    }
    if (form.elements.choice) form.elements.choice.value = existing?.choice || selectedBase || rule.defaultChoice || "";
    function readSelection() {
      const groups = [...form.querySelectorAll("[data-limit]")];
      let invalid = false;
      const addons = groups.flatMap(group => {
        const selected = [...group.querySelectorAll("[data-addon]")].flatMap(field =>
          Array(Math.min(Number(group.dataset.limit),Math.max(0,Math.trunc(Number(field.value)) || 0))).fill(field.dataset.addon));
        if (selected.length > Number(group.dataset.limit)) invalid = true;
        return selected;
      });
      return {addons,invalid,choice:form.elements.choice?.value || "",note:form.elements.note.value.trim(),qty:Number(form.elements.qty.value)};
    }
    const groupCount = group => Array.from(group.querySelectorAll("[data-addon]")).reduce((sum,field) => sum + Number(field.value),0);
    form.onclick = event => {
      const button = event.target.closest("[data-step]");
      if (!button || button.getAttribute("aria-disabled") === "true") return;
      const field = button.closest(".quantity-stepper").querySelector("input");
      field.value = Number(field.value) + Number(button.dataset.step);
      form.oninput();
    };
    form.oninput = () => {
      const groupsAtLimit = new Set([...form.querySelectorAll("[data-limit]")].filter(group => groupCount(group) >= Number(group.dataset.limit)));
      for (const stepper of form.querySelectorAll(".quantity-stepper")) {
        const count = Number(stepper.querySelector("input").value);
        const display = stepper.querySelector("[data-count]");
        if (display.textContent !== String(count)) display.textContent = count;
        stepper.querySelector('[data-step="-1"]').setAttribute("aria-disabled", count <= Number(stepper.dataset.min));
        stepper.querySelector('[data-step="1"]').setAttribute("aria-disabled", count >= Number(stepper.dataset.max) || groupsAtLimit.has(stepper.closest("[data-limit]")));
      }
      const product = available.get(form.elements.sku.value);
      const selected = readSelection();
      const total = product && itemSummary(selected,product).price * selected.qty;
      document.getElementById("compose-total").textContent = product ? money(total) : "Escolha o tamanho";
      document.getElementById("compose-error").textContent = selected.invalid ? "Confira o limite de cada grupo." : "";
      const preview = form.querySelector(".compose-photo img");
      const display = product || choices[0];
      const photo = (selected.choice === "Cupuaçu" && display.cupuacuPhoto) || display.photo;
      if (preview && photo && preview.getAttribute("src") !== photo) preview.src = photo;
    };
    form.oninput();
    form.onsubmit = event => {
      event.preventDefault();
      if (!existing && store.acceptingOrders === false) return window.toast(closedMessage);
      const product = available.get(form.elements.sku.value);
      const selected = readSelection();
      if (!product || selected.invalid) return;
      const summary = itemSummary(selected,product);
      if (summary.invalid) return;
      const line = {...product,...selected,...summary,name:itemName(product,selected.choice)};
      if (existing && cart[index] === existing) cart[index]=line;
      else if (!existing) cart.push(line);
      else { closeModal(); openCart(); return window.toast("A sacola mudou. Abra o item novamente."); }
      closeModal();
      saveCart();
      renderCart();
      if (existing) openCart();
      window.toast(existing ? "Item atualizado." : "Adicionado à sacola.");
    };
  }
  async function startItem(id) {
    try {
      await storeSettings;
      await refreshStoreOrderState();
    } catch (error) {
      window.toast(store.acceptingOrders === false ? closedMessage : error.message);
      return;
    }
    if (store.acceptingOrders === false) return window.toast(closedMessage);
    configureItem(id);
  }
  window.addProduct = window.addPromo = startItem;
  window.editCartItem = index => { if (cart[index]) configureItem(cart[index].id,index); };
  document.getElementById("clear-cart").onclick = () => {
    if (!cart.length || !window.confirm("Remover todos os itens da sacola?")) return;
    cart.length = 0;
    saveCart();
    renderCart();
  };
  function refreshCatalog() {
    if (catalogRequest) return catalogRequest;
    catalogRequest = api("/menu").then(async response => {
      if (!response.ok) throw new Error("O cardápio está temporariamente indisponível.");
      const menu = await response.json();
      renderPhotoCredits(menu);
      products.splice(0, products.length, ...menu.filter(p => p.cat !== "Promoções" && !p.toppingGroup).map(p => ({ ...p, hot: p.cat === "Hot dogs" })));
      promos.splice(0, promos.length, ...menu.filter(p => p.cat === "Promoções"));
      const updated = new Map(menu.map(p => [p.id, p]));
      available = updated;
      for (let i = cart.length - 1; i >= 0; i--) {
        const current = available.get(cart[i].id);
        if (!current || current.toppingGroup) cart.splice(i, 1);
        else cart[i] = { ...cart[i], ...current, ...itemSummary(cart[i],current), name:itemName(current,cart[i].choice) };
      }
      saveCart(); renderCart(); renderCartCount(); renderProducts();
    }).finally(() => { catalogRequest = null; });
    return catalogRequest;
  }
  refreshCatalog().catch(error => window.toast(error.message));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !document.querySelector("#modalBackdrop.open")) refreshCatalog().catch(() => {});
  });

  const oldCart = window.renderCart;
  window.renderCart = function () {
    oldCart();
    const warning = cartWarning();
    document.getElementById("clear-cart").hidden = !cart.length;
    const status = document.getElementById("cart-order-status");
    const closed = store.acceptingOrders === false;
    status.dataset.closed = String(closed);
    status.textContent = cart.length || closed ? warning : "";
    const checkout = document.getElementById("checkoutBtn");
    checkout.disabled = !cart.length || !!warning;
    checkout.textContent = closed ? "Loja fechada" : "Continuar para o pedido";
    checkout.style.opacity = checkout.disabled ? ".55" : "1";
  };
  function cartWarning() {
    if (store.acceptingOrders === false) return closedMessage;
    if (cart.some(item => item.invalid)) return "Edite na sacola os itens com montagem pendente.";
    const cents = cart.reduce((sum,item) => sum+Math.round(item.price*100)*item.qty,0);
    return cents < (store.minimumCents || 0) ? "Pedido mínimo " + money(store.minimumCents/100) +
      ". Faltam " + money((store.minimumCents-cents)/100) + "." : "";
  }

  function checkoutDelivery(form,deliveryStep) {
    const fulfillment = form.elements.fulfillment;
    const savedAddress = form.elements.custAddress.value;
    const fields = document.getElementById("addressFields");
    fields.innerHTML = `
      <div class="quote-search-row">
        <div class="field">
          <label for="checkoutCep">CEP</label>
          <div class="quote-search-row">
            <input id="checkoutCep" name="cep" maxlength="9" inputmode="numeric" autocomplete="postal-code" placeholder="00000-000" pattern="[0-9]{5}-[0-9]{3}">
            <button class="quote-search-button" type="button" aria-label="Buscar CEP">🔍</button>
          </div>
        </div>
        <div class="field quote-number">
          <label for="checkoutNumber">Número</label>
          <input id="checkoutNumber" name="number" maxlength="20" placeholder="Ex. 123" pattern=".*[^ ].*">
        </div>
      </div>
      <output class="quote-search-status" aria-live="polite"></output>
      <div id="checkoutMapPreview" hidden>
        <div id="map" aria-label="Localização aproximada do endereço"></div>
        <p class="map-hint"></p>
      </div>
      <input type="hidden" name="custAddress" id="custAddress">
      <input type="hidden" name="deliveryNeighborhood">
    `;
    const cep = form.elements.cep;
    const number = form.elements.number;
    const address = form.elements.custAddress;
    const neighborhood = form.elements.deliveryNeighborhood;
    const find = fields.querySelector("button");
    const status = fields.querySelector("output");
    const preview = fields.querySelector("#checkoutMapPreview");
    const mapHint = preview.querySelector(".map-hint");
    const totalRow = form.querySelector(".total-row");
    const summary = document.createElement("p");
    summary.className = "small-note";
    totalRow.before(summary);
    const notice = totalRow.nextElementSibling;
    const subtotal = cart.reduce((sum,item)=>sum+Math.round(item.price*100)*item.qty,0);
    let resolved = null;
    let displayedPostal = null;
    let pending = null;
    let error = "";
    const saved = (deliveryPreference.address || savedAddress).match(/,\s*([^,]+),\s*[^,]+,\s*CEP\s*(\d{5}-?\d{3})$/i);
    cep.value = formatCep(cepDigits(deliveryPreference.postal?.cep || saved?.[2]));
    number.value = deliveryPreference.number || saved?.[1]?.trim() || "";

    function update() {
      const pickup = fulfillment.value === "pickup";
      const rates = deliveryRates();
      const postal = !pickup && resolved?.cep === cepDigits(cep.value) ? resolved : null;
      const rateName = postal && [...rates.keys()].find(name => deliveryKey(name) === deliveryKey(postal.neighborhood));
      const rate = pickup ? 0 : rates.get(rateName);
      const valid = postal && number.value.trim() && (!restrictedDelivery() || rateName);
      fields.style.display = pickup ? "none" : "";
      cep.disabled = number.disabled = pickup;
      cep.required = number.required = !pickup;
      find.disabled = pending?.cep === cepDigits(cep.value);
      address.value = valid ? formatDeliveryAddress({...postal,neighborhood:rateName || postal.neighborhood},number.value.trim()) : "";
      neighborhood.value = rateName || "";
      if (postal) {
        const description = [postal.street,number.value.trim(),postal.neighborhood,postal.city].filter(Boolean).join(", ");
        status.textContent = description + (restrictedDelivery() && !rateName ? " · A loja não atende este bairro. Escolha outro endereço ou retire na loja." :
          rateName ? " · Entrega: " + feeLabel(rate) : "");
      } else status.textContent = error || (find.disabled ? "Buscando CEP…" : "");
      if (postal !== displayedPostal) {
        displayedPostal = postal;
        showPostalMap(preview,mapHint,postal);
      }
      form.dataset.deliveryFee = rate == null ? "" : String(rate);
      summary.textContent = rate == null ? "" : "Produtos " + money(subtotal/100) + " + entrega " + money(rate/100);
      summary.hidden = rate == null || pickup;
      totalRow.querySelector("span").textContent = rate == null ? "Total dos produtos" : "Total do pedido";
      totalRow.querySelector("strong").textContent = money((subtotal+(rate || 0))/100);
      if (notice?.matches(".small-note")) {
        notice.hidden = pickup || rate != null;
        notice.textContent = "A loja confirmará a taxa de entrega.";
      }
    }

    function search() {
      const digits = cepDigits(cep.value);
      if (fulfillment.value === "pickup" || digits.length !== 8 || resolved?.cep === digits) return Promise.resolve();
      if (pending?.cep === digits) return pending.promise;
      error = "";
      const request = {cep:digits};
      pending = request;
      request.promise = resolveDeliveryPostal(digits).then(addPostalMapPoint).then(postal => {
        if (pending === request && cepDigits(cep.value) === digits) resolved = postal;
      }).catch(failure => {
        if (pending === request && cepDigits(cep.value) === digits) {
          error = failure instanceof TypeError || failure.name === "TimeoutError" ?
            "Não foi possível consultar o CEP agora. Tente novamente." : failure.message;
        }
      }).finally(() => {
        if (pending === request) pending = null;
        if (form.isConnected) update();
      });
      update();
      return request.promise;
    }

    cep.oninput = () => {
      cep.value = formatCep(cepDigits(cep.value));
      error = "";
      update();
      void search();
    };
    find.onclick = () => { if (cep.reportValidity()) void search(); };
    number.oninput = update;
    fulfillment.addEventListener("change",() => { update(); void search(); });
    form.addEventListener("deliveryrateschange",() => { update(); deliveryStep(); });
    update();
    return {
      search,
      async confirm() {
        if (fulfillment.value === "pickup") return true;
        await search();
        if (!address.value) { cep.focus(); return false; }
        deliveryPreference = {fulfillment:"delivery",postal:resolved,number:number.value.trim(),
          address:address.value,neighborhood:neighborhood.value || resolved.neighborhood};
        try { localStorage.setItem("sm-delivery-preference",JSON.stringify(deliveryPreference)); } catch {}
        renderDeliveryQuote();
        return true;
      }
    };
  }

  function checkoutSteps(form) {
    const parts = [...form.children];
    const sections = [parts.slice(0,2),parts.slice(2,4),parts.slice(4)];
    const progress = document.createElement("p");
    progress.className = "checkout-progress";
    progress.setAttribute("aria-live","polite");
    form.prepend(progress);
    const back = document.createElement("button");
    back.type = "button";
    back.className = "text-button";
    back.textContent = "Voltar";
    const next = document.createElement("button");
    next.type = "button";
    next.className = "full-btn";
    next.textContent = "Continuar";
    form.append(next,back);
    form.noValidate = true;
    let current = 0;
    const panels = sections.map(nodes => {
      const section = document.createElement("section");
      nodes[0].before(section);
      section.append(...nodes);
      return section;
    });
    const review = document.createElement("ul");
    review.className = "cart-options";
    cart.forEach(item => {
      const row = document.createElement("li");
      row.textContent = item.qty + "× " + item.name + " · " + money(item.price*item.qty);
      review.append(row);
    });
    panels[2].prepend(review);
    const headings = ["Identificação","Entrega ou retirada","Pagamento e revisão"];
    function show(step) {
      current = step;
      progress.textContent = "Etapa " + (step+1) + " de 3 · " + headings[step];
      panels.forEach((panel,index) => { panel.hidden = index !== step; });
      next.hidden = step === 2;
      if (step === 1) void delivery.search();
      document.querySelector(".modal")?.scrollTo(0,0);
    }
    function validate(step) {
      for (const field of panels[step].querySelectorAll("input,textarea,select")) {
        if (field.getClientRects().length && !field.reportValidity()) return false;
      }
      return true;
    }
    next.onclick = async () => {
      const step = current;
      if (!validate(step)) return;
      next.disabled = true;
      try {
        if (step === 1 && !await delivery.confirm()) return;
        if (step === current && form.isConnected) show(step+1);
      } finally { next.disabled = false; }
    };
    back.onclick = () => {
      if (current) show(current-1);
      else { closeModal(); openCart(); }
    };
    form.addEventListener("submit",event => {
      if (current === 2 && validate(current)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (current < 2) next.click();
    },true);
    const delivery = checkoutDelivery(form,()=>show(1));
    show(0);
  }

  const oldCheckout = window.checkout;
  window.checkout = async function () {
    let profile;
    try {
      await storeSettings;
      await refreshStoreOrderState();
      const warning = cartWarning();
      if (warning) { openCart(); window.toast(warning); return; }
      profile = await readCustomer();
    }
    catch (error) { window.toast(error.message); return; }
    oldCheckout(true);
    pickedPoint = null;
    const receiving = document.getElementById("fulfillment");
    if (receiving && deliveryPreference.fulfillment === "pickup") {
      receiving.value = "pickup";
      receiving.dispatchEvent(new Event("change"));
    }
    const notice = document.querySelector("#checkoutForm .notice");
    const button = document.querySelector('#checkoutForm button[type="submit"]');
    if (!button) return;
    try {
      const saved = JSON.parse(localStorage.getItem("sm-customer") || "{}");
      document.querySelector("#custPhone").value = profile?.phone || saved.phone || "";
      document.querySelector("#custName").value = profile?.name || saved.name || "";
      if (!profile) {
        document.getElementById("custAddress").value = saved.address || "";
        document.getElementById("reference").value = saved.reference || "";
      }
    } catch { /* The checkout still works without a saved profile. */ }
    if (profile) {
      document.querySelector("#custPhone").value = profile.phone;
      document.querySelector("#custPhone").readOnly = true;
      document.querySelector("#custAddress").value = profile.address || "";
      document.querySelector("#reference").value = profile.reference || "";
    }
    if (notice) {
      notice.textContent = profile ? "Este pedido ficará no histórico da sua conta." :
        "Acompanhe em Pedidos neste navegador. Seus dados ficam preenchidos para a próxima compra.";
    }
    if (button) button.textContent = "Confirmar pedido";
    const {available} = await storeSettings;
    if (available && button?.isConnected) {
      const consent = document.createElement("label");
      consent.style.cssText = "display:flex;align-items:flex-start;gap:8px;margin:12px 0";
      const choice = document.createElement("input");
      choice.type = "checkbox";
      choice.name = "whatsappConsent";
      consent.append(choice,"Quero receber a confirmação e as atualizações deste pedido pelo WhatsApp.");
      button.before(consent);
    }
    checkoutSteps(document.getElementById("checkoutForm"));
  };
  window.submitDemoOrder = async function (event) {
    event.preventDefault();
    const checkoutForm = event.currentTarget;
    const form = new FormData(checkoutForm);
    const customer = { name: String(form.get("custName") || "").trim(), phone: String(form.get("custPhone") || "").trim() };
    const payload = {
      customer, fulfillment: form.get("fulfillment"), address: form.get("custAddress") || "",
      deliveryNeighborhood: form.get("deliveryNeighborhood") || "",
      deliveryFeeCents: checkoutForm.dataset.deliveryFee === "" ? undefined : Number(checkoutForm.dataset.deliveryFee),
      reference: form.get("reference") || "", point: form.get("fulfillment") === "delivery" ? pickedPoint : null,
      payment: form.get("payment"), note: form.get("orderNote") || "", items: cart,
      useAccount: document.querySelector("#custPhone").readOnly,
      whatsappConsent: form.has("whatsappConsent")
    };
    const button = document.querySelector('#checkoutForm button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = "Enviando pedido…"; }
    try {
      const response = await post("/orders", payload), data = await response.json();
      if (data.closed) {
        store.acceptingOrders = false;
        renderStoreOrderState();
        closeModal();
        openCart();
        window.toast(closedMessage);
        return;
      }
      if (response.status === 401 && payload.useAccount) {
        location.assign("./conta.html?voltar=pedido");
        return;
      }
      if (data.deliveryChanged) {
        await refreshStoreOrderState();
        checkoutForm.dispatchEvent(new Event("deliveryrateschange"));
        throw new Error(data.error);
      }
      if (response.status === 409) {
        closeModal();
        await refreshCatalog();
        openCart();
        window.toast(data.error || "Confira os itens atualizados na sacola.");
        return;
      }
      if (!response.ok) throw new Error(data.error || "Não foi possível enviar o pedido.");
      if (!payload.useAccount) {
        try {
          const previous = JSON.parse(localStorage.getItem("sm-customer") || "{}");
          const address = payload.fulfillment === "delivery" ? payload.address : previous.address || "";
          const reference = payload.fulfillment === "delivery" ? payload.reference : previous.reference || "";
          localStorage.setItem("sm-customer", JSON.stringify({...customer,address,reference}));
          if (payload.fulfillment === "delivery" && deliveryPreference.address && deliveryPreference.address !== address) {
            deliveryPreference = {};
            localStorage.removeItem("sm-delivery-preference");
            renderDeliveryQuote();
          }
          const ids = JSON.parse(localStorage.getItem("sm-order-ids") || "[]");
          ids.unshift(data.order.id);
          localStorage.setItem("sm-order-ids", JSON.stringify([...new Set(ids)].slice(0, 30)));
        } catch { /* A local storage error does not undo a received order. */ }
      }
      cart.length = 0; saveCart(); renderCart(); renderCartCount(); closeModal();
      window.showLiveTracking(data.order);
      window.orderApp?.watchIfEnabled(data.order.id).catch(() => {});
    } catch (error) {
      if (button) { button.disabled = false; button.textContent = "Confirmar pedido"; }
      window.toast(error.message || "Falha ao enviar. Tente novamente.");
    }
  };

  window.showLiveTracking = async order => {
    window.openModal("Pedido enviado", '<div class="order-status" id="liveTrack"><p>Pedido <b>#' + safe(order.id) + '</b></p><span class="status-pill">' + safe(order.status) + '</span><p>Total: <b>' + money(order.total) + '</b></p><div class="notice" role="status">Aguarde a confirmação da loja.</div><button class="full-btn" onclick="closeModal()">Voltar ao cardápio</button></div>');
    const tracking = document.getElementById("liveTrack");
    if (window.orderApp) tracking.querySelector(".full-btn").before(window.orderApp.watchButton(order.id));
    const refresh = async () => {
      const response = await api("/orders/" + encodeURIComponent(order.id));
      if (!response.ok) return;
      const data = await response.json(), box = document.getElementById("liveTrack");
      if (box) {
        box.querySelector(".status-pill").textContent = data.status;
        box.querySelector(".notice").textContent = data.status === "Aguardando confirmação" ? "Aguarde a confirmação da loja." :
          data.status === "Recusado" ? "A loja não conseguiu aceitar seu pedido." : "Acompanhe aqui as atualizações do pedido.";
      }
    };
    await refresh();
    const timer = setInterval(() => {
      if (!document.getElementById("liveTrack")) clearInterval(timer);
      else refresh();
    }, 12000);
  };
  window.trackExisting = () => location.assign("./conta");

  window.storeLogin = () => { location.href = "./painel.html"; };
  document.getElementById("checkoutBtn").onclick = () => window.checkout();
  if (location.hash === "#acompanhar") {
    history.replaceState(null,"",location.pathname + location.search);
    window.trackExisting();
  }
  if (location.hash === "#finalizar") {
    history.replaceState(null,"",location.pathname + location.search);
    refreshCatalog().then(() => window.checkout()).catch(error => window.toast(error.message));
  }
})();
