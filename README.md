# Awesome Traditional Chinese Medicine

> 中医药基础药物信息查询、处方分析、疾病分析、处方-疾病对应分析、网络药理学、知识图谱与可视化相关数据库、网站、开源工具索引，以及正式发布的 **TCM Insight v1.2.1** 在线工作台。  
> 最近更新：2026-12-13（`v1.2.1` 正式发版）。已排除用户指定的 `salahalsh/NeXus`，并优先收录可直接访问、可复用或可二次开发的资源。

## 文档导航

- **在线工作台（v1.2.1）**：[https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/](https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/)
- **版本开发文档**：[docs/v1.2.1-开发文档.md](./docs/v1.2.1-开发文档.md)（Open Targets 无偏静态口径 + 一键实时全量 Top 1000 拉取） · [docs/v1.2.0-开发文档.md](./docs/v1.2.0-开发文档.md) · [docs/v1.1.0-开发文档.md](./docs/v1.1.0-开发文档.md) · [docs/v1.0.1-开发文档.md](./docs/v1.0.1-开发文档.md) · [docs/v1.0.0-开发文档.md](./docs/v1.0.0-开发文档.md)
- **用户使用文档**：[docs/用户使用文档.md](./docs/用户使用文档.md)（各模块操作指南、算法数学原理与原始数据溯源）
- **全网高相关性清单**：[相关性资源集/Traditional_Chinese_Medicine_全网高相关性项目清单.md](./相关性资源集/Traditional_Chinese_Medicine_全网高相关性项目清单.md)

## 项目定位

本项目包含两部分：
1. **高质量中医药资源索引与选型基线**（涵盖 `TCMSP`、`SymMap`、`Open Targets`、`HERB`、`ETCM`、`KEGG`、`BATMAN-TCM` 及主流开源网络药理工具）；
2. **TCM Insight v1.2.0 真实可用在线平台**：围绕 `方剂 / 药材 / 活性成分（完整 10 项 ADME） / 人类靶点 / KEGG 通路 / 临床疾病（TCMSP + Open Targets）` 六层实体提供纯前端全量查询、处方分析、疾病分析、处方-疾病交集对应分析、网络药理与富集可视化。

## 在线工具平台（TCM Insight v1.2.1）

在线访问：[https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/](https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/)

GitHub Pages 部署的是 `app/` 静态站点（全量 7 个核心数据文件 gzip 传输仅 ~804 KB，打开即用）。自定义处方在线上版本保存在浏览器 `localStorage`；本地 `npm run dev` 会持久写入 `app/data/custom-formulas.json` 并支持本地 R `clusterProfiler`。

本地启动：

```bash
npm run dev
```

`v1.2.0` 核心能力（零假数据、全真实公开库、六表零缺口）：

- **统一查询与分页分类浏览**：718 味药材（TCMSP 502 ∪ SymMap v2.0 698 并集，651 味含活性成分，**0 缺药性/五味/归经/功效**）、53 首经典方剂（0 未匹配药味）、**6,738 个 B 档去重活性成分（6,735 个含完整 10 项 ADME/Lipinski 指标）**、**1,313 个人类 HGNC 标准化药物靶点（0 缺 UniProt ID）**、**372/373 条官方 KEGG 人类通路**、**518 种临床疾病**（126 种高频中英对照，**345 种已接入 Open Targets Platform 共 5,376 个高置信人类疾病基因**）。
- **处方分析**：自动清洗剂量、支持南北沙参/生熟地/赤白芍/苍白术合写拆分与别名匹配，统计四气五味归经并基于真实共享成分与靶点生成核心药对；支持自定义处方保存。
- **疾病分析（含 Open Targets 无偏预建 + 实时全量拉取）**：支持 6 组临床预设、中/英文多疾病输入、全库 518 种疾病复选，以及 **一键实时全量拉取当前所选疾病（每病最多 Top 1,000，解除静态 Top 120 上限）** 与 **浏览器实时检索 Open Targets 任意库外疾病**；支持切换疾病基因来源（`TCMSP + Open Targets` / `仅 TCMSP/TTD`）与无偏证据分阈值（静态 `≥0.25/0.40/0.50`，选择 `≥0.15` 自动触发实时全量拉取），输出人类 HGNC 靶点、KEGG 通路超几何富集 Top 10 与三层映射网络。
- **处方-疾病对应分析（科研级 Venn 图 + 聚焦网络）**：根据当前处方主治自动推荐适配疾病组，支持自由输入、全库复选或实时加入 Open Targets 疾病；绘制 **Nature / Bioinformatics 期刊级面积比例 Venn 图**（NPG 配色、交集高亮、自动防重叠引导线、含覆盖率/Jaccard/富集倍数/超几何 P 与 Top Hub 基因，支持 **SVG 矢量** 与 **300 DPI PNG** 导出）、交集 KEGG 通路及 **4 列 / 5 列聚焦网络图**（继承 `v1.0.1` 紫红加粗通路↔疾病边与虚线回退开关）。
- **网络药理学与完整 ADME 筛选**：前端默认 `OB ≥ 30% & DL ≥ 0.18`，拉低滑块可真解锁全量 6,738 分子与 1,313 靶点；新增 **`仅透血脑屏障 (BBB ≥ -0.3)`** 与 **`符合 Lipinski 五原则`** 筛选开关、「成分 ADME」完整 10 项药代表与 CSV 导出，以及五级串联核心子网（`药材 → 成分 → 靶点 → 通路 → 疾病`）。
- **疾病特异度富集 & KEGG 通路富集**：
  - 疾病富集采用「全库药材背景特异度 Z-score + 精确超几何检验 P/BH-FDR」，抑制槲皮素/β-谷甾醇等广谱万金油成分偏置；
  - KEGG 通路支持按官方 BRITE 大类、P/FDR 显著性与最少靶点数筛选，默认展示 Top 10 并同步网络图第 4 列，同时支持可搜索复选框**自主挑选任意通路**；
  - 「GO / KEGG 实时」支持本地 R `clusterProfiler` 或在线 `g:Profiler` 全人类基因组富集，并接受来自「疾病分析」与「处方-疾病对应」推送的专属基因集。
