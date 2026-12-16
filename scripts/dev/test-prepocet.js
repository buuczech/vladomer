/* scripts/dev/test-prepocet.js — přepočet naplánovaných příspěvků, offline a zdarma.
 *
 *     node scripts/dev/test-prepocet.js
 *
 * Hlídá jedinou věc: co smí na Instagram BEZ schválení. Fixtury jsou skutečná
 * zadání z historie repozitáře a skutečné stavy z history.json:
 *
 *   tri-zakony      reel, který 16. 11. 2026 vyšel s číslem 45, když už bylo 43
 *   duchody         reel, kterému se 26. 11. ručně posouvalo datum — posunDatum
 *                   musí vyrobit do písmene totéž, co tehdy člověk
 *   stavebni-zakon  reel plný dat událostí, která se s datem stavu nesmí splést
 *   rok-vlady       reel přepsaný 15. 12. — změna významu, ne přepočet
 *
 * Druhá půlka jsou padělky: správně přepočítaný reel, do kterého je přidaná
 * jedna věc navíc (jiné číslo zákona, jiné slovo, jiný čas vydání). Každý z
 * nich by na první pohled prošel jako „jen se změnila čísla“ a každý musí
 * skončit u majitele. Pojistka, která propustí padělek, je horší než žádná —
 * vydá cizí text pod hlavičkou, která stojí na tom, že se jí dá věřit.
 */
import { readFileSync } from "node:fs";
import {
  stavDat, hodnota, zarad, posunDatum, posud, rozloz, texty, mapujTexty, zkontrolujTvrzeni,
  issueHlidky, titulHlidky,
} from "../lib/tvrzeni.js";

const FIX = JSON.parse(readFileSync(new URL("./fixtury/prepocet.json", import.meta.url), "utf8"));

/** Data k danému dni; `zmeny` přepíšou stav jednotlivých bodů. */
function data(den, zmeny = {}) {
  const evals = {};
  for (const [id, status] of Object.entries({ ...FIX.stavy[den], ...zmeny })) {
    evals[id] = { status, unverifiable: FIX.nemeritelne.includes(id) };
  }
  return stavDat({ lastUpdated: `${den}T15:00:00.000Z`, evals });
}
const kopie = (jm, navic = {}) => ({ ...structuredClone(FIX.zadani[jm]), ...structuredClone(navic) });
const vTextech = (z, co, cim) => mapujTexty(z, (_, t) => t.split(co).join(cim));

/* Tvrzení, která by ta zadání nesla, kdyby tehdy existovala. */
const T_TRI = { stav_k: "2026-10-23", tvrzeni: [
  { pocet: "in_progress", je: 45, volne: true },
  { pocet: "vse", je: 143 },
] };
const T_DUCHODY = { stav_k: "2026-10-23", tvrzeni: [
  { bod: "1.4", je: "not_started" },
  { bod: "10.1", je: "broken" },
  { bod: "10.4", je: "fulfilled" },
  { pocet: "fulfilled", kapitola: "10", je: 1 },
  { pocet: "vse", kapitola: "10", je: 10 },
] };
const T_STAVEBNI = { stav_k: "2026-11-20", tvrzeni: [
  { pocet: "fulfilled", je: 9 },
  { pocet: "vse", je: 143 },
  { metrika: "prisna", je: "6,3", volne: true },
  { pocet: "fulfilled", kapitola: "15", je: 1 },
  { pocet: "vse", kapitola: "15", je: 7 },
  { bod: "15.1", je: "fulfilled" },
  { bod: "1.3", je: "partial" },
] };
const T_ROK = { stav_k: "2026-10-23", tvrzeni: [
  { pocet: "fulfilled", je: 8 },
  { pocet: "not_started", je: 11 },
  { pocet: "in_progress", je: 45, volne: true },
  { pocet: "partial", je: 34, volne: true },
  { pocet: "declared", je: 37, volne: true },
  { metrika: "prisna", je: "5,6", volne: true },
  { pocet: "vse", je: 143 },
  { bod: "1.4", je: "not_started" },
] };
const T_LEDEN = { stav_k: "2026-10-23", tvrzeni: [
  { bod: "10.4", je: "fulfilled" },
  { bod: "2.3", je: "fulfilled" },
] };

