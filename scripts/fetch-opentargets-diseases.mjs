import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalizeDiseaseName, isExcludedNonDisease } from "./disease-cn-map.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bulkDir = path.join(root, "scripts", ".cache", "bulk");
const tcmspDir = path.join(bulkDir, "tcmsp");
const outPath = path.join(bulkDir, "opentargets_diseases.json");
const OT_API = "https://api.platform.opentargets.org/api/v4/graphql";

// Verified exact MONDO/EFO overrides for high-frequency clinical diseases to guarantee zero ambiguity
const EXACT_EFO_OVERRIDES = {
  "Pneumonia": "MONDO_0005249",
  "Asthma": "MONDO_0004979",
  "Bronchitis": "MONDO_0004806",
  "Chronic obstructive pulmonary disease": "EFO_0000341",
  "Type 2 diabetes mellitus": "MONDO_0005148",
  "Type 1 diabetes mellitus": "MONDO_0005147",
  "Diabetes mellitus": "EFO_0000400",
  "Hypertension": "EFO_0000537",
  "Alzheimer's disease": "MONDO_0004975",
  "Parkinson's disease": "MONDO_0005180",
  "Rheumatoid arthritis": "EFO_0000685",
  "Breast cancer": "MONDO_0007254",
  "Lung cancer": "MONDO_0008903",
  "Non-small cell lung cancer": "EFO_0003060",
  "Depression": "MONDO_0002050",
  "Major depressive disorder": "MONDO_0002009",
  "Insomnia": "EFO_0004698",
  "Atherosclerosis": "EFO_0003914",
  "Coronary artery disease": "EFO_0001645",
  "Coronary heart disease": "EFO_0001645",
  "Myocardial infarction": "EFO_0000612",
  "Stroke": "EFO_0000712",
  "Heart failure": "EFO_0003144",
  "Ulcerative colitis": "EFO_0000729",
  "Crohn's Disease": "EFO_0000384",
  "Gastric ulcer": "MONDO_0005383",
  "Osteoarthritis": "MONDO_0005178",
  "Osteoporosis": "EFO_0003882",
  "Obesity": "EFO_0001073",
  "Schizophrenia": "MONDO_0005090",
  "Epilepsy": "EFO_0000474",
  "Migraine": "EFO_0003821",
  "Anxiety": "EFO_0006788",
  "Prostate cancer": "MONDO_0008315",
  "Colorectal cancer": "MONDO_0005575",
  "Gastric cancer": "MONDO_0001056",
  "Hepatocellular carcinoma": "EFO_0000182",
  "Systemic lupus erythematosus": "MONDO_0007915",
  "Psoriasis": "EFO_0000676",
  "Atopic dermatitis": "EFO_0000274",
  "Allergic rhinitis": "MONDO_0011786",
  "Pulmonary fibrosis": "EFO_0000768",
  "Idiopathic pulmonary fibrosis": "EFO_0000768",
  "Atrial fibrillation": "EFO_0000275"
};

function normTokens(s) {
  return new Set(
    String(s || "")
      .toLowerCase()
      .replace(/['’]s\b/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((w) => w.length >= 2 && !["disease", "disorder", "syndrome", "unspecified", "type", "of", "the", "and", "in", "with"].includes(w))
  );
}

function isGoodDiseaseMatch(queryName, hitName) {
  const q = String(queryName || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const h = String(hitName || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (!q || !h) return false;
  if (q === h) return true;
  if (q.length >= 6 && (h.includes(q) || q.includes(h))) {
    const ratio = Math.min(q.length, h.length) / Math.max(q.length, h.length);
    if (ratio >= 0.55) return true;
  }
  const qt = normTokens(queryName);
  const ht = normTokens(hitName);
  if (!qt.size || !ht.size) return false;
  let ov = 0;
  for (const w of qt) if (ht.has(w)) ov++;
  const jacc = ov / (qt.size + ht.size - ov);
  const recall = ov / qt.size;
  return jacc >= 0.5 || (recall >= 0.85 && ov >= 2);
}

async function gql(query, variables, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await fetch(OT_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables })
      });
      if (!resp.ok) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        return null;
      }
      const json = await resp.json();
      if (json.errors) return null;
      return json.data || null;
    } catch {
      if (attempt < retries) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  return null;
}

const SEARCH_Q = `
query SearchDisease($q: String!) {
  search(queryString: $q, entityNames: ["disease"], page: {index: 0, size: 5}) {
    hits {
      id
      name
      object {
        ... on Disease {
          synonyms { terms }
        }
      }
    }
  }
}`;

const DISEASE_Q = `
query DiseaseTargets($efoId: String!) {
  disease(efoId: $efoId) {
    id
    name
    description
    associatedTargets(page: {index: 0, size: 250}) {
      count
      rows {
        score
        target {
          approvedSymbol
          approvedName
        }
      }
    }
  }
}`;

