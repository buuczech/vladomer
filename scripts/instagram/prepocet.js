/* scripts/instagram/prepocet.js — hlídá čísla v naplánovaných příspěvcích.
 *
 *   node scripts/instagram/prepocet.js                         co čeká a v jakém je stavu
 *   … --zadani ig-posts/….json                                 jedno zadání, i nenaplánované
 *   … --rezim datum [--zapis]                                  posune „stav k“, kde je to jediná změna
 *   … --rezim posud --pred stare.json --po nove.json           je návrh jen mechanický přepočet?
 *   … --rezim hlidka [--hodin 48]                              co vyjde brzy a není v pořádku
 *   … --rezim navrh --navrh vetev [--komentar soubor.md]       posoudí pull request (jen v Actions)
 *   … --rezim prijem --navrh ref --otevrene pr.json            otevřít návrh, nebo už totéž čeká?
 *   … --json                                                   strojový výstup místo čitelného
 *
 * Nic nepublikuje a nevolá žádný model. Čte ig-posts/ a public/evaluations.json
 * a rozhoduje podle pravidel v lib/tvrzeni.js — hlavička tam říká proč.
 *
 * Kdo co dělá:
 *   jen datum       tenhle skript v GitHub Actions (instagram-prepocet.yml), bez schválení
 *   volná čísla     přepíše agent v cloudu, „posud“ ověří, workflow sloučí bez schválení
 *   změna významu   agent navrhne, majitel schválí sloučením pull requestu
 *
 * Dvě pojistky navíc k pravidlům o datech. Sazba: přepočítaná verze se smí
 * vydat bez schválení jen tehdy, když se žádný řádek nezalomil jinak než ve
 * schválené (lib/instagram.js, rozvrzeni) a nic nepřetéká. A zámek: dvě hodiny
 * před vydáním se už nic samo nemění, aby se přepočet nepotkal s publikací.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, basename, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stavDat, zarad, posunDatum, posud, popis, texty, rozloz, issueHlidky } from "../lib/tvrzeni.js";
import { zkontroluj } from "../lib/zadani.js";

const KOREN = fileURLToPath(new URL("../../", import.meta.url));
const ZADANI_DIR = join(KOREN, "ig-posts");
const ZAMEK_HODIN = 2;

const arg = (jm, vych) => {
  const i = process.argv.indexOf(`--${jm}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : vych;
};
const ma = (jm) => process.argv.includes(`--${jm}`);
const REZIM = arg("rezim", "kontrola");
const JSON_VYSTUP = ma("json");

const nactiJson = (cesta) => {
  try { return JSON.parse(readFileSync(cesta, "utf8")); }
  catch (e) { throw new Error(`${cesta} není platný JSON: ${e.message}`); }
};
const zapisJson = (cesta, z) => writeFileSync(cesta, `${JSON.stringify(z, null, 2)}\n`, "utf8");
const stav = () => stavDat(nactiJson(join(KOREN, "public", "evaluations.json")));
const jmeno = (cesta) => relative(KOREN, cesta).replace(/\\/g, "/");

function vystup(par) {
  if (!process.env.GITHUB_OUTPUT) return;
  writeFileSync(process.env.GITHUB_OUTPUT,
    Object.entries(par).map(([k, v]) => `${k}=${v}\n`).join(""), { flag: "a" });
}

/** Zadání, která mají vyjít a ještě nevyšla. */
function cekajici(ted = Date.now()) {
  if (!existsSync(ZADANI_DIR)) return [];
  const out = [];
  for (const f of readdirSync(ZADANI_DIR).filter((x) => x.endsWith(".json")).sort()) {
    const cesta = join(ZADANI_DIR, f);
    let z;
    try { z = JSON.parse(readFileSync(cesta, "utf8")); } catch { continue; }
    if (!z.publikovat_v || z.publikovano) continue;
    const kdy = Date.parse(z.publikovat_v);
    if (Number.isNaN(kdy) || kdy <= ted) continue;       // co je na čase, patří plánovači
    out.push({ cesta, z, zaHodin: (kdy - ted) / 3600000 });
  }
  return out;
}

