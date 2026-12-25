// MCP over Streamable HTTP, stateless and with JSON responses only (no SSE), as a Convex HTTP
// action requires.
//
// The server speaks both protocol generations ("dual-era"):
// - Legacy (2024-11-05 to 2025-11-25): handshake with `initialize`, then the
//   `MCP-Protocol-Version` header. We hand out no session id; every request stands on its
//   own, which the specification explicitly allows.
// - Modern (2026-07-28): no handshake; every request carries version and client capabilities
//   in `params._meta`, mirrored in the headers `MCP-Protocol-Version`, `Mcp-Method`,
//   `Mcp-Name`. `server/discover` is mandatory.
//
// The caller checks authentication (the agent's bearer key) beforehand; `handleMcpHttp` only
// receives the verified agent.
//
// Sources: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
//          https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
//          https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning

import { checkToolArguments, isToolName, TOOLS, type ToolArgs, type ToolDefinition, type ToolName } from './tools';

export const MODERN_VERSIONS = ['2026-07-28'] as const;
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const SUPPORTED_VERSIONS: readonly string[] = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];

export const SERVER_NAME = 'selfbound';
/** One valid chart per type, shown to agents in the instructions; a test draws each of them (app/test/charts.test.ts). */
export const CHART_EXAMPLES = [
  '{"type":"line","title":"Done per day","x":["Mon","Tue","Wed"],"series":[{"name":"Done","values":[3,5,4]}]}',
  '{"type":"area","stack":"stacked","x":["W1","W2"],"series":[{"name":"Bugs","values":[2,3]},{"name":"Features","values":[4,1]}]}',
  '{"type":"bar","orientation":"horizontal","categories":["Alpha","Beta"],"series":[{"name":"Open","values":[9,4]}]}',
  '{"type":"heatmap","rows":["Mon","Tue"],"columns":["AM","PM"],"values":[[1,4],[0,2]]}',
  '{"type":"stat","items":[{"label":"Done","value":"42","delta":"+8","trend":[1,3,2,5]},{"label":"Open","value":"17"}]}',
];

export const INSTRUCTIONS = [
  'This Selfbound instance is a single-owner issue tracker.',
  'Use these tools to find, read and manage issues across its teams: search_issues and list_issues to find work, get_issue for details with comments, relations and pull requests, create_issues / update_issue / set_status / move_issues / add_comment to make changes, add_relations / remove_relations to link issues (related, blocks, blocked_by, duplicate_of; use them instead of a comment like "related to ACME-12"), upload_image to put screenshots into texts, and get_current_sprint for the sprint that spans all teams.',
  'Identifiers look like "ACME-106" (team key + number). Teams are referenced by key, labels, projects and statuses by name; call list_teams, list_labels, list_projects or list_statuses to look up valid values. Each team has its own workflow statuses. An issue can name the model an agent should use (`model`, `effectiveModel` with its source); list_models lists the valid models, efforts and speeds.',
  'There is a single user (the owner) and no assignee field: the "assigned" filter means all open issues outside triage in teams that are not dormant and not knowledge-only.',
  'Teams can also have a knowledge area (list_teams field `wiki`): pages in a tree with Markdown text, topics and sources. Use search_articles, list_articles and get_article to read it, create_article and update_article (`append` to add findings) to write; search first to avoid duplicates.',
  'Teams can have a roadmap (get_roadmap, update_roadmap): its projects are the columns in order (create_project, update_project with goal, "ready when", a period like "2027-Q1" and position), the labels of one label group are the categories (create_label, update_label with group, exclusive and position), and each status shows as a stage (done, testing, progress, planned, tentative or hidden). Only issues marked `public` (update_issue, create_issues) appear in the roadmap\'s image export, with their publicTitle, publicSummary (two or three sentences for players) and publicImage; never the description, comments or identifier, so write those public texts for outsiders.',
  'Teams can also enable two independent acceptance areas (list_teams fields `decisions` and `testing`, toggled with update_team_features): Decisions (list_decisions, get_decision, create_decision, update_decision, resolve_decision, reopen_decision) to collect open design/product questions with concrete options, Markdown context and screenshots so the owner can decide with one tap and you read back the outcome; and Testing protocol, which walks the owner through all `in_review` issues of the team with optional structured `testSteps` and `testingNotes` (set via create_issues or update_issue), screenshots and quick verdicts (Approved → done, Needs rework → todo with a `[!WARNING] Needs rework (Testing protocol)` comment).',
  'Descriptions, comments and knowledge pages are Markdown, and two visual blocks are plain Markdown too (no extra tool). Info panel: a quote whose first line is "> [!INFO] Optional title" (kinds INFO, NOTE, SUCCESS, WARNING, ERROR, AGENT; the GitHub alert names TIP, IMPORTANT and CAUTION work too), the content on the following "> " lines. Chart: a fenced code block with the language `chart` that holds one JSON object; "title", "subtitle", "note" and "unit" are optional for every type. Valid examples (the JSON between the fences): ' +
    CHART_EXAMPLES.join(' ') +
    ' Line and area charts take "x" (labels, or numbers in increasing order); area and bar also take "stack":"stacked"|"percent"; bar takes "orientation":"horizontal". Every series needs one value per x or category (at most 8 series, no negative values in bars). Invalid JSON is not rejected on save, the reader sees an error instead of the chart.',
  'Issue descriptions have two layers: on top a short summary for the owner in plain words (goal, state, what they need to know; a few sentences or bullets), below it one "> [!AGENT]" panel, shown collapsed in the app, with the details for agents (acceptance criteria, affected files, technical notes, test steps). Keep that split when you edit a description; a short issue needs no AGENT panel.',
  'Images: call upload_image first (base64 or data URL plus a file name; compress screenshots to WebP or JPEG, ideally under 300 KB), then paste the returned Markdown line into a comment (add_comment) or description (update_issue, create_issues). Images stay private to Selfbound; unused uploads are deleted after 7 days.',
  'Always pass a fresh requestId to create_issues, add_comment, add_relations, create_article, update_article, create_project, create_label and create_decision; retrying with the same requestId is safe. Business errors come back as tool results with isError and a plain explanation.',
].join(' ');

