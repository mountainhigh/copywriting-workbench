# Antigravity（反重力客户端）& Codex 分步开发指令集

请严格按以下 **5 个阶段 Prompt** 依次发送给 Antigravity 或 Codex。每完成一个阶段，先运行 `npm run dev` 验证画面与控制台无报错，再发下一条。

---

## 阶段 1：初始化工程脚手架与导入 `starter-core/` 核心引擎

> **复制发送给 Antigravity / Codex：**
> ```text
> 请阅读根目录下的 AGENTS.md、GEMINI.md、docs/01-PRD_产品需求与交互设计说明书.md 和 docs/02-TECH_SPEC_系统架构与数据库设计.md。
> 
> 现在执行阶段 1（工程初始化与核心模块落位）：
> 1. 参考 starter-core/package.template.json 初始化一个 Electron + React 18 + TypeScript + Vite + Tailwind CSS 项目（确保同时支持 `npm run dev:web` 浏览器开发和 `npm run dev:electron` 桌面端开发）。
> 2. 将 starter-core/types/workbench.ts 复制到 src/types/workbench.ts；将 starter-core/core/ 下的 kbParser.ts、prompts.ts、outputParser.ts、llmClient.ts 完整复制到 src/core/ 目录下，不要删减其中的业务逻辑与提示词。
> 3. 创建 src/db/database.ts，使用 Dexie.js 建立 knowledgeBases、sessions、messages、draftAssets、inspirations 五张本地 IndexedDB 数据表，并编写默认配置管理（localStorage 仅存非敏感配置 apiBaseUrl、modelName；API Key 由主进程安全存储）。
> 4. 配置 Tailwind 主题色（主色 Slate Navy #1B365D，辅助色 #2B6CB0，背景 #F8FAFC），并验证 TypeScript 编译零报错。
> ```

---

## 阶段 2：搭建全局顶栏 + 三栏文案工作台主界面（参考 `ui-prototype-preview.html`）

> **复制发送给 Antigravity / Codex：**
> ```text
> 请参考 docs/ui-prototype-preview.html 的视觉布局与交互细节，完成阶段 2（主界面与三栏文案工作台）：
> 1. 顶部全局状态栏（TopBar）：
>    - 左侧展示 Logo 与《个人/企业文案工作台 V1.1》；
>    - 中间实现【个人 IP 模式】与【企业官号模式】切换开关，切换至企业模式时高亮显示“🛡️ L1 对外素材模式”盾牌徽标；
>    - 右侧显示全局快捷键提示（Alt+Shift+W）及软件授权状态（点击进入授权信息）。
>    - 增加一个“灵感胶囊”快捷入口，支持输入单句灵感存入 inspirations 表或一键填入输入框。
> 2. 左栏（LeftSidebar）：
>    - 支持拖拽或点击上传 .md / .txt / .docx 知识库文件（.docx 使用 mammoth 提取文本），调用 src/core/kbParser.ts 自动解析并存入 knowledgeBases 表；
>    - 展示当前激活知识库的 5 项核心 DNA 卡片，企业模式下明确显示“已物理屏蔽 L2 内部区 XXX 字符”；支持切换和删除多个本地知识库；
>    - 下半部分展示历史会话列表（支持新建会话、切换会话、删除会话）。
> 3. 中栏（StudioCenter）：
>    - 顶部提供 4 个模式胶囊按钮：一键三端联动（默认）、朋友圈、公众号、视频号；
>    - 中间为对话流区域，调用 src/core/prompts.ts 构建系统提示词（企业模式强制走 buildSafeContextForLLM 防火墙），调用 src/core/llmClient.ts 实现 SSE 流式打字机输出；
>    - 底部为多行素材输入框（支持 Ctrl/Cmd+Enter 发送）。
> 4. 右栏（OutputCardsPanel）：
>    - 调用 src/core/outputParser.ts 将最新 AI 回复自动拆解为结构化独立卡片（朋友圈主文/评论区补刀/配图建议、公众号标题/正文、视频号封面/分镜/纯净口播逐字稿并显示字数与口播秒数）；
>    - 每张卡片右上角提供“一键复制”按钮（复制后显示“已复制 ✓”）；
>    - 右栏底部固定 4 个快捷微调按钮（去AI味 / 更口语 / 更犀利 / 精简30%），点击后自动向中栏发送精修指令；
>    - 提供【记为长期偏好】按钮（将最新改稿规则追加写入当前知识库的风格禁忌）和【存入文稿资产库】主按钮。
> ```

---

## 阶段 3：实现“历史文稿资产库”与“企业高效助手（3大高频Skill）”视图

