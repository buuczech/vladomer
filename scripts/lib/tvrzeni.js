/* scripts/lib/tvrzeni.js — co naplánovaný příspěvek tvrdí o datech, a jestli
 * to v den vydání ještě platí.
 *
 * Proč to existuje. Příspěvek se schvaluje týdny předem, mezitím proběhne
 * několik pátečních hodnocení a čísla se pohnou. Na podzim 2026 takhle vyšel
 * reel s číslem 45, které už bylo 43, a čtyři další s datem starým měsíc:
 * oprava pokaždé čekala na schválení, které nepřišlo, protože u počítače
 * nikdo nebyl. Ptát se u každé změny ale není potřeba — posunout „stav k“
 * o týden, když všechna čísla drží, je práce pro program, ne pro člověka.
 *
 * Aby to program směl udělat sám, musí vědět, CO příspěvek tvrdí. Z textu se
 * to poznat nedá („10“ je splněných, nezahájených, nebo desátý měsíc?), proto
 * to zadání říká výslovně:
 *
 *   "stav_k": "2026-12-12",
 *   "tvrzeni": [
 *     { "pocet": "fulfilled", "je": 10 },                    hlavní číslo
 *     { "pocet": "in_progress", "je": 43, "volne": true },   vedlejší číslo
 *     { "pocet": "fulfilled", "kapitola": "15", "je": 1 },
 *     { "metrika": "prisna", "je": "7,0" },
 *     { "bod": "1.4", "je": "not_started" }                  na tomhle stojí pointa
 *   ]
 *
 * Z toho plynou tři druhy změny a jen ten třetí potřebuje člověka:
 *
 *   jen datum      všechna tvrzení platí, jen „stav k“ zestárl
 *                  → přepíše program sám (posunDatum)
 *   volná čísla    pohnulo se číslo označené "volne": true
 *                  → přepíše agent, program ověří, že se nezměnilo nic jiného
 *   změna významu  pohnulo se neoznačené číslo, nebo bod změnil stav
 *                  → agent navrhne, schvaluje majitel
 *
 * Výchozí je to přísnější: číslo bez "volne" je pointa. Kdo příspěvek píše,
 * musí výslovně říct, které číslo je jen kulisa — ne naopak.
 *
 * posud() je pojistka nad prací modelu, a proto se neptá, jestli přepis „dává
 * smysl“. Ptá se na věci, které jdou spočítat: liší se texty jen v číslech?
 * Odpovídá každá změna čísla skutečnému pohybu v datech? Zůstalo všechno
 * ostatní — čas vydání, pořadí scén, barvy, čísla zákonů — bajt po bajtu?
 * Model smí změnu jen zpřísnit (poslat ke schválení), nikdy povolit.
 */
import { CHAPTERS } from "../../src/data.js";

export const STAVY = ["fulfilled", "partial", "in_progress", "declared", "not_started", "broken"];

const BODY = CHAPTERS.flatMap((k) => k.groups.flatMap((g) =>
  g.items.map((b) => ({ id: b.id, kapitola: String(k.id) }))));
const KAPITOLY = new Set(CHAPTERS.map((k) => String(k.id)));
const ZNAME_BODY = new Set(BODY.map((b) => b.id));

/* --- data ---------------------------------------------------------------- */

/**
 * Z evaluations.json udělá to jediné, co tvrzení potřebují: den, stavy bodů
 * a které body jsou neměřitelné. Den je prvních deset znaků lastUpdated —
 * stejně ho bere history.json i změnový panel webu.
 */
export function stavDat(evaluations) {
  const evals = evaluations?.evals || {};
  const stavy = {};
  const nemeritelne = new Set();
  for (const b of BODY) {
    const e = evals[b.id] || {};
    stavy[b.id] = STAVY.includes(e.status) ? e.status : null;
    if (e.unverifiable) nemeritelne.add(b.id);
  }
  return { den: String(evaluations?.lastUpdated || "").slice(0, 10), stavy, nemeritelne };
}

/**
 * Kolik to podle dat je. Počty kusů jdou ze všech bodů včetně neměřitelných,
 * procenta jen z hodnocených — stejné pravidlo jako donePct v App.jsx a čtyři
 * další místa; kdyby se rozešlo, příspěvek by tvrdil jiné číslo než web.
 */
