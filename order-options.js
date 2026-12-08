const fruits = new Set(["extra-morango","extra-abacaxi","extra-kiwi","extra-banana","extra-cereja","extra-manga"]);
export const toppingGroup = product => product.category !== "Adicionais" ? "" : fruits.has(product.id) ? "fruit" : "extra";

export function optionsFor(id, shakeFlavors = ["Abacaxi ao vinho"]) {
  if (/^acai-(?:cop|tig)-\d+$/.test(id) || id === "acai-1l") return {choice:"Base",values:["Açaí","Cupuaçu"],toppings:true};
  if (/^shake-\d+$/.test(id)) return {choice:"Sabor",values:shakeFlavors,
    defaultChoice:shakeFlavors.length === 1 ? shakeFlavors[0] : undefined, unavailable:shakeFlavors.length === 0};
  if (/^promo-sens-/.test(id)) return {choice:"Fruta",values:["Morango","Kiwi"]};
  if (/^dog[5689]$/.test(id)) return {choice:"Requeijão",values:["Catupiry","Cheddar"]};
  return {};
}

export function priceItem(item, product, catalog, shakeFlavors) {
  const rule = product.category === "Adicionais" ? {} : optionsFor(product.id,shakeFlavors);
  if (rule.unavailable) throw new Error("O milk-shake está sem sabores disponíveis.");
  const chosen = String(item.choice || rule.defaultChoice || "");
  if (rule.values && !rule.values.includes(chosen)) {
    throw new Error("Escolha " + rule.choice.toLowerCase() + " para " + product.name + ".");
  }
  const addons = item.addons ?? [];
  if (!Array.isArray(addons) || addons.length > 26 || (!rule.toppings && addons.length)) throw new Error("Adicionais inválidos.");
  const labels = chosen && rule.values ? [rule.choice + ": " + chosen] : [];
  const stock = new Map([[product.id,1]]);
  let unitCents = product.price_cents, extra = 0, fruit = 0;
  for (const id of addons) {
    const addon = catalog.get(id);
    const group = addon?.active ? toppingGroup(addon) : "";
    if (!group) throw new Error("Há um adicional indisponível. Edite o item na sacola.");
    if (group === "fruit") fruit++;
    else extra++;
    if (extra > 20 || fruit > 6) throw new Error("Escolha até 20 adicionais e 6 frutas por item.");
    unitCents += addon.price_cents;
    stock.set(id,(stock.get(id) || 0)+1);
  }
  for (const [id,count] of stock) {
    if (id === product.id) continue;
    const name = catalog.get(id).name.replace(/^Adicional\s*[·–-]\s*/i,"");
    labels.push(count + "× " + name);
  }
  const note = typeof item.note === "string" ? item.note.trim().slice(0,180) : "";
  if (note) labels.push("Obs.: " + note);
  return {unitCents,labels,stock};
}