function prehled(cesta, z, zaHodin, s) {
  let druh;
  try { druh = zkontroluj(z); }
  catch (e) { return { soubor: jmeno(cesta), druh: null, stav: "vadne-zadani", duvody: [e.message], zaHodin }; }
  const r = zarad(z, s);
  return {
    soubor: jmeno(cesta), druh, stav: r.druh, duvody: r.duvody,
    publikovat_v: z.publikovat_v ?? null,
    zaHodin: zaHodin === null ? null : Math.round(zaHodin * 10) / 10,
    zamceno: zaHodin !== null && zaHodin < ZAMEK_HODIN,
    tvrzeni: r.vysledky.map((v) => ({ co: popis(v.t), rika: v.ocekavano, data: v.skutecne, volne: v.t.volne === true })),
  };
}

const NADPISY = {
  "v-poradku": "v pořádku",
  "jen-datum": "zestárlo jen datum — posune se samo",
  "volna-cisla": "pohnula se volná čísla — přepíše agent, bez schválení",
  "zmena-vyznamu": "ZMĚNA VÝZNAMU — návrh musí schválit majitel",
  "bez-tvrzeni": "bez tvrzení — program neví, co hlídat",
  "rucni-kontrola": "ruční kontrola",
  "vadne-zadani": "VADNÉ ZADÁNÍ",
};

function vypis(polozky, s, prazdne) {
  if (JSON_VYSTUP) { console.log(JSON.stringify({ data_k: s.den, prispevky: polozky }, null, 2)); return; }
  console.log(`Data k ${s.den}.`);
  if (!polozky.length) { console.log(prazdne); return; }
  for (const p of polozky) {
    const kdy = p.zaHodin === null ? "nenaplánováno" : `vyjde za ${p.zaHodin} h${p.zamceno ? " (zamčeno)" : ""}`;
    console.log(`\n${p.soubor} — ${p.druh ?? "?"}, ${kdy}\n  ${NADPISY[p.stav]}`);
    for (const d of p.duvody) console.log(`    - ${d}`);
  }
}

function kontrola() {
  const s = stav();
  const jedno = arg("zadani", "");
  if (jedno) {
    if (!existsSync(jedno)) throw new Error(`zadání ${jedno} neexistuje`);
    const z = nactiJson(jedno);
    const kdy = z.publikovat_v && !z.publikovano ? Date.parse(z.publikovat_v) : NaN;
    vypis([prehled(jedno, z, Number.isNaN(kdy) ? null : (kdy - Date.now()) / 3600000, s)], s, "");
    return;
  }
  vypis(cekajici().map(({ cesta, z, zaHodin }) => prehled(cesta, z, zaHodin, s)), s, "Nic naplánovaného nečeká.");
}

/* --- sazba --------------------------------------------------------------- */

/** Změří sazbu zadání v souboru. Vyžaduje Chrome. */
function zmer(cesta, druh) {
  const skript = join(KOREN, "scripts", "instagram", druh === "reel" ? "reel.js" : "adhoc.js");
  const out = execFileSync(process.execPath, [skript, "--zadani", cesta, "--rezim", "rozvrzeni"],
    { encoding: "utf8", timeout: 300000, stdio: ["ignore", "pipe", "pipe"] });
  return JSON.parse(out.trim().split("\n").pop());
}

