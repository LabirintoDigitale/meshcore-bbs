import type {
  HomeAssistant,
  MeshCoreDevice,
  Contact,
  Channel,
  ManagedDevice,
  DeviceConfig,
  NeighborInfo,
  StoredMessage,
  FloodScopes,
  BbsSnapshot,
  BbsSettings,
  BbsMenu,
  BbsUserOp,
  BbsImportSummary,
} from './types';

/**
 * Thin wrappers around Home Assistant WebSocket and service APIs for MeshCore
 */

/**
 * Get list of available MeshCore devices
 */
export async function getDevices(hass: HomeAssistant): Promise<MeshCoreDevice[]> {
  try {
    const result = await hass.callWS<{ devices: MeshCoreDevice[] }>({
      type: 'meshcore_bbs/get_devices',
    });
    return result.devices || [];
  } catch {
    return [];
  }
}

/**
 * Get list of all contacts (saved + discovered)
 */
export async function getContacts(
  hass: HomeAssistant,
  entryId?: string,
): Promise<Contact[]> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/get_contacts' };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ contacts: Contact[] }>(msg);
    return result.contacts || [];
  } catch {
    return [];
  }
}

/**
 * Conversations that have stored messages: conversation key (the
 * `binary_sensor.…_messages` entity id for direct messages) → timestamp
 * of the newest message.
 */
export async function getConversationActivity(
  hass: HomeAssistant,
): Promise<Record<string, string>> {
  try {
    const result = await hass.callWS<{ conversations: Record<string, string> }>({
      type: 'meshcore_bbs/get_conversation_activity',
    });
    return result.conversations || {};
  } catch {
    return {};
  }
}

/**
 * Get list of channels
 */
export async function getChannels(
  hass: HomeAssistant,
  entryId?: string,
): Promise<Channel[]> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/get_channels' };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ channels: Channel[] }>(msg);
    return result.channels || [];
  } catch {
    return [];
  }
}

/**
 * Send a message to a channel.
 *
 * The optional ``entryId`` is forwarded as
 * ``entry_id`` in the upstream ``meshcore.send_channel_message`` service
 * call so the message routes to the selected upstream coordinator. When
 * omitted, the upstream service iterates ``hass.data[meshcore]`` and
 * sends from the FIRST connected coordinator — which on multi-entry
 * setups is whichever happens to be first in dict-iteration order, not
 * the one the user has selected in the panel header.
 */
export async function sendChannelMessage(
  hass: HomeAssistant,
  channelIdx: number,
  message: string,
  entryId?: string,
  scope?: string,
): Promise<void> {
  try {
    const data: Record<string, unknown> = {
      channel_idx: channelIdx,
      message,
    };
    if (entryId) data.entry_id = entryId;
    // Per-channel region scope. The upstream service sets the flood
    // scope, sends, and resets it afterward (meshcore-dev/meshcore-ha
    // #250), so no scope state lingers on the radio between sends.
    if (scope) data.scope = scope;
    await hass.callService('meshcore', 'send_channel_message', data);
  } catch (error) {
    throw new Error(`Failed to send channel message: ${String(error)}`);
  }
}

/**
 * Send a direct message to a contact by pubkey prefix.
 *
 * See ``sendChannelMessage`` above for the rationale on threading
 * ``entryId`` through to upstream ``meshcore.send_message``.
 */
export async function sendDirectMessage(
  hass: HomeAssistant,
  pubkeyPrefix: string,
  message: string,
  entryId?: string,
): Promise<void> {
  try {
    const data: Record<string, unknown> = {
      pubkey_prefix: pubkeyPrefix,
      message,
    };
    if (entryId) data.entry_id = entryId;
    await hass.callService('meshcore', 'send_message', data);
  } catch (error) {
    throw new Error(`Failed to send direct message: ${String(error)}`);
  }
}

/**
 * Get list of managed devices (repeaters and clients)
 */
export async function getManagedDevices(
  hass: HomeAssistant,
  entryId?: string,
): Promise<{ repeaters: ManagedDevice[]; clients: ManagedDevice[] }> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/get_managed_devices' };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{
      repeaters: ManagedDevice[];
      clients: ManagedDevice[];
    }>(msg);
    return {
      repeaters: result.repeaters || [],
      clients: result.clients || [],
    };
  } catch {
    return { repeaters: [], clients: [] };
  }
}

/**
 * Get device configuration
 */