function cleanDiseaseSearchForms(name) {
  const forms = new Set([name]);
  const noParen = name.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  if (noParen) forms.add(noParen);
  const noUnspec = noParen.replace(/,\s*unspecified$/i, "").replace(/,\s*nos$/i, "").trim();
  if (noUnspec) forms.add(noUnspec);
  // Flip inverted MeSH forms like "Abortion, Spontaneous" -> "Spontaneous Abortion"
  if (noUnspec.includes(",")) {
    const parts = noUnspec.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length === 2) forms.add(`${parts[1]} ${parts[0]}`);
  }
  // Singularize trailing plural s/es
  if (/s$/i.test(noUnspec) && !/(itis|osis|asis|esis|us|is)$/i.test(noUnspec)) {
    forms.add(noUnspec.replace(/ies$/i, "y").replace(/s$/i, ""));
  }
  return [...forms];
}

function hitMatchesAnyForm(forms, hit) {
  const candNames = [hit.name];
  for (const synGroup of hit.object?.synonyms || []) {
    for (const t of synGroup.terms || []) candNames.push(t);
  }
  for (const f of forms) {
    for (const c of candNames) {
      if (isGoodDiseaseMatch(f, c)) return true;
    }
  }
  return false;
}

async function fetchOneDisease(diseaseName) {
  let efoId = EXACT_EFO_OVERRIDES[diseaseName] || null;
  if (!efoId) {
    const forms = cleanDiseaseSearchForms(diseaseName);
    for (const q of forms.slice(0, 2)) {
      const sData = await gql(SEARCH_Q, { q });
      const hits = sData?.search?.hits || [];
      const hit = hits.find((h) => hitMatchesAnyForm(forms, h));
      if (hit) {
        efoId = hit.id;
        break;
      }
    }
    if (!efoId) return { matched: false, efoId: null, pass2Checked: true };
  }

  const dData = await gql(DISEASE_Q, { efoId });
  const dis = dData?.disease;
  if (!dis || !dis.associatedTargets) return { matched: false, efoId, pass2Checked: true };

  const rows = (dis.associatedTargets.rows || [])
    .filter((r) => r.target?.approvedSymbol && Number(r.score) >= 0.10)
    .map((r) => ({
      symbol: r.target.approvedSymbol,
      name: r.target.approvedName || r.target.approvedSymbol,
      score: Math.round(Number(r.score) * 1000) / 1000
    }));

  return {
    matched: true,
    pass2Checked: true,
    efoId: dis.id,
    otName: dis.name,
    description: dis.description ? String(dis.description).slice(0, 260) : "",
    totalOtTargets: dis.associatedTargets.count || rows.length,
    targets: rows
  };
}

async function main() {
  const cache = JSON.parse(await fs.readFile(outPath, "utf8").catch(() => "{}"));
  const files = (await fs.readdir(tcmspDir)).filter((f) => /^\d+_.*\.json$/.test(f)).sort();

  const diseaseNames = new Set();
  for (const f of files) {
    const j = JSON.parse(await fs.readFile(path.join(tcmspDir, f), "utf8"));
    for (const d of j.diseases || []) {
      const raw = String(d.disease_name || "").trim();
      if (!raw || isExcludedNonDisease(raw)) continue;
      const canon = canonicalizeDiseaseName(raw);
      if (canon && !isExcludedNonDisease(canon)) diseaseNames.add(canon);
    }
  }
  // Ensure override diseases are also included
  for (const name of Object.keys(EXACT_EFO_OVERRIDES)) diseaseNames.add(name);

  const list = [...diseaseNames].sort();
  const todo = list.filter((name) => !cache[name] || (!cache[name].matched && !cache[name].pass2Checked));
  console.log(`Canonical TCMSP diseases: ${list.length} | Already cached: ${list.length - todo.length} | To fetch from Open Targets: ${todo.length}`);

  let idx = 0;
  let done = 0;
  let hitCount = 0;
  const CONCURRENCY = 6;

  async function worker() {
    while (idx < todo.length) {
      const myIdx = idx++;
      const name = todo[myIdx];
      const res = await fetchOneDisease(name);
      cache[name] = res;
      if (res.matched && (res.targets?.length || 0) > 0) hitCount++;
      done++;
      if (done % 25 === 0 || done === todo.length) {
        console.log(`Open Targets progress: ${done}/${todo.length} (matched ${hitCount})`);
        await fs.writeFile(outPath, JSON.stringify(cache));
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  await fs.writeFile(outPath, JSON.stringify(cache));

  const totalMatched = Object.values(cache).filter((v) => v?.matched && v.targets?.length > 0).length;
  console.log(`DONE! Open Targets cache saved: ${totalMatched}/${Object.keys(cache).length} diseases matched with high-confidence human targets.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
