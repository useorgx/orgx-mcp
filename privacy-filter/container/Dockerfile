FROM node:22-bookworm-slim AS build
WORKDIR /app
# The CUDA build is several GB and there is no GPU here.
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY models.mjs find.mjs ./
# Bake the weights in, so a running container needs no internet.
RUN node -e "import('./models.mjs').then((m) => m.loadModels({ allowDownload: true })).then(() => process.exit(0))"

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app ./
COPY server.mjs ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