export async function getDeviceConfig(
  hass: HomeAssistant,
  entryId?: string,
): Promise<DeviceConfig> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/get_device_config' };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<DeviceConfig>(msg);
    return result;
  } catch {
    throw new Error('Failed to get device configuration');
  }
}

/**
 * When a `name` change goes through the rename-migration
 * branch (new_name != old_name + meshcore entry resolved), the WS
 * handler returns a `rename` block summarizing the migration so the
 * panel can render a persistent post-rename dialog. Absent for
 * non-name settings, same-name renames, and rejected/error renames.
 */
export interface SetDeviceConfigRenameResult {
  old_name: string;
  new_name: string;
  /** Sanitized form of old_name — what actually appears in entity_ids. */
  old_suffix: string;
  /** Sanitized form of new_name — what actually appears in entity_ids. */
  new_suffix: string;
  /** Count of entity_ids the migration helper rewrote (>= 0). */
  count: number;
}

export interface SetDeviceConfigResponse {
  success: boolean;
  changed: string[];
  rename?: SetDeviceConfigRenameResult;
  /** Backend/firmware reason when success is false. */
  error?: string;
}

/**
 * Set device configuration
 */
export async function setDeviceConfig(
  hass: HomeAssistant,
  settings: Record<string, unknown>,
  entryId?: string,
): Promise<SetDeviceConfigResponse> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/set_device_config',
      settings,
    };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<SetDeviceConfigResponse>(msg);
    return result;
  } catch (err) {
    // Keep the reason (e.g. "Failed to set tx_power: ... (already
    // applied: none)") so the panel can show why the radio refused.
    return { success: false, changed: [], error: (err as { message?: string })?.message ?? String(err) };
  }
}

/**
 * Execute a local command
 */
export async function executeLocal(
  hass: HomeAssistant,
  command: string,
  args?: Record<string, unknown>,
  entryId?: string,
): Promise<{ response: string; success: boolean; timestamp: string }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/execute_local',
      command,
    };
    if (args) msg.args = args;
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{
      response: string;
      success: boolean;
      timestamp: string;
    }>(msg);
    return result;
  } catch (error) {
    // A rejected hass.callWS rejects with an object like { code, message };
    // String(error) on that renders the useless "[object Object]". Surface the
    // real message/code instead.
    const e = error as { code?: string; message?: string };
    const msg = e && e.message
      ? (e.code ? `${e.message} (${e.code})` : e.message)
      : String(error);
    return {
      response: msg,
      success: false,
      timestamp: new Date().toISOString(),
    };
  }
}

/**
 * Execute a remote command on a target device
 */
export async function executeRemote(
  hass: HomeAssistant,
  targetPrefix: string,
  command: string,
  entryId?: string,
): Promise<{ response: string; success: boolean; timestamp: string }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/execute_remote',
      target_prefix: targetPrefix,
      command,
    };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{
      response: string;
      success: boolean;
      timestamp: string;
    }>(msg);
    return result;
  } catch (error) {
    // A rejected hass.callWS rejects with an object like { code, message };
    // String(error) on that renders the useless "[object Object]". Surface the
    // real message/code instead.
    const e = error as { code?: string; message?: string };
    const msg = e && e.message
      ? (e.code ? `${e.message} (${e.code})` : e.message)
      : String(error);
    return {
      response: msg,
      success: false,
      timestamp: new Date().toISOString(),
    };
  }
}

/**
 * Set channel configuration.
 *
 * `scope` is the per-channel region scope. It is sent whenever defined
 * — including as an empty string, which clears any persisted scope —
 * and omitted only when the caller leaves it `undefined` (existing
 * scope untouched).
 */
export async function setChannel(
  hass: HomeAssistant,
  channelIdx: number,
  name: string,
  key?: string,
  entryId?: string,
  scope?: string,
): Promise<{ success: boolean }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/set_channel',
      channel_idx: channelIdx,
      name,
    };
    if (key) msg.key = key;
    if (entryId) msg.entry_id = entryId;
    if (scope !== undefined) msg.scope = scope;
    const result = await hass.callWS<{ success: boolean }>(msg);
    return result;
  } catch {
    return { success: false };
  }
}

/**
 * Region-scope allowlist from the upstream meshcore integration's
 * Global Settings. `scopes` is empty (and `global` false) when the
 * allowlist is unconfigured or when the installed meshcore predates the
 * scope feature (meshcore-dev/meshcore-ha#250) — the channel dialog shows
 * setup guidance in that case. `global` is true when the user listed the
 * `*` wildcard, which the dialog renders as an explicit "All regions"
 * choice.
 */
