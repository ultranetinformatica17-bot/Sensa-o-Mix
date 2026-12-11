import { normalizePhone } from "./customer-accounts.js";

export const profileSchema = db => db.prepare(`CREATE TABLE IF NOT EXISTS store_profile(
  slot INTEGER PRIMARY KEY, profile TEXT NOT NULL, logo_data TEXT, logo_version TEXT)`);

const original = {
  name:"Sensação Mix", address:"Av. Imperatriz Leopoldina, 1235B", area:"Independência", city:"Montes Claros, MG",
  phone:"38999233510", instagram:"https://instagram.com/sorveteriasensacao", facebook:"https://facebook.com/sorveteriasensacao",
  primary:"#461044", accent:"#ffd52f", themed:false, minimumCents:1000, acceptingOrders:true,
  heroMode:"phrase", heroGreeting:"", heroTitle:"", heroPromotion:"", deliveryRates:[], shakeFlavors:["Abacaxi ao vinho"]
};

export const neighborhoodKey = value => String(value || "").trim().normalize("NFD")
  .replace(/\p{Diacritic}/gu,"").toLowerCase().replace(/\s+/g," ");

function normalizeFlavors(values) {
  if (!Array.isArray(values) || values.length > 40) return null;
  const names = values.map(value => typeof value === "string" ? value.trim().replace(/\s+/g," ") : "");
  if (names.some(name=>!name || name.length > 60) || new Set(names.map(neighborhoodKey)).size !== names.length) return null;
  return names;
}

function normalizeDeliveryRates(rates) {
  if (!Array.isArray(rates) || rates.length > 250) return null;
  const seen = new Set();
  const normalized = [];
  for (const rate of rates) {
    const neighborhood = typeof rate?.neighborhood === "string" ? rate.neighborhood.trim().replace(/\s+/g," ") : "";
    const key = neighborhoodKey(neighborhood);
    if (!key || neighborhood.length > 80 || /[=\r\n]/.test(neighborhood) || seen.has(key) ||
      !Number.isInteger(rate.cents) || rate.cents < 0 || rate.cents > 50000) return null;
    seen.add(key);
    if (rate.active !== undefined && typeof rate.active !== "boolean") return null;
    normalized.push({neighborhood,cents:rate.cents, ...(rate.active === false ? {active:false} : {})});
  }
  return normalized.sort((a,b)=>a.neighborhood.localeCompare(b.neighborhood,"pt-BR"));
}

export async function readProfile(db) {
  const row = await db.prepare("SELECT profile,logo_version FROM store_profile WHERE slot=1").first();
  return {...original,...(row ? JSON.parse(row.profile) : {}),logo:row?.logo_version
    ? "/api/loja/logo?v=" + encodeURIComponent(row.logo_version) : "/logo-sensacao-mix.webp",customLogo:!!row?.logo_version};
}

export async function setOrderAvailability(db, acceptingOrders) {
  await db.prepare(`INSERT INTO store_profile(slot,profile) VALUES(1,?)
    ON CONFLICT(slot) DO UPDATE SET profile=json_set(store_profile.profile,'$.acceptingOrders',json(excluded.profile -> '$.acceptingOrders'))`)
    .bind(JSON.stringify({acceptingOrders})).run();
  return readProfile(db);
}

