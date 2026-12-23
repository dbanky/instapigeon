# instapigeon: a small web page and API that publishes carousels, Reels and Stories to
# one Instagram account at the times you set. No dependencies beyond Node.js itself.
FROM node:24-alpine

RUN apk add --no-cache tzdata

WORKDIR /app
COPY package.json LICENSE ./
COPY src ./src

LABEL org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0"
ENV NODE_ENV=production DATA_DIR=/data PUBLIC_DIR=/instagram PORT=8787
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node /app/src/healthcheck.mjs

CMD ["node", "/app/src/main.mjs"]
