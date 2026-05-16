# Fixed-Window HTTP Rate Limiter

This repository implements a standalone **fixed-window HTTP rate limiter** in TypeScript with Express, Bun, strict typing, and a clean architecture layout. This branch is intentionally focused on one server only, without any multi-level framing.

## What The Service Does

- Reads the client identifier from the `x-client-id` header
- Allows `100` requests per `60` seconds by default
- Returns `429 Too Many Requests` when a client exceeds the limit
- Returns the headers:
  - `X-RateLimit-Limit`
  - `X-RateLimit-Remaining`
  - `X-RateLimit-Reset`
- Stores state in memory with `Map<clientId, { count, windowStart }>`

## Algorithm

This service uses a **fixed window**:

1. Look up the current client record in memory.
2. If the client has no record, or the current window expired, start a new window with `count = 1`.
3. If the window is still active, increment the request count.
4. If the new count is above the configured limit, reject the request with `429`.
5. Compute the reset time from `windowStart + windowMs`.

This approach is simple and fast, but it can allow burst traffic around window boundaries. That tradeoff is acceptable for a focused fixed-window implementation.

## Clean Architecture Layout

- [src/domain/rate-limit.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/domain/rate-limit.ts)
  Shared types and the `RateLimiter` contract used inside this service.
- [src/application/policy-resolver.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/application/policy-resolver.ts)
  Resolves the active rate-limit policy for a client. This service uses a static resolver.
- [src/interfaces/http/create-rate-limit-middleware.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/interfaces/http/create-rate-limit-middleware.ts)
  Express middleware that extracts `x-client-id`, calls the limiter, sets headers, and returns `400` or `429` when needed.
- [src/interfaces/http/build-rate-limited-app.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/interfaces/http/build-rate-limited-app.ts)
  Builds the Express app and mounts the HTTP router.
- [src/interfaces/http/routes/create-http-router.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/interfaces/http/routes/create-http-router.ts)
  Registers the service routes in one place so the HTTP surface is easy to scan.
- [src/interfaces/http/handlers/create-health-handler.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/interfaces/http/handlers/create-health-handler.ts)
  Returns the `/health` handler.
- [src/interfaces/http/handlers/create-resource-handler.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/interfaces/http/handlers/create-resource-handler.ts)
  Returns the `/resource` handler.
- [src/application/fixed-window-rate-limiter.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/application/fixed-window-rate-limiter.ts)
  Core fixed-window algorithm.
- [src/infrastructure/fixed-window-store.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/infrastructure/fixed-window-store.ts)
  In-memory `Map` store for fixed-window counters.
- [src/main.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/main.ts)
  Bun entrypoint that wires the fixed-window service together.

## Request Flow

1. `GET /resource` hits the Express route.
2. The middleware reads `x-client-id`.
3. The middleware resolves the active policy.
4. The middleware calls the `FixedWindowRateLimiter`.
5. The limiter updates the in-memory store and returns a decision.
6. The middleware sets rate-limit headers and either:
   - calls the route handler for `200`, or
   - returns `429 Too Many Requests`

## Implementation Notes

### Are incoming requests concurrent or not?

Yes, multiple clients can send requests to the server at nearly the same time, so at the HTTP level the server can have multiple in-flight requests. The middleware is written with `async`/`await`, so Express treats the rate-limit path as asynchronous.

That said, the current limiter logic is still effectively synchronous inside one process. The `evaluate()` method in [src/application/fixed-window-rate-limiter.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/application/fixed-window-rate-limiter.ts) is marked `async`, but it does not actually `await` anything. It reads the in-memory `Map`, updates the client record, and returns immediately. So there is no per-client queue, no lock, and no external I/O in the current check.

Practical meaning:

- many requests can arrive close together
- the HTTP server can manage multiple in-flight requests
- the fixed-window check itself runs as a short in-memory operation
- in this single-process version, one check completes before another JS frame mutates the same `Map`
- this is not distributed and not shared across multiple server instances

### How is data stored right now?

The current implementation stores rate-limit state in memory with:

`Map<clientId, { count: number; windowStart: number }>`

That storage lives in [src/infrastructure/fixed-window-store.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/infrastructure/fixed-window-store.ts).

For each client:

- `count` is how many requests have been made in the current fixed window
- `windowStart` is the timestamp in milliseconds when that client’s current window started

Example:

- client `trader-a` sends the first request at `t = 1000`
- the store becomes `{ count: 1, windowStart: 1000 }`
- the next request in the same 60-second window increments the count
- once `now - windowStart >= windowMs`, a new window starts and the count resets to `1`

### How do we check requests for each client?

The middleware in [src/interfaces/http/create-rate-limit-middleware.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/interfaces/http/create-rate-limit-middleware.ts) does the HTTP-facing checks first:

1. Read `x-client-id`
2. Return `400` if the header is missing or blank
3. Resolve the active rate-limit policy
4. Call the limiter with `clientId` and policy