export async function getFloodScopes(
  hass: HomeAssistant,
  entryId?: string,
): Promise<FloodScopes> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/get_flood_scopes' };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ scopes?: string[]; global?: boolean }>(msg);
    return { scopes: result.scopes || [], global: !!result.global };
  } catch {
    return { scopes: [], global: false };
  }
}

/**
 * Remove a channel
 */
export async function removeChannel(
  hass: HomeAssistant,
  channelIdx: number,
  entryId?: string,
): Promise<{ success: boolean }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/remove_channel',
      channel_idx: channelIdx,
    };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ success: boolean }>(msg);
    return result;
  } catch {
    return { success: false };
  }
}

/**
 * Get stored messages for a conversation (from the persistent message store)
 */
export async function getStoredMessages(
  hass: HomeAssistant,
  entityId: string,
  limit = 50,
  before?: string,
): Promise<{ messages: StoredMessage[]; has_more: boolean }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/get_stored_messages',
      entity_id: entityId,
      limit,
    };
    if (before) msg.before = before;
    return await hass.callWS<{ messages: StoredMessage[]; has_more: boolean }>(msg);
  } catch {
    return { messages: [], has_more: false };
  }
}

/**
 * Get message count for a conversation (from in-memory index, no disk I/O)
 */
export async function getStoredMessageCount(
  hass: HomeAssistant,
  entityId: string,
): Promise<number> {
  try {
    const result = await hass.callWS<{ count: number }>({
      type: 'meshcore_bbs/get_stored_message_count',
      entity_id: entityId,
    });
    return result.count;
  } catch {
    return 0;
  }
}

/**
 * Get neighbor information
 */
export async function getNeighbors(
  hass: HomeAssistant,
  targetPrefix: string,
  entryId?: string,
): Promise<NeighborInfo[]> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/get_neighbors',
      target_prefix: targetPrefix,
    };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ neighbors: NeighborInfo[] }>(msg);
    return result.neighbors || [];
  } catch {
    return [];
  }
}

/**
 * Get blocked contacts.
 */
export async function getBlockedContacts(
  hass: HomeAssistant,
  entryId?: string,
): Promise<Contact[]> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/get_blocked_contacts' };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ contacts: Contact[] }>(msg);
    return result.contacts || [];
  } catch {
    return [];
  }
}

/**
 * Trace result — returned by traceContact().
 *
 * The backend sends a send_trace SDK command and waits for a TRACE_DATA event
 * matched on the random tag it generated.  See ws_api.ws_trace() for details.
 */
export interface TraceResult {
  round_trip_ms: number;
  response_time: string;
  /** Number of intermediate hops on the return path; 0 means direct reception. */
  hops: number;
  /** SNR of the final hop (this device receiving the trace echo); null if hops==0. */
  final_snr: number | null;
  /**
   * Per-node entries along the return path.  The final entry is the local
   * device and has no `hash` — its SNR is also surfaced as `final_snr`.
   */
  path: Array<{ hash?: string; snr: number }>;
  /**
   * Signal strength (dBm) of the last packet this device received, read
   * from the radio right after the trace — normally the trace echo. SNR
   * saturates around +12 dB on strong links; RSSI does not. Absent when
   * the radio could not be asked.
   */
  final_rssi?: number;
}

