# 独立激活码生成工具

需 Node.js 18+；不需要 npm install，不联网。管理员在开发包根目录运行：

```powershell
node tools/license-admin/license-admin.mjs init D:/cw-license-keys
node tools/license-admin/license-admin.mjs issue D:/cw-license-keys 0123456789abcdef0123456789abcdef permanent 学员001
node tools/license-admin/license-admin.mjs issue D:/cw-license-keys 0123456789abcdef0123456789abcdef 30 学员002
```

首条命令只运行一次，必须使用独立、访问受限的目录。第二/三条输出激活码并将授权 ID、设备码、时间与备注写入管理员 `issued.jsonl`。备份密钥并限制访问，不要将真实私钥、台账、个人信息上传 Git 或给客户。仅 `public.pem` 随客户端发布。Windows 上请额外设置 NTFS 文件访问权限。

验码：`node tools/license-admin/license-admin.mjs check D:/cw-license-keys/public.pem <设备码> <激活码>`。

独立 Windows 图形工具和本机签发目录见 [Windows 交付说明](../../docs/06-Windows交付与验收.md)。命令行和图形工具复用签发模块与 JSONL 台账。旧台账条目可查询和导出，内有激活码的条目可再次复制。离线许可证的期限以设备时间为准。
