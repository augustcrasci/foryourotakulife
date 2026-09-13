FROM node:22-slim
WORKDIR /app
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
COPY requirements-refresh.txt ./
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv \
    && python3 -m venv /opt/collectors \
    && /opt/collectors/bin/pip install --no-cache-dir -r requirements-refresh.txt yt-dlp \
    && /opt/collectors/bin/python -m playwright install --with-deps chromium --only-shell \
    && chmod -R a+rX /opt/browsers \
    && rm -rf /var/lib/apt/lists/*
COPY --chown=node:node . .
RUN mkdir -p data collectors/radio/data collectors/anime/data collectors/imas/data && chown -R node:node /app
USER node
ENV HOST=0.0.0.0 PORT=4320 PYTHON_PATH=/opt/collectors/bin/python YTDLP_PATH=/opt/collectors/bin/yt-dlp
EXPOSE 4320
CMD ["node", "--disable-warning=ExperimentalWarning", "server/public-main.mjs"]
