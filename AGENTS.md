# Project Context & Engineering Rules: 个人/企业文案工作台 (AI Copywriting Workbench)

## 网关与 Web 增量

- 桌面端继续使用离线软件授权、受限主进程 IPC 和 safeStorage。网关 Key 独立于软件激活。
- Web/PWA 可使用浏览器加密保存的网关 Key 发起模型请求，仍执行分区审核和会话隔离。Web 项仅由 Web 构建发布。演示模式使用本地示例结果。
- 本机记录模型接口返回的请求用量，使用已确认的人民币费率生成累计估算。余额查询、充值和实际扣费由官网控制台处理。这一增量更新下方 V1.1 对 Web 仅预览和金额估算的旧限制。

You are building **《个人/企业文案工作台》 (AI Copywriting Workbench V1.1)**, a cross-platform desktop application (Windows & macOS) with a non-production static Web preview.

## 1. Core Product Identity & Architecture
- **Tech Stack**: Electron (Main + Preload with `contextIsolation: true`) + React 18 + TypeScript + Vite + Tailwind CSS + Lucide Icons + Dexie.js (IndexedDB for seamless Electron/Web parity) + `mammoth` (for `.docx` parsing).
- **Single Core, Dual Mode**:
  - `PERSONAL` mode: First-person ("我") IP copywriting, personal stories, insights, soft comment hooks.
  - `ENTERPRISE` mode: Brand/team perspective ("我们 / 企业简称"), ROI-driven, Explicit, reviewed L1 public context only. Reject ambiguous partitions and isolate internal sessions.
- **Primary Workspace Views**:
  1. **三端文案工作台 (Copywriting Studio)**: 3-column layout (Left: Sessions & KB Manager; Center: Input, Inspiration Capsule & Stream Chat; Right: Structured Output Cards with 1-click copy & refine).
  2. **历史文稿资产库 (Drafts & Assets Library)**: Dedicated asset manager separate from chat logs (filter by platform, search, star/favorite, mark published, export `.md` / `.docx`).
  3. **企业高效助手 (Enterprise Skills Hub)**: Embedded quick tools using the 3 enterprise skills (`决策待办拆解官`, `商业避坑初审官`, `客户背调与商业提案参谋`).
  4. **系统设置 (Settings)**: OpenAI-compatible Base URL, API Key, Model selector, license status and model connection test.

## 2. Mandatory Reuse of `starter-core/`
Reuse the revised core as a starting point; correct defects and add request-layer guards before production. Import and integrate the starter modules in `starter-core/`:
- `starter-core/types/workbench.ts` -> move to `src/types/workbench.ts`
- `starter-core/core/kbParser.ts` -> move to `src/core/kbParser.ts`
- `starter-core/core/prompts.ts` -> move to `src/core/prompts.ts`
- `starter-core/core/outputParser.ts` -> move to `src/core/outputParser.ts`
- `starter-core/core/llmClient.ts` -> move to `src/core/llmClient.ts`

## 3. Non-Negotiable Security & Quality Rules
1. **Electron Security**: Never enable `nodeIntegration: true` in renderer. Expose only minimal typed IPC APIs via `preload.ts` (`toggleWindow`, `registerShortcut`, `readClipboard`, `saveFileDialog`, `getAppVersion`).
2. **Dual-Runtime Compatibility**: The Web build is for static UI preview/development only. Production LLM requests and license verification MUST run in Electron main process via restricted IPC.
3. **L1/L2 Firewall Integrity**: Whenever `activeMode === 'ENTERPRISE'`, `buildSafeContextForLLM()` from `kbParser.ts` MUST be used. Never pass raw unparsed Markdown containing `L2-对内业务区` into the system prompt.
4. **UI Aesthetic**: Clean, high-craft executive workspace (Slate Navy `#1B365D` / Deep Indigo accents, crisp card borders, subtle shadows, clear typography, Chinese UI labels, zero cluttered neon gradients).
5. **No Hallucinated Dependencies**: Stick strictly to packages listed in `starter-core/package.template.json`.


## V1.1 强制修订（优先于旧版残留描述）
- 桌面端授权为必需：按 `docs/04-软件授权与激活码生成工具.md` 实现。未激活禁止真实模型请求及核心创作；允许进入激活、设置和导出已有数据。授权和模型 API Key 独立。
- 禁止实现任何余额、充值、计费估算、扣减、余额查询接口或对应数据字段；模型服务仅保留 Base URL、API Key、模型、连接测试。历史配置中的旧计费字段忽略并删除，不迁移。
- Electron 主进程负责验证授权及模型请求；渲染进程不得读取密钥，使用受限 IPC，生产 Web 兜底不开放真实模型请求。开发原型/静态演示不能当成已激活客户端。
- 知识库分区是输入隔离措施，并非防泄密保证。导入后明确预览并确认 L1；无法可靠识别分区时拒绝发送。企业内用 L2 必须显式确认模型接收方，L3 不发送。会话按主体、知识库、用途隔离，切换时新建上下文；手工输入与附件同样需审核，禁止将内部历史/原文发送到对外会话。
- 样例为虚构测试数据，生产不自动加载。主进程校验许可、网络端点及会话用途。导出 Word 必须生成有效 DOCX（不以改扩展名冒充）。统一默认快捷键 Alt+Shift+W（macOS Option+Shift+W）；具体可改。
- Windows 优先；未完成安装、签名、实机测试前不得宣称生产可用。