export function hodnota(t, stav) {
  if ("bod" in t) return stav.stavy[t.bod] ?? null;
  const vyber = BODY.filter((b) => t.kapitola === undefined || b.kapitola === String(t.kapitola));
  const hodnocene = vyber.filter((b) => stav.stavy[b.id] && !stav.nemeritelne.has(b.id));
  if ("metrika" in t) {
    if (!hodnocene.length) return null;
    const splneno = hodnocene.filter((b) => stav.stavy[b.id] === "fulfilled").length;
    return ((splneno / hodnocene.length) * 100).toFixed(1).replace(".", ",");
  }
  if (t.pocet === "vse") return vyber.length;
  if (t.pocet === "hodnocene") return hodnocene.length;
  const chci = new Set([].concat(t.pocet));
  return vyber.filter((b) => chci.has(stav.stavy[b.id])).length;
}

/** Čím se tvrzení pozná, i když se jeho hodnota změní. */
export function klic(t) {
  if ("bod" in t) return `bod:${t.bod}`;
  const kap = t.kapitola === undefined ? "" : `@${t.kapitola}`;
  if ("metrika" in t) return `metrika:${t.metrika}${kap}`;
  return `pocet:${[].concat(t.pocet).slice().sort().join("+")}${kap}`;
}

const jeCiselne = (t) => !("bod" in t);

/** Lidsky, do hlášení: „počet in_progress = 43“. */
export function popis(t) {
  const kap = t.kapitola === undefined ? "" : ` v kapitole ${t.kapitola}`;
  if ("bod" in t) return `bod #${t.bod}`;
  if ("metrika" in t) return `přísná metrika${kap}`;
  if (t.pocet === "vse") return `počet bodů${kap}`;
  if (t.pocet === "hodnocene") return `počet hodnocených bodů${kap}`;
  return `počet ${[].concat(t.pocet).join(" + ")}${kap}`;
}

/* --- tvar zadání --------------------------------------------------------- */

/** Vrátí seznam chyb; prázdný znamená v pořádku. Zadání bez tvrzení je platné. */
export function zkontrolujTvrzeni(z) {
  const chyby = [];
  const ma = z.tvrzeni !== undefined;
  if (z.rucni_kontrola !== undefined && (typeof z.rucni_kontrola !== "string" || !z.rucni_kontrola.trim())) {
    chyby.push("„rucni_kontrola“ musí být věta, která říká, co program ověřit neumí");
  }
  if (!ma && z.stav_k === undefined) return chyby;
  if (!ma) chyby.push("je tu „stav_k“, ale chybí „tvrzeni“ — jedno bez druhého nedává smysl");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(z.stav_k || "")) {
    chyby.push("„stav_k“ musí být den dat ve tvaru RRRR-MM-DD (lastUpdated z evaluations.json)");
  }
  if (ma && (!Array.isArray(z.tvrzeni) || !z.tvrzeni.length)) {
    chyby.push("„tvrzeni“ musí být neprázdný seznam; příspěvek bez čísel z dat ho nemá mít vůbec");
    return chyby;
  }
  const videno = new Set();
  (z.tvrzeni || []).forEach((t, i) => {
    const kde = `tvrzení ${i + 1}`;
    if (!t || typeof t !== "object" || Array.isArray(t)) { chyby.push(`${kde}: musí být objekt`); return; }
    const druhy = ["pocet", "metrika", "bod"].filter((k) => k in t);
    if (druhy.length !== 1) { chyby.push(`${kde}: právě jedno z „pocet“, „metrika“, „bod“`); return; }
    const nezname = Object.keys(t).filter((k) => !["pocet", "metrika", "bod", "kapitola", "je", "volne"].includes(k));
    if (nezname.length) chyby.push(`${kde}: neznámé pole ${nezname.join(", ")}`);
    if (!("je" in t)) { chyby.push(`${kde}: chybí „je“`); return; }

    if (druhy[0] === "bod") {
      if (!ZNAME_BODY.has(t.bod)) chyby.push(`${kde}: bod „${t.bod}“ v programu není`);
      if (!STAVY.includes(t.je)) chyby.push(`${kde}: „je“ musí být stav (${STAVY.join(", ")})`);
      if ("volne" in t) chyby.push(`${kde}: stav bodu nemůže být „volne“ — když se změní, mění se význam`);
      if ("kapitola" in t) chyby.push(`${kde}: u bodu se „kapitola“ neuvádí`);
    } else {
      if ("kapitola" in t && !KAPITOLY.has(String(t.kapitola))) chyby.push(`${kde}: kapitola „${t.kapitola}“ neexistuje`);
      if ("volne" in t && typeof t.volne !== "boolean") chyby.push(`${kde}: „volne“ je true nebo false`);
      if (druhy[0] === "metrika") {
        if (t.metrika !== "prisna") chyby.push(`${kde}: jediná metrika je „prisna“`);
        if (typeof t.je !== "string" || !/^\d{1,3},\d$/.test(t.je)) {
          chyby.push(`${kde}: „je“ u metriky se píše jako text s čárkou a jedním desetinným místem, třeba "7,0"`);
        }
      } else {
        const seznam = [].concat(t.pocet);
        const zvlastni = ["vse", "hodnocene"];
        const ok = seznam.length && (seznam.every((s) => STAVY.includes(s))
          || (seznam.length === 1 && zvlastni.includes(seznam[0])));
        if (!ok) chyby.push(`${kde}: „pocet“ je stav, seznam stavů, „vse“ nebo „hodnocene“`);
        if (!Number.isInteger(t.je) || t.je < 0) chyby.push(`${kde}: „je“ u počtu musí být celé nezáporné číslo`);
      }
    }
    const k = klic(t);
    if (videno.has(k)) chyby.push(`${kde}: totéž tvrzení je v seznamu dvakrát (${k})`);
    videno.add(k);
  });
  return chyby;
}

