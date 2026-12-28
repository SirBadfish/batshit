import { existsSync, readdirSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from '$env/dynamic/private'
import { armBackgroundSchedulers, assertInternalServiceTokenConfigured, rateLimitHandler } from './hooks.server'

// SA-139: importing the hooks arms the Claude plan run lifecycle (boot sweep of /tmp, shutdown task).
vi.mock('$lib/server/services/claudePlanRunRegistry', () => ({ armClaudePlanRunLifecycle: vi.fn() }))
vi.mock('$app/env', () => ({
  building: false,
  dev: false
}))

const startMemoryDreamingScheduler = vi.hoisted(() => vi.fn())
const startScheduleTicker = vi.hoisted(() => vi.fn())

vi.mock('$lib/server/services/memory/memoryDreamingScheduler', () => ({
  startMemoryDreamingScheduler
}))
vi.mock('$lib/server/services/schedules/scheduleTicker', () => ({
  startScheduleTicker
}))

const restoreEnv = (snapshot: Record<string, string | undefined>) => {
  for (const key of Object.keys(env)) {
    delete env[key]
  }
  Object.assign(env, snapshot)
}

describe('production startup service-token guard', () => {
  const originalEnv = { ...env }

  afterEach(() => {
    restoreEnv(originalEnv)
  })

  it('rejects a missing internal service token in production', () => {
    env.NODE_ENV = 'production'
    delete env.BATSHIT_TOKEN
    delete env.MCP_GATEWAY_AUTH_TOKEN

    expect(() => assertInternalServiceTokenConfigured()).toThrow(
      'BATSHIT_TOKEN must be set to a stable, non-placeholder secret of at least 32 characters'
    )
  })

  it('rejects short or placeholder internal service tokens in production', () => {
    env.NODE_ENV = 'production'
    env.BATSHIT_TOKEN = 'short'
    delete env.MCP_GATEWAY_AUTH_TOKEN

    expect(() => assertInternalServiceTokenConfigured()).toThrow(
      'BATSHIT_TOKEN must be set to a stable, non-placeholder secret of at least 32 characters'
    )

    env.BATSHIT_TOKEN = 'replace-with-a-real-service-token-value'

    expect(() => assertInternalServiceTokenConfigured()).toThrow(
      'BATSHIT_TOKEN must be set to a stable, non-placeholder secret of at least 32 characters'
    )
  })

  it('accepts a stable internal service token in production', () => {
    env.NODE_ENV = 'production'
    env.BATSHIT_TOKEN = 'valid-production-service-token-123456'
    delete env.MCP_GATEWAY_AUTH_TOKEN

    expect(() => assertInternalServiceTokenConfigured()).not.toThrow()
  })

  it('accepts the gateway token fallback when the dedicated token is absent', () => {
    env.NODE_ENV = 'production'
    delete env.BATSHIT_TOKEN
    env.MCP_GATEWAY_AUTH_TOKEN = 'valid-production-gateway-token-123456'

    expect(() => assertInternalServiceTokenConfigured()).not.toThrow()
  })
})

// BL-793: a proof lane started on the shared native DB0 arms its own schedule ticker and memory
// dreaming scheduler on the first request, same as any other lane touching that same data, so a
// due schedule or dreaming pass can fire for real more than once (real agent turns, real model
// calls, real spend) with no word to whoever started the proof lane.
describe('BL-793: BATSHIT_DISABLE_SCHEDULERS turns both background schedulers off', () => {
  const originalEnv = { ...env }

  afterEach(() => {
    restoreEnv(originalEnv)
    startMemoryDreamingScheduler.mockClear()
    startScheduleTicker.mockClear()
  })

  it('starts both schedulers by default, with no "disabled" log line', () => {
    delete env.BATSHIT_DISABLE_SCHEDULERS
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    armBackgroundSchedulers()

    expect(startMemoryDreamingScheduler).toHaveBeenCalledTimes(1)
    expect(startScheduleTicker).toHaveBeenCalledTimes(1)
    expect(
      info.mock.calls.some((call) => String(call[0]).includes('BATSHIT_DISABLE_SCHEDULERS'))
    ).toBe(false)
  })

  it('skips both schedulers and logs one clear line when the switch is set', () => {
    env.BATSHIT_DISABLE_SCHEDULERS = '1'
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    armBackgroundSchedulers()

    expect(startMemoryDreamingScheduler).not.toHaveBeenCalled()
    expect(startScheduleTicker).not.toHaveBeenCalled()
    expect(
      info.mock.calls.some(
        (call) =>
          String(call[0]).includes('BATSHIT_DISABLE_SCHEDULERS=1') &&
          String(call[0]).includes('schedule ticker') &&
          String(call[0]).includes('memory dreaming scheduler') &&
          String(call[0]).includes('OFF')
      )
    ).toBe(true)
  })

  it('treats any value other than the literal "1" as still on', () => {
    env.BATSHIT_DISABLE_SCHEDULERS = 'true'

    armBackgroundSchedulers()

    expect(startMemoryDreamingScheduler).toHaveBeenCalledTimes(1)
    expect(startScheduleTicker).toHaveBeenCalledTimes(1)
  })
})

// BL-19: in Docker the host operator started the voice engines, and it stops them when the app
// container stops. That stop used to be registered by the first signed-in page load, so a
// container Docker restarted after a crash or a restart of the computer, which nobody opened,
// stopped nothing. Loading this module is the server starting.
describe('Docker stops its host voice engines from the moment the server starts (BL-19)', () => {
  it('a SIGTERM with no request, page load, or sign-in before it still sends every engine’s choice', async () => {
    const requests: Array<{ url: string | undefined; body: any }> = []
    const operator = http.createServer((req, res) => {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        requests.push({ url: req.url, body: raw ? JSON.parse(raw) : null })
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, stopped: [], keptRunning: [], notStopped: [] }))
      })
    })
    await new Promise<void>((resolve) => operator.listen(0, '127.0.0.1', resolve))
    const originalContainerized = process.env.BATSHIT_CONTAINERIZED
    process.env.BATSHIT_CONTAINERIZED = '1'
    try {
      // A fresh server: its own env, Redis, and shutdown tasks, loaded in Docker.
      vi.resetModules()
      const fresh = await import('$env/dynamic/private')
      const freshEnv = fresh.env as Record<string, string | undefined>
      freshEnv.BATSHIT_RUNTIME_ADDON_OPERATOR_URL = `http://127.0.0.1:${(operator.address() as AddressInfo).port}`
      freshEnv.BATSHIT_RUNTIME_ADDON_OPERATOR_TOKEN = 'operator-test-token'
      const { redis } = await import('$lib/server/redis')
      await redis.sAdd('users:all', 'josh')
      await redis.json.set('voice_engine_registry:josh', '$', {
        version: 1,
        records: [
          {
            id: 'kokoro',
            name: 'Kokoro',
            enabled: true,
            baseUrl: 'http://127.0.0.1:8010',
            localRuntime: {
              installRoot: '/Users/example/.batshit/installs/kokoro',
              launch: { command: '/Users/example/.batshit/installs/kokoro/serve' },
              startup: { stopOnShutdown: false }
            }
          }
        ]
      })
      const shutdown = await import('$lib/server/services/runtimeShutdown')

      await import('./hooks.server')
      await shutdown.closeRegisteredRuntimeResources('SIGTERM')

      expect(requests).toEqual([
        {
          url: '/v1/voice-engines/stop',
          body: { engines: [{ engineId: 'kokoro', endpoint: 'http://127.0.0.1:8010', stopOnShutdown: false }] }
        }
      ])
    } finally {
      if (originalContainerized === undefined) delete process.env.BATSHIT_CONTAINERIZED
      else process.env.BATSHIT_CONTAINERIZED = originalContainerized
      operator.closeAllConnections()
      await new Promise<void>((resolve) => operator.close(() => resolve()))
    }
  })
})

