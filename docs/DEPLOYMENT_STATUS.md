# Personal Track EA 平台部署状态

## 当前进度

### ✅ 已完成

1. **代码准备**
   - ✅ 添加 EA 账户中心 OIDC 认证支持
   - ✅ 创建 Dockerfile 用于容器化构建
   - ✅ 创建 app.yaml 部署配置
   - ✅ 添加环境变量配置示例
   - ✅ 代码推送到 CodeHub: https://devcloud.cn-north-4.huaweicloud.com/codehub/project/5a5fe37f080d4dcdab39d8b3ea837bb1/codehub/3101697/repo
   - ✅ 类型检查通过，构建成功

2. **应用申请**
   - ✅ 已提交应用申请到 Infra 平台
   - 申请 ID: `8112669e-5dee-4bd4-9ec8-3dfd81a8a2fb`
   - 应用名称: personal-track
   - 环境: dev
   - 状态: **等待管理员审批**

### ⏳ 待处理（审批通过后）

3. **继续部署流程**
   ```bash
   appctl up -f app.yaml --env dev --wait
   ```

4. **申请数据库**
   ```bash
   # 申请 MySQL 数据库
   appctl datastore request --workload personal-track --engine mysql --env dev
   
   # 等待审批通过后，查看数据库连接信息
   appctl datastore list --workload personal-track
   appctl datastore password --workload personal-track --engine mysql --env dev
   ```

5. **注册 EA 账户中心客户端**
   
   联系 EA 平台管理员，提供以下信息注册 OIDC 客户端：
   
   - **应用名称**: Personal Track
   - **环境**: dev
   - **Client ID**: `personal-track-dev`
   - **回调 URL**: `https://personal-track.ea.modelbest.co/auth/callback`
   - **Scopes**: `openid profile email roles env account_type offline_access`
   - **Client Type**: confidential
   - **授权确认**: 免确认（内部应用）
   
   获得 client_secret 后，需要配置到应用环境变量中。

6. **配置环境变量和 Secrets**
   
   审批通过后，需要配置：
   
   ```bash
   # 创建 EA 认证 Secret
   kubectl create secret generic ea-auth \
     --from-literal=client-secret='<获取的client_secret>' \
     -n <namespace>
   
   # 创建 Session Secret
   kubectl create secret generic session \
     --from-literal=secret='<生成一个随机字符串>' \
     -n <namespace>
   
   # 数据库密码将从 appctl datastore password 获取后配置
   kubectl create secret generic database \
     --from-literal=password='<db_password>' \
     -n <namespace>
   ```
   
   然后更新 app.yaml 添加环境变量引用这些 Secrets，重新发布：
   
   ```bash
   appctl release create --workload personal-track --env dev --wait
   ```

7. **验证部署**
   ```bash
   # 查看运行状态
   appctl runtime show --workload personal-track --env dev
   
   # 查看日志
   appctl logs search --workload personal-track --env dev --since 10m
   
   # 访问应用
   # https://personal-track.ea.modelbest.co
   ```

## 注意事项

### 认证模式

当前实现支持两种模式：

1. **开发模式**（默认）：`ENABLE_AUTH=false`，不启用认证，直接访问
2. **生产模式**：`NODE_ENV=production`，强制启用 EA 认证

开发环境可以在本地测试时关闭认证，生产环境必须开启。

### 数据库迁移

当前版本仍使用 SQLite（本地文件数据库）。要使用 cnap 提供的 MySQL/PostgreSQL，需要：

1. 安装数据库驱动（`mysql2` 或 `pg`）
2. 修改 `server/db.ts` 支持 MySQL/PostgreSQL 连接
3. 适配 SQL 查询语法差异
4. 创建数据表结构（目前是自动建表，需要改为 migration）

这部分工作可以在应用基本部署成功后再进行。

### 域名配置

应用将使用域名：`personal-track.ea.modelbest.co`

这个域名需要在平台配置中设置，确保路由规则正确。

## 下一步操作

**立即执行**：
- 联系管理员审批应用申请 (ID: 8112669e-5dee-4bd4-9ec8-3dfd81a8a2fb)
- 联系 EA 账户中心管理员注册 OIDC 客户端

**审批通过后**：
- 运行 `appctl up -f app.yaml --env dev --wait` 继续部署
- 申请数据库
- 配置环境变量和 Secrets
- 验证部署

## 参考文档

- [部署指南](./DEPLOY.md)
- [EA 账户中心接入文档](https://auth-docs.ea.modelbest.co/integration.html)
- [Infra 平台文档](https://infra.modelbest.co/applications/cli)