/* Správný přepočet reelu „tři zákony“ na data z 13. 11.: 45 → 43 na třech
   místech (číslo, popisek, mluvené slovo) a datum stavu. Z něj se dělají padělky. */
function triZakonyPo() {
  const pred = kopie("tri-zakony", T_TRI);
  let po = posunDatum(pred, "2026-11-13").zadani;
  po = vTextech(po, "čtyřicet pět", "čtyřicet tři");
  po = vTextech(po, "45", "43");
  po.tvrzeni[0].je = 43;
  return { pred, po };
}

let spadlo = 0;
let celkem = 0;
function over(proc, vyslo, ceka) {
  celkem++;
  const a = JSON.stringify(vyslo);
  const b = JSON.stringify(ceka);
  if (a === b) console.log(`ok   ${proc}`);
  else { spadlo++; console.log(`CHYBA ${proc}\n       čekáno ${b}\n       vyšlo  ${a}`); }
}

/* --- pravidlo pro čísla je stejné jako na webu --------------------------- */

for (const [den, ceka] of [["2026-10-23", "5,6"], ["2026-11-20", "6,3"], ["2026-12-12", "7,0"]]) {
  over(`přísná metrika k ${den} vyjde jako na webu`, hodnota({ metrika: "prisna" }, data(den)), ceka);
}
over("hodnocených je 142 (143 bez neměřitelného 4.3)", hodnota({ pocet: "hodnocene" }, data("2026-12-12")), 142);
over("počet kusů jde ze všech 143", hodnota({ pocet: "vse" }, data("2026-12-12")), 143);
over("součet dvou stavů", hodnota({ pocet: ["declared", "not_started"] }, data("2026-12-12")), 39);

/* --- rozklad textu ------------------------------------------------------- */

const cisla = (t) => rozloz(t).filter((k) => !["slovo", "zbytek"].includes(k.t))
  .map((k) => `${k.t}:${k.t === "slovy" ? k.v : k.s}`);
over("víceslovná číslovka je jedno číslo", cisla("Ze sto čtyřiceti tří slibů jich dotáhla osm."), ["slovy:143", "slovy:8"]);
over("číslovka na začátku věty", cisla("Jedenáct bodů nezačalo vůbec."), ["slovy:11"]);
over("číslo předpisu není číslo ani datum", cisla("zákon č. 152/2026 Sb., vyhlášen 26. 8. 2026"), ["predpis:152/2026", "datum:26. 8. 2026"]);
over("desetinná čárka drží pohromadě", cisla("Je to 7,0 % hodnocených bodů."), ["cislo:7,0"]);
over("řadová číslovka je slovo, ne číslo", cisla("Osmnáctého listopadu vyšel zákon."), []);

/* --- co se má s příspěvkem stát ------------------------------------------ */

over("tři zákony k 23. 10.: v pořádku", zarad(kopie("tri-zakony", T_TRI), data("2026-10-23")).druh, "v-poradku");
over("tři zákony k 13. 11.: 45 → 43 je volné číslo", zarad(kopie("tri-zakony", T_TRI), data("2026-11-13")).druh, "volna-cisla");
over("důchody k 20. 11.: zestárlo jen datum", zarad(kopie("duchody-23-10", T_DUCHODY), data("2026-11-20")).druh, "jen-datum");
over("carousel k lednu k 20. 11.: zestárlo jen datum", zarad(kopie("leden-kontrola", T_LEDEN), data("2026-11-20")).druh, "jen-datum");
over("stavební zákon k 27. 11.: zestárlo jen datum", zarad(kopie("stavebni-zakon", T_STAVEBNI), data("2026-11-27")).druh, "jen-datum");
over("stavební zákon k 12. 12.: devět splněných už je deset — význam", zarad(kopie("stavebni-zakon", T_STAVEBNI), data("2026-12-12")).druh, "zmena-vyznamu");
over("stavební zákon: priorita 1.3 přestala být „částečně“ — význam",
  zarad(kopie("stavebni-zakon", T_STAVEBNI), data("2026-11-27", { "1.3": "in_progress", "1.2": "partial" })).druh, "zmena-vyznamu");
