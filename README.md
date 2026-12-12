# Awesome Traditional Chinese Medicine

> 中医药基础药物信息查询、处方分析、疾病分析、处方-疾病对应分析、网络药理学、知识图谱与可视化相关数据库、网站、开源工具索引，以及正式发布的 **TCM Insight v1.1.0** 在线工作台。  
> 最近更新：2026-12-12（`v1.1.0` 正式发版）。已排除用户指定的 `salahalsh/NeXus`，并优先收录可直接访问、可复用或可二次开发的资源。

## 文档导航

- **在线工作台（v1.1.0）**：[https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/](https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/)
- **版本开发文档**：[docs/v1.1.0-开发文档.md](./docs/v1.1.0-开发文档.md)（疾病分析 + 处方-疾病 Venn 交集与聚焦网络） · [docs/v1.0.1-开发文档.md](./docs/v1.0.1-开发文档.md)（五级通路-疾病串联与节点详情重构） · [docs/v1.0.0-开发文档.md](./docs/v1.0.0-开发文档.md)（完整开发演进、零假数据审计与 TCMSP 重复成分合并证据）
- **用户使用文档**：[docs/用户使用文档.md](./docs/用户使用文档.md)（各模块操作指南、算法数学原理与原始数据溯源）
- **全网高相关性清单**：[相关性资源集/Traditional_Chinese_Medicine_全网高相关性项目清单.md](./相关性资源集/Traditional_Chinese_Medicine_全网高相关性项目清单.md)

## 项目定位

本项目包含两部分：
1. **高质量中医药资源索引与选型基线**（涵盖 `TCMSP`、`SymMap`、`HERB`、`ETCM`、`KEGG`、`BATMAN-TCM` 及主流开源网络药理工具）；
2. **TCM Insight v1.1.0 真实可用在线平台**：围绕 `方剂 / 药材 / 活性成分 / 人类靶点 / KEGG 通路 / 临床疾病` 六层实体提供纯前端全量查询、处方分析、疾病分析、处方-疾病交集对应分析、网络药理与富集可视化。

## 在线工具平台（TCM Insight v1.1.0）

在线访问：[https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/](https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/)

GitHub Pages 部署的是 `app/` 静态站点（总数据体积仅 ~986 KB，gzip 后约 ~185 KB）。自定义处方在线上版本保存在浏览器 `localStorage`；本地 `npm run dev` 会持久写入 `app/data/custom-formulas.json` 并支持本地 R `clusterProfiler`。

本地启动：

```bash
npm run dev
```

`v1.1.0` 核心能力（零假数据、全真实公开库）：

