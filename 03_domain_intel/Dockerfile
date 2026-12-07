# Apify 官方轻量 Node 22 镜像（海外 Apify Store 专用）
FROM apify/actor-node:22

COPY --chown=myuser:myuser package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --chown=myuser:myuser . ./

CMD ["npm", "start"]
