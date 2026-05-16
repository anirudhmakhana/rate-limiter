# Sliding-Window HTTP Rate Limiter

This repository implements a standalone **sliding-window HTTP rate limiter** in TypeScript with Express, Bun, strict typing, and a clean architecture layout. This `level-2` branch is built from the Level 1 fixed-window baseline, but the algorithm now uses a sliding request log instead of a fixed bucket.

## What The Service Does

- Reads the client identifier from the `x-client-id` header
- Allows `100` requests per `60` seconds by default
- Returns `429 Too Many Requests` when a client exceeds the limit
- Returns the headers:
  - `X-RateLimit-Limit`
  - `X-RateLimit-Remaining`
  - `X-RateLimit-Reset`
- Stores state in memory with `Map<clientId, number[]>`

## Level 1 vs Level 2

This is the most important mental model change.

### Level 1: Fixed Window

Level 1 stored:

`Map<clientId, { count: number; windowStart: number }>`

It asked:

**“How many requests has this client made in the current bucket?”**

That means:

- keep one counter
- keep one window start time
- reset the counter when the bucket expires

Good part:

- simple
- very cheap in memory

Bad part:

- unfair near window boundaries

### Level 2: Sliding Window

Level 2 stores:

`Map<clientId, number[]>`

Each array is the list of recent request timestamps for that client.

It asks:

**“How many requests did this client make in the last 60 seconds from right now?”**

That means:

- keep the actual recent request times
- remove timestamps that are too old
- count what is left

Good part:

- more accurate
- fairer near boundaries

Bad part:

- more memory per active client
- more work on every request because old timestamps must be cleaned up

## Why Sliding Window Needs Timestamps

Level 1 did not need exact request times. It only needed:

- how many requests have happened in the current bucket
- when that bucket started

Sliding window is more precise, so it needs the actual recent request times.

Simple version:

- fixed window asks: “which bucket are we in?”
- sliding window asks: “what happened in the last 60 seconds from right now?”

To answer that second question, we must store timestamps.

## Algorithm

This service uses a **sliding window log**:

1. Look up the current client’s request timestamps in memory.
2. Remove timestamps older than `now - windowMs`.
3. Count how many timestamps are still inside the active window.
4. If that count is already at the limit, reject with `429`.
5. Otherwise append the current timestamp and allow the request.
6. Compute the reset time from the oldest timestamp still inside the window.

This is more accurate than fixed window because it always checks the real last `windowMs` of traffic, not a coarse bucket.

## Explain It Like You’re 15

Imagine each client has a list of the times when they pressed a button.

Example:

```ts
[10000, 18000, 25000, 40000]
```

That means the client made requests at those four times.

Now imagine:

- limit = `3 requests`
- window = `60 seconds`
- current time = `80,000`

We only care about the last 60 seconds from `80,000`, so we calculate:

`80,000 - 60,000 = 20,000`

Now we remove anything older than `20,000`.

So:

```ts
[10000, 18000, 25000, 40000]
```

becomes:

```ts
[25000, 40000]
```

Then we count what is left:

- there are `2` recent requests

If the limit is `3`, the next request is allowed, and we append `80,000`:

```ts
[25000, 40000, 80000]
```

That is the whole idea:

- keep recent timestamps
- throw away old timestamps
- count what is left

## Why Level 2 Is Fairer Than Level 1

This is the big reason sliding window exists.

Example with `5 requests / 60 seconds`:

- client sends 5 requests at second 59
- then sends 5 more requests at second 61

Fixed window can allow that because the counter resets when a new bucket starts.

Sliding window does not care about buckets. It asks:

**“How many requests happened in the last 60 seconds from right now?”**

So those earlier requests still count for a little while, which makes the limiter more accurate.

## Clean Architecture Layout

- [src/domain/rate-limit.ts](src/domain/rate-limit.ts)
  Shared types and the `RateLimiter` contract used inside this service.
- [src/application/policy-resolver.ts](src/application/policy-resolver.ts)
  Resolves the active rate-limit policy for a client. This service uses a static resolver.
- [src/interfaces/http/create-rate-limit-middleware.ts](src/interfaces/http/create-rate-limit-middleware.ts)
  Express middleware that extracts `x-client-id`, calls the limiter, sets headers, and returns `400` or `429` when needed.
- [src/interfaces/http/build-rate-limited-app.ts](src/interfaces/http/build-rate-limited-app.ts)
  Builds the Express app and mounts the HTTP router.
- [src/interfaces/http/routes/create-http-router.ts](src/interfaces/http/routes/create-http-router.ts)
  Registers the service routes in one place so the HTTP surface is easy to scan.
- [src/interfaces/http/handlers/create-health-handler.ts](src/interfaces/http/handlers/create-health-handler.ts)
  Returns the `/health` handler.
- [src/interfaces/http/handlers/create-resource-handler.ts](src/interfaces/http/handlers/create-resource-handler.ts)
  Returns the `/resource` handler.
- [src/application/sliding-window-rate-limiter.ts](src/application/sliding-window-rate-limiter.ts)
  Core sliding-window algorithm.