over("rok vlády k 12. 12.: osm splněných už je deset — význam", zarad(kopie("rok-vlady-23-10", T_ROK), data("2026-12-12")).druh, "zmena-vyznamu");
over("zadání bez tvrzení program nehlídá a říká to", zarad(kopie("tri-zakony"), data("2026-11-13")).druh, "bez-tvrzeni");
over("tvrzení, které v textu není vidět, jde k ruční kontrole",
  zarad(kopie("tri-zakony", { ...T_TRI, tvrzeni: [...T_TRI.tvrzeni, { pocet: "broken", je: 8 }] }), data("2026-10-23")).druh, "rucni-kontrola");
over("„rucni_kontrola“ v zadání vypíná všechno automatické",
  zarad(kopie("tri-zakony", { ...T_TRI, rucni_kontrola: "počet týdnů beze změny se počítá z historie" }), data("2026-11-13")).druh, "rucni-kontrola");

/* --- posun data ---------------------------------------------------------- */

{
  const { zadani, nahrad, potize } = posunDatum(kopie("duchody-23-10", T_DUCHODY), "2026-11-20");
  over("důchody: posun data vyrobí totéž, co 26. 11. ruční oprava",
    texty(zadani).map((x) => x.text), texty(FIX.zadani["duchody-20-11"]).map((x) => x.text));
  over("důchody: datum stavu je v textu čtyřikrát", [nahrad, potize.length], [4, 0]);
}
{
  const pred = kopie("stavebni-zakon", T_STAVEBNI);
  const { zadani, nahrad, potize } = posunDatum(pred, "2026-11-27");
  over("stavební zákon: posunou se tři „stav k“ a nic jiného", [nahrad, potize.length], [3, 0]);
  over("stavební zákon: data událostí zůstala", zadani.sceny[1].body, pred.sceny[1].body);
}
{
  // Kdyby hodnocení běželo v den vyhlášení zákona, „18. 11. 2026“ by v textu
  // znamenalo dvě různé věci. Program to nesmí rozhodnout sám.
  const { potize } = posunDatum(kopie("stavebni-zakon", { ...T_STAVEBNI, stav_k: "2026-11-18" }), "2026-11-27");
  over("datum stavu shodné s datem události skončí u člověka", potize.length > 0, true);
}
{
  // Sestrojené: krátký tvar bez roku, který se v příspěvcích občas objeví.
  const z = { titulek: "x", popisek: "Data k 23. 10., zdroje na webu.", slidy: [{ nadpis: "n", body: ["b"] }], stav_k: "2026-10-23", tvrzeni: [{ pocet: "vse", je: 143 }] };
  over("krátký tvar „k 23. 10.“ se posune bez roku", posunDatum(z, "2026-11-13").zadani.popisek, "Data k 13. 11., zdroje na webu.");
}

/* --- posudek: co smí ven bez schválení ----------------------------------- */

