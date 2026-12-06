// HONO-203 acceptance: canonical per-IP keys and at most one getConnInfo call per request and function.
import { Hono } from '../..'
import type { ConnInfo } from '../../helper/conninfo'
import { ipRestriction } from '../../middleware/ip-restriction'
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

type Env = { Bindings: { ip: string } }
const fromIP = (app: Hono<Env>, ip: string, path = '/') => app.request(path, {}, { ip })
const connInfoSpy = () => vi.fn((c: { env: { ip: string } }): ConnInfo => ({ remote: { address: c.env.ip } }))

const limitedApp = (limit = 2) => {
  const app = new Hono<Env>()
  app.use(rateLimiter({ limit, windowMs: 60_000, getConnInfo: (c) => ({ remote: { address: c.env.ip } }) }))
  app.get('/', (c) => c.text('ok'))
  return app
}

describe('HONO-203 canonical client identity', () => {

  it('IPv4 and IPv4-mapped IPv6 spellings share one counter', async () => {
    const app = limitedApp(2)
    const first = await fromIP(app, '198.51.100.4')
    const second = await fromIP(app, '::ffff:198.51.100.4')
    const third = await fromIP(app, '198.51.100.4')
    expect([first.status, second.status, third.status]).toEqual([200, 200, 429])
    expect(second.headers.get('RateLimit-Remaining')).toBe('0')
  })

  it('IPv6 spellings that differ in case, leading zeros or compression share one counter', async () => {
    const app = limitedApp(2)
    const statuses = []
    for (const ip of ['2001:db8::1', '2001:DB8::1', '2001:0db8:0:0:0:0:0:1', '2001:db8:0::0001']) {
      statuses.push((await fromIP(app, ip)).status)
    }
    expect(statuses).toEqual([200, 200, 429, 429])
  })

  it('different addresses still have separate counters', async () => {
    const app = limitedApp(1)
    expect((await fromIP(app, '198.51.100.4')).status).toBe(200)
    expect((await fromIP(app, '198.51.100.5')).status).toBe(200)
    expect((await fromIP(app, '::ffff:198.51.100.6')).status).toBe(200)
    expect((await fromIP(app, '2001:db8::1')).status).toBe(200)
    expect((await fromIP(app, '2001:db8::2')).status).toBe(200)
    expect((await fromIP(app, '2001:db8::1')).status).toBe(429)
  })

  it('keys from a keyGenerator are used exactly as returned', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, keyGenerator: (c) => c.req.header('x-key') ?? '' }))
    app.get('/', (c) => c.text('ok'))
    const withKey = (key: string) => app.request('/', { headers: { 'x-key': key } })
    expect((await withKey('::ffff:1.2.3.4')).status).toBe(200)
    expect((await withKey('1.2.3.4')).status).toBe(200)
    expect((await withKey('2001:DB8::1')).status).toBe(200)
    expect((await withKey('2001:db8::1')).status).toBe(200)
    expect((await withKey('2001:db8::1')).status).toBe(429)
  })
})

describe('HONO-203 connection info is looked up once per request', () => {

  it('ipRestriction plus a global and a route rateLimiter call getConnInfo once per request', async () => {
    const getConnInfo = connInfoSpy()
    const app = new Hono<Env>()
    app.use(ipRestriction(getConnInfo, { denyList: ['192.0.2.66'] }))
    app.use(rateLimiter({ limit: 100, windowMs: 60_000, getConnInfo }))
    app.use('/login', rateLimiter({ limit: 2, windowMs: 60_000, getConnInfo, allowList: ['10.0.0.0/8'] }))
    app.get('*', (c) => c.text('ok'))

    expect((await fromIP(app, '198.51.100.4', '/login')).status).toBe(200)
    expect(getConnInfo).toHaveBeenCalledTimes(1)
    expect((await fromIP(app, '198.51.100.4', '/login')).status).toBe(200)
    expect(getConnInfo).toHaveBeenCalledTimes(2)
    const third = await fromIP(app, '198.51.100.4', '/login')
    expect(third.status).toBe(429)
    expect(getConnInfo).toHaveBeenCalledTimes(3)
    expect((await fromIP(app, '198.51.100.4', '/other')).status).toBe(200)
    expect(getConnInfo).toHaveBeenCalledTimes(4)
    expect((await fromIP(app, '192.0.2.66', '/login')).status).toBe(403)
    expect(getConnInfo).toHaveBeenCalledTimes(5)
  })

  it('a rateLimiter with an allowList and the default key calls getConnInfo once', async () => {
    const getConnInfo = connInfoSpy()
    const app = new Hono<Env>()
    app.use(rateLimiter({ limit: 5, windowMs: 60_000, getConnInfo, allowList: ['10.0.0.0/8'] }))
    app.get('/', (c) => c.text('ok'))
    await fromIP(app, '198.51.100.4')
    await fromIP(app, '10.0.0.4')
    expect(getConnInfo).toHaveBeenCalledTimes(2)
  })

  it('different getConnInfo functions are each called once per request', async () => {
    const first = connInfoSpy()
    const second = connInfoSpy()
    const app = new Hono<Env>()
    app.use(ipRestriction(first, { allowList: ['*'] }))
    app.use(rateLimiter({ limit: 5, windowMs: 60_000, getConnInfo: first }))
    app.use(rateLimiter({ limit: 5, windowMs: 60_000, getConnInfo: second }))
    app.use(rateLimiter({ limit: 5, windowMs: 60_000, getConnInfo: second }))
    app.get('/', (c) => c.text('ok'))
    expect((await fromIP(app, '198.51.100.4')).status).toBe(200)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('ipRestriction decisions are unchanged', async () => {
    const getConnInfo = connInfoSpy()
    const app = new Hono<Env>()
    app.use(ipRestriction(getConnInfo, { allowList: ['192.168.1.0/24', '::1'], denyList: ['192.168.1.10'] }))
    app.get('/', (c) => c.text('ok'))
    expect((await fromIP(app, '192.168.1.5')).status).toBe(200)
    expect((await fromIP(app, '::ffff:192.168.1.5')).status).toBe(200)
    expect((await fromIP(app, '192.168.1.10')).status).toBe(403)
    expect((await fromIP(app, '::1')).status).toBe(200)
    expect((await fromIP(app, '10.0.0.1')).status).toBe(403)
    expect(getConnInfo).toHaveBeenCalledTimes(5)
  })
})
