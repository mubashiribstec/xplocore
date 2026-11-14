# ---- Stage 1: build the frontend -------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- Stage 2: production runtime -------------------------------------------
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app

# su-exec lets the entrypoint fix the uploads volume, then drop root.
RUN apk add --no-cache su-exec

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server
COPY generate_license.js docker-entrypoint.sh ./
COPY --from=build /app/dist ./dist
RUN chmod +x docker-entrypoint.sh && mkdir -p /app/uploads && chown node:node /app/uploads

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "server/index.js"]