/* --- texty zadání -------------------------------------------------------- */

const POLE_ZADANI = ["titulek", "podtitulek", "stitek", "popisek"];
const POLE_SLIDU = ["nadpis"];
const POLE_SCENY = ["titulek", "podtitulek", "nadpis", "cislo", "popis", "dovetek", "komentar"];

/**
 * Projde všechna místa, kde je v zadání text pro lidi, a vrátí kopii zadání
 * s výsledkem `fn(cesta, text)` na každém z nich. Jediný seznam polí pro
 * posun data, porovnání i kontrolu viditelnosti — kdyby byly tři, časem by
 * jeden z nich nové pole neznal a to by se tiše nepřepočítávalo.
 *
 * „jednotka“ mezi texty schválně není: změnit „%“ na „bodů“ není přepočet.
 */
export function mapujTexty(z, fn) {
  const out = structuredClone(z);
  const sahni = (obj, pole, cesta) => {
    if (typeof obj[pole] === "string") obj[pole] = fn(cesta, obj[pole]);
  };
  const sahniBody = (obj, cesta) => {
    if (Array.isArray(obj.body)) {
      obj.body = obj.body.map((b, j) => (typeof b === "string" ? fn(`${cesta}.body[${j}]`, b) : b));
    }
  };
  for (const p of POLE_ZADANI) sahni(out, p, p);
  (Array.isArray(out.slidy) ? out.slidy : []).forEach((s, i) => {
    if (!s || typeof s !== "object") return;
    for (const p of POLE_SLIDU) sahni(s, p, `slidy[${i}].${p}`);
    sahniBody(s, `slidy[${i}]`);
  });
  (Array.isArray(out.sceny) ? out.sceny : []).forEach((s, i) => {
    if (!s || typeof s !== "object") return;
    for (const p of POLE_SCENY) sahni(s, p, `sceny[${i}].${p}`);
    sahniBody(s, `sceny[${i}]`);
  });
  return out;
}

export function texty(z) {
  const out = [];
  mapujTexty(z, (cesta, text) => { out.push({ cesta, text }); return text; });
  return out;
}

/* --- datum --------------------------------------------------------------- */

const rozlozDen = (iso) => iso.split("-").map(Number);            // [rok, měsíc, den]
export const datumCS = (iso) => { const [r, m, d] = rozlozDen(iso); return `${d}. ${m}. ${r}`; };

// „23. 10. 2026“ i „23. 10.“; mezera může být i pevná.
const VZOR_DATA = /(\d{1,2})\.([ \u00a0])(\d{1,2})\.(?:([ \u00a0])(\d{4}))?/g;