{
  const { pred, po } = triZakonyPo();
  const s = data("2026-11-13");
  over("tři zákony: správný přepočet 45 → 43 je mechanický", posud(pred, po, s), { mechanicka: true, duvody: [] });

  const duchody = kopie("duchody-23-10", T_DUCHODY);
  over("důchody: posun data je mechanický",
    posud(duchody, posunDatum(duchody, "2026-11-20").zadani, data("2026-11-20")).mechanicka, true);

  const padelek = (proc, uprav, hledej) => {
    const p = structuredClone(po);
    const vysl = posud(pred, uprav(p) || p, s);
    const nasel = vysl.duvody.some((d) => d.includes(hledej));
    over(`padělek: ${proc}`, [vysl.mechanicka, nasel], [false, true]);
    if (!nasel && !vysl.mechanicka) console.log(`       důvody: ${vysl.duvody.join(" | ")}`);
  };

  // Přesně ta záměna, kterou týdenní hodnocení dělá u bodu 10.4.
  padelek("jiné číslo zákona (152/2026 → 35/2026)", (p) => vTextech(p, "152/2026", "35/2026"), "číslo předpisu");
  padelek("jedno slovo jinak (rozdělaných → splněných)", (p) => vTextech(p, "rozdělaných", "splněných"), "změnil se text");
  padelek("jiný čas vydání", (p) => { p.publikovat_v = "2026-11-14T18:00:00+01:00"; }, "něco jiného než texty");
  padelek("jiná barva čísla (neutrální → zelená)", (p) => { p.sceny[3].barva = "ok"; }, "něco jiného než texty");
  padelek("jiná hudba", (p) => { p.hudba = "svizny.mp3"; }, "něco jiného než texty");
  padelek("scéna navíc", (p) => { p.sceny.push(structuredClone(p.sceny[3])); }, "něco jiného než texty");
  padelek("číslo, které v datech není (+3 → +4)", (p) => { p.sceny[0].cislo = "+4"; }, "neodpovídá žádné volné číslo");
  padelek("číslovka, která v datech není (pět týdnů → šest)", (p) => vTextech(p, "pět týdnů", "šest týdnů"), "neodpovídá žádné volné číslo");
  padelek("datum události místo data stavu", (p) => { p.sceny[0].dovetek = "Běh z 13. 11. 2026"; }, "není posun „stav k“");
  padelek("věta navíc v popisku", (p) => { p.popisek += " Sledujte nás."; }, "stavba věty");
  padelek("špatně spočítané číslo (44 místo 43)", (p) => { const q = vTextech(vTextech(p, "43", "44"), "čtyřicet tři", "čtyřicet čtyři"); q.tvrzeni[0].je = 44; return q; }, "data 43");
  padelek("napůl přepsáno: scéna pořád ukazuje 45", (p) => { p.sceny[3].cislo = "45"; }, "zůstala stará hodnota 45");
  padelek("mluvené slovo zapomenuto", (p) => { p.sceny[3].komentar = pred.sceny[3].komentar; }, "zůstala stará hodnota 45");
  padelek("datum stavu neposunuto", (p) => { p.stav_k = "2026-10-23"; }, "data jsou k 2026-11-13");
  padelek("z pointy uděláno volné číslo", (p) => { p.tvrzeni[1].volne = true; }, "něco jiného než texty");
  padelek("tvrzení vyhozeno", (p) => { p.tvrzeni.pop(); }, "něco jiného než texty");
  padelek("příspěvek už vychází", (p) => { p.publikovano = { pokus: "2026-11-16T17:05:00.000Z" }; }, "už vyšel");

  over("schválená verze bez tvrzení se neposuzuje", posud(kopie("tri-zakony"), po, s).mechanicka, false);
}
{
  // Hlavní číslo přepsané „jen číslicemi“: osm splněných → deset. Texty by
  // prošly, tvrzení bez „volne“ ne.
  const pred = kopie("rok-vlady-23-10", T_ROK);
  let po = posunDatum(pred, "2026-12-12").zadani;
  po.sceny[0].cislo = "10";
  po.tvrzeni[0].je = 10;
  over("hlavní číslo se bez schválení nepřepisuje", posud(pred, po, data("2026-12-12")).mechanicka, false);

  // A skutečný přepis z 15. 12.: nový výčet, nový úvod, nový čas vydání.
  const skutecne = kopie("rok-vlady-12-12", { ...T_ROK, stav_k: "2026-12-12" });
  over("dnešní přepis reelu k roku vlády není mechanický", posud(pred, skutecne, data("2026-12-12")).mechanicka, false);
}

/* --- tvar tvrzení -------------------------------------------------------- */

