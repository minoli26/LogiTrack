# LogiTrack – Solution Documentation

**SCS2314 Middleware Architecture – Assignment 4**

| | |
|---|---|
| Author | D.M Isakya (individual project) |
| Index number | 23000643 |
| Source code | https://github.com/minoli26/LogiTrack |

## 1. Introduction

Swift Logistics (Pvt) Ltd. delivers parcels for e-commerce businesses in Sri Lanka. Its three core systems work in isolation: a legacy Client Management System (CMS) with a SOAP interface, a cloud Route Optimisation System (ROS) with a REST interface, and a Warehouse Management System (WMS) that uses its own message format over TCP.

LogiTrack is the middleware platform that connects them. It consists of a client portal, a driver app and a set of services between those apps and the three systems. The prototype is complete enough to run the whole business flow: a client submits an order, the platform registers it in all three systems, a driver delivers it with proof, and the client sees each step as it happens.

The brief names the platform "SwiftTrack" and describes a team project. This version is named LogiTrack and was carried out individually.

### Requirements and where they are met

| Requirement | Solution | Component |
|---|---|---|
| Clients sign in, see order status, track in real time | portal with live timeline and map | client-portal, tracking-service, notification-service |
| Drivers see manifest and optimised route | manifest and route map | driver-app, driver-service |
| Drivers get route changes and urgent deliveries at once | `route.changed` events over WebSocket | notification-service |
| Mark delivered or failed with a reason | checked status transitions | driver-service |
| Signature or photo as proof | proof is mandatory before "delivered" | driver-app, driver-service |
| Orders go to WMS and ROS | order saga | order-service, adapters |
| High order volume | immediate `202 Accepted`, queued processing | order-service, RabbitMQ |
| No order is ever lost | order stored first, durable saga state, outbox | order-service, PostgreSQL |

## 2. Architecture

### 2.1 Conceptual architecture

![Conceptual architecture](images/conceptual-architecture.svg)

The concept rests on four ideas:

1. **One entry point.** The apps never talk to internal services or partner systems directly.
2. **Accept first, process later.** An order is stored and acknowledged at once. Slow partner systems never block the client.
3. **One owner for the business process.** A process manager drives each order through the partner systems and is responsible for recovery.
4. **Differences stay at the edge.** Only the integration layer knows about SOAP, TCP or vendor details.

### 2.2 Implementation architecture

![Implementation architecture](images/implementation-architecture.svg)

| Component | Responsibility |
|---|---|
| nginx | serves each web app, ends TLS, forwards API calls and WebSockets |
| api-gateway | accounts, sign-in, input validation, rate limiting, routing |
| order-service | stores orders, runs the saga, keeps order status in step with deliveries |
| driver-service | drivers and shifts, assignment, routes, delivery progress, proof |
| tracking-service | builds the timeline of each order from events (read side) |
| notification-service | pushes events to the right client or driver |
| cms-, ros-, wms-adapter | translate protocols, credentials and errors for one partner each |
| mock-cms, mock-ros, mock-wms | stand-ins for the partner systems |

Services find each other by name through Docker's internal DNS, which acts as the service registry. nginx looks names up again every ten seconds, so restarted or added instances are picked up without a configuration change.

### 2.3 Order flow

```mermaid
sequenceDiagram
  actor C as Client
  participant G as api-gateway
  participant O as order-service
  participant Q as RabbitMQ
  participant A as adapters
  participant D as driver-service
  participant N as notification-service
  C->>G: submit order
  G->>O: POST /orders
  O->>O: store order (PENDING)
  O-->>C: 202 Accepted
  O->>Q: order.process
  Q->>O: next order
  O->>A: CMS createOrder (SOAP)
  O->>Q: status CMS_CONFIRMED
  O->>A: WMS PACKAGE_RECEIVED (TCP)
  O->>Q: status WMS_RECEIVED
  O->>D: assign driver
  D->>A: ROS optimise route (HTTPS)
  D->>Q: route.changed
  O->>Q: status ROUTE_PLANNED
  Q->>N: every event
  N-->>C: live update
  N-->>D: (driver app) new stop
```

After planning, the driver's actions publish `package.status_changed`. The order-service updates the order, the tracking-service extends the timeline, the notification-service informs the client, and the wms-adapter tells the WMS that a collected package is loaded.

### 2.4 Alternative architectures

