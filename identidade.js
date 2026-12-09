(() => {
  const initialTitle = document.title;
  const favicon = document.querySelector("[data-store-favicon]");
  const defaultFavicon = favicon?.getAttribute("href");
  function phoneLabel(digits) {
    const ddd = digits.slice(0,2), number = digits.slice(2);
    return "(" + ddd + ") " + number.slice(0,-4) + "-" + number.slice(-4);
  }

  function apply(profile) {
    if (!profile.name) return;
    const root = document.documentElement;
    root.classList.toggle("store-themed",profile.themed);
    root.classList.toggle("store-custom-logo",profile.customLogo);
    root.style.setProperty("--store-primary",profile.primary);
    root.style.setProperty("--store-accent",profile.accent);
    window.storeMap = /montes claros/i.test(profile.city) ? {center:[-16.728,-43.863],zoom:13} :
      {center:[-14.235,-51.925],zoom:4};
    document.title = initialTitle.replace("Sensação Mix",profile.name);
    if (favicon) {
      if (profile.customLogo && profile.logo) {
        favicon.removeAttribute("sizes");
        favicon.removeAttribute("type");
        favicon.href = profile.logo;
      } else {
        favicon.setAttribute("sizes","64x64");
        favicon.setAttribute("type","image/png");
        favicon.setAttribute("href",defaultFavicon);
      }
    }
    document.querySelectorAll("[data-store-name]").forEach(element => { element.textContent = profile.name; });
    document.querySelectorAll('img[src$="logo-sensacao-mix.webp"],img[data-store-logo]').forEach(image => {
      image.dataset.storeLogo = "";
      image.src = profile.logo;
      if (image.alt) image.alt = profile.name;
      const parent = image.closest("a[aria-label]");
      if (parent && parent.getAttribute("aria-label").includes("Sensação Mix")) parent.setAttribute("aria-label",profile.name);
    });
    document.querySelectorAll("[data-store-city]").forEach(element => { element.textContent = profile.city; });
    document.querySelectorAll("[data-store-area]").forEach(element => { element.textContent = profile.area ? " · " + profile.area : ""; });
    document.querySelectorAll("[data-store-address]").forEach(element => {
      element.textContent = [profile.address,profile.area].filter(Boolean).join(" · ");
      if (element instanceof HTMLAnchorElement) element.href = "https://www.google.com/maps/search/?api=1&query=" +
        encodeURIComponent([profile.address,profile.area,profile.city].filter(Boolean).join(", "));
    });
    document.querySelectorAll("[data-store-phone]").forEach(element => {
      element.href = "https://wa.me/55" + profile.phone;
      if (!element.dataset.storeLabel) element.textContent = phoneLabel(profile.phone);
    });
    document.querySelectorAll("[data-store-social]").forEach(element => {
      const link = profile[element.dataset.storeSocial];
      element.hidden = !link;
      if (link) element.href = link;
      else element.removeAttribute("href");
    });
  }

  window.applyStoreProfile = apply;
  window.storeProfile = fetch("/api/loja").then(response => response.ok ? response.json() : {}).catch(() => ({}));
  window.storeProfile.then(apply);
})();
