# Personal Track 部署指南

本文档说明如何将 Personal Track 部署到面壁 EA 平台。

## 前置要求

1. 安装 `appctl` CLI 工具
2. 已完成 `appctl auth login` 认证
3. 代码已推送到 CodeHub: `https://codehub.modelbest.cn/yhl/personal-track.git`

## 部署步骤

### 1. 确认配置

检查 `app.yaml` 配置是否正确：

```yaml
slug: personal-track
displayName: Personal Track
description: 个人工作跟踪工具
components:
  - name: web
    repositoryUrl: https://codehub.modelbest.cn/yhl/personal-track.git
    branch: main
    dockerfilePath: Dockerfile
    buildContext: .
    containerPort: 4321
    routePaths: ["/"]
```

### 2. 一键部署

使用 appctl 执行完整部署流程：

```bash
appctl up -f app.yaml --env dev
```

这条命令会自动完成：
- 提交应用申请
- 等待管理员审批
- 登记组件
- 构建镜像
- 发布到 dev 环境

如果在等待审批时退出（退出码 102），审批通过后再次运行相同命令即可继续。

### 3. 申请数据库

应用发布成功后，申请数据库：

```bash
# 申请 MySQL 数据库（推荐）
appctl datastore request --workload personal-track --engine mysql --env dev

# 或申请 PostgreSQL
appctl datastore request --workload personal-track --engine postgres --env dev
```

等待管理员审批通过后，获取数据库连接信息：

```bash
# 查看数据库列表
appctl datastore list --workload personal-track

# 获取数据库密码（每次读取都会被审计，不要缓存）
appctl datastore password --workload personal-track --engine mysql --env dev
```

### 4. 注册 EA 账户中心客户端

联系 EA 平台管理员注册 OIDC 客户端，提供以下信息：

- **应用名称**: Personal Track
- **环境**: dev / prod
- **Client ID**: `personal-track-dev` (或 `personal-track-prod`)
- **回调 URL**: 
  - dev: `https://personal-track.ea.modelbest.co/auth/callback`
  - prod: `https://personal-track.ea.modelbest.co/auth/callback`
- **Scopes**: `openid profile email roles env account_type offline_access`

注册后会获得 `client_id` 和 `client_secret`。

### 5. 配置环境变量

将数据库连接信息和 EA 认证信息添加到应用的环境变量中。

更新 `app.yaml`：

```yaml
components:
  - name: web
    # ... 其他配置
    env:
      - name: NODE_ENV
        value: production
      - name: TRACK_PORT
        value: "4321"
      # EA 认证配置
      - name: EA_AUTH_URL
        value: https://auth.ea.modelbest.co
      - name: EA_CLIENT_ID
        value: personal-track-dev
      - name: EA_CLIENT_SECRET
        valueFrom:
          secretKeyRef:
            name: ea-auth
            key: client-secret
      - name: EA_REDIRECT_URI
        value: https://personal-track.ea.modelbest.co/auth/callback
      # Session 密钥
      - name: SESSION_SECRET
        valueFrom:
          secretKeyRef:
            name: session
            key: secret
      # 数据库配置（根据实际申请的数据库类型配置）
      - name: DB_TYPE
        value: mysql
      - name: DB_HOST
        value: <从 appctl datastore 获取>
      - name: DB_PORT
        value: "3306"
      - name: DB_NAME
        value: <从 appctl datastore 获取>
      - name: DB_USER
        value: <从 appctl datastore 获取>
      - name: DB_PASSWORD
        valueFrom:
          secretKeyRef:
            name: database
            key: password
```

通过平台配置 Secret（或直接在应用配置中添加）：

```bash
# 创建 EA 认证 Secret
kubectl create secret generic ea-auth \
  --from-literal=client-secret='<your-client-secret>' \
  -n <your-namespace>

# 创建 Session Secret
kubectl create secret generic session \
  --from-literal=secret='<random-secret-key>' \
  -n <your-namespace>

# 创建数据库密码 Secret
kubectl create secret generic database \
  --from-literal=password='<db-password>' \
  -n <your-namespace>
```

### 6. 重新发布

配置更新后重新发布：

```bash
appctl release create --workload personal-track --env dev --wait
```

### 7. 验证部署

```bash
# 查看运行状态
appctl runtime show --workload personal-track --env dev

# 查看日志
appctl logs search --workload personal-track --env dev --since 10m

# 查看事件（如果 Pod 启动有问题）
appctl events search --workload personal-track --env dev --since 30m
```

访问应用：`https://personal-track.ea.modelbest.co`

## 生产环境部署

生产环境部署流程相同，只需将 `--env dev` 改为 `--env prod`：

```bash
appctl up -f app.yaml --env prod
appctl datastore request --workload personal-track --engine mysql --env prod
```

注意生产环境需要额外权限，请确保：
1. 用户持有 `personal-track:admin` 或 `personal-track:operator` 角色
2. 注册独立的 `personal-track-prod` 客户端

## 故障排查

### 构建失败

查看构建日志：

```bash
appctl build list --workload personal-track --env dev
appctl build log --workload personal-track --env dev --pipeline-run <run-id> --component web
```

### Pod 启动失败

```bash
# 查看 Pod 状态
appctl runtime show --workload personal-track --env dev

# 查看 Pod 日志
appctl logs pod --workload personal-track --env dev --pod <pod-name>

# 查看 Kubernetes 事件
appctl events search --workload personal-track --env dev --since 30m
```

### 数据库连接失败

1. 确认数据库已申请并审批通过
2. 检查环境变量配置是否正确
3. 检查 Secret 是否正确创建

## 数据库迁移

当前版本使用 SQLite，迁移到 MySQL/PostgreSQL 需要：

1. 安装数据库适配器依赖（如 `mysql2` 或 `pg`）
2. 修改 `server/db.ts` 以支持 MySQL/PostgreSQL
3. 适配 SQL 查询语法（如自增 ID、日期时间函数等）
4. 创建数据库表结构

详细的数据库迁移指南见项目文档。

## 参考文档

- [EA 账户中心接入文档](https://auth-docs.ea.modelbest.co/integration.html)
- [Infra 平台文档](https://infra.modelbest.co/applications/cli)
- [appctl 使用指南](../../skills/use-appctl/SKILL.md)
