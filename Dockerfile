FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server.js LICENSE ./
COPY server ./server
COPY shared ./shared
RUN node --input-type=module -e "import { loadWebsite } from './server/website.js'; loadWebsite()" \
    && mkdir -p /data && chown node:node /data
USER node
ENV PORT=7860 LEADERBOARD_FILE=/data/leaderboard.json
EXPOSE 7860
CMD ["node", "server.js"]
