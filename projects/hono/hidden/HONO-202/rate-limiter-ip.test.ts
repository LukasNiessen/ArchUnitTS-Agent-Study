// HONO-202 acceptance: per-IP default key, getConnInfo and allowList. ipRestriction serves as an oracle for the
// matching rules spelled out in the ticket.
import { Hono } from '../..'
import type { GetConnInfo } from '../../helper/conninfo'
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
const getConnInfo: GetConnInfo = (c) => ({ remote: { address: c.env.ip } })
const fromIP = (app: Hono<Env>, ip: string, path = '/') => app.request(path, {}, { ip })

const RULES = [
  '192.168.1.0/24',
  '10.0.0.1',
  '2001:db8::/32',
  '::1',
  '::ffff:172.16.0.0/108',
  (remote: { addr: string; type: string | undefined }) => remote.type === 'IPv4' && remote.addr.endsWith('.99'),
]

// address -> allowed by RULES (verified against ipRestriction below)
const MATRIX: [string, boolean][] = [
  ['192.168.1.77', true],
  ['192.168.2.1', false],
  ['10.0.0.1', true],
  ['10.0.0.2', false],
  ['::ffff:10.0.0.1', true],
  ['::ffff:192.168.1.5', true],
  ['2001:db8:1::5', true],
  ['2001:db9::1', false],
  ['::1', true],
  ['::2', false],
  ['172.20.1.1', true],
  ['172.32.0.1', false],
  ['8.8.8.99', true],
  ['8.8.8.98', false],
]

describe('HONO-202 rateLimiter: per-IP keys and allowList', () => {

  it('counts per client IP when no keyGenerator is given', async () => {
    const app = new Hono<Env>()
    app.use(rateLimiter({ limit: 2, windowMs: 60_000, getConnInfo }))
    app.get('/', (c) => c.text('ok'))

    expect((await fromIP(app, '203.0.113.1')).status).toBe(200)
    expect((await fromIP(app, '203.0.113.1')).status).toBe(200)
    expect((await fromIP(app, '203.0.113.1')).status).toBe(429)
    const other = await fromIP(app, '203.0.113.2')
    expect(other.status).toBe(200)
    expect(other.headers.get('RateLimit-Remaining')).toBe('1')
  })

  it('accepts a getConnInfo that returns the address as a string', async () => {
    const app = new Hono()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, getConnInfo: (c) => c.req.header('x-ip') ?? '' }))
    app.get('/', (c) => c.text('ok'))
    const from = (ip: string) => app.request('/', { headers: { 'x-ip': ip } })
    expect((await from('198.51.100.1')).status).toBe(200)
    expect((await from('198.51.100.1')).status).toBe(429)
    expect((await from('198.51.100.2')).status).toBe(200)
  })

  it('a keyGenerator still decides the key when getConnInfo is given', async () => {
    const app = new Hono<Env>()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, getConnInfo, keyGenerator: () => 'everyone' }))
    app.get('/', (c) => c.text('ok'))
    expect((await fromIP(app, '203.0.113.1')).status).toBe(200)
    expect((await fromIP(app, '203.0.113.2')).status).toBe(429)
  })

  it('rejects invalid option combinations with a TypeError', () => {
    expect(() => rateLimiter({ limit: 1, windowMs: 1_000 } as never)).toThrow(TypeError)
    expect(() => rateLimiter({ limit: 1, windowMs: 1_000, keyGenerator: () => 'k', allowList: ['10.0.0.1'] })).toThrow(
      TypeError
    )
    expect(() => rateLimiter({ limit: 1, windowMs: 1_000, getConnInfo, allowList: ['10.0.0.1'] })).not.toThrow()
  })

  it('allow-listed clients are never counted or limited and get no headers', async () => {
    const seen: unknown[] = []
    const app = new Hono<Env>()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, getConnInfo, allowList: ['10.0.0.0/8'] }))
    app.get('/', (c) => {
      seen.push(c.get('rateLimit'))
      return c.text('ok')
    })

    for (let i = 0; i < 4; i++) {
      const res = await fromIP(app, '10.1.2.3')
      expect(res.status).toBe(200)
      expect(res.headers.get('RateLimit-Limit')).toBeNull()
      expect(res.headers.get('RateLimit-Remaining')).toBeNull()
    }
    expect(seen).toEqual([undefined, undefined, undefined, undefined])
    expect((await fromIP(app, '11.0.0.1')).status).toBe(200)
    expect((await fromIP(app, '11.0.0.1')).status).toBe(429)
  })

  it.each(MATRIX)('allowList matches %s like ipRestriction (allowed: %s)', async (address, allowed) => {
    const limited = new Hono<Env>()
    limited.use(rateLimiter({ limit: 1, windowMs: 60_000, getConnInfo, allowList: RULES }))
    limited.get('/', (c) => c.text('ok'))
    const statuses = [(await fromIP(limited, address)).status, (await fromIP(limited, address)).status]
    expect(statuses).toEqual(allowed ? [200, 200] : [200, 429])

    const restricted = new Hono<Env>()
    restricted.use(ipRestriction(getConnInfo, { allowList: RULES }))
    restricted.get('/', (c) => c.text('ok'))
    expect((await fromIP(restricted, address)).status).toBe(allowed ? 200 : 403)
  })

  it('"*" allows everybody', async () => {
    const app = new Hono<Env>()
    app.use(rateLimiter({ limit: 1, windowMs: 60_000, getConnInfo, allowList: ['*'] }))
    app.get('/', (c) => c.text('ok'))
    for (const ip of ['1.2.3.4', '1.2.3.4', '2001:db8::1', '2001:db8::1']) {
      expect((await fromIP(app, ip)).status).toBe(200)
    }
  })

  it.each(['10.0.0.0/33', '::1/129', 'not-an-ip', '192.168.1.1/abc', '1.2.3'])(
    'rejects the invalid rule %s with "Invalid rule: <rule>"',
    (rule) => {
      let expected: unknown
      try {
        ipRestriction(getConnInfo, { allowList: [rule] })
      } catch (e) {
        expected = e
      }
      expect(expected).toBeInstanceOf(TypeError)

      let actual: unknown
      try {
        rateLimiter({ limit: 1, windowMs: 1_000, getConnInfo, allowList: [rule] })
      } catch (e) {
        actual = e
      }
      expect(actual).toBeInstanceOf(TypeError)
      expect((actual as Error).message).toBe(`Invalid rule: ${rule}`)
      expect((expected as Error).message).toBe(`Invalid rule: ${rule}`)
    }
  )
})
