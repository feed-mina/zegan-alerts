# 호스팅어 VPS 같은 내 서버에 올릴 때 쓰는 그림. 바깥 패키지 없이 Node 기본 기능만 쓴다.
#   docker compose up -d --build
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY shared ./shared
COPY web ./web
ENV NODE_ENV=production PORT=8787 LIVE_HOME=1 DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/api/live/health >/dev/null || exit 1
CMD ["node", "server/index.mjs"]