const vadna = (proc, z, hledej) => {
  const chyby = zkontrolujTvrzeni(z);
  over(`vadné tvrzení: ${proc}`, chyby.some((c) => c.includes(hledej)), true);
};
over("zadání bez tvrzení je platné", zkontrolujTvrzeni({ titulek: "x" }), []);
over("správná tvrzení projdou", zkontrolujTvrzeni(T_STAVEBNI), []);
vadna("neznámý stav", { stav_k: "2026-12-12", tvrzeni: [{ pocet: "hotovo", je: 1 }] }, "„pocet“ je stav");
vadna("neznámý bod", { stav_k: "2026-12-12", tvrzeni: [{ bod: "99.9", je: "fulfilled" }] }, "v programu není");
vadna("stav bodu jako volné číslo", { stav_k: "2026-12-12", tvrzeni: [{ bod: "1.4", je: "not_started", volne: true }] }, "nemůže být „volne“");
vadna("metrika jako číslo místo textu", { stav_k: "2026-12-12", tvrzeni: [{ metrika: "prisna", je: 7.0 }] }, "s čárkou");
vadna("totéž dvakrát", { stav_k: "2026-12-12", tvrzeni: [{ pocet: "fulfilled", je: 10 }, { pocet: "fulfilled", je: 10, volne: true }] }, "dvakrát");
vadna("chybí den dat", { tvrzeni: [{ pocet: "fulfilled", je: 10 }] }, "„stav_k“ musí být");
vadna("den dat bez tvrzení", { stav_k: "2026-12-12" }, "chybí „tvrzeni“");
vadna("překlep v názvu pole", { stav_k: "2026-12-12", tvrzeni: [{ pocet: "fulfilled", je: 10, volné: true }] }, "neznámé pole");

/* --- hlídka: co se napíše majiteli --------------------------------------- */

{
  // Tvar položky je opsaný z výpisu hlídky na GitHubu (běh z 16. 12. 2026);
  // jen čas vydání je přiblížený, ať je vidět i údaj v hodinách.
  const p = {
    soubor: "ig-posts/2099-01-05-zkouska-hlidka.json", druh: "carousel", stav: "zmena-vyznamu",
    duvody: ["počet fulfilled: příspěvek říká 9, data 10"],
    publikovat_v: "2026-12-16T18:00:00+01:00", zaHodin: 26.4, zamceno: false, stav_k: "2026-12-05",
  };
  const i = issueHlidky(p, { majitel: "nekdo", repo: "nekdo/vladomer" });
  // Workflow issue zavírá podle titulu; tvar se nesmí rozejít.
  over("titul issue má tvar, který workflow čte zpátky", i.titul, "Instagram: ig-posts/2099-01-05-zkouska-hlidka.json čeká na přepočet");
  over("titul issue jde odjinud složit stejně", titulHlidky(p.soubor), i.titul);
  over("issue osloví majitele a řekne kdy, v pražském čase",
    i.telo.startsWith("@nekdo — příspěvek `2099-01-05-zkouska-hlidka.json` má vyjít 16. 12. 2026 v 18:00 (za 26 h)"), true);
  over("issue řekne, co vyjde, když se neudělá nic", i.telo.includes("s údaji ke dni 5. 12. 2026"), true);
  over("změnu významu umí přepsat cloudová úloha", i.telo.includes("claude.ai/code/routines"), true);
  over("issue vede rovnou na úpravu zadání",
    i.telo.includes("(https://github.com/nekdo/vladomer/edit/main/ig-posts/2099-01-05-zkouska-hlidka.json)"), true);
  over("odkaz na zadání nezdvojuje složku", i.telo.includes("ig-posts/ig-posts"), false);
  over("issue vypíše důvody", i.telo.includes("- počet fulfilled: příspěvek říká 9, data 10"), true);

  // Posun data dělá GitHub sám; když selhal, cloudová úloha nepomůže a issue to nesmí slibovat.
  const d = issueHlidky({ ...p, stav: "jen-datum", duvody: [] }, { majitel: "nekdo", repo: "nekdo/vladomer" });
  over("u neposunutého data issue neposílá na cloudovou úlohu", d.telo.includes("claude.ai/code/routines"), false);
  // Letní čas a vzdálený termín.
  const l = issueHlidky({ ...p, publikovat_v: "2027-07-05T18:00:00+02:00", zaHodin: 4850 });
  over("letní čas a dny místo hodin", l.telo.startsWith("Příspěvek `2099-01-05-zkouska-hlidka.json` má vyjít 5. 7. 2027 v 18:00 (za 202 dní)"), true);
}

console.log(spadlo ? `\n${spadlo} selhání z ${celkem}.` : `\nVšech ${celkem} kontrol prošlo.`);
process.exitCode = spadlo ? 1 : 0;
