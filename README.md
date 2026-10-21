# Personal Track

个人工作跟踪工具，按 EA 账号隔离数据。

## 功能

- 看板：板块 + 事项 + 状态管理
- 时间流：工作记录（进展 / 风险 / 需求 / 完成）
- 月报：自动生成草稿（基于记录和事项状态）
- 待办清单
- 常用链接

## 技术栈

- 前端：React 19 + TypeScript + Vite
- 后端：Fastify + Node 22（native TypeScript）
- 数据库：MySQL（GaussDB for MySQL on CNAP）
- 认证：EA 账户中心（OIDC）

## 开发

```bash
# 依赖
npm install

# 本地开发（需要 DB_URL、EA_CLIENT_ID 等环境变量）
npm run dev

# 构建
npm run build

# 生产运行
npm start
```

环境变量见 `deploy/secrets.example.env`。

## 部署

使用 CNAP 平台部署，数据库和 EA 账户中心客户端需提前申请：

1. **数据库**：已提交申请（dev + prod），审批后飞书会发密码
2. **EA 客户端**：需 EA 管理员在账户中心注册 `personal-track-inner`，回调地址：
   - `https://personal-track.ea.modelbest.co/auth/callback`
   - `http://localhost:5009/auth/callback`（本地开发）
   - admission: `ea:member`（默认可进，不用审核）
3. **EA 网关路由**：需 EA 管理员在 `router.ea.modelbest.co` 网关添加：
   ```
   personal-track.ea.modelbest.co -> personal-track.modelbest.co（CNAP）
   ```

部署流程：

```bash
# 1. 创建 secrets 文件（填入数据库密码和 EA 客户端凭据）
cp deploy/secrets.example.env deploy/secrets.dev.env
cp deploy/secrets.example.env deploy/secrets.prod.env

# 2. 渲染配置
python3 deploy/render-app.py --env dev

# 3. 部署
appctl up -f deploy/.app.yaml --env dev --wait
```

首次部署后，owner（luoyuanhao）登录一次生成用户记录，然后运行迁移脚本导入本地数据：

```bash
export DB_URL=mysql://user:pass@host:3306/db
tsx scripts/migrate-sqlite-to-mysql.ts --username luoyuanhao --sqlite-path data/track.db
```

## 数据隔离

- 每个 EA 账号看到自己的数据（sections / tracks / todos / logs / reports / settings）
- 首次登录时自动导入示例数据（`seed/seed.example.json`）
- 多租户架构，所有表按 `user_id` (= EA sub) 隔离

## License

MIT