/** Porovná sazbu dvou verzí téhož zadání. Vrací seznam důvodů, proč nesedí. */
function porovnejSazbu(pred, po, druh) {
  const dir = mkdtempSync(join(tmpdir(), "vm-prepocet-"));
  try {
    const a = join(dir, "pred.json");
    const b = join(dir, "po.json");
    zapisJson(a, pred);
    zapisJson(b, po);
    const ma_ = zmer(a, druh);
    const mb = zmer(b, druh);
    const duvody = [];
    const cemu = druh === "reel" ? "scéna" : "slide";
    if (ma_.length !== mb.length) return [`jiný počet obrazovek (${ma_.length} → ${mb.length})`];
    mb.forEach((m, i) => {
      if (m.preteka.length) duvody.push(`${cemu} ${i + 1}: text se nevejde (${m.preteka.join(", ")})`);
      else if (m.otisk !== ma_[i].otisk) duvody.push(`${cemu} ${i + 1}: text se zalomil jinak než ve schválené verzi`);
    });
    return duvody;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/* --- datum --------------------------------------------------------------- */

function datum() {
  const s = stav();
  const zapis = ma("zapis");
  const zmenene = [];
  const nejde = [];
  for (const { cesta, z, zaHodin } of cekajici()) {
    const p = prehled(cesta, z, zaHodin, s);
    if (p.stav !== "jen-datum") continue;
    if (p.zamceno) { nejde.push({ soubor: p.soubor, proc: [`do vydání zbývá méně než ${ZAMEK_HODIN} h`] }); continue; }
    const { zadani, nahrad, potize } = posunDatum(z, s.den);
    const proc = [...potize];
    if (!proc.length) {
      // Pojistka nad vlastním přepisem: výsledek musí projít stejným posudkem
      // jako návrh od agenta. Kdyby posunDatum sáhl vedle, pozná se to tady.
      const v = posud(z, zadani, s);
      if (!v.mechanicka) proc.push(...v.duvody);
    }
    if (!proc.length && !ma("bez-sazby")) proc.push(...porovnejSazbu(z, zadani, p.druh));
    if (proc.length) { nejde.push({ soubor: p.soubor, proc }); continue; }
    if (zapis) zapisJson(cesta, zadani);
    zmenene.push({ soubor: p.soubor, druh: p.druh, z: z.stav_k, na: s.den, nahrad });
  }

  if (JSON_VYSTUP) console.log(JSON.stringify({ data_k: s.den, zmenene, nejde }, null, 2));
  else {
    console.log(`Data k ${s.den}.`);
    if (!zmenene.length && !nejde.length) console.log("Žádný čekající příspěvek nemá zastaralé jen datum.");
    for (const x of zmenene) {
      console.log(`${zapis ? "Posunuto" : "Posunulo by se"}: ${x.soubor} — ${x.z} → ${x.na} (${x.nahrad}× v textu)`);
    }
    for (const x of nejde) console.log(`Samo to nejde: ${x.soubor}\n    - ${x.proc.join("\n    - ")}`);
  }
  vystup({
    reely: zmenene.filter((x) => x.druh === "reel").map((x) => x.soubor).join(" "),
    carousely: zmenene.filter((x) => x.druh === "carousel").map((x) => x.soubor).join(" "),
    pocet: zmenene.length,
  });
}

/* --- posudek návrhu ------------------------------------------------------ */

function posudek() {
  const cestaPo = arg("po", "");
  const cestaPred = arg("pred", "");
  if (!cestaPo || !existsSync(cestaPo)) throw new Error("chybí --po cesta/k/navrhu.json");
  const po = nactiJson(cestaPo);
  const s = stav();
  const duvody = [];
  let druh = null;
  let novy = false;
  let vadne = false;

  try { druh = zkontroluj(po); }
  catch (e) { vadne = true; duvody.push(e.message.replace(/\s+/g, " ")); }

  if (!vadne) {
    if (!cestaPred || !existsSync(cestaPred)) { novy = true; duvody.push("nový příspěvek — schvaluje se vždycky"); }
    else {
      const pred = nactiJson(cestaPred);
      const v = posud(pred, po, s);
      duvody.push(...v.duvody);
      const kdy = Date.parse(po.publikovat_v || "");
      if (Number.isNaN(kdy)) duvody.push("příspěvek není naplánovaný (chybí „publikovat_v“)");
      else if (kdy - Date.now() < ZAMEK_HODIN * 3600000) duvody.push(`do vydání zbývá méně než ${ZAMEK_HODIN} h`);
      if (!duvody.length && !ma("bez-sazby")) duvody.push(...porovnejSazbu(pred, po, druh));
    }
  }

  const vysledek = { soubor: basename(cestaPo), druh, novy, vadne, mechanicka: duvody.length === 0, duvody };
  if (JSON_VYSTUP) console.log(JSON.stringify(vysledek, null, 2));
  else {
    console.log(vysledek.mechanicka
      ? "Mechanický přepočet — smí ven bez schválení."
      : `Ke schválení:\n    - ${duvody.join("\n    - ")}`);
  }
  vystup({ mechanicka: vysledek.mechanicka, druh: druh ?? "", vadne });
}

/* --- návrh v pull requestu ----------------------------------------------- */

const git = (...args) => execFileSync("git", args, { cwd: KOREN, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
// Tichá varianta: „soubor v té větvi není“ je odpověď, ne chyba k vypsání.
const gitNeboNic = (...args) => {
  try {
    return execFileSync("git", args, { cwd: KOREN, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch { return null; }
};
const kdyCS = (iso) => new Date(iso).toLocaleString("cs-CZ", {
  timeZone: "Europe/Prague", day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit",
});
const zkrat = (t, n = 260) => (t.length > n ? `${t.slice(0, n)}…` : t);

/** Co se v textech změnilo, čitelně do komentáře. */
function rozdilTextu(pred, po) {
  const a = new Map(texty(pred).map((x) => [x.cesta, x.text]));
  const out = [];
  for (const { cesta, text } of texty(po)) {
    const stary = a.get(cesta);
    if (stary === text) continue;
    if (stary === undefined) { out.push(`- \`${cesta}\` (nové): ${zkrat(text)}`); continue; }
    const ka = rozloz(stary);
    const kb = rozloz(text);
    if (ka.length === kb.length) {
      const pary = ka.map((k, i) => (k.s === kb[i].s ? null : `${k.s} → ${kb[i].s}`)).filter(Boolean);
      out.push(`- \`${cesta}\`: ${[...new Set(pary)].join(", ")}`);
    } else out.push(`- \`${cesta}\`:\n  - bylo: ${zkrat(stary)}\n  - je: ${zkrat(text)}`);
  }
  for (const cesta of a.keys()) if (!texty(po).some((x) => x.cesta === cesta)) out.push(`- \`${cesta}\`: zmizelo`);
  return out;
}

/** Čísla předpisů v textech proti rejstříku e-Sbírky. Bez sítě jen řekne, že to nejde. */
async function predpisyVTextech(z) {
  const kody = new Set();
  for (const { text } of texty(z)) for (const k of rozloz(text)) if (k.t === "predpis") kody.add(k.s);
  if (!kody.size) return [];
  const roky = [...new Set([...kody].map((k) => Number(k.split("/")[1])))].filter((r) => r >= 2025);
  const { nactiRejstrik } = await import("../lib/sbirka.js");
  const { predpisy, chyba } = roky.length ? await nactiRejstrik({ roky }) : { predpisy: new Map(), chyba: null };
  return [...kody].sort().map((k) => {
    if (Number(k.split("/")[1]) < 2025) return `- ${k} Sb. — starší předpis, v rejstříku se nehledá`;
    if (!predpisy) return `- ${k} Sb. — rejstřík e-Sbírky se nepodařilo načíst (${chyba}), ověř ručně`;
    const p = predpisy.get(k);
    return p
      ? `- ${k} Sb. — ve Sbírce je: ${zkrat(p.nazev, 110)} (vyhlášeno ${p.vyhlaseno})`
      : `- **${k} Sb. — ve Sbírce zákonů takové číslo NENÍ**`;
  });
}

/* Posoudí větev s návrhem proti main. Zadání z návrhu přitom ZAPÍŠE do pracovní
   kopie, aby je další kroky workflow vykreslily — proto se smí pouštět jen
   v Actions nebo s --nanecisto. Z větve se čtou výhradně soubory ig-posts/*.json
   jako data; žádný kód z ní se nespouští. Tohle celé běží z main a má právo
   slučovat, takže návrh, který sahá kamkoli jinam, se vůbec neposuzuje. */
async function navrh() {
  const zaklad = arg("zaklad", "main");
  const vetev = arg("navrh", "");
  const nanecisto = ma("nanecisto");
  if (!vetev) throw new Error("chybí --navrh <větev>");
  if (!process.env.GITHUB_ACTIONS && !nanecisto) {
    throw new Error("režim navrh přepisuje zadání v pracovní kopii — lokálně jen s --nanecisto");
  }
  const s = stav();
  const zmeny = git("diff", "--name-status", "--no-renames", `${zaklad}...${vetev}`).split("\n").filter(Boolean)
    .map((l) => { const [st, ...c] = l.split("\t"); return { st, cesta: c.join("\t") }; });

  const zadani = zmeny.filter((x) => /^ig-posts\/[A-Za-z0-9._-]+\.json$/.test(x.cesta) && ["A", "M"].includes(x.st));
  const zaklady = zadani.map((x) => basename(x.cesta, ".json"));
  /* Obrázky a videa ke změněným zadáním v rozdílu být smějí — po prvním běhu
     je tam přidal tenhle workflow sám. Znovu se stejně vykreslí. */
  const jeJehoMedium = (cesta) => zaklady.some((z) => cesta === `ig-archive/adhoc/${z}.txt`
    || cesta === `ig-archive/reels/${z}.txt` || cesta === `ig-archive/reels/${z}.mp4`
    || cesta === `ig-archive/reels/${z}.nahled.jpg`
    || cesta.startsWith(`ig-archive/reels/${z}.hlas/`)
    || (cesta.startsWith(`ig-archive/adhoc/${z}-`) && /^-\d+\.jpg$/.test(cesta.slice(`ig-archive/adhoc/${z}`.length))));
  const cizi = zmeny.filter((x) => !zadani.includes(x) && !jeJehoMedium(x.cesta));

  const radky = ["## Návrh úpravy příspěvků na Instagramu", ""];
  const soubory = [];
  let vRozsahu = true;
  if (!zadani.length || cizi.length) {
    vRozsahu = false;
    radky.push("Tenhle pull request automat neposuzuje, protože "
      + (zadani.length ? `mění i jiné soubory než zadání v \`ig-posts/\`: ${cizi.slice(0, 8).map((x) => `\`${x.cesta}\``).join(", ")}.`
        : "nemění žádné zadání v `ig-posts/`."));
    radky.push("", "Nic se nevykreslilo a nic se samo nesloučí.");
  }

  const spolecny = vRozsahu ? git("merge-base", zaklad, vetev).trim() : null;
  for (const { st, cesta } of vRozsahu ? zadani : []) {
    const duvody = [];
    const upozorneni = [];
    let po;
    let pred = null;
    let druh = null;
    try { po = JSON.parse(git("show", `${vetev}:${cesta}`)); }
    catch (e) { soubory.push({ soubor: cesta, vadne: true, mechanicka: false, duvody: [`není platný JSON: ${e.message}`] }); continue; }
    let vadne = false;
    try { druh = zkontroluj(po); }
    catch (e) { vadne = true; duvody.push(e.message.replace(/\s+/g, " ")); }

    if (st === "M") {
      pred = JSON.parse(git("show", `${zaklad}:${cesta}`));
      if (gitNeboNic("rev-parse", `${spolecny}:${cesta}`) !== git("rev-parse", `${zaklad}:${cesta}`)) {
        duvody.push("zadání se mezitím na main změnilo — návrh vychází ze starší verze");
      }
    }
    if (pred?.publikovano) duvody.push("příspěvek už vyšel nebo právě vychází");
    if (po.publikovano) duvody.push("návrh obsahuje pole „publikovano“, které zapisuje jen automat");

    if (!vadne && !duvody.length) {
      if (!pred) duvody.push("nový příspěvek — schvaluje se vždycky");
      else {
        duvody.push(...posud(pred, po, s).duvody);
        const kdy = Date.parse(po.publikovat_v || "");
        if (Number.isNaN(kdy)) duvody.push("příspěvek není naplánovaný (chybí „publikovat_v“)");
        else if (kdy - Date.now() < ZAMEK_HODIN * 3600000) duvody.push(`do vydání zbývá méně než ${ZAMEK_HODIN} h`);
      }
    }

    // Sazba se měří vždycky: u mechanické změny rozhoduje, u ostatních je to
    // upozornění pro toho, kdo schvaluje na telefonu a přetečení by přehlédl.
    if (!vadne && !ma("bez-sazby")) {
      try {
        if (pred && !duvody.length) duvody.push(...porovnejSazbu(pred, po, druh));
        else {
          const dir = mkdtempSync(join(tmpdir(), "vm-navrh-"));
          try {
            const f = join(dir, "po.json");
            zapisJson(f, po);
            zmer(f, druh).forEach((m, i) => {
              if (m.preteka.length) upozorneni.push(`${druh === "reel" ? "scéna" : "slide"} ${i + 1}: text se nevejde`);
            });
          } finally { rmSync(dir, { recursive: true, force: true }); }
        }
      } catch (e) { duvody.push(`sazbu se nepodařilo změřit: ${e.message.split("\n")[0]}`); }
    }

    const mechanicka = !vadne && duvody.length === 0;
    if (!vadne && !nanecisto) writeFileSync(join(KOREN, cesta), git("show", `${vetev}:${cesta}`), "utf8");
    const obrazku = druh === "carousel" ? 1 + po.slidy.length : 0;
    soubory.push({ soubor: cesta, zaklad: basename(cesta, ".json"), druh, novy: !pred, vadne, mechanicka, duvody, upozorneni, obrazku });

    radky.push(`### \`${cesta}\``, "");
    radky.push(`${druh ?? "zadání"}${po.publikovat_v ? `, vyjde ${kdyCS(po.publikovat_v)}` : ", zatím nenaplánováno"}`, "");
    if (vadne) radky.push("**Zadání je vadné a nedá se vykreslit:**", ...duvody.map((d) => `- ${d}`), "");
    else if (mechanicka) radky.push("**Mechanický přepočet.** Texty se liší jen v číslech, která se pohnula v datech, a sazba zůstala stejná.", "");
    else radky.push("**Ke schválení**, protože:", ...duvody.map((d) => `- ${d}`), "");
    if (upozorneni.length) radky.push("**Pozor:**", ...upozorneni.map((d) => `- ${d}`), "");
    if (!vadne) {
      const zm = pred ? rozdilTextu(pred, po) : [];
      if (zm.length) radky.push("Co se mění:", ...zm, "");
      if (!pred || !mechanicka) {
        const pr = await predpisyVTextech(po);
        if (pr.length) radky.push("Čísla předpisů v textu:", ...pr, "");
        if (druh === "reel") {
          radky.push("Co se říká (náhled níž je bez zvuku):", ...po.sceny.map((sc, i) => `${i + 1}. ${sc.komentar || "(beze slov)"}`), "");
        }
        radky.push("<details><summary>Popisek</summary>", "", po.popisek, "", "</details>", "");
      }
    }
  }

  const kVykresleni = soubory.filter((x) => !x.vadne);
  const vse = vRozsahu && soubory.length > 0 && soubory.every((x) => x.mechanicka);
  const vysledek = { v_rozsahu: vRozsahu, mechanicka: vse, soubory };
  const komentar = arg("komentar", "");
  if (komentar) writeFileSync(komentar, `${radky.join("\n")}\n`, "utf8");
  const prehledSouboru = arg("prehled", "");
  if (prehledSouboru) zapisJson(prehledSouboru, vysledek);
  if (JSON_VYSTUP) console.log(JSON.stringify(vysledek, null, 2));
  else console.log(radky.join("\n"));
  vystup({
    v_rozsahu: vRozsahu,
    mechanicka: vse,
    vadne: soubory.some((x) => x.vadne),
    reely: kVykresleni.filter((x) => x.druh === "reel").map((x) => x.soubor).join(" "),
    carousely: kVykresleni.filter((x) => x.druh === "carousel").map((x) => x.soubor).join(" "),
  });
}

/* --- příjem větve od agenta ---------------------------------------------- */

/* Agent v cloudu umí větev pushnout, ale pull request otevřít nemusí, a hlavně
   neví, co už na schválení čeká. Běží denně, takže by bez téhle kontroly každý
   den otevřel nový návrh téhož — pokaždé trochu jinými slovy, a majitel by
   schvaloval něco, co se mu pod rukama mění. Rozhoduje se proto tady, podle
   skutečně otevřených pull requestů:

     - otevřený návrh pokrývá stejná zadání a na dnešních datech pořád platí
       → nová větev je nadbytečná, zahodí se (a jen se připomene, že to čeká);
     - otevřený návrh mezitím zestárl → nová větev ho nahradí;
     - nic otevřeného → otevře se pull request.

   --otevrene je výstup `gh pr list --json number,headRefName,files`; hlavy
   těch pull requestů musí být stažené jako refs/remotes/navrh/pr-<číslo>. */
function prijem() {
  const zaklad = arg("zaklad", "main");
  const vetev = arg("navrh", "");
  const jmenoVetve = arg("jmeno", "");
  if (!vetev) throw new Error("chybí --navrh <ref>");
  const s = stav();
  const jeZadani = (c) => /^ig-posts\/[A-Za-z0-9._-]+\.json$/.test(c);
  const zmenena = git("diff", "--name-only", "--no-renames", `${zaklad}...${vetev}`).split("\n").filter(jeZadani);
  if (!zmenena.length) {
    console.log("Větev nemění žádné zadání v ig-posts/ — není co otevírat.");
    vystup({ otevrit: false, ceka: "", nahradit: "" });
    return;
  }

  const otevrene = nactiJson(arg("otevrene", "")).filter((p) => p.headRefName !== jmenoVetve);
  const plati = (ref, cesta) => {
    const text = gitNeboNic("show", `${ref}:${cesta}`);
    if (text === null) return false;
    try {
      const z = JSON.parse(text);
      zkontroluj(z);
      return zarad(z, s).druh === "v-poradku";
    } catch { return false; }
  };
  let ceka = "";
  const nahradit = [];
  for (const p of otevrene) {
    const jeho = (p.files || []).map((f) => f.path).filter(jeZadani);
    const spolecna = zmenena.filter((c) => jeho.includes(c));
    if (!spolecna.length) continue;
    const ref = `refs/remotes/navrh/pr-${p.number}`;
    const pokryva = spolecna.length === zmenena.length && spolecna.every((c) => plati(ref, c));
    if (pokryva && !ceka) ceka = String(p.number);
    else if (!pokryva) nahradit.push(p.number);
  }

  // Nejbližší vydání mezi dotčenými příspěvky — podle něj se pozná, jestli připomínat.
  let zaHodin = null;
  for (const c of zmenena) {
    const text = gitNeboNic("show", `${vetev}:${c}`);
    try {
      const kdy = Date.parse(JSON.parse(text).publikovat_v || "");
      if (!Number.isNaN(kdy)) zaHodin = Math.min(zaHodin ?? Infinity, (kdy - Date.now()) / 3600000);
    } catch { /* vadné zadání posoudí až režim navrh */ }
  }
  const zaklady = zmenena.map((c) => basename(c, ".json"));
  // Nové zadání není přepočet; ať je to z oznámení v telefonu poznat hned.
  const jenNove = zmenena.every((c) => gitNeboNic("cat-file", "-e", `${zaklad}:${c}`) === null);
  const ceho = zaklady.length === 1 ? zaklady[0] : `${zaklady.length} příspěvky`;
  const titul = jenNove ? `Instagram: nový příspěvek ${ceho}` : `Instagram: ${ceho} — přepočet na data k ${s.den}`;
  console.log(ceka
    ? `Nadbytečné: totéž už čeká v pull requestu #${ceka} a na dnešních datech to platí.`
    : `Otevřít pull request „${titul}“${nahradit.length ? `; nahradí #${nahradit.join(", #")}` : ""}.`);
  vystup({
    otevrit: !ceka,
    ceka,
    nahradit: ceka ? "" : nahradit.join(" "),
    pripomenout: Boolean(ceka) && zaHodin !== null && zaHodin <= 72,
    za_hodin: zaHodin === null ? "" : Math.max(0, Math.round(zaHodin)),
    titul,
  });
}

/* --- hlídka -------------------------------------------------------------- */

/* Poslední síť: co má brzy vyjít a není v pořádku. Na podzim 2026 se měsíc
   nic nepřepočítalo a nikdo to nevěděl, protože úloha, která to měla dělat,
   visela na dotazu o oprávnění a mlčela. Hlídka proto nezávisí na tom, kdo
   přepočet dělá — ptá se jen, jestli je hotový. */
function hlidka() {
  const s = stav();
  const hodin = Number(arg("hodin", "48"));
  const polozky = cekajici()
    .filter((c) => c.zaHodin <= hodin)
    .map(({ cesta, z, zaHodin }) => ({ ...prehled(cesta, z, zaHodin, s), stav_k: z.stav_k ?? null }))
    .filter((p) => p.stav !== "v-poradku")
    // Co majiteli napsat, skládá knihovna; workflow už jen issue založí.
    .map((p) => ({ ...p, issue: issueHlidky(p, { majitel: process.env.MAJITEL, repo: process.env.GITHUB_REPOSITORY }) }));
  vypis(polozky, s, `Do ${hodin} h nevychází nic, co by nebylo v pořádku.`);
  vystup({ pocet: polozky.length });
}

async function main() {
  const rezimy = { kontrola, datum, posud: posudek, hlidka, navrh, prijem };
  if (!rezimy[REZIM]) throw new Error(`neznámý režim „${REZIM}“. Použij kontrola, datum, posud, hlidka, navrh nebo prijem.`);
  return rezimy[REZIM]();
}

main().catch((e) => { console.error(`\nCHYBA: ${e.message}\n`); process.exitCode = 1; });
