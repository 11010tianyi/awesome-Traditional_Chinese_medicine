const dataFiles = {
  herbs: "./data/herbs.json",
  formulas: "./data/formulas.json",
  customFormulas: "./data/custom-formulas.json",
  compounds: "./data/compounds.json",
  targets: "./data/targets.json",
  pathways: "./data/pathways.json",
  diseases: "./data/diseases.json",
  diseaseGenes: "./data/disease-genes.json",
  sources: "./data/sources.json",
  syncStatus: "./data/sync-status.json"
};

let db = {
  herbs: [],
  formulas: [],
  customFormulas: [],
  compounds: [],
  targets: [],
  pathways: [],
  diseases: [],
  diseaseGenes: { genes: {}, byDisease: {} },
  sources: [],
  syncStatus: { generatedAt: null, sources: [] }
};

const state = {
  formulaId: "f1",
  isCustomInput: false,
  activeHerbs: [],
  missingTerms: [],
  entityType: "all",
  query: "",
  minOb: 30,
  minDl: 0.18,
  keepMarkers: true,
  onlyBbb: false,
  onlyLipinski: false,
  minConfidence: 75,
  networkDensity: "compact",
  showDirectFallback: true,
  selectedNodeKey: null,
  visualTab: "diseases",
  diseaseSortMode: "specificity",
  diseaseMinHits: 2,
  pathwayCategory: "signaling",
  pathwaySignificance: "p005",
  pathwayMinHits: 2,
  pathwayLimit: 10,
  customPathwayIds: [],
  pathwayPickerOpen: false,
  pathwayPickerQuery: "",
  enrichmentPlot: "go-bar",
  enrichmentBackend: null,
  enrichmentJob: null,
  customEnrichGenes: null,
  catalogType: "herb",
  catalogQuery: "",
  catalogLimit: 60,
  network: { nodes: [], edges: [] },
  fullNetwork: { nodes: [], edges: [] },
  // v1.1.0 + v1.2.1 Disease Analysis & Live Open Targets Hydration state
  otHydratedDiseases: new Set(),
  diseaseSelectedIds: [],
  diseaseMissingTerms: [],
  diseaseGeneSource: "all",
  diseaseOtMinScore: 0.25,
  diseasePathwayCat: "signaling",
  diseasePickerOpen: false,
  diseasePickerQuery: "",
  diseaseNetwork: { nodes: [], edges: [] },
  diseaseFullNetwork: { nodes: [], edges: [] },
  // v1.1.0 + v1.2.0 Formula x Disease Correspondence state
  fdSelectedIds: [],
  fdMissingTerms: [],
  fdGeneSource: "all",
  fdOtMinScore: 0.25,
  fdCustomLocked: false,
  fdAutoReason: "",
  fdLayout: "4col",
  fdDirectFallback: true,
  fdPathwayCat: "signaling",
  fdPickerOpen: false,
  fdPickerQuery: "",
  fdResult: null,
  fdNetwork: { nodes: [], edges: [] },
  fdFullNetwork: { nodes: [], edges: [] }
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));
const byId = (items) => Object.fromEntries(items.map((item) => [item.id, item]));

let herbByName = {};
let compoundsById = {};
let targetsById = {};
let targetsBySymbol = new Map();
let keggPathwaysBySymbol = new Map();
let allKnownHumanGenesCount = 1313;
let pathwaysById = {};
let diseasesById = {};
let cachedSearchIndex = [];
let bgModelCache = new Map();

const logFact = [0];
function lfact(n) {
  for (let i = logFact.length; i <= n; i += 1) {
    logFact[i] = logFact[i - 1] + Math.log(i);
  }
  return logFact[n];
}

function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  return lfact(n) - lfact(k) - lfact(n - k);
}

function hypergeomPval(k, K, n, N) {
  if (k <= 0 || K <= 0 || n <= 0 || N <= 0) return 1;
  const maxK = Math.min(K, n);
  const denom = logChoose(N, n);
  let sum = 0;
  for (let x = k; x <= maxK; x += 1) {
    sum += Math.exp(logChoose(K, x) + logChoose(N - K, n - x) - denom);
  }
  return Math.min(1, Math.max(0, sum));
}

async function loadData() {
  const entries = await Promise.all(
    Object.entries(dataFiles).map(async ([key, url]) => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error(`${url} ${response.status}`);
      return [key, await response.json()];
    })
  );
  db = { ...db, ...Object.fromEntries(entries) };
  db.customFormulas = mergeFormulas(db.customFormulas, readLocalCustomFormulas());
  db.formulas = mergeFormulas(db.formulas, db.customFormulas);
  rebuildIndexes();
}

const CUSTOM_FORMULA_KEY = "tcm-custom-formulas";

