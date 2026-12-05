# The caller supplies the immutable image built from the same source revision.
ARG ORVANO_BASE_IMAGE
FROM ${ORVANO_BASE_IMAGE}
USER root
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright-browsers
RUN pnpm --filter @freight/e2e exec playwright install --with-deps --only-shell chromium \
  && chmod -R a+rX /opt/playwright-browsers \
  && rm -rf /var/lib/apt/lists/*
COPY --chown=node:node apps/e2e /app/apps/e2e
COPY --chown=node:node scripts /app/scripts
USER node
RUN npm --prefix /app/scripts/auth-compat ci --ignore-scripts --no-audit --no-fund \
  && pnpm --filter @freight/storybook build
