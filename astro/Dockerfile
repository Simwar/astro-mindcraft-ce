# Mindcraft CE as an Astropods agent. The same image as the repository's Dockerfile, plus the Astro
# start script; kept separate so the upstream Dockerfile stays untouched.
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
    python3 \
    python-is-python3 \
    python3-pip \
    xvfb \
    xauth \
    libgl1-mesa-dev \
    libgles2-mesa-dev \
    libosmesa6-dev \
    build-essential \
    libcairo2-dev \
    libpango1.0-dev \
    libjpeg-dev \
    libgif-dev \
    librsvg2-dev \
    libxi-dev \
    libxinerama-dev \
    libxrandr-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json .
COPY patches ./patches
COPY astro/patch-viewer.cjs astro/viewer-equipment.cjs ./astro/
COPY astro/skins ./astro/skins
RUN npm ci && node astro/patch-viewer.cjs

# The platform runs the container as uid 1000: the app's files and /app itself must be writable by it
# (Mindcraft writes bots/<name>/ at runtime). node_modules stays root-owned and read-only.
COPY --chown=1000:1000 . .
RUN chown 1000:1000 /app

USER 1000

CMD ["sh", "./astro/start.sh"]
