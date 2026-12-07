# Apify 官方带 Chrome 镜像（海外 Apify Store 专用）
FROM apify/actor-node-puppeteer-chrome:22

# 安装思源黑体中文字体，确保中/日/韩商用 PDF 无乱码方块
USER root
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*
USER myuser

ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY --chown=myuser:myuser package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --chown=myuser:myuser . ./

CMD ["npm", "start"]