/** ``last_rssi`` from a ``get_stats_radio`` response, if any. */
export function lastRssiFrom(response: string): number | undefined {
  try {
    const v = (JSON.parse(response) as Record<string, unknown>)?.last_rssi;
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Trace path-selection mode. `discovery` runs the existing
 * flood path discovery; `select` and `explicit` supply an explicit
 * outbound hop sequence and skip discovery. Backend only inspects `path`;
 * `pathMode` is sent for frontend-side clarity / future backend use.
 */
export type TracePathMode = 'discovery' | 'select' | 'explicit';

/**
 * Run a trace against a contact and measure round-trip time.
 * Resolves with timing, hop count, and per-hop SNR data.
 * Rejects on timeout or SDK error.
 *
 * Optional `pathMode` + `path` (comma-separated hex hops,
 * e.g. "86,AE"). When pathMode is 'select' or 'explicit' and `path` is
 * provided, backend skips flood path discovery and calls send_trace with
 * the explicit path. Defaulted `pathMode` keeps two-arg call sites
 * source-compatible.
 */
export async function traceContact(
  hass: HomeAssistant,
  pubkeyPrefix: string,
  entryId?: string,
  pathMode: TracePathMode = 'discovery',
  path?: string,
): Promise<TraceResult> {
  const msg: Record<string, unknown> = {
    type: 'meshcore_bbs/trace',
    pubkey_prefix: pubkeyPrefix,
  };
  if (entryId) msg.entry_id = entryId;
  if ((pathMode === 'select' || pathMode === 'explicit') && path) {
    msg.path = path;
  }
  // Let hass.callWS reject with its native { code, message } object so the
  // caller can surface the actual reason (e.g. "path_discovery_failed",
  // "timeout").  A try/catch here that rewraps into `new Error(String(err))`
  // would coerce the object to "[object Object]".
  return hass.callWS<TraceResult>(msg);
}

/**
 * Toggle contact blocked status.
 */
export async function toggleBlockContact(
  hass: HomeAssistant,
  publicKey: string,
  blocked: boolean,
  entryId?: string,
): Promise<{ success: boolean }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/set_contact_blocked',
      public_key: publicKey,
      blocked,
    };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ success: boolean }>(msg);
    return result;
  } catch {
    return { success: false };
  }
}

/**
 * Add a contact to the node's contact list
 */
export async function addContact(
  hass: HomeAssistant,
  publicKey: string,
  name?: string,
  entryId?: string,
): Promise<{ success: boolean }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/add_contact',
      public_key: publicKey,
    };
    if (name) msg.name = name;
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ success: boolean }>(msg);
    return result;
  } catch {
    return { success: false };
  }
}

/**
 * Remove a contact
 */
export async function removeContact(
  hass: HomeAssistant,
  publicKey: string,
  entryId?: string,
): Promise<{ success: boolean }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/remove_contact',
      public_key: publicKey,
    };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<{ success: boolean }>(msg);
    return result;
  } catch {
    return { success: false };
  }
}

// ─── Unread Tracking ─────────────────────────────────────────────────────

/**
 * Backend response shape for ``meshcore_bbs/get_unread_counts``.
 *
 * An earlier change extended the WS payload from a single
 * ``unread`` map to ``{unread, last_read}``. The ``last_read`` map is
 * the per-entity message-ID cursor snapshotted at the most recent
 * ``mark_read`` call (or absent if the conversation has never been
 * marked read on this install). The anchor-driven open consumes
 * this map.
 *
 * Backwards-compatible: older clients that only read ``unread`` keep
 * working unchanged. Newer clients read both.
 */
export interface UnreadCountsResponse {
  unread: Record<string, number>;
  last_read: Record<string, string>;
}

/**
 * Fetch both unread counts and last-read cursors in one round-trip.
 *
 * Sibling helper to ``getUnreadCounts`` — the panel needs the
 * cursor map (for anchor-driven open) at the same time it needs the
 * unread counts (for sidebar badges), and the backend already returns
 * both fields in a single payload, so an extra WS call would be
 * wasteful. Existing callers of ``getUnreadCounts`` that only want
 * counts continue to work unchanged.
 */
export async function getUnreadAndLastRead(
  hass: HomeAssistant, entryId?: string,
): Promise<UnreadCountsResponse> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/get_unread_counts' };
    if (entryId) msg.entry_id = entryId;
    const result = await hass.callWS<Partial<UnreadCountsResponse>>(msg);
    return {
      unread: result.unread || {},
      last_read: result.last_read || {},
    };
  } catch { return { unread: {}, last_read: {} }; }
}

export async function getUnreadCounts(
  hass: HomeAssistant, entryId?: string,
): Promise<Record<string, number>> {
  const result = await getUnreadAndLastRead(hass, entryId);
  return result.unread;
}

export async function markConversationRead(
  hass: HomeAssistant, entityId: string, entryId?: string,
): Promise<{ success: boolean }> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/mark_conversation_read', entity_id: entityId };
    if (entryId) msg.entry_id = entryId;
    return await hass.callWS<{ success: boolean }>(msg);
  } catch { return { success: false }; }
}

// ─── Last-read anchor ─────────────────────────────────────────────────────

