# 文案工作台 V1.2

Windows x64 与 macOS 双架构增量版本。Mac 选包、原生测试结果和内测清单见 [macOS 交付与验收](docs/V1.2-macOS交付与验收.md)。使用、升级和课堂操作请阅读 [使用与升级](docs/V1.2-使用与升级.md)，实际验证范围请阅读 [回归报告](docs/V1.2-回归报告.md)。以下 V1.1 文档保留为历史设计。

# 个人/企业文案工作台桌面端（V1.1）· 完整开发包

本开发包专为 **Google Antigravity（反重力客户端）** 与 **OpenAI Codex** 等 AI 编程代理设计，包含产品需求说明书（PRD）、技术架构文档、可双击预览的高保真 UI 原型、供集成及验证的 TypeScript 核心模块（知识库解析与 L1/L2 防火墙、完整系统提示词、结构化卡片解析器、流式 LLM 客户端）以及分阶段 AI 研发指令集。

## 核心产品定位（支撑 299 元独立软件价值感）
- **形态**：Win / Mac 跨平台桌面客户端（Electron + React + Vite + Tailwind），同时提供非生产静态 Web 原型。
- **核心卖点**：
  1. **全局快捷键闪唤**：系统托盘常驻，`Alt+Shift+W`（Mac: `Option+Shift+W`）随时呼出/隐藏，随手记录灵感胶囊。
  2. **本地隐私 + 可视化知识库与 L1/L2 防火墙**：拖入 `.md` / `.txt` / `.docx` 知识库（无缝承接《个人知识库 V1.1》与《企业知识库 V1.0》产物），自动提取 5 项核心 DNA；切换【企业官号模式】时强制开启 L1 对外品宣防火墙，按审核分区隔离 L2 内部报价与合同风控信息。
  3. **三栏专业创作台**：左栏会话与知识库、中栏输入与 4 模式直达（朋友圈 / 公众号 / 视频号 / 一键三端联动）、右栏**结构化独立卡片**（一键复制朋友圈主文、独立复制评论区神补刀、一键复制纯净口播逐字稿并自动统计字数与口播时长）。
  4. **独立“历史文稿资产库”**：与聊天记录分离，满意成稿一键入库，支持按平台/标签筛选、全文搜索、星标收藏、标记“已发布”、导出 Markdown/Word。
  5. **内置“企业高效助手”扩展舱**：集成 3 大企业高频 Skill（决策待办拆解官 / 商业避坑初审官 / 客户背调与商业提案参谋），打造完整桌面 AI 办公套件。
  6. **自有 Token 网关对接**：保留 Base URL、API Key、模型及连通性测试。

## 开发包目录结构
```text
copywriting-workbench-desktop-devpack/
├── README.md                                  # 本说明文件
├── AGENTS.md                                  # 工程全局上下文规范（Codex / 通用 Agent 自动读取）
├── GEMINI.md                                  # 工程全局上下文规范（Antigravity 反重力客户端自动读取）
├── docs/
│   ├── 01-PRD_产品需求与交互设计说明书.md        # 完整功能规格、交互细节与验收标准
│   ├── 02-TECH_SPEC_系统架构与数据库设计.md      # Electron 架构、本地存储 Schema、IPC 通信与构建打包指南
│   ├── 03-ANTIGRAVITY_CODEX_分步开发指令集.md    # 5 阶段分步开发 Prompt（直接复制喂给 AI 编程工具）
│   └── ui-prototype-preview.html              # 双击即可在浏览器体验的高保真三栏 UI 原型
├── starter-core/                              # 待集成验证的核心 TypeScript 业务模块
│   ├── package.template.json                  # 推荐依赖配置
│   ├── types/workbench.ts                     # 完整 TypeScript 类型定义
│   └── core/
│       ├── kbParser.ts                        # 知识库解析、模式自动识别与 L1/L2 硬防火墙切片器
│       ├── prompts.ts                         # 文案工作台全模式 + 4个快捷微调 + 3大企业Skill完整提示词
│       ├── outputParser.ts                    # AI 输出结构化拆卡解析器（朋友圈/公众号/视频号独立卡片）
│       └── llmClient.ts                       # OpenAI 兼容 SSE 流式请求器
└── fixtures/                                  # 测试夹具
    ├── sample-personal-kb.md                  # 个人创作知识库测试文件
    ├── sample-enterprise-kb-l2-trap.md        # 企业知识库测试文件（含 L2 报价/合同红线防火墙陷阱）
    └── sample-test-inputs.json                # 端到端测试输入集
```

## 10 分钟快速启动指南（Antigravity / Codex）
1. **先看原型**：用浏览器直接打开 `docs/ui-prototype-preview.html`，确认三栏交互、卡片拆分与 L1 防火墙视觉效果。
2. **初始化工程**：新建空项目文件夹（如 `ai-copywriting-workbench`），将本开发包完整放入项目根目录（确保 `AGENTS.md` 与 `GEMINI.md` 位于根目录）。
3. **分步驱动开发**：打开 `docs/03-ANTIGRAVITY_CODEX_分步开发指令集.md`，按 Prompt 1 → Prompt 5 依次发送给 Antigravity 或 Codex，并指示其直接复用 `starter-core/` 中的现成核心代码。
4. **夹具验收**：启动应用后，导入 `fixtures/sample-enterprise-kb-l2-trap.md`，使用 `fixtures/sample-test-inputs.json` 中的测试用例验证 L1 防火墙、三端卡片拆分、文稿入库与全局快捷键。

## V1.1 开发顺序
先阅读 `docs/04-软件授权与激活码生成工具.md` 及 `docs/05-审查修订与验收清单.md`。Windows 桌面客户端、独立管理员工具、构建方式和验收结果见 [Windows V1.1 交付与验收](docs/06-Windows交付与验收.md)。


## V1.1 强制修订（优先于旧版残留描述）
- 桌面端授权为必需：按 `docs/04-软件授权与激活码生成工具.md` 实现。未激活禁止真实模型请求及核心创作；允许进入激活、设置和导出已有数据。授权和模型 API Key 独立。
- 禁止实现任何余额、充值、计费估算、扣减、余额查询接口或对应数据字段；模型服务仅保留 Base URL、API Key、模型、连接测试。历史配置中的旧计费字段忽略并删除，不迁移。
- Electron 主进程负责验证授权及模型请求；渲染进程不得读取密钥，使用受限 IPC，生产 Web 兜底不开放真实模型请求。开发原型/静态演示不能当成已激活客户端。
- 知识库分区是输入隔离措施，并非防泄密保证。导入后明确预览并确认 L1；无法可靠识别分区时拒绝发送。企业内用 L2 必须显式确认模型接收方，L3 不发送。会话按主体、知识库、用途隔离，切换时新建上下文；手工输入与附件同样需审核，禁止将内部历史/原文发送到对外会话。
- 样例为虚构测试数据，生产不自动加载。主进程校验许可、网络端点及会话用途。导出 Word 必须生成有效 DOCX（不以改扩展名冒充）。统一默认快捷键 Alt+Shift+W（macOS Option+Shift+W）；具体可改。
- Windows 优先；未完成安装、签名、实机测试前不得宣称生产可用。