/**
 * Posune „stav k“ ze starého dne na nový. Vrací { zadani, nahrad, potize }.
 *
 * Přepisuje se jen datum, které stojí za předložkou „k“ („Stav k 23. 10. 2026“,
 * „data k 23. 10.“). Stejné datum jinde v textu může být den, kdy se něco
 * stalo — „Senát zamítl 20. 8. 2026“ nesmí zmizet jen proto, že téhož dne
 * běželo hodnocení. Takový případ skončí v potížích a rozhodne člověk.
 */
export function posunDatum(z, novyDen) {
  const [sr, sm, sd] = rozlozDen(z.stav_k);
  const [nr, nm, nd] = rozlozDen(novyDen);
  const potize = [];
  let nahrad = 0;
  const zadani = mapujTexty(z, (cesta, text) => text.replace(VZOR_DATA, (cele, d, m1, m, m2, r, pozice) => {
    const sedi = Number(d) === sd && Number(m) === sm && (r === undefined || Number(r) === sr);
    if (!sedi) return cele;
    if (!/(^|[^\p{L}])[kK][ \u00a0]$/u.test(text.slice(0, pozice))) {
      potize.push(`${cesta}: datum ${cele} tu nestojí za „k“ — může to být datum události, ne stavu`);
      return cele;
    }
    nahrad++;
    return `${nd}.${m1}${nm}.${r === undefined ? "" : `${m2}${nr}`}`;
  }));
  zadani.stav_k = novyDen;
  return { zadani, nahrad, potize };
}

/* --- rozklad textu ------------------------------------------------------- */

const JEDNOTKY = {
  jeden: 1, jedna: 1, jedno: 1, jednoho: 1, jedné: 1, jednu: 1, jednom: 1,
  dva: 2, dvě: 2, dvou: 2, dvěma: 2,
  tři: 3, tří: 3, třem: 3, třemi: 3,
  čtyři: 4, čtyř: 4, čtyřem: 4,
  pět: 5, pěti: 5, šest: 6, šesti: 6, sedm: 7, sedmi: 7,
  osm: 8, osmi: 8, devět: 9, devíti: 9,
};
const NACTKY = {};
[["deset", 10], ["jedenáct", 11], ["dvanáct", 12], ["třináct", 13], ["čtrnáct", 14], ["patnáct", 15],
  ["šestnáct", 16], ["sedmnáct", 17], ["osmnáct", 18], ["devatenáct", 19]]
  .forEach(([s, v]) => { NACTKY[s] = v; NACTKY[`${s}i`] = v; });
const DESITKY = {};
[["dvacet", 20], ["třicet", 30], ["čtyřicet", 40], ["padesát", 50], ["šedesát", 60],
  ["sedmdesát", 70], ["osmdesát", 80], ["devadesát", 90]]
  .forEach(([s, v]) => { DESITKY[s] = v; DESITKY[`${s}i`] = v; });
const STOVKY = { sto: 100, sta: 100, stu: 100 };

/* Řád slova: stovka 3, desítka 2, „-náct“ a jednotka 1. Číslovka se skládá
   sestupně („sto čtyřicet tři“); „-náct“ nesmí přijít po desítce. */
function cislovka(slovo) {
  const s = slovo.toLowerCase();
  if (s in STOVKY) return { v: STOVKY[s], rad: 3 };
  if (s in DESITKY) return { v: DESITKY[s], rad: 2 };
  if (s in NACTKY) return { v: NACTKY[s], rad: 1, nact: true };
  if (s in JEDNOTKY) return { v: JEDNOTKY[s], rad: 1 };
  return null;
}

const VZOR_TOKENU = new RegExp([
  "(\\d+\\/\\d{4})",                                              // 1 předpis: 215/2026
  "(\\d{1,2}\\.[ \\u00a0]\\d{1,2}\\.(?:[ \\u00a0]\\d{4})?)",      // 2 datum
  "(\\d+(?:,\\d+)?)",                                             // 3 číslo
  "(\\p{L}+)",                                                    // 4 slovo
  "([^\\d\\p{L}]+)",                                              // 5 zbytek
].join("|"), "gu");

/**
 * Rozloží text na kousky: předpis, datum, číslo, číslovku slovy, slovo, zbytek.
 * Víceslovná číslovka („čtyřicet pět“) je jeden kousek s hodnotou 45 — jinak
 * by přepis na „čtyřicet tři“ vypadal jako změna pětky na trojku.
 */