// Kit picks the route from the DECODED address and hands the hook the address as it was written.
// The counters must follow the route that runs, however its address is spelled.
describe('BL-9323: the Login and API counters count the route that runs', () => {
  const originalEnv = { ...env }

  function call(address: string, client: string, options: {
    routeId: string | null
    method?: string
    user?: { id: string }
    headers?: Record<string, string>
  }) {
    const url = new URL(`http://127.0.0.1:5621${address}`)
    const event = {
      url,
      route: { id: options.routeId },
      request: new Request(url, { method: options.method ?? 'POST', headers: options.headers }),
      locals: { user: options.user ?? null },
      getClientAddress: () => client
    } as any
    return rateLimitHandler({ event, resolve: async () => new Response('ran') })
  }

  async function statuses(count: number, send: () => Response | Promise<Response>) {
    const seen: number[] = []
    for (let i = 0; i < count; i += 1) seen.push((await send()).status)
    return seen
  }

  beforeEach(() => {
    // The ceilings below are the production ones (dev is false in this file): 100 and 1,000 an hour.
    restoreEnv({ ...originalEnv, BATSHIT_DISABLE_API_RATE_LIMITS: undefined })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    restoreEnv(originalEnv)
    vi.restoreAllMocks()
  })

  it.each([
    ['/login?/login', '/login', '192.0.2.1'],
    ['/%6cogin?/login', '/login', '192.0.2.2'],
    ['/%6Cogin?/login', '/login', '192.0.2.3'],
    ['/setup?/setup', '/setup', '192.0.2.4'],
    ['/%73etup?/setup', '/setup', '192.0.2.5']
  ])('admits 100 posts to %s and refuses the 101st', async (address, routeId, client) => {
    const seen = await statuses(101, () => call(address, client, { routeId }))
    expect(seen.slice(0, 100).every((status) => status === 200)).toBe(true)
    expect(seen[100]).toBe(429)
  })

  it('keeps one count for every spelling of the Login address', async () => {
    const plain = await statuses(60, () => call('/login?/login', '192.0.2.10', { routeId: '/login' }))
    const encoded = await statuses(41, () => call('/%6cogin?/login', '192.0.2.10', { routeId: '/login' }))
    expect([...plain, ...encoded].filter((status) => status === 200)).toHaveLength(100)
    expect(encoded[40]).toBe(429)
  })

  it('admits 1,000 signed-out API calls in either spelling and refuses the next one', async () => {
    const send = (address: string) => () => call(address, '192.0.2.20', { routeId: '/api/wake/[hookId]' })
    expect((await statuses(500, send('/api/wake/x1'))).every((status) => status === 200)).toBe(true)
    expect((await statuses(500, send('/%61pi/wake/x1'))).every((status) => status === 200)).toBe(true)
    expect((await send('/%61pi/wake/x1')()).status).toBe(429)
    expect((await send('/api/wake/x1')()).status).toBe(429)
  })

  it('still counts an API address that no route answers', async () => {
    const seen = await statuses(1001, () => call('/api/not-a-route', '192.0.2.21', { routeId: null }))
    expect(seen[999]).toBe(200)
    expect(seen[1000]).toBe(429)
  })

  it('still counts nothing for the live stream, a signed-in call, a trusted own call, the Login page itself and the chat page', async () => {
    env.BATSHIT_TOKEN = 'limiter-test-service-token'
    const free: Array<[string, Parameters<typeof call>[2]]> = [
      ['/api/sse', { routeId: '/api/sse', method: 'GET' }],
      ['/api/sessions', { routeId: '/api/sessions', user: { id: 'user-1' } }],
      ['/api/sessions', {
        routeId: '/api/sessions',
        headers: { 'x-internal-api-request': '1', 'x-batshit-service-token': 'limiter-test-service-token' }
      }],
      ['/login', { routeId: '/login', method: 'GET' }],
      ['/', { routeId: '/', method: 'GET' }]
    ]
    for (const [index, [address, options]] of free.entries()) {
      const seen = await statuses(1001, () => call(address, `192.0.2.${30 + index}`, options))
      expect(seen.every((status) => status === 200), address).toBe(true)
    }
  })

  // The counters compare route ids with the plain addresses /login, /setup and /api/... So these must stay plain first
  // folders: (auth)/login, [[lang]]/login, [page] or [x+6c]ogin would answer /login under another id, and nobody would count it.
  it('has no route folder that could answer Login, setup or the API under another id', () => {
    const routes = join(process.cwd(), 'src/routes')
    const folders = (path: string, recursive: boolean) =>
      readdirSync(path, { recursive, withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    const all = folders(routes, true)
    expect(all.length).toBeGreaterThan(100)
    expect(all.filter((name) => name.startsWith('(') || name.includes('[x+') || name.includes('[u+'))).toEqual([])
    const first = folders(routes, false)
    expect(first).toEqual(expect.arrayContaining(['login', 'setup', 'api']))
    expect([...first, ...folders(join(routes, 'api'), false)].filter((name) => name.includes('['))).toEqual([])
    // A page moved below, such as setup/[[step]], would answer /setup under that longer id.
    expect(existsSync(join(routes, 'login/+page.server.ts'))).toBe(true)
    expect(existsSync(join(routes, 'setup/+page.server.ts'))).toBe(true)
  })
})
