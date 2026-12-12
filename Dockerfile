FROM node:24-slim

WORKDIR /app

# Build tools needed if prebuilds are unavailable for better-sqlite3 / argon2
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY apps/web/package.json apps/web/tsconfig.json apps/web/next.config.ts apps/web/postcss.config.mjs ./apps/web/

RUN npm ci

COPY apps/api/src ./apps/api/src
COPY apps/web/src ./apps/web/src

ENV API_PROXY_TARGET=http://127.0.0.1:4000

RUN npm run build && mkdir -p /app/data/uploads

ENV NODE_ENV=production
ENV PORT=4000
ENV DATABASE_PATH=/app/data/app.db
ENV UPLOAD_DIR=/app/data/uploads

EXPOSE 3000

CMD ["npm", "start"]