- **完整科研导出**：完整网络边 CSV、Cytoscape GraphML、分析 JSON、完整 ADME CSV、科研 Venn SVG / 300 DPI PNG、网络图 SVG / 2x 高清 PNG、疾病富集 CSV、KEGG 通路富集 CSV、带筛选参数与溯源信息的 Markdown 报告。

### 数据同步与构建

前端数据位于 `app/data/*.json`，支持全量真实库构建与四库种子刷新：

```bash
node scripts/fetch-uniprot-all.mjs          # 对照人类 Swiss-Prot + HGNC + SMTT 离线解析全量人类靶点
node scripts/fetch-opentargets-diseases.mjs # 批量对齐 Open Targets MONDO/EFO 并拉取高置信疾病基因
npm run sync:full                           # 合并全量 B 档成分/ADME + 靶点 + KEGG + Open Targets 重建目录
npm run sync:data                           # 刷新核心种子外部四库 ID
```

当前快照规模（`v1.2.1`，2026-12-13）：方剂 53 条、药材 718 味（651 味含活性成分，0 缺药性/五味/归经/功效）、B 档去重成分 6,738 个（6,735 个含完整 10 项 ADME，已合并 251 组 306 条 TCMSP 重复 `MOL_ID`）、人类标准化药物靶点 1,313 个（0 缺 UniProt ID，1,134 个含 KEGG 通路）、官方 KEGG 通路 372/373 条、临床疾病 518 种（345 种对齐 Open Targets 无偏静态预建 `score ≥ 0.25` Top 120 共 5,229 个唯一人类疾病基因，前端支持一键实时全量拉取至 Top 1,000/病）。详细数据溯源与算法原理见 [docs/用户使用文档.md](./docs/用户使用文档.md)。

## 快速入口

### 数据库与网站

| 名称 | 链接 | 适合用途 |
|:---|:---|:---|
| TCMSP | https://old.tcmsp-e.com/tcmsp.php | 中药、成分、ADME、靶点基础查询 |
| BATMAN-TCM | http://bionet.ncpsb.org.cn/batman-tcm/ | 中药网络药理学与机制预测 |
| HERB | http://herb.ac.cn/ | 草药、靶点、疾病、高通量实验与参考证据 |
| ETCM | http://www.tcmip.cn/ETCM/ | 中药百科式实体查询与靶标关联 |
| SymMap | https://www.symmap.org/ | 症状、证候、成分、靶点与疾病映射 |
| TCMID | http://www.megabionet.org/tcmid/ | 中药综合数据库、方剂与成分关系 |
| TCM-ID | https://bidd.group/TCM-ID/ | 中药材、方剂、成分与药理信息 |
| TCMSID | https://tcm.scbdd.com/ | 中药成分、靶点、疾病和通路分析入口 |

### 开源项目

| 名称 | 链接 | 技术栈 | 适合用途 |
|:---|:---|:---|:---|
| TCMNP | https://github.com/tcmlab/TCMNP | R | 中医药网络药理学流程化分析 |
| HerbiV | https://github.com/MLi-lab-Bioinformatics-NJUCM/HerbiV | Python | 经典与反向网络药理学 |
| TCMNPAS | https://github.com/yangpluszhu/tcmnpas | C++/Web | 中药综合分析平台 |
| TCM-NetMiner | https://github.com/Shiqi-Wu/TCM-NetMiner | Python | 处方活性分子与靶点采集 |
| NP-TCMtarget | https://github.com/lipi12q/NP-TCMtarget | Python | 中药作用机制网络药理学平台 |
| TCM-Network-Pharmacology | https://github.com/TianweiShen/TCM-Network-Pharmacology | R/Python | 网络药理学、预后基因、对接、绘图流程 |
| immcp | https://github.com/YuanlongHu/immcp | R | 中医药多药理学工具包 |
| SinoMedMiner | https://github.com/Tianyi-TCM/SinoMedMiner | R | 中医药处方数据挖掘 |

## 后续演进方向（v1.2.0 之后）

`v1.2.0` 已落地核心的统一搜索、处方分析、疾病分析（含 Open Targets 预建+实时检索）、处方-疾病对应分析（科研级面积比例 Venn 图 + 4/5 列聚焦网络）、完整 10 项 ADME/Lipinski/BBB 筛选、疾病特异度富集、KEGG 官方全量通路富集（372/373 条含自选通路）及 GraphML/CSV/300DPI PNG/SVG/Markdown 导出。后续可按需扩展的方向：

1. 接入 STRING PPI 蛋白互作子网与网络拓扑中心性（Degree / Betweenness / Closeness）计算；
2. 补齐 HERB / ETCM 2.0 更广药材范围的增量按需检索；
3. 增加多处方对比、方剂聚类与关联规则挖掘模块；
4. 可选的 LLM 机制摘要解释层（严格绑定真实靶点、通路与文献 DOI 引用）。

## 维护原则

- 优先收录可访问网站、可运行仓库、论文配套代码和能支撑二次开发的数据源。
- 对只含单病种 notebook、空仓库、无说明仓库保持低优先级。
- 每次更新时记录检索日期和 GitHub 元数据，避免把短期失效或空仓库排到前列。
