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
  "mate-1l":"20231009_144309_matecouro1l.png"
};
const directory = "https://sensacaomix.rnsofthost.com.br/menume/files/sensacaomix/images/";
export function referencePhoto(id) {
  const key = /^acai-cop-\d+$/.test(id) ? "acai-cop" : /^shake-\d+$/.test(id) ? "shake" : id;
  return Object.hasOwn(files,key) ? directory + files[key] : "";
}
