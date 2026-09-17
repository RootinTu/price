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
