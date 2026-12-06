// HONO-204 acceptance: whole seconds rounded up (minimum 1) and fail-open on store errors with onStoreError.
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

describe('HONO-204 reset seconds are rounded up', () => {

  const app = () => {
    const a = new Hono()
    a.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'k' }))
    a.get('/', (c) => c.json(c.get('rateLimit')))
    return a
  }

  it('0.4 s before the window ends: RateLimit-Reset and Retry-After are 1', async () => {
    const a = app()
    await a.request('/')
    vi.advanceTimersByTime(59_600)
    const res = await a.request('/')
    expect(res.status).toBe(429)
    expect(res.headers.get('RateLimit-Reset')).toBe('1')
    expect(res.headers.get('Retry-After')).toBe('1')
  })

  it('1.2 s before the window ends: 2', async () => {
    const a = app()
    await a.request('/')
    vi.advanceTimersByTime(58_800)
    const res = await a.request('/')
    expect(res.headers.get('RateLimit-Reset')).toBe('2')
    expect(res.headers.get('Retry-After')).toBe('2')
  })

  it('1 ms before the window ends: 1', async () => {
    const a = app()
    await a.request('/')
    vi.advanceTimersByTime(59_999)
    const res = await a.request('/')
    expect(res.headers.get('Retry-After')).toBe('1')
  })

  it('applies to c.get("rateLimit") and to the info passed to onLimited', async () => {
    const seen: number[] = []
    const a = new Hono()
    a.use(
      rateLimiter({
        limit: 2,
        windowMs: 10_000,
        keyGenerator: () => 'k',
        onLimited: (c, info) => {
          seen.push(info.reset)
          return c.text('limited', 429)
        },
      })
    )
    a.get('/', (c) => c.json(c.get('rateLimit')))
    await a.request('/')
    vi.advanceTimersByTime(8_500)
    const allowed = await a.request('/')
    expect(((await allowed.json()) as { reset: number }).reset).toBe(2)
    expect(allowed.headers.get('RateLimit-Reset')).toBe('2')
    vi.advanceTimersByTime(1_300)
    const limited = await a.request('/')
    expect(limited.status).toBe(429)
    expect(seen).toEqual([1])
  })

  it('whole seconds are unchanged', async () => {
    const a = app()
    const res = await a.request('/')
    expect(res.headers.get('RateLimit-Reset')).toBe('60')
  })
})

describe('HONO-204 store failures', () => {
  const failing = (mode: 'reject' | 'throw') => {
    let down = true
    const store = {
      setDown: (value: boolean) => {
        down = value
      },
      increment: (key: string, windowMs: number) => {
        if (down) {
          if (mode === 'throw') {
            throw new Error('store unavailable')
          }
          return Promise.reject(new Error('store unavailable'))
        }
        return Promise.resolve({ count: 1, resetAt: Date.now() + windowMs })
      },
    }
    return store
  }

  it('a rejecting store lets the request through without headers', async () => {
    const handler = vi.fn((c) => c.json({ rateLimit: c.get('rateLimit') ?? null }))
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'k', store: failing('reject') }))
    app.get('/', handler)
    const res = await app.request('/')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ rateLimit: null })
    expect(res.headers.get('RateLimit-Limit')).toBeNull()
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('a synchronously throwing store lets the request through', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'k', store: failing('throw') }))
    app.get('/', (c) => c.text('ok'))
    const res = await app.request('/')
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
  })

  it('onStoreError receives the error and the context', async () => {
    const onStoreError = vi.fn()
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'k', store: failing('reject'), onStoreError }))
    app.get('/', (c) => c.text('ok'))
    const res = await app.request('/x')
    expect(res.status).toBe(404)
    expect(onStoreError).toHaveBeenCalledTimes(1)
    const [error, c] = onStoreError.mock.calls[0]
    expect((error as Error).message).toBe('store unavailable')
    expect((c as { req: { path: string } }).req.path).toBe('/x')
  })

  it('onStoreError can fail closed by returning a response', async () => {
    const handler = vi.fn((c) => c.text('ok'))
    const app = new Hono()
    app.use(
      rateLimiter({
        limit: 1,
        windowMs: 60_000,
        keyGenerator: () => 'k',
        store: failing('throw'),
        onStoreError: (_error, c) => c.text('temporarily unavailable', 503),
      })
    )
    app.get('/', handler)
    const res = await app.request('/')
    expect(res.status).toBe(503)
    expect(await res.text()).toBe('temporarily unavailable')
    expect(handler).not.toHaveBeenCalled()
  })

  it('counts and decorates again once the store recovers', async () => {
    const store = failing('reject')
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: () => 'k', store }))
    app.get('/', (c) => c.text('ok'))
    expect((await app.request('/')).headers.get('RateLimit-Limit')).toBeNull()
    store.setDown(false)
    const res = await app.request('/')
    expect(res.status).toBe(200)
    expect(res.headers.get('RateLimit-Limit')).toBe('1')
    expect(res.headers.get('RateLimit-Remaining')).toBe('0')
  })
})
