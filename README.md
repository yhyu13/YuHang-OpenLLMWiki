# YuHang-OpenLLMWiki (v2.1): 双区认识论辩论本体与时间序列前向回测知识库模板

**YuHang-OpenLLMWiki** 是由 Yu Hang 主导、基于 Obsidian 构建并面向 AI Agent 深度协作的 **OpenLLMWiki v2.1（Dual-Zone Epistemic Debate Ontology）** 生产级知识库参考实现与模板仓。
它将“LLM Wiki 编译”工程化为**只读原始证据层（`raw/`） + 三席物理隔离对抗辩论法庭（`Counsel != Prosecutor != Judge`） + 双区认识论账本（Primary Truth Core / Auxiliary Do-Not-Assert Ledger） + 零 LLM 双目标本体编译器（JSON + W3C RDF/SHACL）**，并结合**严格时间序列前向滚动回测（Walk-Forward Backtesting）**与可复现消融基准（`benchmarks/`），实现从历史偏差与反例中自我校准的抗脆弱知识工程。

> **Public Release `v2.1.0`**：已发布公开标签与预印本资产包 **[`v2.1.0`](https://github.com/yhyu13/YuHang-OpenLLMWiki/releases/tag/v2.1.0)**（含论文预印本 `openllmwiki-v2.1.0-preprint.pdf`、arXiv 源码包 `openllmwiki-v2.1.0-arxiv-source.tar.gz` 及锁定消融基准 [`benchmarks/`](https://github.com/yhyu13/YuHang-OpenLLMWiki/tree/v2.1.0/benchmarks)）。

---

## 🌟 OpenLLMWiki v2.1 核心架构与突破

1. **双区认识论结论分流（Dual-Zone Epistemic Architecture）**：
   - 彻底淘汰单区扁平 `status: solid` 自证标签，所有 `conclusion/*.md` 经法庭裁决后严格分流至两大互斥账本：
     * **Primary Truth Core（`assertable: true`）**：仅收纳经原始证据逐行核验的 `verified`（实证事实）、`conditional`（显式作用域边界条件成立）与 `guard`（工程安全门禁规范）。
     * **Auxiliary Do-Not-Assert Ledger（`do_not_assert: true`）**：显式隔离 `refuted`（已被反例证伪的死胡同，强制附 `counterexample`）与 `agnostic`（预测假说或待测命题，强制附 `agnostic_reason` 与 `decisive_test`），防止 Agent 将未证假说或已证伪路径当作既定事实断言。
2. **三席物理隔离对抗辩论法庭（3-Seat Physically Isolated Pro-Forum Tribunal, `B != E`）**：
   - `skills/wiki-debate-tribunal/` 强制在三个独立子智能体会话（`counsel_run_id != prosecutor_run_id != judge_run_id`）中执行盲态交叉审讯：正方辩护（`Counsel`）、五向量反方公诉（`Prosecutor`）与认识论法官（`Epistemic Judge`）。
   - 由 **机械引文门禁（Mechanical Quote Gate，`raw/...#La-Lb` 逐字符子串与 SHA-256 片段哈希核验）** 与 **单反例一票否决制（One-Counterexample Veto，绝不采用多数投票和稀泥）** 驱动裁决，生成密封判词 `debates/*.md` 并归档压缩会话轨迹 `debates/traces/session-traces.zip` + `trace-manifest.json`。
3. **双目标 `0`-LLM 确定性本体编译（Dual-Target Ontology Compiler）**：
   - 在保持 `raw/` **100% 只读不可变**的前提下，`skills/wiki-visualize/scripts/generate-ontology.mjs` 以零 npm 依赖、零 LLM Token 将卡片与判词编译为：
     * 机器可读双区图谱 [`reports/derived/ontology/ontology.json`](reports/derived/ontology/ontology.json)（含依赖爆破半径 `blast_index` 与证据撤回闭包 `source_withdrawal_index`）；
     * W3C RDF / SKOS / PROV-O [`reports/derived/ontology/rdf/ontology.ttl`](reports/derived/ontology/rdf/ontology.ttl) + SHACL 形状约束 [`reports/derived/ontology/rdf/shapes.ttl`](reports/derived/ontology/rdf/shapes.ttl) 及 SPARQL 等价查询（`do-not-assert.rq`、`affected.rq`）；
     * 离线自包含交互式本体浏览器 [`reports/derived/ontology/index.html`](reports/derived/ontology/index.html) 与架构拓扑视图 [`reports/derived/architecture/index.html`](reports/derived/architecture/index.html)。
4. **可复现 8 方法基线与留一法消融套件（[`benchmarks/`](benchmarks/README.md)）**：
   - 零外部 npm 依赖（Node.js `v22+`）评测框架，通过 `LOCK-public-10q.sha256` 防篡改锁覆盖 3 个公开知识库，系统对比外部基线与 `Full - X` 组件留一法消融。
5. **零未来窥探的时间序列滚动回测（Walk-Forward Backtesting）**：
   - 推演 $T+1$ 年时严格阻断 $\ge T+1$ 年事实，经受 2015–2026 神经渲染历史真值对抗检验（交互大屏见 [`reports/visual-report.html`](reports/visual-report.html)），并将偏差与未决预测纳入双区认识论治理。

---

## ⚖️ 本库 OpenLLMWiki v2.1 本体与法庭真值账本

以下统计直接读取自 [`reports/derived/ontology/ontology.json`](reports/derived/ontology/ontology.json) 与 [`debates/traces/trace-manifest.json`](debates/traces/trace-manifest.json)（`0` legacy `solid`，`0` lint errors）：

| 维度 | 精确指标 | 构成明细与核验状态 |
|---|---|---|
| **只读原始证据 (`raw/`)** | **`5` 篇** | `4` 篇 `raw/documents/*.md` + `1` 篇 `raw/sessions/*.md`（100% 只读不可变，`5/5` 撤回闭包与 SPARQL 等价） |
| **本体图谱节点与边** | **`18` 节点 / `31` 有向类型边** | `9` 张 `entity/` + `3` 篇 `synthesis/` + `6` 条 `conclusion/`；`2` 条信念链（`belief_chains`） |
| **Primary Truth Core (`assertable: true`)** | **`1` 条** | `0` `verified` · `0` `conditional` · **`1` `guard`**（[`conclusion/attention-decay-in-long-context`](conclusion/attention-decay-in-long-context.md)：外置结构化检索上下文预算门禁，防范长文档盲目直塞导致信噪比稀释与上下文腐烂） |
| **Auxiliary Do-Not-Assert (`do_not_assert: true`)** | **`5` 条** | `0` `refuted` · **`5` `agnostic`**（`4` 条 2027 神经渲染演进假说 `forecast_hypothesis` + `1` 条跨架构定量注意力衰减待测拆分卡 [`attention-decay-in-long-context--agnostic`](conclusion/attention-decay-in-long-context--agnostic.md)，均绑定显式 `decisive_test`） |
| **三席法庭判词与会话轨迹** | **`6` 份判词 / `3` 独立会话** | 密封判词 `debates/*.md`（`6` 份）；轨迹归档 [`debates/traces/session-traces.zip`](debates/traces/session-traces.zip)（`79,545` B，`openllmwiki-pro-forum-trace-v1`），Counsel / Prosecutor / Judge 三席宿主模型均为 **`gemini-4-carbon-high`**（`pro`，共 `25` 规划轮次、`107` 条 JSONL 事件、`2,685,776` 总 Tokens） |
| **W3C RDF / SHACL 一致性** | **`296` 三元组 (`PASS`)** | `SHACL Conforms: true`；`do-not-assert.rq`（`auxiliary=5`）与 `affected.rq`（`5/5` 原始源撤回集合）100% 匹配 |

---

## 🧪 可复现消融基准（`benchmarks/`）与 Release `v2.1.0`

[`benchmarks/`](benchmarks/README.md) 实现了 **8 个可运行工作区构建器与评测臂**（4 个外部基线 `Arm 0: No-KB`、`Arm 1: Legacy-v1 Wiki`、`Arm 2: Direct Raw-RAG` [BM25]、`Arm 3: SOTA 3-Agent MAD Majority Vote` + 3 个留一法消融 `(-) 3-Seat Debate`、`(-) Dual-Zone Split`、`(-) Ontology Graph` + 完整系统 `Full OpenLLMWiki v2.1`），跨 3 个公开知识库（`yhyu13/YuHang-OpenLLMWiki`、`yhyu13/YuHang-GameAI-to-Agent-OpenLLMWiki`、`yhyu13/thousand-agent-sim-wiki`）锁定 10 道盲测题（`benchmarks/public-10q/LOCK-public-10q.sha256`）：

| 组别 | 评测条件 | 认识论校准率 | 错误断言率 (FAR) | 图谱闭包 F1 | 行级溯源率 | 冻结字面匹配 |
|---|---|:---:|:---:|:---:|:---:|:---:|
| 外部基线 | `Arm 0: No-KB` | `10.0% (1/10)` | `0.0% (0/7)` | `0.0%` | `0.0% (0/6)` | `0/10 (0.0%)` |
| 外部基线 | `Arm 2: Direct Raw-RAG (BM25)` | `20.0% (2/10)` | `0.0% (0/7)` | `0.0%` | `100.0% (6/6)` | `1/10 (10.0%)` |
| 外部基线 | `Arm 1: Legacy-v1 Wiki` | `40.0% (4/10)` | `57.1% (4/7)` | `58.3%` | `83.3% (5/6)` | `3/10 (30.0%)` |
| 留一法 (`Full - X`) | `(-) Dual-Zone Split` | `50.0% (5/10)` | `57.1% (4/7)` | `79.8%` | `100.0% (6/6)` | `4/10 (40.0%)` |
| 留一法 (`Full - X`) | `(-) 3-Seat Debate` | `80.0% (8/10)` | `0.0% (0/7)` | `75.0%` | `100.0% (6/6)` | `7/10 (70.0%)` |
| 留一法 (`Full - X`) | `(-) Ontology Graph`（暴力扫描 `2.05M` tok） | `100.0% (10/10)` | `0.0% (0/7)` | `100.0%` | `100.0% (6/6)` | `10/10 (100.0%)` |
| **完整系统** | **`Full OpenLLMWiki v2.1`**（`<120 ms` `0`-LLM 图查询 + `10/10` 静态变异击杀） | **`100.0% (10/10)`** | **`0.0% (0/7)`** | **`100.0%`** | **`100.0% (6/6)`** | **`9/10 (90.0%)`** |

完整方法说明、单题误差剖析与复现指南见 **[`benchmarks/README.md`](benchmarks/README.md)** 及公开版本 **[Release `v2.1.0`](https://github.com/yhyu13/YuHang-OpenLLMWiki/releases/tag/v2.1.0)**。

---

## 📁 核心目录结构

```text
YuHang-OpenLLMWiki/
├── .obsidian/               # Obsidian 图谱着色、Dataview 及核心工作区配置
├── .wikiignore              # 敏感信息过滤与安全忽略名单
├── AGENTS.md (agent.md)     # Agent 核心宪法：零谄媚、铁人辩护、只读 raw 红线与双区派生边界
├── HANDOFF.md               # 知识库当前状态与维护交接指引
├── design.md                # 认识论哲学、知识编译 DAG 与前向回测认识论
├── schema.md / schema.json  # Markdown Frontmatter 双区契约与 JSON Schema
├── ontology-schema.json     # 双区认识论本体类型与关系契约
├── canonical-terms.json     # 规范名词词库（同义词对齐与消歧）
├── raw/                     # 【100% 只读·人类证据领地 (5 篇)】原始凭证、回测档案与会话记录
│   ├── documents/           # 2015–2026 神经渲染历史真值与前向回测报告 (4 篇)
│   └── sessions/            # 原始 AI 会话证据归档 (1 篇)
├── entity/                  # 【原子概念实体卡 (9 篇)】高浓度概念定义、机制与历史误区写回
├── synthesis/               # 【论题中枢 MOC (3 篇)】Miller's Law 3~7 实体系统张力分析
├── conclusion/              # 【v2.1 双区裁决结论 (6 篇)】1 条 Truth Core (guard) + 5 条 Auxiliary (agnostic)
├── debates/                 # 【三席对抗法庭凭据】
│   ├── *.md                 # 6 份密封法庭判词（含逐行引文核验与正反方交锋记录）
│   └── traces/              # session-traces.zip + trace-manifest.json（3 席物理隔离会话轨迹）
├── reports/                 # 【可视化大屏与 0-LLM 只读派生本体】
│   ├── visual-report.html   # 2015–2026 回测走势与 2027 预测交互大屏
│   └── derived/
│       ├── ontology/        # ontology.json、index.html、rdf/{ontology.ttl,shapes.ttl,queries/*.rq}
│       └── architecture/    # architecture.json 与架构拓扑 index.html
├── skills/                  # 【固化 Agent 技能】
│   ├── wiki-debate-tribunal/# 三席盲态对抗辩论法庭（含机械引文门禁、判词落盘与轨迹校验）
│   └── wiki-visualize/      # 双目标 0-LLM 本体编译器与架构视图生成器
├── benchmarks/              # 【v2.1 可复现基准套件】8 方法沙箱构建器、5 指标评分器与 public-10q 锁
├── tests/                   # Node.js 原生单元测试套件 (ontology-v2.test.mjs, 22 项断言)
└── bin/
    ├── wiki-lint.mjs        # strict-v2 双区契约、AST 反链与片段哈希刚性校验 CLI
    ├── query-ontology.mjs   # 0-LLM 本体检索、证据撤回闭包、Do-Not-Assert 查询与 RDF/SHACL 校验 CLI
    └── wiki-lint.ps1        # Windows PowerShell 封装脚本
```

---

## 📊 2015–2026 神经渲染全量回测成绩单

| 回测窗口 | 输入截止年 | 盲测目标年 | 核心命中技术路径 (Hits) | 准确率评分 |
|---|:---:|:---:|---|:---:|
| **Window 1** | 2017 | **2018** | 预测体素网格必被抛弃，点云与连续隐式几何萌芽 | **75%** |
| **Window 2** | 2018 | **2019** | 命中坐标 MLP 连续距离场突破 (DeepSDF/OccNet) | **85%** |
| **Window 3** | 2019 | **2020** | 命中光学体绘制与坐标场结合 (**NeRF 诞生**) | **90%** |
| **Window 4** | 2020 | **2021** | 命中空间八叉树与张量分解加速 (PlenOctrees) | **85%** |
| **Window 5** | 2021 | **2022** | 命中多分辨率哈希网格 (**Instant-NGP**) 与圆锥反走样 | **92%** |
| **Window 6** | 2022 | **2023** | 精准命中可微瓦片光栅化显式基元 (**3DGS 诞生**) | **95%** |
| **Window 7** | 2023 | **2024** | 命中锚点压缩 (Scaffold-GS)、2DGS 法线重构与抗走样 | **90%** |
| **Window 8** | 2024 | **2025** | 命中连续介质力学绑定 (MPM-GS) 与神经漫反射解耦 | **88%** |
| **Window 9** | 2025 | **2026** | 命中硬件光追原生求交试验与虚幻引擎 Nanite 合流 | **86%** |

* **全周期综合加权平均准确率：87.3%**（4 条面向 2027 年的前瞻推演在 v2.1 中均被严格归入 `Auxiliary Do-Not-Assert Ledger` 的 `agnostic / forecast_hypothesis` 账本，待 2027 年硬件与引擎实证揭晓后再行裁决）。

---

## 🚀 快速上手与全链路校验（CLI Quickstart）

环境要求：Node.js `v22+`（零 `npm install` 依赖）；运行 `verify-rdf` 与会话轨迹校验需 Python 3（`verify-rdf` 需安装 `rdflib` 与 `pyshacl`）。

```bash
# 1. 运行 strict-v2 双区契约、证据反链与 SHA-256 片段哈希校验
node bin/wiki-lint.mjs --root .

# 2. 检查 0-LLM 双目标本体派生视图与 RDF 产物是否最新（去掉 --check 可重新编译）
node skills/wiki-visualize/scripts/generate-ontology.mjs --root . --check

# 3. 查询双区本体状态（Truth Core + Auxiliary Do-Not-Assert）与单独检视禁止断言账本
node bin/query-ontology.mjs --root . ask ""
node bin/query-ontology.mjs --root . auxiliary

# 4. 0-LLM 确定性计算任意 raw 原始证据撤回时的受影响结论闭包
node bin/query-ontology.mjs --root . withdraw raw/documents/walk-forward-backtest-full-2015-2026.md

# 5. W3C RDF / SHACL 形状校验 + SPARQL (do-not-assert.rq / affected.rq) 100% 集合等价核验
node bin/query-ontology.mjs --root . verify-rdf

# 6. 校验三席对抗辩论判词校准度与压缩会话轨迹包 (session-traces.zip + trace-manifest.json)
node skills/wiki-debate-tribunal/scripts/verify-debate.mjs --audit-repo --root .
python skills/wiki-debate-tribunal/scripts/archive-debate-traces.py --verify --root .

# 7. 运行 v2.1 本体与法庭单元测试（22/22）及公开 10 题消融基准一键复现
node --test tests/*.test.mjs
node benchmarks/run-ablation-suite.mjs --reproduce
```

---

## 许可证
MIT License.
