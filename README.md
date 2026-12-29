# LogiTrack

A middleware platform for last-mile delivery. LogiTrack connects three systems that speak different protocols and gives clients and drivers one real-time view of every order:

| System | Role | Protocol |
|---|---|---|
| CMS – Client Management System | contracts, billing, order intake | SOAP / XML |
| ROS – Route Optimisation System | efficient delivery routes | REST / JSON over HTTPS |
| WMS – Warehouse Management System | packages inside the warehouse | proprietary messages over TCP |

The three systems are mocked in this repository, so everything runs on one machine.

Individual project by **D.M Isakya** for SCS2314 Middleware Architecture. The full design is described in [docs/solution-documentation.md](docs/solution-documentation.md).

## Features

**Client portal** – register and sign in, submit orders, watch the order status and timeline change live, follow the driver on a map, view proof of delivery, resubmit orders that could not be processed.

**Driver app** – manifest and optimised route for the day, instant alerts for route changes and high-priority deliveries, delivered / failed with reasons, signature or photo as proof, on/off shift switch.

**Middleware** – orders are accepted immediately and processed in the background. If a partner system is down the order waits and continues where it stopped. If a partner refuses the order, completed steps are undone.

## Requirements

- Docker Desktop (or Docker Engine with Compose v2)
- Node.js 22 or newer, for the setup, seed and test scripts

## Run it

```bash
git clone https://github.com/minoli26/LogiTrack.git
cd LogiTrack
npm install          # tools for the scripts and tests
npm run setup        # creates .env with random secrets
docker compose up -d --build --wait
npm run seed         # creates the demo accounts
```

The first build downloads the base images and can take several minutes.

| Application | Address |
|---|---|
| Client portal | https://localhost:3443 |
| Driver app | https://localhost:3444 |
| RabbitMQ console | http://localhost:15672 (user and password are in `.env`) |

The certificates are issued by a local development authority, so the browser shows a warning the first time. Choose *Advanced* and continue to `localhost`. Ports 3000 and 3001 redirect to the HTTPS addresses.

| Demo account | Role |
|---|---|
| `client@logitrack.example` | client |
| `driver1@logitrack.example` | driver |
| `driver2@logitrack.example` | driver |

The password for all three is `Demo@12345`. New clients can register in the portal. New drivers also need the `DRIVER_INVITE_CODE` from `.env`.

Without Node.js, copy `.env.example` to `.env`, replace every `change_me` value, and register accounts in the browser.

## Try the main scenarios

[docs/demo-guide.md](docs/demo-guide.md) walks through the normal flow, a partner outage, compensation and scaling.

## Tests

```bash
npm test                     # unit tests, no containers needed
npm run smoke                # end-to-end test against the running stack
npm run smoke -- --outage    # also stops and restarts partner systems and the broker
```

The end-to-end test uses the demo accounts and expects the two demo drivers to be the only ones on shift.

## Repository layout

```
frontend/     client-portal and driver-app (React), nginx configuration
services/     api-gateway, order-service, driver-service, tracking-service, notification-service
adapters/     cms-adapter, ros-adapter, wms-adapter
mocks/        mock-cms, mock-ros, mock-wms
libs/common/  RabbitMQ client, transactional outbox, event definitions, HTTP helpers
docker/       shared service image, development certificates
scripts/      setup, demo accounts, end-to-end test
docs/         solution documentation and demo guide
```

## Develop the web apps

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
cd frontend/client-portal && npm install && npm run dev    # http://localhost:5173
cd frontend/driver-app && npm install && npm run dev       # http://localhost:5174
```

## Settings

All settings are in `.env` and explained in [.env.example](.env.example). `SAGA_MAX_ATTEMPTS`, `SAGA_RETRY_BASE_MS` and `SAGA_RETRY_MAX_MS` decide how long an order waits for a partner before it is cancelled (about 25 minutes by default).

## Troubleshooting

| Problem | Solution |
|---|---|
| `run npm run setup first` | `.env` is missing; run `npm run setup` |
| A port is already in use | stop the other program or change the left-hand port in `docker-compose.yml` (for the web apps also `PUBLIC_HTTPS_PORT` and the allowed origins) |
| Orders stay "At warehouse" | no driver is on shift; sign in to the driver app and switch to "On shift" |
| Authentication errors after editing `.env` | the database keeps its first passwords; `docker compose down -v` resets them **and deletes all data** |
| Something else | `docker compose ps` and `docker compose logs <service>` |

Stop everything with `docker compose down`. Data is kept until you add `-v`.
