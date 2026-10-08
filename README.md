# 星耀之夜 · 年会抽奖系统

React + Vite 抽奖大屏与管理后台，支持跨窗口控制、中奖记录、背景与音效设置。特等奖有独立开场动画。

## 本地运行

```bash
npm ci
npm run dev
```

打开 `http://localhost:5273/#/stage` 查看抽奖大屏，打开 `http://localhost:5273/#/admin` 进入管理后台。

生产模式：

```bash
npm run build
npm start
```

首次运行会自动生成 `data/`。参与人员、中奖记录、设置和上传素材只保存在本地 `data/` 目录，不纳入代码仓库；正式使用前请在管理后台导入名单并做好备份。

## Windows 桌面端

开发环境启动桌面端：

```bash
npm run desktop
```

生成已签名的 Windows x64 安装包：

```bash
npm run desktop:pack
```

此命令要求已配置商业代码签名证书。若证书在 Windows 证书存储区或 USB 令牌上，先设置 `$env:WIN_CERT_SUBJECT` 为证书主题名称；若提供可导出的证书文件，设置 `$env:WIN_CSC_LINK` 为其本地路径、`$env:WIN_CSC_KEY_PASSWORD` 为密码。打包器在没有签名时会直接失败，并检查应用 EXE 与安装程序的 Authenticode 签名。仅供本机测试的未签名包可用 `npm run desktop:pack:unsigned` 生成，不能作为无警告发行包。

安装包输出到 `release/`。桌面端默认打开抽奖大屏，`Ctrl+2` 打开管理后台，`F11` 切换全屏。应用数据保存在 Windows 用户数据目录，可通过应用菜单“窗口 → 打开数据目录”直接查看和备份。即使签名有效，新发布程序仍可能因 SmartScreen 信誉尚未建立而显示提示；证书类型不能保证首次下载就没有警告。

## Microsoft Store（MSIX）

商店展示名称为 `Max_Price`，展示发布者为 `senke`。MSIX 包含桌面应用和本地服务，Store 审核通过后会为包重新签名；普通的 NSIS `.exe` 安装包不适用该签名方式。

先生成结构验证包（使用测试身份，不能上传商店）：

```powershell
python scripts/create-icon.py
npm run desktop:msix:preview
```

在 Partner Center 预留应用名称后，进入该产品的“产品管理 → 产品标识”，复制 `Package/Identity/Name`、`Package/Identity/Publisher` 和 `Package/Properties/PublisherDisplayName` 的**完整原始值**。正式构建时在当前 PowerShell 会话设置：

```powershell
$env:STORE_IDENTITY_NAME = '<Package/Identity/Name>'
$env:STORE_PUBLISHER = '<Package/Identity/Publisher>'
$env:STORE_PUBLISHER_DISPLAY_NAME = '<Package/Properties/PublisherDisplayName>'
npm run desktop:msix
```

输出为 `release/LuckyNight-1.0.0-x64-store.msix`。构建脚本不会猜测产品标识：三项缺失时会直接报错。每次提交新版本前先增加 `package.json` 的三段版本号，MSIX 会补齐第四段 `0`。提交前用 Windows App Certification Kit 检查包，再在 Partner Center 上传对应的 `.msix`；该未签名包仅用于商店提交流程，不能当作独立下载的安装包分发。
