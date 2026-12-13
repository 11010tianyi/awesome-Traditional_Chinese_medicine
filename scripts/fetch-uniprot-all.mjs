import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bulkDir = path.join(root, "scripts", ".cache", "bulk");
const tcmspDir = path.join(bulkDir, "tcmsp");
const refDir = path.join(bulkDir, "ref");
const outPath = path.join(bulkDir, "uniprot_target_map.json");

function normKey(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\bprecursor\b/g, "")
    .replace(/\bhuman\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

function tokenSet(s) {
  return new Set(
    String(s || "")
      .toLowerCase()
      .replace(/\bprecursor\b/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((w) => w.length >= 2 && !["protein", "human", "chain", "isoform", "the", "of", "and", "like", "containing"].includes(w))
  );
}

// Parse UniProt "Protein names" string: "Recommended name (Alt 1) (Alt 2) [Includes: ...] [Cleaved into: ...]"
function parseUniProtProteinNames(raw) {
  const names = [];
  const main = String(raw || "").split(/\[(?:Includes|Cleaved into):/i)[0].trim();
  // First segment before first '(' is recommended name
  let cur = "";
  let depth = 0;
  for (let i = 0; i < main.length; i++) {
    const ch = main[i];
    if (ch === "(") {
      if (depth === 0 && cur.trim()) {
        names.push(cur.trim());
        cur = "";
      } else if (depth > 0) {
        cur += ch;
      }
      depth++;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
      if (depth === 0 && cur.trim()) {
        if (!/^EC\s+\d|^CD_antigen=|^Short=|^Allergen=/i.test(cur.trim())) {
          names.push(cur.trim());
        } else if (/^Short=/i.test(cur.trim())) {
          names.push(cur.trim().replace(/^Short=/i, "").trim());
        }
        cur = "";
      } else if (depth > 0) {
        cur += ch;
      }
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) names.push(cur.trim());
  return names.filter((n) => n.length >= 3);
}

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
    print(json.dumps([dict(zip(hdr, r)) for r in rows[1:]], ensure_ascii=False))
`;
  return JSON.parse(execFileSync("python3", ["-c", py, xlsxPath], { maxBuffer: 80 * 1024 * 1024 }).toString("utf8"));
}

const NON_HUMAN_RE = /\b(bacillolysin|ferrichrome|deoD-type|beta-lactamase|penicillin-binding|3-oxoacyl-\[acyl-carrier-protein\]|dihydrofolate reductase type|chloramphenicol|streptomycin|tetracycline|vancomycin|dna gyrase|topoisomerase iv|fructose-bisphosphate aldolase class 1|outer membrane protein|flagellin|neuraminidase|hemagglutinin|reverse transcriptase|hiv-1|hepatitis c virus|ns3|ns5b|murA|murB|murC|murD|murE|murF|lpxC|fabI|fabH|fabZ|ftsz|virion|capsid|envelope glycoprotein gp120|integrase|main protease|3clpro|plpro|phenazine biosynthesis|capsule biosynthesis|ygbM)\b/i;

const MANUAL_HUMAN_MAP = {
  "5-hydroxytryptamine 1A receptor": { symbol: "HTR1A", uniprot: "P08908" },
  "5-hydroxytryptamine 1B receptor": { symbol: "HTR1B", uniprot: "P28222" },
  "5-hydroxytryptamine 1D receptor": { symbol: "HTR1D", uniprot: "P28221" },
  "5-hydroxytryptamine 2B receptor": { symbol: "HTR2B", uniprot: "P41595" },
  "5-hydroxytryptamine 6 receptor": { symbol: "HTR6", uniprot: "P50406" },
  "Alcohol dehydrogenase 1A": { symbol: "ADH1A", uniprot: "P07327" },
  "Alcohol dehydrogenase 1B": { symbol: "ADH1B", uniprot: "P00325" },
  "Death domain-associated protein 6": { symbol: "DAXX", uniprot: "Q9UER7" },
  "Krueppel-like factor 7": { symbol: "KLF7", uniprot: "O75840" },
  "Hsp90 co-chaperone Cdc37": { symbol: "CDC37", uniprot: "Q16543" },
  "Gamma-aminobutyric acid receptor subunit gamma-3": { symbol: "GABRG3", uniprot: "Q99928" },
  "Gamma-aminobutyric acid receptor subunit epsilon": { symbol: "GABRE", uniprot: "P78334" },
  "Nucleophosmin": { symbol: "NPM1", uniprot: "P06748" },
  "Poly [ADP-ribose] polymerase 4": { symbol: "PARP4", uniprot: "Q9UKK3" },
  "G1/S-specific cyclin-D3": { symbol: "CCND3", uniprot: "P30281" },
  "G1/S-specific cyclin-D2": { symbol: "CCND2", uniprot: "P30279" },
  "Ras-specific guanine nucleotide-releasing factor 1": { symbol: "RASGRF1", uniprot: "Q13972" },
  "Cell division protein kinase 12": { symbol: "CDK12", uniprot: "Q9NYV4" },
  "Dual specificity mitogen-activated protein kinase kinase 4": { symbol: "MAP2K4", uniprot: "P45985" },
  "Sulfonylurea receptor 1": { symbol: "ABCC8", uniprot: "Q09428" },
  "Progonadoliberin-1": { symbol: "GNRH1", uniprot: "P01148" },
  "Gap junction beta-1 protein": { symbol: "GJB1", uniprot: "P08034" },
  "Baculoviral IAP repeat-containing protein 3": { symbol: "BIRC3", uniprot: "Q13489" },
  "C-C chemokine receptor type 7": { symbol: "CCR7", uniprot: "P32248" },
  "Mucin-1": { symbol: "MUC1", uniprot: "P15941" },
  "Bifunctional protein NCOAT": { symbol: "OGA", uniprot: "O60502" },
  "Platelet glycoprotein 4": { symbol: "CD36", uniprot: "P16671" },
  "Basic leucine zipper transcriptional factor ATF-like 3": { symbol: "BATF3", uniprot: "Q9NR55" },
  "Neuronal acetylcholine receptor subunit alpha-10": { symbol: "CHRNA10", uniprot: "Q9GZZ6" },
  "M-phase inducer phosphatase 3": { symbol: "CDC25C", uniprot: "P30307" },
  "11-beta-hydroxysteroid dehydrogenase 2": { symbol: "HSD11B2", uniprot: "P80365" },
  "Acidic fibroblast growth factor": { symbol: "FGF1", uniprot: "P05230" },
  "Basic fibroblast growth factor": { symbol: "FGF2", uniprot: "P09038" },
  "Group IIF secretory phospholipase A2": { symbol: "PLA2G2F", uniprot: "Q9BZM2" },
  "Cytochrome P450 51": { symbol: "CYP51A1", uniprot: "Q16850" },
  "T-cell protein-tyrosine phosphatase": { symbol: "PTPN2", uniprot: "P17706" },
  "Sphingosine 1-phosphate receptor Edg-3": { symbol: "S1PR3", uniprot: "Q99500" },
  "PI3-kinase p110-gamma subunit": { symbol: "PIK3CG", uniprot: "P48736" },
  "Antithrombin-III precursor": { symbol: "SERPINC1", uniprot: "P01008" },
  "Glycogen debranching enzyme": { symbol: "AGL", uniprot: "P35573" },
  "B-cell receptor CD22": { symbol: "CD22", uniprot: "P20273" }
};

async function main() {
  // 1. Load UniProt Human Reviewed Swiss-Prot TSV (20,429 entries)
  const upLines = (await fs.readFile(path.join(refDir, "uniprot_human_reviewed.tsv"), "utf8")).split("\n").slice(1);
  const upByNormName = new Map();
  const upBySymbol = new Map();
  const upEntries = [];

  for (const line of upLines) {
    if (!line.trim()) continue;
    const [acc, primaryGene, synGenes, proteinNames] = line.split("\t");
    const sym = String(primaryGene || "").trim().split(/\s+/)[0];
    if (!sym || !acc) continue;
    const names = parseUniProtProteinNames(proteinNames);
    const rec = { symbol: sym, uniprot: acc.trim(), names, recName: names[0] || sym };
    if (!upBySymbol.has(sym)) upBySymbol.set(sym, rec);
    for (const syn of String(synGenes || "").split(/\s+/)) {
      if (syn && !upBySymbol.has(syn)) upBySymbol.set(syn, rec);
    }
    for (const n of names) {
      const nk = normKey(n);
      if (nk && !upByNormName.has(nk)) upByNormName.set(nk, rec);
    }
    upEntries.push({ ...rec, tokensList: names.map((n) => tokenSet(n)) });
  }
  console.log(`Loaded UniProt Human Swiss-Prot: ${upEntries.length} proteins, ${upByNormName.size} normalized protein names.`);

  // 2. Load official HGNC Complete Set TSV
  const hgncLines = (await fs.readFile(path.join(refDir, "hgnc_complete_set.tsv"), "utf8")).split("\n");
  const hdr = hgncLines[0].split("\t");
  const col = (name) => hdr.indexOf(name);
  const iSym = col("symbol"), iName = col("name"), iAliasName = col("alias_name"), iPrevName = col("prev_name"), iUni = col("uniprot_ids"), iEntrez = col("entrez_id"), iStatus = col("status");
  const hgncByNormName = new Map();
  const hgncBySymbol = new Map();

  for (let i = 1; i < hgncLines.length; i++) {
    const parts = hgncLines[i].split("\t");
    if (parts[iStatus] !== "Approved") continue;
    const sym = (parts[iSym] || "").trim();
    if (!sym) continue;
    const uni = (parts[iUni] || "").replace(/"/g, "").split("|")[0].trim() || upBySymbol.get(sym)?.uniprot || "";
    const entrez = (parts[iEntrez] || "").trim();
    const rec = { symbol: sym, uniprot: uni, entrez, name: (parts[iName] || "").replace(/"/g, "").trim() };
    hgncBySymbol.set(sym, rec);
    const allNames = [
      rec.name,
      ...(parts[iAliasName] || "").replace(/"/g, "").split("|"),
      ...(parts[iPrevName] || "").replace(/"/g, "").split("|")
    ];
    for (const n of allNames) {
      const nk = normKey(n);
      if (nk && !hgncByNormName.has(nk)) hgncByNormName.set(nk, rec);
    }
  }
  console.log(`Loaded HGNC Approved: ${hgncBySymbol.size} genes, ${hgncByNormName.size} normalized names.`);

  // 3. Load SymMap SMTT
  const smttRows = readXlsxJson(path.join(bulkDir, "symmap_v2_smtt.xlsx"));
  const smttByTid = new Map();
  const smttByNorm = new Map();
  for (const r of smttRows) {
    const sym = String(r.Gene_symbol || "").trim();
    if (!sym) continue;
    const info = { symbol: sym, uniprot: String(r.UniProt_id || "").trim() || upBySymbol.get(sym)?.uniprot || "" };
    for (const part of String(r.TCMSP_id || "").split("|")) {
      if (part.trim()) smttByTid.set(part.trim(), info);
    }
    for (const val of [r.Protein_name, r.Gene_name]) {
      const nk = normKey(val);
      if (nk && !smttByNorm.has(nk)) smttByNorm.set(nk, info);
    }
  }

  // 4. Scan ALL 502 TCMSP files for ALL 1,748 unique target names
  const files = (await fs.readdir(tcmspDir)).filter((f) => /^\d+_.*\.json$/.test(f)).sort();
  const rawTargets = new Map();
  for (const f of files) {
    const j = JSON.parse(await fs.readFile(path.join(tcmspDir, f), "utf8"));
    for (const t of j.targets || []) {
      const name = String(t.target_name || "").trim();
      if (!name) continue;
      if (!rawTargets.has(name)) rawTargets.set(name, new Set());
      if (t.target_ID) rawTargets.get(name).add(String(t.target_ID).trim());
    }
  }

  // Also preserve any verified symbol mappings from earlier UniProt cache
  const prevCache = JSON.parse(await fs.readFile(outPath, "utf8").catch(() => "{}"));

  const finalMap = {};
  const stats = { manual: 0, smtt: 0, uniprotExact: 0, hgncExact: 0, uniprotToken: 0, prevCache: 0, nonHumanOrUnmatched: 0 };
  const unmatchedSamples = [];

  for (const [name, tids] of rawTargets.entries()) {
    if (MANUAL_HUMAN_MAP[name]) {
      finalMap[name] = { ...MANUAL_HUMAN_MAP[name], source: "curated_uniprot" };
      stats.manual++;
      continue;
    }
    if (NON_HUMAN_RE.test(name)) {
      finalMap[name] = { symbol: null, uniprot: null, excluded: "non_human" };
      stats.nonHumanOrUnmatched++;
      continue;
    }

    // Pass 1: SMTT
    let hit = smttByNorm.get(normKey(name));
    if (!hit) {
      for (const tid of tids) {
        const padded = /^\d+$/.test(tid) ? `TAR${tid.padStart(5, "0")}` : "";
        hit = smttByTid.get(tid) || (padded && smttByTid.get(padded));
        if (hit) break;
      }
    }
    if (hit) {
      // Canonicalize symbol via HGNC/UniProt if available
      const uni = hit.uniprot || upBySymbol.get(hit.symbol)?.uniprot || hgncBySymbol.get(hit.symbol)?.uniprot || "";
      finalMap[name] = { symbol: hit.symbol, uniprot: uni, source: "smtt" };
      stats.smtt++;
      continue;
    }

    // Pass 2: UniProt exact normalized recommended/alternative/short name
    const nk = normKey(name);
    const upHit = upByNormName.get(nk);
    if (upHit) {
      finalMap[name] = { symbol: upHit.symbol, uniprot: upHit.uniprot, source: "uniprot_exact" };
      stats.uniprotExact++;
      continue;
    }

    // Pass 3: HGNC exact normalized name / alias_name / prev_name
    const hgHit = hgncByNormName.get(nk);
    if (hgHit) {
      finalMap[name] = { symbol: hgHit.symbol, uniprot: hgHit.uniprot, source: "hgnc_exact" };
      stats.hgncExact++;
      continue;
    }

    // Pass 4: Previous verified UniProt API cache
    if (prevCache[name]?.symbol && prevCache[name].source !== "v120_null") {
      const sym = prevCache[name].symbol;
      const uni = prevCache[name].uniprot || upBySymbol.get(sym)?.uniprot || hgncBySymbol.get(sym)?.uniprot || "";
      finalMap[name] = { symbol: sym, uniprot: uni, source: "prev_uniprot" };
      stats.prevCache++;
      continue;
    }

    // Pass 5: High-precision token Jaccard match (>= 0.80 with >= 2 tokens) against UniProt Human Swiss-Prot
    const qt = tokenSet(name);
    let best = null;
    let bestScore = 0;
    if (qt.size >= 2) {
      for (const entry of upEntries) {
        for (const nt of entry.tokensList) {
          if (nt.size < 2) continue;
          let ov = 0;
          for (const w of qt) if (nt.has(w)) ov++;
          if (ov < 2) continue;
          const jacc = ov / (qt.size + nt.size - ov);
          if (jacc > bestScore) {
            bestScore = jacc;
            best = entry;
          }
        }
      }
    }
    if (best && bestScore >= 0.8) {
      finalMap[name] = { symbol: best.symbol, uniprot: best.uniprot, source: `uniprot_token_${bestScore.toFixed(2)}` };
      stats.uniprotToken++;
      continue;
    }

    finalMap[name] = { symbol: null, uniprot: null };
    stats.nonHumanOrUnmatched++;
    if (unmatchedSamples.length < 30) unmatchedSamples.push(name);
  }

  // Also export a clean symbol -> UniProt lookup map inside a sidecar file so build-real-catalog never has missing UniProt IDs
  const symToUniprot = {};
  for (const [sym, rec] of upBySymbol.entries()) {
    if (rec.uniprot) symToUniprot[sym] = rec.uniprot;
  }
  for (const [sym, rec] of hgncBySymbol.entries()) {
    if (rec.uniprot && !symToUniprot[sym]) symToUniprot[sym] = rec.uniprot;
  }

  await fs.writeFile(outPath, JSON.stringify(finalMap, null, 2));
  await fs.writeFile(path.join(bulkDir, "symbol_to_uniprot.json"), JSON.stringify(symToUniprot));

  const uniqueHumanSymbols = new Set(Object.values(finalMap).map((v) => v.symbol).filter(Boolean));
  console.log("=== LOCAL HUMAN TARGET RESOLUTION COMPLETE ===");
  console.log("Breakdown:", stats);
  console.log(`Total raw TCMSP target names: ${rawTargets.size}`);
  console.log(`Mapped to verified human HGNC targets: ${rawTargets.size - stats.nonHumanOrUnmatched} names -> ${uniqueHumanSymbols.size} UNIQUE HGNC human genes!`);
  console.log("Sample unmatched/non-human:", unmatchedSamples.slice(0, 20));
}

main().catch((e) => { console.error(e); process.exit(1); });
