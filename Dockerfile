# 构建阶段
FROM node:24-slim AS builder

WORKDIR /app

# 复制依赖清单
COPY package*.json ./

# 安装依赖（包含开发依赖，因为需要构建）
RUN npm ci

# 复制源代码
COPY . .

# 构建前端
RUN npm run build

# 运行阶段
FROM node:24-slim

WORKDIR /app

# 只复制生产依赖清单
COPY package*.json ./

# 只安装生产依赖
RUN npm ci --omit=dev

# 从构建阶段复制构建产物和服务端代码
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server ./server
COPY --from=builder /app/shared ./shared

# 创建数据目录（实际生产会用外部数据库）
RUN mkdir -p /app/data

# 暴露端口
EXPOSE 4321

# 启动服务
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.ts"]