**Alternative A – central Enterprise Service Bus.** An ESB such as WSO2 or Apache ServiceMix hosts all adapters, transformations and the process flow. Portal and driver app call services published on the bus.

```mermaid
flowchart LR
  P[Portal and driver app] --> E[Enterprise Service Bus<br/>routing, transformation, process flow]
  E --> C[CMS] & R[ROS] & W[WMS]
  E --> D[(Database)]
```

**Alternative B – synchronous microservices.** Small services call each other directly over REST. The order request calls CMS, WMS and ROS one after the other and answers when all are done.

```mermaid
flowchart LR
  P[Portal and driver app] --> G[API gateway] --> O[Order service]
  O -->|REST| C[CMS service] --> CMS
  O -->|REST| W[WMS service] --> WMS
  O -->|REST| R[Route service] --> ROS
```

**Chosen – event-driven microservices with an orchestrated saga.**

| Criterion | A: ESB | B: synchronous | Chosen |
|---|---|---|---|
| Protocol translation | very good, ready-made connectors | custom code | custom code in small adapters |
| Client waits for partners | depends on the flow | yes | no |
| Partner outage | bus can store and forward | order fails | order waits and continues |
| Peak load | bus must be scaled as a whole | limited by the slowest partner | queue absorbs it, workers scale separately |
| Single point of failure | the bus | every service in the chain | the broker, which can be clustered |
| Real-time updates | extra component | polling | natural, events already exist |
| Consistency across systems | flow engine | difficult | saga with compensation |
| Complexity | heavy product to run | simplest | more moving parts, eventual consistency |

Alternative B is the easiest to build but fails the two most important requirements: the client would wait for slow partners, and a partner outage would reject orders. Alternative A solves the integration well, but it concentrates integration and business logic in one product that has to be operated and scaled as a unit, and it still needs a separate solution for live updates. The chosen architecture keeps the useful ESB ideas, translation and routing, but spreads them over small adapters and a broker. Its price is eventual consistency and more components, which the saga, the outbox and Docker Compose keep manageable.

## 3. Architectural and integration patterns

| Pattern | Where | Why |
|---|---|---|
| Microservices | five services with their own data | independent scaling, contained failures |
| API gateway | api-gateway | one place for authentication, validation and limits |
| Event-driven, publish–subscribe | topic exchange `logitrack.events` | new consumers can be added without changing the publisher |
| Saga (orchestration) | order-service | there is no shared transaction across CMS, WMS and ROS |
| Compensating transaction | order-service, adapters | restores consistency when a step cannot succeed |
| Transactional outbox | order-service, driver-service | a status change and its event are saved in one transaction, so neither is lost |
| Adapter / message translator | three adapters | keeps partner protocols out of the business services |
| Point-to-point channel, competing consumers | queue `order.process` | spreads orders over any number of workers |
| Idempotent receiver | adapters' references, unique event ids | makes retries and repeated messages harmless |
| Correlation identifier | WMS request ids | matches TCP replies to requests on one connection |
| Dead letter channel | `logitrack.dead-letters` | unreadable messages are kept for inspection |
| CQRS (light) | tracking-service | the timeline is read without loading the order process |
| Database per service | four PostgreSQL databases with separate accounts | services do not depend on each other's schema and cannot read each other's data |

**Why orchestration instead of choreography?** With three systems, retries and compensation, the process is easier to understand and to test when one component owns it. In a choreographed saga the same logic would be spread over all participants. Events are still used for everything that only *reacts* to the process, such as tracking and notifications.

## 4. Technology choices

All components are open source.

| Technology | Reason | Considered instead |
|---|---|---|
| Node.js, Express | non-blocking I/O suits services that mostly wait for networks; TCP, SOAP and WebSocket support in one language | Spring Boot: more built in, heavier for many small services |
| RabbitMQ | flexible routing, per-message acknowledgement, replicated quorum queues, dead lettering | Kafka: stronger for very large event streams and replay, more to operate |
| PostgreSQL | transactions save a change and its event together; row locks coordinate parallel instances; constraints protect the data | MongoDB: used in the first version, see below |
| Socket.IO | authenticated push with automatic reconnection | server-sent events, polling |
| React, Vite, Tailwind CSS, Leaflet | shared stack for both apps; the driver app runs in any mobile browser | native mobile app: better background location and push |
| nginx | TLS, static files and proxying | Traefik |
| Docker Compose | the whole system starts with one command | Kubernetes for production |

