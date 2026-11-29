# Imagen de producción: compila el frontend (web) y el backend (server) y sirve ambos desde Node.
FROM node:22-alpine AS build
WORKDIR /app
COPY web/package.json web/package-lock.json web/
COPY server/package.json server/package-lock.json server/
RUN cd web && npm ci && cd ../server && npm ci
COPY web web
COPY server server
RUN cd web && npm run build && cd ../server && npm run build && npm prune --omit=dev

FROM node:22-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/server/node_modules server/node_modules
COPY --from=build /app/server/package.json server/package.json
COPY --from=build /app/web/dist web/dist
USER node
EXPOSE 8080
CMD ["node", "--max-old-space-size=200", "server/dist/index.js"]
