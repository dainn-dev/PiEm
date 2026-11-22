# syntax=docker/dockerfile:1.7
# piem-server (apps/server): tài khoản, bài sáng tác, chia sẻ, tiến độ học (SQLite) + API OMR.
# Image này KHÔNG kèm Audiveris (Java, ~500 MB): /api/omr/health báo `ok: false` và POST /api/omr trả 503 kèm thông báo
# — app hiểu và gợi ý dùng bản desktop, như trước đây.
#
# Build từ GỐC repo (file .dockerignore đi kèm: server.Dockerfile.dockerignore):
#   docker build -f deploy/pi/server.Dockerfile -t piem-server:latest .
# Build cho Raspberry Pi từ máy khác:
#   docker buildx build --platform linux/arm64 -f deploy/pi/server.Dockerfile -t piem-server:latest --load .
# Pi ít RAM: --build-arg LTO=thin (hoặc false) cho nhanh / nhẹ hơn.

FROM rust:1-slim-trixie AS build
ARG LTO=true
ARG CODEGEN_UNITS=1
ENV CARGO_PROFILE_RELEASE_LTO=${LTO} \
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS=${CODEGEN_UNITS} \
    CARGO_TERM_COLOR=never
WORKDIR /src
COPY . .
# Chỉ build piem-server; các crate khác trong workspace (desktop, wasm) chỉ cần manifest để cargo giải phụ thuộc.
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release --locked -p piem-server \
 && cp target/release/piem-server /usr/local/bin/piem-server

FROM debian:trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /data --no-create-home piem \
 && mkdir -p /data \
 && chown piem:piem /data
COPY --from=build /usr/local/bin/piem-server /usr/local/bin/piem-server
USER piem
ENV PIEM_ADDR=0.0.0.0:8787 \
    PIEM_DB=/data/piem.db \
    PIEM_TRUST_PROXY=1 \
    PIEM_OMR_CACHE=/data/omr-cache \
    PIEM_OMR_WORK=/tmp/piem-omr
VOLUME ["/data"]
EXPOSE 8787
CMD ["piem-server"]
