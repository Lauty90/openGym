# Single container for Railway: the API, the built frontend, and /mcp on one port.
# docker compose keeps using api/Dockerfile and web/Dockerfile. See docs/RAILWAY.md.
#
#   docker build -f railway/Dockerfile -t opengym-railway .

FROM node:26-alpine AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci --ignore-scripts
COPY api/coach/core/ /app/api/coach/core/
COPY frontend/ ./
ARG APP_BUILD=""
RUN APP_BUILD="$APP_BUILD" npm run build

FROM node:26-alpine AS api-deps
WORKDIR /app/api
COPY api/package.json api/package-lock.json* ./
RUN npm ci --omit=dev --omit=optional && npm cache clean --force

FROM node:26-alpine AS mcp-deps
WORKDIR /app/mcp
COPY mcp/package.json mcp/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:26-alpine
# `coach` is the user the API looks for before an in-app Coach job. This image does not
# ship that runtime, and the server itself runs as `opengym` (entrypoint.sh), not as root
# and not as `coach` (that user is kept away from /data on purpose).
RUN apk upgrade --no-cache \
 && apk add --no-cache su-exec \
 && adduser -D -H -s /sbin/nologin coach \
 && adduser -D -H -s /sbin/nologin opengym \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

WORKDIR /app
COPY --from=api-deps /app/api/node_modules /app/api/node_modules
COPY api/ /app/api/
COPY --from=mcp-deps /app/mcp/node_modules /app/mcp/node_modules
COPY mcp/package.json /app/mcp/package.json
COPY mcp/src/ /app/mcp/src/
COPY frontend/package.json /app/frontend/package.json
COPY frontend/src/lib/ /app/frontend/src/lib/
COPY --from=web /app/frontend/dist/ /app/web/
COPY catalogue/media/ /app/web/exercise-media/
COPY railway/front.mjs railway/proxy-headers.mjs /app/railway/
COPY railway/entrypoint.sh /entrypoint.sh
USER root
RUN sed -i 's/\r$//' /entrypoint.sh && chmod 755 /entrypoint.sh

ENV NODE_ENV=production
ENV DATA_DIR=/data
ENV API_PORT=3000
EXPOSE 8080

# Railway sets PORT. A local `docker run` without it listens on 8080.
HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD wget --spider -q "http://127.0.0.1:${PORT:-8080}/api/health" || exit 1

ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "railway/front.mjs"]