/**
 * Backend response shape for ``meshcore_bbs/get_messages_around``.
 *
 * Mirrors the backend ``ws_get_messages_around`` handler. The
 * window includes the anchor message itself; ``anchor_index`` is the
 * anchor's offset within ``messages``. ``has_more_before`` /
 * ``has_more_after`` drive the symmetric lazy-load triggers in
 * ``MessageStore.loadOlderMessages`` / ``loadNewerMessages``.
 *
 * Fallback: when the anchor isn't present in the conversation
 * (pruned / fresh install / entity rename), the backend returns the
 * newest ``before_limit + after_limit`` messages with
 * ``anchor_found: false`` and ``anchor_index: messages.length`` (panel
 * renders the divider at the bottom of the buffer).
 */
export interface MessagesAroundResponse {
  messages: StoredMessage[];
  anchor_index: number;
  has_more_before: boolean;
  has_more_after: boolean;
  anchor_found: boolean;
}

/**
 * Fetch a window of messages around an anchor message ID.
 *
 * Thin wrapper around ``meshcore_bbs/get_messages_around``. Used by
 * ``MessageStore.switchEntity(entityId, anchorId)`` to load the
 * "last-read window" — ``beforeLimit`` messages older than the anchor
 * + ``afterLimit`` messages newer than it, in a single round-trip.
 *
 * Defaults: 25 older + 50 newer. Both limits are passed as WS payload
 * keys (the schema is keyed via ``vol.Optional``, not positional).
 *
 * Mirrors ``markConversationRead`` shape (no try/catch swallow — the
 * caller decides how to handle a network failure; ``MessageStore``
 * surfaces it as ``this._error``). The intentional unswallowed reject
 * differs from helpers like ``getStoredMessages`` (which return a
 * fallback empty payload) because anchor-driven open is a UX-critical
 * path that must surface failures rather than silently render the
 * wrong (empty) window.
 */
export async function getMessagesAround(
  hass: HomeAssistant,
  entityId: string,
  anchorId: string,
  beforeLimit = 25,
  afterLimit = 50,
): Promise<MessagesAroundResponse> {
  return hass.callWS<MessagesAroundResponse>({
    type: 'meshcore_bbs/get_messages_around',
    entity_id: entityId,
    anchor_id: anchorId,
    before_limit: beforeLimit,
    after_limit: afterLimit,
  });
}

// ─── Identity Management ─────────────────────────────────────────────────

/**
 * Streaming-progress identity flow.
 *
 * The chat backend's ``ws_regenerate_identity`` / ``ws_import_identity``
 * handlers emit one ``event_message`` per step (generating →
 * importing → rebooting → reconnecting → reloading → verifying →
 * done) before terminating with ``send_result`` on success or
 * ``send_error`` on failure. The terminal success data rides on the
 * final ``done`` event because ``home-assistant-js-websocket``'s
 * ``subscribeMessage`` promise resolves to the unsubscribe handle only
 * and discards ``send_result`` payloads.
 *
 * The wrapper translates the wire shapes into a typed
 * ``IdentityFlowEvent`` enum so the modal component doesn't have to
 * touch transport details.
 */

export type IdentityFlowStep =
  | 'generating'
  | 'importing'
  | 'rebooting'
  | 'reconnecting'
  | 'reloading'
  | 'verifying'
  | 'done';

export interface IdentityFlowResult {
  success: true;
  old_pubkey: string;
  new_pubkey: string;
  warning?: string;
}

export interface IdentityFlowError {
  success: false;
  /** WS error code from the backend, e.g. ``import_rejected`` or ``verify_failed``. */
  code: string;
  /** Human-readable error message from the backend. */
  message: string;
}

export type IdentityFlowEvent =
  | { type: 'progress'; step: Exclude<IdentityFlowStep, 'done'> }
  | { type: 'result'; data: IdentityFlowResult }
  | { type: 'error'; data: IdentityFlowError };

/** Raw event-message payload shape pushed by the backend over the WS subscription. */
interface IdentityFlowWireEvent {
  step: IdentityFlowStep;
  success?: boolean;
  old_pubkey?: string;
  new_pubkey?: string;
  warning?: string;
}

/**
 * Subscribe to a streaming identity-change WS handler.
 *
 * Returns an ``unsubscribe`` function (the backend self-terminates so
 * calling it is normally a no-op; included for completeness if the
 * caller wants to abandon the flow early) and a ``done`` Promise that
 * resolves with either the typed ``IdentityFlowResult`` (success) or
 * the typed ``IdentityFlowError`` (failure). The Promise never
 * rejects — caller dispatches on ``data.success`` instead.
 */
