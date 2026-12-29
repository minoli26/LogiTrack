# Demo guide

Steps for showing LogiTrack in under ten minutes. Start the stack and run `npm run seed` first (see the [README](../README.md)).

The end-to-end test leaves many orders in the demo accounts. For a clean start, reset first. This deletes all LogiTrack data:

```bash
docker compose down -v
docker compose up -d --wait
npm run seed
```

Open the client portal (https://localhost:3443) and the driver app (https://localhost:3444) side by side. Sign in as `client@logitrack.example` and `driver1@logitrack.example`, password `Demo@12345`. In the driver app of `driver2`, switch to **Off shift** so that every order goes to driver 1.

## 1. Normal flow

1. Submit an order in the portal. The tracking page opens immediately, before any partner system has replied.
2. The timeline fills in live: CMS confirmed, registered at the warehouse, route planned, staged.
3. The driver app shows the new stop without a refresh. Open **Route map**.
4. In the driver app: **Package collected**, **Start driving to recipient**, **Delivered**, sign, **Confirm delivery**.
5. The portal changes to *Delivered* at the same moment and shows the signature.

## 2. High-priority delivery

Submit an order with priority **High**. The driver gets a yellow alert and the stop moves to the front of the route.

## 3. A partner system is down

```bash
docker compose stop mock-wms
```

Submit an order. It is accepted, confirmed by the CMS, and then waits: the portal says the order is safe and will continue. Bring the warehouse back:

```bash
docker compose start mock-wms
```

The order continues at the warehouse step. The CMS step is not repeated.

## 4. Compensation

Submit an order with the delivery address `1 Unserviceable Island`. The ROS refuses it. The timeline shows the earlier steps being reversed, and the logs confirm it:

```bash
docker compose logs mock-cms mock-wms --tail 5
```

The order offers **Try again**.

## 5. Scaling

```bash
docker compose up -d --scale order-service=3 --scale notification-service=2 --no-recreate
npm run smoke
```

The end-to-end test includes a burst of 60 orders, shared between the three order-service instances. RabbitMQ shows the consumers at http://localhost:15672.
