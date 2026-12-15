/* scripts/dev/prehraj-zabrany.js — laťka na doklad přehraná přes celou
 * auditní stopu. Offline, zdarma, nic nezapisuje.
 *
 *     node scripts/dev/prehraj-zabrany.js
 *     node scripts/dev/prehraj-zabrany.js --rejstrik
 *
 * S příznakem --rejstrik si načte rejstřík Sbírky z e-Sbírky (zdarma, jen čte)
 * a předá ho laťce stejně jako ostrý běh. Bez něj se přehrává jako dřív, tedy
 * tak, jak se kontrolují data už zveřejněná. Má to dvě vady, o kterých je
 * potřeba vědět: staré doklady se měří DNEŠNÍM rejstříkem, takže číslo, které
 * si model v srpnu vymyslel, mezitím existovat může (233/2026 Sb. je dnes
 * vyhláška o správě informací o stavbě) a jako vymyšlené už nevyjde; a nedělá
 * se tu srovnání data vyhlášení, které ostrý běh provádí před laťkou.
 *
 * K čemu to je: test-zabrany.js běží na hrstce vzorků, které do něj někdo
 * ručně opsal. Tenhle nástroj pustí totéž pravidlo na VŠECHNO, co kdy model
 * napsal — audit.json nese doklad, datum i zdroje ke každému hodnocení
 * z každého běhu. Odpovídá tedy na otázku, na kterou vymyšlená fixture
 * odpovědět neumí: koho by nové pravidlo srazilo z těch, kdo už jednou vyšli
 * na web jako „splněno“.
 *
 * Používá se jako dump-prompts: sejmout výstup PŘED změnou pravidla a PO ní
 * a porovnat diffem. Rozdíl je celý přínos i celá cena té změny.
 *
 * Netvrdí pass/fail a nekončí chybou. Korpus každý týden roste, takže nové
 * sepnutí může být správný nález stejně dobře jako regrese — rozhodnout to
 * musí člověk, který si přečte doklad vypsaný pod každým řádkem.
 *
 * POZOR na jedno omezení: audit.json nese stav PO degradaci a pole
 * evidenceMissing v něm není, takže záznam, který už tehdy spadl, je tu
 * vidět jako „partial“ a přehrát se nedá. Korpus je tedy množina hodnocení,
 * která tehdejšími zábranami PROŠLA — a přesně o ty jde.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DATES } from "../../src/data.js";
import { readSettings } from "../lib/nastaveni.js";
import { duvodDegradace, CIL_DEGRADACE, tvrdiSbirku } from "../lib/dukaz.js";
import { nactiRejstrik, kodHlavnihoPredpisu } from "../lib/sbirka.js";
import { posudPrechod } from "../lib/prechody.js";

const cesta = (c) => fileURLToPath(new URL(c, new URL("../../", import.meta.url)));
const NAST = readSettings();
const PRAVIDLA = {
  minDelkaDokladu: NAST.minimalni_delka_dokladu,
  nastup: DATES.tookOffice,
  latkaPoruseno: NAST.latka_poruseno === 1,
};

const entries = JSON.parse(readFileSync(cesta("public/audit.json"), "utf8")).entries || [];

/* Rejstřík jen na požádání: bez příznaku se nástroj chová jako vždycky, takže
   starší sejmuté výstupy zůstávají srovnatelné. */
let REJSTRIK = null;
if (process.argv.includes("--rejstrik")) {
  const roky = [];
  for (let rok = Number(String(DATES.tookOffice).slice(0, 4)); rok <= new Date().getUTCFullYear(); rok++) roky.push(rok);
  const nacteno = await nactiRejstrik({ roky });
  if (nacteno.predpisy) REJSTRIK = nacteno.predpisy;
  else console.log(`POZOR: rejstřík Sbírky se nepodařilo načíst (${nacteno.chyba}) — přehrávám bez něj.\n`);
}

/* Laťka sahá jen na „splněno“ a — když je zapnutá — na „porušeno“. Ostatní
   stavy se přehrávat nemusí, degradovat se nemají z čeho. */
const PODLEHA = new Set(["fulfilled", ...(PRAVIDLA.latkaPoruseno ? ["broken"] : [])]);