export function subscribeIdentityChange(
  hass: HomeAssistant,
  type: 'meshcore_bbs/regenerate_identity' | 'meshcore_bbs/import_identity',
  payload: Record<string, unknown>,
  onEvent: (e: IdentityFlowEvent) => void,
): {
  unsubscribe: () => void;
  done: Promise<IdentityFlowResult | IdentityFlowError>;
} {
  let unsubFn: (() => void) | null = null;
  let resolveDone!: (v: IdentityFlowResult | IdentityFlowError) => void;
  const done = new Promise<IdentityFlowResult | IdentityFlowError>((res) => {
    resolveDone = res;
  });

  // Default outcome if the subscription terminates cleanly without a
  // ``done`` event ever arriving — should not happen in practice but
  // defends against a backend that closes the request before the
  // terminal event lands. Treated as a verify-failed error so the UI
  // surfaces something rather than hanging.
  let terminal: IdentityFlowResult | IdentityFlowError = {
    success: false,
    code: 'unknown',
    message: 'Identity flow terminated without a result event.',
  };

  const subscribePromise = hass.connection.subscribeMessage<IdentityFlowWireEvent>(
    (msg) => {
      if (msg.step === 'done' && msg.success && msg.old_pubkey && msg.new_pubkey) {
        const result: IdentityFlowResult = {
          success: true,
          old_pubkey: msg.old_pubkey,
          new_pubkey: msg.new_pubkey,
          warning: msg.warning,
        };
        terminal = result;
        onEvent({ type: 'result', data: result });
      } else if (msg.step !== 'done') {
        onEvent({ type: 'progress', step: msg.step });
      }
    },
    { type, ...payload },
  );

  subscribePromise
    .then((unsub) => {
      unsubFn = unsub;
      // Backend self-terminated with send_result — the typed
      // ``terminal`` value was already populated by the ``done`` event.
      resolveDone(terminal);
    })
    .catch((err: { code?: string; message?: string }) => {
      const errorData: IdentityFlowError = {
        success: false,
        code: err.code || 'error',
        message: err.message || 'Identity flow failed.',
      };
      onEvent({ type: 'error', data: errorData });
      resolveDone(errorData);
    });

  return {
    unsubscribe: () => {
      if (unsubFn) {
        unsubFn();
      }
    },
    done,
  };
}

// ─── Location Source ─────────────────────────────────────────────────────

export async function setLocationSource(
  hass: HomeAssistant, source: string, entryId?: string,
): Promise<{ success: boolean }> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/set_location_source', source };
    if (entryId) msg.entry_id = entryId;
    return await hass.callWS<{ success: boolean }>(msg);
  } catch { return { success: false }; }
}

// ─── Paginated Contacts & Node Counts ───────────────────────────────

export type PrimaryCategory = 'all' | 'added' | 'discovered';

export interface TypeCounts {
  clients: number;
  repeaters: number;
  room_servers: number;
  sensors: number;
}

export interface NodeCounts {
  all: number;
  added: number;
  discovered: number;
}

export interface PaginatedContactsResponse {
  contacts: Contact[];
  total: number;
  counts: TypeCounts;
}

export async function getContactsPaginated(
  hass: HomeAssistant,
  category: PrimaryCategory = 'all',
  options: {
    nodeType?: number;
    search?: string;
    limit?: number;
    offset?: number;
    entryId?: string;
    sortBy?: 'last_heard' | 'name' | 'prefix' | 'distance';
  } = {},
): Promise<PaginatedContactsResponse> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/get_contacts_paginated',
      category,
      limit: options.limit ?? 50,
      offset: options.offset ?? 0,
    };
    if (options.nodeType !== undefined) msg.node_type = options.nodeType;
    if (options.search) msg.search = options.search;
    if (options.entryId) msg.entry_id = options.entryId;
    if (options.sortBy) msg.sort_by = options.sortBy;
    return await hass.callWS<PaginatedContactsResponse>(msg);
  } catch {
    return { contacts: [], total: 0, counts: { clients: 0, repeaters: 0, room_servers: 0, sensors: 0 } };
  }
}

export async function clearDiscoveredContacts(
  hass: HomeAssistant,
  daysThreshold?: number,
  entryId?: string,
): Promise<{ removed: number }> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/clear_discovered_contacts' };
    if (daysThreshold !== undefined) msg.days_threshold = daysThreshold;
    if (entryId) msg.entry_id = entryId;
    return await hass.callWS<{ removed: number }>(msg);
  } catch {
    return { removed: 0 };
  }
}

