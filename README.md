# Redis-Backed Sliding-Window HTTP Rate Limiter

This repository implements a standalone **Redis-backed sliding-window HTTP rate limiter** in TypeScript with Express, Bun, strict typing, and a clean architecture layout. This `level-3` branch is built from the Level 2 sliding-window baseline, but the request log now lives in Redis instead of local memory.

## What The Service Does

- Reads the client identifier from the `x-client-id` header
- Allows `100` requests per `60` seconds by default
- Returns `429 Too Many Requests` when a client exceeds the limit
- Returns the headers:
  - `X-RateLimit-Limit`
  - `X-RateLimit-Remaining`
  - `X-RateLimit-Reset`
- Stores state in Redis with one sorted set per client
- Uses `ioredis`
- Uses `WATCH` + `MULTI/EXEC` to handle concurrent updates safely

## Level 2 vs Level 3

This is the key contrast for understanding this branch.

### Level 2: Sliding Window In Local Memory

Level 2 stored:

`Map<clientId, number[]>`

Each client had an array of request timestamps in the Node process.

It asked:

**“How many requests happened in the last 60 seconds from right now?”**

Good part:

- simple
- no external dependency

Bad part:

- only correct for one server process
- if the process restarts, all rate-limit state disappears
- two app instances would not share the same limits

### Level 3: Sliding Window In Redis

Level 3 stores:

- one Redis key per client
- each key is a Redis sorted set
- each sorted-set member is one request
- the score is the request timestamp

It still asks the same question:

**“How many requests happened in the last 60 seconds from right now?”**

The algorithm idea did not change. The storage model changed.

Good part:

- multiple app instances can share the same limiter state
- request history survives outside the app process
- this is the correct direction for a distributed rate limiter

Bad part:

- Redis becomes part of the request path
- races now matter
- transaction handling matters
- network failure becomes a real edge case

## Redis Basics For This Project

Redis is a fast in-memory data store that your app talks to over the network.

Instead of storing request data in a local JavaScript `Map`, the app sends commands to Redis.

With `ioredis`, the code looks like this:

```ts
const redis = new Redis("redis://127.0.0.1:6379");
await redis.set("foo", "bar");
const value = await redis.get("foo");
```

For rate limiting, we use a Redis **sorted set**.

Think of a sorted set as:

- a collection of entries
- every entry has a numeric score
- Redis keeps the entries ordered by score

For this project:

- Redis key: one per client, like `rate_limit:client-a`
- score: request timestamp in milliseconds
- member: a unique request id string

Example mental model:

```txt
rate_limit:client-a
  "10000:req-1" score 10000
  "18000:req-2" score 18000
  "25000:req-3" score 25000
```

This is the Level 2 timestamp array idea, moved into Redis.

## Why Redis Sorted Sets Fit Sliding Window

Sliding window wants to answer:

**“How many requests did this client make in the last 60 seconds from right now?”**

Redis sorted sets fit because they let us:

- add a request with `ZADD`
- remove old requests with `ZREMRANGEBYSCORE`
- count active requests with `ZCARD`

That maps directly to the sliding-window algorithm.

## Redis Commands Used Here

These are the important commands in this branch:

- `ZADD`
  - adds a new request to the client’s sorted set
- `ZREMRANGEBYSCORE`
  - removes requests older than the sliding-window cutoff
- `ZCARD`
  - counts how many requests remain in the active window
- `ZRANGE ... WITHSCORES`
  - reads the oldest remaining request so we can calculate `resetAt`
- `WATCH`
  - watches the client key for conflicting updates
- `MULTI/EXEC`
  - commits the write atomically if the watched key did not change
- `PEXPIRE`
  - sets a TTL so inactive client keys eventually disappear

## Explain It Like You’re 15

Imagine every client has a notebook in Redis.

Every time they make a request, we write down the time.

Example:

```txt
client-a -> [10000, 18000, 25000]
```

Now imagine:

- limit = `3 requests`
- window = `60 seconds`
- current time = `80,000`

We only care about requests in the last 60 seconds.

So we calculate:

`80,000 - 60,000 = 20,000`

That means anything older than `20,000` is too old and should be ignored.

So:

```txt
[10000, 18000, 25000]
```

becomes:

```txt
[25000]
```

Now count what is left:

- only `1` request is still active

If the limit is `3`, we allow the new request and add `80,000`.

Now it becomes:

```txt
[25000, 80000]
```

That is the whole sliding-window idea:

- keep recent request times
- remove old ones
- count what is left

Level 3 just does that in Redis instead of a local array.

## How The Redis Algorithm Works

On every request:

1. Build the Redis key for the client, such as `rate_limit:client-a`
2. Compute:
   - `now`
   - `cutoff = now - windowMs`
3. `WATCH` the client key
4. Remove expired entries with `ZREMRANGEBYSCORE`
5. Count active entries with `ZCARD`
6. Read the oldest active entry for `resetAt`
7. If the count is already at the limit:
   - reject
   - do not add a new entry
8. If the client is still under the limit:
   - open `MULTI`
   - `ZADD` the new request
   - `PEXPIRE` the key
   - `EXEC`
9. If `EXEC` aborts because another request changed the key first:
   - retry

## Why `WATCH` And `MULTI/EXEC` Matter

This is the big backend lesson in Level 3.

If two requests hit the same client at the same time on two different app instances, both could try to allow the request.

Without coordination, you can exceed the limit.

`WATCH` tells Redis:

**“I am about to make a decision based on this key. Abort my transaction if another client changes it before I commit.”**

Then `MULTI/EXEC` says:

**“Commit these writes together, but only if the watched key is still unchanged.”**

That gives this branch a clean distributed story:

- read state
- make decision
- commit safely
- retry if another request raced you

## Why The Request Member Must Be Unique

The sorted-set score is the timestamp, but the member must still be unique.

If two requests happen in the same millisecond and you use only the timestamp as the member, one request can overwrite the other.

So we use:

- score = timestamp
- member = unique request id like `timestamp:uuid`

That way:

- ordering still uses time
- requests do not collide

## Clean Architecture Layout

- [src/domain/rate-limit.ts](src/domain/rate-limit.ts)
  Shared types and the `RateLimiter` contract. Also defines the unavailable error used for fail-closed behavior.
- [src/application/policy-resolver.ts](src/application/policy-resolver.ts)
  Resolves the active rate-limit policy for a client. This branch uses a static resolver.
- [src/application/redis-sliding-window-rate-limiter.ts](src/application/redis-sliding-window-rate-limiter.ts)
  Core Level 3 algorithm. Handles retry logic, Redis coordination, and the allow/reject decision.
- [src/infrastructure/redis-sliding-window-store.ts](src/infrastructure/redis-sliding-window-store.ts)
  Wraps Redis sorted-set operations behind a typed store API so the application logic stays readable.
- [src/interfaces/http/create-rate-limit-middleware.ts](src/interfaces/http/create-rate-limit-middleware.ts)
  Express middleware that extracts `x-client-id`, calls the limiter, sets headers, returns `400` or `429`, and fails closed with `503` if Redis is unavailable.
- [src/interfaces/http/build-rate-limited-app.ts](src/interfaces/http/build-rate-limited-app.ts)
  Builds the Express app and mounts the HTTP router.
- [src/interfaces/http/routes/create-http-router.ts](src/interfaces/http/routes/create-http-router.ts)
  Registers the service routes.
- [src/main.ts](src/main.ts)
  Creates the Redis client, wires the store and limiter, and starts the server.

## Request Flow

1. `GET /resource` hits the Express route.
2. The middleware reads `x-client-id`.
3. The middleware resolves the active policy.
4. The middleware calls the `RedisSlidingWindowRateLimiter`.
5. The limiter asks the Redis store to:
   - watch the key
   - remove old timestamps
   - count active requests
   - read the oldest active request
6. If the client is under the limit, the limiter writes the new request inside `MULTI/EXEC`.
7. The middleware sets rate-limit headers.
8. The request is either:
   - rejected with `429`
   - rejected with `503` if Redis is unavailable
   - or passed to the route handler for `200`

## Implementation Notes

### Are incoming requests concurrent or not?

Yes. Multiple clients can send requests at nearly the same time, and multiple app instances can also evaluate the same client concurrently.

That is the main difference from Level 2:

- Level 2 had concurrency inside one process
- Level 3 has distributed concurrency across shared Redis state

This is why transaction coordination matters here.

### How is data stored right now?

The current implementation stores rate-limit state in Redis sorted sets.

There is one Redis key per client.

Example key:

```txt
rate_limit:client-a
```

Each member in the sorted set is one request:

- score = timestamp
- member = unique request id

### How do we check requests for each client?

The middleware still does the HTTP-facing checks first:

1. Read `x-client-id`
2. Return `400` if missing or blank
3. Resolve the active policy
4. Call the limiter

Then the limiter:

1. Watches the Redis key
2. Removes expired entries
3. Counts active entries
4. Reads the oldest active timestamp
5. Rejects if already at the limit
6. Otherwise writes the new request inside `MULTI/EXEC`
7. Retries if another request changed the key first

### What is `resetAt` in Level 3?

`resetAt` is based on the oldest request still inside the active window.

Why?

Because that oldest request is the next one that will expire and free up a slot.

If the oldest active timestamp is `25,000` and the window is `60,000`, then:

`resetAt = 25,000 + 60,000 = 85,000`

### What are the main Redis edge cases?

These are the most important Level 3 edge cases:

- concurrent requests racing on the same client key
- rejected requests accidentally being recorded if the write path is wrong
- same-millisecond request collisions if members are not unique
- expired entries not being removed correctly
- Redis failures causing the limiter to become unavailable
- transaction aborts that must be retried
- inactive client keys growing forever if TTL is not set

### Why mock Redis in tests?

A real Redis instance is not needed to validate the behavior of the limiter logic.

This branch uses fake Redis clients in tests so we can verify:

- sorted-set behavior
- transaction abort retries
- unavailable Redis behavior
- HTTP responses

That keeps tests fast and deterministic.

## Run It

Install dependencies:

```bash
bun install
```

Start the service:

```bash
bun run dev
```

The service listens on `http://localhost:3001` by default.

Redis connection:

- default: `redis://127.0.0.1:6379`
- override with `REDIS_URL`

Example:

```bash
REDIS_URL=redis://127.0.0.1:6379 bun run dev
```

## Test It

```bash
bun run test
bun run typecheck
bun run build
```

No real Redis instance is required for the test suite.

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
  - trimming old Redis entries
  - transaction retry after `EXEC` abort
  - Redis failure bubbling as unavailable
- HTTP tests cover:
  - response headers on success
  - `429` behavior
  - missing `x-client-id` returning `400`
  - `503` when Redis is unavailable
