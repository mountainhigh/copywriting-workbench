# 《个人/企业文案工作台》V1.1 系统架构与数据库设计（TECH_SPEC）

> 本文后续「V1.3 实际架构与数据设计补充」记录现行实现。原 V1.1 架构作为历史基线保留，冲突时以补充章节为准。

## 1. 总体技术架构（Electron + Web 同源双端）

为兼顾**桌面原生体验（全局快捷键、系统托盘、本地文件）**与**12 月 20 日课堂零安装兜底（Web 端同源运行）**，采用严格的前后端（主进程/渲染进程）解耦架构：

```text
ai-copywriting-workbench/
├── electron/
│   ├── main.ts                 # Electron 主进程：窗口管理、System Tray、globalShortcut 闪唤
│   └── preload.ts              # 安全上下文桥接：暴露 window.electronAPI（可选存在，Web端自动降级）
├── src/
│   ├── types/
│   │   └── workbench.ts        # 全局 TypeScript 数据结构（直接复用 starter-core/types/workbench.ts）
│   ├── core/
│   │   ├── kbParser.ts         # 知识库解析 + L1/L2 硬防火墙切片（直接复用 starter-core/core/kbParser.ts）
│   │   ├── prompts.ts          # 提示词工程引擎（直接复用 starter-core/core/prompts.ts）
│   │   ├── outputParser.ts     # AI 输出结构化卡片拆解器（直接复用 starter-core/core/outputParser.ts）
│   │   └── llmClient.ts        # OpenAI 兼容 SSE 流式客户端（直接复用 starter-core/core/llmClient.ts）
│   ├── db/
│   │   └── database.ts         # Dexie.js (IndexedDB) 本地持久化层（Electron 与浏览器共用，零原生编译依赖）
│   ├── components/
│   │   ├── TopBar.tsx          # 顶部栏（双模式切换、L1防火墙盾牌、快捷键徽标、授权状态）
│   │   ├── LeftSidebar.tsx     # 左栏（知识库拖拽导入/DNA预览 + 历史会话列表）
│   │   ├── StudioCenter.tsx    # 中栏（模式胶囊 + 流式对话区 + 底部输入）
│   │   ├── OutputCardsPanel.tsx# 右栏（朋友圈/公众号/视频号独立卡片 + 4个快捷微调 + 存入文稿库）
│   │   ├── DraftsLibrary.tsx   # 视图二：独立历史文稿资产库
│   │   ├── EnterpriseSkills.tsx# 视图三：3大企业高频Skill扩展舱
│   │   └── SettingsModal.tsx   # 视图四：Token网关配置、快捷键与本地备份
│   ├── App.tsx                 # 主应用路由与全局状态管理
│   └── main.tsx                # React 入口
├── index.html
├── package.json
├── tailwind.config.js
└── vite.config.ts
```

### 为什么本地数据库选用 Dexie.js (IndexedDB) 而不是 better-sqlite3？
- `better-sqlite3` 在 Windows 和 macOS 跨平台打包时极易因 Node ABI 版本与 C++ 编译环境报错，且**无法在同源 Web 兜底版中运行**。
- `Dexie.js` 基于 Chromium 内置 IndexedDB，**数据 100% 存储在用户本机磁盘**，支持复杂索引查询与全文过滤，零 C++ 编译依赖，一套代码同时在 Electron 桌面端与 Web 浏览器兜底端无缝运行。

---

## 2. 本地数据库 Schema 设计 (`src/db/database.ts`)

使用 Dexie 定义 5 张核心本地表：

| 表名 | 主键 | 索引字段 | 用途说明 |
| :--- | :--- | :--- | :--- |
| `knowledgeBases` | `id` (string) | `type`, `updatedAt`, `isActive` | 存储用户导入的个人/企业知识库原文、提取的 5 项 DNA 及 L1/L2 切片 |
| `sessions` | `id` (string) | `mode`, `platformMode`, `updatedAt`, `kbId` | 存储创作会话元数据（标题、主体模式、内容模式、最后更新时间） |
| `messages` | `id` (string) | `sessionId`, `createdAt` | 存储每个会话的完整对话消息流及关联的结构化卡片 JSON |
| `draftAssets` | `id` (string) | `platform`, `entityType`, `status`, `isStarred`, `updatedAt` | **独立历史文稿资产库**：存储用户点击“存入文稿库”的成品、补刀文案、纯净口播稿 |
| `inspirations` | `id` (string) | `createdAt`, `isConverted` | **灵感胶囊速记箱**：存储随手记下的单句灵感，支持一键转入工作台生成成稿 |

