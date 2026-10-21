FROM node:22-slim
ARG NPM_REGISTRY=https://mirrors.huaweicloud.com/repository/npm/
ENV NPM_CONFIG_REGISTRY=${NPM_REGISTRY} TZ=Asia/Shanghai
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-fund --no-audit
COPY shared ./shared
COPY server ./server
COPY web ./web
COPY seed ./seed
COPY vite.config.ts tsconfig.json ./
RUN npm run build
EXPOSE 5009
CMD ["node", "--disable-warning=ExperimentalWarning", "--experimental-strip-types", "server/index.ts"]
