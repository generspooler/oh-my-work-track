FROM node:24-slim
ARG NPM_REGISTRY=https://mirrors.huaweicloud.com/repository/npm/
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY} TZ=Asia/Shanghai
WORKDIR /app

# 构建阶段需要全部依赖（vite / typescript 在 devDependencies）
COPY package*.json ./
RUN npm ci --no-fund --no-audit

COPY shared ./shared
COPY server ./server
COPY web ./web
COPY seed ./seed
COPY vite.config.ts tsconfig.json ./
RUN npm run build

# 运行期只保留生产依赖，并去掉构建产物以外的源文件
RUN npm prune --omit=dev && npm cache clean --force

ENV NODE_ENV=production
EXPOSE 5009
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.ts"]