export async function readLogo(db) {
  const row = await db.prepare("SELECT logo_data FROM store_profile WHERE slot=1").first();
  const match = /^data:(image\/(?:png|webp|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(row?.logo_data || "");
  if (!match) return new Response(null,{status:404});
  return new Response(Uint8Array.from(atob(match[2]), character => character.charCodeAt(0)),{
    headers:{"content-type":match[1],"x-content-type-options":"nosniff","cache-control":"public, max-age=300"}
  });
}

function socialUrl(value, host) {
  const input = String(value || "").trim();
  if (!input) return "";
  try {
    const url = new URL(input);
    if (input.length <= 240 && url.protocol === "https:" && !url.username && !url.password &&
        [host,"www." + host].includes(url.hostname) && url.pathname !== "/") return url.href;
  } catch {}
  return null;
}

export async function saveProfile(request, db, json, readJson) {
  const input = await readJson(request,320000);
  const name = String(input.name || "").trim(), address = String(input.address || "").trim();
  const area = String(input.area || "").trim(), city = String(input.city || "").trim();
  const phone = normalizePhone(input.phone);
  const instagram = socialUrl(input.instagram,"instagram.com"), facebook = socialUrl(input.facebook,"facebook.com");
  if (!name || name.length > 80 || !address || address.length > 180 || area.length > 80 ||
      !city || city.length > 100 || !/^[1-9]\d{9,10}$/.test(phone) || instagram === null || facebook === null) {
    return json({error:"Confira nome, cidade, endereço, telefone com DDD e links das redes sociais."},400);
  }
  const primary = String(input.primary || ""), accent = String(input.accent || "");
  const current = await readProfile(db);
  const minimumCents = input.minimumCents ?? current.minimumCents;
  const deliveryRates = input.deliveryRates === undefined ? current.deliveryRates : normalizeDeliveryRates(input.deliveryRates);
  if (!deliveryRates) return json({error:"Confira os nomes e as taxas dos bairros. Cada bairro deve aparecer uma vez."},400);
  const shakeFlavors = input.shakeFlavors === undefined ? current.shakeFlavors : normalizeFlavors(input.shakeFlavors);
  if (!shakeFlavors) return json({error:"Confira os sabores do milk-shake. Use um sabor por linha, sem repetir."},400);
  const acceptingOrders = input.acceptingOrders ?? current.acceptingOrders;
  const heroMode = input.heroMode ?? current.heroMode;
  const heroGreeting = String(input.heroGreeting ?? current.heroGreeting).trim();
  const heroTitle = String(input.heroTitle ?? current.heroTitle).trim();
  const heroPromotion = String(input.heroPromotion ?? current.heroPromotion).trim();
  if (!Number.isInteger(minimumCents) || minimumCents < 0 || minimumCents > 500000 || typeof acceptingOrders !== "boolean") {
    return json({error:"Confira o pedido mínimo e se a loja está aberta."},400);
  }
  if (heroGreeting.length>120 || heroTitle.length>85 || heroPromotion.length>100) {
    return json({error:"Encurte a saudação, o título ou a promoção do dia."},400);
  }
  if (!["phrase","promotion"].includes(heroMode) || (heroMode === "promotion" && !heroPromotion)) {
    return json({error:"Escolha o conteúdo do banner e informe o texto da promoção antes de ativá-la."},400);
  }
  if (![primary,accent].every(value => /^#[a-f0-9]{6}$/i.test(value))) {
    return json({error:"Escolha cores válidas para a loja."},400);
  }
  const logoData = input.logoData;
  if (logoData !== undefined && (typeof logoData !== "string" || logoData.length > 300000 ||
      (logoData && !/^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(logoData)))) {
    return json({error:"Envie um logo válido em PNG, WebP ou JPEG."},400);
  }
  if (logoData) {
    try {
      const image = atob(logoData.slice(logoData.indexOf(",")+1));
      const valid = logoData.startsWith("data:image/png;") ? image.startsWith("\x89PNG\r\n\x1a\n") :
        logoData.startsWith("data:image/jpeg;") ? image.startsWith("\xff\xd8\xff") :
          image.startsWith("RIFF") && image.slice(8,12) === "WEBP";
      if (!valid) throw new Error("Invalid image");
    } catch {
      return json({error:"Não foi possível ler a imagem do logo."},400);
    }
  }
  const profile = JSON.stringify({name,address,area,city,phone,instagram,facebook,primary,accent,minimumCents,acceptingOrders,
    heroMode,heroGreeting,heroTitle,heroPromotion,deliveryRates,shakeFlavors,
    themed:primary.toLowerCase() !== original.primary || accent.toLowerCase() !== original.accent || !!logoData || input.customLogo === true});
  if (logoData === undefined) {
    await db.prepare(`INSERT INTO store_profile(slot,profile) VALUES(1,?)
      ON CONFLICT(slot) DO UPDATE SET profile=excluded.profile`).bind(profile).run();
  } else {
    await db.prepare("INSERT OR REPLACE INTO store_profile(slot,profile,logo_data,logo_version) VALUES(1,?,?,?)")
      .bind(profile,logoData || null,logoData ? crypto.randomUUID() : null).run();
  }
  return json(await readProfile(db));
}