function readLocalCustomFormulas() {
  try {
    const raw = localStorage.getItem(CUSTOM_FORMULA_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function writeLocalCustomFormulas(formulas) {
  localStorage.setItem(CUSTOM_FORMULA_KEY, JSON.stringify(formulas));
}

function slugify(value) {
  return String(value || "formula")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "formula";
}

function mergeFormulas(baseFormulas, customFormulas) {
  const merged = [...baseFormulas];
  customFormulas.forEach((formula) => {
    const index = merged.findIndex((item) => item.id === formula.id);
    if (index >= 0) merged[index] = formula;
    else merged.push(formula);
  });
  return merged;
}

function rebuildIndexes() {
  herbByName = Object.fromEntries(db.herbs.map((herb) => [herb.name, herb]));
  compoundsById = byId(db.compounds);
  targetsById = byId(db.targets);
  targetsBySymbol = new Map(db.targets.map((t) => [t.symbol, t]));
  keggPathwaysBySymbol = new Map();
  const geneSymSet = new Set();
  for (const t of db.targets) {
    geneSymSet.add(t.symbol);
    if ((t.pathways || []).length) keggPathwaysBySymbol.set(t.symbol, t.pathways);
  }
  for (const [sym, meta] of Object.entries(db.diseaseGenes?.genes || {})) {
    geneSymSet.add(sym);
    if (!keggPathwaysBySymbol.has(sym) && (meta?.p || []).length) {
      keggPathwaysBySymbol.set(sym, meta.p);
    }
  }
  allKnownHumanGenesCount = Math.max(1, geneSymSet.size);
  pathwaysById = byId(db.pathways);
  diseasesById = byId(db.diseases);
  bgModelCache = new Map();
  cachedSearchIndex = buildSearchIndex();
}

function evaluateLipinski(compound) {
  if (!compound) return { pass: false, violations: 4, checked: 0 };
  let violations = 0;
  let checked = 0;
  if (Number.isFinite(Number(compound.mw))) { checked++; if (Number(compound.mw) > 500) violations++; }
  if (Number.isFinite(Number(compound.alogp))) { checked++; if (Number(compound.alogp) > 5) violations++; }
  if (Number.isFinite(Number(compound.hdon))) { checked++; if (Number(compound.hdon) > 5) violations++; }
  if (Number.isFinite(Number(compound.hacc))) { checked++; if (Number(compound.hacc) > 10) violations++; }
  return { pass: checked > 0 ? violations <= 1 : true, violations, checked };
}

function getBackgroundModel() {
  const key = `${state.minOb}|${state.minDl}|${state.keepMarkers}|${state.onlyBbb}|${state.onlyLipinski}|${state.minConfidence}`;
  if (bgModelCache.has(key)) return bgModelCache.get(key);

  const compAllowed = new Set();
  const compTargetsFiltered = new Map(); // cid -> [[tid, sc], ...]
  for (const c of db.compounds) {
    if (!compoundPassesFilter(c)) continue;
    compAllowed.add(c.id);
    const hits = [];
    for (const [tid, sc] of Object.entries(c.targets || {})) {
      if (sc >= state.minConfidence && targetsById[tid]) hits.push([tid, sc]);
    }
    if (hits.length) compTargetsFiltered.set(c.id, hits);
  }

  const activeBgHerbs = db.herbs.filter((h) => (h.compounds || []).some((cid) => compAllowed.has(cid)));
  const H = Math.max(1, activeBgHerbs.length);

  const compHerbCnt = new Map();
  const targetHerbCnt = new Map();
  const validAnnotatedTargets = new Set();
  const keggAnnotatedTargets = new Set();
  const herbTargetSet = new Map();

  for (const h of activeBgHerbs) {
    const tSet = new Set();
    for (const cid of h.compounds || []) {
      if (!compAllowed.has(cid)) continue;
      compHerbCnt.set(cid, (compHerbCnt.get(cid) || 0) + 1);
      const hits = compTargetsFiltered.get(cid);
      if (!hits) continue;
      for (let i = 0; i < hits.length; i += 1) {
        const tid = hits[i][0];
        tSet.add(tid);
        if ((targetsById[tid].diseases || []).length > 0) validAnnotatedTargets.add(tid);
        if ((targetsById[tid].pathways || []).length > 0) keggAnnotatedTargets.add(tid);
      }
    }
    herbTargetSet.set(h.id, tSet);
    for (const tid of tSet) targetHerbCnt.set(tid, (targetHerbCnt.get(tid) || 0) + 1);
  }

  const disBgCount = new Map();
  for (const tid of validAnnotatedTargets) {
    for (const did of targetsById[tid].diseases || []) {
      disBgCount.set(did, (disBgCount.get(did) || 0) + 1);
    }
  }

  const pathBgCount = new Map();
  for (const tid of keggAnnotatedTargets) {
    for (const pid of targetsById[tid].pathways || []) {
      pathBgCount.set(pid, (pathBgCount.get(pid) || 0) + 1);
    }
  }

  // Precompute per-compound base factor cIdf / sqrt(cDegree) once for O(1) lookup
  const compBaseFactor = new Map();
  for (const [cid, hits] of compTargetsFiltered.entries()) {
    const cIdf = Math.log((H + 1) / ((compHerbCnt.get(cid) || 1) + 1));
    compBaseFactor.set(cid, cIdf / Math.sqrt(hits.length));
  }

  // Per-herb disease specificity weight + O(nonzero) variance accumulation (10x faster on 6,700+ compounds!)
  const herbDisWeight = new Map();
  const disSum = new Map();
  const disSumSq = new Map();
  for (const h of activeBgHerbs) {
    const tWeight = new Map();
    for (const cid of h.compounds || []) {
      const base = compBaseFactor.get(cid);
      if (!base) continue;
      const hits = compTargetsFiltered.get(cid);
      for (let i = 0; i < hits.length; i += 1) {
        const [tid, sc] = hits[i];
        const w = (sc / 100) * base;
        if (w > (tWeight.get(tid) || 0)) tWeight.set(tid, w);
      }
    }
    const dw = new Map();
    for (const [tid, w] of tWeight.entries()) {
      const tIdf = Math.log((H + 1) / ((targetHerbCnt.get(tid) || 1) + 1));
      const dList = targetsById[tid]?.diseases;
      if (!dList || !dList.length) continue;
      const contrib = w * tIdf;
      for (let j = 0; j < dList.length; j += 1) {
        const did = dList[j];
        dw.set(did, (dw.get(did) || 0) + contrib);
      }
    }
    for (const [did, val] of dw.entries()) {
      disSum.set(did, (disSum.get(did) || 0) + val);
      disSumSq.set(did, (disSumSq.get(did) || 0) + val * val);
    }
    herbDisWeight.set(h.id, dw);
  }

  const disBgStats = new Map();
  for (const d of db.diseases) {
    const sum = disSum.get(d.id) || 0;
    const sumSq = disSumSq.get(d.id) || 0;
    const mean = sum / H;
    const variance = Math.max(0, sumSq / H - mean * mean);
    disBgStats.set(d.id, {
      mean,
      std: Math.sqrt(variance) || 1e-6,
      bgCount: disBgCount.get(d.id) || 0
    });
  }

  const model = {
    bgHerbCount: activeBgHerbs.length,
    N: validAnnotatedTargets.size,
    validAnnotatedTargets,
    keggN: keggAnnotatedTargets.size,
    keggAnnotatedTargets,
    pathBgCount,
    herbTargetSet,
    herbDisWeight,
    disBgStats
  };
  if (bgModelCache.size > 12) bgModelCache.clear();
  bgModelCache.set(key, model);
  return model;
}

function compoundPassesFilter(compound) {
  if (!compound) return false;
  if (state.onlyBbb) {
    const bbb = Number(compound.bbb);
    if (!Number.isFinite(bbb) || bbb < -0.3) return false;
  }
  if (state.onlyLipinski) {
    if (!evaluateLipinski(compound).pass) return false;
  }
  if (state.keepMarkers && compound.marker) return true;
  const ob = Number(compound.ob);
  const dl = Number(compound.dl);
  if (!Number.isFinite(ob) || !Number.isFinite(dl)) return false;
  return ob >= state.minOb && dl >= state.minDl;
}

async function init() {
  hydrateIcons();
  await loadData();
  $("#obRange").value = state.minOb;
  $("#dlRange").value = state.minDl;
  $("#keepMarkersCheck").checked = state.keepMarkers;
  $("#confidenceRange").value = state.minConfidence;
  $("#confidenceValue").textContent = state.minConfidence;
  $("#networkDensitySelect").value = state.networkDensity;
  const directChk = $("#directFallbackCheck");
  if (directChk) directChk.checked = state.showDirectFallback;
  const fdLayoutSel = $("#fdLayoutSelect");
  if (fdLayoutSel) fdLayoutSel.value = state.fdLayout;
  const fdDirectChk = $("#fdDirectFallbackCheck");
  if (fdDirectChk) fdDirectChk.checked = state.fdDirectFallback;
  renderFormulaSelect();
  renderEntityFilters();
  renderCatalogFilters();
  bindEvents();
  initDiseaseModuleDefaults();
  loadFormula("f1");
  renderAll();
  detectEnrichmentBackend().then(() => {
    if (state.visualTab === "enrichment") renderEnrichment();
  });
}

function hydrateIcons() {
  const paths = {
    search: '<circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path>',
    "clipboard-list": '<rect x="8" y="2" width="8" height="4" rx="1"></rect><path d="M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3"></path><path d="M8 11h8"></path><path d="M8 16h6"></path>',
    "share-2": '<circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><path d="m8.6 13.5 6.8 4"></path><path d="m15.4 6.5-6.8 4"></path>',
    "bar-chart-3": '<path d="M4 20V10"></path><path d="M12 20V4"></path><path d="M20 20v-6"></path>',
    download: '<path d="M12 3v12"></path><path d="m7 10 5 5 5-5"></path><path d="M5 21h14"></path>',
    "rotate-ccw": '<path d="M3 12a9 9 0 1 0 3-6.7"></path><path d="M3 3v6h6"></path>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"></path>',
    table: '<rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="M3 10h18"></path><path d="M9 4v16"></path>',
    braces: '<path d="M8 3H7a3 3 0 0 0-3 3v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a3 3 0 0 0 3 3h1"></path><path d="M16 3h1a3 3 0 0 1 3 3v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a3 3 0 0 1-3 3h-1"></path>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><circle cx="8" cy="10" r="2"></circle><path d="m21 16-5-5L5 19"></path>',
    "file-text": '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6"></path><path d="M8 13h8"></path><path d="M8 17h6"></path>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline>'
  };
  document.querySelectorAll("[data-icon]").forEach((element) => {
    const name = element.dataset.icon;
    element.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths[name] || paths.search}</svg>`;
  });
}

function bindEvents() {
  $("#globalSearch").addEventListener("input", (event) => {
    state.query = event.target.value.trim();
    renderSearchResults();
  });

  $("#catalogSearch").addEventListener("input", (event) => {
    state.catalogQuery = event.target.value.trim();
    state.catalogLimit = 60;
    renderCatalog();
  });

  $("#catalogMoreBtn").addEventListener("click", () => {
    state.catalogLimit += 60;
    renderCatalog();
  });

  $("#formulaSelect").addEventListener("change", (event) => {
    state.formulaId = event.target.value;
    loadFormula(state.formulaId);
    renderAll();
  });

  $("#loadFormulaBtn").addEventListener("click", () => {
    loadFormula($("#formulaSelect").value);
    renderAll();
    toast("已载入经典方剂。");
  });

  $("#saveFormulaBtn").addEventListener("click", saveCustomFormula);

  $("#openCatalogBtn").addEventListener("click", () => {
    state.catalogType = state.entityType === "all" ? "herb" : state.entityType;
    state.catalogLimit = 60;
    $("#catalog").classList.remove("is-hidden");
    renderCatalogFilters();
    renderCatalog();
    $("#catalog").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  $("#prescriptionInput").addEventListener("input", () => {
    state.isCustomInput = true;
  });

  $("#analyzeBtn").addEventListener("click", () => {
    analyzePrescription();
    renderAll();
    toast("处方分析与疾病富集已更新。");
  });

  $("#obRange").addEventListener("change", (event) => {
    state.minOb = Math.max(0, Math.min(100, Number(event.target.value) || 0));
    event.target.value = state.minOb;
    renderAll();
  });

  $("#dlRange").addEventListener("change", (event) => {
    state.minDl = Math.max(0, Math.min(1, Number(event.target.value) || 0));
    event.target.value = state.minDl;
    renderAll();
  });

  $("#keepMarkersCheck").addEventListener("change", (event) => {
    state.keepMarkers = event.target.checked;
    renderAll();
  });

  $("#onlyBbbCheck")?.addEventListener("change", (event) => {
    state.onlyBbb = event.target.checked;
    renderAll();
  });

  $("#onlyLipinskiCheck")?.addEventListener("change", (event) => {
    state.onlyLipinski = event.target.checked;
    renderAll();
  });

  $("#confidenceRange").addEventListener("input", (event) => {
    state.minConfidence = Number(event.target.value);
    $("#confidenceValue").textContent = state.minConfidence;
    renderAll();
  });

  $("#networkDensitySelect").addEventListener("change", (event) => {
    state.networkDensity = event.target.value;
    buildNetwork();
    renderNetwork();
  });

  const directChk = $("#directFallbackCheck");
  if (directChk) {
    directChk.addEventListener("change", (event) => {
      state.showDirectFallback = event.target.checked;
      buildNetwork();
      renderNetwork();
    });
  }

  $("#visualTabs").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    state.visualTab = button.dataset.tab;
    $$("#visualTabs button").forEach((item) => item.classList.toggle("active", item === button));
    renderVisualPanel();
  });

  $("#visualPanel").addEventListener("click", (event) => {
    const compBtn = event.target.closest("[data-compound-action]");
    if (compBtn && compBtn.dataset.compoundAction === "export-csv") {
      exportCompoundsAdmeCsv();
      return;
    }
    const button = event.target.closest("[data-enrich-action]");
    if (button && !button.disabled) {
      const action = button.dataset.enrichAction;
      if (action === "run") runEnrichmentAnalysis();
      else if (action === "reset-genes") {
        state.customEnrichGenes = null;
        renderEnrichment();
      } else if (action === "plot") {
        state.enrichmentPlot = button.dataset.plot;
        renderEnrichment();
      } else if (action.startsWith("download-")) downloadEnrichment(action.slice("download-".length));
      return;
    }
    const disBtn = event.target.closest("[data-disease-action]");
    if (disBtn) {
      const action = disBtn.dataset.diseaseAction;
      if (action === "sort") {
        state.diseaseSortMode = disBtn.dataset.mode;
        buildNetwork();
        renderNetwork();
        renderDiseaseVisual();
      } else if (action === "min-hits") {
        state.diseaseMinHits = Number(disBtn.dataset.hits) || 1;
        buildNetwork();
        renderNetwork();
        renderDiseaseVisual();
      } else if (action === "export-csv") {
        exportDiseasesCsv();
      }
      return;
    }
    const pBtn = event.target.closest("[data-pathway-action]");
    if (pBtn) {
      const action = pBtn.dataset.pathwayAction;
      if (action === "category") {
        state.pathwayCategory = pBtn.dataset.cat;
        buildNetwork();
        renderNetwork();
        renderMetrics();
        renderPathwayVisual();
      } else if (action === "sig") {
        state.pathwaySignificance = pBtn.dataset.sig;
        buildNetwork();
        renderNetwork();
        renderMetrics();
        renderPathwayVisual();
      } else if (action === "min-hits") {
        state.pathwayMinHits = Number(pBtn.dataset.hits) || 2;
        buildNetwork();
        renderNetwork();
        renderMetrics();
        renderPathwayVisual();
      } else if (action === "toggle-picker") {
        state.pathwayPickerOpen = !state.pathwayPickerOpen;
        renderPathwayVisual();
      } else if (action === "reset-custom") {
        state.customPathwayIds = [];
        buildNetwork();
        renderNetwork();
        renderMetrics();
        renderPathwayVisual();
        toast("已恢复默认 Top 10 富集通路。");
      } else if (action === "export-csv") {
        exportPathwaysCsv();
      }
    }
  });

  $("#visualPanel").addEventListener("change", (event) => {
    const chk = event.target.closest("[data-pathway-pick]");
    if (!chk) return;
    const pid = chk.dataset.pathwayPick;
    if (chk.checked) {
      if (!state.customPathwayIds.includes(pid)) state.customPathwayIds.push(pid);
    } else {
      state.customPathwayIds = state.customPathwayIds.filter((id) => id !== pid);
    }
    buildNetwork();
    renderNetwork();
    renderMetrics();
    renderPathwayVisual();
  });

  $("#visualPanel").addEventListener("input", (event) => {
    const input = event.target.closest("#pathwayPickerSearch");
    if (!input) return;
    state.pathwayPickerQuery = input.value.trim();
    const grid = $("#pathwayPickerGrid");
    if (grid) grid.innerHTML = renderPathwayPickerOptions(selectedPathwaysEnriched().allMatched);
  });

  $("#exportCsv").addEventListener("click", exportEdgesCsv);
  $("#exportGraphml").addEventListener("click", exportGraphml);
  $("#exportJson").addEventListener("click", exportAnalysisJson);
  $("#exportSvg").addEventListener("click", exportSvg);
  $("#exportPng").addEventListener("click", exportPng);
  $("#exportMd").addEventListener("click", exportMarkdown);

  bindDiseaseAndCorrespondenceEvents();
}

function renderFormulaSelect() {
  $("#formulaSelect").innerHTML = db.formulas
    .map((formula) => `<option value="${formula.id}">${formula.name}${formula.custom ? " · 自定义" : ""}</option>`)
    .join("");
}

function renderEntityFilters() {
  const filters = entityFilters();
  $("#entityFilters").innerHTML = filters
    .map(([type, label]) => `<button class="${type === state.entityType ? "active" : ""}" data-type="${type}">${label}</button>`)
    .join("");
  $("#entityFilters").addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    state.entityType = button.dataset.type;
    $$("#entityFilters button").forEach((item) => item.classList.toggle("active", item === button));
    renderSearchResults();
  });
}

function entityFilters(includeAll = true) {
  return [
    ...(includeAll ? [["all", "全部"]] : []),
    ["formula", "方剂"],
    ["herb", "药材"],
    ["compound", "成分"],
    ["target", "靶点"],
    ["pathway", "通路"],
    ["disease", "疾病"]
  ];
}

function renderCatalogFilters() {
  $("#catalogFilters").innerHTML = entityFilters(false)
    .map(([type, label]) => `<button class="${type === state.catalogType ? "active" : ""}" data-type="${type}">${label}</button>`)
    .join("");
  $("#catalogFilters").onclick = (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    state.catalogType = button.dataset.type;
    state.catalogLimit = 60;
    $$("#catalogFilters button").forEach((item) => item.classList.toggle("active", item === button));
    renderCatalog();
  };
}

function loadFormula(formulaId) {
  const formula = db.formulas.find((item) => item.id === formulaId) || db.formulas[0];
  if (!formula) return;
  state.formulaId = formula.id;
  state.isCustomInput = false;
  state.customPathwayIds = [];
  state.fdCustomLocked = false;
  state.customEnrichGenes = null;
  $("#formulaSelect").value = formula.id;
  $("#prescriptionInput").value = formula.herbs.map((name) => `${name} 10g`).join("、");
  analyzePrescription();
  applyRecommendedDiseasesForFormula();
}

const COMPOUND_HERB_EXPANSIONS = {
  南北沙参: ["南沙参", "北沙参"],
  生熟地: ["生地黄", "熟地黄"],
  生熟地黄: ["生地黄", "熟地黄"],
  赤白芍: ["赤芍", "白芍"],
  苍白术: ["苍术", "白术"]
};

function findHerbByTerm(term) {
  if (herbByName[term]) return herbByName[term];
  const lower = term.toLowerCase();
  const byExactAlias = db.herbs.find(
    (herb) =>
      herb.pinyin.toLowerCase() === lower ||
      (herb.nameAliases || []).some((alias) => String(alias).toLowerCase() === lower)
  );
  if (byExactAlias) return byExactAlias;
  // Longest-name inclusion match so e.g. "炙甘草" matches "甘草" cleanly without matching 1-char substrings first
  const byIncludes = db.herbs
    .filter((herb) => herb.name.length >= 2 && term.includes(herb.name))
    .sort((a, b) => b.name.length - a.name.length);
  return byIncludes[0] || null;
}

function analyzePrescription() {
  const raw = $("#prescriptionInput").value;
  const terms = parsePrescriptionTerms(raw);

  const herbs = [];
  const missing = [];
  terms.forEach((term) => {
    const found = findHerbByTerm(term);
    if (found && !herbs.some((herb) => herb.id === found.id)) herbs.push(found);
    if (!found && !missing.includes(term)) missing.push(term);
  });

  state.activeHerbs = herbs;
  state.missingTerms = missing;
}

function parsePrescriptionTerms(raw) {
  return raw
    .split(/[、，,\n;；\s]+/)
    .map((term) => term.replace(/[0-9.]+(g|克|钱|两|mg|毫克)?/gi, "").trim())
    .filter(Boolean)
    .flatMap((term) => COMPOUND_HERB_EXPANSIONS[term] || [term]);
}

async function saveCustomFormula() {
  const name = $("#customFormulaName").value.trim();
  const herbs = [...new Set(parsePrescriptionTerms($("#prescriptionInput").value))];
  const tags = $("#customFormulaTags").value
    .split(/[、，,\n;；]+/)
    .map((tag) => tag.trim())
    .filter(Boolean);

  if (!name) {
    toast("请先填写处方名。");
    $("#customFormulaName").focus();
    return;
  }
  if (!herbs.length) {
    toast("请先在处方组成中填写药味。");
    $("#prescriptionInput").focus();
    return;
  }

  const formula = {
    name,
    source: $("#customFormulaSource").value.trim() || "手动添加",
    indication: $("#customFormulaIndication").value.trim() || "自定义处方",
    herbs,
    tags: tags.length ? tags : ["自定义"],
    custom: true
  };

  let saved = null;
  let savedOnPages = false;
  try {
    const response = await fetch("/api/formulas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(formula)
    });
    const payload = await response.json();
    if (!response.ok || !payload.formula) throw new Error(payload.error || "保存失败");
    saved = payload.formula;
  } catch (error) {
    const existing = db.customFormulas.find((item) => item.name === name);
    saved = {
      ...formula,
      id: existing?.id || `custom-${Date.now()}-${slugify(name)}`,
      updatedAt: new Date().toISOString()
    };
    writeLocalCustomFormulas(mergeFormulas(readLocalCustomFormulas(), [saved]));
    savedOnPages = true;
  }

  db.customFormulas = mergeFormulas(db.customFormulas, [saved]);
  db.formulas = mergeFormulas(db.formulas, [saved]);
  cachedSearchIndex = buildSearchIndex();
  renderFormulaSelect();
  state.formulaId = saved.id;
  loadFormula(saved.id);
  renderAll();
  $("#customFormulaName").value = "";
  $("#customFormulaSource").value = "";
  $("#customFormulaIndication").value = "";
  $("#customFormulaTags").value = "";
  toast(savedOnPages ? "自定义处方已保存在本机浏览器，并加入方剂列表。" : "自定义处方已保存，并加入方剂列表。");
}

function renderAll() {
  renderSyncStatus();
  renderMetrics();
  renderSearchResults();
  if (!$("#catalog").classList.contains("is-hidden")) renderCatalog();
  renderPrescription();
  renderDiseaseAnalysis();
  renderFormulaDiseaseAnalysis();
  buildNetwork();
  renderNetwork();
  renderVisualPanel();
}

function selectedCompounds() {
  const map = new Map();
  state.activeHerbs.forEach((herb) => {
    (herb.compounds || []).forEach((id) => {
      const comp = compoundsById[id];
      if (!compoundPassesFilter(comp)) return;
      if (!map.has(id)) {
        map.set(id, { ...comp, herbNames: [herb.name] });
      } else {
        const item = map.get(id);
        if (!item.herbNames.includes(herb.name)) item.herbNames.push(herb.name);
      }
    });
  });
  return [...map.values()].sort((a, b) => {
    const aT = Object.values(a.targets || {}).filter((s) => s >= state.minConfidence).length;
    const bT = Object.values(b.targets || {}).filter((s) => s >= state.minConfidence).length;
    return b.herbNames.length - a.herbNames.length || bT - aT || (Number(b.ob) || 0) - (Number(a.ob) || 0);
  });
}

function selectedTargets() {
  const targetMap = new Map();
  selectedCompounds().forEach((compound) => {
    Object.entries(compound.targets || {}).forEach(([targetId, score]) => {
      if (score < state.minConfidence) return;
      const target = targetsById[targetId];
      if (!target) return;
      let rec = targetMap.get(targetId);
      if (!rec) {
        rec = { ...target, score, compoundIds: [compound.id], herbNames: [...compound.herbNames] };
        targetMap.set(targetId, rec);
      } else {
        if (score > rec.score) rec.score = score;
        if (!rec.compoundIds.includes(compound.id)) rec.compoundIds.push(compound.id);
        compound.herbNames.forEach((hn) => {
          if (!rec.herbNames.includes(hn)) rec.herbNames.push(hn);
        });
      }
    });
  });
  return [...targetMap.values()].sort(
    (a, b) => b.herbNames.length - a.herbNames.length || b.compoundIds.length - a.compoundIds.length || b.score - a.score
  );
}

function formatPathwayLabel(pathway) {
  if (!pathway) return "";
  return pathway.bilingual && pathway.cn && pathway.cn !== pathway.name
    ? `${pathway.cn} (${pathway.name})`
    : pathway.name;
}

function pathwayMatchesCategory(pathway, filterCat) {
  if (filterCat === "all") return true;
  if (filterCat === "signaling") {
    return ["Environmental Information Processing", "Organismal Systems", "Cellular Processes"].includes(pathway.category);
  }
  return pathway.category === filterCat;
}

function selectedPathwaysEnriched() {
  const model = getBackgroundModel();
  const targets = selectedTargets();
  const annotatedTargets = targets.filter((t) => model.keggAnnotatedTargets.has(t.id));
  const n = annotatedTargets.length;
  const N = Math.max(1, model.keggN);

  const pMap = new Map();
  for (const t of annotatedTargets) {
    for (const pid of t.pathways || []) {
      if (!pMap.has(pid)) pMap.set(pid, { targets: [], herbs: new Set() });
      const rec = pMap.get(pid);
      rec.targets.push(t.symbol);
      t.herbNames.forEach((hn) => rec.herbs.add(hn));
    }
  }

  const allMatched = [...pMap.entries()]
    .map(([pid, rec]) => {
      const p = pathwaysById[pid];
      if (!p) return null;
      const k = rec.targets.length;
      const K = Math.max(k, model.pathBgCount.get(pid) || p.bgCount || k);
      const pValue = hypergeomPval(k, K, n, N);
      const expected = (n * K) / N;
      const fold = expected > 0 ? k / expected : 0;
      return {
        ...p,
        label: formatPathwayLabel(p),
        hits: k,
        hitCount: k,
        bgCount: K,
        fold,
        pValue,
        targets: rec.targets,
        herbs: [...rec.herbs]
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.pValue - b.pValue || b.fold - a.fold || b.hits - a.hits);

  let minQ = 1;
  for (let i = allMatched.length - 1; i >= 0; i -= 1) {
    const q = Math.min(minQ, (allMatched[i].pValue * allMatched.length) / (i + 1));
    minQ = q;
    allMatched[i].fdr = Math.min(1, q);
  }

  let filtered = allMatched.filter(
    (p) => pathwayMatchesCategory(p, state.pathwayCategory) && p.hits >= state.pathwayMinHits
  );
  if (state.pathwaySignificance === "p005") {
    const sig = filtered.filter((p) => p.pValue < 0.05);
    if (sig.length) filtered = sig;
  } else if (state.pathwaySignificance === "fdr005") {
    const sig = filtered.filter((p) => p.fdr < 0.05);
    if (sig.length) filtered = sig;
  }

  const matchedById = new Map(allMatched.map((p) => [p.id, p]));
  const customPicked = state.customPathwayIds.map((id) => matchedById.get(id)).filter(Boolean);
  const activeDisplay = customPicked.length ? customPicked : filtered.slice(0, state.pathwayLimit);

  return { allMatched, filtered, activeDisplay, universeN: N, queryN: n, isCustom: customPicked.length > 0 };
}

function selectedPathways() {
  return selectedPathwaysEnriched().activeDisplay;
}

function formatDiseaseLabel(disease) {
  if (!disease) return "";
  return disease.bilingual && disease.cn && disease.cn !== disease.name
    ? `${disease.cn} (${disease.name})`
    : disease.name;
}

function selectedDiseases(minHitsOverride = null) {
  const model = getBackgroundModel();
  const targets = selectedTargets();
  const annotatedTargets = targets.filter((t) => model.validAnnotatedTargets.has(t.id));
  const n = annotatedTargets.length;
  const N = Math.max(1, model.N);
  const fHerbs = state.activeHerbs.filter((h) => model.herbDisWeight.has(h.id));
  const m = fHerbs.length;
  const minHits = minHitsOverride ?? state.diseaseMinHits;

  const disMap = new Map();
  for (const t of annotatedTargets) {
    for (const did of t.diseases || []) {
      if (!disMap.has(did)) disMap.set(did, { targets: [], herbs: new Set() });
      const rec = disMap.get(did);
      rec.targets.push(t.symbol);
      t.herbNames.forEach((hn) => rec.herbs.add(hn));
    }
  }

  let rows = [...disMap.entries()].map(([did, rec]) => {
    const d = diseasesById[did];
    const stats = model.disBgStats.get(did) || { mean: 0, std: 1, bgCount: rec.targets.length };
    const k = rec.targets.length;
    const K = Math.max(k, stats.bgCount || d?.bgCount || k);
    const pValue = hypergeomPval(k, K, n, N);
    const expected = (n * K) / N;
    const fold = expected > 0 ? k / expected : 0;

    let zScore = 0;
    if (m > 0) {
      let sum = 0;
      for (const h of fHerbs) sum += model.herbDisWeight.get(h.id).get(did) || 0;
      zScore = (sum - m * stats.mean) / (Math.sqrt(m) * stats.std);
    }

    return {
      ...d,
      label: formatDiseaseLabel(d),
      hits: k,
      bgCount: K,
      fold,
      pValue,
      zScore,
      targets: rec.targets,
      herbs: [...rec.herbs]
    };
  });

  // Benjamini-Hochberg FDR across all matched diseases
  rows.sort((a, b) => a.pValue - b.pValue);
  let minQ = 1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const q = Math.min(minQ, (rows[i].pValue * rows.length) / (i + 1));
    minQ = q;
    rows[i].fdr = Math.min(1, q);
  }

  const filtered = rows.filter((r) => r.hits >= minHits);
  const finalRows = filtered.length ? filtered : rows;

  if (state.diseaseSortMode === "hypergeom") {
    finalRows.sort((a, b) => a.pValue - b.pValue || b.fold - a.fold || b.hits - a.hits);
  } else if (state.diseaseSortMode === "hits") {
    finalRows.sort((a, b) => b.hits - a.hits || b.zScore - a.zScore);
  } else {
    finalRows.sort((a, b) => b.zScore - a.zScore || a.pValue - b.pValue);
  }
  return finalRows;
}

function activeFormulaLabel() {
  if (state.isCustomInput) return `自定义处方（${state.activeHerbs.length} 味）`;
  const formula = db.formulas.find((item) => item.id === state.formulaId);
  return formula ? formula.name : `自定义处方（${state.activeHerbs.length} 味）`;
}

function renderMetrics() {
  const compounds = selectedCompounds();
  const targets = selectedTargets();
  const diseases = selectedDiseases();
  const pInfo = selectedPathwaysEnriched();
  const sigDiseases = diseases.filter((d) => d.zScore >= 1.5 || d.pValue < 0.05).length;

  $("#metricHerbs").textContent = state.activeHerbs.length;
  $("#metricCompounds").textContent = compounds.length;
  $("#metricTargets").textContent = targets.length;
  $("#metricPathways").textContent = `${sigDiseases || diseases.length} / ${pInfo.filtered.length}`;
  $("#activeSummary").textContent = `当前处方：${activeFormulaLabel()}`;
}

function buildSearchIndex() {
  const externalText = (item) =>
    Object.values(item.externalIds || {})
      .flat(2)
      .map((value) => (typeof value === "object" ? JSON.stringify(value) : String(value)))
      .join(" ");

  const formulas = db.formulas.map((item) => ({
    type: "formula",
    id: item.id,
    title: item.name,
    subtitle: `${item.source} · ${item.indication}`,
    tags: item.tags || [],
    externalIds: item.externalIds || {},
    text: [item.name, item.pinyin, item.source, item.indication, (item.tags || []).join(" "), (item.herbs || []).join(" "), externalText(item)].join(" ").toLowerCase()
  }));

  const herbs = db.herbs.map((item) => ({
    type: "herb",
    id: item.id,
    title: item.name,
    subtitle: [
      item.nature && item.nature !== "待补充" ? item.nature : null,
      (item.flavors || []).length ? item.flavors.join("/") : null,
      (item.meridians || []).length ? `归 ${item.meridians.join("、")} 经` : null,
      item.latin || null
    ].filter(Boolean).join(" · ") || item.pinyin,
    tags: [...(item.effects || []), ...(item.compounds?.length ? [`${item.compounds.length} 活性成分`] : [])],
    externalIds: item.externalIds || {},
    text: [item.name, item.pinyin, item.latin, item.category, (item.nameAliases || []).join(" "), item.nature, (item.flavors || []).join(" "), (item.meridians || []).join(" "), (item.effects || []).join(" "), item.caution, externalText(item)].filter(Boolean).join(" ").toLowerCase()
  }));

  const compounds = db.compounds.map((item) => ({
    type: "compound",
    id: item.id,
    title: item.cn && item.cn !== item.name ? `${item.cn} (${item.name})` : item.name,
    subtitle: `OB ${item.ob ?? "NA"}% · DL ${item.dl ?? "NA"} · 关联靶点 ${Object.keys(item.targets || {}).length} 个`,
    tags: Object.keys(item.targets || {}).slice(0, 5).map((id) => targetsById[id]?.symbol).filter(Boolean),
    externalIds: item.externalIds || {},
    text: [item.name, item.cn, externalText(item)].join(" ").toLowerCase()
  }));

  const targets = db.targets.map((item) => ({
    type: "target",
    id: item.id,
    title: item.symbol,
    subtitle: `${item.name} · 关联疾病 ${(item.diseases || []).length} 种`,
    tags: (item.diseases || []).slice(0, 4).map((id) => diseasesById[id]?.cn || diseasesById[id]?.name).filter(Boolean),
    externalIds: item.externalIds || {},
    text: [item.symbol, item.name, externalText(item)].join(" ").toLowerCase()
  }));

  const pathways = db.pathways.map((item) => ({
    type: "pathway",
    id: item.id,
    title: formatPathwayLabel(item),
    subtitle: `${item.kegg} · ${item.categoryCn || item.category} · 覆盖靶点 ${item.bgCount}/${item.keggTotal}`,
    tags: [item.kegg, item.categoryCn || item.category].filter(Boolean),
    text: [item.cn, item.name, item.kegg, item.category, item.categoryCn, item.subcategory].filter(Boolean).join(" ").toLowerCase()
  }));

  const diseases = db.diseases.map((item) => ({
    type: "disease",
    id: item.id,
    title: formatDiseaseLabel(item),
    subtitle: `背景关联靶点 ${item.bgCount || 0} 个 · TCMSP/TTD 疾病条目`,
    tags: [item.bilingual ? "高频双语" : "英文原名", `靶点 ${item.bgCount || 0}`],
    externalIds: item.externalIds || {},
    text: [item.cn, item.name, externalText(item)].join(" ").toLowerCase()
  }));

  return [...formulas, ...herbs, ...compounds, ...targets, ...pathways, ...diseases];
}

function renderSyncStatus() {
  const syncStatus = db.syncStatus || {};
  const sourceNames = ["TCMSP", "SymMap", "KEGG", "HERB", "ETCM"];
  const rows = syncStatus.summary || [];
  const generatedAt = syncStatus.generatedAt ? new Date(syncStatus.generatedAt).toLocaleString("zh-CN", { hour12: false }) : "尚未同步";
  $("#syncStatus").innerHTML = sourceNames.map((source) => {
    const sourceRows = rows.filter((row) => row.source === source);
    const detail = sourceRows.map((row) => `${entityName(row.entity)} ${row.matched}/${row.total}`).join(" · ") || "暂无同步记录";
    const primary = sourceRows[0];
    return `
      <article class="sync-card">
        <strong>${source}${primary ? ` · ${entityName(primary.entity)} ${primary.matched}/${primary.total}` : ""}</strong>
        <p>${detail}</p>
        <p>快照：${generatedAt}</p>
      </article>
    `;
  }).join("");
}

function entityName(entity) {
  return { formulas: "方剂", herbs: "药材", compounds: "成分", targets: "靶点", pathways: "通路", diseases: "疾病" }[entity] || entity;
}

function renderSearchResults() {
  const query = state.query.toLowerCase();
  const index = cachedSearchIndex
    .filter((item) => state.entityType === "all" || item.type === state.entityType)
    .filter((item) => !query || item.text.includes(query));
  const limit = query ? 12 : 9;
  const results = index.slice(0, limit);

  $("#searchResults").innerHTML = results.map(renderResultCard).join("") || `<div class="result-card"><h4>未找到匹配项</h4><p>可换用药材中文名、拼音、别名、靶点基因符号或疾病名称。</p></div>`;
  $("#openCatalogBtn").textContent = index.length > results.length ? `浏览全量目录（共 ${index.length} 条）` : "进入分类浏览";
}

function renderCatalog() {
  const query = state.catalogQuery.toLowerCase();
  const rows = cachedSearchIndex
    .filter((item) => item.type === state.catalogType)
    .filter((item) => !query || item.text.includes(query));
  const shown = Math.min(state.catalogLimit, rows.length);
  $("#catalogSummary").textContent = `${entityTypeName(state.catalogType)}：共 ${rows.length} 条，当前显示前 ${shown} 条。`;
  $("#catalogResults").innerHTML = rows.slice(0, shown).map(renderResultCard).join("") || `<div class="result-card"><h4>未找到匹配项</h4><p>请换一个关键词或切换分类。</p></div>`;
  const moreRow = $("#catalogMoreRow");
  if (rows.length > shown) {
    moreRow.classList.remove("is-hidden");
    $("#catalogMoreBtn").textContent = `加载更多（剩余 ${rows.length - shown} 条）`;
  } else {
    moreRow.classList.add("is-hidden");
  }
}

function entityTypeName(type) {
  return { formula: "方剂", herb: "药材", compound: "成分", target: "靶点", pathway: "通路", disease: "疾病" }[type] || type;
}

function renderResultCard(item) {
  const label = entityTypeName(item.type);
  return `
    <article class="result-card">
      <header>
        <h4>${escapeHtml(item.title)}</h4>
        <span class="badge ${item.type}">${label}</span>
      </header>
      <p>${escapeHtml(item.subtitle)}</p>
      ${renderExternalIds(item.externalIds)}
      <div class="meta-line">${item.tags.slice(0, 5).map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div>
    </article>
  `;
}

function renderExternalIds(externalIds = {}) {
  const rows = Object.entries(externalIds)
    .filter(([, value]) => value !== undefined && value !== null && String(value).length)
    .slice(0, 4);
  if (!rows.length) return "";
  return `
    <div class="source-line">
      ${rows.map(([source, value]) => `<span><strong>${escapeHtml(source)}</strong> ${escapeHtml(formatExternalIdValue(value))}</span>`).join("")}
    </div>
  `;
}

function formatExternalIdValue(value) {
  if (Array.isArray(value)) return value.slice(0, 2).join("、");
  return String(value);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function renderPrescription() {
  $("#matchedHerbs").innerHTML = [
    ...state.activeHerbs.map((herb) => `<span class="chip">${escapeHtml(herb.name)}</span>`),
    ...state.missingTerms.map((term) => `<span class="chip missing">未匹配：${escapeHtml(term)}</span>`)
  ].join("");

  renderBarChart("#natureChart", countValues(state.activeHerbs.map((herb) => herb.nature).filter((v) => v && v !== "待补充")));
  renderBarChart("#flavorChart", countValues(state.activeHerbs.flatMap((herb) => herb.flavors || [])));
  renderBarChart("#meridianChart", countValues(state.activeHerbs.flatMap((herb) => herb.meridians || [])).slice(0, 6));
  renderCorePairs();
}

function countValues(values) {
  const counts = new Map();
  values.forEach((value) => counts.set(value, (counts.get(value) || 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function renderBarChart(selector, rows) {
  const max = Math.max(1, ...rows.map(([, value]) => value));
  $(selector).innerHTML = rows.map(([label, value]) => `
    <div class="bar-row">
      <span>${escapeHtml(label)}</span>
      <div class="bar-track"><div class="bar-fill" style="width: ${(value / max) * 100}%"></div></div>
      <strong>${value}</strong>
    </div>
  `).join("") || `<p class="hint-row">暂无数据</p>`;
}

function renderCorePairs() {
  const herbs = state.activeHerbs;
  const activeCompIds = new Set(selectedCompounds().map((c) => c.id));
  const pairs = [];
  for (let i = 0; i < herbs.length; i += 1) {
    for (let j = i + 1; j < herbs.length; j += 1) {
      const a = herbs[i];
      const b = herbs[j];
      const aComps = (a.compounds || []).filter((id) => activeCompIds.has(id));
      const bComps = (b.compounds || []).filter((id) => activeCompIds.has(id));
      const sharedCompounds = aComps.filter((id) => bComps.includes(id));
      const aTargets = new Set(aComps.flatMap((id) => Object.entries(compoundsById[id]?.targets || {}).filter(([, s]) => s >= state.minConfidence).map(([tid]) => tid)));
      const bTargets = new Set(bComps.flatMap((id) => Object.entries(compoundsById[id]?.targets || {}).filter(([, s]) => s >= state.minConfidence).map(([tid]) => tid)));
      const sharedTargets = [...aTargets].filter((id) => bTargets.has(id));
      const score = sharedCompounds.length * 3 + sharedTargets.length;
      if (score > 0) pairs.push({ a, b, sharedCompounds, sharedTargets, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  $("#corePairs").innerHTML = pairs.slice(0, 6).map((pair) => {
    const sampleTargets = pair.sharedTargets.slice(0, 6).map((id) => targetsById[id]?.symbol).filter(Boolean).join("、");
    const extraT = pair.sharedTargets.length > 6 ? ` 等 ${pair.sharedTargets.length} 个` : "";
    const sampleComps = pair.sharedCompounds.slice(0, 3).map((id) => compoundsById[id]?.cn || compoundsById[id]?.name).filter(Boolean).join("、");
    return `
      <div class="pair-card">
        <strong>${escapeHtml(pair.a.name)} + ${escapeHtml(pair.b.name)}</strong>
        <p>共享活性成分 ${pair.sharedCompounds.length} 个${sampleComps ? `（${escapeHtml(sampleComps)}）` : ""}；共作用靶点 ${pair.sharedTargets.length} 个${sampleTargets ? `（${escapeHtml(sampleTargets)}${extraT}）` : ""}。</p>
      </div>
    `;
  }).join("") || `<div class="pair-card"><strong>暂无核心药对</strong><p>增加药味或调低 OB/DL/靶点置信度阈值后可生成更多关联。</p></div>`;
}

function buildNetwork() {
  state.selectedNodeKey = null;

  // 1. Build FULL network for accurate CSV / GraphML / JSON export
  const fullNodes = [];
  const fullEdges = [];
  const fullNodeSet = new Set();
  const addFullNode = (node) => {
    if (fullNodeSet.has(node.key)) return;
    fullNodeSet.add(node.key);
    fullNodes.push(node);
  };

  const comps = selectedCompounds();
  const compByIdLocal = new Map(comps.map((c) => [c.id, c]));
  const targets = selectedTargets();
  const targetByIdLocal = new Map(targets.map((t) => [t.id, t]));
  const pInfo = selectedPathwaysEnriched();
  const pathways = pInfo.activeDisplay;
  const pathByIdLocal = new Map(pInfo.allMatched.map((p) => [p.id, p]));
  const diseases = selectedDiseases();
  const disByIdLocal = new Map(diseases.map((d) => [d.id, d]));

  state.activeHerbs.forEach((herb) => {
    addFullNode({ key: `herb:${herb.id}`, id: herb.id, type: "herb", label: herb.name, data: herb });
    (herb.compounds || []).forEach((cid) => {
      const c = compByIdLocal.get(cid);
      if (!c) return;
      addFullNode({ key: `compound:${cid}`, id: cid, type: "compound", label: c.cn || c.name, data: c });
      fullEdges.push({ source: `herb:${herb.id}`, target: `compound:${cid}`, label: "contains", score: "" });
    });
  });

  comps.forEach((c) => {
    Object.entries(c.targets || {}).forEach(([tid, sc]) => {
      if (sc < state.minConfidence) return;
      const t = targetByIdLocal.get(tid);
      if (!t) return;
      addFullNode({ key: `target:${tid}`, id: tid, type: "target", label: t.symbol, data: t });
      fullEdges.push({ source: `compound:${c.id}`, target: `target:${tid}`, label: "targets", score: sc });
    });
  });

  targets.forEach((t) => {
    (t.pathways || []).forEach((pid) => {
      const p = pathByIdLocal.get(pid);
      if (!p) return;
      addFullNode({ key: `pathway:${pid}`, id: pid, type: "pathway", label: p.label, data: p });
      fullEdges.push({ source: `target:${t.id}`, target: `pathway:${pid}`, label: "enriched", score: formatP(p.pValue) });
    });
    (t.diseases || []).forEach((did) => {
      const d = disByIdLocal.get(did);
      if (!d) return;
      addFullNode({ key: `disease:${did}`, id: did, type: "disease", label: d.label, data: d });
      fullEdges.push({ source: `target:${t.id}`, target: `disease:${did}`, label: "associated", score: Number(d.zScore.toFixed(2)) });
    });
  });

  // Shared-target Pathway -> Disease edges across active pathways & all enriched diseases in fullNetwork
  for (const p of pInfo.filtered) {
    const pSet = new Set(p.targets || []);
    for (const d of diseases) {
      const shared = (d.targets || []).filter((sym) => pSet.has(sym));
      if (!shared.length) continue;
      addFullNode({ key: `pathway:${p.id}`, id: p.id, type: "pathway", label: p.label, data: p });
      addFullNode({ key: `disease:${d.id}`, id: d.id, type: "disease", label: d.label, data: d });
      fullEdges.push({
        source: `pathway:${p.id}`,
        target: `disease:${d.id}`,
        label: "shared_targets",
        score: shared.length,
        sharedTargets: shared
      });
    }
  }

  state.fullNetwork = { nodes: fullNodes, edges: fullEdges };

  // 2. Build readable 5-STAGE CORE SUBNETWORK (Herb -> Compound -> Target -> Pathway -> Disease)
  const limits = state.networkDensity === "expanded"
    ? { compounds: 24, targets: 28, diseases: 18 }
    : { compounds: 14, targets: 18, diseases: 12 };

  const topDiseases = diseases.slice(0, limits.diseases);
  const topDisSet = new Set(topDiseases.map((d) => d.id));
  const topPathways = pathways;
  const topPathSet = new Set(topPathways.map((p) => p.id));

  // Compute real shared-target links between topPathways and topDiseases
  const pdLinks = [];
  const pathLinkedDiseases = new Map();
  const disLinkedPathways = new Map();
  for (const p of topPathways) {
    const pSet = new Set(p.targets || []);
    for (const d of topDiseases) {
      const shared = (d.targets || []).filter((sym) => pSet.has(sym));
      if (!shared.length) continue;
      pdLinks.push({ pathway: p, disease: d, shared });
      if (!pathLinkedDiseases.has(p.id)) pathLinkedDiseases.set(p.id, []);
      pathLinkedDiseases.get(p.id).push({ id: d.id, label: d.cn || d.name, fullLabel: d.label, shared });
      if (!disLinkedPathways.has(d.id)) disLinkedPathways.set(d.id, []);
      disLinkedPathways.get(d.id).push({ id: p.id, kegg: p.kegg, label: p.cn || p.name, fullLabel: p.label, shared });
    }
  }
  for (const arr of pathLinkedDiseases.values()) arr.sort((a, b) => b.shared.length - a.shared.length);
  for (const arr of disLinkedPathways.values()) arr.sort((a, b) => b.shared.length - a.shared.length);

  // Prefer targets connected to active KEGG pathways or Top enriched diseases, ranked by herb count
  const rankedTargets = [...targets].sort((a, b) => {
    const aLinked = ((a.diseases || []).some((id) => topDisSet.has(id)) ? 1 : 0) + ((a.pathways || []).some((id) => topPathSet.has(id)) ? 2 : 0);
    const bLinked = ((b.diseases || []).some((id) => topDisSet.has(id)) ? 1 : 0) + ((b.pathways || []).some((id) => topPathSet.has(id)) ? 2 : 0);
    return bLinked - aLinked || b.herbNames.length - a.herbNames.length || b.compoundIds.length - a.compoundIds.length;
  });
  const topTargets = rankedTargets.slice(0, limits.targets);
  const topTargetSet = new Set(topTargets.map((t) => t.id));

  const rankedComps = [...comps].sort((a, b) => {
    const aHit = Object.keys(a.targets || {}).filter((tid) => topTargetSet.has(tid) && a.targets[tid] >= state.minConfidence).length;
    const bHit = Object.keys(b.targets || {}).filter((tid) => topTargetSet.has(tid) && b.targets[tid] >= state.minConfidence).length;
    return bHit - aHit || b.herbNames.length - a.herbNames.length;
  });
  const topComps = rankedComps.slice(0, limits.compounds);
  const topCompSet = new Set(topComps.map((c) => c.id));

  const nodes = [];
  const edges = [];
  const nodeSet = new Set();
  const addNode = (node) => {
    if (nodeSet.has(node.key)) return;
    nodeSet.add(node.key);
    nodes.push(node);
  };

  state.activeHerbs.forEach((h) => {
    addNode({ key: `herb:${h.id}`, id: h.id, type: "herb", label: h.name, data: h });
    (h.compounds || []).forEach((cid) => {
      if (!topCompSet.has(cid)) return;
      const c = compByIdLocal.get(cid);
      if (!c) return;
      addNode({ key: `compound:${cid}`, id: cid, type: "compound", label: truncateText(c.cn || c.name, 20), data: c });
      edges.push({ source: `herb:${h.id}`, target: `compound:${cid}`, label: "contains", score: "" });
    });
  });

  topComps.forEach((c) => {
    Object.entries(c.targets || {}).forEach(([tid, sc]) => {
      if (sc < state.minConfidence || !topTargetSet.has(tid)) return;
      const t = targetByIdLocal.get(tid);
      if (!t) return;
      addNode({ key: `target:${tid}`, id: tid, type: "target", label: t.symbol, data: t });
      edges.push({ source: `compound:${c.id}`, target: `target:${tid}`, label: "targets", score: sc });
    });
  });

  // Column 4: Pathways (linked from topTargets)
  topPathways.forEach((p) => {
    const pData = { ...p, linkedDiseases: pathLinkedDiseases.get(p.id) || [] };
    addNode({ key: `pathway:${p.id}`, id: p.id, type: "pathway", label: truncateText(p.cn || p.name, 16), data: pData });
  });
  topTargets.forEach((t) => {
    (t.pathways || []).forEach((pid) => {
      if (!topPathSet.has(pid)) return;
      const p = pathByIdLocal.get(pid);
      edges.push({ source: `target:${t.id}`, target: `pathway:${pid}`, label: "enriched", score: p ? formatP(p.pValue) : "" });
    });
  });

  // Column 5: Diseases (connected via Pathway -> Disease shared targets, plus optional dashed fallback for unlinked diseases)
  const linkedDiseaseIds = new Set(pdLinks.map((item) => item.disease.id));
  topDiseases.forEach((d) => {
    const dData = { ...d, linkedPathways: disLinkedPathways.get(d.id) || [] };
    addNode({ key: `disease:${d.id}`, id: d.id, type: "disease", label: truncateText(d.cn || d.name, 16), data: dData });
  });

  pdLinks.forEach(({ pathway, disease, shared }) => {
    edges.push({
      source: `pathway:${pathway.id}`,
      target: `disease:${disease.id}`,
      label: "shared_targets",
      score: shared.length,
      sharedTargets: shared
    });
  });

  let directFallbackCount = 0;
  if (state.showDirectFallback) {
    topTargets.forEach((t) => {
      (t.diseases || []).forEach((did) => {
        if (!topDisSet.has(did) || linkedDiseaseIds.has(did)) return;
        const d = disByIdLocal.get(did);
        if (!d) return;
        edges.push({
          source: `target:${t.id}`,
          target: `disease:${did}`,
          label: "direct_disease",
          score: Number(d.zScore.toFixed(2)),
          direct: true
        });
        directFallbackCount += 1;
      });
    });
  }

  state.network = { nodes, edges };

  const scopeEl = $("#networkScopeNote");
  if (scopeEl) {
    const pMode = pInfo.isCustom ? `已自选 ${topPathways.length} 条通路` : `默认 Top ${topPathways.length}/${pInfo.filtered.length} 通路`;
    const fallbackNote = directFallbackCount > 0 ? ` · ${directFallbackCount} 条未连通疾病直连虚线` : "";
    scopeEl.textContent = `五级串联核心子网（${state.activeHerbs.length} 药材 → ${topComps.length}/${comps.length} 成分 → ${topTargets.length}/${targets.length} 靶点 → ${pMode} → ${linkedDiseaseIds.size}/${topDiseases.length} 串联疾病，共 ${pdLinks.length} 条通路↔疾病共享靶点边${fallbackNote}）；完整网络 ${fullNodes.length} 节点、${fullEdges.length} 条边，支持下方全量导出。`;
  }
}

function renderNetwork() {
  const svg = $("#networkSvg");
  const width = Math.max(820, svg.clientWidth || 920);
  const columns = ["herb", "compound", "target", "pathway", "disease"];
  const grouped = Object.fromEntries(columns.map((type) => [type, state.network.nodes.filter((node) => node.type === type)]));
  const maxCol = Math.max(1, ...columns.map((c) => grouped[c].length));
  const height = Math.max(520, maxCol * 28 + 64);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.style.height = `${height}px`;

  const xMap = {
    herb: 42,
    compound: Math.round(width * 0.22),
    target: Math.round(width * 0.46),
    pathway: Math.round(width * 0.68),
    disease: width - 38
  };
  const positions = new Map();
  const nodeLabelByKey = new Map(state.network.nodes.map((n) => [n.key, n.data.label || n.data.cn || n.data.name || n.label]));

  columns.forEach((type) => {
    const list = grouped[type];
    const step = (height - 48) / (list.length + 1);
    list.forEach((node, index) => {
      const x = xMap[type] || 60;
      const y = 24 + step * (index + 1);
      positions.set(node.key, { x, y });
    });
  });

  const edgeMarkup = state.network.edges.map((edge) => {
    const a = positions.get(edge.source);
    const b = positions.get(edge.target);
    if (!a || !b) return "";
    const mid = (a.x + b.x) / 2;
    let cls = "edge";
    let styleAttr = "";
    let tip = `${nodeLabelByKey.get(edge.source) || edge.source} → ${nodeLabelByKey.get(edge.target) || edge.target}`;
    if (edge.label === "shared_targets") {
      cls = "edge edge-pd";
      const sw = (1.35 + Math.min(3.5, ((Number(edge.score) || 1) - 1) * 0.95)).toFixed(2);
      styleAttr = ` style="stroke-width:${sw}"`;
      tip += `：共享 ${edge.score} 个靶点 (${(edge.sharedTargets || []).join(", ")})`;
    } else if (edge.direct) {
      cls = "edge edge-direct";
      tip += "（直连靶点，未经过当前展示通路）";
    } else if (edge.label === "targets" && edge.score) {
      tip += `（置信度 ${edge.score}${Number(edge.score) >= 95 ? " · 实验验证" : ""}）`;
    }
    return `<path class="${cls}" data-source="${escapeHtml(edge.source)}" data-target="${escapeHtml(edge.target)}" d="M${a.x},${a.y} C${mid},${a.y} ${mid},${b.y} ${b.x},${b.y}"${styleAttr}><title>${escapeHtml(tip)}</title></path>`;
  }).join("");

  const nodeMarkup = state.network.nodes.map((node) => {
    const pos = positions.get(node.key);
    const fill = nodeColor(node.type);
    const textX = node.type === "disease" ? -12 : 12;
    const anchor = node.type === "disease" ? "end" : "start";
    return `
      <g class="node" data-key="${escapeHtml(node.key)}" transform="translate(${pos.x},${pos.y})" tabindex="0">
        <circle r="7.5" fill="${fill}"></circle>
        <text x="${textX}" y="4" text-anchor="${anchor}">${escapeHtml(node.label)}</text>
      </g>
    `;
  }).join("");

  svg.innerHTML = `
    <g class="edges-layer">${edgeMarkup}</g>
    <g class="nodes-layer">${nodeMarkup}</g>
  `;

  svg.onclick = (event) => {
    if (!event.target.closest(".node")) {
      state.selectedNodeKey = null;
      applyNetworkHighlight(null);
    }
  };

  svg.querySelectorAll(".node").forEach((element) => {
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      const key = element.dataset.key;
      state.selectedNodeKey = key;
      applyNetworkHighlight(key);
      renderNodeDetails(key);
    });
    element.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        const key = element.dataset.key;
        state.selectedNodeKey = key;
        applyNetworkHighlight(key);
        renderNodeDetails(key);
      }
    });
  });
}

function applyNetworkHighlight(activeKey) {
  const svg = $("#networkSvg");
  if (!svg) return;
  if (!activeKey) {
    svg.querySelectorAll(".edge").forEach((el) => el.classList.remove("is-dim", "is-active"));
    svg.querySelectorAll(".node").forEach((el) => el.classList.remove("is-dim", "is-selected"));
    return;
  }
  const neighborKeys = new Set([activeKey]);
  svg.querySelectorAll(".edge").forEach((el) => {
    const src = el.dataset.source;
    const dst = el.dataset.target;
    const hit = src === activeKey || dst === activeKey;
    el.classList.toggle("is-active", hit);
    el.classList.toggle("is-dim", !hit);
    if (hit) {
      neighborKeys.add(src);
      neighborKeys.add(dst);
    }
  });
  svg.querySelectorAll(".node").forEach((el) => {
    const k = el.dataset.key;
    el.classList.toggle("is-selected", k === activeKey);
    el.classList.toggle("is-dim", !neighborKeys.has(k));
  });
}

function nodeColor(type) {
  return {
    herb: "#256d4f",
    compound: "#1c7c82",
    target: "#3b609d",
    pathway: "#7252a3",
    disease: "#a64235"
  }[type] || "#64706a";
}

function detailBlock(label, htmlValue, extraClass = "") {
  if (!htmlValue) return "";
  return `<div${extraClass ? ` class="${extraClass}"` : ""}><strong>${escapeHtml(label)}</strong><br>${htmlValue}</div>`;
}

function renderExternalIdLinks(externalIds = {}) {
  const entries = Object.entries(externalIds).filter(([, v]) => v !== undefined && v !== null && String(v).length);
  if (!entries.length) return "";
  return entries.map(([source, raw]) => {
    const list = Array.isArray(raw) ? raw : [raw];
    const shown = list.slice(0, 4).map((val) => {
      const s = String(val);
      if (source === "HERB" && s.startsWith("HERB")) {
        return `<a class="detail-link" href="http://herb.ac.cn/Detail/?v=${encodeURIComponent(s)}&label=Herb" target="_blank" rel="noreferrer">${escapeHtml(s)}</a>`;
      }
      if (source === "SymMap" && /^SM(HB|IT|TT|DE)/.test(s)) {
        return `<a class="detail-link" href="http://www.symmap.org/detail/${encodeURIComponent(s)}" target="_blank" rel="noreferrer">${escapeHtml(s)}</a>`;
      }
      if (source === "UniProt" && /^[A-Z0-9]{6,10}$/.test(s)) {
        return `<a class="detail-link" href="https://www.uniprot.org/uniprotkb/${encodeURIComponent(s)}/entry" target="_blank" rel="noreferrer">${escapeHtml(s)}</a>`;
      }
      if (source === "OpenTargets" && /^(MONDO|EFO|HP|OTAR|Orphanet)_[A-Za-z0-9]+$/i.test(s)) {
        return `<a class="detail-link" href="https://platform.opentargets.org/disease/${encodeURIComponent(s)}" target="_blank" rel="noreferrer">${escapeHtml(s)} ↗</a>`;
      }
      return escapeHtml(s);
    }).join("、");
    const more = list.length > 4 ? ` 等 ${list.length} 项` : "";
    return `${escapeHtml(source)}: ${shown}${more}`;
  }).join("<br>");
}

function renderNodeDetails(key) {
  const node = state.network.nodes.find((item) => item.key === key) || state.fullNetwork.nodes.find((item) => item.key === key);
  if (!node) return;
  const fullRelated = state.fullNetwork.edges.filter((edge) => edge.source === key || edge.target === key);
  const canvasRelated = state.network.edges.filter((edge) => edge.source === key || edge.target === key);
  const d = node.data || {};
  const blocks = [];
  let title = d.label || node.label;

  if (node.type === "herb") {
    title = d.name;
    const subNames = [d.pinyin, d.latin].filter(Boolean).join(" · ");
    if (subNames) blocks.push(detailBlock("拼音 / 拉丁名", escapeHtml(subNames)));
    const propLine = [
      d.nature ? `药性：${d.nature}` : "",
      (d.flavors || []).length ? `五味：${d.flavors.join("、")}` : "",
      (d.meridians || []).length ? `归经：${d.meridians.join("、")}` : ""
    ].filter(Boolean).join(" ｜ ");
    if (propLine) blocks.push(detailBlock("性味归经", escapeHtml(propLine)));
    if ((d.effects || []).length) blocks.push(detailBlock("功效 / 分类", escapeHtml(d.effects.join("、"))));
    if ((d.nameAliases || []).length) blocks.push(detailBlock("别名", escapeHtml(d.nameAliases.slice(0, 8).join("、"))));
    if (d.caution) blocks.push(detailBlock("用药警示", escapeHtml(d.caution), "detail-caution"));

    const activeComps = selectedCompounds().filter((c) => (c.herbNames || []).includes(d.name));
    const compText = activeComps.length
      ? `共 ${activeComps.length} 个（全库收录 ${(d.compounds || []).length} 个）：${escapeHtml(activeComps.slice(0, 10).map((c) => (c.cn && c.cn !== c.name ? c.cn : c.name)).join("、"))}${activeComps.length > 10 ? "…" : ""}`
      : `当前 OB/DL 筛选条件下无命中成分（全库收录 ${(d.compounds || []).length} 个）`;
    blocks.push(detailBlock("当前筛选活性成分", compText));
    if (d.externalIds) blocks.push(detailBlock("外部数据库 ID", renderExternalIdLinks(d.externalIds)));
  } else if (node.type === "compound") {
    title = d.cn && d.cn !== d.name ? `${d.cn} (${d.name})` : d.name;
    if (d.cn && d.cn !== d.name) blocks.push(detailBlock("英文标准名", escapeHtml(d.name)));
    const ro5 = evaluateLipinski(d);
    const admeLines = [
      [
        `OB: ${d.ob != null ? `${d.ob}%` : "NA"}`,
        `DL: ${d.dl != null ? d.dl : "NA"}`,
        d.mw != null ? `MW: ${d.mw} Da` : "",
        d.alogp != null ? `AlogP: ${d.alogp}` : ""
      ].filter(Boolean).join(" · "),
      [
        d.hdon != null || d.hacc != null ? `Hdon/Hacc: ${d.hdon ?? "—"}/${d.hacc ?? "—"}` : "",
        d.caco2 != null ? `Caco-2: ${d.caco2}${Number(d.caco2) >= -0.4 ? " (易吸收)" : ""}` : "",
        d.bbb != null ? `BBB: ${d.bbb}${Number(d.bbb) >= -0.3 ? " (可透血脑屏障)" : ""}` : "",
        d.hl != null ? `HL: ${d.hl} h` : "",
        d.fasa != null ? `FASA-: ${d.fasa}` : ""
      ].filter(Boolean).join(" · "),
      [
        ro5.checked ? `Lipinski 五原则：${ro5.pass ? `通过（${ro5.violations}/4 违例）` : `违例 ${ro5.violations}/4`}` : "",
        d.marker ? "药典代表指标成分" : ""
      ].filter(Boolean).join(" · ")
    ].filter(Boolean).join("<br>");
    blocks.push(detailBlock("完整 ADME / Lipinski 药代属性", admeLines));
    if ((d.herbNames || []).length) {
      blocks.push(detailBlock("当前处方来源药材", escapeHtml(d.herbNames.join("、"))));
    }
    const targetEntries = Object.entries(d.targets || {})
      .map(([tid, sc]) => ({ symbol: targetsById[tid]?.symbol || tid, score: Number(sc) }))
      .sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
    const matchedTargets = targetEntries.filter((item) => item.score >= state.minConfidence);
    const valCount = matchedTargets.filter((item) => item.score >= 95).length;
    const targetSummary = matchedTargets.length
      ? `达标 ${matchedTargets.length} 个（实验验证 ${valCount} 个，全库共 ${targetEntries.length} 个）：<br>${escapeHtml(matchedTargets.slice(0, 14).map((item) => `${item.symbol}(${item.score})`).join("、"))}${matchedTargets.length > 14 ? ` 等 ${matchedTargets.length} 个` : ""}`
      : `当前置信度 ≥ ${state.minConfidence} 下无达标靶点（全库记录 ${targetEntries.length} 个）`;
    blocks.push(detailBlock("命中靶点（基因与置信度）", targetSummary));
    if (d.externalIds) blocks.push(detailBlock("外部数据库 ID", renderExternalIdLinks(d.externalIds)));
  } else if (node.type === "target") {
    title = d.symbol;
    if (d.name) blocks.push(detailBlock("蛋白全称", escapeHtml(d.name)));
    if (d.score !== null && d.score !== undefined && !d.diseaseOnly) {
      blocks.push(detailBlock("当前最高置信度", `${escapeHtml(d.score)}${Number(d.score) >= 95 ? "（TCMSP/DrugBank 实验验证）" : "（TCMSP SVM/RF 预测）"}`));
    }
    if ((d.herbNames || []).length) {
      blocks.push(detailBlock(`关联处方药材（${d.herbNames.length} 味）`, escapeHtml(d.herbNames.join("、"))));
    }
    if ((d.compoundIds || []).length) {
      const compNames = d.compoundIds.map((cid) => compoundsById[cid]?.cn || compoundsById[cid]?.name || cid);
      blocks.push(detailBlock(`作用活性成分（${compNames.length} 个）`, `${escapeHtml(compNames.slice(0, 10).join("、"))}${compNames.length > 10 ? "…" : ""}`));
    }
    if ((d.matchedDiseaseNames || []).length) {
      blocks.push(detailBlock(`当前所选命中疾病（${d.matchedDiseaseNames.length} 种）`, escapeHtml(d.matchedDiseaseNames.join("、"))));
    }
    const pNames = (d.pathways || []).map((pid) => pathwaysById[pid]).filter(Boolean);
    if (pNames.length) {
      blocks.push(detailBlock(`所属 KEGG 通路（${pNames.length} 条）`, `${escapeHtml(pNames.slice(0, 8).map((p) => `${p.kegg} ${p.cn || p.name}`).join("、"))}${pNames.length > 8 ? "…" : ""}`));
    }
    const dNames = (d.diseases || []).map((did) => diseasesById[did]).filter(Boolean);
    if (dNames.length) {
      blocks.push(detailBlock(`全库关联临床疾病（${dNames.length} 种）`, `${escapeHtml(dNames.slice(0, 8).map((x) => x.cn || x.name).join("、"))}${dNames.length > 8 ? "…" : ""}`));
    }
    if (d.externalIds) blocks.push(detailBlock("外部数据库 ID", renderExternalIdLinks(d.externalIds)));
  } else if (node.type === "pathway") {
    title = d.label || formatPathwayLabel(d);
    if (d.kegg) {
      const link = `<a class="detail-link" href="${escapeHtml(d.url || `https://www.kegg.jp/pathway/${d.kegg}`)}" target="_blank" rel="noreferrer">${escapeHtml(d.kegg)}（查看 KEGG 官方通路图 ↗）</a>`;
      blocks.push(detailBlock("KEGG 编号", link));
    }
    blocks.push(detailBlock("KEGG 官方分类", escapeHtml(`${d.categoryCn || d.category || ""}${d.subcategory ? ` · ${d.subcategory}` : ""}`)));
    blocks.push(detailBlock(
      "超几何富集统计",
      `命中/背景靶点：${d.hits}/${d.bgCount}（KEGG 全人类 ${d.keggTotal || "—"} 基因）<br>富集倍数：${Number(d.fold || 0).toFixed(2)}x · 超几何 P：${formatP(d.pValue)} · BH-FDR：${formatP(d.fdr)}`
    ));
    if ((d.herbs || []).length) blocks.push(detailBlock(`主要贡献药味（${d.herbs.length} 味）`, escapeHtml(d.herbs.join("、"))));
    if ((d.targets || []).length) {
      const targetLabel = d.isIntersection
        ? `处方∩疾病共享命中靶点（${d.targets.length} 个）`
        : d.diseaseOnly
          ? `所选疾病命中靶点（${d.targets.length} 个）`
          : `当前处方命中靶点（${d.targets.length} 个）`;
      blocks.push(detailBlock(targetLabel, `${escapeHtml(d.targets.slice(0, 18).join("、"))}${d.targets.length > 18 ? "…" : ""}`));
    }
    if ((d.linkedDiseases || []).length) {
      const items = d.linkedDiseases.slice(0, 8).map((item) => `<li><strong>${escapeHtml(item.label)}</strong>（共享 ${item.shared.length} 靶点：${escapeHtml(item.shared.slice(0, 5).join(", "))}${item.shared.length > 5 ? "…" : ""}）</li>`).join("");
      blocks.push(detailBlock(`串联疾病（共 ${d.linkedDiseases.length} 种，按共享靶点数排序）`, `<ul class="detail-sublist">${items}</ul>`));
    }
  } else if (node.type === "disease") {
    title = d.label || formatDiseaseLabel(d);
    if (d.diseaseOnly) {
      const srcBreak = [
        d.tcmspBgCount ? `TCMSP/TTD ${d.tcmspBgCount} 个` : "",
        d.otBgCount ? `Open Targets 预建 ${d.otBgCount} 个（官网总收录 ${d.otTotal || d.otBgCount} 个）` : ""
      ].filter(Boolean).join(" + ");
      blocks.push(detailBlock(
        "收录关联靶点",
        `当前口径命中 <strong>${d.hits}</strong> 个人类 HGNC 标准化靶点${srcBreak ? `<br>${escapeHtml(srcBreak)}` : ""}`
      ));
    } else {
      blocks.push(detailBlock(
        "疾病富集统计",
        `特异度 Z：<strong>${Number(d.zScore || 0).toFixed(2)}</strong> · 命中/背景：${d.hits}/${d.bgCount}<br>富集倍数：${Number(d.fold || 0).toFixed(2)}x · 超几何 P：${formatP(d.pValue)} · BH-FDR：${formatP(d.fdr)}`
      ));
    }
    if ((d.herbs || []).length) blocks.push(detailBlock(`主要贡献药味（${d.herbs.length} 味）`, escapeHtml(d.herbs.join("、"))));
    if ((d.targets || []).length) {
      const dTargetLabel = d.diseaseOnly
        ? `该疾病关联靶点（${d.targets.length} 个）`
        : d.isFocusedFormulaDisease
          ? `处方∩疾病共享靶点（${d.targets.length} 个）`
          : `当前处方命中靶点（${d.targets.length} 个）`;
      blocks.push(detailBlock(dTargetLabel, `${escapeHtml(d.targets.slice(0, 18).join("、"))}${d.targets.length > 18 ? "…" : ""}`));
    }
    if ((d.linkedPathways || []).length) {
      const items = d.linkedPathways.slice(0, 8).map((item) => `<li><strong>${escapeHtml(item.kegg)} ${escapeHtml(item.label)}</strong>（共享 ${item.shared.length} 靶点：${escapeHtml(item.shared.slice(0, 5).join(", "))}${item.shared.length > 5 ? "…" : ""}）</li>`).join("");
      blocks.push(detailBlock(`串联 KEGG 通路（共 ${d.linkedPathways.length} 条，按共享靶点数排序）`, `<ul class="detail-sublist">${items}</ul>`));
    } else {
      blocks.push(detailBlock("串联 KEGG 通路", "未与当前展示的 KEGG 通路共享靶点（可通过虚线直连对应靶点，或在「KEGG 通路」栏切换大类/自选通路）"));
    }
    if (d.externalIds) blocks.push(detailBlock("外部数据库 ID", renderExternalIdLinks(d.externalIds)));
  }

  $("#nodeDetails").innerHTML = `
    <div class="panel-title">${escapeHtml(title)}</div>
    <p>${nodeTypeName(node.type)} · 当前画布相连 ${canvasRelated.length} 条边（完整网络 ${fullRelated.length} 条）</p>
    <div class="detail-list">${blocks.join("")}</div>
  `;
}

function nodeTypeName(type) {
  return { herb: "药材", compound: "成分", target: "靶点", pathway: "通路", disease: "疾病" }[type] || type;
}

function renderVisualPanel() {
  if (state.visualTab === "diseases") renderDiseaseVisual();
  else if (state.visualTab === "pathways") renderPathwayVisual();
  else if (state.visualTab === "enrichment") renderEnrichment();
  else if (state.visualTab === "compounds") renderCompoundVisual();
  else if (state.visualTab === "evidence") renderEvidenceVisual();
}

function renderPathwayPickerOptions(allMatched) {
  const q = state.pathwayPickerQuery.toLowerCase();
  const list = allMatched.filter((p) => !q || `${p.kegg} ${p.cn} ${p.name} ${p.categoryCn}`.toLowerCase().includes(q));
  const pickedSet = new Set(state.customPathwayIds);
  return list.slice(0, 120).map((p) => {
    const checked = pickedSet.has(p.id);
    return `
      <label class="pathway-option ${checked ? "checked" : ""}">
        <input type="checkbox" data-pathway-pick="${escapeHtml(p.id)}" ${checked ? "checked" : ""} />
        <span>
          <strong>${escapeHtml(p.kegg)}</strong> ${escapeHtml(p.cn || p.name)}
          <span class="cat-tag">${escapeHtml(p.categoryCn || p.category)}</span>
          <br><small>${p.hits}/${p.bgCount} 靶点 · p=${formatP(p.pValue)} · ${p.fold.toFixed(2)}x</small>
        </span>
      </label>
    `;
  }).join("") || `<p class="hint-row">没有匹配搜索词的通路。</p>`;
}

function renderPathwayVisual() {
  const info = selectedPathwaysEnriched();
  const shown = info.activeDisplay;
  const maxLogP = Math.max(1, ...shown.map((p) => log10p(p.pValue)));

  $("#visualPanel").innerHTML = `
    <div class="disease-toolbar">
      <div class="segmented" aria-label="KEGG 官方大类筛选">
        ${[
          ["signaling", "信号与生理（推荐）"],
          ["all", "全部大类"],
          ["Metabolism", "物质代谢"],
          ["Human Diseases", "人类疾病"]
        ].map(([cat, label]) => `<button type="button" data-pathway-action="category" data-cat="${cat}" class="${state.pathwayCategory === cat ? "active" : ""}">${label}</button>`).join("")}
      </div>
      <div class="control-row">
        <div class="segmented" aria-label="显著性阈值">
          ${[
            ["p005", "P < 0.05"],
            ["fdr005", "FDR < 0.05"],
            ["all", "全部命中"]
          ].map(([sig, label]) => `<button type="button" data-pathway-action="sig" data-sig="${sig}" class="${state.pathwaySignificance === sig ? "active" : ""}">${label}</button>`).join("")}
        </div>
        <div class="segmented" aria-label="最少命中靶点数">
          ${[2, 3, 5].map((h) => `<button type="button" data-pathway-action="min-hits" data-hits="${h}" class="${state.pathwayMinHits === h ? "active" : ""}">靶点 ≥ ${h}</button>`).join("")}
        </div>
      </div>
    </div>
    <div class="disease-toolbar">
      <div class="control-row">
        <button type="button" class="primary-button" data-pathway-action="toggle-picker">
          ${state.pathwayPickerOpen ? "收起自主挑选列表" : `自主挑选通路（当前：${info.isCustom ? `已自选 ${shown.length} 条` : `默认 Top ${shown.length}`}）`}
        </button>
        ${info.isCustom ? `<button type="button" class="ghost-button" data-pathway-action="reset-custom">恢复默认 Top 10</button>` : ""}
      </div>
      <button type="button" class="ghost-button" data-pathway-action="export-csv">导出 KEGG 通路富集 CSV</button>
    </div>
    <p class="hint-row">基于官方 KEGG 人类全库（${db.pathways.length} 条标准 hsa 通路、${info.universeN} 个 KEGG 注释靶点背景，当前处方命中 ${info.queryN} 个靶点、${info.allMatched.length} 条通路，筛选后 ${info.filtered.length} 条）。默认展示最显著 Top 10 并同步显示于网络图第 4 列；你也可以点击「自主挑选通路」自由勾选任意通路。</p>
    ${state.pathwayPickerOpen ? `
      <div class="pathway-picker">
        <div class="pathway-picker-head">
          <strong>从当前处方命中的 ${info.allMatched.length} 条 KEGG 通路中自主挑选（勾选后立即同步到图表与网络图）</strong>
          <input id="pathwayPickerSearch" class="pathway-picker-search" type="search" value="${escapeHtml(state.pathwayPickerQuery)}" placeholder="搜索 KEGG ID、中文或英文通路名" />
        </div>
        <div id="pathwayPickerGrid" class="pathway-picker-grid">${renderPathwayPickerOptions(info.allMatched)}</div>
      </div>
    ` : ""}
    <div class="visual-bars">
      ${shown.map((row) => {
        const val = log10p(row.pValue);
        const pct = Math.min(100, (val / maxLogP) * 100);
        return `
          <div class="disease-bar pathway-bar">
            <strong>${escapeHtml(row.kegg)} · ${escapeHtml(row.cn || row.name)}</strong>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
            <span>${row.hits}/${row.bgCount} 靶点 · ${row.fold.toFixed(2)}x · p=${formatP(row.pValue)}</span>
          </div>
        `;
      }).join("") || "<p class='hint-row'>当前筛选条件下未命中通路，可切换大类或放宽显著性阈值。</p>"}
    </div>
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>KEGG ID</th>
            <th>通路名称（高频中英对照）</th>
            <th>官方分类</th>
            <th>命中/背景</th>
            <th>富集倍数</th>
            <th>超几何 P</th>
            <th>BH-FDR</th>
            <th>主要贡献药味</th>
            <th>核心靶点</th>
          </tr>
        </thead>
        <tbody>
          ${shown.map((row) => `
            <tr>
              <td><a href="${escapeHtml(row.url)}" target="_blank" rel="noreferrer">${escapeHtml(row.kegg)}</a></td>
              <td><strong>${escapeHtml(row.label)}</strong></td>
              <td><span class="cat-tag">${escapeHtml(row.categoryCn || row.category)}</span></td>
              <td>${row.hits}/${row.bgCount}</td>
              <td>${row.fold.toFixed(2)}x</td>
              <td>${formatP(row.pValue)}</td>
              <td>${formatP(row.fdr)}</td>
              <td>${escapeHtml(row.herbs.slice(0, 4).join("、"))}${row.herbs.length > 4 ? ` 等${row.herbs.length}味` : ""}</td>
              <td>${escapeHtml(row.targets.slice(0, 6).join(", "))}${row.targets.length > 6 ? "…" : ""}</td>
            </tr>
          `).join("") || `<tr><td colspan="9">当前筛选条件下没有命中通路。</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function renderDiseaseVisual() {
  const model = getBackgroundModel();
  const rows = selectedDiseases();
  const top = rows.slice(0, 20);
  const maxBar = Math.max(1, ...top.map((r) => (state.diseaseSortMode === "hits" ? r.hits : Math.max(0.2, r.zScore))));

  $("#visualPanel").innerHTML = `
    <div class="disease-toolbar">
      <div class="segmented" aria-label="疾病排序口径">
        <button type="button" data-disease-action="sort" data-mode="specificity" class="${state.diseaseSortMode === "specificity" ? "active" : ""}">特异度富集 Z（推荐）</button>
        <button type="button" data-disease-action="sort" data-mode="hypergeom" class="${state.diseaseSortMode === "hypergeom" ? "active" : ""}">超几何 P 值</button>
        <button type="button" data-disease-action="sort" data-mode="hits" class="${state.diseaseSortMode === "hits" ? "active" : ""}">命中靶点数</button>
      </div>
      <div class="control-row">
        <div class="segmented" aria-label="最少命中靶点数">
          ${[1, 2, 3].map((h) => `<button type="button" data-disease-action="min-hits" data-hits="${h}" class="${state.diseaseMinHits === h ? "active" : ""}">靶点 ≥ ${h}</button>`).join("")}
        </div>
        <button type="button" class="ghost-button" data-disease-action="export-csv">导出疾病富集 CSV</button>
      </div>
    </div>
    <p class="hint-row">基于全库 ${model.bgHerbCount} 味活性药材背景（${model.N} 个带疾病注释靶点）：「特异度富集 Z」对槲皮素、β-谷甾醇等高频广谱成分做 IDF 与靶点数惩罚，衡量当前处方相对随机同规模组方的超额富集强度；同时给出精确超几何 P 值与 BH-FDR。高频疾病中英双语展示，其余保留英文原名。</p>
    <div class="visual-bars">
      ${top.slice(0, 12).map((row) => {
        const val = state.diseaseSortMode === "hits" ? row.hits : Math.max(0, row.zScore);
        const pct = Math.min(100, (val / maxBar) * 100);
        return `
          <div class="disease-bar">
            <strong>${escapeHtml(row.label)}</strong>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
            <span>Z=${row.zScore.toFixed(2)} · ${row.hits}/${row.bgCount} 靶点 · p=${formatP(row.pValue)}</span>
          </div>
        `;
      }).join("") || "<p class='hint-row'>当前筛选条件下未命中疾病，可适当放宽 OB/DL 或靶点置信度阈值。</p>"}
    </div>
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>疾病（高频中英对照）</th>
            <th>命中/背景</th>
            <th>特异度 Z</th>
            <th>富集倍数</th>
            <th>超几何 P</th>
            <th>BH-FDR</th>
            <th>主要贡献药味</th>
            <th>核心靶点</th>
          </tr>
        </thead>
        <tbody>
          ${top.map((row) => `
            <tr>
              <td><strong>${escapeHtml(row.label)}</strong></td>
              <td>${row.hits}/${row.bgCount}</td>
              <td><span class="sig-badge ${row.zScore >= 1.5 ? "" : "neutral"}">${row.zScore.toFixed(2)}</span></td>
              <td>${row.fold.toFixed(2)}x</td>
              <td>${formatP(row.pValue)}</td>
              <td>${formatP(row.fdr)}</td>
              <td>${escapeHtml(row.herbs.slice(0, 4).join("、"))}${row.herbs.length > 4 ? ` 等${row.herbs.length}味` : ""}</td>
              <td>${escapeHtml(row.targets.slice(0, 6).join(", "))}${row.targets.length > 6 ? "…" : ""}</td>
            </tr>
          `).join("") || `<tr><td colspan="8">当前筛选条件下没有命中疾病。</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function renderEnrichment() {
  const input = enrichmentInput();
  const job = state.enrichmentJob;
  const stale = job?.status === "done" && job.signature !== input.signature;
  const shownGenes = input.genes.slice(0, 36);
  const extraGenes = input.genes.length - shownGenes.length;

  const customSrc = state.customEnrichGenes;
  $("#visualPanel").innerHTML = `
    <div class="enrichment-layout">
      <section class="enrichment-run">
        <div class="panel-title">GO / KEGG 实时富集分析（全人类基因组背景）</div>
        <p class="hint-row">${escapeHtml(enrichmentBackendText())} 默认物种为人类 Homo sapiens。当前输入来源：<strong>${escapeHtml(customSrc ? customSrc.label : `当前处方全部靶点（置信度 ≥ ${state.minConfidence}）`)}</strong>（共 ${input.genes.length} 个标准化 HGNC 基因）。</p>
        <div class="gene-chip-row">
          ${shownGenes.map((gene) => `<span class="chip">${escapeHtml(gene.symbol)}</span>`).join("") || "<span class='hint-row'>当前没有可提交的靶点基因。</span>"}
          ${extraGenes > 0 ? `<span class="chip missing">+${extraGenes} 个其余靶点（提交时一并纳入）</span>` : ""}
        </div>
        <div class="enrichment-actions">
          <button class="primary-button" data-enrich-action="run" ${input.genes.length < 2 || job?.status === "running" ? "disabled" : ""}>${job?.status === "running" ? "正在分析…" : "运行 GO/KEGG 实时富集"}</button>
          ${customSrc ? `<button class="ghost-button" type="button" data-enrich-action="reset-genes">切回当前处方全部靶点</button>` : ""}
          <span class="hint-row">将提交 ${input.genes.length} 个人类 HGNC 基因。</span>
        </div>
        ${renderEnrichmentResult(job, stale)}
      </section>
    </div>
  `;
}

function enrichmentInput() {
  if (state.customEnrichGenes?.genes?.length) {
    const genes = state.customEnrichGenes.genes;
    return { genes, signature: `${state.customEnrichGenes.label}|${genes.map((g) => g.symbol).join("|")}` };
  }
  const genes = selectedTargets().map((target) => ({
    symbol: target.symbol,
    name: target.name,
    score: target.score,
    compounds: (target.compoundIds || []).map((id) => compoundsById[id]?.name).filter(Boolean),
    herbs: target.herbNames || []
  })).filter((gene) => gene.symbol);
  const unique = [];
  const seen = new Set();
  genes.forEach((gene) => {
    if (seen.has(gene.symbol)) return;
    seen.add(gene.symbol);
    unique.push(gene);
  });
  return { genes: unique, signature: unique.map((gene) => gene.symbol).join("|") };
}

function enrichmentBackendText() {
  const backend = state.enrichmentBackend;
  if (!backend) return "正在检查本地 clusterProfiler 是否可用。";
  return backend.reason;
}

async function detectEnrichmentBackend() {
  try {
    const response = await fetch("/api/enrichment");
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !type.includes("json")) {
      state.enrichmentBackend = { available: false, mode: "gprofiler", reason: "静态站点模式：点击分析会实时调用公开 g:Profiler API 做真实 GO/KEGG 富集。" };
      return;
    }
    const payload = await response.json();
    state.enrichmentBackend = payload.available
      ? { available: true, mode: "clusterProfiler", reason: payload.reason }
      : { available: false, mode: "gprofiler", reason: `${payload.reason} 点击分析会改用公开 g:Profiler API。` };
  } catch (error) {
    state.enrichmentBackend = { available: false, mode: "gprofiler", reason: "静态站点模式：点击分析会实时调用公开 g:Profiler API。" };
  }
}

async function runEnrichmentAnalysis() {
  const input = enrichmentInput();
  if (input.genes.length < 2) return;
  state.enrichmentJob = { status: "running", signature: input.signature, input };
  renderEnrichment();
  const symbols = input.genes.map((gene) => gene.symbol);
  try {
    if (state.enrichmentBackend?.mode === "clusterProfiler") {
      const response = await fetch("/api/enrichment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ genes: symbols })
      });
      const payload = await response.json();
      if (response.ok && payload.ok) {
        state.enrichmentJob = { status: "done", signature: input.signature, input, result: normalizeClusterResult(payload, input) };
        renderEnrichment();
        return;
      }
      const fallback = await fetchGProfiler(input);
      fallback.fallbackReason = payload.reason || payload.error || `本地 clusterProfiler 返回 ${response.status}`;
      state.enrichmentJob = { status: "done", signature: input.signature, input, result: fallback };
      renderEnrichment();
      return;
    }
    state.enrichmentJob = { status: "done", signature: input.signature, input, result: await fetchGProfiler(input) };
  } catch (error) {
    state.enrichmentJob = { status: "error", signature: input.signature, input, error: error.message };
  }
  renderEnrichment();
}

function normalizeClusterResult(payload, input) {
  const result = {
    engine: "clusterProfiler",
    engineDetail: "本地 Rscript scripts/enrich-go-kegg.R",
    fallbackReason: "",
    organism: payload.organism,
    organismCode: payload.organismCode,
    idMapping: payload.idMapping,
    adjustment: payload.adjustment,
    retrievedAt: payload.retrievedAt,
    packages: payload.packages,
    databaseSources: payload.sources,
    mapped: payload.mapped || [],
    unmapped: payload.unmapped || [],
    go: asArray(payload.go).map(normalizeTerm),
    kegg: asArray(payload.kegg).map(normalizeTerm),
    plots: payload.plots || {},
    notes: payload.notes || [],
    input
  };
  ensureClientPlots(result);
  return result;
}

async function fetchGProfiler(input) {
  const symbols = input.genes.map((gene) => gene.symbol);
  const response = await fetch("https://biit.cs.ut.ee/gprofiler/api/gost/profile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      organism: "hsapiens",
      query: symbols,
      sources: ["GO:BP", "GO:MF", "GO:CC", "KEGG"],
      user_threshold: 0.05,
      significance_threshold_method: "g_SCS",
      no_evidences: false
    })
  });
  if (!response.ok) throw new Error(`g:Profiler 返回 ${response.status}`);
  const payload = await response.json();
  const rows = Array.isArray(payload.result) ? payload.result : [];
  const toTerm = (row) => ({
    id: row.native,
    name: row.name,
    ontology: row.source === "KEGG" ? "KEGG" : String(row.source || "").replace("GO:", ""),
    pValue: row.p_value,
    pAdjust: row.p_value,
    qValue: null,
    geneCount: row.intersection_size,
    geneRatio: `${row.intersection_size}/${row.query_size}`,
    bgRatio: `${row.term_size}/${row.effective_domain_size}`,
    genes: symbols.filter((_, index) => Array.isArray(row.intersections?.[index]) && row.intersections[index].length)
  });
  const significant = rows.filter((row) => row.significant);
  const meta = payload.meta || {};
  const result = {
    engine: "gprofiler",
    engineDetail: "https://biit.cs.ut.ee/gprofiler/api/gost/profile",
    fallbackReason: "静态站点模式，结果来自公开 g:Profiler。",
    organism: "Homo sapiens",
    organismCode: "hsapiens",
    idMapping: "g:Profiler 接受 HGNC 符号，并在 genes_metadata 中返回 Ensembl 映射。",
    adjustment: "g:SCS",
    retrievedAt: meta.timestamp,
    packages: { gprofiler: meta.version },
    databaseSources: [
      { name: "g:Profiler", url: "https://biit.cs.ut.ee/gprofiler/" },
      { name: "Gene Ontology", url: "http://geneontology.org/" },
      { name: "KEGG", url: "https://www.kegg.jp/" }
    ],
    mapped: Object.entries(meta.genes_metadata?.query?.query_1?.mapping || {}).map(([symbol, ids]) => ({ symbol, entrez: (ids || []).join("|") })),
    unmapped: meta.genes_metadata?.failed || [],
    go: significant.filter((row) => String(row.source).startsWith("GO:")).map(toTerm),
    kegg: significant.filter((row) => row.source === "KEGG").map(toTerm),
    plots: {},
    notes: [`g:Profiler 数据版本 ${meta.version || "未知"}。`],
    input
  };
  ensureClientPlots(result);
  return result;
}

function ensureClientPlots(result) {
  const go = result.go.filter((term) => term.ontology === "BP").slice(0, 12);
  const kegg = result.kegg.slice(0, 12);
  result.plots ||= {};
  if (!result.plots.goBar) result.plots.goBar = renderEnrichmentBarSvg(go, "GO Biological Process");
  if (!result.plots.keggBar) result.plots.keggBar = renderEnrichmentBarSvg(kegg, "KEGG");
  if (!result.plots.goDot) result.plots.goDot = renderEnrichmentDotSvg(go, "GO Biological Process");
  if (!result.plots.keggDot) result.plots.keggDot = renderEnrichmentDotSvg(kegg, "KEGG");
  if (!result.plots.goMap) result.plots.goMap = renderEnrichmentMapSvg(go);
}

function log10p(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return -Math.log10(number);
}

function renderEnrichmentBarSvg(terms, title) {
  const width = 760;
  const rowHeight = 28;
  const height = 56 + Math.max(1, terms.length) * rowHeight;
  const max = Math.max(1, ...terms.map((term) => log10p(term.pAdjust ?? term.pValue)));
  const bars = terms.map((term, index) => {
    const y = 42 + index * rowHeight;
    const value = log10p(term.pAdjust ?? term.pValue);
    const bar = Math.max(2, (value / max) * 430);
    return `<text x="8" y="${y + 12}" font-size="12">${xmlEscape(truncateText(term.name, 34))}</text><rect x="250" y="${y}" width="${bar}" height="16" rx="4" fill="#1c7c82"></rect><text x="${258 + bar}" y="${y + 12}" font-size="11">${value.toFixed(2)}</text>`;
  }).join("");
  const empty = terms.length ? "" : `<text x="16" y="78" font-size="14">没有达到阈值的条目</text>`;
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#ffffff"></rect><text x="8" y="24" font-size="16" font-weight="700">${xmlEscape(title)}  ·  -log10(p)</text>${bars}${empty}</svg>`;
}

function renderEnrichmentDotSvg(terms, title) {
  const width = 760;
  const height = 80 + Math.max(1, terms.length) * 32;
  const maxCount = Math.max(1, ...terms.map((term) => term.geneCount || 0));
  const maxP = Math.max(1, ...terms.map((term) => log10p(term.pAdjust ?? term.pValue)));
  const dots = terms.map((term, index) => {
    const ratio = ratioNumber(term.geneRatio);
    const x = 280 + Math.min(1, ratio) * 360;
    const y = 58 + index * 32;
    const radius = 5 + ((term.geneCount || 1) / maxCount) * 9;
    const color = mixTeal(log10p(term.pAdjust ?? term.pValue) / maxP);
    return `<text x="8" y="${y + 4}" font-size="12">${xmlEscape(truncateText(term.name, 36))}</text><circle cx="${x}" cy="${y}" r="${radius}" fill="${color}"></circle>`;
  }).join("");
  const empty = terms.length ? "" : `<text x="16" y="78" font-size="14">没有达到阈值的条目</text>`;
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#ffffff"></rect><text x="8" y="24" font-size="16" font-weight="700">${xmlEscape(title)} 气泡图 · 位置为基因比例</text>${dots}${empty}</svg>`;
}

function renderEnrichmentMapSvg(terms) {
  const width = 760;
  const height = 460;
  if (terms.length < 2) {
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="160" viewBox="0 0 ${width} 160"><rect width="100%" height="100%" fill="#ffffff"></rect><text x="16" y="80" font-size="14">条目少于 2 条，没有富集网络。</text></svg>`;
  }
  const nodes = terms.slice(0, 12).map((term, index) => {
    const angle = (Math.PI * 2 * index) / Math.min(12, terms.length);
    return { ...term, x: 380 + Math.cos(angle) * 210, y: 240 + Math.sin(angle) * 150 };
  });
  const edges = [];
  nodes.forEach((left, i) => {
    nodes.slice(i + 1).forEach((right) => {
      const score = jaccard(left.genes || [], right.genes || []);
      if (score >= 0.2) edges.push({ left, right, score });
    });
  });
  const edgeSvg = edges.map((edge) => `<line x1="${edge.left.x}" y1="${edge.left.y}" x2="${edge.right.x}" y2="${edge.right.y}" stroke="#b7c9c2" stroke-width="${1 + edge.score * 3}"></line>`).join("");
  const nodeSvg = nodes.map((node) => `<g><circle cx="${node.x}" cy="${node.y}" r="${12 + Math.min(10, (node.geneCount || 1))}" fill="#1f7a68"></circle><text x="${node.x}" y="${node.y + 28}" text-anchor="middle" font-size="11">${xmlEscape(truncateText(node.name, 22))}</text></g>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#ffffff"></rect><text x="16" y="24" font-size="16" font-weight="700">富集网络 · 边为基因 Jaccard ≥ 0.2</text>${edgeSvg}${nodeSvg}</svg>`;
}

function ratioNumber(value) {
  const [hit, total] = String(value || "").split("/").map(Number);
  if (!total) return 0;
  return hit / total;
}

function jaccard(left, right) {
  const a = new Set(left);
  const b = new Set(right);
  const intersection = [...a].filter((item) => b.has(item)).length;
  const union = new Set([...a, ...b]).size;
  return union ? intersection / union : 0;
}

function mixTeal(amount) {
  const clamped = Math.max(0, Math.min(1, amount));
  const start = [214, 232, 226];
  const end = [20, 92, 78];
  const channel = (index) => Math.round(start[index] + (end[index] - start[index]) * clamped);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

function truncateText(value, length) {
  const text = String(value || "");
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

function xmlEscape(value) {
  return String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[char]));
}

function renderEnrichmentResult(job, stale) {
  if (!job) return "";
  if (job.status === "running") return `<p class="hint-row">正在分析 ${job.input.genes.length} 个基因。</p>`;
  if (job.status === "error") return `<p class="hint-row">${escapeHtml(job.error)}</p>`;
  const result = job.result;
  const plot = result.plots?.[plotField(state.enrichmentPlot)] || "";
  const rows = state.enrichmentPlot.startsWith("kegg") ? result.kegg : result.go.filter((term) => term.ontology === "BP");
  return `
    ${stale ? `<p class="hint-row">当前基因列表已变化。下面仍是上一次提交的 ${job.input.genes.length} 个基因。</p>` : ""}
    <p class="hint-row">${escapeHtml(result.fallbackReason || result.engineDetail)} 校正方法：${escapeHtml(result.adjustment)}。未映射 ${result.unmapped.length} 个。</p>
    <div class="segmented enrichment-plot-tabs">
      ${[["go-bar", "GO 条形图"], ["kegg-bar", "KEGG 条形图"], ["go-dot", "GO 气泡图"], ["kegg-dot", "KEGG 气泡图"], ["go-map", "富集网络"]].map(([id, label]) => `<button type="button" data-enrich-action="plot" data-plot="${id}" class="${state.enrichmentPlot === id ? "active" : ""}">${label}</button>`).join("")}
    </div>
    <div class="enrichment-figure">${inlineSvg(plot)}</div>
    <div class="table-scroll">
      <table>
        <thead><tr><th>ID</th><th>名称</th><th>p</th><th>校正 p</th><th>基因数</th><th>基因</th></tr></thead>
        <tbody>
          ${rows.slice(0, 12).map((term) => `<tr><td>${escapeHtml(term.id)}</td><td>${escapeHtml(term.name)}</td><td>${formatP(term.pValue)}</td><td>${formatP(term.pAdjust)}</td><td>${term.geneCount}</td><td>${escapeHtml((term.genes || []).slice(0, 10).join(", "))}</td></tr>`).join("") || `<tr><td colspan="6">没有达到阈值的条目</td></tr>`}
        </tbody>
      </table>
    </div>
    <div class="enrichment-actions">
      ${[["go-bar", "GO 条形图"], ["kegg-bar", "KEGG 条形图"], ["go-dot", "GO 气泡图"], ["kegg-dot", "KEGG 气泡图"], ["go-map", "富集网络"], ["go-table", "GO 表"], ["kegg-table", "KEGG 表"], ["genes", "输入基因"], ["metadata", "元数据"]].map(([id, label]) => `<button type="button" class="export-button" data-enrich-action="download-${id}">${label}</button>`).join("")}
    </div>
  `;
}

function plotField(kind) {
  return { "go-bar": "goBar", "kegg-bar": "keggBar", "go-dot": "goDot", "kegg-dot": "keggDot", "go-map": "goMap" }[kind];
}

function inlineSvg(svg) {
  return String(svg || "").replace(/<\?xml[^>]*>\s*/, "");
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeTerm(term) {
  const genes = Array.isArray(term.genes) ? term.genes : String(term.genes || "").split(/[|/]/).filter(Boolean);
  return { ...term, genes };
}

function formatP(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return number < 0.001 ? number.toExponential(2) : number.toFixed(4);
}

function downloadEnrichment(kind) {
  const job = state.enrichmentJob;
  if (!job || job.status !== "done") return;
  const result = job.result;
  const plotFiles = { "go-bar": "tcm-go-bar.svg", "kegg-bar": "tcm-kegg-bar.svg", "go-dot": "tcm-go-dot.svg", "kegg-dot": "tcm-kegg-dot.svg", "go-map": "tcm-enrichment-map.svg" };
  if (plotFiles[kind]) {
    const svg = result.plots?.[plotField(kind)];
    if (!svg) return toast("这张图没有生成。");
    downloadFile(plotFiles[kind], svg, "image/svg+xml;charset=utf-8");
    return;
  }
  if (kind === "go-table" || kind === "kegg-table") {
    const rows = kind === "go-table" ? result.go : result.kegg;
    downloadFile(kind === "go-table" ? "tcm-go-results.csv" : "tcm-kegg-results.csv", termsToCsv(rows), "text/csv;charset=utf-8");
    return;
  }
  if (kind === "genes") {
    downloadFile("tcm-input-genes.json", JSON.stringify({ genes: job.input.genes, signature: job.input.signature }, null, 2), "application/json;charset=utf-8");
    return;
  }
  if (kind === "metadata") {
    downloadFile("tcm-enrichment-metadata.json", JSON.stringify({
      generatedAt: new Date().toISOString(),
      retrievedAt: result.retrievedAt,
      formula: activeFormulaLabel(),
      screening: { minOb: state.minOb, minDl: state.minDl, keepMarkers: state.keepMarkers, minConfidence: state.minConfidence },
      engine: result.engine,
      engineDetail: result.engineDetail,
      fallbackReason: result.fallbackReason,
      organism: result.organism,
      adjustment: result.adjustment,
      databaseSources: result.databaseSources,
      submittedGenes: job.input.genes.map((gene) => gene.symbol),
      mapped: result.mapped,
      unmapped: result.unmapped,
      notes: result.notes
    }, null, 2), "application/json;charset=utf-8");
  }
}

function termsToCsv(terms) {
  const header = ["id", "name", "ontology", "pValue", "pAdjust", "qValue", "geneCount", "geneRatio", "bgRatio", "genes"];
  const rows = terms.map((term) => header.map((key) => (key === "genes" ? (term.genes || []).join("|") : term[key])));
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

function renderCompoundVisual() {
  const all = selectedCompounds();
  const top = [...all]
    .sort((a, b) => {
      const aT = Object.values(a.targets || {}).filter((s) => s >= state.minConfidence).length;
      const bT = Object.values(b.targets || {}).filter((s) => s >= state.minConfidence).length;
      return bT - aT || (Number(b.ob) || -1) - (Number(a.ob) || -1);
    })
    .slice(0, 60);
  const fullAdmeCnt = all.filter((c) => c.mw != null && c.caco2 != null && c.bbb != null).length;
  const bbbCnt = all.filter((c) => Number.isFinite(Number(c.bbb)) && Number(c.bbb) >= -0.3).length;
  const ro5Cnt = all.filter((c) => evaluateLipinski(c).pass).length;

  $("#visualPanel").innerHTML = `
    <div class="disease-toolbar">
      <p class="hint-row" style="margin:0">当前筛选通过 <strong>${all.length}</strong> 个活性成分（OB ≥ ${state.minOb}%、DL ≥ ${state.minDl}${state.onlyBbb ? "、BBB ≥ -0.3" : ""}${state.onlyLipinski ? "、Lipinski 五原则" : ""}${state.keepMarkers ? "，含药典指标" : ""}）：完整 10 项 ADME 覆盖 ${fullAdmeCnt} 个 · 可透血脑屏障 ${bbbCnt} 个 · 符合 Lipinski ${ro5Cnt} 个。</p>
      <button type="button" class="ghost-button" data-compound-action="export-csv">导出完整 ADME CSV</button>
    </div>
    <div class="table-scroll">
      <table class="adme-table">
        <thead>
          <tr>
            <th>成分（前 ${top.length} 个）</th>
            <th>来源药味</th>
            <th>OB (%)</th>
            <th>DL</th>
            <th>MW (Da)</th>
            <th>AlogP</th>
            <th>Hdon/Hacc</th>
            <th>Caco-2</th>
            <th>BBB</th>
            <th>HL (h)</th>
            <th>Lipinski</th>
            <th>达标靶点</th>
          </tr>
        </thead>
        <tbody>
          ${top.map((c) => {
            const label = c.cn && c.cn !== c.name ? `${c.cn} (${c.name})` : c.name;
            const ro5 = evaluateLipinski(c);
            const tCnt = Object.values(c.targets || {}).filter((s) => s >= state.minConfidence).length;
            const bbbPass = Number.isFinite(Number(c.bbb)) && Number(c.bbb) >= -0.3;
            return `
              <tr>
                <td><strong>${escapeHtml(truncateText(label, 28))}</strong>${c.marker ? ` <span class="adme-badge neutral">指标</span>` : ""}</td>
                <td>${escapeHtml((c.herbNames || []).slice(0, 3).join("、"))}${(c.herbNames || []).length > 3 ? ` 等${c.herbNames.length}味` : ""}</td>
                <td>${c.ob != null ? c.ob : "—"}</td>
                <td>${c.dl != null ? c.dl : "—"}</td>
                <td>${c.mw != null ? c.mw : "—"}</td>
                <td>${c.alogp != null ? c.alogp : "—"}</td>
                <td>${c.hdon != null || c.hacc != null ? `${c.hdon ?? "—"}/${c.hacc ?? "—"}` : "—"}</td>
                <td>${c.caco2 != null ? c.caco2 : "—"}</td>
                <td>${c.bbb != null ? `<span class="adme-badge ${bbbPass ? "" : "neutral"}">${c.bbb}</span>` : "—"}</td>
                <td>${c.hl != null ? c.hl : "—"}</td>
                <td>${ro5.checked ? `<span class="adme-badge ${ro5.pass ? "" : "warn"}">${ro5.pass ? "通过" : `违${ro5.violations}`}</span>` : "—"}</td>
                <td><strong>${tCnt}</strong></td>
              </tr>
            `;
          }).join("") || `<tr><td colspan="12">当前条件下无符合 ADME 阈值的成分。</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function exportCompoundsAdmeCsv() {
  const all = selectedCompounds();
  const rows = [
    ["id", "name", "cn", "herbs", "ob", "dl", "mw", "alogp", "hdon", "hacc", "caco2", "bbb", "hl", "fasa", "lipinski_pass", "lipinski_violations", "matched_targets", "tcmsp_mol_ids"],
    ...all.map((c) => {
      const ro5 = evaluateLipinski(c);
      const tCnt = Object.values(c.targets || {}).filter((s) => s >= state.minConfidence).length;
      const mols = Array.isArray(c.externalIds?.TCMSP) ? c.externalIds.TCMSP.join("|") : (c.externalIds?.TCMSP || "");
      return [c.id, c.name, c.cn || "", (c.herbNames || []).join("|"), c.ob ?? "", c.dl ?? "", c.mw ?? "", c.alogp ?? "", c.hdon ?? "", c.hacc ?? "", c.caco2 ?? "", c.bbb ?? "", c.hl ?? "", c.fasa ?? "", ro5.checked ? (ro5.pass ? "PASS" : "FAIL") : "", ro5.checked ? ro5.violations : "", tCnt, mols];
    })
  ];
  downloadFile("tcm-compounds-adme.csv", rows.map((r) => r.map(csvCell).join(",")).join("\n"), "text/csv;charset=utf-8");
  toast(`已导出完整 ADME 成分表（${all.length} 条）。`);
}

function renderEvidenceVisual() {
  const rows = countValues(state.activeHerbs.flatMap((herb) => herb.sources || []));
  const max = Math.max(1, ...rows.map(([, value]) => value));
  $("#visualPanel").innerHTML = `
    <p class="hint-row">当前处方 ${state.activeHerbs.length} 味药在四大权威中医药数据库中的实测覆盖情况：</p>
    <div class="visual-bars">
      ${rows.map(([source, count]) => `
        <div class="wide-bar">
          <strong>${escapeHtml(source)}</strong>
          <div class="bar-track"><div class="bar-fill" style="width:${(count / max) * 100}%"></div></div>
          <span>${count}/${state.activeHerbs.length} 味药材覆盖</span>
        </div>
      `).join("")}
    </div>
  `;
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function exportPathwaysCsv() {
  const info = selectedPathwaysEnriched();
  const rows = [
    ["pathway_id", "kegg_id", "cn", "name", "category", "hits", "bg_targets", "kegg_total", "fold_enrichment", "p_value", "fdr", "herbs", "targets"],
    ...info.filtered.map((p) => [
      p.id, p.kegg, p.cn, p.name, p.categoryCn || p.category, p.hits, p.bgCount, p.keggTotal,
      p.fold.toFixed(3), p.pValue, p.fdr, p.herbs.join("|"), p.targets.join("|")
    ])
  ];
  downloadFile("tcm-kegg-pathways.csv", rows.map((r) => r.map(csvCell).join(",")).join("\n"), "text/csv;charset=utf-8");
  toast(`已导出 KEGG 通路富集 CSV（${info.filtered.length} 条）。`);
}

function exportDiseasesCsv() {
  const rows = [
    ["disease_id", "cn", "name", "hits", "bg_targets", "specificity_z", "fold_enrichment", "p_value", "fdr", "herbs", "targets"],
    ...selectedDiseases().map((d) => [
      d.id, d.cn, d.name, d.hits, d.bgCount, d.zScore.toFixed(3), d.fold.toFixed(3), d.pValue, d.fdr,
      d.herbs.join("|"), d.targets.join("|")
    ])
  ];
  downloadFile("tcm-disease-enrichment.csv", rows.map((r) => r.map(csvCell).join(",")).join("\n"), "text/csv;charset=utf-8");
  toast("已导出疾病富集分析 CSV。");
}

function exportEdgesCsv() {
  const nodeMap = new Map(state.fullNetwork.nodes.map((n) => [n.key, n]));
  const rows = [
    ["source_key", "source_label", "target_key", "target_label", "relation", "score", "shared_targets"],
    ...state.fullNetwork.edges.map((edge) => [
      edge.source,
      nodeMap.get(edge.source)?.label || edge.source,
      edge.target,
      nodeMap.get(edge.target)?.label || edge.target,
      edge.label,
      edge.score,
      (edge.sharedTargets || []).join("|")
    ])
  ];
  downloadFile("tcm-network-edges.csv", rows.map((row) => row.map(csvCell).join(",")).join("\n"), "text/csv;charset=utf-8");
  toast(`已导出完整网络边 CSV（${state.fullNetwork.edges.length} 条边）。`);
}

function exportGraphml() {
  const nodesXml = state.fullNetwork.nodes.map((n) => `    <node id="${xmlEscape(n.key)}"><data key="d_label">${xmlEscape(n.label)}</data><data key="d_type">${xmlEscape(n.type)}</data></node>`).join("\n");
  const edgesXml = state.fullNetwork.edges.map((e, idx) => `    <edge id="e${idx + 1}" source="${xmlEscape(e.source)}" target="${xmlEscape(e.target)}"><data key="d_rel">${xmlEscape(e.label)}</data><data key="d_score">${xmlEscape(e.score)}</data><data key="d_shared">${xmlEscape((e.sharedTargets || []).join("|"))}</data></edge>`).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns">
  <key id="d_label" for="node" attr.name="label" attr.type="string"/>
  <key id="d_type" for="node" attr.name="entity_type" attr.type="string"/>
  <key id="d_rel" for="edge" attr.name="relation" attr.type="string"/>
  <key id="d_score" for="edge" attr.name="score" attr.type="string"/>
  <key id="d_shared" for="edge" attr.name="shared_targets" attr.type="string"/>
  <graph id="tcm_network" edgedefault="directed">
${nodesXml}
${edgesXml}
  </graph>
</graphml>`;
  downloadFile("tcm-network.graphml", xml, "application/xml;charset=utf-8");
  toast("已导出 Cytoscape GraphML 文件。");
}

function csvCell(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function exportAnalysisJson() {
  const payload = {
    generatedAt: new Date().toISOString(),
    formula: activeFormulaLabel(),
    screening: {
      minOb: state.minOb,
      minDl: state.minDl,
      keepMarkers: state.keepMarkers,
      minConfidence: state.minConfidence,
      diseaseSortMode: state.diseaseSortMode,
      diseaseMinHits: state.diseaseMinHits
    },
    herbs: state.activeHerbs,
    compounds: selectedCompounds(),
    targets: selectedTargets(),
    pathways: selectedPathways(),
    diseases: selectedDiseases(),
    network: state.fullNetwork
  };
  downloadFile("tcm-analysis.json", JSON.stringify(payload, null, 2), "application/json;charset=utf-8");
  toast("已导出分析 JSON。");
}

function buildStandaloneSvgString() {
  const svgEl = $("#networkSvg");
  const clone = svgEl.cloneNode(true);
  const w = Math.max(820, svgEl.clientWidth || 920);
  const h = Number(String(svgEl.style.height || "520").replace("px", "")) || 520;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));
  const styles = `<style>.edge{fill:none;stroke:#b8c7bf;stroke-width:1.3;opacity:.68}.edge.edge-pd{stroke:#9b6b8e;opacity:.75}.edge.edge-direct{stroke:#c9b5b2;stroke-width:1.1;stroke-dasharray:4 4;opacity:.55}.node text{font:12px sans-serif;paint-order:stroke;stroke:#fff;stroke-width:4px;fill:#18241e}</style><rect width="100%" height="100%" fill="#ffffff"/>`;
  clone.insertAdjacentHTML("afterbegin", styles);
  return { xml: new XMLSerializer().serializeToString(clone), width: w, height: h };
}

function exportSvg() {
  const { xml } = buildStandaloneSvgString();
  downloadFile("tcm-network.svg", xml, "image/svg+xml;charset=utf-8");
  toast("已导出网络图 SVG。");
}

function exportPng() {
  const { xml, width, height } = buildStandaloneSvgString();
  const scale = 2;
  const img = new Image();
  const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);
    canvas.toBlob((pngBlob) => {
      if (!pngBlob) return toast("PNG 导出失败。");
      const pngUrl = URL.createObjectURL(pngBlob);
      const a = document.createElement("a");
      a.href = pngUrl;
      a.download = "tcm-network.png";
      a.click();
      URL.revokeObjectURL(pngUrl);
      toast("已导出 2x 高清网络图 PNG。");
    }, "image/png");
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    toast("PNG 导出失败，请改用 SVG 导出。");
  };
  img.src = url;
}

function exportMarkdown() {
  const diseases = selectedDiseases();
  const pInfo = selectedPathwaysEnriched();
  const targets = selectedTargets();
  const compounds = selectedCompounds();
  const lines = [
    `# ${activeFormulaLabel()} 网络药理学分析报告`,
    "",
    `- 生成时间：${new Date().toLocaleString("zh-CN", { hour12: false })}`,
    `- 平台版本：TCM Insight v1.1.0`,
    `- 数据底座：TCMSP (502 药材) ∪ SymMap v2.0 (698 药材) + 官方 KEGG 人类通路 (${db.pathways.length} 条) · 共 ${db.herbs.length} 味药材、${db.compounds.length} 去重成分、${db.targets.length} 人类靶点、${db.diseases.length} 种疾病`,
    `- 筛选参数：OB ≥ ${state.minOb}% · DL ≥ ${state.minDl} · ${state.keepMarkers ? "保留药典指标成分" : "严格 ADME"} · 靶点置信度 ≥ ${state.minConfidence}`,
    `- 汇总指标：药味 ${state.activeHerbs.length} 味 · 候选活性成分 ${compounds.length} 个 · 标准化靶点 ${targets.length} 个 · 命中通路 ${pInfo.filtered.length} 条 · 命中疾病 ${diseases.length} 种`,
    "",
    "## 处方药材与性味归经",
    ...state.activeHerbs.map((herb) => `- **${herb.name}**：${herb.nature}，${(herb.flavors || []).join("/") || "—"}，归 ${(herb.meridians || []).join("、") || "—"} 经；${(herb.effects || []).join("、") || "—"}${herb.caution ? `（警示：${herb.caution}）` : ""}`),
    "",
    "## 富集 KEGG 通路（当前展示/自选）",
    "| KEGG ID | 通路 | 分类 | 命中/背景 | 富集倍数 | 超几何 P | BH-FDR | 贡献药味 |",
    "|---|---|---|---:|---:|---:|---:|---|",
    ...pInfo.activeDisplay.map((p) => `| ${p.kegg} | ${p.label} | ${p.categoryCn || p.category} | ${p.hits}/${p.bgCount} | ${p.fold.toFixed(2)}x | ${formatP(p.pValue)} | ${formatP(p.fdr)} | ${p.herbs.slice(0, 4).join("、")} |`),
    "",
    "## Top 15 富集疾病（按特异度 Z-score / 超几何检验）",
    "| 疾病 | 命中/背景靶点 | 特异度 Z | 富集倍数 | 超几何 P | BH-FDR | 贡献药味 |",
    "|---|---:|---:|---:|---:|---:|---|",
    ...diseases.slice(0, 15).map((d) => `| ${d.label} | ${d.hits}/${d.bgCount} | ${d.zScore.toFixed(2)} | ${d.fold.toFixed(2)}x | ${formatP(d.pValue)} | ${formatP(d.fdr)} | ${d.herbs.slice(0, 4).join("、")} |`),
    "",
    "## Top 20 核心靶点（按共作用药味数排序）",
    ...targets.slice(0, 20).map((t) => `- **${t.symbol}**（${t.name}）：关联 ${t.herbNames.length} 味药、${t.compoundIds.length} 个成分，最高置信度 ${t.score}`)
  ];
  downloadFile("tcm-analysis-report.md", lines.join("\n"), "text/markdown;charset=utf-8");
  toast("已导出 Markdown 分析报告。");
}

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => el.classList.remove("show"), 2400);
}

// ============================================================================
// v1.1.0: Disease Analysis & Formula × Disease Correspondence Analysis
// ============================================================================

const DISEASE_PRESETS = {
  respiratory: {
    label: "呼吸与肺系疾病",
    names: ["支气管哮喘", "慢性阻塞性肺疾病 (COPD)", "咳嗽", "呼吸系统疾病", "肺炎链球菌感染", "阻塞性气道疾病", "过敏性鼻炎"]
  },
  cardio: {
    label: "心脑血管疾病",
    names: ["冠心病", "动脉粥样硬化", "心肌梗死", "缺血性脑卒中", "心力衰竭", "血栓性疾病", "高血压"]
  },
  metabolic: {
    label: "代谢与糖尿病相关",
    names: ["2型糖尿病", "糖尿病", "胰岛素抵抗", "肥胖症", "血脂异常"]
  },
  neuro: {
    label: "神经与情志疾病",
    names: ["失眠症", "焦虑障碍", "抑郁症", "认知功能障碍", "偏头痛", "阿尔茨海默病"]
  },
  inflammation: {
    label: "炎症与免疫疾病",
    names: ["类风湿关节炎", "骨关节炎", "炎症反应", "炎症性疾病", "银屑病", "细菌感染"]
  },
  digestive: {
    label: "消化系统疾病",
    names: ["克罗恩病", "溃疡性结肠炎", "炎症性肠病 (IBD)", "消化性溃疡", "腹泻", "恶心呕吐"]
  }
};

const DISEASE_QUERY_ALIASES = {
  慢阻肺: "慢性阻塞性肺疾病 (COPD)",
  copd: "慢性阻塞性肺疾病 (COPD)",
  哮喘: "支气管哮喘",
  肺炎: "肺炎链球菌感染",
  支气管炎: "阻塞性气道疾病",
  支气管: "支气管哮喘",
  脑卒中: "缺血性脑卒中",
  中风: "缺血性脑卒中",
  心梗: "心肌梗死",
  心衰: "心力衰竭",
  失眠: "失眠症",
  焦虑: "焦虑障碍",
  抑郁: "抑郁症",
  老年痴呆: "阿尔茨海默病",
  帕金森: "帕金森病",
  高血脂: "血脂异常",
  血栓: "血栓性疾病",
  风湿: "类风湿关节炎",
  胃溃疡: "消化性溃疡",
  肠炎: "炎症性肠病 (IBD)",
  鼻炎: "过敏性鼻炎"
};

function parseDiseaseTerms(raw) {
  return String(raw || "")
    .split(/[、，,\n;；]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function findDiseaseByTerm(term) {
  const raw = String(term || "").trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const aliasTarget = DISEASE_QUERY_ALIASES[lower] || DISEASE_QUERY_ALIASES[raw];
  const probe = aliasTarget ? aliasTarget.toLowerCase() : lower;

  // 1. Exact match on cn, name, or "cn (name)"
  const exact = db.diseases.find((d) => {
    const cn = String(d.cn || "").toLowerCase();
    const en = String(d.name || "").toLowerCase();
    const full = formatDiseaseLabel(d).toLowerCase();
    return cn === probe || en === probe || full === probe || cn === lower || en === lower;
  });
  if (exact) return exact;

  // 2. Substring match (prefer higher background target count)
  const subs = db.diseases
    .filter((d) => {
      const cn = String(d.cn || "").toLowerCase();
      const en = String(d.name || "").toLowerCase();
      return cn.includes(probe) || en.includes(probe) || (lower.length >= 2 && (cn.includes(lower) || en.includes(lower)));
    })
    .sort((a, b) => (b.bgCount || 0) - (a.bgCount || 0) || a.name.length - b.name.length);
  return subs[0] || null;
}

function resolveDiseaseInput(raw) {
  const terms = parseDiseaseTerms(raw);
  const ids = [];
  const missing = [];
  terms.forEach((term) => {
    const hit = findDiseaseByTerm(term);
    if (hit && !ids.includes(hit.id)) ids.push(hit.id);
    if (!hit && !missing.includes(term)) missing.push(term);
  });
  return { ids, missing };
}

function diseaseIdsToInputText(ids) {
  return ids.map((id) => diseasesById[id]?.cn || diseasesById[id]?.name).filter(Boolean).join("、");
}

function initDiseaseModuleDefaults() {
  const preset = DISEASE_PRESETS.respiratory;
  const res = resolveDiseaseInput(preset.names.join("、"));
  state.diseaseSelectedIds = res.ids;
  state.diseaseMissingTerms = res.missing;
  const inputEl = $("#diseaseInput");
  if (inputEl) inputEl.value = diseaseIdsToInputText(res.ids);
}

function recommendDiseasesForActiveFormula() {
  const formula = state.isCustomInput ? null : db.formulas.find((f) => f.id === state.formulaId);
  const primaryText = [
    formula?.name || "",
    formula?.indication || "",
    ...(formula?.tags || [])
  ].filter(Boolean).join(" ");
  const herbText = state.activeHerbs.flatMap((h) => [...(h.effects || []), ...(h.meridians || [])]).join(" ");
  const text = `${primaryText} ${herbText}`.trim();

  let key = "respiratory";
  let reasonLabel = "呼吸与肺系疾病";
  if (/失眠|不寐|安神|脏躁|虚烦|虚热内扰|疏肝|解郁|梅核气|胆胃|酸枣仁|天王补心/.test(primaryText)) {
    key = "neuro";
    reasonLabel = "神经与情志疾病";
  } else if (/血瘀|活血|中风|胸痹|心悸|复脉|血痹|蓄血|胞宫/.test(primaryText)) {
    key = "cardio";
    reasonLabel = "心脑血管疾病";
  } else if (/风热|风寒|咳嗽|止咳|化痰|咳喘|宣肺|解表|温病|痰饮|肺/.test(primaryText)) {
    key = "respiratory";
    reasonLabel = "呼吸与肺系疾病";
  } else if (/泄泻|脾胃|湿滞|阳明腑实|攻下|痢|黄疸|虚寒|和胃|化湿|燥湿/.test(primaryText)) {
    key = "digestive";
    reasonLabel = "消化系统疾病";
  } else if (/肾阴|肾阳|气阴|消渴|补阴|温阳|补气|阳虚|固表/.test(primaryText)) {
    key = "metabolic";
    reasonLabel = "代谢与糖尿病相关";
  } else if (/火毒|湿热|疫毒|清热解毒|营分/.test(primaryText)) {
    key = "inflammation";
    reasonLabel = "炎症与免疫疾病";
  } else if (/止咳|化痰|宣肺|润肺|肺经|肺/.test(herbText)) {
    key = "respiratory";
    reasonLabel = "呼吸与肺系疾病";
  } else if (/安神|定惊|解郁/.test(herbText)) {
    key = "neuro";
    reasonLabel = "神经与情志疾病";
  } else if (/活血|化瘀|心经/.test(herbText)) {
    key = "cardio";
    reasonLabel = "心脑血管疾病";
  } else if (/健脾|和胃|消食|脾经|胃经/.test(herbText)) {
    key = "digestive";
    reasonLabel = "消化系统疾病";
  } else if (/补肾|滋阴|肾经/.test(herbText)) {
    key = "metabolic";
    reasonLabel = "代谢与糖尿病相关";
  } else if (/清热|解毒/.test(text)) {
    key = "inflammation";
    reasonLabel = "炎症与免疫疾病";
  }

  const preset = DISEASE_PRESETS[key];
  const resolved = resolveDiseaseInput(preset.names.join("、"));
  const basis = formula ? `「${formula.name}」（${formula.indication}）` : `当前自定义处方（${state.activeHerbs.length} 味）`;
  return {
    ids: resolved.ids,
    reason: `根据 ${basis} 自动推荐「${reasonLabel}」，可随时手动编辑或从全库勾选`
  };
}

function applyRecommendedDiseasesForFormula() {
  const rec = recommendDiseasesForActiveFormula();
  state.fdSelectedIds = rec.ids;
  state.fdMissingTerms = [];
  state.fdAutoReason = rec.reason;
  const inputEl = $("#fdDiseaseInput");
  if (inputEl) inputEl.value = diseaseIdsToInputText(rec.ids);
}

function bindDiseaseAndCorrespondenceEvents() {
  // --- Disease Analysis events ---
  const presetSel = $("#diseasePresetSelect");
  if (presetSel) {
    presetSel.addEventListener("change", (event) => {
      const p = DISEASE_PRESETS[event.target.value];
      if (!p) return;
      const res = resolveDiseaseInput(p.names.join("、"));
      state.diseaseSelectedIds = res.ids;
      state.diseaseMissingTerms = res.missing;
      $("#diseaseInput").value = diseaseIdsToInputText(res.ids);
      renderDiseaseAnalysis();
      toast(`已载入「${p.label}」预设。`);
    });
  }

  const analyzeDisBtn = $("#analyzeDiseaseBtn");
  if (analyzeDisBtn) {
    analyzeDisBtn.addEventListener("click", () => {
      const res = resolveDiseaseInput($("#diseaseInput").value);
      state.diseaseSelectedIds = res.ids;
      state.diseaseMissingTerms = res.missing;
      renderDiseaseAnalysis();
      toast("疾病靶点与通路映射分析已更新。");
    });
  }

  const toggleDisPicker = $("#toggleDiseasePickerBtn");
  if (toggleDisPicker) {
    toggleDisPicker.addEventListener("click", () => {
      state.diseasePickerOpen = !state.diseasePickerOpen;
      $("#diseasePickerBox").classList.toggle("is-hidden", !state.diseasePickerOpen);
      if (state.diseasePickerOpen) renderDiseasePickerGrid("#diseasePickerGrid", state.diseaseSelectedIds, state.diseasePickerQuery, "disease");
    });
  }

  const disPickerSearch = $("#diseasePickerSearch");
  if (disPickerSearch) {
    disPickerSearch.addEventListener("input", (event) => {
      state.diseasePickerQuery = event.target.value.trim();
      renderDiseasePickerGrid("#diseasePickerGrid", state.diseaseSelectedIds, state.diseasePickerQuery, "disease");
    });
  }

  const disPickerGrid = $("#diseasePickerGrid");
  if (disPickerGrid) {
    disPickerGrid.addEventListener("change", (event) => {
      const chk = event.target.closest("[data-dis-pick]");
      if (!chk) return;
      const did = chk.dataset.disPick;
      if (chk.checked) {
        if (!state.diseaseSelectedIds.includes(did)) state.diseaseSelectedIds.push(did);
      } else {
        state.diseaseSelectedIds = state.diseaseSelectedIds.filter((id) => id !== did);
      }
      state.diseaseMissingTerms = [];
      $("#diseaseInput").value = diseaseIdsToInputText(state.diseaseSelectedIds);
      renderDiseaseAnalysis();
    });
  }

  const disPathTabs = $("#diseasePathwayCatTabs");
  if (disPathTabs) {
    disPathTabs.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-dcat]");
      if (!btn) return;
      state.diseasePathwayCat = btn.dataset.dcat;
      $$("#diseasePathwayCatTabs button").forEach((b) => b.classList.toggle("active", b === btn));
      renderDiseaseAnalysis();
    });
  }

  const sendDisGenes = $("#sendDiseaseGenesBtn");
  if (sendDisGenes) {
    sendDisGenes.addEventListener("click", () => {
      const targets = getTargetsForDiseases(state.diseaseSelectedIds, state.diseaseGeneSource, state.diseaseOtMinScore);
      if (targets.length < 2) return toast("所选疾病关联靶点不足 2 个，无法运行 GO/KEGG。");
      sendGenesToLiveEnrichment(targets, `疾病分析（${state.diseaseSelectedIds.length} 种疾病）`);
    });
  }

  $("#exportDiseaseSvg")?.addEventListener("click", () => exportCustomSvg("#diseaseNetworkSvg", "tcm-disease-network.svg"));
  $("#exportDiseasePng")?.addEventListener("click", () => exportCustomPng("#diseaseNetworkSvg", "tcm-disease-network.png"));
  $("#exportDiseaseCsv")?.addEventListener("click", () => exportCustomEdgesCsv(state.diseaseFullNetwork, "tcm-disease-network-edges.csv"));
  $("#exportDiseaseJson")?.addEventListener("click", exportDiseaseAnalysisJson);

  // --- Formula × Disease Correspondence events ---
  $("#fdAutoMatchBtn")?.addEventListener("click", () => {
    state.fdCustomLocked = false;
    applyRecommendedDiseasesForFormula();
    renderFormulaDiseaseAnalysis();
    toast("已按当前处方主治自动推荐适配疾病。");
  });

  $("#fdAnalyzeBtn")?.addEventListener("click", () => {
    const res = resolveDiseaseInput($("#fdDiseaseInput").value);
    state.fdSelectedIds = res.ids;
    state.fdMissingTerms = res.missing;
    state.fdCustomLocked = true;
    state.fdAutoReason = `已采用手动限定的 ${res.ids.length} 种目标疾病`;
    renderFormulaDiseaseAnalysis();
    toast("处方-疾病对应分析已更新。");
  });

  $("#fdTogglePickerBtn")?.addEventListener("click", () => {
    state.fdPickerOpen = !state.fdPickerOpen;
    $("#fdDiseasePickerBox").classList.toggle("is-hidden", !state.fdPickerOpen);
    if (state.fdPickerOpen) renderDiseasePickerGrid("#fdDiseasePickerGrid", state.fdSelectedIds, state.fdPickerQuery, "fd");
  });

  $("#fdDiseasePickerSearch")?.addEventListener("input", (event) => {
    state.fdPickerQuery = event.target.value.trim();
    renderDiseasePickerGrid("#fdDiseasePickerGrid", state.fdSelectedIds, state.fdPickerQuery, "fd");
  });

  $("#fdDiseasePickerGrid")?.addEventListener("change", (event) => {
    const chk = event.target.closest("[data-dis-pick]");
    if (!chk) return;
    const did = chk.dataset.disPick;
    if (chk.checked) {
      if (!state.fdSelectedIds.includes(did)) state.fdSelectedIds.push(did);
    } else {
      state.fdSelectedIds = state.fdSelectedIds.filter((id) => id !== did);
    }
    state.fdCustomLocked = true;
    state.fdMissingTerms = [];
    state.fdAutoReason = `已从全库手动勾选 ${state.fdSelectedIds.length} 种目标疾病`;
    $("#fdDiseaseInput").value = diseaseIdsToInputText(state.fdSelectedIds);
    renderFormulaDiseaseAnalysis();
  });

  $("#fdLayoutSelect")?.addEventListener("change", (event) => {
    state.fdLayout = event.target.value;
    renderFormulaDiseaseAnalysis();
  });

  $("#fdDirectFallbackCheck")?.addEventListener("change", (event) => {
    state.fdDirectFallback = event.target.checked;
    renderFormulaDiseaseAnalysis();
  });

  $("#fdPathwayCatTabs")?.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-fdcat]");
    if (!btn) return;
    state.fdPathwayCat = btn.dataset.fdcat;
    $$("#fdPathwayCatTabs button").forEach((b) => b.classList.toggle("active", b === btn));
    renderFormulaDiseaseAnalysis();
  });

  $("#diseaseGeneSource")?.addEventListener("change", (event) => {
    state.diseaseGeneSource = event.target.value;
    renderDiseaseAnalysis();
  });

  $("#diseaseOtMinScore")?.addEventListener("change", async (event) => {
    const val = Number(event.target.value) || 0.25;
    state.diseaseOtMinScore = val;
    if (val < 0.25 && state.diseaseGeneSource !== "tcmsp") {
      const ok = await hydrateOpenTargetsFullForDiseases(state.diseaseSelectedIds, "disease");
      if (!ok) {
        state.diseaseOtMinScore = 0.25;
        event.target.value = "0.25";
        toast("离线/网络受限无法实时拉取 0.15 完整基因，已回退至无偏静态口径 OT ≥ 0.25。");
      }
    }
    renderDiseaseAnalysis();
  });

  $("#diseaseOtHydrateBtn")?.addEventListener("click", () => {
    hydrateOpenTargetsFullForDiseases(state.diseaseSelectedIds, "disease");
  });

  $("#otLiveDiseaseBtn")?.addEventListener("click", () => {
    searchOpenTargetsLive($("#otLiveDiseaseQuery")?.value, "disease");
  });

  $("#otLiveDiseaseQuery")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") searchOpenTargetsLive(event.target.value, "disease");
  });

  $("#fdGeneSource")?.addEventListener("change", (event) => {
    state.fdGeneSource = event.target.value;
    renderFormulaDiseaseAnalysis();
  });

  $("#fdOtMinScore")?.addEventListener("change", async (event) => {
    const val = Number(event.target.value) || 0.25;
    state.fdOtMinScore = val;
    if (val < 0.25 && state.fdGeneSource !== "tcmsp") {
      const ok = await hydrateOpenTargetsFullForDiseases(state.fdSelectedIds, "fd");
      if (!ok) {
        state.fdOtMinScore = 0.25;
        event.target.value = "0.25";
        toast("离线/网络受限无法实时拉取 0.15 完整基因，已回退至无偏静态口径 OT ≥ 0.25。");
      }
    }
    renderFormulaDiseaseAnalysis();
  });

  $("#fdOtHydrateBtn")?.addEventListener("click", () => {
    hydrateOpenTargetsFullForDiseases(state.fdSelectedIds, "fd");
  });

  $("#fdOtLiveBtn")?.addEventListener("click", () => {
    searchOpenTargetsLive($("#fdOtLiveQuery")?.value, "fd");
  });

  $("#fdOtLiveQuery")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") searchOpenTargetsLive(event.target.value, "fd");
  });

  $("#fdSendSharedGenesBtn")?.addEventListener("click", () => {
    const shared = state.fdResult?.sharedTargets || [];
    if (shared.length < 2) return toast("交集靶点不足 2 个，无法运行 GO/KEGG。");
    sendGenesToLiveEnrichment(shared, `处方-疾病交集（${activeFormulaLabel()} ∩ ${state.fdSelectedIds.length} 种疾病）`);
  });

  $("#exportFdVennSvg")?.addEventListener("click", exportFdVennSvg);
  $("#exportFdVennSvgTop")?.addEventListener("click", exportFdVennSvg);
  $("#exportFdVennPng")?.addEventListener("click", exportFdVennPng);
  $("#exportFdVennPngTop")?.addEventListener("click", exportFdVennPng);
  $("#exportFdSvg")?.addEventListener("click", () => exportCustomSvg("#fdNetworkSvg", "tcm-formula-disease-network.svg"));
  $("#exportFdPng")?.addEventListener("click", () => exportCustomPng("#fdNetworkSvg", "tcm-formula-disease-network.png"));
  $("#exportFdGraphml")?.addEventListener("click", () => exportCustomGraphml(state.fdFullNetwork, "tcm-formula-disease-network.graphml"));
  $("#exportFdCsv")?.addEventListener("click", () => exportCustomEdgesCsv(state.fdFullNetwork, "tcm-formula-disease-edges.csv"));
  $("#exportFdMd")?.addEventListener("click", exportFormulaDiseaseMarkdown);
}

async function hydrateOpenTargetsFullForDiseases(diseaseIds, scope = "disease") {
  const targetsToFetch = (diseaseIds || [])
    .map((did) => {
      const d = diseasesById[did];
      const efo = d?.externalIds?.OpenTargets || db.diseaseGenes?.byDisease?.[did]?.efo;
      return efo && !state.otHydratedDiseases.has(did) ? { did, efo, label: d?.cn || d?.name || did } : null;
    })
    .filter(Boolean);

  if (!targetsToFetch.length) {
    const anyHydrated = (diseaseIds || []).some((did) => state.otHydratedDiseases.has(did));
    if (anyHydrated) toast("当前所选 Open Targets 疾病已完成实时全量拉取（无 Top 120 截断）。");
    else toast("当前所选疾病暂无可实时拉取的 Open Targets MONDO/EFO 映射。");
    return anyHydrated;
  }

  const btn = $(scope === "fd" ? "#fdOtHydrateBtn" : "#diseaseOtHydrateBtn");
  const prevText = btn ? btn.textContent : "实时全量拉取 OT";
  if (btn) { btn.disabled = true; btn.textContent = `实时拉取中 (0/${targetsToFetch.length})…`; }

  const OT_API = "https://api.platform.opentargets.org/api/v4/graphql";
  const QUERY = `query($id:String!){ disease(efoId:$id) { id name associatedTargets(page:{index:0,size:1000}) { count rows { score target { approvedSymbol approvedName } } } } }`;
  let done = 0;
  let success = 0;

  try {
    const fetchOne = async ({ did, efo }) => {
      const resp = await fetch(OT_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: QUERY, variables: { id: efo } })
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const dis = (await resp.json())?.data?.disease;
      if (!dis?.associatedTargets) return;
      const rows = (dis.associatedTargets.rows || [])
        .filter((r) => r.target?.approvedSymbol && Number(r.score) >= 0.15)
        .map((r) => [r.target.approvedSymbol, Math.round(Number(r.score) * 100) / 100, r.target.approvedName || r.target.approvedSymbol]);

      db.diseaseGenes ||= { genes: {}, byDisease: {} };
      db.diseaseGenes.byDisease[did] = {
        efo: dis.id,
        total: dis.associatedTargets.count || rows.length,
        hydrated: true,
        g: rows.map(([sym, sc]) => [sym, sc])
      };
      for (const [sym, , gname] of rows) {
        if (!db.diseaseGenes.genes[sym]) {
          const knownP = keggPathwaysBySymbol.get(sym) || [];
          db.diseaseGenes.genes[sym] = { n: gname, ...(knownP.length ? { p: knownP } : {}) };
        }
      }
      const dObj = diseasesById[did];
      if (dObj) {
        dObj.otBgCount = rows.length;
        dObj.otTotal = dis.associatedTargets.count || rows.length;
        dObj.otHydrated = true;
      }
      state.otHydratedDiseases.add(did);
      success += 1;
    };

    // Bounded concurrency = 4 to keep browser snappy
    let cursor = 0;
    const workers = Array.from({ length: Math.min(4, targetsToFetch.length) }, async () => {
      while (cursor < targetsToFetch.length) {
        const item = targetsToFetch[cursor++];
        try {
          await fetchOne(item);
        } catch (err) {
          console.warn("OT full hydrate failed for", item.did, err);
        }
        done += 1;
        if (btn) btn.textContent = `实时拉取中 (${done}/${targetsToFetch.length})…`;
      }
    });
    await Promise.all(workers);

    // Refresh total known human gene universe size after hydration
    const geneSet = new Set(db.targets.map((t) => t.symbol));
    for (const sym of Object.keys(db.diseaseGenes?.genes || {})) geneSet.add(sym);
    allKnownHumanGenesCount = Math.max(allKnownHumanGenesCount, geneSet.size);

    if (success > 0) {
      if (scope === "fd") {
        state.fdGeneSource = "all";
        if ($("#fdGeneSource")) $("#fdGeneSource").value = "all";
      } else {
        state.diseaseGeneSource = "all";
        if ($("#diseaseGeneSource")) $("#diseaseGeneSource").value = "all";
      }
      renderDiseaseAnalysis();
      renderFormulaDiseaseAnalysis();
      toast(`已实时全量拉取 ${success}/${targetsToFetch.length} 种疾病的 Open Targets 基因（最多 Top 1000/病，已解除 Top 120 截断）。`);
      return true;
    }
    toast("实时全量拉取 Open Targets 失败，请检查网络连接。");
    return false;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevText;
    }
  }
}