export function rozloz(text) {
  const hrube = [];
  for (const m of String(text).matchAll(VZOR_TOKENU)) {
    if (m[1]) hrube.push({ t: "predpis", s: m[1] });
    else if (m[2]) hrube.push({ t: "datum", s: m[2] });
    else if (m[3]) hrube.push({ t: "cislo", s: m[3] });
    else if (m[4]) hrube.push({ t: "slovo", s: m[4] });
    else hrube.push({ t: "zbytek", s: m[5] });
  }
  const out = [];
  for (let i = 0; i < hrube.length; i++) {
    const c = hrube[i].t === "slovo" ? cislovka(hrube[i].s) : null;
    if (!c) { out.push(hrube[i]); continue; }
    let { v } = c;
    let s = hrube[i].s;
    let rad = c.rad;
    let poDesitce = c.rad === 2;
    while (i + 2 < hrube.length && hrube[i + 1].t === "zbytek" && /^[ \u00a0]$/.test(hrube[i + 1].s)
      && hrube[i + 2].t === "slovo") {
      const d = cislovka(hrube[i + 2].s);
      if (!d || d.rad >= rad || (d.nact && poDesitce)) break;
      v += d.v; s += hrube[i + 1].s + hrube[i + 2].s; rad = d.rad; poDesitce = d.rad === 2;
      i += 2;
    }
    out.push({ t: "slovy", s, v });
  }
  return out;
}

const JE_CISELNY = new Set(["cislo", "slovy"]);
const hodnotaKousku = (k) => (k.t === "slovy" ? String(k.v) : k.s);

function datumKousku(s) {
  const m = s.match(/^(\d{1,2})\.[ \u00a0](\d{1,2})\.(?:[ \u00a0](\d{4}))?$/);
  return { d: Number(m[1]), m: Number(m[2]), r: m[3] === undefined ? null : Number(m[3]) };
}
function jeDen(s, iso) {
  const [r, m, d] = rozlozDen(iso);
  const k = datumKousku(s);
  return k.d === d && k.m === m && (k.r === null || k.r === r);
}

/* --- vyhodnocení --------------------------------------------------------- */

/** Každé tvrzení proti datům: { t, ocekavano, skutecne, plati }. */
export function vyhodnot(z, stav) {
  return (z.tvrzeni || []).map((t) => {
    const skutecne = hodnota(t, stav);
    return { t, ocekavano: t.je, skutecne, plati: skutecne === t.je };
  });
}

/** Je hodnota tvrzení v textech příspěvku někde vidět jako číslo? */
function viditelne(z) {
  const hodnoty = new Set();
  for (const { text } of texty(z)) {
    for (const k of rozloz(text)) if (JE_CISELNY.has(k.t)) hodnoty.add(hodnotaKousku(k));
  }
  return (t) => hodnoty.has(String(t.je));
}

/**
 * Co se s čekajícím příspěvkem má stát. Vrací { druh, duvody, vysledky }.
 *
 *   v-poradku       nic
 *   jen-datum       program posune „stav k“ sám
 *   volna-cisla     přepíše agent, program ověří (posud)
 *   zmena-vyznamu   agent navrhne, schvaluje majitel
 *   bez-tvrzeni     starší zadání bez tvrzení: program neví, co hlídat
 *   rucni-kontrola  zadání samo říká, že obsahuje něco, co program neověří
 */
export function zarad(z, stav) {
  if (!Array.isArray(z.tvrzeni) || !z.tvrzeni.length) {
    return { druh: "bez-tvrzeni", duvody: ["zadání nemá „tvrzeni“, takže program neví, která čísla hlídat"], vysledky: [] };
  }
  const tvar = zkontrolujTvrzeni(z);
  if (tvar.length) return { druh: "rucni-kontrola", duvody: tvar, vysledky: [] };

  const vysledky = vyhodnot(z, stav);
  const duvody = [];
  if (z.rucni_kontrola) duvody.push(`zadání žádá ruční kontrolu: ${z.rucni_kontrola}`);
  if (z.stav_k > stav.den) duvody.push(`„stav_k“ ${z.stav_k} je novější než data (${stav.den})`);
  const vidim = viditelne(z);
  for (const { t } of vysledky) {
    if (jeCiselne(t) && !vidim(t)) duvody.push(`${popis(t)} = ${t.je} není v textu vidět jako číslo`);
  }
  if (duvody.length) return { druh: "rucni-kontrola", duvody, vysledky };

  const padle = vysledky.filter((v) => !v.plati);
  const vyznam = padle.filter((v) => !v.t.volne);
  for (const v of padle) {
    duvody.push(`${popis(v.t)}: příspěvek říká ${v.ocekavano}, data ${v.skutecne}`
      + (v.t.volne ? " (volné číslo)" : ""));
  }
  if (vyznam.length) return { druh: "zmena-vyznamu", duvody, vysledky };
  if (padle.length) return { druh: "volna-cisla", duvody, vysledky };
  if (z.stav_k < stav.den) {
    return { druh: "jen-datum", duvody: [`všechna tvrzení platí, stav je ale k ${datumCS(z.stav_k)} a data k ${datumCS(stav.den)}`], vysledky };
  }
  return { druh: "v-poradku", duvody: [], vysledky };
}

