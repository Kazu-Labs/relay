FROM node:26-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends chromium git ripgrep python3 fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/relay
COPY --chmod=755 node_modules/playwright-core ./node_modules/playwright-core
COPY --chmod=755 browser.mjs ./
USER node
WORKDIR /work