**From MongoDB to PostgreSQL.** The first version stored each order, its saga state and its pending events in one MongoDB document. PostgreSQL replaced it because assigning a driver changes several records at once: the route, the order of all stops, the new delivery and the driver's notice. In a relational database these belong to one ordinary transaction, and locking the driver's row is enough to keep two instances from planning the same route.

## 5. How the challenges are addressed

### 5.1 Heterogeneous systems

Each adapter offers a small REST/JSON interface and hides one partner:

- **cms-adapter** builds SOAP envelopes from the WSDL and signs in with WS-Security.
- **ros-adapter** adds the API key, checks the vendor's certificate and retries short glitches.
- **wms-adapter** keeps one authenticated TCP connection with heartbeat and automatic reconnection. It also turns messages that the WMS sends on its own into events.

The WMS protocol is line based: `COMMAND|requestId|packageId|payload`, answered by `ACK|…` or `ERR|…`, plus unsolicited `EVT|-|packageId|status`. TCP does not preserve message boundaries, so the adapter collects data until a line is complete.

All adapters report errors the same way. Status 422 means the partner *refused* the request, 503 means it is *not available*. The saga only needs this distinction.

### 5.2 Real-time tracking and notifications

Every change is published as an event. The notification-service sends it to the WebSocket room of the client or driver concerned. Each instance has its own temporary queue and therefore sees every event, whichever instance a user is connected to.

Live messages are not the source of truth. The history is stored by the tracking-service, and the apps reload their data when they reconnect, so a lost connection never leaves a wrong status on the screen.

While packages are on board, the driver app shares the phone's position about every ten seconds. The platform forwards it to the clients concerned and does not store it.

The prototype notifies drivers while the app is open. For a closed app, a production version would add a consumer for `route.changed` that calls a push service (Web Push, Firebase Cloud Messaging or APNs). No other component would change.

### 5.3 High-volume, asynchronous processing

Submitting an order costs one database write, then the client gets `202 Accepted`. The queue absorbs peaks such as Black Friday or Avurudu. Each order-service instance works on up to ten orders at once, and more instances share the queue automatically.

### 5.4 Transaction management

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> CMS_CONFIRMED: CMS order created
  CMS_CONFIRMED --> WMS_RECEIVED: package registered
  WMS_RECEIVED --> ROUTE_PLANNED: driver and route assigned
  ROUTE_PLANNED --> OUT_FOR_DELIVERY: package collected
  OUT_FOR_DELIVERY --> DELIVERED
  OUT_FOR_DELIVERY --> DELIVERY_FAILED
  PENDING --> COMPENSATING: refused or out of attempts
  CMS_CONFIRMED --> COMPENSATING
  WMS_RECEIVED --> COMPENSATING
  COMPENSATING --> FAILED: earlier steps undone
  FAILED --> PENDING: client resubmits
