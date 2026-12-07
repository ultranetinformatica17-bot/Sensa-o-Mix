(() => {
  document.querySelector(".demo-label")?.remove();
  const api = path => fetch("/api" + path, { headers: { "content-type": "application/json" } });
  const post = (path, value, token) => fetch("/api" + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(value)
  });
  const token = () => sessionStorage.getItem("sm-admin-token") || "";
  const money = value => Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const safe = value => String(value == null ? "" : value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const originalPhoto = window.productPhoto;
  const photos = {};
  window.productPhoto = p => photos[p.id] ? '<img class="product-photo" src="' + photos[p.id] + '" alt="' + safe(p.name) + '">' : originalPhoto(p);
  api("/photos").then(r => r.ok ? r.json() : {}).then(data => {
    Object.assign(photos, data || {});
    if (Object.keys(data || {}).length && window.renderProducts) window.renderProducts();
  }).catch(() => {});

  const oldCheckout = window.checkout;
  window.checkout = function () {
    oldCheckout();
    const notice = document.querySelector("#checkoutForm .notice");
    const button = document.querySelector('#checkoutForm button[type="submit"]');
    if (!button) return;
    try {
      const saved = JSON.parse(localStorage.getItem("sm-customer") || "{}");
      document.querySelector("#custPhone").value = saved.phone || "";
      document.querySelector("#custName").value = saved.name || "";
    } catch { /* The checkout still works without a saved profile. */ }
    if (notice) notice.textContent = "Seu pedido será enviado diretamente à loja.";
    if (button) button.textContent = "Confirmar pedido";
  };
  window.submitDemoOrder = async function (event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const customer = { name: String(form.get("custName") || "").trim(), phone: String(form.get("custPhone") || "").trim() };
    const payload = {
      customer, fulfillment: form.get("fulfillment"), address: form.get("custAddress") || "",
      reference: form.get("reference") || "", point: window.getPickedPoint ? window.getPickedPoint() : null,
      payment: form.get("payment"), note: form.get("orderNote") || "", items: cart
    };
    const button = document.querySelector('#checkoutForm button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = "Enviando pedido…"; }
    try {
      const response = await post("/orders", payload), data = await response.json();
      if (!response.ok) throw new Error(data.error || "Não foi possível enviar o pedido.");
      localStorage.setItem("sm-customer", JSON.stringify(customer));
      const ids = JSON.parse(localStorage.getItem("sm-order-ids") || "[]");
      ids.unshift(data.order.id);
      localStorage.setItem("sm-order-ids", JSON.stringify([...new Set(ids)].slice(0, 30)));
      cart.length = 0; saveCart(); renderCart(); renderCartCount(); closeModal();
      window.showLiveTracking(data.order);
    } catch (error) {
      if (button) { button.disabled = false; button.textContent = "Confirmar pedido"; }
      window.toast(error.message || "Falha ao enviar. Tente novamente.");
    }
  };

  window.showLiveTracking = async order => {
    window.openModal("Pedido recebido", '<div class="order-status" id="liveTrack"><p>Pedido <b>#' + safe(order.id) + '</b></p><span class="status-pill">' + safe(order.status) + '</span><p>Total: <b>' + money(order.total) + '</b></p><div class="notice">A loja recebeu seu pedido. O andamento será atualizado por aqui.</div><button class="full-btn" onclick="closeModal()">Voltar ao cardápio</button></div>');
    const refresh = async () => {
      const response = await api("/orders/" + encodeURIComponent(order.id));
      if (!response.ok) return;
      const data = await response.json(), box = document.getElementById("liveTrack");
      if (box) box.querySelector(".status-pill").textContent = data.status;
    };
    await refresh();
    const timer = setInterval(() => {
      if (!document.getElementById("liveTrack")) clearInterval(timer);
      else refresh();
    }, 12000);
  };
  const oldTrack = window.trackExisting;
  window.trackExisting = function () {
    const ids = JSON.parse(localStorage.getItem("sm-order-ids") || "[]");
    if (!ids.length) return oldTrack();
    window.openModal("Acompanhar pedidos", '<div class="modal-body"><p>Pedidos feitos neste aparelho:</p>' +
      ids.map(id => '<button class="pay-option" style="width:100%;text-align:left;margin:7px 0" onclick="window.trackLiveById(\'' + safe(id) + '\')"><span><b>Pedido #' + safe(id) + '</b><br>Consultar andamento</span></button>').join("") + '</div>');
  };
  window.trackLiveById = async id => {
    const response = await api("/orders/" + encodeURIComponent(id)), data = await response.json();
    if (!response.ok) return window.toast(data.error || "Pedido não encontrado.");
    window.showLiveTracking(data);
  };

  window.storeLogin = function () {
    if (token()) return window.openLiveAdmin();
    window.openModal("Acesso da loja", '<div class="notice">Use a senha administrativa configurada nos segredos do Worker.</div><div class="field" style="margin-top:14px"><label for="liveAdminPassword">Senha administrativa</label><input id="liveAdminPassword" type="password" autocomplete="current-password"></div><button class="full-btn" id="liveAdminSubmit">Entrar</button>');
    document.getElementById("liveAdminSubmit").onclick = async () => {
      const button = document.getElementById("liveAdminSubmit"); button.disabled = true;
      try {
        const response = await post("/admin/login", { password: document.getElementById("liveAdminPassword").value });
        const data = await response.json(); if (!response.ok) throw new Error(data.error || "Falha ao entrar.");
        sessionStorage.setItem("sm-admin-token", data.token); await window.openLiveAdmin();
      } catch (error) { window.toast(error.message); button.disabled = false; }
    };
  };
  window.openDemoAdmin = window.openLiveAdmin = async function () {
    const response = await fetch("/api/admin/orders", { headers: { authorization: "Bearer " + token() } });
    const orders = await response.json();
    if (!response.ok) { sessionStorage.removeItem("sm-admin-token"); return window.storeLogin(); }
    const states = ["Recebido", "Em preparo", "Pronto para retirada", "Saiu para entrega", "Entregue", "Cancelado"];
    const orderHtml = orders.length ? orders.map(order =>
      '<article class="cart-item"><div><strong>#' + safe(order.id) + ' — ' + safe(order.customer.name) + '</strong><small>' + safe(order.customer.phone) + ' · ' + (order.fulfillment === "delivery" ? "Delivery" : "Retirada") + ' · ' + safe(order.payment) + '</small><small>' +
      order.items.map(item => safe(item.qty) + '× ' + safe(item.name)).join(", ") + '</small><small>' + safe(order.address) + (order.reference ? ' · ' + safe(order.reference) : '') + '</small>' +
      (order.note ? '<small>Obs.: ' + safe(order.note) + '</small>' : '') + '<div class="qty"><select aria-label="Status" onchange="window.setLiveStatus(\'' + safe(order.id) + '\',this.value)">' +
      states.map(state => '<option ' + (state === order.status ? "selected" : "") + '>' + state + '</option>').join("") + '</select><span class="line-price">' + money(order.total) + '</span></div></div></article>'
    ).join("") : '<div class="cart-empty">Nenhum pedido recebido ainda.</div>';
    const productOptions = products.map(p => '<option value="' + safe(p.id) + '">' + safe(p.name) + '</option>').join("");
    window.openModal("Painel da loja", '<div class="modal-body"><div class="notice">Pedidos sincronizados com Cloudflare D1.</div><div style="display:flex;justify-content:space-between;align-items:center"><h3>Pedidos (' + orders.length + ')</h3><button class="text-button" onclick="window.openLiveAdmin()">Atualizar</button></div>' + orderHtml +
      '<section class="photo-manager"><h3>Fotos do cardápio</h3><label for="livePhotoProduct">Produto</label><select id="livePhotoProduct">' + productOptions + '</select><div class="photo-tools"><div class="photo-preview" id="livePhotoPreview"><span>📷</span></div><div class="photo-actions"><input id="livePhotoInput" type="file" accept="image/*"><button class="full-btn" id="livePhotoSave" disabled>Salvar foto</button><button class="text-button" id="livePhotoRemove">Remover foto</button></div></div></section><button class="text-button" onclick="sessionStorage.removeItem(\'sm-admin-token\');closeModal()">Sair do painel</button></div>');
    const printerSection = document.createElement("section");
    printerSection.className = "photo-manager";
    printerSection.innerHTML = '<h3>Impressão automática</h3><div id="livePrinters" aria-live="polite">Buscando impressoras…</div>';
    document.querySelector("#livePhotoProduct").closest("section").before(printerSection);
    void loadPrinters(printerSection.querySelector("#livePrinters"));
    window.initLivePhotos();
    setTimeout(() => {
      if (printerSection.isConnected && document.querySelector("#modalBackdrop.open") && !printerSection.contains(document.activeElement)) {
        window.openLiveAdmin();
      }
    }, 10000);
  };
  async function loadPrinters(container) {
    const headers = { authorization: "Bearer " + token() };
    try {
      const response = await fetch("/api/admin/printers", { headers });
      if (!response.ok) throw new Error("Não foi possível carregar as impressoras.");
      const { devices, selection } = await response.json();
      const choices = devices.flatMap(device => device.names.map(name => ({ id: device.id, label: device.label, name })));
      if (!choices.length) {
        container.textContent = "Nenhuma impressora disponível. Abra o agente de impressão no computador da loja e atualize o painel.";
        return;
      }
      container.innerHTML = '<div class="field"><label for="livePrinter">Impressora</label><select id="livePrinter"><option value="">Escolher impressora</option></select></div><div class="field"><label for="livePrinterPaper">Papel</label><select id="livePrinterPaper"><option value="thermal80">Bobina térmica 80 mm</option><option value="driver">Padrão da impressora (ex.: A4)</option></select></div><button class="full-btn" type="button">Salvar impressora</button>';
      const printer = container.querySelector("#livePrinter");
      const paper = container.querySelector("#livePrinterPaper");
      const save = container.querySelector("button");
      choices.forEach((choice, index) => {
        const option = new Option(choice.name + " · " + choice.label, String(index));
        printer.add(option);
        if (selection?.device_id === choice.id && selection.printer_name === choice.name) printer.value = String(index);
      });
      paper.value = selection?.layout || "driver";
      save.onclick = async () => {
        if (printer.value === "") return window.toast("Escolha a impressora.");
        const choice = choices[Number(printer.value)];
        save.disabled = true;
        try {
          const result = await fetch("/api/admin/printers", {
            method: "PUT",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ deviceId: choice.id, printerName: choice.name, layout: paper.value })
          });
          const data = await result.json();
          if (!result.ok) throw new Error(data.error || "Não foi possível salvar a impressora.");
          window.toast("Impressora selecionada.");
        } catch (error) { window.toast(error.message); }
        finally { save.disabled = false; }
      };
    } catch (error) {
      container.textContent = error.message;
    }
  }
  window.setLiveStatus = async (id, status) => {
    const response = await fetch("/api/admin/status", {
      method: "PATCH", headers: { "content-type": "application/json", authorization: "Bearer " + token() },
      body: JSON.stringify({ id, status })
    });
    const data = await response.json();
    if (!response.ok || !data.ok) window.toast(data.error || "Não foi possível atualizar.");
    else window.toast("Status atualizado.");
  };
  window.initLivePhotos = () => {
    const input = document.getElementById("livePhotoInput"), save = document.getElementById("livePhotoSave");
    const preview = document.getElementById("livePhotoPreview"), select = document.getElementById("livePhotoProduct");
    if (!input) return;
    let pending = "";
    input.onchange = () => {
      const file = input.files && input.files[0]; if (!file || !file.type.startsWith("image/")) return;
      const reader = new FileReader();
      reader.onload = () => {
        const image = new Image();
        image.onload = () => {
          const scale = Math.min(1, 720 / Math.max(image.width, image.height)), canvas = document.createElement("canvas");
          canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
          canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
          pending = canvas.toDataURL("image/jpeg", .78); preview.innerHTML = '<img src="' + pending + '" alt="Prévia">'; save.disabled = false;
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    };
    save.onclick = async () => {
      save.disabled = true;
      const response = await fetch("/api/admin/photos", {
        method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token() },
        body: JSON.stringify({ id: select.value, data: pending })
      });
      const data = await response.json();
      if (!response.ok) { window.toast(data.error); save.disabled = false; return; }
      photos[select.value] = pending; window.renderProducts(); window.toast("Foto salva para todos os clientes.");
    };
    document.getElementById("livePhotoRemove").onclick = async () => {
      const id = select.value;
      const response = await fetch("/api/admin/photos/" + encodeURIComponent(id), { method: "DELETE", headers: { authorization: "Bearer " + token() } });
      if (response.ok) { delete photos[id]; window.renderProducts(); preview.innerHTML = "<span>📷</span>"; window.toast("Foto removida."); }
    };
  };
  document.getElementById("openAccount").onclick = () => window.storeLogin();
  document.getElementById("checkoutBtn").onclick = () => window.checkout();
  document.getElementById("trackOrder").onclick = () => window.trackExisting();
})();
