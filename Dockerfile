FROM node:20-slim

RUN mkdir -p /app && chown node:node /app
WORKDIR /app
USER node

COPY --chown=node:node package*.json ./
RUN npm ci --omit=dev

COPY --chown=node:node . .

ENV NODE_ENV=production \
    PORT=7860

EXPOSE 7860

CMD ["node", "server.js"]
