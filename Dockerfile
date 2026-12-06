# Stage 1: Build Flagship React 19 Web Frontend
FROM node:22-alpine AS web-builder
WORKDIR /web
COPY package.json ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN npm install --no-audit --no-fund && npm run build --workspace=@briefly/web

# Stage 2: Production Python 3.11 Backend + Built Web Assets
FROM python:3.11-slim

LABEL maintainer="Briefly Team"
LABEL version="2.0.0"
LABEL description="Briefly v2.0 - AI Intelligence Engine & Cross-Platform RSS Reader"

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    libxml2 \
    libxslt1.1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/
COPY pyproject.toml .
COPY --from=web-builder /web/app/static/dist ./app/static/dist

# Non-root security hardening
RUN useradd --create-home --shell /bin/bash briefly \
    && mkdir -p /app/data/media /app/data/audio \
    && chown -R briefly:briefly /app

USER briefly

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PYTHONPATH=/app
ENV WORKER_MODE=embedded

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
    CMD curl -fsS http://localhost:8000/api/health || exit 1

# Single worker when WORKER_MODE=embedded to avoid duplicate scheduler jobs & SQLite lock contention.
# For multi-worker cloud deployments, set WORKER_MODE=external and run dedicated worker containers.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