export async function getNodeCounts(
  hass: HomeAssistant,
  entryId?: string,
): Promise<NodeCounts> {
  try {
    const msg: Record<string, unknown> = { type: 'meshcore_bbs/get_node_counts' };
    if (entryId) msg.entry_id = entryId;
    return await hass.callWS<NodeCounts>(msg);
  } catch {
    return { all: 0, added: 0, discovered: 0 };
  }
}

// ─── Message Search ──────────────────────────────────────────────────────

export interface SearchResult {
  id: string;
  sender: string;
  text: string;
  timestamp: string;
  entity_id: string;
  conversation_name: string;
}

export async function searchStoredMessages(
  hass: HomeAssistant,
  query: string,
  entityId?: string,
  fromDate?: string,
  toDate?: string,
  limit = 100,
): Promise<{ results: SearchResult[]; count: number }> {
  try {
    const msg: Record<string, unknown> = {
      type: 'meshcore_bbs/search_stored_messages',
      query,
      limit,
    };
    if (entityId) msg.entity_id = entityId;
    if (fromDate) msg.from_date = fromDate;
    if (toDate) msg.to_date = toDate;
    const result = await hass.callWS<{ results: SearchResult[] }>(msg);
    return { results: result.results || [], count: (result.results || []).length };
  } catch {
    return { results: [], count: 0 };
  }
}

// ─── Built-in BBS ───────────────────────────────────────────────────────
// Mutations require an HA administrator; errors propagate as the native
// hass.callWS rejection ({ code, message }) so callers can show them.

export function getBbs(hass: HomeAssistant): Promise<BbsSnapshot> {
  return hass.callWS<BbsSnapshot>({ type: 'meshcore_bbs/bbs_get' });
}

export function bbsUserOp(
  hass: HomeAssistant,
  op: BbsUserOp,
  pubkey: string,
  name = '',
): Promise<{ message: string }> {
  return hass.callWS<{ message: string }>({ type: 'meshcore_bbs/bbs_user', op, pubkey, name });
}

export function bbsRequestOp(
  hass: HomeAssistant,
  op: 'approve' | 'reject',
  pubkey: string,
  name = '',
): Promise<{ message: string }> {
  return hass.callWS<{ message: string }>({ type: 'meshcore_bbs/bbs_request', op, pubkey, name });
}

export function setBbsSettings(
  hass: HomeAssistant,
  settings: Partial<BbsSettings>,
): Promise<{ settings: BbsSettings }> {
  return hass.callWS<{ settings: BbsSettings }>({ type: 'meshcore_bbs/bbs_settings', settings });
}

export function setBbsMenus(
  hass: HomeAssistant,
  menus: BbsMenu[],
  dryRun = false,
): Promise<{ errors: string[] }> {
  return hass.callWS<{ errors: string[] }>({
    type: 'meshcore_bbs/bbs_menus',
    menus,
    dry_run: dryRun,
  });
}

export function deleteBbsPost(hass: HomeAssistant, postId: number): Promise<{ success: boolean }> {
  return hass.callWS<{ success: boolean }>({ type: 'meshcore_bbs/bbs_delete_post', post_id: postId });
}

export function importBbsDump(
  hass: HomeAssistant,
  sql: string,
  dryRun: boolean,
): Promise<{ summary: BbsImportSummary; imported: boolean }> {
  return hass.callWS<{ summary: BbsImportSummary; imported: boolean }>({
    type: 'meshcore_bbs/bbs_import',
    sql,
    dry_run: dryRun,
  });
}

// ─── Contact direct-message route ───────────────────────────────────────

export interface ContactRouteResult {
  out_path: string;
  out_path_len: number;
  path_hash_mode: number;
}

/**
 * Route a contact's direct messages through `repeaters` (public keys or
 * prefixes, in order), or reset it to flood with `reset` / an empty list.
 * Admin-only; rejects with the native `{ code, message }` on failure.
 */
export function setContactRoute(
  hass: HomeAssistant,
  pubkeyPrefix: string,
  repeaters: string[],
  options: { reset?: boolean; entryId?: string } = {},
): Promise<ContactRouteResult> {
  const msg: Record<string, unknown> = {
    type: 'meshcore_bbs/set_contact_route',
    pubkey_prefix: pubkeyPrefix,
    repeaters,
    reset: options.reset ?? false,
  };
  if (options.entryId) msg.entry_id = options.entryId;
  return hass.callWS<ContactRouteResult>(msg);
}