> **复制发送给 Antigravity / Codex：**
> ```text
> 现在执行阶段 3（独立文稿资产库 + 3大企业高频Skill扩展舱）：
> 1. 在左侧最外层导航栏增加视图切换 Tab：【三端文案工作台】、【历史文稿资产库】、【企业高效助手】、【系统设置】。
> 2. 实现【历史文稿资产库】(DraftsLibrary.tsx)：
>    - 从 Dexie 的 draftAssets 表读取数据，与聊天记录彻底分开；
>    - 支持按平台（全部/朋友圈/公众号/视频号）、主体（全部/个人IP/企业官号）、状态（全部/星标/已发布/待发布）筛选及关键词搜索；
>    - 右侧支持查看与就地编辑正文、一键复制、切换“已发布/待发布”状态、星标收藏，以及导出为 .md 文件和 .doc 文件。
> 3. 实现【企业高效助手】(EnterpriseSkills.tsx)：
>    - 内置 3 个选项卡，调用 src/core/prompts.ts 中的企业 Skill 提示词：
>      ① 会议与沟通 → 决策待办拆解官
>      ② 合同/标书 → 商业避坑初审官（默认可选乙方/甲方立场）
>      ③ 客户背调与商业提案参谋
>    - 当当前挂载了企业知识库时，允许读取 L1 + L2（仅限内部助手使用，依然屏蔽 L3），并在界面顶部标注“内部业务模式：已加载 L2 报价与风控底线”。
> 4. 实现【系统设置】(SettingsModal.tsx / SettingsView.tsx)：
>    - 支持配置 OpenAI 兼容的 Base URL、API Key、模型名称，并提供“测试连接”按钮；
>    - 支持一键导出全部本地知识库与文稿的 JSON 备份包。
> ```

---

## 阶段 4：接入 Electron 桌面原生能力（全局快捷键 + 系统托盘 + 绿色打包）

> **复制发送给 Antigravity / Codex：**
> ```text
> 现在执行阶段 4（Electron 桌面端原生壳与跨平台打包配置）：
> 1. 编写 electron/main.ts 与 electron/preload.ts（严格遵循 contextIsolation: true, nodeIntegration: false）：
>    - 实现单实例锁，窗口默认尺寸 1280x820；
>    - 注册全局快捷键 CommandOrControl+Shift+W（Windows: Alt+Shift+W / Mac: Option+Shift+W），实现按下弹出并聚焦窗口、再按隐藏窗口的丝滑切换；
>    - 创建系统托盘（Tray）及右键菜单（打开工作台、新建灵感、退出程序），点击窗口关闭按钮时默认最小化到托盘；
>    - 通过 preload 暴露安全的文件导出与快捷键更新 IPC 接口，确保在纯浏览器环境（window.electronAPI 不存在时）也能自动降级为浏览器下载而不报错。
> 2. 配置 electron-builder（在 package.json 中配置 build 字段）：
>    - Windows 目标为 portable（免安装绿色单文件 .exe）与 zip；
>    - macOS 目标为 dmg 与 zip；
>    - 添加 `npm run build:web`、`npm run build:win`、`npm run build:mac` 脚本。
> ```

---

## 阶段 5：内置测试夹具验收与细节打磨

> **复制发送给 Antigravity / Codex：**
> ```text
> 现在执行阶段 5（联调验收与体验打磨）：
> 1. 在知识库导入面板增加一个“一键加载示例知识库”快捷按钮，内嵌 fixtures/sample-personal-kb.md 和 fixtures/sample-enterprise-kb-l2-trap.md 的内容，方便首次打开软件的用户无需找文件就能秒级体验。
> 2. 请在无 API Key 状态下增加一个“本地演示体验模式（Demo Mock）”开关：当用户尚未填写 API Key 时，点击发送可模拟流式输出高质量的三端联动示例结果，方便线下演示与界面调试；一旦填入真实 API Key 则自动走真实网关请求。
> 3. 使用 fixtures/sample-enterprise-kb-l2-trap.md 验证：切换为【企业官号模式】时，知识库抽屉明确显示已屏蔽“3.8万—6.5万元、3.2万元底价、40%预付款”等 L2 内容，且生成的文案中绝对不包含这些内部敏感数字。
> ```


## V1.1 强制修订（优先于旧版残留描述）
- 桌面端授权为必需：按 `docs/04-软件授权与激活码生成工具.md` 实现。未激活禁止真实模型请求及核心创作；允许进入激活、设置和导出已有数据。授权和模型 API Key 独立。
- 禁止实现任何余额、充值、计费估算、扣减、余额查询接口或对应数据字段；模型服务仅保留 Base URL、API Key、模型、连接测试。历史配置中的旧计费字段忽略并删除，不迁移。
- Electron 主进程负责验证授权及模型请求；渲染进程不得读取密钥，使用受限 IPC，生产 Web 兜底不开放真实模型请求。开发原型/静态演示不能当成已激活客户端。
- 知识库分区是输入隔离措施，并非防泄密保证。导入后明确预览并确认 L1；无法可靠识别分区时拒绝发送。企业内用 L2 必须显式确认模型接收方，L3 不发送。会话按主体、知识库、用途隔离，切换时新建上下文；手工输入与附件同样需审核，禁止将内部历史/原文发送到对外会话。
- 样例为虚构测试数据，生产不自动加载。主进程校验许可、网络端点及会话用途。导出 Word 必须生成有效 DOCX（不以改扩展名冒充）。统一默认快捷键 Alt+Shift+W（macOS Option+Shift+W）；具体可改。
- Windows 优先；未完成安装、签名、实机测试前不得宣称生产可用。