```

| Failure | Recovery |
|---|---|
| Partner unreachable or too slow | the order keeps its status and is retried after 5, 10, 20, 40, then every 60 seconds |
| Partner refuses the request | immediate compensation: remove the assignment, cancel the WMS package, cancel the CMS order |
| Still unavailable after 30 attempts | the same compensation; the client can resubmit |
| Compensation itself fails | retried until it succeeds |
| Reply lost after the partner did the work | the call is repeated with the same reference and the partner returns the existing record |
| order-service crashes in the middle | the lease on the order expires and another worker continues from the stored status |
| RabbitMQ is down | the order is stored; a scheduler queues it when the broker returns, and pending events are sent from the outbox |

A lease on each order guarantees that two workers never process it at the same time. The result is eventual consistency: for a short time the systems may differ, but every order ends either complete in all systems or cancelled in all systems.

### 5.5 Scalability and resilience

- Services keep no session state, so instances can be added with `docker compose up --scale`.
- Work queues are quorum queues, which RabbitMQ replicates once it runs as a cluster of three or more nodes.
- Every service reconnects by itself to RabbitMQ and the WMS. Containers restart automatically after a crash.
- Route planning for one driver is protected by a row lock, so parallel instances cannot overwrite each other's route. Simultaneous orders skip a locked driver and go to the next one.

**Limit of the prototype:** on one machine, RabbitMQ, PostgreSQL and nginx run as single instances. If one of them stops, no accepted order is lost, but parts of the system pause until it restarts. Production would use a RabbitMQ cluster, PostgreSQL with a standby server and at least two nginx instances behind a load balancer.

### 5.6 Security

All traffic from the browsers and to the ROS is encrypted with TLS, and every partner connection is authenticated. Section 6 lists all measures and the points that remain open.

## 6. Information security

| Area | Measure |
|---|---|
| Browser traffic | HTTPS only (TLS 1.2 or newer); HTTP is redirected; WebSockets use the same encrypted connection |
| ROS traffic | HTTPS with certificate verification and an API key |
| CMS traffic | WS-Security user name token with password digest and nonce |
| WMS traffic | shared token at the start of each connection; delimiters are removed from data to prevent injected commands |
| Passwords | bcrypt with cost 12; the same answer for unknown user and wrong password |
| Sessions | signed tokens (HS256, 12 hours), kept in session storage; sockets close when the token expires |
| Authorisation | role check in the gateway; client and driver ids come from the token, never from the request; every query includes the owner |
| Driver accounts | need an invite code, because drivers see recipients' addresses and phone numbers |
| Input | every request is checked against a schema and unknown fields are dropped; proof images are checked by content and size |
| Abuse | general rate limit, stricter limit for sign-in and registration |
| Browser protection | Content Security Policy, no framing, no sniffing, allowed origins for API and WebSocket |
| Network | three separate networks; only nginx is reachable from outside; the RabbitMQ console is limited to the local machine |
| Database | each service signs in with its own account, which can only open its own database; all values are passed as query parameters |
| Containers | services run as an unprivileged user without Linux capabilities |
| Secrets | generated into `.env`, which is excluded from Git; services stop if a secret is missing |

**Open points before production:** certificates from a real authority, a secret store instead of `.env`, encryption between internal services (mutual TLS) and on the CMS and WMS links, encryption of stored data, and a retention rule for proof images.

## 7. Prototype

### 7.1 What is implemented

All functional requirements are implemented and run against the three mocks. The WMS mock moves packages to staging by itself and reports this over TCP. The ROS mock converts addresses to approximate coordinates and plans routes by always choosing the nearest next stop, with high-priority stops first. It refuses addresses containing the word "unserviceable", which is used to demonstrate compensation.

### 7.2 Simplifications

- Coordinates are estimated from town names, not looked up in a map service.
- The mocks keep their data in memory and forget it when restarted.
- Orders go to the driver on shift with the fewest open deliveries. Vehicle capacity is not considered.
- The driver app is a web app, so notifications and location need the app to be open.

### 7.3 Testing

Two kinds of automated tests were used:

- **17 unit tests** cover the saga (normal flow, outage, refusal, compensation, leases), the outbox, the WMS protocol, route planning and image checks.
- **10 end-to-end checks** run against the complete system over HTTPS and WebSocket.

| End-to-end check | Result |
|---|---|
| Order passes through CMS, WMS and ROS, with live updates | passed |
| Delivery with proof, visible to the client; proof cannot be skipped | passed |
| Failed delivery needs a reason and reaches the client | passed |
| High-priority order alerts the driver and becomes the first stop | passed |
| Refused order is compensated and can be resubmitted | passed |
| The same submission sent three times creates one order | passed |
| Clients and drivers cannot reach each other's data | passed |
| 60 simultaneous orders | accepted in about 0.5 s, fully planned in under 2 s |
| WMS and ROS stopped, then restarted | order continued at the interrupted step |
| RabbitMQ stopped while an order is submitted | order accepted and completed after the restart |

The times were measured on one laptop with mocked partner systems, so they show that the client does not wait for the partners rather than what production would reach. The normal checks were repeated with three order-service and two notification-service instances. Both web apps were also operated in a real browser.

The end-to-end tests uncovered two faults that unit tests had missed. After a broker outage the event relay could stop for good, and simultaneous orders were all given to the same driver. Both were corrected and are now covered by tests.

### 7.4 Screenshots

![Order tracking in the client portal](images/portal-tracking.png)

*Client portal: live timeline and driver position*

![Driver app](images/driver-app.png)

*Driver app: manifest, optimised route and proof of delivery*

Installation and usage are described in the README, the demonstration scenarios in `docs/demo-guide.md`.

## 8. Conclusion

LogiTrack shows that systems as different as a SOAP service, a cloud REST API and a TCP protocol can take part in one reliable business process without being changed. The adapters contain the differences, the broker separates the fast customer-facing side from the slow partner side, and the saga keeps the systems consistent when something fails. The next steps towards production are clustering the broker and database, push notifications for closed apps, and the security points listed in section 6.
