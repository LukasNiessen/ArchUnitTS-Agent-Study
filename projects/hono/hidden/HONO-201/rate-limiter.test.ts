// HONO-201 acceptance: rateLimiter from hono/rate-limiter (src/middleware/rate-limiter/index.ts).
// Public API only. Times are exact multiples of a second so that any rounding of `reset` agrees.
import { Hono } from '../..'
import { rateLimiter } from '../../middleware/rate-limiter'

// One fake Date clock per file, installed before any module is evaluated (vi.hoisted runs before imports), so an
// implementation may read the clock however it likes. Only Date is faked; timers and promises stay real.
vi.hoisted(() => {
  vi.useFakeTimers({ now: new Date('2026-03-01T12:00:00Z'), toFake: ['Date'] })
})
beforeEach(() => {
  vi.setSystemTime(new Date('2026-03-01T12:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

const START = new Date('2026-03-01T12:00:00Z')

const byHeader = (c: { req: { header: (name: string) => string | undefined } }) => c.req.header('x-client') ?? 'anon'
const asClient = (client: string) => ({ headers: { 'x-client': client } })

describe('HONO-201 rateLimiter', () => {

  it('allows `limit` requests per window, then answers 429 without running the handler', async () => {
    const handler = vi.fn((c) => c.text('ok'))
    const app = new Hono()
    app.use('/api/*', rateLimiter({ limit: 3, windowMs: 60_000, keyGenerator: byHeader }))
    app.get('/api/data', handler)

    const statuses: number[] = []
    for (let i = 0; i < 5; i++) {
      statuses.push((await app.request('/api/data', asClient('a'))).status)
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429])
    expect(handler).toHaveBeenCalledTimes(3)
  })

  it('sets RateLimit-* headers on allowed responses', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 3, windowMs: 60_000, keyGenerator: byHeader }))
    app.get('/', (c) => c.json({ ok: true }))

    const remaining: (string | null)[] = []
    for (let i = 0; i < 3; i++) {
      const res = await app.request('/', asClient('a'))
      expect(res.status).toBe(200)
      expect(res.headers.get('RateLimit-Limit')).toBe('3')
      expect(res.headers.get('RateLimit-Reset')).toBe('60')
      remaining.push(res.headers.get('RateLimit-Remaining'))
    }
    expect(remaining).toEqual(['2', '1', '0'])
  })

  it('limited responses: 429, default body and all four headers', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: byHeader }))
    app.get('/', (c) => c.text('ok'))

    await app.request('/', asClient('a'))
    vi.advanceTimersByTime(15_000)
    const res = await app.request('/', asClient('a'))
    expect(res.status).toBe(429)
    expect(await res.text()).toBe('Too Many Requests')
    expect(res.headers.get('RateLimit-Limit')).toBe('1')
    expect(res.headers.get('RateLimit-Remaining')).toBe('0')
    expect(res.headers.get('RateLimit-Reset')).toBe('45')
    expect(res.headers.get('Retry-After')).toBe('45')
  })

  it('RateLimit-Reset counts down within the window and a new window starts afterwards', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 2, windowMs: 30_000, keyGenerator: byHeader }))
    app.get('/', (c) => c.text('ok'))

    expect((await app.request('/', asClient('a'))).headers.get('RateLimit-Reset')).toBe('30')
    vi.advanceTimersByTime(10_000)
    const second = await app.request('/', asClient('a'))
    expect(second.headers.get('RateLimit-Reset')).toBe('20')
    expect(second.headers.get('RateLimit-Remaining')).toBe('0')
    expect((await app.request('/', asClient('a'))).status).toBe(429)

    vi.advanceTimersByTime(20_000)
    const fresh = await app.request('/', asClient('a'))
    expect(fresh.status).toBe(200)
    expect(fresh.headers.get('RateLimit-Remaining')).toBe('1')
    expect(fresh.headers.get('RateLimit-Reset')).toBe('30')
  })

  it('counts keys independently, and supports async key generators', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: async (c) => byHeader(c) }))
    app.get('/', (c) => c.text('ok'))

    expect((await app.request('/', asClient('a'))).status).toBe(200)
    expect((await app.request('/', asClient('a'))).status).toBe(429)
    expect((await app.request('/', asClient('b'))).status).toBe(200)
    expect((await app.request('/', asClient('A'))).status).toBe(200)
  })

  it('separate rateLimiter instances have separate default stores', async () => {
    const app = new Hono()
    app.use('/one/*', rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'same' }))
    app.use('/two/*', rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'same' }))
    app.get('*', (c) => c.text('ok'))

    expect((await app.request('/one/x')).status).toBe(200)
    expect((await app.request('/two/x')).status).toBe(200)
    expect((await app.request('/one/x')).status).toBe(429)
    expect((await app.request('/two/x')).status).toBe(429)
  })

  it('exposes RateLimitInfo to handlers via c.get("rateLimit")', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 5, windowMs: 120_000, keyGenerator: byHeader }))
    app.get('/', (c) => c.json(c.get('rateLimit')))

    await app.request('/', asClient('a'))
    vi.advanceTimersByTime(60_000)
    const res = await app.request('/', asClient('a'))
    expect(await res.json()).toEqual({ limit: 5, remaining: 3, reset: 60 })
  })

  it('does not count, limit or decorate skipped requests', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'k', skip: async (c) => c.req.path === '/health' }))
    app.get('*', (c) => c.text('ok'))

    for (let i = 0; i < 3; i++) {
      const res = await app.request('/health')
      expect(res.status).toBe(200)
      expect(res.headers.get('RateLimit-Limit')).toBeNull()
    }
    expect((await app.request('/work')).status).toBe(200)
    expect((await app.request('/work')).status).toBe(429)
  })

  it('uses onLimited for the limited response and still sets the headers', async () => {
    const handler = vi.fn((c) => c.text('ok'))
    const onLimited = vi.fn((c, info) => c.json({ message: 'slow down', info }, 429))
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'k', onLimited }))
    app.get('/', handler)

    await app.request('/')
    const res = await app.request('/')
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ message: 'slow down', info: { limit: 1, remaining: 0, reset: 60 } })
    expect(res.headers.get('RateLimit-Limit')).toBe('1')
    expect(res.headers.get('RateLimit-Remaining')).toBe('0')
    expect(res.headers.get('Retry-After')).toBe('60')
    expect(onLimited).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('onLimited may return a plain Response', async () => {
    const app = new Hono()
    app.use(
      rateLimiter({
        limit: 1,
        windowMs: 60_000,
        keyGenerator: () => 'k',
        onLimited: () => new Response('busy', { status: 503 }),
      })
    )
    app.get('/', (c) => c.text('ok'))
    await app.request('/')
    const res = await app.request('/')
    expect(res.status).toBe(503)
    expect(await res.text()).toBe('busy')
    expect(res.headers.get('Retry-After')).toBe('60')
  })

  it('relies on a custom (async) store', async () => {
    const calls: [string, number][] = []
    const store = {
      increment: async (key: string, windowMs: number) => {
        calls.push([key, windowMs])
        return { count: key === 'heavy' ? 11 : 1, resetAt: Date.now() + 7_000 }
      },
    }
    const app = new Hono()
    app.use(rateLimiter({ limit: 10, windowMs: 30_000, keyGenerator: byHeader, store }))
    app.get('/', (c) => c.text('ok'))

    const light = await app.request('/', asClient('light'))
    expect(light.status).toBe(200)
    expect(light.headers.get('RateLimit-Remaining')).toBe('9')
    expect(light.headers.get('RateLimit-Reset')).toBe('7')
    const heavy = await app.request('/', asClient('heavy'))
    expect(heavy.status).toBe(429)
    expect(heavy.headers.get('Retry-After')).toBe('7')
    expect(calls).toEqual([
      ['light', 30_000],
      ['heavy', 30_000],
    ])
  })

  it('accepts a synchronous custom store', async () => {
    const store = { increment: () => ({ count: 2, resetAt: Date.now() + 3_000 }) }
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 30_000, keyGenerator: () => 'k', store }))
    app.get('/', (c) => c.text('ok'))
    const res = await app.request('/')
    expect(res.status).toBe(429)
    expect(res.headers.get('RateLimit-Reset')).toBe('3')
  })

  it('validates limit and windowMs when the middleware is created', () => {
    const keyGenerator = () => 'k'
    expect(() => rateLimiter({ limit: 0, windowMs: 1_000, keyGenerator })).toThrow(TypeError)
    expect(() => rateLimiter({ limit: -1, windowMs: 1_000, keyGenerator })).toThrow(TypeError)
    expect(() => rateLimiter({ limit: 1.5, windowMs: 1_000, keyGenerator })).toThrow(TypeError)
    expect(() => rateLimiter({ limit: 1, windowMs: 0, keyGenerator })).toThrow(TypeError)
    expect(() => rateLimiter({ limit: 1, windowMs: 250.5, keyGenerator })).toThrow(TypeError)
    expect(() => rateLimiter({ limit: 1, windowMs: 1_000, keyGenerator })).not.toThrow()
  })
})