配置项（`AppSettings`）存储在 `localStorage`（键名 `workbench_settings_v1`），包含：
- `apiBaseUrl`: string（默认 `https://api.openai.com/v1`，可改为公司自有 Token 网关）
- `apiKey`: 由主进程使用 Electron safeStorage 保护，失败时禁止明文持久化。
- `modelName`: string（默认 `gpt-4o-mini` 或公司网关默认模型）
- `globalShortcut`: string（默认 `CommandOrControl+Shift+W`）
- `minimizeToTray`: boolean（默认 `true`）

---

## 3. Electron 主进程与 Preload 规范 (`electron/main.ts` & `preload.ts`)

### 3.1 `electron/main.ts` 核心行为
1. **单实例锁 (`app.requestSingleInstanceLock()`)**：防止用户多次双击图标打开多个重复窗口；第二次启动时直接唤醒已有主窗口。
2. **全局快捷键注册**：
   ```ts
   app.whenReady().then(() => {
     createWindow();
     createTray();
     globalShortcut.register('CommandOrControl+Shift+W', () => {
       if (!mainWindow) return;
       if (mainWindow.isVisible() && mainWindow.isFocused()) {
         mainWindow.hide();
       } else {
         mainWindow.show();
         mainWindow.focus();
       }
     });
   });
   ```
3. **系统托盘 (`Tray`)**：提供右键菜单【显示工作台 (`Alt+Shift+W`)】、【新建灵感速记】、【退出应用】。
4. **退出清理**：`app.on('will-quit', () => globalShortcut.unregisterAll())`。

### 3.2 `electron/preload.ts` 安全桥接
```ts
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  hideWindow: () => ipcRenderer.send('window:hide'),
  updateShortcut: (shortcut: string) => ipcRenderer.invoke('shortcut:update', shortcut),
  exportFile: (filename: string, content: string) => ipcRenderer.invoke('file:export', { filename, content }),
});
```
渲染进程调用时统一做容错判断：`if (window.electronAPI?.isElectron) { ... } else { /* 浏览器下载 Blob 兜底 */ }`。

---

## 4. L1/L2 防火墙与知识库解析流水线 (`kbParser.ts`)

1. **文件读取支持**：
   - `.md` / `.txt`：直接通过 `FileReader.readAsText(file, 'UTF-8')` 读取。
   - `.docx`：通过 `mammoth.extractRawText({ arrayBuffer })` 提取纯文本。
2. **主体自动识别**：
   - 若文本包含 `# 企业知识库`、`## 〇、企业 AI 极速挂载卡` 或 `L1-对外品宣` → 自动判定 `entityType = 'ENTERPRISE'`。
   - 若文本包含 `# 个人创作知识库` 或 `## 一、AI 极速挂载卡` → 自动判定 `entityType = 'PERSONAL'`。
3. **企业知识库分区（Enterprise Mode）**：只接受明确的 L1 标题，按 L1/L2/L3 顺序切片。忽略 L1 之前的未审核元数据；无法可靠识别时拒绝发送并要求用户重新分类。预览并确认 L1，内用 L2 需确认接收方，L3 禁止发送。DOCX 导入必须保留标题结构或引导人工分区，不能假定纯文本可正确解析。

---

## 5. 课堂发布准备打包发布命令 (`electron-builder`)

为避免未购买代码签名证书导致 Windows/macOS 拦截，推荐配置 `electron-builder` 输出**免安装绿色便携版（Portable / ZIP）**：
- **Windows**：打包为 `dir` / `portable` 单文件绿色版并压缩为 `.zip`，解压即双击运行，仍需实机验证系统安全提示。
- **macOS**：打包为 DMG 或 ZIP。临时签名候选版未获 Apple 公证，请先核对来源和文件完整性。按[学员三步指引](课堂-macOS三步指引.md)区分系统提示，遇到损坏、恶意软件警告或设备策略限制时停止操作。
- **同源 Web 兜底版**：执行 `npm run build` 生成 `dist/` 静态目录，部署至任意内网/静态服务器，仅用于开发与静态演示，禁止提供未授权的生产 Web 调用入口。


