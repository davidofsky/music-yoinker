FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci
RUN apk add --no-cache ffmpeg

COPY . .

RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

COPY package*.json ./
RUN npm ci --omit=dev
RUN apk add --no-cache ffmpeg

COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/src ./src
COPY --from=builder /app/tsconfig.json ./

COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/next.config.* ./

# Run without root: a hole in the app then can't change its own code.
# Only the log folder, Next.js' cache and the version file of the migration (in /app) are writable.
RUN mkdir -p logs .next/cache && chown node:node /app && chown -R node:node logs .next/cache
USER node

EXPOSE 3000

CMD ["npm", "run", "start"]