- [src/infrastructure/sliding-window-store.ts](src/infrastructure/sliding-window-store.ts)
  In-memory `Map` store for per-client timestamp logs.
- [src/main.ts](src/main.ts)
  Bun entrypoint that wires the sliding-window service together.

## Request Flow

1. `GET /resource` hits the Express route.
2. The middleware reads `x-client-id`.
3. The middleware resolves the active policy.
4. The middleware calls the `SlidingWindowRateLimiter`.
5. The limiter removes old timestamps, counts recent ones, and decides allow or reject.
6. The middleware sets rate-limit headers and either:
   - calls the route handler for `200`, or
   - returns `429 Too Many Requests`

## Implementation Notes

### Are incoming requests concurrent or not?

Yes, multiple clients can send requests to the server at nearly the same time, so at the HTTP level the server can have multiple in-flight requests. The middleware is written with `async`/`await`, so Express treats the rate-limit path as asynchronous.

That said, the current limiter logic is still effectively synchronous inside one process. The `evaluate()` method in [src/application/sliding-window-rate-limiter.ts](src/application/sliding-window-rate-limiter.ts) is marked `async`, but it does not actually `await` anything. It reads the in-memory `Map`, prunes old timestamps, updates the client record, and returns immediately.

Practical meaning:

- many requests can arrive close together
- the HTTP server can manage multiple in-flight requests
- the sliding-window check itself runs as a short in-memory operation
- this version is not distributed and does not coordinate across multiple server instances

### How is data stored right now?

The current implementation stores rate-limit state in memory with:

`Map<clientId, number[]>`

That storage lives in [src/infrastructure/sliding-window-store.ts](src/infrastructure/sliding-window-store.ts).

For each client:

- the key is the client id
- the value is an array of request timestamps in milliseconds

Example:

```ts
{
  "alice": [10000, 20000, 30000],
  "bob": [25000]
}
```

That means:

- Alice made three recent requests
- Bob made one recent request

### How do we check requests for each client?

The middleware in [src/interfaces/http/create-rate-limit-middleware.ts](src/interfaces/http/create-rate-limit-middleware.ts) does the HTTP-facing checks first:

1. Read `x-client-id`
2. Return `400` if the header is missing or blank
3. Resolve the active rate-limit policy
4. Call the limiter with `clientId` and policy

Then the limiter in [src/application/sliding-window-rate-limiter.ts](src/application/sliding-window-rate-limiter.ts) does the per-client sliding-window check:

1. Get the current timestamp from the clock
2. Read the client’s timestamp array from the `Map`
3. Remove timestamps older than `now - windowMs`
4. Count how many timestamps are left
5. If the count is already at the limit, reject
6. Otherwise append the current timestamp and allow
7. Return a `RateLimitDecision` with:
   - `allowed`
   - `limit`
   - `remaining`
   - `resetAt`

### What is `resetAt` in sliding window?

In sliding window, `resetAt` is based on the **oldest request that is still inside the current window**.

Why?

Because that oldest request is the next one that will expire.

So if a client has:

```ts
[25000, 40000, 80000]
```

and the window is `60,000`, then the next slot opens when the oldest active timestamp falls out:

`25,000 + 60,000 = 85,000`

So `resetAt` becomes `85,000`.

### What is the full flow through the service?

The full request path is:

1. `src/main.ts` wires the app, limiter, store, clock, and policy
2. [src/interfaces/http/routes/create-http-router.ts](src/interfaces/http/routes/create-http-router.ts) registers `/health` and `/resource`
3. `/resource` goes through the rate-limit middleware
4. The middleware validates `x-client-id`
5. The policy resolver returns the sliding-window policy of `100 requests / 60 seconds`
6. The limiter prunes old timestamps and updates the client’s request log in the in-memory store
7. The middleware sets response headers
8. The request is either rejected with `429` or passed to the resource handler for `200`

### What are the main edge cases?

These are the key edge cases in the current sliding-window implementation:

- Missing `x-client-id`
  - returns `400`
- Blank `x-client-id`
  - also returns `400` because the middleware trims the value
- Requests exactly at the cutoff
  - timestamps that are exactly `windowMs` old are dropped from the active window
- In-memory state reset on restart
  - if the process restarts, all timestamp logs are lost
- No cross-instance coordination
  - if two server instances run behind a load balancer, each instance has its own `Map`
  - a client can effectively exceed the global limit across instances
- More memory than Level 1
  - active clients store multiple timestamps instead of one counter object
- No background cleanup
  - inactive clients can leave empty or stale request logs in memory until replaced

### Why is the interface async if the current check is in memory?

The `RateLimiter` contract returns a `Promise` so the HTTP layer does not need to change later if the storage layer becomes truly asynchronous, such as Redis or a database. Right now, the sliding-window implementation completes immediately in memory, but the interface is already shaped to support a later distributed backend.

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
  - trimming old timestamps
  - counting only the real last window of requests
- HTTP tests cover:
  - response headers on success
  - `429` behavior
  - missing `x-client-id` returning `400`
