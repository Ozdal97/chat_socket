# syntax=docker/dockerfile:1
FROM node:20-alpine AS base

WORKDIR /app

# sadece prod bağımlılıkları kur
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY . .

EXPOSE 8787
ENV NODE_ENV=production

CMD ["node", "server.mjs"]
