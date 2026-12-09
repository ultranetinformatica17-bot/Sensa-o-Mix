const files = {
  "acai-cop":"20231016_074431_acainocopo.jpeg",
  "cupuaçu":"20231007_160508_cupuacunocopo.png",
  "promo-trad-300":"20231016_064043_acaitradicional02acaicopo300ml.jpeg",
  "promo-trad-500":"20231016_064108_acaitradicional02acaicopo500ml.jpeg",
  "promo-sens-300":"20231009_140730_acaisensacao02acaicopo300ml.png",
  "promo-sens-500":"20231009_140747_acaisensacao02acaicopo500ml.png",
  shake:"20231011_182247_milkshake.jpeg",
  dog1:"20240714_222749_dog01.jpeg",
  dog2:"20240714_222901_dog02.jpeg",
  dog3:"20240714_222918_dog03.jpeg",
  dog4:"20240714_222935_dog04.jpeg",
  dog5:"20231009_150413_dog05.png",
  dog6:"20231009_150428_dog06.png",
  dog7:"20231009_150445_dog07.png",
  dog8:"20231009_150456_dog08.png",
  dog9:"20231009_150544_dog09.png",
  "dog-sensacao":"20231009_150607_dogsensacao.png",
  "dog-mix":"20231009_151209_dogsensacaomix.png",
  "combo-dog6":"20231009_152734_02hotdogn06refri1l.png",
  "combo-dog-sens":"20231009_152725_02hotdogsensacaorefri1l.png",
  "water-500":"20231011_021040_agua500ml.png",
  "water-1500":"20231011_021011_agua15l.jpeg",
  "refri-350":"20231009_144349_refrilata350ml.png",
  "mate-1l":"20231009_144309_matecouro1l.png",
  "vit-acai":"20260425_005736_300mlvitamina.jpeg",
  "water-sparkling-500":"20231011_015319_aguacgas500ml.jpeg",
  "guarana-antarctica-1l":"20231014_022318_guaranaantartica1l.png",
  "combo-dog1-4":"20260423_182536_4dogn01refri1litro.png",
  "freegells-menta":"20231108_163124_freegellsmenta.jpeg",
  "freegells-morango":"20231108_164350_freegellsmorango.jpeg"
};
const directory = "https://sensacaomix.rnsofthost.com.br/menume/files/sensacaomix/images/";
const sodaIllustrations = {
  "refri-200":"/bebida-refri-200-cartoon.jpg",
  "refri-2l":"/bebida-refri-2l-cartoon.jpg",
  "coke-1l":"/bebida-cola-1l-cartoon.jpg",
  "coke-2l":"/bebida-cola-2l-cartoon.jpg"
};
// Thumbnails of photos published on Commons, with attribution for the storefront.
const toppings = {
  "extra-granola":["4/43","Homemade_granola_(12272245254).jpg",330,"Karen and Brad Emerson","by/2.0"],
  "extra-bis-preto":["1/1b","Bislacta.jpg",330,"Carioca","by-sa/3.0"],
  "extra-leite-condensado":["3/36","Tin_of_condensed_milk.jpg",250,"Robin","by-sa/2.0"],
  "extra-leite-em-p-":["8/8b","PowderedMilk.jpg",0,"Lorian","by-sa/3.0"],
  "extra-amendoim":["d/d6","Roasted_peanuts_in_a_bowl.jpg",250,"Chandapiwa Malema","cc0"],
  "extra-confete":["e/e5","Plain-M&Ms-Pile.jpg",330,"Evan-Amos","public-domain"],
  "extra-granulado":["3/37","Hagelslag_chocolate_sprinkles.jpg",330,"Amin","by-sa/4.0"],
  "extra-mousse-de-maracuj-":["6/64","Mousse_de_maracujá.jpg",250,"Melsj","by-sa/4.0"],
  "extra-raspas-de-chocolate-branco":["f/f8","White_chocolate_shreds.jpg",330,"Quinn Dombrowski","by-sa/2.0"],
  "extra-raspas-de-chocolate-preto":["3/35","Macro_Raspas_de_Chocolate.JPG",330,"Thavlosk","by-sa/3.0"],
  "extra-nutella":["1/1f","Nutella_Spread.jpg",330,"Bruno / Germany","cc0"],
  "extra-chantilly":["0/04","Frozen_Whipped_Cream_Sandwiches.jpg",330,"Jo","by/2.0"],
  "extra-mousse-de-morango":["2/2c","Strawberry_Mousse.jpg",250,"Arkashis Das","by-sa/4.0"],
  "extra-ovomaltine":["8/85","Ovomaltine_Pulver.jpg",330,"Tiia Monto","by-sa/4.0"],
  "extra-sorvete-bola-":["1/12","Ice_Cream_Scoops.JPG",250,"Raj Gupta","by-sa/4.0"],
  "extra-coberturas":["d/d4","Chocolate_syrup_topping_on_ice_cream.JPG",330,"Glane23","by-sa/3.0"],
  "extra-canudinho-de-baunilha":["7/72","Barquillos.jpg",250,"Icqgirl","public-domain"],
  "extra-morango":["a/a2","Strawberries_Macro.jpg",250,"Dprzvhar","cc0"],
  "extra-abacaxi":["9/99","Pineapple_cutting.jpg",330,"Ssemmanda will","by-sa/4.0"],
  "extra-kiwi":["5/50","Kiwifruit_slices_(green).jpg",250,"Fumikas Sagisavas","cc0"],
  "extra-banana":["4/4c","Bananas.jpg",330,"Steve Hopson","by-sa/2.5"],
  "extra-cereja":["b/bb","Cherry_Stella444.jpg",250,"Benjamint444, edição de Fir0002","by-sa/3.0"],
  "extra-manga":["2/2c","Mango_Slice.jpg",330,"Jitesh Saini","by-sa/4.0"],
  "extra-chocobol":["4/4c","2020-05-03_10_07_38_A_sample_of_General_Mills_Cocoa_Puffs_cereal_in_the_Franklin_Farm_section_of_Oak_Hill,_Fairfax_County,_Virginia.jpg",0,"Famartin (foto ilustrativa de cereal de chocolate)","by-sa/4.0"]
};
const bisBranco = {
  url:"https://images.ctfassets.net/9wzqgqfw9lfu/6GRdkpGhZVWK7WMwIzTj9i/82452560e8c7f1a29603cfc1b4353541/4_1.jpg?fm=webp&q=80&w=400",
  source:"https://bis.com.br/bis/products/bis-branco/",
  author:"Lacta / Mondelēz International"
};
export function photoCredit(id) {
  if (id === "extra-bis-branco") return {source:bisBranco.source,author:bisBranco.author};
  if (!Object.hasOwn(toppings,id)) return null;
  const [,file,,author,license] = toppings[id];
  return {author,license,source:"https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(file)};
}
export function referencePhoto(id) {
  if (Object.hasOwn(sodaIllustrations,id)) return sodaIllustrations[id];
  if (id === "extra-bis-branco") return bisBranco.url;
  if (Object.hasOwn(toppings,id)) {
    const [path,file,width] = toppings[id];
    const name = encodeURIComponent(file);
    const host = !width || id === "extra-abacaxi" ? "upload.wikimedia.org" : "thumb.wikimedia.org";
    return "https://" + host + "/wikipedia/commons/" +
      (width ? "thumb/" + path + "/" + name + "/" + width + "px-" + name : path + "/" + name);
  }
  const key = /^acai-cop-\d+$/.test(id) ? "acai-cop" : /^shake-\d+$/.test(id) ? "shake" : /^vit-acai-\d+$/.test(id) ? "vit-acai" : id;
  return Object.hasOwn(files,key) ? directory + files[key] : "";
}
