(() => {
  const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const orderAlertsKey = "sm-order-alerts";
  const promoKey = "sm-promotion-alerts";
  const dismissedKey = "sm-install-dismissed";
  const get = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const set = (key,value) => { try { localStorage.setItem(key,value); } catch { /* This visit still works. */ } };
  const node = (tag,text) => Object.assign(document.createElement(tag),{textContent:text});
  let installEvent, registration, applicationKey, pushSetup;
  const workerReady = "serviceWorker" in navigator ? navigator.serviceWorker.register("/cardapio-sw.js",{scope:"/"}) : null;
  workerReady?.catch(() => {});

  async function api(path, body) {
    const response = await fetch("/api/push/" + path,body ? {
      method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(body)
    } : {cache:"no-store"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Não foi possível ativar as notificações.");
    return data;
  }
  function setup() {
    if (!pushSetup) {
      pushSetup = Promise.all([workerReady.then(() => navigator.serviceWorker.ready),api("key")]).then(([serviceWorker,key]) => {
        registration = serviceWorker;
        const raw = key.publicKey.replaceAll("-","+").replaceAll("_","/");
        applicationKey = Uint8Array.from(atob(raw), char => char.charCodeAt(0));
      }).catch(error => { pushSetup = null; throw error; });
    }
    return pushSetup;
  }
  function makeButton(text, action) {
    const button = node("button",text);
    button.type = "button";
    button.onclick = action;
    return button;
  }
  const installHint = appleMobile
    ? "No Safari, toque em Compartilhar, depois em Adicionar à Tela de Início. Abra pelo novo ícone para ativar os avisos."
    : "Abra o menu do navegador e escolha Instalar app ou Adicionar à tela inicial.";
  function installPanel(force = false) {
    if (installed || (!force && (get(dismissedKey) || document.getElementById("app-install")))) return;
    const old = document.getElementById("app-install");
    if (old) { old.querySelector("button")?.focus(); return; }
    const panel = node("aside","");
    panel.id = "app-install";
    panel.className = "app-settings app-install";
    panel.setAttribute("aria-label","Instalar aplicativo");
    const feedback = node("p","");
    feedback.className = "app-feedback";
    feedback.setAttribute("role","status");
    const actions = node("div","");
    actions.className = "app-actions";
    const install = makeButton(appleMobile ? "Como instalar" : "Instalar app",async () => {
      if (!installEvent) { feedback.textContent = installHint; return; }
      const event = installEvent;
      installEvent = null;
      try {
        const choice = await event.prompt();
        if (choice?.outcome === "accepted") panel.remove();
      } catch { feedback.textContent = installHint; }
    });
    install.dataset.primary = "";
    actions.append(install,makeButton("Agora não",() => { set(dismissedKey,"1"); panel.remove(); }));
    panel.append(node("strong","Tenha o cardápio na tela inicial"),actions,feedback);
    document.body.append(panel);
  }

  window.addEventListener("beforeinstallprompt",event => {
    event.preventDefault();
    installEvent = event;
    installPanel();
  });
  window.addEventListener("appinstalled",() => document.getElementById("app-install")?.remove());

  async function saveSubscription(subscription,options) {
    return api("subscribe",{subscription:subscription.toJSON(),...options});
  }
  function enableButton(button, feedback, options, onSaved) {
    if (appleMobile && !installed) {
      button.onclick = () => { feedback.textContent = installHint; };
      return;
    }
    if (!pushSupported()) {
      button.hidden = true;
      feedback.textContent = "Este navegador não oferece notificações do app.";
      return;
    }
    button.disabled = true;
    setup().then(() => { button.disabled = false; }, () => {
      feedback.textContent = "Avisos indisponíveis no momento. Reabra a página para tentar de novo.";
    });
    button.onclick = async () => {
      button.disabled = true;
      try {
        if (Notification.permission === "denied") throw new Error("Permita as notificações nas configurações do navegador ou do aparelho.");
        const subscription = await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:applicationKey});
        await saveSubscription(subscription,options);
        onSaved();
      } catch (error) {
        feedback.textContent = Notification.permission === "denied"
          ? "Permita as notificações nas configurações do navegador ou do aparelho."
          : error.message || "Não foi possível ativar as notificações.";
      } finally { button.disabled = false; }
    };
  }

  function watchButton(orderId) {
    const group = node("div","");
    group.className = "app-actions";
    const feedback = node("p","");
    feedback.className = "app-feedback";
    feedback.setAttribute("role","status");
    const button = makeButton(get(orderAlertsKey) === "1" ? "Ativar avisos deste pedido" : "Receber avisos deste pedido");
    button.className = "app-link app-order-button";
    enableButton(button,feedback,{orderId},() => {
      set(orderAlertsKey,"1");
      feedback.textContent = "Avisos deste pedido ativados.";
      button.hidden = true;
    });
    group.append(button,feedback);
    return group;
  }

  function preferences() {
    const box = node("div","");
    box.className = "app-settings";
    const feedback = node("p","");
    feedback.className = "app-feedback";
    feedback.setAttribute("role","status");
    const actions = node("div","");
    actions.className = "app-actions";
    const future = makeButton("Avisos dos próximos pedidos");
    const promos = makeButton(get(promoKey) === "1" ? "Desativar promoções" : "Receber promoções");
    const stop = makeButton("Desativar avisos",async () => {
      try {
        await setup();
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) {
          await saveSubscription(subscription,{unsubscribe:true});
          await subscription.unsubscribe();
        }
        set(orderAlertsKey,"0"); set(promoKey,"0");
        feedback.textContent = "Avisos desativados neste aparelho.";
        promos.textContent = "Receber promoções";
      } catch { feedback.textContent = "Não foi possível atualizar os avisos. Tente novamente."; }
    });
    enableButton(future,feedback,{},() => {
      set(orderAlertsKey,"1");
      feedback.textContent = "Avisos ativados para os próximos pedidos neste aparelho.";
    });
    function bindPromos() {
      const optingIn = get(promoKey) !== "1";
      enableButton(promos,feedback,{promotions:optingIn},() => {
        set(promoKey,optingIn ? "1" : "0");
        promos.textContent = optingIn ? "Desativar promoções" : "Receber promoções";
        feedback.textContent = optingIn ? "Promoções ativadas neste aparelho." : "Promoções desativadas neste aparelho.";
        bindPromos();
      });
    }
    bindPromos();
    actions.append(future,promos);
    if (pushSupported() && (!appleMobile || installed)) actions.append(stop);
    box.append(node("strong","Notificações do aplicativo"),actions,feedback);
    return box;
  }
  window.orderApp = {
    watchButton,
    async watchIfEnabled(orderId) {
      if (!pushSupported() || Notification.permission !== "granted" || get(orderAlertsKey) !== "1") return;
      await setup();
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) await saveSubscription(subscription,{orderId});
    }
  };
  const entry = document.getElementById("app-preferences");
  const controls = document.getElementById("app-controls");
  if (entry && controls) {
    entry.onclick = () => {
      controls.hidden = !controls.hidden;
      entry.setAttribute("aria-expanded",String(!controls.hidden));
      if (!controls.hidden && !controls.childElementCount) {
        controls.append(preferences());
        if (!installed) controls.append(makeButton("Instalar aplicativo",() => installPanel(true)));
      }
    };
  }
  if (!installed && (appleMobile || /Android/i.test(navigator.userAgent))) installPanel();
})();