// ─── Contact telemetry ─────────────────────────────────────────────────

/** One decoded Cayenne LPP value, e.g. {channel: 1, type: 'voltage', value: 4.1}. */
export interface LppValue {
  channel: number;
  type: string;
  value: number | Record<string, number> | number[];
}

export interface TelemetryResult {
  pubkey_prefix: string;
  lpp: LppValue[];
  elapsed_ms: number;
  received_at: number;
}

/**
 * Ask a contact for its telemetry (same request as the companion app).
 * Admin-only; rejects with `{ code, message }` — `no_response` when the
 * contact did not answer or has not granted telemetry access.
 */
export function requestTelemetry(
  hass: HomeAssistant,
  pubkeyPrefix: string,
  entryId?: string,
): Promise<TelemetryResult> {
  const msg: Record<string, unknown> = {
    type: 'meshcore_bbs/request_telemetry',
    pubkey_prefix: pubkeyPrefix,
  };
  if (entryId) msg.entry_id = entryId;
  return hass.callWS<TelemetryResult>(msg);
}

// ─── Channel bot ─────────────────────────────────────────────────────────

export type BotMatch = 'exact' | 'starts_with' | 'contains';
export type BotAction = 'route_reply' | 'path_names' | 'pong';

export interface BotRule {
  trigger: string;
  match: BotMatch;
  action: BotAction;
  enabled: boolean;
}

export interface BotConfig {
  enabled: boolean;
  cooldown: number;
  channels: Record<string, { name: string; rules: BotRule[] }>;
  /** Radio the bot runs on; "" = the BBS radio. */
  radio_entry_id?: string;
}

export function getBotConfig(hass: HomeAssistant): Promise<BotConfig> {
  return hass.callWS<BotConfig>({ type: 'meshcore_bbs/bot_get' });
}

/** Replace the bot configuration (admin-only). */
export function setBotConfig(hass: HomeAssistant, config: BotConfig): Promise<BotConfig> {
  return hass.callWS<BotConfig>({ type: 'meshcore_bbs/bot_set', config });
}

// ─── Radio connection (disable / enable the upstream entry) ───────────────

export interface RadioEntry {
  entry_id: string;
  title: string;
  connection_type: string; // 'ble' | 'usb' | 'tcp' | 'unknown'
  disabled: boolean;
  /** Set by set_radio_enabled when the BlueZ block/unblock failed. */
  bluetooth_error?: string | null;
}

/** All MeshCore radios, including disabled (disconnected) ones. */
export async function getRadioEntries(hass: HomeAssistant): Promise<RadioEntry[]> {
  try {
    const result = await hass.callWS<{ radios: RadioEntry[] }>({ type: 'meshcore_bbs/radio_entries' });
    return result.radios || [];
  } catch {
    return [];
  }
}

/** Disconnect (disable) or reconnect (enable) a radio's MeshCore entry. */
export function setRadioEnabled(hass: HomeAssistant, entryId: string, enabled: boolean): Promise<RadioEntry> {
  return hass.callWS<RadioEntry>({ type: 'meshcore_bbs/set_radio_enabled', entry_id: entryId, enabled });
}

/** Reload an enabled radio whose link dropped. */
export function reloadRadio(hass: HomeAssistant, entryId: string): Promise<{ reloaded: boolean }> {
  return hass.callWS<{ reloaded: boolean }>({ type: 'meshcore_bbs/reload_radio', entry_id: entryId });
}

// ─── Panel preferences ─────────────────────────────────────────────────

export interface PanelPrefs {
  /** Channels show no unread count and open at the newest message. */
  ignore_channel_unread: boolean;
  /** Resend a direct message in flood when its direct route got no ACK. */
  dm_flood_retry: boolean;
}

export function getPrefs(hass: HomeAssistant): Promise<PanelPrefs> {
  return hass.callWS<PanelPrefs>({ type: 'meshcore_bbs/prefs_get' });
}

export function setPrefs(hass: HomeAssistant, prefs: Partial<PanelPrefs>): Promise<PanelPrefs> {
  return hass.callWS<PanelPrefs>({ type: 'meshcore_bbs/prefs_set', prefs });
}
