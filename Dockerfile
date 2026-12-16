FROM node:22-alpine AS build
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm prune --prod

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4174
ENV STEF_DATA_DIR=/tmp/stef-match-center-v2/agencies
ENV STEF_UPLOAD_LIMIT_MB=20
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
COPY --from=build /app/server ./server
COPY --from=build /app/config ./config
RUN mkdir -p /tmp/stef-match-center-v2/agencies && chown -R node:node /tmp/stef-match-center-v2 /app
USER node
EXPOSE 4174
CMD ["node", "server/index.mjs"]
