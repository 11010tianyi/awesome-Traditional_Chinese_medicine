# Awesome Traditional Chinese Medicine

> 中医药基础药物信息查询、处方分析、网络药理学、知识图谱与可视化相关数据库、网站、开源工具和研究代码索引。  
> 整理时间：2026-05-16。已排除用户指定的 `salahalsh/NeXus`，并优先收录可直接访问、可复用或可二次开发的资源。

## 结论

全网已有一批可用项目和网站，不建议从零开始先造工具站。更现实的路线是：先用本项目做高质量索引和选型基线；后续如要开发，可围绕 `药材/成分/靶点/疾病/通路/处方` 做聚合查询与可视化前端。

最接近你需求的资源分为三类：

- 数据库/网站：`TCMSP`、`BATMAN-TCM`、`HERB`、`ETCM`、`SymMap`、`TCMID`、`TCM-ID`、`TCMSID`。
- 网络药理学/处方分析工具：`TCMNP`、`HerbiV`、`TCMNPAS`、`TCM-NetMiner`、`NP-TCMtarget`、`immcp`、`SinoMedMiner`。
- 可视化与通用分析底座：`Cytoscape`、`STRING`、`SwissTargetPrediction`、`Enrichr`、`clusterProfiler`、`NetworkX`、`igraph`。

## 高相关性清单

完整排序表、分项链接和使用建议见：

- [Traditional_Chinese_Medicine_全网高相关性项目清单.md](./相关性资源集/Traditional_Chinese_Medicine_全网高相关性项目清单.md)

## 在线工具平台（TCM Insight）

在线访问：[https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/](https://11010tianyi.github.io/awesome-Traditional_Chinese_medicine/)

GitHub Pages 部署的是 `app/` 静态站点。自定义处方在线上版本会保存在浏览器本地，不会写回仓库；本地 `npm run dev` 仍可写入 `app/data/custom-formulas.json`。

本地启动：

```bash
npm run dev
```

运行后访问终端输出的本地地址。当前真实可用版包含：

- 统一查询与分页分类浏览：718 味药材（TCMSP 502 ∪ SymMap v2.0 698 并集）、53 首经典方剂、1,750 个活性成分、521 个人类 HGNC 标准化靶点、414 种临床疾病（113 种高频中英双语）、13 条经典通路一框检索。
- 处方分析：支持剂量化清洗、南北沙参/生熟地/赤白芍/苍白术等合写自动拆分与别名匹配，统计四气五味归经，基于真实共享成分与靶点生成核心药对；支持自定义处方保存。
- 网络药理学与 ADME 筛选：支持 OB / DL 阈值、保留药典指标成分与靶点置信度（95 为实验验证靶点，70–92 为 SVM/RF 预测分数）实时过滤；自动渲染清晰核心子网并保留全量网络用于导出。
- 疾病富集与 GO/KEGG 分析：纯前端实时计算「特异度富集 Z-score」（以全库 585 味活性药材为背景抑制槲皮素/β-谷甾醇等万金油成分偏置）与精确超几何检验 P 值 / BH-FDR，高频疾病中英双语展示；并支持本地 R/clusterProfiler 或在线 g:Profiler 实时跑 GO/KEGG 富集。
- 完整导出：完整网络边 CSV、Cytoscape GraphML、分析 JSON、网络图 SVG / 2x 高清 PNG、疾病富集 CSV、带筛选参数与数据溯源的 Markdown 报告。

### 数据同步

前端数据位于 `app/data/*.json`，支持全量真实库构建与常规同步：

```bash
npm run sync:full   # 合并 SymMap v2.0 (698) + TCMSP (502) 全量真实网络
npm run sync:data   # 刷新核心种子外部四库 ID
```

当前数据源覆盖：

- `TCMSP`（`https://old.tcmsp-e.com/tcmsp.php`）：全量 502 味药材及活性成分（OB≥30%, DL≥0.18）、成分-靶点（实验验证记 95 分，SVM/RF 预测按百分制换算）、靶点-疾病（TTD/DrugBank）真实关联。
- `SymMap v2.0`（`http://www.symmap.org/`）：导入官方 SMHB（698 味活跃药材性味归经/别名/分类）、SMTT（20,965 人类 HGNC 基因符号标准化）及 210 味独有药材分子关联。
- `HERB`（`http://herb.ac.cn/`）：通过公开接口及交叉索引对齐药材 HERB ID。
- `ETCM`（`http://www.tcmip.cn/ETCM/`）：保留已校验核心药材与经典方剂精确映射。

当前快照规模（2026-12-12）：方剂 53 条、药材 718 味（585 味含活性成分关联）、活性成分 1,750 个、人类标准化靶点 521 个、临床疾病 414 种（113 种高频中英对照）、内置经典通路 13 条。详细覆盖率见 `app/data/sync-status.json`。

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

## 后续开发建议

如果后续要把这个 awesome 项目扩展成工具网站，建议优先做一个轻量 MVP：

1. 药材/方剂/成分/疾病统一搜索。
2. 成分-靶点-疾病-通路网络图。
3. 处方组成分析、药味归经统计、共现网络和核心药对。
4. TCMSP/HERB/ETCM/SymMap 等来源字段对照表。
5. Cytoscape/GraphML/CSV/PNG 导出。

## 维护原则

- 优先收录可访问网站、可运行仓库、论文配套代码和能支撑二次开发的数据源。
- 对只含单病种 notebook、空仓库、无说明仓库保持低优先级。
- 每次更新时记录检索日期和 GitHub 元数据，避免把短期失效或空仓库排到前列。
