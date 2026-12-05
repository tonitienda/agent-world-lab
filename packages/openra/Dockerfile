# OpenRA (Red Alert) game server for two-agent matches.
#
# Builds OpenRA-RL (yxc20089/OpenRA-RL, GPL-3.0) and its OpenRA engine fork
# (yxc20089/OpenRA, GPL-3.0) at pinned commits, applies our two-agent lockstep
# patches, and serves the OpenEnv/MCP game server on port 8000.
#
# The Red Alert game content (EA, freeware) is downloaded at build time as in
# upstream; the headless server runs without it, the replay viewer needs it.

ARG OPENRA_RL_COMMIT=5dadd449c912ac2d4021cc8ed84fc0b385b1543c
ARG OPENRA_ENGINE_COMMIT=8a5d224223e0498e006a7350a9767a87bd45a708

# ── Sources + patches ───────────────────────────────────────────────
FROM alpine/git:latest AS sources
ARG OPENRA_RL_COMMIT
ARG OPENRA_ENGINE_COMMIT
COPY patches /patches
RUN git init -q /src/openra-rl && cd /src/openra-rl && \
    git fetch -q --depth 1 https://github.com/yxc20089/OpenRA-RL.git "$OPENRA_RL_COMMIT" && \
    git checkout -q FETCH_HEAD && git apply /patches/openra-rl-two-agents.patch
RUN git init -q /src/openra && cd /src/openra && \
    git fetch -q --depth 1 https://github.com/yxc20089/OpenRA.git "$OPENRA_ENGINE_COMMIT" && \
    git checkout -q FETCH_HEAD && git apply /patches/openra-engine-two-agents.patch

# ── Engine build ────────────────────────────────────────────────────
FROM mcr.microsoft.com/dotnet/sdk:8.0-bookworm-slim AS openra-build
RUN apt-get update && apt-get install -y --no-install-recommends \
    make git libsdl2-dev libopenal-dev libfreetype-dev liblua5.1-0-dev ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=sources /src/openra /src/openra
WORKDIR /src/openra
RUN find . -name '*.sh' -exec sed -i 's/\r$//' {} + && find . -name '*.sh' -exec chmod +x {} +
# protoc regenerates the gRPC bindings from rl_bridge.proto (the checked-in
# generated files lag behind the proto at this commit).
RUN make TARGETPLATFORM=unix-generic CONFIGURATION=Release
RUN test -f bin/OpenRA.dll && test -f bin/OpenRA.Mods.Common.dll && test -f bin/OpenRA.Platforms.Null.dll

# ── Python environment ──────────────────────────────────────────────
FROM python:3.11-slim-bookworm AS python-build
RUN apt-get update && apt-get install -y --no-install-recommends build-essential && rm -rf /var/lib/apt/lists/*
COPY --from=sources /src/openra-rl /app
WORKDIR /app
RUN pip install --upgrade pip && pip install --no-cache-dir .

FROM mcr.microsoft.com/dotnet/aspnet:8.0-bookworm-slim AS dotnet-runtime

# ── Runtime ─────────────────────────────────────────────────────────
FROM python:3.11-slim-bookworm
LABEL description="Agent Terrarium: OpenRA-RL with two-agent lockstep matches"
COPY --from=dotnet-runtime /usr/share/dotnet /usr/share/dotnet
RUN ln -s /usr/share/dotnet/dotnet /usr/bin/dotnet
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb libgl1-mesa-dri libgl1-mesa-glx libegl-mesa0 libsdl2-2.0-0 libopenal1 libfreetype6 \
    liblua5.1-0 libicu72 curl procps unzip ffmpeg x11vnc novnc websockify \
    && rm -rf /var/lib/apt/lists/*
COPY --from=python-build /usr/local/lib/python3.11/site-packages /usr/local/lib/python3.11/site-packages
COPY --from=python-build /usr/local/bin /usr/local/bin
COPY --from=openra-build /src/openra/bin /opt/openra/bin
COPY --from=openra-build /src/openra/mods /opt/openra/mods
COPY --from=openra-build /src/openra/glsl /opt/openra/glsl
COPY --from=openra-build ["/src/openra/global mix database.dat", "/opt/openra/global mix database.dat"]
RUN LIBDIR=$( [ "$(dpkg --print-architecture)" = "arm64" ] && echo "/usr/lib/aarch64-linux-gnu" || echo "/usr/lib/x86_64-linux-gnu" ) && \
    ln -sf "$LIBDIR/libSDL2-2.0.so.0" /opt/openra/bin/SDL2.so && \
    ln -sf "$LIBDIR/libopenal.so.1" /opt/openra/bin/soft_oal.so && \
    ln -sf "$LIBDIR/libfreetype.so.6" /opt/openra/bin/freetype6.so && \
    ln -sf "$LIBDIR/liblua5.1.so.0" /opt/openra/bin/lua51.so
COPY --from=sources /src/openra-rl/openra_env /app/openra_env
COPY --from=sources /src/openra-rl/proto /app/proto
COPY --from=sources /src/openra-rl/docker/entrypoint.sh /entrypoint.sh
COPY --from=sources /src/openra-rl/docker/replay-viewer.sh /replay-viewer.sh
RUN mkdir -p /root/.config/openra/Content/ra/v2/expand /root/.config/openra/Content/ra/v2/cnc && \
    ( curl -sfL --max-time 60 -o /tmp/ra.zip https://openra.baxxster.no/openra/ra-quickinstall.zip && \
      unzip -q -o /tmp/ra.zip -d /tmp/ra && \
      cp /tmp/ra/*.mix /root/.config/openra/Content/ra/v2/ && \
      cp /tmp/ra/expand/* /root/.config/openra/Content/ra/v2/expand/ && \
      cp /tmp/ra/cnc/* /root/.config/openra/Content/ra/v2/cnc/ && rm -rf /tmp/ra /tmp/ra.zip \
    ) || echo "WARNING: Red Alert content download failed (headless matches still work; replay viewer will not)"
RUN sed -i 's/\r$//' /entrypoint.sh /replay-viewer.sh && chmod +x /entrypoint.sh /replay-viewer.sh

ENV OPENRA_PATH=/opt/openra \
    PYTHONPATH=/app \
    PYTHONUNBUFFERED=1 \
    DISPLAY=:99 \
    DOTNET_CLI_TELEMETRY_OPTOUT=1 \
    DOTNET_ROLL_FORWARD=LatestMajor \
    LIBGL_ALWAYS_SOFTWARE=1 \
    MESA_GL_VERSION_OVERRIDE=3.3 \
    RECORD_REPLAYS=true \
    RL_LOCKSTEP_MIN_TICKS=25 \
    RL_SESSION_IDLE_MINUTES=60 \
    OPENRA_ADVANCE_TIMEOUT_S=1800

EXPOSE 8000
WORKDIR /app
ENTRYPOINT ["/entrypoint.sh"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD curl -f http://localhost:8000/health || exit 1
CMD ["python", "-m", "openra_env.server.app"]
