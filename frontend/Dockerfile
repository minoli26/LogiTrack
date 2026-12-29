# Builds either web app: --build-arg APP=client-portal | driver-app
FROM node:22-alpine AS build
ARG APP
WORKDIR /app
COPY ${APP}/package.json ${APP}/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --fetch-retries=6
COPY ${APP}/ ./
RUN npm run build

FROM nginx:1.28-alpine
COPY nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
HEALTHCHECK --interval=15s --timeout=3s CMD curl -fsSk -o /dev/null https://127.0.0.1/ || exit 1