async function searchOpenTargetsLive(rawQuery, scope = "disease") {
  const q = String(rawQuery || "").trim();
  if (!q) return toast("请先输入英文疾病关键词（如 sepsis, pulmonary fibrosis）。");
  const btn = $(scope === "fd" ? "#fdOtLiveBtn" : "#otLiveDiseaseBtn");
  if (btn) { btn.disabled = true; btn.textContent = "检索中…"; }
  try {
    const OT_API = "https://api.platform.opentargets.org/api/v4/graphql";
    const sResp = await fetch(OT_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `query($q:String!){ search(queryString:$q, entityNames:["disease"], page:{index:0,size:3}) { hits { id name } } }`,
        variables: { q }
      })
    });
    if (!sResp.ok) throw new Error(`HTTP ${sResp.status}`);
    const sJson = await sResp.json();
    const hit = sJson?.data?.search?.hits?.[0];
    if (!hit) {
      toast(`Open Targets 未检索到「${q}」对应疾病，请尝试标准英文病名。`);
      return;
    }
    const dResp = await fetch(OT_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `query($id:String!){ disease(efoId:$id) { id name associatedTargets(page:{index:0,size:1000}) { count rows { score target { approvedSymbol approvedName } } } } }`,
        variables: { id: hit.id }
      })
    });
    if (!dResp.ok) throw new Error(`HTTP ${dResp.status}`);
    const dis = (await dResp.json())?.data?.disease;
    if (!dis) throw new Error("未返回疾病靶点详情");

    const rows = (dis.associatedTargets?.rows || [])
      .filter((r) => r.target?.approvedSymbol && Number(r.score) >= 0.15)
      .map((r) => [r.target.approvedSymbol, Math.round(Number(r.score) * 100) / 100, r.target.approvedName || r.target.approvedSymbol]);

    const liveId = `ot_live:${dis.id}`;
    db.diseaseGenes ||= { genes: {}, byDisease: {} };
    db.diseaseGenes.byDisease[liveId] = {
      efo: dis.id,
      total: dis.associatedTargets?.count || rows.length,
      hydrated: true,
      g: rows.map(([sym, sc]) => [sym, sc])
    };
    state.otHydratedDiseases.add(liveId);
    rows.forEach(([sym, , gname]) => {
      if (!db.diseaseGenes.genes[sym]) {
        const knownP = keggPathwaysBySymbol.get(sym) || [];
        db.diseaseGenes.genes[sym] = { n: gname, ...(knownP.length ? { p: knownP } : {}) };
      }
    });

    let disObj = diseasesById[liveId];
    if (!disObj) {
      disObj = {
        id: liveId,
        name: dis.name,
        cn: `${dis.name} [OT实时]`,
        bilingual: false,
        bgCount: rows.length,
        tcmspBgCount: 0,
        otBgCount: rows.length,
        otTotal: dis.associatedTargets?.count || rows.length,
        externalIds: { OpenTargets: dis.id },
        liveOpenTargets: true
      };
      db.diseases.unshift(disObj);
      diseasesById[liveId] = disObj;
    }

    if (scope === "fd") {
      if (!state.fdSelectedIds.includes(liveId)) state.fdSelectedIds.push(liveId);
      state.fdCustomLocked = true;
      state.fdGeneSource = "all";
      if ($("#fdGeneSource")) $("#fdGeneSource").value = "all";
      state.fdAutoReason = `已实时加入 Open Targets 疾病「${dis.name}」（${dis.id}，共 ${rows.length} 个高置信基因）`;
      if ($("#fdDiseaseInput")) $("#fdDiseaseInput").value = diseaseIdsToInputText(state.fdSelectedIds);
      renderFormulaDiseaseAnalysis();
    } else {
      if (!state.diseaseSelectedIds.includes(liveId)) state.diseaseSelectedIds.push(liveId);
      state.diseaseGeneSource = "all";
      if ($("#diseaseGeneSource")) $("#diseaseGeneSource").value = "all";
      if ($("#diseaseInput")) $("#diseaseInput").value = diseaseIdsToInputText(state.diseaseSelectedIds);
      renderDiseaseAnalysis();
    }
    toast(`已实时载入 Open Targets 疾病「${dis.name}」（${rows.length} 个基因，全库 ${dis.associatedTargets?.count || rows.length} 个）。`);
  } catch (err) {
    toast(`Open Targets 实时检索失败：${err.message}`);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = scope === "fd" ? "实时查 Open Targets 并加入" : "实时查 Open Targets";
    }
  }
}

