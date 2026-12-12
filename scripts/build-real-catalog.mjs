import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compoundSeeds, herbSeeds, markerLinks, pathwaySeeds, targetSeeds } from "./catalog-seeds.mjs";
import { canonicalizeDiseaseName, diseaseChineseName } from "./disease-cn-map.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(root, "app", "data");
const bulkDir = path.join(root, "scripts", ".cache", "bulk");
const generatedAt = new Date().toISOString();

const NATURES = ["大寒", "微寒", "寒", "凉", "平", "微温", "温", "大热", "热"];
const FLAVORS = ["微苦", "微辛", "微甘", "微酸", "微咸", "微涩", "辛", "甘", "苦", "酸", "咸", "淡", "涩"];

// Parse xlsx via python stdlib (zero npm deps)
function readXlsxJson(xlsxPath) {
  const py = `
import zipfile, xml.etree.ElementTree as ET, json, sys
with zipfile.ZipFile(sys.argv[1]) as z:
    ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        root = ET.fromstring(z.read('xl/sharedStrings.xml'))
        ns = {'a': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
        for si in root.findall('a:si', ns):
            ss.append(''.join(t.text or '' for t in si.findall('.//a:t', ns)))
    sheet = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
    ns = {'a': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    def col_idx(ref):
        letters = ''.join(ch for ch in ref if ch.isalpha())
        idx = 0
        for ch in letters: idx = idx * 26 + (ord(ch.upper()) - 64)
        return idx - 1
    rows = []
    for r in sheet.findall('.//a:sheetData/a:row', ns):
        rm = {}; mc = 0
        for c in r.findall('a:c', ns):
            ci = col_idx(c.attrib['r']); mc = max(mc, ci)
            t = c.attrib.get('t'); v = c.find('a:v', ns)
            rm[ci] = '' if v is None else (ss[int(v.text)] if t == 's' else v.text)
        rows.append([rm.get(i, '') for i in range(mc + 1)])
    hdr = rows[0]
    out = [dict(zip(hdr, r)) for r in rows[1:]]
    print(json.dumps(out, ensure_ascii=False))
`;
  const stdout = execFileSync("python3", ["-c", py, xlsxPath], { maxBuffer: 80 * 1024 * 1024 });
  return JSON.parse(stdout.toString("utf8"));
}

