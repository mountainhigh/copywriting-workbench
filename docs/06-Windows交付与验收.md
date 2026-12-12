# Windows V1.1 交付与验收

## 验收记录

验收环境为 Windows 11 x64（Build 26200）。TypeScript 类型检查和核心自动化测试通过。Windows 客户端测试使用本机模拟网关和虚构素材。

| 检查项 | 验收内容 |
| --- | --- |
| 离线授权 | 永久码、限时码、过期码、篡改码、异机码、错误公钥、无许可证、验证失败保留原授权、重启恢复。到期后禁止申请生成，允许导出已有资料。 |
| 模型接口 | 未激活由主进程拒绝真实请求。API Key 由 Electron safeStorage 加密保存，重启恢复，仅主进程使用。使用本地模拟网关验证 SSE 中文分片、结束帧、禁止重定向及响应体脱敏。 |
| 知识库 | 导入 Markdown 和带标题的 DOCX。读取样例时排除头部未审核材料及 L3。用企业陷阱夹具检查 5 轮三端生成的实际请求，L2 标记内容泄漏为 0。合同与提案助手确认接收方后使用 L2，会议助手排除 L2。更换接收方和会话均隔离历史。 |
| 文案与资料 | 验证三端结构化卡片、快速精修和分平台归档。Windows 原生 DOCX 导出后回读中文与特殊字符，过期状态下原生 Markdown 导出成功。 |
| 管理工具 | Windows 图形永久与限时签发、复制、查询、重启查询已验证。通过原生对话框完成 CSV 导出并读取记录。 |
| 包隔离 | 检查两份 ASAR 的入口和文件清单。用户包包含独立 Ed25519 公钥，不含私钥、台账、签发模块或测试样例。静态渲染包无模型请求路径。 |
| 桌面行为 | 触发默认 Alt+Shift+W 后窗口隐藏，主进程继续运行。自定义快捷键设置在重启后保留。长文生成后，输入区和精修区仍在视窗内。 |

## 启动和发码

| 使用者 | Windows x64 单文件版 | ZIP 版 |
| --- | --- | --- |
| 学员 | [文案工作台](../release/client/CopywritingWorkbench-1.1.0-x64-portable.exe) | [解压启动包](../release/client/CopywritingWorkbench-1.1.0-x64.zip) |
| 管理员 | [激活码生成工具](../release/admin/CopywritingWorkbenchAdmin-1.1.0-x64-portable.exe) | [解压启动包](../release/admin/CopywritingWorkbenchAdmin-1.1.0-x64.zip) |

两套应用均自带运行时。ZIP 版解压整个目录后，双击目录中的 EXE。

测试机从启动命令到激活界面可用，客户端解压版约 1.7 秒，单文件版约 21.4 秒。单文件版计入临时解包。两者均超过开发包的 1.5 秒目标。默认快捷键验收覆盖窗口隐藏和进程存活，200 毫秒响应指标尚未测量。

1. 学员打开文案工作台，复制设备码。
2. 管理员打开工具，确认签发密钥就绪。此验收版使用本机 `%APPDATA%\CopywritingWorkbenchAdmin\issuer` 下的密钥，公钥指纹前 16 位为 `6b04a4ed64ada8bd`。在其他管理员电脑使用时，通过「选择目录」挂载同一对管理员密钥。
3. 管理员输入设备码，选择「永久」或「指定天数」，生成并复制激活码。授权记录支持按设备码、授权 ID、备注和有效状态查询，导出 CSV。
4. 学员粘贴激活码。激活后在系统设置填写模型 Base URL、API Key 和模型名称，保存并测试连接。软件授权与模型接口配置独立。

私钥和台账位于管理员密钥目录。客户端包含对应公钥。离线授权以本机时钟判断到期，换机或系统标识变化时联系管理员重发。企业知识库导入后应核对实际 L1 片段。合同与提案助手发送 L2 时须再次确认模型服务接收方。

## 构建与复验

```powershell
npm ci
npm run typecheck
npm test

$env:CW_LICENSE_PUBLIC_KEY = 'D:\管理员密钥目录\public.pem'
npm run build:win
node tests/verify-packages.mjs --zip

# Windows 图形界面验收。仅用验收密钥和本地模拟网关。
node tests/win-admin.mjs
$env:CW_TEST_ISSUER = 'D:\验收密钥目录'
node tests/win-client.mjs
node tests/win-launch.mjs
```

需要复验原生导出时，执行测试前设置 `$env:CW_VERIFY_DIALOGS = '1'`，在保存对话框填写测试程序打印的临时路径。

浏览器预览使用 `npm run dev:web`，或构建静态文件 `npm run build:web`。真实模型请求走桌面主进程。开发桌面端使用相应公钥运行 `npm run dev:electron`，管理员工具使用 `npm run dev:admin`。

正式发放前，需确认正式签发密钥及离线备份、企业实际网关、第二台目标 Windows 设备、SmartScreen 和代码签名。此交付包使用本机独立验收公钥且 EXE 未签名。

## 文件校验

```text
465B6F0F149392AFD08E574837D8AC320F43CEFF8569B12391062022FB68E076  CopywritingWorkbench-1.1.0-x64-portable.exe
78CDF590EFC85B906CCAC2C68688A7CF3D236619991AB05BE29EA64984ED1F1D  CopywritingWorkbench-1.1.0-x64.zip
14DD6907B7AB27DFE98D144DB70C8D4B3606E44B73BFF5A3C76DD81033502EE7  CopywritingWorkbenchAdmin-1.1.0-x64-portable.exe
1CF14D25B0902AC768B8EF28A960525CF84CBCA5DEC145F9F0578F9FA270AB70  CopywritingWorkbenchAdmin-1.1.0-x64.zip
```
