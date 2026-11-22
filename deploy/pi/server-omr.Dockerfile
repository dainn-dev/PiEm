# syntax=docker/dockerfile:1.7
# Extend the local piem-server image with an ARM64 build of Audiveris.
# Build on the Pi (native aarch64), after piem-server:latest exists:
#   docker build --progress=plain --build-arg AUDIVERIS_VERSION=5.11.0 \
#     -f deploy/pi/server-omr.Dockerfile -t piem-server:omr .
#   docker tag piem-server:omr piem-server:latest
#   docker compose up -d --force-recreate server
#
# The official Audiveris release currently publishes Linux x86_64 packages only;
# this builds the Java application with the linux-arm64 JavaCPP native libraries.

ARG AUDIVERIS_VERSION=5.11.0

FROM debian:trixie-slim AS audiveris-build
ARG AUDIVERIS_VERSION
ENV DEBIAN_FRONTEND=noninteractive \
    GRADLE_USER_HOME=/root/.gradle
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git openjdk-25-jdk-headless libfreetype6 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git clone --depth 1 --branch "${AUDIVERIS_VERSION}" https://github.com/Audiveris/audiveris.git .
RUN ./gradlew --no-daemon -PtargetOS=linux-arm64 :app:distTar
RUN mkdir -p /out \
 && tar -xf app/build/distributions/*.tar -C /out --strip-components=1 \
 && mkdir -p /out/tessdata \
 && curl -fsSL "https://raw.githubusercontent.com/tesseract-ocr/tessdata/4.1.0/eng.traineddata" -o /out/tessdata/eng.traineddata \
 && test -s /out/tessdata/eng.traineddata

FROM piem-server:latest
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends openjdk-25-jre-headless libfreetype6 fontconfig libgtk-3-0 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=audiveris-build /out /opt/audiveris
ENV AUDIVERIS=/opt/audiveris/bin/Audiveris \
    TESSDATA_PREFIX=/opt/audiveris/tessdata \
    JAVA_HOME=/usr/lib/jvm/java-25-openjdk-arm64 \
    PATH=/usr/lib/jvm/java-25-openjdk-arm64/bin:/opt/audiveris/bin:$PATH
RUN test -x /opt/audiveris/bin/Audiveris \
 && /opt/audiveris/bin/Audiveris -batch -version
USER 10001
