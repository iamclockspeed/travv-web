FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /data && chown node:node /data
COPY app.cjs auth.cjs operations.cjs passenger.cjs storage.cjs tracker.cjs transit.cjs backup.cjs ./
COPY public ./public
USER node
CMD ["node","app.cjs"]
