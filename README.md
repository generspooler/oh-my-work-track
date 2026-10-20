# Personal Track

个人工作跟踪工具：顶部是关键 Track 看板，右侧是待办，下方是按时间记录的工作流水。数据存在本机。

需求见 [docs/PRD.md](docs/PRD.md)。

## 部署到 EA 平台

本应用已支持部署到面壁 EA 平台。详见：

- [部署指南](docs/DEPLOY.md) - 完整部署流程说明
- [部署状态](docs/DEPLOYMENT_STATUS.md) - 当前部署进度跟踪

快速部署：

```bash
# 部署到开发环境
./scripts/deploy.sh dev deploy

# 查看状态
./scripts/deploy.sh dev status
```

## 使用

需要 Node 24 及以上（用到内置的 `node:sqlite` 和 TypeScript 直接运行）。

```bash
npm install     # 首次
npm start       # 构建页面并启动，打开 http://localhost:4321
```

### 初始数据

数据库为空时（首次启动），会按种子文件写入初始的板块、事项、待办和记录：

1. `TRACK_SEED_FILE` 环境变量指定的文件
2. `seed/seed.local.json`：你自己的数据，已加入 `.gitignore`，不会提交
3. `seed/seed.example.json`：仓库自带的示例数据

想用自己的数据起步：复制 `seed/seed.example.json` 为 `seed/seed.local.json` 并修改，然后删掉 `data/` 目录重新启动。数据库里已有数据时不会再读取种子文件。

### 快捷操作

| 操作 | 方式 |
|---|---|
| 搜索 | `/` |
| 写记录 | `n` 聚焦输入框，`⌘ + Enter` 提交 |
| 关联事项 | 在记录里输入 `#`，上下键选择，回车确认 |
| 附成果链接 | 直接把 URL 粘贴到记录输入框 |
| 给某个事项记一笔 | 鼠标移到卡片上点「＋ 记录」 |
| 调整顺序 / 换板块 | 拖动卡片 |
| 编辑板块 | 板块标题右侧「⋯」 |
| 维护常用链接 | 待办下方「常用链接」右上角 ✎，按「说明：URL」逐行粘贴，缩进即分组，`⌘ + Enter` 保存 |
| 写月报 | 顶栏「月报」，草稿自动生成，修改自动保存，可复制全文 |
| 关闭详情 / 弹窗 | `Esc` |

### 月报

按"上月重点工作进展与风险卡点 / 本月重点工作计划 / 需要的协调与支持"三段生成草稿，每段建议 700 字以内（超出会标红）。平时记录时用「风险」「求助」两种类型，月报里对应板块就会自动带上。

## 数据

- 数据库：`data/track.db`
- 备份：每天第一次修改前自动复制到 `data/backup/track-YYYYMMDD.db`，保留最近 30 份
- 迁移到别的电脑：复制整个 `data/` 目录即可

恢复备份：停止服务，用备份文件覆盖 `data/track.db`（并删除同目录下的 `track.db-wal`、`track.db-shm`），再启动。

## 开发

```bash
npm run dev        # 后端 :4321 + Vite 热更新 :5173
npm run typecheck
```

环境变量：`TRACK_PORT`（默认 4321）、`TRACK_DATA_DIR`（默认 `./data`）。

```
server/   Fastify 接口 + SQLite（node:sqlite）
shared/   前后端共用类型
web/      React 页面
```
