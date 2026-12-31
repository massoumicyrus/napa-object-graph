FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY *.mjs schema.json index.html ./
COPY maps ./maps
COPY company ./company
COPY slack-door/server.mjs ./slack-door/
USER node
CMD ["node", "slack-door/server.mjs"]