// JSON-RPC and MCP error codes
export const ERR = {
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  HEADER_MISMATCH: -32020,
  UNSUPPORTED_VERSION: -32022,
} as const;
/** Application-defined code outside the reserved range (−32768 … −32000). */
export const ERR_UNAUTHORIZED = -31001;

export interface McpHttpRequest {
  method: string;
  headers: Headers | Record<string, string | string[] | undefined>;
  /** Raw body text, or a lazy reader invoked only after auth and header checks pass. */
  body: string | (() => Promise<string>);
}

export interface McpHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string | null;
}

export interface McpAgent {
  id: string;
  name: string;
}

export interface McpDeps {
  /** The already verified agent (bearer key). */
  agent: McpAgent;
  serverVersion: string;
  /**
   * Runs a tool with checked, normalized arguments. The return value goes to the agent as
   * JSON text and `structuredContent`. Throw business errors as `ToolError`; they appear as
   * a result with `isError: true`.
   */
  callTool<N extends ToolName>(name: N, args: ToolArgs[N], ctx: { agent: McpAgent }): Promise<unknown>;
  /** Allowed `Origin` headers (browsers). Without a list every request with `Origin` is rejected. */
  allowedOrigins?: readonly string[];
  /** For unexpected errors from `callTool` (logging). */
  onError?: (error: unknown, tool: string) => void;
  /**
   * A `tools/call` that already fails validation (unknown tool, invalid arguments) and so
   * never reaches `callTool`. For the rate limit: such calls count too.
   */
  onRejectedCall?: (tool: string) => Promise<void>;
  /** Tests only: a different tool list. */
  tools?: readonly ToolDefinition[];
}

/** Business error of a tool: becomes `isError: true` with a plain message. */
export class ToolError extends Error {
  readonly data?: unknown;
  constructor(message: string, data?: unknown) {
    super(message);
    this.name = 'ToolError';
    this.data = data;
  }
}

// Room for a 5 MB image as base64 (upload_image); only authenticated agents get this far.
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

class BodyTooLargeError extends Error {
  constructor() {
    super(`Request body too large (max ${MAX_BODY_BYTES} bytes)`);
  }
}

/**
 * Cache hints, mandatory on `server/discover` and `tools/list` since 2026-07-28
 * (`CacheableResult`: `ttlMs` integer ≥ 0, `cacheScope` "public" or "private"). Both results
 * are the same for all agents and only change with a deploy: public, and short so that new
 * tools show up soon after a rollout.
 * Source: https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching
 */
export const CACHE_HINTS = { ttlMs: 60_000, cacheScope: 'public' } as const;

type Id = string | number;
type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