## V1.1 强制修订（优先于旧版残留描述）
- 桌面端授权为必需：按 `docs/04-软件授权与激活码生成工具.md` 实现。未激活禁止真实模型请求及核心创作；允许进入激活、设置和导出已有数据。授权和模型 API Key 独立。
- 禁止实现任何余额、充值、计费估算、扣减、余额查询接口或对应数据字段；模型服务仅保留 Base URL、API Key、模型、连接测试。历史配置中的旧计费字段忽略并删除，不迁移。
- Electron 主进程负责验证授权及模型请求；渲染进程不得读取密钥，使用受限 IPC，生产 Web 兜底不开放真实模型请求。开发原型/静态演示不能当成已激活客户端。
- 知识库分区是输入隔离措施，并非防泄密保证。导入后明确预览并确认 L1；无法可靠识别分区时拒绝发送。企业内用 L2 必须显式确认模型接收方，L3 不发送。会话按主体、知识库、用途隔离，切换时新建上下文；实际请求中的用户输入、附件、已选知识库片段和会话历史在出网前进行本地敏感规则检查。命中疑似密钥、手机号、身份证号或保密标记时拦截并提示脱敏。禁止将内部历史或原文发送到对外会话。
- 样例为虚构测试数据，生产不自动加载。主进程校验许可、网络端点及会话用途。导出 Word 必须生成有效 DOCX（不以改扩展名冒充）。统一默认快捷键 Alt+Shift+W（macOS Option+Shift+W）；具体可改。
- Windows 优先；未完成安装、签名、实机测试前不得宣称生产可用。

---

## V1.3 实际架构与数据设计补充

### 运行边界

- 桌面由 React、Vite 与 Electron 组成，renderer 仅经 preload 暴露的白名单 IPC 请求受信任操作。目录枚举、文件读取、范围校验、许可检查、模型请求、系统加密及受控文件保存均由 Electron 主进程协调。
- Web/PWA 运行同源 React 与 Dexie。本地预览不开放模型、真实搜索或目录访问。导出使用浏览器 Blob 下载。
- Electron 客户端与图形化管理员发码工具独立构建、分别发行。客户端仅打包 Ed25519 公钥用于验签，管理员签发私钥和签发台账保留在管理员受控环境，不属于客户构建输入。
- 学员发行内容不得含测试 Key、签发私钥、测试发行台账、用户数据库、样例案例资料和本机私有项目。

### Dexie 结构与升级

数据库现行 schema 为版本 3，包含原有业务表及新增数据表 workspaces、projectMaterials、projectRules、importBatches、operationReceipts、workTopics、publicationFacts。项目实体通过稳定的 workspaceId 归属，作品增加 workId、revisionNo、workingState 与审稿状态等字段。项目、作品、素材和发布事实由主进程业务处理层校验范围。

migrateV3 在 Dexie 版本事务中创建默认个人项目与企业工作区，再将既有资料映射至相应工作区。无法安全归属的旧记录进入隔离区。旧的发布状态只形成来源标记为 LEGACY、发布日期未知的发布事实，不虚构时间或确切版本。Electron 首次迁移同时备份旧配置和 IndexedDB，并核验备份及迁移结果。发生异常时保留备份与迁移标记，以便重启恢复或诊断。旧版本不得直接打开升级后的数据库。

### 项目资料目录协议

- renderer 请求目录选择；主进程验证许可后调用系统目录选择对话框，并规范化真实路径。读取仅限白名单扩展名和已勾选文件。
- 目录内容先形成扫描快照和文档摘要，再由 renderer 预览映射与差异。确认后主进程重新检查扫描版本、文档摘要、项目范围、操作 ID 和预期修订，再以 Dexie 事务写入资料、来源绑定及操作回执。
- 重试通过操作回执保持幂等。对源文件变化采用基线、现值和新值三方对比。冲突要求显式解决，源缺失不会直接删除本地记录。解绑保留资料快照和历史作品。
- 项目材料保存原文、结构定位、摘要、类别、可见范围、来源 ID 和修订。restricted 标识用于高敏感或需人工审查的内容。类型判定与文件映射均由用户可见并可修订，不以内置个人名称或固定目录路径识别。
- 外部模型输入按工作区 scope、项目规则版本、明确选段、目的和授权记录构造。主进程二次验证 scope、授权范围与过期时间。来源或工作区变化会废止先前的一次性许可。

