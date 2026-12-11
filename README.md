# OpenLLM-Wiki: Obsidian LLM Wiki 知识库模板

**OpenLLM-Wiki** 是基于 Obsidian 构建、专为与 AI Agent 协作而设计的通用领域知识库模板。
它将 Karpathy 的“LLM Wiki 编译”理念工程化，通过严格的分层契约、反谄媚（Anti-sycophancy）认识论哲学与自动化 CLI 校验，把人类原始资料与对话记录编译为高密度、抗脆弱、互联的知识网络。

---

## 一、 核心目录与权责划分

```
openllmwiki/
├── .obsidian/               # Obsidian 图谱着色、Dataview 及核心工作区配置
├── .wikiignore              # 敏感信息过滤与安全忽略名单
├── AGENTS.md (agent.md)     # Agent 核心宪法：零谄媚、铁人辩护、只读红线
├── schema.md                # Markdown Frontmatter 结构与正文规范
├── schema.json              # 供 CLI 机械校验的 JSON Schema
├── design.md                # 认识论哲学与知识编译 DAG 设计说明
├── canonical-terms.json     # 规范名词词库（同义词对齐与消歧）
├── raw/                     # 【只读·人类领地】原始凭证、对话 Session dump 与文献
│   ├── sessions/            # 完整 AI 会话记录 (YYYY-MM-DD-slug.md)
│   └── documents/           # 外部研报、参考图书、一手凭证
├── entity/                  # 【Agent提炼·原子概念】严格定义的实体与核心术语
├── synthesis/               # 【论题中枢 (MOC)】限制 3~7 个实体的系统张力分析
├── conclusion/              # 【原子推论·抗脆弱认知】一文一主张，带铁人反辩与证伪条件
└── bin/
    ├── wiki-lint.mjs        # 基于 AST 与契约的刚性检查 CLI
    └── wiki-lint.ps1        # Windows 一键执行封装脚本
```

---

## 二、 核心哲学原则

1. **零谄媚 (Zero Sycophancy)**：Agent 拒绝说客套话或无原则附和用户，以苏格拉底式审问指出论述漏洞。
2. **铁人辩护 (Steel-man Principle)**：任何硬结论必须自备反方最强辩护论据（`strongest_dissent`）。
3. **可伪伪性 (Falsifiability)**：无法被证明为错的主张禁止沉淀，必须附带失效条件（`falsification_condition`）。
4. **单主张原子化 (Atomic Claims)**：每个结论文件只沉淀一个清晰断言，杜绝含糊其辞的复合陈述。
5. **拒绝组合爆炸**：否决物理 `connection/` 文件堆，微观连接内嵌于双链，宏观网络收敛为受控的 `synthesis/` 专题。

---

## 三、 快速上手与使用

### 1. 验证规范完整性 (Lint)
```bash
# 使用 Node.js 直接运行
npm run lint
# 或在 Windows PowerShell 下直接运行
./bin/wiki-lint.ps1
```

### 2. 人类沉淀第一步：丢入原始会话
将一次高质量深度探讨直接导出或粘贴为 Markdown 文件，放入 `raw/sessions/2026-xx-xx-topic.md`。

### 3. 唤起 Agent 编译
在支持 Agent 的环境中（如 Cindy, Codex CLI, Claude Code），指令 Agent：
> "请按照 AGENTS.md 契约，对 `raw/sessions/...` 进行编译，提纯新实体并产出结论卡，最后运行 lint 确保通过。"

---

## 四、 许可证
MIT License.