function headerGetter(headers: McpHttpRequest['headers']) {
  if (headers instanceof Headers) return (name: string) => headers.get(name) ?? undefined;
  const lower = new Map<string, string>();
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined) lower.set(k.toLowerCase(), Array.isArray(v) ? v.join(', ') : v);
  }
  return (name: string) => lower.get(name.toLowerCase());
}

function json(status: number, payload: unknown, extra: Record<string, string> = {}): McpHttpResponse {
  return {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
    body: JSON.stringify(payload),
  };
}

function rpcError(status: number, id: Id | null, code: number, message: string, data?: unknown): McpHttpResponse {
  const error: Json = { code, message };
  if (data !== undefined) error.data = data;
  return json(status, { jsonrpc: '2.0', id, error });
}

/**
 * 401 without `WWW-Authenticate` (agent keys): clients then report the error instead of
 * starting an OAuth flow. Never reads or parses an unauthenticated request body.
 */
export function unauthorizedResponse(message = 'Missing, invalid or revoked API key.'): McpHttpResponse {
  return rpcError(401, null, ERR_UNAUTHORIZED, message);
}

/**
 * 401 for connectors (OAuth): with `WWW-Authenticate: Bearer resource_metadata=…`, which makes
 * claude.ai and ChatGPT start the sign-in or refresh their token.
 */
export function oauthUnauthorizedResponse(wwwAuthenticate: string): McpHttpResponse {
  const response = unauthorizedResponse('Missing, invalid or expired access token.');
  return { ...response, headers: { ...response.headers, 'WWW-Authenticate': wwwAuthenticate } };
}

/** Reads the bearer key from `Authorization`, else `undefined`. */
export function bearerToken(headers: McpHttpRequest['headers']): string | undefined {
  const value = headerGetter(headers)('authorization');
  const match = value ? /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(value) : null;
  return match?.[1];
}

async function readFetchBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<string> {
  if (request.method.toUpperCase() !== 'POST') return '';
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    void request.body?.cancel();
    throw new BodyTooLargeError();
  }
  const reader = request.body?.getReader();
  if (!reader) {
    const text = await request.text();
    if (text.length > maxBytes || (text.length * 3 > maxBytes && new TextEncoder().encode(text).byteLength > maxBytes)) {
      throw new BodyTooLargeError();
    }
    return text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
    total += bytes.byteLength;
    if (total > maxBytes) {
      void reader.cancel();
      throw new BodyTooLargeError();
    }
    chunks.push(bytes);
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}

/** For the Convex HTTP action: `Request` → `McpHttpRequest` with a lazy, size-capped body reader. */
export function fromFetchRequest(request: Request): McpHttpRequest {
  return { method: request.method, headers: request.headers, body: () => readFetchBody(request) };
}

/** For the Convex HTTP action: `McpHttpResponse` → `Response`. */
export function toFetchResponse(response: McpHttpResponse): Response {
  return new Response(response.body, { status: response.status, headers: response.headers });
}

