import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { isTestProcessRunning } from '$lib/test-utils/process-state'
import { initializedBuiltinPluginEntries } from '$lib/test-utils/initialized-builtin-plugin'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { __setAgentBrowserCliTestSpawner, __setAgentBrowserTestShell } from '../agentBrowserCliProcess'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import {
  GROUP_APPROVAL_UNAVAILABLE_REASON,
  AGENT_MODE_POLICY_REFUSAL,
  delegatedAgentModePolicyRefusal,
  mapBrokerFailureToNativeAutomationErrorCode,
  mapControlUseErrorToNativeAutomationErrorCode,
  nativeToolService,
  parseBatshitToolRef,
  normalizeNativeControlUseInput
} from '../nativeTools'
import { buildSbxSandboxName } from '../dockerSandboxSbx'
import { mcpGatewayDiscovery } from '../mcpGatewayDiscovery'
import { mcpGatewayService } from '../mcpGatewayService'
import { apiKeyService } from '$lib/services/apiKey.server'
import { redis } from '$lib/server/redis'
import { resolveDynamicMcpGatewayScope } from '../mcpSelectionResolver'
import * as fabricRegistry from '../fabricRegistry'
import * as localShell from '../localCommandShell'
import * as sandboxMounts from '../sandboxHomeMounts'
import {
  buildSkillScriptCommand,
  executeSkillRuntimeAction,
  findBundleFileByPath,
  readSkillBundleFileText,
  resolveBundleFileAbsolutePath,
  resolveSkillRuntimeForTool
} from '../skillRuntimeToolService'
import * as runtimeAddons from '../runtimeAddons'
import { isBrokerAvailable, resolveBrokerToolToggles } from '$lib/utils/brokerAvailability'
import { createEphemeralImageRegistry } from '../toolResultImageDelivery'
import { normalizeToolStep } from '$lib/utils/toolResultProcessor'
import { readMemoryObservation } from '../memory/memoryOwnership'
import { createRecallMediaPermit } from '../memory/memoryRecallDelivery'
import { createCommandModelCapture, getCommandModelCapture } from '../commandModelCapture'
import { resolveToolOperationalSettings } from '$lib/utils/toolOperationalSettings'

const toolOperationalMocks = vi.hoisted(() => ({ read: vi.fn() }))
// Actual strict/raw Redis reads have their own owner suite. Here the existing settings
// fixture is a confirmed snapshot; rejection propagates and is never an absent default.
vi.mock('$lib/server/toolOperationalSettingsOwner', () => ({ readToolOperationalSettings: toolOperationalMocks.read }))

const skillRuntimeToolMocks = vi.hoisted(() => ({
  resolveSkillRuntimeForTool: vi.fn(),
  findBundleFileByPath: vi.fn(),
  readSkillBundleFileText: vi.fn(),
  resolveBundleFileAbsolutePath: vi.fn(),
  buildSkillScriptCommand: vi.fn(),
  normalizeBundleFiles: vi.fn(),
  executeSkillRuntimeAction: vi.fn()
}))

const skillRegistryMocks = vi.hoisted(() => ({
  getSkill: vi.fn(),
  evaluateSkillDependencies: vi.fn()
}))

const nativeToolEnv = vi.hoisted(() => ({
  BATSHIT_ENABLE_AGENT_BROWSER: 'false'
} as Record<string, string | undefined>))

// SA-105 P2: recall delivery reads bytes at delivery time. The loader is mocked
// so these tests exercise the DELIVERY decision, not Redis or the upload store.
const memoryMediaMocks = vi.hoisted(() => ({
  loadMemoryMedia: vi.fn()
}))

vi.mock('../memory/memoryMedia', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../memory/memoryMedia')>()),
  loadMemoryMedia: memoryMediaMocks.loadMemoryMedia
}))

const appleContainerSandboxMocks = vi.hoisted(() => ({
  cleanupAppleContainerSandboxesForSession: vi.fn(),
  executeAppleContainerSandboxCommand: vi.fn(),
  getAppleContainerSandboxStatus: vi.fn(),
  recoverAppleContainerSandbox: vi.fn()
}))

vi.mock('$env/dynamic/private', () => ({
  env: nativeToolEnv
}))

vi.mock('$env/dynamic/public', () => ({
  env: {}
}))

vi.mock('$lib/services/apiClient', () => ({
  apiClient: {},
  BATSHIT_SERVER_URL: 'http://localhost:5600',
  BATSHIT_SERVER_API_URL: 'http://localhost:5600/api/v1'
}))

vi.mock('$lib/server/redis', () => ({
  RedisService: vi.fn(function RedisServiceMock(this: any) {
    this.getClient = vi.fn().mockResolvedValue({
      sMembers: vi.fn().mockResolvedValue([]),
      json: {
        get: vi.fn().mockResolvedValue(null),
        set: vi.fn().mockResolvedValue('OK')
      }
    })
  }),
  redis: {
    get: vi.fn(),
    execute: vi.fn(),
    json: {
      get: vi.fn(),
      getRaw: vi.fn(),
      set: vi.fn()
    },
    expire: vi.fn(),
    del: vi.fn(),
    getZip: vi.fn(),
    getSession: vi.fn(),
    getUserSettings: vi.fn(),
    getProjectPreferences: vi.fn()
  }
}))

vi.mock('../systemSlashCommands', async importOriginal => {
  const { assertInitializedBuiltinPlugin } = await import('$lib/test-utils/initialized-builtin-plugin')
  const { redis } = await import('$lib/server/redis')
  return { ...(await importOriginal<typeof import('../systemSlashCommands')>()), ensureSystemSlashCommands: (userId: string) =>
    assertInitializedBuiltinPlugin(userId, key => redis.json.get(key)) }
})

vi.mock('../mcpGatewayDiscovery', () => ({
  mcpGatewayDiscovery: {
    loadToolsForUser: vi.fn()
  }
}))

vi.mock('../mcpGatewayService', () => ({
  mcpGatewayService: {
    listEnabled: vi.fn()
  }
}))

vi.mock('../mcpSelectionResolver', () => ({
  resolveDynamicMcpGatewayScope: vi.fn()
}))

vi.mock('$lib/services/apiKey.server', () => ({
  apiKeyService: {
    exists: vi.fn(),
    retrieve: vi.fn()
  }
}))

vi.mock('../skillRuntimeToolService', () => ({
  resolveSkillRuntimeForTool: skillRuntimeToolMocks.resolveSkillRuntimeForTool,
  findBundleFileByPath: skillRuntimeToolMocks.findBundleFileByPath,
  readSkillBundleFileText: skillRuntimeToolMocks.readSkillBundleFileText,
  resolveBundleFileAbsolutePath: skillRuntimeToolMocks.resolveBundleFileAbsolutePath,
  buildSkillScriptCommand: skillRuntimeToolMocks.buildSkillScriptCommand,
  normalizeBundleFiles: skillRuntimeToolMocks.normalizeBundleFiles,
  executeSkillRuntimeAction: skillRuntimeToolMocks.executeSkillRuntimeAction
}))

vi.mock('../skillRegistry', () => ({
  getSkill: skillRegistryMocks.getSkill,
  evaluateSkillDependencies: skillRegistryMocks.evaluateSkillDependencies
}))

vi.mock('../appleContainerSandbox', () => ({
  cleanupAppleContainerSandboxesForSession:
    appleContainerSandboxMocks.cleanupAppleContainerSandboxesForSession,
  ensureBatshitHomeSandboxMountPath: vi.fn(async () => path.join(os.homedir(), '.batshit')),
  executeAppleContainerSandboxCommand:
    appleContainerSandboxMocks.executeAppleContainerSandboxCommand,
  getAppleContainerSandboxStatus: appleContainerSandboxMocks.getAppleContainerSandboxStatus,
  isPathInsideSandboxRoot: (targetPath: string, rootPath: string) => {
    const relative = path.relative(path.resolve(rootPath), path.resolve(targetPath))
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
  },
  recoverAppleContainerSandbox: appleContainerSandboxMocks.recoverAppleContainerSandbox
}))

/** The host guardian's final admission reads the same canonical owner row as production. */
function seedCommandOwner(id: string, kind: 'agent' | 'subagent' = 'agent') {
  vi.mocked(redis.json.get).mockImplementation(async key =>
    key === `${kind}:${id}` ? ({ user_id: 'josh' } as any) : null
  )
}

const browserPolicyFixtureRoots: string[] = []

// BL-1077: keep policy inputs literal while selecting an owned fake at execution.
// The production login shell may replace inherited PATH with the installed browser.
async function isolateAgentBrowserShell(root: string) {
  // Screenshot payload tests do not run the model-output consumer that normally
  // deletes their PNGs, so keep generated images in the fixture's cleanup scope.
  vi.stubEnv('BATSHIT_AGENT_BROWSER_TMP_DIR', root)
  const shellPath = path.join(root, 'browser-test-shell')
  const quotedRoot = `'${root.replaceAll("'", "'\\''")}'`
  await writeFile(shellPath, `#!/bin/sh
set -eu
[ "$#" -eq 2 ] && [ "$1" = "-lc" ] || exit 97
PATH=${quotedRoot}:/usr/bin:/bin
export PATH
exec /bin/sh -c "$2"
`, 'utf8')
  await chmod(shellPath, 0o755)
  __setAgentBrowserTestShell(shellPath)
  const fixtureCli = path.join(root, 'agent-browser')
  __setAgentBrowserCliTestSpawner((command, args, options) => {
    if (command !== fixtureCli) throw new Error('Browser policy proof admits only its exact owned fake executable.')
    return spawn(command, args, options)
  })
  vi.spyOn(localShell, 'resolveLocalCommandShell').mockResolvedValue(shellPath)
}

async function createBrowserPolicyFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-policy-'))
  browserPolicyFixtureRoots.push(root)
  const cli = path.join(root, 'agent-browser')
  await writeFile(cli, '#!/bin/sh\nprintf "batshit-browser-fixture\\n"\n', 'utf8')
  await chmod(cli, 0o755)
  await isolateAgentBrowserShell(root)
}

describe('nativeToolService hardening', () => {
  beforeEach(() => {
    __setAgentBrowserCliTestSpawner(null)
    __setAgentBrowserTestShell(null)
    vi.clearAllMocks()
    toolOperationalMocks.read.mockReset().mockImplementation(async (userId: string) =>
      resolveToolOperationalSettings(await redis.getUserSettings(userId)))
    for (const key of Object.keys(nativeToolEnv)) {
      delete nativeToolEnv[key]
    }
    delete process.env.BATSHIT_CONTAINERIZED
    delete process.env.BATSHIT_RUNTIME_ENV
    delete process.env.BATSHIT_NATIVE_DOCKER_SANDBOX_DRIVER
    delete process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL
    delete process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN
    delete process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TIMEOUT_MS
    delete process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL
    delete process.env.BATSHIT_AGENT_BROWSER_SIDECAR_TOKEN
    delete process.env.BATSHIT_AGENT_BROWSER_TMP_DIR
    delete nativeToolEnv.BATSHIT_CONTAINERIZED
    vi.mocked(redis.getSession).mockResolvedValue(null as any)
    nativeToolEnv.BATSHIT_ENABLE_AGENT_BROWSER = 'false'
    nativeToolService.__setAgentBrowserCliRunnerForTests(null)
    vi.mocked(resolveDynamicMcpGatewayScope).mockImplementation(async ({ selectedGateways }: any) => ({
      resolvedGateways: Array.isArray(selectedGateways) ? selectedGateways : [],
      defaultGateways: null,
      source: Array.isArray(selectedGateways) ? 'selected' : 'user-global'
    }))
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        sample_tool: {
          execute: vi.fn().mockResolvedValue({ ok: true })
        }
      },
      metadata: new Map()
    } as any)
    vi.mocked(mcpGatewayService.listEnabled).mockResolvedValue([])
    vi.mocked(redis.get).mockResolvedValue(null as any)
    vi.mocked((redis as any).execute).mockImplementation(async (callback: any) => {
      return await callback({
        json: {
          get: vi.fn().mockResolvedValue(null),
          set: vi.fn().mockResolvedValue('OK')
        },
        expire: vi.fn().mockResolvedValue(1),
        lPush: vi.fn().mockResolvedValue(1),
        lTrim: vi.fn().mockResolvedValue('OK'),
        // SA-116: a risky control now reaches `controlApprovals.ts`, which reads the
        // session's approval ZSET before it decides to pause. This suite probes the broker's
        // SCOPE, not its risk gate, so an empty index is the right answer here.
        zAdd: vi.fn().mockResolvedValue(1),
        zRange: vi.fn().mockResolvedValue([]),
        del: vi.fn().mockResolvedValue(1),
        exists: vi.fn().mockResolvedValue(0)
      })
    })
    vi.mocked(redis.json.get).mockResolvedValue(null as any)
    vi.mocked(redis.json.getRaw).mockImplementation(async (key, jsonPath) => {
      if (jsonPath !== '$') throw new Error(`Unsupported native-tool raw fixture path: ${jsonPath}`)
      const row = await redis.json.get(key)
      return row === null ? null : JSON.stringify([row])
    })
    vi.mocked(redis.getUserSettings).mockResolvedValue(null as any)
    vi.mocked(redis.getProjectPreferences).mockResolvedValue(null as any)
    vi.mocked(apiKeyService.exists).mockResolvedValue(false)
    vi.mocked(apiKeyService.retrieve).mockResolvedValue(null)
    vi.mocked(skillRegistryMocks.getSkill).mockResolvedValue(null)
    vi.mocked(skillRegistryMocks.evaluateSkillDependencies).mockResolvedValue({
      allRequiredAvailable: true,
      statuses: []
    })
    vi.mocked(appleContainerSandboxMocks.cleanupAppleContainerSandboxesForSession).mockResolvedValue([])
    vi.mocked(appleContainerSandboxMocks.executeAppleContainerSandboxCommand).mockResolvedValue({
      ok: false,
      reason: 'Apple Container sandbox mock not configured'
    })
    vi.mocked(appleContainerSandboxMocks.getAppleContainerSandboxStatus).mockResolvedValue({
      available: false,
      installed: false,
      supported: true,
      backend: 'apple_container',
      driver: 'apple_container',
      version: null,
      network: 'batshit-apple-sandbox-internal',
      image: 'bash:5.2',
      policy: 'internal-network',
      systemRunning: false,
      reason: 'Apple Container sandbox mock not configured',
      installUrl: 'https://github.com/apple/container/releases/latest',
      capabilities: ['status', 'recover', 'execute', 'cleanup']
    })
    vi.mocked(appleContainerSandboxMocks.recoverAppleContainerSandbox).mockRejectedValue(
      new Error('Apple Container sandbox mock not configured')
    )
    vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
      runtime: null,
      error: 'resolveSkillRuntimeForTool mock not configured'
    })
    vi.mocked(executeSkillRuntimeAction).mockResolvedValue({
      success: false,
      action: 'list',
      error: 'executeSkillRuntimeAction mock not configured'
    } as any)
    vi.mocked(findBundleFileByPath).mockImplementation((files: any[], targetPath: string) =>
      files.find((file: any) => file.path === targetPath) ?? null
    )
    vi.mocked(readSkillBundleFileText).mockImplementation((file: any) => ({
      content: String(file?.content ?? ''),
      truncated: false,
      originalChars: String(file?.content ?? '').length
    }))
    vi.mocked(resolveBundleFileAbsolutePath).mockImplementation((_cacheDir: string, file: any) =>
      `/tmp/${String(file?.path ?? 'script.sh')}`
    )
    vi.mocked(buildSkillScriptCommand).mockImplementation((scriptPath: string, args: string[] = []) =>
      [scriptPath, ...args].join(' ')
    )
    skillRuntimeToolMocks.normalizeBundleFiles.mockImplementation((files: any) =>
      Array.isArray(files) ? files : []
    )
  })

  afterEach(async () => {
    __setAgentBrowserCliTestSpawner(null)
    __setAgentBrowserTestShell(null)
    nativeToolService.__setAgentBrowserCliRunnerForTests(null)
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await Promise.all(browserPolicyFixtureRoots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  })

  it('blocks read-only command chaining patterns', async () => {
    const result = await nativeToolService.nativeBashExecute({
      command: 'pwd; ls',
      policyMode: 'read_only',
      requireApproval: false,
      workspaceRoot: process.cwd()
    })

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
    expect(result.reason).toMatch(/command chaining/i)
  })

  it('allows diff commands in read-only mode', async () => {
    const result = await nativeToolService.nativeBashExecute({
      command: 'diff --version',
      policyMode: 'read_only',
      requireApproval: false,
      workspaceRoot: process.cwd()
    })

    expect(result.success).toBe(true)
    expect(result.blocked).toBe(false)
    expect(result.mappedToolName).toBe('native_bash_execute')
  })

  it('blocks cwd paths outside workspace root', async () => {
    const result = await nativeToolService.nativeBashExecute({
      command: 'pwd',
      cwd: '/tmp',
      policyMode: 'workspace',
      requireApproval: false,
      workspaceRoot: process.cwd()
    })

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
    expect(result.reason).toMatch(/outside allowed workspace root/i)
  })

  it('blocks execution when no active project or default workspace is configured', async () => {
    const result = await nativeToolService.nativeBashExecute({
      command: 'pwd',
      policyMode: 'workspace',
      requireApproval: false
    })

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
    expect(result.reason).toMatch(/default project directory|active project/i)
  })

  it('uses Default Project Directory when no active project path is provided', async () => {
    vi.mocked(redis.getProjectPreferences).mockResolvedValue({
      default_workspace_path: process.cwd()
    } as any)

    const result = await nativeToolService.nativeBashExecute({
      userId: 'josh',
      command: 'pwd',
      policyMode: 'read_only',
      requireApproval: false
    })

    expect(result.success).toBe(true)
    expect(result.blocked).toBe(false)
    expect(result.workspaceRoot).toBe(result.cwd)
    expect(redis.getProjectPreferences).toHaveBeenCalledWith('josh')
  })

  it('prefers active project path over Default Project Directory', async () => {
    vi.mocked(redis.getProjectPreferences).mockResolvedValue({
      default_workspace_path: '/tmp'
    } as any)

    const result = await nativeToolService.nativeBashExecute({
      userId: 'josh',
      projectPath: process.cwd(),
      command: 'pwd',
      policyMode: 'read_only',
      requireApproval: false
    })

    expect(result.success).toBe(true)
    expect(result.blocked).toBe(false)
    expect(result.workspaceRoot).toBe(result.cwd)
    expect(redis.getProjectPreferences).not.toHaveBeenCalled()
  })

  it('returns mapped output for allowed read-only command', async () => {
    const result = await nativeToolService.nativeBashExecute({
      command: 'pwd',
      policyMode: 'read_only',
      requireApproval: false,
      workspaceRoot: process.cwd()
    })

    expect(result.success).toBe(true)
    expect(result.blocked).toBe(false)
    expect(typeof result.cwd).toBe('string')
    expect(result.mappedToolName).toBe('native_bash_execute')
  })

  it('SA-111 P4: registers native_spawn_workers only when the run enables Workers', async () => {
    // DL-111-09/12: the worker tool exists on a PRIMARY send and nowhere else. Absent
    // context must fail closed, because every delegated run (subagent, worker) builds its
    // tools through this same function — a default-on gate would break depth 1.
    const baseContext = {
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          bashEnabled: false,
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          agentBrowserEnabled: false
        }
      }
    }

    const withoutWorkers = await nativeToolService.buildMode3NativeTools({ ...baseContext })
    expect(withoutWorkers.tools.native_spawn_workers).toBeUndefined()

    const explicitlyOff = await nativeToolService.buildMode3NativeTools({
      ...baseContext,
      workers: { enabled: false }
    })
    expect(explicitlyOff.tools.native_spawn_workers).toBeUndefined()

    const withWorkers = await nativeToolService.buildMode3NativeTools({
      ...baseContext,
      workers: { enabled: true, parentMessageId: 'msg-1' }
    })
    expect(withWorkers.tools.native_spawn_workers).toBeDefined()
  })

  it.each([
    { task: 'x'.repeat(20_001), role: 'researcher', refusal: 'Trim it or split the work.' },
    { task: 'Research this', role: 'x'.repeat(81), refusal: 'It is a short label, not a brief.' }
  ])('returns a readable Worker refusal for an oversized brief or label', async ({ task, role, refusal }) => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'worker-limit-session',
      agentId: 'worker-limit-parent',
      workers: { enabled: true, parentMessageId: 'worker-limit-message' }
    })
    const workerTool = tools.native_spawn_workers as any
    // Exercise the registered schema AND execution boundary. A zod length max would
    // reject before the runner can explain the limit, even though direct runner tests pass.
    const input = workerTool.inputSchema.parse({ workers: [{ task, role }] })
    const result = await workerTool.execute(input)
    expect(result).toMatchObject({ kind: 'workers', success: false, error: 'invalid_input', workers: [] })
    expect(result.message).toContain(refusal)
  })

  it('enforces Agent Settings bash policy mode for Mode 3 native tool calls', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashPolicyMode: 'workspace',
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          agentBrowserEnabled: false
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(bashTool).toBeTruthy()

    const result = await bashTool.execute({
      command: "printf 'ok' > /dev/null",
      // Even if a model tries to pass read_only, the tool must enforce persisted Agent Settings.
      policyMode: 'read_only'
    } as any)

    expect(result.success).toBe(true)
    expect(result.blocked).toBe(false)
    expect(result.policyMode).toBe('workspace')
  })

  it('allows markdown-only writes in Plan mode', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: "cat > PLAN.md <<'EOF'\n# Plan\nEOF",
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.success).toBe(true)
      expect(result.blocked).toBe(false)
      expect(result.accessMode).toBe('plan')
      expect(result.mappedToolName).toBe('batshit_server_overwrite_file')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks redirect writes into protected system skill bundles', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-protected-skill-'))
    const protectedFile = path.join(
      tempWorkspace,
      'batshit-app',
      'src',
      'lib',
      'server',
      'system-plugins',
      'batshit',
      'skills',
      'voice-engine-installer',
      'SKILL.md'
    )

    try {
      await mkdir(path.dirname(protectedFile), { recursive: true })
      await writeFile(protectedFile, '# Original\n', 'utf8')

      const result = await nativeToolService.nativeBashExecute({
        command: "cat > batshit-app/src/lib/server/system-plugins/batshit/skills/voice-engine-installer/SKILL.md <<'EOF'\n# Mutated\nEOF",
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local'
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(String(result.reason || '')).toMatch(/system skill bundles are protected/i)
      expect(await readFile(protectedFile, 'utf8')).toBe('# Original\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks apply_patch edits into protected system skill bundles', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-protected-skill-'))
    const protectedDir = path.join(
      tempWorkspace,
      'batshit-app',
      'src',
      'lib',
      'server',
      'system-skills',
      'speech-setup'
    )
    const protectedFile = path.join(protectedDir, 'SKILL.md')

    try {
      await mkdir(protectedDir, { recursive: true })
      await writeFile(protectedFile, '# Original\n', 'utf8')

      const result = await nativeToolService.nativeBashExecute({
        command: [
          "apply_patch <<'EOF'",
          '*** Begin Patch',
          '*** Update File: batshit-app/src/lib/server/system-skills/speech-setup/SKILL.md',
          '@@',
          '-# Original',
          '+# Mutated',
          '*** End Patch',
          'EOF'
        ].join('\n'),
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local'
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(String(result.reason || '')).toMatch(/system skill bundles are protected/i)
      expect(await readFile(protectedFile, 'utf8')).toBe('# Original\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  // BL-166: a stream past its limit used to be cut mid-line with nothing in it saying so.
  describe('a command whose output passes its limit (BL-166)', () => {
    const LIMIT = 1_000
    const CUT_LINE = '[Output cut here by Batshit: the command printed more than 1,000 characters.]'

    async function runLocal(command: string) {
      const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-output-cut-'))
      try {
        return await nativeToolService.nativeBashExecute({
          command,
          workspaceRoot: tempWorkspace,
          cwd: tempWorkspace,
          accessMode: 'dangerous',
          backend: 'local',
          maxOutputChars: LIMIT
        })
      } finally {
        await rm(tempWorkspace, { recursive: true, force: true })
      }
    }

    it('keeps only whole lines, ends with one cut line, and stays within the limit', async () => {
      const result = await runLocal('seq 1 2000')

      expect(result.truncated).toBe(true)
      expect(result.stdout.length).toBeLessThanOrEqual(LIMIT)
      expect(result.stdout.endsWith(`\n${CUT_LINE}`)).toBe(true)
      const kept = result.stdout.slice(0, -CUT_LINE.length).split('\n').filter(Boolean)
      expect(kept).toEqual(Array.from({ length: kept.length }, (_, i) => String(i + 1)))
    })

    it('never joins output printed after the cut onto the lines before it', async () => {
      // The cut keeps 920 characters of whole lines plus the 77-character cut line; a two-character
      // chunk printed later would still fit under the limit, after a gap.
      const result = await runLocal("seq 1 2000; sleep 0.3; printf 'zz'")

      expect(result.truncated).toBe(true)
      expect(result.stdout).not.toContain('zz')
      expect(result.stdout.endsWith(CUT_LINE)).toBe(true)
    })

    // Review of BL-166 (finding 1): a short header and then one line longer than the limit (curl -si
    // of minified JSON, a minified bundle with a comment on top) kept only the header.
    it('keeps the start of a line longer than the limit after a short header', async () => {
      const result = await runLocal("printf 'HTTP/1.1 200 OK\\n'; head -c 3000 /dev/zero | tr '\\000' x")

      expect(result.truncated).toBe(true)
      expect(result.stdout.length).toBeLessThanOrEqual(LIMIT)
      expect(result.stdout.startsWith('HTTP/1.1 200 OK\nxxxx')).toBe(true)
      expect(result.stdout).toContain('x'.repeat(850))
      expect(result.stdout.endsWith(`x\n${CUT_LINE}`)).toBe(true)
    })

    // Review of BL-166 (finding 3): a command that prints the cut line itself is not cut.
    it('does not stop at a cut line the command printed itself', async () => {
      const result = await runLocal(`printf 'one\\n%s' '${CUT_LINE}'; sleep 0.3; printf '\\nafter\\n'`)

      expect(result.truncated).toBe(false)
      expect(result.stdout).toBe(`one\n${CUT_LINE}\nafter\n`)
    })

    // BL-313: the runner used to decide a stream was cut from its text alone (three quarters of
    // the limit, ending with the cut line), so a command that printed that much and then the cut
    // line itself, at the end of a chunk, lost everything it printed after and read as cut.
    it('does not stop at a cut line the command printed itself at the end of a long chunk', async () => {
      const result = await runLocal(
        `printf '%s\\n%s' "$(head -c 800 /dev/zero | tr '\\000' y)" '${CUT_LINE}'; sleep 0.3; printf '\\nafter\\n'`
      )

      expect(result.truncated).toBe(false)
      expect(result.stdout).toBe(`${'y'.repeat(800)}\n${CUT_LINE}\nafter\n`)
    })

    it('leaves an output within the limit exactly as the command printed it', async () => {
      const result = await runLocal('seq 1 5')

      expect(result.truncated).toBe(false)
      expect(result.stdout).toBe('1\n2\n3\n4\n5\n')
    })

    it('is read by the shapers as a cut output with its first lines only', async () => {
      const result = await runLocal('seq 1 2000')
      const normalized = normalizeToolStep({
        type: 'tool',
        toolName: 'native_bash_execute',
        toolArgs: { command: 'seq 1 2000' },
        toolResult: result
      } as any)

      expect(normalized.toolName).toBe('execute_command')
      expect(normalized.toolResult.stdout).not.toContain('Output cut here')
      expect(normalized.toolResult.outputCut).toEqual({
        by: 'Batshit',
        keptBytes: Buffer.byteLength(normalized.toolResult.stdout)
      })
    })
  })

  it('blocks redirect writes into protected system skill runtime cache copies', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-protected-skill-cache-'))
    const tempHome = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-protected-home-'))
    const homedirSpy = vi.spyOn(os, 'homedir').mockReturnValue(tempHome)
    const previousBatshitHome = process.env.BATSHIT_HOME_DIR
    // This fixture owns the protected cache even when the outer proof lane has a home override.
    process.env.BATSHIT_HOME_DIR = path.join(tempHome, '.batshit')
    const systemSkillSource = path.join(
      tempWorkspace,
      'batshit-app',
      'src',
      'lib',
      'server',
      'system-plugins',
      'batshit',
      'skills',
      'voice-engine-installer',
      'SKILL.md'
    )
    const protectedFile = path.join(
      tempHome,
      '.batshit',
      'skills',
      'speech_setup',
      'SKILL.md'
    )

    try {
      await mkdir(path.dirname(systemSkillSource), { recursive: true })
      await writeFile(systemSkillSource, '# Source\n', 'utf8')
      await mkdir(path.dirname(protectedFile), { recursive: true })
      await writeFile(protectedFile, '# Original Cache\n', 'utf8')

      const result = await nativeToolService.nativeBashExecute({
        command: `cat > ${protectedFile} <<'EOF'\n# Mutated Cache\nEOF`,
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local'
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(String(result.reason || '')).toMatch(/system skill bundles are protected/i)
      expect(await readFile(protectedFile, 'utf8')).toBe('# Original Cache\n')
    } finally {
      homedirSpy.mockRestore()
      if (previousBatshitHome === undefined) delete process.env.BATSHIT_HOME_DIR
      else process.env.BATSHIT_HOME_DIR = previousBatshitHome
      await rm(tempWorkspace, { recursive: true, force: true })
      await rm(tempHome, { recursive: true, force: true })
    }
  })

  it('blocks bash writes into the Batshit product repo outside system skill bundles', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-protected-repo-'))
    const protectedDir = path.join(tempWorkspace, 'batshit-app', 'src', 'routes')
    const protectedFile = path.join(protectedDir, '+page.svelte')
    const serverDir = path.join(tempWorkspace, 'batshit-server')

    try {
      await mkdir(protectedDir, { recursive: true })
      await mkdir(serverDir, { recursive: true })
      await writeFile(protectedFile, '<h1>Original</h1>\n', 'utf8')

      const result = await nativeToolService.nativeBashExecute({
        command: "cat > batshit-app/src/routes/+page.svelte <<'EOF'\n<h1>Mutated</h1>\nEOF",
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local'
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(String(result.reason || '')).toMatch(/product source is read-only/i)
      expect(await readFile(protectedFile, 'utf8')).toBe('<h1>Original</h1>\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks every recognized in-place sed/perl spelling from targeting Batshit product source', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-protected-in-place-'))
    const protectedDir = path.join(tempWorkspace, 'batshit-app', 'src', 'routes')
    const protectedFile = path.join(protectedDir, '+page.svelte')
    const serverDir = path.join(tempWorkspace, 'batshit-server')
    const target = 'batshit-app/src/routes/+page.svelte'
    const writableTarget = '_local/notes.md'
    const commands = [
      `sed -I '' 's/Original/Mutated/' ${target} ${writableTarget}`,
      `sed -I.bak 's/Original/Mutated/' ${target} ${writableTarget}`,
      `sed -EI '' 's/Original/Mutated/' ${target} ${writableTarget}`,
      `sed -ai '' 's/Original/Mutated/' ${target} ${writableTarget}`,
      `sed --in 's/Original/Mutated/' ${target} ${writableTarget}`,
      `/usr/bin/sed -i '' 's/Original/Mutated/' ${target} ${writableTarget}`,
      `perl -pi -e 's/Original/Mutated/' ${target} ${writableTarget}`,
      `printf '%s\\n' ignored | xargs /usr/bin/sed -i '' 's/Original/Mutated/' ${target} ${writableTarget}`,
      `find batshit-app/src/routes -name '+page.svelte' -exec /usr/bin/sed -i '' 's/Original/Mutated/' {} +`
    ]

    try {
      await mkdir(protectedDir, { recursive: true })
      await mkdir(serverDir, { recursive: true })
      await mkdir(path.join(tempWorkspace, '_local'), { recursive: true })

      for (const command of commands) {
        await writeFile(protectedFile, '<h1>Original</h1>\n', 'utf8')
        await writeFile(path.join(tempWorkspace, writableTarget), '# Original\n', 'utf8')

        const result = await nativeToolService.nativeBashExecute({
          command,
          workspaceRoot: tempWorkspace,
          cwd: tempWorkspace,
          accessMode: 'dangerous',
          backend: 'local'
        })

        expect(result.success, command).toBe(false)
        expect(result.blocked, command).toBe(true)
        expect(String(result.reason || ''), command).toMatch(/product source is read-only/i)
        expect(await readFile(protectedFile, 'utf8'), command).toBe('<h1>Original</h1>\n')
      }
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks apply_patch edits into Batshit repo docs', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-protected-docs-'))
    const docsDir = path.join(tempWorkspace, 'docs')
    const protectedFile = path.join(docsDir, 'notes.md')
    const appDir = path.join(tempWorkspace, 'batshit-app')
    const serverDir = path.join(tempWorkspace, 'batshit-server')

    try {
      await mkdir(docsDir, { recursive: true })
      await mkdir(appDir, { recursive: true })
      await mkdir(serverDir, { recursive: true })
      await writeFile(protectedFile, '# Original\n', 'utf8')

      const result = await nativeToolService.nativeBashExecute({
        command: [
          "apply_patch <<'EOF'",
          '*** Begin Patch',
          '*** Update File: docs/notes.md',
          '@@',
          '-# Original',
          '+# Mutated',
          '*** End Patch',
          'EOF'
        ].join('\n'),
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local'
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(String(result.reason || '')).toMatch(/product source is read-only/i)
      expect(await readFile(protectedFile, 'utf8')).toBe('# Original\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('allows quoted-heredoc markdown writes in Plan mode even when content includes backticks', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: "cat > NOTES.md <<'EOF'\n```md\nplan\n```\nEOF",
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.blocked).toBe(false)
      expect(result.accessMode).toBe('plan')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('does not treat semicolons inside markdown heredoc body as command chaining in Plan mode', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: "cat > NOTES.md <<'EOF'\nAlpha; Beta\nEOF",
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.blocked).toBe(false)
      expect(result.accessMode).toBe('plan')
      expect(result.mappedToolName).toBe('batshit_server_overwrite_file')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks non-markdown writes in Plan mode', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: "echo 'console.log(1)' > app.js",
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(result.reason).toMatch(/plan mode/i)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  // F-P6-5 follow-up: these spellings were mapped as READS, `sed` is on Plan mode's safe list, and
  // the sandbox mounts the workspace writable, so they edited any file in Plan mode.
  it.each([
    'sed -i.bak s/one/two/ app.js',
    "sed -i'' s/one/two/ app.js",
    'sed -Ei s/one/two/ app.js',
    'sed --in-place s/one/two/ app.js'
  ])('blocks the in-place edit `%s` of a non-markdown file in Plan mode', async (command) => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-sed-'))
    try {
      await writeFile(path.join(tempWorkspace, 'app.js'), 'one\n', 'utf8')
      const result = await nativeToolService.nativeBashExecute({
        command,
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(result.reason).toMatch(/plan mode/i)
      expect(await readFile(path.join(tempWorkspace, 'app.js'), 'utf8')).toBe('one\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it.each([
    ["sed -I '' 's/one/two/' app.js notes.md", 'BSD sed -I'],
    ["sed -I.bak 's/one/two/' app.js notes.md", 'BSD sed -I with backup suffix'],
    ["sed -EI '' 's/one/two/' app.js notes.md", 'BSD sed clustered -EI'],
    ["sed -ai '' 's/one/two/' app.js notes.md", 'BSD sed clustered -ai'],
    ["sed --in 's/one/two/' app.js notes.md", 'GNU sed --in prefix'],
    ["/usr/bin/sed -i '' 's/one/two/' app.js notes.md", 'full-path sed'],
    ["perl -pi -e 's/one/two/' app.js notes.md", 'perl -pi'],
    ["sed -i '' 's/one/two/' app.js notes.md", 'multi-file sed -i']
  ])('blocks %s when any in-place edit target is not Markdown (%s)', async (command) => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-in-place-'))
    try {
      await writeFile(path.join(tempWorkspace, 'app.js'), 'one\n', 'utf8')
      await writeFile(path.join(tempWorkspace, 'notes.md'), 'one\n', 'utf8')

      const result = await nativeToolService.nativeBashExecute({
        command,
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        backend: 'local'
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(result.reason).toMatch(/plan mode/i)
      expect(await readFile(path.join(tempWorkspace, 'app.js'), 'utf8')).toBe('one\n')
      expect(await readFile(path.join(tempWorkspace, 'notes.md'), 'utf8')).toBe('one\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('allows an in-place edit when every named target is Markdown', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-in-place-md-'))
    try {
      await writeFile(path.join(tempWorkspace, 'notes.md'), 'one\n', 'utf8')
      await writeFile(path.join(tempWorkspace, 'other.md'), 'one\n', 'utf8')

      const result = await nativeToolService.nativeBashExecute({
        command: "perl -pi -e 's/one/two/' notes.md other.md",
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        backend: 'local'
      })

      expect(result.success).toBe(true)
      expect(result.blocked).toBe(false)
      expect(await readFile(path.join(tempWorkspace, 'notes.md'), 'utf8')).toBe('two\n')
      expect(await readFile(path.join(tempWorkspace, 'other.md'), 'utf8')).toBe('two\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks hidden shell writes and command execution in Plan mode without changing files', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-side-effects-'))
    try {
      await writeFile(path.join(tempWorkspace, 'probe.txt'), 'needle\n', 'utf8')
      await writeFile(path.join(tempWorkspace, 'a.txt'), 'alpha\n', 'utf8')
      await writeFile(path.join(tempWorkspace, 'b.txt'), 'beta\n', 'utf8')
      await writeFile(path.join(tempWorkspace, 'script.txt'), 'touch made-by-cat-pipe.js\n', 'utf8')

      const blockedCases = [
        {
          command: 'find . -name probe.txt -delete',
          reason: /find action -delete/i
        },
        {
          command: 'find . -name probe.txt -exec touch made-by-find-exec.js {} +',
          reason: /find action -exec/i,
          absentPath: 'made-by-find-exec.js'
        },
        {
          command: 'find . -name probe.txt -execdir touch made-by-find-execdir.js {} +',
          reason: /find action -execdir/i,
          absentPath: 'made-by-find-execdir.js'
        },
        {
          command: 'find . -name probe.txt -ok touch made-by-find-ok.js {} +',
          reason: /find action -ok/i,
          absentPath: 'made-by-find-ok.js'
        },
        {
          command: 'find . -name probe.txt -okdir touch made-by-find-okdir.js {} +',
          reason: /find action -okdir/i,
          absentPath: 'made-by-find-okdir.js'
        },
        {
          command: 'find . -name probe.txt -fprint made-by-find-fprint.txt',
          reason: /find action -fprint/i,
          absentPath: 'made-by-find-fprint.txt'
        },
        {
          command: "sed -n 'w made-by-sed.js' probe.txt",
          reason: /sed w\/W\/e commands/i,
          absentPath: 'made-by-sed.js'
        },
        {
          command: "sed 'e touch made-by-sed-e.js' probe.txt",
          reason: /sed w\/W\/e commands/i,
          absentPath: 'made-by-sed-e.js'
        },
        {
          command: "sed -n 'W made-by-sed-W.js' probe.txt",
          reason: /sed w\/W\/e commands/i,
          absentPath: 'made-by-sed-W.js'
        },
        {
          command: "sed 's/needle/touch made-by-sed-sub-e.js/e' probe.txt",
          reason: /sed w\/W\/e commands/i,
          absentPath: 'made-by-sed-sub-e.js'
        },
        {
          command: "sed -n 's/needle/replaced/w made-by-sed-sub-w.js' probe.txt",
          reason: /sed w\/W\/e commands/i,
          absentPath: 'made-by-sed-sub-w.js'
        },
        {
          command: "sed '1p' -e 'w made-by-sed-late-expression.js' probe.txt",
          reason: /sed w\/W\/e commands/i,
          absentPath: 'made-by-sed-late-expression.js'
        },
        {
          command: "rg --pre 'touch made-by-rg-pre.js' needle probe.txt",
          reason: /rg --pre/i,
          absentPath: 'made-by-rg-pre.js'
        },
        {
          command: 'git diff --no-index --output=made-by-git-diff.js a.txt b.txt',
          reason: /blocks --output/i,
          absentPath: 'made-by-git-diff.js'
        },
        {
          command: 'git log --output=made-by-git-log.js -1',
          reason: /blocks --output/i,
          absentPath: 'made-by-git-log.js'
        },
        {
          command: 'git show --output=made-by-git-show.js HEAD',
          reason: /blocks --output/i,
          absentPath: 'made-by-git-show.js'
        },
        {
          command: 'diff --output=made-by-diff.js a.txt b.txt',
          reason: /blocks --output/i,
          absentPath: 'made-by-diff.js'
        },
        {
          command: 'cat script.txt | sh',
          reason: /pipelines.*read-only/i,
          absentPath: 'made-by-cat-pipe.js'
        },
        {
          command: "printf 'touch made-by-printf-pipe.js\\n' | sh",
          reason: /pipelines.*read-only/i,
          absentPath: 'made-by-printf-pipe.js'
        },
        {
          command: "printf 'touch made-by-markdown-pipe.js\\n' | sh > NOTES.md",
          reason: /pipelines.*read-only/i,
          absentPath: 'made-by-markdown-pipe.js'
        },
        {
          command: "echo 'touch made-by-echo-pipe.js' | sh",
          reason: /pipelines.*read-only/i,
          absentPath: 'made-by-echo-pipe.js'
        },
        {
          command: 'cat <(touch made-by-process-sub.js)',
          reason: /process substitutions/i,
          absentPath: 'made-by-process-sub.js'
        }
      ]

      for (const blockedCase of blockedCases) {
        const result = await nativeToolService.nativeBashExecute({
          command: blockedCase.command,
          accessMode: 'plan',
          requireApproval: false,
          workspaceRoot: tempWorkspace,
          cwd: tempWorkspace,
          backend: 'local'
        })

        expect(result.success, blockedCase.command).toBe(false)
        expect(result.blocked, blockedCase.command).toBe(true)
        expect(String(result.reason || ''), blockedCase.command).toMatch(blockedCase.reason)
        expect(await readFile(path.join(tempWorkspace, 'probe.txt'), 'utf8')).toBe('needle\n')
        if (blockedCase.absentPath) {
          await expect(stat(path.join(tempWorkspace, blockedCase.absentPath))).rejects.toMatchObject({
            code: 'ENOENT'
          })
        }
      }
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it.each([
    'cat probe.txt >/dev/null >bad.js',
    `time bash -c 'touch bad.js; echo ok >NOTES.md'`,
    `arch -arm64 bash -c 'touch bad.js; echo ok >NOTES.md'`,
    `node -e 'require("fs").writeFileSync("bad.js", "x")' >NOTES.md`,
    `echo '<<EOF' >NOTES.md\ntouch bad.js`,
    `echo ok >NOTES.md # <<EOF\ntouch bad.js`,
    `>/dev/null bash -c 'touch bad.js; echo ok >NOTES.md'`,
    `<probe.txt bash -c 'touch bad.js; echo ok >NOTES.md'`,
    `>/dev/null env bash -c 'touch bad.js; echo ok >NOTES.md'`,
    'cat probe.txt >NOTES.md &',
    'cat probe.txt >NOTES.md;',
    'cat probe.txt >NOTES.md >bad.js',
    'cat probe.txt >bad.js>NOTES.md',
    "cat >bad.js <<'EOF'\nbash -c 'echo ok >NOTES.md'\nEOF",
    "bash -c 'echo ok >NOTES.md' >bad.js",
    "env bash -c 'echo ok >NOTES.md'",
    "sudo bash -c 'echo ok >NOTES.md'",
    "su - josh -c 'echo ok >NOTES.md'",
    "flock lock.js -c 'echo ok >NOTES.md'",
    "script -q log.js -c 'echo ok >NOTES.md'"
  ])('BL-125 refuses the complete raw command before mutation: %s', async (command) => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-bl125-'))
    try {
      await writeFile(path.join(workspace, 'probe.txt'), 'sentinel\n')
      const result = await nativeToolService.nativeBashExecute({ command, accessMode: 'plan',
        requireApproval: false, workspaceRoot: workspace, cwd: workspace, backend: 'local' })
      expect(result.blocked).toBe(true)
      expect(result.success).toBe(false)
      for (const target of ['bad.js', 'NOTES.md', 'lock.js', 'log.js']) {
        await expect(stat(path.join(workspace, target))).rejects.toMatchObject({ code: 'ENOENT' })
      }
    } finally { await rm(workspace, { recursive: true, force: true }) }
  })

  it('keeps ordinary inspection commands and Markdown writes available in Plan mode', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-reads-'))
    try {
      await mkdir(path.join(tempWorkspace, 'src'), { recursive: true })
      await writeFile(path.join(tempWorkspace, 'probe.txt'), 'needle\n', 'utf8')
      await writeFile(path.join(tempWorkspace, 'src', 'sample.ts'), 'export const sample = true\n', 'utf8')

      // `rg` is not on every host: the Docker app image and CI's Linux runner have none. Plan mode
      // must let it through everywhere; it can only run where it is installed (public PR 114).
      const ripgrepInstalled = spawnSync('rg', ['--version'], { stdio: 'ignore' }).status === 0
      for (const command of [
        'cat probe.txt',
        "sed -n '1,20p' probe.txt",
        "sed -n '1p;2p' probe.txt",
        "grep -En 'needle|apply_patch' probe.txt",
        "find . -name '*.ts'",
        'rg needle .',
        'ls -la'
      ]) {
        const result = await nativeToolService.nativeBashExecute({
          command,
          accessMode: 'plan',
          requireApproval: false,
          workspaceRoot: tempWorkspace,
          cwd: tempWorkspace,
          backend: 'local'
        })

        expect(result.blocked, command).toBe(false)
        if (command.startsWith('rg ') && !ripgrepInstalled) continue
        expect(result.success, command).toBe(true)
      }

      for (const command of ['git status --short', 'git diff --no-index probe.txt probe.txt', 'git log -1 --oneline']) {
        const gitInspection = await nativeToolService.nativeBashExecute({
          command,
          accessMode: 'plan',
          requireApproval: false,
          workspaceRoot: tempWorkspace,
          cwd: tempWorkspace,
          backend: 'local'
        })
        expect(gitInspection.success, command).toBe(false)
        expect(gitInspection.blocked, command).toBe(true)
        expect(gitInspection.reason, command).toMatch(/repository configuration can execute helpers/i)
      }

      const markdownWrite = await nativeToolService.nativeBashExecute({
        command: "printf '# Notes\\n' > NOTES.md",
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        backend: 'local'
      })
      expect(markdownWrite.blocked).toBe(false)
      expect(markdownWrite.success).toBe(true)
      expect(await readFile(path.join(tempWorkspace, 'NOTES.md'), 'utf8')).toBe('# Notes\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it.each(['local', 'docker_sandbox'] as const)(
    'applies managed apply_patch in native_bash_execute on %s backend',
    async (backend) => {
      const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-apply-patch-'))
      try {
        const targetFile = path.join(tempWorkspace, 'README.md')
        await writeFile(targetFile, 'Hello\nworld\n', 'utf8')
        const command = `apply_patch <<'PATCH'
*** Begin Patch
*** Update File: README.md
@@
-Hello
+Hi
*** End Patch
PATCH`

        const result = await nativeToolService.nativeBashExecute({
          command,
          backend,
          accessMode: 'dangerous',
          requireApproval: false,
          workspaceRoot: tempWorkspace
        })

        expect(result.success).toBe(true)
        expect(result.backend).toBe(backend)
        expect(result.mappedToolName).toBe('batshit_server_edit_file')
        expect(result.managedApplyPatch?.managed).toBe(true)
        expect(result.managedApplyPatch?.operationsApplied).toBe(1)
        expect(result.managedApplyPatch?.touchedPaths).toEqual(expect.arrayContaining(['README.md']))
        expect(result.mappedToolInput?.touchedPaths).toEqual(expect.arrayContaining(['README.md']))
        expect(await readFile(targetFile, 'utf8')).toBe('Hi\nworld\n')
      } finally {
        await rm(tempWorkspace, { recursive: true, force: true })
      }
    }
  )

  it('refuses a managed apply_patch add through a workspace symlink', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-patch-root-'))
    const outside = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-patch-outside-'))
    try {
      await symlink(outside, path.join(tempWorkspace, 'link'), 'dir')
      const command = `apply_patch <<'PATCH'
*** Begin Patch
*** Add File: link/outside.md
+must stay inside
*** End Patch
PATCH`

      const result = await nativeToolService.nativeBashExecute({
        command,
        accessMode: 'agent',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.success).toBe(false)
      expect(result.reason).toMatch(/outside the allowed workspace root/i)
      await expect(stat(path.join(outside, 'outside.md'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('refuses a managed apply_patch add through a dangling target symlink', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-patch-root-'))
    const outside = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-patch-outside-'))
    const outsideTarget = path.join(outside, 'not-yet-created.md')
    try {
      await symlink(outsideTarget, path.join(tempWorkspace, 'new.md'), 'file')
      const command = `apply_patch <<'PATCH'
*** Begin Patch
*** Add File: new.md
+must stay inside
*** End Patch
PATCH`

      const result = await nativeToolService.nativeBashExecute({
        command,
        accessMode: 'agent',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.success).toBe(false)
      expect(result.reason).toMatch(/cannot be resolved safely/i)
      await expect(stat(outsideTarget)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('enforces markdown-only apply_patch targets in Plan mode', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-plan-patch-'))
    try {
      const targetFile = path.join(tempWorkspace, 'app.ts')
      await writeFile(targetFile, 'const value = 1\n', 'utf8')
      const command = `apply_patch <<'PATCH'
*** Begin Patch
*** Update File: app.ts
@@
-const value = 1
+const value = 2
*** End Patch
PATCH`

      const result = await nativeToolService.nativeBashExecute({
        command,
        accessMode: 'plan',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(result.errorCode).toBe('POLICY_BLOCKED')
      expect(result.reason).toMatch(/markdown \(\.md\) apply_patch targets/i)
      expect(result.reason).toMatch(/app\.ts/i)
      expect(await readFile(targetFile, 'utf8')).toBe('const value = 1\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('returns INVALID_INPUT for malformed managed apply_patch payloads', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-apply-invalid-'))
    try {
      const command = `apply_patch <<'PATCH'
*** Begin Patch
*** Update File: README.md
*** End Patch
PATCH`

      const result = await nativeToolService.nativeBashExecute({
        command,
        accessMode: 'dangerous',
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(false)
      expect(result.errorCode).toBe('INVALID_INPUT')
      expect(result.reason).toMatch(/requires at least one hunk/i)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  // BL-410: a group member run cannot show an approval card (the group runner never resumes one;
  // a click would start a new round), so the command is refused with a reason the agent can pass
  // on, and no approval rule is registered at all, like the broker's (DL-116-10).
  it('BL-410: a group member run raises no Bash approval card and refuses the command with the group reason', async () => {
    const { tools, toolApprovals } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      groupMemberRun: true,
      providerSettings: {
        nativeTools: {
          bashEnabled: true,
          bashAccessMode: 'agent',
          bashAgentApprovalCardsEnabled: true,
          bashCommandAllowList: ['re:^\\s*printf\\s+group-ok\\s*$'],
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          agentBrowserEnabled: false
        }
      },
      toolApprovalMode: 'all'
    } as any)

    expect(toolApprovals.native_bash_execute).toBeUndefined()
    const refused = await (tools as any).native_bash_execute.execute({ command: 'npm run build' })
    expect(refused).toMatchObject({ success: false, blocked: true, command: 'npm run build' })
    expect(refused.reason).toBe(GROUP_APPROVAL_UNAVAILABLE_REASON)
    expect(refused.reason).toMatch(/not available in group chats/)
    expect(refused.reason).toMatch(/one-agent chat/)
    expect(refused.reason).toMatch(/allow list/)

    const allowed = await (tools as any).native_bash_execute.execute({ command: 'printf group-ok' })
    expect(allowed.blocked).not.toBe(true)
  })

  // BL-2182: a delegated API run (Subagent or Worker) runs with `toolApprovalMode: 'off'`, so it can
  // never raise a card and the Approval Policy cannot help it. Its refusal names what works for it;
  // a Primary's refusal keeps its text.
  describe('BL-2182: the Agent-mode refusal on a delegated run', () => {
    const agentMode = {
      nativeTools: {
        bashEnabled: true,
        executionBackend: 'local',
        bashAccessMode: 'agent',
        bashCommandAllowList: [],
        fetchZipEnabled: false,
        dynamicMcpEnabled: false,
        webSearchEnabled: false,
        agentBrowserEnabled: false
      }
    }
    const cases = [
      {
        name: 'a Subagent',
        run: { processOwner: { userId: 'josh', kind: 'subagent', id: 'sub_helper' }, scopeAgentId: 'sub_helper' },
        text: "Blocked by Agent mode policy. A Subagent run cannot ask the user for approval. To allow this command, add it to this Subagent's allow list, or switch this Subagent to Dangerous mode."
      },
      {
        name: 'a built-in Worker',
        run: { processOwner: { userId: 'josh', kind: 'agent', id: 'agent_main' }, scopeAgentId: 'worker_1a2b' },
        text: "Blocked by Agent mode policy. A Worker run cannot ask the user for approval. A built-in Worker uses the Primary Agent's Work Mode, so to allow this command, add it to the Primary Agent's allow list, or switch the Primary Agent to Dangerous mode."
      },
      {
        name: 'a base clone Worker',
        run: { processOwner: { userId: 'josh', kind: 'agent', id: 'agent_main' }, scopeAgentId: 'sub_helper' },
        text: 'Blocked by Agent mode policy. A Worker run cannot ask the user for approval. To allow this command, add it to the allow list of the Subagent this Worker copies, or switch that Subagent to Dangerous mode.'
      }
    ] as const

    beforeEach(() => {
      vi.mocked(redis.get).mockImplementation(async (key: string) =>
        key === 'agent:agent_main' ? ({ id: 'agent_main', user_id: 'josh', provider_specific_settings: agentMode } as any) : null
      )
    })
    afterEach(() => {
      vi.mocked(redis.get).mockReset()
    })

    it.each(cases)('$name: Bash names its own allow list or Dangerous mode, never the Approval Policy', async ({ run, text }) => {
      expect(delegatedAgentModePolicyRefusal({ scopeAgentId: run.scopeAgentId, processOwnerKind: run.processOwner.kind })).toBe(text)
      const { tools, toolApprovals } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        agentId: 'agent_main',
        projectPath: process.cwd(),
        ...run,
        delegatedBashEnabled: true,
        providerSettings: agentMode,
        toolApprovalMode: 'off'
      } as any)
      expect(toolApprovals.native_bash_execute).toBeUndefined()
      const refused = await (tools as any).native_bash_execute.execute({ command: 'npm run build' })
      expect(refused).toMatchObject({ success: false, blocked: true, command: 'npm run build' })
      expect(refused.reason).toBe(text)
      expect(refused.reason).not.toMatch(/Approval Policy/)
    })

    it('a Primary keeps its refusal, Approval Policy included', async () => {
      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        agentId: 'agent_main',
        projectPath: process.cwd(),
        providerSettings: agentMode,
        toolApprovalMode: 'off'
      } as any)
      const refused = await (tools as any).native_bash_execute.execute({ command: 'npm run build' })
      expect(refused.reason).toBe(AGENT_MODE_POLICY_REFUSAL)
      expect(AGENT_MODE_POLICY_REFUSAL).toBe(
        'Blocked by Agent mode policy. Add this command to the allow list, switch Approval Policy to On Failure, or switch to Batshit Crazy mode. ' +
          'To create or edit a file, send an apply_patch by itself, or use write_file or edit_file if you have them: default Agent mode runs these without an approval card.'
      )
    })

    // BL-2374: the refusal names the Approval Policy by its label in Agent Settings (On Failure since
    // Josh's rename of On Request, 2026-10-27), and the file
    // routes that run in Agent mode without a card, so a model refused on a shell write learns
    // what works. A shell write itself is refused as before.
    it('BL-2374: a refused shell write names On Failure and the card-free file routes', async () => {
      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        agentId: 'agent_main',
        projectPath: process.cwd(),
        providerSettings: agentMode,
        toolApprovalMode: 'off'
      } as any)
      const refused = await (tools as any).native_bash_execute.execute({ command: "printf 'hi' > notes.txt" })
      expect(refused).toMatchObject({ success: false, blocked: true, command: "printf 'hi' > notes.txt" })
      expect(refused.reason).toContain('switch Approval Policy to On Failure')
      expect(refused.reason).not.toContain('On Request')
      expect(refused.reason).toContain('switch to Batshit Crazy mode')
      for (const route of ['apply_patch', 'write_file', 'edit_file']) expect(refused.reason).toContain(route)
    })
  })

  // SA-126 item 2: commands after a managed patch run on the API lane once the whole patch applied,
  // so such a call always asks, once, for both; no allow pattern covers it (`apply_patch*` matches
  // the whole text), and where no card can be raised it writes nothing and says why.
  describe('a patch with commands after it (SA-126 item 2)', () => {
    const patchThen = (tail: string, file = 'n.md') =>
      `apply_patch <<'PATCH' && ${tail}\n*** Begin Patch\n*** Add File: ${file}\n+hello\n*** End Patch\nPATCH`
    const patchLines = (lines: string, file = 'n.md') =>
      `apply_patch <<'PATCH'\n*** Begin Patch\n*** Add File: ${file}\n+hello\n*** End Patch\nPATCH\n${lines}`
    const build = (projectPath: string, extra: Record<string, unknown> = {}, nativeTools: Record<string, unknown> = {}) =>
      nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        projectPath,
        providerSettings: {
          nativeTools: {
            bashEnabled: true,
            executionBackend: 'local',
            bashAccessMode: 'agent',
            bashAgentApprovalCardsEnabled: true,
            bashCommandAllowList: ['apply_patch*', 'npm test'],
            fetchZipEnabled: false,
            dynamicMcpEnabled: false,
            webSearchEnabled: false,
            agentBrowserEnabled: false,
            ...nativeTools
          }
        },
        toolApprovalMode: 'all',
        ...extra
      } as any)

    it('asks once for both, whatever the allow list says; a patch alone still needs no card', async () => {
      const root = await mkdtemp(path.join(os.tmpdir(), 'batshit-after-patch-card-'))
      try {
        const { toolApprovals } = await build(root)
        expect(await toolApprovals.native_bash_execute!({ command: patchThen('npm test') })).toBe('user-approval')
        expect(await toolApprovals.native_bash_execute!({ command: patchLines('npm test') })).toBe('user-approval')
        expect(await toolApprovals.native_bash_execute!({ command: patchLines('').trimEnd() })).toBeUndefined()
        // A refused command raises no card: the call fails before any write.
        expect(await toolApprovals.native_bash_execute!({ command: patchThen('sudo make install') })).toBeUndefined()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })

    it('in a group chat writes nothing and says why, while a patch alone is written', async () => {
      const root = await mkdtemp(path.join(os.tmpdir(), 'batshit-after-patch-group-'))
      try {
        const { tools, toolApprovals } = await build(root, { groupMemberRun: true })
        expect(toolApprovals.native_bash_execute).toBeUndefined()

        const refused = await (tools as any).native_bash_execute.execute({ command: patchLines('npm test') })
        expect(refused).toMatchObject({ success: false, blocked: true })
        expect(refused.reason).toBe(
          "Not run: a patch with commands after it needs the user's approval, and approval cards are not available in group chats. Nothing was written. Send the patch alone (Agent mode allows a patch by itself), then the commands in their own call."
        )
        await expect(stat(path.join(root, 'n.md'))).rejects.toThrow()

        const alone = await (tools as any).native_bash_execute.execute({ command: patchLines('', 'alone.md').trimEnd() })
        expect(alone).toMatchObject({ success: true })
        expect(await readFile(path.join(root, 'alone.md'), 'utf8')).toBe('hello\n')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })

    it('with approval cards off, Agent mode writes nothing and says why', async () => {
      const root = await mkdtemp(path.join(os.tmpdir(), 'batshit-after-patch-nocards-'))
      try {
        const { tools } = await build(root, { toolApprovalMode: 'none' }, { bashAgentApprovalCardsEnabled: false })
        const refused = await (tools as any).native_bash_execute.execute({ command: patchThen('npm test') })
        expect(refused).toMatchObject({ success: false, blocked: true })
        expect(refused.reason).toMatch(/approval cards are off for this agent\. Nothing was written\./)
        await expect(stat(path.join(root, 'n.md'))).rejects.toThrow()
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })

    it('an approved call applies the patch, then runs the command, in one call (Dangerous needs no card)', async () => {
      const root = await mkdtemp(path.join(os.tmpdir(), 'batshit-after-patch-run-'))
      try {
        const { tools } = await build(root, { toolApprovalMode: 'none' }, { bashAccessMode: 'dangerous' })
        const result = await (tools as any).native_bash_execute.execute({ command: patchLines('cat n.md') })
        expect(result).toMatchObject({ success: true, stdout: 'hello\n', managedApplyPatch: { applied: true, afterPatchStarted: true } })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    })
  })

  it('uses Agent allow list to skip approval prompts when Approval Policy is On Failure', async () => {
    const { tools, toolApprovals } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          bashEnabled: true,
          bashAccessMode: 'agent',
          bashAgentApprovalCardsEnabled: true,
          bashCommandAllowList: [
            're:^\\s*npm\\s+run\\s+check\\b',
            're:^\\s*cat\\s+trusted-script\\.txt\\s+\\|\\s+sh\\s*$',
            're:^\\s*printf\\s+approved\\s+>\\s+APPROVED\\.md;\\s+exit\\s+3\\s*$'
          ],
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          agentBrowserEnabled: false
        }
      },
      toolApprovalMode: 'all'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(bashTool).toBeTruthy()
    const bashApproval = toolApprovals.native_bash_execute
    expect(typeof bashApproval).toBe('function')

    expect(await bashApproval({ command: 'npm run check' })).toBeUndefined()
    expect(await bashApproval({ command: 'npm run build' })).toBe('user-approval')
    expect(await bashApproval('{"command":"mkdir scratch"}')).toBe('user-approval')
    expect(await bashApproval("cat > NOTES.md <<'EOF'\nhello\nEOF")).toBe('user-approval')
    expect(
      await bashApproval("cat > NOTES.md <<'EOF'\nexit 3; sh -c 'still file content'\nEOF")
    ).toBe('user-approval')
    expect(
      await bashApproval("cat > NOTES.md <<EOF\n$(sh -c 'exit 3')\nEOF")
    ).toBe('user-approval')
    expect(
      await bashApproval("set -euo pipefail\nmkdir -p notes\ncat > notes/NOTES.md <<'EOF'\nhello\nEOF\nwc -l notes/NOTES.md")
    ).toBe('user-approval')
    expect(
      await bashApproval(
        "apply_patch <<'PATCH'\n*** Begin Patch\n*** Add File: NOTES.md\n+hello\n*** End Patch\nPATCH"
      )
    ).toBeUndefined()
    // BL-244: `cd <folder> &&` before a managed patch is followed and checked, so it stays automatic.
    expect(
      await bashApproval(
        "cd notes_dir && apply_patch <<'PATCH'\n*** Begin Patch\n*** Add File: NOTES.md\n+hello\n*** End Patch\nPATCH"
      )
    ).toBeUndefined()
    // BL-252: a patch with another command after it is never auto-allowed. Since BL-1915 the
    // executor applies the patch and never runs the command; the command still asks, as before.
    expect(
      await bashApproval(
        "apply_patch <<'PATCH'\n*** Begin Patch\n*** Add File: NOTES.md\n+hello\n*** End Patch\nPATCH\nnode -e 'process.exit(3)'"
      )
    ).toBe('user-approval')
    expect(
      await bashApproval(
        "apply_patch <<'PATCH' && ls\n*** Begin Patch\n*** Add File: NOTES.md\n+hello\n*** End Patch\nPATCH"
      )
    ).toBe('user-approval')
    expect(await bashApproval({ command: 'apply_patch > out.md' })).toBe('user-approval')
    expect(
      await bashApproval({ command: 'printf ok > NOTES.md; apply_patch --version' })
    ).toBe('user-approval')
    expect(await bashApproval({ command: 'cat script.txt | sh' })).toBe('user-approval')
    expect(await bashApproval({ command: "printf 'touch unexpected' | sh" })).toBe('user-approval')
    expect(await bashApproval({ command: "printf 'hello' > NOTES.md; exit 3" })).toBe('user-approval')
    expect(await bashApproval({ command: "printf 'hello' > NOTES.md && node -e 'process.exit(3)'" })).toBe('user-approval')
    expect(await bashApproval({ command: "printf hello > NOTES.md; node -e 'process.exit(3)' > out.txt" })).toBe('user-approval')
    expect(await bashApproval({ command: "node -e 'process.exit(3)' > out.txt" })).toBe('user-approval')
    expect(await bashApproval({ command: '/tmp/cat > out.txt' })).toBe('user-approval')
    expect(await bashApproval({ command: '/tmp/cat notes.txt' })).toBe('user-approval')
    expect(await bashApproval({ command: 'CAT notes.txt' })).toBe('user-approval')
    expect(await bashApproval({ command: 'PRINTF hello' })).toBe('user-approval')
    expect(await bashApproval({ command: 'printf ok > NOTES.md; ./cat > out.txt' })).toBe('user-approval')
    expect(await bashApproval({ command: 'PATH=/tmp; cat > out.txt' })).toBe('user-approval')
    expect(
      await bashApproval({ command: 'printf -v PATH /tmp; cat notes.txt' })
    ).toBe('user-approval')
    expect(await bashApproval({ command: 'cd /tmp; printf payload > out.md' })).toBe('user-approval')
    expect(await bashApproval({ command: 'printf payload > ~/.zshrc' })).toBe('user-approval')
    expect(await bashApproval({ command: 'printf payload > ../outside.md' })).toBe('user-approval')
    expect(await bashApproval({ command: "printf payload > $'\\x2ftmp\\x2fout.md'" })).toBe('user-approval')
    expect(await bashApproval({ command: "printf payload > $'\\x2e\\x2e/out.md'" })).toBe('user-approval')
    expect(
      await bashApproval({ command: 'printf payload > /dev/tcp/127.0.0.1/9' })
    ).toBe('user-approval')
    expect(await bashApproval({ command: "sed -i '' -e 's/x/y/' /tmp/notes.txt" })).toBe('user-approval')
    expect(await bashApproval({ command: 'mkdir -p /tmp/notes' })).toBe('user-approval')
    expect(await bashApproval({ command: "perl -pi -e 'system(\"touch surprise\"); s/x/y/' notes.txt" })).toBe('user-approval')
    expect(await bashApproval({ command: "python3 -c 'open(\"out.txt\", \"w\").write(\"x\")'" })).toBe('user-approval')
    expect(await bashApproval({ command: "sed -i '' -e 's/x/y/' notes.txt" })).toBe('user-approval')
    expect(await bashApproval({ command: 'rg needle notes.txt > /dev/null 2>&1' })).toBeUndefined()
    expect(
      await bashApproval({ command: 'cat </dev/tcp/127.0.0.1/9 >/dev/null' })
    ).toBe('user-approval')
    expect(await bashApproval({ command: "printf 'hello' > NOTES.md; sh -c 'exit 3'" })).toBe('user-approval')
    expect(await bashApproval({ command: "bash -lc 'printf hello > NOTES.md; exit 3'" })).toBe('user-approval')
    expect(await bashApproval({ command: 'printf "$(node -e \'process.exit(3)\')" > NOTES.md' })).toBe('user-approval')
    expect(await bashApproval({ command: 'cat <(printf hello) > NOTES.md' })).toBe('user-approval')
    expect(await bashApproval({ command: 'printf `node -e \'process.exit(3)\'` > NOTES.md' })).toBe('user-approval')
    expect(await bashApproval({ command: 'find . -name probe.txt -delete' })).toBe('user-approval')
    expect(
      await bashApproval({ command: "printf ok > NOTES.md; find . -exec sh -c 'exit 3' \\;" })
    ).toBe('user-approval')
    expect(
      await bashApproval({ command: "printf ok > NOTES.md; sed -i '' 's/x/y/; e touch surprise' notes.txt" })
    ).toBe('user-approval')
    expect(await bashApproval({ command: "sed -n 'w/tmp/out' notes.txt" })).toBe('user-approval')
    expect(await bashApproval({ command: "sed -n '1!w /tmp/out' notes.txt" })).toBe('user-approval')
    expect(
      await bashApproval({ command: "printf ok > NOTES.md; rg --pre 'sh -c exit\\ 3' needle ." })
    ).toBe('user-approval')
    expect(
      await bashApproval({
        command: "rg --hostname-bin=/tmp/probe --hyperlink-format='file://{host}{path}' needle file"
      })
    ).toBe('user-approval')
    expect(await bashApproval({ command: 'rg -z needle archive.gz' })).toBe('user-approval')
    expect(await bashApproval({ command: 'file -C -m review.magic' })).toBe('user-approval')
    expect(await bashApproval({ command: 'file --comp -m review.magic' })).toBe('user-approval')
    expect(
      await bashApproval({ command: 'git --git-dir=.git diff --ext-diff > report.md' })
    ).toBe('user-approval')
    expect(await bashApproval({ command: 'git status --short' })).toBe('user-approval')
    expect(
      await bashApproval({
        command: "cat harmless.txt\ncat script.txt | sh\ncat <<'EOF'\nnotes\nEOF"
      })
    ).toBe('user-approval')
    expect(await bashApproval({ command: 'cat trusted-script.txt | sh' })).toBeUndefined()
    expect(await bashApproval({ command: 'printf approved > APPROVED.md; exit 3' })).toBeUndefined()
  })

  it('blocks a composite mapped write in policy-only Agent mode before any operation runs', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-agent-composite-write-'))
    const target = path.join(workspace, 'should-not-exist.txt')
    try {
      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        projectPath: workspace,
        providerSettings: {
          nativeTools: {
            bashEnabled: true,
            executionBackend: 'local',
            bashAccessMode: 'agent',
            bashCommandAllowList: [
              're:^\\s*printf\\s+hello\\s+>\\s+should-not-exist\\.txt\\s*$'
            ],
            fetchZipEnabled: false,
            dynamicMcpEnabled: false,
            webSearchEnabled: false,
            agentBrowserEnabled: false
          }
        },
        toolApprovalMode: 'off'
      } as any)

      const blocked = await (tools as any).native_bash_execute.execute({
        command: 'printf hello > should-not-exist.txt; exit 3'
      })
      expect(blocked).toMatchObject({ success: false, blocked: true })
      await expect(stat(target)).rejects.toMatchObject({ code: 'ENOENT' })

      const allowed = await (tools as any).native_bash_execute.execute({
        command: 'printf hello > should-not-exist.txt'
      })
      expect(allowed.success).toBe(true)
      expect(await readFile(target, 'utf8')).toBe('hello')
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('disables Agent-mode approval prompts by default (policy-only)', async () => {
    const { tools, toolApprovals } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          bashEnabled: true,
          bashAccessMode: 'agent',
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          agentBrowserEnabled: false
        }
      },
      toolApprovalMode: 'off'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(bashTool).toBeTruthy()
    expect(toolApprovals.native_bash_execute).toBeUndefined()

    const blockedResult = await bashTool.execute({ command: 'mkdir scratch' })
    expect(blockedResult.success).toBe(false)
    expect(blockedResult.blocked).toBe(true)
    expect(String(blockedResult.reason || '')).toMatch(/blocked by agent mode policy/i)
  })

  it('enforces Never Allow list even in Dangerous mode', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-dangerous-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: 'rm -rf scratch',
        accessMode: 'dangerous',
        neverAllowList: ['re:^\\s*rm\\s+-rf\\s+scratch\\b'],
        requireApproval: false,
        workspaceRoot: tempWorkspace
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(result.reason).toMatch(/never allow/i)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it.each(['\n', '\r\n', ' && ', '; '])('enforces a simple Never Allow pattern after %j', async (separator) => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-never-allow-component-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: `printf safe${separator}printf forbidden`, backend: 'local', accessMode: 'dangerous',
        neverAllowList: ['printf forbidden*'], requireApproval: false, workspaceRoot: workspace
      })
      expect(result).toMatchObject({ success: false, blocked: true })
      expect(result.reason).toMatch(/Never Allow/)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  // BL-1981: a plain entry sees every command the shell runs, inside substitutions too, and the
  // program the shell runs whatever quoting or assignment spells it. Each command would create
  // ran.txt; each is refused before it runs.
  it.each([
    ['a `$(…)`', 'echo $(touch ran.txt)'],
    ['backticks', 'echo `touch ran.txt`'],
    ['a double-quoted `$(…)`', 'echo "$(touch ran.txt)"'],
    ['double-quoted backticks', 'echo "x `touch ran.txt` y"'],
    ['a nested `$(…)`', 'echo $(echo $(touch ran.txt))'],
    ['three levels of nesting', 'echo $(echo $(echo `touch ran.txt`))'],
    ['a subshell inside `$(…)`', 'echo $( (touch ran.txt) )'],
    ['an assignment', 'X=$(touch ran.txt) true'],
    ['a parameter default', 'echo ${X:-$(touch ran.txt)}'],
    ['a redirect target', 'echo hi > $(touch ran.txt)'],
    ['an unquoted heredoc body', 'cat <<EOF\n$(touch ran.txt)\nEOF'],
    ['a process substitution', 'cat <(touch ran.txt)'],
    ['a single-quoted program', "'touch' ran.txt"],
    ['a program split by empty quotes', 't""ouch ran.txt'],
    ['a backslash before the program', '\\touch ran.txt'],
    ['an ANSI-C quoted program', "$'touch' ran.txt"],
    ['an assignment before the program', 'X=1 touch ran.txt'],
    ['extra spaces', 'touch    ran.txt'],
    // The review of BL-1981: the shell's own words before the program, and a path to it.
    ['`!` before the program', '! touch ran.txt'],
    ['`time` before the program', 'time touch ran.txt'],
    ['`time -p` before the program', 'time -p touch ran.txt'],
    ['a brace group', '{ touch ran.txt; }'],
    ['a function body', 'f(){ touch ran.txt; }; f'],
    ['a `function` definition and its call', 'function f { touch ran.txt; }; f'],
    ['a named bash coprocess', 'coproc foo { touch ran.txt; }'],
    ['zsh `repeat`', 'repeat 3 touch ran.txt'],
    ['an `if` condition', 'if touch ran.txt; then :; fi'],
    ['an `if !` condition', 'if ! touch ran.txt; then :; fi'],
    ['a `while` condition', 'while touch ran.txt; do break; done'],
    ['a loop body on its line', 'for x in a; do touch ran.txt; done'],
    ['an assignment after `time`', 'time X=1 touch ran.txt'],
    ['a path to the program', '/usr/bin/touch ran.txt'],
    ['a relative path to the program', './touch ran.txt'],
    ['zsh `=` before the program', '=touch ran.txt'],
    ['a quoted `time` (runs /usr/bin/time)', "'time' touch ran.txt"],
    // BL-1992: forms the shared lexer read as data; each runs touch in zsh or bash (or both).
    ["nested backticks with escapes", "echo `echo \\`touch ran.txt\\``"],
    ["three levels of escaped backticks", "echo `echo \\`echo \\\\\\`touch ran.txt\\\\\\`\\``"],
    ["a `\"…\"` with a `)` inside `$(…)`", "echo $(echo \"$(echo \")\"; touch ran.txt)\")"],
    ["a comment inside `$(…)`", "echo \"$( # )\ntouch ran.txt\n)\""],
    ["a heredoc inside `$(…)` (zsh)", "echo \"$(cat <<X\n)\nX\ntouch ran.txt\n)\""],
    ["an ANSI-C hex escape", "$'tou\\x63h' ran.txt"],
    ["an ANSI-C octal escape", "$'\\164ouch' ran.txt"],
    ["an ANSI-C \\u escape", "$'tou\\u0063h' ran.txt"],
    ["an ANSI-C \\U escape", "$'tou\\U00000063h' ran.txt"],
    ["an escape only zsh drops", "$'t\\ouch' ran.txt"],
    ["bash `$\"…\"`", "$\"touch\" ran.txt"],
    ["a `case` pattern inside `$(…)` (zsh)", "echo \"$(case x in x) touch ran.txt;; esac)\""],
    ["a second `case` pattern inside `$(…)`", "echo \"$(case y in x) echo no;; y) touch ran.txt;; esac)\""],
    ["a zsh `case x { … }` with a group inside `$(…)`", "echo \"$(case y { x) { echo; } ;; y) touch ran.txt;; })\""],
    ["a `${x:-)}` inside `$(…)`", "echo \"$(echo ${x:-)}; touch ran.txt)\""],
    ["a double-quoted `${…}` holding `\")\"` inside `$(…)`", "echo \"$(echo \"${x:-\")\"}\"; touch ran.txt)\""],
    ["a `'` in a double-quoted `${…}`, read as zsh does", "echo \"${x:-'}\" ; touch ran.txt ; \"'}\""],
    ["a `'` in a double-quoted `${…}`, read as bash does", "echo \"${x:-'}\"'}\"; touch ran.txt #'"],
    ["a zsh `case x { … }` whose first pattern opens with `(`", "echo \"$(case y { (x) { :; } ;; y) touch ran.txt;; })\""],
    ["a quoted `}` inside `${…}` inside `$(…)`", "echo \"$(echo ${x:-\"}\"}; touch ran.txt)\""],
    ["zsh `always` after a group (review)", "{ :; } always { touch ran.txt }"],
    ["zsh `always` inside `$(…)` (review)", "echo \"$({ :; } always { touch ran.txt })\""],
    ["a `(esac)` pattern inside `$(…)` (review)", "echo \"$(case e in (esac) echo;; e) touch ran.txt;; esac)\""],
    ["a zsh group with no `;` before `}`", "{ touch ran.txt }"],
    ["a zsh `while` with a `{ … }` body", "while [[ 1 ]] { touch ran.txt; break }"],
    ["a zsh `else { … }`", "if [[ 0 == 1 ]] { : } else { touch ran.txt }"]
  ])('refuses a plain Never Allow program inside %s (BL-1981, BL-1992)', async (_label, command) => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-never-allow-substitution-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command, backend: 'local', accessMode: 'dangerous',
        neverAllowList: ['touch ran.txt'], requireApproval: false, workspaceRoot: workspace
      })
      expect(result, command).toMatchObject({ success: false, blocked: true })
      expect(result.reason).toMatch(/Never Allow/)
      expect(existsSync(path.join(workspace, 'ran.txt'))).toBe(false)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('refuses a one-word Never Allow program inside `$(…)` too (BL-1981)', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-never-allow-substitution-word-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: 'echo $(touch ran.txt)', backend: 'local', accessMode: 'dangerous',
        neverAllowList: ['touch'], requireApproval: false, workspaceRoot: workspace
      })
      expect(result).toMatchObject({ success: false, blocked: true })
      expect(existsSync(path.join(workspace, 'ran.txt'))).toBe(false)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it.each([
    ['a single-quoted `$(…)`', "echo '$(touch ran.txt)'"],
    ['a quoted heredoc body', "cat <<'EOF'\n$(touch ran.txt)\nEOF"],
    ['an argument', 'echo touch ran.txt'],
    ['a double-quoted argument', 'printf "%s" "touch ran.txt"'],
    ['a reserved word as an argument', 'echo then touch ran.txt'],
    // BL-1992: data the fuller reading must keep as data.
    ["single quotes inside an unquoted `${…}`", "echo ${x:-'$(touch ran.txt)'}"],
    ["an ANSI-C `$` that only spells `$(`", "echo $'\\x24(touch ran.txt)'"],
    ["bash `$\"…\"` as an argument", "echo $\"touch ran.txt\""],
    ["a `case` inside a double-quoted argument", "echo \"case x in x) touch ran.txt;; esac\""],
    ["braces inside a double-quoted argument", "echo \"{ touch ran.txt }\""],
    ["`{}` in `find -exec`", "find . -name nothing -exec echo {} \\;"]
  ])('does not refuse a plain Never Allow program that is only data: %s (BL-1981)', async (_label, command) => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-never-allow-substitution-data-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command, backend: 'local', accessMode: 'dangerous',
        neverAllowList: ['touch ran.txt'], requireApproval: false, workspaceRoot: workspace
      })
      expect(result, command).toMatchObject({ success: true, exitCode: 0 })
      expect(existsSync(path.join(workspace, 'ran.txt'))).toBe(false)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('refuses nesting deeper than any real command, rather than leave it unread (BL-1981)', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-never-allow-substitution-deep-'))
    try {
      const deep = `${'echo $('.repeat(20)}true${')'.repeat(20)}`
      const result = await nativeToolService.nativeBashExecute({
        command: deep, backend: 'local', accessMode: 'dangerous',
        neverAllowList: ['touch ran.txt'], requireApproval: false, workspaceRoot: workspace
      })
      expect(result).toMatchObject({ success: false, blocked: true })
      // Without a deny list nothing is read for it, and the same command runs.
      const plain = await nativeToolService.nativeBashExecute({
        command: deep, backend: 'local', accessMode: 'dangerous', requireApproval: false, workspaceRoot: workspace
      })
      expect(plain).toMatchObject({ success: true, exitCode: 0 })
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('refuses a plain Never Allow program inside `$(…)` after a managed patch, before any write (BL-1981)', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-never-allow-substitution-tail-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: "apply_patch <<'PATCH'\n*** Begin Patch\n*** Add File: n.md\n+hello\n*** End Patch\nPATCH\necho $(touch ran.txt)",
        backend: 'local', accessMode: 'dangerous', runCommandAfterPatch: true,
        neverAllowList: ['touch ran.txt'], requireApproval: false, workspaceRoot: workspace
      } as any)
      expect(result).toMatchObject({ success: false, blocked: true })
      expect(result.reason).toMatch(/Never Allow.*the command after the patch: `echo \$\(touch ran\.txt\)`/)
      expect(existsSync(path.join(workspace, 'n.md'))).toBe(false)
      expect(existsSync(path.join(workspace, 'ran.txt'))).toBe(false)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('leaves Auto Allow as it was: whole-input matching, no grant from inside a substitution (BL-1981)', async () => {
    const { toolApprovals } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh', projectPath: process.cwd(), toolApprovalMode: 'all',
      providerSettings: { nativeTools: {
        bashEnabled: true, bashAccessMode: 'agent', bashAgentApprovalCardsEnabled: true,
        bashCommandAllowList: ['touch ran.txt'], fetchZipEnabled: false,
        dynamicMcpEnabled: false, webSearchEnabled: false, agentBrowserEnabled: false
      } }
    } as any)
    // An allow entry for the inner command never grants the outer one.
    expect(await toolApprovals.native_bash_execute({ command: 'echo $(touch ran.txt)' })).toBe('user-approval')
    expect(await toolApprovals.native_bash_execute({ command: "'touch' ran.txt" })).toBe('user-approval')
    expect(await toolApprovals.native_bash_execute({ command: 'touch ran.txt' })).toBeUndefined()
  })

  it.each([
    ['quoted multiline argument', "printf '%s\\n' 'safe\nprintf forbidden'\nprintf safe"],
    ['quoted heredoc', "cat <<'EOF'\nprintf forbidden\nEOF\nprintf safe"],
    ['unquoted heredoc data', 'cat <<EOF\nprintf forbidden\nEOF\nprintf safe'],
    ['comment', '# printf forbidden\nprintf safe\nprintf safe'],
    ['continued argument', 'printf \\\nprintf forbidden\nprintf safe']
  ])('does not promote %s into a Never Allow command', async (_label, command) => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-never-allow-data-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command, backend: 'local', accessMode: 'plan', neverAllowList: ['printf forbidden*'],
        requireApproval: false, workspaceRoot: workspace
      })
      // Plan mode refuses this multi-command input before execution. The quoted/data
      // line must not become a different, earlier Never Allow refusal.
      expect(result).toMatchObject({ success: false, blocked: true })
      expect(result.reason).not.toMatch(/Never Allow/)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it.each([
    ['re:^printf forbidden', false],
    ['/^printf forbidden/', false],
    ['/^printf forbidden/m', true],
    ['re:printf forbidden', true]
  ] as const)('preserves explicit regex whole-input behavior for %s', async (pattern, denied) => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-never-allow-regex-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: 'printf safe\nprintf forbidden', backend: 'local', accessMode: 'plan',
        neverAllowList: [pattern], requireApproval: false, workspaceRoot: workspace
      })
      expect(result).toMatchObject({ success: false, blocked: true })
      expect(/Never Allow/.test(result.reason ?? '')).toBe(denied)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('does not grant Auto Allow from a matching later command component', async () => {
    const { toolApprovals } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh', projectPath: process.cwd(), toolApprovalMode: 'all',
      providerSettings: { nativeTools: {
        bashEnabled: true, bashAccessMode: 'agent', bashAgentApprovalCardsEnabled: true,
        bashCommandAllowList: ['printf approved*'], fetchZipEnabled: false,
        dynamicMcpEnabled: false, webSearchEnabled: false, agentBrowserEnabled: false
      } }
    } as any)
    expect(await toolApprovals.native_bash_execute({ command: 'mkdir scratch\nprintf approved' })).toBe('user-approval')
    expect(await toolApprovals.native_bash_execute({ command: 'printf approved' })).toBeUndefined()
  })

  it('denies a later automation command before considering its allow list', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-automation-deny-component-'))
    try {
      vi.mocked(redis.getProjectPreferences).mockResolvedValue({ default_workspace_path: workspace } as any)
      vi.mocked(redis.get).mockResolvedValue({ user_id: 'josh', provider_specific_settings: { nativeTools: {
        bashEnabled: true, executionBackend: 'local', bashAccessMode: 'agent',
        bashCommandAllowList: ['*'], automationBashDenyList: ['printf forbidden*']
      } } } as any)
      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh', action: 'bash_execute', payloadInput: { command: 'printf safe\nprintf forbidden' },
        context: { session_id: 'session_deny_component', agent_id: 'agent_primary', mode: 'mode1', actor_type: 'primary' }
      })
      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('POLICY_BLOCKED')
      expect(result.error?.message).toMatch(/deny list/i)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('returns not found when native_fetch_zip cannot locate the zip', async () => {
    vi.mocked(redis.getZip).mockResolvedValue(null as any)
    vi.mocked(redis.getSession).mockResolvedValue({ id: 'session_same', user_id: 'josh' } as any)

    const result = await nativeToolService.nativeFetchZip({
      userId: 'josh',
      agentId: 'agent_main',
      sessionId: 'session_same',
      actorType: 'in-process',
      zipId: 'zip_missing_123'
    })

    expect(result.found).toBe(false)
    expect(result.zipId).toBe('zip_missing_123')
  })

  it('blocks native_fetch_zip when zip ownership does not match the active user', async () => {
    vi.mocked(redis.getZip).mockResolvedValue({
      id: 'zip_other_user',
      type: 'tool',
      content: 'secret',
      metadata: {
        sessionId: 'session_other',
        userId: 'someone-else'
      }
    } as any)
    vi.mocked(redis.getSession).mockResolvedValue({
      id: 'session_same',
      user_id: 'josh'
    } as any)

    const result = await nativeToolService.nativeFetchZip({
      userId: 'josh',
      agentId: 'agent_main',
      sessionId: 'session_same',
      actorType: 'in-process',
      zipId: 'zip_other_user'
    })

    expect(result.found).toBe(false)
    expect(result.reason).toMatch(/not available/i)
  })

  it('returns truncated content metadata for native_fetch_zip when maxChars is set', async () => {
    const longContent = 'a'.repeat(120)
    vi.mocked(redis.getZip).mockResolvedValue({
      id: 'zip_demo',
      type: 'tool',
      content: longContent,
      tokens: 3,
      description: 'Demo zip',
      metadata: {
        sessionId: 'session_same'
      }
    } as any)
    vi.mocked(redis.getSession).mockResolvedValue({
      id: 'session_same',
      user_id: 'josh'
    } as any)

    const result = await nativeToolService.nativeFetchZip({
      userId: 'josh',
      agentId: 'agent_main',
      sessionId: 'session_same',
      actorType: 'in-process',
      zipId: 'zip_demo',
      maxChars: 64
    })

    expect(result.found).toBe(true)
    expect(result.content).toBe('a'.repeat(64))
    expect(result.contentLength).toBe(120)
    expect(result.contentTruncated).toBe(true)
  })

  it('exposes Fetch Zip through broker Fabric ref instead of direct native_fetch_zip', async () => {
    vi.mocked(redis.getZip).mockResolvedValue({
      id: 'zip_demo',
      type: 'tool',
      description: 'Demo zip',
      content: 'hello from zip',
      metadata: {
        sessionId: 'session_zip'
      }
    } as any)
    vi.mocked(redis.getSession).mockResolvedValue({
      id: 'session_zip',
      user_id: 'josh'
    } as any)

    const { tools, fetchZipAvailable } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_zip',
      agentId: 'agent_main',
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: true,
          dynamicMcpEnabled: false,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: true,
          webSearchEnabled: false,
          bashEnabled: false
        }
      },
      toolApprovalMode: 'none'
    } as any)

    expect(fetchZipAvailable).toBe(true)
    expect((tools as any).native_fetch_zip).toBeUndefined()
    const brokerSearch = (tools as any).native_batshit_tool_search
    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerSearch).toBeTruthy()
    expect(brokerUse).toBeTruthy()

    const searchResult = await brokerSearch.execute({
      family: 'fabric',
      query: 'fetch zip',
      schemaMode: 'compact'
    } as any)
    const fetchZipRefs = searchResult.results
      .map((entry: any) => entry.ref)
      .filter((ref: string) => ref === 'fabric:sys.zip.fetch')
    expect(fetchZipRefs).toHaveLength(1)

    const useResult = await brokerUse.execute({
      ref: 'fabric:sys.zip.fetch',
      input: {
        zipId: 'zip_demo',
        includeContent: true,
        maxChars: 16000
      }
    } as any)

    expect(useResult).toMatchObject({
      success: true,
      family: 'fabric',
      target: 'sys.zip.fetch',
      operationKind: 'fetch_zip',
      rendererFamily: 'generic_tool',
      found: true,
      zipId: 'zip_demo',
      content: 'hello from zip'
    })

    const modelOutput = await brokerUse.toModelOutput({ output: useResult })
    expect(String(modelOutput.value)).toContain('fetch_zip succeeded: zip_demo')
  })

  it('hides brokered Fetch Zip search result when Fetch Zip is disabled', async () => {
    const { tools, fetchZipAvailable } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_zip_disabled',
      agentId: 'agent_main',
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: true,
          webSearchEnabled: false,
          bashEnabled: false
        }
      },
      toolApprovalMode: 'none'
    } as any)

    expect(fetchZipAvailable).toBe(false)
    expect((tools as any).native_fetch_zip).toBeUndefined()
    const brokerSearch = (tools as any).native_batshit_tool_search
    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerSearch).toBeTruthy()
    expect(brokerUse).toBeTruthy()

    const searchResult = await brokerSearch.execute({
      family: 'fabric',
      query: 'fetch zip',
      schemaMode: 'compact'
    } as any)

    expect(searchResult.results.map((entry: any) => entry.ref)).not.toContain('fabric:sys.zip.fetch')
    await expect(
      brokerUse.execute({
        ref: 'fabric:sys.zip.fetch',
        input: { zipId: 'zip_demo' }
      } as any)
    ).resolves.toMatchObject({
      success: false,
      code: 'OUT_OF_SCOPE'
    })
  })

  it('blocks internal-only fabric control tools in native dynamic use', async () => {
    const result = await nativeToolService.nativeDynamicMcpUse({
      userId: 'josh',
      toolName: 'mcp_fabric_use',
      params: {}
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/internal-only/i)
    expect(mcpGatewayDiscovery.loadToolsForUser).not.toHaveBeenCalled()
  })

  it('operational globals refuse failed reads before Web, Browser or browser-Bash contact', async () => {
    toolOperationalMocks.read.mockRejectedValue(new Error('Global options read failed'))
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const runner = vi.fn()
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    await expect(nativeToolService.nativeWebSearch({ userId: 'josh', query: 'no contact' })).rejects.toThrow('Global options read failed')
    await expect(nativeToolService.nativeAgentBrowserFind({ userId: 'josh' })).rejects.toThrow('Global options read failed')
    await expect(nativeToolService.nativeAgentBrowserUse({ userId: 'josh', toolName: 'get_url' })).rejects.toThrow('Global options read failed')
    await expect(nativeToolService.nativeBashExecute({ userId: 'josh', command: 'agent-browser snapshot -i',
      accessMode: 'dangerous', backend: 'local', agentBrowserSettings: { enabled: true } })).rejects.toThrow('Global options read failed')
    expect(toolOperationalMocks.read).toHaveBeenCalledTimes(4)
    expect(toolOperationalMocks.read.mock.calls.every(([userId]) => userId === 'josh')).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled(); expect(runner).not.toHaveBeenCalled()
    expect(apiKeyService.exists).not.toHaveBeenCalled()
  })

  it('operational globals are fresh per Browser operation and explicit params keep precedence', async () => {
    const runtime = { command: 'agent-browser', args: [], stdout: 'agent-browser 0.3.0', stderr: '',
      exitCode: 0, signal: null, timedOut: false, durationMs: 1, truncated: false }
    const runner = vi.fn(async ({ args }) => ({ ...runtime, args, stdout: args[0] === '--version'
      ? 'agent-browser 0.3.0' : JSON.stringify({ success: true, data: { ok: true } }) }))
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    toolOperationalMocks.read.mockResolvedValue({ ...resolveToolOperationalSettings(null), agentBrowser: {
      liveViewEnabled: true, runtimeMode: 'chrome-cdp', cdpPort: 9444, provider: 'browserbase',
      timeoutMs: 17001, extraFlags: ['--global']
    } })
    const found = await nativeToolService.nativeAgentBrowserFind({ userId: 'josh' })
    expect(found.defaults).toMatchObject({ runtimeMode: 'chrome-cdp', cdpPort: 9444, provider: 'browserbase', timeoutMs: 17001 })
    const used = await nativeToolService.nativeAgentBrowserUse({ userId: 'josh', toolName: 'get_url', params: {
      runtimeMode: 'chromium', provider: 'local', liveView: false, timeoutMs: 5000, extraFlags: ['--requested']
    } })
    expect(used.success).toBe(true)
    const issued = runner.mock.calls.map(([call]) => call).find(call => call.args.includes('get'))
    expect(issued?.args).toEqual(['--global', '--requested', '--json', 'get', 'url'])
    expect(issued?.timeoutMs).toBe(5000)
    expect(toolOperationalMocks.read).toHaveBeenCalledTimes(2)
  })

  it('operational globals cannot grant disabled Web or Browser and pure resolution performs no read', async () => {
    const grants = { nativeTools: { webSearchEnabled: false, agentBrowserEnabled: false, bashEnabled: false,
      agentBrowserProvider: 'kernel', webSearchProvider: 'exa' } }
    const resolved = nativeToolService.resolveNativeToolSettings(grants)
    expect(resolved).toMatchObject({ webSearchEnabled: false, agentBrowserEnabled: false, bashEnabled: false })
    expect(resolved).not.toHaveProperty('webSearchProvider')
    expect(resolved).not.toHaveProperty('agentBrowserProvider')
    const { tools } = await nativeToolService.buildMode3NativeTools({ userId: 'josh', providerSettings: grants } as any)
    expect(tools.native_web_search).toBeUndefined()
    expect(tools.native_bash_execute).toBeUndefined()
    vi.mocked(redis.get).mockResolvedValue({ user_id: 'josh', provider_specific_settings: grants } as any)
    const refused = await nativeToolService.dispatchNativeAutomationPackAction({ userId: 'josh', action: 'agent_browser_find',
      payloadInput: {}, context: { session_id: 'session_disabled_globals', agent_id: 'agent_primary', mode: 'mode2', actor_type: 'primary' } })
    expect(refused.success).toBe(false)
    expect(refused.error?.code).toBe('ACTION_DISABLED')
    expect(toolOperationalMocks.read).not.toHaveBeenCalled()
  })

  it('returns timeout-style error when web search aborts', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new DOMException('Aborted', 'AbortError'))

    const result = await nativeToolService.nativeWebSearch({
      query: 'Batshit',
      timeoutMs: 1000
    })

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/timed out/i)
    fetchSpy.mockRestore()
  })

  it.each(['duckduckgo-html', 'exa', 'perplexity'])('forwards the run Stop to %s during fetch and body consumption', async provider => {
    vi.mocked(apiKeyService.exists).mockResolvedValue(true)
    vi.mocked(apiKeyService.retrieve).mockResolvedValue('fixture-search-key')
    for (const phase of ['fetch', 'body'] as const) {
      const stop = new AbortController()
      let entered!: () => void
      const reached = new Promise<void>(resolve => { entered = resolve })
      let providerSignal: AbortSignal | undefined
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
        providerSignal = options!.signal as AbortSignal
        const pendingRead = () => new Promise<never>((_resolve, reject) => {
          providerSignal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
          entered()
        })
        if (phase === 'fetch') return pendingRead()
        return { ok: true, status: 200, text: pendingRead, json: pendingRead } as unknown as Response
      })
      try {
        const pending = nativeToolService.nativeWebSearch({ userId: 'josh', query: 'fixture', provider, abortSignal: stop.signal })
        await reached
        expect(providerSignal?.aborted).toBe(false)
        stop.abort('user')
        expect(await pending).toMatchObject({ success: false, stopped: true, error: 'Search stopped.' })
        expect(providerSignal?.aborted).toBe(true)
        expect(fetchSpy).toHaveBeenCalledTimes(1)
      } finally { fetchSpy.mockRestore() }
    }
  })

  it('sends no search request when the run was stopped before provider admission', async () => {
    const stop = new AbortController()
    stop.abort('user')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    try {
      const result = await nativeToolService.nativeWebSearch({ query: 'fixture', provider: 'duckduckgo-html', abortSignal: stop.signal })
      expect(result).toMatchObject({ success: false, stopped: true, error: 'Search stopped.' })
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally { fetchSpy.mockRestore() }
  })

  it('uses Exa when configured and key exists', async () => {
    vi.mocked(apiKeyService.exists).mockImplementation(async (service, userId) => {
      return service === 'exa' && userId === 'josh'
    })
    vi.mocked(apiKeyService.retrieve).mockImplementation(async (service, userId) => {
      if (service === 'exa' && userId === 'josh') return 'exa-test-key'
      return null
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              title: 'Batshit Docs',
              url: 'https://batshit.ai/docs',
              text: 'Native tools documentation.'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ) as any
    )

    const result = await nativeToolService.nativeWebSearch({
      userId: 'josh',
      query: 'Batshit native tools',
      provider: 'exa'
    })

    expect(result.success).toBe(true)
    expect(result.provider).toBe('exa')
    expect(result.searchType).toBe('auto')
    expect(result.providerOptions?.exaSearchType).toBe('auto')
    expect(result.results?.[0]?.url).toBe('https://batshit.ai/docs')
    expect(apiKeyService.exists).toHaveBeenCalledWith('exa', 'josh')
    expect(apiKeyService.retrieve).toHaveBeenCalledWith('exa', 'josh')

    const request = fetchSpy.mock.calls[0]
    const payload = JSON.parse(String(request?.[1]?.body ?? '{}'))
    expect(payload.type).toBe('auto')
    fetchSpy.mockRestore()
  })

  it('applies request-level Exa search type override over agent/admin defaults', async () => {
    vi.mocked(redis.getUserSettings).mockResolvedValue({
      admin_settings: {
        web_search_exa_type: 'fast'
      }
    } as any)
    vi.mocked(apiKeyService.exists).mockImplementation(async (service, userId) => {
      return service === 'exa' && userId === 'josh'
    })
    vi.mocked(apiKeyService.retrieve).mockImplementation(async (service, userId) => {
      if (service === 'exa' && userId === 'josh') return 'exa-test-key'
      return null
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              title: 'Batshit Docs',
              url: 'https://batshit.ai/docs',
              text: 'Native tools documentation.'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ) as any
    )

    const result = await nativeToolService.nativeWebSearch({
      userId: 'josh',
      query: 'Batshit native tools',
      provider: 'exa',
      agentDefaultExaSearchType: 'neural',
      exaSearchType: 'deep'
    })

    expect(result.success).toBe(true)
    expect(result.provider).toBe('exa')
    expect(result.searchType).toBe('deep')
    expect(result.providerOptions?.exaSearchType).toBe('deep')
    const payload = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? '{}'))
    expect(payload.type).toBe('deep')
    fetchSpy.mockRestore()
  })

  it('falls back to DuckDuckGo when selected provider key is missing', async () => {
    vi.mocked(apiKeyService.exists).mockResolvedValue(false)

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        `
          <html>
            <body>
              <div class="result">
                <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com">Example &amp; <b>title</b></a>
                <div class="result__snippet">Example <span>snippet</span>.</div>
              </div>
            </body>
          </html>
        `,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      ) as any
    )

    const result = await nativeToolService.nativeWebSearch({
      userId: 'josh',
      query: 'fallback check',
      provider: 'exa'
    })

    expect(result.success).toBe(true)
    expect(result.provider).toBe('duckduckgo-html')
    expect(result.providerFallbackReason).toMatch(/exa api key is not configured/i)
    expect(result.providerRequested).toBe('exa')
    expect(result.results).toEqual([{ title: 'Example & title', url: 'https://example.com', snippet: 'Example snippet.' }])
    fetchSpy.mockRestore()
  })

  it('applies admin default perplexity max tokens per page when provider resolves to perplexity', async () => {
    vi.mocked(redis.getUserSettings).mockResolvedValue({
      admin_settings: {
        web_search_perplexity_max_tokens_per_page: 2048
      }
    } as any)
    vi.mocked(apiKeyService.exists).mockImplementation(async (service, userId) => {
      return service === 'perplexity' && userId === 'josh'
    })
    vi.mocked(apiKeyService.retrieve).mockImplementation(async (service, userId) => {
      if (service === 'perplexity' && userId === 'josh') return 'perplexity-test-key'
      return null
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              title: 'Example',
              url: 'https://example.com',
              snippet: 'Example snippet'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ) as any
    )

    const result = await nativeToolService.nativeWebSearch({
      userId: 'josh',
      query: 'perplexity defaults',
      provider: 'perplexity'
    })

    expect(result.success).toBe(true)
    expect(result.provider).toBe('perplexity')
    expect(result.maxTokensPerPage).toBe(2048)
    expect(result.providerOptions?.perplexityMaxTokensPerPage).toBe(2048)
    const payload = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? '{}'))
    expect(payload.max_tokens_per_page).toBe(2048)
    fetchSpy.mockRestore()
  })

  it('Mode 3 native web search uses saved settings instead of model-supplied provider overrides', async () => {
    vi.mocked(redis.getUserSettings).mockResolvedValue({ admin_settings: {
      web_search_default_provider: 'perplexity', web_search_perplexity_max_tokens_per_page: 2048
    } } as any)
    vi.mocked(apiKeyService.exists).mockImplementation(async (service, userId) => {
      return service === 'perplexity' && userId === 'josh'
    })
    vi.mocked(apiKeyService.retrieve).mockImplementation(async (service, userId) => {
      if (service === 'perplexity' && userId === 'josh') return 'perplexity-test-key'
      return null
    })

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              title: 'Example',
              url: 'https://example.com',
              snippet: 'Example snippet'
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ) as any
    )

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      providerSettings: {
        nativeTools: {
          webSearchEnabled: true,
          webSearchProvider: 'duckduckgo-html',
          webSearchPerplexityMaxTokensPerPage: 64
        }
      }
    } as any)

    const nativeWebSearch = (tools as any).native_web_search
    expect(nativeWebSearch).toBeTruthy()
    expect((nativeWebSearch.inputSchema as any).shape.provider).toBeUndefined()
    expect((nativeWebSearch.inputSchema as any).shape.exaSearchType).toBeUndefined()
    expect((nativeWebSearch.inputSchema as any).shape.perplexityMaxTokensPerPage).toBeUndefined()

    const result = await nativeWebSearch.execute({
      query: 'Mode 3 should follow saved search settings'
    } as any)

    expect(result.success).toBe(true)
    expect(result.provider).toBe('perplexity')
    expect(result.providerRequested).toBeNull()
    expect(result.providerAgentDefault).toBeNull()
    expect(result.providerAdminDefault).toBe('perplexity')
    expect(toolOperationalMocks.read).toHaveBeenCalledExactlyOnceWith('josh')
    expect(result.maxTokensPerPage).toBe(2048)
    fetchSpy.mockRestore()
  })

  it('native Dynamic MCP resolves and executes tools by original MCP name', async () => {
    const execute = vi.fn().mockResolvedValue({ ok: true })
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        youtube_get_video_info: {
          execute,
          description: 'Fetch YouTube video details'
        }
      },
      metadata: new Map([
        [
          'youtube_get_video_info',
          {
            gatewayId: 'gw_youtube',
            gatewayName: 'YouTube Gateway',
            gatewayType: 'custom',
            mcpServerName: 'youtube',
            originalToolName: 'youtube.get_video_info'
          }
        ]
      ])
    } as any)

    const findResult = await nativeToolService.nativeDynamicMcpFind({
      userId: 'josh',
      tool: 'youtube.get_video_info',
      exact: true
    })
    expect(findResult.totalMatches).toBe(1)
    expect(findResult.results?.[0]?.toolName).toBe('youtube_get_video_info')
    expect(findResult.results?.[0]?.originalToolName).toBe('youtube.get_video_info')

    const useResult = await nativeToolService.nativeDynamicMcpUse({
      userId: 'josh',
      toolName: 'youtube.get_video_info',
      params: { id: 'abc123' }
    })
    expect(useResult.success).toBe(true)
    expect(useResult.toolName).toBe('youtube_get_video_info')
    expect(useResult.requestedToolName).toBe('youtube.get_video_info')
    expect(execute).toHaveBeenCalledWith({ id: 'abc123' }, { abortSignal: undefined })
  })

  it('native Dynamic MCP respects hidden MCP groups and tools from DCM display settings', async () => {
    const visibleExecute = vi.fn().mockResolvedValue({ ok: true })
    const hiddenExecute = vi.fn().mockResolvedValue({ ok: false })
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        visible_tool: {
          execute: visibleExecute,
          description: 'Visible tool'
        },
        hidden_tool: {
          execute: hiddenExecute,
          description: 'Hidden tool'
        },
        hidden_group_tool: {
          execute: hiddenExecute,
          description: 'Hidden group tool'
        }
      },
      metadata: new Map([
        [
          'visible_tool',
          {
            gatewayId: 'gw_ctx',
            gatewayName: 'Context Gateway',
            gatewayType: 'custom',
            mcpServerName: 'visible',
            originalToolName: 'visible_tool'
          }
        ],
        [
          'hidden_tool',
          {
            gatewayId: 'gw_ctx',
            gatewayName: 'Context Gateway',
            gatewayType: 'custom',
            mcpServerName: 'visible',
            originalToolName: 'hidden_tool'
          }
        ],
        [
          'hidden_group_tool',
          {
            gatewayId: 'gw_ctx',
            gatewayName: 'Context Gateway',
            gatewayType: 'custom',
            mcpServerName: 'hidden_group',
            originalToolName: 'hidden_group_tool'
          }
        ]
      ])
    } as any)

    const dcmDisplaySettings = {
      version: 1 as const,
      groups: {
        'gw_ctx::hidden_group': 'hidden'
      },
      tools: {
        'gw_ctx::hidden_tool': 'hidden'
      }
    }

    const findResult = await nativeToolService.nativeDynamicMcpFind({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      query: 'tool',
      dcmDisplaySettings
    })

    expect(findResult.results.map((entry: any) => entry.toolName)).toEqual(['visible_tool'])

    const hiddenUseResult = await nativeToolService.nativeDynamicMcpUse({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      toolName: 'hidden_tool',
      dcmDisplaySettings
    })
    expect(hiddenUseResult.success).toBe(false)
    expect(String(hiddenUseResult.error)).toMatch(/hidden_tool.*not found/i)
    expect(hiddenExecute).not.toHaveBeenCalled()
  })

  it('Mode 3 native Dynamic MCP preserves run authority and honors an empty caller filter', async () => {
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        sample_tool: {
          execute: vi.fn().mockResolvedValue({ ok: true }),
          description: 'Sample tool'
        }
      },
      metadata: new Map([
        [
          'sample_tool',
          {
            gatewayId: 'gw_ctx',
            gatewayName: 'Context Gateway',
            gatewayType: 'custom',
            mcpServerName: 'sample',
            originalToolName: 'sample_tool'
          }
        ]
      ])
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: true
        }
      }
    } as any)

    const brokerFind = (tools as any).native_batshit_tool_search
    expect(brokerFind).toBeTruthy()

    await brokerFind.execute({
      query: 'sample',
      family: 'mcp',
      selectedGateways: []
    } as any)

    const selectedGatewayArg = vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mock.calls.at(-1)?.[1]
    expect(selectedGatewayArg).toEqual([])
    expect(resolveDynamicMcpGatewayScope).toHaveBeenLastCalledWith(expect.objectContaining({
      mcpGatewayScope: ['gw_ctx'], selectedGateways: []
    }))
  })

  it('Mode 3 Batshit tool search returns typed MCP refs with broker renderer metadata', async () => {
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        sample_tool: {
          description: 'Search sample data',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string' }
            },
            required: ['query']
          },
          execute: vi.fn().mockResolvedValue({ ok: true })
        }
      },
      metadata: new Map([
        [
          'sample_tool',
          {
            gatewayId: 'gw_ctx',
            gatewayName: 'Context Gateway',
            gatewayType: 'custom',
            mcpServerName: 'sample',
            originalToolName: 'sample_tool'
          }
        ]
      ])
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: true,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      }
    } as any)

    const brokerFind = (tools as any).native_batshit_tool_search
    expect(brokerFind).toBeTruthy()

    const result = await brokerFind.execute({
      query: 'sample',
      family: 'mcp',
      schemaMode: 'compact'
    } as any)

    expect(result.operationKind).toBe('tool_find')
    expect(result.rendererFamily).toBe('tool_find')
    expect(result.results[0]).toMatchObject({
      ref: 'mcp:sample_tool',
      family: 'mcp',
      title: 'sample_tool'
    })
    expect(result.results[0].hint).toContain('query')
  })

  it('Mode 3 memory scope: sys.memory.* refs appear only for memory-enabled primary contexts (SA-104 P3)', async () => {
    const baseContext = {
      userId: 'josh',
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: false,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: true,
          webSearchEnabled: false,
          bashEnabled: false,
          fetchZipEnabled: false
        }
      }
    }

    // BL-2269: the factory retains a utility-only broker for captured Skill document
    // calls. That presence grants no Fabric family or Memory control.
    const subagentBuild = await nativeToolService.buildMode3NativeTools({
      ...baseContext,
      allowFabricControlTools: false,
      memoryControlsEnabled: false
    } as any)
    expect((subagentBuild.tools as any).native_batshit_tool_search).toBeTruthy()
    expect(subagentBuild.utilityBrokerOnly).toBe(true)
    const unavailable = await (subagentBuild.tools as any).native_batshit_tool_search.execute({ query: 'memory', family: 'fabric' })
    expect(unavailable.results).toEqual([])
    expect(unavailable.unavailableFamilies).toContainEqual(expect.objectContaining({ family: 'fabric' }))

    // Memory-enabled primary with the broad control plane still closed: the fabric family
    // opens with ONLY the memory scope.
    const { tools } = await nativeToolService.buildMode3NativeTools({
      ...baseContext,
      allowFabricControlTools: false,
      memoryControlsEnabled: true
    } as any)
    const brokerFind = (tools as any).native_batshit_tool_search
    expect(brokerFind).toBeTruthy()

    const result = await brokerFind.execute({ query: 'memory', family: 'fabric' } as any)
    const refs = (result.results ?? []).map((row: any) => row.ref)
    expect(refs).toContain('fabric:sys.memory.save')
    expect(refs).toContain('fabric:sys.memory.search')
    expect(refs.some((ref: string) => ref.startsWith('fabric:sys.artifact.'))).toBe(false)
  })

  it('Mode 3 Batshit tool use routes typed MCP refs through Dynamic MCP use metadata', async () => {
    const executeMock = vi.fn().mockResolvedValue({ ok: true })
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        sample_tool: {
          execute: executeMock
        }
      },
      metadata: new Map()
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: true,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      }
    } as any)

    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerUse).toBeTruthy()

    const result = await brokerUse.execute({
      ref: 'mcp:sample_tool',
      input: {
        query: 'hello'
      }
    } as any)

    expect(executeMock).toHaveBeenCalledWith({ query: 'hello' }, { abortSignal: undefined })
    expect(result).toMatchObject({
      success: true,
      ref: 'mcp:sample_tool',
      family: 'mcp',
      target: 'sample_tool',
      operationKind: 'dynamic_use',
      rendererFamily: 'generic_tool'
    })
  })

  it('Mode 3 broker reuses scoped MCP discovery across search and exact use', async () => {
    const executeMock = vi.fn().mockResolvedValue({ ok: true })
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        sample_tool: {
          description: 'Search sample data',
          execute: executeMock
        }
      },
      metadata: new Map([
        [
          'sample_tool',
          {
            gatewayId: 'gw_ctx',
            gatewayName: 'Context Gateway',
            gatewayType: 'custom',
            mcpServerName: 'sample',
            originalToolName: 'sample_tool'
          }
        ]
      ])
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      agentId: 'agent_main',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: true,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      }
    } as any)

    const brokerSearch = (tools as any).native_batshit_tool_search
    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerSearch).toBeTruthy()
    expect(brokerUse).toBeTruthy()

    const searchResult = await brokerSearch.execute({
      query: 'sample',
      family: 'mcp'
    } as any)
    expect(searchResult.results[0]?.ref).toBe('mcp:sample_tool')

    const useResult = await brokerUse.execute({
      ref: 'mcp:sample_tool',
      input: {
        query: 'hello'
      }
    } as any)

    expect(useResult.success).toBe(true)
    expect(executeMock).toHaveBeenCalledWith({ query: 'hello' }, { abortSignal: undefined })
    expect(mcpGatewayDiscovery.loadToolsForUser).toHaveBeenCalledTimes(1)
  })

  it('Mode 3 Batshit tool use rejects malformed refs with a clear error', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: true,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      }
    } as any)

    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerUse).toBeTruthy()

    await expect(brokerUse.execute({ ref: 'not-a-typed-ref' } as any)).rejects.toThrow(
      /Invalid Batshit tool ref/
    )
  })

  it('Mode 3 Batshit tool search reports unavailable families for unsupported actors', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_subagent_api_artifacts',
      agentId: 'agent_sub_api',
      providerSettings: {
        nativeTools: {
          artifactRuntimeEnabled: true,
          batshitToolsEnabled: true,
          dynamicMcpEnabled: false,
          cliToolsEnabled: false,
          fetchZipEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      },
      allowArtifactRuntimeTools: true,
      allowFabricControlTools: false
    } as any)

    const brokerFind = (tools as any).native_batshit_tool_search
    expect(brokerFind).toBeTruthy()

    const result = await brokerFind.execute({
      family: 'fabric',
      query: 'artifact'
    } as any)

    expect(result.results).toEqual([])
    expect(result.families).toEqual([])
    expect(result.unavailableFamilies).toEqual([
      {
        family: 'fabric',
        reason: 'Fabric tools are not enabled for this actor/runtime.'
      }
    ])
  })

  it('Mode 3 Batshit tool search blocks Agent Browser family in unsupported API actor context', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: true,
          agentBrowserEnabled: true,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      }
    } as any)

    const brokerFind = (tools as any).native_batshit_tool_search
    expect(brokerFind).toBeTruthy()

    const result = await brokerFind.execute({
      family: 'agent_browser',
      query: 'open'
    } as any)

    expect(result.results).toEqual([])
    expect(result.families).toEqual([])
    expect(result.unavailableFamilies).toEqual([
      {
        family: 'agent_browser',
        reason: 'Agent Browser tools are not enabled for this actor/runtime.'
      }
    ])
  })

  it('Mode 3 Batshit tool use cannot execute hidden MCP refs outside selected gateway scope', async () => {
    const visibleExecute = vi.fn().mockResolvedValue({ ok: true })
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        visible_tool: {
          execute: visibleExecute
        }
      },
      metadata: new Map([
        [
          'visible_tool',
          {
            gatewayId: 'gw_visible',
            gatewayName: 'Visible Gateway',
            gatewayType: 'custom',
            mcpServerName: 'visible',
            originalToolName: 'visible_tool'
          }
        ]
      ])
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedGateways: ['gw_visible'],
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: true,
          cliToolsEnabled: false,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      }
    } as any)

    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerUse).toBeTruthy()

    const result = await brokerUse.execute({
      ref: 'mcp:hidden_tool',
      input: {
        query: 'nope'
      }
    } as any)

    expect(result).toMatchObject({
      success: false,
      ref: 'mcp:hidden_tool',
      family: 'mcp',
      target: 'hidden_tool',
      operationKind: 'dynamic_use'
    })
    expect(String(result.error)).toMatch(/hidden_tool.*not found/i)
    expect(visibleExecute).not.toHaveBeenCalled()
  })

  it('Mode 3 Batshit tool use cannot execute hidden CLI refs outside selected tool scope', async () => {
    const now = '2026-06-02T00:00:00.000Z'
    const hiddenCliTool = {
      toolId: 'hidden_tool',
      title: 'Hidden Tool',
      description: 'Hidden CLI tool',
      tags: [],
      origin: 'manual',
      status: 'active',
      executable: 'node',
      argsTemplate: [{ kind: 'literal', value: '--version' }],
      inputSchema: {
        type: 'object',
        properties: {}
      },
      outputMode: 'text',
      parseMode: 'text',
      cwdPolicy: 'none',
      timeoutMs: 60_000,
      riskLevel: 'safe',
      allowNetwork: false,
      allowWrite: false,
      createdAt: now,
      updatedAt: now,
      lastValidationStatus: 'never'
    }
    vi.mocked((redis as any).execute).mockImplementation(async (callback: any) => {
      return await callback({
        json: {
          get: vi.fn().mockResolvedValue({
            version: 1,
            records: [hiddenCliTool]
          }),
          set: vi.fn().mockResolvedValue('OK')
        },
        expire: vi.fn().mockResolvedValue(1),
        lPush: vi.fn().mockResolvedValue(1),
        lTrim: vi.fn().mockResolvedValue('OK')
      })
    })

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedCliToolIds: ['visible_tool'],
      providerSettings: {
        nativeTools: {
          dynamicMcpEnabled: false,
          cliToolsEnabled: true,
          artifactRuntimeEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      }
    } as any)

    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerUse).toBeTruthy()

    const result = await brokerUse.execute({
      ref: 'cli:hidden_tool',
      input: {}
    } as any)

    expect(result).toMatchObject({
      success: false,
      ref: 'cli:hidden_tool',
      family: 'cli',
      target: 'hidden_tool',
      operationKind: 'cli_tool',
      rendererFamily: 'cli_tool',
      code: 'OUT_OF_SCOPE'
    })
    expect(String(result.error)).toMatch(/outside the active agent tool scope/i)
  })

  it('Mode 3 native Fabric use preserves passthrough input fields while blocking reserved keys', async () => {
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({
      success: true,
      controlId: 'artifact.artifact_123.field.zone.set',
      result: { ok: true }
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          fabricEnabled: true
        }
      }
    } as any)

    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerUse).toBeTruthy()

    const parsed = brokerUse.inputSchema.safeParse({
      ref: 'fabric:artifact.artifact_123.field.zone.set',
      selectedGateways: ['panel'],
      zone: 'panel',
      targetZone: 'header',
      prompt: 'run this artifact now',
      transport: 'mode3'
    })
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect((parsed.data as any).selectedGateways).toEqual(['panel'])
    expect((parsed.data as any).zone).toBe('panel')
    expect((parsed.data as any).targetZone).toBe('header')
    expect((parsed.data as any).prompt).toBe('run this artifact now')

    const output = await brokerUse.execute(parsed.data as any)
    expect(output).toMatchObject({
      success: true,
      ref: 'fabric:artifact.artifact_123.field.zone.set',
      family: 'fabric',
      operationKind: 'fabric_use'
    })
    const lastCall = useControlSpy.mock.calls.at(-1)?.[0] as any
    expect(lastCall.input).toMatchObject({
      zone: 'panel',
      targetZone: 'header',
      prompt: 'run this artifact now',
      transport: 'mode3'
    })
    expect(lastCall.input.selectedGateways).toBeUndefined()
    expect(lastCall.input.ref).toBeUndefined()

    expect(
      normalizeNativeControlUseInput({
        controlId: 'artifact.artifact_123.field.zone.set',
        input: { zone: 'header', prompt: 'prefer nested prompt' },
        zone: 'panel',
        targetZone: 'trigger',
        prompt: 'top-level prompt'
      })
    ).toMatchObject({
      zone: 'header',
      targetZone: 'trigger',
      prompt: 'prefer nested prompt'
    })

    const valid = brokerUse.inputSchema.safeParse({
      ref: 'fabric:artifact.artifact_123.field.zone.set',
      input: {
        zone: 'panel'
      },
      allowRisky: true
    })
    expect(valid.success).toBe(true)

    useControlSpy.mockRestore()
  })

  it('Mode 3 native artifact use forwards use.artifact.* allow-list to useControl', async () => {
    const useControlSpy = vi
      .spyOn(fabricRegistry, 'useControl')
      .mockResolvedValue({
        success: true,
        controlId: 'use.artifact.demo',
        output: { ok: true }
      } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          fabricEnabled: true
        }
      }
    } as any)

    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerUse).toBeTruthy()

    const output = await brokerUse.execute({
      ref: 'artifact:use.artifact.demo',
      input: {
        prompt: 'smoke'
      }
    } as any)

    const lastCall = useControlSpy.mock.calls.at(-1)?.[0] as any
    expect(lastCall?.allowedControlIds).toEqual(expect.arrayContaining(['use.artifact.*']))
    expect(lastCall?.allowedControlIds).not.toEqual(expect.arrayContaining(['sys.artifact.*']))

    const modelOutput = await brokerUse.toModelOutput({ output })
    expect(String(modelOutput.value)).toContain('batshit_tool_use succeeded: artifact:use.artifact.demo')

    useControlSpy.mockRestore()
  })

  it('Mode 3 native Fabric use allows approved runtime add-on controls', async () => {
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({
      success: true,
      controlId: 'sys.runtime_addon.prepare',
      result: {
        addon: {
          id: 'fbx2vrma',
          canStartAutomatically: false,
          requiresOperator: true
        }
      }
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session-runtime-addon-prepare',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          fabricEnabled: true
        }
      }
    } as any)

    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerUse).toBeTruthy()

    const output = await brokerUse.execute({
      ref: 'fabric:sys.runtime_addon.prepare',
      input: {
        addonId: 'fbx2vrma'
      }
    } as any)

    expect(output).toMatchObject({
      success: true,
      controlId: 'sys.runtime_addon.prepare',
      ref: 'fabric:sys.runtime_addon.prepare',
      family: 'fabric',
      operationKind: 'fabric_use'
    })
    const lastCall = useControlSpy.mock.calls.at(-1)?.[0] as any
    expect(lastCall).toMatchObject({
      userId: 'josh',
      sessionId: 'session-runtime-addon-prepare',
      controlId: 'sys.runtime_addon.prepare',
      input: {
        addonId: 'fbx2vrma'
      }
    })
    expect(lastCall?.allowedControlIds).toEqual(
      expect.arrayContaining(['sys.runtime_addon.*'])
    )
    expect(lastCall?.allowedControlIds).not.toEqual(expect.arrayContaining(['use.artifact.*']))

    useControlSpy.mockRestore()
  })

  it('Mode 3 native Fabric use allows model catalog search in normal tool context', async () => {
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({
      success: true,
      controlId: 'sys.model_catalog.search',
      result: {
        success: true,
        results: [
          {
            displayName: 'Gemini 3.1 Flash Image',
            modelIdForArtifact: 'gemini-3.1-flash-image'
          }
        ]
      }
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session-model-catalog-search',
      selectedGateways: ['gw_ctx'],
      providerSettings: {
        nativeTools: {
          fabricEnabled: true
        }
      }
    } as any)

    const brokerUse = (tools as any).native_batshit_tool_use
    expect(brokerUse).toBeTruthy()

    const output = await brokerUse.execute({
      ref: 'fabric:sys.model_catalog.search',
      input: {
        query: 'Nano Banana 2',
        provider: 'google',
        purpose: 'visual'
      }
    } as any)

    expect(output).toMatchObject({
      success: true,
      controlId: 'sys.model_catalog.search',
      ref: 'fabric:sys.model_catalog.search',
      family: 'fabric',
      operationKind: 'fabric_use'
    })
    const lastCall = useControlSpy.mock.calls.at(-1)?.[0] as any
    expect(lastCall).toMatchObject({
      userId: 'josh',
      sessionId: 'session-model-catalog-search',
      controlId: 'sys.model_catalog.search',
      input: {
        query: 'Nano Banana 2',
        provider: 'google',
        purpose: 'visual'
      }
    })
    expect(lastCall?.allowedControlIds).toEqual(
      expect.arrayContaining(['sys.model_catalog.search'])
    )
    expect(lastCall?.allowedControlIds).not.toEqual(expect.arrayContaining(['use.artifact.*']))

    useControlSpy.mockRestore()
  })

  it.each([
    ['local', 'http://127.0.0.1:8000'],
    ['docker_sandbox', 'http://host.docker.internal:8000']
  ] as const)(
    'Mode 3 native helper parity keeps ComfyUI preflight contract on %s backend',
    async (executionBackend, expectedBaseUrl) => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            KSampler: { input: { required: { steps: ['INT', { default: 20 }] } } },
            CLIPTextEncode: { input: { required: { text: ['STRING', {}] } } }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ) as any
      )

      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        providerSettings: {
          nativeTools: {
            batshitToolsEnabled: true,
            executionBackend
          }
        }
      } as any)

      expect((tools as any).native_comfyui_object_info).toBeUndefined()

      const brokerSearch = (tools as any).native_batshit_tool_search
      const brokerUse = (tools as any).native_batshit_tool_use
      expect(brokerSearch).toBeTruthy()
      expect(brokerUse).toBeTruthy()

      const searchResult = await brokerSearch.execute({
        family: 'fabric',
        query: 'ComfyUI object info',
        schemaMode: 'compact'
      } as any)
      expect(searchResult.results.map((entry: any) => entry.ref)).toContain('fabric:sys.comfyui.object_info')

      const result = await brokerUse.execute({
        ref: 'fabric:sys.comfyui.object_info',
        input: {
          baseUrl: 'comfyui_api_desktop'
        }
      } as any)

      expect(result).toMatchObject({
        success: true,
        operationKind: 'fabric_use',
        rendererFamily: 'generic_tool',
        target: 'sys.comfyui.object_info',
        helper: 'native_comfyui_object_info',
        backend: executionBackend,
        baseUrl: expectedBaseUrl,
        objectInfoUrl: `${expectedBaseUrl}/object_info`
      })
      expect(result.error).toBeUndefined()
      expect(fetchSpy).toHaveBeenCalledWith(
        `${expectedBaseUrl}/object_info`,
        expect.objectContaining({
          headers: expect.objectContaining({ Accept: 'application/json' })
        })
      )

      const modelOutput = await brokerUse.toModelOutput({ output: result })
      expect(String(modelOutput.value)).toContain('comfyui_object_info: success')

      fetchSpy.mockRestore()
    }
  )

  it.each(['local', 'docker_sandbox'] as const)(
    'direct ComfyUI host helper keeps preflight result contract on %s backend',
    async (executionBackend) => {
      const expectedBaseUrl =
        executionBackend === 'docker_sandbox'
          ? 'http://host.docker.internal:8000'
          : 'http://127.0.0.1:8000'
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            KSampler: { input: { required: { steps: ['INT', { default: 20 }] } } },
            CLIPTextEncode: { input: { required: { text: ['STRING', {}] } } }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ) as any
      )

      const result = await nativeToolService.nativeComfyUiObjectInfo({
        backend: executionBackend,
        baseUrl: 'comfyui_api_desktop'
      } as any)

      expect(result).toMatchObject({
        success: true,
        helper: 'native_comfyui_object_info',
        backend: executionBackend,
        baseUrl: expectedBaseUrl,
        objectInfoUrl: `${expectedBaseUrl}/object_info`
      })
      expect(result.error).toBeUndefined()
      expect(fetchSpy).toHaveBeenCalledWith(
        `${expectedBaseUrl}/object_info`,
        expect.objectContaining({
          headers: expect.objectContaining({ Accept: 'application/json' })
        })
      )

      fetchSpy.mockRestore()
    }
  )

  it.each(['local', 'docker_sandbox'] as const)(
    'Mode 3 native helper parity keeps artifact create/update/apply_patch/publish contract on %s backend',
    async (executionBackend) => {
      const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockImplementation(async (options: any) => ({
        success: true,
        controlId: options.controlId,
        result: {
          artifactId: options.input?.artifactId ?? 'artifact_123',
          ok: true
        }
      }))

      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        sessionId: `session-parity-${executionBackend}`,
        selectedGateways: ['gw_ctx'],
        providerSettings: {
          nativeTools: {
            fabricEnabled: true,
            executionBackend
          }
        }
      } as any)

      const brokerUse = (tools as any).native_batshit_tool_use
      expect(brokerUse).toBeTruthy()

      const scenarios = [
        {
          controlId: 'sys.artifact.create',
          input: {
            name: 'Parity Artifact',
            content: '<div>v1</div>'
          }
        },
        {
          controlId: 'sys.artifact.update',
          input: {
            artifactId: 'artifact_123',
            content: '<div>v2</div>',
            expectedVersion: 1
          }
        },
        {
          controlId: 'sys.artifact.apply_patch',
          input: {
            artifactId: 'artifact_123',
            patch: `*** Begin Patch
*** Update File: artifact.html
@@
-<div>v2</div>
+<div>v3</div>
*** End Patch`
          }
        },
        {
          controlId: 'sys.artifact.publish',
          input: {
            artifactId: 'artifact_123',
            publish: true
          }
        }
      ] as const

      const outputs: Array<Record<string, any>> = []
      for (const scenario of scenarios) {
        const output = await brokerUse.execute({
          ref: `fabric:${scenario.controlId}`,
          input: scenario.input
        } as any)
        outputs.push(output)
        expect(output).toMatchObject({
          success: true,
          controlId: scenario.controlId,
          ref: `fabric:${scenario.controlId}`,
          family: 'fabric',
          operationKind: 'fabric_use'
        })
      }

      expect(useControlSpy).toHaveBeenCalledTimes(scenarios.length)
      for (const [index, call] of useControlSpy.mock.calls.entries()) {
        const args = call[0] as any
        expect(args.runtimeMode).toBe('mode3')
        expect(args.allowedControlIds).toEqual(
          expect.arrayContaining([
            'sys.artifact.*',
            'sys.model_catalog.search',
            'sys.cli_tool.*',
            'sys.runtime_addon.*'
          ])
        )
        expect(args.allowedControlIds).not.toEqual(expect.arrayContaining(['use.artifact.*']))
        expect(args.controlId).toBe(scenarios[index].controlId)
        expect(args.input).toEqual(scenarios[index].input)
      }

      const finalModelOutput = await brokerUse.toModelOutput({
        output: outputs[outputs.length - 1]
      })
      expect(String(finalModelOutput.value)).toContain(
        'batshit_tool_use succeeded: fabric:sys.artifact.publish'
      )

      useControlSpy.mockRestore()
    }
  )

  /* ------------------------------------------------------------------ *
   * SA-116 P2 — the click is the approval on the API broker lane.
   *
   * What used to be tested here: an in-turn retry-payload cache that let the model re-send
   * a risky control with `allowRisky: true` and omit its input. The server no longer honours
   * that flag on any chat lane, the cache could never survive a resume, and the SDK now
   * re-executes the very call the user approved. These replace those three tests.
   * ------------------------------------------------------------------ */

  const brokerFabricContext = (overrides: Record<string, any> = {}) => ({
    userId: 'josh',
    sessionId: 'session-approvals',
    agentId: 'agent-1',
    providerSettings: { nativeTools: { fabricEnabled: true } },
    ...overrides
  })

  const settingsMemoryInput = () => ({ subjectAgentId: 'agent-1',
    expectedRevision: `sha256:${'a'.repeat(64)}`, changes: { onMyMind: 20 } })
  const settingsMemoryProfile = { controlId: 'sys.ui.settings_agent_memory_update',
    controlTitle: 'Own memory preferences', riskLevel: 'confirm' as const, scopeKey: null }

  for (const invalid of ['forbidden_field', 'missing_revision', 'missing_stop', 'retired_stop']) {
    it(`SA-122: API SDK policy refuses ${invalid} before requesting Settings approval`, async () => {
      const controller = new AbortController()
      if (invalid === 'retired_stop') controller.abort()
      const input: Record<string, any> = settingsMemoryInput()
      if (invalid === 'forbidden_field') input.changes.api_key = 'not_admitted'
      if (invalid === 'missing_revision') delete input.expectedRevision
      const profile = vi.spyOn(fabricRegistry, 'resolveControlRiskProfile').mockResolvedValue(settingsMemoryProfile)
      try {
        const { toolApprovals } = await nativeToolService.buildMode3NativeTools(brokerFabricContext({
          abortSignal: invalid === 'missing_stop' ? undefined : controller.signal
        }))
        expect(await toolApprovals.native_batshit_tool_use({ ref: `fabric:${settingsMemoryProfile.controlId}`, input,
          abortSignal: new AbortController().signal })).toBeUndefined()
        expect(profile).not.toHaveBeenCalled()
      } finally { profile.mockRestore() }
    })
  }

  it('SA-122: valid live memory input retains normal API consent and dry run stays click-free', async () => {
    const profile = vi.spyOn(fabricRegistry, 'resolveControlRiskProfile').mockResolvedValue(settingsMemoryProfile)
    try {
      const { toolApprovals } = await nativeToolService.buildMode3NativeTools(brokerFabricContext({ abortSignal: new AbortController().signal }))
      const input = { ref: `fabric:${settingsMemoryProfile.controlId}`, input: settingsMemoryInput() }
      expect(await toolApprovals.native_batshit_tool_use(input)).toBe('user-approval')
      profile.mockClear()
      expect(await toolApprovals.native_batshit_tool_use({ ...input, dryRun: true })).toBeUndefined()
      expect(profile).not.toHaveBeenCalled()
    } finally { profile.mockRestore() }
  })

  it('SA-122: Stop during the real API profile await prevents a consent card', async () => {
    const controller = new AbortController()
    const profile = vi.spyOn(fabricRegistry, 'resolveControlRiskProfile').mockImplementation(async () => {
      controller.abort()
      return settingsMemoryProfile
    })
    try {
      const { toolApprovals } = await nativeToolService.buildMode3NativeTools(brokerFabricContext({ abortSignal: controller.signal }))
      expect(await toolApprovals.native_batshit_tool_use({ ref: `fabric:${settingsMemoryProfile.controlId}`, input: settingsMemoryInput() })).toBeUndefined()
      expect(profile).toHaveBeenCalledTimes(1)
    } finally { profile.mockRestore() }
  })

  it('SA-122: an approved API resume forwards the exact grant and SDK Stop to fixed execution', async () => {
    const controller = new AbortController()
    const grant = { kind: 'sdk' as const, approvalId: 'apr_settings_click', toolCallId: 'toolu_settings' }
    const execute = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({ success: true,
      controlId: settingsMemoryProfile.controlId, dryRun: false, riskLevel: 'confirm', status: 'published', result: { saved: 'confirmed' } })
    try {
      const { tools } = await nativeToolService.buildMode3NativeTools(brokerFabricContext({ abortSignal: controller.signal,
        controlApprovals: { approved: { toolu_settings: grant } } }))
      await tools.native_batshit_tool_use.execute({ ref: `fabric:${settingsMemoryProfile.controlId}`, input: settingsMemoryInput() },
        { toolCallId: 'toolu_settings', abortSignal: controller.signal })
      expect(execute).toHaveBeenCalledTimes(1)
      expect(execute.mock.calls[0][0].approval).toEqual(grant)
      expect(execute.mock.calls[0][0].abortSignal).toBe(controller.signal)
    } finally { execute.mockRestore() }
  })

  it('BL-1290: an API strict control receives exactly the model input while the server holds the message id', async () => {
    const execute = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({ success: true,
      controlId: settingsMemoryProfile.controlId, dryRun: false, riskLevel: 'confirm', status: 'published', result: { saved: 'confirmed' } })
    try {
      const { tools } = await nativeToolService.buildMode3NativeTools(brokerFabricContext({ abortSignal: new AbortController().signal, messageId: 'server-reply' }))
      const input = settingsMemoryInput()
      // A model's own top-level id beside the call is plumbing it may not set.
      await tools.native_batshit_tool_use.execute({ ref: `fabric:${settingsMemoryProfile.controlId}`, input, messageId: 'forged-reply' } as any,
        { toolCallId: 'toolu_bl1290', abortSignal: new AbortController().signal })
      expect(execute).toHaveBeenCalledTimes(1)
      expect(execute.mock.calls[0][0].input).toEqual(input)
    } finally { execute.mockRestore() }
  })

  it('BL-1290: the server message id, never a forged one, reaches the zip checkpoint owner', async () => {
    const zip = await import('../fetchZipForModel')
    const fetchZip = vi.spyOn(zip, 'fetchZipForModel').mockResolvedValue({ found: false } as any)
    try {
      const { tools } = await nativeToolService.buildMode3NativeTools(brokerFabricContext({ messageId: 'server-reply' }))
      await tools.native_batshit_tool_use.execute({ ref: 'fabric:sys.zip.fetch', input: { zipId: 'zip-bl1290' }, messageId: 'forged-reply' } as any)
      expect(fetchZip).toHaveBeenCalledTimes(1)
      expect(fetchZip.mock.calls[0][0]).toMatchObject({ messageId: 'server-reply', sessionId: 'session-approvals', agentId: 'agent-1' })
      expect(fetchZip.mock.calls[0][1]).toMatchObject({ zipId: 'zip-bl1290' })
    } finally { fetchZip.mockRestore() }
  })

  it('SA-122: cancellation refusal remains policy in native automation output', () => {
    expect(mapControlUseErrorToNativeAutomationErrorCode('CONTROL_CANCELLATION_REQUIRED')).toBe('POLICY_BLOCKED')
  })

  it('SA-116: the SDK policy pauses a risky control before execute runs', async () => {
    const profileSpy = vi
      .spyOn(fabricRegistry, 'resolveControlRiskProfile')
      .mockResolvedValue({
        controlId: 'sys.artifact.rollback',
        controlTitle: 'Roll Back Artifact',
        riskLevel: 'confirm',
        scopeKey: null
      } as any)

    const { toolApprovals } = await nativeToolService.buildMode3NativeTools(
      brokerFabricContext() as any
    )
    const policy = (toolApprovals as any).native_batshit_tool_use
    expect(policy).toBeTruthy()

    await expect(
      policy({
        ref: 'fabric:sys.artifact.rollback',
        input: { artifactId: 'artifact_123', targetVersion: 1 }
      })
    ).resolves.toBe('user-approval')

    profileSpy.mockRestore()
  })

  it('SA-116 F-P1-2: a dry run never pauses the SDK', async () => {
    // The server-side half of F-P1-2 moved `dryRun` above the gate. Without this half the
    // SDK still pauses BEFORE `execute`, so the dry run costs a card and a turn anyway.
    const profileSpy = vi
      .spyOn(fabricRegistry, 'resolveControlRiskProfile')
      .mockResolvedValue({
        controlId: 'sys.artifact.rollback',
        controlTitle: 'Roll Back Artifact',
        riskLevel: 'confirm',
        scopeKey: null
      } as any)

    const { toolApprovals } = await nativeToolService.buildMode3NativeTools(
      brokerFabricContext() as any
    )
    const policy = (toolApprovals as any).native_batshit_tool_use

    await expect(
      policy({
        ref: 'fabric:sys.artifact.rollback',
        input: { artifactId: 'artifact_123', targetVersion: 1 },
        dryRun: true
      })
    ).resolves.toBeUndefined()
    expect(profileSpy).not.toHaveBeenCalled()

    profileSpy.mockRestore()
  })

  it('SA-116 AMD-116-02: a control outside the actor scope never raises a card', async () => {
    // Measured in P0: the user approved a control the actor could not use, and `useControl`
    // then answered OUT_OF_SCOPE — a click and a turn spent on a call that could never run.
    const profileSpy = vi.spyOn(fabricRegistry, 'resolveControlRiskProfile')

    const { toolApprovals } = await nativeToolService.buildMode3NativeTools(
      brokerFabricContext() as any
    )
    const policy = (toolApprovals as any).native_batshit_tool_use

    // `sys.memory.*` is not in the API broker's allowed control ids for this agent.
    await expect(
      policy({ ref: 'fabric:sys.memory.delete', input: { memory_id: 'mem_1' } })
    ).resolves.toBeUndefined()
    expect(profileSpy).not.toHaveBeenCalled()

    profileSpy.mockRestore()
  })

  it('SA-116: a safe control never pauses', async () => {
    const profileSpy = vi
      .spyOn(fabricRegistry, 'resolveControlRiskProfile')
      .mockResolvedValue(null)

    const { toolApprovals } = await nativeToolService.buildMode3NativeTools(
      brokerFabricContext() as any
    )
    const policy = (toolApprovals as any).native_batshit_tool_use

    await expect(
      policy({ ref: 'fabric:sys.artifact.create', input: { name: 'Demo' } })
    ).resolves.toBeUndefined()

    profileSpy.mockRestore()
  })

  it('SA-116 DL-116-10: a group member run registers no risk policy at all', async () => {
    const { toolApprovals } = await nativeToolService.buildMode3NativeTools(
      brokerFabricContext({ groupMemberRun: true }) as any
    )
    expect((toolApprovals as any).native_batshit_tool_use).toBeUndefined()
  })

  it('SA-116 DL-116-05: the resume hands useControl the approval the user clicked', async () => {
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({
      success: true,
      controlId: 'sys.artifact.rollback',
      result: { ok: true }
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools(
      brokerFabricContext({
        controlApprovals: {
          approved: {
            toolu_013Y: { kind: 'sdk', approvalId: 'apr_click', toolCallId: 'toolu_013Y' }
          }
        }
      }) as any
    )
    const brokerUse = (tools as any).native_batshit_tool_use

    const result = await brokerUse.execute(
      {
        ref: 'fabric:sys.artifact.rollback',
        input: { artifactId: 'artifact_123', targetVersion: 1 }
      } as any,
      { toolCallId: 'toolu_013Y' }
    )

    expect(result.success).toBe(true)
    const call = useControlSpy.mock.calls.at(-1)?.[0] as any
    expect(call.approval).toEqual({
      kind: 'sdk',
      approvalId: 'apr_click',
      toolCallId: 'toolu_013Y'
    })

    useControlSpy.mockRestore()
  })

  it('SA-116: a call the user denied is refused without raising a second card', async () => {
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl')

    const { tools } = await nativeToolService.buildMode3NativeTools(
      brokerFabricContext({
        controlApprovals: {
          denied: { toolu_denied: { controlTitle: 'Roll Back Artifact' } }
        }
      }) as any
    )
    const brokerUse = (tools as any).native_batshit_tool_use

    const result = await brokerUse.execute(
      {
        ref: 'fabric:sys.artifact.rollback',
        input: { artifactId: 'artifact_123', targetVersion: 1 }
      } as any,
      { toolCallId: 'toolu_denied' }
    )

    expect(result.success).toBe(false)
    expect(result.code).toBe('CONTROL_RISK_DENIED')
    expect(String(result.error)).toContain('Roll Back Artifact')
    expect(useControlSpy).not.toHaveBeenCalled()

    useControlSpy.mockRestore()
  })

  it('SA-116 F-P1-3: the approval hint tells the model to stop, never to retry with a flag', async () => {
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValueOnce({
      success: false,
      controlId: 'sys.voice.engine.complete_local_setup',
      error: {
        code: 'CONTROL_RISK_REQUIRES_APPROVAL',
        message: 'Batshit paused it and asked the user to approve it.',
        details: { approvalId: 'apr_abc', controlTitle: 'Complete Local Setup' }
      }
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools(
      brokerFabricContext({ sessionId: 'session-voice-local-setup' }) as any
    )
    const brokerUse = (tools as any).native_batshit_tool_use

    const paused = await brokerUse.execute({
      ref: 'fabric:sys.voice.engine.complete_local_setup',
      input: { engineId: 'chatterbox-local' }
    } as any)
    const modelOutput = await brokerUse.toModelOutput({ output: paused })
    const text = String(modelOutput.value)

    // The old sentence sat directly under "Do not retry it yourself" — two contradictory
    // instructions in one tool result, and once a card exists the model loops on it.
    expect(text).not.toContain('allowRisky: true')
    expect(text).not.toContain('retry_payload')
    expect(text).toContain("for the user's approval (approval apr_abc)")
    expect(text).toContain('Do not retry it yourself.')
    expect(text).toContain('Never pass allowRisky — it is ignored.')
    // The voice-setup addendum survives: it keeps the helper owning the whole install.
    expect(text).toContain(
      'Do not switch to sys.voice.engine.register / update / health_check / enable or ad-hoc bash'
    )

    useControlSpy.mockRestore()
  })

  it('native_comfyui_object_info resolves backend-aware alias targets in docker_sandbox', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          KSampler: { input: { required: { steps: ['INT', { default: 20 }] } } },
          CLIPTextEncode: { input: { required: { text: ['STRING', {}] } } }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ) as any
    )

    const result = await nativeToolService.nativeComfyUiObjectInfo({
      backend: 'docker_sandbox',
      baseUrl: 'comfyui_api_desktop'
    } as any)

    expect(result.success).toBe(true)
    expect(result.baseUrl).toBe('http://host.docker.internal:8000')
    expect(result.objectInfoUrl).toBe('http://host.docker.internal:8000/object_info')
    expect(result.nodeCount).toBe(2)
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://host.docker.internal:8000/object_info',
      expect.objectContaining({
        headers: expect.objectContaining({ Accept: 'application/json' })
      })
    )

    fetchSpy.mockRestore()
  })

  it('native_comfyui_object_info falls back to loopback host when docker alias is unreachable', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const asString = String(url)
      if (asString.includes('host.docker.internal')) {
        throw new TypeError('fetch failed')
      }
      return new Response(
        JSON.stringify({
          KSampler: { input: { required: { steps: ['INT', { default: 20 }] } } }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ) as any
    })

    const result = await nativeToolService.nativeComfyUiObjectInfo({
      backend: 'docker_sandbox',
      baseUrl: 'comfyui_api_desktop'
    } as any)

    expect(result.success).toBe(true)
    expect(result.baseUrl).toBe('http://127.0.0.1:8000')
    expect(result.objectInfoUrl).toBe('http://127.0.0.1:8000/object_info')
    expect(Array.isArray(result.attempts)).toBe(true)
    expect(result.attempts.length).toBeGreaterThanOrEqual(2)
    expect(result.attempts[0].objectInfoUrl).toBe('http://host.docker.internal:8000/object_info')
    expect(result.attempts[0].success).toBe(false)
    expect(String(result.attempts[0].error || '')).toMatch(/request failed/i)
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://host.docker.internal:8000/object_info',
      expect.objectContaining({
        headers: expect.objectContaining({ Accept: 'application/json' })
      })
    )
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/object_info',
      expect.objectContaining({
        headers: expect.objectContaining({ Accept: 'application/json' })
      })
    )

    fetchSpy.mockRestore()
  })

  it('native_comfyui_object_info returns filtered schema and missing class types', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          KSampler: { input: { required: { steps: ['INT', { default: 20 }] } } },
          CLIPTextEncode: { input: { required: { text: ['STRING', {}] } } }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ) as any
    )

    const result = await nativeToolService.nativeComfyUiObjectInfo({
      backend: 'local',
      baseUrl: 'comfyui_api_desktop',
      includeSchema: true,
      classTypes: ['KSampler', 'MissingNode']
    } as any)

    expect(result.success).toBe(true)
    expect(result.schema).toHaveProperty('KSampler')
    expect(result.schema).not.toHaveProperty('CLIPTextEncode')
    expect(result.missingClassTypes).toEqual(['MissingNode'])

    fetchSpy.mockRestore()
  })

  it('native_comfyui_object_info falls back from desktop alias to standalone alias', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const asString = String(url)
      if (asString.includes(':8000/object_info')) {
        return new Response('not found', { status: 404 }) as any
      }
      return new Response(
        JSON.stringify({
          KSampler: { input: { required: { steps: ['INT', { default: 20 }] } } }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ) as any
    })

    const result = await nativeToolService.nativeComfyUiObjectInfo({
      backend: 'docker_sandbox'
    } as any)

    expect(result.success).toBe(true)
    expect(result.baseUrl).toBe('http://host.docker.internal:8188')
    expect(Array.isArray(result.attempts)).toBe(true)
    expect(result.attempts.length).toBeGreaterThanOrEqual(4)
    expect(result.attempts[0].status).toBe(404)
    expect(result.attempts.some((attempt: any) => attempt.objectInfoUrl === 'http://127.0.0.1:8000/object_info')).toBe(true)
    expect(result.attempts.some((attempt: any) => attempt.objectInfoUrl === 'http://localhost:8000/object_info')).toBe(true)
    expect(result.attempts.some((attempt: any) => attempt.objectInfoUrl === 'http://host.docker.internal:8188/object_info' && attempt.success === true)).toBe(true)

    fetchSpy.mockRestore()
  })

  it('native_comfyui_object_info rejects invalid base URL input with deterministic error', async () => {
    const result = await nativeToolService.nativeComfyUiObjectInfo({
      backend: 'local',
      baseUrl: 'totally-not-a-url'
    } as any)

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('INVALID_INPUT')
  })

  it('native_comfyui_workflows lists saved workflows via userdata endpoint', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(['z-image.json', 'image_qwen_Image_2512.json']), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      }) as any
    )

    const result = await nativeToolService.nativeComfyUiWorkflows({
      backend: 'local',
      action: 'list',
      baseUrl: 'comfyui_api_desktop'
    } as any)

    expect(result.success).toBe(true)
    expect(result.action).toBe('list')
    expect(result.baseUrl).toBe('http://127.0.0.1:8000')
    expect(result.workflows).toEqual(['image_qwen_Image_2512.json', 'z-image.json'])
    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/userdata?dir=workflows',
      expect.objectContaining({
        headers: expect.objectContaining({ Accept: 'application/json' })
      })
    )

    fetchSpy.mockRestore()
  })

  it('native_comfyui_workflows fetches workflow JSON with userdata fallback variants', async () => {
    const workflowPayload = {
      id: 'wf_1',
      nodes: [
        { id: 11, type: 'KSampler' },
        { id: 12, type: 'LoraLoader' }
      ]
    }

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
      const asString = String(url)
      if (asString === 'http://127.0.0.1:8000/userdata/workflows%2Fz-image.json') {
        return new Response('not found', { status: 404 }) as any
      }
      if (asString === 'http://127.0.0.1:8000/api/userdata/workflows%2Fz-image.json') {
        return new Response(JSON.stringify(workflowPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }) as any
      }
      return new Response('not found', { status: 404 }) as any
    })

    const result = await nativeToolService.nativeComfyUiWorkflows({
      backend: 'local',
      action: 'get',
      baseUrl: 'comfyui_api_desktop',
      workflowName: 'z-image.json',
      includeWorkflow: true
    } as any)

    expect(result.success).toBe(true)
    expect(result.action).toBe('get')
    expect(result.workflowName).toBe('z-image.json')
    expect(result.workflowFormat).toBe('ui')
    expect(result.workflowNodeCount).toBe(2)
    expect(result.workflow).toEqual(workflowPayload)
    expect(Array.isArray(result.attempts)).toBe(true)
    expect(result.attempts[0].requestUrl).toBe('http://127.0.0.1:8000/userdata/workflows%2Fz-image.json')
    expect(result.attempts[0].status).toBe(404)
    expect(result.attempts[1].requestUrl).toBe('http://127.0.0.1:8000/api/userdata/workflows%2Fz-image.json')
    expect(result.attempts[1].success).toBe(true)

    fetchSpy.mockRestore()
  })

  it('native_comfyui_workflows requires workflowName when action=get', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }) as any
    )

    const result = await nativeToolService.nativeComfyUiWorkflows({
      backend: 'local',
      action: 'get',
      baseUrl: 'comfyui_api_desktop'
    } as any)

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('INVALID_INPUT')
    expect(fetchSpy).not.toHaveBeenCalled()

    fetchSpy.mockRestore()
  })

  it('native Agent Browser find returns native command catalog with runtime probe', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      return {
        command: 'agent-browser',
        args,
        stdout: '',
        stderr: 'unexpected',
        exitCode: 1,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserFind({
      userId: 'josh',
      query: 'open',
      limit: 3
    })

    expect(result.available).toBe(true)
    expect(result.supportLevel).toBe('native-cli')
    expect(result.runtime?.version).toContain('0.3.0')
    expect(result.totalMatches).toBeGreaterThan(0)
    expect(Array.isArray(result.results)).toBe(true)
    expect(result.results[0]?.toolName).toBe('open')
    expect(runner).toHaveBeenCalled()
  })

  it('reports the pinned Agent Browser runtime metadata in admin status', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.9.2',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      return {
        command: 'agent-browser',
        args,
        stdout: '',
        stderr: 'unexpected',
        exitCode: 1,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const status = await nativeToolService.getAgentBrowserRuntimeStatus()

    expect(status.installed).toBe(true)
    expect(status.version).toBe('0.9.2')
    expect(status.testedVersion).toBe('0.37.1')
    expect(status.packageSpec).toBe('agent-browser@0.37.1')
    expect(status.packageTarballUrl).toContain('agent-browser-0.37.1.tgz')
    expect(status.packageIntegrity).toMatch(/^sha512-/)
    expect(status.runtimeMatchesTestedVersion).toBe(false)
    expect(String(status.reason || '')).toMatch(/tested runtime 0.37.1/i)
  })

  it('reports Agent Browser as a Docker sidecar when sidecar health is reachable', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    const runner = vi.fn()
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        expect(String(input)).toBe('http://agent-browser.test/health')
        return Response.json({
          ok: true,
          service: 'batshit-agent-browser-sidecar',
          mode: 'docker-sidecar',
          version: 'agent-browser 0.37.1',
          sidecarRevision: 4
        })
      })
    )

    const status = await nativeToolService.getAgentBrowserRuntimeStatus()

    expect(status.installed).toBe(true)
    expect(status.supported).toBe(true)
    expect(status.dockerUnsupported).toBe(false)
    expect(status.supportLevel).toBe('docker-sidecar')
    expect(status.installScope).toBe('docker-sidecar')
    expect(status.command).toBe('agent-browser')
    expect(status.version).toBe('0.37.1')
    expect(status.runtimeMatchesTestedVersion).toBe(true)
    expect(runner).not.toHaveBeenCalled()
  })

  // BL-16: a Docker sidecar older than revision 2 is never handed a Stop (it would run the command
  // on), so a Stop waits for its command. Admin says so; the status carries the fact.
  it('tells Admin when the running Docker sidecar predates Stop support (BL-16)', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    nativeToolService.__setAgentBrowserCliRunnerForTests(vi.fn())
    let health: Response | (() => never) = Response.json({ ok: true, version: 'agent-browser 0.37.1' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (typeof health === 'function') return health()
        return health.clone()
      })
    )

    // Built before revision 2: it reports no `sidecarRevision`.
    expect(await nativeToolService.getAgentBrowserRuntimeStatus()).toMatchObject({
      installed: true,
      sidecarRevision: null,
      sidecarHearsStop: false
    })

    health = Response.json({ ok: true, version: 'agent-browser 0.37.1', sidecarRevision: 2 })
    expect(await nativeToolService.getAgentBrowserRuntimeStatus()).toMatchObject({
      sidecarRevision: 2,
      sidecarHearsStop: true
    })

    // Not running: nothing to say about its Stop.
    health = () => {
      throw new Error('connect ECONNREFUSED')
    }
    expect(await nativeToolService.getAgentBrowserRuntimeStatus()).toMatchObject({
      installed: false,
      sidecarRevision: null,
      sidecarHearsStop: null
    })
  })

  it('blocks Agent Browser install and uninstall in Docker', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          ok: true,
          service: 'batshit-agent-browser-sidecar',
          mode: 'docker-sidecar',
          version: 'agent-browser 0.37.1',
          sidecarRevision: 4
        })
      )
    )

    const install = await nativeToolService.installAgentBrowserRuntime()
    const uninstall = await nativeToolService.uninstallAgentBrowserRuntime()

    expect(install).toMatchObject({
      installed: true,
      supported: true,
      dockerUnsupported: true,
      run: null
    })
    expect(uninstall).toMatchObject({
      uninstalled: false,
      installed: true,
      supported: true,
      dockerUnsupported: true,
      run: null
    })
  })

  it('returns a Docker Agent Browser catalog when the sidecar is stopped', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    const runner = vi.fn()
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('sidecar offline')
      })
    )

    const result = await nativeToolService.nativeAgentBrowserFind({
      userId: 'josh',
      query: 'open',
      limit: 3
    })

    expect(result.available).toBe(false)
    expect(result.supported).toBe(true)
    expect(result.dockerUnsupported).toBe(false)
    expect(result.supportLevel).toBe('docker-sidecar')
    expect(result.reason).toMatch(/sidecar is not reachable/i)
    expect(result.results.map((entry: any) => entry.toolName)).toContain('open')
    expect(runner).not.toHaveBeenCalled()
  })

  it('routes Agent Browser use through the Docker sidecar', async () => {
    toolOperationalMocks.read.mockResolvedValue({ ...resolveToolOperationalSettings(null), agentBrowser: {
      liveViewEnabled: true, runtimeMode: 'chrome-cdp', cdpPort: 9222, provider: 'local',
      executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', extraFlags: [], timeoutMs: 45000
    } })
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_TOKEN = 'sidecar-token'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_TOKEN = 'sidecar-token'
    const runner = vi.fn()
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === 'http://agent-browser.test/health') {
        return Response.json({
          ok: true,
          service: 'batshit-agent-browser-sidecar',
          mode: 'docker-sidecar',
          version: 'agent-browser 0.37.1',
          sidecarRevision: 4
        })
      }
      if (url === 'http://agent-browser.test/v1/run') {
        expect((init?.headers as Record<string, string>)?.authorization).toBe('Bearer sidecar-token')
        const body = JSON.parse(String(init?.body || '{}'))
        expect(body.args).toEqual(['--json', 'open', 'http://host.docker.internal:5620/'])
        const stdout = JSON.stringify({ success: true, data: { url: 'http://host.docker.internal:5620/' } })
        const capture = createCommandModelCapture()
        capture.appendStdout(stdout)
        return Response.json({
          ok: true,
          sidecarRevision: 4,
          run: {
            command: 'agent-browser',
            args: body.args,
            stdout,
            stderr: '',
            exitCode: 0,
            signal: null,
            timedOut: false,
            durationMs: 25,
            truncated: false
          },
          modelCapture: capture.finish({ exitCode: 0 })
        })
      }
      throw new Error(`Unexpected fetch ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'open',
      params: { url: 'http://localhost:5620', headed: true }
    })

    expect(result.success).toBe(true)
    expect(getCommandModelCapture(result)?.text).toContain('host.docker.internal:5620')
    expect(JSON.stringify(result)).not.toContain('modelCapture')
    expect(result.supportLevel).toBe('docker-sidecar')
    expect(result.runtime?.dockerSidecar).toMatchObject({
      headedDisabled: true,
      executablePathIgnored: true,
      urlRewrite: {
        originalUrl: 'http://localhost:5620',
        sidecarUrl: 'http://host.docker.internal:5620/'
      }
    })
    expect(runner).not.toHaveBeenCalled()
  })

  it('fails loudly when a revision-4 sidecar omits the private command capture', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/health')) {
        return Response.json({ ok: true, version: 'agent-browser 0.37.1', sidecarRevision: 4 })
      }
      return Response.json({
        ok: true, sidecarRevision: 4,
        run: { command: 'agent-browser', args: [], stdout: 'visible only', stderr: '',
          exitCode: 0, signal: null, timedOut: false, durationMs: 1, truncated: false }
      })
    }))

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh', toolName: 'get title', params: {}
    } as any)
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/invalid command-output capture/i)
    expect(JSON.stringify(result)).not.toContain('visible only')
  })

  /**
   * A Stop reaches an Agent Browser call in Docker (2026-09-18, the sweep's second round). The
   * Revision 4 keeps the Stop contract and adds exact model-output capture. Older sidecars
   * remain visible in Admin but cannot execute a command whose missing tail would be lost.
   */
  describe('a Stop and the Docker Agent Browser sidecar', () => {
    function useDockerSidecar() {
      nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
      nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
      process.env.BATSHIT_CONTAINERIZED = '1'
      process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    }

    function sidecarFetch(options: { revision?: number; runMs?: number }) {
      const runSignals: Array<AbortSignal | undefined> = []
      const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === 'http://agent-browser.test/health') {
          return Response.json({
            ok: true,
            service: 'batshit-agent-browser-sidecar',
            mode: 'docker-sidecar',
            version: 'agent-browser 0.37.1',
            sidecarRevision: options.revision ?? 4
          })
        }
        if (url === 'http://agent-browser.test/v1/run') {
          const signal = init?.signal ?? undefined
          runSignals.push(signal)
          return await new Promise<Response>((resolve, reject) => {
            const answer = setTimeout(
              () =>
                resolve(
                  Response.json({
                    ok: true,
                    sidecarRevision: options.revision ?? 4,
                    run: { command: 'agent-browser', args: [], stdout: '{"success":true,"data":{"title":"Example"}}', stderr: '', exitCode: 0, signal: null, timedOut: false, durationMs: options.runMs ?? 50, truncated: false },
                    modelCapture: (() => {
                      const capture = createCommandModelCapture()
                      capture.appendStdout('{"success":true,"data":{"title":"Example"}}')
                      return capture.finish({ exitCode: 0 })
                    })()
                  })
                ),
              options.runMs ?? 50
            )
            signal?.addEventListener('abort', () => {
              clearTimeout(answer)
              reject(new DOMException('The operation was aborted.', 'AbortError'))
            })
          })
        }
        throw new Error(`Unexpected fetch ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)
      return { fetchMock, runSignals }
    }

    it('hands the Stop to a revision-4 sidecar that ends its run when Batshit goes', async () => {
      useDockerSidecar()
      const { runSignals } = sidecarFetch({ revision: 4, runMs: 5_000 })
      const stop = new AbortController()
      setTimeout(() => stop.abort('user'), 100)
      const started = Date.now()

      const result = await nativeToolService.nativeAgentBrowserUse({
        userId: 'josh',
        toolName: 'get title',
        params: {},
        abortSignal: stop.signal
      } as any)

      expect(Date.now() - started).toBeLessThan(1_000)
      expect(runSignals[0]).toBe(stop.signal)
      expect(result).toMatchObject({ success: false, stopped: true, reason: 'The command was stopped.' })
    })

    it('refuses an older sidecar before sending any command', async () => {
      useDockerSidecar()
      const { runSignals } = sidecarFetch({ revision: 3, runMs: 300 })

      const result = await nativeToolService.nativeAgentBrowserUse({
        userId: 'josh',
        toolName: 'get title',
        params: {}
      } as any)

      expect(runSignals).toEqual([])
      expect(result).toMatchObject({ success: false, supportLevel: 'docker-sidecar' })
      expect(result.error).toMatch(/rebuild.*sidecar/i)
    })

    it('never sends a call a Stop reached first, whatever the sidecar', async () => {
      useDockerSidecar()
      const { fetchMock } = sidecarFetch({})
      const stop = new AbortController()
      stop.abort('user')

      const result = await nativeToolService.nativeAgentBrowserUse({
        userId: 'josh',
        toolName: 'get title',
        params: {},
        abortSignal: stop.signal
      } as any)

      expect(result).toMatchObject({ success: false, stopped: true })
      expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain('http://agent-browser.test/v1/run')
    })
  })

  it('blocks Agent Browser bash commands in Docker with Agent Browser wording', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_CONTAINERIZED = '1'

    const result = await nativeToolService.nativeBashExecute({
      command: 'agent-browser open https://example.com',
      accessMode: 'dangerous',
      backend: 'docker_sandbox',
      agentBrowserSettings: {
        enabled: true
      }
    })

    expect(result.success).toBe(false)
    expect(result.errorCode).toBe('BACKEND_UNAVAILABLE')
    expect(result.agentBrowser).toMatchObject({
      dockerUnsupported: false,
      supported: true,
      supportLevel: 'docker-sidecar',
      rawBashUnsupported: true
    })
    expect(result.reason).toMatch(/Agent Browser tools/i)
  })

  it('native Agent Browser find supports natural-language query tokens', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      return {
        command: 'agent-browser',
        args,
        stdout: '',
        stderr: 'unexpected',
        exitCode: 1,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserFind({
      userId: 'josh',
      query: 'screenshot command',
      limit: 5
    })

    expect(result.available).toBe(true)
    expect(result.totalMatches).toBeGreaterThan(0)
    expect(Array.isArray(result.results)).toBe(true)
    expect(result.results.map((entry: any) => entry.toolName)).toContain('screenshot')
  })

  it('native Agent Browser use executes CLI command with normalized params', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      return {
        command: 'agent-browser',
        args,
        stdout: JSON.stringify({
          success: true,
          data: {
            ok: true
          }
        }),
        stderr: '',
        exitCode: 0,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'get title',
      params: {}
    })

    expect(result.success).toBe(true)
    expect(result.toolName).toBe('get_title')
    expect(result.result?.ok).toBe(true)

    const executeCall = runner.mock.calls[1]?.[0]
    expect(executeCall.command).toBe('agent-browser')
    expect(executeCall.args).toEqual(['--headed', '--json', 'get', 'title'])
  })

  it('native Agent Browser open prepares live preview by closing stale default session first', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.9.2',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'close') {
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({ success: true, data: { closed: true }, error: null }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'open') {
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({
            success: true,
            data: { title: 'Example Domain', url: 'https://example.com/' },
            error: null
          }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      throw new Error(`unexpected args: ${JSON.stringify(args)}`)
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'open',
      params: { url: 'https://example.com', liveView: true }
    })

    expect(result.success).toBe(true)
    expect(result.toolName).toBe('open')
    expect(result.bootstrap?.attempted).toBe(false)
    expect(result.livePreviewPreparation?.attempted).toBe(true)
    expect(result.livePreviewPreparation?.succeeded).toBe(true)

    const argCalls = runner.mock.calls.map((call) => call[0]?.args)
    expect(argCalls).toContainEqual(['--headed', '--json', 'close'])
    expect(argCalls).toContainEqual(['--headed', '--json', 'open', 'https://example.com'])
  })

  it('native Agent Browser use auto-bootstraps with close + tab new when browser is not launched', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.9.2',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'close') {
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({ success: true, data: { closed: true }, error: null }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'tab' && args[3] === 'new') {
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({ success: true, data: { index: 0, total: 1 }, error: null }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'open') {
        const openCallCount =
          runner.mock.calls.filter((call) => Array.isArray(call[0]?.args) && call[0].args[2] === 'open').length

        if (openCallCount <= 2) {
          return {
            command: 'agent-browser',
            args,
            stdout: JSON.stringify({
              success: false,
              data: null,
              error: 'Browser not launched. Call launch first.'
            }),
            stderr: '',
            exitCode: 1,
            signal: null,
            timedOut: false,
            durationMs: 5,
            truncated: false
          }
        }

        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({
            success: true,
            data: { title: 'Example Domain', url: 'https://example.com/' },
            error: null
          }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      throw new Error(`unexpected args: ${JSON.stringify(args)}`)
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'open',
      params: { url: 'https://example.com' }
    })

    expect(result.success).toBe(true)
    expect(result.toolName).toBe('open')
    expect(result.bootstrap?.attempted).toBe(true)
    expect(result.bootstrap?.succeeded).toBe(true)

    const argCalls = runner.mock.calls.map((call) => call[0]?.args)
    expect(argCalls).toContainEqual(['--headed', '--json', 'close'])
    expect(argCalls).toContainEqual(['--headed', '--json', 'tab', 'new'])
    expect(
      argCalls.filter((args) => Array.isArray(args) && args[2] === 'open' && args[3] === 'https://example.com').length
    ).toBe(3)
  })

  it('native Agent Browser use auto-recovers from closed browser context errors', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.9.2',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'close') {
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({ success: true, data: { closed: true }, error: null }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'open') {
        const isRetry =
          runner.mock.calls.filter((call) => Array.isArray(call[0]?.args) && call[0].args[2] === 'open').length >
          1
        if (!isRetry) {
          return {
            command: 'agent-browser',
            args,
            stdout: JSON.stringify({
              success: false,
              data: null,
              error: 'browserContext.newPage: Target page, context or browser has been closed'
            }),
            stderr: '',
            exitCode: 1,
            signal: null,
            timedOut: false,
            durationMs: 5,
            truncated: false
          }
        }

        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({
            success: true,
            data: { title: 'Example Domain', url: 'https://example.com/' },
            error: null
          }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      throw new Error(`unexpected args: ${JSON.stringify(args)}`)
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'open',
      params: { url: 'https://example.com' }
    })

    expect(result.success).toBe(true)
    expect(result.toolName).toBe('open')
    expect(result.bootstrap?.attempted).toBe(true)
    expect(result.bootstrap?.succeeded).toBe(true)

    const argCalls = runner.mock.calls.map((call) => call[0]?.args)
    expect(argCalls).toContainEqual(['--headed', '--json', 'close'])
    expect(argCalls).toContainEqual(['--headed', '--json', 'open', 'https://example.com'])
  })

  it('native Agent Browser tab_new auto-bootstraps by closing stale session when needed', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.9.2',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'tab' && args[3] === 'new') {
        const isRetry =
          runner.mock.calls.filter((call) => Array.isArray(call[0]?.args) && call[0].args[2] === 'tab' && call[0].args[3] === 'new').length >
          1
        if (!isRetry) {
          return {
            command: 'agent-browser',
            args,
            stdout: JSON.stringify({
              success: false,
              data: null,
              error: 'browserContext.newPage: Target page, context or browser has been closed'
            }),
            stderr: '',
            exitCode: 1,
            signal: null,
            timedOut: false,
            durationMs: 5,
            truncated: false
          }
        }

        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({
            success: true,
            data: { index: 0, total: 1 },
            error: null
          }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'close') {
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({ success: true, data: { closed: true }, error: null }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      throw new Error(`unexpected args: ${JSON.stringify(args)}`)
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'tab_new',
      params: {}
    })

    expect(result.success).toBe(true)
    expect(result.toolName).toBe('tab_new')
    expect(result.bootstrap?.attempted).toBe(true)
    expect(result.bootstrap?.succeeded).toBe(true)

    const argCalls = runner.mock.calls.map((call) => call[0]?.args)
    expect(argCalls).toContainEqual(['--headed', '--json', 'close'])
    expect(
      argCalls.filter((args) => Array.isArray(args) && args[2] === 'tab' && args[3] === 'new').length
    ).toBe(2)
  })

  it('native Agent Browser launch alias maps to tab_new for CLI compatibility', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.9.2',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'tab' && args[3] === 'new') {
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({
            success: true,
            data: { index: 0, total: 1 },
            error: null
          }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      throw new Error(`unexpected args: ${JSON.stringify(args)}`)
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'launch',
      params: {}
    })

    expect(result.success).toBe(true)
    expect(result.toolName).toBe('tab_new')

    const argCalls = runner.mock.calls.map((call) => call[0]?.args)
    expect(argCalls).toContainEqual(['--headed', '--json', 'tab', 'new'])
  })

  it('native Agent Browser screenshot generates a default output path when none is provided', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'wait') {
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({
            success: true,
            data: {
              waitedMs: Number(args[3] ?? 0)
            }
          }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      return {
        command: 'agent-browser',
        args,
        stdout: JSON.stringify({
          success: true,
          data: {
            path: '/tmp/screenshot.png'
          }
        }),
        stderr: '',
        exitCode: 0,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'screenshot',
      params: {}
    })

    expect(result.success).toBe(true)
    expect(result.toolName).toBe('screenshot')
    expect(result.preScreenshotWait?.attempted).toBe(true)
    expect(result.preScreenshotWait?.success).toBe(true)
    expect(result.preScreenshotWait?.waitMs).toBe(1500)

    const waitCall = runner.mock.calls
      .map((call) => call[0])
      .find((call) => Array.isArray(call.args) && call.args[2] === 'wait')
    expect(waitCall?.args).toEqual(['--headed', '--json', 'wait', '1500'])

    const executeCall = runner.mock.calls
      .map((call) => call[0])
      .find((call) => Array.isArray(call.args) && call.args[2] === 'screenshot')
    expect(executeCall?.command).toBe('agent-browser')
    expect(executeCall?.args[0]).toBe('--headed')
    expect(executeCall?.args[1]).toBe('--json')
    expect(executeCall?.args[2]).toBe('screenshot')
    expect(typeof executeCall?.args[3]).toBe('string')
    expect(executeCall?.args[3]).toMatch(/batshit-agent-browser-.*\.png$/)
  })

  it('native Agent Browser screenshot can disable the default pre-capture wait', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      return {
        command: 'agent-browser',
        args,
        stdout: JSON.stringify({
          success: true,
          data: {
            path: '/tmp/screenshot.png'
          }
        }),
        stderr: '',
        exitCode: 0,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'screenshot',
      params: {
        autoWaitBeforeScreenshot: false
      }
    })

    expect(result.success).toBe(true)
    expect(result.preScreenshotWait).toBeUndefined()

    const waitCall = runner.mock.calls
      .map((call) => call[0])
      .find((call) => Array.isArray(call.args) && call.args[2] === 'wait')
    expect(waitCall).toBeUndefined()
  })

  it('native Agent Browser screenshot uploads to a tunnel URL for model visibility when tunnel access is configured', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      if (Array.isArray(args) && args[2] === 'screenshot') {
        const screenshotPath = String(args[3] || '')
        if (screenshotPath) {
          await writeFile(
            screenshotPath,
            Buffer.from('iVBORw0KGgo=', 'base64')
          )
        }
        return {
          command: 'agent-browser',
          args,
          stdout: JSON.stringify({
            success: true,
            data: {
              path: screenshotPath
            }
          }),
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      throw new Error(`unexpected args: ${JSON.stringify(args)}`)
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    vi.mocked(redis.getUserSettings).mockResolvedValue({
      ui_settings: {
        upload_settings: {
          strategy: 'local',
          storage_mode: 'local',
          tunnel_url: 'https://tunnel.example',
          use_https: true,
          tunnel_provider: 'manual'
        }
      }
    } as any)

    // batshit-server uploads are service-token-gated; the upload helper throws without it.
    vi.stubEnv('BATSHIT_TOKEN', 'native-tools-test-token')

    const originalFetch = global.fetch
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        file: {
          storageMode: 'local',
          tunnelPath: '/uploads/agent-browser-shot.png',
          localUrl: 'http://localhost:5600/uploads/agent-browser-shot.png',
          uploadStrategy: 'local'
        }
      })
    })) as any
    ;(global as any).fetch = fetchMock

    try {
      const result = await nativeToolService.nativeAgentBrowserUse({
        userId: 'josh',
        sessionId: 'session-123',
        toolName: 'screenshot',
        params: {
          autoWaitBeforeScreenshot: false
        }
      })

      expect(result.success).toBe(true)
      expect(result.toolName).toBe('screenshot')
      expect(result.modelImageUrl).toBe('https://tunnel.example/uploads/agent-browser-shot.png')
      expect((result.result as any)?.url).toBe('https://tunnel.example/uploads/agent-browser-shot.png')
      expect(fetchMock).toHaveBeenCalled()
      const uploadCall = fetchMock.mock.calls.find(
        (call) => call[0] === 'http://localhost:5600/api/upload/single'
      )
      expect(uploadCall).toBeTruthy()
    } finally {
      ;(global as any).fetch = originalFetch
    }
  })

  it('native Agent Browser use returns install help when runtime is unavailable', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: '',
          stderr: 'not installed',
          exitCode: 127,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      throw new Error('should not execute command when unavailable')
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'open',
      params: {
        url: 'https://example.com'
      }
    })

    expect(result.success).toBe(false)
    expect(String(result.error || '')).toMatch(/install with/i)
  })

  it('native Agent Browser use blocks cloud provider execution when provider key is missing', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }
      throw new Error('should not execute without provider credentials')
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    vi.mocked(apiKeyService.retrieve).mockResolvedValue(null)

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'open',
      params: {
        url: 'https://example.com',
        provider: 'browserbase'
      }
    })

    expect(result.success).toBe(false)
    expect(String(result.error || '')).toMatch(/settings -> api keys -> agent browser cloud providers/i)
  })

  it('native Agent Browser use blocks Browserbase execution when project ID is missing', async () => {
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }
      throw new Error('should not execute without Browserbase project id')
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    vi.mocked(apiKeyService.retrieve).mockImplementation(async (service, userId) => {
      if (service === 'browserbase' && userId === 'josh') return 'browserbase-test-key'
      return null
    })

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'open',
      params: {
        url: 'https://example.com',
        provider: 'browserbase'
      }
    })

    expect(result.success).toBe(false)
    expect(String(result.error || '')).toMatch(/project id is missing/i)
  })

  it('native Agent Browser settings shape CLI runtime args (cdp/provider/live view)', async () => {
    toolOperationalMocks.read.mockResolvedValue({ ...resolveToolOperationalSettings(null), agentBrowser: {
      runtimeMode: 'chrome-cdp', cdpPort: 9333, provider: 'browserbase', liveViewEnabled: false,
      extraFlags: ['--trace'], timeoutMs: 45_000
    } })
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }
      return {
        command: 'agent-browser',
        args,
        stdout: JSON.stringify({ success: true, data: { ok: true } }),
        stderr: '',
        exitCode: 0,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    vi.mocked(apiKeyService.retrieve).mockImplementation(async (service, userId) => {
      if (service === 'browserbase' && userId === 'josh') return 'browserbase-test-key'
      if (service === 'browserbase_project_id' && userId === 'josh') return 'bb-project-123'
      if (service === 'browserbase_api_url' && userId === 'josh') return 'https://api.browserbase.local'
      return null
    })

    const result = await nativeToolService.nativeAgentBrowserUse({
      userId: 'josh',
      toolName: 'get_url',
      params: {}
    })

    expect(result.success).toBe(true)

    const executeCall = runner.mock.calls
      .map((call) => call[0])
      .find(
        (call) =>
          Array.isArray(call.args) &&
          call.args.includes('get') &&
          call.args.includes('url') &&
          call.args.includes('--cdp')
      )
    expect(executeCall?.args).toEqual([
      '--cdp',
      'http://127.0.0.1:9333',
      '-p',
      'browserbase',
      '--trace',
      '--json',
      'get',
      'url'
    ])
    expect(executeCall?.env?.BROWSERBASE_API_KEY).toBe('browserbase-test-key')
    expect(executeCall?.env?.BROWSERBASE_PROJECT_ID).toBe('bb-project-123')
    expect(executeCall?.env?.BROWSERBASE_API_URL).toBe('https://api.browserbase.local')
    expect(executeCall?.env?.BROWSERBASE_URL).toBe('https://api.browserbase.local')
  })

  it('keeps bash tool enabled and does not expose Agent Browser wrapper tools by default', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: null
    })

    expect(tools.native_bash_execute).toBeDefined()
    expect(tools.native_agent_browser_find).toBeUndefined()
    expect(tools.native_agent_browser_use).toBeUndefined()
  })

  it('auto-allowlists agent-browser commands in Agent mode when Agent Browser is enabled', async () => {
    await createBrowserPolicyFixture()
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: true,
          executionBackend: 'local'
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(bashTool).toBeTruthy()

    const result = await bashTool.execute({
      command: 'agent-browser --help'
    })

    expect(result.blocked).not.toBe(true)
    expect(String(result.reason || '')).not.toMatch(/blocked by agent mode policy/i)
    expect(result.success).toBe(true)
    expect(result.stdout.trim()).toBe('batshit-browser-fixture')
  })

  it('blocks agent-browser commands in Agent mode when Agent Browser is disabled', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: false,
          executionBackend: 'local'
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(bashTool).toBeTruthy()

    const result = await bashTool.execute({
      command: 'agent-browser --help'
    })

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
    expect(String(result.reason || '')).toMatch(/blocked by agent mode policy/i)
  })

  it('allows explicit regex patterns for npx agent-browser commands when Agent Browser is enabled', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: true,
          // Pin the backend: under the docker_sandbox default (Linux hosts), Agent
          // Browser commands reroute to the managed local runtime BEFORE the cwd
          // boundary check, so the forced out-of-root block below would never fire.
          executionBackend: 'apple_container'
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(bashTool).toBeTruthy()

    const result = await bashTool.execute({
      command: 'npx -y agent-browser --help',
      // Force a deterministic pre-execution block so we only validate policy matching here.
      cwd: '/tmp'
    })

    expect(result.blocked).toBe(true)
    expect(String(result.reason || '')).toMatch(/outside allowed workspace root/i)
    expect(String(result.reason || '')).not.toMatch(/blocked by agent mode policy/i)
  })

  it('applies Agent Browser runtime defaults to native_bash_execute commands', async () => {
    toolOperationalMocks.read.mockResolvedValue({ ...resolveToolOperationalSettings(null), agentBrowser: {
      runtimeMode: 'chrome-cdp', cdpPort: 9333, liveViewEnabled: true, provider: 'local',
      session: 'qa-agent', profilePath: '~/.batshit/ab-profile',
      executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      extraFlags: ['--debug', '--slow-mo 150'], timeoutMs: 45_000
    } })
    await createBrowserPolicyFixture()
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          executionBackend: 'local',
          agentBrowserEnabled: true,
          agentBrowserRuntimeMode: 'chrome-cdp',
          agentBrowserCdpPort: 9333,
          agentBrowserLiveViewEnabled: true,
          agentBrowserProvider: 'local',
          agentBrowserSession: 'qa-agent',
          agentBrowserProfilePath: '~/.batshit/ab-profile',
          agentBrowserExecutablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          agentBrowserExtraFlags: ['--debug', '--slow-mo 150'],
          agentBrowserTimeoutMs: 45_000
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(bashTool).toBeTruthy()

    const result = await bashTool.execute({
      command: 'agent-browser snapshot -i || true'
    })

    expect(result.blocked).not.toBe(true)
    expect(result.command).toContain('agent-browser')
    expect(result.command).toContain('--cdp http://127.0.0.1:9333')
    expect(result.command).toContain('--headed')
    expect(result.command).toContain('--session qa-agent')
    expect(result.command).toContain("--profile '~/.batshit/ab-profile'")
    expect(result.command).toContain('--executable-path')
    expect(result.command).toContain('--debug')
    expect(result.command).toContain('--slow-mo 150')
    expect(result.requestedCommand).toBe('agent-browser snapshot -i || true')
    expect(result.agentBrowser?.appliedDefaults).toEqual(
      expect.arrayContaining(['runtime', 'liveView', 'session', 'profile', 'executablePath', 'extraFlags'])
    )
    expect(result.agentBrowser?.timeoutMsApplied).toBe(45_000)
    expect(result.success).toBe(true)
    expect(result.stdout.trim()).toBe('batshit-browser-fixture')
  })

  it('routes agent-browser bash commands to managed local runtime when backend is docker_sandbox', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-managed-'))
    const fakeAgentBrowserPath = path.join(tempWorkspace, 'agent-browser')
    const previousManagedPath = process.env.BATSHIT_AGENT_BROWSER_BIN

    try {
      await writeFile(
        fakeAgentBrowserPath,
        `#!/bin/zsh
set -euo pipefail
if [[ "\${1:-}" == "--version" ]]; then
  echo "agent-browser 0.9.2"
  exit 0
fi
echo "managed-agent-browser-ok"
`,
        { encoding: 'utf8' }
      )
      await chmod(fakeAgentBrowserPath, 0o755)
      await isolateAgentBrowserShell(tempWorkspace)
      process.env.BATSHIT_AGENT_BROWSER_BIN = fakeAgentBrowserPath

      const result = await nativeToolService.nativeBashExecute({
        userId: 'josh',
        command: 'npx agent-browser --help',
        accessMode: 'dangerous',
        requireApproval: false,
        backend: 'docker_sandbox',
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        agentBrowserSettings: {
          enabled: true
        }
      })

      expect(result.success).toBe(true)
      expect(result.backend).toBe('local')
      expect(result.backendLabel).toBe('Local shell')
      expect(result.requestedCommand).toBe('npx agent-browser --help')
      expect(result.agentBrowser?.backendOverride).toBe('local')
      expect(result.agentBrowser?.managedRuntimeCommand).toBe(fakeAgentBrowserPath)
      expect(String(result.stdout || '')).toContain('managed-agent-browser-ok')
      expect(result.sandboxName).toBeUndefined()
    } finally {
      if (typeof previousManagedPath === 'string' && previousManagedPath.length > 0) {
        process.env.BATSHIT_AGENT_BROWSER_BIN = previousManagedPath
      } else {
        delete process.env.BATSHIT_AGENT_BROWSER_BIN
      }
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks agent-browser bash commands in docker_sandbox when managed runtime is unavailable', async () => {
    const runner = vi.fn(async ({ command, args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: String(command ?? 'agent-browser'),
          args,
          stdout: '',
          stderr: 'not installed',
          exitCode: 127,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      throw new Error('runtime command should not execute when managed runtime is unavailable')
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)

    const result = await nativeToolService.nativeBashExecute({
      userId: 'josh',
      command: 'npx agent-browser --help',
      accessMode: 'dangerous',
      requireApproval: false,
      backend: 'docker_sandbox',
      workspaceRoot: process.cwd(),
      cwd: process.cwd(),
      agentBrowserSettings: {
        enabled: true
      }
    })

    expect(result.success).toBe(false)
    expect(result.errorCode).toBe('BACKEND_UNAVAILABLE')
    expect(String(result.reason || '')).toMatch(/managed agent browser runtime|install with/i)
    expect(result.backend).toBe('docker_sandbox')
    expect(result.command).toBe('npx agent-browser --help')
    expect(result.agentBrowser?.managedRuntimeRequired).toBe(true)

    const nonVersionCalls = runner.mock.calls.filter((call) => {
      const args = call?.[0]?.args
      return !Array.isArray(args) || args[0] !== '--version'
    })
    expect(nonVersionCalls.length).toBe(0)
  })

  it('auto-recovers native_bash_execute Agent Browser startup errors with close + tab new', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-recover-'))
    const fakeAgentBrowserPath = path.join(tempWorkspace, 'agent-browser')
    const statePath = path.join(tempWorkspace, 'ab-ready.state')
    const callLogPath = path.join(tempWorkspace, 'ab-calls.log')

    const script = `#!/bin/zsh
set -euo pipefail

STATE_FILE=${JSON.stringify(statePath)}
CALL_LOG=${JSON.stringify(callLogPath)}

subcommand=""
for arg in "$@"; do
  if [[ "$arg" == --* || "$arg" == -* ]]; then
    continue
  fi
  subcommand="$arg"
  break
done

printf '%s\\n' "$subcommand" >> "$CALL_LOG"

if [[ "$subcommand" == "close" ]]; then
  rm -f "$STATE_FILE"
  printf '{"success":true,"data":{"closed":true},"error":null}\\n'
  exit 0
fi

if [[ "$subcommand" == "tab" ]]; then
  touch "$STATE_FILE"
  printf '{"success":true,"data":{"index":0,"total":1},"error":null}\\n'
  exit 0
fi

if [[ "$subcommand" == "open" ]]; then
  if [[ ! -f "$STATE_FILE" ]]; then
    printf 'Browser not launched. Call launch first.\\n' >&2
    exit 1
  fi
  printf '{"success":true,"data":{"title":"Recovered"},"error":null}\\n'
  exit 0
fi

printf '{"success":true,"data":{},"error":null}\\n'
`

    await writeFile(fakeAgentBrowserPath, script, 'utf8')
    await chmod(fakeAgentBrowserPath, 0o755)
    await isolateAgentBrowserShell(tempWorkspace)

    try {
      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        projectPath: tempWorkspace,
        providerSettings: {
          nativeTools: {
            fetchZipEnabled: false,
            dynamicMcpEnabled: false,
            webSearchEnabled: false,
            bashEnabled: true,
            bashAccessMode: 'dangerous',
            executionBackend: 'local',
            agentBrowserEnabled: true,
            agentBrowserRuntimeMode: 'chromium',
            agentBrowserProvider: 'local'
          }
        },
        toolApprovalMode: 'none'
      } as any)

      const bashTool = (tools as any).native_bash_execute
      expect(bashTool).toBeTruthy()

      const result = await bashTool.execute({
        command: `PATH=${tempWorkspace}:$PATH agent-browser --headed open https://example.com`
      })

      expect(result.success).toBe(true)
      expect(result.agentBrowser?.recovery?.attempted).toBe(true)
      expect(result.agentBrowser?.recovery?.succeeded).toBe(true)

      const calls = (await readFile(callLogPath, 'utf8'))
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      expect(calls.filter((entry) => entry === 'open').length).toBe(2)
      expect(calls).toContain('close')
      expect(calls).toContain('tab')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('injects controlled screenshot paths for agent-browser bash screenshot commands', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-shot-cmd-'))
    const fakeAgentBrowserPath = path.join(tempWorkspace, 'agent-browser')
    const script = `#!/bin/zsh
set -euo pipefail
printf 'ok\\n'
`
    await writeFile(fakeAgentBrowserPath, script, 'utf8')
    await chmod(fakeAgentBrowserPath, 0o755)
    await isolateAgentBrowserShell(tempWorkspace)

    try {
      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        projectPath: tempWorkspace,
        providerSettings: {
          nativeTools: {
            fetchZipEnabled: false,
            dynamicMcpEnabled: false,
            webSearchEnabled: false,
            bashEnabled: true,
            bashAccessMode: 'dangerous',
            executionBackend: 'local',
            agentBrowserEnabled: true,
            agentBrowserRuntimeMode: 'chromium',
            agentBrowserProvider: 'local'
          }
        },
        toolApprovalMode: 'none'
      } as any)

      const bashTool = (tools as any).native_bash_execute
      expect(bashTool).toBeTruthy()

      const result = await bashTool.execute({
        command: `PATH=${tempWorkspace}:$PATH agent-browser screenshot || true`
      })

      expect(result.success).toBe(true)
      expect(result.stdout.trim()).toBe('ok')
      expect(result.command).toContain('agent-browser')
      expect(result.command).toContain('screenshot')
      expect(result.command).toMatch(/batshit-agent-browser-.*\.png/)
      expect(result.agentBrowser?.appliedDefaults).toEqual(
        expect.arrayContaining(['screenshotPath'])
      )
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  // SA-105 P1 (DL-105-11, AMD-105-12): these two tests previously pinned the
  // DEPRECATED `image-url` / `image-data` shapes with toEqual, which made them a
  // tripwire for the helper migration rather than coverage of it. They now pin
  // the current `file` shape AND the lane the run resolved.
  it('native_bash_execute maps Agent Browser screenshot URLs to a current file part on a tool_result lane', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      imageDelivery: { lane: 'tool_result', reason: 'test_anthropic' },
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: true
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(typeof bashTool?.toModelOutput).toBe('function')

    const modelOutput = await bashTool.toModelOutput({
      toolCallId: 'tool_call_1',
      input: { command: 'agent-browser screenshot' },
      output: {
        agentBrowser: {
          command: 'screenshot',
          screenshot: {
            command: 'screenshot',
            modelImageUrl: 'https://tunnel.example/uploads/agent-browser-shot.png',
            mediaType: 'image/png'
          }
        }
      }
    })

    expect(modelOutput).toEqual({
      type: 'content',
      value: [
        { type: 'text', text: 'Agent Browser screenshot:' },
        {
          type: 'file',
          mediaType: 'image/png',
          data: { type: 'url', url: new URL('https://tunnel.example/uploads/agent-browser-shot.png') }
        }
      ]
    })
    // The deprecated shims logged an AI SDK warning on every call.
    const serialized = JSON.stringify(modelOutput)
    expect(serialized).not.toContain('image-url')
    expect(serialized).not.toContain('image-data')
  })

  it('native_bash_execute maps local Agent Browser screenshots to a current file data part and cleans up temp files', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-shot-'))
    const screenshotPath = path.join(tempWorkspace, 'test-shot.png')
    await writeFile(screenshotPath, Buffer.from('iVBORw0KGgo=', 'base64'))

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      imageDelivery: { lane: 'tool_result', reason: 'test_anthropic' },
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: true
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(typeof bashTool?.toModelOutput).toBe('function')

    try {
      const modelOutput = await bashTool.toModelOutput({
        toolCallId: 'tool_call_2',
        input: { command: 'agent-browser screenshot' },
        output: {
          agentBrowser: {
            command: 'screenshot',
            screenshot: {
              command: 'screenshot',
              path: screenshotPath,
              mediaType: 'image/png'
            }
          }
        }
      })

      expect(modelOutput?.type).toBe('content')
      expect(Array.isArray(modelOutput?.value)).toBe(true)
      expect(modelOutput?.value?.[0]).toEqual({ type: 'text', text: 'Agent Browser screenshot:' })
      expect(modelOutput?.value?.[1]?.type).toBe('file')
      expect(modelOutput?.value?.[1]?.mediaType).toBe('image/png')
      expect(modelOutput?.value?.[1]?.data?.type).toBe('data')
      expect(typeof modelOutput?.value?.[1]?.data?.data).toBe('string')

      await expect(stat(screenshotPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  // SA-105 P1 → P5 (DL-105-11): the actual defect fix, completed. On a provider
  // whose tool results serialize as text, the old path handed the model a
  // JSON-stringified base64 blob — one measured screenshot cost ~141,125 tokens
  // of text and the model replied "RECEIVED TEXT NOT IMAGE". P1 made it withhold
  // honestly; P5 delivers the screenshot through the same per-run synthetic
  // registry memory recall uses, so `prepareStep` appends it as a user image
  // message within the run. The tool result itself must stay byte-free.
  it('native_bash_execute hands a local screenshot to the synthetic registry on a text-only lane', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-lane-'))
    const screenshotPath = path.join(tempWorkspace, 'text-lane-shot.png')
    await writeFile(screenshotPath, Buffer.from('iVBORw0KGgo=', 'base64'))
    const registry = createEphemeralImageRegistry()

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      imageDelivery: {
        lane: 'synthetic_user',
        reason: 'provider_togetherai_serializes_tool_results_as_text'
      },
      ephemeralImages: registry,
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: true
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute

    try {
      const modelOutput = await bashTool.toModelOutput({
        toolCallId: 'tool_call_text_lane',
        input: { command: 'agent-browser screenshot' },
        output: {
          agentBrowser: {
            command: 'screenshot',
            screenshot: { command: 'screenshot', path: screenshotPath, mediaType: 'image/png' }
          }
        }
      })

      // A content output here would be JSON.stringify'd into base64 text.
      expect(modelOutput?.type).toBe('text')
      expect(modelOutput?.value).toContain('within this same reply')
      expect(JSON.stringify(modelOutput)).not.toContain('iVBORw0KGgo')

      // The bytes went to the registry, keyed by this call, labelled as a
      // screenshot rather than as recalled memory media.
      const taken = registry.take('tool_call_text_lane')
      expect(taken?.source).toBe('native_bash_execute')
      expect(taken?.purpose).toBe('Agent Browser screenshot')
      expect(taken?.images).toHaveLength(1)
      expect(taken?.images[0]?.mediaType).toBe('image/png')
      expect(taken?.images[0]?.data).toBe('iVBORw0KGgo=')
      // take() clears, so the screenshot is injected exactly once.
      expect(registry.take('tool_call_text_lane')).toBeUndefined()
      // Temp file is cleaned up once the bytes are in the registry.
      await expect(stat(screenshotPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('native_bash_execute hands an uploaded screenshot URL to the synthetic registry on a text-only lane', async () => {
    const registry = createEphemeralImageRegistry()
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      imageDelivery: { lane: 'synthetic_user', reason: 'provider_openrouter_serializes_tool_results_as_text' },
      ephemeralImages: registry,
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: true
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const modelOutput = await (tools as any).native_bash_execute.toModelOutput({
      toolCallId: 'tool_call_text_lane_url',
      input: { command: 'agent-browser screenshot' },
      output: {
        agentBrowser: {
          command: 'screenshot',
          screenshot: {
            command: 'screenshot',
            modelImageUrl: 'https://tunnel.example/uploads/text-lane-shot.png',
            mediaType: 'image/png'
          }
        }
      }
    })

    expect(modelOutput?.type).toBe('text')
    expect(modelOutput?.value).toContain('within this same reply')
    // The uploaded file is gone by delivery time, so the registry carries the
    // model-visible URL rather than bytes — the same source the tool_result
    // lane would have used.
    const taken = registry.take('tool_call_text_lane_url')
    expect(taken?.images).toEqual([
      { mediaType: 'image/png', url: 'https://tunnel.example/uploads/text-lane-shot.png' }
    ])
  })

  it('native_bash_execute withholds a screenshot on a text-only lane when no synthetic channel was opened', async () => {
    // Only the brain opens the synthetic channel, and only on text lanes. A
    // caller that resolved a text lane but passed no registry must not send
    // bytes that would arrive as base64 text.
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-noreg-'))
    const screenshotPath = path.join(tempWorkspace, 'no-registry-shot.png')
    await writeFile(screenshotPath, Buffer.from('iVBORw0KGgo=', 'base64'))

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      imageDelivery: { lane: 'synthetic_user', reason: 'image_delivery_context_missing' },
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: true
        }
      },
      toolApprovalMode: 'none'
    } as any)

    try {
      const modelOutput = await (tools as any).native_bash_execute.toModelOutput({
        toolCallId: 'tool_call_no_registry',
        input: { command: 'agent-browser screenshot' },
        output: {
          agentBrowser: {
            command: 'screenshot',
            screenshot: { command: 'screenshot', path: screenshotPath, mediaType: 'image/png' }
          }
        }
      })

      expect(modelOutput?.type).toBe('text')
      expect(modelOutput?.value).toContain('not shown to you')
      expect(JSON.stringify(modelOutput)).not.toContain('iVBORw0KGgo')
      await expect(stat(screenshotPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  // SA-105 P5: the PERSISTED screenshot payload (what send-routed reads for the
  // sanitized tool card) must tell the same truth the model was told.
  // BL-57: it runs a real child process in a temp workspace, so a busy full lane can starve
  // it past the 5 s default; the file alone takes well under a second.
  it('nativeBashExecute records a lane-aware modelVisibleInLoop on the screenshot payload', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-lane-flag-'))
    const fakeAgentBrowserPath = path.join(tempWorkspace, 'agent-browser')
    // The fake CLI writes a tiny PNG to the screenshot path Batshit injected as
    // the final argument, so the payload sees a real file.
    const script = `#!/bin/zsh
set -euo pipefail
printf 'iVBORw0KGgo=' | base64 -d > "\${@[-1]}"
printf 'ok\n'
`
    await writeFile(fakeAgentBrowserPath, script, 'utf8')
    await chmod(fakeAgentBrowserPath, 0o755)
    await isolateAgentBrowserShell(tempWorkspace)

    const runScreenshot = (imageDelivery: any) =>
      nativeToolService.nativeBashExecute({
        userId: 'josh',
        projectPath: tempWorkspace,
        command: 'agent-browser screenshot',
        accessMode: 'dangerous',
        backend: 'local',
        agentBrowserSettings: {
          enabled: true,
          runtimeMode: 'chromium',
          provider: 'local'
        } as any,
        imageDelivery
      })

    try {
      const blind = await runScreenshot({ lane: 'none', reason: 'model_capabilities_vision_false' })
      expect(blind.success).toBe(true)
      expect(blind.stdout.trim()).toBe('ok')
      expect(blind.agentBrowser?.screenshot?.modelVisibleInLoop).toBe(false)
      expect(blind.agentBrowser?.screenshot?.lane).toBe('none')
      expect(blind.agentBrowser?.screenshot?.historyRetention).toBe('none')

      const synthetic = await runScreenshot({
        lane: 'synthetic_user',
        reason: 'provider_openrouter_serializes_tool_results_as_text'
      })
      expect(synthetic.success).toBe(true)
      expect(synthetic.stdout.trim()).toBe('ok')
      expect(synthetic.agentBrowser?.screenshot?.modelVisibleInLoop).toBe(true)
      expect(synthetic.agentBrowser?.screenshot?.lane).toBe('synthetic_user')

      // No lane at all (a dispatch call): the flag keeps its older
      // meaning — an image payload exists — and carries no lane fields.
      const dispatch = await runScreenshot(undefined)
      expect(dispatch.success).toBe(true)
      expect(dispatch.stdout.trim()).toBe('ok')
      expect(dispatch.agentBrowser?.screenshot?.modelVisibleInLoop).toBe(true)
      expect(dispatch.agentBrowser?.screenshot?.lane).toBeUndefined()
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  }, 20_000)

  it('native_bash_execute withholds a screenshot when the model cannot accept images at all', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      imageDelivery: { lane: 'none', reason: 'model_capabilities_vision_false' },
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          agentBrowserEnabled: true
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const modelOutput = await (tools as any).native_bash_execute.toModelOutput({
      toolCallId: 'tool_call_no_vision',
      input: { command: 'agent-browser screenshot' },
      output: {
        agentBrowser: {
          command: 'screenshot',
          screenshot: {
            command: 'screenshot',
            modelImageUrl: 'https://tunnel.example/uploads/shot.png',
            mediaType: 'image/png'
          }
        }
      }
    })

    expect(modelOutput?.type).toBe('text')
    expect(modelOutput?.value).toContain('cannot accept image input')
    expect(JSON.stringify(modelOutput)).not.toContain('tunnel.example')
  })

  it('returns a clear API key error when agent-browser bash command uses Browserbase without credentials', async () => {
    vi.mocked(redis.getUserSettings).mockResolvedValue({ admin_settings: { agent_browser: { provider: 'browserbase' } } } as any)
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          executionBackend: 'local',
          agentBrowserEnabled: true
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const bashTool = (tools as any).native_bash_execute
    expect(bashTool).toBeTruthy()

    const result = await bashTool.execute({
      command: 'agent-browser open https://example.com'
    })

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(false)
    expect(String(result.reason || result.error || '')).toMatch(/browserbase key is missing/i)
  })

  it('uses API Keys credentials when provider is set via agent-browser bash command flag', async () => {
    vi.mocked(apiKeyService.retrieve).mockImplementation(async (service, userId) => {
      if (userId !== 'josh') return null
      if (service === 'browserbase') return 'browserbase-test-key'
      if (service === 'browserbase_project_id') return 'bb-project-123'
      return null
    })

    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-native-ab-provider-'))
    const fakeAgentBrowserPath = path.join(tempWorkspace, 'agent-browser')
    const script = `#!/bin/zsh
set -euo pipefail
printf 'ok\\n'
`
    await writeFile(fakeAgentBrowserPath, script, 'utf8')
    await chmod(fakeAgentBrowserPath, 0o755)
    await isolateAgentBrowserShell(tempWorkspace)

    try {
      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        projectPath: process.cwd(),
        providerSettings: {
          nativeTools: {
            fetchZipEnabled: false,
            dynamicMcpEnabled: false,
            webSearchEnabled: false,
            bashEnabled: true,
            bashAccessMode: 'dangerous',
            executionBackend: 'local',
            agentBrowserEnabled: true,
            agentBrowserProvider: 'local'
          }
        },
        toolApprovalMode: 'none'
      } as any)

      const bashTool = (tools as any).native_bash_execute
      expect(bashTool).toBeTruthy()

      const result = await bashTool.execute({
        command: `PATH=${tempWorkspace}:$PATH agent-browser -p browserbase open https://example.com || true`
      })

      expect(result.success).toBe(true)
      expect(result.stdout.trim()).toBe('ok')
      expect(result.blocked).not.toBe(true)
      expect(result.agentBrowser?.provider).toBe('browserbase')
      expect(result.agentBrowser?.providerCredentialsInjected).toBe(true)
      expect(apiKeyService.retrieve).toHaveBeenCalledWith('browserbase', 'josh')
      expect(apiKeyService.retrieve).toHaveBeenCalledWith('browserbase_project_id', 'josh')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('defaults execution backend to Apple Container on native macOS and Docker Sandbox elsewhere', () => {
    const settings = nativeToolService.resolveNativeToolSettings(null)
    expect(settings.executionBackend).toBe(
      process.platform === 'darwin' ? 'apple_container' : 'docker_sandbox'
    )
  })

  it('defaults execution backend to docker_sandbox in containerized native tool settings', () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_CONTAINERIZED = '1'
    const settings = nativeToolService.resolveNativeToolSettings(null)
    expect(settings.executionBackend).toBe('docker_sandbox')
  })

  it('infers local execution backend when dangerous bash mode is set without an explicit backend', () => {
    const settings = nativeToolService.resolveNativeToolSettings({
      nativeTools: {
        bashAccessMode: 'dangerous'
      }
    } as any)

    expect(settings.bashAccessMode).toBe('dangerous')
    expect(settings.executionBackend).toBe('local')
  })

  it('resolves the native macOS default dispatch backend to Apple Container', async () => {
    if (process.platform !== 'darwin') return

    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          bashAccessMode: 'plan'
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: { command: 'pwd' },
      context: {
        session_id: 'session_apple_default_unavailable',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.backend).toBe('apple_container')
  })

  it('blocks machine-wide Python version mutation commands', async () => {
    const result = await nativeToolService.nativeBashExecute({
      command: 'brew install python@3.12',
      accessMode: 'dangerous',
      backend: 'local'
    })

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
    expect(String(result.reason || '')).toMatch(/machine Python installation is blocked/i)
  })

  it('blocks bare global pip install commands', async () => {
    const result = await nativeToolService.nativeBashExecute({
      command: 'pip3 install qwen-tts',
      accessMode: 'dangerous',
      backend: 'local'
    })

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
    expect(String(result.reason || '')).toMatch(/Global Python package mutation is blocked/i)
  })

  it('allows venv-targeted pip install commands to proceed past policy evaluation', async () => {
    const result = await nativeToolService.nativeBashExecute({
      command: '/tmp/demo/.venv/bin/pip install qwen-tts --dry-run',
      workspaceRoot: process.cwd(),
      cwd: process.cwd(),
      accessMode: 'dangerous',
      backend: 'local'
    })

    expect(result.blocked).not.toBe(true)
    expect(String(result.reason || '')).not.toMatch(/Global Python package mutation is blocked/i)
  })

  it('returns INVALID_CONTEXT when subagent dispatch context omits parent agent id', async () => {
    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: { command: 'pwd' },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_sub',
        mode: 'mode1',
        actor_type: 'subagent'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('INVALID_CONTEXT')
  })

  it.each(['n8n', 'cli'])("refuses retired primary_agent_type '%s' without a mode", async (primaryAgentType) => {
    // Retired types map to no mode and are refused instead of running.
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          fetchZipEnabled: true
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_search',
      payloadInput: { query: 'workflow tools' },
      context: {
        session_id: 'session_demo',
        agent_id: 'subagent_workflow',
        primary_agent_type: primaryAgentType,
        actor_type: 'subagent',
        parent_agent_id: 'agent_parent_api'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('INVALID_CONTEXT')
  })

  it('dispatches agent_browser_find through the native automation pack for primary agents', async () => {
    vi.mocked(redis.getUserSettings).mockResolvedValue({ admin_settings: { agent_browser: { provider: 'browserbase', liveViewEnabled: false } } } as any)
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      return {
        command: 'agent-browser',
        args,
        stdout: '',
        stderr: 'unexpected',
        exitCode: 1,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          agentBrowserEnabled: true
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'agent_browser_find',
      payloadInput: {
        query: 'screenshot'
      },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_primary',
        mode: 'mode1',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(true)
    expect(result.action).toBe('agent_browser_find')
    expect(result.data?.available).toBe(true)
    expect(result.data?.defaults?.provider).toBe('browserbase')
    expect(result.data?.defaults?.liveViewEnabled).toBe(false)
    expect(runner).toHaveBeenCalled()
  })

  it('dispatches Agent Browser find as a Docker sidecar catalog when stopped', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL = 'http://agent-browser.test'
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          agentBrowserEnabled: true
        }
      }
    } as any)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('sidecar offline')
      })
    )

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'agent_browser_find',
      payloadInput: {
        query: 'screenshot'
      },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_primary',
        mode: 'mode1',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(true)
    expect(result.data?.available).toBe(false)
    expect(result.data?.supportLevel).toBe('docker-sidecar')
    expect(result.data?.results.map((entry: any) => entry.toolName)).toContain('screenshot')
  })

  it('allows n8n bash_execute to use the local app-container shell in Docker', async () => {
    seedCommandOwner('agent_primary')
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-container-bash-'))
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_CONTAINERIZED = '1'
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      }
    } as any)

    try {
      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: { command: 'printf DOCKER_CONTAINER_LOCAL_BASH_OK' },
        projectPath: tempWorkspace,
        context: {
          session_id: 'session_demo',
          agent_id: 'agent_primary',
          mode: 'mode1',
          actor_type: 'primary'
        }
      })

      expect(result.success).toBe(true)
      expect(result.backend).toBe('local')
      expect(result.data?.stdout).toContain('DOCKER_CONTAINER_LOCAL_BASH_OK')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('returns command exit failures as tool data instead of dispatch errors', async () => {
    seedCommandOwner('agent_primary')
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: { command: "printf 'missing file\\n' >&2; exit 2" },
      projectPath: process.cwd(),
      context: {
        session_id: 'session_command_exit_failure',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(true)
    expect(result.error).toBeUndefined()
    expect(result.data?.success).toBe(false)
    expect(result.data?.exitCode).toBe(2)
    expect(result.data?.stderr).toContain('missing file')
    expect(result.data?.failureMessage).toContain('missing file')
    expect(result.data?.policyProfile).toMatchObject({
      type: 'non_interactive',
      accessMode: 'dangerous'
    })
  })

  it('uses explicit managed-helper projectPath over stale session project metadata for bash_execute', async () => {
    seedCommandOwner('agent_primary')
    const staleWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-stale-helper-root-'))
    const activeWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-active-helper-root-'))
    const activeRealPath = await realpath(activeWorkspace)

    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      }
    } as any)
    vi.mocked(redis.getSession).mockResolvedValue({
      metadata: {
        projectPath: staleWorkspace
      }
    } as any)

    try {
      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: { command: 'pwd' },
        context: {
          session_id: 'session_stale_helper_root',
          agent_id: 'agent_primary',
          mode: 'mode4',
          actor_type: 'primary'
        },
        projectPath: activeWorkspace
      })

      expect(result.success).toBe(true)
      expect(result.data?.cwd).toBe(activeRealPath)
      expect(result.data?.workspaceRoot).toBe(activeRealPath)
      expect(String(result.data?.stdout || '')).toContain(activeRealPath)
      expect(String(result.data?.stdout || '')).not.toContain(staleWorkspace)
    } finally {
      await rm(staleWorkspace, { recursive: true, force: true })
      await rm(activeWorkspace, { recursive: true, force: true })
    }
  })

  it('names requested cwd and allowed root when bash_execute blocks stale-root cwd drift', async () => {
    const staleWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-stale-cwd-'))
    const activeWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-active-cwd-'))
    const staleRealPath = await realpath(staleWorkspace)
    const activeRealPath = await realpath(activeWorkspace)

    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      }
    } as any)

    try {
      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: {
          command: 'pwd',
          cwd: staleWorkspace
        },
        context: {
          session_id: 'session_stale_helper_cwd',
          agent_id: 'agent_primary',
          mode: 'mode4',
          actor_type: 'primary'
        },
        projectPath: activeWorkspace
      })

      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('POLICY_BLOCKED')
      expect(result.error?.message).toContain(staleWorkspace)
      expect(result.error?.message).toContain(staleRealPath)
      expect(result.error?.message).toContain(activeRealPath)
    } finally {
      await rm(staleWorkspace, { recursive: true, force: true })
      await rm(activeWorkspace, { recursive: true, force: true })
    }
  })

  it('accepts bash_execute input via innerCommand alias for automation-pack dispatch', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: { innerCommand: 'pwd' },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_primary',
        mode: 'mode1',
        actor_type: 'primary'
      }
    })

    expect(result.error?.code).not.toBe('INVALID_INPUT')
    expect(result.error?.message ?? '').not.toMatch(/Invalid input for action "bash_execute"/i)
  })

  it('accepts bash_execute input via nested input.command for automation-pack dispatch', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: {
        input: {
          command: 'pwd'
        }
      },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_primary',
        mode: 'mode1',
        actor_type: 'primary'
      }
    })

    expect(result.error?.code).not.toBe('INVALID_INPUT')
    expect(result.error?.message ?? '').not.toMatch(/Invalid input for action "bash_execute"/i)
  })

  it('dispatches native_skill through the shared skill runtime for automation-pack contexts', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      }
    } as any)
    vi.mocked(executeSkillRuntimeAction).mockResolvedValue({
      success: true,
      action: 'invoke',
      skillId: 'agent_browser',
      skillName: 'agent-browser',
      skillMarkdown: '# agent-browser'
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'native_skill',
      payloadInput: {
        skillId: 'agent_browser',
        action: 'invoke'
      },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_primary',
        mode: 'mode1',
        actor_type: 'primary'
      },
      actorType: 'session'
    })

    expect(executeSkillRuntimeAction).toHaveBeenCalledWith({
      userId: 'josh',
      skillId: 'agent_browser',
      actor: { kind: 'agent', agentId: 'agent_primary' },
      action: 'invoke',
      path: undefined,
      maxChars: undefined
    })
    expect(result.success).toBe(true)
    expect(result.action).toBe('native_skill')
    expect(result.data?.skillId).toBe('agent_browser')
  })

  it('normalizes snake_case native_skill automation-pack input aliases', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      }
    } as any)
    vi.mocked(executeSkillRuntimeAction).mockResolvedValue({
      success: true,
      action: 'invoke',
      skillId: 'agent_browser',
      skillName: 'agent-browser',
      skillMarkdown: '# agent-browser'
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'native_skill',
      payloadInput: {
        skill_id: 'agent_browser',
        action: 'invoke'
      },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_primary',
        mode: 'mode1',
        actor_type: 'primary'
      },
      actorType: 'session'
    })

    expect(executeSkillRuntimeAction).toHaveBeenCalledWith({
      userId: 'josh',
      skillId: 'agent_browser',
      actor: { kind: 'agent', agentId: 'agent_primary' },
      action: 'invoke',
      path: undefined,
      maxChars: undefined
    })
    expect(result.success).toBe(true)
    expect(result.action).toBe('native_skill')
    expect(result.data?.skillId).toBe('agent_browser')
  })

  it.each([
    ['mode1', 'local'],
    ['mode1', 'docker_sandbox'],
    ['mode2', 'local'],
    ['mode2', 'docker_sandbox']
  ] as const)(
    'dispatch bash_execute keeps managed apply_patch contract for %s on %s backend',
    async (mode, executionBackend) => {
      const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-dispatch-apply-patch-'))
      try {
        const targetFile = path.join(tempWorkspace, 'NOTES.md')
        await writeFile(targetFile, 'alpha\n', 'utf8')
        vi.mocked(redis.getProjectPreferences).mockResolvedValue({
          default_workspace_path: tempWorkspace
        } as any)
        vi.mocked(redis.get).mockResolvedValue({
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              bashEnabled: true,
              executionBackend,
              bashAccessMode: 'dangerous'
            }
          }
        } as any)

        const command = `apply_patch <<'PATCH'
*** Begin Patch
*** Update File: NOTES.md
@@
-alpha
+beta
*** End Patch
PATCH`

        const result = await nativeToolService.dispatchNativeAutomationPackAction({
          userId: 'josh',
          action: 'bash_execute',
          payloadInput: { command },
          context: {
            session_id: `session_${mode}_${executionBackend}`,
            agent_id: 'agent_primary',
            mode,
            actor_type: 'primary'
          }
        })

        expect(result.success).toBe(true)
        expect(result.backend).toBe(executionBackend)
        expect(result.data?.mappedToolName).toBe('batshit_server_edit_file')
        expect(result.data?.managedApplyPatch?.managed).toBe(true)
        expect(result.data?.managedApplyPatch?.operationsApplied).toBe(1)
        expect(result.data?.mappedToolInput?.touchedPaths).toEqual(expect.arrayContaining(['NOTES.md']))
        expect(await readFile(targetFile, 'utf8')).toBe('beta\n')
      } finally {
        await rm(tempWorkspace, { recursive: true, force: true })
      }
    }
  )

  it('dispatch bash_execute preserves INVALID_INPUT from managed apply_patch parsing', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-dispatch-apply-invalid-'))
    try {
      vi.mocked(redis.getProjectPreferences).mockResolvedValue({
        default_workspace_path: tempWorkspace
      } as any)
      vi.mocked(redis.get).mockResolvedValue({
        user_id: 'josh',
        provider_specific_settings: {
          nativeTools: {
            bashEnabled: true,
            executionBackend: 'local',
            bashAccessMode: 'dangerous'
          }
        }
      } as any)

      const malformedCommand = `apply_patch <<'PATCH'
*** Begin Patch
*** Update File: NOTES.md
*** End Patch
PATCH`

      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: { command: malformedCommand },
        context: {
          session_id: 'session_invalid_patch',
          agent_id: 'agent_primary',
          mode: 'mode1',
          actor_type: 'primary'
        }
      })

      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('INVALID_INPUT')
      expect(result.error?.message).toMatch(/requires at least one hunk/i)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('returns SANDBOX_UNAVAILABLE when docker sandbox backend is selected but docker is unavailable', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'docker_sandbox',
          automationBashAllowList: ['re:^\\s*pwd\\b']
        }
      }
    } as any)

    const originalPath = process.env.PATH
    process.env.PATH = ''

    try {
      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: { command: 'pwd' },
        context: {
          session_id: 'session_demo',
          agent_id: 'agent_primary',
          mode: 'mode1',
          actor_type: 'primary'
        }
      })

      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('SANDBOX_UNAVAILABLE')
      expect(result.error?.message).toMatch(/docker/i)
    } finally {
      process.env.PATH = originalPath
    }
  })

  it('treats Docker Sandbox as the built-in operator-backed route in Docker installs', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_CONTAINERIZED = '1'
    const fetchMock = vi.spyOn(globalThis, 'fetch')

    const status = await nativeToolService.getSandboxBackendStatus()

    expect(status.available).toBe(false)
    expect(status.supported).toBe(true)
    expect(status.dockerUnsupported).toBe(false)
    expect(status.containerized).toBe(true)
    expect(status.backend).toBe('docker_sandbox')
    expect(status.reason).toMatch(/operator is not configured/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([8, 9, 10, 11, 12, undefined, '13'])('refuses an unverified operator revision %s before status or command execution', async (revision) => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL = 'http://host.docker.internal:5629'
    nativeToolEnv.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN = 'operator-token'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL = 'http://host.docker.internal:5629'
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN = 'operator-token'
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ ok: true, sandboxRevision: revision })))
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-stale-operator-'))
    try {
      expect(await nativeToolService.getSandboxBackendStatus()).toMatchObject({ available: false, reason: expect.stringMatching(/revision 13/) })
      const result = await nativeToolService.nativeBashExecute({
        userId: 'josh', command: 'pwd', cwd: workspace, workspaceRoot: workspace,
        backend: 'docker_sandbox', accessMode: 'dangerous'
      })
      expect(result.success).toBe(false)
      expect(result.reason).toMatch(/revision 13/)
      expect(fetchMock.mock.calls.every(([url]) => String(url).endsWith('/health'))).toBe(true)
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })

  it('uses the configured Docker Sandbox operator for containerized status checks', async () => {
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL = 'http://host.docker.internal:5629'
    nativeToolEnv.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN = 'operator-token'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL = 'http://host.docker.internal:5629'
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN = 'operator-token'
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).endsWith('/health') ? new Response(JSON.stringify({ sandboxRevision: 13 })) : new Response(
        JSON.stringify({
          ok: true,
          available: true,
          supported: true,
          cli: 'sbx',
          version: 'sbx v0.99.0'
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' }
        }
      )
    )

    const status = await nativeToolService.getSandboxBackendStatus()

    expect(status.available).toBe(true)
    expect(status.dockerUnsupported).toBe(false)
    expect(status.cli).toBe('sbx')
    expect(status.version).toBe('sbx v0.99.0')
    expect(fetchMock).toHaveBeenCalledWith(
      'http://host.docker.internal:5629/v1/sandbox/status',
      expect.objectContaining({
        headers: expect.objectContaining({
          authorization: 'Bearer operator-token'
        })
      })
    )
  })

  it.each([false, true])('executes docker_sandbox bash through the operator with cut=%s', async (cutOutput) => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-sandbox-operator-workspace-'))
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL = 'http://host.docker.internal:5629'
    nativeToolEnv.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN = 'operator-token'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL = 'http://host.docker.internal:5629'
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN = 'operator-token'
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).endsWith('/health') ? new Response(JSON.stringify({ sandboxRevision: 13 })) : new Response(
        JSON.stringify({
          ok: true,
          sandboxName: 'batshit-josh-operator',
          run: {
            command: 'operator sandbox exec',
            stdout: 'operator ok\n',
            stderr: '',
            exitCode: 0,
            signal: null,
            timedOut: false,
            durationMs: 12,
            truncated: cutOutput
          }
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' }
        }
      )
    )

    try {
      const expectedWorkspace = await realpath(tempWorkspace)
      const result = await nativeToolService.nativeBashExecute({
        userId: 'josh',
        sessionId: 'session_operator',
        command: 'pwd',
        cwd: tempWorkspace,
        workspaceRoot: tempWorkspace,
        backend: 'docker_sandbox',
        accessMode: 'dangerous'
      })

      expect(result.success).toBe(true)
      expect(result.stdout).toContain('operator ok')
      expect(result.stdout.includes('The rest was not kept')).toBe(cutOutput)
      expect(result.sandboxName).toBe('batshit-josh-operator')
      expect(fetchMock).toHaveBeenCalledWith(
        'http://host.docker.internal:5629/v1/sandbox/execute',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            authorization: 'Bearer operator-token'
          }),
          body: expect.any(String)
        })
      )
      const request = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/v1/sandbox/execute'))?.[1] as RequestInit
      const body = JSON.parse(String(request.body))
      expect(body).toMatchObject({
        userId: 'josh',
        sessionId: 'session_operator',
        workspaceRoot: expectedWorkspace,
        cwd: expectedWorkspace,
        command: 'pwd'
      })

      // Run-end cleanup asks the operator only for a chat that used Docker Sandbox.
      fetchMock.mockClear()
      fetchMock.mockImplementation(async (url) =>
        String(url).endsWith('/health') ? new Response(JSON.stringify({ sandboxRevision: 13 })) : new Response(JSON.stringify({ ok: true, warnings: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
      expect(await nativeToolService.cleanupDockerSandboxesForSession('session_never_used')).toEqual([])
      expect(fetchMock).not.toHaveBeenCalled()
      expect(await nativeToolService.cleanupDockerSandboxesForSession('session_operator')).toEqual([])
      expect(fetchMock).toHaveBeenCalledWith(
        'http://host.docker.internal:5629/v1/sandbox/cleanup',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ sessionId: 'session_operator' }) })
      )
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('executes bash through the Apple Container sandbox backend when explicitly selected', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-apple-container-workspace-'))
    try {
      const expectedWorkspace = await realpath(tempWorkspace)
      vi.mocked(appleContainerSandboxMocks.executeAppleContainerSandboxCommand).mockResolvedValue({
        ok: true,
        sandboxName: 'batshit-apple-sandbox-josh-session',
        cleanupWarnings: [],
        run: {
          command: 'container exec batshit-apple-sandbox-josh-session bash -lc pwd',
          stdout: 'apple ok\n',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 12,
          truncated: false
        }
      })

      const result = await nativeToolService.nativeBashExecute({
        userId: 'josh',
        sessionId: 'session_apple',
        command: 'pwd',
        cwd: tempWorkspace,
        workspaceRoot: tempWorkspace,
        backend: 'apple_container',
        accessMode: 'dangerous'
      })

      expect(result.success).toBe(true)
      expect(result.backend).toBe('apple_container')
      expect(result.backendLabel).toBe('Apple Container Sandbox')
      expect(result.stdout).toContain('apple ok')
      expect(result.sandboxName).toBe('batshit-apple-sandbox-josh-session')
      expect(
        appleContainerSandboxMocks.executeAppleContainerSandboxCommand
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'josh',
          sessionId: 'session_apple',
          workspaceRoot: expectedWorkspace,
          cwd: expectedWorkspace,
          command: 'pwd',
          timeoutMs: 30_000
        })
      )
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  // A Stop ends a running command on every backend (2026-09-18); `nativeBashStop.test.ts` runs
  // real processes on the local one.
  it('hands the run’s abort signal to the Apple Container sandbox and reports its stop', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-apple-container-stop-'))
    try {
      vi.mocked(appleContainerSandboxMocks.executeAppleContainerSandboxCommand).mockResolvedValue({
        ok: true,
        sandboxName: 'batshit-apple-sandbox-josh-session',
        cleanupWarnings: [],
        run: {
          command: 'container exec batshit-apple-sandbox-josh-session bash -lc "sleep 20"',
          stdout: '',
          stderr: '',
          exitCode: null,
          signal: 'SIGTERM',
          timedOut: false,
          durationMs: 150,
          truncated: false,
          stopped: true
        }
      })
      const stop = new AbortController()

      const result = await nativeToolService.nativeBashExecute({
        userId: 'josh',
        sessionId: 'session_apple_stop',
        command: 'sleep 20',
        cwd: tempWorkspace,
        workspaceRoot: tempWorkspace,
        backend: 'apple_container',
        accessMode: 'dangerous',
        abortSignal: stop.signal
      })

      expect(
        appleContainerSandboxMocks.executeAppleContainerSandboxCommand
      ).toHaveBeenCalledWith(expect.objectContaining({ abortSignal: stop.signal }))
      expect(result).toMatchObject({
        success: false,
        stopped: true,
        reason: 'The command was stopped.'
      })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('starts no sandbox for a command stopped before it began', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-apple-container-stop-'))
    try {
      const stop = new AbortController()
      stop.abort('user')

      const result = await nativeToolService.nativeBashExecute({
        userId: 'josh',
        sessionId: 'session_apple_stop_early',
        command: 'pwd',
        cwd: tempWorkspace,
        workspaceRoot: tempWorkspace,
        backend: 'apple_container',
        accessMode: 'dangerous',
        abortSignal: stop.signal
      })

      expect(appleContainerSandboxMocks.executeAppleContainerSandboxCommand).not.toHaveBeenCalled()
      expect(result).toMatchObject({ success: false, stopped: true })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('a Stop ends a docker_sandbox command run through the operator without waiting for its answer', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-sandbox-operator-stop-'))
    nativeToolEnv.BATSHIT_CONTAINERIZED = '1'
    nativeToolEnv.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL = 'http://host.docker.internal:5629'
    nativeToolEnv.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN = 'operator-token'
    process.env.BATSHIT_CONTAINERIZED = '1'
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL = 'http://host.docker.internal:5629'
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN = 'operator-token'
    // The operator answers when its command ends; this one does not end on its own.
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        String(_url).endsWith('/health') ? Promise.resolve(new Response(JSON.stringify({ sandboxRevision: 13 }))) : new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          )
        })
    )
    const stop = new AbortController()
    setTimeout(() => stop.abort('user'), 100)
    const started = Date.now()

    try {
      const result = await nativeToolService.nativeBashExecute({
        userId: 'josh',
        sessionId: 'session_operator_stop',
        command: 'sleep 20',
        cwd: tempWorkspace,
        workspaceRoot: tempWorkspace,
        backend: 'docker_sandbox',
        accessMode: 'dangerous',
        abortSignal: stop.signal
      })

      expect(Date.now() - started).toBeLessThan(1_500)
      // A stop, not "sandbox unavailable".
      expect(result).toMatchObject({
        success: false,
        stopped: true,
        reason: 'The command was stopped.'
      })
      expect(result.errorCode).toBeUndefined()
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('returns SANDBOX_UNAVAILABLE without falling back when Apple Container execution fails', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-apple-unavailable-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        userId: 'josh',
        sessionId: 'session_apple_unavailable',
        command: 'pwd',
        cwd: tempWorkspace,
        workspaceRoot: tempWorkspace,
        backend: 'apple_container',
        accessMode: 'dangerous'
      })

      expect(result.success).toBe(false)
      expect(result.errorCode).toBe('SANDBOX_UNAVAILABLE')
      expect(result.backend).toBe('apple_container')
      expect(result.reason).toContain('Apple Container sandbox mock not configured')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('exposes Apple Container sandbox status and recovery helpers', async () => {
    vi.mocked(appleContainerSandboxMocks.getAppleContainerSandboxStatus).mockResolvedValue({
      available: true,
      installed: true,
      supported: true,
      backend: 'apple_container',
      driver: 'apple_container',
      version: 'container CLI version 0.12.3',
      network: 'batshit-apple-sandbox-internal',
      image: 'bash:5.2',
      policy: 'internal-network',
      systemRunning: true,
      reason: null,
      installUrl: 'https://github.com/apple/container/releases/latest',
      capabilities: ['status', 'recover', 'execute', 'cleanup']
    })
    vi.mocked(appleContainerSandboxMocks.recoverAppleContainerSandbox).mockResolvedValue({
      success: true,
      recovered: true,
      backend: 'apple_container',
      sandboxName: 'batshit-apple-sandbox-josh-recovered',
      workspaceRoot: process.cwd(),
      cwd: process.cwd(),
      network: 'batshit-apple-sandbox-internal',
      image: 'bash:5.2',
      version: 'container CLI version 0.12.3'
    })

    const status = await nativeToolService.getAppleContainerSandboxBackendStatus()
    const recovery = await nativeToolService.recoverAppleContainerSandboxBackend({
      userId: 'josh',
      workspaceRoot: process.cwd()
    })

    expect(status.available).toBe(true)
    expect(recovery.success).toBe(true)
    expect(recovery.backend).toBe('apple_container')
    expect(recovery.sandboxName).toBe('batshit-apple-sandbox-josh-recovered')
  })

  it('cleans Apple Container session sandboxes with the unified execution cleanup hook', async () => {
    vi.mocked(appleContainerSandboxMocks.cleanupAppleContainerSandboxesForSession).mockResolvedValue([
      'apple cleanup warning'
    ])

    const warnings = await nativeToolService.cleanupExecutionSandboxesForSession(
      'session_apple_cleanup'
    )

    expect(appleContainerSandboxMocks.cleanupAppleContainerSandboxesForSession).toHaveBeenCalledWith(
      'session_apple_cleanup'
    )
    expect(warnings).toContain('apple cleanup warning')
  })

  // Docker Sandbox runs through Docker's `sbx` CLI. The shared fake plays sbx v0.43.0 as
  // measured on 2026-09-18 (`tools/docker/test-fixtures/fake-sbx.mjs`).
  describe('Docker Sandbox through sbx', () => {
    // Vitest runs from batshit-app; the fixture sits beside the Docker host operator.
    const FAKE_SBX = path.resolve(process.cwd(), '../tools/docker/test-fixtures/fake-sbx.mjs')
    let binDir = ''
    let stateDir = ''
    let workspace = ''
    let originalPath: string | undefined
    let originalState: string | undefined

    beforeEach(async () => {
      expect((await stat(FAKE_SBX)).isFile()).toBe(true)
      binDir = await mkdtemp(path.join(os.tmpdir(), 'batshit-fake-sbx-bin-'))
      stateDir = await mkdtemp(path.join(os.tmpdir(), 'batshit-fake-sbx-state-'))
      workspace = await realpath(await mkdtemp(path.join(os.tmpdir(), 'batshit-sbx-workspace-')))
      // The mocked Apple home adapter does not bootstrap real mount folders.
      // Own them here instead of depending on the runner's existing ~/.batshit.
      const fixtureHome = path.join(await realpath(stateDir), 'home')
      await mkdir(fixtureHome)
      vi.spyOn(os, 'homedir').mockReturnValue(fixtureHome)
      const batshitHome = path.join(fixtureHome, '.batshit')
      vi.stubEnv('BATSHIT_HOME_DIR', batshitHome)
      vi.stubEnv('BATSHIT_AGENT_RUNTIME_ROOT', batshitHome)
      vi.stubEnv('BATSHIT_MANAGED_INSTALLS_ROOT', path.join(batshitHome, 'installs'))
      vi.stubEnv('BATSHIT_SANDBOX_PROTECTED_HOME_DIR', batshitHome)
      vi.stubEnv('CODEX_HOME', path.join(fixtureHome, '.codex'))
      vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(fixtureHome, '.claude'))
      await sandboxMounts.ensureBatshitHomeSandboxMountPaths(batshitHome)
      await writeFile(
        path.join(binDir, 'sbx'),
        `#!/bin/sh\nexec "${process.execPath}" "${FAKE_SBX}" "$@"\n`,
        'utf8'
      )
      await chmod(path.join(binDir, 'sbx'), 0o755)
      originalPath = process.env.PATH
      originalState = process.env.FAKE_SBX_STATE
      process.env.PATH = `${binDir}:${originalPath ?? ''}`
      process.env.FAKE_SBX_STATE = stateDir
    })

    afterEach(async () => {
      process.env.PATH = originalPath
      if (originalState === undefined) delete process.env.FAKE_SBX_STATE
      else process.env.FAKE_SBX_STATE = originalState
      delete process.env.FAKE_SBX_CREATE_MS
      delete process.env.FAKE_SBX_EXEC_MS
      delete process.env.FAKE_SBX_END_MS
      delete process.env.FAKE_SBX_CREATED_ELSEWHERE
      // Programs the fake left "inside" a sandbox, if a test failed before they were ended.
      for (const file of await readdir(path.join(stateDir, 'inside')).catch(() => [] as string[])) {
        const pid = Number(await readFile(path.join(stateDir, 'inside', file), 'utf8').catch(() => ''))
        if (pid > 0) {
          try {
            process.kill(pid, 'SIGKILL')
          } catch {}
        }
      }
      await rm(binDir, { recursive: true, force: true })
      await rm(stateDir, { recursive: true, force: true })
      await rm(workspace, { recursive: true, force: true })
    })

    const events = async () =>
      (await readFile(path.join(stateDir, 'events.log'), 'utf8').catch(() => ''))
        .split('\n')
        .filter(Boolean)
    const sandboxNames = async () =>
      (await readdir(path.join(stateDir, 'sandboxes')).catch(() => [] as string[]))
        .filter((file) => file.endsWith('.json'))
        .map((file) => file.replace(/\.json$/, ''))
        .sort()
    const bash = (command: string, sessionId?: string) =>
      nativeToolService.nativeBashExecute({
        userId: 'josh',
        ...(sessionId ? { sessionId } : {}),
        command,
        cwd: workspace,
        workspaceRoot: workspace,
        backend: 'docker_sandbox',
        accessMode: 'dangerous'
      })
    const seedSandbox = async (sandbox: { name: string; status: string; lastUsedAt: string; workspaces?: string[] }) => {
      await mkdir(path.join(stateDir, 'sandboxes'), { recursive: true })
      await writeFile(
        path.join(stateDir, 'sandboxes', `${sandbox.name}.json`),
        JSON.stringify({
          name: sandbox.name,
          agent: 'shell',
          status: sandbox.status,
          last_used_at: sandbox.lastUsedAt,
          workspaces: sandbox.workspaces ?? ['/tmp/elsewhere'],
          denyNetwork: ['**']
        }),
        'utf8'
      )
    }

    it.each(['execute', 'recover'] as const)('refuses protected roots before %s can reuse a current sandbox', async (action) => {
      const prior = process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR
      const privateHome = path.join(workspace, 'protected-home')
      process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR = privateHome
      const sessionId = action === 'execute' ? 'session_current_protected' : undefined
      const name = buildSbxSandboxName({ userId: 'josh', workspaceRoot: workspace, sessionId })
      await seedSandbox({ name, status: 'running', lastUsedAt: new Date().toISOString(), workspaces: [workspace] })
      const original = await readFile(path.join(stateDir, 'sandboxes', `${name}.json`), 'utf8')
      try {
        const result = action === 'execute' ? await bash('pwd', sessionId) : await nativeToolService.recoverSandboxBackend({ userId: 'josh', workspaceRoot: workspace })
        expect(result.success).toBe(false)
        expect(action === 'execute' ? result.reason : result.error?.message).toMatch(/protected|managed agent homes/)
        expect((await events()).filter((event) => /^(create |exec |rm |stop |policy deny )/.test(event))).toEqual([])
        expect(await readFile(path.join(stateDir, 'sandboxes', `${name}.json`), 'utf8')).toBe(original)
      } finally {
        if (prior === undefined) delete process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR
        else process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR = prior
      }
    })

    it.each(['descendant', 'aliased-missing-leaf'] as const)('refuses a %s protected-root overlap without sandbox effects', async (kind) => {
      const prior = process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR
      const home = path.join(workspace, 'hidden-home')
      await mkdir(home)
      let root = workspace
      if (kind === 'descendant') {
        root = path.join(home, 'agents', 'project')
        await mkdir(root, { recursive: true })
        process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR = home
      } else {
        const alias = path.join(stateDir, 'protected-alias')
        await symlink(home, alias)
        process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR = alias
      }
      try {
        const result = await nativeToolService.nativeBashExecute({ userId: 'josh', command: 'pwd', cwd: root, workspaceRoot: root, backend: 'docker_sandbox', accessMode: 'dangerous' })
        expect(result).toMatchObject({ success: false, errorCode: 'POLICY_BLOCKED' })
        expect(result.reason).toMatch(/protected|managed agent homes/)
        expect((await events()).filter((event) => /^(create |exec |rm |stop |policy deny )/.test(event))).toEqual([])
      } finally {
        if (prior === undefined) delete process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR
        else process.env.BATSHIT_SANDBOX_PROTECTED_HOME_DIR = prior
      }
    })

    it('fails closed on a strict admission metadata error before lifecycle effects', async () => {
      const denied = vi.spyOn(sandboxMounts, 'assertSandboxMountRootsSafe').mockRejectedValueOnce(Object.assign(new Error('Protected metadata is unreadable'), { code: 'EACCES' }))
      try {
        const result = await bash('pwd', 'session_metadata_denied')
        expect(result).toMatchObject({ success: false, errorCode: 'POLICY_BLOCKED' })
        expect(result.reason).toContain('Protected metadata is unreadable')
        expect((await events()).filter((event) => /^(create |exec |rm |stop |policy deny )/.test(event))).toEqual([])
      } finally { denied.mockRestore() }
    })

    // BL-61 (2026-09-21): a status check started Docker's sbx daemon and nothing ever stopped it.
    // A call whose output says it started the daemon records that, so quitting can stop it.
    describe('the sbx daemon a call started', () => {
      let recordDir = ''
      let originalRecordDir: string | undefined
      let originalOwner: string | undefined

      beforeEach(async () => {
        recordDir = await mkdtemp(path.join(os.tmpdir(), 'batshit-sbx-daemon-record-'))
        originalRecordDir = process.env.BATSHIT_SBX_DAEMON_STATE_DIR
        originalOwner = process.env.BATSHIT_VOICE_RUNTIME_OWNER
        process.env.BATSHIT_SBX_DAEMON_STATE_DIR = recordDir
        process.env.BATSHIT_VOICE_RUNTIME_OWNER = 'mac-app:/tmp/batshit-test-data'
      })

      afterEach(async () => {
        if (originalRecordDir === undefined) delete process.env.BATSHIT_SBX_DAEMON_STATE_DIR
        else process.env.BATSHIT_SBX_DAEMON_STATE_DIR = originalRecordDir
        if (originalOwner === undefined) delete process.env.BATSHIT_VOICE_RUNTIME_OWNER
        else process.env.BATSHIT_VOICE_RUNTIME_OWNER = originalOwner
        delete process.env.FAKE_SBX_STARTS_DAEMON
        await rm(recordDir, { recursive: true, force: true })
      })

      it('records which Batshit started it and when that call ran', async () => {
        process.env.FAKE_SBX_STARTS_DAEMON = '1'
        const before = Date.now()
        const status = await nativeToolService.getSandboxBackendStatus()
        const after = Date.now()

        expect(status.available).toBe(true)
        const record = JSON.parse(await readFile(path.join(recordDir, '.batshit-sbx-daemon-launch.json'), 'utf8'))
        expect(record.launchedBy).toBe('mac-app:/tmp/batshit-test-data')
        const [started, ended] = [Date.parse(record.callStartedAt), Date.parse(record.callEndedAt)]
        expect(started).toBeGreaterThanOrEqual(before)
        expect(ended).toBeGreaterThanOrEqual(started)
        expect(ended).toBeLessThanOrEqual(after)
      })

      it('writes nothing when no call started it (a daemon the user runs is never recorded)', async () => {
        const status = await nativeToolService.getSandboxBackendStatus()

        expect(status.available).toBe(true)
        expect(await readdir(recordDir)).toEqual([])
      })
    })

    it('creates a shell sandbox with all network denied, reuses it for the chat, and removes it at run end', async () => {
      const sessionId = 'session_sbx_reuse'
      const first = await bash('pwd', sessionId)
      const second = await bash('ls', sessionId)

      expect([first.reason ?? first.stdout, second.reason ?? second.stdout]).toEqual(['sbx ok\n', 'sbx ok\n'])
      expect(first.sandboxName).toBe(second.sandboxName)
      const name = first.sandboxName as string
      const batshitHome = path.join(os.homedir(), '.batshit')
      const afterRuns = await events()
      expect(afterRuns.filter((event) => event.startsWith('create '))).toEqual([
        `create --name ${name} --deny-network ** shell ${workspace} ${[
          'installs', 'tools', 'skills', 'portable-skills', 'voice-profiles',
          'workspaces', 'ab-profile'
        ].map((dir) => path.join(batshitHome, dir)).join(' ')}`
      ])
      expect(afterRuns).toContain(`policy deny network --sandbox ${name} **`)
      expect(afterRuns.filter((event) => event.startsWith('exec '))).toHaveLength(2)

      expect(await nativeToolService.cleanupDockerSandboxesForSession(sessionId)).toEqual([])
      expect(await events()).toContain(`rm --force ${name}`)
      expect(await sandboxNames()).toEqual([])
    })

    // A Stop ends a running command (2026-09-18). Each Stop lands once the fake sbx has logged
    // the step it is in, so it cannot land in the wrong one.
    const stopWhenLogged = async (prefix: string, stop: AbortController) => {
      for (let tries = 0; tries < 200; tries += 1) {
        if ((await events()).some((event) => event.startsWith(prefix))) {
          stop.abort('user')
          return Date.now()
        }
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      throw new Error(`the fake sbx never logged "${prefix}"`)
    }
    const stoppableBash = (command: string, sessionId: string, stop: AbortController) =>
      nativeToolService.nativeBashExecute({
        userId: 'josh',
        sessionId,
        command,
        cwd: workspace,
        workspaceRoot: workspace,
        backend: 'docker_sandbox',
        accessMode: 'dangerous',
        abortSignal: stop.signal
      })

    it('a Stop ends a running sbx exec instead of waiting for it', async () => {
      process.env.FAKE_SBX_EXEC_MS = '5000'
      const sessionId = 'session_sbx_stop'
      const stop = new AbortController()
      const running = stoppableBash('sleep 20', sessionId, stop)
      const stoppedAt = await stopWhenLogged('exec ', stop)

      const result = await running

      expect(Date.now() - stoppedAt).toBeLessThan(1_500)
      expect(result).toMatchObject({ success: false, stopped: true })
      expect(await events()).not.toContain(`exec-done ${result.sandboxName}`)
      // The chat's sandbox is still removed at run end.
      await nativeToolService.cleanupDockerSandboxesForSession(sessionId)
      expect(await sandboxNames()).toEqual([])
    })

    it('a Stop while the chat’s sandbox starts lets the start finish and never runs the command', async () => {
      process.env.FAKE_SBX_CREATE_MS = '600'
      const sessionId = 'session_sbx_stop_starting'
      const stop = new AbortController()
      const running = stoppableBash('pwd', sessionId, stop)
      await stopWhenLogged('create ', stop)

      const result = await running

      expect(result).toMatchObject({ success: false, stopped: true })
      const all = await events()
      expect(all.filter((event) => event.startsWith('exec '))).toEqual([])
      // The sandbox it started is the chat's, and goes at run end like any other.
      expect(await sandboxNames()).toHaveLength(1)
      await nativeToolService.cleanupDockerSandboxesForSession(sessionId)
      expect(await sandboxNames()).toEqual([])
    })

    // A Stop or timeout also ends what the command left running INSIDE the sandbox (2026-09-18).
    // Real sbx does neither on its own: measured, the whole command ran on inside after its
    // client was killed, and the client itself exited 28.9 s after its SIGTERM. The fake plays
    // the command's program inside as a real process (`inside/<tag>.pid`).
    const insidePrograms = async () =>
      (await readdir(path.join(stateDir, 'inside')).catch(() => [] as string[])).filter((file) =>
        file.endsWith('.pid')
      )
    const whenInsideRuns = async () => {
      for (let tries = 0; tries < 200; tries += 1) {
        const [file] = await insidePrograms()
        if (file) {
          const pid = Number(await readFile(path.join(stateDir, 'inside', file), 'utf8'))
          return { tag: file.replace(/\.pid$/, ''), pid }
        }
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      throw new Error('the fake sbx never started the command inside its sandbox')
    }
    const stoppedWithin = async (pid: number, ms: number) => {
      const deadline = Date.now() + ms
      while (Date.now() < deadline && isTestProcessRunning(pid)) {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      return !isTestProcessRunning(pid)
    }

    it('a Stop ends what the command left running inside the sandbox, before its result comes back', async () => {
      process.env.FAKE_SBX_EXEC_MS = '5000'
      // Longer than the client's 400 ms to its SIGKILL, so the result must wait for the end.
      process.env.FAKE_SBX_END_MS = '800'
      const stop = new AbortController()
      const running = stoppableBash('sleep 20', 'session_sbx_stop_inside', stop)
      const inside = await whenInsideRuns()
      const stoppedAt = Date.now()
      stop.abort('user')

      const result = await running

      expect(Date.now() - stoppedAt).toBeLessThan(2_000)
      expect(result).toMatchObject({ success: false, stopped: true })
      const all = await events()
      // The command carried its tag, and the end ran in the same sandbox with that tag, and was
      // done before the result.
      expect(all.some((event) => event.startsWith('exec ') && event.includes(`BATSHIT_COMMAND_ID=${inside.tag}`))).toBe(true)
      expect(all).toContain(`end-done ${result.sandboxName} ${inside.tag}`)
      expect(await stoppedWithin(inside.pid, 1_000)).toBe(true)
    })

    it('a timeout ends what the command left running inside the sandbox, the same way', async () => {
      process.env.FAKE_SBX_EXEC_MS = '5000'
      const started = Date.now()
      const running = nativeToolService.nativeBashExecute({
        userId: 'josh',
        sessionId: 'session_sbx_timeout_inside',
        command: 'sleep 20',
        cwd: workspace,
        workspaceRoot: workspace,
        backend: 'docker_sandbox',
        accessMode: 'dangerous',
        timeoutMs: 1_000
      })
      const inside = await whenInsideRuns()

      const result = await running

      expect(Date.now() - started).toBeLessThan(3_000)
      expect(result).toMatchObject({ success: false, timedOut: true })
      expect(await events()).toContain(`end ${result.sandboxName} ${inside.tag}`)
      expect(await stoppedWithin(inside.pid, 1_000)).toBe(true)
    })

    it('a command that finishes by itself needs no end command', async () => {
      process.env.FAKE_SBX_EXEC_MS = '200'
      const result = await bash('sleep 0.2', 'session_sbx_finishes')

      expect(result).toMatchObject({ success: true })
      expect((await events()).some((event) => event.startsWith('end '))).toBe(false)
    })

    it('reuses a sandbox sbx stopped while idle instead of replacing it', async () => {
      const sessionId = 'session_sbx_idle'
      const first = await bash('pwd', sessionId)
      const name = first.sandboxName as string
      // sbx stops a sandbox about 30 s after its last command; `exec` starts it again.
      execFileSync(path.join(binDir, 'sbx'), ['stop', name], { env: process.env })

      const second = await bash('ls', sessionId)

      expect(second.success).toBe(true)
      expect(second.sandboxName).toBe(name)
      const all = await events()
      expect(all.filter((event) => event.startsWith('create '))).toHaveLength(1)
      expect(all.filter((event) => event.startsWith('rm '))).toEqual([])
    })

    it('removes a one-shot sandbox as soon as its command ends', async () => {
      const result = await bash('pwd')

      expect(result.success).toBe(true)
      expect(await events()).toContain(`rm --force ${result.sandboxName}`)
      expect(await sandboxNames()).toEqual([])
    })

    it('prunes only Batshit sandboxes left unused for an hour, never a chat’s idle one', async () => {
      const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString()
      await seedSandbox({ name: 'batshit-josh-sdeadbeef-0000000001', status: 'stopped', lastUsedAt: hoursAgo(2) })
      await seedSandbox({ name: 'batshit-josh-sfeedface-0000000002', status: 'stopped', lastUsedAt: hoursAgo(0.02) })
      await seedSandbox({ name: 'someone-elses-sandbox', status: 'stopped', lastUsedAt: hoursAgo(5) })

      const result = await bash('pwd')

      expect(result.success).toBe(true)
      const removals = (await events()).filter((event) => event.startsWith('rm '))
      expect(removals).toEqual([
        `rm --force ${result.sandboxName}`,
        'rm --force batshit-josh-sdeadbeef-0000000001'
      ])
      expect(await sandboxNames()).toEqual(['batshit-josh-sfeedface-0000000002', 'someone-elses-sandbox'])
    })

    // F-P5-1: the API lane runs one step's bash calls in parallel.
    it('creates a chat sandbox once when its first bash calls arrive together', async () => {
      process.env.FAKE_SBX_CREATE_MS = '300'
      const results = await Promise.all(
        ['pwd', 'ls', 'git status'].map((command) => bash(command, 'session_parallel_first_calls'))
      )

      expect(results.map((result) => result.reason ?? result.stdout)).toEqual(['sbx ok\n', 'sbx ok\n', 'sbx ok\n'])
      const name = results[0].sandboxName
      expect(results.map((result) => result.sandboxName)).toEqual([name, name, name])
      const all = await events()
      expect(all.filter((event) => event.startsWith('create '))).toHaveLength(1)
      expect(all.filter((event) => event.startsWith(`exec `))).toHaveLength(3)
      expect(all.filter((event) => event.startsWith('rm '))).toEqual([])
    })

    it('uses a sandbox another process created between the list and the create', async () => {
      const sessionId = 'session_sbx_created_elsewhere'
      const name = buildSbxSandboxName({ userId: 'josh', workspaceRoot: workspace, sessionId })
      process.env.FAKE_SBX_CREATED_ELSEWHERE = name

      const result = await bash('pwd', sessionId)

      expect(result.reason ?? result.stdout).toBe('sbx ok\n')
      expect(result.sandboxName).toBe(name)
      expect((await events()).filter((event) => event.startsWith('create '))).toHaveLength(1)
    })

    it('says to sign in, or to run the one-time network setup, instead of failing vaguely', async () => {
      await writeFile(path.join(stateDir, '.not-signed-in'), '')
      const signedOut = await bash('pwd', 'session_sbx_setup')
      expect(signedOut.success).toBe(false)
      expect(signedOut.errorCode).toBe('SANDBOX_UNAVAILABLE')
      expect(signedOut.reason).toContain('Run `sbx login`')

      await rm(path.join(stateDir, '.not-signed-in'))
      await writeFile(path.join(stateDir, '.policy-not-initialized'), '')
      const noPreset = await bash('pwd', 'session_sbx_setup')
      expect(noPreset.success).toBe(false)
      expect(noPreset.reason).toContain('Run `sbx policy init balanced`')
    })

    it('reports whether sbx is ready in the Docker Sandbox status', async () => {
      const ready = await nativeToolService.getSandboxBackendStatus()
      expect(ready).toMatchObject({ available: true, cli: 'sbx', version: 'sbx version: v0.43.0-fake', reason: null })

      await writeFile(path.join(stateDir, '.not-signed-in'), '')
      const signedOut = await nativeToolService.getSandboxBackendStatus()
      expect(signedOut.available).toBe(false)
      expect(signedOut.reason).toContain('Run `sbx login`')

      await rm(path.join(stateDir, '.not-signed-in'))
      await writeFile(path.join(stateDir, '.policy-not-initialized'), '')
      const noPreset = await nativeToolService.getSandboxBackendStatus()
      expect(noPreset.available).toBe(false)
      expect(noPreset.reason).toContain('Run `sbx policy init balanced`')
    })

    it('runs no sbx command at run end for a chat that never used Docker Sandbox', async () => {
      expect(await nativeToolService.cleanupDockerSandboxesForSession('session_apple_only')).toEqual([])
      expect(await events()).toEqual([])
    })

    it('has nothing to clean, and no warning, when sbx has gone missing', async () => {
      const sessionId = 'session_sbx_removed'
      expect((await bash('pwd', sessionId)).success).toBe(true)
      process.env.PATH = path.dirname(process.execPath)

      expect(await nativeToolService.cleanupDockerSandboxesForSession(sessionId)).toEqual([])
      const status = await nativeToolService.getSandboxBackendStatus()
      expect(status.available).toBe(false)
      expect(status.reason).toContain('brew install docker/tap/sbx')
    })
  })

  it('blocks non-allowlisted automation commands in Agent mode', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'agent'
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: { command: 'mkdir scratch' },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_primary',
        mode: 'mode1',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('POLICY_BLOCKED')
    expect(result.error?.message).toMatch(/agent mode policy/i)
  })

  it('requires approval for zsh file substitution in Agent mode automation dispatch', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-zsh-substitution-'))
    try {
      vi.mocked(redis.getProjectPreferences).mockResolvedValue({ default_workspace_path: tempWorkspace } as any)
      vi.mocked(redis.get).mockResolvedValue({
        user_id: 'josh',
        provider_specific_settings: {
          nativeTools: { bashEnabled: true, executionBackend: 'local', bashAccessMode: 'agent' }
        }
      } as any)
      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh', action: 'bash_execute',
        payloadInput: { command: 'ls =(touch forbidden.ts)' },
        context: { session_id: 'session_zsh_substitution', agent_id: 'agent_primary', mode: 'mode1', actor_type: 'primary' }
      })
      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('POLICY_BLOCKED')
      expect(result.error?.message).toMatch(/agent mode policy/i)
      await expect(stat(path.join(tempWorkspace, 'forbidden.ts'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('requires an explicit allow-list entry for shell writes in Agent mode automation dispatch', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-dispatch-agent-write-'))
    try {
      const targetFile = path.join(tempWorkspace, 'notes', 'notes.txt')
      vi.mocked(redis.getProjectPreferences).mockResolvedValue({
        default_workspace_path: tempWorkspace
      } as any)
      vi.mocked(redis.get).mockResolvedValue({
        user_id: 'josh',
        provider_specific_settings: {
          nativeTools: {
            bashEnabled: true,
            executionBackend: 'local',
            bashAccessMode: 'agent'
          }
        }
      } as any)

      const command = `set -euo pipefail
mkdir -p notes
cat > notes/notes.txt <<'EOF'
alpha
beta
gamma
EOF
wc -l notes/notes.txt`

      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: { command },
        context: {
          session_id: 'session_agent_mode_write',
          agent_id: 'agent_primary',
          mode: 'mode1',
          actor_type: 'primary'
        }
      })

      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('POLICY_BLOCKED')
      expect(result.error?.message).toMatch(/agent mode policy/i)
      await expect(stat(targetFile)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('auto-allows setup-wrapped apply_patch edits in Agent mode automation dispatch', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-dispatch-agent-edit-'))
    try {
      const targetFile = path.join(tempWorkspace, 'NOTES.md')
      await writeFile(targetFile, 'alpha\n', 'utf8')
      vi.mocked(redis.getProjectPreferences).mockResolvedValue({
        default_workspace_path: tempWorkspace
      } as any)
      vi.mocked(redis.get).mockResolvedValue({
        user_id: 'josh',
        provider_specific_settings: {
          nativeTools: {
            bashEnabled: true,
            executionBackend: 'local',
            bashAccessMode: 'agent'
          }
        }
      } as any)

      const command = `set -euo pipefail
cd ${tempWorkspace}
apply_patch <<'PATCH'
*** Begin Patch
*** Update File: NOTES.md
@@
-alpha
+beta
*** End Patch
PATCH`

      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: { command },
        context: {
          session_id: 'session_agent_mode_edit',
          agent_id: 'agent_primary',
          mode: 'mode1',
          actor_type: 'primary'
        }
      })

      expect(result.success).toBe(true)
      expect(result.error).toBeUndefined()
      expect(result.data?.mappedToolName).toBe('batshit_server_edit_file')
      expect(result.data?.managedApplyPatch?.managed).toBe(true)
      expect(await readFile(targetFile, 'utf8')).toBe('beta\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks a mapped edit followed by an ambiguous interpreter heredoc in Agent mode automation dispatch', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-dispatch-agent-edit-verify-'))
    try {
      const targetFile = path.join(tempWorkspace, 'notes.txt')
      await writeFile(targetFile, 'alpha\nbeta\ngamma\n', 'utf8')
      vi.mocked(redis.getProjectPreferences).mockResolvedValue({
        default_workspace_path: tempWorkspace
      } as any)
      vi.mocked(redis.get).mockResolvedValue({
        user_id: 'josh',
        provider_specific_settings: {
          nativeTools: {
            bashEnabled: true,
            executionBackend: 'local',
            bashAccessMode: 'agent'
          }
        }
      } as any)

      const command = `perl -pi -e 's/^beta$/bravo/' ${targetFile}
python3 - <<'PY'
from pathlib import Path
p=Path(${JSON.stringify(targetFile)})
print(p.read_text())
PY`

      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: { command },
        context: {
          session_id: 'session_agent_mode_edit_verify',
          agent_id: 'agent_primary',
          mode: 'mode1',
          actor_type: 'primary'
        }
      })

      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('POLICY_BLOCKED')
      expect(result.error?.message).toMatch(/agent mode policy/i)
      expect(await readFile(targetFile, 'utf8')).toBe('alpha\nbeta\ngamma\n')
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  // The edit's two copies used to ride on this result, so the model read both in its loop (and
  // every later call in the run sent them again), with the n8n dispatch, the SSE event, and the
  // Execution Viewer carrying them too. Only their diff leaves `nativeBashExecute` now.
  describe('an in-place edit reports its diff, never the copies it was built from', () => {
    async function runEdit(initial: string, command: (file: string) => string) {
      seedCommandOwner('agent_primary')
      const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-bash-edit-diff-'))
      const targetFile = path.join(tempWorkspace, 'notes.txt')
      await writeFile(targetFile, initial, 'utf8')
      vi.mocked(redis.getProjectPreferences).mockResolvedValue({ default_workspace_path: tempWorkspace } as any)
      vi.mocked(redis.get).mockResolvedValue({
        user_id: 'josh',
        provider_specific_settings: {
          nativeTools: { bashEnabled: true, executionBackend: 'local', bashAccessMode: 'dangerous' }
        }
      } as any)
      try {
        const result = await nativeToolService.dispatchNativeAutomationPackAction({
          userId: 'josh',
          action: 'bash_execute',
          payloadInput: { command: command(targetFile) },
          context: { session_id: 'session_edit_diff', agent_id: 'agent_primary', mode: 'mode1', actor_type: 'primary' }
        })
        return { data: result.data, targetFile }
      } finally {
        await rm(tempWorkspace, { recursive: true, force: true })
      }
    }

    it('reports the changed lines', async () => {
      const { data } = await runEdit('alpha\nbeta\n', (file) => `perl -pi -e 's/^beta$/bravo/' ${file}`)

      expect(data?.diff).toBe('--- Before\n+++ After\n    1 | alpha\n-   2 | beta\n+   2 | bravo\n    3 | ')
      expect(data).not.toHaveProperty('before')
      expect(data).not.toHaveProperty('after')
    })

    it('says when the command left the file as it was', async () => {
      const { data, targetFile } = await runEdit('alpha\nbeta\n', (file) => `perl -pi -e 's/^zzz$/yyy/' ${file}`)

      expect(data?.diff).toBe(`No changes: the command left ${targetFile} exactly as it was.`)
    })

    // An empty file read as "no copy", so these edits kept saying "Diff unavailable".
    it('still has a diff when the edit fills an empty file or empties one', async () => {
      const filled = await runEdit(
        '',
        (file) =>
          `python3 - <<'PY'\nfrom pathlib import Path\np = Path('${file}')\np.write_text(p.read_text() + 'hello\\n')\nPY`
      )
      const emptied = await runEdit('alpha\nbeta\n', (file) => `perl -0pi -e 's/.*//s' ${file}`)

      expect(filled.data?.diff).toBe('--- Before\n+++ After\n+   1 | hello\n    1 | ')
      expect(emptied.data?.diff).toBe('--- Before\n+++ After\n-   1 | alpha\n-   2 | beta\n    3 | ')
    })

    it('takes no copies of a file a patch edits: the patch is the diff', async () => {
      const { data } = await runEdit(
        'alpha\n',
        (file) => `apply_patch <<'PATCH'\n*** Begin Patch\n*** Update File: ${file}\n@@\n-alpha\n+beta\n*** End Patch\nPATCH`
      )

      expect(data?.managedApplyPatch?.managed).toBe(true)
      expect(data).not.toHaveProperty('diff')
      expect(data).not.toHaveProperty('before')
    })
  })

  it('applies subagent native overrides while inheriting backend from the parent primary agent', async () => {
    vi.mocked(redis.get).mockImplementation(async (key: string) => {
      if (key === 'agent:agent_parent') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              bashEnabled: true,
              executionBackend: 'local',
              bashAccessMode: 'dangerous'
            }
          }
        } as any
      }

      return null as any
    })

    vi.mocked(redis.json.get).mockImplementation(async (key: string) => {
      if (key === 'subagent:agent_sub') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              bashAccessMode: 'plan',
              executionBackend: 'docker_sandbox'
            }
          }
        } as any
      }

      return null as any
    })

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: { command: 'mkdir scratch' },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_sub',
        mode: 'mode1',
        actor_type: 'subagent',
        parent_agent_id: 'agent_parent'
      }
    })

    expect(result.backend).toBe('local')
    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('POLICY_BLOCKED')
    expect(result.error?.message).toMatch(/plan mode/i)
  })

  // SA-139 R2 (review N1): a record of a removed n8n Subagent type owns nothing, like a missing
  // one, so its own settings never merge. Here they would have turned Bash on in plan mode; the
  // parent's Bash stays off. Both refuse `mkdir`, so no command runs either way.
  it('never merges the settings of a Subagent of a removed n8n type', async () => {
    vi.mocked(redis.get).mockImplementation(async (key: string) => key === 'agent:agent_parent'
      ? { user_id: 'josh', provider_specific_settings: { nativeTools: { bashEnabled: false, executionBackend: 'local' } } } as any
      : null as any)
    vi.mocked(redis.json.get).mockImplementation(async (key: string) => key === 'subagent:agent_sub'
      ? { user_id: 'josh', subagentType: 'n8n-workflow',
          provider_specific_settings: { nativeTools: { bashEnabled: true, bashAccessMode: 'plan' } } } as any
      : null as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: { command: 'mkdir scratch' },
      context: { session_id: 'session_demo', agent_id: 'agent_sub', mode: 'mode1', actor_type: 'subagent', parent_agent_id: 'agent_parent' }
    })

    expect(result.success).toBe(false)
    expect(result.error?.message).not.toMatch(/plan mode/i)
    expect(result.error).toMatchObject({ code: 'ACTION_DISABLED' })
  })

  it('inherits the parent session project path for delegated subagent bash execution', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-subagent-project-'))
    const resolvedWorkspace = await realpath(tempWorkspace).catch(() => tempWorkspace)

    vi.mocked(redis.get).mockImplementation(async (key: string) => {
      if (key === 'agent:agent_parent') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              bashEnabled: true,
              executionBackend: 'local',
              bashAccessMode: 'dangerous'
            }
          }
        } as any
      }

      return null as any
    })

    vi.mocked(redis.json.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true
        }
      }
    } as any)

    vi.mocked(redis.getSession).mockResolvedValue({
      metadata: {
        projectPath: tempWorkspace
      }
    } as any)

    try {
      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'bash_execute',
        payloadInput: { command: 'pwd' },
        context: {
          session_id: 'session_subagent_project',
          agent_id: 'agent_sub',
          mode: 'mode3',
          actor_type: 'subagent',
          parent_agent_id: 'agent_parent'
        }
      })

      expect(result.success).toBe(true)
      expect(result.data?.cwd).toBe(resolvedWorkspace)
      expect(result.data?.workspaceRoot).toBe(resolvedWorkspace)
      expect(String(result.data?.stdout || '')).toContain(resolvedWorkspace)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('lets subagent native overrides enable agent_browser_use while inheriting backend from the parent primary agent', async () => {
    vi.mocked(redis.getUserSettings).mockResolvedValue({ admin_settings: { agent_browser: { runtimeMode: 'chrome-cdp', cdpPort: 9444 } } } as any)
    const runner = vi.fn(async ({ args }) => {
      if (Array.isArray(args) && args[0] === '--version') {
        return {
          command: 'agent-browser',
          args,
          stdout: 'agent-browser 0.3.0',
          stderr: '',
          exitCode: 0,
          signal: null,
          timedOut: false,
          durationMs: 5,
          truncated: false
        }
      }

      return {
        command: 'agent-browser',
        args,
        stdout: JSON.stringify({
          success: true,
          data: {
            title: 'Example Title'
          }
        }),
        stderr: '',
        exitCode: 0,
        signal: null,
        timedOut: false,
        durationMs: 5,
        truncated: false
      }
    })
    nativeToolService.__setAgentBrowserCliRunnerForTests(runner)
    vi.mocked(redis.get).mockImplementation(async (key: string) => {
      if (key === 'agent:agent_parent') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              agentBrowserEnabled: false,
              executionBackend: 'local'
            }
          }
        } as any
      }

      return null as any
    })

    vi.mocked(redis.json.get).mockImplementation(async (key: string) => {
      if (key === 'subagent:agent_sub') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              agentBrowserEnabled: true
            }
          }
        } as any
      }

      return null as any
    })

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'agent_browser_use',
      payloadInput: {
        toolName: 'get title'
      },
      context: {
        session_id: 'session_subagent_browser',
        agent_id: 'agent_sub',
        mode: 'mode3',
        actor_type: 'subagent',
        parent_agent_id: 'agent_parent'
      }
    })

    expect(result.success).toBe(true)
    expect(result.backend).toBe('local')
    expect(result.action).toBe('agent_browser_use')
    expect(result.data?.toolName).toBe('get_title')
    expect(result.data?.result?.title).toBe('Example Title')

    const executeCall = runner.mock.calls[1]?.[0]
    expect(executeCall.args).toEqual([
      '--cdp',
      'http://127.0.0.1:9444',
      '--headed',
      '--json',
      'get',
      'title'
    ])
  })

  it('dispatches artifact_find through the native automation pack for primary agents', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          artifactRuntimeEnabled: true
        }
      }
    } as any)

    const findControlsSpy = vi.spyOn(fabricRegistry, 'findControls').mockResolvedValue({
      results: [
        {
          controlId: 'use.artifact.demo_tool',
          sourceType: 'artifact',
          executorType: 'artifact_use',
          title: 'Demo Tool',
          description: 'Demo runtime tool',
          riskLevel: 'safe',
          status: 'published',
          tags: ['artifact'],
          schemaHint: 'prompt (string)'
        }
      ],
      totalMatches: 1,
      query: 'demo',
      limit: 5
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'artifact_find',
      payloadInput: {
        query: 'demo',
        includeSchema: true,
        limit: 5
      },
      context: {
        session_id: 'session_artifact_find_primary',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(true)
    expect(result.action).toBe('artifact_find')
    expect(result.data?.totalMatches).toBe(1)
    expect(findControlsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'josh',
        agentId: 'agent_primary',
        runtimeMode: 'mode2',
        query: 'demo',
        includeSchema: true,
        limit: 5,
        allowedControlIds: expect.arrayContaining(['use.artifact.*'])
      })
    )

    findControlsSpy.mockRestore()
  })

  it('dispatches artifact_use through the native automation pack with subagent scope', async () => {
    vi.mocked(redis.get).mockImplementation(async (key: string) => {
      if (key === 'agent:agent_parent') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              artifactRuntimeEnabled: true,
              executionBackend: 'local'
            }
          }
        } as any
      }

      return null as any
    })

    vi.mocked(redis.json.get).mockImplementation(async (key: string) => {
      if (key === 'subagent:agent_sub') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              artifactRuntimeEnabled: true
            }
          }
        } as any
      }

      return null as any
    })

    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({
      success: true,
      controlId: 'use.artifact.demo_tool',
      dryRun: false,
      riskLevel: 'safe',
      status: 'published',
      result: {
        ok: true
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'artifact_use',
      payloadInput: {
        control_id: 'use.artifact.demo_tool',
        prompt: 'Generate a hero image',
        zone: 'panel'
      },
      context: {
        session_id: 'session_artifact_use_subagent',
        agent_id: 'agent_sub',
        mode: 'mode3',
        actor_type: 'subagent',
        parent_agent_id: 'agent_parent'
      }
    })

    expect(result.success).toBe(true)
    expect(result.action).toBe('artifact_use')
    expect(result.data?.controlId).toBe('use.artifact.demo_tool')
    expect(useControlSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'josh',
        controlId: 'use.artifact.demo_tool',
        agentId: 'agent_sub',
        sessionId: 'session_artifact_use_subagent',
        runtimeMode: 'mode3',
        input: {
          prompt: 'Generate a hero image',
          zone: 'panel'
        },
        allowedControlIds: expect.arrayContaining(['use.artifact.*'])
      })
    )

    useControlSpy.mockRestore()
  })

  it('returns ACTION_DISABLED when artifact runtime is turned off for automation-pack requests', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          artifactRuntimeEnabled: false
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'artifact_find',
      payloadInput: {
        query: 'demo'
      },
      context: {
        session_id: 'session_artifact_disabled',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('ACTION_DISABLED')
    expect(result.error?.message).toMatch(/artifact_find/i)
  })

  it('returns ACTION_DISABLED when CLI Tools are turned off for automation-pack requests', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          cliToolsEnabled: false
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'cli_tool_find',
      payloadInput: {
        query: 'demo'
      },
      context: {
        session_id: 'session_cli_tools_disabled',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('ACTION_DISABLED')
    expect(result.error?.message).toMatch(/cli_tool_find/i)
  })

  it('dispatches batshit_tool_search through the native automation pack with typed MCP refs', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          dynamicMcpEnabled: true
        }
      }
    } as any)
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        sample_tool: {
          description: 'Search sample data',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string' }
            },
            required: ['query']
          },
          execute: vi.fn()
        }
      },
      metadata: new Map([
        [
          'sample_tool',
          {
            gatewayId: 'gw_ctx',
            gatewayName: 'Context Gateway',
            gatewayType: 'custom',
            mcpServerName: 'sample',
            originalToolName: 'sample_tool'
          }
        ]
      ])
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_search',
      payloadInput: {
        family: 'mcp',
        query: 'sample'
      },
      context: {
        session_id: 'session_broker_search',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(true)
    expect(result.action).toBe('batshit_tool_search')
    expect(result.data?.operationKind).toBe('tool_find')
    expect(result.data?.results?.[0]).toMatchObject({
      ref: 'mcp:sample_tool',
      family: 'mcp',
      title: 'sample_tool'
    })
    expect(result.data?.results?.[0]?.hint).toBe('required: query:string')
  })

  it('dispatches subagent batshit_tool_search with subagent artifact visibility scope', async () => {
    vi.mocked(redis.get).mockImplementation(async (key: string) => {
      if (key === 'agent:agent_parent') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              artifactRuntimeEnabled: true
            }
          }
        } as any
      }

      return null as any
    })

    vi.mocked(redis.json.get).mockImplementation(async (key: string) => {
      if (key === 'subagent:agent_sub') {
        return {
          user_id: 'josh',
          provider_specific_settings: {
            nativeTools: {
              artifactRuntimeEnabled: true
            }
          }
        } as any
      }

      return null as any
    })

    vi.mocked(resolveDynamicMcpGatewayScope).mockResolvedValue({
      resolvedGateways: [],
      source: 'none'
    } as any)

    const findControlsSpy = vi.spyOn(fabricRegistry, 'findControls').mockResolvedValue({
      results: [
        {
          controlId: 'use.artifact.sample-run-only-artifact',
          sourceType: 'artifact',
          executorType: 'artifact_use',
          title: 'Sample Run Only Artifact',
          description: 'Invoke run-only artifact trigger.',
          riskLevel: 'safe',
          status: 'published',
          tags: ['artifact', 'run-only'],
          schemaHint: 'run-only trigger'
        }
      ],
      totalMatches: 1,
      query: 'Sample Run Only Artifact',
      limit: 5
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_search',
      payloadInput: {
        family: 'artifact',
        query: 'Sample Run Only Artifact',
        limit: 5
      },
      context: {
        session_id: 'session_broker_search_subagent',
        agent_id: 'agent_sub',
        parent_agent_id: 'agent_parent',
        mode: 'mode3',
        actor_type: 'subagent'
      }
    })

    expect(result.success).toBe(true)
    expect(result.action).toBe('batshit_tool_search')
    expect(result.data?.results?.[0]).toMatchObject({
      ref: 'artifact:use.artifact.sample-run-only-artifact',
      family: 'artifact',
      title: 'Sample Run Only Artifact'
    })
    expect(findControlsSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'josh',
        agentId: 'agent_sub',
        runtimeMode: 'mode3',
        query: 'Sample Run Only Artifact',
        allowedControlIds: expect.arrayContaining(['use.artifact.*'])
      })
    )

    findControlsSpy.mockRestore()
  })

  it('dispatches batshit_tool_use through the native automation pack with typed MCP refs', async () => {
    const executeMock = vi.fn().mockResolvedValue({ ok: true })
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          dynamicMcpEnabled: true
        }
      }
    } as any)
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        sample_tool: {
          execute: executeMock
        }
      },
      metadata: new Map()
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_use',
      payloadInput: {
        ref: 'mcp:sample_tool',
        input: {
          query: 'hello'
        }
      },
      context: {
        session_id: 'session_broker_use',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(true)
    expect(result.action).toBe('batshit_tool_use')
    expect(executeMock).toHaveBeenCalledWith({ query: 'hello' }, { abortSignal: undefined })
    expect(result.data).toMatchObject({
      success: true,
      ref: 'mcp:sample_tool',
      family: 'mcp',
      target: 'sample_tool',
      operationKind: 'dynamic_use'
    })
  })

  it('BL-1290: the dispatch drops a forged top-level messageId from MCP params and keeps a nested one', async () => {
    const executeMock = vi.fn().mockResolvedValue({ ok: true })
    vi.mocked(redis.get).mockResolvedValue({ user_id: 'josh', provider_specific_settings: { nativeTools: { dynamicMcpEnabled: true } } } as any)
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({ tools: { sample_tool: { execute: executeMock } }, metadata: new Map() } as any)
    const context = { session_id: 'session_broker_use', agent_id: 'agent_primary', mode: 'mode2', actor_type: 'primary' }
    const forged = await nativeToolService.dispatchNativeAutomationPackAction({ userId: 'josh', action: 'batshit_tool_use',
      payloadInput: { ref: 'mcp:sample_tool', input: { query: 'hello' }, messageId: 'forged-reply' }, context })
    const nested = await nativeToolService.dispatchNativeAutomationPackAction({ userId: 'josh', action: 'batshit_tool_use',
      payloadInput: { ref: 'mcp:sample_tool', input: { query: 'hello', messageId: 'tool-own-field' } }, context })
    expect(forged.success).toBe(true); expect(nested.success).toBe(true)
    expect(executeMock.mock.calls.map(call => call[0])).toEqual([{ query: 'hello' }, { query: 'hello', messageId: 'tool-own-field' }])
  })

  it('BL-1290: the dispatch hands a strict control exactly the model input when the model forges a messageId', async () => {
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({ success: true, controlId: settingsMemoryProfile.controlId, result: { ok: true } } as any)
    try {
      vi.mocked(redis.get).mockResolvedValue({ user_id: 'josh', provider_specific_settings: { nativeTools: { fabricEnabled: true, batshitToolsEnabled: true } } } as any)
      const input = settingsMemoryInput()
      await nativeToolService.dispatchNativeAutomationPackAction({ userId: 'josh', action: 'batshit_tool_use',
        payloadInput: { ref: `fabric:${settingsMemoryProfile.controlId}`, input, messageId: 'forged-reply' },
        context: { session_id: 'session_lane', agent_id: 'agent_primary', mode: 'mode4', actor_type: 'primary' }, actorType: 'service', delegatedRun: false })
      expect(useControlSpy).toHaveBeenCalledTimes(1)
      expect(useControlSpy.mock.calls[0][0].input).toEqual(input)
    } finally { useControlSpy.mockRestore() }
  })

  it('passes the scoped callback project path into n8n brokered MCP search and use', async () => {
    const executeMock = vi.fn().mockResolvedValue({ ok: true })
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          dynamicMcpEnabled: true
        }
      }
    } as any)
    vi.mocked(redis.getSession).mockResolvedValue({
      metadata: {
        projectPath: '/Users/example/hello'
      }
    } as any)
    vi.mocked(mcpGatewayDiscovery.loadToolsForUser).mockResolvedValue({
      tools: {
        read_text_file: {
          execute: executeMock
        }
      },
      metadata: new Map()
    } as any)

    const searchResult = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_search',
      payloadInput: {
        family: 'mcp',
        query: 'read text file'
      },
      context: {
        session_id: 'session_project_mcp',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      },
      projectPath: '/Users/example/batshit'
    })

    expect(searchResult.success).toBe(true)
    expect(mcpGatewayDiscovery.loadToolsForUser).toHaveBeenLastCalledWith(
      'josh',
      [],
      undefined,
      {
        skipFiltering: true,
        projectPath: '/Users/example/batshit'
      }
    )

    const useResult = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_use',
      payloadInput: {
        ref: 'mcp:read_text_file',
        input: {
          path: '/Users/example/batshit/README.md'
        }
      },
      context: {
        session_id: 'session_project_mcp',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      },
      projectPath: '/Users/example/batshit'
    })

    expect(useResult.success).toBe(true)
    expect(executeMock).toHaveBeenCalledWith(
      { path: '/Users/example/batshit/README.md' },
      { abortSignal: undefined }
    )
    expect(mcpGatewayDiscovery.loadToolsForUser).toHaveBeenLastCalledWith(
      'josh',
      [],
      undefined,
      {
        skipFiltering: true,
        projectPath: '/Users/example/batshit'
      }
    )
  })

  it('rejects direct dynamic_mcp actions in the n8n automation pack', async () => {
    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'dynamic_mcp_find',
      payloadInput: {
        query: 'filesystem'
      },
      context: {
        session_id: 'session_direct_dynamic_rejected',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('INVALID_ACTION')
    expect(result.error?.message).not.toContain('dynamic_mcp_find')
    expect(result.error?.message).toContain('batshit_tool_search')
    expect(result.error?.message).toContain('batshit_tool_use')
  })

  it('blocks broad Fabric refs through the n8n native automation broker', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          batshitToolsEnabled: true
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_use',
      payloadInput: {
        ref: 'fabric:sys.artifact.list',
        input: {}
      },
      context: {
        session_id: 'session_broker_fabric_blocked',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.action).toBe('batshit_tool_use')
    expect(result.error?.message).toMatch(/Fabric tools are not enabled/i)
    expect(result.error?.details).toMatchObject({
      ref: 'fabric:sys.artifact.list',
      family: 'fabric',
      target: 'sys.artifact.list'
    })
  })

  it('dispatches runtime_addon_prepare through the native automation pack without broad Fabric', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          batshitToolsEnabled: true
        }
      }
    } as any)

    const prepareSpy = vi.spyOn(runtimeAddons, 'prepareRuntimeAddon').mockResolvedValue({
      id: 'fbx2vrma',
      title: 'FBX-to-VRMA Worker',
      route: 'sidecar/profile',
      state: 'waiting',
      running: false,
      supported: false,
      dockerUnsupported: true,
      canStartAutomatically: false,
      requiresOperator: true,
      operatorCommand:
        'docker compose --env-file .env.docker --profile fbx2vrma up -d --build fbx2vrma-worker',
      nextSteps: ['Run the approved Compose command, then re-check status.']
    } as any)
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl')

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'runtime_addon_prepare',
      payloadInput: {
        addon_id: 'fbx2vrma'
      },
      context: {
        session_id: 'session_runtime_addon_prepare',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(true)
    expect(result.action).toBe('runtime_addon_prepare')
    expect(result.data?.addon).toMatchObject({
      id: 'fbx2vrma',
      canStartAutomatically: false,
      requiresOperator: true
    })
    expect(prepareSpy).toHaveBeenCalledWith('fbx2vrma')
    expect(useControlSpy).not.toHaveBeenCalled()

    prepareSpy.mockRestore()
    useControlSpy.mockRestore()
  })

  it('dispatches runtime_addon_start through the native automation pack via the operator bridge', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          batshitToolsEnabled: true
        }
      }
    } as any)

    const controlSpy = vi.spyOn(runtimeAddons, 'controlRuntimeAddon').mockResolvedValue({
      success: true,
      operation: 'start',
      addonId: 'fbx2vrma',
      alreadySatisfied: false,
      operator: {
        configured: true,
        available: true,
        url: 'http://127.0.0.1:5629',
        reason: null,
        checkedAt: '2026-05-24T00:00:00.000Z',
        controls: ['start', 'stop']
      },
      before: {
        id: 'fbx2vrma',
        running: false
      },
      after: {
        id: 'fbx2vrma',
        running: true
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'runtime_addon_start',
      payloadInput: {
        addon_id: 'fbx2vrma'
      },
      context: {
        session_id: 'session_runtime_addon_start',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(true)
    expect(result.action).toBe('runtime_addon_start')
    expect(result.data?.addon).toMatchObject({
      success: true,
      operation: 'start',
      addonId: 'fbx2vrma'
    })
    expect(controlSpy).toHaveBeenCalledWith('fbx2vrma', 'start')

    controlSpy.mockRestore()
  })

  it('maps runtime_addon_start operator failures to BACKEND_UNAVAILABLE', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          batshitToolsEnabled: true
        }
      }
    } as any)

    const controlSpy = vi.spyOn(runtimeAddons, 'controlRuntimeAddon').mockResolvedValue({
      success: false,
      operation: 'start',
      addonId: 'cloudflared',
      alreadySatisfied: false,
      error: 'Runtime add-on operator is not configured.',
      operator: {
        configured: false,
        available: false,
        url: null,
        reason: 'Runtime add-on operator is not configured.',
        checkedAt: '2026-05-24T00:00:00.000Z',
        controls: []
      },
      before: {
        id: 'cloudflared',
        running: false
      },
      after: null
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'runtime_addon_start',
      payloadInput: {
        addonId: 'cloudflared'
      },
      context: {
        session_id: 'session_runtime_addon_start_failure',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('BACKEND_UNAVAILABLE')
    expect(result.error?.message).toMatch(/operator is not configured/i)

    controlSpy.mockRestore()
  })

  it('returns ACTION_DISABLED for runtime_addon_prepare when Batshit tools are turned off', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          batshitToolsEnabled: false
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'runtime_addon_prepare',
      payloadInput: {
        addonId: 'cloudflared'
      },
      context: {
        session_id: 'session_runtime_addon_disabled',
        agent_id: 'agent_primary',
        mode: 'mode2',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('ACTION_DISABLED')
    expect(result.error?.message).toMatch(/runtime_addon_prepare/i)
  })

  it('can expose artifact runtime tools without broad Fabric control tools', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_subagent_api_artifacts',
      agentId: 'agent_sub_api',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          artifactRuntimeEnabled: true,
          batshitToolsEnabled: true,
          dynamicMcpEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      },
      allowArtifactRuntimeTools: true,
      allowFabricControlTools: false,
      toolApprovalMode: 'none'
    } as any)

    expect((tools as any).native_batshit_tool_search).toBeTruthy()
    expect((tools as any).native_batshit_tool_use).toBeTruthy()
    expect((tools as any).native_artifact_find).toBeUndefined()
    expect((tools as any).native_artifact_use).toBeUndefined()
    expect((tools as any).native_fabric_find).toBeUndefined()
    expect((tools as any).native_fabric_use).toBeUndefined()
  })

  it('keeps dangerous bash hard-deny rules even when automation allow-list matches', async () => {
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: {
          bashEnabled: true,
          executionBackend: 'local',
          automationBashAllowList: ['re:^\\s*rm\\b']
        }
      }
    } as any)

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'bash_execute',
      payloadInput: { command: 'rm -rf /' },
      context: {
        session_id: 'session_demo',
        agent_id: 'agent_primary',
        mode: 'mode1',
        actor_type: 'primary'
      }
    })

    expect(result.success).toBe(false)
    expect(result.error?.code).toBe('POLICY_BLOCKED')
    expect(result.error?.message).toMatch(/Destructive root deletion is blocked/i)
  })

  it('uses native_skill action=invoke instead of exposing legacy invoke_skill', async () => {
    vi.mocked(executeSkillRuntimeAction).mockResolvedValue({
      success: true,
      action: 'invoke',
      skill: {
        id: 'skill-alpha',
        name: 'skill-alpha',
        displayName: 'Skill Alpha',
        references: ['references/guide.md'],
        scripts: ['scripts/run.sh']
      },
      skillMarkdown: '# Skill Alpha',
      warnings: []
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_skill',
      agentId: 'agent_main',
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      },
      toolApprovalMode: 'none'
    } as any)

    expect((tools as any).invoke_skill).toBeUndefined()
    const invokeTool = (tools as any).native_skill
    expect(invokeTool).toBeTruthy()

    const invokeResult = await invokeTool.execute({
      skillId: 'skill-alpha',
      action: 'invoke'
    })

    expect(invokeResult.success).toBe(true)
    expect(invokeResult.skill.references).toEqual(['references/guide.md'])
    expect(invokeResult.skill.scripts).toEqual(['scripts/run.sh'])
    expect(invokeResult.skillMarkdown).toContain('# Skill Alpha')
    expect(executeSkillRuntimeAction).toHaveBeenCalledWith({
      userId: 'josh',
      skillId: 'skill-alpha',
      actor: { kind: 'agent', agentId: 'agent_main' },
      action: 'invoke',
      path: undefined,
      maxChars: undefined
    })

    const modelOutput = await invokeTool.toModelOutput({
      toolCallId: 'tool_call_skill',
      input: { skillId: 'skill-alpha', action: 'invoke' },
      output: invokeResult
    })
    expect(modelOutput?.type).toBe('text')
    expect(String(modelOutput?.value || '')).toContain('SKILL')
    expect(String(modelOutput?.value || '')).toContain('native_skill')
  })

  describe('native_skill names who is asking (BL-75)', () => {
    const skillOnlySettings = {
      nativeTools: {
        fetchZipEnabled: false,
        dynamicMcpEnabled: false,
        batshitToolsEnabled: false,
        webSearchEnabled: false,
        bashEnabled: false
      }
    }

    function refusal(action = 'invoke') {
      return {
        success: false,
        action,
        error: 'Skill "Skill Alpha" (skill_alpha) is not enabled for this agent, so it cannot be loaded.',
        errorCode: 'SKILL_NOT_ENABLED',
        blocked: true,
        skillId: 'skill_alpha'
      } as any
    }

    it('checks an API Subagent or Worker run against its own scope, not the parent', async () => {
      vi.mocked(executeSkillRuntimeAction).mockResolvedValue(refusal())
      vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
        runtime: null,
        error: 'refused',
        errorCode: 'SKILL_NOT_ENABLED',
        blocked: true,
        skillId: 'skill_alpha'
      } as any)

      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        sessionId: 'session_skill',
        agentId: 'agent_parent',
        scopeAgentId: 'research_bot',
        providerSettings: skillOnlySettings,
        toolApprovalMode: 'none'
      } as any)

      const invoke = await (tools as any).native_skill.execute({ skillId: 'skill_alpha', action: 'invoke' })
      expect(executeSkillRuntimeAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ actor: { kind: 'agent', agentId: 'research_bot', delegated: true } })
      )
      expect(invoke).toEqual(expect.objectContaining({ success: false, blocked: true }))

      // The script actions pass the same gate, with the same actor.
      const scripts = await (tools as any).native_skill.execute({
        skillId: 'skill_alpha',
        action: 'script_list'
      })
      expect(resolveSkillRuntimeForTool).toHaveBeenLastCalledWith('josh', 'skill_alpha', {
        kind: 'agent',
        agentId: 'research_bot',
        delegated: true
      })
      expect(scripts).toEqual(
        expect.objectContaining({ success: false, blocked: true, errorCode: 'SKILL_NOT_ENABLED' })
      )
    })

    it('gives a run with no agent no skill access', async () => {
      vi.mocked(executeSkillRuntimeAction).mockResolvedValue(refusal())

      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        sessionId: 'session_skill',
        providerSettings: skillOnlySettings,
        toolApprovalMode: 'none'
      } as any)

      await (tools as any).native_skill.execute({ skillId: 'skill_alpha', action: 'invoke' })
      expect(executeSkillRuntimeAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ actor: { kind: 'none', lane: 'in-process' } })
      )
    })

    function mockPrimaryAndSubagent(subagentOwner: string | null) {
      vi.mocked(redis.get).mockImplementation(async (key: string) => {
        if (key === 'agent:agent_parent' || key === 'agent:agent_primary') {
          return { user_id: 'josh', provider_specific_settings: {} } as any
        }
        return null as any
      })
      vi.mocked(redis.json.get).mockImplementation(async (key: string) => {
        if (key === 'subagent:research_bot' && subagentOwner) {
          return { id: 'research_bot', user_id: subagentOwner } as any
        }
        return null as any
      })
    }

    async function dispatchSkill(options: {
      actorType?: any
      delegatedRun?: boolean
      scopeAgentId?: string | null
      context: Record<string, unknown>
    }) {
      return nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'native_skill',
        payloadInput: { skillId: 'skill_alpha', action: 'invoke' },
        context: { session_id: 'session_demo', mode: 'mode1', ...options.context },
        actorType: options.actorType,
        delegatedRun: options.delegatedRun,
        scopeAgentId: options.scopeAgentId,
        processOwner: options.delegatedRun && options.scopeAgentId
          ? { userId: 'josh', kind: 'subagent', id: options.scopeAgentId }
          : undefined
      })
    }

    const primaryContext = { agent_id: 'agent_primary', actor_type: 'primary' }
    const subagentContext = {
      agent_id: 'research_bot',
      actor_type: 'subagent',
      parent_agent_id: 'agent_parent'
    }

    it.each(['service', 'portable-skill', 'unknown', undefined])(
      'gives the %s dispatch lane no agent identity',
      async (lane) => {
        mockPrimaryAndSubagent('josh')
        vi.mocked(executeSkillRuntimeAction).mockResolvedValue(refusal())

        await dispatchSkill({ actorType: lane, context: primaryContext })

        expect(executeSkillRuntimeAction).toHaveBeenLastCalledWith(
          expect.objectContaining({ actor: { kind: 'none', lane: lane ?? 'unknown' } })
        )
      }
    )

    it('checks a signed-in subagent-shaped context against the subagent\'s own list', async () => {
      mockPrimaryAndSubagent('josh')
      vi.mocked(executeSkillRuntimeAction).mockResolvedValue(refusal())

      const result = await dispatchSkill({ actorType: 'session', context: subagentContext })

      expect(executeSkillRuntimeAction).toHaveBeenLastCalledWith(
        expect.objectContaining({ actor: { kind: 'agent', agentId: 'research_bot', delegated: true } })
      )
      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('POLICY_BLOCKED')
      expect(result.error?.message).toContain('is not enabled for this agent')
      // The gate's own code survives for the caller to read.
      expect(result.error?.details).toEqual({ skillErrorCode: 'SKILL_NOT_ENABLED' })
    })

    // SA-139 R2 (review N1): a record of a removed n8n Subagent type is never a skill actor.
    it('refuses a signed-in context that names a Subagent of a removed n8n type', async () => {
      mockPrimaryAndSubagent('josh')
      vi.mocked(redis.json.get).mockImplementation(async (key: string) => key === 'subagent:research_bot'
        ? { id: 'research_bot', user_id: 'josh', subagentType: 'n8n-workflow' } as any
        : null as any)
      vi.mocked(executeSkillRuntimeAction).mockClear()

      const result = await dispatchSkill({ actorType: 'session', context: subagentContext })

      expect(result.success).toBe(false)
      expect(result.error).toMatchObject({ code: 'INVALID_CONTEXT', message: 'Unable to resolve subagent "research_bot" for this skill request.' })
      expect(executeSkillRuntimeAction).not.toHaveBeenCalled()
    })

    it('asks no approval for a script the access gate will refuse, and asks for one it allows', async () => {
      const commands: Record<string, any> = {
        ...Object.fromEntries(initializedBuiltinPluginEntries('josh')),
        'slash_command:josh:skill_alpha': {
          id: 'skill_alpha',
          type: 'skill',
          skill_id: 'skill_alpha',
          is_active: true,
          enabled_for_all_agents: false,
          enabled_agent_ids: ['agent_main']
        }
      }
      ;(redis as any).keys = vi.fn(async (pattern: string) => {
        if (!pattern.endsWith('*') || pattern.slice(0, -1).includes('*')) {
          throw new Error(`Unsupported native-skill fixture pattern: ${pattern}`)
        }
        return Object.keys(commands).filter(key => key.startsWith(pattern.slice(0, -1)))
      })
      vi.mocked(redis.json.get).mockImplementation(async (key: string) => commands[key] ?? null)
      // The current capability owner reads the raw client, from this same store.
      vi.mocked(redis.execute).mockImplementation(async callback => callback({
        keys: (pattern: string) => (redis as any).keys(pattern),
        json: { get: (key: string) => redis.json.get(key) }
      } as any))
      try {
        const { toolApprovals } = await nativeToolService.buildMode3NativeTools({
          userId: 'josh',
          sessionId: 'session_skill',
          agentId: 'agent_main',
          providerSettings: {
            nativeTools: { bashEnabled: true, bashAccessMode: 'agent', executionBackend: 'local' }
          },
          toolApprovalMode: 'all'
        } as any)

        const allowed = await (toolApprovals as any).native_skill({
          skillId: 'skill_alpha',
          action: 'script_run',
          path: 'scripts/run.sh'
        })
        expect(allowed).toBe('user-approval')

        commands['slash_command:josh:skill_alpha'].enabled_agent_ids = ['someone_else']
        const refused = await (toolApprovals as any).native_skill({
          skillId: 'skill_alpha',
          action: 'script_run',
          path: 'scripts/run.sh'
        })
        expect(refused).toBeUndefined()
      } finally {
        delete (redis as any).keys
      }
    })

    it('refuses a subagent context that names a subagent the user does not own', async () => {
      mockPrimaryAndSubagent('someone_else')

      const result = await dispatchSkill({ actorType: 'session', context: subagentContext })

      expect(result.success).toBe(false)
      expect(result.error?.code).toBe('INVALID_CONTEXT')
      expect(executeSkillRuntimeAction).not.toHaveBeenCalled()
    })
  })

  it('supports on-demand skill reference listing and reads by skillId', async () => {
    vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
      runtime: {
        skill: {
          id: 'skill-alpha',
          name: 'skill-alpha',
          displayName: 'Skill Alpha'
        },
        cacheDir: '/tmp/skill-alpha',
        bundleFiles: [
          {
            path: 'references/guide.md',
            kind: 'reference',
            encoding: 'utf8',
            content: 'Guide text',
            sha256: 'abc',
            size: 10
          }
        ]
      },
      error: null
    } as any)
    vi.mocked(readSkillBundleFileText).mockReturnValue({
      content: 'Guide text',
      truncated: false,
      originalChars: 10
    })
    vi.mocked(executeSkillRuntimeAction).mockImplementation(async (input: any) => {
      const runtimeResult = await resolveSkillRuntimeForTool('josh', input.skillId, input.actor)
      if (!runtimeResult.runtime) {
        return {
          success: false,
          action: input.action ?? 'list',
          error: runtimeResult.error
        }
      }

      const references = runtimeResult.runtime.bundleFiles.filter((file: any) => file.kind === 'reference')
      if ((input.action ?? 'list') === 'list') {
        return {
          success: true,
          action: 'list',
          skillId: runtimeResult.runtime.skill.id,
          skillName: runtimeResult.runtime.skill.displayName,
          totalReferences: references.length,
          references: references.map((file: any) => file.path)
        }
      }

      const file = findBundleFileByPath(references as any, input.path)
      if (!file) {
        return {
          success: false,
          action: 'read',
          error: 'Reference not found.'
        }
      }

      const decoded = readSkillBundleFileText(file as any, input.maxChars)
      return {
        success: true,
        action: 'read',
        skillId: runtimeResult.runtime.skill.id,
        skillName: runtimeResult.runtime.skill.displayName,
        path: file.path,
        content: decoded.content,
        contentTruncated: decoded.truncated,
        originalChars: decoded.originalChars,
        returnedChars: decoded.content.length
      }
    })

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_skill',
      agentId: 'agent_main',
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      },
      toolApprovalMode: 'none'
    } as any)

    const referenceTool = (tools as any).native_skill
    expect(referenceTool).toBeTruthy()

    const listResult = await referenceTool.execute({ skillId: 'skill-alpha', action: 'list' })
    expect(listResult.success).toBe(true)
    expect(listResult.references).toEqual(['references/guide.md'])

    const readResult = await referenceTool.execute({
      skillId: 'skill-alpha',
      action: 'read',
      path: 'references/guide.md'
    })
    expect(readResult.success).toBe(true)
    expect(readResult.content).toBe('Guide text')
    expect(findBundleFileByPath).toHaveBeenCalled()

    const modelOutput = await referenceTool.toModelOutput({
      toolCallId: 'tool_call_ref',
      input: { skillId: 'skill-alpha', action: 'read', path: 'references/guide.md' },
      output: readResult
    })
    expect(modelOutput?.type).toBe('text')
    expect(String(modelOutput?.value || '')).toContain('SKILL REFERENCE')
  })

  it('mediates skill script run through native bash policy path', async () => {
    seedCommandOwner('agent_main')
    vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
      runtime: {
        skill: {
          id: 'skill-alpha',
          name: 'skill-alpha',
          displayName: 'Skill Alpha'
        },
        cacheDir: '/tmp/skill-alpha',
        bundleFiles: [
          {
            path: 'scripts/run.sh',
            kind: 'script',
            encoding: 'utf8',
            content: 'echo hi',
            sha256: 'abc',
            size: 7
          }
        ]
      },
      error: null
    } as any)
    vi.mocked(resolveBundleFileAbsolutePath).mockReturnValue('/tmp/skill-alpha/scripts/run.sh')
    vi.mocked(buildSkillScriptCommand).mockReturnValue("printf 'skill-script-ok'")

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_skill',
      agentId: 'agent_main',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      },
      toolApprovalMode: 'none'
    } as any)

    expect((tools as any).native_skill_script).toBeUndefined()
    const scriptTool = (tools as any).native_skill
    expect(scriptTool).toBeTruthy()

    const runResult = await scriptTool.execute({
      skillId: 'skill-alpha',
      action: 'script_run',
      path: 'scripts/run.sh',
      args: ['--demo']
    })

    expect(runResult.success).toBe(true)
    expect(buildSkillScriptCommand).toHaveBeenCalledWith('/tmp/skill-alpha/scripts/run.sh', ['--demo'])
    expect(runResult.execution?.stdout).toContain('skill-script-ok')
  })

  it('BL-410: a group member run raises no skill-script approval card and refuses the script with the group reason', async () => {
    vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
      runtime: {
        skill: { id: 'skill-alpha', name: 'skill-alpha', displayName: 'Skill Alpha' },
        cacheDir: '/tmp/skill-alpha',
        bundleFiles: [
          { path: 'scripts/run.sh', kind: 'script', encoding: 'utf8', content: 'echo hi', sha256: 'abc', size: 7 }
        ]
      },
      error: null
    } as any)
    vi.mocked(resolveBundleFileAbsolutePath).mockReturnValue('/tmp/skill-alpha/scripts/run.sh')
    vi.mocked(buildSkillScriptCommand).mockReturnValue('/tmp/skill-alpha/scripts/run.sh')

    const { tools, toolApprovals } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_skill_group',
      agentId: 'agent_main',
      projectPath: process.cwd(),
      groupMemberRun: true,
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'agent',
          bashAgentApprovalCardsEnabled: true
        }
      },
      toolApprovalMode: 'all'
    } as any)

    expect((toolApprovals as any).native_skill).toBeUndefined()
    const refused = await (tools as any).native_skill.execute({
      skillId: 'skill-alpha',
      action: 'script_run',
      path: 'scripts/run.sh'
    })
    expect(refused).toMatchObject({ success: false, blocked: true, errorCode: 'POLICY_BLOCKED' })
    expect(refused.error).toBe(GROUP_APPROVAL_UNAVAILABLE_REASON)
  })

  // BL-2182: the skill script path refuses a delegated run with the same text as its Bash.
  it('BL-2182: a delegated run refuses a skill script with what works for it, not the Approval Policy', async () => {
    vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
      runtime: {
        skill: { id: 'skill-alpha', name: 'skill-alpha', displayName: 'Skill Alpha' },
        cacheDir: '/tmp/skill-alpha',
        bundleFiles: [
          { path: 'scripts/run.sh', kind: 'script', encoding: 'utf8', content: 'echo hi', sha256: 'abc', size: 7 }
        ]
      },
      error: null
    } as any)
    vi.mocked(resolveBundleFileAbsolutePath).mockReturnValue('/tmp/skill-alpha/scripts/run.sh')
    vi.mocked(buildSkillScriptCommand).mockReturnValue('/tmp/skill-alpha/scripts/run.sh')
    const nativeTools = {
      fetchZipEnabled: false,
      dynamicMcpEnabled: false,
      batshitToolsEnabled: false,
      webSearchEnabled: false,
      bashEnabled: true,
      executionBackend: 'local',
      bashAccessMode: 'agent'
    }
    vi.mocked(redis.get).mockImplementation(async (key: string) =>
      key === 'agent:agent_main' ? ({ id: 'agent_main', user_id: 'josh', provider_specific_settings: { nativeTools } } as any) : null
    )

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_skill_delegated',
      agentId: 'agent_main',
      projectPath: process.cwd(),
      processOwner: { userId: 'josh', kind: 'agent', id: 'agent_main' },
      scopeAgentId: 'worker_1a2b',
      delegatedBashEnabled: true,
      providerSettings: { nativeTools },
      toolApprovalMode: 'off'
    } as any)

    const refused = await (tools as any).native_skill.execute({
      skillId: 'skill-alpha',
      action: 'script_run',
      path: 'scripts/run.sh'
    })
    expect(refused).toMatchObject({ success: false, blocked: true, errorCode: 'POLICY_BLOCKED' })
    expect(refused.error).toBe(delegatedAgentModePolicyRefusal({ scopeAgentId: 'worker_1a2b', processOwnerKind: 'agent' }))
    expect(refused.error).not.toMatch(/Approval Policy/)
    vi.mocked(redis.get).mockReset()
  })

  it('a Stop ends a running skill script (2026-09-18)', async () => {
    seedCommandOwner('agent_main')
    vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
      runtime: {
        skill: { id: 'skill-alpha', name: 'skill-alpha', displayName: 'Skill Alpha' },
        cacheDir: '/tmp/skill-alpha',
        bundleFiles: [
          {
            path: 'scripts/run.sh',
            kind: 'script',
            encoding: 'utf8',
            content: 'sleep 5',
            sha256: 'abc',
            size: 7
          }
        ]
      },
      error: null
    } as any)
    vi.mocked(resolveBundleFileAbsolutePath).mockReturnValue('/tmp/skill-alpha/scripts/run.sh')
    vi.mocked(buildSkillScriptCommand).mockReturnValue('sleep 5')

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_skill_stop',
      agentId: 'agent_main',
      projectPath: process.cwd(),
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: true,
          executionBackend: 'local',
          bashAccessMode: 'dangerous'
        }
      },
      toolApprovalMode: 'none'
    } as any)
    const stop = new AbortController()
    setTimeout(() => stop.abort('user'), 150)
    const started = Date.now()

    const runResult = await (tools as any).native_skill.execute(
      { skillId: 'skill-alpha', action: 'script_run', path: 'scripts/run.sh' },
      { abortSignal: stop.signal, toolCallId: 'call_skill_stop', messages: [] }
    )

    expect(Date.now() - started).toBeLessThan(1_500)
    expect(runResult.runSucceeded).toBe(false)
    expect(runResult.execution).toMatchObject({ success: false, stopped: true })
  })

  it('a Stop reaches a skill script run through the dispatch, 2026-09-18', async () => {
    seedCommandOwner('agent_main')
    vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
      runtime: {
        skill: { id: 'skill-alpha', name: 'skill-alpha', displayName: 'Skill Alpha' },
        cacheDir: '/tmp/skill-alpha',
        bundleFiles: [
          { path: 'scripts/run.sh', kind: 'script', encoding: 'utf8', content: 'sleep 5', sha256: 'abc', size: 7 }
        ]
      },
      error: null
    } as any)
    vi.mocked(resolveBundleFileAbsolutePath).mockReturnValue('/tmp/skill-alpha/scripts/run.sh')
    vi.mocked(buildSkillScriptCommand).mockReturnValue('sleep 5')
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: {
        nativeTools: { bashEnabled: true, executionBackend: 'local', bashAccessMode: 'dangerous' }
      }
    } as any)
    const stop = new AbortController()
    setTimeout(() => stop.abort('user'), 150)
    const started = Date.now()

    const result = await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'native_skill',
      payloadInput: { skillId: 'skill-alpha', action: 'script_run', path: 'scripts/run.sh' },
      context: { session_id: 'session_skill_dispatch_stop', agent_id: 'agent_main', mode: 'mode2', actor_type: 'primary' },
      projectPath: process.cwd(),
      abortSignal: stop.signal
    } as any)

    expect(Date.now() - started).toBeLessThan(1_500)
    expect(result.success).toBe(true)
    expect((result as any).data).toMatchObject({ runSucceeded: false, execution: { success: false, stopped: true } })
  })

  it('blocks skill script run when native bash is disabled', async () => {
    vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
      runtime: {
        skill: {
          id: 'skill-alpha',
          name: 'skill-alpha',
          displayName: 'Skill Alpha'
        },
        cacheDir: '/tmp/skill-alpha',
        bundleFiles: [
          {
            path: 'scripts/run.sh',
            kind: 'script',
            encoding: 'utf8',
            content: 'echo hi',
            sha256: 'abc',
            size: 7
          }
        ]
      },
      error: null
    } as any)

    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_skill',
      agentId: 'agent_main',
      providerSettings: {
        nativeTools: {
          fetchZipEnabled: false,
          dynamicMcpEnabled: false,
          batshitToolsEnabled: false,
          webSearchEnabled: false,
          bashEnabled: false
        }
      },
      toolApprovalMode: 'none'
    } as any)

    expect((tools as any).native_skill_script).toBeUndefined()
    const scriptTool = (tools as any).native_skill
    const runResult = await scriptTool.execute({
      skillId: 'skill-alpha',
      action: 'script_run',
      path: 'scripts/run.sh'
    })

    expect(runResult.success).toBe(false)
    expect(runResult.blocked).toBe(true)
    expect(String(runResult.error || '')).toMatch(/native_bash_execute is disabled/i)
    expect(buildSkillScriptCommand).not.toHaveBeenCalled()
  })

  // ---------------------------------------------------------------------
  // SA-105 P2 — in-turn delivery of recalled memory images
  // ---------------------------------------------------------------------
  describe('SA-105 P2 recall media delivery', () => {
    const PNG_BYTES = Buffer.from('iVBORw0KGgo=', 'base64')

    const SESSION = 'session_memory_recall'
    const rows = new Map<string, any>()

    async function recallOutput(media: Array<Record<string, any>>, memoryId = 'mem_maggie') {
      const output = {
        success: true,
        controlId: 'sys.memory.recall',
        target: 'sys.memory.recall',
        ref: 'fabric:sys.memory.recall',
        family: 'fabric',
        result: {
          recalled: [
            {
              id: memoryId,
              lane: 'ltm',
              gist: 'Maggie the dog',
              content: 'Maggie is my dog.',
              ...(media.length ? { media } : {})
            }
          ],
          note: 'Full content above.',
          recall_media_token: ''
        }
      }
      rows.set(`memory:agent_1:${memoryId}`, {
        id: memoryId, agent_id: 'agent_1', user_id: 'josh', lane: 'ltm',
        media: media.map(image => ({ id: image.media_id, filename: `agent_1/${memoryId}/${image.media_id}.png`, mime_type: image.mime_type, bytes: image.bytes }))
      })
      const owner = await readMemoryObservation({ userId: 'josh', agentId: 'agent_1', sessionId: SESSION })
      output.result.recall_media_token = createRecallMediaPermit({
        userId: 'josh', agentId: 'agent_1', sessionId: SESSION, lifecycle: owner.lifecycle,
        agentOwner: owner.agentOwner, sessionOwner: owner.sessionOwner!, includeExpired: false,
        records: output.result.recalled.map(row => ({ ...row, expired: false }))
      })
      return output
    }

    const oneImage = [
      { media_id: 'md_1', filename: 'maggie.png', mime_type: 'image/png', bytes: 1024 }
    ]

    async function brokerUseWith(imageDelivery: any, ephemeralImages?: any, sessionId: string | undefined = SESSION) {
      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        agentId: 'agent_1',
        sessionId,
        projectPath: process.cwd(),
        imageDelivery,
        ephemeralImages,
        memoryControlsEnabled: true,
        providerSettings: { nativeTools: { fabricEnabled: true } },
        toolApprovalMode: 'none'
      } as any)
      return (tools as any).native_batshit_tool_use
    }

    beforeEach(() => {
      rows.clear()
      rows.set('agent:agent_1', { id: 'agent_1', user_id: 'josh', memory_enabled: true })
      // A regular chat can legitimately host another agent than its stored default.
      rows.set(`session:${SESSION}`, { id: SESSION, user_id: 'josh', agent_id: 'other_agent', created_at: 'original-chat' })
      const original = vi.mocked(redis.execute).getMockImplementation()!
      vi.mocked(redis.execute).mockImplementation(operation => original(client => operation(new Proxy(Object.create(null), {
        get(_empty, key) {
          if (key !== 'eval') {
            const value = Reflect.get(client, key, client)
            return typeof value === 'function' ? value.bind(client) : value
          }
          return async (script: string, options: { keys: string[] }) => {
            if (!script.includes('BATSHIT_MEMORY_OBSERVATION_V1')) throw new Error('This native recall fixture accepts only an opaque ownership read.')
            const read = (key: string) => rows.has(key) ? ['ReJSON-RL', JSON.stringify(rows.get(key))] : ['none', '']
            const [agent, session, ...keys] = options.keys
            return [String(Math.floor(Date.now() / 1000)), String(Date.now() % 1000 * 1000), ...read(agent), ...read(session), keys.map(key => [key, rows.has(key) ? JSON.stringify(rows.get(key)) : ''])]
          }
        }
      }))))
      memoryMediaMocks.loadMemoryMedia.mockReset()
      memoryMediaMocks.loadMemoryMedia.mockResolvedValue({
        media: { id: 'md_1', mime_type: 'image/png' },
        bytes: PNG_BYTES,
        dataUrl: `data:image/png;base64,${PNG_BYTES.toString('base64')}`,
        url: '/uploads/memory-media/agent_1/mem_maggie/md_1.png'
      })
    })

    it('attaches the recalled image to the same tool result on a tool_result lane', async () => {
      const brokerUse = await brokerUseWith({ lane: 'tool_result', reason: 'test' })
      const modelOutput = await brokerUse.toModelOutput({
        toolCallId: 'call_1',
        output: await recallOutput(oneImage)
      })

      expect(modelOutput.type).toBe('content')
      const file = modelOutput.value.find((p: any) => p.type === 'file')
      expect(file?.mediaType).toBe('image/png')
      expect(file?.data?.type).toBe('data')
      expect(file?.data?.data).toBe(PNG_BYTES.toString('base64'))

      // The note the model reads must match what it actually received.
      const text = modelOutput.value.find((p: any) => p.type === 'text')?.text ?? ''
      expect(text).toContain('available during THIS reply')
      expect(text).not.toContain('arrives in your remembered_media')
      expect(text).toContain('"delivery": "in_turn"')
    })

    it('hands images to the synthetic registry, not the tool result, on a text-only lane', async () => {
      const registry = createEphemeralImageRegistry()
      const brokerUse = await brokerUseWith(
        { lane: 'synthetic_user', reason: 'test' },
        registry
      )
      const modelOutput = await brokerUse.toModelOutput({
        toolCallId: 'call_2',
        output: await recallOutput(oneImage)
      })

      // A content output here would be JSON.stringify'd into base64 text.
      expect(modelOutput.type).toBe('text')
      expect(String(modelOutput.value)).not.toContain(PNG_BYTES.toString('base64'))

      const taken = registry.take('call_2')
      expect(taken?.source).toBe('sys.memory.recall')
      expect(taken?.images).toHaveLength(1)
      expect(taken?.images[0]?.data).toBe(PNG_BYTES.toString('base64'))
      // take() clears, so a delivery can only be injected once.
      expect(registry.take('call_2')).toBeUndefined()
    })

    it('defers to the next message when the model cannot take images at all', async () => {
      const brokerUse = await brokerUseWith({ lane: 'none', reason: 'model_capabilities_vision_false' })
      const modelOutput = await brokerUse.toModelOutput({
        toolCallId: 'call_3',
        output: await recallOutput(oneImage)
      })

      expect(modelOutput.type).toBe('text')
      expect(String(modelOutput.value)).toContain('remembered_media')
      expect(String(modelOutput.value)).toContain('"delivery": "next_message"')
      expect(String(modelOutput.value)).toContain('lane_none')
      expect(memoryMediaMocks.loadMemoryMedia).not.toHaveBeenCalled()
    })

    it('caps in-turn images at four and explains the overflow', async () => {
      const six = Array.from({ length: 6 }, (_, i) => ({
        media_id: `md_${i}`,
        filename: `img_${i}.png`,
        mime_type: 'image/png',
        bytes: 10
      }))
      const brokerUse = await brokerUseWith({ lane: 'tool_result', reason: 'test' })
      const modelOutput = await brokerUse.toModelOutput({
        toolCallId: 'call_4',
        output: await recallOutput(six)
      })

      expect(modelOutput.value.filter((p: any) => p.type === 'file')).toHaveLength(4)
      const text = modelOutput.value.find((p: any) => p.type === 'text')?.text ?? ''
      expect(text).toContain('over_count')
    })

    it('defers an unsupported image type instead of sending it', async () => {
      const brokerUse = await brokerUseWith({ lane: 'tool_result', reason: 'test' })
      const modelOutput = await brokerUse.toModelOutput({
        toolCallId: 'call_5',
        output: await recallOutput([
          { media_id: 'md_svg', filename: 'a.svg', mime_type: 'image/svg+xml', bytes: 10 }
        ])
      })

      expect(modelOutput.type).toBe('text')
      expect(String(modelOutput.value)).toContain('unsupported_mime')
    })

    it('degrades to a next-message note when the image can no longer be loaded', async () => {
      // A memory deleted between execute and render must not fail the send.
      memoryMediaMocks.loadMemoryMedia.mockRejectedValue(new Error('gone'))
      const brokerUse = await brokerUseWith({ lane: 'tool_result', reason: 'test' })
      const modelOutput = await brokerUse.toModelOutput({
        toolCallId: 'call_6',
        output: await recallOutput(oneImage)
      })

      expect(modelOutput.type).toBe('text')
      expect(String(modelOutput.value)).toContain('source_unavailable')
    })

    it('DL-105-13 parity: a recall with no media is untouched on every lane', async () => {
      const plain = await recallOutput([])
      const before = JSON.stringify(plain)

      for (const lane of ['tool_result', 'synthetic_user', 'none'] as const) {
        const brokerUse = await brokerUseWith({ lane, reason: 'test' })
        const modelOutput = await brokerUse.toModelOutput({ toolCallId: 'c', output: plain })
        expect(modelOutput.type).toBe('text')
        expect(String(modelOutput.value)).not.toContain('media_note')
        expect(String(modelOutput.value)).not.toContain('recallMedia')
      }
      // The output object itself is never mutated.
      expect(JSON.stringify(plain)).toBe(before)
    })

    it('AMD-105-14 guard: the plan stays nested and byte-free at the top level', async () => {
      const brokerUse = await brokerUseWith({ lane: 'tool_result', reason: 'test' })
      const modelOutput = await brokerUse.toModelOutput({
        toolCallId: 'call_7',
        output: await recallOutput(oneImage)
      })
      const text = modelOutput.value.find((p: any) => p.type === 'text')?.text ?? ''
      const json = JSON.parse(text.slice(text.indexOf('{')))

      // send-routed's looksLikeImagePayload sniffs these top-level keys; any of
      // them would route a recall through the image-zip path by mistake.
      for (const key of ['data', 'image', 'images', 'base64', 'b64_json']) {
        expect(json).not.toHaveProperty(key)
      }
      expect(json.result.recalled[0].media[0]).toHaveProperty('media_id')
      // Byte-free: the EV record names the image, it does not carry it.
      expect(json.recallMedia.inTurn[0]).toEqual({
        memoryId: 'mem_maggie',
        mediaId: 'md_1',
        filename: 'maggie.png',
        bytes: 1024
      })
      expect(JSON.stringify(json)).not.toContain(PNG_BYTES.toString('base64'))
    })

    it('never authorizes recalled image bytes from a result token belonging to another caller session', async () => {
      const output = await recallOutput(oneImage)
      const brokerUse = await brokerUseWith({ lane: 'tool_result', reason: 'test' }, undefined, 'another_chat')
      const modelOutput = await brokerUse.toModelOutput({ toolCallId: 'wrong_session', output })
      expect(modelOutput.type).toBe('text')
      expect(String(modelOutput.value)).not.toContain(PNG_BYTES.toString('base64'))
      expect(memoryMediaMocks.loadMemoryMedia).not.toHaveBeenCalled()
    })

    it('does not load recalled image bytes after the originating session disappears', async () => {
      const output = await recallOutput(oneImage)
      rows.delete(`session:${SESSION}`)
      const brokerUse = await brokerUseWith({ lane: 'tool_result', reason: 'test' })
      const modelOutput = await brokerUse.toModelOutput({ toolCallId: 'deleted_session', output })
      expect(modelOutput.type).toBe('text')
      expect(String(modelOutput.value)).not.toContain(PNG_BYTES.toString('base64'))
      expect(memoryMediaMocks.loadMemoryMedia).not.toHaveBeenCalled()
    })
  })

  /**
   * Find 1 (bug batch 2026-09-22): a cut skill read used to end in a bare `[truncated]`. Every lane
   * now says what the read showed and gives the exact next call, with an `offset` input to make it.
   */
  describe('a partial skill read tells the model how to read on (find 1)', () => {
    const READ_MORE =
      'Showing characters 1 to 12,000 of 38,635. To read on, call native_skill again with skillId "skill-alpha", action "read", path "references/big.md", and offset 12000.'

    async function buildSkillTool() {
      const { tools } = await nativeToolService.buildMode3NativeTools({
        userId: 'josh',
        sessionId: 'session_skill',
        agentId: 'agent_main',
        providerSettings: {
          nativeTools: {
            fetchZipEnabled: false,
            dynamicMcpEnabled: false,
            batshitToolsEnabled: false,
            webSearchEnabled: false,
            bashEnabled: false
          }
        },
        toolApprovalMode: 'none'
      } as any)
      return (tools as any).native_skill
    }

    afterEach(() => {
      vi.mocked(readSkillBundleFileText).mockReset()
      vi.mocked(findBundleFileByPath).mockReset()
      vi.mocked(resolveSkillRuntimeForTool).mockReset()
    })

    it('the API tool takes offset and passes it to the shared read', async () => {
      vi.mocked(executeSkillRuntimeAction).mockResolvedValue({
        success: true,
        action: 'read',
        path: 'references/big.md',
        content: 'x'
      } as any)
      const skillTool = await buildSkillTool()

      const parsed = skillTool.inputSchema.safeParse({
        skillId: 'skill-alpha',
        action: 'read',
        path: 'references/big.md',
        offset: 12_000
      })
      expect(parsed.success).toBe(true)
      expect(parsed.data.offset).toBe(12_000)
      expect(skillTool.inputSchema.safeParse({ skillId: 'skill-alpha', offset: -1 }).success).toBe(false)

      await skillTool.execute({ skillId: 'skill-alpha', action: 'read', path: 'references/big.md', offset: 12_000 })
      expect(executeSkillRuntimeAction).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'read', path: 'references/big.md', offset: 12_000 })
      )
    })

    it('a cut read ends with its sizes and the next call, not a bare [truncated]', async () => {
      const skillTool = await buildSkillTool()
      const model = await skillTool.toModelOutput({
        toolCallId: 'tool_call_cut',
        input: { skillId: 'skill-alpha', action: 'read', path: 'references/big.md' },
        output: {
          success: true,
          action: 'read',
          skillId: 'skill-alpha',
          path: 'references/big.md',
          content: 'part one',
          contentTruncated: true,
          originalChars: 38_635,
          returnedChars: 12_000,
          offset: 0,
          nextOffset: 12_000,
          readMore: READ_MORE
        }
      })
      expect(model.value).toBe(
        [
          '==== SKILL REFERENCE (references/big.md) ====',
          'part one',
          `[${READ_MORE}]`,
          '==== END SKILL REFERENCE ===='
        ].join('\n')
      )
    })

    it('a whole read prints exactly what it printed before', async () => {
      const skillTool = await buildSkillTool()
      const model = await skillTool.toModelOutput({
        toolCallId: 'tool_call_whole',
        input: { skillId: 'skill-alpha', action: 'read', path: 'references/guide.md' },
        output: {
          success: true,
          action: 'read',
          skillId: 'skill-alpha',
          path: 'references/guide.md',
          content: 'Guide text',
          contentTruncated: false,
          originalChars: 10,
          returnedChars: 10
        }
      })
      expect(model.value).toBe(
        '==== SKILL REFERENCE (references/guide.md) ====\nGuide text\n==== END SKILL REFERENCE ===='
      )
    })

    it('script_read reads a long script in parts the same way', async () => {
      const actual = await vi.importActual<typeof import('../skillRuntimeToolService')>('../skillRuntimeToolService')
      const script = 'echo line\n'.repeat(2_000)
      const file = {
        path: 'scripts/run.sh',
        kind: 'script',
        encoding: 'utf8',
        content: script,
        sha256: 's',
        size: script.length
      }
      vi.mocked(resolveSkillRuntimeForTool).mockResolvedValue({
        runtime: {
          skill: { id: 'skill-alpha', name: 'skill-alpha', displayName: 'Skill Alpha' },
          cacheDir: '/tmp/skill-alpha',
          bundleFiles: [file]
        },
        error: null
      } as any)
      vi.mocked(findBundleFileByPath).mockImplementation(actual.findBundleFileByPath)
      vi.mocked(readSkillBundleFileText).mockImplementation(actual.readSkillBundleFileText)
      const skillTool = await buildSkillTool()

      const first = await skillTool.execute({ skillId: 'skill-alpha', action: 'script_read', path: 'scripts/run.sh' })
      expect(first.content).toBe(script.slice(0, 8_000))
      expect(first.readMore).toBe(
        'Showing characters 1 to 8,000 of 20,000. To read on, call native_skill again with skillId "skill-alpha", action "script_read", path "scripts/run.sh", and offset 8000.'
      )
      const model = await skillTool.toModelOutput({ toolCallId: 'tool_call_script', input: {}, output: first })
      expect(String(model.value)).toContain(`[${first.readMore}]`)
      expect(String(model.value)).not.toContain('[truncated]')

      const rest = await skillTool.execute({
        skillId: 'skill-alpha',
        action: 'script_read',
        path: 'scripts/run.sh',
        offset: 16_000
      })
      expect(rest.content).toBe(script.slice(16_000))
      expect(rest.readMore).toBe('Showing characters 16,001 to 20,000 of 20,000: the end of scripts/run.sh.')
    })

    it('the dispatch takes offset from an n8n payload and returns the next call', async () => {
      vi.mocked(redis.get).mockResolvedValue({
        user_id: 'josh',
        provider_specific_settings: {
          nativeTools: { bashEnabled: true, executionBackend: 'local', bashAccessMode: 'dangerous' }
        }
      } as any)
      vi.mocked(executeSkillRuntimeAction).mockResolvedValue({
        success: true,
        action: 'read',
        skillId: 'agent_browser',
        path: 'references/big.md',
        content: 'part two',
        contentTruncated: true,
        originalChars: 38_635,
        returnedChars: 12_000,
        offset: 12_000,
        nextOffset: 24_000,
        readMore:
          'Showing characters 12,001 to 24,000 of 38,635. To read on, call native_skill again with skillId "agent_browser", action "read", path "references/big.md", and offset 24000.'
      } as any)

      const result = await nativeToolService.dispatchNativeAutomationPackAction({
        userId: 'josh',
        action: 'native_skill',
        payloadInput: {
          input: { skill_id: 'agent_browser', action: 'read', path: 'references/big.md', offset: 12_000 }
        },
        context: {
          session_id: 'session_demo',
          agent_id: 'agent_primary',
          mode: 'mode1',
          actor_type: 'primary'
        },
        actorType: 'session'
      })

      expect(executeSkillRuntimeAction).toHaveBeenCalledWith(
        expect.objectContaining({ skillId: 'agent_browser', action: 'read', path: 'references/big.md', offset: 12_000 })
      )
      expect(result.success).toBe(true)
      expect(result.data?.nextOffset).toBe(24_000)
      expect(result.data?.readMore).toContain('offset 24000')
    })
  })

})

describe('protected Batshit repo write guardrail', () => {
  async function findRepoRoot(): Promise<string> {
    let current = process.cwd()
    while (true) {
      try {
        await stat(path.join(current, 'batshit-app'))
        await stat(path.join(current, 'batshit-server'))
        return current
      } catch {
        const parent = path.dirname(current)
        if (parent === current) throw new Error('Batshit repo root not found from test cwd')
        current = parent
      }
    }
  }

  it('blocks sed -i edits into Batshit repo files from an outside workspace (all modes incl. dangerous)', async () => {
    const repoRoot = await findRepoRoot()
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-protected-repo-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: `sed -i '' 's/a/b/' ${repoRoot}/batshit-app/__guardrail_test_nonexistent__.ts`,
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local',
        requireApproval: false
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(String(result.reason || '')).toMatch(/read-only from in-app agents/i)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('blocks tee writes into Batshit repo files (previously unmapped write shape)', async () => {
    const repoRoot = await findRepoRoot()
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-protected-repo-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: `echo hi | tee ${repoRoot}/batshit-app/__guardrail_test_nonexistent__.txt`,
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local',
        requireApproval: false
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(String(result.reason || '')).toMatch(/read-only from in-app agents/i)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('still allows read-only commands that reference Batshit repo paths', async () => {
    const repoRoot = await findRepoRoot()
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-protected-repo-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: `ls ${repoRoot}/batshit-app`,
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local',
        requireApproval: false
      })

      expect(result.success).toBe(true)
      expect(result.blocked).toBe(false)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('allows writes into the gitignored _local area of the repo', async () => {
    const repoRoot = await findRepoRoot()
    const guardTestDir = path.join(repoRoot, '_local', '.guardrail-test-tmp')
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: `mkdir -p ${guardTestDir}`,
        workspaceRoot: repoRoot,
        cwd: repoRoot,
        accessMode: 'dangerous',
        backend: 'local',
        requireApproval: false
      })

      expect(result.success).toBe(true)
      expect(result.blocked).toBe(false)
    } finally {
      await rm(guardTestDir, { recursive: true, force: true })
    }
  })

  it('blocks apply_patch into repo files when the workspace is the repo itself', async () => {
    const repoRoot = await findRepoRoot()
    const result = await nativeToolService.nativeBashExecute({
      command: [
        "apply_patch <<'EOF'",
        '*** Begin Patch',
        '*** Update File: batshit-app/package.json',
        '@@',
        '-x',
        '+y',
        '*** End Patch',
        'EOF'
      ].join('\n'),
      workspaceRoot: repoRoot,
      cwd: repoRoot,
      accessMode: 'dangerous',
      backend: 'local',
      requireApproval: false
    })

    expect(result.success).toBe(false)
    expect(result.blocked).toBe(true)
    expect(String(result.reason || '')).toMatch(/read-only from in-app agents/i)
  })

  it('blocks oversized plain commands with an instructive message', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-length-cap-'))
    try {
      const result = await nativeToolService.nativeBashExecute({
        command: `echo ${'a'.repeat(4_100)}`,
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local',
        requireApproval: false
      })

      expect(result.success).toBe(false)
      expect(result.blocked).toBe(true)
      expect(String(result.reason || '')).toMatch(/limit 4000/)
      expect(String(result.reason || '')).toMatch(/apply_patch/)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })

  it('allows managed apply_patch commands above 4k chars and ignores shell-dangerous text inside the payload', async () => {
    const tempWorkspace = await mkdtemp(path.join(os.tmpdir(), 'batshit-length-cap-'))
    try {
      const contentLines = Array.from({ length: 200 }, (_, index) =>
        `+line ${index} ${'x'.repeat(30)}`
      )
      contentLines.push('+notes: sudo reboot is mentioned here as plain text')
      const result = await nativeToolService.nativeBashExecute({
        command: [
          "apply_patch <<'EOF'",
          '*** Begin Patch',
          '*** Add File: big-managed-patch.txt',
          ...contentLines,
          '*** End Patch',
          'EOF'
        ].join('\n'),
        workspaceRoot: tempWorkspace,
        cwd: tempWorkspace,
        accessMode: 'dangerous',
        backend: 'local',
        requireApproval: false
      })

      expect(result.success).toBe(true)
      expect(result.blocked).toBe(false)
      const written = await readFile(path.join(tempWorkspace, 'big-managed-patch.txt'), 'utf8')
      expect(written).toContain('sudo reboot is mentioned here as plain text')
      expect(written.length).toBeGreaterThan(4_000)
    } finally {
      await rm(tempWorkspace, { recursive: true, force: true })
    }
  })
})

describe('SA-096 P5 — broker registration pins the documented availability rules', () => {
  // The ordinary family ceiling and registration sites derive families from brokerAvailability, so
  // comparing them to each other proves nothing. These cases instead restate the intended
  // condition independently and walk the whole toggle matrix through the REAL registration
  // path — a change to either side that is not also a deliberate contract change fails here.
  const BROKER_TOGGLE_KEYS = [
    'dynamicMcpEnabled',
    'cliToolsEnabled',
    'artifactRuntimeEnabled',
    'batshitToolsEnabled',
    'fetchZipEnabled'
  ] as const

  type ToggleCase = Record<string, boolean>

  const buildCases = (): ToggleCase[] => {
    const cases: ToggleCase[] = []
    for (let mask = 0; mask < 1 << BROKER_TOGGLE_KEYS.length; mask += 1) {
      const settings: ToggleCase = {
        webSearchEnabled: false,
        bashEnabled: false,
        agentBrowserEnabled: false
      }
      BROKER_TOGGLE_KEYS.forEach((key, index) => {
        settings[key] = Boolean(mask & (1 << index))
      })
      cases.push(settings)
    }
    return cases
  }

  it.each([false, true])(
    'distinguishes ordinary families from the API utility-only broker (allowFabricControlTools=%s; BL-2269)',
    async (allowFabricControlTools) => {
      const cases = buildCases()
      expect(cases).toHaveLength(32)
      const utilityOnlyStates: boolean[] = []

      for (const nativeTools of cases) {
        const { tools, utilityBrokerOnly } = await nativeToolService.buildMode3NativeTools({
          userId: 'josh',
          sessionId: 'session_sa096_p5',
          providerSettings: { nativeTools },
          selectedCliToolIds: [],
          allowArtifactRuntimeTools: true,
          allowFabricControlTools
        } as any)

        utilityOnlyStates.push(utilityBrokerOnly)

        // Independent restatement of buildMode3NativeTools' documented condition. Agent
        // Browser is deliberately absent: it is a separate native tool on this lane, and
        // selectedCliToolIds is empty so the cli family can never open here.
        const expected =
          nativeTools.dynamicMcpEnabled ||
          nativeTools.artifactRuntimeEnabled ||
          nativeTools.fetchZipEnabled ||
          (nativeTools.batshitToolsEnabled && allowFabricControlTools)

        // The native Skill candidate retains the API utility broker at this factory
        // stage; final filtering/capture still decides which utilities it can execute.
        expect(Boolean((tools as any).native_batshit_tool_search)).toBe(true)
        expect(Boolean((tools as any).native_batshit_tool_use)).toBe(true)
        expect({ nativeTools, utilityBrokerOnly }).toEqual({ nativeTools, utilityBrokerOnly: !expected })
      }

      // Guards against a matrix that silently collapses to one answer.
      expect(utilityOnlyStates).toContain(true)
      expect(utilityOnlyStates).toContain(false)
    }
  )

  it('registers the mode 3 cli family only when a CLI Tool is actually selected', async () => {
    const providerSettings = {
      nativeTools: {
        dynamicMcpEnabled: false,
        cliToolsEnabled: true,
        artifactRuntimeEnabled: false,
        batshitToolsEnabled: false,
        fetchZipEnabled: false,
        agentBrowserEnabled: false,
        webSearchEnabled: false,
        bashEnabled: false
      }
    }

    const withoutSelection = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_sa096_p5_cli_empty',
      providerSettings,
      selectedCliToolIds: []
    } as any)
    expect((withoutSelection.tools as any).native_batshit_tool_search).toBeTruthy()
    expect(withoutSelection.utilityBrokerOnly).toBe(true)
    const unavailable = await (withoutSelection.tools as any).native_batshit_tool_search.execute({ family: 'cli' })
    expect(unavailable.results).toEqual([])
    expect(unavailable.unavailableFamilies).toContainEqual(expect.objectContaining({ family: 'cli' }))

    const withSelection = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_sa096_p5_cli_selected',
      providerSettings,
      selectedCliToolIds: ['cli_tool_alpha']
    } as any)
    expect((withSelection.tools as any).native_batshit_tool_search).toBeTruthy()
    expect(withSelection.utilityBrokerOnly).toBe(false)
  })

  // SA-096 P4 — the Fabric control-id scope the broker will serve.
  //
  // The DCM capability index states a Fabric count, so that count has to be the set
  // registration actually opens. Probing through native_batshit_tool_use's OUT_OF_SCOPE
  // response pins the real registered allowlist rather than re-calling the shared helper,
  // which is the mistake the P5 pins already had to be rewritten to avoid.
  async function probeFabricRef(
    nativeTools: Record<string, boolean>,
    ref: string,
    allowFabricControlTools = true
  ): Promise<string | undefined> {
    const { tools } = await nativeToolService.buildMode3NativeTools({
      userId: 'josh',
      sessionId: 'session_sa096_p4_fabric_scope',
      providerSettings: { nativeTools },
      selectedCliToolIds: [],
      allowArtifactRuntimeTools: true,
      allowFabricControlTools
    } as any)

    const result = await (tools as any).native_batshit_tool_use.execute({ ref, input: {} })
    return result?.code
  }

  const FABRIC_ONLY_FETCH_ZIP = {
    dynamicMcpEnabled: false,
    cliToolsEnabled: false,
    artifactRuntimeEnabled: false,
    batshitToolsEnabled: false,
    fetchZipEnabled: true,
    agentBrowserEnabled: false,
    webSearchEnabled: false,
    bashEnabled: false
  }

  it('opens only fetch-zip on the Fabric lane when Batshit Tools is off', async () => {
    await expect(probeFabricRef(FABRIC_ONLY_FETCH_ZIP, 'fabric:sys.zip.fetch')).resolves.not.toBe(
      'OUT_OF_SCOPE'
    )
    await expect(
      probeFabricRef(FABRIC_ONLY_FETCH_ZIP, 'fabric:sys.artifact.update')
    ).resolves.toBe('OUT_OF_SCOPE')
    await expect(
      probeFabricRef(FABRIC_ONLY_FETCH_ZIP, 'fabric:sys.voice.engine.enable')
    ).resolves.toBe('OUT_OF_SCOPE')
  })

  it('opens the Batshit Tools control scope when that toggle is on', async () => {
    const withBatshitTools = { ...FABRIC_ONLY_FETCH_ZIP, batshitToolsEnabled: true }
    await expect(
      probeFabricRef(withBatshitTools, 'fabric:sys.artifact.update')
    ).resolves.not.toBe('OUT_OF_SCOPE')
    await expect(
      probeFabricRef(withBatshitTools, 'fabric:sys.voice.engine.enable')
    ).resolves.not.toBe('OUT_OF_SCOPE')
  })

  it('closes the Fabric control plane for an actor that may not use it, keeping fetch-zip', async () => {
    const withBatshitTools = { ...FABRIC_ONLY_FETCH_ZIP, batshitToolsEnabled: true }
    await expect(
      probeFabricRef(withBatshitTools, 'fabric:sys.artifact.update', false)
    ).resolves.toBe('OUT_OF_SCOPE')
    await expect(
      probeFabricRef(withBatshitTools, 'fabric:sys.zip.fetch', false)
    ).resolves.not.toBe('OUT_OF_SCOPE')
  })

  it('opens the Dynamic MCP Fabric pair only when Dynamic MCP is on', async () => {
    const withBatshitTools = { ...FABRIC_ONLY_FETCH_ZIP, batshitToolsEnabled: true }
    await expect(
      probeFabricRef(withBatshitTools, 'batshit:sys.mcp.dynamic.find')
    ).resolves.toBe('OUT_OF_SCOPE')
    await expect(
      probeFabricRef(
        { ...withBatshitTools, dynamicMcpEnabled: true },
        'batshit:sys.mcp.dynamic.find'
      )
    ).resolves.not.toBe('OUT_OF_SCOPE')
  })


})

/* -------------------------------------------------------------------------- *
 * PR #106 review (SA-113 follow-ups batch) — F-1 and F-11.
 * -------------------------------------------------------------------------- */

describe('PR #106 F-1: the dispatch route’s lane reaches the identity gate', () => {
  it('passes the lane it was given to useControl, and `unknown` when it was given none', async () => {
    const useControlSpy = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({
      success: true,
      controlId: 'sys.runtime_addon.prepare',
      result: { ok: true }
    } as any)
    vi.mocked(redis.get).mockResolvedValue({
      user_id: 'josh',
      provider_specific_settings: { nativeTools: { fabricEnabled: true, batshitToolsEnabled: true } }
    } as any)

    // `mode4` is the managed CLI helper's own dispatch shape — the exact door the finding
    // walked through (Fabric control refs are only allowed on mode3/mode4 primaries).
    const context = {
      session_id: 'session_lane',
      agent_id: 'agent_primary',
      mode: 'mode4',
      actor_type: 'primary'
    }
    const payloadInput = { ref: 'fabric:sys.runtime_addon.prepare', input: { addonId: 'fbx2vrma' } }

    await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_use',
      payloadInput,
      context,
      actorType: 'service',
      delegatedRun: false
    })
    expect(useControlSpy).toHaveBeenCalled()
    expect(useControlSpy.mock.calls.at(-1)?.[0]).toMatchObject({
      actorType: 'service',
      delegatedRun: false
    })

    await nativeToolService.dispatchNativeAutomationPackAction({
      userId: 'josh',
      action: 'batshit_tool_use',
      payloadInput,
      context
    })
    // A caller that forgot the lane is `unknown`, which the gate refuses — never a vouched
    // default filled in on its behalf.
    expect(useControlSpy.mock.calls.at(-1)?.[0]).toMatchObject({ actorType: 'unknown' })

    useControlSpy.mockRestore()
  })
})

describe('PR #106 F-11: one map for a failed broker call', () => {
  it('reads every policy refusal as POLICY_BLOCKED, never as "the server is down"', () => {
    expect(mapControlUseErrorToNativeAutomationErrorCode('AGENT_IDENTITY_REQUIRED')).toBe('POLICY_BLOCKED')
    expect(mapControlUseErrorToNativeAutomationErrorCode('CONTROL_RISK_UNAVAILABLE_IN_GROUP')).toBe('POLICY_BLOCKED')
    expect(mapBrokerFailureToNativeAutomationErrorCode({ code: 'UNAVAILABLE_IN_GROUP' })).toBe('POLICY_BLOCKED')
    expect(mapBrokerFailureToNativeAutomationErrorCode({ code: 'REQUIRES_APPROVAL' })).toBe('POLICY_BLOCKED')
    expect(
      mapBrokerFailureToNativeAutomationErrorCode({ error: { code: 'AGENT_IDENTITY_REQUIRED' } })
    ).toBe('POLICY_BLOCKED')
  })

  it('keeps the other two answers where they were', () => {
    expect(mapBrokerFailureToNativeAutomationErrorCode({ code: 'INPUT_VALIDATION_FAILED' })).toBe('INVALID_INPUT')
    expect(mapBrokerFailureToNativeAutomationErrorCode({ error: { code: 'CONTROL_EXECUTION_FAILED' } })).toBe(
      'BACKEND_UNAVAILABLE'
    )
    expect(mapBrokerFailureToNativeAutomationErrorCode({ error: 'plain text' })).toBe('BACKEND_UNAVAILABLE')
  })
})


describe('Fabric and utility namespace parity', () => {
  const utilityIds = ['sys.judge.ask', 'sys.mcp.dynamic.find', 'sys.mcp.dynamic.use']
  it.each(utilityIds)('accepts canonical batshit:%s and refuses every moved Fabric spelling', (id) => {
    expect(parseBatshitToolRef(`batshit:${id}`)).toEqual({ family: 'batshit', target: id })
    for (const prefix of ['fabric', 'control', 'controls']) expect(() => parseBatshitToolRef(`${prefix}:${id}`)).toThrow(`batshit:${id}`)
  })
  it.each(['batshit:sys.zip.fetch', 'batshit:sys.judge.configure', 'batshit_tool:sys.zip.fetch', 'batshit_tools:sys.zip.fetch'])( 'refuses %s without an execution alias', (ref) => {
    expect(() => parseBatshitToolRef(ref)).toThrow(/Invalid|retired/)
  })
  it.each(['fabric', 'control', 'controls'])('retains %s only for Fabric controls', (prefix) => {
    expect(parseBatshitToolRef(`${prefix}:sys.zip.fetch`)).toEqual({ family: 'fabric', target: 'sys.zip.fetch' })
  })
  it('routes canonical utility refs through the scoped control executor with unchanged presentation', async () => {
    const use = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({ success: true, result: {} } as any)
    try {
      const { tools } = await nativeToolService.buildMode3NativeTools({ userId: 'josh', agentId: 'agent1', judgeControlsEnabled: true } as any)
      for (const id of utilityIds) {
        const result = await (tools as any).native_batshit_tool_use.execute({ ref: `batshit:${id}`, input: {} })
        expect(result).toMatchObject({ family: 'batshit', operationKind: 'fabric_use', rendererFamily: 'generic_tool' })
        expect(use).toHaveBeenLastCalledWith(expect.objectContaining({ controlId: id, actorType: 'in-process', allowedControlIds: expect.arrayContaining([id]) }))
      }
      const before = use.mock.calls.length
      await expect((tools as any).native_batshit_tool_use.execute({ ref: 'fabric:sys.judge.ask' })).rejects.toThrow('batshit:sys.judge.ask')
      expect(use).toHaveBeenCalledTimes(before)
    } finally { use.mockRestore() }
  })
  it('executes the same namespace contract through actual automation dispatch', async () => {
    const use = vi.spyOn(fabricRegistry, 'useControl').mockResolvedValue({ success: true, result: {} } as any)
    vi.mocked(redis.get).mockResolvedValue({ user_id: 'josh', jev_juice_judge_tool: true, provider_specific_settings: { nativeTools: { batshitToolsEnabled: true, dynamicMcpEnabled: true } } } as any)
    const context = { session_id: 'naming-session', agent_id: 'naming-agent', mode: 'mode4', actor_type: 'primary' }
    const dispatch = (ref: string, callContext = context) => nativeToolService.dispatchNativeAutomationPackAction({ userId: 'josh', action: 'batshit_tool_use', actorType: 'service', payloadInput: { ref, input: {} }, context: callContext })
    try {
      for (const id of utilityIds) {
        const result = await dispatch(`batshit:${id}`)
        expect(result).toMatchObject({ success: true, data: { family: 'batshit', target: id, operationKind: 'fabric_use', rendererFamily: 'generic_tool' } })
        expect(use).toHaveBeenLastCalledWith(expect.objectContaining({ controlId: id, actorType: 'service' }))
      }
      for (const ref of ['fabric:sys.judge.ask', 'control:sys.mcp.dynamic.use', 'controls:sys.mcp.dynamic.find', 'batshit:sys.zip.fetch', 'batshit_tool:sys.zip.fetch', 'batshit_tools:sys.zip.fetch']) {
        use.mockClear()
        expect((await dispatch(ref)).success).toBe(false)
        expect(use).not.toHaveBeenCalled()
      }
      use.mockClear()
      const delegated = await dispatch('batshit:sys.mcp.dynamic.find', { ...context, agent_id: 'naming-subagent', parent_agent_id: 'naming-agent', actor_type: 'subagent' } as any)
      expect(delegated.success).toBe(false)
      expect(use).not.toHaveBeenCalled()
      vi.mocked(redis.get).mockResolvedValue({ user_id: 'josh', provider_specific_settings: { nativeTools: { batshitToolsEnabled: false, dynamicMcpEnabled: true } } } as any)
      expect((await dispatch('batshit:sys.mcp.dynamic.use')).success).toBe(false)
      expect(use).not.toHaveBeenCalled()
    } finally { use.mockRestore() }
  })

  it('preserves the registry total beyond the returned page and fetches shared namespaces once (BL-1571)', async () => {
    const find = vi.spyOn(fabricRegistry, 'findControls').mockResolvedValue({ results: [{ controlId: 'sys.cli_tool.list', title: 'List CLI tools' }], totalMatches: 75, query: 'naming_count_probe', limit: 1 } as any)
    try {
      const { tools } = await nativeToolService.buildMode3NativeTools({ userId: 'josh', judgeControlsEnabled: true } as any)
      const result = await (tools as any).native_batshit_tool_search.execute({ families: ['fabric', 'batshit'], query: 'naming_count_probe', limit: 1 })
      expect(result.totalMatches).toBe(75)
      expect(result.results).toHaveLength(1)
      expect(find).toHaveBeenCalledTimes(1)
      expect(find).toHaveBeenCalledWith(expect.objectContaining({ brokerFamilies: ['fabric', 'batshit'], limit: 1 }))
    } finally { find.mockRestore() }
  })
  it('narrows an explicit Settings domain before unrelated families/helper counts can crowd out a low-limit result', async () => {
    const find = vi.spyOn(fabricRegistry, 'findControls').mockImplementation(async options => ({
      results: [options.domain === 'agent-settings'
        ? { controlId: 'sys.app_settings.native.report', title: 'Zip settings report' }
        : { controlId: 'use.artifact.unrelated', title: 'Zip settings artifact' }],
      totalMatches: options.domain === 'agent-settings' ? 1 : 100, query: 'zip', limit: 1
    } as any))
    try {
      const { tools } = await nativeToolService.buildMode3NativeTools({ userId: 'josh', agentId: 'primary',
        providerSettings: { nativeTools: { batshitToolsEnabled: true, fetchZipEnabled: true, artifactRuntimeEnabled: true } } } as any)
      const search = (tools as any).native_batshit_tool_search
      const result = await search.execute({ domain: 'agent-settings', families: ['artifact', 'fabric'], query: 'zip', limit: 1 })
      expect(result).toMatchObject({ totalMatches: 1, families: ['fabric'], results: [{ ref: 'fabric:sys.app_settings.native.report' }] })
      expect(find).toHaveBeenCalledOnce()
      expect(find).toHaveBeenCalledWith(expect.objectContaining({ domain: 'agent-settings', brokerFamilies: ['fabric'], limit: 1,
        allowedControlIds: expect.arrayContaining(['sys.app_settings.native.report', 'sys.app_settings.native.change']) }))
      find.mockClear()
      expect((await search.execute({ domain: 'agent-settings', family: 'artifact', query: 'zip', limit: 1 })).results).toEqual([])
      expect(find).not.toHaveBeenCalled()
    } finally { find.mockRestore() }
  })

  it('invalid/retired family filters never become unfiltered searches', async () => {
    const { tools } = await nativeToolService.buildMode3NativeTools({ userId: 'josh' } as any)
    for (const family of ['bad_family', 'batshit_tool', 'batshit_tools']) {
      await expect((tools as any).native_batshit_tool_search.execute({ family })).rejects.toThrow('Invalid Batshit tool family')
    }
    expect((await (tools as any).native_batshit_tool_search.execute({ families: [] })).results).toEqual([])
  })
})
