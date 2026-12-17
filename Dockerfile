FROM node:26-alpine AS builder
COPY . /app
WORKDIR /app
RUN rm -rf ./dist
RUN npm install --global pnpm@latest
RUN pnpm ci
RUN pnpm run build
RUN pnpm prune --prod

FROM node:26-alpine AS dist
COPY --from=builder /app/dist /app/dist
COPY --from=builder /app/node_modules /app/node_modules
CMD [ "node", "/app/dist/index.js" ]