/* --- posudek přepisu ----------------------------------------------------- */

function serazene(x) {
  if (Array.isArray(x)) return x.map(serazene);
  if (x && typeof x === "object") {
    return Object.fromEntries(Object.keys(x).sort().map((k) => [k, serazene(x[k])]));
  }
  return x;
}

/* Všechno, co se při mechanickém přepočtu změnit NESMÍ. Texty se vyprázdní
   (porovnají se zvlášť, kousek po kousku), „stav_k“ a hodnoty volných čísel
   také; zbytek musí zůstat do posledního znaku. Klíče se řadí, takže jiné
   pořadí polí v souboru není změna. */
function kostra(z) {
  const k = mapujTexty(z, () => "");
  delete k.stav_k;
  if (Array.isArray(k.tvrzeni)) {
    k.tvrzeni = k.tvrzeni.map((t) => (t && typeof t === "object" && jeCiselne(t) && t.volne === true
      ? { ...t, je: null } : t));
  }
  return JSON.stringify(serazene(k));
}

/**
 * Je přepis `po` jen mechanickým přepočtem `pred`? Vrací { mechanicka, duvody }.
 *
 * `pred` je schválená verze z main, `po` návrh. Odpověď „ano“ znamená, že se
 * smí vydat bez dalšího schvalování, takže každá pochybnost vede k „ne“:
 * důvody říkají, co přesně program nedokázal ověřit.
 */