/** Decodes `=?base64?…?=` from `Mcp-Name`/`Mcp-Param-*`. */
function decodeHeaderValue(value: string): string | undefined {
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(value);
  if (!m) return value;
  try {
    const bytes = Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function toolResultFromValue(value: unknown): Json {
  const structured = isObj(value) ? value : { result: value ?? null };
  return { content: [{ type: 'text', text: JSON.stringify(value ?? null) }], structuredContent: structured };
}

function toolErrorResult(message: string, data?: unknown): Json {
  const text = data === undefined ? message : `${message}\n${JSON.stringify(data)}`;
  return { content: [{ type: 'text', text }], isError: true };
}

async function callTool(params: Json, deps: McpDeps): Promise<{ result?: Json; error?: [number, string] }> {
  const name = params.name;
  const rejected = async () => {
    try {
      await deps.onRejectedCall?.(typeof name === 'string' ? name : '');
    } catch (error) {
      deps.onError?.(error, typeof name === 'string' ? name : '');
    }
  };
  if (typeof name !== 'string' || name === '') {
    await rejected();
    return { error: [ERR.INVALID_PARAMS, 'params.name must be a tool name'] };
  }
  const tools = deps.tools ?? TOOLS;
  if (!isToolName(name) || !tools.some((t) => t.name === name)) {
    await rejected();
    return { error: [ERR.INVALID_PARAMS, `Unknown tool: ${name}. Call tools/list for the available tools.`] };
  }
  const args = params.arguments;
  if (args !== undefined && args !== null && !isObj(args)) {
    await rejected();
    return { error: [ERR.INVALID_PARAMS, 'params.arguments must be an object'] };
  }
  const checked = checkToolArguments(name, args ?? {});
  if (!checked.ok) {
    await rejected();
    // Per the specification invalid arguments are a tool error, so the model can correct itself.
    return { result: toolErrorResult(`Invalid arguments for ${name}:\n- ${checked.errors.join('\n- ')}`) };
  }
  try {
    const value = await deps.callTool(name, checked.value, { agent: deps.agent });
    return { result: toolResultFromValue(value) };
  } catch (error) {
    if (error instanceof ToolError) return { result: toolErrorResult(error.message, error.data) };
    deps.onError?.(error, name);
    return {
      result: toolErrorResult(
        `Internal error in ${name}. The change was not applied or was rolled back; retrying with the same requestId is safe.`,
      ),
    };
  }
}

function initializeResult(version: string, deps: McpDeps): Json {
  return {
    protocolVersion: version,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: SERVER_NAME, title: 'Selfbound', version: deps.serverVersion },
    instructions: INSTRUCTIONS,
  };
}

/**
 * Handles an HTTP request to the MCP endpoint.
 * Always answers with JSON or without a body (202/405), never with SSE.
 */
export async function handleMcpHttp(request: McpHttpRequest, deps: McpDeps): Promise<McpHttpResponse> {
  const header = headerGetter(request.headers);

  if (request.method.toUpperCase() !== 'POST') {
    // GET (SSE stream) and DELETE (end session) are not supported here.
    return { status: 405, headers: { Allow: 'POST' }, body: null };
  }

  const origin = header('origin');
  if (origin !== undefined && !(deps.allowedOrigins ?? []).includes(origin)) {
    return rpcError(403, null, ERR.INVALID_REQUEST, `Origin not allowed: ${origin}`);
  }

  const declared = Number(header('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return rpcError(413, null, ERR.INVALID_REQUEST, `Request body too large (max ${MAX_BODY_BYTES} bytes)`);
  }

  let rawBody: string;
  if (typeof request.body === 'function') {
    try {
      rawBody = await request.body();
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        return rpcError(413, null, ERR.INVALID_REQUEST, error.message);
      }
      throw error;
    }
  } else {
    rawBody = request.body;
  }

  if (
    rawBody.length > MAX_BODY_BYTES ||
    (rawBody.length * 3 > MAX_BODY_BYTES && new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES)
  ) {
    return rpcError(413, null, ERR.INVALID_REQUEST, `Request body too large (max ${MAX_BODY_BYTES} bytes)`);
  }

  // Content-Type and Accept are handled leniently on purpose: we always answer with
  // application/json, which every client understands per the specification.
  let message: unknown;
  try {
    message = JSON.parse(rawBody);
  } catch {
    return rpcError(400, null, ERR.PARSE, 'Parse error: body is not valid JSON');
  }
  if (Array.isArray(message)) {
    return rpcError(400, null, ERR.INVALID_REQUEST, 'Batch requests are not supported; send one JSON-RPC message per POST');
  }
  if (!isObj(message) || message.jsonrpc !== '2.0') {
    return rpcError(400, null, ERR.INVALID_REQUEST, 'Invalid Request: expected a JSON-RPC 2.0 object');
  }

  const hasId = 'id' in message && message.id !== undefined;
  const method = message.method;

  // Client responses (to server requests, which never happen here): accept.
  if (method === undefined && hasId && ('result' in message || 'error' in message)) {
    return { status: 202, headers: {}, body: null };
  }
  if (typeof method !== 'string') {
    return rpcError(400, null, ERR.INVALID_REQUEST, 'Invalid Request: method must be a string');
  }
  // Notifications (no id): accept, nothing to do.
  if (!hasId) return { status: 202, headers: {}, body: null };

  const id = message.id;
  if (typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) {
    return rpcError(400, null, ERR.INVALID_REQUEST, 'Invalid Request: id must be a string or number');
  }
  const params = message.params === undefined ? {} : message.params;
  if (!isObj(params)) return rpcError(400, id, ERR.INVALID_PARAMS, 'params must be an object');

  const meta = isObj(params._meta) ? params._meta : undefined;
  const modernVersion = meta?.['io.modelcontextprotocol/protocolVersion'];
  const headerVersion = header('mcp-protocol-version');

  // ---- Legacy-Handshake
  if (method === 'initialize') {
    const requested = params.protocolVersion;
    if (typeof requested !== 'string') {
      return rpcError(200, id, ERR.INVALID_PARAMS, 'initialize: params.protocolVersion must be a string');
    }
    const version = (LEGACY_VERSIONS as readonly string[]).includes(requested) ? requested : LEGACY_VERSIONS[0];
    return json(200, { jsonrpc: '2.0', id, result: initializeResult(version, deps) });
  }

  // ---- Modern: version per request
  if (modernVersion !== undefined) {
    if (typeof modernVersion !== 'string' || !(MODERN_VERSIONS as readonly string[]).includes(modernVersion)) {
      return rpcError(400, id, ERR.UNSUPPORTED_VERSION, 'Unsupported protocol version', {
        supported: SUPPORTED_VERSIONS,
        requested: modernVersion,
      });
    }
    if (headerVersion !== modernVersion) {
      return rpcError(
        400,
        id,
        ERR.HEADER_MISMATCH,
        `Header mismatch: MCP-Protocol-Version header ${JSON.stringify(headerVersion ?? null)} does not match body value ${JSON.stringify(modernVersion)}`,
      );
    }
    const headerMethod = header('mcp-method');
    if (headerMethod !== method) {
      return rpcError(
        400,
        id,
        ERR.HEADER_MISMATCH,
        `Header mismatch: Mcp-Method header ${JSON.stringify(headerMethod ?? null)} does not match body value ${JSON.stringify(method)}`,
      );
    }
    if (method === 'tools/call') {
      const rawName = header('mcp-name');
      const headerName = rawName === undefined ? undefined : decodeHeaderValue(rawName);
      if (headerName !== params.name) {
        return rpcError(
          400,
          id,
          ERR.HEADER_MISMATCH,
          `Header mismatch: Mcp-Name header ${JSON.stringify(headerName ?? null)} does not match body value ${JSON.stringify(params.name ?? null)}`,
        );
      }
    }
    if (!isObj(meta?.['io.modelcontextprotocol/clientCapabilities'])) {
      return rpcError(400, id, ERR.INVALID_PARAMS, 'params._meta["io.modelcontextprotocol/clientCapabilities"] is required');
    }
    const complete = (result: Json) =>
      json(200, {
        jsonrpc: '2.0',
        id,
        result: {
          resultType: 'complete',
          ...result,
          _meta: { 'io.modelcontextprotocol/serverInfo': { name: SERVER_NAME, version: deps.serverVersion } },
        },
      });
    switch (method) {
      case 'server/discover':
        return complete({
          supportedVersions: [...MODERN_VERSIONS],
          capabilities: { tools: { listChanged: false } },
          instructions: INSTRUCTIONS,
          ...CACHE_HINTS,
        });
      case 'ping':
        return complete({});
      case 'tools/list':
        return complete({ tools: deps.tools ?? TOOLS, ...CACHE_HINTS });
      case 'tools/call': {
        const outcome = await callTool(params, deps);
        if (outcome.error) return rpcError(200, id, outcome.error[0], outcome.error[1]);
        return complete(outcome.result!);
      }
      default:
        return rpcError(404, id, ERR.METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }

  // ---- Legacy after the handshake
  if (headerVersion !== undefined && !(LEGACY_VERSIONS as readonly string[]).includes(headerVersion)) {
    if ((MODERN_VERSIONS as readonly string[]).includes(headerVersion)) {
      return rpcError(
        400,
        id,
        ERR.INVALID_PARAMS,
        `MCP-Protocol-Version ${headerVersion} requires params._meta["io.modelcontextprotocol/protocolVersion"]`,
      );
    }
    return rpcError(400, id, ERR.UNSUPPORTED_VERSION, 'Unsupported protocol version', {
      supported: SUPPORTED_VERSIONS,
      requested: headerVersion,
    });
  }
  // Without the header the specification assumes 2025-03-26. For the methods here all
  // legacy versions behave the same.
  switch (method) {
    case 'ping':
      return json(200, { jsonrpc: '2.0', id, result: {} });
    case 'tools/list':
      return json(200, { jsonrpc: '2.0', id, result: { tools: deps.tools ?? TOOLS } });
    case 'tools/call': {
      const outcome = await callTool(params, deps);
      if (outcome.error) return rpcError(200, id, outcome.error[0], outcome.error[1]);
      return json(200, { jsonrpc: '2.0', id, result: outcome.result });
    }
    default:
      return rpcError(200, id, ERR.METHOD_NOT_FOUND, `Method not found: ${method}`);
  }
}