- **统一查询与分页分类浏览**：718 味药材（TCMSP 502 ∪ SymMap v2.0 698 并集，零「待补充」）、53 首经典方剂、1,715 个去重活性成分、521 个人类 HGNC 标准化靶点、336 条官方 KEGG 人类通路（104 条中英对照）、402 种临床疾病（125 种高频中英对照，已合并同义重复词）。
- **处方分析**：自动清洗剂量、支持南北沙参/生熟地/赤白芍/苍白术合写拆分与别名匹配，统计四气五味归经并基于真实共享成分与靶点生成核心药对；支持自定义处方保存。
- **疾病分析（`v1.1.0` 新增）**：像输入处方药材一样输入一个或多个中/英文疾病名（支持 6 组临床预设或从全库 402 种疾病中搜索勾选），实时输出关联人类 HGNC 靶点、KEGG 通路超几何富集 Top 10 与三层映射网络（`疾病 → 靶点 → KEGG 通路`），支持一键送入 GO/KEGG 实时富集与 SVG/PNG/CSV/JSON 导出。
- **处方-疾病对应分析（`v1.1.0` 新增）**：根据当前处方主治自动推荐适配疾病组，也支持自由输入或全库复选任意目标疾病；自动绘制**处方靶点 ∩ 疾病靶点 Venn 图**（含覆盖率、Jaccard 与超几何交集检验 P 值）、计算交集 KEGG 通路，并生成 **4 列（处方→共享靶点→通路→疾病）** 或 **5 列（含活性成分）** 聚焦网络图（完整继承 `v1.0.1` 的通路↔疾病共享靶点紫红加粗边、虚线回退开关与点击详情），支持 Venn SVG、网络 SVG/PNG、GraphML、CSV 与 Markdown 报告导出。
- **网络药理学与 ADME 筛选**：支持 OB / DL 阈值、保留药典指标成分、靶点置信度（95=实验验证，70–92=SVM/RF 预测）实时过滤；画布升级为**五级串联核心子网**（`药材 → 成分 → 靶点 → 通路 → 疾病`，基于共享靶点动态加粗连线 + 未连通疾病直连虚线开关 + 点击高亮上下游链路与 5 类实体专属详情面板），并支持一键导出完整全量网络（含 `shared_targets`）。
- **疾病特异度富集 & KEGG 通路富集**：
  - 疾病富集采用「全库药材背景特异度 Z-score + 精确超几何检验 P/BH-FDR」，抑制槲皮素/β-谷甾醇等广谱万金油成分偏置；
  - KEGG 通路支持按官方 BRITE 大类、P/FDR 显著性与最少靶点数筛选，默认展示 Top 10 并同步网络图第 4 列，同时支持可搜索复选框**自主挑选任意通路**；
  - 「GO / KEGG 实时」支持本地 R `clusterProfiler` 或在线 `g:Profiler` 全人类基因组富集，并接受来自「疾病分析」与「处方-疾病对应」推送的专属基因集。
- **完整科研导出**：完整网络边 CSV、Cytoscape GraphML、分析 JSON、Venn SVG、网络图 SVG / 2x 高清 PNG、疾病富集 CSV、KEGG 通路富集 CSV、带筛选参数与溯源信息的 Markdown 报告。

### 数据同步与构建

前端数据位于 `app/data/*.json`，支持全量真实库构建与四库种子刷新：

```bash
npm run sync:full   # 合并 SymMap v2.0 (698) + TCMSP (502) + KEGG 官方人类通路 (373) 并去重
npm run sync:data   # 刷新核心种子外部四库 ID
```

当前快照规模（`v1.1.0`，2026-12-12）：方剂 53 条、药材 718 味（587 味含活性成分）、去重成分 1,715 个（已合并 32 组 39 条 TCMSP 重复 `MOL_ID`）、人类标准化靶点 521 个（463 个含 KEGG 通路）、官方 KEGG 通路 336 条（零伪造分数）、临床疾病 402 种（125 种中英对照，已合并 6 组近重复词并过滤 6 条 TTD 非疾病词）。详细数据溯源与算法原理见 [docs/用户使用文档.md](./docs/用户使用文档.md)。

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

## 后续演进方向（v1.1.0 之后）

`v1.1.0` 已落地核心的统一搜索、处方分析、疾病分析、处方-疾病对应分析（Venn 交集 + 4/5 列聚焦网络）、ADME/置信度筛选、疾病特异度富集、KEGG 官方全量通路富集（含自选通路）及 GraphML/CSV/PNG/SVG/Markdown 导出。后续可按需扩展的方向：

1. 接入 STRING PPI 蛋白互作子网与网络拓扑中心性（Degree / Betweenness / Closeness）计算；
2. 补齐 HERB / ETCM 2.0 更广药材范围的增量按需检索；
3. 增加多处方对比、方剂聚类与关联规则挖掘模块；
4. 可选的 LLM 机制摘要解释层（严格绑定真实靶点、通路与文献 DOI 引用）。

## 维护原则

- 优先收录可访问网站、可运行仓库、论文配套代码和能支撑二次开发的数据源。
- 对只含单病种 notebook、空仓库、无说明仓库保持低优先级。
- 每次更新时记录检索日期和 GitHub 元数据，避免把短期失效或空仓库排到前列。
