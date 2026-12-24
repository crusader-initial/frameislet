FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && apt-get clean && find /var/lib/apt/lists -type f -delete
WORKDIR /app
RUN install -d -o node -g node -m 700 /app/data && chown node:node /app
USER node

FROM base AS build
COPY --chown=node:node package*.json ./
RUN npm ci --no-audit --no-fund
COPY --chown=node:node tsconfig.json index.html ./
COPY --chown=node:node scripts/demo.mjs scripts/extension.mjs scripts/
COPY --chown=node:node extensions/frameislet-import/ extensions/frameislet-import/
COPY --chown=node:node public/mark.svg public/
COPY --chown=node:node shared/ shared/
COPY --chown=node:node src/ src/
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM base
ENV NODE_ENV=production FRAMEISLET_CONTAINER=1 H3_DATA=/app/data PORT=4318
COPY --from=build /app/node_modules/ node_modules/
COPY --from=build /app/dist/ dist/
COPY --from=build /app/public/ public/
COPY --from=build /app/shared/ shared/
COPY --chown=node:node server/ server/
COPY --chown=node:node package.json ./
EXPOSE 4318
CMD ["node", "server/index.mjs"]
