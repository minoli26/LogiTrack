# Shared image definition for every Node.js workspace (services, adapters, mocks).
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY libs/common/package.json                    libs/common/
COPY services/api-gateway/package.json           services/api-gateway/
COPY services/order-service/package.json         services/order-service/
COPY services/driver-service/package.json        services/driver-service/
COPY services/tracking-service/package.json      services/tracking-service/
COPY services/notification-service/package.json  services/notification-service/
COPY adapters/cms-adapter/package.json           adapters/cms-adapter/
COPY adapters/ros-adapter/package.json           adapters/ros-adapter/
COPY adapters/wms-adapter/package.json           adapters/wms-adapter/
COPY mocks/mock-cms/package.json                 mocks/mock-cms/
COPY mocks/mock-ros/package.json                 mocks/mock-ros/
COPY mocks/mock-wms/package.json                 mocks/mock-wms/
# The cache mount lets an interrupted download continue on the next build
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-audit --no-fund --fetch-retries=6

# Declared after the install so that all images share the dependency layer
ARG SERVICE_PATH
COPY libs/common/src libs/common/src
COPY ${SERVICE_PATH}/src ${SERVICE_PATH}/src
WORKDIR /app/${SERVICE_PATH}
USER node
CMD ["node", "src/index.js"]
