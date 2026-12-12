# 《个人/企业文案工作台》V1.1 系统架构与数据库设计（TECH_SPEC）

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
- **macOS**：打包为 `dmg` / `zip`，首次打开提示“无法验证开发者”时，指导学员按住 `Control` 点击图标选“打开”即可永久放行。
- **同源 Web 兜底版**：执行 `npm run build` 生成 `dist/` 静态目录，部署至任意内网/静态服务器，仅用于开发与静态演示，禁止提供未授权的生产 Web 调用入口。


## V1.1 强制修订（优先于旧版残留描述）
- 桌面端授权为必需：按 `docs/04-软件授权与激活码生成工具.md` 实现。未激活禁止真实模型请求及核心创作；允许进入激活、设置和导出已有数据。授权和模型 API Key 独立。
- 禁止实现任何余额、充值、计费估算、扣减、余额查询接口或对应数据字段；模型服务仅保留 Base URL、API Key、模型、连接测试。历史配置中的旧计费字段忽略并删除，不迁移。
- Electron 主进程负责验证授权及模型请求；渲染进程不得读取密钥，使用受限 IPC，生产 Web 兜底不开放真实模型请求。开发原型/静态演示不能当成已激活客户端。
- 知识库分区是输入隔离措施，并非防泄密保证。导入后明确预览并确认 L1；无法可靠识别分区时拒绝发送。企业内用 L2 必须显式确认模型接收方，L3 不发送。会话按主体、知识库、用途隔离，切换时新建上下文；手工输入与附件同样需审核，禁止将内部历史/原文发送到对外会话。
- 样例为虚构测试数据，生产不自动加载。主进程校验许可、网络端点及会话用途。导出 Word 必须生成有效 DOCX（不以改扩展名冒充）。统一默认快捷键 Alt+Shift+W（macOS Option+Shift+W）；具体可改。
- Windows 优先；未完成安装、签名、实机测试前不得宣称生产可用。