Then the limiter in [src/application/fixed-window-rate-limiter.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/application/fixed-window-rate-limiter.ts) does the per-client fixed-window check:

1. Get the current timestamp from the clock
2. Look up the client record in the `Map`
3. If there is no record, create one with `count = 1`
4. If there is a record but the window expired, start a fresh window with `count = 1`
5. Otherwise increment `count`
6. Compare the updated `count` to `requestsPerWindow`
7. Return a `RateLimitDecision` with:
   - `allowed`
   - `limit`
   - `remaining`
   - `resetAt`

The middleware then sets the `X-RateLimit-*` headers and either:

- returns `429` if `allowed` is `false`
- or calls the `/resource` handler if `allowed` is `true`

### What exactly is `windowStart`?

`windowStart` is stored per client. It means:

**“the time when this client’s current window began.”**

The store looks like this:

`Map<clientId, { count: number; windowStart: number }>`

So each client has their own:

- `count`
- `windowStart`

Example:

```ts
{
  "alice": { count: 3, windowStart: 10000 },
  "bob": { count: 1, windowStart: 25000 }
}
```

That means:

- Alice is in a window that started at time `10,000`
- Bob is in a different window that started at time `25,000`

The limiter checks whether the current window has expired by doing:

`now - windowStart`

If that value is still less than `windowMs`, the client is still in the same window, so:

- `count` increases
- `windowStart` stays the same

If that value is greater than or equal to `windowMs`, the old window is over, so:

- `count` resets to `1`
- `windowStart` becomes the current timestamp

Simple example with `5 requests / 60 seconds`:

- first request at `10,000`
  - store `{ count: 1, windowStart: 10000 }`
- second request at `20,000`
  - `20,000 - 10,000 = 10,000`
  - still same window
  - store `{ count: 2, windowStart: 10000 }`
- sixth request at `68,000`
  - `68,000 - 10,000 = 58,000`
  - still same window
  - count becomes `6`, so reject because `6 > 5`
- next request at `71,000`
  - `71,000 - 10,000 = 61,000`
  - old window expired
  - start a new window with `{ count: 1, windowStart: 71000 }`

An easy way to think about it:

- each client has their own stopwatch
- the first request starts the stopwatch
- later requests check how much time passed
- once the stopwatch reaches the window size, a new window starts

That is why this is called a **fixed window**:

- the start of the window stays fixed while the client is inside it
- it only changes when a new window begins

### What is the full flow through the service?

The full request path is:

1. `src/main.ts` wires the app, limiter, store, clock, and policy
2. [src/interfaces/http/routes/create-http-router.ts](/Users/anirudhmakhana/Documents/ostium/rate-limiter/src/interfaces/http/routes/create-http-router.ts) registers `/health` and `/resource`
3. `/resource` goes through the rate-limit middleware
4. The middleware validates `x-client-id`
5. The policy resolver returns the fixed-window policy of `100 requests / 60 seconds`
6. The limiter checks and updates the client’s record in the in-memory store
7. The middleware sets response headers
8. The request is either rejected with `429` or passed to the resource handler for `200`

### What are the main edge cases?

These are the key edge cases in the current fixed-window implementation:

- Missing `x-client-id`
  - returns `400`
- Blank `x-client-id`
  - also returns `400` because the middleware trims the value
- Window boundary bursts
  - fixed windows allow burstiness near the edge of one window and the start of the next
  - for example, a client can send requests at the end of one window and immediately again at the start of the next
- In-memory state reset on restart
  - if the process restarts, all counters are lost
- No cross-instance coordination
  - if two server instances run behind a load balancer, each instance has its own `Map`
  - a client can effectively exceed the global limit across instances
- Unbounded memory growth
  - the store keeps client records in memory
  - there is currently no background cleanup for old or inactive clients
- Local-process only guarantees
  - this version is safe enough for a single-process demo/service shape
  - it is not a production distributed limiter

### Why is the interface async if the current check is in memory?

The `RateLimiter` contract returns a `Promise` so the HTTP layer does not need to change later if the storage layer becomes truly asynchronous, such as Redis or a database. Right now, the fixed-window implementation completes immediately in memory, but the interface is already shaped to support a later distributed backend.

## Run It

```bash
bun install
bun run dev
```

The service listens on `http://localhost:3001` by default.

## Test It

```bash
bun run test
bun run typecheck
bun run build
```

## Example curl Commands

Health check:

```bash
curl http://localhost:3001/health
```

Single allowed request:

```bash
curl -i http://localhost:3001/resource \
  -H "x-client-id: retail-client"
```

Exceed the limit with repeated calls:

```bash
for i in $(seq 1 101); do
  curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3001/resource \
    -H "x-client-id: retail-client"
done
```

Missing client id:

```bash
curl -i http://localhost:3001/resource
```

## How The Service Is Tested

- Unit tests cover:
  - first-request allowance
  - rejection after exceeding the limit
  - window reset after expiration
- HTTP tests cover:
  - response headers on success
  - `429` behavior
  - missing `x-client-id` returning `400`