const zkraceno = (t, n = 130) => {
  const s = String(t || "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
};
const hostitel = (z) => {
  try { return new URL(typeof z === "string" ? z : z.url).hostname.replace(/^www\./, ""); }
  catch { return "?"; }
};

const srazene = [], tesne = [];
const poDuvodu = {};
let prehrano = 0;

for (const e of entries) {
  if (!PODLEHA.has(e.status)) continue;
  prehrano++;
  const duvod = duvodDegradace(e.status, e.evidence || "", e.evidence_date || "",
    { ...PRAVIDLA, zdroje: e.sources || [], rejstrik: REJSTRIK });
  if (duvod) {
    poDuvodu[duvod] = (poDuvodu[duvod] || 0) + 1;
    srazene.push({ e, duvod });
    continue;
  }
  /* Záznamy, které se o Sbírku opírají a přesto obstály. Tady se hlídá ta
     druhá, tišší chyba: pravidlo, které je moc horlivé, se pozná podle toho,
     že tenhle seznam začne řídnout o věci, které na něm zůstat měly. */
  if (tvrdiSbirku(e.evidence || "", e.evidence_date || "")) tesne.push(e);
}

console.log(`Korpus: ${entries.length} auditních záznamů, z toho ${prehrano} podléhá laťce`);
console.log(`Pravidlo: doklad min. ${PRAVIDLA.minDelkaDokladu} znaků, nástup vlády `
  + `${String(PRAVIDLA.nastup).slice(0, 10)}, laťka u „porušeno“ `
  + `${PRAVIDLA.latkaPoruseno ? "zapnutá" : "vypnutá"}`
  + `${REJSTRIK ? `, rejstřík Sbírky načten (${REJSTRIK.size} předpisů)` : ""}\n`);

console.log(`── SRAZÍ (${srazene.length}) ──`);
for (const { e, duvod } of srazene) {
  console.log(`${e.date}  ${e.id.padEnd(5)} ${e.status} → ${CIL_DEGRADACE[duvod]}  [${duvod}]`);
  console.log(`   doklad: ${zkraceno(e.evidence)}`);
  console.log(`   dat. ${e.evidence_date || "—"}   zdroje: ${(e.sources || []).map(hostitel).join(", ") || "žádné"}`);
}
if (!srazene.length) console.log("(nic)");

console.log(`\n── OBSTÁLO, ale opírá se o Sbírku (${tesne.length}) ──`);
for (const e of tesne) {
  console.log(`${e.date}  ${e.id.padEnd(5)} ${e.status}`);
  console.log(`   doklad: ${zkraceno(e.evidence)}`);
  console.log(`   zdroje: ${(e.sources || []).map(hostitel).join(", ") || "žádné"}`);
}
if (!tesne.length) console.log("(nic)");

const souhrn = Object.entries(poDuvodu).sort((a, b) => b[1] - a[1])
  .map(([d, n]) => `${d} ${n}×`).join(", ");
console.log(`\nSouhrn: ${srazene.length} sraženo${souhrn ? ` (${souhrn})` : ""}, `
  + `${tesne.length} obstálo se Sbírkou v dokladu.`);

/* ── Doklad pod „splněno“ (lib/prechody.js) ─────────────────────────────────
 * Výpis výš soudí každý záznam zvlášť. Brána ale soudí DVOJICI: co bod držel
 * a co mu běh navrhl. Tady se proto auditní stopa každého bodu projde popořadě
 * a drží se u toho záznam, který by na webu podle brány zůstal — zadržený
 * návrh ho nenahradí, takže další běh se měří zase proti němu, jako naostro.
 * Ruční oprava (řádek s polem „oprava“) bránou neprochází a držený záznam
 * prostě nahradí.
 *
 * Vypisují se jen dvě nová pravidla: návrh, který laťkou neprošel, ačkoli
 * držený záznam jí projde, a výměna předpisu pod stavem „splněno“. Výměnu
 * pozná jen s rejstříkem (--rejstrik) — audit.json si značky předpisů nenese.
 *
 * Slepé místo je stejné jako výš: sražený návrh je v auditu zapsaný už jako
 * „částečně“ a bez důvodu, takže se tu jeví jako obyčejná změna stavu a brána
 * ho nezadrží, ačkoli by ho naostro zadržela.
 */
const latka = (z) => duvodDegradace(z.status, z.evidence, z.evidenceDate,
  { ...PRAVIDLA, zdroje: z.sources, rejstrik: REJSTRIK });
const podleBodu = new Map();
for (const e of entries) {
  if (!podleBodu.has(e.id)) podleBodu.set(e.id, []);
  podleBodu.get(e.id).push(e);
}
const zadrzene = [];
for (const [id, radky] of podleBodu) {
  let drzeny = null;
  for (const e of radky) {
    const navrh = {
      status: e.status, evidence: e.evidence || "", evidenceDate: e.evidence_date || "",
      sources: e.sources || [], date: e.date, change: { cs: e.change_cs || "" },
    };
    if (e.oprava) { drzeny = navrh; continue; }
    const duvod = PODLEHA.has(navrh.status) ? latka(navrh) : null;
    const puvodniStav = navrh.status;
    if (duvod) { navrh.status = CIL_DEGRADACE[duvod]; navrh.evidenceMissing = duvod; }
    if (drzeny && drzeny.status === "fulfilled") {
      const v = posudPrechod({
        minuly: drzeny, navrh, plnyAudit: true,
        minulyObstoji: !latka(drzeny),
        predpisMinuly: kodHlavnihoPredpisu(drzeny, REJSTRIK),
        predpisNavrhu: kodHlavnihoPredpisu(navrh, REJSTRIK),
      });
      if (v.akce === "drzet" && (v.duvod === "zmena-predpisu" || v.duvod === "novy-doklad-neobstal")) {
        zadrzene.push({ id, e, v, drzeny, puvodniStav });
        continue;
      }
    }
    drzeny = navrh;
  }
}
zadrzene.sort((a, b) => a.e.date.localeCompare(b.e.date) || a.id.localeCompare(b.id, "cs", { numeric: true }));
console.log(`\n── BRÁNA BY ZADRŽELA: doklad pod „splněno“ (${zadrzene.length}) ──`);
for (const { id, e, v, drzeny, puvodniStav } of zadrzene) {
  console.log(`${e.date}  ${id.padEnd(5)} ${drzeny.status} → ${puvodniStav}  [${v.duvod}: ${v.detail}]`);
  console.log(`   drží se (${drzeny.date}): ${zkraceno(drzeny.evidence)}`);
  console.log(`   návrh:                ${zkraceno(e.evidence)}`);
}
if (!zadrzene.length) console.log("(nic)");
if (!REJSTRIK) console.log("(bez --rejstrik se výměna předpisu nepozná; vypsáno je jen „nový doklad neobstál“)");
