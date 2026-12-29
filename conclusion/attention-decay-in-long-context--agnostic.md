---
type: conclusion
claim: "跨不同底层架构的百万级长上下文模型在直塞多文档时普适发生软注意力熵增与中段事实召回定量衰减"
status: agnostic
confidence: hypothesis
scope_boundary: "涵盖原卡越界宣称的跨多款不同底层旗舰架构（稠密软注意力、高维稀疏注意力、线性注意力或混合状态空间模型）且独立于多轮会话口误污染与 Prompt 格式变量的 128k–2M 单轮多文档直塞注意力熵增及中段召回衰减普适经验假说；当前 raw/ 语料仅含 18 行定性对话记录，无任何跨架构受控定量实验数据支撑。"
lineage_parent: "conclusion/attention-decay-in-long-context"
superseded_by: "[[conclusion/attention-decay-in-long-context]]"
evidence_sources:
  - "[[raw/sessions/2026-12-11-rag-vs-finetuning.md#L13-L18]]"
evidence_hashes:
  - "raw/sessions/2026-12-11-rag-vs-finetuning.md#L13-L18:028faf342ce15158344e8f04de39679898e37d4d3d87fce2eb38d10601432c13"
related_entities:
  - "[[entity/context-rot]]"
  - "[[entity/epistemic-drift]]"
falsification_condition: "若受控跨架构基准实验证明至少一类现役百万级长上下文架构在固定 Prompt 格式与单轮洁净多文档输入后，中段事实召回率与跨段推理准确率未随背景文档填充发生统计显著衰减，或注意力权重分布未呈现系统性熵增平缓化，则该跨架构普适经验衰减假说证伪。"
strongest_dissent: "高维稀疏注意力、硬聚类注意力或混合状态空间架构可在百万 token 尺度保持局部高信噪比聚焦，且原会话记录中的生产准确率下降混杂了多轮长对话积累未纠正口误与假设导致的自强化认知漂移，在缺乏单轮受控消融基准前不可外推为跨一切底层架构的静态注意力熵增定律。"
agnostic_reason: insufficient_evidence
decisive_test: "构建跨至少三类不同底层架构（稠密 Transformer 软注意力、高维稀疏注意力、混合 SSM/线性注意力）在 128k–2M 上下文窗口下的受控消融基准：严格正交分离“单轮洁净多文档直塞”、“多轮含噪长会话累积”与“外置结构化实体 RAG”三种工况并固定 Prompt 格式，定量测量首/中/尾位置多跳事实召回率、注意力分配矩阵香农熵（Attention Entropy）曲线及跨段语义综合准确率。"
debate_ref: "debates/attention-decay-in-long-context--agnostic.md"
updated: 2026-12-29
---

# [AUXILIARY · DO NOT ASSERT AS FACT] 跨不同底层架构的百万级长上下文模型在直塞多文档时普适发生软注意力熵增与中段事实召回定量衰减

> **Epistemic Zone**: `auxiliary` (`status: agnostic`, `do_not_assert: true`)
> **Lineage Parent**: [[conclusion/attention-decay-in-long-context]]
> **Debate Receipt**: [[debates/attention-decay-in-long-context--agnostic.md]]

### 适用边界 (Scope Boundary)
涵盖原卡越界宣称的跨多款不同底层旗舰架构（稠密软注意力、高维稀疏注意力、线性注意力或混合状态空间模型）且独立于多轮会话口误污染与 Prompt 格式变量的 128k–2M 单轮多文档直塞注意力熵增及中段召回衰减普适经验假说；当前 raw/ 语料仅含 18 行定性对话记录，无任何跨架构受控定量实验数据支撑。

### 待决原因与判别实验 (Agnostic Reason & Decisive Test)
- **Reason**: `insufficient_evidence`
- **Decisive Test**: 构建跨至少三类不同底层架构（稠密 Transformer 软注意力、高维稀疏注意力、混合 SSM/线性注意力）在 128k–2M 上下文窗口下的受控消融基准：严格正交分离“单轮洁净多文档直塞”、“多轮含噪长会话累积”与“外置结构化实体 RAG”三种工况并固定 Prompt 格式，定量测量首/中/尾位置多跳事实召回率、注意力分配矩阵香农熵（Attention Entropy）曲线及跨段语义综合准确率。

### 裁决溯源 (Tribunal Split Rationale)
依司法第一定律剔除原卡误把第 14 行正文括号文本“（Line 45-78）”抄作文件行锚点的越界引用（2026-12-11-rag-vs-finetuning.md#L45-L78，文件共 18 行），重锚定至实际会话段落 #L11-L18。起诉方 IND-01 与 IND-02 两项致命指控成立：该 18 行定性架构对话完全不含实测注意力熵增数值、Softmax 平缓化曲线或跨多款底层架构旗舰模型的复现实验日志（L15 实为警示 NIAH 假阳性不代表推理稳健，L17 指出多轮未纠正口误与假设引发认知漂移），依司法第二定律严禁授予普适经验事实（verified）。但该会话确已核准受管仓库（applies_to: repo:yuhang-ai-repo-vault、repo:yhstack；enforced_by: skill_sync.py、verify_yhstack.py）的上下文预算与外置结构化实体检索防护策略。依司法第四定律（Example C），裁定主卡以 verdict_status: guard 留驻真理核以守护上述工程绑定，同时将原卡未经实测的跨底层架构百万级上下文普适经验衰减主张剥离至 split_auxiliary（status: agnostic，agnostic_reason: insufficient_evidence）。
