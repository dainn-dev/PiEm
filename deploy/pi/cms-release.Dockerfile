# syntax=docker/dockerfile:1.7
# cms-release: nhận webhook "Xuất bản" của Strapi rồi chạy `node scripts/cms.mjs release` (kéo nội dung đã xuất bản →
# kiểm tra bằng code của app → dựng bản phát hành → gửi lên piem-server). Xem scripts/cms-release-hook.mjs.
# Cần mã của app (web/src) và rolldown (đóng gói phần kiểm tra) — nên cài phụ thuộc của workspace web.
#
# Build từ GỐC repo (file .dockerignore đi kèm: cms-release.Dockerfile.dockerignore):
#   docker build -f deploy/pi/cms-release.Dockerfile -t piem-cms-release:latest .
# Cho Raspberry Pi từ máy khác:
#   docker buildx build --platform linux/arm64 -f deploy/pi/cms-release.Dockerfile -t piem-cms-release:latest --load .

FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY web/package.json web/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund --ignore-scripts
COPY scripts/ scripts/
COPY web/src/ web/src/
COPY content/ content/
# release ghi content/ (bản tạm, không về git), web/src/content/bundled.json và release/content/.
RUN mkdir -p release && chown -R node:node content release web/src/content
USER node
ENV PORT=8790 NODE_ENV=production
EXPOSE 8790
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "scripts/cms-release-hook.mjs"]