export function posud(pred, po, stav) {
  const duvody = [];
  const ne = (d) => { duvody.push(d); return { mechanicka: false, duvody }; };

  if (pred.publikovano || po.publikovano) return ne("příspěvek už vyšel nebo právě vychází (pole „publikovano“)");
  if (!Array.isArray(pred.tvrzeni) || !pred.tvrzeni.length) {
    return ne("schválená verze nemá „tvrzeni“ — program neví, co příspěvek tvrdil");
  }
  const tvar = [...zkontrolujTvrzeni(pred), ...zkontrolujTvrzeni(po)];
  if (tvar.length) return ne(`tvrzení nejsou ve správném tvaru: ${tvar.join("; ")}`);
  if (pred.rucni_kontrola || po.rucni_kontrola) return ne("zadání žádá ruční kontrolu");
  if (kostra(pred) !== kostra(po)) {
    return ne("změnilo se i něco jiného než texty, „stav_k“ a hodnoty volných čísel "
      + "(čas vydání, scény, barvy, hudba, seznam tvrzení nebo hlavní číslo)");
  }

  // Nová verze musí sedět na dnešní data celá, ne jen ve změněných místech.
  if (po.stav_k !== stav.den) duvody.push(`„stav_k“ je ${po.stav_k}, data jsou k ${stav.den}`);
  for (const v of vyhodnot(po, stav)) {
    if (!v.plati) duvody.push(`${popis(v.t)}: návrh říká ${v.ocekavano}, data ${v.skutecne}`);
  }
  const vidim = viditelne(po);
  for (const t of po.tvrzeni) {
    if (jeCiselne(t) && !vidim(t)) duvody.push(`${popis(t)} = ${t.je} není v textu vidět jako číslo`);
  }

  // Která volná čísla se pohnula a odkud kam.
  const stare = new Map(pred.tvrzeni.map((t) => [klic(t), t]));
  const posuny = po.tvrzeni
    .filter((t) => jeCiselne(t) && stare.get(klic(t)).je !== t.je)
    .map((t) => ({ t, z: String(stare.get(klic(t)).je), na: String(t.je), pouzito: false }));

  const a = texty(pred);
  const b = texty(po);
  let zmenDat = 0;
  for (let i = 0; i < a.length; i++) {
    const { cesta } = a[i];
    if (a[i].text === b[i].text) continue;
    const ka = rozloz(a[i].text);
    const kb = rozloz(b[i].text);
    if (ka.length !== kb.length) { duvody.push(`${cesta}: změnila se stavba věty, ne jen číslo`); continue; }
    for (let j = 0; j < ka.length; j++) {
      const x = ka[j];
      const y = kb[j];
      if (x.s === y.s) continue;
      if (x.t !== y.t) { duvody.push(`${cesta}: „${x.s}“ → „${y.s}“ není záměna čísla za číslo`); continue; }
      if (x.t === "datum") {
        const obaRok = (datumKousku(x.s).r === null) === (datumKousku(y.s).r === null);
        if (obaRok && jeDen(x.s, pred.stav_k) && jeDen(y.s, po.stav_k)) { zmenDat++; continue; }
        duvody.push(`${cesta}: datum ${x.s} → ${y.s} není posun „stav k“`);
        continue;
      }
      if (!JE_CISELNY.has(x.t)) {
        duvody.push(x.t === "predpis"
          ? `${cesta}: změnilo se číslo předpisu ${x.s} → ${y.s}`
          : `${cesta}: změnil se text „${x.s}“ → „${y.s}“`);
        continue;
      }
      const p = posuny.find((q) => q.z === hodnotaKousku(x) && q.na === hodnotaKousku(y));
      if (!p) { duvody.push(`${cesta}: změně ${x.s} → ${y.s} neodpovídá žádné volné číslo, které se v datech pohnulo`); continue; }
      p.pouzito = true;
    }
  }
  for (const p of posuny.filter((q) => !q.pouzito)) {
    duvody.push(`${popis(p.t)} se pohnul z ${p.z} na ${p.na}, ale v textu se nic takového nezměnilo`);
  }

  /* Napůl přepsaný příspěvek: popisek už říká 43, ale scéna pořád ukazuje 45.
     Z rozdílu se to nepozná — nezměněné místo v něm není. Pozná se to podle
     toho, že stará hodnota v textu zůstala a žádné tvrzení ji už nedrží. Když
     ji jiné tvrzení drží právem (deset splněných i deset nezahájených), nedá
     se to rozlišit a kontrola mlčí. */
  const drzene = new Set(po.tvrzeni.filter(jeCiselne).map((t) => String(t.je)));
  for (const p of posuny.filter((q) => q.pouzito && !drzene.has(q.z))) {
    const kde = b.filter(({ text }) => rozloz(text).some((k) => JE_CISELNY.has(k.t) && hodnotaKousku(k) === p.z));
    if (kde.length) duvody.push(`${kde.map((x) => x.cesta).join(", ")}: zůstala stará hodnota ${p.z} (${popis(p.t)} je teď ${p.na})`);
  }
  if (pred.stav_k !== po.stav_k && !zmenDat && texty(pred).some(({ text }) =>
    rozloz(text).some((k) => k.t === "datum" && jeDen(k.s, pred.stav_k)))) {
    duvody.push(`„stav_k“ se posunul, ale v textu zůstalo datum ${datumCS(pred.stav_k)}`);
  }

  return { mechanicka: duvody.length === 0, duvody };
}

/* --- hlídka: co napsat majiteli ------------------------------------------ */

/* Issue, které hlídka zakládá, čte majitel na telefonu, z notifikace a bez
   kontextu. Musí proto samo říct, co se stane, když neudělá nic, a co udělat
   může. První verze oznámila jen stav a nechala ho hádat. Text vzniká tady,
   ne ve workflow, aby šel zkoušet (test-prepocet.js).

   Tvar titulu čte workflow zpátky, když issue zavírá — měnit jen na obou
   místech (instagram-prepocet.yml, krok Hlídka). */
export const titulHlidky = (soubor) => `Instagram: ${soubor} čeká na přepočet`;

/* Jméno cloudové úlohy, jak ho majitel vidí v seznamu na claude.ai. Odkaz vede
   na seznam, ne na úlohu: repozitář je veřejný a její id do něj nepatří. */
const ULOHA_PREPOCTU = "Vládoměr: přepočet naplánovaných příspěvků";
const SEZNAM_ULOH = "https://claude.ai/code/routines";