function sendGenesToLiveEnrichment(targetObjects, label) {
  const genes = targetObjects.map((t) => ({
    symbol: t.symbol,
    name: t.name,
    score: t.score ?? null,
    compounds: (t.compoundIds || []).map((id) => compoundsById[id]?.name).filter(Boolean),
    herbs: t.herbNames || []
  })).filter((g) => g.symbol);
  state.customEnrichGenes = { label, genes };
  state.visualTab = "enrichment";
  $$("#visualTabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === "enrichment"));
  renderEnrichment();
  $("#visuals")?.scrollIntoView({ behavior: "smooth", block: "start" });
  toast(`已将 ${genes.length} 个基因送入「GO / KEGG 实时」富集面板。`);
}

function renderDiseasePickerGrid(gridSelector, selectedIds, query, scope) {
  const grid = $(gridSelector);
  if (!grid) return;
  const q = String(query || "").toLowerCase();
  const pickedSet = new Set(selectedIds);
  const rows = db.diseases
    .filter((d) => !q || `${d.cn} ${d.name} ${d.id} ${d.externalIds?.OpenTargets || ""}`.toLowerCase().includes(q))
    .slice(0, 120);
  grid.innerHTML = rows.map((d) => {
    const checked = pickedSet.has(d.id);
    const meta = d.otBgCount
      ? `合并 ${d.bgCount} 靶点（TCMSP ${d.tcmspBgCount || 0} + OT ${d.otBgCount}）`
      : `TCMSP/TTD ${d.bgCount || 0} 靶点`;
    return `
      <label class="pathway-option ${checked ? "checked" : ""}">
        <input type="checkbox" data-dis-pick="${escapeHtml(d.id)}" data-scope="${scope}" ${checked ? "checked" : ""} />
        <span>
          <strong>${escapeHtml(formatDiseaseLabel(d))}</strong>
          <br><small>${escapeHtml(meta)}</small>
        </span>
      </label>
    `;
  }).join("") || `<p class="hint-row">没有匹配搜索词的疾病。</p>`;
}

function getTargetsForDiseases(diseaseIds, sourceMode = "all", otMinScore = 0.25) {
  const disSet = new Set(diseaseIds);
  const bySym = new Map();

  // 1) TCMSP / TTD disease-target annotations
  for (const t of db.targets) {
    const matchedDis = (t.diseases || []).filter((did) => disSet.has(did));
    if (!matchedDis.length) continue;
    bySym.set(t.symbol, {
      ...t,
      matchedDiseaseIds: [...matchedDis],
      matchedDiseaseNames: matchedDis.map((did) => diseasesById[did]?.cn || diseasesById[did]?.name).filter(Boolean),
      geneSources: ["TCMSP/TTD"],
      otScore: null,
      inTcmUniverse: true
    });
  }

  // 2) Open Targets high-confidence human disease genes (when sourceMode === "all")
  // Unbiased guard: static prebuild only contains unbiased score >= 0.25 Top 120 genes;
  // full >= 0.15 / Top 1000 lists are used once hydrated live via Open Targets API.
  if (sourceMode !== "tcmsp" && db.diseaseGenes?.byDisease) {
    const genesDict = db.diseaseGenes.genes || {};
    for (const did of diseaseIds) {
      const otEntry = db.diseaseGenes.byDisease[did];
      if (!otEntry?.g?.length) continue;
      const isHydrated = Boolean(otEntry.hydrated) || state.otHydratedDiseases.has(did);
      const effectiveMin = isHydrated ? otMinScore : Math.max(0.25, otMinScore);
      const dLabel = diseasesById[did]?.cn || diseasesById[did]?.name || did;
      for (const [sym, score] of otEntry.g) {
        if (Number(score) < effectiveMin) continue;
        let rec = bySym.get(sym);
        if (!rec) {
          const tcmT = targetsBySymbol.get(sym);
          const otMeta = genesDict[sym];
          const pIds = tcmT?.pathways || otMeta?.p || keggPathwaysBySymbol.get(sym) || [];
          rec = {
            id: tcmT ? tcmT.id : `ot:${sym}`,
            symbol: sym,
            name: tcmT?.name || otMeta?.n || sym,
            pathways: pIds,
            diseases: tcmT?.diseases || [],
            externalIds: tcmT?.externalIds || {},
            matchedDiseaseIds: [did],
            matchedDiseaseNames: [dLabel],
            geneSources: ["Open Targets"],
            otScore: Number(score),
            inTcmUniverse: Boolean(tcmT)
          };
          bySym.set(sym, rec);
        } else {
          if (!rec.matchedDiseaseIds.includes(did)) {
            rec.matchedDiseaseIds.push(did);
            rec.matchedDiseaseNames.push(dLabel);
          }
          if (!rec.geneSources.includes("Open Targets")) rec.geneSources.push("Open Targets");
          if (rec.otScore === null || Number(score) > rec.otScore) rec.otScore = Number(score);
        }
      }
    }
  }

  return [...bySym.values()].sort(
    (a, b) =>
      b.matchedDiseaseIds.length - a.matchedDiseaseIds.length ||
      (b.otScore ?? 0) - (a.otScore ?? 0) ||
      (b.inTcmUniverse ? 1 : 0) - (a.inTcmUniverse ? 1 : 0) ||
      a.symbol.localeCompare(b.symbol)
  );
}

function enrichKeggPathwaysForTargetSet(targetList, categoryFilter = "signaling", limit = 10, useExtendedBg = false) {
  const bgCountMap = new Map();
  let N = 1;
  if (useExtendedBg) {
    const seenBg = new Set();
    for (const t of db.targets) {
      if ((t.pathways || []).length) {
        seenBg.add(t.symbol);
        for (const pid of t.pathways) bgCountMap.set(pid, (bgCountMap.get(pid) || 0) + 1);
      }
    }
    for (const [sym, meta] of Object.entries(db.diseaseGenes?.genes || {})) {
      if (!seenBg.has(sym) && (meta?.p || []).length) {
        seenBg.add(sym);
        for (const pid of meta.p) bgCountMap.set(pid, (bgCountMap.get(pid) || 0) + 1);
      }
    }
    N = Math.max(1, seenBg.size);
  } else {
    const keggBgTargets = db.targets.filter((t) => (t.pathways || []).length > 0);
    N = Math.max(1, keggBgTargets.length);
    for (const t of keggBgTargets) {
      for (const pid of t.pathways || []) bgCountMap.set(pid, (bgCountMap.get(pid) || 0) + 1);
    }
  }

  const annotatedQuery = targetList.filter((t) => (t.pathways || []).length > 0);
  const n = annotatedQuery.length;
  const pMap = new Map();
  for (const t of annotatedQuery) {
    for (const pid of t.pathways || []) {
      if (!pMap.has(pid)) pMap.set(pid, { targets: [], herbs: new Set(), diseases: new Set() });
      const rec = pMap.get(pid);
      rec.targets.push(t.symbol);
      (t.herbNames || []).forEach((hn) => rec.herbs.add(hn));
      (t.matchedDiseaseNames || []).forEach((dn) => rec.diseases.add(dn));
    }
  }

  const all = [...pMap.entries()]
    .map(([pid, rec]) => {
      const p = pathwaysById[pid];
      if (!p) return null;
      const k = rec.targets.length;
      const K = Math.max(k, bgCountMap.get(pid) || p.bgCount || k);
      const pValue = hypergeomPval(k, K, n, N);
      const expected = (n * K) / N;
      const fold = expected > 0 ? k / expected : 0;
      return {
        ...p,
        label: formatPathwayLabel(p),
        hits: k,
        bgCount: K,
        fold,
        pValue,
        targets: rec.targets,
        herbs: [...rec.herbs],
        diseases: [...rec.diseases]
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.pValue - b.pValue || b.fold - a.fold || b.hits - a.hits);

  let minQ = 1;
  for (let i = all.length - 1; i >= 0; i -= 1) {
    const q = Math.min(minQ, (all[i].pValue * all.length) / (i + 1));
    minQ = q;
    all[i].fdr = Math.min(1, q);
  }

  const catFiltered = all.filter((p) => pathwayMatchesCategory(p, categoryFilter));
  const multiHit = catFiltered.filter((p) => p.hits >= 2);
  const chosen = multiHit.length ? multiHit : (catFiltered.length ? catFiltered : all);
  return { all, filtered: chosen, top: chosen.slice(0, limit), universeN: N, queryN: n };
}

// Generic reusable SVG network renderer for Disease Analysis & Formula-Disease Correspondence
function renderGraphIntoSvg(svgSelector, detailSelector, networkObj, fullNetworkObj, columns, xFractions) {
  const svg = $(svgSelector);
  if (!svg) return;
  const width = Math.max(820, svg.clientWidth || 920);
  const grouped = Object.fromEntries(columns.map((type) => [type, networkObj.nodes.filter((n) => n.type === type)]));
  const maxCol = Math.max(1, ...columns.map((c) => grouped[c].length));
  const height = Math.max(460, maxCol * 28 + 64);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.style.height = `${height}px`;

  const xMap = Object.fromEntries(columns.map((c, idx) => [c, Math.round(width * xFractions[idx])]));
  const positions = new Map();
  const labelMap = new Map(networkObj.nodes.map((n) => [n.key, n.data?.label || n.data?.cn || n.data?.name || n.label]));

  columns.forEach((type) => {
    const list = grouped[type];
    const step = (height - 48) / (list.length + 1);
    list.forEach((node, idx) => {
      positions.set(node.key, { x: xMap[type], y: 24 + step * (idx + 1) });
    });
  });

  const lastCol = columns[columns.length - 1];
  const edgeMarkup = networkObj.edges.map((edge) => {
    const a = positions.get(edge.source);
    const b = positions.get(edge.target);
    if (!a || !b) return "";
    const mid = (a.x + b.x) / 2;
    let cls = "edge";
    let styleAttr = "";
    let tip = `${labelMap.get(edge.source) || edge.source} → ${labelMap.get(edge.target) || edge.target}`;
    if (edge.label === "shared_targets") {
      cls = "edge edge-pd";
      const sw = (1.35 + Math.min(3.5, ((Number(edge.score) || 1) - 1) * 0.95)).toFixed(2);
      styleAttr = ` style="stroke-width:${sw}"`;
      tip += `：共享 ${edge.score} 个交集靶点 (${(edge.sharedTargets || []).join(", ")})`;
    } else if (edge.direct) {
      cls = "edge edge-direct";
      tip += "（直连共享靶点，未经过当前展示通路）";
    } else if (edge.label === "targets" && edge.score) {
      tip += `（置信度 ${edge.score}）`;
    }
    return `<path class="${cls}" data-source="${escapeHtml(edge.source)}" data-target="${escapeHtml(edge.target)}" d="M${a.x},${a.y} C${mid},${a.y} ${mid},${b.y} ${b.x},${b.y}"${styleAttr}><title>${escapeHtml(tip)}</title></path>`;
  }).join("");

  const nodeMarkup = networkObj.nodes.map((node) => {
    const pos = positions.get(node.key);
    const fill = nodeColor(node.type);
    const isRightmost = node.type === lastCol;
    const textX = isRightmost ? -12 : 12;
    const anchor = isRightmost ? "end" : "start";
    return `
      <g class="node" data-key="${escapeHtml(node.key)}" transform="translate(${pos.x},${pos.y})" tabindex="0">
        <circle r="7.5" fill="${fill}"></circle>
        <text x="${textX}" y="4" text-anchor="${anchor}">${escapeHtml(node.label)}</text>
      </g>
    `;
  }).join("");

  svg.innerHTML = networkObj.nodes.length
    ? `<g class="edges-layer">${edgeMarkup}</g><g class="nodes-layer">${nodeMarkup}</g>`
    : `<text x="28" y="60" fill="#64706a" font-size="14">当前筛选条件下暂无可绘制的关联节点，请调整疾病选择或筛选阈值。</text>`;

  const highlightLocal = (activeKey) => {
    if (!activeKey) {
      svg.querySelectorAll(".edge").forEach((el) => el.classList.remove("is-dim", "is-active"));
      svg.querySelectorAll(".node").forEach((el) => el.classList.remove("is-dim", "is-selected"));
      return;
    }
    const nbrs = new Set([activeKey]);
    svg.querySelectorAll(".edge").forEach((el) => {
      const hit = el.dataset.source === activeKey || el.dataset.target === activeKey;
      el.classList.toggle("is-active", hit);
      el.classList.toggle("is-dim", !hit);
      if (hit) { nbrs.add(el.dataset.source); nbrs.add(el.dataset.target); }
    });
    svg.querySelectorAll(".node").forEach((el) => {
      el.classList.toggle("is-selected", el.dataset.key === activeKey);
      el.classList.toggle("is-dim", !nbrs.has(el.dataset.key));
    });
  };

  svg.onclick = (event) => {
    if (!event.target.closest(".node")) highlightLocal(null);
  };

  svg.querySelectorAll(".node").forEach((el) => {
    const onPick = (event) => {
      event.stopPropagation();
      highlightLocal(el.dataset.key);
      renderGenericNodeDetails(el.dataset.key, detailSelector, networkObj, fullNetworkObj);
    };
    el.addEventListener("click", onPick);
    el.addEventListener("keydown", (event) => { if (event.key === "Enter") onPick(event); });
  });
}

function renderGenericNodeDetails(key, detailSelector, networkObj, fullNetworkObj) {
  const el = $(detailSelector);
  if (!el) return;
  const node = networkObj.nodes.find((n) => n.key === key) || fullNetworkObj.nodes.find((n) => n.key === key);
  if (!node) return;
  // Temporarily delegate to existing detail builder by rendering into target container
  const prevNet = state.network;
  const prevFull = state.fullNetwork;
  state.network = networkObj;
  state.fullNetwork = fullNetworkObj;
  const mainDetail = $("#nodeDetails");
  const savedHtml = mainDetail ? mainDetail.innerHTML : "";
  renderNodeDetails(key);
  const rendered = mainDetail ? mainDetail.innerHTML : "";
  if (mainDetail && detailSelector !== "#nodeDetails") mainDetail.innerHTML = savedHtml;
  state.network = prevNet;
  state.fullNetwork = prevFull;
  el.innerHTML = rendered;
}

// ============================================================================
// Module A: Disease Analysis Renderer
// ============================================================================

function renderDiseaseAnalysis() {
  const chipsEl = $("#matchedDiseases");
  if (!chipsEl) return;

  const selectedDis = state.diseaseSelectedIds.map((id) => diseasesById[id]).filter(Boolean);
  chipsEl.innerHTML = [
    ...selectedDis.map((d) => `<span class="chip">${escapeHtml(formatDiseaseLabel(d))} (${d.bgCount})</span>`),
    ...state.diseaseMissingTerms.map((term) => `<span class="chip missing">未匹配：${escapeHtml(term)}</span>`)
  ].join("") || `<span class="hint-row">请输入或勾选至少一种疾病。</span>`;

  if (state.diseasePickerOpen) {
    renderDiseasePickerGrid("#diseasePickerGrid", state.diseaseSelectedIds, state.diseasePickerQuery, "disease");
  }

  const disTargets = getTargetsForDiseases(state.diseaseSelectedIds, state.diseaseGeneSource, state.diseaseOtMinScore);
  const pEnrich = enrichKeggPathwaysForTargetSet(disTargets, state.diseasePathwayCat, 10, state.diseaseGeneSource !== "tcmsp");
  const otCnt = disTargets.filter((t) => (t.geneSources || []).includes("Open Targets")).length;
  const otDisTotal = state.diseaseSelectedIds.filter((did) => db.diseaseGenes?.byDisease?.[did]?.efo).length;
  const hydratedCnt = state.diseaseSelectedIds.filter((did) => state.otHydratedDiseases.has(did)).length;
  const otModeTag = hydratedCnt > 0 && hydratedCnt >= otDisTotal
    ? `OT 实时全量 ≥${state.diseaseOtMinScore}`
    : hydratedCnt > 0
      ? `OT 混合(${hydratedCnt}实时/${otDisTotal - hydratedCnt}静态) ≥${state.diseaseOtMinScore}`
      : `OT 静态 Top120 ≥${Math.max(0.25, state.diseaseOtMinScore)}`;
  const srcDesc = state.diseaseGeneSource === "tcmsp" ? "仅 TCMSP/TTD" : `TCMSP + ${otModeTag}`;

  $("#diseaseTargetsSummary").textContent = selectedDis.length
    ? `已匹配 ${selectedDis.length} 种疾病（口径：${srcDesc}），共关联 ${disTargets.length} 个人类 HGNC 标准化靶点（含 Open Targets ${otCnt} 个，其中 ${pEnrich.queryN} 个具 KEGG 注释、覆盖 ${pEnrich.all.length} 条通路）。`
    : "请先输入或勾选目标疾病。";

  const shownT = disTargets.slice(0, 32);
  $("#diseaseTargetChips").innerHTML = [
    ...shownT.map((t) => `<span class="chip" title="关联疾病：${escapeHtml(t.matchedDiseaseNames.join("、"))}">${escapeHtml(t.symbol)}${t.matchedDiseaseIds.length > 1 ? ` ×${t.matchedDiseaseIds.length}` : ""}</span>`),
    ...(disTargets.length > shownT.length ? [`<span class="chip missing">+${disTargets.length - shownT.length} 个其余靶点</span>`] : [])
  ].join("") || `<span class="hint-row">暂无关联靶点。</span>`;

  const maxLogP = Math.max(1, ...pEnrich.top.map((p) => log10p(p.pValue)));
  $("#diseasePathwayBars").innerHTML = pEnrich.top.map((p) => {
    const pct = Math.min(100, (log10p(p.pValue) / maxLogP) * 100);
    return `
      <div class="disease-bar pathway-bar">
        <strong>${escapeHtml(p.kegg)} · ${escapeHtml(p.cn || p.name)}</strong>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <span>${p.hits}/${p.bgCount} 靶点 · ${p.fold.toFixed(2)}x · p=${formatP(p.pValue)}</span>
      </div>
    `;
  }).join("") || `<p class="hint-row">暂无命中 KEGG 通路。</p>`;

  // Build 3-layer network: Disease -> Target -> Pathway
  const fullNodes = [];
  const fullEdges = [];
  const fnSet = new Set();
  const addF = (n) => { if (!fnSet.has(n.key)) { fnSet.add(n.key); fullNodes.push(n); } };

  const targetSymMap = new Map(disTargets.map((t) => [t.id, t]));
  selectedDis.forEach((d) => {
    const dTargets = disTargets.filter((t) => t.matchedDiseaseIds.includes(d.id));
    addF({
      key: `disease:${d.id}`, id: d.id, type: "disease", label: truncateText(d.cn || d.name, 20),
      data: { ...d, label: formatDiseaseLabel(d), diseaseOnly: true, hits: dTargets.length, targets: dTargets.map((t) => t.symbol), herbs: [] }
    });
  });
  disTargets.forEach((t) => {
    addF({ key: `target:${t.id}`, id: t.id, type: "target", label: t.symbol, data: { ...t, diseaseOnly: true, score: null, herbNames: [], compoundIds: [] } });
    t.matchedDiseaseIds.forEach((did) => {
      fullEdges.push({ source: `disease:${did}`, target: `target:${t.id}`, label: "disease_target", score: "" });
    });
  });
  pEnrich.all.forEach((p) => {
    addF({ key: `pathway:${p.id}`, id: p.id, type: "pathway", label: truncateText(p.cn || p.name, 18), data: { ...p, diseaseOnly: true } });
  });
  disTargets.forEach((t) => {
    (t.pathways || []).forEach((pid) => {
      if (!fnSet.has(`pathway:${pid}`)) return;
      fullEdges.push({ source: `target:${t.id}`, target: `pathway:${pid}`, label: "enriched", score: "" });
    });
  });
  state.diseaseFullNetwork = { nodes: fullNodes, edges: fullEdges };

  // Core 3-layer display network (all selected diseases -> Top 22 targets -> Top 10 KEGG pathways)
  const topPaths = pEnrich.top;
  const topPathSet = new Set(topPaths.map((p) => p.id));
  const rankedDisTargets = [...disTargets].sort((a, b) => {
    const aP = (a.pathways || []).some((pid) => topPathSet.has(pid)) ? 1 : 0;
    const bP = (b.pathways || []).some((pid) => topPathSet.has(pid)) ? 1 : 0;
    return bP - aP || b.matchedDiseaseIds.length - a.matchedDiseaseIds.length;
  });
  const topT = rankedDisTargets.slice(0, 22);
  const topTSet = new Set(topT.map((t) => t.id));

  const nodes = [];
  const edges = [];
  const nSet = new Set();
  const addN = (n) => { if (!nSet.has(n.key)) { nSet.add(n.key); nodes.push(n); } };

  selectedDis.forEach((d) => {
    const dTargets = disTargets.filter((t) => t.matchedDiseaseIds.includes(d.id));
    const dSymSet = new Set(dTargets.map((t) => t.symbol));
    const linkedPathways = topPaths
      .map((p) => ({ id: p.id, kegg: p.kegg, label: p.cn || p.name, shared: (p.targets || []).filter((s) => dSymSet.has(s)) }))
      .filter((x) => x.shared.length > 0)
      .sort((a, b) => b.shared.length - a.shared.length);
    addN({
      key: `disease:${d.id}`, id: d.id, type: "disease", label: truncateText(d.cn || d.name, 18),
      data: { ...d, label: formatDiseaseLabel(d), diseaseOnly: true, hits: dTargets.length, targets: dTargets.map((t) => t.symbol), herbs: [], linkedPathways }
    });
  });
  topT.forEach((t) => {
    addN({ key: `target:${t.id}`, id: t.id, type: "target", label: t.symbol, data: { ...t, diseaseOnly: true, score: null, herbNames: [], compoundIds: [] } });
    t.matchedDiseaseIds.forEach((did) => {
      if (nSet.has(`disease:${did}`)) edges.push({ source: `disease:${did}`, target: `target:${t.id}`, label: "disease_target", score: "" });
    });
  });
  topPaths.forEach((p) => {
    const pSet = new Set(p.targets || []);
    const linkedDiseases = selectedDis
      .map((d) => {
        const dSyms = disTargets.filter((t) => t.matchedDiseaseIds.includes(d.id)).map((t) => t.symbol);
        const shared = dSyms.filter((s) => pSet.has(s));
        return { id: d.id, label: d.cn || d.name, shared };
      })
      .filter((x) => x.shared.length > 0)
      .sort((a, b) => b.shared.length - a.shared.length);
    addN({ key: `pathway:${p.id}`, id: p.id, type: "pathway", label: truncateText(p.cn || p.name, 18), data: { ...p, diseaseOnly: true, linkedDiseases } });
  });
  topT.forEach((t) => {
    (t.pathways || []).forEach((pid) => {
      if (topPathSet.has(pid)) edges.push({ source: `target:${t.id}`, target: `pathway:${pid}`, label: "enriched", score: "" });
    });
  });

  state.diseaseNetwork = { nodes, edges };
  $("#diseaseNetworkScope").textContent = `疾病映射子网（${selectedDis.length} 种疾病 → ${topT.length}/${disTargets.length} 靶点 → Top ${topPaths.length}/${pEnrich.filtered.length} KEGG 通路，${edges.length} 条边；点击任意节点查看详情与高亮链路）。`;
  renderGraphIntoSvg("#diseaseNetworkSvg", "#diseaseNodeDetails", state.diseaseNetwork, state.diseaseFullNetwork, ["disease", "target", "pathway"], [0.04, 0.45, 0.96]);
}

// ============================================================================
// Module B: Formula × Disease Correspondence Analysis (Venn + Focused Network)
// ============================================================================

function computeFormulaDiseaseIntersection() {
  const formulaTargets = selectedTargets();
  const formulaTargetBySym = new Map(formulaTargets.map((t) => [t.symbol, t]));
  const formulaComps = selectedCompounds();
  const disTargets = getTargetsForDiseases(state.fdSelectedIds, state.fdGeneSource, state.fdOtMinScore);

  const sharedTargets = [];
  for (const dt of disTargets) {
    const ft = formulaTargetBySym.get(dt.symbol);
    if (!ft) continue;
    sharedTargets.push({
      ...ft,
      matchedDiseaseIds: dt.matchedDiseaseIds,
      matchedDiseaseNames: dt.matchedDiseaseNames,
      geneSources: dt.geneSources,
      otScore: dt.otScore
    });
  }
  sharedTargets.sort((a, b) => b.herbNames.length - a.herbNames.length || b.matchedDiseaseIds.length - a.matchedDiseaseIds.length || (b.otScore ?? 0) - (a.otScore ?? 0) || b.score - a.score);

  const fCount = formulaTargets.length;
  const dCount = disTargets.length;
  const sCount = sharedTargets.length;
  const unionCount = fCount + dCount - sCount;
  const jaccardVal = unionCount > 0 ? sCount / unionCount : 0;
  const diseaseCoverage = dCount > 0 ? sCount / dCount : 0;
  const formulaCoverage = fCount > 0 ? sCount / fCount : 0;

  // Exact hypergeometric overlap test over the appropriate human gene universe
  let N = 1;
  let overlapP = 1;
  let foldEnrichment = 0;
  if (state.fdGeneSource === "tcmsp") {
    const model = getBackgroundModel();
    N = Math.max(1, model.N, unionCount);
    const fAnnotated = Math.max(sCount, formulaTargets.filter((t) => model.validAnnotatedTargets.has(t.id)).length);
    const dAnnotated = Math.max(sCount, disTargets.filter((t) => model.validAnnotatedTargets.has(t.id)).length);
    overlapP = sCount > 0 ? hypergeomPval(sCount, dAnnotated, fAnnotated, N) : 1;
    const exp = (fAnnotated * dAnnotated) / N;
    foldEnrichment = exp > 0 ? sCount / exp : 0;
  } else {
    N = Math.max(allKnownHumanGenesCount, unionCount, 1);
    overlapP = sCount > 0 ? hypergeomPval(sCount, dCount, fCount, N) : 1;
    const exp = (fCount * dCount) / N;
    foldEnrichment = exp > 0 ? sCount / exp : 0;
  }

  // Shared KEGG pathways (enriched on the shared intersection targets!)
  const sharedPathEnrich = enrichKeggPathwaysForTargetSet(sharedTargets, state.fdPathwayCat, 10, false);

  // Active herbs hitting >=1 shared target
  const sharedHerbSet = new Set(sharedTargets.flatMap((t) => t.herbNames || []));
  const sharedHerbs = state.activeHerbs.filter((h) => sharedHerbSet.has(h.name));

  // Active compounds hitting >=1 shared target
  const sharedTargetIdSet = new Set(sharedTargets.map((t) => t.id));
  const sharedCompounds = formulaComps
    .map((c) => {
      const hitT = Object.entries(c.targets || {}).filter(([tid, sc]) => sharedTargetIdSet.has(tid) && sc >= state.minConfidence);
      return hitT.length ? { ...c, sharedTargetCount: hitT.length } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.sharedTargetCount - a.sharedTargetCount || b.herbNames.length - a.herbNames.length);

  const fdOtDisTotal = state.fdSelectedIds.filter((did) => db.diseaseGenes?.byDisease?.[did]?.efo).length;
  const fdHydratedCnt = state.fdSelectedIds.filter((did) => state.otHydratedDiseases.has(did)).length;
  const fdOtLabel = fdHydratedCnt > 0 && fdHydratedCnt >= fdOtDisTotal
    ? `OT 实时全量 ≥${state.fdOtMinScore}`
    : fdHydratedCnt > 0
      ? `OT 实时+静态 ≥${state.fdOtMinScore}`
      : `OT 静态Top120 ≥${Math.max(0.25, state.fdOtMinScore)}`;

  return {
    formulaTargets,
    disTargets,
    sharedTargets,
    sharedHerbs,
    sharedCompounds,
    sharedPathEnrich,
    stats: {
      fCount,
      dCount,
      sCount,
      unionCount,
      fOnly: fCount - sCount,
      dOnly: dCount - sCount,
      jaccardVal,
      diseaseCoverage,
      formulaCoverage,
      foldEnrichment,
      overlapP,
      universeN: N,
      topHubGenes: sharedTargets.slice(0, 7).map((t) => t.symbol),
      sourceLabel: state.fdGeneSource === "tcmsp" ? "TCMSP / TTD" : `TCMSP + ${fdOtLabel}`
    }
  };
}

function circleIntersectionArea(r1, r2, d) {
  if (d >= r1 + r2) return 0;
  if (d <= Math.abs(r1 - r2)) return Math.PI * Math.min(r1, r2) ** 2;
  const a1 = Math.max(-1, Math.min(1, (d * d + r1 * r1 - r2 * r2) / (2 * d * r1)));
  const a2 = Math.max(-1, Math.min(1, (d * d + r2 * r2 - r1 * r1) / (2 * d * r2)));
  const term = Math.max(0, (-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
  return r1 * r1 * Math.acos(a1) + r2 * r2 * Math.acos(a2) - 0.5 * Math.sqrt(term);
}

function solveVennGeometry(nA, nB, nI) {
  const safeA = Math.max(1, nA);
  const safeB = Math.max(1, nB);
  const maxN = Math.max(safeA, safeB);
  // Area-calibrated radii with gentle visual floor so tiny sets stay readable
  const rMax = 88;
  const rMin = 50;
  const scaleR = (n) => Math.max(rMin, Math.min(rMax, rMax * Math.pow(n / maxN, 0.36)));
  const rA = nA > 0 ? scaleR(safeA) : 52;
  const rB = nB > 0 ? scaleR(safeB) : 52;

  let d;
  if (nI <= 0) {
    d = rA + rB + 26;
  } else {
    const minArea = Math.PI * Math.min(rA, rB) ** 2;
    const overlapFrac = Math.min(0.92, Math.max(0.06, nI / Math.min(safeA, safeB)));
    const targetArea = minArea * overlapFrac;
    let lo = Math.abs(rA - rB) + 8;
    let hi = rA + rB - 8;
    for (let iter = 0; iter < 28; iter += 1) {
      const mid = (lo + hi) / 2;
      if (circleIntersectionArea(rA, rB, mid) > targetArea) lo = mid;
      else hi = mid;
    }
    d = (lo + hi) / 2;
  }

  // Center the bounding box horizontally in 640px canvas
  const leftEdge = -rA;
  const rightEdge = d + rB;
  const totalW = rightEdge - leftEdge;
  const cxA = 320 - totalW / 2 + rA;
  const cxB = cxA + d;
  const cy = 193;
  return { cxA, cxB, cy, rA, rB, d };
}

function pSigStars(p) {
  const v = Number(p);
  if (!Number.isFinite(v)) return "";
  if (v < 0.001) return "***";
  if (v < 0.01) return "**";
  if (v < 0.05) return "*";
  return "ns";
}

function renderVennSvg(stats, formulaName, disCount) {
  const svg = $("#fdVennSvg");
  if (!svg) return;
  const W = 640;
  const H = 370;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

  const { cxA, cxB, cy, rA, rB } = solveVennGeometry(stats.fCount, stats.dCount, stats.sCount);
  const union = Math.max(1, stats.unionCount || (stats.fCount + stats.dCount - stats.sCount));
  const pct = (n) => `${((n / union) * 100).toFixed(1)}%`;

  // Compute horizontal region centers & widths for smart zero-overlap label placement
  const aLeft = cxA - rA;
  const aRight = cxA + rA;
  const bLeft = cxB - rB;
  const bRight = cxB + rB;

  const leftCrescentEnd = Math.min(aRight, bLeft);
  const leftCrescentW = leftCrescentEnd - aLeft;
  const leftX = leftCrescentW >= 54 ? (aLeft + leftCrescentEnd) / 2 : aLeft + Math.max(24, leftCrescentW / 2);

  const rightCrescentStart = Math.max(aRight, bLeft);
  const rightCrescentW = bRight - rightCrescentStart;
  const rightX = rightCrescentW >= 54 ? (rightCrescentStart + bRight) / 2 : bRight - Math.max(24, rightCrescentW / 2);

  const lensLeft = Math.max(aLeft, bLeft);
  const lensRight = Math.min(aRight, bRight);
  const lensW = Math.max(0, lensRight - lensLeft);
  const midX = lensW > 0 ? (lensLeft + lensRight) / 2 : (aRight + bLeft) / 2;

  const fontStack = "Helvetica Neue, Arial, PingFang SC, Microsoft YaHei, sans-serif";
  const fLabel = truncateText(formulaName, 16);
  const dLabel = `目标疾病（${disCount} 种）`;
  const stars = pSigStars(stats.overlapP);
  const hubText = (stats.topHubGenes || []).length
    ? `Top Hub 交集靶点：${stats.topHubGenes.join(" · ")}`
    : "当前条件下无交集靶点";

  // Build smart intersection annotation (inside lens if wide enough, else crisp upward callout leader line!)
  let interMarkup = "";
  if (stats.sCount === 0) {
    interMarkup = `
      <rect x="${midX - 42}" y="${cy - 14}" width="84" height="28" rx="14" fill="#ffffff" stroke="#cbd5d0" stroke-width="1"/>
      <text x="${midX}" y="${cy + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#5e6b65">0 交集</text>
    `;
  } else if (lensW >= 66) {
    interMarkup = `
      <text x="${midX}" y="${cy - 2}" text-anchor="middle" font-size="24" font-weight="800" fill="#1d1833">${stats.sCount}</text>
      <text x="${midX}" y="${cy + 16}" text-anchor="middle" font-size="11" font-weight="600" fill="#3a3159">(${pct(stats.sCount)})</text>
      <text x="${midX}" y="${cy + 31}" text-anchor="middle" font-size="10" fill="#534973">交集靶点</text>
    `;
  } else {
    const callY = Math.max(82, cy - Math.max(rA, rB) - 24);
    interMarkup = `
      <line x1="${midX}" y1="${cy}" x2="${midX}" y2="${callY + 14}" stroke="#4b3f72" stroke-width="1.3" stroke-dasharray="3 2"/>
      <circle cx="${midX}" cy="${cy}" r="3.2" fill="#4b3f72"/>
      <rect x="${midX - 62}" y="${callY - 10}" width="124" height="24" rx="12" fill="#f3f0fa" stroke="#4b3f72" stroke-width="1.2"/>
      <text x="${midX}" y="${callY + 6}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#2c224c">交集 ${stats.sCount} (${pct(stats.sCount)})</text>
    `;
  }

  // Left exclusive annotation (inside crescent or left callout)
  const leftMarkup = leftCrescentW >= 58
    ? `
      <text x="${leftX}" y="${cy - 2}" text-anchor="middle" font-size="21" font-weight="700" fill="#15425e">${stats.fOnly}</text>
      <text x="${leftX}" y="${cy + 15}" text-anchor="middle" font-size="10.5" fill="#2a5c78">(${pct(stats.fOnly)})</text>
      <text x="${leftX}" y="${cy + 30}" text-anchor="middle" font-size="10" fill="#476e85">处方独有</text>
    `
    : `
      <line x1="${aLeft + 8}" y1="${cy}" x2="${Math.max(92, aLeft - 24)}" y2="${cy}" stroke="#2a6f97" stroke-width="1.2"/>
      <circle cx="${aLeft + 8}" cy="${cy}" r="2.8" fill="#2a6f97"/>
      <text x="${Math.max(86, aLeft - 30)}" y="${cy - 2}" text-anchor="end" font-size="13" font-weight="700" fill="#15425e">${stats.fOnly} (${pct(stats.fOnly)})</text>
      <text x="${Math.max(86, aLeft - 30)}" y="${cy + 13}" text-anchor="end" font-size="10" fill="#476e85">处方独有</text>
    `;

  // Right exclusive annotation (inside crescent or right callout)
  const rightMarkup = rightCrescentW >= 58
    ? `
      <text x="${rightX}" y="${cy - 2}" text-anchor="middle" font-size="21" font-weight="700" fill="#872816">${stats.dOnly}</text>
      <text x="${rightX}" y="${cy + 15}" text-anchor="middle" font-size="10.5" fill="#a03c28">(${pct(stats.dOnly)})</text>
      <text x="${rightX}" y="${cy + 30}" text-anchor="middle" font-size="10" fill="#9c5547">疾病独有</text>
    `
    : `
      <line x1="${bRight - 8}" y1="${cy}" x2="${Math.min(W - 92, bRight + 24)}" y2="${cy}" stroke="#c84b31" stroke-width="1.2"/>
      <circle cx="${bRight - 8}" cy="${cy}" r="2.8" fill="#c84b31"/>
      <text x="${Math.min(W - 86, bRight + 30)}" y="${cy - 2}" text-anchor="start" font-size="13" font-weight="700" fill="#872816">${stats.dOnly} (${pct(stats.dOnly)})</text>
      <text x="${Math.min(W - 86, bRight + 30)}" y="${cy + 13}" text-anchor="start" font-size="10" fill="#9c5547">疾病独有</text>
    `;

  svg.innerHTML = `
    <defs>
      <clipPath id="vennClipLeft"><circle cx="${cxA.toFixed(1)}" cy="${cy}" r="${rA.toFixed(1)}"/></clipPath>
    </defs>
    <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="6" fill="#ffffff" stroke="#d8e0dc" stroke-width="1"/>
    <g font-family="${fontStack}">
      <!-- Publication header -->
      <text x="18" y="25" font-size="13.5" font-weight="700" fill="#14201a">Target Intersection Venn Analysis</text>
      <rect x="${W - 252}" y="10" width="234" height="21" rx="10.5" fill="#f1f5f3" stroke="#d3ddd8" stroke-width="0.9"/>
      <text x="${W - 135}" y="24" text-anchor="middle" font-size="10" font-weight="600" fill="#3a5248">${xmlEscape(stats.sourceLabel || "TCMSP + OT 静态Top120 ≥0.25")}</text>
      <line x1="16" y1="38" x2="${W - 16}" y2="38" stroke="#e8eeeb" stroke-width="1"/>

      <!-- Legend headers -->
      <circle cx="24" cy="57" r="5.5" fill="#2a6f97" fill-opacity="0.35" stroke="#1b4965" stroke-width="1.5"/>
      <text x="36" y="61" font-size="12" font-weight="700" fill="#15425e">${xmlEscape(fLabel)}  <tspan font-weight="500" fill="#476e85">(N = ${stats.fCount})</tspan></text>

      <circle cx="${W - 24}" cy="57" r="5.5" fill="#c84b31" fill-opacity="0.35" stroke="#8f2d19" stroke-width="1.5"/>
      <text x="${W - 36}" y="61" text-anchor="end" font-size="12" font-weight="700" fill="#872816">${xmlEscape(dLabel)}  <tspan font-weight="500" fill="#9c5547">(N = ${stats.dCount})</tspan></text>

      <!-- Proportional circles + clipped overlap lens accent -->
      <circle cx="${cxA.toFixed(1)}" cy="${cy}" r="${rA.toFixed(1)}" fill="#2a6f97" fill-opacity="0.24" stroke="#1b4965" stroke-width="1.8"/>
      <circle cx="${cxB.toFixed(1)}" cy="${cy}" r="${rB.toFixed(1)}" fill="#c84b31" fill-opacity="0.24" stroke="#8f2d19" stroke-width="1.8"/>
      ${stats.sCount > 0 ? `<circle cx="${cxB.toFixed(1)}" cy="${cy}" r="${rB.toFixed(1)}" clip-path="url(#vennClipLeft)" fill="#4b3f72" fill-opacity="0.18"/>` : ""}

      <!-- Region counts & percentages -->
      ${leftMarkup}
      ${rightMarkup}
      ${interMarkup}

      <!-- Bottom publication statistical footer -->
      <rect x="1" y="302" width="${W - 2}" height="67" rx="0" fill="#f7f9f8"/>
      <line x1="1" y1="302" x2="${W - 1}" y2="302" stroke="#dce4e0" stroke-width="1"/>
      <text x="20" y="324" font-size="11" fill="#4d5d56">交集靶点 <tspan font-weight="700" fill="#14201a">${stats.sCount}</tspan></text>
      <text x="128" y="324" font-size="11" fill="#4d5d56">疾病覆盖率 <tspan font-weight="700" fill="#14201a">${(stats.diseaseCoverage * 100).toFixed(1)}%</tspan></text>
      <text x="266" y="324" font-size="11" fill="#4d5d56">Jaccard <tspan font-weight="700" fill="#14201a">${stats.jaccardVal.toFixed(3)}</tspan></text>
      <text x="378" y="324" font-size="11" fill="#4d5d56">富集倍数 <tspan font-weight="700" fill="#14201a">${(stats.foldEnrichment || 0).toFixed(2)}×</tspan></text>
      <text x="${W - 18}" y="324" text-anchor="end" font-size="11" fill="#4d5d56">Hypergeom P = <tspan font-weight="700" fill="${stats.overlapP < 0.05 ? "#1b6b4b" : "#14201a"}">${formatP(stats.overlapP)} ${stars}</tspan></text>
      <text x="20" y="349" font-size="10.5" fill="#5e6d66">${xmlEscape(hubText)}  ·  基因宇宙 N = ${stats.universeN}</text>
    </g>
  `;
}

function renderFormulaDiseaseAnalysis() {
  const badge = $("#fdFormulaBadge");
  if (!badge) return;
  if (!state.fdSelectedIds.length && !state.fdCustomLocked) {
    applyRecommendedDiseasesForFormula();
  }

  badge.textContent = activeFormulaLabel();
  $("#fdAutoReason").textContent = state.fdAutoReason || "";

  const selectedDis = state.fdSelectedIds.map((id) => diseasesById[id]).filter(Boolean);
  $("#fdMatchedDiseases").innerHTML = [
    ...selectedDis.map((d) => `<span class="chip">${escapeHtml(formatDiseaseLabel(d))} (${d.bgCount})</span>`),
    ...state.fdMissingTerms.map((term) => `<span class="chip missing">未匹配：${escapeHtml(term)}</span>`)
  ].join("") || `<span class="hint-row">请先输入或勾选目标疾病。</span>`;

  if (state.fdPickerOpen) {
    renderDiseasePickerGrid("#fdDiseasePickerGrid", state.fdSelectedIds, state.fdPickerQuery, "fd");
  }

  const res = computeFormulaDiseaseIntersection();
  state.fdResult = res;
  const st = res.stats;

  renderVennSvg(st, activeFormulaLabel(), selectedDis.length);

  $("#fdVennStats").innerHTML = `
    <div class="venn-stat-card"><span>交集共享靶点</span><strong>${st.sCount} 个</strong></div>
    <div class="venn-stat-card"><span>疾病靶点覆盖率</span><strong>${(st.diseaseCoverage * 100).toFixed(1)}%</strong></div>
    <div class="venn-stat-card"><span>Jaccard / 富集倍数</span><strong>${st.jaccardVal.toFixed(3)} · ${(st.foldEnrichment || 0).toFixed(2)}×</strong></div>
    <div class="venn-stat-card"><span>超几何交集 P 值</span><strong>${formatP(st.overlapP)} ${pSigStars(st.overlapP)}</strong></div>
  `;

  $("#fdSharedTargetSummary").textContent = `当前处方 ${res.sharedHerbs.length}/${state.activeHerbs.length} 味药命中这 ${st.sCount} 个交集靶点（关联 ${res.sharedCompounds.length} 个活性成分，覆盖 ${res.sharedPathEnrich.all.length} 条交集 KEGG 通路）。`;
  const shownShared = res.sharedTargets.slice(0, 32);
  $("#fdSharedTargetChips").innerHTML = [
    ...shownShared.map((t) => `<span class="chip" title="药味：${escapeHtml(t.herbNames.join("、"))}｜疾病：${escapeHtml(t.matchedDiseaseNames.join("、"))}">${escapeHtml(t.symbol)} (${t.herbNames.length}药)</span>`),
    ...(res.sharedTargets.length > shownShared.length ? [`<span class="chip missing">+${res.sharedTargets.length - shownShared.length} 个其余交集靶点</span>`] : [])
  ].join("") || `<span class="hint-row">当前处方与所选疾病无交集靶点，可调整 OB/DL 或更换目标疾病。</span>`;

  const topP = res.sharedPathEnrich.top;
  const maxLogP = Math.max(1, ...topP.map((p) => log10p(p.pValue)));
  $("#fdSharedPathwayBars").innerHTML = topP.map((p) => {
    const pct = Math.min(100, (log10p(p.pValue) / maxLogP) * 100);
    return `
      <div class="disease-bar pathway-bar">
        <strong>${escapeHtml(p.kegg)} · ${escapeHtml(p.cn || p.name)}</strong>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <span>${p.hits}/${p.bgCount} 交集靶点 · ${p.fold.toFixed(2)}x · p=${formatP(p.pValue)}</span>
      </div>
    `;
  }).join("") || `<p class="hint-row">暂无交集 KEGG 通路。</p>`;

  buildAndRenderFormulaDiseaseNetwork(res, selectedDis);
}

function buildAndRenderFormulaDiseaseNetwork(res, selectedDis) {
  const is5Col = state.fdLayout === "5col";
  const topPaths = res.sharedPathEnrich.top;
  const topPathSet = new Set(topPaths.map((p) => p.id));
  const sharedTargetMap = new Map(res.sharedTargets.map((t) => [t.id, t]));
  const sharedCompMap = new Map(res.sharedCompounds.map((c) => [c.id, c]));

  // Compute disease enrichment stats for selected target diseases using full selectedDiseases() lookup
  const fullDisStats = new Map(selectedDiseases(1).map((d) => [d.id, d]));

  // Build FULL focused network for GraphML / CSV export
  const fullNodes = [];
  const fullEdges = [];
  const fSet = new Set();
  const addF = (n) => { if (!fSet.has(n.key)) { fSet.add(n.key); fullNodes.push(n); } };

  res.sharedHerbs.forEach((h) => addF({ key: `herb:${h.id}`, id: h.id, type: "herb", label: h.name, data: h }));
  res.sharedTargets.forEach((t) => addF({ key: `target:${t.id}`, id: t.id, type: "target", label: t.symbol, data: t }));

  if (is5Col) {
    res.sharedCompounds.forEach((c) => {
      addF({ key: `compound:${c.id}`, id: c.id, type: "compound", label: c.cn || c.name, data: c });
      c.herbNames.forEach((hn) => {
        const h = herbByName[hn];
        if (h && fSet.has(`herb:${h.id}`)) fullEdges.push({ source: `herb:${h.id}`, target: `compound:${c.id}`, label: "contains", score: "" });
      });
      Object.entries(c.targets || {}).forEach(([tid, sc]) => {
        if (sc >= state.minConfidence && sharedTargetMap.has(tid)) {
          fullEdges.push({ source: `compound:${c.id}`, target: `target:${tid}`, label: "targets", score: sc });
        }
      });
    });
  } else {
    res.sharedTargets.forEach((t) => {
      (t.herbNames || []).forEach((hn) => {
        const h = herbByName[hn];
        if (h && fSet.has(`herb:${h.id}`)) fullEdges.push({ source: `herb:${h.id}`, target: `target:${t.id}`, label: "herb_target", score: t.score });
      });
    });
  }

  res.sharedPathEnrich.filtered.forEach((p) => addF({ key: `pathway:${p.id}`, id: p.id, type: "pathway", label: p.label, data: p }));
  selectedDis.forEach((d) => {
    const ds = fullDisStats.get(d.id) || { ...d, label: formatDiseaseLabel(d), hits: 0, zScore: 0, fold: 0, pValue: 1, fdr: 1, targets: [], herbs: [] };
    addF({ key: `disease:${d.id}`, id: d.id, type: "disease", label: ds.label, data: ds });
  });
  res.sharedTargets.forEach((t) => {
    (t.pathways || []).forEach((pid) => {
      if (fSet.has(`pathway:${pid}`)) fullEdges.push({ source: `target:${t.id}`, target: `pathway:${pid}`, label: "enriched", score: "" });
    });
  });
  for (const p of res.sharedPathEnrich.filtered) {
    const pSet = new Set(p.targets || []);
    for (const d of selectedDis) {
      const dSharedSyms = res.sharedTargets.filter((t) => t.matchedDiseaseIds.includes(d.id)).map((t) => t.symbol);
      const shared = dSharedSyms.filter((sym) => pSet.has(sym));
      if (shared.length) {
        fullEdges.push({ source: `pathway:${p.id}`, target: `disease:${d.id}`, label: "shared_targets", score: shared.length, sharedTargets: shared });
      }
    }
  }
  state.fdFullNetwork = { nodes: fullNodes, edges: fullEdges };

  // Build readable CORE focused subnetwork
  const topTargets = res.sharedTargets.slice(0, 20);
  const topTSet = new Set(topTargets.map((t) => t.id));
  const topComps = is5Col
    ? res.sharedCompounds
        .filter((c) => Object.entries(c.targets || {}).some(([tid, sc]) => topTSet.has(tid) && sc >= state.minConfidence))
        .slice(0, 14)
    : [];
  const topCSet = new Set(topComps.map((c) => c.id));

  // Shared-target Pathway -> Disease links (v1.0.1 architecture!)
  const pdLinks = [];
  const pathLinkedDis = new Map();
  const disLinkedPaths = new Map();
  for (const p of topPaths) {
    const pSet = new Set(p.targets || []);
    for (const d of selectedDis) {
      const dSharedSyms = res.sharedTargets.filter((t) => t.matchedDiseaseIds.includes(d.id)).map((t) => t.symbol);
      const shared = dSharedSyms.filter((sym) => pSet.has(sym));
      if (!shared.length) continue;
      pdLinks.push({ pathway: p, disease: d, shared });
      if (!pathLinkedDis.has(p.id)) pathLinkedDis.set(p.id, []);
      pathLinkedDis.get(p.id).push({ id: d.id, label: d.cn || d.name, shared });
      if (!disLinkedPaths.has(d.id)) disLinkedPaths.set(d.id, []);
      disLinkedPaths.get(d.id).push({ id: p.id, kegg: p.kegg, label: p.cn || p.name, shared });
    }
  }
  for (const arr of pathLinkedDis.values()) arr.sort((a, b) => b.shared.length - a.shared.length);
  for (const arr of disLinkedPaths.values()) arr.sort((a, b) => b.shared.length - a.shared.length);

  const nodes = [];
  const edges = [];
  const nSet = new Set();
  const addN = (n) => { if (!nSet.has(n.key)) { nSet.add(n.key); nodes.push(n); } };

  res.sharedHerbs.forEach((h) => addN({ key: `herb:${h.id}`, id: h.id, type: "herb", label: h.name, data: h }));
  topTargets.forEach((t) => addN({ key: `target:${t.id}`, id: t.id, type: "target", label: t.symbol, data: t }));

  if (is5Col) {
    topComps.forEach((c) => {
      addN({ key: `compound:${c.id}`, id: c.id, type: "compound", label: truncateText(c.cn || c.name, 18), data: c });
      c.herbNames.forEach((hn) => {
        const h = herbByName[hn];
        if (h && nSet.has(`herb:${h.id}`)) edges.push({ source: `herb:${h.id}`, target: `compound:${c.id}`, label: "contains", score: "" });
      });
      Object.entries(c.targets || {}).forEach(([tid, sc]) => {
        if (sc >= state.minConfidence && topTSet.has(tid)) edges.push({ source: `compound:${c.id}`, target: `target:${tid}`, label: "targets", score: sc });
      });
    });
  } else {
    topTargets.forEach((t) => {
      (t.herbNames || []).forEach((hn) => {
        const h = herbByName[hn];
        if (h && nSet.has(`herb:${h.id}`)) edges.push({ source: `herb:${h.id}`, target: `target:${t.id}`, label: "herb_target", score: t.score });
      });
    });
  }

  topPaths.forEach((p) => {
    addN({ key: `pathway:${p.id}`, id: p.id, type: "pathway", label: truncateText(p.cn || p.name, 16), data: { ...p, isIntersection: true, linkedDiseases: pathLinkedDis.get(p.id) || [] } });
  });
  topTargets.forEach((t) => {
    (t.pathways || []).forEach((pid) => {
      if (topPathSet.has(pid)) edges.push({ source: `target:${t.id}`, target: `pathway:${pid}`, label: "enriched", score: "" });
    });
  });

  const linkedDisIds = new Set(pdLinks.map((x) => x.disease.id));
  selectedDis.forEach((d) => {
    const dShared = res.sharedTargets.filter((t) => t.matchedDiseaseIds.includes(d.id));
    if (!dShared.length) return; // only show target diseases with >=1 intersection target in the focused network
    const ds = fullDisStats.get(d.id);
    const herbs = [...new Set(dShared.flatMap((t) => t.herbNames || []))];
    addN({
      key: `disease:${d.id}`, id: d.id, type: "disease", label: truncateText(d.cn || d.name, 16),
      data: ds
        ? { ...ds, isFocusedFormulaDisease: true, hits: dShared.length, targets: dShared.map((t) => t.symbol), herbs, linkedPathways: disLinkedPaths.get(d.id) || [] }
        : { ...d, label: formatDiseaseLabel(d), diseaseOnly: true, isFocusedFormulaDisease: true, hits: dShared.length, targets: dShared.map((t) => t.symbol), herbs, linkedPathways: disLinkedPaths.get(d.id) || [] }
    });
  });

  pdLinks.forEach(({ pathway, disease, shared }) => {
    if (nSet.has(`disease:${disease.id}`)) {
      edges.push({ source: `pathway:${pathway.id}`, target: `disease:${disease.id}`, label: "shared_targets", score: shared.length, sharedTargets: shared });
    }
  });

  let fallbackCount = 0;
  if (state.fdDirectFallback) {
    topTargets.forEach((t) => {
      t.matchedDiseaseIds.forEach((did) => {
        if (linkedDisIds.has(did) || !nSet.has(`disease:${did}`)) return;
        edges.push({ source: `target:${t.id}`, target: `disease:${did}`, label: "direct_disease", score: t.score, direct: true });
        fallbackCount += 1;
      });
    });
  }

  state.fdNetwork = { nodes, edges };
  const disShown = nodes.filter((n) => n.type === "disease").length;
  const modeDesc = is5Col
    ? `${res.sharedHerbs.length} 药材 → ${topComps.length}/${res.sharedCompounds.length} 成分 → ${topTargets.length}/${res.sharedTargets.length} 交集靶点 → Top ${topPaths.length} 通路 → ${disShown}/${selectedDis.length} 目标疾病`
    : `${res.sharedHerbs.length} 药材 → ${topTargets.length}/${res.sharedTargets.length} 交集靶点 → Top ${topPaths.length} 通路 → ${disShown}/${selectedDis.length} 目标疾病`;
  $("#fdNetworkScope").textContent = `处方-疾病聚焦网络（${modeDesc}；${pdLinks.length} 条通路↔疾病共享靶点边${fallbackCount ? ` · ${fallbackCount} 条直连虚线` : ""}；点击任意节点查看详情与高亮链路）。`;

  const cols = is5Col ? ["herb", "compound", "target", "pathway", "disease"] : ["herb", "target", "pathway", "disease"];
  const fracs = is5Col ? [0.04, 0.22, 0.46, 0.68, 0.96] : [0.04, 0.34, 0.64, 0.96];
  renderGraphIntoSvg("#fdNetworkSvg", "#fdNodeDetails", state.fdNetwork, state.fdFullNetwork, cols, fracs);
}

// ============================================================================
// Reusable Exports for Disease Analysis & Formula-Disease Correspondence
// ============================================================================

function buildSvgStringFromSelector(svgSelector) {
  const svgEl = $(svgSelector);
  const clone = svgEl.cloneNode(true);
  const w = Math.max(820, svgEl.clientWidth || 920);
  const h = Number(String(svgEl.style.height || "520").replace("px", "")) || 520;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(w));
  clone.setAttribute("height", String(h));
  const styles = `<style>.edge{fill:none;stroke:#b8c7bf;stroke-width:1.3;opacity:.68}.edge.edge-pd{stroke:#9b6b8e;opacity:.75}.edge.edge-direct{stroke:#c9b5b2;stroke-width:1.1;stroke-dasharray:4 4;opacity:.55}.node text{font:12px sans-serif;paint-order:stroke;stroke:#fff;stroke-width:4px;fill:#18241e}</style><rect width="100%" height="100%" fill="#ffffff"/>`;
  clone.insertAdjacentHTML("afterbegin", styles);
  return { xml: new XMLSerializer().serializeToString(clone), width: w, height: h };
}

function exportCustomSvg(svgSelector, filename) {
  const { xml } = buildSvgStringFromSelector(svgSelector);
  downloadFile(filename, xml, "image/svg+xml;charset=utf-8");
  toast(`已导出 ${filename}。`);
}

function exportCustomPng(svgSelector, filename) {
  const { xml, width, height } = buildSvgStringFromSelector(svgSelector);
  const scale = 2;
  const img = new Image();
  const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => {
      if (!blob) return toast("PNG 导出失败。");
      const pngUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = pngUrl;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(pngUrl);
      toast(`已导出 2x 高清 ${filename}。`);
    }, "image/png");
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast("PNG 导出失败。"); };
  img.src = url;
}

function exportCustomEdgesCsv(netObj, filename) {
  const nodeMap = new Map((netObj.nodes || []).map((n) => [n.key, n]));
  const rows = [
    ["source_key", "source_label", "target_key", "target_label", "relation", "score", "shared_targets"],
    ...(netObj.edges || []).map((e) => [
      e.source, nodeMap.get(e.source)?.label || e.source,
      e.target, nodeMap.get(e.target)?.label || e.target,
      e.label, e.score, (e.sharedTargets || []).join("|")
    ])
  ];
  downloadFile(filename, rows.map((r) => r.map(csvCell).join(",")).join("\n"), "text/csv;charset=utf-8");
  toast(`已导出 ${filename}（${(netObj.edges || []).length} 条边）。`);
}

function exportCustomGraphml(netObj, filename) {
  const nodesXml = (netObj.nodes || []).map((n) => `    <node id="${xmlEscape(n.key)}"><data key="d_label">${xmlEscape(n.label)}</data><data key="d_type">${xmlEscape(n.type)}</data></node>`).join("\n");
  const edgesXml = (netObj.edges || []).map((e, i) => `    <edge id="e${i + 1}" source="${xmlEscape(e.source)}" target="${xmlEscape(e.target)}"><data key="d_rel">${xmlEscape(e.label)}</data><data key="d_score">${xmlEscape(e.score)}</data><data key="d_shared">${xmlEscape((e.sharedTargets || []).join("|"))}</data></edge>`).join("\n");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<graphml xmlns="http://graphml.graphdrawing.org/xmlns">
  <key id="d_label" for="node" attr.name="label" attr.type="string"/>
  <key id="d_type" for="node" attr.name="entity_type" attr.type="string"/>
  <key id="d_rel" for="edge" attr.name="relation" attr.type="string"/>
  <key id="d_score" for="edge" attr.name="score" attr.type="string"/>
  <key id="d_shared" for="edge" attr.name="shared_targets" attr.type="string"/>
  <graph id="tcm_focused_network" edgedefault="directed">
${nodesXml}
${edgesXml}
  </graph>
</graphml>`;
  downloadFile(filename, xml, "application/xml;charset=utf-8");
  toast(`已导出 ${filename}。`);
}

function exportDiseaseAnalysisJson() {
  const selectedDis = state.diseaseSelectedIds.map((id) => diseasesById[id]).filter(Boolean);
  const disTargets = getTargetsForDiseases(state.diseaseSelectedIds, state.diseaseGeneSource, state.diseaseOtMinScore);
  const pEnrich = enrichKeggPathwaysForTargetSet(disTargets, state.diseasePathwayCat, 20, state.diseaseGeneSource !== "tcmsp");
  downloadFile("tcm-disease-analysis.json", JSON.stringify({
    generatedAt: new Date().toISOString(),
    version: "1.2.1",
    geneSource: state.diseaseGeneSource,
    otMinScore: state.diseaseOtMinScore,
    diseases: selectedDis,
    targets: disTargets,
    keggPathways: pEnrich.filtered,
    network: state.diseaseFullNetwork
  }, null, 2), "application/json;charset=utf-8");
  toast("已导出疾病分析 JSON。");
}

function exportFdVennSvg() {
  const svgEl = $("#fdVennSvg");
  if (!svgEl) return;
  const clone = svgEl.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", "640");
  clone.setAttribute("height", "370");
  downloadFile("tcm-formula-disease-venn.svg", new XMLSerializer().serializeToString(clone), "image/svg+xml;charset=utf-8");
  toast("已导出科研级 Venn 图矢量 SVG。");
}

function exportFdVennPng() {
  const svgEl = $("#fdVennSvg");
  if (!svgEl) return;
  const clone = svgEl.cloneNode(true);
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", "640");
  clone.setAttribute("height", "370");
  const xml = new XMLSerializer().serializeToString(clone);
  const scale = 3; // 1920x1110 (~300 DPI print-ready)
  const img = new Image();
  const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640 * scale;
    canvas.height = 370 * scale;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 640, 370);
    ctx.drawImage(img, 0, 0, 640, 370);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => {
      if (!blob) return toast("Venn PNG 导出失败。");
      const pngUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = pngUrl;
      a.download = "tcm-formula-disease-venn-300dpi.png";
      a.click();
      URL.revokeObjectURL(pngUrl);
      toast("已导出 300 DPI 科研级 Venn PNG（1920×1110）。");
    }, "image/png");
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast("Venn PNG 导出失败。"); };
  img.src = url;
}

function exportFormulaDiseaseMarkdown() {
  const res = state.fdResult || computeFormulaDiseaseIntersection();
  const st = res.stats;
  const disList = state.fdSelectedIds.map((id) => formatDiseaseLabel(diseasesById[id])).filter(Boolean);
  const lines = [
    `# ${activeFormulaLabel()} × 目标疾病对应分析报告`,
    "",
    `- 生成时间：${new Date().toLocaleString("zh-CN", { hour12: false })}`,
    `- 平台版本：TCM Insight v1.2.1`,
    `- 处方筛选参数：OB ≥ ${state.minOb}% · DL ≥ ${state.minDl}${state.onlyBbb ? " · BBB ≥ -0.3" : ""}${state.onlyLipinski ? " · Lipinski 五原则" : ""} · ${state.keepMarkers ? "保留药典指标成分" : "严格 ADME"} · 靶点置信度 ≥ ${state.minConfidence}`,
    `- 疾病基因来源：${st.sourceLabel}`,
    `- 限定目标疾病（${disList.length} 种）：${disList.join("、")}`,
    "",
    "## Venn 交集统计",
    `- 处方靶点数：${st.fCount}（处方独有 ${st.fOnly}）`,
    `- 目标疾病靶点数：${st.dCount}（疾病独有 ${st.dOnly}）`,
    `- **交集共享靶点数**：**${st.sCount}**`,
    `- 疾病靶点覆盖率：${(st.diseaseCoverage * 100).toFixed(1)}% · Jaccard 相似度：${st.jaccardVal.toFixed(3)} · 富集倍数：${(st.foldEnrichment || 0).toFixed(2)}x · 精确超几何交集 P = ${formatP(st.overlapP)} ${pSigStars(st.overlapP)}（背景宇宙 N = ${st.universeN}）`,
    "",
    "## 交集共享靶点（按处方作用药味数排序）",
    ...res.sharedTargets.slice(0, 30).map((t) => `- **${t.symbol}**（${t.name}）：${t.herbNames.length} 味药（${t.herbNames.join("、")}）｜关联疾病：${t.matchedDiseaseNames.join("、")}｜来源：${(t.geneSources || []).join("+")}${t.otScore != null ? ` (OT ${t.otScore})` : ""}｜最高置信度 ${t.score}`),
    "",
    "## Top 10 交集 KEGG 通路",
    "| KEGG ID | 通路 | 分类 | 命中/背景 | 富集倍数 | 超几何 P | BH-FDR | 共享靶点 |",
    "|---|---|---|---:|---:|---:|---:|---|",
    ...res.sharedPathEnrich.top.map((p) => `| ${p.kegg} | ${p.label} | ${p.categoryCn || p.category} | ${p.hits}/${p.bgCount} | ${p.fold.toFixed(2)}x | ${formatP(p.pValue)} | ${formatP(p.fdr)} | ${p.targets.slice(0, 6).join(", ")} |`)
  ];
  downloadFile("tcm-formula-disease-report.md", lines.join("\n"), "text/markdown;charset=utf-8");
  toast("已导出处方-疾病对应分析 Markdown 报告。");
}

document.addEventListener("DOMContentLoaded", () => {
  init().catch((error) => {
    console.error(error);
    const message = "数据文件加载失败，请检查 app/data/*.json，或通过本地服务 / GitHub Pages 访问。";
    const toastEl = $("#toast");
    if (toastEl) {
      toastEl.textContent = message;
      toastEl.classList.add("show");
    }
    const searchResults = $("#searchResults");
    if (searchResults) searchResults.innerHTML = `<div class="result-card"><h4>数据加载失败</h4><p>${message}</p></div>`;
  });
});
