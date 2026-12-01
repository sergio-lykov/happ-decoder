FROM node:24-alpine

ARG PNPM_VERSION=11.25.0
RUN npm install --global --ignore-scripts "pnpm@${PNPM_VERSION}"

WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY src ./src
COPY data ./data
COPY scripts ./scripts
COPY router ./router
COPY test ./test

CMD ["pnpm", "build"]