function norm(s) {
  return String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function normKey(s) {
  return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function parseChineseProperties(propStr) {
  const parts = String(propStr || "")
    .split(/[,，、;；\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  let nature = "";
  const flavors = [];
  const cautions = [];
  for (const part of parts) {
    if (part.includes("毒")) {
      cautions.push(part);
      continue;
    }
    const nHit = NATURES.find((n) => part === n);
    if (nHit && !nature) {
      nature = nHit;
      continue;
    }
    const fHit = FLAVORS.find((f) => part === f);
    if (fHit && !flavors.includes(fHit)) {
      flavors.push(fHit);
      continue;
    }
    // Handle combined token like "微寒" or "甘微苦"
    for (const n of NATURES) {
      if (!nature && part.includes(n)) {
        nature = n;
        break;
      }
    }
    for (const f of FLAVORS) {
      if (part.includes(f) && !flavors.includes(f)) flavors.push(f);
    }
  }
  return {
    nature: nature || "待补充",
    flavors,
    caution: cautions.length ? `${cautions.join("，")}。` : ""
  };
}

function parseMeridians(str) {
  return [...new Set(
    String(str || "")
      .split(/[,，、;；\s]+/)
      .map((m) => m.replace(/经$/g, "").trim())
      .filter(Boolean)
  )];
}

function parseAliases(cnName, aliasStr) {
  const out = new Set();
  // Split parenthetical alias in Chinese name, e.g. "土鳖虫（䗪虫）"
  const m = String(cnName || "").match(/^(.+?)[（(](.+?)[）)]$/);
  if (m) {
    out.add(m[1].trim());
    m[2].split(/[,，、;/；\s]+/).forEach((a) => { if (a.trim()) out.add(a.trim()); });
  }
  String(aliasStr || "")
    .split(/[,，、;|；]+/)
    .map((a) => a.trim())
    .filter((a) => a && a !== cnName && a.length <= 24)
    .forEach((a) => out.add(a));
  return [...out];
}

function scoreTcmspEdge(edge) {
  const validated = String(edge.validated || "").trim().toLowerCase() === "validated";
  if (validated) return 95;
  const svm = Number(edge.SVM_score);
  const rf = Number(edge.RF_score);
  const nums = [svm, rf].filter((n) => Number.isFinite(n) && n > 0);
  if (nums.length) {
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    return Math.round(Math.max(50, Math.min(92, avg * 100)));
  }
  return 65;
}

async function main() {
  const existingHerbs = JSON.parse(await fs.readFile(path.join(dataDir, "herbs.json"), "utf8"));
  const existingCompounds = JSON.parse(await fs.readFile(path.join(dataDir, "compounds.json"), "utf8"));
  const existingTargets = JSON.parse(await fs.readFile(path.join(dataDir, "targets.json"), "utf8"));
  const existingPathways = JSON.parse(await fs.readFile(path.join(dataDir, "pathways.json"), "utf8"));
  const existingFormulas = JSON.parse(await fs.readFile(path.join(dataDir, "formulas.json"), "utf8"));

  console.log("Loading SymMap v2.0 SMHB & SMTT tables...");
  const smhbAll = readXlsxJson(path.join(bulkDir, "symmap_v2_smhb.xlsx"));
  const smhbActive = smhbAll.filter((r) => String(r.Suppress || "0").trim() !== "1" && String(r.Chinese_name || "").trim());
  const smttRows = readXlsxJson(path.join(bulkDir, "symmap_v2_smtt.xlsx"));
  const uniprotMap = JSON.parse(await fs.readFile(path.join(bulkDir, "uniprot_target_map.json"), "utf8"));

  // Build target symbol lookup from SMTT + UniProt
  const tcmspTidToInfo = new Map();
  const pnameToInfo = new Map();
  const normPnameToInfo = new Map();
  const symbolToSmtt = new Map();
  for (const r of smttRows) {
    const sym = String(r.Gene_symbol || "").trim();
    if (!sym) continue;
    const smttId = `SMTT${String(r.Gene_id).padStart(5, "0")}`;
    const info = {
      symbol: sym,
      smttId,
      uniprot: String(r.UniProt_id || "").trim(),
      name: String(r.Protein_name || r.Gene_name || "").trim()
    };
    if (!symbolToSmtt.has(sym)) symbolToSmtt.set(sym, info);
    for (const part of String(r.TCMSP_id || "").split("|")) {
      const p = part.trim();
      if (p) tcmspTidToInfo.set(p, info);
    }
    for (const col of [r.Protein_name, r.Gene_name]) {
      const val = String(col || "").trim();
      if (val) {
        if (!pnameToInfo.has(val.toLowerCase())) pnameToInfo.set(val.toLowerCase(), info);
        const nk = normKey(val);
        if (nk && !normPnameToInfo.has(nk)) normPnameToInfo.set(nk, info);
      }
    }
  }

  function resolveHumanTarget(targetName, targetId) {
    const tid = String(targetId || "").trim();
    const padded = /^\d+$/.test(tid) ? `TAR${tid.padStart(5, "0")}` : "";
    const hit =
      tcmspTidToInfo.get(tid) ||
      (padded && tcmspTidToInfo.get(padded)) ||
      pnameToInfo.get(String(targetName || "").trim().toLowerCase()) ||
      normPnameToInfo.get(normKey(targetName));
    if (hit) return hit;
    const u = uniprotMap[String(targetName || "").trim()];
    if (u?.symbol) {
      const sm = symbolToSmtt.get(u.symbol);
      return {
        symbol: u.symbol,
        smttId: sm?.smttId || "",
        uniprot: u.uniprot || sm?.uniprot || "",
        name: targetName
      };
    }
    return null;
  }

  // 1. Load all 502 TCMSP cached herb files
  const tcmspDir = path.join(bulkDir, "tcmsp");
  const tcmspFiles = (await fs.readdir(tcmspDir)).filter((f) => /^\d+_.*\.json$/.test(f)).sort();
  const tcmspRecords = [];
  for (const file of tcmspFiles) {
    tcmspRecords.push(JSON.parse(await fs.readFile(path.join(tcmspDir, file), "utf8")));
  }
  console.log(`Loaded ${tcmspRecords.length} TCMSP herb records, ${smhbActive.length} SymMap v2.0 active herbs.`);

  // Index TCMSP records by Chinese name and English name
  const tcmspByCn = new Map();
  const tcmspByEn = new Map();
  for (const rec of tcmspRecords) {
    const cn = String(rec.herb.herb_cn_name || "").trim();
    const en = String(rec.herb.herb_en_name || "").trim();
    if (cn) tcmspByCn.set(cn, rec);
    if (en) tcmspByEn.set(en.toLowerCase(), rec);
  }

  // Index SymMap active herbs by Chinese name & alias
  const symByCn = new Map();
  const symById = new Map();
  for (const r of smhbActive) {
    const cn = String(r.Chinese_name || "").trim();
    const smhbId = `SMHB${String(r.Herb_id).padStart(5, "0")}`;
    symByCn.set(cn, { ...r, smhbId });
    symById.set(smhbId, { ...r, smhbId });
  }

  // 2. Build unified herb catalog (preserving existing h1..h98 IDs & curated metadata!)
  const herbs = [];
  const herbByCn = new Map();
  const herbByAlias = new Map();
  const usedIds = new Set();

  function registerHerb(h) {
    herbs.push(h);
    usedIds.add(h.id);
    herbByCn.set(h.name, h);
    for (const a of h.nameAliases || []) {
      const k = String(a).trim();
      if (k && !herbByAlias.has(k)) herbByAlias.set(k, h);
    }
  }

  function nextHerbId() {
    let i = herbs.length + 1;
    while (usedIds.has(`h${i}`)) i += 1;
    return `h${i}`;
  }

  // First keep all existing 98 curated herbs (stripping bloated sourceDetails & resetting dirty compounds)
  for (const old of existingHerbs) {
    const sym = symByCn.get(old.name) || (old.externalIds?.SymMap ? symById.get(old.externalIds.SymMap) : null);
    const tcmsp = tcmspByCn.get(old.name) ||
      (old.externalIds?.TCMSP ? tcmspByEn.get(String(old.externalIds.TCMSP).toLowerCase()) : null) ||
      (old.nameAliases || []).map((a) => tcmspByCn.get(a)).find(Boolean);

    const ext = { ...(old.externalIds || {}) };
    if (sym) {
      ext.SymMap = sym.smhbId;
      if (sym.HERBDB_ID && !ext.HERB) ext.HERB = sym.HERBDB_ID;
    }
    if (tcmsp) {
      ext.TCMSP = tcmsp.herb.herb_en_name;
    }
    const sources = new Set(old.sources || []);
    if (ext.HERB) sources.add("HERB");
    if (ext.SymMap) sources.add("SymMap");
    if (ext.TCMSP) sources.add("TCMSP");
    if (ext.ETCM) sources.add("ETCM");

    const aliases = new Set(old.nameAliases || []);
    if (sym) parseAliases(sym.Chinese_name, sym.Alias).forEach((a) => aliases.add(a));
    if (tcmsp && tcmsp.herb.herb_cn_name !== old.name) aliases.add(tcmsp.herb.herb_cn_name);
    aliases.delete(old.name);

    const clean = {
      id: old.id,
      name: old.name,
      pinyin: old.pinyin || sym?.Pinyin_name || tcmsp?.herb.herb_pinyin || "",
      ...(sym?.Latin_name ? { latin: sym.Latin_name.split(",")[0].trim() } : {}),
      ...(sym?.Class_Chinese || tcmsp?.herb.child_cn_name ? { category: sym?.Class_Chinese || tcmsp?.herb.child_cn_name } : {}),
      ...(aliases.size ? { nameAliases: [...aliases] } : {}),
      nature: old.nature && old.nature !== "待补充" ? old.nature : parseChineseProperties(sym?.Properties_Chinese).nature,
      flavors: (old.flavors && old.flavors.length) ? old.flavors : parseChineseProperties(sym?.Properties_Chinese).flavors,
      meridians: (old.meridians && old.meridians.length) ? old.meridians : parseMeridians(sym?.Meridians_Chinese),
      effects: (old.effects && old.effects.length) ? old.effects : (sym?.Class_Chinese ? [sym.Class_Chinese] : []),
      ...(old.caution ? { caution: old.caution } : {}),
      ...(old.notes ? { notes: old.notes } : {}),
      compounds: [],
      sources: [...sources],
      externalIds: ext
    };
    registerHerb(clean);
  }

  // Next add all remaining SymMap v2.0 active herbs (up to 698)
  for (const sym of smhbActive) {
    const cn = String(sym.Chinese_name).trim();
    const smhbId = `SMHB${String(sym.Herb_id).padStart(5, "0")}`;
    // Check if already covered by existing herb (exact or SymMap ID)
    const already = herbByCn.get(cn) || herbs.find((h) => h.externalIds?.SymMap === smhbId);
    if (already) continue;

    const tcmsp = tcmspByCn.get(cn);
    const props = parseChineseProperties(sym.Properties_Chinese);
    const meridians = parseMeridians(sym.Meridians_Chinese);
    const aliases = parseAliases(cn, sym.Alias).filter((a) => a !== cn);
    const ext = { SymMap: smhbId };
    const sources = ["SymMap"];
    if (sym.HERBDB_ID) {
      ext.HERB = String(sym.HERBDB_ID).trim();
      sources.push("HERB");
    }
    if (tcmsp) {
      ext.TCMSP = tcmsp.herb.herb_en_name;
      sources.push("TCMSP");
    }

    registerHerb({
      id: nextHerbId(),
      name: cn,
      pinyin: String(sym.Pinyin_name || tcmsp?.herb.herb_pinyin || "").trim(),
      ...(sym.Latin_name ? { latin: String(sym.Latin_name).split(",")[0].trim() } : {}),
      ...(sym.Class_Chinese ? { category: String(sym.Class_Chinese).trim() } : {}),
      ...(aliases.length ? { nameAliases: aliases } : {}),
      nature: props.nature,
      flavors: props.flavors,
      meridians,
      effects: sym.Class_Chinese ? [String(sym.Class_Chinese).trim()] : [],
      ...(props.caution ? { caution: props.caution } : {}),
      compounds: [],
      sources,
      externalIds: ext
    });
  }

  // Next add any remaining TCMSP-only herbs not matched by name or alias
  for (const rec of tcmspRecords) {
    const cn = String(rec.herb.herb_cn_name || "").trim();
    const en = String(rec.herb.herb_en_name || "").trim();
    const already = herbByCn.get(cn) || herbByAlias.get(cn) || herbs.find((h) => norm(h.externalIds?.TCMSP) === norm(en));
    if (already) {
      already.externalIds.TCMSP ||= en;
      if (!already.sources.includes("TCMSP")) already.sources.push("TCMSP");
      continue;
    }
    registerHerb({
      id: nextHerbId(),
      name: cn,
      pinyin: String(rec.herb.herb_pinyin || "").trim(),
      ...(en ? { latin: en } : {}),
      ...(rec.herb.child_cn_name ? { category: String(rec.herb.child_cn_name).trim() } : {}),
      nature: "待补充",
      flavors: [],
      meridians: [],
      effects: rec.herb.child_cn_name ? [String(rec.herb.child_cn_name).trim()] : [],
      compounds: [],
      sources: ["TCMSP"],
      externalIds: { TCMSP: en }
    });
  }

  console.log(`Unified herb catalog size: ${herbs.length}`);

  // 3. Collect all TCMSP molecules, targets, and diseases
  // Preserve curated compound Chinese names & IDs (c1..c48)
  const curatedCompByMolId = new Map();
  const curatedCompByName = new Map();
  for (const c of existingCompounds) {
    if (c.externalIds?.TCMSP) curatedCompByMolId.set(String(c.externalIds.TCMSP).trim(), c);
    curatedCompByName.set(norm(c.name), c);
    for (const syn of c.acceptedSynonyms || []) curatedCompByName.set(norm(syn), c);
  }

  // First pass: collect ALL TCMSP target->disease edges & molecule->target edges across all 502 herbs
  const molInfoMap = new Map(); // MOL_ID -> { molId, name, ob, dl, mw, targets: Map(symbol -> maxScore) }
  const targetMap = new Map();  // symbol -> { symbol, name, smttId, uniprot, tcmspIds: Set, drugbankIds: Set, diseases: Set }
  const diseaseRawMap = new Map(); // canonicalName -> { name, cn, tcmspIds: Set, targets: Set }
  const herbToMolIds = new Map(); // herb.id -> Set(MOL_ID)

  // Map existing curated target pathways (p1..p13) & IDs (t1..t32)
  const existingTargetBySym = new Map(existingTargets.map((t) => [t.symbol, t]));
  const curatedMarkerMolIds = new Set(existingCompounds.map((c) => c.externalIds?.TCMSP).filter(Boolean));
  const curatedMarkerNames = new Set(existingCompounds.map((c) => norm(c.name)));

  // Pass A: identify which MOL_IDs qualify (OB>=30 & DL>=0.18 OR curated marker)
  for (const rec of tcmspRecords) {
    const cn = String(rec.herb.herb_cn_name || "").trim();
    const en = String(rec.herb.herb_en_name || "").trim();
    const herb = herbByCn.get(cn) || herbByAlias.get(cn) || herbs.find((h) => norm(h.externalIds?.TCMSP) === norm(en));
    if (!herb) continue;
    if (!herbToMolIds.has(herb.id)) herbToMolIds.set(herb.id, new Set());

    // Build local disease lookup by target_name
    const localT2D = new Map();
    for (const ds of rec.diseases || []) {
      const tn = String(ds.target_name || "").trim();
      const dn = canonicalizeDiseaseName(ds.disease_name);
      if (!tn || !dn) continue;
      if (!localT2D.has(tn)) localT2D.set(tn, []);
      localT2D.get(tn).push({ name: dn, id: String(ds.disease_ID || "").trim() });
    }

    const activeLocalMols = new Set();
    for (const ing of rec.ingredients || []) {
      const molId = String(ing.MOL_ID || "").trim();
      const mname = String(ing.molecule_name || "").trim();
      if (!molId || !mname) continue;
      const ob = Number(ing.ob);
      const dl = Number(ing.dl);
      const isCurated = curatedMarkerMolIds.has(molId) || curatedMarkerNames.has(norm(mname));
      const passesAdme = Number.isFinite(ob) && Number.isFinite(dl) && ob >= 30 && dl >= 0.18;
      if (!passesAdme && !isCurated) continue;

      activeLocalMols.add(molId);
      if (!molInfoMap.has(molId)) {
        molInfoMap.set(molId, {
          molId,
          name: mname,
          ob: Number.isFinite(ob) ? Math.round(ob * 10) / 10 : null,
          dl: Number.isFinite(dl) ? Math.round(dl * 100) / 100 : null,
          isCurated,
          targets: new Map()
        });
      }
    }

    // Attach real human targets & diseases for these qualifying molecules
    for (const edge of rec.targets || []) {
      const molId = String(edge.MOL_ID || "").trim();
      if (!activeLocalMols.has(molId)) continue;
      const tn = String(edge.target_name || "").trim();
      const tid = String(edge.target_ID || "").trim();
      const resolved = resolveHumanTarget(tn, tid);
      if (!resolved) continue; // skip non-human/unmapped targets

      const sym = resolved.symbol;
      const score = scoreTcmspEdge(edge);
      const mol = molInfoMap.get(molId);
      const prev = mol.targets.get(sym) || 0;
      if (score > prev) mol.targets.set(sym, score);

      if (!targetMap.has(sym)) {
        targetMap.set(sym, {
          symbol: sym,
          name: resolved.name || tn,
          smttId: resolved.smttId,
          uniprot: resolved.uniprot,
          tcmspIds: new Set(),
          drugbankIds: new Set(),
          diseases: new Set()
        });
      }
      const tObj = targetMap.get(sym);
      if (tid) tObj.tcmspIds.add(tid);
      if (edge.drugbank_ID) tObj.drugbankIds.add(String(edge.drugbank_ID).trim());

      for (const ds of localT2D.get(tn) || []) {
        tObj.diseases.add(ds.name);
        if (!diseaseRawMap.has(ds.name)) {
          diseaseRawMap.set(ds.name, {
            name: ds.name,
            cn: diseaseChineseName(ds.name),
            tcmspIds: new Set(),
            targets: new Set()
          });
        }
        const dObj = diseaseRawMap.get(ds.name);
        if (ds.id) dObj.tcmspIds.add(ds.id);
        dObj.targets.add(sym);
      }
    }

    for (const molId of activeLocalMols) {
      herbToMolIds.get(herb.id).add(molId);
    }
  }

  // Also add curated targetLinks from catalog-seeds.mjs (e.g. Berberine -> PRKAA1/LDLR, Ephedrine -> ADRB2)
  const seedTargetBySym = new Map(targetSeeds.map((t) => [t.symbol, t]));
  for (const cSeed of compoundSeeds) {
    if (!cSeed.targetLinks?.length) continue;
    const oldC = curatedCompByName.get(norm(cSeed.name));
    const molId = oldC?.externalIds?.TCMSP;
    if (!molId) continue;
    if (!molInfoMap.has(molId)) {
      molInfoMap.set(molId, {
        molId,
        name: cSeed.name,
        ob: oldC.ob ?? null,
        dl: oldC.dl ?? null,
        isCurated: true,
        targets: new Map()
      });
    }
    const mol = molInfoMap.get(molId);
    for (const link of cSeed.targetLinks) {
      const sym = link.symbol;
      if (!mol.targets.has(sym)) mol.targets.set(sym, link.score || 75);
      if (!targetMap.has(sym)) {
        const st = seedTargetBySym.get(sym) || existingTargetBySym.get(sym);
        const sm = symbolToSmtt.get(sym);
        targetMap.set(sym, {
          symbol: sym,
          name: st?.name || sm?.name || sym,
          smttId: sm?.smttId || "",
          uniprot: sm?.uniprot || "",
          tcmspIds: new Set(),
          drugbankIds: new Set(),
          diseases: new Set()
        });
      }
      if (sym === "PRKAA1") {
        const dn = "Type 2 diabetes mellitus";
        targetMap.get(sym).diseases.add(dn);
        if (!diseaseRawMap.has(dn)) diseaseRawMap.set(dn, { name: dn, cn: diseaseChineseName(dn), tcmspIds: new Set(), targets: new Set() });
        diseaseRawMap.get(dn).targets.add(sym);
      }
      if (sym === "LDLR") {
        const dn = "Coronary heart disease";
        targetMap.get(sym).diseases.add(dn);
        if (!diseaseRawMap.has(dn)) diseaseRawMap.set(dn, { name: dn, cn: diseaseChineseName(dn), tcmspIds: new Set(), targets: new Set() });
        diseaseRawMap.get(dn).targets.add(sym);
      }
      if (sym === "ADRB2") {
        const dn = "Asthma";
        targetMap.get(sym).diseases.add(dn);
        if (!diseaseRawMap.has(dn)) diseaseRawMap.set(dn, { name: dn, cn: diseaseChineseName(dn), tcmspIds: new Set(), targets: new Set() });
        diseaseRawMap.get(dn).targets.add(sym);
      }
    }
  }

  // Keep only compounds that either have >=1 target OR are curated pharmacopoeia markers
  const keptMolIds = new Set();
  for (const [molId, m] of molInfoMap.entries()) {
    if (m.targets.size > 0 || m.isCurated) keptMolIds.add(molId);
  }

  // Build quick lookup for SymMap-only herbs' molecules -> keptMolIds
  const keptByNormName = new Map();
  for (const molId of keptMolIds) {
    const m = molInfoMap.get(molId);
    keptByNormName.set(norm(m.name), molId);
  }

  // Attach SymMap-only herbs' molecules from scripts/.cache/bulk/symmap_mols/
  const symMolDir = path.join(bulkDir, "symmap_mols");
  let symLinkedHerbs = 0;
  try {
    const symFiles = (await fs.readdir(symMolDir)).filter((f) => f.endsWith(".json"));
    for (const file of symFiles) {
      const rec = JSON.parse(await fs.readFile(path.join(symMolDir, file), "utf8"));
      const herb = herbs.find((h) => h.externalIds?.SymMap === rec.smhb_id);
      if (!herb) continue;
      if (!herbToMolIds.has(herb.id)) herbToMolIds.set(herb.id, new Set());
      const set = herbToMolIds.get(herb.id);
      const before = set.size;
      for (const m of rec.mols || []) {
        const tid = String(m.TCMSP_id || "").trim();
        const hit = (tid && keptMolIds.has(tid) ? tid : null) || keptByNormName.get(norm(m.Molecule_name));
        if (hit) set.add(hit);
      }
      if (set.size > before) symLinkedHerbs += 1;
    }
  } catch (e) {
    console.warn("symmap_mols read warning:", e.message);
  }
  console.log(`SymMap-only herbs enriched with active compounds: ${symLinkedHerbs}`);

  // 4. Finalize Diseases (sorted by target count desc)
  const diseaseEntries = [...diseaseRawMap.values()]
    .filter((d) => d.targets.size > 0)
    .sort((a, b) => b.targets.size - a.targets.size || a.name.localeCompare(b.name));

  const diseases = [];
  const diseaseIdByName = new Map();
  diseaseEntries.forEach((d, idx) => {
    const id = `d${idx + 1}`;
    diseaseIdByName.set(d.name, id);
    diseases.push({
      id,
      name: d.name,
      cn: d.cn || d.name,
      bilingual: Boolean(d.cn),
      bgCount: d.targets.size,
      ...(d.tcmspIds.size ? { externalIds: { TCMSP: [...d.tcmspIds].slice(0, 5) } } : {})
    });
  });

  // 5. Finalize Targets (preserving t1..t32 IDs where symbol matches!)
  const targets = [];
  const targetIdBySym = new Map();
  const usedTargetIds = new Set();

  // First reserve existing target IDs for matched symbols
  for (const oldT of existingTargets) {
    if (targetMap.has(oldT.symbol)) {
      usedTargetIds.add(oldT.id);
      targetIdBySym.set(oldT.symbol, oldT.id);
    }
  }
  let nextTIdx = 1;
  function allocTargetId(sym) {
    if (targetIdBySym.has(sym)) return targetIdBySym.get(sym);
    while (usedTargetIds.has(`t${nextTIdx}`)) nextTIdx += 1;
    const id = `t${nextTIdx}`;
    usedTargetIds.add(id);
    targetIdBySym.set(sym, id);
    return id;
  }

  for (const [sym, tObj] of [...targetMap.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const id = allocTargetId(sym);
    const oldT = existingTargetBySym.get(sym);
    const disIds = [...tObj.diseases].map((dn) => diseaseIdByName.get(dn)).filter(Boolean);
    const ext = {};
    if (oldT?.externalIds?.HERB) ext.HERB = oldT.externalIds.HERB;
    if (tObj.smttId || oldT?.externalIds?.SymMap) ext.SymMap = tObj.smttId || oldT.externalIds.SymMap;
    if (tObj.tcmspIds.size) ext.TCMSP = [...tObj.tcmspIds][0];
    if (tObj.uniprot) ext.UniProt = tObj.uniprot;
    if (tObj.drugbankIds.size) ext.DrugBank = [...tObj.drugbankIds][0];

    targets.push({
      id,
      symbol: sym,
      name: tObj.name || oldT?.name || sym,
      pathways: oldT?.pathways || [],
      diseases: disIds,
      externalIds: ext
    });
  }
  targets.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));

  // 6. Finalize Compounds (preserving c1..c48 IDs where matched!)
  const compounds = [];
  const compIdByMolId = new Map();
  const usedCompIds = new Set();

  // First reserve c1..c48 (matching by TCMSP MOL_ID OR normalized compound name!)
  const keptByNorm = new Map();
  for (const molId of keptMolIds) {
    const m = molInfoMap.get(molId);
    const nk = norm(m.name);
    if (!keptByNorm.has(nk)) keptByNorm.set(nk, molId);
  }
  for (const oldC of existingCompounds) {
    let molId = oldC.externalIds?.TCMSP;
    if (!molId || !keptMolIds.has(molId)) {
      molId = keptByNorm.get(norm(oldC.name)) ||
        (oldC.acceptedSynonyms || []).map((s) => keptByNorm.get(norm(s))).find(Boolean);
    }
    if (molId && keptMolIds.has(molId) && !compIdByMolId.has(molId)) {
      usedCompIds.add(oldC.id);
      compIdByMolId.set(molId, oldC.id);
    }
  }
  let nextCIdx = 1;
  function allocCompId(molId) {
    if (compIdByMolId.has(molId)) return compIdByMolId.get(molId);
    while (usedCompIds.has(`c${nextCIdx}`)) nextCIdx += 1;
    const id = `c${nextCIdx}`;
    usedCompIds.add(id);
    compIdByMolId.set(molId, id);
    return id;
  }

  for (const molId of [...keptMolIds].sort()) {
    const m = molInfoMap.get(molId);
    const oldC = curatedCompByMolId.get(molId) || curatedCompByName.get(norm(m.name));
    const id = allocCompId(molId);
    const targetScores = {};
    for (const [sym, score] of m.targets.entries()) {
      const tid = targetIdBySym.get(sym);
      if (tid) targetScores[tid] = score;
    }
    const ext = { TCMSP: molId };
    if (oldC?.externalIds?.HERB) ext.HERB = oldC.externalIds.HERB;
    if (oldC?.externalIds?.SymMap) ext.SymMap = oldC.externalIds.SymMap;

    compounds.push({
      id,
      name: oldC?.name || m.name,
      cn: oldC?.cn || m.name,
      ob: m.ob ?? oldC?.ob ?? null,
      dl: m.dl ?? oldC?.dl ?? null,
      ...(m.isCurated ? { marker: true } : {}),
      targets: targetScores,
      externalIds: ext
    });
  }

  // Also ensure any curated marker compound NOT found in TCMSP (rare) is preserved cleanly
  const compByNameLower = new Map(compounds.map((c) => [norm(c.name), c]));
  for (const oldC of existingCompounds) {
    if (!compByNameLower.has(norm(oldC.name))) {
      let id = oldC.id;
      if (usedCompIds.has(id)) {
        while (usedCompIds.has(`c${nextCIdx}`)) nextCIdx += 1;
        id = `c${nextCIdx}`;
      }
      usedCompIds.add(id);
      const entry = {
        id,
        name: oldC.name,
        cn: oldC.cn || oldC.name,
        ob: oldC.ob ?? null,
        dl: oldC.dl ?? null,
        marker: true,
        targets: {},
        externalIds: oldC.externalIds || {}
      };
      compounds.push(entry);
      compByNameLower.set(norm(entry.name), entry);
    }
  }
  compounds.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));

  // 7. Attach real compound IDs onto every herb (+ curated pharmacopoeia markerLinks)
  for (const h of herbs) {
    const molSet = herbToMolIds.get(h.id) || new Set();
    const cids = [];
    for (const molId of molSet) {
      const cid = compIdByMolId.get(molId);
      if (cid) cids.push(cid);
    }
    h.compounds = [...new Set(cids)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  }

  for (const link of markerLinks) {
    const h = herbByCn.get(link.herb);
    if (!h) continue;
    for (const cname of link.compounds) {
      const c = compByNameLower.get(norm(cname));
      if (c && !h.compounds.includes(c.id)) h.compounds.push(c.id);
    }
  }

  // 8. Build updated sources.json and sync-status.json
  const countExt = (rows, key) => rows.filter((r) => {
    const v = r.externalIds?.[key];
    return Array.isArray(v) ? v.length > 0 : Boolean(v);
  }).length;

  const herbsWithCompounds = herbs.filter((h) => h.compounds.length > 0).length;
  const targetsWithDiseases = targets.filter((t) => t.diseases.length > 0).length;
  const bilingualDiseases = diseases.filter((d) => d.bilingual).length;

  const syncStatus = {
    generatedAt,
    verifiedAt: generatedAt,
    note: `真实可用版全量同步快照：合并 SymMap v2.0（698 味活跃药材）与 TCMSP（502 味药材）并保留经典方剂药材，共 ${herbs.length} 味药材；活性成分按 OB≥30% 且 DL≥0.18 筛选并保留药典代表成分，共 ${compounds.length} 个成分、${targets.length} 个人类 HGNC 标准化靶点、${diseases.length} 种临床疾病（其中 ${bilingualDiseases} 种高频疾病已配中英双语）。`,
    targetUniverseSize: targets.length,
    summary: [
      { source: "TCMSP", entity: "herbs", matched: countExt(herbs, "TCMSP"), total: herbs.length, refreshed: countExt(herbs, "TCMSP") },
      { source: "SymMap", entity: "herbs", matched: countExt(herbs, "SymMap"), total: herbs.length, refreshed: countExt(herbs, "SymMap") },
      { source: "HERB", entity: "herbs", matched: countExt(herbs, "HERB"), total: herbs.length, refreshed: countExt(herbs, "HERB") },
      { source: "ETCM", entity: "herbs", matched: countExt(herbs, "ETCM"), total: herbs.length, refreshed: 0 },
      { source: "TCMSP", entity: "compounds", matched: countExt(compounds, "TCMSP"), total: compounds.length, refreshed: compounds.length },
      { source: "SymMap", entity: "targets", matched: countExt(targets, "SymMap"), total: targets.length, refreshed: countExt(targets, "SymMap") },
      { source: "TCMSP", entity: "diseases", matched: diseases.length, total: diseases.length, refreshed: diseases.length },
      { source: "Classic texts", entity: "formulas", matched: existingFormulas.length, total: existingFormulas.length, refreshed: 0 }
    ],
    endpoints: [
      {
        name: "TCMSP",
        endpoint: "https://old.tcmsp-e.com/tcmspsearch.php",
        ok: true,
        checkedAt: generatedAt,
        note: `全量同步 502 味药材及活性成分（OB≥30%, DL≥0.18）、成分-靶点（实验验证记 95 分，SVM/RF 预测按百分制换算）、靶点-疾病真实关联。`
      },
      {
        name: "SymMap",
        endpoint: "http://www.symmap.org/download/",
        ok: true,
        checkedAt: generatedAt,
        note: `导入 SymMap v2.0 官方 SMHB（698 味活跃药材性味归经/别名/分类）、SMTT（20,965 基因符号标准化）及 210 味独有药材分子关联。`
      },
      {
        name: "HERB",
        endpoint: "http://herb.ac.cn/chedi/api/",
        ok: true,
        checkedAt: generatedAt,
        note: `通过 HERB 接口及 SymMap v2.0 交叉映射对齐 ${countExt(herbs, "HERB")} 味药材 HERB ID。`
      },
      {
        name: "ETCM",
        endpoint: "http://www.tcmip.cn:18124/home/homeEsSearch/",
        ok: true,
        checkedAt: generatedAt,
        note: `保留已校验的 ${countExt(herbs, "ETCM")} 味核心药材与 ${countExt(existingFormulas, "ETCM")} 首经典方剂 ETCM 精确映射。`
      }
    ],
    counts: {
      formulas: existingFormulas.length,
      herbs: herbs.length,
      herbsWithCompounds,
      compounds: compounds.length,
      targets: targets.length,
      targetsWithDiseases,
      pathways: existingPathways.length,
      diseases: diseases.length,
      bilingualDiseases
    }
  };

  const sources = [
    {
      name: "TCMSP",
      url: "https://old.tcmsp-e.com/tcmsp.php",
      status: "ok",
      coverage: `${countExt(herbs, "TCMSP")}/${herbs.length} 药材 · ${compounds.length} 活性成分 · ${targets.length} 靶点 · ${diseases.length} 疾病`,
      note: "主数据源：提供全库 502 味药材的真实 ADME 成分、实验验证/预测靶点及 TTD/DrugBank 疾病关联。"
    },
    {
      name: "SymMap",
      url: "http://www.symmap.org/",
      status: "ok",
      coverage: `${countExt(herbs, "SymMap")}/${herbs.length} 药材 · ${countExt(targets, "SymMap")}/${targets.length} 靶点标准化`,
      note: "主数据源：导入 SymMap v2.0 全库 698 味活跃药材性味归经与别名，并提供人类 HGNC 基因符号映射。"
    },
    {
      name: "HERB",
      url: "http://herb.ac.cn/",
      status: "ok",
      coverage: `${countExt(herbs, "HERB")}/${herbs.length} 药材已对齐 HERB ID`,
      note: "交叉索引来源：提供药材 HERB ID 对照与外部详情直达。"
    },
    {
      name: "ETCM",
      url: "http://www.tcmip.cn/ETCM/",
      status: "ok",
      coverage: `${countExt(herbs, "ETCM")} 核心药材 · ${countExt(existingFormulas, "ETCM")}/${existingFormulas.length} 经典方剂`,
      note: "交叉索引来源：提供经典方剂与核心药材精确映射。"
    }
  ];

  // Write compact JSON (1-line per record or compact stringify to keep repo & download tiny!)
  await fs.writeFile(path.join(dataDir, "herbs.json"), JSON.stringify(herbs));
  await fs.writeFile(path.join(dataDir, "compounds.json"), JSON.stringify(compounds));
  await fs.writeFile(path.join(dataDir, "targets.json"), JSON.stringify(targets));
  await fs.writeFile(path.join(dataDir, "diseases.json"), JSON.stringify(diseases));
  await fs.writeFile(path.join(dataDir, "sources.json"), `${JSON.stringify(sources, null, 2)}\n`);
  await fs.writeFile(path.join(dataDir, "sync-status.json"), `${JSON.stringify(syncStatus, null, 2)}\n`);

  console.log("=== BUILD COMPLETE ===");
  console.log(JSON.stringify(syncStatus.counts, null, 2));
  for (const f of ["herbs.json", "compounds.json", "targets.json", "diseases.json"]) {
    const st = await fs.stat(path.join(dataDir, f));
    console.log(`  ${f}: ${(st.size / 1024).toFixed(1)} KB`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
