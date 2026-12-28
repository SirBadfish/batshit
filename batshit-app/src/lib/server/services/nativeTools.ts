import { getBatshitHomeDir } from './batshitHome'
import { normalizeNativeBashAccessMode, nativeBashApprovalCardsEnabled, nativeBashApprovalRequestsEnabled, nativeBashCommandsAfterPatchRun } from '$lib/utils/nativeBashAfterPatch'
import { buildSchemaSummary, getDefaultSchemaHintCaps, getSchemaHintText } from './dynamicMcpSchema'
import { BUILTIN_PLUGIN_SKILLS } from './systemPluginPackage'
import { spawnOwnedCommandGroup } from './ownedCommandGroup'
import { relayAbort } from './turnAbortRelay'
import { pinHostCommandOwner, type HostCommandOwner, type HostCommandPin } from './hostCommandOwnership'
import { ANCHORED_WRITE_MAX_BYTES, AnchoredProjectWriter, AnchoredWriteError, type AnchoredEntryStat } from './anchoredProjectWriter'
import { tool, type ToolExecutionOptions } from 'ai'
import {
  assertApiUtilityScope, captureApiUtilityInvocation, formatApiUtilityOutput, isApiSkillUtilityFormatting, markApiUtilityCandidate, markUtilityOnlyApiBroker, readApiUtilities, readApiUtilityInvocationTarget,
  type ApiUtilityScope, type ApiUtilityInvocation
} from './apiUtilityRuntime'
import { API_UTILITY_CONTROL_IDS, formatApiSkillReadMore, isApiUtilityControlId } from '$lib/utils/apiUtilityControls'
import { readVoiceHtml as loadHtml } from './builtinVoiceCatalogHtml'
import { spawn } from 'node:child_process'
import { assertAgentBrowserTestShell, spawnAgentBrowserCliProcess } from './agentBrowserCliProcess'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { lstat, mkdir, open, realpath, stat, unlink } from 'node:fs/promises'
import { env } from '$env/dynamic/private'
import { z } from 'zod'
import type { AgentDcmDisplaySettings, MCPToolSelections } from '$lib/types/database'
import type { ToolApprovalMode } from '$lib/types/tool-approvals'
import { buildControlApprovalPauseGuidance } from '$lib/utils/controlApprovalPresentation'
import { isRetiredSubagentType, normalizeSubagentType, type SubagentLike } from '$lib/utils/subagentType'
import { redis } from '$lib/server/redis'
import { readToolOperationalSettings } from '$lib/server/toolOperationalSettingsOwner'
import type { AgentBrowserOperationalSettings } from '$lib/utils/toolOperationalSettings'
import { fetchZipForModel, MAX_FETCH_ZIP_CHARS } from './fetchZipForModel'
import {
  getInternalBatshitServerUrl,
  getInternalBatshitServerAuthHeaders
} from './batshitServerUrls'
import { apiKeyService } from '$lib/services/apiKey.server'
import { resolveDynamicMcpGatewayScope } from './mcpSelectionResolver'
import {
  executeCliTool,
  findCliTools,
  getCliTool,
  resolveCliToolSelectionScope
} from './cliToolRegistry'
import {
  commandEditsInPlace,
  extractInPlaceEditTargetPaths,
  mapBashCommandToRendererTool,
  summarizeShellSimpleCommands,
  splitShellCommandSegments,
  shellHeredocMarker
} from './bashCommandMapper'
import {
  lexShellCommands,
  shellDialectsFor,
  substitutionsInExpandedText,
  type ShellLexCommand,
  type ShellLexDialect
} from '$lib/utils/shellCommandLexer'
import { buildSnapshotEditPreview, extractManagedPatchFromSource } from '$lib/utils/editDiff'
import {
  emulateFileReadView,
  matchShellReadSplit,
  planShellReadSplit,
  planSingleFileRead,
  readSplitViews,
  readsWithoutShellWrapper,
  type FileReadView,
  type ShellReadSplit,
  type ShellReadSplitPlan
} from '$lib/utils/shellReadSplit'
import { FILE_READ_SOURCE_VERSION, isFileReadLocator, type FileReadProof } from '$lib/utils/fileReadSource'
import { resolveBashWorkspaceRoot, resolveExistingDirectory } from './bashWorkspaceRoot'
import { sealFileReadProof } from './fileReadProofSeal'
import { liveReadBackendMountsHostWorkspace } from './liveFileReadSnapshot.server'
import { resolveDefaultNativeExecutionBackend } from './nativeExecutionDefaults'
import { resolveLocalCommandShell } from './localCommandShell'
import { stripHostOperatorAuthorityFromChildEnv, stripNativeCommandAuthorityFromChildEnv } from './cliChildEnv'
import { limitedOutput } from './commandOutputLimit'
import { createCommandModelCapture, attachCommandModelCapture, propagateCommandModelCapture, MAX_COMMAND_MODEL_CAPTURE_CHARS } from './commandModelCapture'
import { formatBashResultForModel, isBashResultForModel } from './bashResultModelText'
import {
  BROKER_FABRIC_FETCH_ZIP_CONTROL_ID,
  BROKER_TOOL_FAMILIES,
  isBatshitUtilityControlId,
  resolveBrokerControlFamilies,
  isControlIdAllowedByList,
  resolveBrokerFabricAllowedControlIds,
  resolveBrokerFamilies,
  resolveBrokerToolToggles
} from '$lib/utils/brokerAvailability'
import { resolveAgentMemoryEnabled } from '$lib/utils/memoryControl'
import { resolveAgentDmsEnabled } from '$lib/utils/dmControl'
import { resolveAgentJevJudgeToolEnabled } from '$lib/utils/jevJuiceControl'
import { WORKERS_MAX_PER_CALL } from '$lib/utils/delegationCapabilities'
import { NATIVE_FABRIC_HELPER_CONTROL_META } from './nativeFabricHelperCatalog'
import {
  findControls,
  resolveControlRiskProfile,
  useControl,
  type ControlRuntimeMode,
  type ControlActorType,
  type ControlUseErrorCode
} from './fabricRegistry'
import { settingsControlAdmission } from './appActions/settingsAdmission'
import { prepareSettingsControl, settingsNativeApprovalPreview, settingsOperationRegistry } from './appActions/settings/managementRuntime'
import { SETTINGS_MANAGEMENT_CONTROL_IDS } from './appActions/settings/managementActor'
import type { AppActionsApprovalPreview } from '$lib/appActions/settings/managementContract'
import {
  hasScopedRiskWindow,
  type ControlApprovalGrant,
  type ControlApprovalRiskLevel
} from './controlApprovals'
import { resolveWokenTurnState } from './dm/wokenTurn'
import {
  DEFAULT_DYNAMIC_MCP_RESULTS,
  MAX_DYNAMIC_MCP_RESULTS,
  executeDynamicMcpFind as executeSharedDynamicMcpFind,
  executeDynamicMcpUse as executeSharedDynamicMcpUse,
  type GatewayToolsCache
} from './dynamicMcpTools'
import {
  RUNTIME_ADDON_IDS,
  controlRuntimeAddon,
  getRuntimeAddonStatus,
  listRuntimeAddons,
  prepareRuntimeAddon
} from './runtimeAddons'
import {
  buildSkillScriptCommand,
  executeSkillRuntimeAction,
  findBundleFileByPath,
  normalizeBundleFiles,
  readSkillBundleFileText,
  resolveBundleFileAbsolutePath,
  resolveSkillRuntimeForTool,
  type SkillRuntimeActor
} from './skillRuntimeToolService'
import {
  normalizeSkillReadOffset,
  partialSkillReadFields,
  skillReadNoteLine,
  skillReadOffsetPastEndError
} from './skillReadWindow'
import { resolveSkillAccessForActor } from './slashCommandCapabilities'
import {
  resolveScreenshotUploadModelUrl,
  resolveUploadConfigForScreenshot
} from './clipUrlResolver'
import {
  buildRuntimeUrlAliasMap,
  resolveRuntimeUrlAlias
} from '$lib/utils/runtimeUrlAliases'
import {
  cleanupAppleContainerSandboxesForSession,
  ensureBatshitHomeSandboxMountPath,
  executeAppleContainerSandboxCommand,
  getAppleContainerSandboxStatus,
  isPathInsideSandboxRoot,
  recoverAppleContainerSandbox
} from './appleContainerSandbox'
import { createSandboxLifecycleGate } from './sandboxLifecycleGate'
import { assertSandboxMountRootsSafe } from './sandboxHomeMounts'
import { typedContainerWorkspaceRoot, typedHostWorkspaceRoot } from './typedFileWorkspaceAdmission.server'
import { normalizeContainerizedDockerSandboxDriver, type ContainerizedDockerSandboxDriver } from '$lib/utils/dockerSandboxDriver'
import {
  SBX_COMMAND,
  buildSbxSandboxName,
  buildSbxSessionMarker,
  classifySbxFailure,
  describeSbxFailure,
  isAbandonedSbxSandbox,
  isManagedSbxSandboxName,
  isReusableSbxSandbox,
  parseSbxSandboxList,
  sbxCommandEndArgs,
  sbxCreateArgs,
  sbxDenyAllNetworkArgs,
  sbxExecArgs,
  sbxListArgs,
  sbxPolicyListArgs,
  sbxRemoveArgs,
  sbxSandboxHasWorkspace,
  sbxStopArgs,
  sbxVersionArgs,
  sbxWorkspaceMounts,
  type SbxSandboxEntry
} from './dockerSandboxSbx'
import { recordSbxDaemonStart, sbxCallStartedDaemon } from './sbxDaemonRecord'
import {
  SANDBOX_COMMAND_END_TIMEOUT_MS,
  endCommandProcess,
  newSandboxCommandTag,
} from './commandEnd'
import { bytesToBlob } from '$lib/utils/binary'
import {
  applyManagedPatchHunks,
  describeAfterPatchForApproval,
  extractManagedApplyPatchDocument,
  isManagedApplyPatchCommand,
  managedApplyPatchPolicySource,
  parseManagedApplyPatchCommand,
  parseManagedApplyPatchDocument,
  type AfterPatchNotRunReason,
  type ManagedApplyPatchOperation
} from '$lib/utils/managedApplyPatch'
import {
  normalizeNativeExecutionBackend,
  type NativeExecutionBackend
} from '$lib/utils/nativeExecutionBackend'
import {
  buildToolResultImageContentOutput,
  buildToolResultImageDeliveryPayload,
  isSupportedToolResultImageMimeType,
  type EphemeralImageDelivery,
  type EphemeralImageRegistry,
  type ToolResultImageContentOutput,
  type ToolResultImageDeliveryDecision
} from './toolResultImageDelivery'
import { loadMemoryMedia } from './memory/memoryMedia'
import { noteToolProgress, runAbortSignalOf } from './lateToolResults'
import { parseCommandPattern } from './commandPatterns'
import { readTypedFileToolsHost } from './typedFileToolsHost.server'
import { typedFileToolsUnavailableReason } from '$lib/utils/typedFileToolsGrant'
import {
  agentTypedFileToolsValue,
  buildTypedFileTools
} from './typedFileTools'
import {
  applyRecallMediaDelivery as applyRecallMediaDeliveryForLane,
  MEMORY_RECALL_CONTROL_ID
} from './memory/memoryRecallDelivery'

type LegacyNativeToolPolicyMode = 'workspace' | 'read_only'
type NativeBashAccessMode = 'plan' | 'agent' | 'dangerous'
type DockerSandboxCliKind = 'sbx'
type NativeWebSearchProvider = 'duckduckgo-html' | 'exa' | 'perplexity'
type ExaSearchType = 'auto' | 'fast' | 'neural' | 'deep'
type AgentBrowserRuntimeMode = 'chromium' | 'chrome-cdp'
type AgentBrowserProvider = 'local' | 'browserbase' | 'browseruse' | 'kernel'
type AgentBrowserSupportLevel = 'native-cli' | 'docker-sidecar' | 'docker-deferred'
type AgentBrowserBashSettings = {
  enabled: boolean
  liveViewEnabled: boolean
  runtimeMode: AgentBrowserRuntimeMode
  cdpPort: number
  provider: AgentBrowserProvider
  session?: string
  profilePath?: string
  executablePath?: string
  extraFlags?: string[]
  timeoutMs?: number
}

// SA-096: the family list and the rules deciding which families the broker serves live in
// $lib/utils/brokerAvailability so the compile path can gate its broker guidance on the
// same truth this file registers tools from.
export const BATSHIT_TOOL_FAMILIES = BROKER_TOOL_FAMILIES
export type BatshitToolFamily = (typeof BATSHIT_TOOL_FAMILIES)[number]
type BatshitToolSchemaMode = 'compact' | 'full' | 'none'

type BatshitToolSearchInput = {
  domain?: 'agent-settings'
  query?: string
  family?: BatshitToolFamily
  families?: BatshitToolFamily[]
  limit?: number
  schemaMode?: BatshitToolSchemaMode
  includeSchema?: boolean
  selectedGateways?: string[]
  selectedToolIds?: string[]
}

type BatshitToolUseInput = {
  ref: string
  input?: Record<string, any>
  params?: Record<string, any>
  allowRisky?: boolean
  dryRun?: boolean
  selectedGateways?: string[]
  selectedToolIds?: string[]
  [key: string]: any
}

type BatshitToolSearchResult = {
  ref: string
  family: BatshitToolFamily
  title: string
  description: string
  hint?: string
  useExample?: string
  riskLevel?: 'safe' | 'confirm' | 'restricted'
  source?: string
  inputSchema?: Record<string, any>
  raw?: Record<string, any>
}

type BatshitToolSearchResponse = {
  results: BatshitToolSearchResult[]
  totalMatches: number
  query: string
  limit: number
  schemaMode: BatshitToolSchemaMode
  families: BatshitToolFamily[]
  unavailableFamilies?: Array<{ family: BatshitToolFamily; reason: string }>
  operationKind: 'tool_find'
  rendererFamily: 'tool_find'
}

type BatshitToolUseResponse = Record<string, any> & {
  ref: string
  family: BatshitToolFamily
  target: string
  operationKind:
    | 'dynamic_use'
    | 'cli_tool'
    | 'artifact_use'
    | 'fabric_use'
    | 'agent_browser_use'
    | 'fetch_zip'
    | 'web_search'
    | 'workers'
    | 'skill_read'
    | 'unknown_tool'
    | 'subagent'
  rendererFamily: 'generic_tool' | 'cli_tool' | 'web_search' | 'workers' | 'skill_read' | 'subagent'
}

export interface NativeToolContext {
  /** Actual Primary only; never inherited by delegated tools or serialized. */
  skillReadDelivery?: import('./skillReadDelivery').SkillReadDelivery
  /** Fixed actual streaming Primary only; stripped from broker/model payloads. */
  p5ApiRun?: import('./appActions/mcp/originalTask').P5ApiOriginalRun
  /** Originating API reply Stop, forwarded by the brain; not model or request data. */
  abortSignal?: AbortSignal
  /** Physical command owner, separate from the parent audit/approval identity. */
  processOwner?: HostCommandOwner
  /** Delegated record's own Bash grant, independent of merged model-preset settings. */
  delegatedBashEnabled?: boolean
  /**
   * A delegated record's materialized `typedFileToolsEnabled`; missing/null never grants access. Absent on a delegated run means its caller did not say, and the typed tools stay off.
   */
  delegatedTypedFileToolsValue?: boolean | null
  userId: string
  agentId?: string | null
  sessionId?: string
  messageId?: string
  selectedGateways?: string[]
  toolSelections?: MCPToolSelections
  selectedCliToolIds?: string[]
  dcmDisplaySettings?: AgentDcmDisplaySettings | null
  allowArtifactRuntimeTools?: boolean
  allowFabricControlTools?: boolean
  /** SA-104 P3: PRIMARY actor + agent `memory_enabled`. Default false (memory is opt-in). */
  memoryControlsEnabled?: boolean
  whiteboardControlsEnabled?: boolean
  whiteboardSettingsSnapshot?: import('$lib/utils/reasoningRetention').ResolvedReasoningRetention
  /** SA-137: the API Primary's resolved `live_file_reads`; only its own Bash proves reads (never a delegated run). */
  liveFileReadsEnabled?: boolean
  /**
   * This turn runs Refreshed File Reads (the compile's `refreshedFileReadsTurn`, the same answer its
   * zip rules follow): `edit_file` then leaves out its "fresh read" sentence. Unset everywhere else.
   */
  refreshedFileReadsTurn?: boolean
  /** SA-113 P2 (DL-113-03): PRIMARY actor + agent `dms_enabled`. Default false. */
  dmControlsEnabled?: boolean
  /** SA-115 P2 (DL-115-10): PRIMARY actor + agent `dms_enabled`. Default false. */
  scheduleControlsEnabled?: boolean
  /** SA-120 P2 (DL-120-06): PRIMARY actor + agent `jev_juice_judge_tool`. Default false. */
  judgeControlsEnabled?: boolean
  projectPath?: string | null
  providerSettings?: Record<string, any> | null
  toolApprovalMode?: ToolApprovalMode
  /**
   * SA-105 (DL-105-06): the run's tool-result image delivery lane, resolved ONCE
   * by the brain where provider id, model id and capabilities are already known.
   * Absent means "assume the text-safe lane" — a wrong `tool_result` guess would
   * put base64 in the model's text context, so this never defaults optimistically.
   */
  imageDelivery?: ToolResultImageDeliveryDecision | null
  /**
   * SA-105 (DL-105-03): per-run store used only on `synthetic_user` lanes, where
   * a tool result cannot carry an image. Created by the brain per run — never
   * module-level — so one run's images can never surface in another's step.
   */
  ephemeralImages?: EphemeralImageRegistry | null
  /**
   * SA-111 P4 (DL-111-09/11): the context `native_spawn_workers` needs, and the gate that
   * decides whether the tool exists at all. ABSENT MEANS NO WORKER TOOL — the default is
   * deliberately fail-closed, because a subagent or worker run that inherited this would
   * break the depth-1 rule (DL-111-12). Only a primary-agent send sets `enabled: true`.
   */
  /**
   * SA-116 P2 (DL-116-05, F-P1-4) — what the user actually clicked, resolved by send-routed
   * from SERVER state before this run started.
   *
   * Keyed by the AI SDK `toolCallId` of the paused call, because that is the one identifier
   * the SDK hands back to `execute` on the resume. Plain objects, not Maps: this crosses the
   * brain-request boundary as data.
   *
   * `approved` carries the `apr_…` record id to spend. It is never read from model input and
   * never from anything the browser posts — send-routed re-reads the persisted assistant
   * message to build it (F-P1-4), so an id a client can choose cannot name which consent
   * record gets spent.
   */
  controlApprovals?: {
    approved?: Record<string, ControlApprovalGrant> | null
    denied?: Record<string, { controlTitle?: string | null }> | null
  } | null
  /**
   * SA-116 P2 (DL-116-10) — true for a group member's turn.
   *
   * A group member run never registers the risk-approval policy. The group loop never reads
   * or writes `toolApprovals` and the client's resume POST is single-agent, so a card raised
   * mid-group would be persisted and then abandoned as the next speaker starts. The gate in
   * `controlApprovals.ts` refuses the control outright with a reason instead.
   */
  groupMemberRun?: boolean
  /**
   * BL-75 — whose skill access governs `native_skill` in this run, when not `agentId`. Set by
   * `subagentRunner.ts` for an API Subagent or Worker run (whose `agentId` is the PARENT's) to
   * the id its `skills_commands` list was built for. Absent on a primary turn, where the turn's
   * own `agentId` governs.
   *
   * BL-186 — the same id judges the run's artifact allowlists (the broker's search and use), the
   * id its DCM index lists them by, as a CLI run's credential does (BL-81).
   */
  scopeAgentId?: string | null
  workers?: {
    enabled: boolean
    /** The parent turn's message id — the key the 9-runs-per-turn cap counts against. */
    parentMessageId?: string | null
    parentModelId?: string | null
    parentConnection?: import('$lib/types/savedModels').ModelConnectionInfo | null
    /** Assigned subagent records, so a worker can name one in `base`. */
    assignedSubagents?: any[] | null
    defaultGateways?: string[] | null
    abortSignal?: AbortSignal
  } | null
}

export interface NativeToolExecutionResult {
  success: boolean
  blocked?: boolean
  reason?: string
  [key: string]: any
}

const NATIVE_AUTOMATION_ACTIONS = [
  'bash_execute',
  'native_skill',
  'batshit_tool_search',
  'batshit_tool_use',
  'cli_tool_find',
  'cli_tool_use',
  'agent_browser_find',
  'agent_browser_use',
  'artifact_find',
  'artifact_use',
  'runtime_addon_list',
  'runtime_addon_status',
  'runtime_addon_prepare',
  'runtime_addon_start',
  'runtime_addon_stop',
  'web_search'
] as const
type NativeAutomationAction = (typeof NATIVE_AUTOMATION_ACTIONS)[number]
type NativeAutomationMode = 'mode1' | 'mode2' | 'mode3' | 'mode4'
// Retired Primary types map to no mode and are refused by the context schema.
type PublicPrimaryAgentType = 'api'
type NativeAutomationActorType = 'primary' | 'subagent'

const PUBLIC_PRIMARY_AGENT_TYPE_TO_NATIVE_MODE: Record<PublicPrimaryAgentType, NativeAutomationMode> = {
  api: 'mode3'
}

const NATIVE_AUTOMATION_ERROR_CODES = [
  'ACTION_DISABLED',
  'INVALID_ACTION',
  'INVALID_INPUT',
  'INVALID_CONTEXT',
  'BACKEND_UNAVAILABLE',
  'SANDBOX_UNAVAILABLE',
  'POLICY_BLOCKED'
] as const
type NativeAutomationErrorCode = (typeof NATIVE_AUTOMATION_ERROR_CODES)[number]

interface NativeAutomationDispatchContext {
  session_id: string
  agent_id: string
  mode: NativeAutomationMode
  actor_type: NativeAutomationActorType
  parent_agent_id?: string
}

interface NativeAutomationDispatchResult {
  success: boolean
  action: NativeAutomationAction
  backend: NativeExecutionBackend
  context: {
    mode: NativeAutomationMode
    actor_type: NativeAutomationActorType
    agent_id: string
    parent_agent_id?: string
  }
  data?: Record<string, any>
  error?: {
    code: NativeAutomationErrorCode
    message: string
    details?: Record<string, any>
  }
}

const ARTIFACT_RUNTIME_ALLOWED_CONTROL_IDS = ['use.artifact.*'] as const

const CONTROL_FIND_INPUT_SCHEMA = z.object({
  query: z.string().optional(),
  tags: z.array(z.string()).optional(),
  sourceType: z
    .union([
      z.enum(['core', 'artifact', 'workflow', 'plugin']),
      z.array(z.enum(['core', 'artifact', 'workflow', 'plugin']))
    ])
    .optional(),
  riskLevel: z
    .union([
      z.enum(['safe', 'confirm', 'restricted']),
      z.array(z.enum(['safe', 'confirm', 'restricted']))
    ])
    .optional(),
  includeSchema: z.boolean().optional(),
  includeDraft: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).optional()
})

const CONTROL_USE_INPUT_SCHEMA = z
  .object({
    controlId: z.string().min(1),
    input: z.record(z.string(), z.any()).optional(),
    dryRun: z.boolean().optional(),
    allowRisky: z.boolean().optional(),
    zone: z.string().min(1).optional(),
    target_zone: z.string().min(1).optional(),
    targetZone: z.string().min(1).optional(),
    zone_name: z.string().min(1).optional(),
    zoneName: z.string().min(1).optional(),
    placement: z.string().min(1).optional(),
    location: z.string().min(1).optional()
  })
  .passthrough()

type ControlFindInput = z.infer<typeof CONTROL_FIND_INPUT_SCHEMA>
type ControlUseInput = z.infer<typeof CONTROL_USE_INPUT_SCHEMA>

const BATSHIT_TOOL_FAMILY_SCHEMA = z.preprocess((value) => normalizeBatshitToolFamily(value) ?? value, z.enum(BATSHIT_TOOL_FAMILIES))
const BATSHIT_TOOL_SCHEMA_MODE_SCHEMA = z.enum(['compact', 'full', 'none'])

const BATSHIT_TOOL_SEARCH_INPUT_SCHEMA = z.object({
  domain: z.literal('agent-settings').optional(),
  query: z.string().optional(),
  family: BATSHIT_TOOL_FAMILY_SCHEMA.optional(),
  families: z.array(BATSHIT_TOOL_FAMILY_SCHEMA).optional(),
  limit: z.number().int().min(1).max(20).optional(),
  schemaMode: BATSHIT_TOOL_SCHEMA_MODE_SCHEMA.optional(),
  includeSchema: z.boolean().optional(),
  selectedGateways: z.array(z.string()).optional(),
  selectedToolIds: z.array(z.string()).optional()
})

const BATSHIT_TOOL_USE_INPUT_SCHEMA = z
  .object({
    ref: z.string().trim().min(1),
    input: z.record(z.string(), z.any()).optional(),
    params: z.record(z.string(), z.any()).optional(),
    allowRisky: z.boolean().optional(),
    dryRun: z.boolean().optional(),
    selectedGateways: z.array(z.string()).optional(),
    selectedToolIds: z.array(z.string()).optional()
  })
  .passthrough()

/**
 * Josh (2026-10-23): what the API lane's model is offered, without the fields it almost never needs.
 * `selectedToolIds` is server plumbing there (`withoutBrokerPlumbing` drops it); `selectedGateways`
 * only narrows the turn's own MCP gateways and no bench run sent it; `allowRisky` is ignored on
 * every chat lane (risk approval is server-owned consent); `params` and `includeSchema` repeat
 * `input` and `schemaMode: "full"`. Tool Use stays pass-through, so a model that still sends
 * `params` or `selectedGateways` is read as before. Tool Search is a plain object, so it now drops
 * a sent `includeSchema` (compact results) and `selectedGateways` (no narrowing); neither widens. The dispatch keeps the full schemas
 * (`NATIVE_AUTOMATION_INPUT_SCHEMAS`), where a caller's `selectedGateways` and `selectedToolIds`
 * narrow the scope (BL-686).
 */
const BATSHIT_TOOL_SEARCH_API_INPUT_SCHEMA = BATSHIT_TOOL_SEARCH_INPUT_SCHEMA.omit({
  includeSchema: true,
  selectedGateways: true,
  selectedToolIds: true
})
const BATSHIT_TOOL_USE_API_INPUT_SCHEMA = BATSHIT_TOOL_USE_INPUT_SCHEMA.omit({
  params: true,
  allowRisky: true,
  selectedGateways: true,
  selectedToolIds: true
})

const BATSHIT_TOOL_FAMILY_LABELS: Record<BatshitToolFamily, string> = {
  mcp: 'MCP',
  cli: 'CLI',
  artifact: 'Artifact',
  fabric: 'Fabric',
  batshit: 'Utilities',
  agent_browser: 'Agent Browser'
}

const BATSHIT_TOOL_OPERATION_KIND_BY_FAMILY: Record<
  Exclude<BatshitToolFamily, 'mcp'> | 'mcp',
  Exclude<BatshitToolUseResponse['operationKind'], 'fetch_zip'>
> = {
  mcp: 'dynamic_use',
  cli: 'cli_tool',
  artifact: 'artifact_use',
  fabric: 'fabric_use',
  batshit: 'fabric_use',
  agent_browser: 'agent_browser_use'
}

const MAX_BASH_OUTPUT_CHARS = 120_000
const MAX_BASH_EDIT_SNAPSHOT_BYTES = 24_000
const DEFAULT_BASH_TIMEOUT_MS = 30_000
const MIN_BASH_TIMEOUT_MS = 1_000
const MAX_BASH_TIMEOUT_MS = 120_000
const DEFAULT_NATIVE_BASH_BACKEND: NativeExecutionBackend = 'local'
const NATIVE_EXECUTION_BACKEND_LABELS: Record<NativeExecutionBackend, string> = {
  local: 'Local shell',
  docker_sandbox: 'Docker Sandbox',
  apple_container: 'Apple Container Sandbox'
}
const CONTAINERIZED_DOCKER_SANDBOX_DISABLED_REASON =
  'Docker Sandbox is disabled for this Docker instance. Configure the Batshit host operator to enable isolated sandbox execution; Batshit will not mount the host Docker socket into the core app container.'
const MAX_SEARCH_RESULTS = 10
const DEFAULT_SEARCH_RESULTS = 5
const MAX_DYNAMIC_RESULTS = MAX_DYNAMIC_MCP_RESULTS
const DEFAULT_DYNAMIC_RESULTS = DEFAULT_DYNAMIC_MCP_RESULTS
const MAX_ZIP_CHARS = MAX_FETCH_ZIP_CHARS
const MAX_SKILL_REFERENCE_CHARS = 50_000
const DEFAULT_SKILL_REFERENCE_CHARS = 12_000
const MAX_SKILL_SCRIPT_CHARS = 30_000
const DEFAULT_SKILL_SCRIPT_CHARS = 8_000
const MAX_SKILL_SCRIPT_ARGS = 32
const MAX_SKILL_PREVIEW_ITEMS = 25
const DEFAULT_WEB_SEARCH_TIMEOUT_MS = 8_000
const MAX_WEB_SEARCH_TIMEOUT_MS = 20_000
const DEFAULT_COMFYUI_OBJECT_INFO_TIMEOUT_MS = 8_000
const MAX_COMFYUI_OBJECT_INFO_TIMEOUT_MS = 20_000
const DEFAULT_COMFYUI_OBJECT_INFO_MAX_NODES = 120
const MAX_COMFYUI_OBJECT_INFO_MAX_NODES = 500
const MAX_COMFYUI_OBJECT_INFO_CLASS_TYPES = 200
const DEFAULT_COMFYUI_WORKFLOW_TIMEOUT_MS = 8_000
const MAX_COMFYUI_WORKFLOW_TIMEOUT_MS = 20_000
const DEFAULT_COMFYUI_WORKFLOW_LIST_LIMIT = 200
const MAX_COMFYUI_WORKFLOW_LIST_LIMIT = 1_000
const FABRIC_FETCH_ZIP_CONTROL_ID = BROKER_FABRIC_FETCH_ZIP_CONTROL_ID
const FABRIC_COMFYUI_WORKFLOWS_CONTROL_ID = 'sys.comfyui.workflows'
const FABRIC_COMFYUI_OBJECT_INFO_CONTROL_ID = 'sys.comfyui.object_info'
const FABRIC_COMFYUI_ALLOWED_CONTROL_ID = 'sys.comfyui.*'
const ZIP_FETCH_INPUT_SCHEMA_JSON = {
  type: 'object',
  properties: {
    zipId: { type: 'string' },
    includeContent: { type: 'boolean' },
    maxChars: { type: 'integer', minimum: 64, maximum: MAX_ZIP_CHARS },
    offset: { type: 'integer', minimum: 0 }
  },
  required: ['zipId']
}
const COMFYUI_WORKFLOWS_INPUT_SCHEMA_JSON = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['list', 'get'] },
    baseUrl: { type: 'string' },
    workflowName: { type: 'string' },
    includeWorkflow: { type: 'boolean' },
    limit: { type: 'integer', minimum: 1, maximum: MAX_COMFYUI_WORKFLOW_LIST_LIMIT },
    timeoutMs: { type: 'integer', minimum: 1_000, maximum: MAX_COMFYUI_WORKFLOW_TIMEOUT_MS }
  }
}
const COMFYUI_OBJECT_INFO_INPUT_SCHEMA_JSON = {
  type: 'object',
  properties: {
    baseUrl: { type: 'string' },
    includeSchema: { type: 'boolean' },
    classTypes: {
      type: 'array',
      items: { type: 'string' },
      maxItems: MAX_COMFYUI_OBJECT_INFO_CLASS_TYPES
    },
    maxNodes: { type: 'integer', minimum: 1, maximum: MAX_COMFYUI_OBJECT_INFO_MAX_NODES },
    timeoutMs: { type: 'integer', minimum: 1_000, maximum: MAX_COMFYUI_OBJECT_INFO_TIMEOUT_MS }
  }
}
const DEFAULT_EXA_SEARCH_TYPE: ExaSearchType = 'auto'
const DEFAULT_PERPLEXITY_MAX_TOKENS_PER_PAGE = 1024
const MIN_PERPLEXITY_MAX_TOKENS_PER_PAGE = 64
const MAX_PERPLEXITY_MAX_TOKENS_PER_PAGE = 4096
const DEFAULT_AGENT_BROWSER_TIMEOUT_MS = 45_000
const MIN_AGENT_BROWSER_TIMEOUT_MS = 1_000
const MAX_AGENT_BROWSER_TIMEOUT_MS = 120_000
const MAX_AGENT_BROWSER_SCREENSHOT_BYTES = 15 * 1024 * 1024
const AGENT_BROWSER_SCREENSHOT_ARTIFACT_TTL_SECONDS = 24 * 60 * 60
const MAX_AGENT_BROWSER_RESULTS = 25
const DEFAULT_AGENT_BROWSER_RESULTS = 8
const MAX_AGENT_BROWSER_OUTPUT_CHARS = 200_000
const DEFAULT_AGENT_BROWSER_CDP_PORT = 9222
const DEFAULT_AGENT_BROWSER_RUNTIME_MODE: AgentBrowserRuntimeMode = 'chromium'
const DEFAULT_AGENT_BROWSER_PROVIDER: AgentBrowserProvider = 'local'
const AGENT_BROWSER_TESTED_VERSION = '0.37.1'

function getDefaultNativeExecutionBackend(): NativeExecutionBackend {
  return resolveDefaultNativeExecutionBackend()
}
const AGENT_BROWSER_TESTED_PACKAGE_SPEC = `agent-browser@${AGENT_BROWSER_TESTED_VERSION}`
const AGENT_BROWSER_TESTED_TARBALL_URL =
  'https://registry.npmjs.org/agent-browser/-/agent-browser-0.37.1.tgz'
const AGENT_BROWSER_TESTED_INTEGRITY =
  'sha512-NDojTSXrIq7zS090T0VwI1uzBryZWvewgxXvS0swj8/5GGnziBZLmyhEkfETO8n4n3DsJpZbZkq9F/MV2rIQKw=='
const AGENT_BROWSER_INSTALL_COMMAND =
  `npm install -g ${AGENT_BROWSER_TESTED_PACKAGE_SPEC} && agent-browser install`
const AGENT_BROWSER_INSTALL_TIMEOUT_MS = 10 * 60_000
const AGENT_BROWSER_INSTALL_MAX_OUTPUT_CHARS = 400_000
const AGENT_BROWSER_UNINSTALL_COMMAND = 'npm uninstall -g agent-browser'
const AGENT_BROWSER_DOCKER_SIDECAR_DEFAULT_URL = 'http://agent-browser:8091'
/**
 * The Docker sidecar revision that ends a run's CLI call when Batshit's request goes (a Stop)
 * and keeps the time limit Batshit sends (`tools/docker/agent-browser-sidecar/server.mjs`
 * `SIDECAR_REVISION`, 2026-09-18). An older sidecar reports none.
 */
const AGENT_BROWSER_SIDECAR_STOP_REVISION = 2
const AGENT_BROWSER_SIDECAR_CAPTURE_REVISION = 4

/** Does a Docker sidecar reporting this `sidecarRevision` end a run on a Stop? One rule for the run and Admin. */
function agentBrowserSidecarHearsStop(revision: number | null | undefined): boolean {
  return (revision ?? 0) >= AGENT_BROWSER_SIDECAR_STOP_REVISION
}
const DOCKER_AGENT_BROWSER_UNSUPPORTED_REASON =
  'Docker Agent Browser sidecar is not running yet. Start it from Batshit when the host operator is configured, or run the agent-browser Compose profile from the host.'
const DOCKER_AGENT_BROWSER_INSTALL_HELP =
  'Docker Agent Browser is managed by the optional agent-browser Compose sidecar, not by downloading a binary into the core app container.'
const DOCKER_AGENT_BROWSER_BASH_HELP =
  'Docker Agent Browser commands run through Batshit Agent Browser tools, not raw app-container Bash. Use agent_browser_find / agent_browser_use or Settings -> Admin -> Agent Browser Runtime.'

async function readFileWithinLimit(filePath: string, maxBytes: number): Promise<Buffer | null> {
  const handle = await open(filePath, 'r')
  try {
    const buffer = Buffer.alloc(maxBytes + 1)
    const { bytesRead } = await handle.read(buffer, 0, maxBytes + 1, 0)
    if (bytesRead <= 0 || bytesRead > maxBytes) return null
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

function isBatshitContainerizedRuntime() {
  return (
    env.BATSHIT_CONTAINERIZED === '1' ||
    process.env.BATSHIT_CONTAINERIZED === '1' ||
    env.BATSHIT_RUNTIME_ENV === 'docker' ||
    process.env.BATSHIT_RUNTIME_ENV === 'docker'
  )
}

function getDockerAgentBrowserRawBashBlockReason(): string | null {
  return isBatshitContainerizedRuntime() ? DOCKER_AGENT_BROWSER_BASH_HELP : null
}

function containerizedDockerSandboxLocalCliExplicitlyAllowed() {
  return resolveContainerizedDockerSandboxDriver() === 'local-cli'
}

function resolveContainerizedDockerSandboxDriver(): ContainerizedDockerSandboxDriver {
  return normalizeContainerizedDockerSandboxDriver(
    env.BATSHIT_NATIVE_DOCKER_SANDBOX_DRIVER ??
    process.env.BATSHIT_NATIVE_DOCKER_SANDBOX_DRIVER ??
    ''
  )
}

function containerizedDockerSandboxOperatorEnabled() {
  return resolveContainerizedDockerSandboxDriver() === 'operator'
}

function normalizeSandboxOperatorUrl(value: string | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return null
  }
}

function resolveDockerSandboxOperatorConfig():
  | { ok: true; url: string; token: string; timeoutMs: number }
  | { ok: false; reason: string } {
  const rawUrl =
    env.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL?.trim() ||
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_URL?.trim() ||
    env.BATSHIT_RUNTIME_ADDON_OPERATOR_URL?.trim() ||
    process.env.BATSHIT_RUNTIME_ADDON_OPERATOR_URL?.trim() ||
    ''
  const url = normalizeSandboxOperatorUrl(rawUrl)
  if (!url) {
    return {
      ok: false,
      reason: rawUrl
        ? 'BATSHIT_DOCKER_SANDBOX_OPERATOR_URL must be an http(s) URL.'
        : 'Docker Sandbox operator is not configured.'
    }
  }

  const token =
    env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN?.trim() ||
    process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN?.trim() ||
    env.BATSHIT_RUNTIME_ADDON_OPERATOR_TOKEN?.trim() ||
    process.env.BATSHIT_RUNTIME_ADDON_OPERATOR_TOKEN?.trim() ||
    ''
  if (!token) {
    return {
      ok: false,
      reason: 'BATSHIT_DOCKER_SANDBOX_OPERATOR_TOKEN is required when the Docker Sandbox operator is configured.'
    }
  }

  const timeoutMs =
    parseInteger(
      env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TIMEOUT_MS ??
        process.env.BATSHIT_DOCKER_SANDBOX_OPERATOR_TIMEOUT_MS ??
        env.BATSHIT_RUNTIME_ADDON_OPERATOR_TIMEOUT_MS ??
        process.env.BATSHIT_RUNTIME_ADDON_OPERATOR_TIMEOUT_MS
    ) ?? DOCKER_SANDBOX_STATUS_TIMEOUT_MS

  return {
    ok: true,
    url,
    token,
    timeoutMs: clamp(timeoutMs, 1_000, 120_000)
  }
}

const AGENT_BROWSER_UNINSTALL_TIMEOUT_MS = 5 * 60_000
const AGENT_BROWSER_UNINSTALL_MAX_OUTPUT_CHARS = 400_000
const AGENT_BROWSER_INSTALL_HELP =
  `Install with exact tested version: ${AGENT_BROWSER_INSTALL_COMMAND}`
const AGENT_BROWSER_TESTED_VERSION_NOTE =
  `Batshit pins Agent Browser ${AGENT_BROWSER_TESTED_VERSION} as the current tested runtime.`
function resolveBatshitRuntimeTmpRoot(): string {
  const configured =
    env.BATSHIT_AGENT_BROWSER_TMP_DIR?.trim() ||
    process.env.BATSHIT_AGENT_BROWSER_TMP_DIR?.trim()
  return configured || path.join(os.tmpdir(), 'batshit-runtime', 'tmp')
}
// `sbx` may start its background daemon on the first call, and the first sandbox on a
// computer downloads Docker's shell image (about 460 MB), so these are generous.
const DOCKER_SANDBOX_SBX_TIMEOUT_MS = 60_000
const DOCKER_SANDBOX_CREATE_TIMEOUT_MS = 10 * 60_000
// F-P5-1: host Docker Sandbox creates and removes go through this gate, so a chat's
// parallel first bash calls share one `create` (see `sandboxLifecycleGate.ts`). The
// containerized runtime's host operator keeps its own copy of the same rule.
const dockerSandboxGate = createSandboxLifecycleGate()
// Sessions that ran a Docker Sandbox command in this process. Run-end cleanup calls sbx (or
// the operator) only for these, so a chat that never used Docker Sandbox pays no sbx calls
// on every turn once sbx is installed. After a restart, an untracked session's sandbox is
// reused by its next command or pruned after an hour unused.
const dockerSandboxSessionsUsed = new Set<string>()

function markDockerSandboxSessionUsed(sessionId?: string | null) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (id) dockerSandboxSessionsUsed.add(id)
}
const AGENT_BROWSER_TMP_FILE_PREFIX = 'batshit-agent-browser-'
const MIN_AGENT_BROWSER_SCREENSHOT_WAIT_MS = 0
const DEFAULT_AGENT_BROWSER_SCREENSHOT_WAIT_MS = 1_500
const MAX_AGENT_BROWSER_SCREENSHOT_WAIT_MS = 15_000
const AGENT_BROWSER_IMAGE_EXT_TO_MEDIA: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml'
}
const AGENT_BROWSER_RUNTIME_MODE_ALIASES: Record<string, AgentBrowserRuntimeMode> = {
  chromium: 'chromium',
  'separate-chromium': 'chromium',
  separate_chromium: 'chromium',
  'chrome-cdp': 'chrome-cdp',
  chrome_cdp: 'chrome-cdp',
  cdp: 'chrome-cdp',
  chrome: 'chrome-cdp'
}
const AGENT_BROWSER_PROVIDER_ALIASES: Record<string, AgentBrowserProvider> = {
  local: 'local',
  browserbase: 'browserbase',
  browser_use: 'browseruse',
  'browser-use': 'browseruse',
  browseruse: 'browseruse',
  kernel: 'kernel'
}
const AGENT_BROWSER_TOOL_NAME_ALIASES: Record<string, string> = {
  goto: 'open',
  navigate: 'open',
  launch: 'tab_new',
  start: 'tab_new',
  init: 'tab_new',
  new: 'tab_new',
  key: 'press',
  scrollinto: 'scrollintoview',
  quit: 'close',
  exit: 'close',
  gettitle: 'get_title',
  geturl: 'get_url',
  gettext: 'get_text',
  gethtml: 'get_html',
  isvisible: 'is_visible',
  isenabled: 'is_enabled',
  ischecked: 'is_checked',
  isdisabled: 'is_disabled',
  iseditable: 'is_editable',
  isempty: 'is_empty'
}

const DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT: 'allow' | 'deny' = 'deny'
const DOCKER_SANDBOX_STATUS_TIMEOUT_MS = 5_000
const DOCKER_SANDBOX_STATUS_MAX_OUTPUT_CHARS = 8_192

interface AgentBrowserCommandSpec {
  id: string
  cli: string[]
  summary: string
  argsHint: string
  paramsHint: string
  examples: string[]
}

const AGENT_BROWSER_COMMANDS: AgentBrowserCommandSpec[] = [
  {
    id: 'open',
    cli: ['open'],
    summary: 'Navigate to a URL.',
    argsHint: '<url>',
    paramsHint: '{ url, autoPrepareLivePreview? }',
    examples: ['open https://example.com']
  },
  {
    id: 'snapshot',
    cli: ['snapshot'],
    summary: 'Capture accessibility tree refs (best for AI interaction loops).',
    argsHint: '[optional args]',
    paramsHint: '{ args?: ["-i"] }',
    examples: ['snapshot', 'snapshot -i']
  },
  {
    id: 'click',
    cli: ['click'],
    summary: 'Click an element by ref or selector.',
    argsHint: '<ref|selector>',
    paramsHint: '{ selector }',
    examples: ['click @e2', 'click "#submit"']
  },
  {
    id: 'fill',
    cli: ['fill'],
    summary: 'Clear and fill an input.',
    argsHint: '<ref|selector> <text>',
    paramsHint: '{ selector, text }',
    examples: ['fill @e3 "test@example.com"']
  },
  {
    id: 'type',
    cli: ['type'],
    summary: 'Type into an input (without clearing first).',
    argsHint: '<ref|selector> <text>',
    paramsHint: '{ selector, text }',
    examples: ['type @e3 "hello"']
  },
  {
    id: 'press',
    cli: ['press'],
    summary: 'Press a keyboard key.',
    argsHint: '<key>',
    paramsHint: '{ key }',
    examples: ['press Enter', 'press Tab']
  },
  {
    id: 'wait',
    cli: ['wait'],
    summary: 'Wait for selector/text/url/load-state/time.',
    argsHint: '<selector|ms> or --text/--url/--load',
    paramsHint: '{ waitFor } or { args, flags }',
    examples: ['wait @e4', 'wait 1000', 'wait --text Welcome']
  },
  {
    id: 'get_text',
    cli: ['get', 'text'],
    summary: 'Read text from an element.',
    argsHint: '<ref|selector>',
    paramsHint: '{ selector }',
    examples: ['get_text @e1']
  },
  {
    id: 'get_html',
    cli: ['get', 'html'],
    summary: 'Read HTML from an element or page.',
    argsHint: '[ref|selector]',
    paramsHint: '{ selector? }',
    examples: ['get_html', 'get_html @e1']
  },
  {
    id: 'get_title',
    cli: ['get', 'title'],
    summary: 'Read current page title.',
    argsHint: '(none)',
    paramsHint: '{}',
    examples: ['get_title']
  },
  {
    id: 'get_url',
    cli: ['get', 'url'],
    summary: 'Read current page URL.',
    argsHint: '(none)',
    paramsHint: '{}',
    examples: ['get_url']
  },
  {
    id: 'scroll',
    cli: ['scroll'],
    summary: 'Scroll viewport.',
    argsHint: '<up|down|left|right> [pixels]',
    paramsHint: '{ direction, pixels? }',
    examples: ['scroll down 800']
  },
  {
    id: 'screenshot',
    cli: ['screenshot'],
    summary: 'Capture screenshot.',
    argsHint: '[path]',
    paramsHint: '{ path?, flags?, screenshotWaitMs?, autoWaitBeforeScreenshot? }',
    examples: ['screenshot', 'screenshot page.png']
  },
  {
    id: 'eval',
    cli: ['eval'],
    summary: 'Execute JavaScript in the page context.',
    argsHint: '<javascript>',
    paramsHint: '{ javascript }',
    examples: ['eval "document.title"']
  },
  {
    id: 'close',
    cli: ['close'],
    summary: 'Close current browser session.',
    argsHint: '(none)',
    paramsHint: '{}',
    examples: ['close']
  },
  {
    id: 'tab_new',
    cli: ['tab', 'new'],
    summary: 'Open a new tab (and recover stale sessions when needed).',
    argsHint: '(none)',
    paramsHint: '{}',
    examples: ['tab_new']
  }
]

const AGENT_BROWSER_COMMAND_INDEX: Map<string, AgentBrowserCommandSpec> = new Map(
  AGENT_BROWSER_COMMANDS.map((command) => [command.id, command])
)

type AgentBrowserFlagValue = string | number | boolean

interface AgentBrowserUseParams {
  args?: Array<string | number | boolean>
  flags?: Record<string, AgentBrowserFlagValue>
  timeoutMs?: number
  autoPrepareLivePreview?: boolean
  json?: boolean
  session?: string
  headed?: boolean
  url?: string
  selector?: string
  text?: string
  key?: string
  direction?: string
  pixels?: number
  path?: string
  screenshotWaitMs?: number
  autoWaitBeforeScreenshot?: boolean
  javascript?: string
  waitFor?: string | number
  value?: string
  runtimeMode?: AgentBrowserRuntimeMode | string
  liveView?: boolean
  cdpPort?: number
  provider?: AgentBrowserProvider | string
  executablePath?: string
  extraFlags?: Array<string | number | boolean>
}

type AgentBrowserCliRunRequest = {
  command: string
  args: string[]
  timeoutMs: number
  maxOutputChars?: number
  cwd?: string
  env?: Record<string, string>
  /**
   * A Stop (2026-09-18): ends the CLI call the way its timeout does, and never the daemon. A call
   * it reaches first never starts, on every path.
   */
  abortSignal?: AbortSignal
  /**
   * The Docker sidecar ends a run's CLI call when Batshit's request to it goes (its /health
   * `sidecarRevision` is `AGENT_BROWSER_SIDECAR_STOP_REVISION` or more). Only then is the sidecar
   * request handed the Stop mid-run: an older sidecar runs the command on, so Batshit waits for
   * its answer as before rather than calling the call stopped.
   */
  sidecarHearsStop?: boolean
}

type AgentBrowserCliRunResult = {
  command: string
  args: string[]
  stdout: string
  stderr: string
  exitCode: number | null
  signal: NodeJS.Signals | null
  timedOut: boolean
  durationMs: number
  truncated: boolean
  /** Ended by a Stop, not by itself or the timeout. */
  stopped?: boolean
}

let agentBrowserCliRunnerOverride:
  | ((request: AgentBrowserCliRunRequest) => Promise<AgentBrowserCliRunResult>)
  | null = null
const WEB_SEARCH_PROVIDER_ALIASES: Record<string, NativeWebSearchProvider> = {
  duckduckgo: 'duckduckgo-html',
  ddg: 'duckduckgo-html',
  'duckduckgo-html': 'duckduckgo-html',
  exa: 'exa',
  perplexity: 'perplexity'
}
const EXA_SEARCH_TYPE_ALIASES: Record<string, ExaSearchType> = {
  auto: 'auto',
  fast: 'fast',
  neural: 'neural',
  deep: 'deep'
}
const API_KEY_SERVICE_BY_WEB_SEARCH_PROVIDER: Partial<Record<NativeWebSearchProvider, string>> = {
  exa: 'exa',
  perplexity: 'perplexity'
}
type WebSearchProviderResolution = {
  requestedProvider: NativeWebSearchProvider | null
  agentDefaultProvider: NativeWebSearchProvider | null
  adminDefaultProvider: NativeWebSearchProvider | null
  resolvedProvider: NativeWebSearchProvider
  fallbackReason?: string
}

const DANGEROUS_BASH_RULES: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-rf\s+\/(\s|$)/i, reason: 'Destructive root deletion is blocked.' },
  { pattern: /\bmkfs(\.| )/i, reason: 'Disk formatting commands are blocked.' },
  { pattern: /\bdd\s+if=.*of=\/dev\//i, reason: 'Raw disk write commands are blocked.' },
  { pattern: /\b(shutdown|reboot|halt|poweroff)\b/i, reason: 'Host power commands are blocked.' },
  { pattern: /:\(\)\s*\{\s*:\|:\s*&\s*\};:/, reason: 'Fork bomb patterns are blocked.' },
  { pattern: /\b(sudo|doas)\b/i, reason: 'Privilege escalation commands are blocked.' },
  { pattern: /\b(curl|wget)\b[^|]*\|\s*(sh|bash|zsh)\b/i, reason: 'Piped remote shell execution is blocked.' }
]
const PYTHON_VERSION_MUTATION_REGEXES = [
  /\bbrew\s+(?:install|upgrade|reinstall)\s+python(?:@[\d.]+)?\b/i,
  /\bpyenv\s+global\b/i,
  /\basdf\s+global\s+python\b/i
]
const PYTHON_PACKAGE_MUTATION_REGEXES = [
  /\bpip3?\s+(?:install|uninstall)\b/i,
  /\bpython(?:3(?:\.\d+)?)?\s+-m\s+pip\s+(?:install|uninstall)\b/i
]
const ISOLATED_PYTHON_PACKAGE_HINT_REGEXES = [
  /(?:^|\s)(?:source\s+\S*\/(?:\.venv|venv)\/bin\/activate)(?:\s|$)/i,
  /\/(?:\.venv|venv)\/bin\/(?:pip|python)\b/i,
  /\buv\s+pip\b[\s\S]*\s--python\s+\S+/i,
  /\bpip3?\b[\s\S]*\s--target\s+\S+/i,
  /\bpip3?\b[\s\S]*\s--prefix\s+\S+/i,
  /\bpython(?:3(?:\.\d+)?)?\s+-m\s+pip\b[\s\S]*\s--target\s+\S+/i,
  /\bpython(?:3(?:\.\d+)?)?\s+-m\s+pip\b[\s\S]*\s--prefix\s+\S+/i
]

const SAFE_BASH_COMMAND_ALLOW_LIST = [
  /^\s*(pwd|ls|find|tree|cat|sed|head|tail|rg|grep|diff|wc|stat|file|echo|printf|which|whereis|git\s+status|git\s+diff|git\s+show|git\s+log)(\s|$)/i
]
const AGENT_BROWSER_BASH_AUTO_ALLOW_PATTERNS = [
  're:^\\s*agent-browser\\b',
  're:^\\s*npx\\s+(?:-y\\s+)?agent-browser\\b'
]
const AGENT_BROWSER_BASH_CHAIN_OPERATOR_REGEX = /\s(?:&&|\|\||;)\s/
const AGENT_BROWSER_BASH_FLAGS_WITH_VALUE = new Set([
  '--cdp',
  '--provider',
  '-p',
  '--executable-path',
  '--session',
  '--profile'
])

type AgentBrowserBashCommandParts = {
  assignmentPrefix: string
  launcher: string
  rest: string
}

const DEFAULT_BASH_ACCESS_MODE: NativeBashAccessMode = 'agent'

interface ManagedApplyPatchExecutionResult {
  success: boolean
  operationsApplied: number
  touchedPaths: string[]
  message?: string
  /** What the message adds to the count: the temporary copies Batshit could not remove. */
  note?: string
}

/**
 * BL-1916: a write failed part way through a patch and Batshit could not put every file back.
 * `changedPaths` (absolute) are the files and folders left changed, so the result can name them
 * and the dead-copy ledger can count them as edited.
 */
class ManagedApplyPatchPartialWriteError extends Error {
  constructor(message: string, readonly changedPaths: string[]) {
    super(message)
    this.name = 'ManagedApplyPatchPartialWriteError'
  }
}

/**
 * BL-1987: the Stop came while the patch was being planned (paths resolved, files read, new
 * contents computed), so nothing was written: the caller answers it as a Stop before any write.
 */
class ManagedApplyPatchStoppedError extends Error {
  constructor() {
    super('The patch was stopped before any write.')
    this.name = 'ManagedApplyPatchStoppedError'
  }
}

const SUBAGENT_NATIVE_TOOLS_BLOCKED_OVERRIDE_KEYS = new Set([
  'fetchZipEnabled',
  'nativeFetchZipEnabled',
  'executionBackend',
  'nativeExecutionBackend',
  'bashExecutionBackend',
  'nativeBashExecutionBackend'
])

function parseBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (['true', '1', 'yes', 'on', 'enabled'].includes(normalized)) return true
    if (['false', '0', 'no', 'off', 'disabled'].includes(normalized)) return false
  }
  return undefined
}

function parseInteger(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value)
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number.parseInt(value, 10)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function normalizeStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const normalized = value
    .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    .filter((entry) => entry.length > 0)
  return normalized.length > 0 ? Array.from(new Set(normalized)) : []
}

function normalizeSkillScriptArgs(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => String(entry ?? '').trim())
    .filter((entry) => entry.length > 0)
    .slice(0, MAX_SKILL_SCRIPT_ARGS)
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeBatshitToolFamily(value: unknown): BatshitToolFamily | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, '_')
  switch (normalized) {
    case 'mcp':
    case 'dynamic':
    case 'dynamic_mcp':
    case 'gateway':
    case 'gateway_tool':
      return 'mcp'
    case 'cli':
    case 'cli_tool':
    case 'cli_tools':
    case 'tool':
    case 'tools':
      return 'cli'
    case 'artifact':
    case 'artifacts':
    case 'artifact_runtime':
      return 'artifact'
    case 'fabric':
    case 'control':
    case 'controls':
      return 'fabric'
    case 'batshit':
      return 'batshit'
    case 'agent_browser':
    case 'agentbrowser':
    case 'browser':
    case 'ab':
      return 'agent_browser'
    default:
      return null
  }
}

function normalizeBatshitToolSchemaMode(input: {
  schemaMode?: unknown
  includeSchema?: unknown
}): BatshitToolSchemaMode {
  if (input.includeSchema === true) return 'full'
  if (typeof input.schemaMode === 'string') {
    const normalized = input.schemaMode.trim().toLowerCase()
    if (normalized === 'full' || normalized === 'compact' || normalized === 'none') {
      return normalized
    }
  }
  return 'compact'
}

function resolveBatshitToolSearchFamilies(input: {
  family?: unknown
  families?: unknown
  allowedFamilies: BatshitToolFamily[]
}): {
  families: BatshitToolFamily[]
  unavailableFamilies: Array<{ family: BatshitToolFamily; reason: string }>
} {
  const requested = new Set<BatshitToolFamily>()
  const addRequested = (value: unknown) => {
    const family = normalizeBatshitToolFamily(value)
    if (!family) throw new Error('Invalid Batshit tool family. Use mcp, cli, artifact, fabric, batshit, or agent_browser; batshit_tool(s) aliases are retired.')
    requested.add(family)
  }
  if (input.family !== undefined) addRequested(input.family)
  if (input.families !== undefined && !Array.isArray(input.families)) {
    throw new Error('Invalid Batshit tool families: expected an array.')
  }
  if (Array.isArray(input.families)) {
    for (const entry of input.families) {
      addRequested(entry)
    }
  }

  const allowed = new Set(input.allowedFamilies)
  const sourceFamilies = input.family !== undefined || input.families !== undefined
    ? Array.from(requested) : input.allowedFamilies
  const unavailableFamilies: Array<{ family: BatshitToolFamily; reason: string }> = []
  const families = sourceFamilies.filter((family) => {
    if (allowed.has(family)) return true
    unavailableFamilies.push({
      family,
      reason: `${BATSHIT_TOOL_FAMILY_LABELS[family]} tools are not enabled for this actor/runtime.`
    })
    return false
  })

  return { families, unavailableFamilies }
}

export function parseBatshitToolRef(ref: string): { family: BatshitToolFamily; target: string } {
  const trimmed = typeof ref === 'string' ? ref.trim() : ''
  const separatorIndex = trimmed.indexOf(':')
  if (separatorIndex <= 0 || separatorIndex === trimmed.length - 1) {
    throw new Error(
      'Invalid Batshit tool ref. Expected an exact typed ref such as mcp:tool_name, cli:tool_id, artifact:use.artifact.slug, fabric:sys.artifact.apply_patch, batshit:sys.judge.ask, or agent_browser:open.'
    )
  }
  const family = normalizeBatshitToolFamily(trimmed.slice(0, separatorIndex))
  const target = trimmed.slice(separatorIndex + 1).trim()
  if (!family || !target) {
    throw new Error(
      'Invalid Batshit tool ref. The ref must start with mcp:, cli:, artifact:, fabric:, batshit:, or agent_browser: and include a non-empty target; batshit_tool(s): aliases are retired.'
    )
  }
  if (family === 'fabric' && isBatshitUtilityControlId(target)) {
    throw new Error(`This utility requires the canonical ref batshit:${target}; fabric: and control(s): do not target utilities.`)
  }
  if (family === 'batshit' && !isBatshitUtilityControlId(target)) {
    throw new Error('Invalid batshit: ref. Utilities are exactly sys.judge.ask, sys.mcp.dynamic.find, and sys.mcp.dynamic.use; use fabric: for Batshit controls.')
  }
  return { family, target }
}

function buildBatshitToolRef(family: BatshitToolFamily, target: string): string {
  return `${family}:${target}`
}

function buildCompactJsonSchemaHint(inputSchema: unknown): string | undefined {
  if (!inputSchema || typeof inputSchema !== 'object' || Array.isArray(inputSchema)) return undefined
  return getSchemaHintText(buildSchemaSummary(inputSchema, getDefaultSchemaHintCaps())) ?? 'full schema required'
}

/**
 * The Batshit Tool broker's plumbing: every key the SERVER sets on a broker call. None of it is
 * ever part of a tool's payload, and none of it is ever the model's (bug sweep, 2026-09-18).
 *
 * The model's input is spread into the broker call, and `BATSHIT_TOOL_USE_INPUT_SCHEMA` passes
 * unknown keys through on purpose (a model may put a tool's fields at the top level), so a key a
 * lane did not set after the spread was the model's: the API lane never set `agentMetadata`, and
 * `resolveDynamicMcpGatewayScope` prefers `agentMetadata.defaultMCPGateways` over the agent's own
 * record when the send selected no gateways, so a model chose its own MCP gateway scope.
 * `withoutBrokerPlumbing` drops every key here from the model's input on every lane, before the
 * server adds its own. A new server-set key goes here, or the model can set it.
 */
const BATSHIT_BROKER_PLUMBING_KEYS = [
  'p5ApiRun',
  'selectedGateways',
  'mcpGatewayScope',
  'mcp_gateway_scope',
  'selected_gateways',
  'selectedToolIds',
  'selected_tool_ids',
  'selectedCliToolIds',
  'selected_cli_tool_ids',
  'userId',
  'agentId',
  'agentMetadata',
  'sessionId',
  'dcmDisplaySettings',
  'projectPath',
  'allowedFamilies',
  'allowArtifactRuntimeTools',
  'runtimeMode',
  'fabricAllowedControlIds',
  'executionBackend',
  'execution_backend',
  'agentBrowserSettings',
  'gatewayToolsCache',
  'executeControlUse',
  'abortSignal',
  // SA-117 / PR #106 review F-1: the lane and the delegated flag are server-set plumbing
  // too — leaving them out of this list shipped `actorType` into every MCP tool's input.
  'actorType',
  'apiUtilityScope',
  'apiUtilityInvocation',
  'controlActorType',
  'ownedPrimaryPreview',
  'primarySettingsActor',
  'portableSettingsActor',
  'settingsNativeGate',
  'settingsAuthorityFence',
  'settingsAuthorityCheck',
  'settingsPolicyConsent',
  'settingsPreview',
  'originatingReply',
  'whiteboardControlsEnabled',
  'whiteboardSettingsSnapshot',
  'liveFileReadsEnabled',
  'refreshedFileReadsTurn',
  'delegatedRun',
  'processOwner',
  // BL-186: a delegated run's scope id is server-set plumbing too, never a control's payload.
  'scopeAgentId',
  'controlScopeAgentId',
  // SA-116 P2: server-set plumbing, never part of a control's payload. Missing this
  // shipped `approvalGrant: null` into every artifact control's input.
  'approvalGrant',
  // BL-1290: the reply's message id is server-set on the API lane (the zip checkpoint reads it
  // from the broker input, never the payload). Missing this put it into every broker payload, so
  // strict controls (Settings, App Actions) refused every API call. A model's top-level
  // `messageId` drops with the rest of the plumbing; a field nested under `input` is the model's.
  'messageId'
] as const

const BATSHIT_BROKER_PLUMBING_KEY_SET = new Set<string>(BATSHIT_BROKER_PLUMBING_KEYS)

/** The model's broker input without the server's plumbing (`BATSHIT_BROKER_PLUMBING_KEYS`). */
function withoutBrokerPlumbing<T extends object>(input: T): T {
  const kept: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input ?? {})) {
    if (!BATSHIT_BROKER_PLUMBING_KEY_SET.has(key)) kept[key] = value
  }
  return kept as T
}

function normalizeBatshitToolUsePayload(input: BatshitToolUseInput): Record<string, any> {
  const knownKeys = new Set([
    'ref',
    'input',
    'params',
    'allowRisky',
    'allow_risky',
    'dryRun',
    'dry_run',
    ...BATSHIT_BROKER_PLUMBING_KEYS
  ])
  const topLevel = Object.fromEntries(
    Object.entries(input).filter(([key, value]) => !knownKeys.has(key) && value !== undefined)
  )
  const params =
    input.params && typeof input.params === 'object' && !Array.isArray(input.params)
      ? input.params
      : {}
  const nested =
    input.input && typeof input.input === 'object' && !Array.isArray(input.input)
      ? input.input
      : {}
  return {
    ...topLevel,
    ...params,
    ...nested
  }
}

function buildSkillPathListForModelOutput(paths: string[]): string {
  if (paths.length === 0) return '- none'
  const visible = paths.slice(0, MAX_SKILL_PREVIEW_ITEMS)
  const lines = visible.map((entry) => `- ${entry}`)
  if (paths.length > visible.length) {
    lines.push(`- ... +${paths.length - visible.length} more`)
  }
  return lines.join('\n')
}

const NATIVE_SKILL_TOOL_ACTIONS = [
  'invoke',
  'list',
  'read',
  'script_list',
  'script_read',
  'script_run'
] as const
type NativeSkillToolAction = (typeof NATIVE_SKILL_TOOL_ACTIONS)[number]

function normalizeNativeSkillToolAction(value: unknown): NativeSkillToolAction {
  if (typeof value !== 'string') return 'invoke'
  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, '_')
  switch (normalized) {
    case 'invoke':
    case 'list':
    case 'read':
    case 'script_list':
    case 'script_read':
    case 'script_run':
      return normalized
    case 'scripts':
    case 'list_scripts':
      return 'script_list'
    case 'read_script':
      return 'script_read'
    case 'run':
    case 'run_script':
      return 'script_run'
    default:
      return 'invoke'
  }
}

function normalizeCommandPatternList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return normalizeStringArray(value)
  if (typeof value === 'string') {
    const lines = value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    return lines.length > 0 ? Array.from(new Set(lines)) : []
  }
  return undefined
}

function mergeCommandPatternLists(
  ...lists: Array<readonly string[] | undefined | null>
): string[] | undefined {
  const merged = lists
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)

  return merged.length > 0 ? Array.from(new Set(merged)) : undefined
}

function firstNonEmptyLine(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return (
    value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? null
  )
}

function summarizeNativeBashExecutionFailure(result: Record<string, any>): string {
  // A stopped command's words are the Stop, whatever it printed first (2026-09-18).
  if (result.stopped === true) return STOPPED_COMMAND_REASON
  const stderrLine = firstNonEmptyLine(result.stderr)
  if (stderrLine) return `Bash command failed: ${stderrLine}`

  const stdoutLine = firstNonEmptyLine(result.stdout)
  if (stdoutLine) return `Bash command failed: ${stdoutLine}`

  if (result.timedOut === true) return 'Bash command timed out.'
  if (typeof result.exitCode === 'number') {
    return `Bash command failed with exit code ${result.exitCode}.`
  }
  return 'Bash command failed.'
}

function isNativeBashCommandRunFailure(result: Record<string, any>): boolean {
  return (
    result.blocked !== true &&
    typeof result.errorCode !== 'string' &&
    ('exitCode' in result || result.timedOut === true || 'stdout' in result || 'stderr' in result)
  )
}

function isShellIdentifierStart(char: string): boolean {
  return (
    (char >= 'A' && char <= 'Z') ||
    (char >= 'a' && char <= 'z') ||
    char === '_'
  )
}

function isShellIdentifierChar(char: string): boolean {
  return isShellIdentifierStart(char) || (char >= '0' && char <= '9')
}

function skipShellWhitespace(value: string, start: number): number {
  let index = start
  while (index < value.length && /\s/.test(value[index] ?? '')) index += 1
  return index
}

function readShellTokenSpan(
  value: string,
  start: number
): { token: string; start: number; end: number } | null {
  const tokenStart = skipShellWhitespace(value, start)
  if (tokenStart >= value.length) return null

  let index = tokenStart
  let quote: string | null = null
  while (index < value.length) {
    const char = value[index] ?? ''
    if (quote) {
      if (char === quote) quote = null
      index += 1
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      index += 1
      continue
    }
    if (/\s/.test(char)) break
    index += 1
  }

  return {
    token: unquoteShellToken(value.slice(tokenStart, index)),
    start: tokenStart,
    end: index
  }
}

function isEnvironmentAssignmentToken(token: string): boolean {
  const equalsIndex = token.indexOf('=')
  if (equalsIndex <= 0) return false
  const name = token.slice(0, equalsIndex)
  if (!isShellIdentifierStart(name[0] ?? '')) return false
  for (const char of name.slice(1)) {
    if (!isShellIdentifierChar(char)) return false
  }
  return true
}

function parseAgentBrowserBashCommand(command: string): AgentBrowserBashCommandParts | null {
  let index = 0
  let assignmentEnd = 0

  while (index < command.length) {
    const token = readShellTokenSpan(command, index)
    if (!token) return null
    if (!isEnvironmentAssignmentToken(token.token)) break
    assignmentEnd = token.end
    index = token.end
  }

  const launcherStartToken = readShellTokenSpan(command, index)
  if (!launcherStartToken) return null

  let launcherEnd = launcherStartToken.end
  if (launcherStartToken.token.toLowerCase() === 'npx') {
    let nextToken = readShellTokenSpan(command, launcherEnd)
    if (nextToken?.token === '-y') {
      launcherEnd = nextToken.end
      nextToken = readShellTokenSpan(command, launcherEnd)
    }
    if (nextToken?.token.toLowerCase() !== 'agent-browser') return null
    launcherEnd = nextToken.end
  } else if (launcherStartToken.token.toLowerCase() !== 'agent-browser') {
    return null
  }

  return {
    assignmentPrefix: command.slice(0, assignmentEnd).trim(),
    launcher: command.slice(launcherStartToken.start, launcherEnd).trim(),
    rest: command.slice(launcherEnd).trim()
  }
}

function isLikelyAgentBrowserBashCommand(command: string): boolean {
  return parseAgentBrowserBashCommand(command) !== null
}

function hasAgentBrowserFlag(command: string, flagPattern: RegExp): boolean {
  return flagPattern.test(command)
}

function unquoteShellToken(value: string): string {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function splitShellWords(value: string): string[] {
  const tokens = value.match(/'[^']*'|"[^"]*"|\S+/g) ?? []
  return tokens.map((token) => unquoteShellToken(token)).filter((token) => token.length > 0)
}

function splitAgentBrowserExtraFlags(values: string[] | undefined): string[] {
  if (!Array.isArray(values)) return []
  return values.flatMap((entry) => splitShellWords(entry))
}

function shellEscape(value: string): string {
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) return value
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function splitAgentBrowserCommandAtChain(commandSegment: string): {
  primary: string
  suffix: string
} {
  const trimmed = commandSegment.trim()
  if (!trimmed) {
    return { primary: '', suffix: '' }
  }

  const match = AGENT_BROWSER_BASH_CHAIN_OPERATOR_REGEX.exec(trimmed)
  if (!match || typeof match.index !== 'number' || match.index <= 0) {
    return { primary: trimmed, suffix: '' }
  }

  return {
    primary: trimmed.slice(0, match.index).trim(),
    suffix: trimmed.slice(match.index).trim()
  }
}

function findAgentBrowserSubcommandIndex(tokens: string[]): number {
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]
    if (!token) return -1

    if (token === '--') {
      return index + 1 < tokens.length ? index + 1 : -1
    }

    if (token.startsWith('--')) {
      const [flag] = token.split('=', 1)
      if (AGENT_BROWSER_BASH_FLAGS_WITH_VALUE.has(flag) && !token.includes('=')) {
        index += 2
      } else {
        index += 1
      }
      continue
    }

    if (token.startsWith('-') && token.length > 1) {
      if (token === '-p') {
        index += 2
      } else {
        index += 1
      }
      continue
    }

    return index
  }

  return -1
}

function parseAgentBrowserBashScreenshotCommand(command: string): {
  isScreenshot: boolean
  hasExplicitPath: boolean
  screenshotPathToken: string | null
  tokens: string[]
} {
  const parsedCommand = parseAgentBrowserBashCommand(command)
  if (!parsedCommand) {
    return {
      isScreenshot: false,
      hasExplicitPath: false,
      screenshotPathToken: null,
      tokens: []
    }
  }

  const rest = parsedCommand.rest
  if (!rest) {
    return {
      isScreenshot: false,
      hasExplicitPath: false,
      screenshotPathToken: null,
      tokens: []
    }
  }

  const { primary } = splitAgentBrowserCommandAtChain(rest)
  const tokens = splitShellWords(primary)
  if (tokens.length === 0) {
    return {
      isScreenshot: false,
      hasExplicitPath: false,
      screenshotPathToken: null,
      tokens
    }
  }

  const subcommandIndex = findAgentBrowserSubcommandIndex(tokens)
  if (subcommandIndex < 0) {
    return {
      isScreenshot: false,
      hasExplicitPath: false,
      screenshotPathToken: null,
      tokens
    }
  }

  const subcommand = tokens[subcommandIndex]?.toLowerCase()
  if (subcommand !== 'screenshot') {
    return {
      isScreenshot: false,
      hasExplicitPath: false,
      screenshotPathToken: null,
      tokens
    }
  }

  let screenshotPathToken: string | null = null
  for (let i = subcommandIndex + 1; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (!token) continue
    if (token === '--') {
      screenshotPathToken = i + 1 < tokens.length ? tokens[i + 1] : null
      break
    }
    if (token.startsWith('-')) continue
    screenshotPathToken = token
    break
  }

  return {
    isScreenshot: true,
    hasExplicitPath: Boolean(screenshotPathToken),
    screenshotPathToken,
    tokens
  }
}

function resolveAgentBrowserBashScreenshotPath(command: string, cwd: string): string | null {
  const parsed = parseAgentBrowserBashScreenshotCommand(command)
  if (!parsed.isScreenshot || !parsed.screenshotPathToken) return null

  const rawPath = parsed.screenshotPathToken.trim()
  if (!rawPath) return null
  if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) return null

  return path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(cwd, rawPath)
}

async function injectAgentBrowserBashScreenshotPath(command: string): Promise<{
  command: string
  injectedPath: string | null
}> {
  const parsedCommand = parseAgentBrowserBashCommand(command)
  if (!parsedCommand) {
    return {
      command,
      injectedPath: null
    }
  }

  const { assignmentPrefix, launcher, rest } = parsedCommand
  if (!rest) {
    return {
      command,
      injectedPath: null
    }
  }

  const { primary, suffix } = splitAgentBrowserCommandAtChain(rest)
  const parsed = parseAgentBrowserBashScreenshotCommand(`${launcher} ${primary}`.trim())
  if (!parsed.isScreenshot || parsed.hasExplicitPath) {
    return {
      command,
      injectedPath: null
    }
  }

  const generatedPath = await buildDefaultAgentBrowserScreenshotPath()
  const rebuiltPrimary = [...parsed.tokens, generatedPath].map((token) => shellEscape(token)).join(' ')
  const rebuiltRest = suffix ? `${rebuiltPrimary} ${suffix}` : rebuiltPrimary
  const rebuiltParts: string[] = []
  if (assignmentPrefix.length > 0) rebuiltParts.push(assignmentPrefix)
  rebuiltParts.push(launcher, rebuiltRest)

  return {
    command: rebuiltParts.join(' ').trim(),
    injectedPath: generatedPath
  }
}

function resolveAgentBrowserBashScreenshotModelPayload(output: any): {
  modelImageUrl: string | null
  screenshotPath: string | null
  mediaType: string
} | null {
  if (!output || typeof output !== 'object') return null
  const agentBrowser = normalizeRecord((output as any).agentBrowser)
  const screenshot = normalizeRecord(agentBrowser.screenshot)
  const command = normalizeAgentBrowserToolName(
    typeof screenshot.command === 'string'
      ? screenshot.command
      : typeof agentBrowser.command === 'string'
        ? agentBrowser.command
        : ''
  )
  if (command !== 'screenshot') return null

  const modelImageUrl =
    typeof screenshot.modelImageUrl === 'string' && screenshot.modelImageUrl.trim().length > 0
      ? screenshot.modelImageUrl.trim()
      : typeof (output as any).modelImageUrl === 'string' && (output as any).modelImageUrl.trim().length > 0
        ? (output as any).modelImageUrl.trim()
        : null

  const screenshotPath =
    typeof screenshot.path === 'string' && screenshot.path.trim().length > 0
      ? path.resolve(screenshot.path.trim())
      : null

  const mediaType =
    (typeof screenshot.mediaType === 'string' && screenshot.mediaType.trim().length > 0
      ? screenshot.mediaType.trim()
      : inferImageMediaTypeFromPath(screenshotPath || '') || 'image/png')

  return {
    modelImageUrl,
    screenshotPath,
    mediaType
  }
}

/**
 * SA-105 P1 (DL-105-11): Agent Browser screenshots now go out through the shared
 * `toolResultImageDelivery` helper.
 *
 * Two things changed. The shape is current (`file` parts, not the deprecated
 * `image-data` / `image-url` shims that logged a warning on every call), and the
 * path is lane-aware — which is the actual defect fix. On a provider that
 * serializes tool results as text this used to hand the model a JSON-stringified
 * base64 blob: one 423 KB screenshot measured at roughly 141,125 tokens of text,
 * with the model itself answering "RECEIVED TEXT NOT IMAGE".
 *
 * Note the direction of dependency: this function adapts to the helper's neutral
 * vocabulary, never the reverse, so deleting Agent Browser cannot take the
 * shared delivery path with it (AMD-105-14).
 */
async function buildAgentBrowserBashScreenshotModelOutput(
  output: any,
  delivery?: ToolResultImageDeliveryDecision | null,
  options?: {
    toolCallId?: string | null
    ephemeralImages?: EphemeralImageRegistry | null
  }
): Promise<ToolResultImageContentOutput | { type: 'text'; value: string } | null> {
  const payload = resolveAgentBrowserBashScreenshotModelPayload(output)
  if (!payload) return null

  const decision: ToolResultImageDeliveryDecision =
    delivery ?? { lane: 'synthetic_user', reason: 'image_delivery_context_missing' }

  // Agent Browser keeps its own 15 MiB read cap (a screenshot is legitimately
  // larger than a recalled memory photo) but shares the helper's MIME gate.
  if (!isSupportedToolResultImageMimeType(payload.mediaType)) {
    await cleanupAgentBrowserScreenshotFile(payload.screenshotPath)
    return {
      type: 'text',
      value: `[Screenshot not shown to you: ${payload.mediaType} is not an image type this model accepts. Take the screenshot as PNG or JPEG.]`
    }
  }

  if (decision.lane === 'none') {
    // The one honest withhold: the model cannot take images on any channel.
    await cleanupAgentBrowserScreenshotFile(payload.screenshotPath)
    return {
      type: 'text',
      value:
        '[Screenshot captured but not shown to you: this model cannot accept image input. Describe what you need from the page and use another Agent Browser command to read it as text.]'
    }
  }

  if (decision.lane === 'synthetic_user') {
    // SA-105 P5 (DL-105-11): the same synthetic channel memory recall uses. This
    // provider serializes a tool result's `content` as text, so the screenshot
    // is handed to the per-run registry and `prepareStep` appends it as one
    // user image message before the next model call — inside this run only.
    const registry = options?.ephemeralImages ?? null
    const toolCallId = typeof options?.toolCallId === 'string' ? options.toolCallId : ''
    if (!registry || !toolCallId) {
      // No registry means the brain did not open the synthetic channel for this
      // run (only the brain creates one, and only on text lanes). Say so rather
      // than sending bytes that would arrive as base64 text.
      await cleanupAgentBrowserScreenshotFile(payload.screenshotPath)
      return {
        type: 'text',
        value:
          '[Screenshot captured but not shown to you: this run has no in-turn image channel for a provider that serializes tool results as text. Describe what you need from the page and use another Agent Browser command to read it as text.]'
      }
    }

    const image = await loadAgentBrowserScreenshotForSyntheticDelivery(payload)
    if (!image) {
      return {
        type: 'text',
        value:
          '[Screenshot captured but not shown to you: the screenshot file could not be read (missing, empty, or over the 15 MiB cap). Take it again, or use another Agent Browser command to read the page as text.]'
      }
    }

    registry.register(toolCallId, 'native_bash_execute', [image], 'Agent Browser screenshot')
    return {
      type: 'text',
      value:
        'Agent Browser screenshot captured. The image arrives as a separate image input within this same reply — look at it now.'
    }
  }

  if (payload.modelImageUrl) {
    return buildToolResultImageContentOutput({
      text: 'Agent Browser screenshot:',
      images: [{ mediaType: payload.mediaType, url: payload.modelImageUrl }]
    })
  }

  if (!payload.screenshotPath) return null

  try {
    const bytes = await readFileWithinLimit(
      payload.screenshotPath,
      MAX_AGENT_BROWSER_SCREENSHOT_BYTES
    )
    if (!bytes) return null
    return buildToolResultImageContentOutput({
      text: 'Agent Browser screenshot:',
      images: [{ mediaType: payload.mediaType, data: bytes.toString('base64') }]
    })
  } catch {
    return null
  } finally {
    await cleanupAgentBrowserScreenshotFile(payload.screenshotPath)
  }
}

/**
 * SA-105 P5: resolve what the synthetic user message carries for one screenshot.
 *
 * When the screenshot was already uploaded for the model through the user's
 * configured upload strategy, the local file is gone and the message carries
 * the model-visible URL — the same source the `tool_result` lane uses. Otherwise
 * the bytes are read under Agent Browser's own 15 MiB cap and the temp file is
 * removed, exactly like the `tool_result` path.
 */
async function loadAgentBrowserScreenshotForSyntheticDelivery(payload: {
  modelImageUrl: string | null
  screenshotPath: string | null
  mediaType: string
}): Promise<EphemeralImageDelivery | null> {
  if (payload.modelImageUrl) {
    return { mediaType: payload.mediaType, url: payload.modelImageUrl }
  }
  if (!payload.screenshotPath) return null

  try {
    const bytes = await readFileWithinLimit(
      payload.screenshotPath,
      MAX_AGENT_BROWSER_SCREENSHOT_BYTES
    )
    if (!bytes) return null
    return { mediaType: payload.mediaType, data: bytes.toString('base64') }
  } catch {
    return null
  } finally {
    await cleanupAgentBrowserScreenshotFile(payload.screenshotPath)
  }
}

function normalizeOptionalAgentBrowserExecutablePath(value: string | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function normalizeOptionalAgentBrowserSetting(value: string | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function applyAgentBrowserBashDefaults(
  command: string,
  settings: AgentBrowserBashSettings
): {
  command: string
  provider: AgentBrowserProvider
  runtimeMode: AgentBrowserRuntimeMode
  appliedDefaults: string[]
  matched: boolean
} {
  const parsedCommand = parseAgentBrowserBashCommand(command)
  if (!parsedCommand) {
    return {
      command,
      provider: settings.provider,
      runtimeMode: settings.runtimeMode,
      appliedDefaults: [],
      matched: false
    }
  }

  const { assignmentPrefix, launcher, rest } = parsedCommand
  const restLower = rest.toLowerCase()
  const appliedDefaults: string[] = []
  const injectedTokens: string[] = []

  const hasProviderFlag =
    hasAgentBrowserFlag(rest, /(?:^|\s)--provider(?:\s+|=)/i) ||
    hasAgentBrowserFlag(rest, /(?:^|\s)-p(?:\s+|=)/i)
  const hasCdpFlag = hasAgentBrowserFlag(rest, /(?:^|\s)--cdp(?:\s+|=)/i)
  const hasHeadedFlag = hasAgentBrowserFlag(rest, /(?:^|\s)--headed(?:\s|$)/i)
  const hasExecutableFlag = hasAgentBrowserFlag(rest, /(?:^|\s)--executable-path(?:\s+|=)/i)
  const hasSessionFlag = hasAgentBrowserFlag(rest, /(?:^|\s)--session(?:\s+|=)/i)
  const hasProfileFlag = hasAgentBrowserFlag(rest, /(?:^|\s)--profile(?:\s+|=)/i)
  const isConnectCommand = /^(connect)(\s|$)/i.test(restLower)

  if (settings.runtimeMode === 'chrome-cdp' && !hasCdpFlag && !isConnectCommand) {
    injectedTokens.push('--cdp', `http://127.0.0.1:${settings.cdpPort}`)
    appliedDefaults.push('runtime')
  }

  if (!hasProviderFlag && settings.provider !== 'local') {
    injectedTokens.push('-p', settings.provider)
    appliedDefaults.push('provider')
  }

  if (settings.liveViewEnabled && !hasHeadedFlag) {
    injectedTokens.push('--headed')
    appliedDefaults.push('liveView')
  }

  const session = normalizeOptionalAgentBrowserSetting(settings.session)
  if (session && !hasSessionFlag) {
    injectedTokens.push('--session', session)
    appliedDefaults.push('session')
  }

  const profilePath = normalizeOptionalAgentBrowserSetting(settings.profilePath)
  if (profilePath && !hasProfileFlag) {
    injectedTokens.push('--profile', profilePath)
    appliedDefaults.push('profile')
  }

  const executablePath = normalizeOptionalAgentBrowserExecutablePath(settings.executablePath)
  if (executablePath && !hasExecutableFlag) {
    injectedTokens.push('--executable-path', executablePath)
    appliedDefaults.push('executablePath')
  }

  const extraFlagTokens = splitAgentBrowserExtraFlags(settings.extraFlags)
  if (extraFlagTokens.length > 0) {
    injectedTokens.push(...extraFlagTokens)
    appliedDefaults.push('extraFlags')
  }

  const commandParts: string[] = []
  if (assignmentPrefix.length > 0) commandParts.push(assignmentPrefix)
  commandParts.push(launcher)

  if (injectedTokens.length > 0) {
    commandParts.push(...injectedTokens.map((token) => shellEscape(token)))
  }

  if (rest.length > 0) commandParts.push(rest)

  const providerFromCommand = resolveAgentBrowserProviderFromCommand(commandParts.join(' '), settings.provider)

  return {
    command: commandParts.join(' ').trim(),
    provider: providerFromCommand,
    runtimeMode: settings.runtimeMode,
    appliedDefaults,
    matched: true
  }
}

function resolveAgentBrowserProviderFromCommand(
  command: string,
  fallback: AgentBrowserProvider
): AgentBrowserProvider {
  const providerMatch =
    command.match(/(?:^|\s)--provider(?:\s+|=)("[^"]+"|'[^']+'|[^\s]+)/i) ??
    command.match(/(?:^|\s)-p(?:\s+|=)("[^"]+"|'[^']+'|[^\s]+)/i)

  if (!providerMatch?.[1]) return fallback
  const normalized = normalizeAgentBrowserProvider(unquoteShellToken(providerMatch[1]))
  return normalized ?? fallback
}

function normalizeStringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return normalizeStringArray(value)
  if (typeof value === 'string') {
    const lines = value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    return lines.length > 0 ? Array.from(new Set(lines)) : []
  }
  return undefined
}

function normalizeRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, any>) }
    : {}
}

function normalizeAgentBrowserRuntimeMode(value: unknown): AgentBrowserRuntimeMode | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  if (!normalized) return null
  return AGENT_BROWSER_RUNTIME_MODE_ALIASES[normalized] ?? null
}

function normalizeAgentBrowserProvider(value: unknown): AgentBrowserProvider | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  if (!normalized) return null
  return AGENT_BROWSER_PROVIDER_ALIASES[normalized] ?? null
}

function normalizeAgentBrowserToolName(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^\w]/g, '')
  return AGENT_BROWSER_TOOL_NAME_ALIASES[normalized] ?? normalized
}

function inferImageMediaTypeFromPath(filePath: string): string | null {
  const ext = path.extname(filePath).toLowerCase()
  return AGENT_BROWSER_IMAGE_EXT_TO_MEDIA[ext] ?? null
}

function tokenizeSearchTerms(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/[^\w\s]+/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean)
}

function scoreAgentBrowserMatch(query: string, command: AgentBrowserCommandSpec): number {
  if (!query) return 1
  const q = query.toLowerCase().trim()
  const haystack = [
    command.id,
    command.id.replace(/_/g, ' '),
    command.summary,
    command.argsHint,
    command.paramsHint,
    ...command.examples
  ]
    .join(' ')
    .toLowerCase()

  if (command.id === q) return 300
  if (command.id.startsWith(q)) return 220
  if (command.id.includes(q)) return 160
  if (haystack.includes(q)) return 80

  // Natural-language query support: score partial token overlap when exact substrings
  // do not match (e.g. "screenshot command", "click button", "page title").
  const queryTokens = tokenizeSearchTerms(q)
  if (queryTokens.length === 0) return 0

  const haystackTokens = new Set(tokenizeSearchTerms(haystack))
  const idTokens = new Set(tokenizeSearchTerms(command.id))
  let matched = 0
  for (const token of queryTokens) {
    if (haystackTokens.has(token) || idTokens.has(token)) {
      matched += 1
    }
  }

  if (matched === queryTokens.length) return 60 + matched
  if (matched > 0) return 25 + matched
  return 0
}

function toAgentBrowserArgArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      if (typeof entry === 'string') return entry.trim()
      if (typeof entry === 'number' || typeof entry === 'boolean') return String(entry)
      return ''
    })
    .filter((entry) => entry.length > 0)
}

function buildAgentBrowserFlagArgs(flags: Record<string, AgentBrowserFlagValue> | undefined): string[] {
  if (!flags || typeof flags !== 'object') return []
  const args: string[] = []
  for (const [rawKey, rawValue] of Object.entries(flags)) {
    const key = rawKey.trim()
    if (!key) continue
    const flag = key.startsWith('--') ? key : `--${key}`

    if (typeof rawValue === 'boolean') {
      if (rawValue) args.push(flag)
      continue
    }

    if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
      args.push(flag, String(rawValue))
      continue
    }

    if (typeof rawValue === 'string' && rawValue.trim().length > 0) {
      args.push(flag, rawValue)
    }
  }
  return args
}

function normalizeWebSearchProvider(value: unknown): NativeWebSearchProvider | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  if (!normalized) return null
  return WEB_SEARCH_PROVIDER_ALIASES[normalized] ?? null
}

function normalizeExaSearchType(value: unknown): ExaSearchType | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  if (!normalized) return null
  return EXA_SEARCH_TYPE_ALIASES[normalized] ?? null
}

function normalizeBashAccessMode(value: unknown): NativeBashAccessMode | null {
  return normalizeNativeBashAccessMode(value)
}

function toLegacyBashPolicyMode(mode: NativeBashAccessMode): LegacyNativeToolPolicyMode {
  return mode === 'plan' ? 'read_only' : 'workspace'
}

function commandMatchesPattern(command: string, pattern: string): boolean {
  const regex = parseCommandPattern(pattern)
  if (!regex) return false
  return regex.test(command)
}

function commandMatchesAnyPattern(command: string, patterns?: string[] | null): boolean {
  if (!patterns || patterns.length === 0) return false
  return patterns.some((pattern) => commandMatchesPattern(command, pattern))
}

function commandMatchesAnyDenyPattern(command: string, patterns?: string[] | null): boolean {
  if (commandMatchesAnyPattern(command, patterns)) return true
  const componentPatterns = patterns?.filter((pattern) => {
    const trimmed = pattern.trim()
    return trimmed.length > 0 && !trimmed.startsWith('re:') &&
      !(trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0)
  })
  if (!componentPatterns?.length) return false

  // Deny simple patterns at real command boundaries without widening Auto Allow
  // or changing explicit regex semantics. Shell data is never split into lines.
  const source = isManagedApplyPatchCommand(command)
    ? buildManagedApplyPatchPolicyScanText(command, '')
    : command
  return componentsMatchDenyPattern(source, componentPatterns, 0)
}

/** Nesting deeper than any real command uses is refused rather than left unread (BL-1981). */
const DENY_SCAN_MAX_DEPTH = 16

/**
 * BL-1981 (2026-10-21): a deny pattern is checked on every command the shell runs, not only the
 * top-level ones: each component as written and as the shell reads it, and, recursively, the
 * commands inside its command substitutions. Before, `echo $(touch ran.txt)` ran past a plain
 * Never Allow entry `touch ran.txt` (as did backticks, and `'touch' ran.txt`, `\touch ran.txt` or
 * `X=1 touch ran.txt`, whose text does not start with the program the shell runs). Deny only:
 * Auto Allow keeps its whole-input matching (`isAgentModeAutoAllowedCommand`).
 */
function componentsMatchDenyPattern(source: string, patterns: string[], depth: number): boolean {
  if (depth > DENY_SCAN_MAX_DEPTH) return true
  // BL-1992: bash and zsh quote two forms differently (`ShellLexDialect`), and each reading can hide
  // a command the other runs, so a command either shell would run counts. A substitution both
  // readings find is read once, so the two readings never double the work at each level.
  const inner = new Set<string>()
  for (const dialect of shellDialectsFor(source)) {
    for (const component of lexShellCommands(source, { dialect })) {
      if (denyComponentTexts(source, component).some((text) => commandMatchesAnyPattern(text, patterns))) return true
      for (const text of commandsInsideSubstitutions(component, dialect)) inner.add(text)
    }
  }
  return [...inner].some((text) => componentsMatchDenyPattern(text, patterns, depth + 1))
}

/**
 * The shell's own words that can stand before the program a component runs (BL-1981 review):
 * `! touch x`, `time touch x`, `{ touch x; }`, `if touch x; then`, `do touch x`. Quoted ones are
 * skipped too: a quoted `'time'` runs `/usr/bin/time`, which runs the program after it, and the
 * others are no program at all.
 */
const DENY_LEADING_RESERVED_WORDS = new Set(['!', 'time', 'coproc', '{', 'if', 'then', 'else', 'elif', 'while', 'until', 'do'])
/** Reserved words that take one more word before the program: `function NAME {`, zsh `repeat N`. */
const DENY_LEADING_RESERVED_WORDS_WITH_ARGUMENT = new Set(['function', 'repeat'])

/**
 * One component as written, and as the shell reads it: from the program it runs (after `NAME=value`
 * assignments and the reserved words before it), with quotes and backslashes removed, words joined
 * by one space; and, for a program given by a path (`/usr/bin/touch`, `./touch`, zsh `=touch`), the
 * same with the program's own name.
 */
function denyComponentTexts(source: string, component: ShellLexCommand): string[] {
  const written = source.slice(component.start, component.end)
  const words = component.words
  // BL-1992 review: zsh ends a command at a bare `}` anywhere and opens a group at a bare `{` after
  // a condition (`{ :; } always { touch x }`, `while [[ 1 ]] { touch x }`, `{ touch x }`), so the
  // words after each one are read as a command too. In bash they are arguments, read in excess.
  const starts = [0, ...words.flatMap((word, at) => (/^[{}]$/.test(source.slice(word.start, word.end)) ? [at + 1] : []))]
  const reads = new Set(starts.flatMap((start) => programReads(words, start)))
  return [written, ...[...reads].filter((text) => text !== written)]
}

/** The words from `start` as the shell reads them (`denyComponentTexts`); none when no program follows. */
function programReads(words: ShellLexCommand['words'], start: number): string[] {
  let index = start
  while (index < words.length) {
    const word = words[index].text
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) index += 1
    else if (word === 'time' && words[index + 1]?.text === '-p') index += 2
    // bash `coproc NAME { … }`: the name is not the program.
    else if (word === 'coproc' && words[index + 2]?.text === '{') index += 2
    else if (DENY_LEADING_RESERVED_WORDS.has(word)) index += 1
    else if (DENY_LEADING_RESERVED_WORDS_WITH_ARGUMENT.has(word) && index + 1 < words.length) index += 2
    else break
  }
  if (index >= words.length) return []
  const run = words.slice(index).map((word) => word.text)
  const program = run[0]
  const named = program.startsWith('=') ? program.slice(1) : program.includes('/') ? program.slice(program.lastIndexOf('/') + 1) : ''
  return [run.join(' '), ...(named ? [[named, ...run.slice(1)].join(' ')] : [])]
}

/**
 * The commands the shell runs inside a component's words: its `$(…)` and backtick substitutions
 * (in any word, an assignment, or a redirect target, double-quoted or not) and those in the body
 * of a heredoc whose delimiter is unquoted. A process substitution (`<(…)`) is a component of its
 * own already; single-quoted and quoted-heredoc text is data, never read.
 */
function commandsInsideSubstitutions(component: ShellLexCommand, dialect: ShellLexDialect): string[] {
  const words = [...component.words, ...component.redirects.flatMap((redirect) => (redirect.target ? [redirect.target] : []))]
  return [
    ...words.flatMap((word) => word.substitutions),
    ...component.heredocs.filter((heredoc) => !heredoc.quoted).flatMap((heredoc) => substitutionsInExpandedText(heredoc.body, { dialect }))
  ]
}

function getPythonSafetyViolationReason(command: string): string | null {
  const trimmed = command.trim()
  if (!trimmed) return null

  for (const pattern of PYTHON_VERSION_MUTATION_REGEXES) {
    if (pattern.test(trimmed)) {
      return 'Changing the machine Python installation is blocked. Use an engine-local runtime instead.'
    }
  }

  const mutatesPythonPackages = PYTHON_PACKAGE_MUTATION_REGEXES.some((pattern) =>
    pattern.test(trimmed)
  )
  if (!mutatesPythonPackages) return null
  if (/\s--dry-run(?:\s|$)/i.test(trimmed)) return null
  const usesIsolation = ISOLATED_PYTHON_PACKAGE_HINT_REGEXES.some((pattern) =>
    pattern.test(trimmed)
  )
  if (usesIsolation) return null

  return 'Global Python package mutation is blocked. Create or target an isolated environment first (for example `~/.batshit/installs/<engine-id>/.venv`).'
}

function isMarkdownPath(filePath: string | undefined | null): boolean {
  if (!filePath) return false
  return /\.md$/i.test(filePath.trim())
}

const PROTECTED_SYSTEM_SKILL_PATH_SEGMENTS = [
  '/batshit-app/src/lib/server/system-plugins/',
  '/src/lib/server/system-plugins/',
  '/batshit-app/src/lib/server/system-skills/',
  '/src/lib/server/system-skills/'
]

function getSystemSkillRuntimeRoot(): string {
  return path.join(getBatshitHomeDir(), 'skills')
}

function normalizeSystemSkillRuntimeId(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/[-_]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function isPathWithinResolvedRoot(targetPath: string, rootPath: string): boolean {
  const relative = path.relative(rootPath, targetPath)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

const protectedRepoRootWalkCache = new Map<string, string[]>()

function collectBatshitRepoRootsFrom(startPath: string): string[] {
  const start = path.resolve(startPath)
  const cached = protectedRepoRootWalkCache.get(start)
  if (cached) return cached

  const roots: string[] = []
  let current = start
  while (true) {
    if (
      existsSync(path.join(current, 'batshit-app')) &&
      existsSync(path.join(current, 'batshit-server'))
    ) {
      roots.push(current.replace(/\\/g, '/'))
    }
    const parent = path.dirname(current)
    if (parent === current) break
    current = parent
  }
  protectedRepoRootWalkCache.set(start, roots)
  return roots
}

function resolveProtectedBatshitRepoRoots(seedPaths: Array<string | null | undefined> = []): string[] {
  // Walk every start point all the way up: the packaged Mac app runs from deep
  // inside the .app bundle, so a fixed two-level walk missed the real source repo.
  const startPoints = [
    ...seedPaths.filter((value): value is string => typeof value === 'string' && value.trim().length > 0),
    process.cwd()
  ]

  const roots = new Set<string>()
  for (const startPoint of startPoints) {
    for (const rootPath of collectBatshitRepoRootsFrom(startPoint)) {
      roots.add(rootPath)
    }
  }

  const extraRoots = (process.env.BATSHIT_PROTECTED_WRITE_PATHS || '')
    .split(':')
    .map((value) => value.trim())
    .filter(Boolean)
  for (const extraRoot of extraRoots) {
    roots.add(path.resolve(extraRoot).replace(/\\/g, '/'))
  }

  return Array.from(roots)
}

// Repo areas that hold runtime/dev-only data (gitignored), not product source.
const PROTECTED_REPO_WRITABLE_SUBPATHS = ['_local', 'logs']

function isWithinWritableRepoSubpath(targetPath: string, rootPath: string): boolean {
  return PROTECTED_REPO_WRITABLE_SUBPATHS.some((subpath) =>
    isPathWithinResolvedRoot(targetPath, path.join(rootPath, subpath).replace(/\\/g, '/'))
  )
}

function stripFdRedirections(command: string): string {
  return command.replace(/\d*>&\d*/g, ' ')
}

const PROTECTED_WRITE_SHAPED_REGEXES: RegExp[] = [
  /(?:^|[^<>])>{1,2}/,
  /\b(?:rm|mv|cp|tee|touch|truncate|unlink|ln|rsync|dd|install)\b/i,
  /\b(?:chmod|chown|chgrp|mkdir|rmdir)\b/i,
  /\bgit\s+(?:apply|checkout|restore|clean|reset|stash|am|cherry-pick|merge|rebase|pull|mv|rm|commit)\b/i,
  /\b(?:npm|pnpm|yarn|bun)\s+(?:install|ci|add|remove|rm|update|upgrade|link)\b/i
]

function commandLooksWriteShaped(command: string): boolean {
  const sanitized = stripFdRedirections(command)
  return (
    commandEditsInPlace(sanitized) ||
    PROTECTED_WRITE_SHAPED_REGEXES.some((pattern) => pattern.test(sanitized))
  )
}

const SHELL_WRITE_COMMANDS = new Set([
  'rm', 'mv', 'cp', 'tee', 'touch', 'truncate', 'unlink', 'ln', 'rsync', 'install',
  'mkdir', 'rmdir', 'chmod', 'chown', 'chgrp'
])
const PACKAGE_MANAGER_COMMANDS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const PACKAGE_MANAGER_WRITE_SUBCOMMANDS = new Set(['install', 'ci', 'add', 'remove', 'rm', 'update', 'upgrade', 'link'])
const GIT_WRITE_SUBCOMMANDS = new Set([
  'apply', 'checkout', 'restore', 'clean', 'reset', 'stash', 'am', 'cherry-pick',
  'merge', 'rebase', 'pull', 'mv', 'rm', 'commit'
])

function stripWrappingQuotes(token: string): string {
  return token.replace(/^['"`]+|['"`]+$/g, '')
}

function extractCandidateShellWriteTargets(command: string): string[] {
  let analysisText = stripFdRedirections(command)
  // Heredoc bodies are file content, not commands — analyze only up to the marker line.
  const heredocMatch = analysisText.match(/<<-?\s*['"\\]?[A-Za-z_][A-Za-z0-9_]*['"]?/)
  if (heredocMatch && heredocMatch.index !== undefined) {
    const newlineIndex = analysisText.indexOf('\n', heredocMatch.index)
    if (newlineIndex !== -1) analysisText = analysisText.slice(0, newlineIndex)
  }

  const targets: string[] = []

  // Keep this detector in lockstep with renderer/Plan-mode classification. The shared mapper
  // owns every supported sed/perl in-place spelling and returns all literal operands it can see.
  targets.push(...extractInPlaceEditTargetPaths(analysisText))

  const redirectPattern = />{1,2}\s*("[^"]+"|'[^']+'|[^\s;|&<>]+)/g
  let redirectMatch: RegExpExecArray | null
  while ((redirectMatch = redirectPattern.exec(analysisText))) {
    targets.push(stripWrappingQuotes(redirectMatch[1]))
  }

  for (const rawSegment of analysisText.split(/[\n;|&]+/)) {
    const tokens = rawSegment.trim().split(/\s+/).map(stripWrappingQuotes).filter(Boolean)
    if (tokens.length === 0) continue

    let commandIndex = 0
    while (commandIndex < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[commandIndex])) {
      commandIndex += 1
    }
    const commandName = (tokens[commandIndex] ?? '').toLowerCase()
    const args = tokens.slice(commandIndex + 1)
    const positional = args.filter((token) => !token.startsWith('-'))

    if (SHELL_WRITE_COMMANDS.has(commandName)) {
      if (commandName === 'cp') {
        if (positional.length > 0) targets.push(positional[positional.length - 1])
      } else {
        targets.push(...positional)
      }
      continue
    }

    if (commandName === 'dd') {
      for (const token of args) {
        if (token.startsWith('of=')) targets.push(token.slice(3))
      }
      continue
    }

    if (commandName === 'git') {
      let gitBase = '.'
      const remainingArgs: string[] = []
      for (let index = 0; index < args.length; index += 1) {
        if (args[index] === '-C' && args[index + 1]) {
          gitBase = args[index + 1]
          index += 1
          continue
        }
        remainingArgs.push(args[index])
      }
      const subcommand = remainingArgs.find((token) => !token.startsWith('-'))?.toLowerCase()
      if (subcommand && GIT_WRITE_SUBCOMMANDS.has(subcommand)) {
        targets.push(gitBase)
      }
      continue
    }

    if (PACKAGE_MANAGER_COMMANDS.has(commandName)) {
      const subcommand = positional[0]?.toLowerCase()
      if (subcommand && PACKAGE_MANAGER_WRITE_SUBCOMMANDS.has(subcommand)) {
        const prefixIndex = args.indexOf('--prefix')
        targets.push(prefixIndex !== -1 && args[prefixIndex + 1] ? args[prefixIndex + 1] : '.')
      }
      continue
    }
  }

  return targets
}

function findProtectedShellWriteViolationRoot(options: {
  command: string
  cwd: string
  protectedRoots: string[]
}): string | null {
  if (options.protectedRoots.length === 0) return null
  if (!commandLooksWriteShaped(options.command)) return null

  const homeDir = os.homedir()
  for (const candidate of extractCandidateShellWriteTargets(options.command)) {
    const expanded =
      candidate === '~' || candidate.startsWith('~/')
        ? path.join(homeDir, candidate.slice(1))
        : candidate
    const resolved = path.resolve(options.cwd, expanded).replace(/\\/g, '/')
    for (const rootPath of options.protectedRoots) {
      if (
        isPathWithinResolvedRoot(resolved, rootPath) &&
        !isWithinWritableRepoSubpath(resolved, rootPath)
      ) {
        return rootPath
      }
    }
  }

  return null
}

function resolveProtectedSystemSkillCacheRoots(seedPaths: Array<string | null | undefined> = []): string[] {
  const protectedRepoRoots = resolveProtectedBatshitRepoRoots(seedPaths)
  const runtimeRoot = getSystemSkillRuntimeRoot().replace(/\\/g, '/')
  const roots = new Set<string>()

  for (const repoRoot of protectedRepoRoots) {
    const systemSkillsRoot = path.join(repoRoot, 'batshit-app', 'src', 'lib', 'server', 'system-plugins', 'batshit', 'skills')
    if (!existsSync(systemSkillsRoot)) continue

    for (const entry of readdirSync(systemSkillsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const builtin = BUILTIN_PLUGIN_SKILLS.find((skill) => skill.directory === entry.name)
      const candidates = new Set<string>([
        entry.name,
        normalizeSystemSkillRuntimeId(entry.name),
        ...(builtin ? [builtin.skillId, builtin.legacyDirectory, normalizeSystemSkillRuntimeId(builtin.legacyDirectory)] : [])
      ])

      for (const candidate of candidates) {
        if (!candidate.trim()) continue
        roots.add(path.join(runtimeRoot, candidate).replace(/\\/g, '/'))
      }
    }
  }

  return Array.from(roots)
}

function resolveMappedPath(mapping: ReturnType<typeof mapBashCommandToRendererTool>): string | null {
  if (typeof mapping.args?.filePath === 'string') return mapping.args.filePath
  if (typeof mapping.args?.path === 'string') return mapping.args.path
  return null
}

/**
 * A copy of a mapped edit's target, read just before or just after the run, for the edit's diff.
 * `null` when there is no copy to take: not an edit, a command that carries its own patch (that
 * patch is the diff), a target outside the workspace, or one that is missing, binary, or larger
 * than `MAX_BASH_EDIT_SNAPSHOT_BYTES`. An empty file is a copy (`''`), so an edit that empties a
 * file or fills an empty one still gets a diff.
 */
async function captureMappedTextFileSnapshot(options: {
  mapping: ReturnType<typeof mapBashCommandToRendererTool>
  command: string
  cwd: string
  workspaceRoot: string
}): Promise<string | null> {
  if (options.mapping.toolName !== 'batshit_server_edit_file') return null
  if (extractManagedPatchFromSource(options.command)) return null

  const mappedPath = resolveMappedPath(options.mapping)
  if (!mappedPath?.trim()) return null

  const resolvedRoot = path.resolve(options.workspaceRoot)
  const absolutePath = path.resolve(options.cwd, mappedPath)
  const realTargetPath = (await getSafeRealPath(absolutePath)) ?? absolutePath
  if (!isPathWithinRoot(realTargetPath, resolvedRoot)) return null

  try {
    const bytes = await readFileWithinLimit(absolutePath, MAX_BASH_EDIT_SNAPSHOT_BYTES)
    if (!bytes) {
      // `readFileWithinLimit` answers null for zero bytes as well as for too many.
      const details = await stat(absolutePath)
      return details.isFile() && details.size === 0 ? '' : null
    }
    if (bytes.includes(0)) return null

    return bytes.toString('utf8')
  } catch {
    return null
  }
}

/** BL-1652: the mapper's answers a multi-file read can hide behind (its last command decides). */
const SHELL_READ_SPLIT_REASONS = new Set(['read-command', 'read-piped-into-search', 'list-command', 'search-command', 'fallback-command'])
/** A file larger than this is never re-read for a split (a run keeps at most 120,000 characters). */
const MAX_SHELL_READ_SPLIT_FILE_BYTES = 4 * MAX_BASH_OUTPUT_CHARS

type ShellReadSplitFile = { file: string; realPath: string; signature: string }
type PreparedShellReadSplit = { plan: ShellReadSplitPlan; files: ShellReadSplitFile[] }

/** What a file was before the run: a change by the command itself (an append, a rewrite) shows here. */
async function shellReadFileSignature(realPath: string): Promise<string | null> {
  try {
    const details = await stat(realPath, { bigint: true })
    if (!details.isFile()) return null
    return [details.dev, details.ino, details.size, details.mtimeNs, details.ctimeNs].join(':')
  } catch {
    return null
  }
}

/**
 * BL-1652, before the run: the plan for splitting a multi-file read's output (`shellReadSplit.ts`)
 * and, for every file it names, the real path and what the file is now. Null when there is nothing
 * to split or a file is not a regular file inside the workspace.
 */
async function prepareShellReadSplit(options: {
  command: string
  cwd: string
  workspaceRoot: string
}): Promise<PreparedShellReadSplit | null> {
  const plan = planShellReadSplit(options.command)
  if (!plan) return null
  const lexicalRoot = path.resolve(options.workspaceRoot)
  const resolvedRoot = (await getSafeRealPath(lexicalRoot)) ?? lexicalRoot
  const base = plan.cdDir ? path.resolve(options.cwd, plan.cdDir) : options.cwd
  const files: ShellReadSplitFile[] = []
  for (const file of plan.files) {
    const realPath = await getSafeRealPath(path.resolve(base, file))
    if (!realPath || !isPathWithinRoot(realPath, resolvedRoot)) return null
    const signature = await shellReadFileSignature(realPath)
    if (!signature) return null
    files.push({ file, realPath, signature })
  }
  return { plan, files }
}

/**
 * BL-1652, after the run: which part of a clean run's stdout each file it read is, proven against
 * the files, or undefined. Only a run that exited 0, was not cut, timed out or stopped, and printed
 * nothing on stderr is split, and only when every file is unchanged since before the run (the
 * command did not write to what it printed), is text, and is no larger than the cap. The zip
 * adapter stores one zip per part. The API lane's model never sees the offsets
 * (`formatBashResultForModel`); only the in-process API tool asks for them, so the Workflow
 * Subagent dispatch and the skill script runner return results without them.
 */
async function finishShellReadSplit(
  prepared: PreparedShellReadSplit | null,
  run: { exitCode: number | null; timedOut: boolean; stopped?: boolean; truncated?: boolean; stdout: string; stderr: string },
  /** SA-137: told each file's text as read, for the live-read proof of the parts. */
  onContents?: (contents: ReadonlyMap<string, string | null>) => void
): Promise<ShellReadSplit | undefined> {
  if (!prepared) return undefined
  if (run.exitCode !== 0 || run.timedOut || run.stopped || run.truncated || run.stderr || !run.stdout) return undefined
  const contents = new Map<string, string | null>()
  for (const { file, realPath, signature } of prepared.files) {
    if ((await shellReadFileSignature(realPath)) !== signature) return undefined
    try {
      const details = await stat(realPath)
      if (details.size === 0) {
        contents.set(file, '')
        continue
      }
      const bytes = await readFileWithinLimit(realPath, MAX_SHELL_READ_SPLIT_FILE_BYTES)
      if (!bytes || bytes.includes(0)) return undefined
      // And still unchanged after the read, so the text is the file's text at the run.
      if ((await shellReadFileSignature(realPath)) !== signature) return undefined
      contents.set(file, bytes.toString('utf8'))
    } catch {
      return undefined
    }
  }
  const split = matchShellReadSplit(prepared.plan, run.stdout, contents) ?? undefined
  if (split) onContents?.(contents)
  return split
}

// ---------------------------------------------------------------------------------------------
// SA-137: live file reads. When the agent's `live_file_reads` is on, the API lane's Bash tool also
// proves which file and form each read showed, so a later turn start can show that file again
// (`fileReadSource`, written by the zip adapter). With the setting off nothing is proven, read or
// added to the result.

/** The live-read envelope (SA-137): the split's byte cap and a run's character cap. */
const MAX_FILE_READ_PROOF_CHARS = MAX_BASH_OUTPUT_CHARS

type PreparedFileReadProof = {
  workspaceRoot: string
  rootIdentity: string
  cwd: string
  /** A one-file read, found before the run; null when the run is a split. */
  single: { file: string; base: string; realPath: string; signature: string; locator: string; view: FileReadView } | null
}

/** `<dev>:<ino>` of the workspace root: continuity evidence for a later compile, never permission. */
async function workspaceRootIdentity(root: string): Promise<string | null> {
  try {
    const details = await stat(root, { bigint: true })
    return details.isDirectory() ? `${details.dev}:${details.ino}` : null
  } catch {
    return null
  }
}

/**
 * The file's path inside the root, or null. The file's own path holds no link: its real path is
 * its path from the (real) folder the command read it from, so a later refresh reads the same
 * place and never follows a link the read went through.
 */
async function fileReadLocator(root: string, base: string, file: string, realPath: string): Promise<string | null> {
  const realBase = await getSafeRealPath(base)
  if (!realBase || path.resolve(realBase, file) !== realPath || !isPathWithinRoot(realPath, root)) return null
  const locator = path.relative(root, realPath).split(path.sep).join('/')
  return isFileReadLocator(locator) ? locator : null
}

async function prepareFileReadProof(options: {
  command: string
  cwd: string
  workspaceRoot: string
  split: PreparedShellReadSplit | null
}): Promise<PreparedFileReadProof | null> {
  const lexicalRoot = path.resolve(options.workspaceRoot)
  const root = (await getSafeRealPath(lexicalRoot)) ?? lexicalRoot
  const rootIdentity = await workspaceRootIdentity(root)
  if (!rootIdentity) return null
  if (options.split) {
    return readsWithoutShellWrapper(options.command) ? { workspaceRoot: root, rootIdentity, cwd: options.cwd, single: null } : null
  }
  const plan = planSingleFileRead(options.command)
  if (!plan) return null
  const base = plan.cdDir ? path.resolve(options.cwd, plan.cdDir) : options.cwd
  const realPath = await getSafeRealPath(path.resolve(base, plan.file))
  if (!realPath) return null
  const locator = await fileReadLocator(root, base, plan.file, realPath)
  const signature = locator ? await shellReadFileSignature(realPath) : null
  if (!locator || !signature) return null
  return { workspaceRoot: root, rootIdentity, cwd: options.cwd, single: { file: plan.file, base, realPath, signature, locator, view: plan.view } }
}

/** A file's text for the proof: UTF-8 with no NUL or replacement character, within the envelope. */
function proofText(text: string | null | undefined): text is string {
  return typeof text === 'string' && text.length <= MAX_FILE_READ_PROOF_CHARS && !/[\0\uFFFD]/.test(text)
}

/**
 * After the run: each read whose output is exactly what its view prints of the file's text, read
 * after the run with the file unchanged from before it to after the read. Only a clean run counts
 * (exit 0, not cut, timed out or stopped, nothing on stderr). Undefined when no read is proven.
 */
async function finishFileReadProof(
  prepared: PreparedFileReadProof | null,
  run: { exitCode: number | null; timedOut: boolean; stopped?: boolean; truncated?: boolean; stdout: string; stderr: string },
  owner: { userId: string; agentId: string; sessionId: string; messageId: string; toolCallId: string },
  backend: string,
  split: { prepared: PreparedShellReadSplit; result: ShellReadSplit; contents: ReadonlyMap<string, string | null> } | null
): Promise<FileReadProof | undefined> {
  if (!prepared) return undefined
  if (run.exitCode !== 0 || run.timedOut || run.stopped || run.truncated || run.stderr) return undefined
  const reads: FileReadProof['reads'] = []

  if (prepared.single) {
    const { file, realPath, signature, locator, view } = prepared.single
    try {
      if ((await shellReadFileSignature(realPath)) !== signature) return undefined
      const details = await stat(realPath)
      let text = ''
      if (details.size > 0) {
        const bytes = await readFileWithinLimit(realPath, MAX_SHELL_READ_SPLIT_FILE_BYTES)
        if (!bytes || bytes.includes(0)) return undefined
        text = bytes.toString('utf8')
      }
      if ((await shellReadFileSignature(realPath)) !== signature) return undefined
      if (!proofText(text) || emulateFileReadView(view, text) !== run.stdout) return undefined
    } catch {
      return undefined
    }
    reads.push({ part: null, file, locator, view })
  } else if (split) {
    // The split proved each part with the same emulation; each part is checked again by its view.
    const views = readSplitViews(split.prepared.plan)
    const base = split.prepared.plan.cdDir ? path.resolve(prepared.cwd, split.prepared.plan.cdDir) : prepared.cwd
    let readIndex = 0
    for (const [part, entry] of split.result.parts.entries()) {
      if (entry.kind !== 'read') continue
      const planned = views[readIndex++]
      if (!planned?.view || planned.file !== entry.path) continue
      const text = split.contents.get(entry.path)
      const realPath = split.prepared.files.find((candidate) => candidate.file === entry.path)?.realPath
      if (!realPath || !proofText(text)) continue
      if (emulateFileReadView(planned.view, text) !== run.stdout.slice(entry.start, entry.end)) continue
      const locator = await fileReadLocator(prepared.workspaceRoot, base, entry.path, realPath)
      if (locator) reads.push({ part, file: entry.path, locator, view: planned.view })
    }
  }

  if (reads.length === 0) return undefined
  if (backend !== 'local' && backend !== 'apple_container' && backend !== 'docker_sandbox') return undefined
  return sealFileReadProof({
    version: FILE_READ_SOURCE_VERSION,
    ...owner,
    backend,
    workspaceRoot: prepared.workspaceRoot,
    rootIdentity: prepared.rootIdentity,
    cwd: prepared.cwd,
    reads,
    // A Bash read is proven only while live file reads are on (`proveFileReadSource`).
    liveReadsOn: true
  })
}

function isProtectedSystemSkillPath(
  targetPath: string,
  cwd: string,
  seedPaths: Array<string | null | undefined> = []
): boolean {
  if (!targetPath.trim()) return false
  const resolved = path.resolve(cwd, targetPath).replace(/\\/g, '/')
  if (PROTECTED_SYSTEM_SKILL_PATH_SEGMENTS.some((segment) => resolved.includes(segment))) {
    return true
  }

  const protectedCacheRoots = resolveProtectedSystemSkillCacheRoots(seedPaths)
  return protectedCacheRoots.some((rootPath) =>
    isPathWithinResolvedRoot(resolved, rootPath)
  )
}

function isProtectedBatshitRepoPath(
  targetPath: string,
  cwd: string,
  seedPaths: Array<string | null | undefined> = []
): boolean {
  const protectedRoots = resolveProtectedBatshitRepoRoots(seedPaths)
  if (!targetPath.trim() || protectedRoots.length === 0) return false
  const resolved = path.resolve(cwd, targetPath).replace(/\\/g, '/')
  return protectedRoots.some(
    (rootPath) =>
      isPathWithinResolvedRoot(resolved, rootPath) &&
      !isWithinWritableRepoSubpath(resolved, rootPath)
  )
}

const PROTECTED_BATSHIT_REPO_WRITE_MESSAGE =
  'Blocked: Batshit product source is read-only from in-app agents, in every access mode including Dangerous. ' +
  'Do not modify Batshit\'s own application files — report the core change you need to the user instead. ' +
  'Batshit development happens in an external coding workspace (Codex / Claude Code), not through in-app agent tools.'

function getProtectedSystemSkillWriteViolationReason(options: {
  command: string
  cwd: string
  touchedPaths?: string[]
  workspaceRoot?: string | null
}): string | null {
  const mapping = mapBashCommandToRendererTool(options.command)
  const touchedPaths = new Set<string>()

  if (
    mapping.toolName === 'batshit_server_overwrite_file' ||
    mapping.toolName === 'batshit_server_edit_file'
  ) {
    const mappedPath = resolveMappedPath(mapping)
    if (mappedPath) {
      touchedPaths.add(mappedPath)
    }
  }

  for (const targetPath of options.touchedPaths ?? []) {
    if (targetPath.trim()) {
      touchedPaths.add(targetPath)
    }
  }

  for (const targetPath of touchedPaths) {
    if (isProtectedSystemSkillPath(targetPath, options.cwd, [options.workspaceRoot])) {
      return (
        'Batshit system skill bundles are protected from in-app bash edits, including any stale runtime cache copies. ' +
        'Update files under batshit-app/src/lib/server/system-plugins/batshit/ from the external coding workspace instead.'
      )
    }
  }

  const skillCacheRoots = resolveProtectedSystemSkillCacheRoots([options.workspaceRoot])
  const shellViolationRoot = findProtectedShellWriteViolationRoot({
    command: options.command,
    cwd: options.cwd,
    protectedRoots: skillCacheRoots
  })
  if (shellViolationRoot) {
    return (
      'Batshit system skill bundles are protected from in-app bash edits, including any stale runtime cache copies. ' +
      'Update files under batshit-app/src/lib/server/system-plugins/batshit/ from the external coding workspace instead.'
    )
  }

  return null
}

function getProtectedBatshitRepoWriteViolationReason(options: {
  command: string
  cwd: string
  touchedPaths?: string[]
  workspaceRoot?: string | null
}): string | null {
  const mapping = mapBashCommandToRendererTool(options.command)
  const touchedPaths = new Set<string>()

  if (
    mapping.toolName === 'batshit_server_overwrite_file' ||
    mapping.toolName === 'batshit_server_edit_file'
  ) {
    const mappedPath = resolveMappedPath(mapping)
    if (mappedPath) {
      touchedPaths.add(mappedPath)
    }
  }

  for (const targetPath of options.touchedPaths ?? []) {
    if (targetPath.trim()) {
      touchedPaths.add(targetPath)
    }
  }

  for (const targetPath of touchedPaths) {
    if (isProtectedBatshitRepoPath(targetPath, options.cwd, [options.workspaceRoot])) {
      return PROTECTED_BATSHIT_REPO_WRITE_MESSAGE
    }
  }

  const shellViolationRoot = findProtectedShellWriteViolationRoot({
    command: options.command,
    cwd: options.cwd,
    protectedRoots: resolveProtectedBatshitRepoRoots([options.workspaceRoot])
  })
  if (shellViolationRoot) {
    return PROTECTED_BATSHIT_REPO_WRITE_MESSAGE
  }

  return null
}

function isPlanModeMarkdownWriteCommand(command: string): boolean {
  const mapping = mapBashCommandToRendererTool(command)
  if (mapping.toolName !== 'batshit_server_overwrite_file' && mapping.toolName !== 'batshit_server_edit_file') {
    return false
  }

  return isMarkdownPath(resolveMappedPath(mapping))
}

function usesQuotedHeredoc(command: string): boolean {
  return /<<-?\s*(['"]).+?\1/.test(command) || /<<-?\s*\\[A-Za-z_][A-Za-z0-9_]*/.test(command)
}

function extractTouchTargetPath(command: string): string | null {
  const match = command.match(/^\s*touch\s+(['"]?)([^'"`\s|><]+)\1\s*$/i)
  const candidate = match?.[2]?.trim()
  return candidate && candidate.length > 0 ? candidate : null
}

function getPolicyInspectionCommand(command: string): string {
  const trimmed = command.trim()
  if (!trimmed) return ''

  // Heredoc bodies can contain semicolons or shell-like symbols that are not command chaining.
  if (shellHeredocMarker(trimmed.split(/\r?\n/, 1)[0] ?? '')) {
    return trimmed.split(/\r?\n/, 1)[0]?.trim() ?? trimmed
  }

  return trimmed
}

function getPolicyInspectionCommandLines(command: string): string[] {
  const lines: string[] = []
  let heredocMarker: string | null = null

  for (const rawLine of command.trim().split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue

    if (heredocMarker) {
      if (trimmed === heredocMarker) heredocMarker = null
      continue
    }

    lines.push(trimmed)
    heredocMarker = shellHeredocMarker(trimmed)
  }

  return lines
}

function hasUnquotedHeredoc(command: string): boolean {
  let heredocMarker: string | null = null
  for (const rawLine of command.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (heredocMarker) {
      if (trimmed === heredocMarker) heredocMarker = null
      continue
    }
    if (!trimmed.includes('<<')) continue

    const matches = [...trimmed.matchAll(/<<-?\s*(?:'([A-Za-z_][A-Za-z0-9_]*)'|"([A-Za-z_][A-Za-z0-9_]*)"|\\([A-Za-z_][A-Za-z0-9_]*)|([A-Za-z_][A-Za-z0-9_]*))/g)]
    if (matches.length === 0 || matches.some((match) => Boolean(match[4]))) return true
    heredocMarker = matches[0]?.[1] ?? matches[0]?.[2] ?? matches[0]?.[3] ?? null
  }
  return false
}

function tokenizeShellPolicyWords(command: string): string[] {
  const tokens: string[] = []
  let token = ''
  let quote: "'" | '"' | null = null
  let escaped = false

  const pushToken = () => {
    if (!token) return
    tokens.push(token)
    token = ''
  }

  for (const char of command) {
    if (escaped) {
      token += char
      escaped = false
      continue
    }

    if (quote === "'") {
      if (char === "'") quote = null
      else token += char
      continue
    }

    if (char === '\\') {
      escaped = true
      continue
    }

    if (quote === '"') {
      if (char === '"') quote = null
      else token += char
      continue
    }

    if (char === "'" || char === '"') {
      quote = char
      continue
    }

    if (/\s/.test(char)) {
      pushToken()
      continue
    }

    token += char
  }

  if (escaped) token += '\\'
  pushToken()
  return tokens
}

function splitUnquotedShellPipelines(command: string): string[] {
  const segments: string[] = []
  let segment = ''
  let quote: "'" | '"' | null = null
  let escaped = false

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index] ?? ''
    if (escaped) {
      segment += char
      escaped = false
      continue
    }

    if (quote === "'") {
      segment += char
      if (char === "'") quote = null
      continue
    }

    if (char === '\\') {
      segment += char
      escaped = true
      continue
    }

    if (quote === '"') {
      segment += char
      if (char === '"') quote = null
      continue
    }

    if (char === "'" || char === '"') {
      quote = char
      segment += char
      continue
    }

    if (char === '|') {
      segments.push(segment.trim())
      segment = ''
      if (command[index + 1] === '&') index += 1
      continue
    }

    segment += char
  }

  segments.push(segment.trim())
  return segments
}

function shellTokensContainOption(tokens: string[], option: string): boolean {
  return tokens.some((token) => token === option || token.startsWith(`${option}=`))
}

function sedSubstitutionHasSideEffectFlag(script: string): boolean {
  for (let index = 0; index < script.length - 1; index += 1) {
    if (script[index] !== 's') continue
    const delimiter = script[index + 1] ?? ''
    if (!delimiter || /[A-Za-z0-9_\s\\]/.test(delimiter)) continue

    let cursor = index + 2
    let delimitersSeen = 0
    let escaped = false
    for (; cursor < script.length; cursor += 1) {
      const char = script[cursor] ?? ''
      if (escaped) {
        escaped = false
        continue
      }
      if (char === '\\') {
        escaped = true
        continue
      }
      if (char !== delimiter) continue
      delimitersSeen += 1
      if (delimitersSeen === 2) break
    }

    if (delimitersSeen !== 2) continue
    const flags = script.slice(cursor + 1).match(/^[0-9gIpMmewW]*/)?.[0] ?? ''
    if (/[ewW]/.test(flags)) return true
  }

  return false
}

function sedScriptHasHiddenSideEffect(script: string): boolean {
  if (sedSubstitutionHasSideEffectFlag(script)) return true

  const address = String.raw`(?:\d+|\$|\/(?:\\.|[^/])*\/)`
  const standaloneSideEffect = new RegExp(
    // sed accepts an inverted address (`1!w file`) and attached operands (`w/tmp/out`, GNU
    // `ecommand`). Once e/W/w is in command position, its suffix is an operand, not a safe word.
    String.raw`(?:^|[;{}\n])\s*(?:${address}(?:\s*,\s*${address})?\s*)?!?\s*[eWw]`
  )
  return standaloneSideEffect.test(script)
}

function getSedPolicyViolation(tokens: string[]): string | null {
  const scripts: string[] = []
  let hasExpressionOption = false

  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index] ?? ''
    if (!token) continue

    if (
      token === '-f' ||
      token === '--file' ||
      token.startsWith('--file=') ||
      /^-[Enrsuz]*f/.test(token)
    ) {
      return 'Plan mode blocks sed script files because they can hide write or execute commands.'
    }

    if (token === '-e' || token === '--expression' || /^-[Enrsuz]*e$/.test(token)) {
      hasExpressionOption = true
      const expression = tokens[index + 1]
      if (expression) {
        scripts.push(expression)
        index += 1
      }
      continue
    }

    if (token.startsWith('--expression=')) {
      hasExpressionOption = true
      scripts.push(token.slice('--expression='.length))
      continue
    }

    const attachedExpression = token.match(/^-[Enrsuz]*e(.+)$/)
    if (attachedExpression?.[1]) {
      hasExpressionOption = true
      scripts.push(attachedExpression[1])
      continue
    }

    if (token === '--' && !hasExpressionOption) {
      const expression = tokens[index + 1]
      if (expression) scripts.push(expression)
      break
    }

    if (!token.startsWith('-') && !hasExpressionOption && scripts.length === 0) {
      scripts.push(token)
      continue
    }
  }

  return scripts.some(sedScriptHasHiddenSideEffect)
    ? 'Plan mode blocks sed w/W/e commands and substitution flags because they can write files or execute commands.'
    : null
}

function hasZshFileSubstitution(command: string): boolean {
  // zsh's =(...) executes a command and substitutes a temporary filename. Unlike $(),
  // it is literal inside either quote type; preserve those harmless argument strings.
  let quote: string | null = null
  let ansiQuote = false
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]
    if (quote) {
      if (char === '\\' && (quote === '"' || ansiQuote)) index += 1
      else if (char === quote) quote = null
      continue
    }
    if (char === '\\') { index += 1; continue }
    if (char === '$' && command[index + 1] === "'") {
      quote = "'"
      ansiQuote = true
      index += 1
      continue
    }
    if (char === "'" || char === '"') { quote = char; ansiQuote = false; continue }
    if (char === '=' && command[index + 1] === '(') return true
  }
  return false
}

function getReadOnlyShellSideEffectViolation(command: string): string | null {
  for (const commandLine of getPolicyInspectionCommandLines(command)) {
    if (/\$\(|`|[<>]\(/.test(commandLine) || hasZshFileSubstitution(commandLine)) {
      return 'Plan mode blocks shell and process substitutions because they can execute hidden commands.'
    }

    const pipelineSegments = splitUnquotedShellPipelines(commandLine)
    if (pipelineSegments.length > 1) {
      for (const segment of pipelineSegments) {
        if (!segment || !SAFE_BASH_COMMAND_ALLOW_LIST.some((pattern) => pattern.test(segment))) {
          return 'Plan mode only allows pipelines whose every stage is an approved read-only inspection command; executors and writers are blocked.'
        }
        const segmentViolation = getReadOnlyShellCommandViolation(segment)
        if (segmentViolation) return segmentViolation
      }
      continue
    }

    const commandViolation = getReadOnlyShellCommandViolation(commandLine)
    if (commandViolation) return commandViolation
  }

  return null
}

function getPlanModeInPlaceEditViolation(command: string): string | null {
  if (!commandEditsInPlace(command)) return null

  const targets = extractInPlaceEditTargetPaths(command)
  return targets.length > 0 && targets.every((target) => isMarkdownPath(target))
    ? null
    : 'Plan mode only allows in-place sed/perl edits when every target is Markdown.'
}

function getReadOnlyShellWordsViolation(tokens: string[], normalizedProgram?: string): string | null {
  const commandName = normalizedProgram ?? tokens[0]?.toLowerCase().replace(/^.*\//, '') ?? ''

  if (commandName === 'find') {
    const hiddenAction = tokens.slice(1).find((token) =>
      /^(?:-delete|-exec|-execdir|-ok|-okdir|-fprint.*|-fprintf|-fls)$/.test(token)
    )
    if (hiddenAction) {
      return `Plan mode blocks find action ${hiddenAction} because it can modify files, write output files, or execute commands.`
    }
  }

  if (commandName === 'sed') {
    const sedViolation = getSedPolicyViolation(tokens)
    if (sedViolation) return sedViolation
  }

  if (
    commandName === 'rg' &&
    (shellTokensContainOption(tokens, '--pre') ||
      shellTokensContainOption(tokens, '--hostname-bin') ||
      shellTokensContainOption(tokens, '--search-zip') ||
      tokens.slice(1).some((token) => /^-[^-]*z/.test(token)))
  ) {
    return 'Plan mode blocks rg --pre, --hostname-bin, and --search-zip options because they can execute helper programs.'
  }

  if (
    commandName === 'file' &&
    (shellTokensContainOption(tokens, '--compile') ||
      shellTokensContainOption(tokens, '--uncompress') ||
      shellTokensContainOption(tokens, '--uncompress-noreport') ||
      tokens.slice(1).some((token) => /^--(?:comp|uncomp)/.test(token)) ||
      tokens.slice(1).some((token) => /^-[^-]*[CzZ]/.test(token)))
  ) {
    return 'Plan mode blocks file options that write compiled magic files or invoke decompression helpers.'
  }

  if (commandName === 'printf' && tokens.slice(1).some((token) => /^-v/.test(token))) {
    return 'Plan mode blocks printf -v because it mutates shell variables used by later commands.'
  }

  if (
    (commandName === 'diff' ||
      (commandName === 'git' && ['diff', 'show', 'log'].includes(tokens[1]?.toLowerCase() ?? ''))) &&
    shellTokensContainOption(tokens, '--output')
  ) {
    return 'Plan mode blocks --output on diff and git inspection commands because it writes a file.'
  }

  if (
    commandName === 'git' &&
    ['diff', 'show', 'log'].includes(tokens[1]?.toLowerCase() ?? '') &&
    (tokens.includes('--ext-diff') || tokens.includes('--textconv'))
  ) {
    return 'Plan mode blocks git external diff and text-conversion hooks because they can execute configured commands.'
  }

  if (commandName === 'git') {
    return 'Plan mode blocks Git commands because repository configuration can execute helpers such as core.fsmonitor, external diff, or textconv.'
  }

  if (commandName === 'tree' && (tokens.includes('-o') || shellTokensContainOption(tokens, '--output'))) {
    return 'Plan mode blocks tree output-file options because they write a file.'
  }

  return null
}

function getReadOnlyShellCommandViolation(command: string): string | null {
  return getReadOnlyShellWordsViolation(tokenizeShellPolicyWords(command))
}

/**
 * BL-2006: each read and write of a managed patch goes through the anchored writer; this bounds one
 * step (a 64 MiB file included).
 */
const MANAGED_PATCH_HELPER_CALL = { timeoutMs: 60_000 }

/**
 * The real path of `target` as far as it exists: the nearest existing folder's real path plus the
 * names below it that do not exist yet. Planning only: it follows links inside the workspace, and
 * every read and write then names the real path to the anchored writer, which follows nothing.
 */
async function realPathAsFarAsItExists(target: string, rawPath: string): Promise<string> {
  let existingAncestor = target
  const missingSegments: string[] = []
  for (;;) {
    const resolvedAncestor = await getSafeRealPath(existingAncestor)
    if (resolvedAncestor) return path.resolve(resolvedAncestor, ...missingSegments)
    const unresolvedInfo = await lstat(existingAncestor).catch(() => null)
    // One message for both: a sandboxed agent must not learn whether a host path exists.
    if (unresolvedInfo) throw new Error(managedPatchOutsideMessage(rawPath))
    const parent = path.dirname(existingAncestor)
    if (parent === existingAncestor) return target
    missingSegments.unshift(path.basename(existingAncestor))
    existingAncestor = parent
  }
}

function managedPatchOutsideMessage(rawPath: string): string {
  return `Patch target "${rawPath}" is outside the allowed workspace root or cannot be resolved safely.`
}

/** `candidate` relative to `root` with `/` separators, or null when it is the root or outside it. */
function relativeBeneathRoot(candidate: string, root: string): string | null {
  if (candidate === root || !isPathWithinRoot(candidate, root)) return null
  return path.relative(root, candidate).split(path.sep).join('/')
}

interface ManagedPatchPath {
  /** The path as the patch names it (lexical), for messages and the result. */
  absolutePath: string
  relativePath: string
  /** The real path a read or write reaches (through a link, the link's target). */
  realPath: string
  /**
   * BL-2006: relative to the admitted root, with no link in them: `entry` is the entry itself (a
   * removal moves a link, never its target), `content` what reading or writing it reaches.
   */
  entry: string
  content: string
}

async function resolveManagedPatchPath(options: {
  rawPath: string
  cwd: string
  workspaceRoot: string
  /** The real path of the root the anchored writer admitted. */
  resolvedRoot: string
}): Promise<ManagedPatchPath> {
  const lexicalRoot = path.resolve(options.workspaceRoot)
  const absolutePath = path.resolve(options.cwd, options.rawPath)
  const realTargetPath = await realPathAsFarAsItExists(absolutePath, options.rawPath)
  if (realTargetPath === options.resolvedRoot) {
    throw new Error(`Patch target "${options.rawPath}" is the workspace folder itself, not a file.`)
  }
  const content = relativeBeneathRoot(realTargetPath, options.resolvedRoot)
  const realEntryPath = path.join(
    await realPathAsFarAsItExists(path.dirname(absolutePath), options.rawPath),
    path.basename(absolutePath)
  )
  const entry = relativeBeneathRoot(realEntryPath, options.resolvedRoot)
  if (content === null || entry === null) throw new Error(managedPatchOutsideMessage(options.rawPath))

  const relativeRaw = path.relative(lexicalRoot, absolutePath)
  const relativePath = (relativeRaw || path.basename(absolutePath)).split(path.sep).join('/')

  return { absolutePath, relativePath, realPath: realTargetPath, entry, content }
}

/**
 * BL-1916: what a patch target held before the patch. `bytes` is the file's content (through the
 * link, for a link) when the patch reads it to update it, so a write in place can be undone; a
 * removal moves the file or link itself aside, so nothing else is read (a large file is never
 * loaded to delete it).
 */
type ManagedPatchOriginal = { kind: 'absent' } | { kind: 'file' | 'symlink'; bytes: Buffer | null }

interface ManagedPatchTarget {
  absolutePath: string
  relativePath: string
  /** BL-2006: the real paths relative to the admitted root (`ManagedPatchPath`). */
  entry: string
  content: string
  original: ManagedPatchOriginal
}

type ManagedPatchWriteStep =
  | { kind: 'write'; target: ManagedPatchTarget; content: string }
  | { kind: 'remove'; target: ManagedPatchTarget }

const MANAGED_PATCH_NOTHING_WRITTEN = 'Nothing was written: Batshit applies a patch only when all of it applies.'

function fileErrorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' ? (error as NodeJS.ErrnoException).code : undefined
}

/** BL-2006: what an anchored refusal means, in words a model can act on. */
function describeAnchoredRefusal(error: unknown): string {
  if (error instanceof AnchoredWriteError) {
    switch (error.code) {
      case 'ELOOP':
      case 'EXDEV':
      case 'confined-open':
        return 'a folder in its path changed into a link, or it leads outside the workspace or onto another disk'
      case 'ordinary-bounded-file':
        return 'it is not a regular file, or it is over 64 MiB'
      case 'changed-or-oversize':
        return 'it changed while Batshit read it'
      case 'ENOTDIR':
        return 'a folder in its path is now a file'
      case 'ENOTREG':
        return 'it is not a regular file'
      case 'EFBIG':
        return error.stage === 'request' ? 'it is over 64 MiB' : 'it is too large for the disk or a file size limit'
      case 'EEXIST':
        return 'a file is already at that name: one that appeared after the patch was planned, or the same name in another letter case'
      case 'ENOSPC':
      case 'EDQUOT':
        return 'the disk is full'
      case 'EOTHER':
        return 'the disk refused it'
      case 'EAGAIN':
        return 'its folders changed while Batshit resolved them; send the patch again'
      case 'relative-path':
      case 'write-input':
      case 'rename-input':
        return 'the path is not a plain path inside the workspace'
      default:
        return error.code
    }
  }
  return error instanceof Error && error.message ? error.message : String(error)
}

/** Every path a rollback would have put back, when no writer can do it: all are left changed. */
function managedPatchLoggedPaths(log: ManagedPatchWriteLog): string[] {
  const left = [
    ...log.created.map(({ target }) => target.absolutePath),
    ...log.uncertain.map(({ target }) => target.absolutePath),
    ...log.createdFolders.map((folder) => folder.absolutePath),
    ...log.asides.flatMap(({ target, absolutePath }) => [target.absolutePath, absolutePath]),
    ...log.written.filter((target) => target.original.kind !== 'absent' && target.original.bytes).map((target) => target.absolutePath)
  ]
  return [...new Set(left)]
}

/** The anchored writer refused at the folders or at the last name: nothing at the path changed. */
function refusedBeforeAnyByte(error: unknown): boolean {
  return error instanceof AnchoredWriteError && ['request', 'input', 'parent', 'leaf'].includes(error.stage)
}

/**
 * `not-a-file`: a folder, a device or a socket; `parent-is-a-file`: a folder in the path is a file.
 * `entry` is the entry as the anchored writer saw it while the patch was planned.
 */
async function readManagedPatchOriginal(
  writer: AnchoredProjectWriter,
  entry: AnchoredEntryStat,
  resolved: ManagedPatchPath,
  rawPath: string,
  readContent: boolean
): Promise<ManagedPatchOriginal | 'not-a-file' | 'parent-is-a-file'> {
  if (entry.type === 'parent-not-a-folder') return 'parent-is-a-file'
  if (entry.type === 'absent') return { kind: 'absent' }
  if (entry.type !== 'file' && entry.type !== 'link') return 'not-a-file'
  let bytes: Buffer | null = null
  if (readContent) {
    try {
      bytes = (await writer.readFile(resolved.content, ANCHORED_WRITE_MAX_BYTES, MANAGED_PATCH_HELPER_CALL)).bytes
    } catch (error) {
      throw new Error(`Cannot read "${rawPath}": ${describeAnchoredRefusal(error)}.`)
    }
  }
  return { kind: entry.type === 'link' ? 'symlink' : 'file', bytes }
}

/** A hidden sibling name a removed file or link waits under until the patch has fully applied. */
function managedPatchAsideName(entry: string): string {
  return `.${path.posix.basename(entry)}.batshit-patch-${randomUUID().slice(0, 8)}`
}

/** The folder a relative path is in ('' for the root). */
function managedPatchParent(relative: string): string {
  const parent = path.posix.dirname(relative)
  return parent === '.' ? '' : parent
}

interface ManagedPatchWriteLog {
  /** Every target a step started on, in order. */
  written: ManagedPatchTarget[]
  /**
   * Files the patch made at a vacant name (never one that appeared meanwhile), with the path it made:
   * a target that was not there, or one whose name an earlier step moved aside.
   */
  created: Array<{ target: ManagedPatchTarget; path: string }>
  /**
   * A new file whose write ended with the helper gone (closed, timed out): it may or may not have been
   * made. The rollback names it as left changed when something is at its path, and removes nothing.
   */
  uncertain: Array<{ target: ManagedPatchTarget; path: string }>
  /** Folders the patch's writes made: real (for the writer) and as the patch names them. */
  createdFolders: Array<{ real: string; absolutePath: string }>
  /** Removed files and links, waiting beside their path. */
  asides: Array<{ target: ManagedPatchTarget; aside: string; absolutePath: string }>
}

/**
 * The folders a write of `target` needs that are not there, outermost first, made one by one. A
 * folder that appeared meanwhile is used, not counted as made; anything else at its name fails the
 * write (and the patch is put back).
 */
async function makeManagedPatchFolders(
  writer: AnchoredProjectWriter,
  target: ManagedPatchTarget,
  log: ManagedPatchWriteLog,
  roots: { lexical: string; real: string }
): Promise<void> {
  const missing: string[] = []
  for (let folder = managedPatchParent(target.content); folder; folder = managedPatchParent(folder)) {
    if ((await writer.lstat(folder, MANAGED_PATCH_HELPER_CALL)).type !== 'absent') break
    missing.unshift(folder)
  }
  // The folders that do not exist hold no link, so they are the last names of the patch's own path.
  let lexical = path.dirname(target.absolutePath)
  const lexicalFolders: string[] = []
  for (let index = 0; index < missing.length; index += 1) {
    lexicalFolders.unshift(lexical)
    lexical = path.dirname(lexical)
  }
  for (const [index, folder] of missing.entries()) {
    try {
      await writer.mkdir(folder, MANAGED_PATCH_HELPER_CALL)
      // Through a link inside the workspace the patch's own names may not reach this far; the real
      // name then stands in (it only names the folder in a "left changed" message).
      const lexicalName = lexicalFolders[index]
      log.createdFolders.push({
        real: folder,
        absolutePath: isPathWithinRoot(lexicalName, roots.lexical) ? lexicalName : path.join(roots.real, folder)
      })
    } catch (error) {
      if (fileErrorCode(error) !== 'EEXIST') throw error
      if ((await writer.lstat(folder, MANAGED_PATCH_HELPER_CALL)).type !== 'folder') throw error
    }
  }
}

/**
 * BL-1916: put every path the patch wrote back the way it was: remove the files it created, then
 * the folders it made (deepest first, only while empty), then move each removed file or link back
 * (newest first; one that did not exist before is removed instead), then write back the content
 * of every file it changed in place. Returns the paths it could not put back (as the patch names
 * them). BL-2006: through the same anchored writer as the writes.
 */
async function rollBackManagedPatch(writer: AnchoredProjectWriter, log: ManagedPatchWriteLog): Promise<string[]> {
  const left: string[] = []
  const call = MANAGED_PATCH_HELPER_CALL
  const gone = (error: unknown) => fileErrorCode(error) === 'ENOENT' || fileErrorCode(error) === 'ENOTDIR'
  for (const { target, path: made } of [...log.created].reverse()) {
    await writer.unlink(made, call).catch((error) => {
      if (!gone(error)) left.push(target.absolutePath)
    })
  }
  for (const { target, path: maybe } of log.uncertain) {
    const there = await writer.lstat(maybe, call).then((entry) => entry.type !== 'absent', () => true)
    if (there) left.push(target.absolutePath)
  }
  for (const folder of [...log.createdFolders].reverse()) {
    await writer.rmdir(folder.real, call).catch((error) => {
      if (!gone(error)) left.push(folder.absolutePath)
    })
  }
  for (const { target, aside, absolutePath } of [...log.asides].reverse()) {
    const putBack = target.original.kind === 'absent' ? writer.unlink(aside, call) : writer.rename(aside, target.entry, call)
    await putBack.catch(() => left.push(target.absolutePath, absolutePath))
  }
  for (const target of log.written) {
    if (target.original.kind === 'absent' || !target.original.bytes) continue
    await writer
      .writeFile(target.content, target.original.bytes, { create: 'replace' }, call)
      .catch(() => left.push(target.absolutePath))
  }
  return [...new Set(left)]
}

/**
 * BL-1916 (2026-10-21): a managed patch is applied whole or not at all. Every path is resolved,
 * every original read and every new content computed before the first write, so a hunk that does
 * not match, a target that is missing or already there, or a path outside the workspace writes
 * nothing. Before, operations were written one by one and a later failure left the earlier files
 * written while the result said `success:false` (which tells the model nothing happened), so the
 * resent patch then failed on "already exists". A write that fails part way (a full disk, a
 * permission) puts every path back; when that is not possible the error names the paths left
 * changed (`ManagedApplyPatchPartialWriteError`).
 *
 * BL-2006 (2026-10-21): every read and write goes through one anchored writer that holds the
 * workspace folder for the whole patch (`AnchoredProjectWriter`). Planning follows links inside
 * the workspace to find each real path; the writer then acts on that path relative to the held
 * folder and follows nothing, so a folder swapped for a link meanwhile (by a sandboxed command in
 * the same step, say) makes the patch fail, never read or write outside the workspace. Where the
 * writer cannot run, the patch writes nothing.
 */
async function executeManagedApplyPatch(options: {
  operations: ManagedApplyPatchOperation[]
  cwd: string
  workspaceRoot: string
  /** BL-1987: a Stop during the planning means nothing is written (checked before the first write). */
  abortSignal?: AbortSignal | null
}): Promise<ManagedApplyPatchExecutionResult> {
  const lexicalRoot = path.resolve(options.workspaceRoot)
  let writer: AnchoredProjectWriter
  try {
    writer = await AnchoredProjectWriter.open(lexicalRoot, MANAGED_PATCH_HELPER_CALL)
  } catch (error) {
    throw new Error(`Batshit could not hold the workspace folder to apply the patch safely (${describeWriterOpenFailure(error)}). ${MANAGED_PATCH_NOTHING_WRITTEN}`)
  }
  try {
    return await applyManagedPatchWithWriter(options, writer)
  } finally {
    await writer.close().catch((error) => console.error('[nativeTools] managed apply_patch writer release', error))
  }
}

/** Why the anchored writer did not start, from its own exit line where it left one. */
function describeWriterOpenFailure(error: unknown): string {
  const message = error instanceof Error && error.message ? error.message : String(error)
  if (message.includes('anchored-reader:openat2-unavailable')) {
    return 'this Linux kernel has no openat2, which Batshit needs to write a patch safely (Linux 5.6 or later)'
  }
  if (message.includes('anchored-reader:root-path') || message.includes('anchored-reader:usage')) {
    return 'the native file helper predates its writer mode; restart Batshit so it rebuilds the helper'
  }
  // A spawn error names the helper's absolute path on this host; the model gets the cause only.
  if (/\bspawn\b/.test(message) && /\bENOENT\b/.test(message)) {
    return 'the native file helper is missing; restart Batshit so it builds the helper'
  }
  if (/\bspawn\b/.test(message)) return 'the native file helper could not start'
  return message
}

/**
 * The writer for a rollback: the patch's own while it still serves requests; after a deadline or a
 * crash, a new one, admitted to the same folder (by identity), or null when that is not possible.
 */
async function writerForRollback(writer: AnchoredProjectWriter, workspaceRoot: string): Promise<AnchoredProjectWriter | null> {
  if (!writer.failed) return writer
  const fresh = await AnchoredProjectWriter.open(workspaceRoot, MANAGED_PATCH_HELPER_CALL).catch(() => null)
  if (fresh && fresh.rootIdentity === writer.rootIdentity) return fresh
  await fresh?.close().catch(() => {})
  return null
}

async function applyManagedPatchWithWriter(
  options: Parameters<typeof executeManagedApplyPatch>[0],
  writer: AnchoredProjectWriter
): Promise<ManagedApplyPatchExecutionResult> {
  const call = MANAGED_PATCH_HELPER_CALL
  const stopIfStopped = () => {
    if (options.abortSignal?.aborted) throw new ManagedApplyPatchStoppedError()
  }
  const lexicalRoot = path.resolve(options.workspaceRoot)
  const touchedPaths = new Set<string>()
  const targets = new Map<string, ManagedPatchTarget>()
  const entries = new Map<string, AnchoredEntryStat>()
  const realPaths = new Map<string, string>()
  /** What the patch leaves at a path so far: its content, or null when it leaves no file there. */
  const pending = new Map<string, string | null>()
  const steps: ManagedPatchWriteStep[] = []
  let resolvedRoot = lexicalRoot

  const resolve = async (rawPath: string) => {
    const resolved = await resolveManagedPatchPath({ rawPath, cwd: options.cwd, workspaceRoot: options.workspaceRoot, resolvedRoot })
    // Two names for one file (a link and its target, or one name in another letter case on a
    // case-insensitive disk) would be planned as two files.
    const named = realPaths.get(resolved.realPath)
    if (named !== undefined && named !== resolved.absolutePath) {
      throw new Error(`Patch target "${rawPath}" is the same file as another path in this patch (a link, or the same name in another letter case); name each file by one path.`)
    }
    realPaths.set(resolved.realPath, resolved.absolutePath)
    if (!entries.has(resolved.absolutePath)) {
      try {
        entries.set(resolved.absolutePath, await writer.lstat(resolved.entry, call))
      } catch (error) {
        throw new Error(`Cannot check "${rawPath}": ${describeAnchoredRefusal(error)}.`)
      }
    }
    return resolved
  }
  const exists = (resolved: ManagedPatchPath) => {
    if (pending.has(resolved.absolutePath)) return pending.get(resolved.absolutePath) !== null
    const type = entries.get(resolved.absolutePath)?.type
    return type !== undefined && type !== 'absent' && type !== 'parent-not-a-folder'
  }
  const targetFor = async (
    resolved: ManagedPatchPath,
    rawPath: string,
    readContent: boolean
  ): Promise<ManagedPatchTarget | null> => {
    const known = targets.get(resolved.absolutePath)
    if (known) return known
    const original = await readManagedPatchOriginal(writer, entries.get(resolved.absolutePath)!, resolved, rawPath, readContent)
    if (original === 'parent-is-a-file') throw new Error(`Cannot write "${rawPath}": a folder in its path is a file.`)
    if (original === 'not-a-file') return null
    const target = {
      absolutePath: resolved.absolutePath,
      relativePath: resolved.relativePath,
      entry: resolved.entry,
      content: resolved.content,
      original
    }
    targets.set(resolved.absolutePath, target)
    return target
  }
  const contentOf = (target: ManagedPatchTarget): string => {
    const planned = pending.get(target.absolutePath)
    if (typeof planned === 'string') return planned
    if (target.original.kind !== 'absent' && target.original.bytes) return target.original.bytes.toString('utf8')
    throw new Error(`Cannot read "${target.relativePath}".`)
  }

  try {
    // The real paths are planned against the folder the writer holds, by its identity: a root that
    // was swapped between the writer's admission and this check is refused.
    resolvedRoot = (await getSafeRealPath(lexicalRoot)) ?? lexicalRoot
    if ((await workspaceRootIdentity(resolvedRoot)) !== writer.rootIdentity) {
      throw new Error('The workspace folder changed while the patch was being planned.')
    }
    for (const operation of options.operations) {
      // BL-1987: each operation's planning awaits the disk; a Stop meanwhile ends it here.
      stopIfStopped()
      if (operation.type === 'add') {
        const resolved = await resolve(operation.filePath)
        if (exists(resolved)) {
          throw new Error(`Cannot add file "${operation.filePath}" because it already exists; use \`*** Update File\` to change it.`)
        }
        const target = await targetFor(resolved, operation.filePath, false)
        if (!target) throw new Error(`Cannot add file "${operation.filePath}": the path is not a file.`)
        const content = operation.contentLines.length > 0 ? `${operation.contentLines.join('\n')}\n` : ''
        pending.set(resolved.absolutePath, content)
        steps.push({ kind: 'write', target, content })
        touchedPaths.add(resolved.relativePath)
        continue
      }

      if (operation.type === 'delete') {
        const resolved = await resolve(operation.filePath)
        if (!exists(resolved)) {
          throw new Error(`Cannot delete "${operation.filePath}" because it does not exist.`)
        }
        const target = await targetFor(resolved, operation.filePath, false)
        if (!target) throw new Error(`Cannot delete "${operation.filePath}" because it is not a file.`)
        pending.set(resolved.absolutePath, null)
        steps.push({ kind: 'remove', target })
        touchedPaths.add(resolved.relativePath)
        continue
      }

      const source = await resolve(operation.filePath)
      if (!exists(source)) {
        throw new Error(`Cannot update "${operation.filePath}" because it does not exist.`)
      }
      const sourceTarget = await targetFor(source, operation.filePath, true)
      if (!sourceTarget) throw new Error(`Cannot update "${operation.filePath}" because it is not a file.`)
      const originalContent = contentOf(sourceTarget)
      const nextContent =
        operation.hunks.length > 0
          ? applyManagedPatchHunks({
              content: originalContent,
              hunks: operation.hunks,
              filePath: operation.filePath
            })
          : originalContent

      if (operation.moveToPath) {
        const destination = await resolve(operation.moveToPath)
        if (exists(destination) && destination.absolutePath !== source.absolutePath) {
          throw new Error(
            `Cannot move "${operation.filePath}" to "${operation.moveToPath}" because destination already exists.`
          )
        }
        const destinationTarget = await targetFor(destination, operation.moveToPath, false)
        if (!destinationTarget) throw new Error(`Cannot move "${operation.filePath}" to "${operation.moveToPath}": the destination is not a file.`)
        pending.set(destination.absolutePath, nextContent)
        steps.push({ kind: 'write', target: destinationTarget, content: nextContent })
        if (destination.absolutePath !== source.absolutePath) {
          pending.set(source.absolutePath, null)
          steps.push({ kind: 'remove', target: sourceTarget })
        }
        touchedPaths.add(source.relativePath)
        touchedPaths.add(destination.relativePath)
        continue
      }

      pending.set(source.absolutePath, nextContent)
      steps.push({ kind: 'write', target: sourceTarget, content: nextContent })
      touchedPaths.add(source.relativePath)
    }
  } catch (error) {
    if (error instanceof ManagedApplyPatchStoppedError) throw error
    const reason = error instanceof Error && error.message ? error.message : 'Managed apply_patch could not be applied.'
    throw new Error(`${reason} ${MANAGED_PATCH_NOTHING_WRITTEN}`)
  }

  // BL-1987: the last moment a Stop can still mean "nothing written". Once the writes start they all
  // run (or roll back together): the patch is applied whole or not at all (BL-1916).
  stopIfStopped()

  // Only now write, in the order the operations name (a move writes its destination, then removes
  // its source), and put everything back if any step fails.
  const log: ManagedPatchWriteLog = { written: [], created: [], uncertain: [], createdFolders: [], asides: [] }
  /** Targets an earlier step moved aside: their name is vacant until a write makes a new file there. */
  const vacated = new Set<ManagedPatchTarget>()
  /**
   * Targets whose name a step refilled with a new file: every later write of them goes to that name,
   * never to what a link that stood there led to.
   */
  const refilled = new Set<ManagedPatchTarget>()
  for (const step of steps) {
    const firstStep = !log.written.includes(step.target)
    if (firstStep) log.written.push(step.target)
    try {
      if (step.kind === 'remove') {
        const name = managedPatchAsideName(step.target.entry)
        const parent = managedPatchParent(step.target.entry)
        const aside = parent ? `${parent}/${name}` : name
        await writer.rename(step.target.entry, aside, call)
        log.asides.push({ target: step.target, aside, absolutePath: path.join(path.dirname(step.target.absolutePath), name) })
        vacated.add(step.target)
        // BL-2022: a file this patch made and now moved aside is the aside's to undo, not the name's;
        // a rollback that unlinked the name for it as well could remove a file that appeared there since.
        log.created = log.created.filter((made) => made.target !== step.target)
        continue
      }
      await makeManagedPatchFolders(writer, step.target, log, { lexical: lexicalRoot, real: resolvedRoot })
      // The first write of a path that was not there creates it (`new`): a file that appeared since
      // the plan (or one name in another letter case) is never overwritten, nor removed on rollback.
      // A name an earlier step moved aside gets a new file at the name itself, never through the
      // link that stood there (a Delete then an Add of a link writes the name, not the link's target).
      const refills = vacated.has(step.target)
      const creates = refills || (step.target.original.kind === 'absent' && !log.created.some((made) => made.target === step.target))
      const writePath = refills || refilled.has(step.target) ? step.target.entry : step.target.content
      try {
        await writer.writeFile(writePath, step.content, { create: creates ? 'new' : 'replace' }, call)
      } catch (error) {
        // A new file is made when the helper opens it, before its bytes: one that failed later is the
        // patch's to remove; one whose helper went away may or may not be there.
        if (creates && error instanceof AnchoredWriteError && !refusedBeforeAnyByte(error)) {
          log.created.push({ target: step.target, path: writePath })
        } else if (creates && !(error instanceof AnchoredWriteError) && writer.failed) {
          log.uncertain.push({ target: step.target, path: writePath })
        }
        throw error
      }
      if (creates) log.created.push({ target: step.target, path: writePath })
      if (refills) refilled.add(step.target)
      vacated.delete(step.target)
    } catch (error) {
      // BL-2006: refused at the folders or at the name, the step touched nothing; when no earlier
      // step touched this target either, there is nothing of it to put back (a folder swapped for a
      // link would make putting it back fail too, and name it as left changed when it is not).
      if (firstStep && refusedBeforeAnyByte(error)) log.written.pop()
      const cause = describeAnchoredRefusal(error)
      const rollbackWriter = await writerForRollback(writer, lexicalRoot)
      const left = rollbackWriter
        ? await rollBackManagedPatch(rollbackWriter, log)
        : managedPatchLoggedPaths(log)
      if (rollbackWriter && rollbackWriter !== writer) {
        await rollbackWriter.close().catch((closeError) => console.error('[nativeTools] managed apply_patch rollback writer release', closeError))
      }
      const failed = `${step.kind === 'remove' ? 'Removing' : 'Writing'} "${step.target.relativePath}" failed (${cause})`
      if (left.length === 0) {
        throw new Error(`${failed}. Batshit put back every file the patch had changed, so nothing was written.`)
      }
      const names = left.map((entry) => path.relative(lexicalRoot, entry).split(path.sep).join('/') || entry)
      throw new ManagedApplyPatchPartialWriteError(
        `${failed}, and Batshit could not put back ${names.join(', ')}: ${left.length === 1 ? 'that path is' : 'those paths are'} left changed. Read ${left.length === 1 ? 'it' : 'them'} before you patch again.`,
        left
      )
    }
  }

  // The patch applied: the removed files go for good.
  const stranded: string[] = []
  for (const { aside, absolutePath } of log.asides) {
    await writer.unlink(aside, call).catch((error) => {
      if (fileErrorCode(error) !== 'ENOENT') stranded.push(absolutePath)
    })
  }
  const strandedNote = stranded.length
    ? ` Batshit could not remove its temporary ${stranded.length === 1 ? 'copy' : 'copies'} of removed files: ${stranded.map((entry) => path.relative(lexicalRoot, entry).split(path.sep).join('/')).join(', ')}.`
    : ''
  return {
    success: true,
    operationsApplied: options.operations.length,
    touchedPaths: Array.from(touchedPaths),
    message: `Managed apply_patch applied ${options.operations.length} operation(s).${strandedNote}`,
    ...(strandedNote ? { note: strandedNote.trim() } : {})
  }
}

// Rendering may unwrap shells for readable cards. Authorization always inspects the raw envelope.
function getPlanModeRawEnvelopeViolation(command: string): string | null {
  const operations = getPolicyInspectionCommandLines(command).flatMap(summarizeShellSimpleCommands)
  for (const operation of operations) {
    const program = operation.program ?? ''
    const executable = operation.commandWord ?? ''
    if (executable.includes('/') && !/^\/(?:usr\/)?bin\/[^/]+$/.test(executable)) {
      return 'Plan mode cannot trust a workspace executable with an inspection command name.'
    }
    const directInspection = ['pwd', 'ls', 'find', 'tree', 'cat', 'sed', 'head', 'tail', 'rg',
      'grep', 'diff', 'wc', 'stat', 'file', 'echo', 'printf', 'which', 'whereis', 'git', 'touch'].includes(program)
    const inPlaceEditor = (program === 'gsed' || /^perl(?:\d+(?:\.\d+)*)?$/.test(program)) && commandEditsInPlace(command)
    if (!directInspection && !inPlaceEditor) {
      return 'Plan mode requires a direct inspection command or Markdown editor; shell and process wrappers are blocked.'
    }
    for (const target of operation.outputRedirectTargets) {
      if (target === '/dev/null' || (target !== null && /^(?:&(?:\d+|-)|\/dev\/fd\/\d+)$/.test(target))) continue
      if (!target || operation.dynamic || !isMarkdownPath(target)) {
        return 'Plan mode requires every output file to be a literal Markdown path.'
      }
    }
  }
  return null
}

function isPlanModeAllowedCommand(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) return false

  const commandForPolicy = getPolicyInspectionCommand(trimmed)

  if (splitShellCommandSegments(commandForPolicy).length > 1) return false
  if (getPolicyInspectionCommandLines(trimmed).length > 1) return false

  if (isManagedApplyPatchCommand(trimmed)) return true
  if (getPlanModeRawEnvelopeViolation(trimmed)) return false
  if (getPlanModeInPlaceEditViolation(trimmed)) return false

  const mapping = mapBashCommandToRendererTool(trimmed)
  const mappedPath = resolveMappedPath(mapping)

  if (mapping.toolName === 'batshit_server_overwrite_file' || mapping.toolName === 'batshit_server_edit_file') {
    if (getReadOnlyShellSideEffectViolation(trimmed)) return false
    return isMarkdownPath(mappedPath)
  }

  if (getReadOnlyShellSideEffectViolation(trimmed)) return false

  if (SAFE_BASH_COMMAND_ALLOW_LIST.some((pattern) => pattern.test(trimmed))) {
    return true
  }

  const touchPath = extractTouchTargetPath(trimmed)
  if (touchPath && isMarkdownPath(touchPath)) return true

  return false
}

function isAgentModeAutoAllowedCommand(
  command: string,
  customAllowList?: string[] | null,
  options: { commandsAfterPatchRun?: boolean } = {}
): boolean {
  const trimmed = command.trim()
  if (!trimmed) return false

  // SA-126 item 2: where the command after a patch runs, the call always asks, before any allow
  // pattern: a pattern that matches the whole text (`apply_patch*`) would cover that command too.
  if (options.commandsAfterPatchRun === true && managedPatchAfterCommand(trimmed) !== null) return false

  const explicitlyAllowed = commandMatchesAnyPattern(trimmed, customAllowList)
  if (explicitlyAllowed) return true
  if (/\/dev\/(?:tcp|udp)\//i.test(trimmed)) return false
  // Unquoted heredoc bodies perform shell expansion even though they are data for the receiving
  // program. The inspection-line helper intentionally omits bodies, so ambiguous heredocs need
  // approval instead of hiding command/process substitution there.
  if (hasUnquotedHeredoc(trimmed)) return false
  if (getReadOnlyShellSideEffectViolation(trimmed)) return explicitlyAllowed
  // A patch alone is automatic. With commands after it (BL-1915: applied, the commands never run)
  // it still asks, as the whole command did before (Faye, 2026-10-20: no consent path changes).
  const managedPatch = parseManagedApplyPatchCommand(trimmed)
  if (managedPatch.kind === 'managed' && managedPatch.document && !managedPatch.notRun) return true

  const operations = getPolicyInspectionCommandLines(trimmed).flatMap((line) =>
    summarizeShellSimpleCommands(line)
  )
  if (operations.length === 0 || operations.some((operation) => operation.dynamic)) return false

  // Shell write targets can resolve through symlinks or shell-specific syntax outside the
  // workspace. Only managed apply_patch has Batshit's structural path checks; other shell writes
  // require approval (or an explicit user allow-list entry). Pure fd/null redirects are not files.
  if (commandEditsInPlace(trimmed)) return false

  const operationIsAutoAllowed = (operation: (typeof operations)[number]): boolean => {
    // An assignment-only operation changes how a later trusted basename resolves or behaves
    // (`PATH=/tmp; cat ...`). Parsed operations are never empty, so no-program is ambiguous.
    if (!operation.program) return false
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(operation.words[0] ?? '')) return false
    const commandWord = operation.words.find((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
    // A caller-controlled executable can borrow a trusted basename (`/tmp/cat`, `./git`).
    if (!commandWord || commandWord.includes('/') || commandWord !== operation.program) return false
    if (
      operation.outputRedirectTargets.some(
        (target) =>
          target === null ||
          !(
            target === '/dev/null' ||
            /^\/dev\/fd\/\d+$/.test(target) ||
            /^&(?:\d+|-)$/.test(target)
          )
      )
    ) return false
    if (getReadOnlyShellWordsViolation(operation.words, operation.program)) return false
    // A renderer mapping is presentation, not authority: `node -e '...' > out` maps as a file
    // write too. Grant only programs whose behavior is already constrained by the policy above.
    if (
      ['pwd', 'ls', 'find', 'tree', 'cat', 'sed', 'head', 'tail', 'rg', 'grep', 'diff', 'wc',
        'stat', 'file', 'echo', 'printf', 'which', 'whereis'].includes(operation.program)
    ) return true
    if (operation.program === 'git') {
      // Even ordinary inspection can run repo-configured helpers (for example core.fsmonitor or
      // external diff/textconv drivers). It remains available after approval or an explicit user
      // allow-list entry, but repo config is not a basis for automatic approval.
      return false
    }
    if (operation.program === 'set') return false
    if (operation.program === 'cd') return false
    if (operation.program === 'mkdir') return false
    return false
  }

  // A mapped renderer describes one card, not the authority of every operation in its shell
  // string. Once a command is composite, each operation must independently qualify.
  if (operations.length > 1) return operations.every(operationIsAutoAllowed)

  if (['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish'].includes(operations[0].program ?? '')) {
    return false
  }

  const mapped = mapBashCommandToRendererTool(trimmed)
  if (mapped.toolName === 'batshit_server_read_file') return operationIsAutoAllowed(operations[0])
  if (mapped.toolName === 'batshit_server_list_files') return operationIsAutoAllowed(operations[0])
  if (mapped.toolName === 'batshit_server_search_files') return operationIsAutoAllowed(operations[0])

  // Agent mode is project write-capable by default.
  // Workspace-root containment + hard safety rules still apply in nativeBashExecute.
  if (mapped.toolName === 'batshit_server_overwrite_file' || mapped.toolName === 'batshit_server_edit_file') {
    return operationIsAutoAllowed(operations[0])
  }

  if (
    operationIsAutoAllowed(operations[0]) &&
    SAFE_BASH_COMMAND_ALLOW_LIST.some((pattern) => pattern.test(trimmed))
  ) return true
  return false
}

async function providerHasRequiredApiKey(
  provider: NativeWebSearchProvider,
  userId?: string
): Promise<boolean> {
  const service = API_KEY_SERVICE_BY_WEB_SEARCH_PROVIDER[provider]
  if (!service) return true
  if (!userId) return false
  return await apiKeyService.exists(service, userId)
}

function providerMissingKeyReason(
  provider: NativeWebSearchProvider,
  userId?: string
): string | null {
  const service = API_KEY_SERVICE_BY_WEB_SEARCH_PROVIDER[provider]
  if (!service) return null
  if (!userId) {
    return `${provider} requires an API key and authenticated user context; falling back to DuckDuckGo.`
  }
  return `${provider} API key is not configured; falling back to DuckDuckGo.`
}

async function resolveWebSearchProvider(options: {
  requestedProvider?: unknown
  globalDefaultProvider: NativeWebSearchProvider
  userId?: string
}): Promise<WebSearchProviderResolution> {
  const requestedProvider = normalizeWebSearchProvider(options.requestedProvider)
  const agentDefaultProvider = null
  const adminDefaultProvider = options.globalDefaultProvider

  const preferredOrder: NativeWebSearchProvider[] = [
    ...(requestedProvider ? [requestedProvider] : []),
    ...(adminDefaultProvider ? [adminDefaultProvider] : []),
    'duckduckgo-html'
  ]

  const seen = new Set<NativeWebSearchProvider>()
  const candidates = preferredOrder.filter((provider) => {
    if (seen.has(provider)) return false
    seen.add(provider)
    return true
  })

  let fallbackReason: string | undefined
  for (const provider of candidates) {
    const available = await providerHasRequiredApiKey(provider, options.userId)
    if (available) {
      return {
        requestedProvider,
        agentDefaultProvider,
        adminDefaultProvider,
        resolvedProvider: provider,
        fallbackReason
      }
    }
    fallbackReason = providerMissingKeyReason(provider, options.userId) ?? fallbackReason
  }

  return {
    requestedProvider,
    agentDefaultProvider,
    adminDefaultProvider,
    resolvedProvider: 'duckduckgo-html',
    fallbackReason: fallbackReason ?? 'Falling back to DuckDuckGo.'
  }
}

function normalizeCountryCodeFromRegion(region: string): string | undefined {
  const normalized = region.trim().toLowerCase()
  if (!normalized) return undefined
  const country = normalized.split('-')[0]?.trim()
  if (!country || country.length < 2) return undefined
  return country.toUpperCase()
}

function truncateSnippet(value: unknown, maxChars = 420): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed) return ''
  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars)}…` : trimmed
}

function decodeDuckDuckGoUrl(rawHref: string): string {
  if (!rawHref) return ''

  try {
    const parsed = new URL(rawHref, 'https://duckduckgo.com')
    const redirected = parsed.searchParams.get('uddg')
    if (redirected) {
      return decodeURIComponent(redirected)
    }
    if (rawHref.startsWith('//')) {
      return `https:${rawHref}`
    }
    return parsed.toString()
  } catch {
    return rawHref
  }
}

export interface ResolvedNativeToolSettings {
  fetchZipEnabled: boolean
  dynamicMcpEnabled: boolean
  cliToolsEnabled: boolean
  artifactRuntimeEnabled: boolean
  batshitToolsEnabled: boolean
  webSearchEnabled: boolean
  bashEnabled: boolean
  executionBackend: NativeExecutionBackend
  automationBashAllowList: string[]
  automationBashDenyList: string[]
  agentBrowserEnabled: boolean
  bashTimeoutMs: number
  bashAccessMode: NativeBashAccessMode
  bashPolicyMode: LegacyNativeToolPolicyMode
  bashCommandAllowList: string[]
  bashNeverAllowList: string[]
  bashAgentApprovalCardsEnabled: boolean
}

export function resolveNativeToolSettings(providerSettings?: Record<string, any> | null): ResolvedNativeToolSettings {
  const settings = providerSettings && typeof providerSettings === 'object'
    ? providerSettings
    : {}
  const nested = settings.nativeTools && typeof settings.nativeTools === 'object'
    ? settings.nativeTools
    : settings.batshitNativeTools && typeof settings.batshitNativeTools === 'object'
      ? settings.batshitNativeTools
      : {}

  const getToggle = (...keys: string[]) => {
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(nested, key)) {
        const parsed = parseBoolean((nested as any)[key])
        if (parsed !== undefined) return parsed
      }
      if (Object.prototype.hasOwnProperty.call(settings, key)) {
        const parsed = parseBoolean((settings as any)[key])
        if (parsed !== undefined) return parsed
      }
    }
    return undefined
  }

  const bashTimeout = parseInteger(
    (nested as any).bashTimeoutMs ??
      (nested as any).nativeBashTimeoutMs ??
      (settings as any).nativeBashTimeoutMs
  )
  const bashAccessMode = normalizeBashAccessMode(
    (nested as any).bashAccessMode ??
      (nested as any).nativeBashAccessMode ??
      (nested as any).bashPolicyMode ??
      (settings as any).nativeBashPolicyMode ??
      (settings as any).bashPolicyMode
  )
  const bashCommandAllowList = normalizeCommandPatternList(
    (nested as any).bashCommandAllowList ??
      (nested as any).nativeBashCommandAllowList ??
      (settings as any).nativeBashCommandAllowList
  )
  const bashNeverAllowList = normalizeCommandPatternList(
    (nested as any).bashNeverAllowList ??
      (nested as any).nativeBashNeverAllowList ??
      (settings as any).nativeBashNeverAllowList
  )
  const executionBackend = normalizeNativeExecutionBackend(
    (nested as any).executionBackend ??
      (nested as any).nativeExecutionBackend ??
      (nested as any).bashExecutionBackend ??
      (nested as any).nativeBashExecutionBackend ??
      (settings as any).nativeExecutionBackend ??
      (settings as any).bashExecutionBackend
  )
  const resolvedExecutionBackend =
    executionBackend ??
    (bashAccessMode === 'dangerous'
      ? DEFAULT_NATIVE_BASH_BACKEND
      : getDefaultNativeExecutionBackend())
  const automationBashAllowList = normalizeCommandPatternList(
    (nested as any).automationBashAllowList ??
      (nested as any).nativeAutomationBashAllowList ??
      (settings as any).nativeAutomationBashAllowList
  )
  const automationBashDenyList = normalizeCommandPatternList(
    (nested as any).automationBashDenyList ??
      (nested as any).nativeAutomationBashDenyList ??
      (settings as any).nativeAutomationBashDenyList
  )
  const bashAgentApprovalCardsEnabled = nativeBashApprovalCardsEnabled(providerSettings)
  // SA-096: the six broker-relevant toggles are resolved by the shared util so the compile
  // the compile path reads agent settings exactly the way tool registration does.
  const brokerToggles = resolveBrokerToolToggles(providerSettings)
  const agentBrowserEnabled = brokerToggles.agentBrowserEnabled
  const mergedBashAllowList = mergeCommandPatternLists(
    bashCommandAllowList,
    agentBrowserEnabled ? AGENT_BROWSER_BASH_AUTO_ALLOW_PATTERNS : undefined
  )

  return {
    fetchZipEnabled: brokerToggles.fetchZipEnabled,
    dynamicMcpEnabled: brokerToggles.dynamicMcpEnabled,
    cliToolsEnabled: brokerToggles.cliToolsEnabled,
    artifactRuntimeEnabled: brokerToggles.artifactRuntimeEnabled,
    batshitToolsEnabled: brokerToggles.batshitToolsEnabled,
    webSearchEnabled: getToggle('webSearchEnabled', 'nativeWebSearchEnabled') ?? true,
    bashEnabled: getToggle('bashEnabled', 'nativeBashEnabled') ?? true,
    executionBackend: resolvedExecutionBackend,
    automationBashAllowList: automationBashAllowList ?? [],
    automationBashDenyList: automationBashDenyList ?? [],
    agentBrowserEnabled,
    bashTimeoutMs: clamp(
      bashTimeout ?? DEFAULT_BASH_TIMEOUT_MS,
      MIN_BASH_TIMEOUT_MS,
      MAX_BASH_TIMEOUT_MS
    ),
    bashAccessMode: bashAccessMode ?? DEFAULT_BASH_ACCESS_MODE,
    bashPolicyMode: toLegacyBashPolicyMode(bashAccessMode ?? DEFAULT_BASH_ACCESS_MODE),
    bashCommandAllowList: mergedBashAllowList ?? [],
    bashNeverAllowList: bashNeverAllowList ?? [],
    bashAgentApprovalCardsEnabled
  }
}

function getNestedNativeToolSettingsObject(
  providerSettings?: Record<string, any> | null
): Record<string, any> {
  const settings =
    providerSettings && typeof providerSettings === 'object' ? providerSettings : null
  if (!settings) return {}

  const nativeTools =
    settings.nativeTools && typeof settings.nativeTools === 'object' && !Array.isArray(settings.nativeTools)
      ? (settings.nativeTools as Record<string, any>)
      : settings.batshitNativeTools &&
          typeof settings.batshitNativeTools === 'object' &&
          !Array.isArray(settings.batshitNativeTools)
        ? (settings.batshitNativeTools as Record<string, any>)
        : null

  return nativeTools ? { ...nativeTools } : {}
}

function mergeSubagentNativeToolProviderSettings(
  primaryProviderSettings: Record<string, any> | null,
  subagentProviderSettings: Record<string, any> | null
): Record<string, any> | null {
  const baseSettings =
    primaryProviderSettings && typeof primaryProviderSettings === 'object'
      ? { ...primaryProviderSettings }
      : {}
  const mergedNativeTools = getNestedNativeToolSettingsObject(primaryProviderSettings)
  const subagentNativeTools = getNestedNativeToolSettingsObject(subagentProviderSettings)

  if (Object.keys(subagentNativeTools).length === 0) {
    return Object.keys(baseSettings).length > 0 ? baseSettings : null
  }

  for (const [key, value] of Object.entries(subagentNativeTools)) {
    if (SUBAGENT_NATIVE_TOOLS_BLOCKED_OVERRIDE_KEYS.has(key)) {
      continue
    }
    if (value === null || value === undefined || value === '') {
      delete mergedNativeTools[key]
      continue
    }
    mergedNativeTools[key] = value
  }

  if (Object.keys(mergedNativeTools).length > 0) {
    baseSettings.nativeTools = mergedNativeTools
  } else {
    delete baseSettings.nativeTools
  }

  return Object.keys(baseSettings).length > 0 ? baseSettings : null
}

async function resolveSessionProjectPath(sessionId?: string | null): Promise<string | null> {
  const normalized = typeof sessionId === 'string' ? sessionId.trim() : ''
  if (!normalized) return null
  const session = await redis.getSession(normalized).catch(() => null)
  const metadata =
    session?.metadata && typeof session.metadata === 'object' ? session.metadata : null
  const projectPath = typeof metadata?.projectPath === 'string' ? metadata.projectPath.trim() : ''
  return projectPath || null
}

const MAX_BASH_COMMAND_CHARS = 4_000
const MAX_MANAGED_APPLY_PATCH_COMMAND_CHARS = 200_000

function buildManagedApplyPatchPolicyScanText(command: string, payloadText = '[managed apply_patch payload]'): string {
  return managedApplyPatchPolicySource(command, payloadText)
}

/**
 * SA-126 item 2: what a managed patch runs after itself (`parseManagedApplyPatchCommand`'s
 * `afterPatch`: the `&&` part of its line and the lines after it), for a caller that runs it.
 */
function managedPatchAfterCommand(command: string): Readonly<{ command: string; tail: string }> | null {
  const parsed = parseManagedApplyPatchCommand(command)
  return parsed.kind === 'managed' && parsed.document && parsed.afterPatch ? parsed.afterPatch : null
}

/** A command after a patch as a reason or the model text shows it: its first line, clipped. */
function showAfterPatch(tail: string): string {
  const { firstLine, moreLines } = describeAfterPatchForApproval(tail)
  const shown = firstLine.length > 120 ? `${firstLine.slice(0, 119)}…` : firstLine
  return moreLines > 0 ? `\`${shown}\` (+${moreLines} more line${moreLines === 1 ? '' : 's'})` : `\`${shown}\``
}

/** A refusal's words when the command after a patch is what the rule refused (SA-126 item 2). */
function namingAfterPatchCommand(
  reason: string,
  afterPatch: Readonly<{ command: string; tail: string }> | null,
  refusesIt: (text: string) => boolean
): string {
  if (!afterPatch || !refusesIt(afterPatch.command)) return reason
  // Live proof (2026-10-21): a refusal that named only the command left the model unsure whether
  // the patch before it was written.
  return `${reason.replace(/\.$/, '')} (the command after the patch: ${showAfterPatch(afterPatch.tail)}). Nothing was written and nothing ran.`
}

function evaluateBashPolicy(
  command: string,
  mode: NativeBashAccessMode,
  neverAllowList?: string[],
  options: { commandsAfterPatchRun?: boolean } = {}
): NativeToolExecutionResult {
  const trimmed = command.trim()
  if (!trimmed) {
    return { success: false, blocked: true, reason: 'Command cannot be empty.' }
  }

  const managedPatchCommand = isManagedApplyPatchCommand(trimmed)
  const commandLengthLimit = managedPatchCommand
    ? MAX_MANAGED_APPLY_PATCH_COMMAND_CHARS
    : MAX_BASH_COMMAND_CHARS
  if (trimmed.length > commandLengthLimit) {
    // BL-1915: a refused heredoc write was resent as the same heredoc or a broken patch; the reason
    // says exactly how to send the file instead.
    return {
      success: false,
      blocked: true,
      reason: managedPatchCommand
        ? `Command is too long (${trimmed.length} characters; limit ${commandLengthLimit}). Split the patch into smaller patches, each sent on its own.`
        : `Command is too long (${trimmed.length} characters; limit ${commandLengthLimit}). To write a file, send it as \`apply_patch\` \`*** Add File\`, every line prefixed with \`+\`; do not resend the heredoc. A patch may be ${MAX_MANAGED_APPLY_PATCH_COMMAND_CHARS} characters long. Split any other work into smaller commands.`
    }
  }

  // SA-126 item 2: the command a patch runs after itself is a plain command, with the plain limit.
  const afterPatch = managedPatchCommand && options.commandsAfterPatchRun === true ? managedPatchAfterCommand(trimmed) : null
  if (afterPatch !== null && afterPatch.command.length > MAX_BASH_COMMAND_CHARS) {
    return {
      success: false,
      blocked: true,
      reason: `The command after the patch is too long (${afterPatch.command.length} characters; limit ${MAX_BASH_COMMAND_CHARS}). Nothing was written and nothing ran.`
    }
  }

  const policyScanText = managedPatchCommand
    ? buildManagedApplyPatchPolicyScanText(trimmed)
    : trimmed

  for (const rule of DANGEROUS_BASH_RULES) {
    if (rule.pattern.test(policyScanText)) {
      return { success: false, blocked: true, reason: namingAfterPatchCommand(rule.reason, afterPatch, (text) => rule.pattern.test(text)) }
    }
  }

  const pythonSafetyViolation = getPythonSafetyViolationReason(policyScanText)
  if (pythonSafetyViolation) {
    return {
      success: false,
      blocked: true,
      reason: namingAfterPatchCommand(pythonSafetyViolation, afterPatch, (text) => getPythonSafetyViolationReason(text) !== null)
    }
  }

  if (commandMatchesAnyDenyPattern(trimmed, neverAllowList)) {
    return {
      success: false,
      blocked: true,
      reason: namingAfterPatchCommand('Blocked by your bash Never Allow list.', afterPatch, (text) => commandMatchesAnyDenyPattern(text, neverAllowList))
    }
  }

  if (mode === 'plan') {
    const commandForPolicy = getPolicyInspectionCommand(trimmed)
    const commandLinesForPolicy = getPolicyInspectionCommandLines(trimmed)

    if (splitShellCommandSegments(commandForPolicy).length > 1) {
      return {
        success: false,
        blocked: true,
        reason: namingAfterPatchCommand('Command chaining is blocked in Plan mode.', afterPatch, () => true)
      }
    }

    if (commandLinesForPolicy.length > 1) {
      return {
        success: false,
        blocked: true,
        reason: namingAfterPatchCommand('Multiple shell command lines are blocked in Plan mode.', afterPatch, () => true)
      }
    }

    const markdownWriteCommand =
      isManagedApplyPatchCommand(trimmed) || isPlanModeMarkdownWriteCommand(trimmed)
    const quotedHeredocMarkdownWrite = markdownWriteCommand && usesQuotedHeredoc(trimmed)

    if ((trimmed.includes('$(') || trimmed.includes('`')) && !quotedHeredocMarkdownWrite) {
      return {
        success: false,
        blocked: true,
        reason: 'Shell substitutions are blocked in Plan mode.'
      }
    }

    const inPlaceEditViolation = getPlanModeInPlaceEditViolation(trimmed)
    if (inPlaceEditViolation) {
      return {
        success: false,
        blocked: true,
        reason: inPlaceEditViolation
      }
    }

    const sideEffectViolation = getReadOnlyShellSideEffectViolation(trimmed)
    if (sideEffectViolation) {
      return {
        success: false,
        blocked: true,
        reason: sideEffectViolation
      }
    }

    if (!isPlanModeAllowedCommand(trimmed)) {
      return {
        success: false,
        blocked: true,
        reason:
          'Plan mode only allows inspection/search commands plus markdown (.md) write/edit operations.'
      }
    }
  }

  return { success: true }
}

async function getSafeRealPath(targetPath: string): Promise<string | null> {
  try {
    return await realpath(targetPath)
  } catch {
    return null
  }
}

function isPathWithinRoot(candidatePath: string, rootPath: string): boolean {
  const normalizedRoot = rootPath.endsWith(path.sep) ? rootPath : `${rootPath}${path.sep}`
  return candidatePath === rootPath || candidatePath.startsWith(normalizedRoot)
}

async function resolveBashWorkingDirectory(options: {
  requestedCwd?: string | null
  workspaceRoot?: string | null
}): Promise<{ cwd: string } | { blocked: true; reason: string }> {
  const requested = typeof options.requestedCwd === 'string' ? options.requestedCwd.trim() : ''
  const configuredRoot = typeof options.workspaceRoot === 'string' ? options.workspaceRoot.trim() : ''
  if (!configuredRoot) {
    return {
      blocked: true,
      reason: 'No bash workspace root is configured.'
    }
  }
  const unresolvedRoot = configuredRoot
  const resolvedRoot = path.resolve(unresolvedRoot)
  const realRoot = (await getSafeRealPath(resolvedRoot)) ?? resolvedRoot

  const unresolvedCwd = !requested
    ? realRoot
    : path.isAbsolute(requested)
      ? path.resolve(requested)
      : path.resolve(realRoot, requested)
  const realCwd = (await getSafeRealPath(unresolvedCwd)) ?? unresolvedCwd

  if (!isPathWithinRoot(realCwd, realRoot)) {
    return {
      blocked: true,
      reason:
        `Requested cwd "${requested || unresolvedCwd}" resolves to "${realCwd}", ` +
        `which is outside allowed workspace root "${realRoot}".`
    }
  }

  return { cwd: realCwd }
}

/**
 * The folder a managed patch runs in after `cd <folder>` (BL-244): the folder is resolved against
 * the command's own working folder the way a shell would, then through the same realpath and
 * workspace-root check as a requested cwd, and it must exist as a folder.
 */
async function resolveManagedApplyPatchFolder(options: {
  cdPath: string
  cwd: string
  workspaceRoot: string
}): Promise<
  { cwd: string } | { blocked: boolean; errorCode: 'POLICY_BLOCKED' | 'INVALID_INPUT'; reason: string }
> {
  // BL-254: `resolveBashWorkingDirectory` trims what it is given, so a folder named with a space at
  // either end would resolve to its trimmed sibling. The parser refuses such names; so does this.
  if (!options.cdPath || options.cdPath !== options.cdPath.trim()) {
    return {
      blocked: false,
      errorCode: 'INVALID_INPUT',
      reason: `The folder in \`cd ${options.cdPath}\` has spaces at one end, so the patch was not applied.`
    }
  }
  const target = path.resolve(options.cwd, options.cdPath)
  // Cooper's second review: resolving can bring such a space to the end of the path (`app /` and
  // `app /.` both resolve to `…/app `), and the trim below would then land in the sibling `app`.
  if (target !== target.trim()) {
    return {
      blocked: false,
      errorCode: 'INVALID_INPUT',
      reason: `The folder in \`cd ${options.cdPath}\` has spaces at one end, so the patch was not applied.`
    }
  }
  const resolution = await resolveBashWorkingDirectory({
    requestedCwd: target,
    workspaceRoot: options.workspaceRoot
  })
  if ('blocked' in resolution) {
    return {
      blocked: true,
      errorCode: 'POLICY_BLOCKED',
      reason: `The folder in \`cd ${options.cdPath}\` is outside the workspace, so the patch was not applied. ${resolution.reason}`
    }
  }
  const folder = await stat(resolution.cwd).catch(() => null)
  if (!folder?.isDirectory()) {
    return {
      blocked: false,
      errorCode: 'INVALID_INPUT',
      reason: `The folder in \`cd ${options.cdPath}\` does not exist (${resolution.cwd}), so the patch was not applied.`
    }
  }
  return { cwd: resolution.cwd }
}

type CommandRunResult = {
  command: string
  /** The system shell actually selected for a local command; absent for non-shell runners. */
  shell?: string
  stdout: string
  stderr: string
  exitCode: number | null
  signal: NodeJS.Signals | null
  timedOut: boolean
  durationMs: number
  truncated: boolean
  /** Ended by the model run's abort signal (a Stop), not by itself or the timeout. */
  stopped?: boolean
  /** A Stop reached it before it started: it never ran (`stoppedBeforeStartRun`). */
  neverStarted?: boolean
}

/**
 * The words of a stopped command's result, which become its stored step's words (without them a
 * stopped command read "Tool execution failed."). The bash tool and Agent Browser say the same.
 */
const STOPPED_COMMAND_REASON = 'The command was stopped.'
/**
 * BL-1987: a managed patch the Stop reached before its first write (before it started, or while
 * its paths were resolved, its files read and the new contents computed). Nothing changed, so the
 * result says so, and the card stays "Edit Not Applied" (`shellCommandCutFields` skips a patch).
 */
const STOPPED_PATCH_BEFORE_WRITE_REASON = 'The command was stopped before the patch wrote anything: no file changed.'
const STOPPED_PATCH_TAIL_NOT_RUN = ' The commands after the patch did not run.'

/**
 * What a bash tool tells the model about leaving a program running (Agent Docs, 2026-09-18): the
 * command must end, and a Stop or timeout of it ends what it started too (`commandEnd.ts`; since
 * Josh's trim of 2026-10-23 that is one clause, without the managed-group mechanics). Every reply
 * removes the chat's sandboxes when it ends, which is the sandbox limit. The API
 * lane's `native_bash_execute` says it (the managed CLI helper's copy went with that helper in
 * SA-139 R5).
 */
export const NATIVE_BASH_STOP_GUIDANCE =
  'To leave a program running, start it in the background with its output in a file (`cmd > log 2>&1 &`) and let the command end; a Stop or timeout of that command ends it too. In a sandbox it lasts at most until this reply ends.'

/**
 * What a bash tool tells the model about the managed `apply_patch` (BL-244, 2026-09-25): it is
 * built in, so a `which` probe finds nothing and must not be the model's test, and it must be
 * the whole command (`parseManagedApplyPatchCommand`). In SA-126 B0 agents probed for it 37 times
 * in 32 chats and lost 39 patches to `cd <folder> && apply_patch` before that form was accepted.
 * The API lane's `native_bash_execute` says it (the managed CLI helper's copy went with that
 * helper in SA-139 R5).
 * BL-1915 (2026-10-21): on Claude Opus 5.5 in SA-126 Set 10, file writes the model had to resend
 * were 14 percent of Batshit's output (a heredoc over 4,000 characters refused, then resent as a
 * patch; Add File lines without `+`), so the text says how to write a large file the first time.
 * SA-126 item 2 (2026-10-21): the API lane runs one command joined to the `apply_patch` line by
 * `&&` after the whole patch applied, so its text says how; where such a call can never run, the
 * separate-call text below keeps the separate-call sentence. Both share every other sentence.
 * Josh (2026-10-23): the description was 1,811 characters (Pi's Bash tool, 248) and said nothing about
 * small diffs. It now says how to send a patch, to keep each change small (as Pi steers its edit
 * tool), and how to write a long file; the rare refusals (`||` after a patch, a heredoc of its own,
 * the patch size limit) are said by the refusal when they happen. "Just enough unchanged lines to
 * match only one place" leans on BL-2156: a hunk that matches more than once is placed only when
 * its `@@` lines pick one match, and is refused otherwise. The sentence says apply_patch is built
 * in, not "edit files with it": with typed file tools on, the prompt prefers `edit_file` for one file.
 */
const APPLY_PATCH_GUIDANCE_HOW =
  "apply_patch is built in (not a program on the PATH): send `apply_patch <<'PATCH'`, the patch from `*** Begin Patch` to `*** End Patch`, then `PATCH`. "
/**
 * Josh (2026-10-23): small changes, small diffs. Josh (2026-11-05, SA-126 marathon pilot): "Keep
 * each change small" first read as "make small patches" (DeepSeek: 157 of 250 patches one hunk,
 * 43 patches of the file it had just patched), so the text leads with one patch for the planned
 * changes and keeps the precision rule for each change in it.
 */
const APPLY_PATCH_GUIDANCE_PRECISE =
  'Put all the changes you have planned into one patch, even across several files. Keep each change precise: only the lines that change, with just enough unchanged lines around them to match one place. Never rewrite a whole file to change a few lines. '
const APPLY_PATCH_GUIDANCE_SIZE =
  'To create a file, use `*** Add File: <path>` with every line, blank lines included, starting with `+`. A plain command over 4,000 characters is refused, so write a long file this way.'
/** SA-126 item 2: the API lane's sentence about commands after the patch (`readAfterPatch`). */
export const NATIVE_BASH_AFTER_PATCH_GUIDANCE =
  "To test after it, add `&& npm test` on the apply_patch line (`apply_patch <<'PATCH' && npm test`). "
export const NATIVE_BASH_APPLY_PATCH_GUIDANCE =
  APPLY_PATCH_GUIDANCE_HOW + NATIVE_BASH_AFTER_PATCH_GUIDANCE + APPLY_PATCH_GUIDANCE_PRECISE + APPLY_PATCH_GUIDANCE_SIZE
/**
 * The text where commands after a patch never run: the API lane's own Bash tool
 * where such a call can never be approved (deep review of SA-126 item 2: Plan mode, Agent mode
 * with no approval card, a group chat), so the model is not told to send what is always refused.
 */
export const NATIVE_BASH_APPLY_PATCH_GUIDANCE_SEPARATE_CALL =
  APPLY_PATCH_GUIDANCE_HOW + 'Run anything else, such as tests, in a separate call. ' + APPLY_PATCH_GUIDANCE_PRECISE + APPLY_PATCH_GUIDANCE_SIZE

/**
 * BL-1915: the line a managed patch's result adds for the commands written after the patch, which
 * Batshit never runs (`parseManagedApplyPatchCommand`'s `notRun`). Empty when there are none.
 * SA-126 item 2: where commands after a patch do run (`afterPatchRuns`), the line says which ones
 * would have, and never suggests sending the patch again: it applied (Faye, 2026-10-21).
 */
function describeManagedPatchNotRun(
  notRun: string[],
  afterPatchRuns = false,
  reason: AfterPatchNotRunReason = 'grammar'
): string {
  if (notRun.length === 0) return ''
  const one = notRun.length === 1
  const send = `the patch applied, so send ${one ? 'that command' : 'those commands'} on ${one ? 'its' : 'their'} own.`
  const named = `Not run: ${notRun.map((command) => `\`${command}\``).join(', ')}.`
  if (!afterPatchRuns) {
    return `${named} Batshit applies a patch by itself and runs nothing after it in the same command; send ${one ? 'that command' : 'those commands'} on ${one ? 'its' : 'their'} own.`
  }
  // Deep review of SA-126 item 2: the line says the real reason, never one that is not so.
  if (reason === 'quoted-patch') {
    return `${named} Batshit runs commands after a patch only when the patch is a heredoc (\`apply_patch <<'PATCH'\`); ${send}`
  }
  if (reason === 'agent-browser') {
    return `${named} Batshit does not run an Agent Browser command after a patch; ${send}`
  }
  if (reason === 'or-after-patch') {
    // Review of item 2b: nothing after the patch ran, the lines after `PATCH` included.
    return `${named} A command after \`||\` right after the patch runs, in a shell, only when the patch fails, and this patch applied, so nothing after the patch ran; send any you still need on their own.`
  }
  return `${named} After a patch Batshit runs the commands that follow it as plain shell text, except a background \`&\`, a heredoc of their own, a \`\\\` that joins the apply_patch line to the patch, or a chain left open, and here one has one of those; ${send}`
}

export const NATIVE_BASH_SHELL_GUIDANCE = 'Local commands use zsh when installed, else bash. '

/** A command a Stop reached before it started: it never ran. */
function stoppedBeforeStartRun(command: string): CommandRunResult {
  return {
    command,
    stdout: '',
    stderr: '',
    exitCode: null,
    signal: null,
    timedOut: false,
    durationMs: 0,
    truncated: false,
    stopped: true,
    neverStarted: true
  }
}

async function runProcessCommand(options: {
  command: string
  args: string[]
  cwd: string
  timeoutMs: number
  maxOutputChars: number
  env?: Record<string, string>
  /** Only the server-owned sbx adapter retains its existing host launch environment. */
  trustedHostAdapter?: boolean
  abortSignal?: AbortSignal
  /**
   * The local shell (2026-09-18): the command leads its own process group, so a Stop or timeout
   * ends everything it started (`commandEnd.ts`).
   */
  captureModelOutput?: boolean
  ownProcessGroup?: boolean
  ownerPin?: HostCommandPin
  sessionId?: string | null
  messageId?: string | null
  /** A sandbox command: what a Stop or timeout also ends inside the sandbox (`commandEnd.ts`). */
  endInside?: () => Promise<void>
}): Promise<CommandRunResult> {
  const start = Date.now()
  const envOverrides = options.env ?? {}
  const childEnv = { ...process.env, ...envOverrides }
  const finalEnv = options.trustedHostAdapter
    ? stripHostOperatorAuthorityFromChildEnv(childEnv)
    : stripNativeCommandAuthorityFromChildEnv(childEnv)
  const commandText = `${options.command} ${options.args.join(' ')}`.trim()
  const abortSignal = options.abortSignal

  if (abortSignal?.aborted) return stoppedBeforeStartRun(commandText)

  return await new Promise((resolve, reject) => {
    const ownGroup = options.ownProcessGroup === true && process.platform !== 'win32'
    const child = ownGroup
      ? spawnOwnedCommandGroup(options.command, options.args, {
          cwd: options.cwd, env: finalEnv,
          ownerPin: options.ownerPin,
          sessionId: options.sessionId,
          messageId: options.messageId
        })
      : spawn(options.command, options.args, {
      cwd: options.cwd,
      env: finalEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: ownGroup
    })

    const modelCapture = options.captureModelOutput ? createCommandModelCapture() : null
    const stdout = limitedOutput(options.maxOutputChars)
    const stderr = limitedOutput(options.maxOutputChars)
    let outputIncomplete = false
    let timedOut = false
    let stopped = false
    let settled = false
    let ending = false
    let endedInside = true
    let closed: { exitCode: number | null; signal: NodeJS.Signals | null } | null = null

    child.stdout.on('data', (chunk) => { stdout.append(String(chunk)); modelCapture?.appendStdout(chunk) })
    child.stderr.on('data', (chunk) => { stderr.append(String(chunk)); modelCapture?.appendStderr(chunk) })

    // The run is over once its output has closed and, for a Stop or timeout, once what it
    // started inside its sandbox has been ended too.
    const settle = () => {
      if (settled || !closed || !endedInside) return
      settled = true
      clearTimeout(timer)
      abortSignal?.removeEventListener('abort', onAbort)
      const result: CommandRunResult = {
        command: commandText,
        stdout: stdout.text,
        stderr: `${outputIncomplete ? '[Remaining command pipe output was not kept after the command ended.]\n' : ''}${stderr.text}`,
        exitCode: closed.exitCode,
        signal: closed.signal,
        timedOut,
        durationMs: Date.now() - start,
        truncated: stdout.cut || stderr.cut || outputIncomplete,
        ...(stopped ? { stopped: true } : {})
      }
      resolve(modelCapture ? attachCommandModelCapture(result, modelCapture.finish({ ...result, outputIncomplete })) : result)
    }

    // A Stop and a timeout end a command the same way (2026-09-18, `commandEnd.ts`): SIGTERM and
    // then SIGKILL to its process group (a program it started in the background went on running
    // before, and a timeout waited for any program that held the command's output), and its end
    // inside a sandbox. A program that escaped the group may still hold the output; after the
    // SIGKILL it is no longer read.
    const end = () => {
      if (ending || settled) return
      ending = true
      endCommandProcess(child, {
        ownGroup,
        afterKill: () => {
          outputIncomplete = !child.stdout.readableEnded || !child.stderr.readableEnded
          child.stdout.destroy()
          child.stderr.destroy()
        }
      })
      if (options.endInside) {
        endedInside = false
        void options
          .endInside()
          .catch((error) => {
            console.warn('[Native Tools] Ending a command inside its sandbox failed:', error)
          })
          .finally(() => {
            endedInside = true
            settle()
          })
      }
    }

    const timer = setTimeout(() => {
      timedOut = true
      end()
    }, options.timeoutMs)

    const onAbort = () => {
      if (settled) return
      stopped = true
      end()
    }
    abortSignal?.addEventListener('abort', onAbort, { once: true })
    if (abortSignal?.aborted) onAbort()

    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      abortSignal?.removeEventListener('abort', onAbort)
      reject(error)
    })

    child.on('close', (exitCode, signal) => {
      closed = { exitCode, signal }
      settle()
    })
  })
}

async function fetchDockerSandboxOperatorJson<TPayload = Record<string, any>>(
  pathname: string,
  init: RequestInit = {},
  timeoutMs?: number
): Promise<
  | { ok: true; statusCode: number; payload: TPayload }
  | { ok: false; statusCode: number; payload: Record<string, any> | null; reason: string }
> {
  const config = resolveDockerSandboxOperatorConfig()
  if (!config.ok) {
    return {
      ok: false,
      statusCode: 0,
      payload: null,
      reason: config.reason
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? config.timeoutMs)
  // The caller's own signal (a Stop) ends the request too.
  const callerSignal = init.signal ?? null
  const forwardCallerAbort = () => controller.abort()
  if (callerSignal?.aborted) controller.abort()
  else callerSignal?.addEventListener('abort', forwardCallerAbort, { once: true })

  try {
    // BL-368: an updated app may meet an operator left running by an older
    // checkout, including when Compose was started without our launcher.
    const health = await fetch(`${config.url}/health`, {
      headers: { accept: 'application/json', authorization: `Bearer ${config.token}` },
      signal: controller.signal
    })
    const healthPayload = await health.json().catch(() => null)
    if (!health.ok || !Number.isInteger(healthPayload?.sandboxRevision) || healthPayload.sandboxRevision < 13) {
      return {
        ok: false,
        statusCode: health.status,
        payload: null,
        reason: 'Docker Sandbox operator must be updated to revision 13 or later. Run start-docker again to update its workspace admission and sandbox protection.'
      }
    }
    const response = await fetch(`${config.url}${pathname}`, {
      ...init,
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${config.token}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {})
      },
      signal: controller.signal
    })
    const payload = (await response.json().catch(() => null)) as Record<string, any> | null
    if (!response.ok || payload?.ok === false) {
      return {
        ok: false,
        statusCode: response.status,
        payload,
        reason:
          typeof payload?.error === 'string'
            ? payload.error
            : `Docker Sandbox operator returned HTTP ${response.status}.`
      }
    }
    return {
      ok: true,
      statusCode: response.status,
      payload: (payload ?? {}) as TPayload
    }
  } catch (error) {
    const isAbort = error instanceof DOMException && error.name === 'AbortError'
    return {
      ok: false,
      statusCode: 0,
      payload: null,
      reason: isAbort
        ? callerSignal?.aborted
          ? 'Docker Sandbox operator request was stopped.'
          : 'Docker Sandbox operator request timed out.'
        : error instanceof Error
          ? `Docker Sandbox operator is unreachable: ${error.message}`
          : 'Docker Sandbox operator is unreachable.'
    }
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', forwardCallerAbort)
  }
}

/** Container-only typed preflight; expected roots compare configuration, never select authority. */
async function admitTypedDockerWorkspace(realRoot: string, realCwd: string, signal?: AbortSignal | null): Promise<void> {
  const containerRoot = typedContainerWorkspaceRoot()
  const configuredHostRoot = typedHostWorkspaceRoot()
  if (!containerizedDockerSandboxOperatorEnabled() || containerizedDockerSandboxLocalCliExplicitlyAllowed()) {
    throw new Error('Typed file tools with Docker Sandbox require the normal host operator.')
  }
  const config = resolveDockerSandboxOperatorConfig()
  if (!config.ok) throw new Error(config.reason)
  const result = await fetchDockerSandboxOperatorJson('/v1/sandbox/workspace/admit', {
    method: 'POST', signal,
    body: JSON.stringify({ v: 1, workspaceRoot: realRoot, cwd: realCwd, expectedContainerRoot: containerRoot, expectedHostRoot: configuredHostRoot })
  }, Math.min(config.timeoutMs, 60_000))
  if (!result.ok) throw new Error(result.reason)
  const value = result.payload
  const keys = ['ok', 'admitted', 'v', 'hostPlatform', 'requestedWorkspaceRoot', 'requestedCwd', 'containerRoot', 'configuredHostRoot', 'hostRoot', 'hostWorkspaceRoot', 'hostCwd']
  const exactShape = value && typeof value === 'object' && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
  const canonical = (candidate: unknown): candidate is string => typeof candidate === 'string' && !candidate.includes('\0') && path.posix.isAbsolute(candidate) && path.posix.normalize(candidate) === candidate
  if (!exactShape || value.ok !== true || value.admitted !== true || value.v !== 1 || value.hostPlatform !== 'darwin' ||
      value.requestedWorkspaceRoot !== realRoot || value.requestedCwd !== realCwd ||
      value.containerRoot !== containerRoot || value.configuredHostRoot !== configuredHostRoot ||
      !canonical(value.hostRoot) || !canonical(value.hostWorkspaceRoot) || !canonical(value.hostCwd) ||
      value.hostWorkspaceRoot !== path.posix.resolve(value.hostRoot, path.posix.relative(containerRoot, realRoot)) ||
      value.hostCwd !== path.posix.resolve(value.hostRoot, path.posix.relative(containerRoot, realCwd))) {
    throw new Error('Docker Sandbox operator did not confirm this exact app workspace mapping and protected-root admission.')
  }
}

function normalizeOperatorCommandRun(input: Record<string, any> | null | undefined): CommandRunResult {
  const run = input && typeof input === 'object' ? input : {}
  return {
    command: typeof run.command === 'string' ? run.command : 'Docker Sandbox operator execute',
    stdout: `${run.truncated === true ? '[The Docker host operator cut this command output. The rest was not kept. Run the command again for a smaller part.]\n' : ''}${typeof run.stdout === 'string' ? run.stdout : ''}`,
    stderr: typeof run.stderr === 'string' ? run.stderr : '',
    exitCode: typeof run.exitCode === 'number' ? run.exitCode : null,
    signal: typeof run.signal === 'string' ? (run.signal as NodeJS.Signals) : null,
    timedOut: run.timedOut === true,
    durationMs: typeof run.durationMs === 'number' ? run.durationMs : 0,
    truncated: run.truncated === true
  }
}

async function getDockerSandboxOperatorBackendStatus(): Promise<{
  available: boolean
  supported: boolean
  dockerUnsupported: boolean
  containerized: boolean
  backend: 'docker_sandbox'
  policy: typeof DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT
  version: string | null
  cli: DockerSandboxCliKind | null
  reason: string | null
}> {
  const result = await fetchDockerSandboxOperatorJson('/v1/sandbox/status')
  if (!result.ok) {
    return {
      available: false,
      supported: true,
      dockerUnsupported: false,
      containerized: isBatshitContainerizedRuntime(),
      backend: 'docker_sandbox',
      policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
      version: null,
      cli: null,
      reason: result.reason
    }
  }

  const payload = result.payload as Record<string, any>
  const cli: DockerSandboxCliKind | null = payload.cli === 'sbx' ? 'sbx' : null
  const available = payload.available !== false
  return {
    available,
    supported: payload.supported !== false,
    dockerUnsupported: false,
    containerized: true,
    backend: 'docker_sandbox',
    policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
    version: typeof payload.version === 'string' ? payload.version : null,
    cli,
    reason: available
      ? null
      : typeof payload.reason === 'string'
        ? payload.reason
        : 'Docker Sandbox operator is unavailable.'
  }
}

async function recoverDockerSandboxViaOperator(options: {
  userId?: string
  workspaceRoot: string
}): Promise<{
  success: boolean
  recovered: boolean
  backend: 'docker_sandbox'
  sandboxName: string | null
  workspaceRoot: string | null
  workspaceSource: 'explicit' | 'preferences' | 'fallback' | null
  policy: typeof DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT
  status: Awaited<ReturnType<typeof getSandboxBackendStatus>>
  error?: {
    code: NativeAutomationErrorCode
    message: string
  }
}> {
  const result = await fetchDockerSandboxOperatorJson(
    '/v1/sandbox/recover',
    {
      method: 'POST',
      body: JSON.stringify({
        userId: options.userId ?? null,
        workspaceRoot: options.workspaceRoot
      })
    },
    120_000
  )

  const status = await getSandboxBackendStatus()
  if (!result.ok) {
    return {
      success: false,
      recovered: false,
      backend: 'docker_sandbox',
      sandboxName: null,
      workspaceRoot: options.workspaceRoot,
      workspaceSource: 'explicit',
      policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
      status,
      error: {
        code: 'SANDBOX_UNAVAILABLE',
        message: result.reason
      }
    }
  }

  const payload = result.payload as Record<string, any>
  return {
    success: payload.success !== false,
    recovered: payload.recovered !== false,
    backend: 'docker_sandbox',
    sandboxName: typeof payload.sandboxName === 'string' ? payload.sandboxName : null,
    workspaceRoot: typeof payload.workspaceRoot === 'string' ? payload.workspaceRoot : options.workspaceRoot,
    workspaceSource: 'explicit',
    policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
    status,
    ...(payload.success === false
      ? {
          error: {
            code: 'SANDBOX_UNAVAILABLE' as NativeAutomationErrorCode,
            message:
              typeof payload.error === 'string'
                ? payload.error
                : 'Docker Sandbox operator recovery failed.'
          }
        }
      : {})
  }
}

async function executeDockerSandboxViaOperator(options: {
  userId?: string
  sessionId?: string
  workspaceRoot: string
  cwd: string
  command: string
  timeoutMs: number
  maxOutputChars?: number
  env?: Record<string, string>
  abortSignal?: AbortSignal
}): Promise<
  | { ok: true; run: CommandRunResult; sandboxName: string }
  | { ok: false; code: NativeAutomationErrorCode; reason: string; sandboxName?: string }
> {
  const result = await fetchDockerSandboxOperatorJson(
    '/v1/sandbox/execute',
    {
      method: 'POST',
      body: JSON.stringify({
        userId: options.userId ?? null,
        sessionId: options.sessionId ?? null,
        workspaceRoot: options.workspaceRoot,
        cwd: options.cwd,
        command: options.command,
        timeoutMs: options.timeoutMs,
        maxOutputChars: options.maxOutputChars ?? MAX_BASH_OUTPUT_CHARS,
        env: options.env ?? {}
      }),
      signal: options.abortSignal
    },
    options.timeoutMs + 10_000
  )

  // The reply stops here. The operator's command ends with the chat's sandbox, which the run-end
  // sweep removes.
  if (!result.ok && options.abortSignal?.aborted) {
    return { ok: true, run: stoppedBeforeStartRun(options.command), sandboxName: '' }
  }

  if (!result.ok) {
    return {
      ok: false,
      code: 'SANDBOX_UNAVAILABLE',
      reason: result.reason
    }
  }

  const payload = result.payload as Record<string, any>
  return {
    ok: true,
    run: normalizeOperatorCommandRun(payload.run as Record<string, any> | null),
    sandboxName: typeof payload.sandboxName === 'string' ? payload.sandboxName : ''
  }
}

async function cleanupDockerSandboxesForSessionViaOperator(sessionId: string): Promise<string[]> {
  const result = await fetchDockerSandboxOperatorJson('/v1/sandbox/cleanup', {
    method: 'POST',
    body: JSON.stringify({ sessionId })
  })
  if (!result.ok) return [result.reason]
  const payload = result.payload as Record<string, any>
  return Array.isArray(payload.warnings)
    ? payload.warnings.filter((warning: unknown): warning is string => typeof warning === 'string')
    : []
}

// Every host `sbx` call goes through here, so a missing CLI surfaces as one clear reason, and a
// call that starts Docker's sbx daemon is recorded so quitting Batshit stops it (BL-61).
async function runSbx(
  args: string[],
  options: {
    timeoutMs: number
    maxOutputChars?: number
    abortSignal?: AbortSignal
    captureModelOutput?: boolean
    endInside?: () => Promise<void>
  }
): Promise<CommandRunResult> {
  const callStartedAt = Date.now()
  const run = await runSbxCommand(args, options)
  // Output is kept from its start, so the daemon's first line always survives a long output.
  if (sbxCallStartedDaemon(run.stderr, run.stdout)) {
    await recordSbxDaemonStart(callStartedAt, Date.now()).catch((error) => {
      console.warn('[Native Tools] Could not record the sbx daemon this call started:', error)
    })
  }
  return run
}

async function runSbxCommand(
  args: string[],
  options: {
    timeoutMs: number
    maxOutputChars?: number
    abortSignal?: AbortSignal
    captureModelOutput?: boolean
    endInside?: () => Promise<void>
  }
): Promise<CommandRunResult> {
  return await runProcessCommand({
    command: SBX_COMMAND,
    trustedHostAdapter: true,
    args,
    cwd: process.cwd(),
    timeoutMs: options.timeoutMs,
    maxOutputChars: options.maxOutputChars ?? DOCKER_SANDBOX_STATUS_MAX_OUTPUT_CHARS,
    abortSignal: options.abortSignal,
    captureModelOutput: options.captureModelOutput,
    endInside: options.endInside
  }).catch((error) => {
    const maybeError = error as NodeJS.ErrnoException
    return {
      command: `${SBX_COMMAND} ${args.join(' ')}`,
      stdout: '',
      stderr:
        maybeError?.code === 'ENOENT'
          ? `${SBX_COMMAND} is not installed (spawn ${SBX_COMMAND} ENOENT).`
          : maybeError?.message || `${SBX_COMMAND} failed to start.`,
      exitCode: 1,
      signal: null,
      timedOut: false,
      durationMs: 0,
      truncated: false
    } as CommandRunResult
  })
}

function sbxRunSucceeded(run: CommandRunResult) {
  return !run.timedOut && run.exitCode === 0
}

function sbxRunOutput(run: CommandRunResult) {
  return [run.stderr.trim(), run.stdout.trim()].filter(Boolean).join('\n')
}

function describeSbxRunFailure(run: CommandRunResult, action: string) {
  if (run.timedOut) return `${action} timed out.`
  return describeSbxFailure(sbxRunOutput(run), `${action} failed.`)
}

/** A stopped or timed-out command's end inside its sandbox, by its tag (`commandEnd.ts`). */
async function endDockerSandboxCommand(sandboxName: string, tag: string) {
  const run = await runSbx(sbxCommandEndArgs({ sandboxName, tag }), {
    timeoutMs: SANDBOX_COMMAND_END_TIMEOUT_MS
  })
  if (sbxRunSucceeded(run)) return
  // A sandbox removed meanwhile (the chat's run-end sweep) took everything in it along.
  if (classifySbxFailure(sbxRunOutput(run)) === 'not_found') return
  const listed = await listSbxSandboxes()
  if (listed.ok && !listed.entries.some((entry) => entry.name === sandboxName)) return
  console.warn('[Native Tools] Could not end what a stopped Docker Sandbox command started:', {
    sandboxName,
    reason: describeSbxRunFailure(run, `Ending the command (exit ${run.exitCode ?? run.signal})`)
  })
}

async function listSbxSandboxes(): Promise<
  { ok: true; entries: SbxSandboxEntry[] } | { ok: false; reason: string }
> {
  const run = await runSbx(sbxListArgs(), { timeoutMs: DOCKER_SANDBOX_SBX_TIMEOUT_MS })
  if (!sbxRunSucceeded(run)) {
    return { ok: false, reason: describeSbxRunFailure(run, 'Listing Docker sandboxes') }
  }
  try {
    return { ok: true, entries: parseSbxSandboxList(run.stdout) }
  } catch (error) {
    return {
      ok: false,
      reason: `sbx ls --json printed something Batshit cannot read: ${
        error instanceof Error ? error.message : String(error)
      }`
    }
  }
}

// `sbx version` works before sign-in, so readiness also lists sandboxes (needs sign-in)
// and reads the policy (needs the one-time preset).
async function checkSbxReadiness(): Promise<
  { ok: true; version: string | null } | { ok: false; reason: string; version: string | null }
> {
  const versionRun = await runSbx(sbxVersionArgs(), { timeoutMs: DOCKER_SANDBOX_STATUS_TIMEOUT_MS })
  if (!sbxRunSucceeded(versionRun)) {
    return { ok: false, version: null, reason: describeSbxRunFailure(versionRun, 'Checking sbx') }
  }
  const version = versionRun.stdout.trim() || null
  const listed = await listSbxSandboxes()
  if (!listed.ok) return { ok: false, version, reason: listed.reason }
  const policyRun = await runSbx(sbxPolicyListArgs(), { timeoutMs: DOCKER_SANDBOX_SBX_TIMEOUT_MS })
  if (!sbxRunSucceeded(policyRun)) {
    return { ok: false, version, reason: describeSbxRunFailure(policyRun, 'Reading the sbx network policy') }
  }
  return { ok: true, version }
}

async function bestEffortRemoveDockerSandbox(name: string): Promise<string | null> {
  if (!isManagedSbxSandboxName(name)) return null

  const isGone = (run: CommandRunResult) =>
    sbxRunSucceeded(run) || classifySbxFailure(sbxRunOutput(run)) === 'not_found'
  const removeRun = await runSbx(sbxRemoveArgs([name]), { timeoutMs: DOCKER_SANDBOX_SBX_TIMEOUT_MS })
  if (isGone(removeRun)) return null

  await runSbx(sbxStopArgs([name]), { timeoutMs: DOCKER_SANDBOX_SBX_TIMEOUT_MS })
  const retryRun = await runSbx(sbxRemoveArgs([name]), { timeoutMs: DOCKER_SANDBOX_SBX_TIMEOUT_MS })
  if (isGone(retryRun)) return null
  return describeSbxRunFailure(retryRun, 'Removing the Docker sandbox')
}

// The prune list is read once up front, so each removal checks again inside the gate:
// by its turn the sandbox may have been used again.
async function removeDockerSandboxIfStillAbandoned(name: string): Promise<string | null> {
  const listed = await listSbxSandboxes()
  if (!listed.ok) return listed.reason
  const current = listed.entries.find((entry) => entry.name === name)
  if (!current || !isAbandonedSbxSandbox(current)) return null
  return await bestEffortRemoveDockerSandbox(name)
}

// sbx stops an idle sandbox about 30 s after its last command, so a stopped sandbox can
// belong to a chat that is still running; only one unused for an hour is removed here.
async function pruneAbandonedManagedDockerSandboxes() {
  const listed = await listSbxSandboxes()
  if (!listed.ok) return [listed.reason]

  const warnings: string[] = []
  const abandoned = listed.entries.filter(
    (entry) =>
      isManagedSbxSandboxName(entry.name) &&
      isAbandonedSbxSandbox(entry) &&
      // A sandbox this process is creating or using is not abandoned.
      !dockerSandboxGate.isBusy(entry.name)
  )

  for (const entry of abandoned) {
    const removal = await dockerSandboxGate.removeIfIdle(entry.name, () =>
      removeDockerSandboxIfStillAbandoned(entry.name)
    )
    if (removal.removed && removal.value) warnings.push(`${entry.name}: ${removal.value}`)
  }

  return warnings
}

async function cleanupDockerSandboxesForSession(sessionId: string) {
  const normalizedSessionId = sessionId.trim()
  if (!normalizedSessionId) return [] as string[]
  if (!dockerSandboxSessionsUsed.delete(normalizedSessionId)) return [] as string[]

  if (
    isBatshitContainerizedRuntime() &&
    containerizedDockerSandboxOperatorEnabled()
  ) {
    const operatorConfig = resolveDockerSandboxOperatorConfig()
    return operatorConfig.ok
      ? await cleanupDockerSandboxesForSessionViaOperator(normalizedSessionId)
      : []
  }

  // An sbx that is missing or not set up cannot have made a sandbox for this run, and on a
  // computer that never uses Docker Sandbox that is not worth a warning on every turn.
  const listed = await listSbxSandboxes()
  if (!listed.ok) {
    const kind = classifySbxFailure(listed.reason)
    return kind === 'not_installed' || kind === 'not_signed_in' || kind === 'network_policy_not_initialized'
      ? []
      : [listed.reason]
  }

  const warnings: string[] = []
  const sessionMarker = buildSbxSessionMarker(normalizedSessionId)
  const sessionEntries = listed.entries.filter(
    (entry) => isManagedSbxSandboxName(entry.name) && entry.name.includes(sessionMarker)
  )
  for (const entry of sessionEntries) {
    // The chat's run is over, so this removal does not wait for a command it started.
    // It does wait for a create already under way, instead of removing a starting sandbox.
    const warning = await dockerSandboxGate.remove(entry.name, () =>
      bestEffortRemoveDockerSandbox(entry.name)
    )
    if (warning) warnings.push(`${entry.name}: ${warning}`)
  }

  warnings.push(...(await pruneAbandonedManagedDockerSandboxes()))
  return warnings
}

async function cleanupExecutionSandboxesForSession(sessionId: string) {
  const warnings = await cleanupDockerSandboxesForSession(sessionId)
  warnings.push(...(await cleanupAppleContainerSandboxesForSession(sessionId)))
  return warnings
}

export async function getSandboxBackendStatus(): Promise<{
  available: boolean
  supported: boolean
  dockerUnsupported: boolean
  containerized: boolean
  backend: 'docker_sandbox'
  policy: typeof DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT
  version: string | null
  cli: DockerSandboxCliKind | null
  reason: string | null
}> {
  if (
    isBatshitContainerizedRuntime() &&
    containerizedDockerSandboxOperatorEnabled()
  ) {
    return await getDockerSandboxOperatorBackendStatus()
  }

  if (
    isBatshitContainerizedRuntime() &&
    !containerizedDockerSandboxLocalCliExplicitlyAllowed()
  ) {
    return {
      available: false,
      supported: false,
      dockerUnsupported: true,
      containerized: true,
      backend: 'docker_sandbox',
      policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
      version: null,
      cli: null,
      reason: CONTAINERIZED_DOCKER_SANDBOX_DISABLED_REASON
    }
  }

  const readiness = await checkSbxReadiness()
  return {
    available: readiness.ok,
    supported: true,
    dockerUnsupported: false,
    containerized: isBatshitContainerizedRuntime(),
    backend: 'docker_sandbox',
    policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
    version: readiness.version,
    cli: readiness.version ? 'sbx' : null,
    reason: readiness.ok ? null : readiness.reason
  }
}

export async function getAppleContainerSandboxBackendStatus() {
  return await getAppleContainerSandboxStatus()
}

async function resolveSandboxRecoveryWorkspaceRoot(options: {
  userId?: string
  workspaceRoot?: string | null
}): Promise<{ workspaceRoot: string; source: 'explicit' | 'preferences' | 'fallback' } | { blocked: true; reason: string }> {
  const explicitWorkspaceRoot =
    typeof options.workspaceRoot === 'string' ? options.workspaceRoot.trim() : ''

  if (explicitWorkspaceRoot) {
    const resolved = await resolveExistingDirectory(explicitWorkspaceRoot)
    if (!resolved) {
      return {
        blocked: true,
        reason: `Provided workspace root is not a valid directory: ${path.resolve(explicitWorkspaceRoot)}`
      }
    }
    return { workspaceRoot: resolved, source: 'explicit' }
  }

  const fromPreferences = await resolveBashWorkspaceRoot({
    userId: options.userId,
    projectPath: null,
    workspaceRoot: null
  })
  if (!('blocked' in fromPreferences)) {
    return {
      workspaceRoot: fromPreferences.workspaceRoot,
      source: 'preferences'
    }
  }

  const fallbackCandidates = [
    process.env.BATSHIT_WORKSPACE_ROOT,
    path.resolve(process.cwd(), '..'),
    process.cwd()
  ]

  for (const candidate of fallbackCandidates) {
    if (typeof candidate !== 'string' || candidate.trim().length === 0) continue
    const resolved = await resolveExistingDirectory(candidate)
    if (resolved) {
      return { workspaceRoot: resolved, source: 'fallback' }
    }
  }

  return {
    blocked: true,
    reason: fromPreferences.reason
  }
}

type DockerSandboxReadyResult =
  | { ok: true; sandboxName: string; cli: DockerSandboxCliKind }
  | { ok: false; code: NativeAutomationErrorCode; reason: string }

// Concurrent callers for one sandbox share one create (F-P5-1).
function ensureDockerSandboxReady(options: {
  sandboxName: string
  workspaceRoot: string
}): Promise<DockerSandboxReadyResult> {
  return dockerSandboxGate.ensure(options.sandboxName, () => startDockerSandbox(options))
}

// Runs inside `dockerSandboxGate.ensure`, so one call at a time per sandbox name.
async function startDockerSandbox(options: {
  sandboxName: string
  workspaceRoot: string
}): Promise<DockerSandboxReadyResult> {
  if (isBatshitContainerizedRuntime() && !containerizedDockerSandboxLocalCliExplicitlyAllowed()) {
    return { ok: false, code: 'SANDBOX_UNAVAILABLE', reason: CONTAINERIZED_DOCKER_SANDBOX_DISABLED_REASON }
  }
  const { sandboxName } = options
  // Revalidate even a current reusable sandbox before any lifecycle mutation. Typed tools use
  // this same strict policy before admitting their own host writer; no lexical fallback.
  if (process.platform === 'darwin' || process.platform === 'linux') {
    try { await assertSandboxMountRootsSafe([options.workspaceRoot]) }
    catch (error) {
      return { ok: false, code: 'POLICY_BLOCKED', reason: error instanceof Error ? error.message : 'Docker Sandbox workspace could not be admitted.' }
    }
  }
  const usable = (entry: SbxSandboxEntry | undefined) =>
    Boolean(entry) &&
    isReusableSbxSandbox(entry as SbxSandboxEntry) &&
    sbxSandboxHasWorkspace(entry as SbxSandboxEntry, options.workspaceRoot)

  const listed = await listSbxSandboxes()
  if (!listed.ok) return { ok: false, code: 'SANDBOX_UNAVAILABLE', reason: listed.reason }
  const existing = listed.entries.find((entry) => entry.name === sandboxName)

  if (!usable(existing)) {
    if (existing) {
      const warning = await bestEffortRemoveDockerSandbox(sandboxName)
      if (warning) {
        return {
          ok: false,
          code: 'BACKEND_UNAVAILABLE',
          reason: `Could not replace the unusable Docker sandbox ${sandboxName}: ${warning}`
        }
      }
    }

    const batshitHomeMount = await ensureBatshitHomeSandboxMountPath()
    const extraWorkspaces =
      !isPathInsideSandboxRoot(batshitHomeMount, options.workspaceRoot) &&
      !isPathInsideSandboxRoot(options.workspaceRoot, batshitHomeMount)
        ? [batshitHomeMount]
        : []
    if (process.platform === 'darwin' || process.platform === 'linux') {
      try { await assertSandboxMountRootsSafe(sbxWorkspaceMounts({ workspaceRoot: options.workspaceRoot, extraWorkspaces })) }
      catch (error) {
        return { ok: false, code: 'POLICY_BLOCKED', reason: error instanceof Error ? error.message : 'Docker Sandbox mounts could not be admitted.' }
      }
    }
    const createRun = await runSbx(
      sbxCreateArgs({ sandboxName, workspaceRoot: options.workspaceRoot, extraWorkspaces }),
      { timeoutMs: DOCKER_SANDBOX_CREATE_TIMEOUT_MS, maxOutputChars: 120_000 }
    )
    if (!sbxRunSucceeded(createRun)) {
      // Another process created this sandbox between the list and the create: use it.
      const createdElsewhere =
        classifySbxFailure(sbxRunOutput(createRun)) === 'already_exists' &&
        (await listSbxSandboxes().then((again) =>
          again.ok ? usable(again.entries.find((entry) => entry.name === sandboxName)) : false
        ))
      if (!createdElsewhere) {
        return {
          ok: false,
          code: 'SANDBOX_UNAVAILABLE',
          reason: describeSbxRunFailure(createRun, 'Creating the Docker sandbox')
        }
      }
    }
  }

  // Applied on every run: a repeat is a no-op, and it also covers a sandbox created without
  // the rule. A stopped sandbox needs no start here; `sbx exec` starts it.
  const policyRun = await runSbx(sbxDenyAllNetworkArgs(sandboxName), {
    timeoutMs: DOCKER_SANDBOX_SBX_TIMEOUT_MS
  })
  if (!sbxRunSucceeded(policyRun)) {
    return {
      ok: false,
      code: 'BACKEND_UNAVAILABLE',
      reason: describeSbxRunFailure(policyRun, 'Blocking network access for the Docker sandbox')
    }
  }

  return { ok: true, sandboxName, cli: 'sbx' }
}

export async function recoverSandboxBackend(options: {
  userId?: string
  workspaceRoot?: string | null
}): Promise<{
  success: boolean
  recovered: boolean
  backend: 'docker_sandbox'
  sandboxName: string | null
  workspaceRoot: string | null
  workspaceSource: 'explicit' | 'preferences' | 'fallback' | null
  policy: typeof DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT
  status: Awaited<ReturnType<typeof getSandboxBackendStatus>>
  error?: {
    code: NativeAutomationErrorCode
    message: string
  }
}> {
  const status = await getSandboxBackendStatus()
  if (status.dockerUnsupported) {
    return {
      success: false,
      recovered: false,
      backend: 'docker_sandbox',
      sandboxName: null,
      workspaceRoot: null,
      workspaceSource: null,
      policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
      status,
      error: {
        code: 'SANDBOX_UNAVAILABLE',
        message: status.reason || CONTAINERIZED_DOCKER_SANDBOX_DISABLED_REASON
      }
    }
  }

  const workspaceResolution = await resolveSandboxRecoveryWorkspaceRoot({
    userId: options.userId,
    workspaceRoot: options.workspaceRoot ?? null
  })
  if ('blocked' in workspaceResolution) {
    return {
      success: false,
      recovered: false,
      backend: 'docker_sandbox',
      sandboxName: null,
      workspaceRoot: null,
      workspaceSource: null,
      policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
      status,
      error: {
        code: 'INVALID_CONTEXT',
        message: workspaceResolution.reason
      }
    }
  }

  if (
    isBatshitContainerizedRuntime() &&
    containerizedDockerSandboxOperatorEnabled()
  ) {
    return await recoverDockerSandboxViaOperator({
      userId: options.userId,
      workspaceRoot: workspaceResolution.workspaceRoot
    })
  }

  const ensured = await ensureDockerSandboxReady({
    sandboxName: buildSbxSandboxName({
      userId: options.userId,
      workspaceRoot: workspaceResolution.workspaceRoot
    }),
    workspaceRoot: workspaceResolution.workspaceRoot
  })
  if (!ensured.ok) {
    return {
      success: false,
      recovered: false,
      backend: 'docker_sandbox',
      sandboxName: null,
      workspaceRoot: workspaceResolution.workspaceRoot,
      workspaceSource: workspaceResolution.source,
      policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
      status: await getSandboxBackendStatus(),
      error: {
        code: ensured.code,
        message: ensured.reason
      }
    }
  }

  return {
    success: true,
    recovered: true,
    backend: 'docker_sandbox',
    sandboxName: ensured.sandboxName,
    workspaceRoot: workspaceResolution.workspaceRoot,
    workspaceSource: workspaceResolution.source,
    policy: DOCKER_SANDBOX_NETWORK_POLICY_DEFAULT,
    status: await getSandboxBackendStatus()
  }
}

export async function recoverAppleContainerSandboxBackend(options: {
  userId?: string
  workspaceRoot?: string | null
}): Promise<{
  success: boolean
  recovered: boolean
  backend: 'apple_container'
  sandboxName: string | null
  workspaceRoot: string | null
  workspaceSource: 'explicit' | 'preferences' | 'fallback' | null
  status: Awaited<ReturnType<typeof getAppleContainerSandboxStatus>>
  error?: {
    code: NativeAutomationErrorCode
    message: string
  }
}> {
  const status = await getAppleContainerSandboxStatus()
  const workspaceResolution = await resolveSandboxRecoveryWorkspaceRoot({
    userId: options.userId,
    workspaceRoot: options.workspaceRoot ?? null
  })
  if ('blocked' in workspaceResolution) {
    return {
      success: false,
      recovered: false,
      backend: 'apple_container',
      sandboxName: null,
      workspaceRoot: null,
      workspaceSource: null,
      status,
      error: {
        code: 'INVALID_CONTEXT',
        message: workspaceResolution.reason
      }
    }
  }

  try {
    const recovered = await recoverAppleContainerSandbox({
      userId: options.userId,
      workspaceRoot: workspaceResolution.workspaceRoot,
      cwd: workspaceResolution.workspaceRoot
    })
    return {
      success: true,
      recovered: true,
      backend: 'apple_container',
      sandboxName: recovered.sandboxName,
      workspaceRoot: recovered.workspaceRoot,
      workspaceSource: workspaceResolution.source,
      status: await getAppleContainerSandboxStatus()
    }
  } catch (error) {
    return {
      success: false,
      recovered: false,
      backend: 'apple_container',
      sandboxName: null,
      workspaceRoot: workspaceResolution.workspaceRoot,
      workspaceSource: workspaceResolution.source,
      status: await getAppleContainerSandboxStatus(),
      error: {
        code: 'SANDBOX_UNAVAILABLE',
        message: error instanceof Error ? error.message : 'Apple Container sandbox recovery failed.'
      }
    }
  }
}

async function runBashCommand(options: {
  command: string
  shell?: string
  cwd: string
  timeoutMs: number
  maxOutputChars?: number
  env?: Record<string, string>
  abortSignal?: AbortSignal
  ownerPin?: HostCommandPin
  sessionId?: string | null
  messageId?: string | null
}): Promise<CommandRunResult> {
  const maxOutputChars = options.maxOutputChars ?? MAX_BASH_OUTPUT_CHARS
  if (options.abortSignal?.aborted) return stoppedBeforeStartRun(options.command)
  const shell = options.shell ?? await resolveLocalCommandShell()
  const run = await runProcessCommand({
    command: shell,
    args: ['-lc', options.command],
    cwd: options.cwd,
    timeoutMs: options.timeoutMs,
    maxOutputChars,
    env: options.env,
    abortSignal: options.abortSignal,
    ownProcessGroup: true,
    ownerPin: options.ownerPin,
    sessionId: options.sessionId,
    messageId: options.messageId,
    captureModelOutput: true
  })
  return propagateCommandModelCapture(run, { ...run, shell })
}

async function runDockerSandboxCommand(options: {
  userId?: string
  sessionId?: string
  workspaceRoot: string
  cwd: string
  command: string
  timeoutMs: number
  maxOutputChars?: number
  env?: Record<string, string>
  abortSignal?: AbortSignal
}): Promise<
  | { ok: true; run: CommandRunResult; sandboxName: string }
  | { ok: false; code: NativeAutomationErrorCode; reason: string; sandboxName?: string }
> {
  if (
    isBatshitContainerizedRuntime() &&
    containerizedDockerSandboxOperatorEnabled()
  ) {
    const viaOperator = await executeDockerSandboxViaOperator(options)
    if (viaOperator.ok) markDockerSandboxSessionUsed(options.sessionId)
    return viaOperator
  }

  const sandboxName = buildSbxSandboxName({
    userId: options.userId,
    workspaceRoot: options.workspaceRoot,
    sessionId: options.sessionId ?? null
  })
  // Held until the command returns, so no cleanup removes the sandbox under it.
  let releaseLease: (() => void) | null = dockerSandboxGate.lease(sandboxName)
  try {
    const ensured = await ensureDockerSandboxReady({
      sandboxName,
      workspaceRoot: options.workspaceRoot
    })
    if (!ensured.ok) {
      return { ...ensured, sandboxName }
    }
    markDockerSandboxSessionUsed(options.sessionId)

    // A Stop ends the command, not a sandbox start already under way (that waits for its own
    // timeout, and the command then never starts). `sbx exec` passes nothing into the sandbox,
    // so a Stop or timeout ends the client and then, by its tag, what it runs inside
    // (`commandEnd.ts`).
    const tag = newSandboxCommandTag()
    const run = await runSbx(
      sbxExecArgs({
        sandboxName,
        cwd: options.cwd,
        env: options.env,
        command: options.command,
        tag
      }),
      {
        timeoutMs: options.timeoutMs,
        maxOutputChars: options.maxOutputChars ?? MAX_BASH_OUTPUT_CHARS,
        abortSignal: options.abortSignal,
        captureModelOutput: true,
        endInside: () => endDockerSandboxCommand(sandboxName, tag)
      }
    )

    if (!options.sessionId) {
      // A one-shot sandbox goes away with its command, unless another one-shot command
      // for the same workspace still runs in it; that command removes it when it ends.
      releaseLease()
      releaseLease = null
      const cleanupWarnings: string[] = []
      const removal = await dockerSandboxGate.removeIfIdle(sandboxName, () =>
        bestEffortRemoveDockerSandbox(sandboxName)
      )
      if (removal.removed && removal.value) {
        cleanupWarnings.push(`${sandboxName}: ${removal.value}`)
      }
      cleanupWarnings.push(...(await pruneAbandonedManagedDockerSandboxes()))
      if (cleanupWarnings.length > 0) {
        console.warn(
          '[Native Tools] Docker sandbox cleanup warnings:',
          cleanupWarnings.join(' | ')
        )
      }
    }

    return {
      ok: true,
      run,
      sandboxName
    }
  } finally {
    releaseLease?.()
  }
}

/** An Agent Browser call a Stop reached before it started: it never ran. */
function stoppedBeforeStartAgentBrowserRun(request: AgentBrowserCliRunRequest): AgentBrowserCliRunResult {
  return {
    command: request.command,
    args: request.args,
    stdout: '',
    stderr: '',
    exitCode: null,
    signal: null,
    timedOut: false,
    durationMs: 0,
    truncated: false,
    stopped: true
  }
}

async function runAgentBrowserCli(
  request: AgentBrowserCliRunRequest
): Promise<AgentBrowserCliRunResult> {
  const abortSignal = request.abortSignal
  if (abortSignal?.aborted) return stoppedBeforeStartAgentBrowserRun(request)

  if (agentBrowserCliRunnerOverride) {
    return await agentBrowserCliRunnerOverride(request)
  }

  if (isBatshitContainerizedRuntime()) {
    return await runAgentBrowserSidecarCli(request)
  }

  const { command, args } = request
  const timeoutMs = clamp(request.timeoutMs, MIN_AGENT_BROWSER_TIMEOUT_MS, MAX_AGENT_BROWSER_TIMEOUT_MS)
  const maxOutputChars = request.maxOutputChars ?? MAX_AGENT_BROWSER_OUTPUT_CHARS
  const start = Date.now()

  return await new Promise((resolve, reject) => {
    const child = spawnAgentBrowserCliProcess(command, args, {
      cwd: request.cwd ?? process.cwd(),
      env: stripNativeCommandAuthorityFromChildEnv({
        ...process.env,
        ...(request.env ?? {})
      }),
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const modelCapture = createCommandModelCapture()
    const stdout = limitedOutput(maxOutputChars)
    const stderr = limitedOutput(maxOutputChars)
    let outputIncomplete = false
    let timedOut = false
    let stopped = false
    let ending = false
    let settled = false

    child.stdout.on('data', (chunk) => { stdout.append(String(chunk)); modelCapture.appendStdout(chunk) })
    child.stderr.on('data', (chunk) => { stderr.append(String(chunk)); modelCapture.appendStderr(chunk) })

    // A Stop and the timeout end the call the same way (`commandEnd.ts`): SIGTERM, then SIGKILL
    // 400 ms later, to the CLI process ALONE. The daemon the CLI starts once is long-lived by
    // design and has left the CLI's process group (seen with 0.37.1: its own group, output on
    // /dev/null), so it is never signalled. Output still held after the SIGKILL round is let go.
    const end = () => {
      if (ending || settled) return
      ending = true
      endCommandProcess(child, {
        ownGroup: false,
        afterKill: () => {
          outputIncomplete = !child.stdout.readableEnded || !child.stderr.readableEnded
          child.stdout.destroy()
          child.stderr.destroy()
        }
      })
    }

    const timer = setTimeout(() => {
      timedOut = true
      end()
    }, timeoutMs)

    const onAbort = () => {
      if (settled) return
      stopped = true
      end()
    }
    abortSignal?.addEventListener('abort', onAbort, { once: true })

    // The signal is the reply's: it outlives this call, so the listener must not.
    const finish = () => {
      settled = true
      clearTimeout(timer)
      abortSignal?.removeEventListener('abort', onAbort)
    }

    child.on('error', (error) => {
      if (settled) return
      finish()
      reject(error)
    })

    child.on('close', (exitCode, signal) => {
      if (settled) return
      finish()
      const result: AgentBrowserCliRunResult = {
        command,
        args,
        stdout: stdout.text,
        stderr: `${outputIncomplete ? '[Remaining command pipe output was not kept after the command ended.]\n' : ''}${stderr.text}`,
        exitCode,
        signal,
        timedOut,
        durationMs: Date.now() - start,
        truncated: stdout.cut || stderr.cut || outputIncomplete,
        ...(stopped ? { stopped: true } : {})
      }
      resolve(attachCommandModelCapture(result, modelCapture.finish({ ...result, outputIncomplete })))
    })
  })
}

function resolveAgentBrowserCommandCandidates(): string[] {
  const custom =
    typeof env.BATSHIT_AGENT_BROWSER_BIN === 'string' && env.BATSHIT_AGENT_BROWSER_BIN.trim().length > 0
      ? env.BATSHIT_AGENT_BROWSER_BIN.trim()
      : typeof process.env.BATSHIT_AGENT_BROWSER_BIN === 'string'
        ? process.env.BATSHIT_AGENT_BROWSER_BIN.trim()
        : ''
  const candidates = [custom, 'agent-browser'].filter((entry) => entry.length > 0)
  return Array.from(new Set(candidates))
}

function parseJsonFromOutput(output: string): any | null {
  const trimmed = output.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .reverse()
    for (const line of lines) {
      try {
        return JSON.parse(line)
      } catch {
        // continue
      }
    }
    return null
  }
}

function extractAgentBrowserErrorMessage(
  payload: any,
  parsedError: any,
  stderrText: string
): string {
  const payloadError =
    typeof payload?.error === 'string'
      ? payload.error
      : typeof payload?.result?.error === 'string'
        ? payload.result.error
        : typeof payload?.data?.error === 'string'
          ? payload.data.error
          : ''
  const parsedErrorValue = typeof parsedError?.error === 'string' ? parsedError.error : ''
  return (payloadError || parsedErrorValue || stderrText || '').trim()
}

function isAgentBrowserNotLaunchedError(errorMessage: string): boolean {
  return /browser not launched(?:\.?\s*call launch first)?/i.test(errorMessage)
}

function isAgentBrowserClosedContextError(errorMessage: string): boolean {
  if (!errorMessage) return false
  return (
    /browsercontext\.newpage:\s*target page, context or browser has been closed/i.test(errorMessage) ||
    /target page, context or browser has been closed/i.test(errorMessage)
  )
}

function isAgentBrowserRecoverableStartupError(errorMessage: string): boolean {
  return isAgentBrowserNotLaunchedError(errorMessage) || isAgentBrowserClosedContextError(errorMessage)
}

function resolveAgentBrowserBootstrapCliArgs(commandId: string, errorMessage: string): string[][] {
  if (!isAgentBrowserRecoverableStartupError(errorMessage)) return []
  if (commandId === 'close') return []
  return [['close'], ['tab', 'new']]
}

function isAgentBrowserBashRunFailure(run: {
  exitCode: number | null
  timedOut: boolean
  stdout: string
  stderr: string
}): boolean {
  if (run.timedOut) return true
  if (run.exitCode !== 0) return true

  const parsedStdout = parseJsonFromOutput(run.stdout)
  if (typeof parsedStdout?.success === 'boolean') return parsedStdout.success === false

  const parsedStderr = parseJsonFromOutput(run.stderr)
  if (typeof parsedStderr?.success === 'boolean') return parsedStderr.success === false

  return false
}

function extractAgentBrowserBashErrorMessage(run: { stdout: string; stderr: string }): string {
  const parsedStdout = parseJsonFromOutput(run.stdout)
  const parsedStderr = parseJsonFromOutput(run.stderr)
  const parsedErrorMessage = extractAgentBrowserErrorMessage(parsedStdout, parsedStderr, run.stderr)
  if (parsedErrorMessage) return parsedErrorMessage
  return [run.stderr, run.stdout]
    .map((entry) => entry.trim())
    .filter(Boolean)
    .join('\n')
    .trim()
}

function resolveAgentBrowserBashSubcommand(command: string): string {
  const parsedCommand = parseAgentBrowserBashCommand(command)
  if (!parsedCommand) return ''

  const rest = parsedCommand.rest
  if (!rest) return ''

  const { primary } = splitAgentBrowserCommandAtChain(rest)
  if (!primary) return ''

  const tokens = splitShellWords(primary)
  if (tokens.length === 0) return ''

  const subcommandIndex = findAgentBrowserSubcommandIndex(tokens)
  if (subcommandIndex < 0) return ''

  const subcommand = tokens[subcommandIndex]
  return typeof subcommand === 'string' ? subcommand.trim().toLowerCase() : ''
}

function buildAgentBrowserBashBootstrapCommand(command: string, cliArgs: string[]): string | null {
  const parsedCommand = parseAgentBrowserBashCommand(command)
  if (!parsedCommand) return null

  const { assignmentPrefix, launcher } = parsedCommand
  if (!launcher) return null

  const rebuiltParts: string[] = []
  if (assignmentPrefix.length > 0) rebuiltParts.push(assignmentPrefix)
  rebuiltParts.push(launcher)
  rebuiltParts.push(...cliArgs.map((arg) => shellEscape(arg)))

  return rebuiltParts.join(' ').trim()
}

function replaceAgentBrowserBashLauncher(command: string, launcher: string): string {
  const parsedCommand = parseAgentBrowserBashCommand(command)
  if (!parsedCommand) return command

  const { assignmentPrefix, rest } = parsedCommand

  const rebuiltParts: string[] = []
  if (assignmentPrefix.length > 0) rebuiltParts.push(assignmentPrefix)
  rebuiltParts.push(shellEscape(launcher))
  if (rest.length > 0) rebuiltParts.push(rest)

  return rebuiltParts.join(' ').trim()
}

function resolveAgentBrowserBashBootstrapCommands(command: string, errorMessage: string): string[] {
  const subcommand = resolveAgentBrowserBashSubcommand(command)
  const cliArgsList = resolveAgentBrowserBootstrapCliArgs(subcommand, errorMessage)
  return cliArgsList
    .map((cliArgs) => buildAgentBrowserBashBootstrapCommand(command, cliArgs))
    .filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
}

function resolveAgentBrowserSidecarUrl(): string {
  const configured =
    env.BATSHIT_AGENT_BROWSER_SIDECAR_URL?.trim() ||
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_URL?.trim()
  return (configured || AGENT_BROWSER_DOCKER_SIDECAR_DEFAULT_URL).replace(/\/+$/, '')
}

function resolveAgentBrowserSidecarToken(): string | null {
  const token =
    env.BATSHIT_AGENT_BROWSER_SIDECAR_TOKEN?.trim() ||
    process.env.BATSHIT_AGENT_BROWSER_SIDECAR_TOKEN?.trim()
  return token || null
}

function buildAgentBrowserSidecarHeaders(includeJson = false): Record<string, string> {
  const token = resolveAgentBrowserSidecarToken()
  return {
    accept: 'application/json',
    ...(includeJson ? { 'content-type': 'application/json' } : {}),
    ...(token ? { authorization: `Bearer ${token}` } : {})
  }
}

function normalizeAgentBrowserSidecarRun(
  payload: Record<string, any> | null,
  fallbackArgs: string[]
): AgentBrowserCliRunResult {
  if (!Number.isSafeInteger(payload?.sidecarRevision) ||
    payload!.sidecarRevision < AGENT_BROWSER_SIDECAR_CAPTURE_REVISION) {
    throw new Error('Docker Agent Browser sidecar cannot retain full command output. Rebuild the agent-browser sidecar before running this command.')
  }
  const capture = payload?.modelCapture
  if (!capture || typeof capture.text !== 'string' ||
    capture.text.length > MAX_COMMAND_MODEL_CAPTURE_CHARS ||
    !Number.isSafeInteger(capture.originalTextChars) ||
    capture.originalTextChars < capture.text.length) {
    throw new Error('Docker Agent Browser sidecar returned an invalid command-output capture. Rebuild the agent-browser sidecar and try again.')
  }
  const run = payload?.run && typeof payload.run === 'object' ? payload.run : payload
  const normalized: AgentBrowserCliRunResult = {
    command: typeof run?.command === 'string' ? run.command : 'agent-browser',
    args: Array.isArray(run?.args) ? run.args.map((entry: unknown) => String(entry)) : fallbackArgs,
    stdout: typeof run?.stdout === 'string' ? run.stdout : '',
    stderr: typeof run?.stderr === 'string' ? run.stderr : '',
    exitCode: typeof run?.exitCode === 'number' ? run.exitCode : null,
    signal: typeof run?.signal === 'string' ? (run.signal as NodeJS.Signals) : null,
    timedOut: run?.timedOut === true,
    durationMs: typeof run?.durationMs === 'number' ? run.durationMs : 0,
    truncated: run?.truncated === true
  }
  return attachCommandModelCapture(normalized, {
    text: capture.text,
    originalTextChars: capture.originalTextChars
  })
}

async function fetchAgentBrowserSidecarHealth(): Promise<{
  ok: boolean
  url: string
  version: string | null
  /** What the sidecar's runs do (`AGENT_BROWSER_SIDECAR_STOP_REVISION`); `null` from an older one. */
  revision: number | null
  reason: string | null
  payload: Record<string, any> | null
}> {
  const url = resolveAgentBrowserSidecarUrl()
  try {
    const response = await fetch(`${url}/health`, {
      headers: buildAgentBrowserSidecarHeaders(false)
    })
    const payload = (await response.json().catch(() => null)) as Record<string, any> | null
    const ok = response.ok && payload?.ok !== false
    return {
      ok,
      url,
      version: typeof payload?.version === 'string' ? payload.version : null,
      revision:
        typeof payload?.sidecarRevision === 'number' && Number.isFinite(payload.sidecarRevision)
          ? payload.sidecarRevision
          : null,
      reason: ok
        ? null
        : typeof payload?.error === 'string'
          ? payload.error
          : `Docker Agent Browser sidecar returned HTTP ${response.status}.`,
      payload
    }
  } catch (error) {
    return {
      ok: false,
      url,
      version: null,
      revision: null,
      reason:
        error instanceof Error
          ? `Docker Agent Browser sidecar is not reachable: ${error.message}`
          : 'Docker Agent Browser sidecar is not reachable.',
      payload: null
    }
  }
}

async function runAgentBrowserSidecarCli(
  request: AgentBrowserCliRunRequest
): Promise<AgentBrowserCliRunResult> {
  const url = resolveAgentBrowserSidecarUrl()
  // A sidecar that ends its run when this request goes (2026-09-18) is handed the Stop; an older
  // one would run the command on, so Batshit waits for its answer as before.
  const stopSignal = request.sidecarHearsStop === true ? request.abortSignal : undefined
  const started = Date.now()
  const stoppedRun = (): AgentBrowserCliRunResult => ({
    ...stoppedBeforeStartAgentBrowserRun(request),
    durationMs: Date.now() - started
  })
  let response: Response
  try {
    response = await fetch(`${url}/v1/run`, {
      method: 'POST',
      headers: buildAgentBrowserSidecarHeaders(true),
      body: JSON.stringify({
        args: request.args,
        env: request.env ?? {},
        timeoutMs: request.timeoutMs,
        maxOutputChars: request.maxOutputChars
      }),
      ...(stopSignal ? { signal: stopSignal } : {})
    })
  } catch (error) {
    if (stopSignal?.aborted) return stoppedRun()
    throw error
  }
  let payload: Record<string, any> | null = null
  try {
    payload = (await response.json()) as Record<string, any> | null
  } catch {
    if (stopSignal?.aborted) return stoppedRun()
  }
  if (!response.ok) {
    throw new Error(
      typeof payload?.error === 'string'
        ? payload.error
        : `Docker Agent Browser sidecar returned HTTP ${response.status}.`
    )
  }
  return normalizeAgentBrowserSidecarRun(payload, request.args)
}

async function checkAgentBrowserAvailability(): Promise<{
  available: boolean
  command?: string
  version?: string
  reason?: string
  supported?: boolean
  dockerUnsupported?: boolean
  supportLevel?: AgentBrowserSupportLevel
  /** The Docker sidecar's `sidecarRevision`, when it reported one. */
  sidecarRevision?: number | null
}> {
  if (isBatshitContainerizedRuntime()) {
    const health = await fetchAgentBrowserSidecarHealth()
    return {
      available: health.ok,
      command: health.ok ? 'agent-browser' : undefined,
      version: health.version ?? undefined,
      sidecarRevision: health.revision,
      reason: health.ok ? undefined : health.reason ?? DOCKER_AGENT_BROWSER_UNSUPPORTED_REASON,
      supported: true,
      dockerUnsupported: false,
      supportLevel: 'docker-sidecar'
    }
  }

  const candidates = resolveAgentBrowserCommandCandidates()
  if (candidates.length === 0) {
    return {
      available: false,
      reason: `No agent-browser binary configured. ${AGENT_BROWSER_INSTALL_HELP}`
    }
  }

  let lastError: string | null = null

  for (const command of candidates) {
    try {
      const probe = await runAgentBrowserCli({
        command,
        args: ['--version'],
        timeoutMs: 5_000,
        maxOutputChars: 4_096
      })
      if (probe.exitCode === 0) {
        const versionOutput = probe.stdout.trim() || probe.stderr.trim()
        return {
          available: true,
          command,
          version: versionOutput || 'unknown',
          supportLevel: 'native-cli'
        }
      }
      const stderr = probe.stderr.trim()
      lastError = stderr || `agent-browser exited with code ${probe.exitCode ?? 'unknown'}`
    } catch (error) {
      const maybeError = error as NodeJS.ErrnoException
      if (maybeError?.code === 'ENOENT') {
        lastError = `Command not found: ${command}`
        continue
      }
      lastError = maybeError?.message || String(error)
    }
  }

  return {
    available: false,
    reason: `${lastError || 'agent-browser is unavailable.'} ${AGENT_BROWSER_INSTALL_HELP}`,
    supportLevel: 'native-cli'
  }
}

function normalizeAgentBrowserVersion(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const semverMatch = trimmed.match(/(\d+\.\d+\.\d+(?:[-+][^\s]+)?)/)
  if (semverMatch?.[1]) return semverMatch[1]
  return trimmed.split(/\s+/)[0] || null
}

export async function getAgentBrowserRuntimeStatus(): Promise<{
  installed: boolean
  supported: boolean
  dockerUnsupported: boolean
  supportLevel: AgentBrowserSupportLevel
  installScope: 'native-cli' | 'docker-sidecar'
  command: string | null
  version: string | null
  reason: string | null
  installCommand: string
  installHelp: string
  testedVersion: string
  packageSpec: string
  packageTarballUrl: string
  packageIntegrity: string
  runtimeMatchesTestedVersion: boolean | null
  /** The running Docker sidecar's `sidecarRevision`; null when it reported none, or outside Docker. */
  sidecarRevision: number | null
  /**
   * Docker only: does the running sidecar end a command on a Stop (revision 2 or later)? An older
   * one is never handed a Stop, so a Stop waits for its command (BL-16); Admin says so. Null when
   * no Docker sidecar is running.
   */
  sidecarHearsStop: boolean | null
}> {
  const availability = await checkAgentBrowserAvailability()
  const normalizedVersion = normalizeAgentBrowserVersion(availability.version)
  const runningDockerSidecar = availability.supportLevel === 'docker-sidecar' && availability.available
  const runtimeMatchesTestedVersion =
    availability.available && normalizedVersion
      ? normalizedVersion === AGENT_BROWSER_TESTED_VERSION
      : null
  const reason =
    availability.reason ??
    (availability.available && runtimeMatchesTestedVersion === false
      ? `Installed Agent Browser ${normalizedVersion} differs from Batshit's tested runtime ${AGENT_BROWSER_TESTED_VERSION}. Reinstall from Admin to realign.`
      : AGENT_BROWSER_TESTED_VERSION_NOTE)
  return {
    installed: availability.available,
    supported: availability.supported !== false,
    dockerUnsupported: availability.dockerUnsupported === true,
    supportLevel: availability.supportLevel ?? 'native-cli',
    installScope: availability.supportLevel === 'docker-sidecar' ? 'docker-sidecar' : 'native-cli',
    command: availability.command ?? null,
    version: normalizedVersion ?? availability.version ?? null,
    reason,
    installCommand: AGENT_BROWSER_INSTALL_COMMAND,
    installHelp:
      availability.supportLevel === 'docker-sidecar'
        ? DOCKER_AGENT_BROWSER_INSTALL_HELP
        : AGENT_BROWSER_INSTALL_HELP,
    testedVersion: AGENT_BROWSER_TESTED_VERSION,
    packageSpec: AGENT_BROWSER_TESTED_PACKAGE_SPEC,
    packageTarballUrl: AGENT_BROWSER_TESTED_TARBALL_URL,
    packageIntegrity: AGENT_BROWSER_TESTED_INTEGRITY,
    runtimeMatchesTestedVersion,
    sidecarRevision: runningDockerSidecar ? (availability.sidecarRevision ?? null) : null,
    sidecarHearsStop: runningDockerSidecar ? agentBrowserSidecarHearsStop(availability.sidecarRevision) : null
  }
}

export async function installAgentBrowserRuntime(): Promise<{
  installed: boolean
  supported: boolean
  dockerUnsupported: boolean
  command: string | null
  version: string | null
  reason: string | null
  installCommand: string
  installHelp: string
  testedVersion: string
  packageSpec: string
  packageTarballUrl: string
  packageIntegrity: string
  runtimeMatchesTestedVersion: boolean | null
  run: {
    command: string
    stdout: string
    stderr: string
    exitCode: number | null
    timedOut: boolean
    durationMs: number
    truncated: boolean
  } | null
}> {
  if (isBatshitContainerizedRuntime()) {
    const status = await getAgentBrowserRuntimeStatus()
    return {
      installed: status.installed,
      supported: true,
      dockerUnsupported: true,
      command: status.command,
      version: status.version,
      reason: DOCKER_AGENT_BROWSER_INSTALL_HELP,
      installCommand: AGENT_BROWSER_INSTALL_COMMAND,
      installHelp: DOCKER_AGENT_BROWSER_INSTALL_HELP,
      testedVersion: AGENT_BROWSER_TESTED_VERSION,
      packageSpec: AGENT_BROWSER_TESTED_PACKAGE_SPEC,
      packageTarballUrl: AGENT_BROWSER_TESTED_TARBALL_URL,
      packageIntegrity: AGENT_BROWSER_TESTED_INTEGRITY,
      runtimeMatchesTestedVersion: status.runtimeMatchesTestedVersion,
      run: null
    }
  }

  try {
    const run = await runBashCommand({
      command: AGENT_BROWSER_INSTALL_COMMAND,
      cwd: process.cwd(),
      timeoutMs: AGENT_BROWSER_INSTALL_TIMEOUT_MS,
      maxOutputChars: AGENT_BROWSER_INSTALL_MAX_OUTPUT_CHARS
    })
    const status = await getAgentBrowserRuntimeStatus()
    const failed = run.exitCode !== 0 || run.timedOut || !status.installed
    return {
      installed: failed ? false : status.installed,
      supported: status.supported,
      dockerUnsupported: status.dockerUnsupported,
      command: status.command,
      version: status.version,
      reason:
        run.timedOut
          ? 'Agent Browser install command timed out.'
          : run.exitCode !== 0
            ? run.stderr.trim() || run.stdout.trim() || status.reason
            : status.reason,
      installCommand: AGENT_BROWSER_INSTALL_COMMAND,
      installHelp: AGENT_BROWSER_INSTALL_HELP,
      testedVersion: AGENT_BROWSER_TESTED_VERSION,
      packageSpec: AGENT_BROWSER_TESTED_PACKAGE_SPEC,
      packageTarballUrl: AGENT_BROWSER_TESTED_TARBALL_URL,
      packageIntegrity: AGENT_BROWSER_TESTED_INTEGRITY,
      runtimeMatchesTestedVersion: status.runtimeMatchesTestedVersion,
      run: {
        command: run.command,
        stdout: run.stdout,
        stderr: run.stderr,
        exitCode: run.exitCode,
        timedOut: run.timedOut,
        durationMs: run.durationMs,
        truncated: run.truncated
      }
    }
  } catch (error) {
    return {
      installed: false,
      supported: true,
      dockerUnsupported: false,
      command: null,
      version: null,
      reason: error instanceof Error ? error.message : 'Agent Browser install failed.',
      installCommand: AGENT_BROWSER_INSTALL_COMMAND,
      installHelp: AGENT_BROWSER_INSTALL_HELP,
      testedVersion: AGENT_BROWSER_TESTED_VERSION,
      packageSpec: AGENT_BROWSER_TESTED_PACKAGE_SPEC,
      packageTarballUrl: AGENT_BROWSER_TESTED_TARBALL_URL,
      packageIntegrity: AGENT_BROWSER_TESTED_INTEGRITY,
      runtimeMatchesTestedVersion: null,
      run: null
    }
  }
}

export async function uninstallAgentBrowserRuntime(): Promise<{
  uninstalled: boolean
  installed: boolean
  supported: boolean
  dockerUnsupported: boolean
  command: string | null
  version: string | null
  reason: string | null
  uninstallCommand: string
  installCommand: string
  installHelp: string
  testedVersion: string
  packageSpec: string
  packageTarballUrl: string
  packageIntegrity: string
  runtimeMatchesTestedVersion: boolean | null
  run: {
    command: string
    stdout: string
    stderr: string
    exitCode: number | null
    timedOut: boolean
    durationMs: number
    truncated: boolean
  } | null
}> {
  if (isBatshitContainerizedRuntime()) {
    const status = await getAgentBrowserRuntimeStatus()
    return {
      uninstalled: false,
      installed: status.installed,
      supported: true,
      dockerUnsupported: true,
      command: status.command,
      version: status.version,
      reason: DOCKER_AGENT_BROWSER_INSTALL_HELP,
      uninstallCommand: AGENT_BROWSER_UNINSTALL_COMMAND,
      installCommand: AGENT_BROWSER_INSTALL_COMMAND,
      installHelp: DOCKER_AGENT_BROWSER_INSTALL_HELP,
      testedVersion: AGENT_BROWSER_TESTED_VERSION,
      packageSpec: AGENT_BROWSER_TESTED_PACKAGE_SPEC,
      packageTarballUrl: AGENT_BROWSER_TESTED_TARBALL_URL,
      packageIntegrity: AGENT_BROWSER_TESTED_INTEGRITY,
      runtimeMatchesTestedVersion: status.runtimeMatchesTestedVersion,
      run: null
    }
  }

  try {
    const run = await runBashCommand({
      command: AGENT_BROWSER_UNINSTALL_COMMAND,
      cwd: process.cwd(),
      timeoutMs: AGENT_BROWSER_UNINSTALL_TIMEOUT_MS,
      maxOutputChars: AGENT_BROWSER_UNINSTALL_MAX_OUTPUT_CHARS
    })
    const status = await getAgentBrowserRuntimeStatus()
    const uninstalled = run.exitCode === 0 && run.timedOut === false && status.installed === false
    return {
      uninstalled,
      installed: status.installed,
      supported: status.supported,
      dockerUnsupported: status.dockerUnsupported,
      command: status.command,
      version: status.version,
      reason:
        run.timedOut
          ? 'Agent Browser uninstall command timed out.'
          : run.exitCode !== 0
            ? run.stderr.trim() || run.stdout.trim() || status.reason
            : status.installed
              ? 'Agent Browser command is still available after uninstall (it may be managed outside npm -g).'
              : status.reason,
      uninstallCommand: AGENT_BROWSER_UNINSTALL_COMMAND,
      installCommand: AGENT_BROWSER_INSTALL_COMMAND,
      installHelp: AGENT_BROWSER_INSTALL_HELP,
      testedVersion: AGENT_BROWSER_TESTED_VERSION,
      packageSpec: AGENT_BROWSER_TESTED_PACKAGE_SPEC,
      packageTarballUrl: AGENT_BROWSER_TESTED_TARBALL_URL,
      packageIntegrity: AGENT_BROWSER_TESTED_INTEGRITY,
      runtimeMatchesTestedVersion: status.runtimeMatchesTestedVersion,
      run: {
        command: run.command,
        stdout: run.stdout,
        stderr: run.stderr,
        exitCode: run.exitCode,
        timedOut: run.timedOut,
        durationMs: run.durationMs,
        truncated: run.truncated
      }
    }
  } catch (error) {
    return {
      uninstalled: false,
      installed: true,
      supported: true,
      dockerUnsupported: false,
      command: null,
      version: null,
      reason: error instanceof Error ? error.message : 'Agent Browser uninstall failed.',
      uninstallCommand: AGENT_BROWSER_UNINSTALL_COMMAND,
      installCommand: AGENT_BROWSER_INSTALL_COMMAND,
      installHelp: AGENT_BROWSER_INSTALL_HELP,
      testedVersion: AGENT_BROWSER_TESTED_VERSION,
      packageSpec: AGENT_BROWSER_TESTED_PACKAGE_SPEC,
      packageTarballUrl: AGENT_BROWSER_TESTED_TARBALL_URL,
      packageIntegrity: AGENT_BROWSER_TESTED_INTEGRITY,
      runtimeMatchesTestedVersion: null,
      run: null
    }
  }
}

async function resolveAgentBrowserProviderEnv(options: {
  userId: string
  provider: AgentBrowserProvider
}): Promise<
  | { env: Record<string, string>; hasCredential: true }
  | { env: Record<string, string>; hasCredential: false; reason: string }
> {
  if (options.provider === 'local') {
    return { env: {}, hasCredential: true }
  }

  if (options.provider === 'browserbase') {
    const key = (await apiKeyService.retrieve('browserbase', options.userId).catch(() => null))?.trim()
    if (!key) {
      return {
        env: {},
        hasCredential: false,
        reason: 'Browserbase key is missing. Add it in Settings -> API Keys -> Agent Browser Cloud Providers.'
      }
    }

    const projectId = (
      await apiKeyService.retrieve('browserbase_project_id', options.userId).catch(() => null)
    )?.trim()
    if (!projectId) {
      return {
        env: {},
        hasCredential: false,
        reason:
          'Browserbase Project ID is missing. Add it in Settings -> API Keys -> Agent Browser Cloud Providers.'
      }
    }

    const apiUrl = (
      await apiKeyService.retrieve('browserbase_api_url', options.userId).catch(() => null)
    )?.trim()

    const env: Record<string, string> = {
      BROWSERBASE_API_KEY: key,
      BROWSERBASE_PROJECT_ID: projectId
    }
    if (apiUrl) {
      env.BROWSERBASE_API_URL = apiUrl
      env.BROWSERBASE_URL = apiUrl
    }

    return {
      env,
      hasCredential: true
    }
  }

  if (options.provider === 'browseruse') {
    const key = (await apiKeyService.retrieve('browseruse', options.userId).catch(() => null))?.trim()
    if (!key) {
      return {
        env: {},
        hasCredential: false,
        reason: 'Browser Use key is missing. Add it in Settings -> API Keys -> Agent Browser Cloud Providers.'
      }
    }

    const baseUrl = (
      await apiKeyService.retrieve('browseruse_base_url', options.userId).catch(() => null)
    )?.trim()

    const env: Record<string, string> = {
      BROWSER_USE_API_KEY: key,
      BROWSERUSE_API_KEY: key
    }
    if (baseUrl) {
      env.BROWSER_USE_BASE_URL = baseUrl
      env.BROWSERUSE_BASE_URL = baseUrl
    }

    return {
      env,
      hasCredential: true
    }
  }

  const key = (await apiKeyService.retrieve('kernel', options.userId).catch(() => null))?.trim()
  if (!key) {
    return {
      env: {},
      hasCredential: false,
      reason: 'Kernel key is missing. Add it in Settings -> API Keys -> Agent Browser Cloud Providers.'
    }
  }

  const baseUrl = (await apiKeyService.retrieve('kernel_base_url', options.userId).catch(() => null))?.trim()
  const env: Record<string, string> = {
    KERNEL_API_KEY: key
  }
  if (baseUrl) {
    env.KERNEL_BASE_URL = baseUrl
    env.KERNEL_API_URL = baseUrl
  }

  return {
    env,
    hasCredential: true
  }
}

function buildAgentBrowserCommandArgs(
  command: AgentBrowserCommandSpec,
  params: AgentBrowserUseParams
): string[] {
  const args = toAgentBrowserArgArray(params.args)
  if (args.length > 0) return args

  switch (command.id) {
    case 'open': {
      const url = typeof params.url === 'string' ? params.url.trim() : ''
      return url ? [url] : []
    }
    case 'click':
    case 'get_text':
    case 'is_visible':
    case 'is_enabled':
    case 'is_checked':
    case 'is_disabled':
    case 'is_editable':
    case 'is_empty': {
      const selector = typeof params.selector === 'string' ? params.selector.trim() : ''
      return selector ? [selector] : []
    }
    case 'fill':
    case 'type': {
      const selector = typeof params.selector === 'string' ? params.selector.trim() : ''
      const text = typeof params.text === 'string' ? params.text : ''
      return selector && text ? [selector, text] : []
    }
    case 'press': {
      const key = typeof params.key === 'string' ? params.key.trim() : ''
      return key ? [key] : []
    }
    case 'scroll': {
      const direction = typeof params.direction === 'string' ? params.direction.trim().toLowerCase() : ''
      const pixels =
        typeof params.pixels === 'number' && Number.isFinite(params.pixels)
          ? String(Math.floor(params.pixels))
          : ''
      return [direction, pixels].filter(Boolean)
    }
    case 'wait': {
      const waitFor = params.waitFor
      if (typeof waitFor === 'number' && Number.isFinite(waitFor)) return [String(Math.floor(waitFor))]
      if (typeof waitFor === 'string' && waitFor.trim().length > 0) return [waitFor.trim()]
      return []
    }
    case 'screenshot': {
      const filePath = typeof params.path === 'string' ? params.path.trim() : ''
      return filePath ? [filePath] : []
    }
    case 'eval': {
      const js = typeof params.javascript === 'string' ? params.javascript : ''
      return js ? [js] : []
    }
    case 'launch':
    case 'tab_new':
      return []
    default:
      return []
  }
}

function sanitizeScreenshotFilename(rawValue: string): string {
  const baseName = path.basename(rawValue || '').trim()
  if (!baseName) return ''
  const sanitized = baseName
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
  return sanitized
}

async function resolveBatshitRuntimeTmpDir(): Promise<string> {
  const tmpDir = resolveBatshitRuntimeTmpRoot()
  await mkdir(tmpDir, {
    recursive: true,
    mode: 0o700
  })
  return tmpDir
}

async function buildDefaultAgentBrowserScreenshotPath(requestedPath?: string): Promise<string> {
  const safeRequestedName =
    typeof requestedPath === 'string' && requestedPath.trim().length > 0
      ? sanitizeScreenshotFilename(requestedPath.trim())
      : ''
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const random = randomUUID().replace(/-/g, '').slice(0, 8)
  const generatedName = `${AGENT_BROWSER_TMP_FILE_PREFIX}${timestamp}-${random}.png`
  const fileName = safeRequestedName || generatedName
  const finalName = path.extname(fileName) ? fileName : `${fileName}.png`

  try {
    const tempDir = await resolveBatshitRuntimeTmpDir()
    return path.join(tempDir, finalName)
  } catch {
    return path.join(os.tmpdir(), generatedName)
  }
}

async function resolveAgentBrowserScreenshotUploadConfig(
  userId: string
): Promise<Awaited<ReturnType<typeof resolveUploadConfigForScreenshot>>> {
  try {
    const userSettings = await redis.getUserSettings(userId)
    return resolveUploadConfigForScreenshot(userSettings, {
      onManagedTunnelUnavailable(details) {
        console.warn(
          '[Native Agent Browser] Managed Cloudflare tunnel unavailable for screenshot upload:',
          details
        )
      }
    })
  } catch (error) {
    console.warn('[Native Agent Browser] Failed to resolve screenshot upload config:', error)
    return null
  }
}

async function uploadAgentBrowserScreenshotForModel(options: {
  userId: string
  sessionId?: string
  filePath: string
  mediaType: string
}): Promise<string | null> {
  const { userId, filePath, mediaType } = options
  const uploadConfig = await resolveAgentBrowserScreenshotUploadConfig(userId)
  if (!uploadConfig) return null

  let fileBytes: Buffer
  let fileName: string
  try {
    const bytes = await readFileWithinLimit(filePath, MAX_AGENT_BROWSER_SCREENSHOT_BYTES)
    if (!bytes) {
      console.warn('[Native Agent Browser] Screenshot unavailable for model upload')
      return null
    }
    fileBytes = bytes
    fileName = path.basename(filePath)
  } catch {
    console.warn('[Native Agent Browser] Unable to read screenshot for upload')
    return null
  }

  try {
    const formData = new FormData()
    const blob = bytesToBlob(fileBytes, { type: mediaType || 'image/png' })
    formData.append('file', blob, fileName)
    formData.append('sessionId', options.sessionId || `agent-browser-${Date.now()}`)
    formData.append('userId', userId)
    formData.append(
      'compressionSettings',
      JSON.stringify({
        compress_images: false,
        force_jpeg: false
      })
    )
    formData.append(
      'uploadSettings',
      JSON.stringify({
        strategy: uploadConfig.strategy,
        storage_mode: uploadConfig.storageMode,
        tunnel_url: uploadConfig.tunnelUrl,
        use_https: uploadConfig.useHttps,
        tunnel_provider: uploadConfig.tunnelProvider,
        cloudflared_auto_start: uploadConfig.cloudflaredAutoStart,
        cloudflared_target_url: uploadConfig.cloudflaredTargetUrl,
        artifact_source: 'agent_browser_screenshot',
        skip_clip_persistence: true,
        artifact_ttl_seconds: AGENT_BROWSER_SCREENSHOT_ARTIFACT_TTL_SECONDS,
        strategyConfig: {
          ttlSeconds: AGENT_BROWSER_SCREENSHOT_ARTIFACT_TTL_SECONDS,
          ephemeral: true
        }
      })
    )

    const response = await fetch(`${getInternalBatshitServerUrl()}/api/upload/single`, {
      method: 'POST',
      headers: getInternalBatshitServerAuthHeaders(),
      body: formData
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      console.warn('[Native Agent Browser] Screenshot upload failed:', {
        status: response.status,
        error: payload?.error || payload?.details || null
      })
      return null
    }

    return resolveScreenshotUploadModelUrl(payload?.file, uploadConfig)
  } catch (error) {
    console.warn('[Native Agent Browser] Screenshot upload request failed:', error)
    return null
  }
}

async function cleanupAgentBrowserScreenshotFile(filePath?: string | null): Promise<void> {
  if (!filePath) return
  try {
    await unlink(filePath)
  } catch (error) {
    const code =
      error && typeof error === 'object' && 'code' in error ? String((error as any).code) : null
    if (code !== 'ENOENT') {
      console.warn('[Native Agent Browser] Failed to clean up screenshot file:', {
        path: filePath,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
}

export function __setAgentBrowserCliRunnerForTests(
  runner: ((request: AgentBrowserCliRunRequest) => Promise<AgentBrowserCliRunResult>) | null
): void {
  agentBrowserCliRunnerOverride = runner
}

async function nativeFetchZip(input: {
  userId: string
  agentId?: string | null
  sessionId?: string | null
  messageId?: string | null
  actorType?: ControlActorType
  zipId: string
  includeContent?: boolean
  maxChars?: number
  offset?: number
}): Promise<Record<string, any>> {
  if (input.actorType !== 'in-process') {
    return {
      found: false,
      zipId: input.zipId,
      reason: 'Fetch Zip requires a verified model run.',
      code: 'MODEL_SCOPE_REQUIRED'
    }
  }
  return fetchZipForModel(input, input)
}

async function nativeDynamicMcpFind(input: {
  p5ApiRun?: import('./appActions/mcp/originalTask').P5ApiOriginalRun
  userId: string
  agentId?: string | null
  agentMetadata?: Record<string, any> | null
  query?: string
  tool?: string
  group?: string | string[]
  exact?: boolean
  limit?: number
  mcpGatewayScope?: string[] | null
  selectedGateways?: string[]
  includeSchema?: boolean
  dcmDisplaySettings?: import('$lib/types/database').AgentDcmDisplaySettings | null
  projectPath?: string | null
  gatewayToolsCache?: GatewayToolsCache
}): Promise<Record<string, any>> {
  return executeSharedDynamicMcpFind({
    p5ApiRun: input.p5ApiRun,
    userId: input.userId,
    agentId: input.agentId ?? null,
    agentMetadata: input.agentMetadata ?? null,
    query: input.query,
    tool: input.tool,
    group: input.group,
    exact: input.exact,
    limit: input.limit,
    selectedGateways: input.selectedGateways,
    mcpGatewayScope: input.mcpGatewayScope,
    includeSchema: input.includeSchema,
    dcmDisplaySettings: input.dcmDisplaySettings ?? null,
    projectPath: input.projectPath ?? null,
    gatewayToolsCache: input.gatewayToolsCache
  })
}

async function nativeDynamicMcpUse(input: {
  p5ApiRun?: import('./appActions/mcp/originalTask').P5ApiOriginalRun

  userId: string
  agentId?: string | null
  agentMetadata?: Record<string, any> | null
  toolName: string
  params?: Record<string, any>
  mcpGatewayScope?: string[] | null
  selectedGateways?: string[]
  dcmDisplaySettings?: import('$lib/types/database').AgentDcmDisplaySettings | null
  projectPath?: string | null
  gatewayToolsCache?: GatewayToolsCache
  /** BL-454: the reply's Stop, handed to the gateway call so it ends the remote call or STDIO process. */
  abortSignal?: AbortSignal | null
}): Promise<Record<string, any>> {
  return executeSharedDynamicMcpUse({
    p5ApiRun: input.p5ApiRun,
    userId: input.userId,
    agentId: input.agentId ?? null,
    agentMetadata: input.agentMetadata ?? null,
    toolName: input.toolName,
    params: input.params,
    selectedGateways: input.selectedGateways,
    mcpGatewayScope: input.mcpGatewayScope,
    dcmDisplaySettings: input.dcmDisplaySettings ?? null,
    projectPath: input.projectPath ?? null,
    gatewayToolsCache: input.gatewayToolsCache,
    internalToolError: `Tool "${input.toolName.trim()}" is internal-only and not callable through Batshit Tool Use.`,
    abortSignal: input.abortSignal ?? null
  })
}

async function nativeCliToolFind(input: {
  userId: string
  agentId?: string | null
  query?: string
  limit?: number
  includeSchema?: boolean
  selectedCliToolIds?: string[]
}): Promise<Record<string, any>> {
  return await findCliTools({
    userId: input.userId,
    agentId: input.agentId ?? null,
    // Every caller hands over a list the server resolved (BL-686): the in-process turn's, or
    // the dispatch's `resolveDispatchCliToolScope`. Absent reads the agent's saved list.
    cliToolScope: input.selectedCliToolIds,
    query: input.query,
    limit: input.limit,
    includeSchema: input.includeSchema
  })
}

async function nativeCliToolUse(input: {
  /** Server-owned identity; never accepted from model input. */
  processOwner?: HostCommandOwner
  userId: string
  agentId?: string | null
  sessionId?: string
  toolId: string
  cliInput?: Record<string, any>
  allowRisky?: boolean
  /** SA-116 DL-116-14 — the same server-owned approval a Fabric control spends. */
  approval?: ControlApprovalGrant | null
  projectPath?: string | null
  selectedCliToolIds?: string[]
  /** PR #106 review F-5 — the caller's lane, so the CLI-tool card lands where it can be clicked. */
  actorType?: ControlActorType
  abortSignal?: AbortSignal | null
}): Promise<Record<string, any>> {
  const toolId = input.toolId.trim()
  const cliInput =
    input.cliInput && typeof input.cliInput === 'object' && !Array.isArray(input.cliInput)
      ? input.cliInput
      : {}

  return await executeCliTool({
    userId: input.userId,
    processOwner: input.processOwner,
    agentId: input.agentId ?? null,
    sessionId: input.sessionId,
    toolId,
    input: cliInput,
    // A server-resolved list, as in `nativeCliToolFind` (BL-686).
    cliToolScope: input.selectedCliToolIds,
    allowRisky: input.allowRisky === true,
    approval: input.approval ?? null,
    projectPath: input.projectPath ?? null,
    actorType: input.actorType
  }, { abortSignal: input.abortSignal })
}

function buildBatshitToolUseExample(ref: string, inputHint: string): string {
  if (inputHint.includes('no input')) {
    return `native_batshit_tool_use({ ref: "${ref}" })`
  }
  const objectHintMatch = inputHint.match(/input:\s*\{\s*([^}]+?)\s*\}/i) ??
    inputHint.match(/\brequired:\s*([^;]+)/i)
  if (objectHintMatch?.[1]) {
    const fields = objectHintMatch[1]
      .split(',')
      .map((part) => part.trim())
      .map((part) => {
        const name = part.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*(?::|\s)/)?.[1]
        if (!name || name === '...' || name.toLowerCase() === 'input') return null
        const normalized = part.toLowerCase()
        let placeholder = '"<value>"'
        if (normalized.includes('boolean')) placeholder = 'false'
        else if (normalized.includes('number') || normalized.includes('integer')) placeholder = '0'
        else if (normalized.includes('array')) placeholder = '[]'
        else if (normalized.includes('object')) placeholder = '{}'
        else if (normalized.includes('string') || normalized.includes('path')) placeholder = '"<string>"'
        return `${name}: ${placeholder}`
      })
      .filter((entry): entry is string => Boolean(entry))
      .slice(0, 4)
    if (fields.length > 0) {
      return `native_batshit_tool_use({ ref: "${ref}", input: { ${fields.join(', ')} } })`
    }
  }
  return `native_batshit_tool_use({ ref: "${ref}", input: { ... } })`
}

function mapMcpSearchResult(entry: Record<string, any>, schemaMode: BatshitToolSchemaMode): BatshitToolSearchResult {
  const toolName = typeof entry.toolName === 'string' ? entry.toolName : 'unknown-tool'
  const title =
    typeof entry.originalToolName === 'string' && entry.originalToolName.trim().length > 0
      ? entry.originalToolName.trim()
      : toolName
  const description = typeof entry.description === 'string' ? entry.description : ''
  const inputSchema =
    entry.inputSchema && typeof entry.inputSchema === 'object'
      ? (entry.inputSchema as Record<string, any>)
      : undefined
  const hint =
    schemaMode === 'none'
      ? undefined
      : typeof entry.schemaHint === 'string' && entry.schemaHint.trim()
        ? entry.schemaHint.trim()
        : buildCompactJsonSchemaHint(inputSchema) ?? 'input schema unavailable'
  const ref = buildBatshitToolRef('mcp', toolName)
  return {
    ref,
    family: 'mcp',
    title,
    description,
    hint,
    useExample: buildBatshitToolUseExample(ref, hint ?? ''),
    source:
      typeof entry.gatewayName === 'string' && entry.gatewayName.trim().length > 0
        ? entry.gatewayName
        : typeof entry.groupName === 'string'
          ? entry.groupName
          : undefined,
    ...(schemaMode === 'full' && inputSchema ? { inputSchema } : {}),
    raw: entry
  }
}

function mapCliSearchResult(entry: Record<string, any>, schemaMode: BatshitToolSchemaMode): BatshitToolSearchResult {
  const toolId = typeof entry.toolId === 'string' ? entry.toolId : 'unknown-tool'
  const title = typeof entry.title === 'string' ? entry.title : toolId
  const description = typeof entry.description === 'string' ? entry.description : ''
  const inputSchema =
    entry.inputSchema && typeof entry.inputSchema === 'object'
      ? (entry.inputSchema as Record<string, any>)
      : undefined
  const hint =
    schemaMode === 'none'
      ? undefined
      : typeof entry.schemaHint === 'string' && entry.schemaHint.trim().length > 0
        ? entry.schemaHint.trim()
        : buildCompactJsonSchemaHint(inputSchema) ??
          'input schema unavailable'
  const ref = buildBatshitToolRef('cli', toolId)
  return {
    ref,
    family: 'cli',
    title,
    description,
    hint,
    useExample: buildBatshitToolUseExample(ref, hint ?? ''),
    source: typeof entry.executable === 'string' ? entry.executable : undefined,
    ...(schemaMode === 'full' && inputSchema ? { inputSchema } : {}),
    raw: entry
  }
}

function mapControlSearchResult(
  family: 'artifact' | 'fabric' | 'batshit',
  entry: Record<string, any>,
  schemaMode: BatshitToolSchemaMode
): BatshitToolSearchResult {
  const controlId = typeof entry.controlId === 'string' ? entry.controlId : 'unknown-control'
  const title = typeof entry.title === 'string' ? entry.title : controlId
  const description = typeof entry.description === 'string' ? entry.description : ''
  const inputSchema =
    entry.inputSchema && typeof entry.inputSchema === 'object'
      ? (entry.inputSchema as Record<string, any>)
      : undefined
  const schemaHint =
    typeof entry.schemaHint === 'string' && entry.schemaHint.trim().length > 0
      ? entry.schemaHint.trim()
      : null
  const hint =
    schemaMode === 'none'
      ? undefined
      : schemaHint
        ? schemaHint
        : buildCompactJsonSchemaHint(inputSchema) ??
          'input schema unavailable'
  const ref = buildBatshitToolRef(family, controlId)
  const risk =
    entry.riskLevel === 'confirm' || entry.riskLevel === 'restricted' ? entry.riskLevel : 'safe'
  return {
    ref,
    family,
    title,
    description,
    hint,
    useExample: buildBatshitToolUseExample(ref, hint ?? ''),
    riskLevel: risk,
    source: typeof entry.sourceType === 'string' ? entry.sourceType : undefined,
    ...(schemaMode === 'full' && inputSchema ? { inputSchema } : {}),
    raw: entry
  }
}

type NativeFabricHelperControlDefinition = {
  controlId: string
  title: string
  description: string
  inputSchema: Record<string, any>
  schemaHint: string
  tags: string[]
}

// Input schemas stay here with the execution code; identity/title/hint live in the shared
// catalog so the DCM capability index can count this family without importing this module.
const NATIVE_FABRIC_HELPER_INPUT_SCHEMAS: Record<string, Record<string, any>> = {
  [FABRIC_FETCH_ZIP_CONTROL_ID]: ZIP_FETCH_INPUT_SCHEMA_JSON,
  [FABRIC_COMFYUI_WORKFLOWS_CONTROL_ID]: COMFYUI_WORKFLOWS_INPUT_SCHEMA_JSON,
  [FABRIC_COMFYUI_OBJECT_INFO_CONTROL_ID]: COMFYUI_OBJECT_INFO_INPUT_SCHEMA_JSON
}

const NATIVE_FABRIC_HELPER_CONTROLS: NativeFabricHelperControlDefinition[] =
  NATIVE_FABRIC_HELPER_CONTROL_META.map((meta) => ({
    controlId: meta.controlId,
    title: meta.title,
    description: meta.description,
    schemaHint: meta.schemaHint,
    tags: meta.tags,
    inputSchema: NATIVE_FABRIC_HELPER_INPUT_SCHEMAS[meta.controlId]
  }))

function allowedControlEntryIsNativeFabricHelperOnly(entry: string): boolean {
  const normalized = entry.trim()
  if (!normalized) return false
  if (normalized === FABRIC_COMFYUI_ALLOWED_CONTROL_ID) return true
  return NATIVE_FABRIC_HELPER_CONTROLS.some((definition) => definition.controlId === normalized)
}

function isNativeFabricHelperControlId(controlId: string): boolean {
  const normalized = controlId.trim()
  if (!normalized) return false
  return NATIVE_FABRIC_HELPER_CONTROLS.some((definition) => definition.controlId === normalized)
}

function scoreNativeFabricHelperMatch(query: string, definition: NativeFabricHelperControlDefinition): number {
  if (!query) return 1
  const normalizedQuery = query.trim().toLowerCase()
  const haystack = [
    definition.controlId,
    definition.title,
    definition.description,
    definition.schemaHint,
    ...definition.tags
  ].join(' ').toLowerCase()
  if (definition.controlId.toLowerCase() === normalizedQuery) return 300
  if (definition.controlId.toLowerCase().includes(normalizedQuery)) return 160
  if (definition.title.toLowerCase().includes(normalizedQuery)) return 120
  if (haystack.includes(normalizedQuery)) return 80

  const queryTokens = tokenizeSearchTerms(normalizedQuery)
  if (queryTokens.length === 0) return 0
  const haystackTokens = new Set(tokenizeSearchTerms(haystack))
  let matched = 0
  for (const token of queryTokens) {
    if (haystackTokens.has(token)) matched += 1
  }
  if (matched === queryTokens.length) return 60 + matched
  if (matched > 0) return 25 + matched
  return 0
}

function findNativeFabricHelperControls(input: {
  query: string
  schemaMode: BatshitToolSchemaMode
  allowedControlIds?: string[]
  limit: number
}): { results: BatshitToolSearchResult[]; totalMatches: number } {
  const entries = NATIVE_FABRIC_HELPER_CONTROLS
    .filter((definition) => isControlIdAllowedByList(definition.controlId, input.allowedControlIds))
    .map((definition) => ({
      definition,
      score: scoreNativeFabricHelperMatch(input.query, definition)
    }))
    .filter((entry) => !input.query || entry.score > 0)
    .sort((left, right) => right.score - left.score || left.definition.controlId.localeCompare(right.definition.controlId))

  const results = entries.slice(0, input.limit).map(({ definition }) =>
    mapControlSearchResult(
      'fabric',
      {
        controlId: definition.controlId,
        title: definition.title,
        description: definition.description,
        inputSchema: definition.inputSchema,
        schemaHint: definition.schemaHint,
        riskLevel: 'safe',
        status: 'published',
        sourceType: 'core',
        tags: definition.tags
      },
      input.schemaMode
    )
  )

  return {
    results,
    totalMatches: entries.length
  }
}

function resolveBrokerPresentation(
  family: BatshitToolFamily,
  target: string,
  payload?: Record<string, any>
): { operationKind: BatshitToolUseResponse['operationKind']; rendererFamily: BatshitToolUseResponse['rendererFamily'] } {
  if (family === 'fabric' && target === FABRIC_FETCH_ZIP_CONTROL_ID) {
    return {
      operationKind: 'fetch_zip',
      rendererFamily: 'generic_tool'
    }
  }
  if (family === 'batshit' && target === API_UTILITY_CONTROL_IDS.webSearch) {
    return { operationKind: 'web_search', rendererFamily: 'web_search' }
  }
  if (family === 'batshit' && target === API_UTILITY_CONTROL_IDS.workers) {
    return { operationKind: 'workers', rendererFamily: 'workers' }
  }
  if (family === 'batshit' && target === API_UTILITY_CONTROL_IDS.skill) {
    return payload?.action === 'list' ? { operationKind: 'unknown_tool', rendererFamily: 'generic_tool' }
      : { operationKind: 'skill_read', rendererFamily: 'skill_read' }
  }
  if (family === 'batshit' && target === API_UTILITY_CONTROL_IDS.subagent) {
    return { operationKind: 'subagent', rendererFamily: 'subagent' }
  }

  return {
    operationKind: BATSHIT_TOOL_OPERATION_KIND_BY_FAMILY[family],
    rendererFamily: family === 'cli' ? 'cli_tool' : 'generic_tool'
  }
}

async function executeNativeFabricHelperControl(input: {
  userId: string
  agentId?: string | null
  sessionId?: string | null
  messageId?: string | null
  actorType?: ControlActorType
  controlId: string
  payload: Record<string, any>
  backend: NativeExecutionBackend
}): Promise<Record<string, any> | null> {
  if (input.controlId === FABRIC_FETCH_ZIP_CONTROL_ID) {
    return await nativeFetchZip({
      userId: input.userId,
      agentId: input.agentId,
      sessionId: input.sessionId,
      messageId: input.messageId,
      actorType: input.actorType,
      zipId: typeof input.payload.zipId === 'string' ? input.payload.zipId : '',
      includeContent: input.payload.includeContent,
      maxChars: input.payload.maxChars,
      offset: input.payload.offset
    })
  }

  if (input.controlId === FABRIC_COMFYUI_WORKFLOWS_CONTROL_ID) {
    return nativeComfyUiWorkflows({
      backend: input.backend,
      action: input.payload.action,
      baseUrl: input.payload.baseUrl,
      workflowName: input.payload.workflowName,
      includeWorkflow: input.payload.includeWorkflow,
      limit: input.payload.limit,
      timeoutMs: input.payload.timeoutMs
    })
  }

  if (input.controlId === FABRIC_COMFYUI_OBJECT_INFO_CONTROL_ID) {
    return nativeComfyUiObjectInfo({
      backend: input.backend,
      baseUrl: input.payload.baseUrl,
      includeSchema: input.payload.includeSchema,
      classTypes: input.payload.classTypes,
      maxNodes: input.payload.maxNodes,
      timeoutMs: input.payload.timeoutMs
    })
  }

  return null
}

function mapAgentBrowserSearchResult(
  entry: Record<string, any>,
  schemaMode: BatshitToolSchemaMode
): BatshitToolSearchResult {
  const toolName = typeof entry.toolName === 'string' ? entry.toolName : 'unknown-command'
  const title = toolName
  const description = typeof entry.summary === 'string' ? entry.summary : ''
  const paramsHint =
    typeof entry.paramsHint === 'string' && entry.paramsHint.trim().length > 0
      ? entry.paramsHint.trim()
      : typeof entry.argsHint === 'string' && entry.argsHint.trim().length > 0
        ? entry.argsHint.trim()
        : null
  const hint = schemaMode === 'none' ? undefined : paramsHint ? `input: ${paramsHint}` : 'input: command params object.'
  const ref = buildBatshitToolRef('agent_browser', toolName)
  return {
    ref,
    family: 'agent_browser',
    title,
    description,
    hint,
    useExample: buildBatshitToolUseExample(ref, hint ?? ''),
    source: typeof entry.cliCommand === 'string' ? entry.cliCommand : undefined,
    raw: entry
  }
}

async function nativeBatshitToolSearch(input: BatshitToolSearchInput & {
  apiUtilityScope?: ApiUtilityScope
  p5ApiRun?: import('./appActions/mcp/originalTask').P5ApiOriginalRun
  actorType?: ControlActorType
  delegatedRun?: boolean
  userId: string
  agentId?: string | null
  /** BL-186 — a delegated run's own id: the artifact family's allowlists are judged by it. */
  controlScopeAgentId?: string | null
  agentMetadata?: Record<string, any> | null
  mcpGatewayScope?: string[] | null
  selectedGateways?: string[]
  selectedCliToolIds?: string[]
  dcmDisplaySettings?: AgentDcmDisplaySettings | null
  allowedFamilies: BatshitToolFamily[]
  runtimeMode: ControlRuntimeMode
  fabricAllowedControlIds?: string[]
  allowArtifactRuntimeTools?: boolean
  projectPath?: string | null
  gatewayToolsCache?: GatewayToolsCache
}): Promise<BatshitToolSearchResponse> {
  const normalizedLimit = clamp(parseInteger(input.limit) ?? DEFAULT_DYNAMIC_RESULTS, 1, MAX_DYNAMIC_RESULTS)
  const query = typeof input.query === 'string' ? input.query.trim() : ''
  const schemaMode = normalizeBatshitToolSchemaMode(input)
  const includeSchema = schemaMode !== 'none'
  const resolvedFamilies = resolveBatshitToolSearchFamilies({
    family: input.family,
    families: input.families,
    allowedFamilies: input.allowedFamilies
  })
  // Domain narrows the caller's existing family ceiling before any provider/helper
  // search, count or limit. It cannot enable a family the caller did not have.
  const families = input.domain === 'agent-settings'
    ? resolvedFamilies.families.filter(family => family === 'fabric' || family === 'batshit') : resolvedFamilies.families
  const { unavailableFamilies } = resolvedFamilies

  const results: BatshitToolSearchResult[] = []
  let totalMatches = 0

  for (const family of families) {
    if (family === 'mcp') {
      const found = await nativeDynamicMcpFind({
        p5ApiRun: input.p5ApiRun,
        userId: input.userId,
        agentId: input.agentId ?? null,
        agentMetadata: input.agentMetadata ?? null,
        query,
        limit: normalizedLimit,
        includeSchema,
        selectedGateways: input.selectedGateways,
        mcpGatewayScope: input.mcpGatewayScope,
        dcmDisplaySettings: input.dcmDisplaySettings ?? null,
        projectPath: input.projectPath ?? null,
        gatewayToolsCache: input.gatewayToolsCache
      })
      const entries = Array.isArray(found.results) ? found.results : []
      totalMatches += typeof found.totalMatches === 'number' ? found.totalMatches : entries.length
      results.push(...entries.map((entry) => mapMcpSearchResult(entry, schemaMode)))
      continue
    }

    if (family === 'cli') {
      const found = await nativeCliToolFind({
        userId: input.userId,
        agentId: input.agentId ?? null,
        query,
        limit: normalizedLimit,
        includeSchema,
        selectedCliToolIds: input.selectedCliToolIds
      })
      const entries = Array.isArray(found.results) ? found.results : []
      totalMatches += typeof found.totalMatches === 'number' ? found.totalMatches : entries.length
      results.push(...entries.map((entry) => mapCliSearchResult(entry, schemaMode)))
      continue
    }

    if (family === 'artifact') {
      const found = await findControls({
        userId: input.userId,
        agentId: input.controlScopeAgentId ?? input.agentId ?? undefined,
        query,
        runtimeMode: input.runtimeMode,
        includeSchema,
        limit: normalizedLimit,
        allowedControlIds: Array.from(ARTIFACT_RUNTIME_ALLOWED_CONTROL_IDS)
      })
      const entries = Array.isArray(found.results) ? found.results : []
      totalMatches += typeof found.totalMatches === 'number' ? found.totalMatches : entries.length
      results.push(...entries.map((entry) => mapControlSearchResult(family, entry, schemaMode)))
      continue
    }

    if (family === 'fabric' || family === 'batshit') {
      // Both namespaces share one scoped registry search. Filter before its count/limit.
      if (families.indexOf(family) !== families.findIndex((entry) => entry === 'fabric' || entry === 'batshit')) continue
      const controlFamilies = families.filter((entry): entry is 'fabric' | 'batshit' => entry === 'fabric' || entry === 'batshit')
      const helperFound = input.domain !== 'agent-settings' && controlFamilies.includes('fabric')
        ? findNativeFabricHelperControls({ query, schemaMode, allowedControlIds: input.fabricAllowedControlIds, limit: normalizedLimit })
        : { results: [], totalMatches: 0 }
      const shouldSearchRegistry = (input.fabricAllowedControlIds ?? []).some((entry) => !allowedControlEntryIsNativeFabricHelperOnly(entry))
      const found = shouldSearchRegistry ? await findControls({
        apiUtilityScope: input.apiUtilityScope,
        p5McpOwner: input.p5ApiRun,
        actorType: input.actorType,
        delegatedRun: input.delegatedRun,
        ...(input.delegatedRun && input.apiUtilityScope ? { delegatedAllowedControlIds:
          readApiUtilities(input.apiUtilityScope, input).map(entry => entry.controlId) } : {}),
        domain: input.domain,
        userId: input.userId,
        agentId: input.agentId ?? undefined,
        query,
        runtimeMode: input.runtimeMode,
        includeSchema,
        limit: normalizedLimit,
        allowedControlIds: input.fabricAllowedControlIds ?? [],
        brokerFamilies: controlFamilies,
        excludedControlIds: NATIVE_FABRIC_HELPER_CONTROL_META.map((entry) => entry.controlId)
      }) : { results: [], totalMatches: 0 }
      const entries = Array.isArray(found.results) ? found.results : []
      totalMatches += found.totalMatches + helperFound.totalMatches
      results.push(...entries.map((entry) => mapControlSearchResult(isBatshitUtilityControlId(entry.controlId) ? 'batshit' : 'fabric', entry, schemaMode)))
      results.push(...helperFound.results)
      continue
    }

    if (family === 'agent_browser') {
      const found = await nativeAgentBrowserFind({
        userId: input.userId,
        query,
        limit: normalizedLimit,
      })
      const entries = Array.isArray(found.results) ? found.results : []
      totalMatches += typeof found.totalMatches === 'number' ? found.totalMatches : entries.length
      results.push(...entries.map((entry) => mapAgentBrowserSearchResult(entry, schemaMode)))
    }
  }

  return {
    results: results.slice(0, normalizedLimit),
    totalMatches,
    query,
    limit: normalizedLimit,
    schemaMode,
    families,
    ...(unavailableFamilies.length > 0 ? { unavailableFamilies } : {}),
    operationKind: 'tool_find',
    rendererFamily: 'tool_find'
  }
}

async function nativeBatshitToolUse(input: BatshitToolUseInput & {
  apiUtilityScope?: ApiUtilityScope
  apiUtilityInvocation?: ApiUtilityInvocation
  p5ApiRun?: import('./appActions/mcp/originalTask').P5ApiOriginalRun

  /** Server-owned identity; never accepted from model input. */
  processOwner?: HostCommandOwner
  userId: string
  agentId?: string | null
  messageId?: string | null
  agentMetadata?: Record<string, any> | null
  sessionId?: string
  mcpGatewayScope?: string[] | null
  selectedGateways?: string[]
  selectedCliToolIds?: string[]
  dcmDisplaySettings?: AgentDcmDisplaySettings | null
  projectPath?: string | null
  allowedFamilies: BatshitToolFamily[]
  runtimeMode: ControlRuntimeMode
  fabricAllowedControlIds?: string[]
  executionBackend?: NativeExecutionBackend
  gatewayToolsCache?: GatewayToolsCache
  /**
   * SA-116 P2 — the server-owned approval this call is spending, or null.
   *
   * Set ONLY from send-routed's resume, matched on the SDK `toolCallId`. Never from model
   * input: `allowRisky` reaches this function too and is ignored by the gate on every lane
   * but a Portable Skill Token.
   */
  approvalGrant?: ControlApprovalGrant | null
  /**
   * SA-117 / PR #106 review F-1 — which lane the caller authenticated on, handed to
   * `useControl`'s identity gate. The dispatch route passes what `resolveNativeToolUser`
   * returned (so a service-token caller is refused `sys.dm.*` here exactly as it is on
   * `/api/controls/use`); the in-process broker passes `'in-process'`. Never defaulted here.
   */
  actorType: ControlActorType
  /** A server-owned in-process Subagent or Worker run. */
  delegatedRun?: boolean
  /** BL-186 — that delegated run's own id, whose allowlists apply. */
  scopeAgentId?: string | null
  /**
   * The server-owned Stop of the reply this call belongs to. Agent Browser and saved CLI
   * runners receive it separately from model-supplied tool input and approval authority.
   */
  abortSignal?: AbortSignal | null
  executeControlUse?: (
    controlInput: ControlUseInput,
    allowedControlIds: string[]
  ) => Promise<Record<string, any>>
}): Promise<BatshitToolUseResponse> {
  const parsed = parseBatshitToolRef(input.ref)
  if (input.apiUtilityScope && parsed.family === 'batshit' && isApiUtilityControlId(parsed.target) && input.ref !== `batshit:${parsed.target}`) {
    return { success: false, ref: input.ref, family: parsed.family, target: parsed.target,
      operationKind: 'fabric_use', rendererFamily: 'generic_tool', code: 'OUT_OF_SCOPE',
      error: `This API utility requires the exact ref batshit:${parsed.target}.` }
  }
  if (!input.allowedFamilies.includes(parsed.family)) {
    return {
      success: false,
      ref: input.ref,
      family: parsed.family,
      target: parsed.target,
      operationKind: BATSHIT_TOOL_OPERATION_KIND_BY_FAMILY[parsed.family],
      rendererFamily: parsed.family === 'cli' ? 'cli_tool' : 'generic_tool',
      code: 'OUT_OF_SCOPE',
      error: `${BATSHIT_TOOL_FAMILY_LABELS[parsed.family]} tools are not enabled for this actor/runtime.`
    }
  }

  // Exact private API utilities share one canonical argument owner with their
  // formatter and saved semantic event. Legacy generic brokers keep their
  // historical top-level/params normalization; those aliases cannot feed a
  // migrated callback when its raw nested input was absent or incomplete.
  const payload = parsed.family === 'batshit' && isApiUtilityControlId(parsed.target) && input.apiUtilityScope
    ? input.input ?? {}
    : normalizeBatshitToolUsePayload(input)
  const { operationKind, rendererFamily } = resolveBrokerPresentation(parsed.family, parsed.target, payload)
  let routed: Record<string, any>

  if (parsed.family === 'mcp') {
    routed = await nativeDynamicMcpUse({
      p5ApiRun: input.p5ApiRun,
      userId: input.userId,
      agentId: input.agentId ?? null,
      agentMetadata: input.agentMetadata ?? null,
      toolName: parsed.target,
      params: payload,
      selectedGateways: input.selectedGateways,
      mcpGatewayScope: input.mcpGatewayScope,
      dcmDisplaySettings: input.dcmDisplaySettings ?? null,
      projectPath: input.projectPath ?? null,
      gatewayToolsCache: input.gatewayToolsCache,
      abortSignal: input.abortSignal
    })
  } else if (parsed.family === 'cli') {
    routed = await nativeCliToolUse({
      userId: input.userId,
      processOwner: input.processOwner,
      agentId: input.agentId ?? null,
      sessionId: input.sessionId,
      toolId: parsed.target,
      cliInput: payload,
      allowRisky: input.allowRisky === true,
      approval: input.approvalGrant ?? null,
      projectPath: input.projectPath ?? null,
      selectedCliToolIds: input.selectedCliToolIds,
      actorType: input.actorType,
      abortSignal: input.abortSignal
    })
  } else if (parsed.family === 'artifact' || parsed.family === 'fabric' || parsed.family === 'batshit') {
    const controlInput: ControlUseInput = {
      controlId: parsed.target,
      input: payload,
      dryRun: input.dryRun === true,
      allowRisky: input.allowRisky === true
    }
    const allowedControlIds =
      parsed.family === 'artifact'
        ? Array.from(ARTIFACT_RUNTIME_ALLOWED_CONTROL_IDS)
        : input.fabricAllowedControlIds ?? []
    if ((parsed.family === 'fabric' || parsed.family === 'batshit') && !isControlIdAllowedByList(parsed.target, allowedControlIds)) {
      return {
        success: false,
        ref: input.ref,
        family: parsed.family,
        target: parsed.target,
        operationKind,
        rendererFamily,
        code: 'OUT_OF_SCOPE',
        error: `${BATSHIT_TOOL_FAMILY_LABELS[parsed.family]} tools are not enabled for this actor/runtime; control "${parsed.target}" is out of scope.`
      }
    }
    const nativeHelperResult =
      parsed.family === 'fabric' && isControlIdAllowedByList(parsed.target, allowedControlIds)
        ? await executeNativeFabricHelperControl({
            userId: input.userId,
            agentId: input.agentId,
            sessionId: input.sessionId,
            messageId: input.messageId,
            actorType: input.actorType,
            controlId: parsed.target,
            payload,
            backend: input.executionBackend ?? getDefaultNativeExecutionBackend()
          })
        : null
    if (nativeHelperResult) {
      routed = {
        success: nativeHelperResult.success === false ? false : true,
        ...nativeHelperResult,
        controlId: parsed.target,
        riskLevel: 'safe',
        status: 'published'
      }
    } else {
      routed = input.executeControlUse
        ? await input.executeControlUse(controlInput, allowedControlIds)
        : await useControl({
            apiUtilityScope: input.apiUtilityScope,
            apiUtilityInvocation: input.apiUtilityInvocation,
            userId: input.userId,
            agentId: input.agentId ?? undefined,
            sessionId: input.sessionId,
            runtimeMode: input.runtimeMode,
            controlId: parsed.target,
            input: normalizeNativeControlUseInput(controlInput as Record<string, any>),
            dryRun: input.dryRun === true,
            allowRisky: input.allowRisky === true,
            approval: input.approvalGrant ?? undefined,
            actorType: input.actorType,
            delegatedRun: input.delegatedRun === true,
            scopeAgentId: input.scopeAgentId ?? null,
            selectedGateways: input.selectedGateways,
            mcpGatewayScope: input.mcpGatewayScope,
            allowedControlIds,
            // BL-454 review: `sys.mcp.dynamic.use` hands it to the gateway call. Only a real
            // signal counts, because the model's input is spread into this call.
            abortSignal: input.abortSignal instanceof AbortSignal ? input.abortSignal : undefined
          })
    }
  } else {
    routed = await nativeAgentBrowserUse({
      userId: input.userId,
      sessionId: input.sessionId,
      toolName: parsed.target,
      params: payload,
      // The model's input is spread into this call and its schema passes unknown keys through,
      // so only a real signal counts.
      abortSignal: input.abortSignal instanceof AbortSignal ? input.abortSignal : undefined
    })
  }

  if (isApiUtilityControlId(parsed.target) && input.apiUtilityScope) {
    const details = routed?.error && typeof routed.error === 'object' ? routed.error.details : undefined
    const raw = routed?.result ?? (details?.success === false && typeof details.error === 'string' ? details : undefined)
    if (raw && typeof raw === 'object') routed = { ...routed, result: raw }
  }
  return propagateCommandModelCapture(routed, {
    ...(routed ?? {}),
    ref: input.ref,
    family: parsed.family,
    target: parsed.target,
    ...(isApiUtilityControlId(parsed.target) && input.apiUtilityScope ? { controlId: parsed.target } : {}),
    ...(parsed.target === API_UTILITY_CONTROL_IDS.subagent
      ? readApiUtilityInvocationTarget(input.apiUtilityScope, input.apiUtilityInvocation) ?? {} : {}),
    operationKind,
    rendererFamily
  })
}

function formatBatshitToolSearchModelOutput() {
  return async ({ output }: { output: any }) => {
    if (output && typeof output === 'object' && Array.isArray((output as any).results)) {
      const results = (output as any).results as Array<Record<string, any>>
      const totalMatches =
        typeof (output as any).totalMatches === 'number' ? (output as any).totalMatches : results.length
      const families = Array.isArray((output as any).families)
        ? (output as any).families.map((entry: unknown) => String(entry)).join(', ')
        : 'all'
      const lines = results.flatMap((entry) => {
        const ref = typeof entry.ref === 'string' ? entry.ref : 'unknown:unknown'
        const family = normalizeBatshitToolFamily(entry.family) ?? 'mcp'
        const title = typeof entry.title === 'string' && entry.title.trim().length > 0 ? entry.title : ref
        const description =
          typeof entry.description === 'string' && entry.description.trim().length > 0
            ? entry.description.trim()
            : ''
        const source =
          typeof entry.source === 'string' && entry.source.trim().length > 0
            ? ` source=${entry.source.trim()}`
            : ''
        const risk =
          typeof entry.riskLevel === 'string' && entry.riskLevel !== 'safe'
            ? ` risk=${entry.riskLevel}`
            : ''
        const resultLines = [
          `- ${family}: ${ref} (${title})${source}${risk}`,
          ...(description ? [`  about: ${description}`] : [])
        ]
        if (typeof entry.hint === 'string' && entry.hint.trim().length > 0) {
          resultLines.push(`  hint: ${entry.hint.trim()}`)
        }
        if (typeof entry.useExample === 'string' && entry.useExample.trim().length > 0) {
          resultLines.push(`  example: ${entry.useExample.trim()}`)
        }
        if (entry.inputSchema && typeof entry.inputSchema === 'object') {
          resultLines.push(`  full_schema: ${JSON.stringify(entry.inputSchema)}`)
        }
        return resultLines
      })
      const unavailable = Array.isArray((output as any).unavailableFamilies)
        ? ((output as any).unavailableFamilies as Array<Record<string, any>>)
            .map((entry) => {
              const family = typeof entry.family === 'string' ? entry.family : 'unknown'
              const reason = typeof entry.reason === 'string' ? entry.reason : 'not enabled'
              return `- ${family}: ${reason}`
            })
        : []

      return {
        type: 'text' as const,
        value: [
          `Batshit tools found: ${results.length} (total matches: ${totalMatches}; families: ${families})`,
          ...(lines.length > 0 ? lines : ['- none']),
          ...(unavailable.length > 0 ? ['', 'unavailable_families:', ...unavailable] : []),
          '',
          'Use native_batshit_tool_use with one exact ref from the results. Put capability-specific fields inside input.'
        ].join('\n')
      }
    }

    return {
      type: 'json' as const,
      value: output ?? null
    }
  }
}

function stringifyBatshitToolModelValue(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value ?? null, null, 2)
  } catch {
    return String(value ?? '')
  }
}

function formatBrokerFetchZipModelValue(output: Record<string, any>): string | null {
  if (output.operationKind !== 'fetch_zip' && output.target !== FABRIC_FETCH_ZIP_CONTROL_ID) {
    return null
  }
  const payload =
    output.result && typeof output.result === 'object' && !Array.isArray(output.result)
      ? output.result as Record<string, any>
      : output
  const found = payload.found === true
  const zipId = typeof payload.zipId === 'string' ? payload.zipId : String(output.target ?? 'unknown')
  const lines = [
    `fetch_zip ${found ? 'succeeded' : 'not_found'}: ${zipId}`,
    ...(typeof payload.type === 'string' ? [`type: ${payload.type}`] : []),
    ...(typeof payload.description === 'string' && payload.description.trim()
      ? [`description: ${payload.description.trim()}`]
      : []),
    ...(typeof payload.tokens === 'number' ? [`tokens: ${payload.tokens}`] : []),
    ...(typeof payload.offset === 'number' ? [`offset: ${payload.offset}`] : []),
    ...(typeof payload.contentLength === 'number' ? [`total_length: ${payload.contentLength}`] : []),
    ...(payload.contentTruncated === true ? ['content_truncated: true'] : []),
    ...(typeof payload.nextOffset === 'number' ? [`next_offset: ${payload.nextOffset}`] : []),
    ...(typeof payload.readMore === 'string' ? [`read_more: ${payload.readMore}`] : [])
  ]

  if (typeof payload.content === 'string') {
    lines.push('', 'content:', payload.content)
  }
  if (!found && typeof payload.reason === 'string') {
    lines.push(`reason: ${payload.reason}`)
  }
  return lines.join('\n')
}

function formatComfyUiObjectInfoModelValue(output: Record<string, any>): string | null {
  if (output.target !== FABRIC_COMFYUI_OBJECT_INFO_CONTROL_ID && output.helper !== 'native_comfyui_object_info') {
    return null
  }
  if (output.success === false) {
    const errorObj = output.error && typeof output.error === 'object' ? output.error as Record<string, any> : {}
    return [
      'comfyui_object_info failed',
      `code: ${typeof errorObj.code === 'string' ? errorObj.code : 'BACKEND_UNAVAILABLE'}`,
      `message: ${typeof errorObj.message === 'string' ? errorObj.message : 'Unknown error.'}`
    ].join('\n')
  }
  const preview = Array.isArray(output.availableClassTypesPreview)
    ? output.availableClassTypesPreview.map((entry: unknown) => String(entry))
    : []
  const missing = Array.isArray(output.missingClassTypes)
    ? output.missingClassTypes.map((entry: unknown) => String(entry))
    : []
  const schema = output.schema && typeof output.schema === 'object' ? output.schema : null
  return [
    'comfyui_object_info: success',
    `backend: ${String(output.backend ?? 'unknown')}`,
    ...(typeof output.baseUrl === 'string' ? [`base_url: ${output.baseUrl}`] : []),
    `node_count: ${typeof output.nodeCount === 'number' ? output.nodeCount : 0}`,
    ...(preview.length > 0 ? [`class_types_preview (${preview.length}): ${preview.join(', ')}`] : []),
    ...(missing.length > 0 ? [`missing_class_types: ${missing.join(', ')}`] : []),
    ...(schema
      ? ['', 'schema_json:', stringifyBatshitToolModelValue(schema)]
      : [
          '',
          'schema_hint:',
          'Set includeSchema=true and optional classTypes=[...] when you need exact node input details.'
        ])
  ].join('\n')
}

function formatComfyUiWorkflowsModelValue(output: Record<string, any>): string | null {
  if (output.target !== FABRIC_COMFYUI_WORKFLOWS_CONTROL_ID && output.helper !== 'native_comfyui_workflows') {
    return null
  }
  if (output.success === false) {
    const errorObj = output.error && typeof output.error === 'object' ? output.error as Record<string, any> : {}
    return [
      'comfyui_workflows failed',
      `code: ${typeof errorObj.code === 'string' ? errorObj.code : 'BACKEND_UNAVAILABLE'}`,
      `message: ${typeof errorObj.message === 'string' ? errorObj.message : 'Unknown error.'}`
    ].join('\n')
  }
  const action = output.action === 'get' ? 'get' : 'list'
  if (action === 'list') {
    const workflows = Array.isArray(output.workflows)
      ? output.workflows.map((entry: unknown) => String(entry))
      : []
    return [
      'comfyui_workflows: success',
      'action: list',
      `backend: ${String(output.backend ?? 'unknown')}`,
      ...(typeof output.baseUrl === 'string' ? [`base_url: ${output.baseUrl}`] : []),
      `workflow_count: ${typeof output.workflowCount === 'number' ? output.workflowCount : workflows.length}`,
      ...(workflows.length > 0 ? ['', `workflows (${workflows.length}):`, ...workflows.map((entry) => `- ${entry}`)] : []),
      ...(output.workflowsTruncated === true ? ['', 'workflows_truncated: true'] : [])
    ].join('\n')
  }

  const preview = Array.isArray(output.classTypesPreview)
    ? output.classTypesPreview.map((entry: unknown) => String(entry))
    : []
  return [
    'comfyui_workflows: success',
    'action: get',
    `backend: ${String(output.backend ?? 'unknown')}`,
    ...(typeof output.baseUrl === 'string' ? [`base_url: ${output.baseUrl}`] : []),
    ...(typeof output.workflowName === 'string' ? [`workflow_name: ${output.workflowName}`] : []),
    `workflow_format: ${String(output.workflowFormat ?? 'unknown')}`,
    `workflow_node_count: ${String(output.workflowNodeCount ?? 0)}`,
    ...(preview.length > 0 ? [`class_types_preview (${preview.length}): ${preview.join(', ')}`] : []),
    ...(output.includeWorkflow === true
      ? ['', 'workflow_json:', stringifyBatshitToolModelValue(output.workflow)]
      : ['', 'workflow_hint:', 'Set includeWorkflow=true to receive full workflow JSON.'])
  ].join('\n')
}

function formatSpecializedBrokerUseModelValue(output: Record<string, any>): string | null {
  return (
    formatBrokerFetchZipModelValue(output) ??
    formatComfyUiObjectInfoModelValue(output) ??
    formatComfyUiWorkflowsModelValue(output)
  )
}

/** The API recall finalizer uses its resolved image lane and owned media loader. */
async function applyRecallMediaDelivery(output: any, context: NativeToolContext) {
  const agentId = typeof context.agentId === 'string' ? context.agentId : ''
  return applyRecallMediaDeliveryForLane(output, {
    lane: context.imageDelivery?.lane ?? 'synthetic_user',
    actor: { userId: context.userId, agentId, sessionId: context.sessionId ?? '' },
    loadBytes: ({ memoryId, mediaId }) => loadMemoryMedia(agentId, memoryId, mediaId)
  })
}

function formatBatshitToolUseModelOutput(context: NativeToolContext) {
  return async ({ output: rawOutput, toolCallId }: { output: any; toolCallId?: string }) => {
    const recall = await applyRecallMediaDelivery(rawOutput, context).catch(() => null)
    const output = recall?.output ?? rawOutput

    if (output && typeof output === 'object') {
      const specialized = formatSpecializedBrokerUseModelValue(output as Record<string, any>)
      if (specialized) {
        return {
          type: 'text' as const,
          value: specialized
        }
      }

      const ref = typeof (output as any).ref === 'string' ? (output as any).ref : 'unknown'
      const family = typeof (output as any).family === 'string' ? (output as any).family : 'unknown'
      const target =
        typeof (output as any).target === 'string'
          ? (output as any).target
          : typeof (output as any).controlId === 'string'
            ? (output as any).controlId
            : ref.includes(':')
              ? ref.slice(ref.indexOf(':') + 1)
              : ref
      if ((output as any).success === false) {
        const errorObject =
          (output as any).error && typeof (output as any).error === 'object'
            ? (output as any).error
            : {}
        const error =
          typeof (output as any).error === 'string'
            ? (output as any).error
            : typeof (errorObject as any).message === 'string'
              ? (errorObject as any).message
              : 'Batshit tool use failed.'
        const code =
          typeof (output as any).code === 'string'
            ? (output as any).code
            : typeof (errorObject as any).code === 'string'
              ? (errorObject as any).code
              : null
        const details = (errorObject as any).details
        const approvalIdFromDetails =
          details && typeof details === 'object' && typeof (details as any).approvalId === 'string'
            ? (details as any).approvalId.trim()
            : ''
        /**
         * SA-116 F-P1-3 — the runtime hint and the gate are ONE contract.
         *
         * This string used to say "immediately retry this same ref with allowRisky: true",
         * directly under the pause text that says "Do not retry it yourself". Two
         * contradictory instructions in one tool result, and the moment a card exists the
         * old sentence sends the model into a retry loop, each retry minting another
         * pending record. DL-116-13's seven skill texts are P4's; this one runtime string
         * moved to P2 because P2 is what makes the card real.
         */
        // PR #106 review F-6: a `cli:` ref's pause carries its request at the top level and
        // answers `REQUIRES_APPROVAL`, so both are read here or the managed CLI lanes' hint
        // ("retry after the resume turn") never fired for a CLI tool.
        const approvalRequestFromDetails =
          details && typeof details === 'object' && (details as any).approvalRequest
            ? ((details as any).approvalRequest as Record<string, any>)
            : (output as any).approvalRequest && typeof (output as any).approvalRequest === 'object'
              ? ((output as any).approvalRequest as Record<string, any>)
              : null
        const approvalHint =
          code === 'CONTROL_RISK_REQUIRES_APPROVAL' || code === 'REQUIRES_APPROVAL'
            ? [
                '',
                'approval_hint:',
                // DL-116-13: the wording lives in `controlApprovalPresentation.ts` so the
                // gate's refusal and this hint are one string, and so a test can reach it.
                // It is lane-aware because "do not retry" is true on the API lane and
                // WRONG on the managed CLI lanes, where the model's own retry after the
                // resume turn is what runs the control.
                ...buildControlApprovalPauseGuidance({
                  lane:
                    typeof approvalRequestFromDetails?.lane === 'string'
                      ? approvalRequestFromDetails.lane
                      : null,
                  controlTitle:
                    typeof approvalRequestFromDetails?.controlTitle === 'string'
                      ? approvalRequestFromDetails.controlTitle
                      : target,
                  approvalId: approvalIdFromDetails
                }),
                ...(target === 'sys.voice.engine.complete_local_setup'
                  ? [
                      'Do not switch to sys.voice.engine.register / update / health_check / enable or ad-hoc bash just because this approval gate fired.',
                      'sys.voice.engine.complete_local_setup keeps ownership of TTS/STT launch, readiness, smoke, registration, and enablement.'
                    ]
                  : [])
              ]
            : []
        const promptHint =
          code === 'CONTROL_EXECUTION_FAILED' && /prompt is required/i.test(error)
            ? [
                '',
                'input_hint:',
                'Retry with a non-empty prompt in input.prompt (or top-level prompt).'
              ]
            : []
        return {
          type: 'text' as const,
          value: [
            `batshit_tool_use failed: ${ref}`,
            `family: ${family}`,
            ...(code ? [`code: ${code}`] : []),
            `message: ${error}`,
            ...(details !== undefined ? ['', 'details:', stringifyBatshitToolModelValue(details)] : []),
            ...approvalHint,
              ...promptHint
          ].join('\n')
        }
      }

      const text = [
        `batshit_tool_use succeeded: ${ref}`,
        `family: ${family}`,
        '',
        'result:',
        JSON.stringify(output, null, 2)
      ].join('\n')

      // SA-105 P2: two delivery channels for recalled memory images.
      if (recall && recall.images.length > 0) {
        if (context.imageDelivery?.lane === 'tool_result') {
          if (context.p5ApiRun && context.ephemeralImages && toolCallId) context.ephemeralImages.register(toolCallId, MEMORY_RECALL_CONTROL_ID, recall.images, 'recalled memory media', 'tool_result')
          return buildToolResultImageContentOutput({ text, images: recall.images })
        }
        if (context.imageDelivery?.lane === 'synthetic_user' && context.ephemeralImages) {
          // This lane's tool results serialize as text, so the images cannot
          // ride here. They are handed to `prepareStep`, which appends them as
          // one user message within this run only (DL-105-03).
          context.ephemeralImages.register(
            typeof toolCallId === 'string' ? toolCallId : '',
            MEMORY_RECALL_CONTROL_ID,
            recall.images,
            'recalled memory media'
          )
        }
      }

      return { type: 'text' as const, value: text }
    }

    return {
      type: 'json' as const,
      value: output ?? null
    }
  }
}

async function readSearchProviderError(response: Response): Promise<string | null> {
  try {
    const payload = await response.json()
    const message =
      payload?.error?.message ??
      payload?.error ??
      payload?.message ??
      payload?.detail ??
      payload?.details
    if (typeof message === 'string' && message.trim().length > 0) {
      return message.trim()
    }
  } catch {
    // fall through to text body
  }

  try {
    const text = await response.text()
    if (text.trim().length > 0) return text.trim()
  } catch {
    // ignore text parse errors
  }

  return null
}

async function runWebSearchRequest(
  input: { timeoutMs: number; abortSignal?: AbortSignal },
  run: (signal: AbortSignal) => Promise<Record<string, any>>
): Promise<Record<string, any>> {
  const controller = new AbortController()
  const finished = new AbortController()
  relayAbort({ from: input.abortSignal, to: controller, reason: (source: AbortSignal) => source.reason, until: finished.signal })
  const timer = setTimeout(() => controller.abort(), input.timeoutMs)
  try {
    controller.signal.throwIfAborted()
    const result = await run(controller.signal)
    controller.signal.throwIfAborted()
    return result
  } catch (error) {
    if (input.abortSignal?.aborted) return { success: false, stopped: true, error: 'Search stopped.' }
    const isAbort = controller.signal.aborted || error instanceof DOMException && error.name === 'AbortError'
    return { success: false, error: isAbort ? `Search timed out after ${input.timeoutMs}ms.`
      : `Search request failed: ${error instanceof Error ? error.message : 'Unknown error.'}` }
  } finally {
    clearTimeout(timer)
    finished.abort()
  }
}

async function nativeWebSearchDuckDuckGo(input: {
  query: string
  maxResults: number
  region: string
  safeSearch: 'strict' | 'moderate' | 'off'
  timeoutMs: number
  abortSignal?: AbortSignal
}): Promise<Record<string, any>> {
  const safeSearch = input.safeSearch === 'off' ? '-2' : input.safeSearch === 'strict' ? '1' : '-1'
  const searchUrl = `https://duckduckgo.com/html/?q=${encodeURIComponent(input.query)}&kl=${encodeURIComponent(input.region)}&kp=${safeSearch}`
  return runWebSearchRequest(input, async signal => {
    const response = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'BatshitRoomNativeSearch/1.0 (+https://batshit.ai)'
      },
      signal
    })

    if (!response.ok) {
      return {
        success: false,
        error: `Search provider returned ${response.status}.`
      }
    }

    const html = await response.text()
    const $ = loadHtml(html)
    const results: Array<{ title: string; url: string; snippet: string }> = []

    $('.result').toArray().forEach((element, index) => {
      if (results.length >= input.maxResults) return
      if (index > 50) return

      const link = $(element).find('.result__a').first()
      const rawHref = link.toArray()[0]?.attribs.href || ''
      const title = link.text().trim()
      const snippet = $(element).find('.result__snippet').first().text().trim()

      if (!title || !rawHref) return

      results.push({
        title,
        url: decodeDuckDuckGoUrl(rawHref),
        snippet
      })
    })

    return {
      success: true,
      query: input.query,
      provider: 'duckduckgo-html',
      fetchedAt: new Date().toISOString(),
      results
    }
  })
}

async function nativeWebSearchExa(input: {
  userId: string
  query: string
  maxResults: number
  timeoutMs: number
  searchType: ExaSearchType
  abortSignal?: AbortSignal
}): Promise<Record<string, any>> {
  const apiKey = await apiKeyService.retrieve('exa', input.userId)
  if (!apiKey) {
    return {
      success: false,
      error: 'Exa API key is not configured.'
    }
  }

  return runWebSearchRequest(input, async signal => {
    const response = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey
      },
      body: JSON.stringify({
        query: input.query,
        numResults: input.maxResults,
        type: input.searchType
      }),
      signal
    })

    if (!response.ok) {
      const providerError = await readSearchProviderError(response)
      return {
        success: false,
        error: providerError
          ? `Exa returned ${response.status}: ${providerError}`
          : `Exa returned ${response.status}.`
      }
    }

    const payload = await response.json().catch(() => null)
    const rawResults = Array.isArray(payload?.results) ? payload.results : []
    const results = rawResults
      .slice(0, input.maxResults)
      .map((entry: any) => {
        const title = typeof entry?.title === 'string' ? entry.title.trim() : ''
        const url = typeof entry?.url === 'string' ? entry.url.trim() : ''
        const snippetSource =
          entry?.text ??
          entry?.snippet ??
          (Array.isArray(entry?.highlights) ? entry.highlights.join(' ') : '')
        return {
          title: title || url || 'Untitled result',
          url,
          snippet: truncateSnippet(snippetSource)
        }
      })
      .filter((entry: { url: string }) => entry.url.length > 0)

    return {
      success: true,
      query: input.query,
      provider: 'exa',
      searchType: input.searchType,
      fetchedAt: new Date().toISOString(),
      results
    }
  })
}

async function nativeWebSearchPerplexity(input: {
  userId: string
  query: string
  maxResults: number
  timeoutMs: number
  maxTokensPerPage: number
  abortSignal?: AbortSignal
}): Promise<Record<string, any>> {
  const apiKey = await apiKeyService.retrieve('perplexity', input.userId)
  if (!apiKey) {
    return {
      success: false,
      error: 'Perplexity API key is not configured.'
    }
  }

  return runWebSearchRequest(input, async signal => {
    const response = await fetch('https://api.perplexity.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        query: input.query,
        max_results: input.maxResults,
        max_tokens_per_page: input.maxTokensPerPage
      }),
      signal
    })

    if (!response.ok) {
      const providerError = await readSearchProviderError(response)
      return {
        success: false,
        error: providerError
          ? `Perplexity returned ${response.status}: ${providerError}`
          : `Perplexity returned ${response.status}.`
      }
    }

    const payload = await response.json().catch(() => null)
    const rawResults = Array.isArray(payload?.results) ? payload.results : []
    const results = rawResults
      .slice(0, input.maxResults)
      .map((entry: any) => {
        const title = typeof entry?.title === 'string' ? entry.title.trim() : ''
        const url = typeof entry?.url === 'string' ? entry.url.trim() : ''
        const snippetSource =
          entry?.snippet ??
          entry?.content ??
          entry?.text ??
          (Array.isArray(entry?.highlights) ? entry.highlights.join(' ') : '')
        return {
          title: title || url || 'Untitled result',
          url,
          snippet: truncateSnippet(snippetSource)
        }
      })
      .filter((entry: { url: string }) => entry.url.length > 0)

    return {
      success: true,
      query: input.query,
      provider: 'perplexity',
      maxTokensPerPage: input.maxTokensPerPage,
      fetchedAt: new Date().toISOString(),
      results
    }
  })
}

async function nativeWebSearch(input: {
  /** Server-owned run Stop, never a search argument. */
  abortSignal?: AbortSignal
  userId: string
  query: string
  provider?: string
  exaSearchType?: string
  perplexityMaxTokensPerPage?: number
  maxResults?: number
  region?: string
  safeSearch?: 'strict' | 'moderate' | 'off'
  timeoutMs?: number
}): Promise<Record<string, any>> {
  const query = input.query.trim()
  if (!query) {
    return {
      success: false,
      error: 'Query is required.'
    }
  }

  const maxResults = clamp(
    parseInteger(input.maxResults) ?? DEFAULT_SEARCH_RESULTS,
    1,
    MAX_SEARCH_RESULTS
  )
  const region = typeof input.region === 'string' && input.region.trim().length > 0
    ? input.region.trim()
    : 'us-en'
  const safeSearch = input.safeSearch === 'off' ? 'off' : input.safeSearch === 'strict' ? 'strict' : 'moderate'
  const timeoutMs = clamp(
    parseInteger(input.timeoutMs) ?? DEFAULT_WEB_SEARCH_TIMEOUT_MS,
    1_000,
    MAX_WEB_SEARCH_TIMEOUT_MS
  )

  if (input.abortSignal?.aborted) return { success: false, stopped: true, error: 'Search stopped.' }
  const defaults = await readToolOperationalSettings(input.userId)
  if (input.abortSignal?.aborted) return { success: false, stopped: true, error: 'Search stopped.' }
  const providerResolution = await resolveWebSearchProvider({
    requestedProvider: input.provider,
    globalDefaultProvider: defaults.webSearchProvider,
    userId: input.userId
  })
  const exaSearchType =
    normalizeExaSearchType(input.exaSearchType) ??
    defaults.webSearchExaSearchType
  const perplexityMaxTokensPerPage = clamp(
    parseInteger(input.perplexityMaxTokensPerPage) ??
      defaults.webSearchPerplexityMaxTokensPerPage,
    MIN_PERPLEXITY_MAX_TOKENS_PER_PAGE,
    MAX_PERPLEXITY_MAX_TOKENS_PER_PAGE
  )

  let result: Record<string, any>
  if (providerResolution.resolvedProvider === 'exa') {
    if (!input.userId) {
      result = {
        success: false,
        error: 'Exa requires an authenticated user context.'
      }
    } else {
      result = await nativeWebSearchExa({
        userId: input.userId,
        query,
        maxResults,
        timeoutMs,
        searchType: exaSearchType,
        abortSignal: input.abortSignal
      })
    }
  } else if (providerResolution.resolvedProvider === 'perplexity') {
    if (!input.userId) {
      result = {
        success: false,
        error: 'Perplexity requires an authenticated user context.'
      }
    } else {
      result = await nativeWebSearchPerplexity({
        userId: input.userId,
        query,
        maxResults,
        timeoutMs,
        maxTokensPerPage: perplexityMaxTokensPerPage,
        abortSignal: input.abortSignal
      })
    }
  } else {
    result = await nativeWebSearchDuckDuckGo({
      query,
      maxResults,
      region,
      safeSearch,
      timeoutMs,
      abortSignal: input.abortSignal
    })
  }

  return {
    ...result,
    providerRequested: providerResolution.requestedProvider ?? null,
    providerAgentDefault: providerResolution.agentDefaultProvider ?? null,
    providerAdminDefault: providerResolution.adminDefaultProvider ?? null,
    providerFallbackReason: providerResolution.fallbackReason ?? null,
    providerOptions: {
      exaSearchType,
      perplexityMaxTokensPerPage
    }
  }
}

type NativeComfyUiObjectInfoAttempt = {
  objectInfoUrl: string
  baseUrl: string
  success: boolean
  status?: number
  timedOut?: boolean
  error?: string
  nodeCount?: number
}

type ComfyUiObjectInfoTarget = {
  baseUrl: string
  objectInfoUrl: string
}

function toComfyUiObjectInfoTarget(rawValue: string): ComfyUiObjectInfoTarget | null {
  const trimmed = rawValue.trim()
  if (!trimmed) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '')
  const hasObjectInfoSuffix = normalizedPath.endsWith('/object_info')
  const basePath = hasObjectInfoSuffix
    ? normalizedPath.slice(0, normalizedPath.length - '/object_info'.length)
    : normalizedPath

  const baseUrl = new URL(parsed.toString())
  baseUrl.pathname = basePath || '/'
  baseUrl.search = ''
  baseUrl.hash = ''
  const baseUrlText = baseUrl.toString().replace(/\/$/, '')

  const objectInfoUrl = new URL(baseUrl.toString())
  const objectInfoPath = `${basePath || ''}/object_info`.replace(/\/{2,}/g, '/')
  objectInfoUrl.pathname = objectInfoPath.startsWith('/') ? objectInfoPath : `/${objectInfoPath}`
  objectInfoUrl.search = ''
  objectInfoUrl.hash = ''

  return {
    baseUrl: baseUrlText,
    objectInfoUrl: objectInfoUrl.toString()
  }
}

function buildComfyUiHostFallbackCandidates(
  hostname: string,
  backend: NativeExecutionBackend
): string[] {
  const normalized = hostname.trim().toLowerCase()
  const candidates = [hostname]

  if (backend !== 'docker_sandbox') return candidates

  if (normalized === 'host.docker.internal') {
    candidates.push('127.0.0.1', 'localhost')
    return candidates
  }

  if (normalized === '127.0.0.1') {
    candidates.push('localhost', 'host.docker.internal')
    return candidates
  }

  if (normalized === 'localhost') {
    candidates.push('127.0.0.1', 'host.docker.internal')
  }

  return candidates
}

function expandComfyUiObjectInfoTargetForBackend(
  target: ComfyUiObjectInfoTarget,
  backend: NativeExecutionBackend
): ComfyUiObjectInfoTarget[] {
  let baseUrl: URL
  let objectInfoUrl: URL
  try {
    baseUrl = new URL(target.baseUrl)
    objectInfoUrl = new URL(target.objectInfoUrl)
  } catch {
    return [target]
  }

  const hostCandidates = buildComfyUiHostFallbackCandidates(baseUrl.hostname, backend)
  const seen = new Set<string>()
  const expanded: ComfyUiObjectInfoTarget[] = []

  for (const host of hostCandidates) {
    const candidateBaseUrl = new URL(baseUrl.toString())
    const candidateObjectInfoUrl = new URL(objectInfoUrl.toString())
    candidateBaseUrl.hostname = host
    candidateObjectInfoUrl.hostname = host

    const candidate: ComfyUiObjectInfoTarget = {
      baseUrl: candidateBaseUrl.toString().replace(/\/$/, ''),
      objectInfoUrl: candidateObjectInfoUrl.toString()
    }

    if (seen.has(candidate.objectInfoUrl)) continue
    seen.add(candidate.objectInfoUrl)
    expanded.push(candidate)
  }

  return expanded
}

function expandComfyUiObjectInfoTargetsForBackend(
  targets: ComfyUiObjectInfoTarget[],
  backend: NativeExecutionBackend
): ComfyUiObjectInfoTarget[] {
  const seen = new Set<string>()
  const expanded: ComfyUiObjectInfoTarget[] = []

  for (const target of targets) {
    for (const candidate of expandComfyUiObjectInfoTargetForBackend(target, backend)) {
      if (seen.has(candidate.objectInfoUrl)) continue
      seen.add(candidate.objectInfoUrl)
      expanded.push(candidate)
    }
  }

  return expanded
}

function buildComfyUiObjectInfoTargets(options: {
  backend: NativeExecutionBackend
  baseUrl?: string
}): {
  targets: ComfyUiObjectInfoTarget[]
  aliasUsed: string | null
  requestedBaseUrl: string | null
  error?: string
} {
  const aliasMap = buildRuntimeUrlAliasMap(options.backend)
  const rawBaseUrl = normalizeOptionalString(options.baseUrl)

  if (!rawBaseUrl) {
    const targets = [aliasMap.comfyui_api_desktop, aliasMap.comfyui_api_standalone]
      .map((candidate) => toComfyUiObjectInfoTarget(candidate))
      .filter((candidate): candidate is ComfyUiObjectInfoTarget => Boolean(candidate))
    const expandedTargets = expandComfyUiObjectInfoTargetsForBackend(targets, options.backend)
    return {
      targets: expandedTargets,
      aliasUsed: null,
      requestedBaseUrl: null
    }
  }

  const aliasResolved = resolveRuntimeUrlAlias(rawBaseUrl, options.backend)
  if (aliasResolved) {
    const target = toComfyUiObjectInfoTarget(aliasResolved)
    if (!target) {
      return {
        targets: [],
        aliasUsed: rawBaseUrl,
        requestedBaseUrl: rawBaseUrl,
        error: `Alias "${rawBaseUrl}" resolved to an invalid URL (${aliasResolved}).`
      }
    }
    return {
      targets: expandComfyUiObjectInfoTargetsForBackend([target], options.backend),
      aliasUsed: rawBaseUrl,
      requestedBaseUrl: rawBaseUrl
    }
  }

  const direct = toComfyUiObjectInfoTarget(rawBaseUrl)
  if (!direct) {
    return {
      targets: [],
      aliasUsed: null,
      requestedBaseUrl: rawBaseUrl,
      error:
        `Invalid baseUrl "${rawBaseUrl}". Use an http/https URL or one of: ` +
        `${Object.keys(aliasMap).join(', ')}`
    }
  }

  return {
    targets: expandComfyUiObjectInfoTargetsForBackend([direct], options.backend),
    aliasUsed: null,
    requestedBaseUrl: rawBaseUrl
  }
}

function buildComfyUiBaseUrlCandidates(options: {
  backend: NativeExecutionBackend
  baseUrl?: string
}): {
  baseUrls: string[]
  aliasUsed: string | null
  requestedBaseUrl: string | null
  error?: string
} {
  const resolved = buildComfyUiObjectInfoTargets(options)
  if (resolved.error) {
    return {
      baseUrls: [],
      aliasUsed: resolved.aliasUsed,
      requestedBaseUrl: resolved.requestedBaseUrl,
      error: resolved.error
    }
  }

  const seen = new Set<string>()
  const baseUrls: string[] = []
  for (const target of resolved.targets) {
    if (seen.has(target.baseUrl)) continue
    seen.add(target.baseUrl)
    baseUrls.push(target.baseUrl)
  }

  return {
    baseUrls,
    aliasUsed: resolved.aliasUsed,
    requestedBaseUrl: resolved.requestedBaseUrl
  }
}

type NativeComfyUiWorkflowsAttempt = {
  action: 'list' | 'get'
  baseUrl: string
  requestUrl: string
  success: boolean
  status?: number
  timedOut?: boolean
  error?: string
}

function normalizeComfyUiWorkflowName(rawValue: string): string {
  return rawValue
    .trim()
    .replace(/^\/+/, '')
    .replace(/^workflows\//i, '')
}

function buildComfyUiWorkflowListUrls(baseUrl: string): string[] {
  return [`${baseUrl}/userdata?dir=workflows`, `${baseUrl}/api/userdata?dir=workflows`]
}

function buildComfyUiWorkflowFetchUrls(baseUrl: string, workflowName: string): string[] {
  const normalizedWorkflowName = normalizeComfyUiWorkflowName(workflowName)
  const workflowPath = `workflows/${normalizedWorkflowName}`
  const encodedWorkflowPath = encodeURIComponent(workflowPath)

  return [
    `${baseUrl}/userdata/${encodedWorkflowPath}`,
    `${baseUrl}/api/userdata/${encodedWorkflowPath}`,
    `${baseUrl}/userdata/workflows/${encodeURIComponent(normalizedWorkflowName)}`,
    `${baseUrl}/api/userdata/workflows/${encodeURIComponent(normalizedWorkflowName)}`
  ]
}

function parseComfyUiWorkflowList(payload: unknown): string[] | null {
  if (Array.isArray(payload)) {
    return payload
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(Boolean)
  }

  if (payload && typeof payload === 'object') {
    const candidates = ['items', 'files', 'workflows']
      .map((key) => (payload as Record<string, unknown>)[key])
      .find((value) => Array.isArray(value))

    if (Array.isArray(candidates)) {
      return candidates
        .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
        .filter(Boolean)
    }
  }

  return null
}

function summarizeComfyUiWorkflowPayload(payload: unknown): {
  format: 'api' | 'ui' | 'unknown'
  nodeCount: number
  classTypesPreview: string[]
  classTypesPreviewTruncated: boolean
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      format: 'unknown',
      nodeCount: 0,
      classTypesPreview: [],
      classTypesPreviewTruncated: false
    }
  }

  const asRecord = payload as Record<string, any>
  if (Array.isArray(asRecord.nodes)) {
    const nodes = (asRecord.nodes as Array<Record<string, any>>).filter(
      (node) => node && typeof node === 'object'
    )
    const classTypes = nodes
      .map((node) => (typeof node.type === 'string' ? node.type.trim() : ''))
      .filter(Boolean)
    const uniqueClassTypes = Array.from(new Set(classTypes)).sort((left, right) =>
      left.localeCompare(right)
    )
    const classTypesPreview = uniqueClassTypes.slice(0, 40)
    return {
      format: 'ui',
      nodeCount: nodes.length,
      classTypesPreview,
      classTypesPreviewTruncated: uniqueClassTypes.length > classTypesPreview.length
    }
  }

  const nodeEntries = Object.entries(asRecord).filter(([_, value]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const classType = (value as Record<string, unknown>).class_type
    return typeof classType === 'string' && classType.trim().length > 0
  })
  if (nodeEntries.length > 0) {
    const classTypes = nodeEntries
      .map(([_, value]) => String((value as Record<string, unknown>).class_type).trim())
      .filter(Boolean)
    const uniqueClassTypes = Array.from(new Set(classTypes)).sort((left, right) =>
      left.localeCompare(right)
    )
    const classTypesPreview = uniqueClassTypes.slice(0, 40)
    return {
      format: 'api',
      nodeCount: nodeEntries.length,
      classTypesPreview,
      classTypesPreviewTruncated: uniqueClassTypes.length > classTypesPreview.length
    }
  }

  return {
    format: 'unknown',
    nodeCount: 0,
    classTypesPreview: [],
    classTypesPreviewTruncated: false
  }
}

async function nativeComfyUiWorkflows(input: {
  backend?: NativeExecutionBackend
  baseUrl?: string
  action?: 'list' | 'get'
  workflowName?: string
  includeWorkflow?: boolean
  timeoutMs?: number
  limit?: number
}): Promise<Record<string, any>> {
  const backend =
    normalizeNativeExecutionBackend(input.backend) ?? getDefaultNativeExecutionBackend()
  const timeoutMs = clamp(
    parseInteger(input.timeoutMs) ?? DEFAULT_COMFYUI_WORKFLOW_TIMEOUT_MS,
    1_000,
    MAX_COMFYUI_WORKFLOW_TIMEOUT_MS
  )
  const limit = clamp(
    parseInteger(input.limit) ?? DEFAULT_COMFYUI_WORKFLOW_LIST_LIMIT,
    1,
    MAX_COMFYUI_WORKFLOW_LIST_LIMIT
  )
  const action = input.action === 'get' ? 'get' : 'list'
  const includeWorkflow = input.includeWorkflow === true

  const baseCandidates = buildComfyUiBaseUrlCandidates({
    backend,
    baseUrl: input.baseUrl
  })

  if (baseCandidates.error) {
    return {
      success: false,
      helper: 'native_comfyui_workflows',
      action,
      backend,
      aliasUsed: baseCandidates.aliasUsed,
      requestedBaseUrl: baseCandidates.requestedBaseUrl,
      error: {
        code: 'INVALID_INPUT',
        message: baseCandidates.error,
        details: {
          availableAliases: Object.keys(buildRuntimeUrlAliasMap(backend))
        }
      }
    }
  }

  if (action === 'get') {
    const workflowName = normalizeOptionalString(input.workflowName)
    if (!workflowName) {
      return {
        success: false,
        helper: 'native_comfyui_workflows',
        action,
        backend,
        aliasUsed: baseCandidates.aliasUsed,
        requestedBaseUrl: baseCandidates.requestedBaseUrl,
        error: {
          code: 'INVALID_INPUT',
          message: 'workflowName is required when action=get.'
        }
      }
    }

    const normalizedWorkflowName = normalizeComfyUiWorkflowName(workflowName)
    const attempts: NativeComfyUiWorkflowsAttempt[] = []

    for (const baseUrl of baseCandidates.baseUrls) {
      for (const requestUrl of buildComfyUiWorkflowFetchUrls(baseUrl, normalizedWorkflowName)) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        let response: Response

        try {
          response = await fetch(requestUrl, {
            headers: {
              Accept: 'application/json'
            },
            signal: controller.signal
          })
        } catch (error) {
          clearTimeout(timer)
          const isAbort = error instanceof DOMException && error.name === 'AbortError'
          attempts.push({
            action,
            baseUrl,
            requestUrl,
            success: false,
            timedOut: isAbort,
            error: isAbort
              ? `Request timed out after ${timeoutMs}ms.`
              : `Request failed: ${error instanceof Error ? error.message : 'Unknown error.'}`
          })
          continue
        } finally {
          clearTimeout(timer)
        }

        if (!response.ok) {
          attempts.push({
            action,
            baseUrl,
            requestUrl,
            success: false,
            status: response.status,
            error: `HTTP ${response.status}`
          })
          continue
        }

        const payload = await response.json().catch(() => null)
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          attempts.push({
            action,
            baseUrl,
            requestUrl,
            success: false,
            error: 'Expected a workflow JSON object payload.'
          })
          continue
        }

        const workflowSummary = summarizeComfyUiWorkflowPayload(payload)
        attempts.push({
          action,
          baseUrl,
          requestUrl,
          success: true,
          status: response.status
        })

        return {
          success: true,
          helper: 'native_comfyui_workflows',
          action,
          backend,
          aliasUsed: baseCandidates.aliasUsed,
          requestedBaseUrl: baseCandidates.requestedBaseUrl,
          baseUrl,
          workflowName: normalizedWorkflowName,
          workflowPath: `workflows/${normalizedWorkflowName}`,
          includeWorkflow,
          workflowFormat: workflowSummary.format,
          workflowNodeCount: workflowSummary.nodeCount,
          classTypesPreview: workflowSummary.classTypesPreview,
          classTypesPreviewTruncated: workflowSummary.classTypesPreviewTruncated,
          workflow: includeWorkflow ? payload : undefined,
          attempts
        }
      }
    }

    const notFoundOnly = attempts.length > 0 && attempts.every((attempt) => attempt.status === 404)
    return {
      success: false,
      helper: 'native_comfyui_workflows',
      action,
      backend,
      aliasUsed: baseCandidates.aliasUsed,
      requestedBaseUrl: baseCandidates.requestedBaseUrl,
      attempts,
      error: {
        code: notFoundOnly ? 'INVALID_INPUT' : 'BACKEND_UNAVAILABLE',
        message: notFoundOnly
          ? `Workflow "${normalizedWorkflowName}" was not found in ComfyUI userdata/workflows.`
          : 'Unable to fetch ComfyUI workflow JSON from runtime targets. Verify ComfyUI URL and reachability.'
      }
    }
  }

  const attempts: NativeComfyUiWorkflowsAttempt[] = []
  for (const baseUrl of baseCandidates.baseUrls) {
    for (const requestUrl of buildComfyUiWorkflowListUrls(baseUrl)) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let response: Response

      try {
        response = await fetch(requestUrl, {
          headers: {
            Accept: 'application/json'
          },
          signal: controller.signal
        })
      } catch (error) {
        clearTimeout(timer)
        const isAbort = error instanceof DOMException && error.name === 'AbortError'
        attempts.push({
          action,
          baseUrl,
          requestUrl,
          success: false,
          timedOut: isAbort,
          error: isAbort
            ? `Request timed out after ${timeoutMs}ms.`
            : `Request failed: ${error instanceof Error ? error.message : 'Unknown error.'}`
        })
        continue
      } finally {
        clearTimeout(timer)
      }

      if (!response.ok) {
        attempts.push({
          action,
          baseUrl,
          requestUrl,
          success: false,
          status: response.status,
          error: `HTTP ${response.status}`
        })
        continue
      }

      const payload = await response.json().catch(() => null)
      const workflows = parseComfyUiWorkflowList(payload)
      if (!workflows) {
        attempts.push({
          action,
          baseUrl,
          requestUrl,
          success: false,
          error: 'Expected an array payload for workflow list.'
        })
        continue
      }

      const normalizedWorkflows = Array.from(
        new Set(
          workflows
            .map((entry) => entry.trim())
            .filter(Boolean)
        )
      ).sort((left, right) => left.localeCompare(right))
      const limitedWorkflows = normalizedWorkflows.slice(0, limit)

      attempts.push({
        action,
        baseUrl,
        requestUrl,
        success: true,
        status: response.status
      })

      return {
        success: true,
        helper: 'native_comfyui_workflows',
        action,
        backend,
        aliasUsed: baseCandidates.aliasUsed,
        requestedBaseUrl: baseCandidates.requestedBaseUrl,
        baseUrl,
        workflowCount: normalizedWorkflows.length,
        workflows: limitedWorkflows,
        workflowsTruncated: normalizedWorkflows.length > limitedWorkflows.length,
        attempts
      }
    }
  }

  return {
    success: false,
    helper: 'native_comfyui_workflows',
    action,
    backend,
    aliasUsed: baseCandidates.aliasUsed,
    requestedBaseUrl: baseCandidates.requestedBaseUrl,
    attempts,
    error: {
      code: 'BACKEND_UNAVAILABLE',
      message: 'Unable to list ComfyUI workflows from runtime targets. Verify ComfyUI URL and reachability.'
    }
  }
}

function summarizeComfyUiSchemaByClassTypes(options: {
  schema: Record<string, any>
  classTypes: string[]
  maxNodes: number
}): {
  selected: Record<string, any>
  selectedClassTypes: string[]
  missingClassTypes: string[]
  truncated: boolean
} {
  const availableClassTypes = Object.keys(options.schema).sort((left, right) =>
    left.localeCompare(right)
  )
  const requestedClassTypes = options.classTypes
    .map((entry) => entry.trim())
    .filter(Boolean)

  let selectedClassTypes: string[]
  let missingClassTypes: string[] = []
  let truncated = false

  if (requestedClassTypes.length > 0) {
    const requestedSet = new Set(requestedClassTypes)
    selectedClassTypes = availableClassTypes.filter((classType) =>
      requestedSet.has(classType)
    )
    missingClassTypes = requestedClassTypes.filter(
      (classType) => !selectedClassTypes.includes(classType)
    )
  } else {
    selectedClassTypes = availableClassTypes.slice(0, options.maxNodes)
    truncated = availableClassTypes.length > selectedClassTypes.length
  }

  const selected: Record<string, any> = {}
  for (const classType of selectedClassTypes) {
    selected[classType] = options.schema[classType]
  }

  return {
    selected,
    selectedClassTypes,
    missingClassTypes,
    truncated
  }
}

async function nativeComfyUiObjectInfo(input: {
  backend?: NativeExecutionBackend
  baseUrl?: string
  includeSchema?: boolean
  classTypes?: string[]
  maxNodes?: number
  timeoutMs?: number
}): Promise<Record<string, any>> {
  const backend =
    normalizeNativeExecutionBackend(input.backend) ?? getDefaultNativeExecutionBackend()
  const timeoutMs = clamp(
    parseInteger(input.timeoutMs) ?? DEFAULT_COMFYUI_OBJECT_INFO_TIMEOUT_MS,
    1_000,
    MAX_COMFYUI_OBJECT_INFO_TIMEOUT_MS
  )
  const maxNodes = clamp(
    parseInteger(input.maxNodes) ?? DEFAULT_COMFYUI_OBJECT_INFO_MAX_NODES,
    1,
    MAX_COMFYUI_OBJECT_INFO_MAX_NODES
  )
  const includeSchema = input.includeSchema === true
  const classTypes = (normalizeStringList(input.classTypes) ?? []).slice(
    0,
    MAX_COMFYUI_OBJECT_INFO_CLASS_TYPES
  )
  const targetsResult = buildComfyUiObjectInfoTargets({
    backend,
    baseUrl: input.baseUrl
  })

  if (targetsResult.error) {
    return {
      success: false,
      helper: 'native_comfyui_object_info',
      backend,
      aliasUsed: targetsResult.aliasUsed,
      requestedBaseUrl: targetsResult.requestedBaseUrl,
      error: {
        code: 'INVALID_INPUT',
        message: targetsResult.error,
        details: {
          availableAliases: Object.keys(buildRuntimeUrlAliasMap(backend))
        }
      }
    }
  }

  const attempts: NativeComfyUiObjectInfoAttempt[] = []
  for (const target of targetsResult.targets) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response

    try {
      response = await fetch(target.objectInfoUrl, {
        headers: {
          Accept: 'application/json'
        },
        signal: controller.signal
      })
    } catch (error) {
      clearTimeout(timer)
      const isAbort = error instanceof DOMException && error.name === 'AbortError'
      attempts.push({
        objectInfoUrl: target.objectInfoUrl,
        baseUrl: target.baseUrl,
        success: false,
        timedOut: isAbort,
        error: isAbort
          ? `Request timed out after ${timeoutMs}ms.`
          : `Request failed: ${error instanceof Error ? error.message : 'Unknown error.'}`
      })
      continue
    } finally {
      clearTimeout(timer)
    }

    if (!response.ok) {
      attempts.push({
        objectInfoUrl: target.objectInfoUrl,
        baseUrl: target.baseUrl,
        success: false,
        status: response.status,
        error: `HTTP ${response.status}`
      })
      continue
    }

    const payload = await response.json().catch(() => null)
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      attempts.push({
        objectInfoUrl: target.objectInfoUrl,
        baseUrl: target.baseUrl,
        success: false,
        error: 'Expected a JSON object payload.'
      })
      continue
    }

    const schema = payload as Record<string, any>
    const nodeCount = Object.keys(schema).length
    if (nodeCount === 0) {
      attempts.push({
        objectInfoUrl: target.objectInfoUrl,
        baseUrl: target.baseUrl,
        success: false,
        error: 'ComfyUI returned an empty /object_info payload.',
        nodeCount
      })
      continue
    }

    const summarized = summarizeComfyUiSchemaByClassTypes({
      schema,
      classTypes,
      maxNodes
    })
    const previewClassTypes = Object.keys(schema)
      .sort((left, right) => left.localeCompare(right))
      .slice(0, maxNodes)

    attempts.push({
      objectInfoUrl: target.objectInfoUrl,
      baseUrl: target.baseUrl,
      success: true,
      status: response.status,
      nodeCount
    })

    return {
      success: true,
      helper: 'native_comfyui_object_info',
      backend,
      aliasUsed: targetsResult.aliasUsed,
      requestedBaseUrl: targetsResult.requestedBaseUrl,
      baseUrl: target.baseUrl,
      objectInfoUrl: target.objectInfoUrl,
      nodeCount,
      timeoutMs,
      schemaRequested: includeSchema,
      requestedClassTypes: classTypes,
      availableClassTypesPreview: previewClassTypes,
      availableClassTypesPreviewTruncated: nodeCount > previewClassTypes.length,
      returnedSchemaNodeCount: includeSchema
        ? summarized.selectedClassTypes.length
        : 0,
      missingClassTypes: summarized.missingClassTypes,
      schemaTruncated: includeSchema ? summarized.truncated : false,
      schema: includeSchema ? summarized.selected : undefined,
      attempts
    }
  }

  return {
    success: false,
    helper: 'native_comfyui_object_info',
    backend,
    aliasUsed: targetsResult.aliasUsed,
    requestedBaseUrl: targetsResult.requestedBaseUrl,
    timeoutMs,
    attempts,
    error: {
      code: 'BACKEND_UNAVAILABLE',
      message:
        'Unable to fetch ComfyUI /object_info from the runtime targets. Verify ComfyUI URL and runtime reachability.',
      details: {
        attemptedTargets: attempts.map((attempt) => attempt.objectInfoUrl),
        availableAliases: Object.keys(buildRuntimeUrlAliasMap(backend))
      }
    }
  }
}

async function nativeBashExecute(input: {
  userId?: string
  agentId?: string | null
  /** Trusted server context only; never read from command text or model input. */
  processOwner?: HostCommandOwner
  sessionId?: string
  messageId?: string | null
  projectPath?: string | null
  command: string
  cwd?: string | null
  workspaceRoot?: string | null
  policyMode?: LegacyNativeToolPolicyMode
  accessMode?: NativeBashAccessMode | LegacyNativeToolPolicyMode | null
  commandAllowList?: string[] | null
  neverAllowList?: string[] | null
  timeoutMs?: number
  defaultTimeoutMs?: number | null
  requireApproval?: boolean
  approved?: boolean
  maxOutputChars?: number
  backend?: NativeExecutionBackend | null
  agentBrowserSettings?: Pick<AgentBrowserBashSettings, 'enabled'> | null
  /**
   * SA-105 P5: the run's tool-result image lane, when the caller is a model run.
   * It makes the persisted screenshot payload's `modelVisibleInLoop` honest
   * (a `none` lane never shows the image). Absent for a dispatch call with no
   * model loop, where the flag keeps meaning "an image payload exists".
   */
  imageDelivery?: ToolResultImageDeliveryDecision | null
  /**
   * The model run's abort signal (the AI SDK hands one to every tool call). A Stop ends the
   * command, and a command it reaches before it starts never runs.
   */
  abortSignal?: AbortSignal | null
  /**
   * BL-1652: prove the per-file parts of a multi-file read (`readSplit`) for the zip adapter. Only
   * the API lane's own Bash tool asks; every other caller gets the result exactly as before.
   */
  splitMultiFileReads?: boolean
  /**
   * SA-137: prove which file and form each read showed (`fileReadProof`), for the zip adapter's
   * `fileReadSource`. Only the API lane's own Bash tool asks, and only while the agent's
   * `live_file_reads` is on; off, nothing extra is read or returned.
   */
  proveFileReadSource?: boolean
  /** SA-137: the model's call id, which the read proof binds (a proof never describes another call). */
  toolCallId?: string
  /**
   * SA-126 item 2: run the command a managed patch names after itself (`apply_patch <<'PATCH' &&
   * <command>`) once the whole patch applied. Only the API lane's own Bash tool asks; every other
   * caller names that command as not run (BL-1915).
   */
  runCommandAfterPatch?: boolean
  /**
   * BL-1978: told once the whole patch applied, just before the commands after it run, with the
   * facts the result will carry about the patch. The API lane's Bash tool hands them to BL-1959's
   * Stop rule (`noteToolProgress`), so a call whose commands outlast the Stop's wait (a sandbox
   * backend's end) is still saved with its applied edit.
   */
  onPatchApplied?: (facts: Record<string, unknown>) => void
}): Promise<Record<string, any>> {
  const agentId = typeof input.agentId === 'string' ? input.agentId.trim() : ''
  const ownerPin = process.platform === 'win32' ? undefined : pinHostCommandOwner(input.processOwner ?? (
    input.userId && agentId && !agentId.startsWith('subagent_cli')
      ? { userId: input.userId, kind: 'agent', id: agentId }
      : { userId: input.userId || 'host', kind: 'host', id: 'administration' }
  ))
  const command = input.command?.trim() || ''
  const abortSignal = input.abortSignal ?? undefined
  const accessMode =
    normalizeBashAccessMode(input.accessMode ?? input.policyMode) ??
    DEFAULT_BASH_ACCESS_MODE
  const backend =
    normalizeNativeExecutionBackend(input.backend) ?? DEFAULT_NATIVE_BASH_BACKEND
  const policyMode = toLegacyBashPolicyMode(accessMode)
  const neverAllowList = normalizeCommandPatternList(input.neverAllowList) ?? []
  const requestedTimeoutMs = parseInteger(input.timeoutMs)
  const defaultTimeoutMs = parseInteger(input.defaultTimeoutMs)
  const timeoutMs = clamp(
    requestedTimeoutMs ?? defaultTimeoutMs ?? DEFAULT_BASH_TIMEOUT_MS,
    MIN_BASH_TIMEOUT_MS,
    MAX_BASH_TIMEOUT_MS
  )
  const maxOutputChars = clamp(
    parseInteger(input.maxOutputChars) ?? MAX_BASH_OUTPUT_CHARS,
    1_000,
    MAX_BASH_OUTPUT_CHARS
  )

  if (input.requireApproval === true && input.approved !== true) {
    return {
      success: false,
      blocked: true,
      reason: 'Command execution requires explicit approval.',
      command,
      policyMode,
      accessMode
    }
  }

  const policy = evaluateBashPolicy(command, accessMode, neverAllowList, {
    commandsAfterPatchRun: input.runCommandAfterPatch === true
  })
  if (policy.blocked) {
    return {
      success: false,
      blocked: true,
      reason: policy.reason,
      command,
      policyMode,
      accessMode
    }
  }

  const agentBrowserSettings = input.agentBrowserSettings
  const wantsAgentBrowserRuntime =
    agentBrowserSettings?.enabled === true &&
    isLikelyAgentBrowserBashCommand(command)
  let effectiveBackend = backend

  let commandToRun = command
  let effectiveTimeoutMs = timeoutMs
  let commandEnv: Record<string, string> | undefined
  let agentBrowserMetadata: Record<string, any> | undefined

  if (wantsAgentBrowserRuntime) {
    const dockerBlockReason = getDockerAgentBrowserRawBashBlockReason()
    if (dockerBlockReason) {
      return {
        success: false,
        blocked: false,
        errorCode: 'BACKEND_UNAVAILABLE',
        reason: dockerBlockReason,
        error: dockerBlockReason,
        command,
        policyMode,
        accessMode,
        backend,
        backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[backend],
        agentBrowser: {
          dockerUnsupported: false,
          supported: true,
          supportLevel: 'docker-sidecar',
          rawBashUnsupported: true
        }
      }
    }
  }

  let agentBrowserDefaults: AgentBrowserOperationalSettings | undefined
  if (wantsAgentBrowserRuntime && (backend === 'local' || backend === 'docker_sandbox')) {
    if (!input.userId) throw new Error('Agent Browser defaults require an authenticated user context.')
    const stoppedBeforeDefaults = () => ({ ...stoppedBeforeStartRun(command), success: false, blocked: false,
      reason: STOPPED_COMMAND_REASON, policyMode, accessMode, backend,
      backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[backend] })
    if (abortSignal?.aborted) return stoppedBeforeDefaults()
    agentBrowserDefaults = (await readToolOperationalSettings(input.userId)).agentBrowser
    if (abortSignal?.aborted) return stoppedBeforeDefaults()
  }

  if (wantsAgentBrowserRuntime && backend === 'docker_sandbox') {
    const availability = await checkAgentBrowserAvailability()
    if (availability.available && availability.command) {
      commandToRun = replaceAgentBrowserBashLauncher(commandToRun, availability.command)
      effectiveBackend = 'local'
      agentBrowserMetadata = {
        ...(agentBrowserMetadata ?? {}),
        managedRuntimeCommand: availability.command,
        managedRuntimeVersion: availability.version ?? null,
        backendOverride: 'local'
      }
    } else {
      const managedRuntimeReason =
        availability.reason ||
        'Managed Agent Browser runtime is unavailable. Configure Batshit Admin settings to provide a managed runtime command.'
      return {
        success: false,
        blocked: false,
        errorCode: 'BACKEND_UNAVAILABLE',
        reason: managedRuntimeReason,
        error: managedRuntimeReason,
        command,
        policyMode,
        accessMode,
        backend,
        backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[backend],
        agentBrowser: {
          managedRuntimeRequired: true,
          managedRuntimeUnavailable: managedRuntimeReason
        }
      }
    }
  }

  const useAgentBrowserDefaults = effectiveBackend === 'local' && wantsAgentBrowserRuntime

  if (useAgentBrowserDefaults) {
    if (!agentBrowserDefaults) throw new Error('Global Agent Browser defaults are unavailable.')
    const agentBrowserSettings = { enabled: true, ...agentBrowserDefaults }
    const transformed = applyAgentBrowserBashDefaults(commandToRun, agentBrowserSettings)
    if (transformed.matched) {
      commandToRun = transformed.command
      agentBrowserMetadata = {
        ...(agentBrowserMetadata ?? {}),
        runtimeMode: transformed.runtimeMode,
        provider: transformed.provider,
        appliedDefaults: transformed.appliedDefaults
      }
    }

    const agentBrowserTimeoutMs = parseInteger(agentBrowserSettings.timeoutMs)
    if (requestedTimeoutMs === undefined && agentBrowserTimeoutMs !== undefined) {
      effectiveTimeoutMs = clamp(
        Math.max(timeoutMs, agentBrowserTimeoutMs),
        MIN_BASH_TIMEOUT_MS,
        MAX_BASH_TIMEOUT_MS
      )
      agentBrowserMetadata = {
        ...(agentBrowserMetadata ?? {}),
        timeoutMsApplied: effectiveTimeoutMs
      }
    }

    const screenshotPathInjection = await injectAgentBrowserBashScreenshotPath(commandToRun)
    if (screenshotPathInjection.injectedPath) {
      commandToRun = screenshotPathInjection.command
      const previousDefaults = Array.isArray(agentBrowserMetadata?.appliedDefaults)
        ? agentBrowserMetadata?.appliedDefaults
        : []
      agentBrowserMetadata = {
        ...(agentBrowserMetadata ?? {}),
        appliedDefaults: Array.from(new Set([...previousDefaults, 'screenshotPath'])),
        screenshotPathInjected: screenshotPathInjection.injectedPath
      }
    }

    const providerForCredentials = resolveAgentBrowserProviderFromCommand(
      commandToRun,
      agentBrowserSettings.provider
    )

    if (providerForCredentials !== 'local') {
      if (!input.userId) {
        const reason = `Provider "${providerForCredentials}" requires an authenticated user to load API keys.`
        return {
          success: false,
          blocked: false,
          reason,
          error: reason,
          command,
          policyMode,
          accessMode
        }
      }

      const providerEnvResult = await resolveAgentBrowserProviderEnv({
        userId: input.userId,
        provider: providerForCredentials
      })

      if (!providerEnvResult.hasCredential) {
        return {
          success: false,
          blocked: false,
          reason: providerEnvResult.reason,
          error: providerEnvResult.reason,
          command,
          policyMode,
          accessMode
        }
      }

      commandEnv = providerEnvResult.env
      agentBrowserMetadata = {
        ...(agentBrowserMetadata ?? {}),
        provider: providerForCredentials,
        providerCredentialsInjected: true
      }
    }
  }

  const workspaceResolution = await resolveBashWorkspaceRoot({
    userId: input.userId,
    projectPath: input.projectPath ?? null,
    workspaceRoot: input.workspaceRoot ?? null
  })

  if ('blocked' in workspaceResolution) {
    return {
      success: false,
      blocked: true,
      reason: workspaceResolution.reason,
      command,
      policyMode,
      accessMode
    }
  }

  const cwdResolution = await resolveBashWorkingDirectory({
    requestedCwd: input.cwd ?? input.projectPath ?? null,
    workspaceRoot: workspaceResolution.workspaceRoot
  })

  if ('blocked' in cwdResolution) {
    return {
      success: false,
      blocked: true,
      reason: cwdResolution.reason,
      command,
      policyMode,
      accessMode
    }
  }

  // Resolve on the machine executing the command, once for this call (including any browser
  // recovery commands). A command failure never selects another shell and repeats side effects.
  let localShell: string | undefined
  const executeWithBackend = async (
    commandValue: string,
    // SA-126 item 2: the command after a managed patch runs in the patch's folder.
    runCwd: string = cwdResolution.cwd
  ): Promise<
    | { ok: true; run: CommandRunResult; sandboxName?: string }
    | { ok: false; code: NativeAutomationErrorCode; reason: string; sandboxName?: string }
  > => {
    // Stopped before it began: no sandbox is started for it either.
    if (abortSignal?.aborted) return { ok: true, run: stoppedBeforeStartRun(commandValue) }

    if (effectiveBackend === 'docker_sandbox') {
      const sandboxRun = await runDockerSandboxCommand({
        userId: input.userId,
        sessionId: input.sessionId,
        workspaceRoot: workspaceResolution.workspaceRoot,
        cwd: runCwd,
        command: commandValue,
        timeoutMs: effectiveTimeoutMs,
        maxOutputChars,
        env: commandEnv,
        abortSignal
      })
      if (!sandboxRun.ok) return sandboxRun
      return {
        ok: true,
        run: sandboxRun.run,
        sandboxName: sandboxRun.sandboxName
      }
    }

    if (effectiveBackend === 'apple_container') {
      const sandboxRun = await executeAppleContainerSandboxCommand({
        userId: input.userId,
        sessionId: input.sessionId,
        workspaceRoot: workspaceResolution.workspaceRoot,
        cwd: runCwd,
        command: commandValue,
        timeoutMs: effectiveTimeoutMs,
        maxOutputChars,
        env: commandEnv,
        abortSignal
      })
      if (!sandboxRun.ok) {
        return {
          ok: false,
          code: 'SANDBOX_UNAVAILABLE',
          reason: sandboxRun.reason,
          sandboxName: sandboxRun.sandboxName
        }
      }
      if (sandboxRun.cleanupWarnings.length > 0) {
        console.warn(
          '[Native Tools] Apple Container sandbox cleanup warnings:',
          sandboxRun.cleanupWarnings.join(' | ')
        )
      }
      return {
        ok: true,
        run: sandboxRun.run,
        sandboxName: sandboxRun.sandboxName
      }
    }

    try {
      localShell ??= await resolveLocalCommandShell()
      // The original lexical browser request survives managed launcher/default rewriting.
      // Test isolation applies even when Browser operational defaults are absent or disabled.
      if (isLikelyAgentBrowserBashCommand(command)) assertAgentBrowserTestShell(localShell)
      const run = await runBashCommand({
        command: commandValue,
        shell: localShell,
        cwd: runCwd,
        timeoutMs: effectiveTimeoutMs,
        maxOutputChars,
        env: commandEnv,
        abortSignal,
        ownerPin,
        sessionId: input.sessionId,
        messageId: input.messageId
      })
      return { ok: true, run }
    } catch (error) {
      return {
        ok: false,
        code: 'BACKEND_UNAVAILABLE',
        reason: `Local command could not start${localShell ? ` with ${localShell}` : ''}: ${error instanceof Error ? error.message : String(error)}`
      }
    }
  }

  const mapping = mapBashCommandToRendererTool(command)
  const beforeEditSnapshot = await captureMappedTextFileSnapshot({
    mapping,
    command,
    cwd: cwdResolution.cwd,
    workspaceRoot: workspaceResolution.workspaceRoot
  })

  const managedPatch = parseManagedApplyPatchCommand(command)
  if (managedPatch.kind !== 'none') {
    // BL-252: a command that runs apply_patch in any other shape (a test after the patch, input
    // piped into it, a `cd` Batshit cannot follow) is refused before anything runs. No part of a
    // command that names apply_patch ever reaches a shell; before, the other lines were dropped
    // while the result said the command succeeded.
    if (managedPatch.kind === 'refused') {
      return {
        success: false,
        blocked: false,
        errorCode: 'INVALID_INPUT',
        reason: managedPatch.reason,
        error: managedPatch.reason,
        command,
        policyMode,
        accessMode,
        backend: effectiveBackend,
        backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
        cwd: cwdResolution.cwd,
        workspaceRoot: workspaceResolution.workspaceRoot
      }
    }
    const managedPatchDocument = managedPatch.document
    if (!managedPatchDocument) {
      return {
        success: false,
        blocked: false,
        errorCode: 'INVALID_INPUT',
        reason:
          'Managed apply_patch requires a payload enclosed by "*** Begin Patch" and "*** End Patch".',
        error:
          'Managed apply_patch requires a payload enclosed by "*** Begin Patch" and "*** End Patch".',
        command,
        policyMode,
        accessMode,
        backend: effectiveBackend,
        backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
        cwd: cwdResolution.cwd,
        workspaceRoot: workspaceResolution.workspaceRoot
      }
    }

    // BL-244: a `cd <folder>` before the patch is followed, so relative patch paths resolve in that
    // folder. It must exist and resolve (symlinks followed) inside the workspace root; every patch
    // target is still checked on its own in `executeManagedApplyPatch`.
    let patchCwd = cwdResolution.cwd
    if (managedPatch.cdPath !== null) {
      const folder = await resolveManagedApplyPatchFolder({
        cdPath: managedPatch.cdPath,
        cwd: cwdResolution.cwd,
        workspaceRoot: workspaceResolution.workspaceRoot
      })
      if ('reason' in folder) {
        return {
          success: false,
          blocked: folder.blocked,
          errorCode: folder.errorCode,
          reason: folder.reason,
          error: folder.reason,
          command,
          policyMode,
          accessMode,
          backend: effectiveBackend,
          backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
          cwd: cwdResolution.cwd,
          workspaceRoot: workspaceResolution.workspaceRoot
        }
      }
      patchCwd = folder.cwd
    }

    // BL-1915: an Add File section without `+` prefixes is read as the file as written here; the
    // artifact patch keeps the strict grammar.
    const parsedPatch = parseManagedApplyPatchDocument(managedPatchDocument, { lenientAddFile: true })
    if (!parsedPatch.success) {
      const reason = parsedPatch.message || 'Invalid apply_patch payload.'
      return {
        success: false,
        blocked: false,
        errorCode: 'INVALID_INPUT',
        reason,
        error: reason,
        command,
        policyMode,
        accessMode,
        backend: effectiveBackend,
        backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
        cwd: patchCwd,
        workspaceRoot: workspaceResolution.workspaceRoot
      }
    }

    if (accessMode === 'plan') {
      const blockedTargets = parsedPatch.touchedPaths.filter((targetPath) => !isMarkdownPath(targetPath))
      if (blockedTargets.length > 0) {
        const listedTargets = blockedTargets.slice(0, 5).join(', ')
        const remainingCount = blockedTargets.length - Math.min(blockedTargets.length, 5)
        const suffix = remainingCount > 0 ? ` (+${remainingCount} more)` : ''
        const reason = `Plan mode only allows markdown (.md) apply_patch targets. Blocked: ${listedTargets}${suffix}`
        return {
          success: false,
          blocked: true,
          errorCode: 'POLICY_BLOCKED',
          reason,
          command,
          policyMode,
          accessMode,
          backend: effectiveBackend,
          backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
          cwd: patchCwd,
          workspaceRoot: workspaceResolution.workspaceRoot
        }
      }
    }

    const protectedSystemSkillReason = getProtectedSystemSkillWriteViolationReason({
      command,
      cwd: patchCwd,
      touchedPaths: parsedPatch.touchedPaths,
      workspaceRoot: workspaceResolution.workspaceRoot
    })
    if (protectedSystemSkillReason) {
      return {
        success: false,
        blocked: true,
        errorCode: 'POLICY_BLOCKED',
        reason: protectedSystemSkillReason,
        command,
        policyMode,
        accessMode,
        backend: effectiveBackend,
        backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
        cwd: patchCwd,
        workspaceRoot: workspaceResolution.workspaceRoot
      }
    }

    const protectedBatshitRepoReason = getProtectedBatshitRepoWriteViolationReason({
      command,
      cwd: patchCwd,
      touchedPaths: parsedPatch.touchedPaths,
      workspaceRoot: workspaceResolution.workspaceRoot
    })
    if (protectedBatshitRepoReason) {
      return {
        success: false,
        blocked: true,
        errorCode: 'POLICY_BLOCKED',
        reason: protectedBatshitRepoReason,
        command,
        policyMode,
        accessMode,
        backend: effectiveBackend,
        backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
        cwd: patchCwd,
        workspaceRoot: workspaceResolution.workspaceRoot
      }
    }

    // SA-126 item 2 (Ashe's execution contract): the command after the patch, decided with every
    // check before the first write. Only the API lane runs it. A command the Agent Browser runtime
    // would rewrite keeps BL-1915's not-run (`readAfterPatch` leaves out an Agent Browser tail).
    const afterPatch =
      input.runCommandAfterPatch === true &&
      managedPatch.afterPatch &&
      !wantsAgentBrowserRuntime
        ? managedPatch.afterPatch
        : null
    if (afterPatch !== null) {
      // The command's own write checks as a plain command, in the folder it runs in.
      const afterPatchProtectedReason =
        getProtectedSystemSkillWriteViolationReason({
          command: afterPatch.command,
          cwd: patchCwd,
          workspaceRoot: workspaceResolution.workspaceRoot
        }) ??
        getProtectedBatshitRepoWriteViolationReason({
          command: afterPatch.command,
          cwd: patchCwd,
          workspaceRoot: workspaceResolution.workspaceRoot
        })
      if (afterPatchProtectedReason) {
        return {
          success: false,
          blocked: true,
          errorCode: 'POLICY_BLOCKED',
          reason: namingAfterPatchCommand(afterPatchProtectedReason, afterPatch, () => true),
          command,
          policyMode,
          accessMode,
          backend: effectiveBackend,
          backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
          cwd: patchCwd,
          workspaceRoot: workspaceResolution.workspaceRoot
        }
      }
    }

    // A Stop that came before the first write: nothing is written, nothing runs. BL-1987: the same
    // answer when the Stop comes while the patch is being planned (`executeManagedApplyPatch`).
    const hasCommandsAfterPatch = Boolean(managedPatch.afterPatch) || (managedPatch.notRun?.length ?? 0) > 0
    const stoppedBeforeWrite = (durationMs = 0) => ({
      success: false,
      blocked: false,
      command,
      stdout: '',
      stderr: '',
      exitCode: null,
      signal: null,
      timedOut: false,
      stopped: true,
      reason: STOPPED_PATCH_BEFORE_WRITE_REASON + (hasCommandsAfterPatch ? STOPPED_PATCH_TAIL_NOT_RUN : ''),
      durationMs,
      truncated: false,
      policyMode,
      accessMode,
      backend: effectiveBackend,
      backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
      cwd: patchCwd,
      workspaceRoot: workspaceResolution.workspaceRoot
    })
    if (abortSignal?.aborted) return stoppedBeforeWrite()

    const managedStartedAt = Date.now()
    let execution: ManagedApplyPatchExecutionResult
    try {
      execution = await executeManagedApplyPatch({
        operations: parsedPatch.operations,
        cwd: patchCwd,
        workspaceRoot: workspaceResolution.workspaceRoot,
        abortSignal
      })
    } catch (error) {
      if (error instanceof ManagedApplyPatchStoppedError) return stoppedBeforeWrite(Date.now() - managedStartedAt)
      const failure =
        error instanceof Error && error.message
          ? error.message
          : 'Managed apply_patch execution failed.'
      // The command after the patch runs only after the whole patch applied (SA-126 item 2).
      const reason =
        afterPatch !== null
          ? `${failure} Not run: ${showAfterPatch(afterPatch.tail)} (it runs only after the whole patch applies).`
          : failure
      return {
        success: false,
        blocked: false,
        errorCode: 'INVALID_INPUT',
        reason,
        error: reason,
        command,
        policyMode,
        accessMode,
        backend: effectiveBackend,
        backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
        cwd: patchCwd,
        workspaceRoot: workspaceResolution.workspaceRoot,
        // BL-1916: a write that could not be undone names what it left changed, for the model
        // text and the dead-copy ledger (`zipDeadCopies.ts` counts these paths as edited).
        ...(error instanceof ManagedApplyPatchPartialWriteError
          ? { managedApplyPatch: { managed: true, partial: true, changedPaths: error.changedPaths } }
          : {})
      }
    }

    const primaryTouchedPath = execution.touchedPaths[0]
    const appliedFields = {
      policyMode,
      accessMode,
      backend: effectiveBackend,
      backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
      cwd: patchCwd,
      workspaceRoot: workspaceResolution.workspaceRoot,
      mappedToolName: mapping.toolName,
      mappedToolInput: {
        ...(mapping.args ?? {}),
        ...(primaryTouchedPath ? { filePath: primaryTouchedPath, path: primaryTouchedPath } : {}),
        touchedPaths: execution.touchedPaths
      },
      mappedReason: mapping.reason
    }
    const appliedPatch = {
      managed: true,
      applied: true,
      operationsApplied: execution.operationsApplied,
      touchedPaths: execution.touchedPaths
    }

    if (afterPatch === null) {
      const notRun = managedPatch.notRun ?? []
      return {
        success: true,
        blocked: false,
        command,
        stdout: [
          execution.message || '',
          describeManagedPatchNotRun(
            notRun,
            input.runCommandAfterPatch === true,
            managedPatch.notRunReason
          )
        ].filter(Boolean).join('\n'),
        stderr: '',
        exitCode: 0,
        signal: null,
        timedOut: false,
        durationMs: Date.now() - managedStartedAt,
        truncated: false,
        ...appliedFields,
        managedApplyPatch: { ...appliedPatch, ...(notRun.length > 0 ? { notRun } : {}) }
      }
    }

    // The whole patch applied: now, and only now, the command after it, as a plain command in the
    // patch's folder on this call's backend (the same runner, environment, limits and Stop). A
    // failed, stopped or timed-out command leaves the patch applied; nothing is retried or undone.
    const patchFacts = {
      ...appliedPatch,
      ...(execution.note ? { note: execution.note } : {}),
      afterPatch: { command: afterPatch.command, tail: afterPatch.tail }
    }
    // BL-1978: the patch is on disk now, whatever the commands after it do or how long they take.
    input.onPatchApplied?.({ command, ...appliedFields, managedApplyPatch: patchFacts })
    const afterPatchRun = await executeWithBackend(afterPatch.command, patchCwd)
    const afterPatchFacts = {
      ...patchFacts,
      afterPatchStarted: afterPatchRun.ok && afterPatchRun.run.neverStarted !== true
    }
    if (!afterPatchRun.ok) {
      const reason = `The patch applied; the command after it could not start: ${afterPatchRun.reason}`
      return {
        success: false,
        blocked: false,
        errorCode: afterPatchRun.code,
        reason,
        error: reason,
        command,
        durationMs: Date.now() - managedStartedAt,
        ...appliedFields,
        ...(afterPatchRun.sandboxName ? { sandboxName: afterPatchRun.sandboxName } : {}),
        managedApplyPatch: afterPatchFacts
      }
    }
    const run = afterPatchRun.run
    return propagateCommandModelCapture(run, {
      success: run.exitCode === 0 && run.timedOut === false && !run.stopped,
      blocked: false,
      command,
      ...(run.shell ? { shell: run.shell } : {}),
      stdout: run.stdout,
      stderr: run.stderr,
      exitCode: run.exitCode,
      signal: run.signal,
      timedOut: run.timedOut,
      ...(run.stopped ? { stopped: true, reason: STOPPED_COMMAND_REASON } : {}),
      durationMs: Date.now() - managedStartedAt,
      truncated: run.truncated,
      ...appliedFields,
      ...(afterPatchRun.sandboxName ? { sandboxName: afterPatchRun.sandboxName } : {}),
      managedApplyPatch: afterPatchFacts
    })
  }

  const protectedSystemSkillReason = getProtectedSystemSkillWriteViolationReason({
    command,
    cwd: cwdResolution.cwd,
    workspaceRoot: workspaceResolution.workspaceRoot
  })
  if (protectedSystemSkillReason) {
    return {
      success: false,
      blocked: true,
      errorCode: 'POLICY_BLOCKED',
      reason: protectedSystemSkillReason,
      command,
      policyMode,
      accessMode,
      backend: effectiveBackend,
      backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
      cwd: cwdResolution.cwd,
      workspaceRoot: workspaceResolution.workspaceRoot
    }
  }

  const protectedBatshitRepoReason = getProtectedBatshitRepoWriteViolationReason({
    command,
    cwd: cwdResolution.cwd,
    workspaceRoot: workspaceResolution.workspaceRoot
  })
  if (protectedBatshitRepoReason) {
    return {
      success: false,
      blocked: true,
      errorCode: 'POLICY_BLOCKED',
      reason: protectedBatshitRepoReason,
      command,
      policyMode,
      accessMode,
      backend: effectiveBackend,
      backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
      cwd: cwdResolution.cwd,
      workspaceRoot: workspaceResolution.workspaceRoot
    }
  }

  let sandboxName: string | null = null
  const preparedReadSplit =
    input.splitMultiFileReads === true &&
    effectiveBackend === 'local' &&
    commandToRun === command &&
    SHELL_READ_SPLIT_REASONS.has(mapping.reason)
      ? await prepareShellReadSplit({ command, cwd: cwdResolution.cwd, workspaceRoot: workspaceResolution.workspaceRoot })
      : null
  // SA-137: which file and form each read showed, proven like the split (only with the setting on).
  const fileReadOwner =
    typeof input.userId === 'string' && input.userId &&
    typeof input.agentId === 'string' && input.agentId.trim() &&
    typeof input.sessionId === 'string' && input.sessionId &&
    typeof input.messageId === 'string' && input.messageId &&
    typeof input.toolCallId === 'string' && input.toolCallId
      ? { userId: input.userId, agentId: input.agentId.trim(), sessionId: input.sessionId, messageId: input.messageId, toolCallId: input.toolCallId }
      : null
  // SA-137 Round 2 (R2-6): a sandbox that mounts the host workspace at the same path (Apple
  // Container `--volume <root>:<root>`, Docker Sandbox `sbx create … <root>`, each with `--workdir`
  // the same cwd) runs the read; the proof is still the host's: the file's signature before the run
  // and after, its text re-read on the host, and the run's stdout equal to that view of it.
  const preparedFileReadProof =
    input.proveFileReadSource === true &&
    fileReadOwner &&
    liveReadBackendMountsHostWorkspace(effectiveBackend) &&
    commandToRun === command &&
    SHELL_READ_SPLIT_REASONS.has(mapping.reason)
      ? await prepareFileReadProof({
          command,
          cwd: cwdResolution.cwd,
          workspaceRoot: workspaceResolution.workspaceRoot,
          split: preparedReadSplit
        })
      : null
  const initialRunResult = await executeWithBackend(commandToRun)
  if (!initialRunResult.ok) {
    return {
      success: false,
      blocked: false,
      errorCode: initialRunResult.code,
      reason: initialRunResult.reason,
      command,
      policyMode,
      accessMode,
      backend: effectiveBackend,
      ...(initialRunResult.sandboxName ? { sandboxName: initialRunResult.sandboxName } : {})
    }
  }
  if (initialRunResult.sandboxName) {
    sandboxName = initialRunResult.sandboxName
  }

  let run = initialRunResult.run
  let recoveryAttempted = false
  let recoverySucceeded = false
  let recoveryError: string | null = null

  if (!run.stopped && useAgentBrowserDefaults && isLikelyAgentBrowserBashCommand(commandToRun)) {
    const initialErrorMessage = extractAgentBrowserBashErrorMessage(run)
    const isRecoverableStartupFailure =
      isAgentBrowserBashRunFailure(run) && isAgentBrowserRecoverableStartupError(initialErrorMessage)
    const bootstrapCommands = isRecoverableStartupFailure
      ? resolveAgentBrowserBashBootstrapCommands(commandToRun, initialErrorMessage)
      : []

    if (bootstrapCommands.length > 0) {
      recoveryAttempted = true
      for (const bootstrapCommand of bootstrapCommands) {
        try {
          const bootstrapResult = await executeWithBackend(bootstrapCommand)
          if (!bootstrapResult.ok) {
            recoveryError = bootstrapResult.reason
            continue
          }
          if (bootstrapResult.sandboxName) {
            sandboxName = bootstrapResult.sandboxName
          }
          const bootstrapRun = bootstrapResult.run
          if (isAgentBrowserBashRunFailure(bootstrapRun)) {
            const bootstrapMessage = extractAgentBrowserBashErrorMessage(bootstrapRun)
            if (bootstrapMessage) recoveryError = bootstrapMessage
          }
        } catch (error) {
          const maybeError = error as NodeJS.ErrnoException
          recoveryError = maybeError?.message || String(error)
        }
      }

      try {
        const retryResult = await executeWithBackend(commandToRun)
        if (!retryResult.ok) {
          recoveryError = retryResult.reason
          throw new Error(recoveryError)
        }
        if (retryResult.sandboxName) {
          sandboxName = retryResult.sandboxName
        }
        const retryRun = retryResult.run
        run = retryRun
        recoverySucceeded = !isAgentBrowserBashRunFailure(retryRun)
        if (!recoverySucceeded) {
          const retryMessage = extractAgentBrowserBashErrorMessage(retryRun)
          if (retryMessage) recoveryError = retryMessage
        }
      } catch (error) {
        const maybeError = error as NodeJS.ErrnoException
        recoveryError = maybeError?.message || String(error)
      }
    }
  }
  const afterEditSnapshot =
    beforeEditSnapshot !== null && run.exitCode === 0 && run.timedOut === false
      ? await captureMappedTextFileSnapshot({
          mapping,
          command,
          cwd: cwdResolution.cwd,
          workspaceRoot: workspaceResolution.workspaceRoot
        })
      : null
  const readSplitTexts: { contents: ReadonlyMap<string, string | null> | null } = { contents: null }
  const readSplit = await finishShellReadSplit(preparedReadSplit, run, (contents) => { readSplitTexts.contents = contents })
  const fileReadProof = fileReadOwner
    ? await finishFileReadProof(
        preparedFileReadProof,
        run,
        fileReadOwner,
        effectiveBackend,
        preparedReadSplit && readSplit && readSplitTexts.contents
          ? { prepared: preparedReadSplit, result: readSplit, contents: readSplitTexts.contents }
          : null
      )
    : undefined
  // The edit's diff is built HERE, where its two copies are read, and only the diff leaves: the
  // model reads this result in its loop, the n8n dispatch and the SSE event carry it, and the
  // Execution Viewer stores it. The copies themselves (up to 24,000 bytes each) went to all of
  // them until 2026-09-18, and every later model call in the run paid for both again.
  const editDiff =
    beforeEditSnapshot !== null && afterEditSnapshot !== null
      ? buildSnapshotEditPreview({
          filePath: resolveMappedPath(mapping) ?? undefined,
          before: beforeEditSnapshot,
          after: afterEditSnapshot
        })
      : undefined
  const screenshotPath = resolveAgentBrowserBashScreenshotPath(commandToRun, cwdResolution.cwd)
  const isAgentBrowserScreenshot = Boolean(screenshotPath)
  const screenshotMediaType = inferImageMediaTypeFromPath(screenshotPath || '') || 'image/png'
  let screenshotReadyForModel = false
  let modelImageUrl: string | null = null

  if (screenshotPath) {
    try {
      const details = await stat(screenshotPath)
      screenshotReadyForModel =
        details.isFile() && details.size > 0 && details.size <= MAX_AGENT_BROWSER_SCREENSHOT_BYTES
    } catch {
      screenshotReadyForModel = false
    }
  }

  if (
    isAgentBrowserScreenshot &&
    screenshotPath &&
    screenshotReadyForModel &&
    run.exitCode === 0 &&
    run.timedOut === false &&
    input.userId
  ) {
    modelImageUrl = await uploadAgentBrowserScreenshotForModel({
      userId: input.userId,
      sessionId: input.sessionId,
      filePath: screenshotPath,
      mediaType: screenshotMediaType
    })

    if (modelImageUrl) {
      await cleanupAgentBrowserScreenshotFile(screenshotPath)
      screenshotReadyForModel = false
    }
  }

  if (isAgentBrowserScreenshot) {
    const screenshotAvailable = Boolean(modelImageUrl || screenshotReadyForModel)
    // SA-105 P5 (AMD-105-14): the helper owns the visibility vocabulary and this
    // payload adapts to it. With a resolved lane the flag is honest per lane —
    // `tool_result` and `synthetic_user` both show the image during the run,
    // `none` never does. Without a lane (a dispatch call, no model loop here)
    // it keeps its older meaning: an image payload exists.
    const deliveryPayload = input.imageDelivery
      ? buildToolResultImageDeliveryPayload(input.imageDelivery, {
          modelVisibleInLoop:
            screenshotAvailable &&
            input.imageDelivery.lane !== 'none' &&
            isSupportedToolResultImageMimeType(screenshotMediaType)
        })
      : { modelVisibleInLoop: screenshotAvailable, historyRetention: 'none' as const }
    agentBrowserMetadata = {
      ...(agentBrowserMetadata ?? {}),
      command: 'screenshot',
      screenshot: {
        command: 'screenshot',
        path: screenshotReadyForModel ? screenshotPath : null,
        mediaType: screenshotMediaType,
        modelImageUrl,
        ephemeral: true,
        ...deliveryPayload
      }
    }
  }

  if (recoveryAttempted || recoverySucceeded || recoveryError) {
    agentBrowserMetadata = {
      ...(agentBrowserMetadata ?? {}),
      recovery: {
        attempted: recoveryAttempted,
        succeeded: recoverySucceeded,
        ...(recoveryError ? { error: recoveryError } : {})
      }
    }
  }

  return propagateCommandModelCapture(run, {
    success: run.exitCode === 0 && run.timedOut === false && !run.stopped,
    blocked: false,
    command: run.command,
    ...(run.shell ? { shell: run.shell } : {}),
    stdout: run.stdout,
    stderr: run.stderr,
    exitCode: run.exitCode,
    signal: run.signal,
    timedOut: run.timedOut,
    // The stored step's words: without a reason, a stopped command read "Tool execution failed."
    ...(run.stopped ? { stopped: true, reason: STOPPED_COMMAND_REASON, ...(run.neverStarted ? { neverStarted: true } : {}) } : {}),
    durationMs: run.durationMs,
    truncated: run.truncated,
    policyMode,
    accessMode,
    backend: effectiveBackend,
    backendLabel: NATIVE_EXECUTION_BACKEND_LABELS[effectiveBackend],
    cwd: cwdResolution.cwd,
    workspaceRoot: workspaceResolution.workspaceRoot,
    ...(sandboxName ? { sandboxName } : {}),
    mappedToolName: mapping.toolName,
    mappedToolInput: mapping.args,
    mappedReason: mapping.reason,
    ...(readSplit ? { readSplit } : {}),
    ...(fileReadProof ? { fileReadProof } : {}),
    ...(editDiff !== undefined ? { diff: editDiff } : {}),
    ...(commandToRun !== command ? { requestedCommand: command } : {}),
    ...(agentBrowserMetadata ? { agentBrowser: agentBrowserMetadata } : {}),
    ...(modelImageUrl ? { modelImageUrl } : {})
  })
}

async function nativeAgentBrowserFind(input: {
  userId: string
  query?: string
  limit?: number
}): Promise<Record<string, any>> {
  const normalizedLimit = clamp(
    parseInteger(input.limit) ?? DEFAULT_AGENT_BROWSER_RESULTS,
    1,
    MAX_AGENT_BROWSER_RESULTS
  )
  const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : ''

  const defaults = (await readToolOperationalSettings(input.userId)).agentBrowser
  const availability = await checkAgentBrowserAvailability()
  const ranked = AGENT_BROWSER_COMMANDS.map((command) => ({
    ...command,
    score: scoreAgentBrowserMatch(query, command)
  }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))

  return {
    available: availability.available,
    supported: availability.supported !== false,
    dockerUnsupported: availability.dockerUnsupported === true,
    runtime: {
      command: availability.command ?? null,
      version: availability.version ?? null
    },
    installHelp: availability.available
      ? null
      : availability.supportLevel === 'docker-sidecar'
        ? DOCKER_AGENT_BROWSER_INSTALL_HELP
        : availability.reason ?? AGENT_BROWSER_INSTALL_HELP,
    reason: availability.available ? null : availability.reason ?? null,
    query,
    limit: normalizedLimit,
    totalMatches: ranked.length,
    supportLevel: availability.supportLevel ?? 'native-cli',
    defaults: {
      liveViewEnabled:
        availability.supportLevel === 'docker-sidecar'
          ? false
          : defaults.liveViewEnabled,
      runtimeMode:
        availability.supportLevel === 'docker-sidecar'
          ? DEFAULT_AGENT_BROWSER_RUNTIME_MODE
          : defaults.runtimeMode,
      cdpPort: defaults.cdpPort,
      provider: defaults.provider,
      executablePath:
        availability.supportLevel === 'docker-sidecar' ? null : defaults.executablePath ?? null,
      extraFlags: defaults.extraFlags,
      timeoutMs: defaults.timeoutMs
    },
    results: ranked.slice(0, normalizedLimit).map((entry) => ({
      toolName: entry.id,
      cliCommand: entry.cli.join(' '),
      summary: entry.summary,
      argsHint: entry.argsHint,
      paramsHint: entry.paramsHint,
      examples: entry.examples
    }))
  }
}

function rewriteLocalhostUrlForDockerAgentBrowserSidecar(value: string): {
  url: string
  rewritten: boolean
} {
  try {
    const parsed = new URL(value)
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '::1'
    ) {
      parsed.hostname = 'host.docker.internal'
      return {
        url: parsed.toString(),
        rewritten: true
      }
    }
  } catch {
    // Agent Browser will report invalid/non-URL targets itself.
  }
  return {
    url: value,
    rewritten: false
  }
}

async function nativeAgentBrowserUse(input: {
  userId: string
  sessionId?: string
  toolName: string
  params?: AgentBrowserUseParams
  /**
   * The Stop of the reply this call belongs to (2026-09-18). It ends the running CLI call, and a
   * call it reaches first never starts. Absent (the n8n dispatch), the call runs to its own time
   * limit as before.
   */
  abortSignal?: AbortSignal | null
}): Promise<Record<string, any>> {
  const abortSignal = input.abortSignal ?? undefined
  const normalizedToolName = normalizeAgentBrowserToolName(input.toolName)
  if (!normalizedToolName) {
    return {
      success: false,
      error: 'toolName is required. Run agent-browser --help to list available commands.'
    }
  }

  const command = AGENT_BROWSER_COMMAND_INDEX.get(normalizedToolName)
  if (!command) {
    const suggestions = AGENT_BROWSER_COMMANDS.map((entry) => entry.id)
      .filter((entry) => entry.includes(normalizedToolName))
      .slice(0, 5)
    return {
      success: false,
      toolName: normalizedToolName,
      error:
        suggestions.length > 0
          ? `Unknown Agent Browser command "${normalizedToolName}". Try: ${suggestions.join(', ')}`
          : `Unknown Agent Browser command "${normalizedToolName}". Run agent-browser --help for available commands.`
    }
  }

  const stoppedBeforeAdmission = () => ({ success: false, stopped: true, reason: STOPPED_COMMAND_REASON,
    error: STOPPED_COMMAND_REASON, toolName: command.id })
  if (abortSignal?.aborted) return stoppedBeforeAdmission()
  const defaults = (await readToolOperationalSettings(input.userId)).agentBrowser
  if (abortSignal?.aborted) return stoppedBeforeAdmission()
  const availability = await checkAgentBrowserAvailability()
  if (!availability.available || !availability.command) {
    return {
      success: false,
      supported: availability.supported !== false,
      dockerUnsupported: availability.dockerUnsupported === true,
      supportLevel: availability.supportLevel ?? 'native-cli',
      toolName: command.id,
      error: availability.reason ?? AGENT_BROWSER_INSTALL_HELP
    }
  }

  const params = input.params && typeof input.params === 'object' ? input.params : {}
  const dockerSidecar = availability.supportLevel === 'docker-sidecar'
  if (dockerSidecar && (availability.sidecarRevision ?? 0) < AGENT_BROWSER_SIDECAR_CAPTURE_REVISION) {
    return {
      success: false,
      toolName: command.id,
      supportLevel: 'docker-sidecar',
      error: 'Docker Agent Browser sidecar is too old to retain full command output. Rebuild the agent-browser sidecar before running commands.'
    }
  }
  // The Docker sidecar hears a Stop from its revision 2 on; an older one is not handed one mid-run.
  const sidecarHearsStop = dockerSidecar && agentBrowserSidecarHearsStop(availability.sidecarRevision)
  const requestedRuntimeMode =
    normalizeAgentBrowserRuntimeMode(params.runtimeMode) ??
    defaults.runtimeMode
  const runtimeMode = dockerSidecar ? DEFAULT_AGENT_BROWSER_RUNTIME_MODE : requestedRuntimeMode
  const provider =
    normalizeAgentBrowserProvider(params.provider) ??
    defaults.provider
  const requestedLiveView =
    parseBoolean(params.liveView) ??
    defaults.liveViewEnabled
  const liveView = dockerSidecar ? false : requestedLiveView
  const cdpPort = clamp(
    parseInteger(params.cdpPort) ??
      defaults.cdpPort,
    1,
    65535
  )
  const requestedExecutablePath =
    (typeof params.executablePath === 'string' && params.executablePath.trim().length > 0
      ? params.executablePath.trim()
      : defaults.executablePath) ?? null
  const executablePath = dockerSidecar ? null : requestedExecutablePath
  const extraFlags = [
    ...(defaults.extraFlags),
    ...toAgentBrowserArgArray(params.extraFlags)
  ]
  const timeoutMs = clamp(
    parseInteger(params.timeoutMs) ??
      defaults.timeoutMs,
    MIN_AGENT_BROWSER_TIMEOUT_MS,
    MAX_AGENT_BROWSER_TIMEOUT_MS
  )
  let commandArgs = buildAgentBrowserCommandArgs(command, params)
  let dockerSidecarUrlRewrite: Record<string, string> | null = null
  if (dockerSidecar && command.id === 'open' && typeof commandArgs[0] === 'string') {
    const originalUrl = commandArgs[0]
    const rewrite = rewriteLocalhostUrlForDockerAgentBrowserSidecar(originalUrl)
    if (rewrite.rewritten) {
      commandArgs = [rewrite.url, ...commandArgs.slice(1)]
      dockerSidecarUrlRewrite = {
        originalUrl,
        sidecarUrl: rewrite.url
      }
    }
  }
  if (command.id === 'screenshot') {
    const requestedPath = commandArgs[0]
    commandArgs = [await buildDefaultAgentBrowserScreenshotPath(requestedPath)]
  }
  const autoWaitBeforeScreenshot =
    command.id === 'screenshot'
      ? parseBoolean(params.autoWaitBeforeScreenshot) ?? true
      : false
  const screenshotWaitMs =
    command.id === 'screenshot'
      ? clamp(
          parseInteger(params.screenshotWaitMs) ?? DEFAULT_AGENT_BROWSER_SCREENSHOT_WAIT_MS,
          MIN_AGENT_BROWSER_SCREENSHOT_WAIT_MS,
          MAX_AGENT_BROWSER_SCREENSHOT_WAIT_MS
        )
      : 0
  const flagArgs = buildAgentBrowserFlagArgs(params.flags)
  const sessionArg =
    typeof params.session === 'string' && params.session.trim().length > 0
      ? ['--session', params.session.trim()]
      : []
  const explicitHeaded = parseBoolean(params.headed)
  const headedArg =
    !dockerSidecar && (explicitHeaded === true || (explicitHeaded === undefined && liveView === true))
      ? ['--headed']
      : []
  const runtimeArgs =
    runtimeMode === 'chrome-cdp'
      ? ['--cdp', `http://127.0.0.1:${cdpPort}`]
      : []
  const providerArgs = provider !== 'local' ? ['-p', provider] : []
  const executableArgs = executablePath ? ['--executable-path', executablePath] : []
  const jsonArg = params.json === false ? [] : ['--json']

  const args = [
    ...runtimeArgs,
    ...providerArgs,
    ...headedArg,
    ...executableArgs,
    ...sessionArg,
    ...extraFlags,
    ...jsonArg,
    ...command.cli,
    ...commandArgs,
    ...flagArgs
  ]

  const providerEnvResult = await resolveAgentBrowserProviderEnv({
    userId: input.userId,
    provider
  })
  if (!providerEnvResult.hasCredential) {
    return {
      success: false,
      toolName: command.id,
      error: providerEnvResult.reason
    }
  }

  let livePreviewPreparation: Record<string, any> | null = null
  const shouldPrepareLivePreview =
    command.id === 'open' &&
    liveView === true &&
    runtimeMode === 'chromium' &&
    provider === 'local' &&
    sessionArg.length === 0 &&
    (parseBoolean(params.autoPrepareLivePreview) ?? true)

  if (shouldPrepareLivePreview) {
    const prepArgs = [
      ...runtimeArgs,
      ...providerArgs,
      ...headedArg,
      ...executableArgs,
      ...sessionArg,
      ...extraFlags,
      ...jsonArg,
      'close'
    ]

    try {
      const prepRun = await runAgentBrowserCli({
        command: availability.command,
        args: prepArgs,
        timeoutMs,
        env: providerEnvResult.env,
        abortSignal,
        sidecarHearsStop
      })
      const prepOutput = parseJsonFromOutput(prepRun.stdout)
      const prepError = parseJsonFromOutput(prepRun.stderr)
      const prepErrorMessage = extractAgentBrowserErrorMessage(prepOutput, prepError, prepRun.stderr)
      const prepSuccessFromPayload =
        typeof prepOutput?.success === 'boolean' ? prepOutput.success : prepRun.exitCode === 0
      livePreviewPreparation = {
        attempted: true,
        succeeded: prepSuccessFromPayload && prepRun.timedOut === false,
        error: prepSuccessFromPayload ? null : prepErrorMessage,
        exitCode: prepRun.exitCode,
        durationMs: prepRun.durationMs
      }
    } catch (error) {
      const maybeError = error as NodeJS.ErrnoException
      livePreviewPreparation = {
        attempted: true,
        succeeded: false,
        error: maybeError?.message || String(error),
        exitCode: null,
        durationMs: null
      }
    }
  }

  let preScreenshotWait: Record<string, any> | null = null
  if (command.id === 'screenshot' && autoWaitBeforeScreenshot && screenshotWaitMs > 0) {
    const waitArgs = [
      ...runtimeArgs,
      ...providerArgs,
      ...headedArg,
      ...executableArgs,
      ...sessionArg,
      ...extraFlags,
      ...jsonArg,
      'wait',
      String(screenshotWaitMs)
    ]

    try {
      const waitRun = await runAgentBrowserCli({
        command: availability.command,
        args: waitArgs,
        timeoutMs,
        env: providerEnvResult.env,
        abortSignal,
        sidecarHearsStop
      })
      const waitOutput = parseJsonFromOutput(waitRun.stdout)
      const waitError = parseJsonFromOutput(waitRun.stderr)
      const waitSuccessFromPayload =
        typeof waitOutput?.success === 'boolean' ? waitOutput.success : waitRun.exitCode === 0
      const waitErrorMessage =
        (typeof waitOutput?.error === 'string' && waitOutput.error) ||
        (typeof waitError?.error === 'string' && waitError.error) ||
        waitRun.stderr.trim() ||
        (waitRun.timedOut ? 'Agent Browser wait command timed out.' : null)

      preScreenshotWait = {
        attempted: true,
        waitMs: screenshotWaitMs,
        success: waitSuccessFromPayload && waitRun.timedOut === false,
        durationMs: waitRun.durationMs,
        timedOut: waitRun.timedOut,
        exitCode: waitRun.exitCode,
        error: waitSuccessFromPayload ? null : waitErrorMessage
      }
    } catch (error) {
      const maybeError = error as NodeJS.ErrnoException
      preScreenshotWait = {
        attempted: true,
        waitMs: screenshotWaitMs,
        success: false,
        durationMs: null,
        timedOut: false,
        exitCode: null,
        error: maybeError?.message || String(error)
      }
    }
  }

  let run: AgentBrowserCliRunResult
  try {
    run = await runAgentBrowserCli({
      command: availability.command,
      args,
      timeoutMs,
      env: providerEnvResult.env,
      abortSignal,
      sidecarHearsStop
    })
  } catch (error) {
    const maybeError = error as NodeJS.ErrnoException
    return {
      success: false,
      toolName: command.id,
      error:
        maybeError?.code === 'ENOENT'
          ? `${AGENT_BROWSER_INSTALL_HELP} (agent-browser binary not found).`
          : maybeError?.message || String(error)
    }
  }

  let parsedOutput = parseJsonFromOutput(run.stdout)
  let parsedError = parseJsonFromOutput(run.stderr)
  let bootstrapAttempted = false
  let bootstrapSucceeded = false

  // A stopped call is never retried, whatever it printed before the Stop.
  const bootstrapCliCommands = run.stopped
    ? []
    : resolveAgentBrowserBootstrapCliArgs(
        command.id,
        extractAgentBrowserErrorMessage(parsedOutput, parsedError, run.stderr)
      )

  if (bootstrapCliCommands.length > 0) {
    bootstrapAttempted = true
    for (const bootstrapCli of bootstrapCliCommands) {
      const bootstrapArgs = [
        ...runtimeArgs,
        ...providerArgs,
        ...headedArg,
        ...executableArgs,
        ...sessionArg,
        ...extraFlags,
        ...jsonArg,
        ...bootstrapCli
      ]

      try {
        const bootstrapRun = await runAgentBrowserCli({
          command: availability.command,
          args: bootstrapArgs,
          timeoutMs,
          env: providerEnvResult.env,
          abortSignal,
          sidecarHearsStop
        })
        if (bootstrapRun.stopped) {
          run = bootstrapRun
          parsedOutput = parseJsonFromOutput(bootstrapRun.stdout)
          parsedError = parseJsonFromOutput(bootstrapRun.stderr)
          break
        }
        const bootstrapOutput = parseJsonFromOutput(bootstrapRun.stdout)
        const bootstrapError = parseJsonFromOutput(bootstrapRun.stderr)
        const bootstrapErrorMessage = extractAgentBrowserErrorMessage(
          bootstrapOutput,
          bootstrapError,
          bootstrapRun.stderr
        )
        const bootstrapSuccessFromPayload =
          typeof bootstrapOutput?.success === 'boolean'
            ? bootstrapOutput.success
            : bootstrapRun.exitCode === 0
        const bootstrapCommandSucceeded =
          bootstrapSuccessFromPayload && bootstrapRun.timedOut === false

        if (!bootstrapCommandSucceeded) continue

        // Verify bootstrap actually restored a usable browser context by retrying
        // the original command immediately. If the retry still fails with the same
        // startup-state errors, continue to the next bootstrap candidate.
        const retryRun = await runAgentBrowserCli({
          command: availability.command,
          args,
          timeoutMs,
          env: providerEnvResult.env,
          abortSignal,
          sidecarHearsStop
        })
        const retryOutput = parseJsonFromOutput(retryRun.stdout)
        const retryError = parseJsonFromOutput(retryRun.stderr)
        const retryErrorMessage = extractAgentBrowserErrorMessage(
          retryOutput,
          retryError,
          retryRun.stderr
        )
        const retrySuccessFromPayload =
          typeof retryOutput?.success === 'boolean' ? retryOutput.success : retryRun.exitCode === 0

        run = retryRun
        parsedOutput = retryOutput
        parsedError = retryError
        if (retryRun.stopped) break

        if (retrySuccessFromPayload && retryRun.timedOut === false) {
          bootstrapSucceeded = true
          break
        }

        const retryRecoverable = isAgentBrowserRecoverableStartupError(retryErrorMessage)

        if (!retryRecoverable) {
          break
        }
      } catch {
        // Try next bootstrap candidate.
      }
    }
  }

  // A Stop ended the call (2026-09-18): never a success, whatever the CLI printed before it, and
  // said the way a stopped bash command says it. No screenshot is uploaded for it.
  const stopped = run.stopped === true
  const successFromPayload =
    !stopped && (typeof parsedOutput?.success === 'boolean' ? parsedOutput.success : run.exitCode === 0)
  const errorMessage = stopped
    ? STOPPED_COMMAND_REASON
    : (typeof parsedOutput?.error === 'string' && parsedOutput.error) ||
      (typeof parsedError?.error === 'string' && parsedError.error) ||
      run.stderr.trim() ||
      (run.timedOut ? 'Agent Browser command timed out.' : null)

  let resultPayload: unknown = parsedOutput?.data ?? parsedOutput ?? run.stdout.trim()
  let modelImageUrl: string | null = null

  if (command.id === 'screenshot' && successFromPayload && run.timedOut === false) {
    const screenshotPath =
      typeof commandArgs[0] === 'string' && commandArgs[0].trim().length > 0
        ? path.resolve(commandArgs[0])
        : null
    if (screenshotPath) {
      const mediaType = inferImageMediaTypeFromPath(screenshotPath) || 'image/png'
      const uploadedUrl = await uploadAgentBrowserScreenshotForModel({
        userId: input.userId,
        sessionId: input.sessionId,
        filePath: screenshotPath,
        mediaType
      })

      if (uploadedUrl) {
        modelImageUrl = uploadedUrl
        resultPayload = {
          url: uploadedUrl,
          mediaType,
          source: 'agent_browser_screenshot',
          command: 'screenshot'
        }
        await cleanupAgentBrowserScreenshotFile(screenshotPath)
      }
    }
  }

  return propagateCommandModelCapture(run, {
    success: successFromPayload && run.timedOut === false,
    ...(stopped ? { stopped: true, reason: STOPPED_COMMAND_REASON } : {}),
    toolName: command.id,
    cliCommand: `${availability.command} ${args.join(' ')}`.trim(),
    supportLevel: availability.supportLevel ?? 'native-cli',
    result: resultPayload,
    error: successFromPayload ? null : errorMessage,
    runtime: {
      command: availability.command,
      version: availability.version ?? null,
      supportLevel: availability.supportLevel ?? 'native-cli',
      mode: runtimeMode,
      requestedMode: requestedRuntimeMode,
      provider,
      liveViewEnabled: liveView,
      requestedLiveViewEnabled: requestedLiveView,
      cdpPort: runtimeMode === 'chrome-cdp' ? cdpPort : null,
      ...(dockerSidecar
        ? {
            dockerSidecar: {
              url: resolveAgentBrowserSidecarUrl(),
              headedDisabled: explicitHeaded === true || requestedLiveView === true,
              executablePathIgnored: Boolean(requestedExecutablePath),
              urlRewrite: dockerSidecarUrlRewrite
            }
          }
        : {})
    },
    execution: {
      durationMs: run.durationMs,
      timedOut: run.timedOut,
      exitCode: run.exitCode,
      signal: run.signal,
      truncated: run.truncated
    },
    bootstrap: {
      attempted: bootstrapAttempted,
      succeeded: bootstrapSucceeded
    },
    ...(livePreviewPreparation ? { livePreviewPreparation } : {}),
    ...(preScreenshotWait ? { preScreenshotWait } : {}),
    ...(modelImageUrl ? { modelImageUrl } : {}),
    raw: {
      stdout: run.stdout,
      stderr: run.stderr
    }
  })
}

const NATIVE_AUTOMATION_ACTION_SCHEMA = z.enum(NATIVE_AUTOMATION_ACTIONS)
const NATIVE_AUTOMATION_CONTEXT_SCHEMA = z
  .object({
    session_id: z.string().trim().min(1),
    agent_id: z.string().trim().min(1),
    mode: z.enum(['mode1', 'mode2', 'mode3', 'mode4']),
    actor_type: z.enum(['primary', 'subagent']),
    parent_agent_id: z.string().trim().optional()
  })
  .superRefine((value, ctx) => {
    if (value.actor_type === 'subagent' && !value.parent_agent_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'parent_agent_id is required when actor_type is subagent.'
      })
    }
  })

const NATIVE_AUTOMATION_INPUT_SCHEMAS = {
  bash_execute: z.object({
    command: z.string().trim().min(1),
    cwd: z.string().trim().optional(),
    timeoutMs: z.number().int().min(MIN_BASH_TIMEOUT_MS).max(MAX_BASH_TIMEOUT_MS).optional(),
    maxOutputChars: z.number().int().min(1_000).max(MAX_BASH_OUTPUT_CHARS).optional()
  }),
  cli_tool_find: z.object({
    query: z.string().optional(),
    limit: z.number().int().min(1).max(MAX_DYNAMIC_RESULTS).optional(),
    includeSchema: z.boolean().optional(),
    selectedToolIds: z.array(z.string()).optional()
  }),
  cli_tool_use: z.object({
    toolId: z.string().trim().min(1).optional(),
    input: z.record(z.string(), z.any()).optional(),
    params: z.record(z.string(), z.any()).optional(),
    allowRisky: z.boolean().optional(),
    selectedToolIds: z.array(z.string()).optional()
  }).passthrough(),
  agent_browser_find: z.object({
    query: z.string().optional(),
    limit: z.number().int().min(1).max(MAX_AGENT_BROWSER_RESULTS).optional()
  }),
  agent_browser_use: z.object({
    toolName: z.string().trim().min(1),
    params: z.record(z.string(), z.any()).optional()
  }),
  artifact_find: CONTROL_FIND_INPUT_SCHEMA,
  artifact_use: CONTROL_USE_INPUT_SCHEMA,
  runtime_addon_list: z.object({
    includeStatus: z.boolean().optional()
  }),
  runtime_addon_status: z.object({
    addonId: z.enum(RUNTIME_ADDON_IDS)
  }),
  runtime_addon_prepare: z.object({
    addonId: z.enum(RUNTIME_ADDON_IDS)
  }),
  runtime_addon_start: z.object({
    addonId: z.enum(RUNTIME_ADDON_IDS)
  }),
  runtime_addon_stop: z.object({
    addonId: z.enum(RUNTIME_ADDON_IDS)
  }),
  native_skill: z.object({
    skillId: z.string().trim().min(1),
    action: z.enum(NATIVE_SKILL_TOOL_ACTIONS).optional(),
    path: z.string().trim().optional(),
    args: z.array(z.string()).max(MAX_SKILL_SCRIPT_ARGS).optional(),
    maxChars: z.number().int().min(64).max(MAX_SKILL_REFERENCE_CHARS).optional(),
    offset: z.number().int().min(0).optional(),
    cwd: z.string().trim().optional(),
    timeoutMs: z.number().int().min(MIN_BASH_TIMEOUT_MS).max(MAX_BASH_TIMEOUT_MS).optional(),
    maxOutputChars: z.number().int().min(1_000).max(MAX_BASH_OUTPUT_CHARS).optional()
  }),
  batshit_tool_search: BATSHIT_TOOL_SEARCH_INPUT_SCHEMA,
  batshit_tool_use: BATSHIT_TOOL_USE_INPUT_SCHEMA,
  web_search: z.object({
    query: z.string().trim().min(1),
    provider: z.enum(['duckduckgo-html', 'exa', 'perplexity']).optional(),
    exaSearchType: z.enum(['auto', 'fast', 'neural', 'deep']).optional(),
    perplexityMaxTokensPerPage: z.number().int().min(64).max(4096).optional(),
    maxResults: z.number().int().min(1).max(MAX_SEARCH_RESULTS).optional(),
    region: z.string().optional(),
    safeSearch: z.enum(['strict', 'moderate', 'off']).optional(),
    timeoutMs: z.number().int().min(1_000).max(MAX_WEB_SEARCH_TIMEOUT_MS).optional()
  })
} as const

function resolveNativeAutomationToggleState(
  action: NativeAutomationAction,
  settings: ResolvedNativeToolSettings
): boolean {
  switch (action) {
    case 'bash_execute':
      return settings.bashEnabled
    case 'cli_tool_find':
    case 'cli_tool_use':
      return settings.cliToolsEnabled
    case 'agent_browser_find':
    case 'agent_browser_use':
      return settings.agentBrowserEnabled
    case 'artifact_find':
    case 'artifact_use':
      return settings.artifactRuntimeEnabled
    case 'runtime_addon_list':
    case 'runtime_addon_status':
    case 'runtime_addon_prepare':
    case 'runtime_addon_start':
    case 'runtime_addon_stop':
      return settings.batshitToolsEnabled
    case 'native_skill':
      return true
    case 'batshit_tool_search':
    case 'batshit_tool_use':
      return Boolean(
        settings.dynamicMcpEnabled ||
          settings.cliToolsEnabled ||
          settings.agentBrowserEnabled ||
          settings.artifactRuntimeEnabled ||
          settings.batshitToolsEnabled ||
          settings.fetchZipEnabled
      )
    case 'web_search':
      return settings.webSearchEnabled
    default:
      return false
  }
}

function resolveBatshitToolBrokerFamiliesForAutomation(
  settings: ResolvedNativeToolSettings,
  context: NativeAutomationDispatchContext,
  options?: {
    memoryControlsEnabled?: boolean
    dmControlsEnabled?: boolean
    scheduleControlsEnabled?: boolean
    judgeControlsEnabled?: boolean
  }
): BatshitToolFamily[] {
  const families: BatshitToolFamily[] = []
  if (settings.dynamicMcpEnabled) families.push('mcp')
  if (settings.cliToolsEnabled) families.push('cli')
  if (settings.artifactRuntimeEnabled) families.push('artifact')
  if (settings.agentBrowserEnabled) families.push('agent_browser')
  const allowedControls = resolveBrokerFabricAllowedControlIds({
    toggles: settings,
    allowFetchZip: context.actor_type === 'primary',
    allowFabricControlTools: context.actor_type === 'primary' && (context.mode === 'mode3' || context.mode === 'mode4'),
    memoryControlsEnabled: context.actor_type === 'primary' && options?.memoryControlsEnabled === true,
    dmControlsEnabled: context.actor_type === 'primary' && options?.dmControlsEnabled === true,
    scheduleControlsEnabled: context.actor_type === 'primary' && options?.scheduleControlsEnabled === true,
    judgeControlsEnabled: context.actor_type === 'primary' && options?.judgeControlsEnabled === true
  })
  families.push(...resolveBrokerControlFamilies(allowedControls))
  return families
}

function parseNativeAutomationContext(
  context: unknown
): { ok: true; value: NativeAutomationDispatchContext } | { ok: false; message: string; details?: any } {
  const parsed = NATIVE_AUTOMATION_CONTEXT_SCHEMA.safeParse(
    normalizeNativeAutomationContextInput(context)
  )
  if (!parsed.success) {
    return {
      ok: false,
      message: 'Invalid context payload.',
      details: parsed.error.flatten()
    }
  }
  return { ok: true, value: parsed.data }
}

function normalizePublicPrimaryAgentType(value: unknown): PublicPrimaryAgentType | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  if (normalized === 'api') {
    return normalized
  }
  return null
}

function normalizeNativeAutomationContextInput(context: unknown): unknown {
  const record = asObjectRecord(context)
  if (!record) return context
  if (typeof record.mode === 'string' && record.mode.trim().length > 0) {
    return context
  }

  const primaryAgentType = normalizePublicPrimaryAgentType(
    record.primary_agent_type ?? record.primaryAgentType ?? record.agent_type ?? record.agentType
  )
  if (!primaryAgentType) return context

  return {
    ...record,
    mode: PUBLIC_PRIMARY_AGENT_TYPE_TO_NATIVE_MODE[primaryAgentType]
  }
}

function parseNativeAutomationAction(
  action: unknown
): { ok: true; value: NativeAutomationAction } | { ok: false; message: string } {
  const parsed = NATIVE_AUTOMATION_ACTION_SCHEMA.safeParse(action)
  if (!parsed.success) {
    return {
      ok: false,
      message: `Invalid action. Allowed actions: ${NATIVE_AUTOMATION_ACTIONS.join(', ')}.`
    }
  }
  return { ok: true, value: parsed.data }
}

function parseNativeAutomationInput(
  action: NativeAutomationAction,
  input: unknown
): { ok: true; value: Record<string, any> } | { ok: false; message: string; details?: any } {
  const normalizedInput = normalizeNativeAutomationInput(action, input)
  const schema = NATIVE_AUTOMATION_INPUT_SCHEMAS[action]
  const parsed = schema.safeParse(normalizedInput ?? {})
  if (!parsed.success) {
    return {
      ok: false,
      message: `Invalid input for action "${action}".`,
      details: parsed.error.flatten()
    }
  }
  return { ok: true, value: parsed.data }
}

function asObjectRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function parseJsonObjectRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
    return null
  }

  try {
    const parsed = JSON.parse(trimmed)
    return asObjectRecord(parsed)
  } catch {
    return null
  }
}

function firstNonEmptyString(values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed.length > 0) {
        return trimmed
      }
    }
  }
  return undefined
}

function firstFiniteNumber(values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }
  }
  return undefined
}

function normalizeBashExecuteInput(input: unknown): unknown {
  const source = asObjectRecord(input)
  if (!source) {
    return input
  }

  const nestedInput = asObjectRecord(source.input)
  const argumentsInput = asObjectRecord(source.arguments)
  const valueInput = asObjectRecord(source.value) ?? parseJsonObjectRecord(source.value)
  const argumentsValueInput =
    asObjectRecord(argumentsInput?.value) ?? parseJsonObjectRecord(argumentsInput?.value)

  const command = firstNonEmptyString([
    source.command,
    source.cmd,
    source.innerCommand,
    nestedInput?.command,
    nestedInput?.cmd,
    nestedInput?.innerCommand,
    argumentsInput?.command,
    argumentsInput?.cmd,
    argumentsInput?.innerCommand,
    valueInput?.command,
    valueInput?.cmd,
    valueInput?.innerCommand,
    argumentsValueInput?.command,
    argumentsValueInput?.cmd,
    argumentsValueInput?.innerCommand
  ])

  const cwd = firstNonEmptyString([
    source.cwd,
    source.path,
    source.dirPath,
    nestedInput?.cwd,
    nestedInput?.path,
    nestedInput?.dirPath,
    argumentsInput?.cwd,
    argumentsInput?.path,
    argumentsInput?.dirPath,
    valueInput?.cwd,
    valueInput?.path,
    valueInput?.dirPath,
    argumentsValueInput?.cwd,
    argumentsValueInput?.path,
    argumentsValueInput?.dirPath
  ])

  const timeoutMs = firstFiniteNumber([
    source.timeoutMs,
    nestedInput?.timeoutMs,
    argumentsInput?.timeoutMs,
    valueInput?.timeoutMs,
    argumentsValueInput?.timeoutMs
  ])

  const maxOutputChars = firstFiniteNumber([
    source.maxOutputChars,
    source.maxChars,
    nestedInput?.maxOutputChars,
    nestedInput?.maxChars,
    argumentsInput?.maxOutputChars,
    argumentsInput?.maxChars,
    valueInput?.maxOutputChars,
    valueInput?.maxChars,
    argumentsValueInput?.maxOutputChars,
    argumentsValueInput?.maxChars
  ])

  return {
    ...source,
    ...(command ? { command } : {}),
    ...(cwd ? { cwd } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxOutputChars !== undefined ? { maxOutputChars } : {})
  }
}

function normalizeNativeSkillAutomationInput(input: unknown): unknown {
  const source = asObjectRecord(input)
  if (!source) {
    return input
  }

  const nestedInput = asObjectRecord(source.input)
  const argumentsInput = asObjectRecord(source.arguments)
  const valueInput = asObjectRecord(source.value) ?? parseJsonObjectRecord(source.value)
  const argumentsValueInput =
    asObjectRecord(argumentsInput?.value) ?? parseJsonObjectRecord(argumentsInput?.value)

  const skillId = firstNonEmptyString([
    source.skillId,
    source.skill_id,
    nestedInput?.skillId,
    nestedInput?.skill_id,
    argumentsInput?.skillId,
    argumentsInput?.skill_id,
    valueInput?.skillId,
    valueInput?.skill_id,
    argumentsValueInput?.skillId,
    argumentsValueInput?.skill_id
  ])

  const action = firstNonEmptyString([
    source.action,
    nestedInput?.action,
    argumentsInput?.action,
    valueInput?.action,
    argumentsValueInput?.action
  ])

  const path = firstNonEmptyString([
    source.path,
    source.reference,
    source.referencePath,
    source.reference_path,
    nestedInput?.path,
    nestedInput?.reference,
    nestedInput?.referencePath,
    nestedInput?.reference_path,
    argumentsInput?.path,
    argumentsInput?.reference,
    argumentsInput?.referencePath,
    argumentsInput?.reference_path,
    valueInput?.path,
    valueInput?.reference,
    valueInput?.referencePath,
    valueInput?.reference_path,
    argumentsValueInput?.path,
    argumentsValueInput?.reference,
    argumentsValueInput?.referencePath,
    argumentsValueInput?.reference_path
  ])

  const maxChars = firstFiniteNumber([
    source.maxChars,
    source.max_chars,
    nestedInput?.maxChars,
    nestedInput?.max_chars,
    argumentsInput?.maxChars,
    argumentsInput?.max_chars,
    valueInput?.maxChars,
    valueInput?.max_chars,
    argumentsValueInput?.maxChars,
    argumentsValueInput?.max_chars
  ])

  const offset = firstFiniteNumber([
    source.offset,
    nestedInput?.offset,
    argumentsInput?.offset,
    valueInput?.offset,
    argumentsValueInput?.offset
  ])

  const cwd = firstNonEmptyString([
    source.cwd,
    nestedInput?.cwd,
    argumentsInput?.cwd,
    valueInput?.cwd,
    argumentsValueInput?.cwd
  ])

  const timeoutMs = firstFiniteNumber([
    source.timeoutMs,
    source.timeout_ms,
    nestedInput?.timeoutMs,
    nestedInput?.timeout_ms,
    argumentsInput?.timeoutMs,
    argumentsInput?.timeout_ms,
    valueInput?.timeoutMs,
    valueInput?.timeout_ms,
    argumentsValueInput?.timeoutMs,
    argumentsValueInput?.timeout_ms
  ])

  const maxOutputChars = firstFiniteNumber([
    source.maxOutputChars,
    source.max_output_chars,
    nestedInput?.maxOutputChars,
    nestedInput?.max_output_chars,
    argumentsInput?.maxOutputChars,
    argumentsInput?.max_output_chars,
    valueInput?.maxOutputChars,
    valueInput?.max_output_chars,
    argumentsValueInput?.maxOutputChars,
    argumentsValueInput?.max_output_chars
  ])

  const args =
    Array.isArray(source.args)
      ? source.args
      : Array.isArray(nestedInput?.args)
        ? nestedInput?.args
        : Array.isArray(argumentsInput?.args)
          ? argumentsInput?.args
          : Array.isArray(valueInput?.args)
            ? valueInput?.args
            : Array.isArray(argumentsValueInput?.args)
              ? argumentsValueInput?.args
              : undefined

  return {
    ...source,
    ...(skillId ? { skillId } : {}),
    ...(action ? { action: normalizeNativeSkillToolAction(action) } : {}),
    ...(path ? { path } : {}),
    ...(args ? { args } : {}),
    ...(maxChars !== undefined ? { maxChars } : {}),
    ...(offset !== undefined ? { offset } : {}),
    ...(cwd ? { cwd } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxOutputChars !== undefined ? { maxOutputChars } : {})
  }
}

function normalizeNativeAgentBrowserFindInput(input: unknown): unknown {
  const source = asObjectRecord(input)
  if (!source) {
    return input
  }

  const nestedInput = asObjectRecord(source.input)
  const argumentsInput = asObjectRecord(source.arguments)
  const valueInput = asObjectRecord(source.value) ?? parseJsonObjectRecord(source.value)
  const argumentsValueInput =
    asObjectRecord(argumentsInput?.value) ?? parseJsonObjectRecord(argumentsInput?.value)

  const query = firstNonEmptyString([
    source.query,
    source.q,
    nestedInput?.query,
    nestedInput?.q,
    argumentsInput?.query,
    argumentsInput?.q,
    valueInput?.query,
    valueInput?.q,
    argumentsValueInput?.query,
    argumentsValueInput?.q
  ])

  const limit = firstFiniteNumber([
    source.limit,
    source.maxResults,
    nestedInput?.limit,
    nestedInput?.maxResults,
    argumentsInput?.limit,
    argumentsInput?.maxResults,
    valueInput?.limit,
    valueInput?.maxResults,
    argumentsValueInput?.limit,
    argumentsValueInput?.maxResults
  ])

  return {
    ...source,
    ...(query ? { query } : {}),
    ...(limit !== undefined ? { limit } : {})
  }
}

function normalizeNativeAgentBrowserUseInput(input: unknown): unknown {
  const source = asObjectRecord(input)
  if (!source) {
    return input
  }

  const nestedInput = asObjectRecord(source.input)
  const argumentsInput = asObjectRecord(source.arguments)
  const valueInput = asObjectRecord(source.value) ?? parseJsonObjectRecord(source.value)
  const argumentsValueInput =
    asObjectRecord(argumentsInput?.value) ?? parseJsonObjectRecord(argumentsInput?.value)

  const toolName = firstNonEmptyString([
    source.toolName,
    source.tool_name,
    source.tool,
    nestedInput?.toolName,
    nestedInput?.tool_name,
    nestedInput?.tool,
    argumentsInput?.toolName,
    argumentsInput?.tool_name,
    argumentsInput?.tool,
    valueInput?.toolName,
    valueInput?.tool_name,
    valueInput?.tool,
    argumentsValueInput?.toolName,
    argumentsValueInput?.tool_name,
    argumentsValueInput?.tool
  ])

  const knownKeys = new Set([
    'toolName',
    'tool_name',
    'tool',
    'params',
    'input',
    'arguments',
    'value'
  ])

  const topLevelParams = Object.fromEntries(
    Object.entries(source).filter(([key, value]) => !knownKeys.has(key) && value !== undefined)
  )

  const params =
    source.params && typeof source.params === 'object' && !Array.isArray(source.params)
      ? {
          ...topLevelParams,
          ...source.params
        }
      : nestedInput && Object.keys(nestedInput).length > 0
        ? {
            ...topLevelParams,
            ...nestedInput
          }
        : topLevelParams

  return {
    ...source,
    ...(toolName ? { toolName } : {}),
    ...(Object.keys(params).length > 0 ? { params } : {})
  }
}

function normalizeNativeAutomationInput(action: NativeAutomationAction, input: unknown): unknown {
  if (action === 'bash_execute') {
    return normalizeBashExecuteInput(input)
  }
  if (action === 'native_skill') {
    return normalizeNativeSkillAutomationInput(input)
  }
  if (action === 'agent_browser_find') {
    return normalizeNativeAgentBrowserFindInput(input)
  }
  if (action === 'agent_browser_use') {
    return normalizeNativeAgentBrowserUseInput(input)
  }
  if (action === 'artifact_use' && input && typeof input === 'object' && !Array.isArray(input)) {
    const raw = input as Record<string, any>
    return {
      controlId: raw.controlId ?? raw.control_id,
      input: normalizeNativeControlUseInput(
        raw as { input?: Record<string, any> } & Record<string, any>
      ),
      dryRun: raw.dryRun ?? raw.dry_run,
      allowRisky: raw.allowRisky ?? raw.allow_risky
    }
  }
  if (action === 'cli_tool_use' && input && typeof input === 'object' && !Array.isArray(input)) {
    const raw = input as Record<string, any>
    const knownKeys = new Set([
      'toolId',
      'tool_id',
      'input',
      'params',
      'allowRisky',
      'allow_risky',
      'selectedToolIds',
      'selected_tool_ids'
    ])
    const topLevelInput = Object.fromEntries(
      Object.entries(raw).filter(([key, value]) => !knownKeys.has(key) && value !== undefined)
    )
    return {
      toolId: raw.toolId ?? raw.tool_id,
      input:
        raw.input && typeof raw.input === 'object' && !Array.isArray(raw.input)
          ? {
              ...topLevelInput,
              ...(raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params)
                ? raw.params
                : {}),
              ...raw.input
            }
          : raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params)
            ? { ...topLevelInput, ...raw.params }
            : topLevelInput,
      allowRisky: raw.allowRisky ?? raw.allow_risky,
      selectedToolIds: raw.selectedToolIds ?? raw.selected_tool_ids
    }
  }
  if (
    (action === 'runtime_addon_list' ||
      action === 'runtime_addon_status' ||
      action === 'runtime_addon_prepare' ||
      action === 'runtime_addon_start' ||
      action === 'runtime_addon_stop') &&
    input &&
    typeof input === 'object' &&
    !Array.isArray(input)
  ) {
    const raw = input as Record<string, any>
    return {
      addonId: raw.addonId ?? raw.addon_id,
      includeStatus: raw.includeStatus ?? raw.include_status
    }
  }
  return input
}

function normalizeMode3CliToolUseRequest(
  raw: Record<string, any>,
  selectedCliToolIds: string[]
): {
  toolId?: string
  input: Record<string, any>
  allowRisky?: boolean
  selectedToolIds?: string[]
} {
  const knownKeys = new Set(['toolId', 'tool_id', 'input', 'params', 'allowRisky', 'allow_risky', 'selectedToolIds', 'selected_tool_ids'])
  const topLevelInput = Object.fromEntries(
    Object.entries(raw).filter(([key, value]) => !knownKeys.has(key) && value !== undefined)
  )

  const nestedInput =
    raw.input && typeof raw.input === 'object' && !Array.isArray(raw.input) ? raw.input : {}
  const paramsInput =
    raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params) ? raw.params : {}
  const mergedInput = {
    ...topLevelInput,
    ...paramsInput,
    ...nestedInput
  }

  const requestedToolId =
    typeof raw.toolId === 'string'
      ? raw.toolId.trim()
      : typeof raw.tool_id === 'string'
        ? raw.tool_id.trim()
        : ''
  const normalizedRequestedToolId = requestedToolId.toLowerCase()
  const allowRisky =
    typeof raw.allowRisky === 'boolean'
      ? raw.allowRisky
      : typeof raw.allow_risky === 'boolean'
        ? raw.allow_risky
        : undefined
  const selectedToolIds =
    Array.isArray(raw.selectedToolIds) && raw.selectedToolIds.every((entry) => typeof entry === 'string')
      ? raw.selectedToolIds
      : Array.isArray(raw.selected_tool_ids) && raw.selected_tool_ids.every((entry) => typeof entry === 'string')
        ? raw.selected_tool_ids
        : undefined

  let resolvedToolId = requestedToolId || undefined
  if (
    (!resolvedToolId || ['selected', 'selected_tool', 'active', 'active_tool'].includes(normalizedRequestedToolId)) &&
    selectedCliToolIds.length === 1
  ) {
    resolvedToolId = selectedCliToolIds[0]
  }

  return {
    toolId: resolvedToolId,
    input: mergedInput,
    allowRisky,
    selectedToolIds
  }
}

function buildNativeAutomationResult(params: {
  success: boolean
  action: NativeAutomationAction
  backend: NativeExecutionBackend
  context: NativeAutomationDispatchContext
  data?: Record<string, any>
  error?: { code: NativeAutomationErrorCode; message: string; details?: Record<string, any> }
}): NativeAutomationDispatchResult {
  return {
    success: params.success,
    action: params.action,
    backend: params.backend,
    context: {
      mode: params.context.mode,
      actor_type: params.context.actor_type,
      agent_id: params.context.agent_id,
      ...(params.context.parent_agent_id
        ? { parent_agent_id: params.context.parent_agent_id }
        : {})
    },
    ...(params.data ? { data: params.data } : {}),
    ...(params.error ? { error: params.error } : {})
  }
}

export function mapControlUseErrorToNativeAutomationErrorCode(
  code: ControlUseErrorCode | undefined
): NativeAutomationErrorCode {
  switch (code) {
    case 'CONTROL_NOT_FOUND':
    case 'CONTROL_INPUT_INVALID':
    case 'CONTROL_NOT_EXECUTABLE':
      return 'INVALID_INPUT'
    case 'CONTROL_NOT_ALLOWED':
    case 'CONTROL_CANCELLATION_REQUIRED':
    // Same reason as the HTTP status mapping: a pause and a group refusal are policy, and
    // `BACKEND_UNAVAILABLE` reads to the model as "the server is down, try again".
    // SA-116 retired `CONTROL_RISK_NEEDS_HUMAN_TURN` and kept the rule for both successors.
    case 'CONTROL_RISK_REQUIRES_APPROVAL':
    case 'CONTROL_RISK_UNAVAILABLE_IN_GROUP':
    // SA-117 DL-117-05 (PR #106 review, F-11): "this lane cannot act as an agent" is policy
    // too — a retry can never satisfy it.
    case 'AGENT_IDENTITY_REQUIRED':
      return 'POLICY_BLOCKED'
    case 'CONTROL_EXECUTION_FAILED':
    default:
      return 'BACKEND_UNAVAILABLE'
  }
}

/**
 * PR #106 review F-11 — ONE map for a failed broker call, so a code the broker adds later is
 * forgotten in one place rather than three.
 *
 * The broker answers with its own short codes (`NOT_FOUND`, `INPUT_VALIDATION_FAILED`,
 * `POLICY_BLOCKED`, `OUT_OF_SCOPE`, `REQUIRES_APPROVAL`, `UNAVAILABLE_IN_GROUP`) and, for a
 * Fabric control, carries the control's own `error.code` underneath. Both spell policy the
 * same way here.
 */
export function mapBrokerFailureToNativeAutomationErrorCode(failed: unknown): NativeAutomationErrorCode {
  const result = (failed && typeof failed === 'object' ? failed : {}) as { code?: unknown; error?: unknown }
  const brokerCode = typeof result.code === 'string' ? result.code : null
  if (brokerCode === 'NOT_FOUND' || brokerCode === 'INPUT_VALIDATION_FAILED') return 'INVALID_INPUT'
  if (
    brokerCode === 'POLICY_BLOCKED' ||
    brokerCode === 'OUT_OF_SCOPE' ||
    brokerCode === 'REQUIRES_APPROVAL' ||
    brokerCode === 'UNAVAILABLE_IN_GROUP'
  ) {
    return 'POLICY_BLOCKED'
  }
  const controlCode =
    result.error && typeof result.error === 'object' && typeof (result.error as any).code === 'string'
      ? ((result.error as any).code as ControlUseErrorCode)
      : undefined
  return controlCode ? mapControlUseErrorToNativeAutomationErrorCode(controlCode) : 'BACKEND_UNAVAILABLE'
}

type NonInteractiveAutomationBashPolicyResult =
  | {
      allowed: true
      allowListCount: number
      denyListCount: number
    }
  | {
      allowed: false
      code: 'POLICY_BLOCKED'
      message: string
    }

function evaluateNonInteractiveAutomationBashPolicy(options: {
  command: string
  accessMode: NativeBashAccessMode
  commandAllowList?: string[]
  legacyAutomationAllowList?: string[]
  denyList?: string[]
}): NonInteractiveAutomationBashPolicyResult {
  const command = options.command.trim()
  if (!command) {
    return {
      allowed: false,
      code: 'POLICY_BLOCKED' as const,
      message: 'Command cannot be empty.'
    }
  }

  const denyList = normalizeCommandPatternList(options.denyList) ?? []
  if (commandMatchesAnyDenyPattern(command, denyList)) {
    return {
      allowed: false,
      code: 'POLICY_BLOCKED' as const,
      message: 'Blocked by Native Automation deny list.'
    }
  }

  const mergedAllowList = mergeCommandPatternLists(
    normalizeCommandPatternList(options.commandAllowList),
    normalizeCommandPatternList(options.legacyAutomationAllowList)
  ) ?? []

  if (options.accessMode !== 'agent') {
    return {
      allowed: true,
      allowListCount: mergedAllowList.length,
      denyListCount: denyList.length
    }
  }

  if (!isAgentModeAutoAllowedCommand(command, mergedAllowList)) {
    return {
      allowed: false,
      code: 'POLICY_BLOCKED' as const,
      message:
        'Blocked by Agent mode policy. Add this command to the allow list or switch to Dangerous mode.'
    }
  }

  return {
    allowed: true,
    allowListCount: mergedAllowList.length,
    denyListCount: denyList.length
  }
}

/**
 * BL-686 — the saved CLI tools one dispatch call may reach, resolved once at the door.
 *
 * The scope is the server's: a Subagent actor's own saved list, or the governing agent's
 * saved list (then the user's Tool Grid list). The payload's `selectedToolIds` only narrows it.
 * The broker and the CLI helpers below take the answer as a bound list, never the model's.
 */
async function resolveDispatchCliToolScope(
  input: { userId: string; cliToolScope?: string[] | null },
  context: { actor_type?: unknown },
  options: {
    governingAgentId?: string | null
    subagentRecord?: Record<string, any> | null
    selectedToolIds?: string[]
  }
): Promise<{ toolIds: string[] }> {
  return await resolveCliToolSelectionScope({
    userId: input.userId,
    ...(context.actor_type === 'subagent'
      ? { agentMetadata: options.subagentRecord ?? null }
      : { agentId: options.governingAgentId || null }),
    ...(input.cliToolScope !== undefined ? { cliToolScope: input.cliToolScope } : {}),
    selectedToolIds: options.selectedToolIds
  })
}

export async function dispatchNativeAutomationPackAction(input: {
  /** Authenticated run owner; never read from payloadInput or context. */
  processOwner?: HostCommandOwner
  /** Server-vouched run snapshot; never read from payloadInput/context. */
  mcpGatewayScope?: string[] | null
  /** Server-vouched saved CLI tool list of a managed run (BL-686); never read from the payload. */
  cliToolScope?: string[] | null
  userId: string
  action: unknown
  payloadInput: unknown
  context: unknown
  projectPath?: string | null
  /**
   * SA-117 / PR #106 review F-1 — the lane `/api/native-tools/dispatch` authenticated on.
   * Reaches `useControl`'s identity gate through `batshit_tool_use` and `artifact_use`, so a
   * service-token caller cannot act as an agent through this door either. Omitted means
   * `'unknown'`, which that gate refuses.
   */
  actorType?: ControlActorType
  delegatedRun?: boolean
  /** Delegated run's own Bash toggle from its authenticated credential. */
  delegatedBashEnabled?: boolean
  /** Server-owned delegated scope; never a payload identity. */
  scopeAgentId?: string | null
  /**
   * The Stop of the reply running in the context's chat (2026-09-18,
   * `getRunningReplyStopSignal`). Handed to every action that runs a process here: bash, a
   * skill script, and an Agent Browser call. Absent (no reply runs), each keeps its own time
   * limit, as before. Not handed to CLI tools, whose runner takes no Stop on any lane.
   */
  abortSignal?: AbortSignal | null
}): Promise<NativeAutomationDispatchResult> {
  const abortSignal = input.abortSignal ?? undefined
  const parsedAction = parseNativeAutomationAction(input.action)
  if (!parsedAction.ok) {
    return buildNativeAutomationResult({
      success: false,
      action: 'bash_execute',
      backend: getDefaultNativeExecutionBackend(),
      context: {
        session_id: '',
        agent_id: '',
        mode: 'mode1',
        actor_type: 'primary'
      },
      error: {
        code: 'INVALID_ACTION',
        message: parsedAction.message
      }
    })
  }

  const action = parsedAction.value
  const parsedContext = parseNativeAutomationContext(input.context)
  if (!parsedContext.ok) {
    return buildNativeAutomationResult({
      success: false,
      action,
      backend: getDefaultNativeExecutionBackend(),
      context: {
        session_id: '',
        agent_id: '',
        mode: 'mode1',
        actor_type: 'primary'
      },
      error: {
        code: 'INVALID_CONTEXT',
        message: parsedContext.message,
        details: parsedContext.details
      }
    })
  }
  const context = parsedContext.value

  // A stale internal caller cannot revive the retired HTTP agent lane by supplying its name.
  if ((input.actorType as string | undefined) === 'agent') {
    return buildNativeAutomationResult({
      success: false,
      action,
      backend: getDefaultNativeExecutionBackend(),
      context,
      error: { code: 'ACTION_DISABLED', message: 'The retired agent credential lane is not available.' }
    })
  }

  const governingAgentId =
    context.actor_type === 'subagent' ? context.parent_agent_id || '' : context.agent_id
  const agentRecord = (await redis.get(`agent:${governingAgentId}`)) as
    | (Record<string, any> & { user_id?: string })
    | null
  if (!agentRecord || agentRecord.user_id !== input.userId) {
    return buildNativeAutomationResult({
      success: false,
      action,
      backend: getDefaultNativeExecutionBackend(),
      context,
      error: {
        code: 'INVALID_CONTEXT',
        message: `Unable to resolve owning primary agent "${governingAgentId}" for this request.`
      }
    })
  }

  const primaryProviderSettings = (agentRecord.provider_specific_settings ?? null) as
    | Record<string, any>
    | null
  let effectiveProviderSettings = primaryProviderSettings
  let subagentRecord:
    | (Record<string, any> & {
        user_id?: string
        provider_specific_settings?: Record<string, any> | null
        dcmDisplaySettings?: AgentDcmDisplaySettings | null
      })
    | null = null

  if (context.actor_type === 'subagent') {
    const rawSubagentRecord = await redis.json.get(`subagent:${context.agent_id}`)
    subagentRecord =
      rawSubagentRecord && typeof rawSubagentRecord === 'object'
        ? (rawSubagentRecord as Record<string, any> & { user_id?: string })
        : null
    // SA-139 R2/R5 (D14): a record of a removed Subagent type (n8n, or the CLI Subagent) owns nothing, like a missing one:
    // its settings never merge, it is never the process owner and never a skill actor.
    if (subagentRecord && isRetiredSubagentType(normalizeSubagentType(subagentRecord as SubagentLike, subagentRecord.subagentType))) {
      subagentRecord = null
    }

    if (subagentRecord && subagentRecord.user_id === input.userId) {
      effectiveProviderSettings = mergeSubagentNativeToolProviderSettings(
        primaryProviderSettings,
        (subagentRecord.provider_specific_settings ?? null) as Record<string, any> | null
      )
    }
  }

  if ((input.delegatedRun === true && !input.processOwner) ||
    (input.processOwner && (input.processOwner.userId !== input.userId || input.processOwner.kind === 'host'))) {
    return buildNativeAutomationResult({
      success: false,
      action,
      backend: getDefaultNativeExecutionBackend(),
      context,
      error: { code: 'INVALID_CONTEXT', message: 'The command run has no verified process owner. Start a new run and retry.' }
    })
  }
  const processOwner: HostCommandOwner = input.processOwner ?? (
    context.actor_type === 'subagent' && subagentRecord?.user_id === input.userId
      ? { userId: input.userId, kind: 'subagent', id: context.agent_id }
      : { userId: input.userId, kind: 'agent', id: governingAgentId }
  )

  const nativeSettings = resolveNativeToolSettings(effectiveProviderSettings)
  if (input.delegatedRun === true) {
    // A parent's settings provide execution context, never a grant for delegated Bash.
    // The own-run snapshot and parent toggle must both allow it; older records deny it.
    nativeSettings.bashEnabled = nativeSettings.bashEnabled &&
      input.delegatedBashEnabled === true &&
      resolveNativeToolSettings(primaryProviderSettings).bashEnabled
  }
  const backend = nativeSettings.executionBackend

  if (!resolveNativeAutomationToggleState(action, nativeSettings)) {
    return buildNativeAutomationResult({
      success: false,
      action,
      backend,
      context,
      error: {
        code: 'ACTION_DISABLED',
        message: `Action "${action}" is disabled for this agent.`
      }
    })
  }

  const parsedInput = parseNativeAutomationInput(action, input.payloadInput)
  if (!parsedInput.ok) {
    return buildNativeAutomationResult({
      success: false,
      action,
      backend,
      context,
      error: {
        code: 'INVALID_INPUT',
        message: parsedInput.message,
        details: parsedInput.details
      }
    })
  }

  const resolvedProjectPath =
    (typeof input.projectPath === 'string' && input.projectPath.trim().length > 0
      ? input.projectPath.trim()
      : null) ??
    (await resolveSessionProjectPath(context.session_id))

  if (action === 'batshit_tool_search' || action === 'batshit_tool_use') {
    const brokerGatewayScope = await resolveDynamicMcpGatewayScope({
      userId: input.userId,
      agentId: context.actor_type === 'subagent' ? undefined : governingAgentId,
      agentMetadata: context.actor_type === 'subagent' ? subagentRecord ?? null : undefined,
      mcpGatewayScope: input.mcpGatewayScope,
      selectedGateways: parsedInput.value.selectedGateways
    })
    // BL-686: the model's `selectedToolIds` only narrows the governing agent's (or the
    // Subagent's) saved list or the server-owned run ceiling; it never replaces it.
    const brokerCliScope = await resolveDispatchCliToolScope(input, context, {
      governingAgentId,
      subagentRecord,
      selectedToolIds: parsedInput.value.selectedToolIds
    })
    // SA-104 P3: per-agent memory enablement, PRIMARY actors only. Subagents never get
    // memory refs — subagent memory access is a deferred product decision and memory is
    // PA-owned state (see BROKER_FABRIC_MEMORY_CONTROL_IDS).
    const brokerMemoryControlsEnabled =
      context.actor_type === 'primary' && resolveAgentMemoryEnabled(agentRecord)
    // SA-113 P2: the Agent DM family, gated the same way — PRIMARY actors only, per-agent.
    const brokerDmControlsEnabled =
      context.actor_type === 'primary' && resolveAgentDmsEnabled(agentRecord)
    // SA-115 P2: the schedule family, on the same per-agent switch as DMs.
    const brokerScheduleControlsEnabled = brokerDmControlsEnabled
    // SA-120 P2: the Judge Juice judgment tool, on its own per-agent switch.
    const brokerJudgeControlsEnabled =
      context.actor_type === 'primary' && resolveAgentJevJudgeToolEnabled(agentRecord)
    const brokerAllowedFamilies = resolveBatshitToolBrokerFamiliesForAutomation(nativeSettings, context, {
      memoryControlsEnabled: brokerMemoryControlsEnabled,
      dmControlsEnabled: brokerDmControlsEnabled,
      scheduleControlsEnabled: brokerScheduleControlsEnabled,
      judgeControlsEnabled: brokerJudgeControlsEnabled
    })
    // SA-096 P4: same source as mode 3 registration and the DCM capability index's Fabric
    // count. This lane keeps its own actor/mode conditions, expressed as the two flags.
    const brokerFabricAllowedControlIds = new Set<string>(
      resolveBrokerFabricAllowedControlIds({
        toggles: {
          fetchZipEnabled: nativeSettings.fetchZipEnabled,
          dynamicMcpEnabled: nativeSettings.dynamicMcpEnabled,
          cliToolsEnabled: nativeSettings.cliToolsEnabled,
          artifactRuntimeEnabled: nativeSettings.artifactRuntimeEnabled,
          batshitToolsEnabled: nativeSettings.batshitToolsEnabled,
          agentBrowserEnabled: nativeSettings.agentBrowserEnabled
        },
        allowFetchZip: context.actor_type === 'primary',
        allowFabricControlTools:
          context.actor_type === 'primary' &&
          (context.mode === 'mode3' || context.mode === 'mode4'),
        memoryControlsEnabled: brokerMemoryControlsEnabled,
        dmControlsEnabled: brokerDmControlsEnabled,
        scheduleControlsEnabled: brokerScheduleControlsEnabled,
        judgeControlsEnabled: brokerJudgeControlsEnabled
      })
    )
    const brokerSelectedGateways = brokerGatewayScope.resolvedGateways
    const brokerSelectedCliToolIds = brokerCliScope.toolIds
    const brokerDcmDisplaySettings =
      context.actor_type === 'subagent'
        ? ((subagentRecord?.dcmDisplaySettings ??
            (subagentRecord as Record<string, any> | null)?.dcm_display_settings ??
            null) as AgentDcmDisplaySettings | null)
        : null

    if (action === 'batshit_tool_search') {
      const result = await nativeBatshitToolSearch({
        actorType: input.actorType,
        delegatedRun: input.delegatedRun,
        ...withoutBrokerPlumbing(parsedInput.value as BatshitToolSearchInput),
        userId: input.userId,
        agentId: context.actor_type === 'subagent' ? context.agent_id : governingAgentId || null,
        agentMetadata: context.actor_type === 'subagent' ? subagentRecord ?? null : null,
        mcpGatewayScope: brokerSelectedGateways,
        selectedGateways: brokerSelectedGateways,
        selectedCliToolIds: brokerSelectedCliToolIds,
        dcmDisplaySettings: brokerDcmDisplaySettings,
        allowedFamilies: brokerAllowedFamilies,
        runtimeMode: context.mode,
        fabricAllowedControlIds: Array.from(brokerFabricAllowedControlIds),
        projectPath: resolvedProjectPath,
      })
      return buildNativeAutomationResult({
        success: true,
        action,
        backend,
        context,
        data: result
      })
    }

    try {
      const result = await nativeBatshitToolUse({
        ...withoutBrokerPlumbing(parsedInput.value as BatshitToolUseInput),
        userId: input.userId,
        actorType: input.actorType ?? 'unknown',
        delegatedRun: input.delegatedRun === true,
        processOwner,
        scopeAgentId: input.scopeAgentId ?? null,
        agentId: context.actor_type === 'subagent' ? context.agent_id : governingAgentId || null,
        agentMetadata: context.actor_type === 'subagent' ? subagentRecord ?? null : null,
        sessionId: context.session_id,
        mcpGatewayScope: brokerSelectedGateways,
        selectedGateways: brokerSelectedGateways,
        selectedCliToolIds: brokerSelectedCliToolIds,
        dcmDisplaySettings: brokerDcmDisplaySettings,
        projectPath: resolvedProjectPath,
        allowedFamilies: brokerAllowedFamilies,
        runtimeMode: context.mode,
        fabricAllowedControlIds: Array.from(brokerFabricAllowedControlIds),
        executionBackend: backend,
        abortSignal
      })
      // A stopped call, and a CLI timeout, are command data rather than backend failures.
      if (
        result.success === false &&
        (result as Record<string, any>).stopped !== true &&
        !(result.family === 'cli' && (result as Record<string, any>).timedOut === true)
      ) {
        return buildNativeAutomationResult({
          success: false,
          action,
          backend,
          context,
          error: {
            code: mapBrokerFailureToNativeAutomationErrorCode(result),
            message:
              typeof result.error === 'string'
                ? result.error
                : result.error?.message || 'Batshit tool use failed.',
            details: {
              ref: parsedInput.value.ref,
              family: result.family,
              target: result.target,
              code: result.code ?? result.error?.code
            }
          }
        })
      }
      return buildNativeAutomationResult({
        success: true,
        action,
        backend,
        context,
        data: result
      })
    } catch (error) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'INVALID_INPUT',
          message: error instanceof Error ? error.message : 'Invalid Batshit tool ref.'
        }
      })
    }
  }

  if (action === 'bash_execute') {
    const mergedCommandAllowList = mergeCommandPatternLists(
      nativeSettings.bashCommandAllowList,
      nativeSettings.automationBashAllowList
    ) ?? []

    const policyResult = evaluateNonInteractiveAutomationBashPolicy({
      command: parsedInput.value.command,
      accessMode: nativeSettings.bashAccessMode,
      commandAllowList: mergedCommandAllowList,
      denyList: nativeSettings.automationBashDenyList
    })
    if (!policyResult.allowed) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: policyResult.code,
          message: policyResult.message
        }
      })
    }

    const managedApplyPatchCommand = isManagedApplyPatchCommand(parsedInput.value.command)
    if (backend === 'docker_sandbox' && !managedApplyPatchCommand) {
      const sandboxStatus = await getSandboxBackendStatus()
      if (!sandboxStatus.available) {
        return buildNativeAutomationResult({
          success: false,
          action,
          backend,
          context,
          error: {
            code: 'SANDBOX_UNAVAILABLE',
            message:
              sandboxStatus.reason ||
              'Docker Sandbox is unavailable. Start Docker Desktop and verify sandbox support.'
          }
        })
      }
    }

    const result = await nativeBashExecute({
      userId: input.userId,
      processOwner,
      sessionId: context.session_id,
      projectPath: resolvedProjectPath,
      command: parsedInput.value.command,
      cwd: parsedInput.value.cwd,
      timeoutMs: parsedInput.value.timeoutMs,
      maxOutputChars: parsedInput.value.maxOutputChars,
      defaultTimeoutMs: nativeSettings.bashTimeoutMs,
      accessMode: nativeSettings.bashAccessMode,
      commandAllowList: mergedCommandAllowList,
      neverAllowList: nativeSettings.bashNeverAllowList,
      requireApproval: false,
      approved: true,
      backend,
      abortSignal
    })

    const policyProfile = {
      type: 'non_interactive',
      accessMode: nativeSettings.bashAccessMode,
      allowListCount: (policyResult as any).allowListCount ?? mergedCommandAllowList.length,
      denyListCount: (policyResult as any).denyListCount ?? 0,
      hardDenyRules: 'enforced'
    }

    if (result.success !== true) {
      if (isNativeBashCommandRunFailure(result)) {
        return buildNativeAutomationResult({
          success: true,
          action,
          backend,
          context,
          data: propagateCommandModelCapture(result, {
            ...result,
            failureMessage: summarizeNativeBashExecutionFailure(result),
            policyProfile
          })
        })
      }

      const propagatedErrorCode =
        typeof result.errorCode === 'string' &&
        NATIVE_AUTOMATION_ERROR_CODES.includes(result.errorCode as NativeAutomationErrorCode)
          ? (result.errorCode as NativeAutomationErrorCode)
          : null
      const errorCode: NativeAutomationErrorCode =
        propagatedErrorCode ?? (result.blocked ? 'POLICY_BLOCKED' : 'BACKEND_UNAVAILABLE')
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: errorCode,
          message:
            result.reason ||
            result.error ||
            summarizeNativeBashExecutionFailure(result) ||
            'Bash execution failed.',
          details: {
            command: parsedInput.value.command,
            ...(typeof result.stderr === 'string' && result.stderr.trim()
              ? { stderr: result.stderr.trim().slice(0, 2_000) }
              : {}),
            ...(typeof result.stdout === 'string' && result.stdout.trim()
              ? { stdout: result.stdout.trim().slice(0, 2_000) }
              : {}),
            ...(typeof result.exitCode === 'number' ? { exitCode: result.exitCode } : {}),
            ...(result.timedOut === true ? { timedOut: true } : {}),
            ...(typeof result.sandboxName === 'string' ? { sandboxName: result.sandboxName } : {}),
            // BL-1916: a patch Batshit could not fully put back names what it left changed.
            ...(result.managedApplyPatch?.partial === true ? { managedApplyPatch: result.managedApplyPatch } : {})
          }
        }
      })
    }

    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: propagateCommandModelCapture(result, {
        ...result,
        policyProfile
      })
    })
  }

  if (action === 'cli_tool_find') {
    const cliScope = await resolveDispatchCliToolScope(input, context, {
      governingAgentId,
      subagentRecord,
      selectedToolIds: parsedInput.value.selectedToolIds
    })
    const result = await nativeCliToolFind({
      userId: input.userId,
      agentId: context.actor_type === 'subagent' ? null : governingAgentId || null,
      query: parsedInput.value.query,
      limit: parsedInput.value.limit,
      includeSchema: parsedInput.value.includeSchema,
      selectedCliToolIds: cliScope.toolIds
    })
    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: result
    })
  }

  if (action === 'cli_tool_use') {
    const cliScope = await resolveDispatchCliToolScope(input, context, {
      governingAgentId,
      subagentRecord,
      selectedToolIds: parsedInput.value.selectedToolIds
    })
    const result = await nativeCliToolUse({
      userId: input.userId,
      processOwner,
      actorType: input.actorType ?? 'unknown',
      agentId: context.actor_type === 'subagent' ? context.agent_id : governingAgentId || null,
      sessionId: context.session_id,
      toolId: parsedInput.value.toolId,
      cliInput: parsedInput.value.input,
      allowRisky: parsedInput.value.allowRisky,
      abortSignal,
      projectPath: resolvedProjectPath,
      selectedCliToolIds: cliScope.toolIds
    })
    // Stop and timeout are command outcomes, as they are for native Bash, not backend failures.
    if (result.success === false && result.stopped !== true && result.timedOut !== true) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: mapBrokerFailureToNativeAutomationErrorCode(result),
          message: result.error,
          details: {
            toolId: parsedInput.value.toolId,
            cliCode: result.code,
            requiresApproval: result.requiresApproval === true
          }
        }
      })
    }
    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: result
    })
  }

  if (action === 'agent_browser_find') {
    const result = await nativeAgentBrowserFind({
      userId: input.userId,
      query: parsedInput.value.query,
      limit: parsedInput.value.limit,
    })

    if (result.dockerUnsupported === true) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'BACKEND_UNAVAILABLE',
          message: result.reason || result.installHelp || DOCKER_AGENT_BROWSER_UNSUPPORTED_REASON,
          details: {
            dockerUnsupported: true,
            supportLevel: result.supportLevel
          }
        }
      })
    }

    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: result
    })
  }

  if (action === 'agent_browser_use') {
    const result = await nativeAgentBrowserUse({
      userId: input.userId,
      sessionId: context.session_id,
      toolName: parsedInput.value.toolName,
      params: parsedInput.value.params,
      abortSignal
    })

    // A call a Stop ended ran: it is data, as a failed bash command is, never a backend failure.
    if (result.success === false && result.stopped !== true) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'BACKEND_UNAVAILABLE',
          message: result.error || 'Agent Browser request failed.'
        }
      })
    }

    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: result
    })
  }

  const controlAgentId =
    context.actor_type === 'subagent' ? context.agent_id : governingAgentId || null

  if (action === 'artifact_find') {
    const result = await findControls({
      userId: input.userId,
      agentId: controlAgentId ?? undefined,
      query: parsedInput.value.query,
      tags: parsedInput.value.tags,
      sourceType: parsedInput.value.sourceType,
      riskLevel: parsedInput.value.riskLevel,
      runtimeMode: context.mode,
      includeSchema: parsedInput.value.includeSchema,
      includeDraft: parsedInput.value.includeDraft,
      limit: parsedInput.value.limit,
      allowedControlIds: Array.from(ARTIFACT_RUNTIME_ALLOWED_CONTROL_IDS)
    })

    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: result
    })
  }

  if (action === 'artifact_use') {
    const result = await useControl({
      userId: input.userId,
      controlId: parsedInput.value.controlId,
      agentId: controlAgentId ?? undefined,
      sessionId: context.session_id,
      input: normalizeNativeControlUseInput(parsedInput.value as Record<string, any>),
      dryRun: parsedInput.value.dryRun,
      allowRisky: parsedInput.value.allowRisky,
      runtimeMode: context.mode,
      actorType: input.actorType ?? 'unknown',
      delegatedRun: input.delegatedRun === true,
      scopeAgentId: input.scopeAgentId ?? null,
      allowedControlIds: Array.from(ARTIFACT_RUNTIME_ALLOWED_CONTROL_IDS)
    })

    if (result.success === false) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: mapControlUseErrorToNativeAutomationErrorCode(result.error?.code),
          message: result.error?.message || 'Artifact runtime execution failed.',
          details: result.error?.details
        }
      })
    }

    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: result
    })
  }

  if (action === 'runtime_addon_list') {
    const addons = await listRuntimeAddons({
      includeStatus: parsedInput.value.includeStatus === true
    })
    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: {
        addons
      }
    })
  }

  if (action === 'runtime_addon_status') {
    const addon = await getRuntimeAddonStatus(parsedInput.value.addonId)
    if (!addon) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'INVALID_INPUT',
          message: `Unknown runtime add-on "${parsedInput.value.addonId}".`
        }
      })
    }
    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: {
        addon
      }
    })
  }

  if (action === 'runtime_addon_prepare') {
    const addon = await prepareRuntimeAddon(parsedInput.value.addonId)
    if (!addon) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'INVALID_INPUT',
          message: `Unknown runtime add-on "${parsedInput.value.addonId}".`
        }
      })
    }
    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: {
        addon
      }
    })
  }

  if (action === 'runtime_addon_start' || action === 'runtime_addon_stop') {
    const operation = action === 'runtime_addon_start' ? 'start' : 'stop'
    const addon = await controlRuntimeAddon(parsedInput.value.addonId, operation)
    if (!addon) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'INVALID_INPUT',
          message: `Unknown runtime add-on "${parsedInput.value.addonId}".`
        }
      })
    }
    if (!addon.success) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'BACKEND_UNAVAILABLE',
          message: addon.error || `Runtime add-on ${operation} failed.`,
          details: {
            addonId: addon.addonId,
            operator: addon.operator
          }
        }
      })
    }
    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: {
        addon
      }
    })
  }

  if (action === 'native_skill') {
    const skillActor = resolveDispatchSkillActor({
      lane: input.actorType ?? 'unknown',
      contextActorType: context.actor_type,
      contextAgentId: context.agent_id,
      governingAgentId,
      subagentOwnedByUser: Boolean(subagentRecord && subagentRecord.user_id === input.userId)
    })
    if (!skillActor.ok) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'INVALID_CONTEXT',
          message: skillActor.message
        }
      })
    }
    const result = await executeNativeSkillToolAction({
      userId: input.userId,
      processOwner,
      actor: skillActor.actor,
      settings: nativeSettings,
      sessionId: context.session_id,
      projectPath: resolvedProjectPath,
      bashApprovalRequestsEnabled: false,
      skillId: parsedInput.value.skillId,
      action: parsedInput.value.action ?? 'invoke',
      path: parsedInput.value.path,
      args: parsedInput.value.args,
      maxChars: parsedInput.value.maxChars,
      offset: parsedInput.value.offset,
      cwd: parsedInput.value.cwd,
      timeoutMs: parsedInput.value.timeoutMs,
      maxOutputChars: parsedInput.value.maxOutputChars,
      abortSignal
    })

    if (result.success === false) {
      const propagatedErrorCode =
        typeof result.errorCode === 'string' &&
        NATIVE_AUTOMATION_ERROR_CODES.includes(result.errorCode as NativeAutomationErrorCode)
          ? (result.errorCode as NativeAutomationErrorCode)
          : null
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: propagatedErrorCode ?? (result.blocked ? 'POLICY_BLOCKED' : 'BACKEND_UNAVAILABLE'),
          message: result.error || 'Skill runtime request failed.',
          // BL-75: keep the access gate's own code (SKILL_NOT_ENABLED, …) for a workflow to read.
          ...(result.blocked && typeof result.errorCode === 'string'
            ? { details: { skillErrorCode: result.errorCode } }
            : {})
        }
      })
    }

    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: result
    })
  }

  if (action === 'web_search') {
    const result = await nativeWebSearch({
      userId: input.userId,
      query: parsedInput.value.query,
      provider: parsedInput.value.provider,
      exaSearchType: parsedInput.value.exaSearchType,
      perplexityMaxTokensPerPage: parsedInput.value.perplexityMaxTokensPerPage,
      maxResults: parsedInput.value.maxResults,
      region: parsedInput.value.region,
      safeSearch: parsedInput.value.safeSearch,
      timeoutMs: parsedInput.value.timeoutMs,
      abortSignal
    })
    if (result.success === false) {
      return buildNativeAutomationResult({
        success: false,
        action,
        backend,
        context,
        error: {
          code: 'BACKEND_UNAVAILABLE',
          message: result.error || 'Web search failed.'
        }
      })
    }
    return buildNativeAutomationResult({
      success: true,
      action,
      backend,
      context,
      data: result
    })
  }

  return buildNativeAutomationResult({
    success: false,
    action,
    backend,
    context,
    error: {
      code: 'INVALID_ACTION',
      message: `Unsupported native automation action "${action}".`
    }
  })
}

export const NATIVE_FABRIC_USE_TOP_LEVEL_INPUT_KEYS = [
  'zone',
  'target_zone',
  'targetZone',
  'zone_name',
  'zoneName',
  'placement',
  'location'
] as const

/**
 * BL-75 — whose skill access governs a `native_skill` call that arrived through
 * `/api/native-tools/dispatch`, by the lane it authenticated on (see `actingAgentIdentity.ts`).
 *
 * - `session`, `in-process`: the context, as those lanes are trusted for it. A subagent-shaped
 *   context names the subagent, whose own list governs, and only when that subagent is this
 *   user's.
 * - `service`, `portable-skill`, `unknown`: no agent identity, so no skill loads.
 */
function resolveDispatchSkillActor(args: {
  lane: ControlActorType
  contextActorType: 'primary' | 'subagent'
  contextAgentId: string
  governingAgentId: string
  subagentOwnedByUser: boolean
}): { ok: true; actor: SkillRuntimeActor } | { ok: false; message: string } {
  if (args.lane === 'session' || args.lane === 'in-process') {
    if (args.contextActorType === 'subagent') {
      if (!args.subagentOwnedByUser) {
        return {
          ok: false,
          message: `Unable to resolve subagent "${args.contextAgentId}" for this skill request.`
        }
      }
      return { ok: true, actor: { kind: 'agent', agentId: args.contextAgentId, delegated: true } }
    }
    return { ok: true, actor: { kind: 'agent', agentId: args.governingAgentId } }
  }
  return { ok: true, actor: { kind: 'none', lane: args.lane } }
}

/** BL-75 — the in-process tool's actor: the run's scope, else the turn's own agent. */
function resolveInProcessSkillActor(context: NativeToolContext): SkillRuntimeActor {
  const scoped = typeof context.scopeAgentId === 'string' ? context.scopeAgentId.trim() : ''
  if (scoped) return { kind: 'agent', agentId: scoped, delegated: true }
  const agentId = typeof context.agentId === 'string' ? context.agentId.trim() : ''
  if (agentId) return { kind: 'agent', agentId }
  return { kind: 'none', lane: 'in-process' }
}

async function executeNativeSkillToolAction(input: {
  userId: string
  processOwner?: HostCommandOwner
  settings: ResolvedNativeToolSettings
  sessionId?: string
  projectPath?: string | null
  bashApprovalRequestsEnabled: boolean
  /** BL-410: a group member run, where a script that is not allow-listed gets the group reason. */
  groupMemberRun?: boolean
  /** BL-2182: the Agent-mode refusal for this run (a delegated run's names what works for it). */
  agentModePolicyRefusal?: string
  skillId: string
  /**
   * BL-75: whose skill access decides this load. Required, so every caller names one; see
   * `resolveSkillAccessForActor`. Every action below, scripts included, goes through it.
   */
  actor: SkillRuntimeActor
  action?: unknown
  path?: string
  args?: unknown
  maxChars?: number
  /** `read` and `script_read`: where the window starts, in characters (find 1). */
  offset?: number
  cwd?: string
  timeoutMs?: number
  maxOutputChars?: number
  /** The model run's abort signal: a Stop ends a running script. */
  abortSignal?: AbortSignal
}): Promise<Record<string, any>> {
  const action = normalizeNativeSkillToolAction(input.action)

  if (action === 'invoke' || action === 'list' || action === 'read') {
    const result = await executeSkillRuntimeAction({
      userId: input.userId,
      skillId: input.skillId,
      actor: input.actor,
      action,
      path: input.path,
      maxChars: input.maxChars,
      ...(input.offset !== undefined ? { offset: input.offset } : {})
    })
    if (result.success === true && (action === 'invoke' || action === 'read')) {
      return {
        ...result,
        operationKind: 'skill_read',
        rendererFamily: 'skill_read'
      }
    }
    return result
  }

  const runtimeResult = await resolveSkillRuntimeForTool(input.userId, input.skillId, input.actor)
  if (!runtimeResult.runtime) {
    if (runtimeResult.blocked) {
      return {
        success: false,
        action,
        error: runtimeResult.error,
        errorCode: runtimeResult.errorCode,
        blocked: true,
        skillId: runtimeResult.skillId
      }
    }
    return {
      success: false,
      action,
      error: runtimeResult.error
    }
  }

  const { skill, cacheDir, bundleFiles } = runtimeResult.runtime
  const scripts = bundleFiles.filter((file) => file.kind === 'script')
  const scriptPaths = scripts.map((file) => file.path)

  if (action === 'script_list') {
    return {
      success: true,
      action,
      skillId: skill.id,
      skillName: skill.displayName || skill.name,
      totalScripts: scriptPaths.length,
      scripts: scriptPaths
    }
  }

  const targetPath = normalizeOptionalString(input.path)
  if (!targetPath) {
    return {
      success: false,
      action,
      error: 'path is required for script_read and script_run actions.',
      availableScripts: scriptPaths
    }
  }

  const file = findBundleFileByPath(scripts, targetPath)
  if (!file) {
    return {
      success: false,
      action,
      error: `Script "${targetPath}" was not found in the skill bundle.`,
      availableScripts: scriptPaths
    }
  }

  if (action === 'script_read') {
    const maxChars = clamp(
      parseInteger(input.maxChars) ?? DEFAULT_SKILL_SCRIPT_CHARS,
      64,
      MAX_SKILL_SCRIPT_CHARS
    )
    const offset = normalizeSkillReadOffset(input.offset)
    if (!offset.ok) {
      return { success: false, action, error: offset.error, availableScripts: scriptPaths }
    }
    const decoded = readSkillBundleFileText(file, maxChars, offset.offset)
    const pastEnd = skillReadOffsetPastEndError(offset.offset, decoded.originalChars, file.path)
    if (pastEnd) {
      return { success: false, action, error: pastEnd, availableScripts: scriptPaths }
    }
    return {
      success: true,
      action,
      skillId: skill.id,
      skillName: skill.displayName || skill.name,
      path: file.path,
      content: decoded.content,
      contentTruncated: decoded.truncated,
      originalChars: decoded.originalChars,
      returnedChars: decoded.content.length,
      sourceSha256: decoded.sourceSha256,
      operationKind: 'skill_read',
      rendererFamily: 'skill_read',
      ...partialSkillReadFields({
        skillId: skill.id,
        action: 'script_read',
        path: file.path,
        offset: decoded.offset,
        returnedChars: decoded.content.length,
        originalChars: decoded.originalChars
      })
    }
  }

  if (!input.settings.bashEnabled) {
    return {
      success: false,
      action,
      blocked: true,
      errorCode: 'ACTION_DISABLED',
      error: 'native_bash_execute is disabled in Agent Settings, so skill script execution is unavailable.'
    }
  }

  const absolutePath = resolveBundleFileAbsolutePath(cacheDir, file)
  if (!absolutePath) {
    return {
      success: false,
      action,
      blocked: true,
      errorCode: 'POLICY_BLOCKED',
      error: `Script "${file.path}" resolves outside the allowed skill cache directory.`
    }
  }

  const command = buildSkillScriptCommand(absolutePath, normalizeSkillScriptArgs(input.args))
  const agentModePolicyOnly =
    input.settings.bashAccessMode === 'agent' && !input.bashApprovalRequestsEnabled
  if (
    agentModePolicyOnly &&
    !isAgentModeAutoAllowedCommand(command, input.settings.bashCommandAllowList)
  ) {
    return {
      success: false,
      action,
      blocked: true,
      errorCode: 'POLICY_BLOCKED',
      error: input.groupMemberRun
        ? GROUP_APPROVAL_UNAVAILABLE_REASON
        : input.agentModePolicyRefusal ?? AGENT_MODE_POLICY_REFUSAL,
      command,
      policyMode: input.settings.bashPolicyMode,
      accessMode: input.settings.bashAccessMode
    }
  }

  const execution = await nativeBashExecute({
    userId: input.userId,
    processOwner: input.processOwner,
    sessionId: input.sessionId,
    projectPath: input.projectPath ?? null,
    command,
    cwd: input.cwd,
    timeoutMs: input.timeoutMs,
    defaultTimeoutMs: input.settings.bashTimeoutMs,
    backend: input.settings.executionBackend,
    accessMode: input.settings.bashAccessMode,
    commandAllowList: input.settings.bashCommandAllowList,
    neverAllowList: input.settings.bashNeverAllowList,
    maxOutputChars: input.maxOutputChars,
    agentBrowserSettings: { enabled: input.settings.agentBrowserEnabled },
    abortSignal: input.abortSignal
  })

  return {
    success: true,
    action,
    skillId: skill.id,
    skillName: skill.displayName || skill.name,
    path: file.path,
    command,
    runSucceeded: execution.success === true,
    execution,
    operationKind: 'bash',
    rendererFamily: 'bash'
  }
}

type NativeFabricUseTopLevelInputKey = (typeof NATIVE_FABRIC_USE_TOP_LEVEL_INPUT_KEYS)[number]

const NATIVE_FABRIC_USE_PASSTHROUGH_BLOCKLIST = new Set<string>([
  'p5ApiRun',
  'controlId',
  'control_id',
  'input',
  'dryRun',
  'dry_run',
  'allowRisky',
  'allow_risky',
  'selectedGateways',
  'mcpGatewayScope',
  'mcp_gateway_scope',
  'selected_gateways',
  'gatewayToolsCache'
])

export function normalizeNativeControlUseInput(
  input: { input?: Record<string, any> } & Record<string, any>
): Record<string, any> | undefined {
  const mergedInput =
    input.input && typeof input.input === 'object' && !Array.isArray(input.input)
      ? { ...input.input }
      : {}

  for (const key of NATIVE_FABRIC_USE_TOP_LEVEL_INPUT_KEYS) {
    const aliasValue = input[key as NativeFabricUseTopLevelInputKey]
    if (aliasValue === undefined || aliasValue === null) continue
    if (Object.prototype.hasOwnProperty.call(mergedInput, key)) continue
    mergedInput[key] = aliasValue
  }

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined || value === null) continue
    if (NATIVE_FABRIC_USE_PASSTHROUGH_BLOCKLIST.has(key)) continue
    if (Object.prototype.hasOwnProperty.call(mergedInput, key)) continue
    mergedInput[key] = value
  }

  return Object.keys(mergedInput).length > 0 ? mergedInput : undefined
}

/* ------------------------------------------------------------------ *
 * SA-116 P2 (DL-116-05, DL-116-14, AMD-116-01/02, F-P1-2) — the broker risk resolver
 * ------------------------------------------------------------------ */

/**
 * What a risky broker call would pause on, resolved from the model's raw tool input.
 *
 * ONE resolver serves both halves of the API lane, and it has to, because they must agree
 * byte for byte:
 *
 *  - `needsBrokerRiskApproval` — the AI SDK `toolApproval` policy, which answers before
 *    `execute` runs and therefore before anything is written.
 *  - send-routed's finish path — which creates the ONE pending record per approval id where
 *    the card entry is persisted (AMD-116-01: the SDK re-asks the policy on the approval
 *    resume, so a policy that wrote would write twice for one call).
 *
 * `input` is the object the gate will hash. It is built with the SAME normalizers the
 * execute path uses, because `consumeApproval` matches on that hash: a record created from
 * a differently-shaped payload would never match the call it was raised for, and every
 * Approve click would silently earn a second card.
 */
export interface BrokerRiskApprovalTarget {
  p5ApiHeldRecipe?: import('./appActions/mcp/originalTask').P5HeldMcpRecipe
  settingsPreview?: AppActionsApprovalPreview
  ref: string
  family: BatshitToolFamily
  controlId: string
  controlTitle: string
  riskLevel: Exclude<ControlApprovalRiskLevel, 'safe'>
  scopeKey: string | null
  input: Record<string, any>
  lane: 'api'
}

function readBrokerRefInput(raw: unknown): {
  ref: string
  dryRun: boolean
  payload: Record<string, any>
} | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, any>
  const ref = typeof record.ref === 'string' ? record.ref.trim() : ''
  if (!ref) return null
  return {
    ref,
    dryRun: record.dryRun === true || record.dry_run === true,
    payload: normalizeBatshitToolUsePayload(record as BatshitToolUseInput)
  }
}

export async function resolveBrokerRiskApprovalTarget(options: {
  apiUtilityScope?: ApiUtilityScope
  p5ApiRun?: import('./appActions/mcp/originalTask').P5ApiOriginalRun
  abortSignal?: AbortSignal
  messageId?: string | null
  sessionId?: string | null
  userId: string
  agentId?: string | null
  /**
   * BL-186 review — a delegated run's own id. The risk profile judges the artifact allowlist
   * (visibility and the `use.artifact.*` alias) by it, as `useControl` does; absent, `agentId`.
   */
  controlScopeAgentId?: string | null
  /** The model's raw `native_batshit_tool_use` input: `{ ref, input, dryRun, … }`. */
  input: unknown
  /** Absent means "do not narrow" — the persist path trusts the pause the policy already made. */
  allowedFamilies?: BatshitToolFamily[] | null
  fabricAllowedControlIds?: string[] | null
  selectedCliToolIds?: string[] | null
}): Promise<BrokerRiskApprovalTarget | null> {
  const parsedInput = readBrokerRefInput(options.input)
  if (!parsedInput) return null

  // F-P1-2: a dry run validates and runs nothing, so it never pauses. Without this the
  // model's own preflight ("dry-run, then ask") costs the user two clicks for one action.
  if (parsedInput.dryRun) return null

  let parsed: { family: BatshitToolFamily; target: string }
  try {
    parsed = parseBatshitToolRef(parsedInput.ref)
  } catch {
    return null
  }

  // AMD-116-02: scope first. A family the actor cannot use never reaches a control, so
  // pausing it would spend a click and a turn on a call that answers OUT_OF_SCOPE anyway.
  if (Array.isArray(options.allowedFamilies) && !options.allowedFamilies.includes(parsed.family)) {
    return null
  }

  if (parsed.family === 'cli') {
    const toolId = parsed.target.trim()
    if (!toolId) return null
    if (
      Array.isArray(options.selectedCliToolIds) &&
      !options.selectedCliToolIds.includes(toolId)
    ) {
      return null
    }
    let record: Awaited<ReturnType<typeof getCliTool>> = null
    try {
      record = await getCliTool(options.userId, toolId)
    } catch (error) {
      console.warn('[NativeTools] Could not read a CLI tool for the risk policy:', error)
      return null
    }
    if (!record || record.status !== 'active' || record.riskLevel === 'safe') return null
    return {
      ref: parsedInput.ref,
      family: 'cli',
      // DL-116-14: the same namespaced id `executeCliTool` gates on, so a user-named tool
      // cannot spend a click meant for the Fabric control of that name.
      controlId: `cli_tool:${record.toolId}`,
      controlTitle: record.title,
      riskLevel: record.riskLevel,
      scopeKey: null,
      input: parsedInput.payload,
      lane: 'api'
    }
  }

  if (parsed.family !== 'fabric' && parsed.family !== 'batshit' && parsed.family !== 'artifact') return null

  const allowedControlIds =
    parsed.family === 'artifact'
      ? Array.from(ARTIFACT_RUNTIME_ALLOWED_CONTROL_IDS)
      : Array.isArray(options.fabricAllowedControlIds)
        ? options.fabricAllowedControlIds
        : null
  if (
    (parsed.family === 'fabric' || parsed.family === 'batshit') &&
    Array.isArray(allowedControlIds) &&
    !isControlIdAllowedByList(parsed.target, allowedControlIds)
  ) {
    return null
  }

  const controlInput: ControlUseInput = {
    controlId: parsed.target,
    input: parsedInput.payload,
    dryRun: false,
    allowRisky: false
  }
  const normalized = normalizeNativeControlUseInput(controlInput as Record<string, any>) ?? {}

  const profile = await resolveControlRiskProfile({
    apiUtilityScope: options.apiUtilityScope,
    userId: options.userId,
    agentId: isApiUtilityControlId(parsed.target) && options.apiUtilityScope
      ? options.agentId ?? null : options.controlScopeAgentId ?? options.agentId ?? null,
    runtimeMode: 'mode3',
    controlId: parsed.target,
    input: normalized,
    allowedControlIds: allowedControlIds ?? undefined
  })
  if (!profile) return null

  const settingsPreview = profile.controlId === SETTINGS_MANAGEMENT_CONTROL_IDS.nativeChange
    ? settingsNativeApprovalPreview(options.userId, options.agentId ?? '', options.sessionId ?? '', normalized) : undefined

  return {
    ref: parsedInput.ref,
    ...(settingsPreview ? { settingsPreview } : {}),
    ...(settingsPreview && options.p5ApiRun ? { p5ApiHeldRecipe: await settingsOperationRegistry.bindP5ApiMcpOperation({
      userId: options.userId, agentId: options.agentId, sessionId: options.sessionId, messageId: options.messageId,
      actorType: 'in-process', abortSignal: options.abortSignal, p5ApiRun: options.p5ApiRun
    }, normalized) } : {}),
    family: parsed.family,
    controlId: profile.controlId,
    controlTitle: profile.controlTitle,
    riskLevel: profile.riskLevel,
    scopeKey: profile.scopeKey,
    input: normalized,
    lane: 'api'
  }
}

/**
 * The AI SDK `toolApproval` answer for the broker tool: pause, or let `execute` run.
 *
 * Deliberately NOT gated on `bashApprovalRequestsEnabled` or `toolApprovalMode` — a risk
 * approval is not a Bash setting, and P0 measured the policy firing correctly on an agent
 * whose Bash approval mode was `off`.
 *
 * It never writes. The pending record is created once, where the card entry is persisted
 * (AMD-116-01), because the SDK asks this question again on the approval resume.
 */
export async function needsBrokerRiskApproval(options: {
  apiUtilityScope?: ApiUtilityScope
  p5ApiRun?: import('./appActions/mcp/originalTask').P5ApiOriginalRun
  messageId?: string | null
  userId: string
  agentId?: string | null
  /** BL-186 review — a delegated run's own id, for the risk profile only (see the target). */
  controlScopeAgentId?: string | null
  sessionId?: string | null
  input: unknown
  allowedFamilies?: BatshitToolFamily[] | null
  fabricAllowedControlIds?: string[] | null
  selectedCliToolIds?: string[] | null
  /** API approval callbacks omit SDK abortSignal; use this exact server-owned run. */
  abortSignal?: AbortSignal
}): Promise<boolean> {
  const settingsRefused = () => {
    const input = readBrokerRefInput(options.input)
    if (!input) return false
    let ref: ReturnType<typeof parseBatshitToolRef>
    try { ref = parseBatshitToolRef(input.ref) } catch { return false }
    if (ref.family !== 'fabric') return false
    return Boolean(settingsControlAdmission({ controlId: ref.target, input: input.payload,
      dryRun: input.dryRun, abortSignal: options.abortSignal }))
  }
  // A refused Settings call reaches execute for its typed refusal, never a
  // consent card. This does not treat it as an approved/safe mutation.
  if (settingsRefused()) return false
  const settingsInput = readBrokerRefInput(options.input)
  if (settingsInput && !settingsInput.dryRun) {
    try {
      const ref = parseBatshitToolRef(settingsInput.ref)
      if (ref.family === 'fabric') {
        if (options.allowedFamilies && !options.allowedFamilies.includes('fabric') ||
          options.fabricAllowedControlIds && !isControlIdAllowedByList(ref.target, options.fabricAllowedControlIds)) return false
        const prepared = await prepareSettingsControl({ userId: options.userId, agentId: options.agentId, sessionId: options.sessionId,
          actorType: 'in-process', delegatedRun: Boolean(options.controlScopeAgentId), abortSignal: options.abortSignal, p5ApiRun: options.p5ApiRun, messageId: options.messageId }, ref.target, settingsInput.payload)
        if (prepared?.noEffect) return false
        if (prepared?.standingConsent) {
          const woken = await resolveWokenTurnState(options.sessionId ?? null, { userId: options.userId, agentId: options.agentId ?? null })
          return woken.woken
        }
      }
    } catch { return false } // Execution returns the typed refusal; never issue an unbound Settings approval.
  }
  let target: BrokerRiskApprovalTarget | null = null
  try {
    target = await resolveBrokerRiskApprovalTarget(options)
  } catch (error) {
    if (settingsInput) {
      try { if (parseBatshitToolRef(settingsInput.ref).target === SETTINGS_MANAGEMENT_CONTROL_IDS.nativeChange) return false }
      catch { return false }
    }
    // Fail closed: an unresolvable risk question pauses. `execute` then answers whatever it
    // was going to answer anyway, and the worst case is a card for a call that fails.
    console.warn('[NativeTools] Risk-approval policy could not resolve the ref:', error)
    if (settingsRefused()) return false
    return true
  }
  // Profile/window reads await: Stop can retire the exact run during them.
  if (settingsRefused()) return false
  if (!target) return false
  if (!target.scopeKey) return true

  // The one window DL-116-04 keeps, and the one place it is read on this lane. A woken turn
  // never rides it — `decideRiskGate` enforces that too, and answering "pause" here keeps
  // the SDK from executing a call the gate would then pause anyway (which on the API lane
  // has no card path of its own until P3).
  const woken = await resolveWokenTurnState(options.sessionId ?? null, {
    userId: options.userId,
    agentId: options.agentId ?? null
  })
  if (settingsRefused()) return false
  if (woken.woken) return true

  const covered = await hasScopedRiskWindow({
    userId: options.userId,
    controlId: target.controlId,
    agentId: options.agentId ?? null,
    scopeKey: target.scopeKey
  })
  return settingsRefused() ? false : !covered
}

/**
 * BL-410 — the one wording for a Bash command or skill script that would need an approval card
 * in a group chat. A group member run raises no card (the group runner never resumes one, and a
 * click would start a new round), so the command is refused and the agent is told what the user
 * can do instead, like a risky control's group refusal (DL-116-10).
 */
export const GROUP_APPROVAL_UNAVAILABLE_REASON =
  'Not run: this command needs the user\'s approval, and approval cards are not available in group chats. ' +
  'Tell the user they can run it in a one-agent chat with this agent, or add the command to the allow list in Agent Settings.'

/**
 * A Primary Agent's Agent-mode refusal of a command that is not on its allow list, where no
 * approval card can be raised (Approval Policy Never). BL-2374: it names the Approval Policy's
 * label (On Failure since Josh's rename, 2026-10-27), and the file routes Agent mode runs without a card (a managed `apply_patch`
 * sent alone, and the typed file tools where the agent has them), so a model refused on a shell
 * write such as `printf > file` learns which route works. Batshit Agent Docs: Josh owns the words
 * (2026-10-27: "Batshit Crazy mode", the Work Mode's label, and "default Agent mode").
 */
export const AGENT_MODE_POLICY_REFUSAL =
  'Blocked by Agent mode policy. Add this command to the allow list, switch Approval Policy to On Failure, or switch to Batshit Crazy mode. ' +
  'To create or edit a file, send an apply_patch by itself, or use write_file or edit_file if you have them: default Agent mode runs these without an approval card.'

/**
 * BL-2182: an API Subagent or Worker runs with `toolApprovalMode: 'off'` (`subagentRunner.ts`), so
 * it can never raise an approval card, and switching the Approval Policy cannot help it. Its
 * refusal names only what works: the allow list or Dangerous mode of the record whose Work Mode
 * the run uses (its own for a Subagent, the Primary's for a built-in Worker, the copied Subagent's
 * for a `base` clone, whose `scopeAgentId` is that Subagent's id; a built-in Worker's is
 * `worker_…`).
 */
export function delegatedAgentModePolicyRefusal(run: { scopeAgentId: string; processOwnerKind?: HostCommandOwner['kind'] }): string {
  if (run.scopeAgentId.startsWith('worker_')) {
    return 'Blocked by Agent mode policy. A Worker run cannot ask the user for approval. A built-in Worker uses the Primary Agent\'s Work Mode, so to allow this command, add it to the Primary Agent\'s allow list, or switch the Primary Agent to Dangerous mode.'
  }
  if (run.processOwnerKind === 'agent') {
    return 'Blocked by Agent mode policy. A Worker run cannot ask the user for approval. To allow this command, add it to the allow list of the Subagent this Worker copies, or switch that Subagent to Dangerous mode.'
  }
  return 'Blocked by Agent mode policy. A Subagent run cannot ask the user for approval. To allow this command, add it to this Subagent\'s allow list, or switch this Subagent to Dangerous mode.'
}

export type NativeToolApprovalPolicy = (
  input: unknown
) => Promise<'user-approval' | undefined>

export interface Mode3NativeToolSet {
  /** Bound once from final eligible registrations after Plan/provider decoration. */
  bindApiUtilityScope?: (scope?: ApiUtilityScope) => void
  utilityBrokerOnly?: boolean
  tools: Record<string, any>
  /** The final server-resolved broker scope for this turn, before any model output is cut. */
  fetchZipAvailable: boolean
  /**
   * AI SDK 7 call-level tool approval policies keyed by registered tool name.
   * Passed to streamText/generateText as `toolApproval` (the v6 tool-level
   * `needsApproval` option is deprecated in v7).
   */
  toolApprovals: Record<string, NativeToolApprovalPolicy>
}

export async function buildMode3NativeTools(context: NativeToolContext): Promise<Mode3NativeToolSet> {
  const settings = resolveNativeToolSettings(context.providerSettings)
  const delegatedRun = Boolean(context.processOwner || normalizeOptionalString(context.scopeAgentId))
  let delegatedParentRecord: Record<string, any> | null = null
  if (delegatedRun) {
    // API Subagents and Workers keep the parent as their audit identity. Their own
    // saved Bash grant and the parent's restriction must both allow commands; a
    // model preset, missing grant or missing parent record cannot supply authority.
    const parentId = normalizeOptionalString(context.agentId)
    const parentRecord = parentId ? await redis.get(`agent:${parentId}`) as Record<string, any> | null : null
    delegatedParentRecord = parentRecord?.user_id === context.userId ? parentRecord : null
    settings.bashEnabled = settings.bashEnabled && !!context.processOwner &&
      context.delegatedBashEnabled === true &&
      parentRecord?.user_id === context.userId &&
      resolveNativeToolSettings(parentRecord.provider_specific_settings ?? null).bashEnabled
  }
  // Startup/create/restore materialize explicit choices. No runtime global inheritance remains.
  // Bash, the delegated record AND parent, physical owner and qualified host stay upper bounds.
  let typedFileToolsEnabled = false
  if (settings.bashEnabled && typedFileToolsUnavailableReason(settings.executionBackend, readTypedFileToolsHost()) === null) {
    const ownValue = delegatedRun ? context.delegatedTypedFileToolsValue : agentTypedFileToolsValue(context.providerSettings)
    const parentValue = delegatedRun && delegatedParentRecord
      ? agentTypedFileToolsValue(delegatedParentRecord.provider_specific_settings ?? null)
      : null
    const delegatedGate = !delegatedRun || (!!context.processOwner && ownValue !== undefined && !!delegatedParentRecord)
    typedFileToolsEnabled = delegatedGate && ownValue === true && (!delegatedRun || parentValue === true)
  }
  const selectedGateways = normalizeStringArray(context.selectedGateways) ?? []
  const cliToolScope = await resolveCliToolSelectionScope({
    userId: context.userId,
    agentId: context.agentId ?? null,
    // The in-process turn's server-resolved list (BL-686); absent reads the agent's saved list.
    cliToolScope: normalizeStringArray(context.selectedCliToolIds)
  })
  const selectedCliToolIds = cliToolScope.toolIds

  const tools: Record<string, any> = {}
  const toolApprovals: Record<string, NativeToolApprovalPolicy> = {}
  const resolvedSessionId = normalizeOptionalString(context.sessionId)
  const resolvedAgentId = normalizeOptionalString(context.agentId)
  // BL-186: set only on an API Subagent or Worker run, whose `agentId` is the PARENT's. Its
  // artifact allowlists are judged by this id, the one its DCM index lists them by.
  const delegatedScopeAgentId = normalizeOptionalString(context.scopeAgentId)
  const gatewayToolsCache: GatewayToolsCache = new Map()
  let apiUtilityScope: ApiUtilityScope | undefined
  let utilityScopeBound = false

  /* ---------------------------------------------------------------- *
   * SA-116 P2 — the click is the approval, and the retry cache is gone.
   *
   * What used to live here: an in-turn `Map` that stashed a risky control's payload on
   * `CONTROL_RISK_REQUIRES_APPROVAL` so the model could retry with `allowRisky: true` and
   * omit its input. It existed only to serve a flag the server no longer honours, it could
   * never survive a resume (a new `buildMode3NativeTools` call means a new empty Map), and
   * on the API lane there is nothing left for it to do: the SDK re-executes the very call
   * the user approved, with the very same input bytes (measured, Part 2.10 (c)).
   *
   * What replaces it: `approvedGrants` / `deniedGrants`, keyed by the SDK `toolCallId`,
   * resolved by send-routed from the PERSISTED message before this run started.
   * ---------------------------------------------------------------- */
  const approvedGrants = (context.controlApprovals?.approved ?? {}) as Record<
    string,
    ControlApprovalGrant
  >
  const deniedGrants = (context.controlApprovals?.denied ?? {}) as Record<
    string,
    { controlTitle?: string | null }
  >

  const resolveApprovalGrant = (toolCallId?: string | null): ControlApprovalGrant | null => {
    const id = typeof toolCallId === 'string' ? toolCallId.trim() : ''
    if (!id) return null
    const grant = approvedGrants[id]
    return grant && typeof grant === 'object' && typeof grant.approvalId === 'string'
      ? grant
      : null
  }

  const resolveApprovalDenial = (
    toolCallId?: string | null
  ): { controlTitle?: string | null } | null => {
    const id = typeof toolCallId === 'string' ? toolCallId.trim() : ''
    if (!id) return null
    if (resolveApprovalGrant(id)) return null
    const denial = deniedGrants[id]
    return denial && typeof denial === 'object' ? denial : null
  }

  const executeBrokerScopedControlUse = async (
    input: ControlUseInput,
    wrapperAllowedControlIds: string[],
    approval?: ControlApprovalGrant | null,
    abortSignal?: AbortSignal,
    gatewayFilter?: string[],
    utilityInvocation?: ApiUtilityInvocation
  ) => {
    return await useControl({
      apiUtilityScope,
      apiUtilityInvocation: utilityInvocation,
      abortSignal,
      userId: context.userId,
      agentId: context.agentId ?? undefined,
      sessionId: context.sessionId,
      runtimeMode: 'mode3',
      messageId: context.messageId,
      p5ApiRun: context.p5ApiRun,
      whiteboardSettingsSnapshot: context.whiteboardSettingsSnapshot,
      // The API lane's broker never crosses a request boundary: its `agentId` is the turn's own.
      actorType: 'in-process',
      controlId: input.controlId,
      input: normalizeNativeControlUseInput(input as Record<string, any>),
      dryRun: input.dryRun,
      allowRisky: input.allowRisky,
      approval: approval ?? undefined,
      mcpGatewayScope: selectedGateways,
      selectedGateways: gatewayFilter,
      allowedControlIds: wrapperAllowedControlIds,
      // BL-186: a delegated run is judged as its Subagent or Worker and may use exactly what this
      // broker offers it. `agentId` stays the parent for the identity gate, approvals and audit.
      ...(delegatedScopeAgentId
        ? {
            delegatedRun: true,
            scopeAgentId: delegatedScopeAgentId,
            delegatedAllowedControlIds: wrapperAllowedControlIds
          }
        : {})
    })
  }

  // BL-410: a group member run raises no approval card (see `GROUP_APPROVAL_UNAVAILABLE_REASON`),
  // so Agent mode there is policy-only: an allow-listed command runs, anything else is refused.
  const groupMemberRun = context.groupMemberRun === true
  // BL-2182: a delegated run's Agent-mode refusal names what works for it, not the Approval Policy.
  const agentModePolicyRefusal = delegatedScopeAgentId
    ? delegatedAgentModePolicyRefusal({ scopeAgentId: delegatedScopeAgentId, processOwnerKind: context.processOwner?.kind })
    : AGENT_MODE_POLICY_REFUSAL
  const bashApprovalRequestsEnabled = nativeBashApprovalRequestsEnabled(settings, context)

  const nativeSkillNeedsApproval = async (input: unknown) => {
    if (!input || typeof input !== 'object') return false
    const action = normalizeNativeSkillToolAction((input as any).action)
    if (action !== 'script_run' || !bashApprovalRequestsEnabled) return false
    // BL-75: never ask the user to approve a script the access gate will refuse. The refusal
    // reaches the model from `execute`, which checks again.
    const skillId = typeof (input as any).skillId === 'string' ? (input as any).skillId : ''
    const access = await resolveSkillAccessForActor(
      context.userId,
      skillId,
      resolveInProcessSkillActor(context)
    )
    return access.ok
  }

  if (!groupMemberRun) {
    toolApprovals.native_skill = async (input) =>
      (await nativeSkillNeedsApproval(input)) ? 'user-approval' : undefined
  }

  tools.native_skill = markApiUtilityCandidate(tool({
    description:
      'Invoke/list/read skill docs and list/read/run bundled skill scripts. Script runs are mediated through native bash safety policy.',
    inputSchema: z.object({
      skillId: z.string().min(1).describe('The skill ID to operate on'),
      action: z.enum(NATIVE_SKILL_TOOL_ACTIONS).optional(),
      path: z.string().optional(),
      args: z.array(z.string()).max(MAX_SKILL_SCRIPT_ARGS).optional(),
      maxChars: z.number().int().min(64).max(MAX_SKILL_SCRIPT_CHARS).optional(),
      offset: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('read and script_read: the character to start from (default 0). A partial read names the next offset.'),
      cwd: z.string().optional(),
      timeoutMs: z.number().int().min(MIN_BASH_TIMEOUT_MS).max(MAX_BASH_TIMEOUT_MS).optional(),
      maxOutputChars: z.number().int().min(1_000).max(MAX_BASH_OUTPUT_CHARS).optional()
    }),
    execute: async (input, options) => {
      const run = () => executeNativeSkillToolAction({
        userId: context.userId,
        processOwner: context.processOwner ?? (context.agentId
          ? { userId: context.userId, kind: 'agent', id: context.agentId }
          : { userId: context.userId, kind: 'host', id: 'administration' }),
        actor: resolveInProcessSkillActor(context),
        settings,
        sessionId: context.sessionId,
        projectPath: context.projectPath ?? null,
        bashApprovalRequestsEnabled,
        groupMemberRun,
        agentModePolicyRefusal,
        skillId: input.skillId,
        action: input.action ?? 'invoke',
        path: input.path,
        args: input.args,
        maxChars: input.maxChars,
        offset: input.offset,
        cwd: input.cwd,
        timeoutMs: input.timeoutMs,
        maxOutputChars: input.maxOutputChars,
        abortSignal: options?.abortSignal
      })
      return context.skillReadDelivery && !context.scopeAgentId
        ? context.skillReadDelivery.execute(input, run) : run()
    },
    toModelOutput: async (options: { output: any }) => {
      const { output } = options
      const utility = isApiSkillUtilityFormatting(options)
      const note = (result: Record<string, unknown>) => utility
        ? skillReadNoteLine({ ...result, readMore: formatApiSkillReadMore(result) ?? '' })
        : skillReadNoteLine(result)
      if (output && typeof output === 'object' && (output as any).success === true) {
        if ((output as any).action === 'invoke') {
          const skillMarkdown = typeof (output as any).skillMarkdown === 'string' ? (output as any).skillMarkdown : ''
          const skillName = typeof (output as any)?.skill?.name === 'string' ? (output as any).skill.name : 'unknown'
          const skillId = typeof (output as any)?.skill?.id === 'string' ? (output as any).skill.id : 'unknown'
          const refs = Array.isArray((output as any)?.skill?.references)
            ? (output as any).skill.references.map((entry: unknown) => String(entry))
            : []
          const scripts = Array.isArray((output as any)?.skill?.scripts)
            ? (output as any).skill.scripts.map((entry: unknown) => String(entry))
            : []
          const warnings = Array.isArray((output as any)?.warnings)
            ? (output as any).warnings.map((entry: unknown) => String(entry).trim()).filter(Boolean)
            : []
          return {
            type: 'text',
            value: [
              `==== SKILL: ${skillName} (${skillId}) ====`,
              skillMarkdown,
              note(output as Record<string, unknown>),
              '==== END SKILL ====',
              '',
              'skill_references:',
              buildSkillPathListForModelOutput(refs),
              '',
              'skill_scripts:',
              buildSkillPathListForModelOutput(scripts),
              ...(warnings.length > 0
                ? ['', 'skill_warnings:', ...warnings.map((entry: string) => `- ${entry}`)]
                : []),
              '',
              utility ? 'Use `native_batshit_tool_use` with ref="batshit:sys.skill.use", input.action="read" and input.skillId to load references on demand.'
                : 'Use `native_skill` with action="read" and the skillId to load references on demand.',
              'Use `native_skill` with action="script_run" only when bundled skill script execution is necessary.'
            ]
              .filter((line) => line !== '')
              .join('\n')
          }
        }

        if ((output as any).action === 'list') {
          const references = Array.isArray((output as any).references)
            ? (output as any).references.map((entry: unknown) => String(entry))
            : []
          return {
            type: 'text',
            value: [
              `Active skill references (${references.length}):`,
              buildSkillPathListForModelOutput(references)
            ].join('\n')
          }
        }

        if ((output as any).action === 'read') {
          const pathLabel = typeof (output as any).path === 'string' ? (output as any).path : 'reference'
          const content = typeof (output as any).content === 'string' ? (output as any).content : ''
          return {
            type: 'text',
            value: [
              `==== SKILL REFERENCE (${pathLabel}) ====`,
              content,
              note(output as Record<string, unknown>),
              '==== END SKILL REFERENCE ===='
            ]
              .filter((line) => line !== '')
              .join('\n')
          }
        }

        if ((output as any).action === 'script_list') {
          const scripts = Array.isArray((output as any).scripts)
            ? (output as any).scripts.map((entry: unknown) => String(entry))
            : []
          return {
            type: 'text',
            value: [`Skill scripts (${scripts.length}):`, buildSkillPathListForModelOutput(scripts)].join('\n')
          }
        }

        if ((output as any).action === 'script_read') {
          const pathLabel = typeof (output as any).path === 'string' ? (output as any).path : 'script'
          const content = typeof (output as any).content === 'string' ? (output as any).content : ''
          return {
            type: 'text',
            value: [
              `==== SKILL SCRIPT (${pathLabel}) ====`,
              content,
              skillReadNoteLine(output as Record<string, unknown>),
              '==== END SKILL SCRIPT ===='
            ]
              .filter((line) => line !== '')
              .join('\n')
          }
        }

        if ((output as any).action === 'script_run') {
          const execution = (output as any).execution
          if (execution && typeof execution === 'object') {
            const stdout = typeof execution.stdout === 'string' ? execution.stdout : ''
            const stderr = typeof execution.stderr === 'string' ? execution.stderr : ''
            const exitCode =
              typeof execution.exitCode === 'number'
                ? execution.exitCode
                : typeof execution.exit_code === 'number'
                  ? execution.exit_code
                  : undefined
            return {
              type: 'text',
              value: [
                `skill script run result: ${execution.success === true ? 'success' : 'failed'}`,
                ...(typeof (output as any).path === 'string' ? [`script: ${(output as any).path}`] : []),
                ...(typeof (output as any).command === 'string' ? [`command: ${(output as any).command}`] : []),
                ...(exitCode !== undefined ? [`exit_code: ${exitCode}`] : []),
                ...(stdout ? ['', 'stdout:', stdout] : []),
                ...(stderr ? ['', 'stderr:', stderr] : [])
              ]
                .filter((line) => line !== '')
                .join('\n')
            }
          }
        }
      }

      if (output && typeof output === 'object') {
        const availableReferences = Array.isArray((output as any).availableReferences)
          ? (output as any).availableReferences.map((entry: unknown) => String(entry))
          : []
        const availableScripts = Array.isArray((output as any).availableScripts)
          ? (output as any).availableScripts.map((entry: unknown) => String(entry))
          : []
        const error = typeof (output as any).error === 'string'
          ? (output as any).error
          : 'Skill request failed.'
        return {
          type: 'text',
          value: [
            `${utility ? 'native_batshit_tool_use (batshit:sys.skill.use)' : 'native_skill'} failed: ${error}`,
            ...(availableReferences.length > 0
              ? ['', 'Available references:', buildSkillPathListForModelOutput(availableReferences)]
              : []),
            ...(availableScripts.length > 0
              ? ['', 'Available scripts:', buildSkillPathListForModelOutput(availableScripts)]
              : [])
          ].join('\n')
        }
      }

      return {
        type: 'json',
        value: output ?? null
      }
    }
  }), 'skill', context)

  const allowArtifactRuntimeTools = context.allowArtifactRuntimeTools !== false
  const allowFabricControlTools = context.allowFabricControlTools !== false
  // SA-104 P3: opt-in per agent; subagent callers leave this unset/false.
  const memoryControlsEnabled = context.memoryControlsEnabled === true
  const whiteboardControlsEnabled = context.groupMemberRun !== true && !delegatedScopeAgentId && context.whiteboardControlsEnabled === true
  // SA-113 P2: same shape for the Agent DM family.
  const dmControlsEnabled = context.dmControlsEnabled === true
  // SA-115 P2: and the schedule family, on the same per-agent switch.
  const scheduleControlsEnabled = context.scheduleControlsEnabled === true
  // SA-120 P2: and the Judge Juice judgment tool, on its own per-agent switch.
  const judgeControlsEnabled = context.judgeControlsEnabled === true

  // SA-096: shared with the compile path's broker-guidance gate so registered tools and
  // shipped instructions can never disagree. Rules live in $lib/utils/brokerAvailability.
  const brokerToggles = resolveBrokerToolToggles(context.providerSettings)
  const apiBrokerAllowedFamilies: BatshitToolFamily[] = resolveBrokerFamilies({
    runtime: 'api',
    toggles: brokerToggles,
    hasCliTools: selectedCliToolIds.length > 0,
    allowArtifactRuntimeTools,
    allowFabricControlTools,
    memoryControlsEnabled,
    whiteboardControlsEnabled,
    dmControlsEnabled,
    scheduleControlsEnabled,
    judgeControlsEnabled
  })
  // SA-096 P4: same source as the DCM capability index's Fabric count.
  const apiBrokerFabricAllowedControlIds = new Set<string>(
    resolveBrokerFabricAllowedControlIds({
      toggles: brokerToggles,
      allowFabricControlTools,
      memoryControlsEnabled,
      whiteboardControlsEnabled,
      dmControlsEnabled,
      scheduleControlsEnabled,
      judgeControlsEnabled
    })
  )
  const fetchZipAvailable = apiBrokerAllowedFamilies.includes('fabric') &&
    apiBrokerFabricAllowedControlIds.has(FABRIC_FETCH_ZIP_CONTROL_ID)
  const hasUtilityCandidate = Boolean(tools.native_skill) || settings.webSearchEnabled || context.workers?.enabled === true
  const utilityBrokerOnly = apiBrokerAllowedFamilies.length === 0 && hasUtilityCandidate

  if (apiBrokerAllowedFamilies.length > 0 || hasUtilityCandidate) {
    tools.native_batshit_tool_search = tool({
      description:
        'Search MCP, CLI, artifact, Fabric, and Batshit utility capability families through one compact typed-ref broker. Use family to filter when you know the lane.',
      inputSchema: BATSHIT_TOOL_SEARCH_API_INPUT_SCHEMA,
      execute: async (input: BatshitToolSearchInput) =>
        nativeBatshitToolSearch({
          apiUtilityScope,
          p5ApiRun: context.p5ApiRun,
          actorType: 'in-process',
          delegatedRun: Boolean(delegatedScopeAgentId),
          ...withoutBrokerPlumbing(input),
          userId: context.userId,
          agentId: context.agentId ?? null,
          controlScopeAgentId: delegatedScopeAgentId,
          mcpGatewayScope: selectedGateways,
          selectedGateways: normalizeStringArray(input.selectedGateways),
          selectedCliToolIds,
          dcmDisplaySettings: context.dcmDisplaySettings ?? null,
          projectPath: context.projectPath ?? null,
          gatewayToolsCache,
          allowedFamilies: apiBrokerAllowedFamilies,
          runtimeMode: 'mode3',
          fabricAllowedControlIds: Array.from(apiBrokerFabricAllowedControlIds)
        }),
      toModelOutput: formatBatshitToolSearchModelOutput()
    })

    /**
     * SA-116 P2 (DL-116-05, DL-116-10) — a risky Fabric control, artifact control, or
     * user-authored CLI tool PAUSES the broker tool before it runs.
     *
     * This is the Bash approval machinery, unchanged and already live: an AI SDK v7
     * call-level `toolApproval` policy. The SDK ends the step with a
     * `tool-approval-request` part, send-routed persists the card entry, the user clicks,
     * and the SDK re-executes the very same call with the very same input.
     *
     * Not registered at all on a group member run: the group loop is approval-blind and the
     * resume POST is single-agent, so the card would be written and then abandoned as the
     * next speaker starts. `decideRiskGate` refuses those with a reason instead.
     */
    if (context.groupMemberRun !== true) {
      toolApprovals.native_batshit_tool_use = async (input) =>
        (await needsBrokerRiskApproval({
          apiUtilityScope,
          p5ApiRun: context.p5ApiRun, messageId: context.messageId,
          userId: context.userId,
          agentId: context.agentId ?? null,
          controlScopeAgentId: delegatedScopeAgentId,
          sessionId: context.sessionId ?? null,
          abortSignal: context.abortSignal,
          input,
          allowedFamilies: apiBrokerAllowedFamilies,
          fabricAllowedControlIds: Array.from(apiBrokerFabricAllowedControlIds),
          selectedCliToolIds
        }))
          ? 'user-approval'
          : undefined
    }

    tools.native_batshit_tool_use = tool({
      description:
        'Execute one exact ref returned by native_batshit_tool_search. Refs look like mcp:tool, cli:toolId, artifact:use.artifact.slug, fabric:sys.control, or batshit:sys.judge.ask.',
      inputSchema: BATSHIT_TOOL_USE_API_INPUT_SCHEMA,
      // `options.toolCallId` is how a resumed run knows WHICH call the user approved: the
      // SDK hands `execute` the same call id the persisted card entry carries (measured,
      // Part 2.10 (c)). It is the only identifier that survives the round trip.
      execute: async (input: BatshitToolUseInput, options?: ToolExecutionOptions<unknown>) => {
        const toolCallId = typeof options?.toolCallId === 'string' ? options.toolCallId : null
        const denial = resolveApprovalDenial(toolCallId)
        if (denial) {
          // The user said no to exactly this call. Raising a fresh card for it would ask the
          // same question again, so answer the model instead and let it move on.
          const ref = typeof (input as any)?.ref === 'string' ? (input as any).ref : 'unknown'
          const parsedRef = (() => {
            try {
              return parseBatshitToolRef(ref)
            } catch {
              return null
            }
          })()
          return {
            success: false,
            ref,
            family: parsedRef?.family ?? 'fabric',
            target: parsedRef?.target ?? ref,
            code: 'CONTROL_RISK_DENIED',
            error:
              `The user denied ${denial.controlTitle ? `"${denial.controlTitle}"` : 'this action'}. ` +
              'Do not retry it. Tell the user it was not run and ask what they want instead.'
          } as any
        }
        const grant = resolveApprovalGrant(toolCallId)
        const utilityTarget = (() => {
          try { const ref = parseBatshitToolRef(input.ref); return ref.family === 'batshit' ? ref.target : '' } catch { return '' }
        })()
        const utilityInvocation = options && isApiUtilityControlId(utilityTarget) && input.ref === `batshit:${utilityTarget}`
          ? captureApiUtilityInvocation(apiUtilityScope, utilityTarget, options) : undefined
        return await nativeBatshitToolUse({
          ...withoutBrokerPlumbing(input),
          apiUtilityScope,
          apiUtilityInvocation: utilityInvocation,
          p5ApiRun: context.p5ApiRun,
          userId: context.userId,
          actorType: 'in-process',
          processOwner: context.processOwner,
          agentId: context.agentId ?? null,
          sessionId: context.sessionId,
          messageId: context.messageId,
          mcpGatewayScope: selectedGateways,
          selectedGateways: normalizeStringArray(input.selectedGateways),
          selectedCliToolIds,
          dcmDisplaySettings: context.dcmDisplaySettings ?? null,
          projectPath: context.projectPath ?? null,
          gatewayToolsCache,
          allowedFamilies: apiBrokerAllowedFamilies,
          runtimeMode: 'mode3',
          fabricAllowedControlIds: Array.from(apiBrokerFabricAllowedControlIds),
          executionBackend: settings.executionBackend,
          approvalGrant: grant,
          abortSignal: options?.abortSignal,
          executeControlUse: (controlInput, allowedControlIds) =>
            executeBrokerScopedControlUse(controlInput, allowedControlIds, grant, options?.abortSignal, normalizeStringArray(input.selectedGateways), utilityInvocation)
        })
      },
      toModelOutput: async options => await formatApiUtilityOutput(apiUtilityScope, options.output, options) ??
        formatBatshitToolUseModelOutput(context)(options)
    })
  }

  if (utilityBrokerOnly) {
    tools.native_batshit_tool_search = markUtilityOnlyApiBroker(tools.native_batshit_tool_search, context)
    tools.native_batshit_tool_use = markUtilityOnlyApiBroker(tools.native_batshit_tool_use, context)
  }
  if (settings.webSearchEnabled) {
    tools.native_web_search = markApiUtilityCandidate(tool({
      description:
        'Run web search using the provider configured in Batshit settings. Batshit uses the global default and falls back to DuckDuckGo when its provider key is unavailable.',
      inputSchema: z.object({
        query: z.string().min(1),
        maxResults: z.number().int().min(1).max(MAX_SEARCH_RESULTS).optional(),
        region: z.string().optional(),
        safeSearch: z.enum(['strict', 'moderate', 'off']).optional(),
      timeoutMs: z.number().int().min(1_000).max(MAX_WEB_SEARCH_TIMEOUT_MS).optional()
    }),
      execute: async (input, options) =>
        nativeWebSearch({
          userId: context.userId,
          query: input.query,
          maxResults: input.maxResults,
          region: input.region,
          safeSearch: input.safeSearch,
          timeoutMs: input.timeoutMs,
          abortSignal: options?.abortSignal ?? context.abortSignal
        })
    }), 'webSearch', context)
  }

  // SA-111 P4 (DL-111-09): one BATCH tool, not N separate calls. A batch is what lets the
  // per-call cap (six since the delegation limits, 2026-10-24) live in one place, and it gives
  // every lane the same parallelism no matter how the model schedules its tool calls.
  if (context.workers?.enabled === true) {
    tools.native_spawn_workers = markApiUtilityCandidate(tool({
      description:
        `Spawn up to ${WORKERS_MAX_PER_CALL} throwaway workers that run in parallel and report back. ` +
        'A general worker uses your tools and model, without your skills or past context — use it to keep a large or ' +
        'parallel chunk of work out of your own context. Omit `base` for the built-in general worker, ' +
        'or set it to an assigned subagent slug to copy its prompt, model, tools, and skills. Workers cannot ' +
        'be steered mid-run and cannot spawn more workers, so brief each one completely.',
      inputSchema: z.object({
        workers: z
          .array(
            z.object({
              task: z
                .string()
                .min(1)
                .describe(
                  'The complete brief for this worker: goal, constraints, files or names involved, and the answer shape you want back.'
                ),
              role: z
                .string()
                .optional()
                .describe('Short label for this worker, e.g. "docs researcher". Shown in the UI.'),
              base: z
                .string()
                .optional()
                .describe(
                  'Slug of an assigned subagent to copy. Omit for the built-in general worker.'
                )
            })
          )
          // Deliberately no `.max()`: DL-111-09 says a call over a cap returns an explicit
          // error RESULT, not a throw. A schema max would turn the one cap that can be
          // expressed in a schema into an opaque invalid-input error, while the other (six at
          // a time) still came back as a readable refusal. One path, one vocabulary — the
          // limit lives in the description and in `workerTurnBudget`.
          .min(1)
      }),
      execute: async (input) => {
        // Dynamic import: `workerRunner` -> `subagentRunner` -> this module, so a static
        // import would close a require cycle. Same pattern `runApiSubagent` uses for the brain.
        const { spawnWorkers } = await import('./workerRunner')
        return spawnWorkers({
          parent: {
            userId: context.userId,
            sessionId: resolvedSessionId ?? '',
            parentAgentId: resolvedAgentId ?? '',
            parentMessageId: context.workers?.parentMessageId ?? null,
            projectPath: context.projectPath ?? null,
            lane: 'api',
            parentModelId: context.workers?.parentModelId ?? null,
            parentConnection: context.workers?.parentConnection ?? null,
            providerSettings: context.providerSettings ?? null,
            selectedGateways: selectedGateways ?? null,
            toolSelections: context.toolSelections ?? null,
            selectedCliToolIds: selectedCliToolIds ?? null,
            defaultGateways: context.workers?.defaultGateways ?? null,
            dcmDisplaySettings: context.dcmDisplaySettings ?? null,
            assignedSubagents: context.workers?.assignedSubagents ?? null,
            abortSignal: context.workers?.abortSignal
          },
          workers: (input as any)?.workers
        })
      }
    }), 'workers', context)
  }

  if (settings.bashEnabled) {
    const bashNeedsApproval =
      bashApprovalRequestsEnabled
        ? async (input: unknown) => {
            let command = ''

            if (typeof input === 'string') {
              const trimmed = input.trim()
              if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
                try {
                  const parsed = JSON.parse(trimmed)
                  if (parsed && typeof parsed === 'object' && typeof (parsed as any).command === 'string') {
                    command = (parsed as any).command.trim()
                  }
                } catch {
                  // fall through to treat the string as a direct command
                }
              }
              if (!command) {
                command = trimmed
              }
            } else if (input && typeof input === 'object' && typeof (input as any).command === 'string') {
              command = (input as any).command.trim()
            }

            if (!command) return false

            // Hard-blocked commands should fail immediately without an approval prompt.
            const policy = evaluateBashPolicy(
              command,
              'agent',
              settings.bashNeverAllowList,
              { commandsAfterPatchRun: true }
            )
            if (policy.blocked) return false

            // SA-126 item 2: a patch with commands after it always asks, once, for both.
            return !isAgentModeAutoAllowedCommand(
              command,
              settings.bashCommandAllowList,
              { commandsAfterPatchRun: true }
            )
          }
        : false

    if (typeof bashNeedsApproval === 'function') {
      toolApprovals.native_bash_execute = async (input) =>
        (await bashNeedsApproval(input)) ? 'user-approval' : undefined
    }

    tools.native_bash_execute = tool({
      // Agent Docs: how to send the managed apply_patch (BL-244), put the planned changes in one patch
      // with each change precise (Josh, 2026-11-05) and write a long file (Josh, 2026-10-23: half the
      // old length, Pi-style small diffs), and leave a program
      // running. Every API agent pays for these words on every request.
      description:
        'Run a shell command in the project folder. The Work Mode in Agent Setup plus setup_changes decides what may run. ' +
        NATIVE_BASH_SHELL_GUIDANCE +
        // SA-126 item 2: commands after a patch run in Dangerous mode, or in Agent mode where the
        // one approval card can be raised; anywhere else such a call is refused.
        (nativeBashCommandsAfterPatchRun(settings.bashAccessMode, bashApprovalRequestsEnabled)
          ? NATIVE_BASH_APPLY_PATCH_GUIDANCE
          : NATIVE_BASH_APPLY_PATCH_GUIDANCE_SEPARATE_CALL) +
        ' ' +
        NATIVE_BASH_STOP_GUIDANCE,
      inputSchema: z.object({
        command: z.string().min(1),
        cwd: z.string().optional(),
        timeoutMs: z.number().int().min(MIN_BASH_TIMEOUT_MS).max(MAX_BASH_TIMEOUT_MS).optional(),
        maxOutputChars: z.number().int().min(1_000).max(MAX_BASH_OUTPUT_CHARS).optional()
      }),
      execute: async (input, options) => {
        const command = typeof input.command === 'string' ? input.command.trim() : ''
        const agentModePolicyOnly =
          settings.bashAccessMode === 'agent' && !bashApprovalRequestsEnabled

        if (
          agentModePolicyOnly &&
          command &&
          !isAgentModeAutoAllowedCommand(command, settings.bashCommandAllowList, { commandsAfterPatchRun: true })
        ) {
          // SA-126 item 2: no allow pattern covers commands after a patch; they need a card.
          const afterPatchNeedsCard = managedPatchAfterCommand(command) !== null
          return {
            success: false,
            blocked: true,
            reason: afterPatchNeedsCard
              ? `Not run: a patch with commands after it needs the user's approval, and ${groupMemberRun ? 'approval cards are not available in group chats' : 'approval cards are off for this agent'}. Nothing was written. Send the patch alone (Agent mode allows a patch by itself), then the commands in their own call.`
              : groupMemberRun
                ? GROUP_APPROVAL_UNAVAILABLE_REASON
                : agentModePolicyRefusal,
            command,
            policyMode: settings.bashPolicyMode,
            accessMode: settings.bashAccessMode
          }
        }

        return nativeBashExecute({
          // BL-1652: the API lane's zips store a proven multi-file read as one zip per file.
          splitMultiFileReads: true,
          // SA-137: with live file reads on, prove which file and form each read showed.
          proveFileReadSource: context.liveFileReadsEnabled === true && !delegatedScopeAgentId,
          toolCallId: typeof options?.toolCallId === 'string' ? options.toolCallId : undefined,
          // SA-126 item 2: the commands after a managed patch run once the whole patch applied.
          runCommandAfterPatch: true,
          userId: context.userId,
          processOwner: context.processOwner,
          agentId: context.agentId,
          sessionId: context.sessionId,
          messageId: context.messageId,
          projectPath: context.projectPath ?? null,
          command: input.command,
          cwd: input.cwd,
          timeoutMs: input.timeoutMs,
          defaultTimeoutMs: settings.bashTimeoutMs,
          backend: settings.executionBackend,
          // Enforce persisted Agent Settings access mode; do not allow per-call overrides.
          accessMode: settings.bashAccessMode,
          commandAllowList: settings.bashCommandAllowList,
          neverAllowList: settings.bashNeverAllowList,
          maxOutputChars: input.maxOutputChars,
          agentBrowserSettings: { enabled: settings.agentBrowserEnabled },
          imageDelivery: context.imageDelivery ?? null,
          abortSignal: options?.abortSignal,
          // BL-1978: an applied patch reaches the saved record even if the commands after it
          // outlast BL-1959's Stop wait (the call is tracked under the run's own Stop signal).
          onPatchApplied: (facts) => noteToolProgress(runAbortSignalOf(options), options?.toolCallId, facts)
        })
      },
      toModelOutput: async ({ output, toolCallId }) => {
        const screenshotOutput = await buildAgentBrowserBashScreenshotModelOutput(
          output,
          context.imageDelivery ?? null,
          {
            toolCallId: typeof toolCallId === 'string' ? toolCallId : null,
            ephemeralImages: context.ephemeralImages ?? null
          }
        )
        if (screenshotOutput) {
          if (context.p5ApiRun && context.ephemeralImages && toolCallId && screenshotOutput.type === 'content') {
            const images: EphemeralImageDelivery[] = screenshotOutput.value.flatMap(part => {
              if (part.type !== 'file') return []
              return [{ mediaType: part.mediaType, ...(part.data.type === 'data' ? { data: part.data.data } : { url: part.data.url.toString() }) }]
            })
            context.ephemeralImages.register(toolCallId, 'native_bash_execute', images, 'Agent Browser screenshot', 'tool_result')
          }
          return screenshotOutput
        }

        if (typeof output === 'string') {
          return {
            type: 'text',
            value: output
          }
        }

        // BL-1483: a lean text, not the pretty-printed result object. The stored result is unchanged.
        if (isBashResultForModel(output)) {
          return {
            type: 'text',
            value: formatBashResultForModel(output)
          }
        }

        return {
          type: 'json',
          value: output ?? null
        }
      }
    })
  }

  // SA-136: `read_file`, `write_file` and `edit_file`, built in beside Bash under their own grant.
  // They take the standalone managed patch's consent, which never asks, so they add no approval
  // policy; Plan mode, the protected targets and Never Allow are checked in each call.
  if (settings.bashEnabled && typedFileToolsEnabled) {
    Object.assign(tools, buildTypedFileTools({
      accessMode: settings.bashAccessMode,
      refreshedFileReadsTurn: context.refreshedFileReadsTurn === true,
      resolveEnvironment: async (options) => {
        const workspace = await resolveBashWorkspaceRoot({
          userId: context.userId,
          projectPath: context.projectPath ?? null,
          workspaceRoot: null
        })
        if ('blocked' in workspace) return { blocked: true, reason: workspace.reason }
        const folder = await resolveBashWorkingDirectory({
          requestedCwd: context.projectPath ?? null,
          workspaceRoot: workspace.workspaceRoot
        })
        if ('blocked' in folder) return { blocked: true, reason: folder.reason }
        const execution = options && typeof options === 'object' ? (options as Record<string, any>) : {}
        return {
          workspaceRoot: workspace.workspaceRoot,
          cwd: folder.cwd,
          commandBackend: settings.executionBackend,
          admitDockerWorkspace: admitTypedDockerWorkspace,
          accessMode: settings.bashAccessMode,
          neverAllowList: settings.bashNeverAllowList,
          protectedWriteReason: (targetPath: string) =>
            getProtectedSystemSkillWriteViolationReason({ command: '', cwd: folder.cwd, touchedPaths: [targetPath], workspaceRoot: workspace.workspaceRoot }) ??
            getProtectedBatshitRepoWriteViolationReason({ command: '', cwd: folder.cwd, touchedPaths: [targetPath], workspaceRoot: workspace.workspaceRoot }),
          abortSignal: execution.abortSignal instanceof AbortSignal ? execution.abortSignal : null,
          // BL-1978: the call's `committing` and `applied` reports reach a Stop's saved record.
          onProgress: (facts) => noteToolProgress(runAbortSignalOf(options), execution.toolCallId, facts),
          // SA-136 P2b: a Primary run's reads carry a sealed proof (SA-137's v1) for the zip
          // adapter's `fileReadSource`; delegated runs make none (SA-137 leaves them static).
          readProofOwner:
            !delegatedRun &&
            normalizeOptionalString(context.agentId) &&
            normalizeOptionalString(context.sessionId) &&
            normalizeOptionalString(context.messageId) &&
            typeof execution.toolCallId === 'string' &&
            execution.toolCallId
              ? {
                  userId: context.userId,
                  agentId: normalizeOptionalString(context.agentId)!,
                  sessionId: normalizeOptionalString(context.sessionId)!,
                  messageId: normalizeOptionalString(context.messageId)!,
                  toolCallId: execution.toolCallId
                }
              : null,
          // SA-137: recorded in the read's proof; only a read made with live file reads on refreshes.
          liveReadsOn: context.liveFileReadsEnabled === true
        }
      }
    }))
  }

  return { tools, toolApprovals, fetchZipAvailable, utilityBrokerOnly,
    bindApiUtilityScope(scope) {
      if (utilityScopeBound) throw new Error('The API utility scope was already bound.')
      utilityScopeBound = true
      if (scope) assertApiUtilityScope(scope, context)
      apiUtilityScope = scope
      const entries = readApiUtilities(scope, context)
      if (entries.length && !apiBrokerAllowedFamilies.includes('batshit')) apiBrokerAllowedFamilies.push('batshit')
      for (const entry of entries) apiBrokerFabricAllowedControlIds.add(entry.controlId)
    }
  }
}

export const nativeToolService = {
  buildMode3NativeTools,
  nativeBatshitToolSearch,
  nativeBatshitToolUse,
  resolveBrokerRiskApprovalTarget,
  needsBrokerRiskApproval,
  nativeFetchZip,
  nativeDynamicMcpFind,
  nativeDynamicMcpUse,
  nativeCliToolFind,
  nativeCliToolUse,
  nativeWebSearch,
  nativeComfyUiObjectInfo,
  nativeComfyUiWorkflows,
  nativeBashExecute,
  dispatchNativeAutomationPackAction,
  resolveNativeToolSettings,
  getSandboxBackendStatus,
  recoverSandboxBackend,
  getAppleContainerSandboxBackendStatus,
  recoverAppleContainerSandboxBackend,
  normalizeNativeExecutionBackend,
  nativeAgentBrowserFind,
  nativeAgentBrowserUse,
  getAgentBrowserRuntimeStatus,
  installAgentBrowserRuntime,
  uninstallAgentBrowserRuntime,
  cleanupDockerSandboxesForSession,
  cleanupExecutionSandboxesForSession,
  __setAgentBrowserCliRunnerForTests
}