const CO_NESEDI = {
  "jen-datum": "zestárlo jen datum „stav k“ a samo se neposunulo",
  "volna-cisla": "pohnula se čísla, která příspěvek uvádí jen na okraj",
  "zmena-vyznamu": "změnilo se číslo nebo stav, na kterém příspěvek stojí",
  "bez-tvrzeni": "zadání neříká, která čísla hlídat, takže ho program neumí ověřit",
  "rucni-kontrola": "zadání si žádá ruční kontrolu",
  "vadne-zadani": "zadání je vadné",
};
/* Tohle umí přepsat cloudová úloha. Zbytek ne: posun data dělá GitHub sám
   a když se mu nepovedl, nepovede se ani jí. */
const PREPISE_ULOHA = new Set(["volna-cisla", "zmena-vyznamu"]);

function kdyVyjde(iso) {
  const kdy = new Date(iso);
  if (Number.isNaN(kdy.getTime())) return null;
  const c = Object.fromEntries(new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague", day: "numeric", month: "numeric", year: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(kdy).map((x) => [x.type, x.value]));
  return `${c.day}. ${c.month}. ${c.year} v ${c.hour}:${c.minute}`;
}

const zaJakDlouho = (h) => (h >= 72 ? `za ${Math.round(h / 24)} dní` : `za ${Math.round(h)} h`);

/**
 * Titul a tělo issue pro jeden příspěvek, který hlídka hlásí.
 * `p` je položka z přehledu (soubor, stav, duvody, publikovat_v, zaHodin, stav_k).
 *
 * `p.soubor` je cesta od kořene repozitáře („ig-posts/….json“), ne holé jméno —
 * hlídka ji tak porovnává se soubory v pull requestech. První verze tohohle
 * textu počítala s holým jménem a odkaz na úpravu vedl do „ig-posts/ig-posts/“;
 * offline kontrola prošla, protože měla vymyšlený vstup. Ukázala to až zkouška
 * na GitHubu, a fixtura v testu je proto opsaná z jejího výpisu.
 */
export function issueHlidky(p, { majitel = "", repo = "" } = {}) {
  const kdy = p.publikovat_v ? kdyVyjde(p.publikovat_v) : null;
  const cas = kdy ? `má vyjít ${kdy} (${zaJakDlouho(p.zaHodin ?? 0)})` : "má brzy vyjít";
  const r = [];
  const cesta = p.soubor.includes("/") ? p.soubor : `ig-posts/${p.soubor}`;
  const jmeno = cesta.split("/").pop();
  r.push(`${majitel ? `@${majitel} — příspěvek` : "Příspěvek"} \`${jmeno}\` ${cas} a není v pořádku.`, "");
  r.push(`**Co nesedí:** ${CO_NESEDI[p.stav] ?? p.stav}`, "");
  for (const d of p.duvody ?? []) r.push(`- ${d}`);
  if ((p.duvody ?? []).length) r.push("");

  r.push("**Co s tím — stačí jedna z možností:**", "");
  r.push("1. **Nechat být.** Vyjde verze, která je teď v `main`"
    + (p.stav_k ? `, s údaji ke dni ${datumCS(p.stav_k)}. Je datovaná, takže pravdivá; jen není čerstvá.` : "."));
  r.push(PREPISE_ULOHA.has(p.stav)
    ? `2. **Nechat přepočítat.** Na [claude.ai/code/routines](${SEZNAM_ULOH}) spusť úlohu „${ULOHA_PREPOCTU}“ (Run now). `
      + "Do několika minut přijde pull request s náhledem; sloučením (Merge) ho schválíš."
    : "2. **Nechat opravit.** Tohle cloudová úloha sama nespraví. Napiš Claudovi do session Vládoměru — stačí poslat odkaz na tohle issue.");
  r.push("3. **Odložit vydání.** "
    + (repo ? `[Otevři zadání](https://github.com/${repo}/edit/main/${cesta})` : `Otevři \`${cesta}\``)
    + " a posuň čas v řádku `publikovat_v`. Do nového času se to stihne opravit v klidu.");
  r.push("", "Tohle issue se zavře samo, jakmile příspěvek sedí, nebo vyjde.");
  return { titul: titulHlidky(p.soubor), telo: r.join("\n") + "\n" };
}
