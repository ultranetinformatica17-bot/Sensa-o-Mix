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
  window.productPhoto = product => product.photo
    ? '<img class="product-photo" src="' + safe(product.photo) + '" alt="' + safe(product.name) + '" loading="lazy">'
    : "<span>" + safe(product.icon) + "</span>";
  let catalogRequest;
  function refreshCatalog() {
    if (catalogRequest) return catalogRequest;
    catalogRequest = api("/menu").then(async response => {
      if (!response.ok) throw new Error("O cardápio está temporariamente indisponível.");
      const menu = await response.json();
      products.splice(0, products.length, ...menu.filter(p => p.cat !== "Promoções").map(p => ({ ...p, hot: p.cat === "Hot dogs" })));
      promos.splice(0, promos.length, ...menu.filter(p => p.cat === "Promoções"));
      const available = new Map(menu.map(p => [p.id, p]));
      for (let i = cart.length - 1; i >= 0; i--) {
        const current = available.get(cart[i].id);
        if (!current) cart.splice(i, 1);
        else cart[i] = { ...cart[i], ...current };
      }
      saveCart(); renderCart(); renderCartCount(); renderPromos(); renderProducts();
    }).finally(() => { catalogRequest = null; });
    return catalogRequest;
  }
  refreshCatalog().catch(error => window.toast(error.message));
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !document.getElementById("checkoutForm")) refreshCatalog().catch(() => {});
  });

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
      if (response.status === 409) {
        closeModal();
        await refreshCatalog();
        openCart();
        window.toast(data.error || "Confira os itens atualizados na sacola.");
        return;
      }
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

  window.storeLogin = () => { location.href = "./painel.html"; };
  document.getElementById("openAccount").onclick = () => window.storeLogin();
  document.getElementById("checkoutBtn").onclick = () => window.checkout();
  document.getElementById("trackOrder").onclick = () => window.trackExisting();
})();