### 项目写作和审批一致性

- 工作稿以 draftAssets.workingState 保存可恢复编辑状态。保存时携带草稿预期 revision、项目 scope 和操作 ID。
- 本地检查校验材料引用、有效规则、字数和必需交付项，返回可定位错误。审批绑定工作区、作品、草稿、修订号、当前 revision、正文及材料摘要和检查 ID。定稿操作在主进程重新读取数据并重算摘要，不采信 renderer 传入的“已检查”标志。
- 正文、证据、附件、模板或适用规则变化均导致原审批失效。定稿、发布事实、来源关系与幂等回执按业务事务更新。修改定稿通过新增修订完成，发布事实独立于草稿状态。
- 项目导出按明确范围和 ID 从主进程当前快照读取，使用字段白名单生成 JSON。普通 renderer 文本导出通道拒绝 JSON，避免绕过项目备份入口拼装全库。保存路径受主进程检查，不能覆盖受保护资料根目录。

### 外部 API 与搜索

- 模型聊天接口沿用配置的 apiBaseUrl + /chat/completions，由主进程使用 API Key 请求，客户端通过系统安全存储保护密钥。Key 与保存时的 endpoint 绑定，修改地址后需为新地址重新保存 Key。
- 默认 API Base URL 为 https://token.zhisuaninfo.com/v1，默认模型为 DeepSeek-V4.1-Flash。用户输入官网根地址时归一为 /v1。默认注册门户为 https://token.zhisuaninfo.com/。
- 搜索 IPC 的 provider 为 hn 或 brave。Hacker News 使用 Algolia 搜索接口，不携带用户凭据。Brave Web Search 需独立 API Key，先经设置流程加密保存并连接测试。查询、时间范围和响应由主进程校验。仅 HN 结果进行短期缓存，缓存按项目主体、范围和配置版本隔离。Brave 的 Key 只用于搜索请求，不进入聊天记录或搜索 URL。
- 当前公司网关验证结果：流式聊天可用；Chat Completions 的 DeepSeek 联网工具声明返回 HTTP 400，/v1/tools/search 返回 HTTP 404。不得将网关模型聊天描述为已支持联网搜索。DeepSeek 搜索须待网关开放兼容端点及完成真实验收后另行立项。

### 课堂流程的信任边界

- 知识库解析支持新版访谈模板，敏感区截取先于 DNA 提取。主进程保存时重新计算分区，通过已预览版本和主体检查，并要求普通无分区文本带上明确确认。知识库切换在目标工作区重新预览和保存。
- 快捷改稿通过固定动作请求。主进程取当前会话的上一条完整回复，并核对工作区、知识库版本和模型接收方。普通创作和快捷改稿都在本机筛查请求内容。企业内用 L2 继续要求明确确认接收方。
- 连接测试和模型请求使用统一中文诊断。网关响应原文和凭据不交给错误提示。内容审核、授权范围及取消操作保留专门反馈。

### 构建和交付

现有 npm run build:web、npm run build:win、npm run build:mac 与管理员独立构建入口保留。Windows 交付包括 x64 portable 与 ZIP，Mac 交付包括 arm64、x64 ZIP。macOS 当前包为临时签名构建，未完成 Developer ID 签名及 Apple 公证。交付前执行包结构、公钥、敏感文件及私有资料扫描，并生成 SHA-256 清单。构建成功与目标系统实机验收分别记录。

### 验收依据

具体运行结果、使用限制及平台未测项以 docs/V1.3-回归报告.md 为准。核心自动化 44 项通过，Windows 迁移与客户端流程使用独立临时数据验证。Mac 实机钥匙串、快捷键、托盘和启动流程尚待目标硬件检查。
