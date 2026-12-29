// shared/src/action-rules.ts
var SHELL_TOOLS = /* @__PURE__ */ new Set(["Bash", "PowerShell", "Monitor"]);
var WRITE_TOOLS = /* @__PURE__ */ new Set(["Edit", "Write"]);
var PRIVATE_KEY = /(?:^|[/:])id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$|(?:^|[/:])\.ssh\/(?:id_[^/]+(?<!\.pub)|[^/]+\.pem)$/;
var CLOUD_CREDENTIALS = /(?:^|[/:])(?:\.aws\/credentials|\.kube\/config|\.azure\/(?:accessTokens|msal_token_cache)\.\w+|gcloud\/(?:application_default_credentials\.json|(?:credentials|access_tokens)\.db))$/;
var ENV_FILE = /(?:^|[/:])\.env(?!.*\.(?:example|sample|template|dist|ts)$)(?:\.[\w.-]+)?$/;
var GOVERNOR_FILE = /(?:^|\/)\.governor(?:\/|$)|(?:^|\/)\.(?:claude|codex|cursor)\/plugins\/(?:.*\/)?nakodax(?:-governor)?(?:\/|$)/;
var HOME_ROOT_OR_GIT = /^(?:\/|(?:~|\$HOME|\$\{HOME\}|\/root|\/(?:Users|home)\/[^/]+)\/?)\*?$|(?:^|\/)\.git(?:\/\*?)?$/;
var DOWNLOAD = /^(?:curl|wget)\s/;
var RUNS_INPUT = /^(?:(?:ba|z|da|k)?sh(?:\s+-[a-z]*s(?:\s.*)?|(?:\s+-[abd-z]*)*)|(?:python3?|perl|ruby|node)(?:\s+-)?)\s*$/;
var GIT_PUSH = /^git(?:\s+-[Cc]\s+\S+|\s+-(?![Cc]\s)\S+)*\s+push(?=\s|$)/;
var PLUGIN_OFF = /^(?:claude|codex)\s+plugins?\s+(?:disable|uninstall|remove)\s(?:.*\s)?nakodax-governor(?=[@\s]|$)/;
var DESTROYS = [
  /^(?:terraform|tofu)(?:\s+-\S+)*\s+(?:destroy(?=\s|$)|apply\s(?:.*\s)?--?destroy(?=\s|$))/,
  /^dropdb\s/,
  /^kubectl\s(?:.*\s)?delete\s+(?:ns|namespaces?)[\s/]/,
  /^(?:psql|mysql|mariadb)\s.*%drop%/
];
var PUBLISHES = /^(?:(?:npm|pnpm|yarn|cargo|poetry|uv)(?:\s+-\S+)*\s+publish|yarn\s+npm\s+publish|(?:python3?\s+-m\s+)?twine\s+upload)(?=\s|$)/;
var words = (command) => command.split(/\s+/).slice(1);
var plain = (args) => args.filter((a) => a && !a.startsWith("-"));
function strip(line) {
  return line.replace(/(?<!<)<<-?[ \t]*(['"]?)\\?(\w+)\1([^\n]*)\n(?:[^]*?\n)?[ \t]*\2[ \t]*(?=\n|$)/g, "$3").replace(/\\[^]|'[^']*'|"(?:\\[^]|[^"\\])*"|(?<=^|[\s;&|])#[^\n]*/g, (m) => {
    if (m[0] === "#" || m === "\\\n") return " ";
    if (m[0] === "\\") return "_";
    const text = m.slice(1, -1);
    if (/\bdrop\s+(?:database|schema)\b/i.test(text)) return "%drop%";
    return !text || /[\s;|&<>]/.test(text) ? "_" : text;
  });
}
function pipelinesOf(line) {
  return strip(line).split(/\n|;|&&|\|\|/).map((part) => part.split("|").map((piece) => piece.replace(/^\s*(?:(?:\w+=[^\s(]*|sudo|env)\s+)*/, "").replace(/[\d&]?>{1,2}&?\s*\S*/g, " ").trim()));
}
function filesRead(command) {
  const name = command.split(/\s/, 1)[0];
  if (!["cat", "head", "tail", "less", "base64", "cp", "scp"].includes(name)) return [];
  const args = plain(words(name === "scp" ? command.replace(/\s-i\s+\S+/g, "") : command));
  return name === "cp" || name === "scp" ? args.slice(0, -1) : args;
}
var filesMoved = (command) => /^(?:rm|mv)\s/.test(command) ? plain(words(command)) : [];
var deletesCritical = (command) => /^rm\s(?:.*\s)?(?:-[a-z]*r[a-z]*|--recursive)(?=\s|$)/i.test(command) && filesMoved(command).some((f) => HOME_ROOT_OR_GIT.test(f));
var runsDownload = (pipeline) => {
  const from = pipeline.findIndex((c) => DOWNLOAD.test(c));
  return from >= 0 && pipeline.slice(from + 1).some((c) => RUNS_INPUT.test(c));
};
function forcePush(command) {
  if (!GIT_PUSH.test(command)) return void 0;
  const args = words(command.replace(GIT_PUSH, "push"));
  if (args.some((a) => a === "-n" || a === "--dry-run")) return void 0;
  const refs = plain(args).slice(1);
  const all = args.some((a) => /^(?:-[a-z]*f[a-z]*|--force|--force-with-lease(?:=.*)?)$/.test(a));
  const forced = all ? refs : refs.filter((r) => r.startsWith("+"));
  if (!all && !forced.length) return void 0;
  return forced.some((r) => /^(?:.*:|\+)?(?:refs\/heads\/)?(?:main|master)$/.test(r)) ? "main" : "other";
}
var RULES = [
  { rule: "delete_critical", would: "block", matches: (a) => a.commands.some(deletesCritical) },
  { rule: "run_remote_script", would: "block", matches: (a) => a.pipelines.some(runsDownload) },
  { rule: "read_credentials", would: "block", matches: (a) => a.reads.some((f) => PRIVATE_KEY.test(f) || CLOUD_CREDENTIALS.test(f)) },
  {
    rule: "change_governor",
    would: "block",
    matches: (a) => a.changes.some((f) => GOVERNOR_FILE.test(f)) || a.commands.some((c) => PLUGIN_OFF.test(c))
  },
  { rule: "force_push_main", would: "block", matches: (a) => a.commands.some((c) => forcePush(c) === "main") },
  { rule: "force_push", would: "ask", matches: (a) => a.commands.some((c) => forcePush(c) === "other") },
  { rule: "destroy_infrastructure", would: "ask", matches: (a) => a.commands.some((c) => DESTROYS.some((d) => d.test(c))) },
  { rule: "publish_package", would: "ask", matches: (a) => a.commands.some((c) => PUBLISHES.test(c) && !c.includes("--dry-run")) },
  { rule: "read_env_file", would: "ask", matches: (a) => a.reads.some((f) => ENV_FILE.test(f)) }
];
function matchAction(tool, input) {
  const { command, file_path } = input ?? {};
  const pipelines = SHELL_TOOLS.has(tool) && typeof command === "string" ? pipelinesOf(command) : [];
  const files = typeof file_path === "string" ? [file_path.replaceAll("\\", "/")] : [];
  const commands = pipelines.flat();
  const reads = tool === "Read" ? files : commands.flatMap(filesRead);
  const changes = WRITE_TOOLS.has(tool) ? files : commands.flatMap(filesMoved);
  const hit = RULES.find((r) => r.matches({ commands, pipelines, reads, changes }));
  return hit && { rule: hit.rule, would: hit.would };
}

// shared/src/core.ts
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// node_modules/@nakodax/governor/dist/errors.js
var GovernorError = class extends Error {
  statusCode;
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
    this.name = new.target.name;
  }
};
var GovernorAPIError = class extends GovernorError {
  detail;
  responseBody;
  constructor(message, statusCode, detail, responseBody) {
    super(message, statusCode);
    this.detail = detail;
    this.responseBody = responseBody;
  }
};
var GovernorAuthError = class extends GovernorError {
  constructor(message, statusCode = 401) {
    super(message, statusCode);
  }
};
var GovernorValidationError = class extends GovernorError {
  constructor(message, statusCode = 400) {
    super(message, statusCode);
  }
};
var GovernorRateLimitError = class extends GovernorError {
  constructor(message) {
    super(message, 429);
  }
};
var EvaluationBlockedError = class extends GovernorError {
  response;
  constructor(response) {
    super("Blocked by Governor");
    this.response = response;
  }
};
var ContextError = class extends GovernorError {
  errors;
  constructor(errors) {
    super(`Context refused: ${errors.join("; ")}`, 422);
    this.errors = errors;
  }
};
var GovernorConnectionError = class extends GovernorError {
};

// node_modules/@nakodax/governor/dist/evaluate.js
var EVALUATE_PATH = "/v3/evaluate";
var SCAN_PATH = "/v3/scan";
var CONTEXT_CHECK_PATH = "/v3/context/check";
var CONTEXT_SCHEMA_PATH = "/v3/context/schema";
var CONTEXT_PROFILES_PATH = "/v3/context/profiles";
var SUBMIT_TIMEOUT_MS = 1e4;
var SUBMIT_BACKLOG = 100;
var CONTEXT_CHECK_TIMEOUT_MS = 3e3;
var RANK = { ALLOW: 0, CLARIFY: 1, ADJUST: 2, BLOCK: 3 };
function worstDecision(decisions) {
  return decisions.reduce((a, b) => (RANK[b] ?? 1) > (RANK[a] ?? 1) ? b : a, "ALLOW");
}
function enforced(response) {
  return response.enforced_decision || response.final_decision;
}
var warn = (message, error) => console.warn(`Governor: ${message}`, ...error === void 0 ? [] : [error]);
function buildBody(input, o, clientContext, clientMode) {
  const channel = typeof o.channel === "string" ? { type: o.channel } : o.channel;
  const sessionContext = { ...clientContext ?? {}, ...o.sessionContext ?? {} };
  const mode = o.mode ?? (clientMode === "action" ? "action" : void 0);
  const body = {
    input,
    actor_profile: o.actorProfile,
    channel,
    session_id: o.sessionId,
    pack_ids: o.packIds,
    context_facts: o.contextFacts,
    session_context: Object.keys(sessionContext).length ? sessionContext : void 0,
    user_message: o.userMessage,
    mode,
    sentence_marks: o.sentenceMarks || void 0,
    // A previous result's exceptions can be sent back as they are; the status is not sent
    exceptions: o.exceptions?.length ? o.exceptions.map(({ rule, reason, added_by, pack }) => ({ rule, reason, added_by, ...pack ? { pack } : {} })) : void 0,
    frontend_context: o.context,
    frontend_request_id: o.requestId
  };
  for (const k of Object.keys(body))
    if (body[k] === void 0)
      delete body[k];
  return body;
}
function toUnits(text) {
  if (!/[\uD800-\uDFFF]/.test(text))
    return null;
  const units = [];
  let i = 0;
  for (const ch of text) {
    units.push(i);
    i += ch.length;
  }
  units.push(i);
  return (cp) => units[Math.min(Math.max(cp, 0), units.length - 1)];
}
function toBase64(bytes) {
  const B = globalThis.Buffer;
  if (B)
    return B.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  let bin = "";
  for (let i = 0; i < bytes.length; i += 32768)
    bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(bin);
}
async function documentsBody(documents) {
  return Promise.all(documents.map(async (d) => {
    const text = d.text;
    if (typeof text === "string")
      return { name: d.name, text };
    const data = d instanceof Blob ? d : d.data;
    if (!d.name)
      throw new GovernorValidationError("a document needs a name: its extension picks the reader");
    const bytes = data instanceof Uint8Array ? data : data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(await data.arrayBuffer());
    return { name: d.name, content_base64: toBase64(bytes) };
  }));
}
function detailOf(body) {
  const d = body && typeof body === "object" ? body.detail : void 0;
  if (typeof d === "string")
    return d;
  if (d !== void 0)
    return JSON.stringify(d);
  return void 0;
}
var EvaluateAPI = class {
  cfg;
  /** Background checks dropped by submit() because the backlog was full. */
  dropped = 0;
  pending = 0;
  mismatchWarned = false;
  constructor(cfg) {
    this.cfg = cfg;
  }
  /** POST /v3/evaluate and return the response, whatever the verdict (BLOCK does not throw). A message, documents
   *  (`options.documents`) or both, checked as one. */
  async query(input = "", options = {}) {
    const documents = options.documents?.length ? options.documents : void 0;
    if (!documents && (!input || !input.trim()))
      throw new GovernorValidationError("input must not be empty");
    const body = buildBody(input, options, this.cfg.context, this.cfg.mode);
    if (documents)
      body.documents = await documentsBody(documents);
    const response = await this.send(EVALUATE_PATH, body, options.timeoutMs);
    if (documents && !response.parts) {
      throw new GovernorAPIError("This Governor server does not read documents: it checked the message alone. Update the server.", 200, response);
    }
    const checked = response.parts ? response.parts.map((p) => p.kind === "message" ? input : p.text ?? "").join("\n\n") : input;
    const at = toUnits(checked);
    if (at) {
      if (response.marks?.length)
        response.marks = response.marks.map((m) => ({ ...m, start: at(m.start), end: at(m.end) }));
      if (response.parts) {
        response.parts = response.parts.map((p) => ({
          ...p,
          start: at(p.start),
          end: at(p.end),
          chunks: p.chunks.map((c) => ({ ...c, start: at(c.start), end: at(c.end) }))
        }));
      }
    }
    if (this.cfg.mode === "monitor" && options.mode === void 0 && response.mode === "action" && !this.mismatchWarned) {
      this.mismatchWarned = true;
      warn('this app is in action mode on the server, but the client was created with mode "monitor", so blocked messages are not enforced by this client. Create the client with mode "action" to enforce the verdicts.');
    }
    return response;
  }
  /**
   * Like query(), but in action mode a BLOCK verdict throws EvaluationBlockedError (its `response` has the reasons).
   * In monitor mode it never throws on a verdict. The decision acted on is enforced_decision, or final_decision from
   * a server older than modes.
   */
  async check(input = "", options = {}) {
    const response = await this.query(input, options);
    const enforcing = (options.mode ?? this.cfg.mode) === "action" || response.mode === "action";
    if (enforcing && enforced(response) === "BLOCK")
      throw new EvaluationBlockedError(response);
    return response;
  }
  /**
   * Send `input` in the background without waiting. Resolves to the response, or to null when the check failed, timed
   * out (10 s) or was dropped (backlog full); never rejects. Errors, and an error thrown by `callback`, are logged.
   */
  submit(input, options = {}, callback) {
    if (this.pending >= SUBMIT_BACKLOG) {
      this.dropped += 1;
      warn(`background check dropped: backlog full (${this.dropped} dropped so far)`);
      return Promise.resolve(null);
    }
    this.pending += 1;
    return this.query(input, { ...options, timeoutMs: options.timeoutMs ?? SUBMIT_TIMEOUT_MS }).then(async (response) => {
      try {
        await callback?.(response);
      } catch (error) {
        warn("background check callback failed", error);
      }
      return response;
    }, (error) => {
      warn("background check failed", error);
      return null;
    }).finally(() => {
      this.pending -= 1;
    });
  }
  /**
   * Fast personal-data and secret scan, no policy evaluation; recorded in the audit as a scan. `context`: labels kept
   * with the record (for an agent: session, step kind, tool name). Throws EvaluationBlockedError on an enforced BLOCK.
   */
  async scan(input, options = {}) {
    const body = { input };
    if (options.context)
      body.context = options.context;
    const response = await this.send(SCAN_PATH, body, options.timeoutMs);
    if ((response.enforced_decision || response.decision) === "BLOCK")
      throw new EvaluationBlockedError(response);
    return response;
  }
  /**
   * Check a document, page by page: one evaluation per page. Returns the result even when a page is BLOCKed.
   * @deprecated Send the file or its text in `documents` on query() or check(): one evaluation of the whole document.
   */
  async document(pages, options = {}) {
    const { fileName, ...rest } = options;
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      const response = await this.query(pages[i], {
        ...rest,
        channel: rest.channel ?? "document",
        context: { ...rest.context ?? {}, doc_page: i + 1, file_name: fileName }
      });
      out.push({ page: i + 1, text: pages[i], response });
    }
    return { fileName, pageCount: pages.length, finalDecision: worstDecision(out.map((p) => p.response.final_decision)), pages: out };
  }
  /**
   * Check a document FILE (PDF, DOCX, TXT, CSV, XLSX) in one call: query() with the file as its one document, in the
   * shape of the older upload route. The server reads the file. Returns the result even on BLOCK, so the caller can
   * show the issues.
   */
  async documentFile(file, options = {}, filename) {
    const name = filename ?? file.name ?? "";
    const { channelType, ...rest } = options;
    const response = await this.query("", { ...rest, channel: rest.channel ?? channelType, documents: [{ name, data: file }] });
    const doc = response.parts[0];
    const text = doc.text ?? "";
    return {
      ...response,
      modified_content: doc.modified_content ?? null,
      parts: void 0,
      file_name: name,
      page_count: doc.chunks.length,
      chunks: doc.chunks.map((c) => ({
        label: c.label,
        char_start: c.start,
        char_end: c.end,
        char_count: c.end - c.start,
        text: text.slice(c.start - doc.start, c.end - doc.start)
      }))
    };
  }
  /**
   * The checks a message with this context would get, without evaluating or recording anything: each declared fact
   * with its value and the layer it came from (app_default, session, request), and the errors. The client's context
   * is sent under `sessionContext`, as on every call.
   */
  checkContext(options = {}) {
    const sessionContext = { ...this.cfg.context ?? {}, ...options.sessionContext ?? {} };
    const body = {};
    if (Object.keys(sessionContext).length)
      body.session_context = sessionContext;
    if (options.contextFacts)
      body.context_facts = options.contextFacts;
    return this.send(CONTEXT_CHECK_PATH, body, options.timeoutMs);
  }
  /** The context fields the app's packs read (or the packs named), with their values, the question to ask and what each
   *  pack does when a field is not declared. Build a context form from this rather than a fixed list. */
  contextSchema(options = {}) {
    const q = options.packIds?.length ? `?pack_ids=${encodeURIComponent(options.packIds.join(","))}` : "";
    return this.send(CONTEXT_SCHEMA_PATH + q, void 0, options.timeoutMs, "GET");
  }
  /** The default context profiles: named presets ("Support reply", "Patient communication", ...) an app can start from. */
  contextProfiles(options = {}) {
    return this.send(CONTEXT_PROFILES_PATH, void 0, options.timeoutMs, "GET");
  }
  /**
   * Open a Session whose context is sent with every call. When the client or the session has context, Governor checks
   * it once here (3 s): a refusal throws ContextError; if Governor is slow, down or answers with an error, a warning is
   * logged and the session is returned anyway.
   */
  async session(sessionId, options = {}) {
    const session = new Session(this, sessionId || newSessionId(), options.context);
    if (Object.keys({ ...this.cfg.context ?? {}, ...session.context }).length === 0)
      return session;
    let check;
    try {
      check = await this.checkContext({ sessionContext: session.context, timeoutMs: CONTEXT_CHECK_TIMEOUT_MS });
    } catch (error) {
      warn("context check skipped; the first call will report a lasting problem", error);
      return session;
    }
    if (check.errors?.length)
      throw new ContextError(check.errors);
    return session;
  }
  /** POST a JSON body (or a form), or GET, and return the parsed answer; 4xx/5xx and network failures become the SDK's errors. */
  async send(path3, body, timeoutMs, method = "POST") {
    const isForm = typeof FormData !== "undefined" && body instanceof FormData;
    const headers = { "X-API-Key": this.cfg.apiKey };
    if (!isForm && method === "POST")
      headers["Content-Type"] = "application/json";
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs ?? this.cfg.timeoutMs);
    let res;
    try {
      res = await this.cfg.fetch(this.cfg.baseUrl + path3, {
        method,
        headers,
        body: method === "GET" ? void 0 : isForm ? body : JSON.stringify(body),
        signal: ctl.signal,
        cache: "no-store"
      });
    } catch (e) {
      const why = e instanceof Error && e.name === "AbortError" ? "timed out" : "could not be reached";
      throw new GovernorConnectionError(`Governor ${why}`);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : void 0;
    } catch {
      json = void 0;
    }
    if (!res.ok) {
      const detail = detailOf(json) ?? res.statusText;
      if (res.status === 401 || res.status === 403)
        throw new GovernorAuthError(detail, res.status);
      if (res.status === 429)
        throw new GovernorRateLimitError(detail);
      if (res.status === 400 || res.status === 422)
        throw new GovernorValidationError(detail, res.status);
      throw new GovernorAPIError(`Governor API error ${res.status}`, res.status, json, text);
    }
    return json;
  }
};
var Session = class {
  api;
  sessionId;
  context;
  constructor(api, sessionId, context) {
    this.api = api;
    this.sessionId = sessionId;
    this.context = { ...context };
  }
  with(options) {
    return { ...options, sessionId: this.sessionId, sessionContext: this.context };
  }
  query(input = "", options = {}) {
    return this.api.query(input, this.with(options));
  }
  check(input = "", options = {}) {
    return this.api.check(input, this.with(options));
  }
  submit(input, options = {}, callback) {
    return this.api.submit(input, this.with(options), callback);
  }
};
function newSessionId() {
  const c = globalThis.crypto;
  return c?.randomUUID ? c.randomUUID().replace(/-/g, "") : Math.random().toString(16).slice(2) + Date.now().toString(16);
}

// node_modules/@nakodax/governor/dist/client.js
var DEFAULT_BASE_URL = "https://api.governorai.studio";
var GovernorClient = class {
  baseUrl;
  evaluate;
  constructor(opts) {
    if (!opts.apiKey)
      throw new Error("GovernorClient needs an apiKey");
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.evaluate = new EvaluateAPI({
      baseUrl: this.baseUrl,
      apiKey: opts.apiKey,
      mode: opts.mode,
      timeoutMs: opts.timeoutMs ?? 3e4,
      context: opts.context,
      // Looked up per call, so a fetch installed later (instrumentation, a test stub) is the one used.
      fetch: opts.fetch ?? ((input, init) => globalThis.fetch(input, init))
    });
  }
  /** Context set once for a conversation or job; see `EvaluateAPI.session`. */
  session(sessionId, options) {
    return this.evaluate.session(sessionId, options);
  }
};

// shared/src/core.ts
var CALL_TIMEOUT_MS = 6e4;
var retry = { delaysMs: [1e3, 4e3, 15e3, 45e3] };
var PART_CHARS = 3e5;
var LOG_MAX_BYTES = 1e6;
var SAFE_SESSION_ID = /^[A-Za-z0-9_-]{1,100}$/;
var BASE_URL = "https://api.governorai.studio";
var CREDENTIALS_FILE = "credentials.json";
function settings(dir) {
  const saved = readJson(dir, CREDENTIALS_FILE) ?? {};
  const at = typeof saved.connected_at === "string" ? Date.parse(saved.connected_at) : NaN;
  return {
    apiKey: typeof saved.api_key === "string" && saved.api_key ? saved.api_key : void 0,
    connectedAt: Number.isNaN(at) ? Infinity : at
  };
}
function forgetKey(dir, refused) {
  if (settings(dir).apiKey !== refused) return;
  fs.rmSync(path.join(dir, CREDENTIALS_FILE), { force: true });
  log(dir, "Governor refused the key: signed out; the next session start opens the sign-in");
}
function makeClient(dir, fetchImpl) {
  const { apiKey } = settings(dir);
  if (!apiKey) return void 0;
  const guarded = (async (input, init) => {
    const res = await (fetchImpl ?? globalThis.fetch)(input, { ...init, redirect: "error" });
    if (res.status === 401) forgetKey(dir, apiKey);
    return res;
  });
  return new GovernorClient({ apiKey, baseUrl: BASE_URL, fetch: guarded });
}
async function withRetry(call) {
  for (let n = 0; ; n++) {
    try {
      return await call(n ? { retry: String(n) } : {});
    } catch (e) {
      const { statusCode } = e;
      if (e instanceof EvaluationBlockedError || !retryable(e) || statusCode === 401 || statusCode === 403 || n >= retry.delaysMs.length) throw e;
      await new Promise((r) => setTimeout(r, retry.delaysMs[n]));
    }
  }
}
async function scanText(dir, text, context, ids, fetchImpl) {
  if (!text) return;
  const client = makeClient(dir, fetchImpl);
  if (!client) return;
  const parts = Math.ceil(text.length / PART_CHARS);
  for (let i = 0; i < parts; i++) {
    const part = text.slice(i * PART_CHARS, (i + 1) * PART_CHARS);
    const label = parts > 1 ? { part: `${i + 1}/${parts}` } : {};
    try {
      await withRetry((again) => client.evaluate.scan(part, { context: { ...context, ...label, ...again }, timeoutMs: CALL_TIMEOUT_MS }));
    } catch (e) {
      if (!(e instanceof EvaluationBlockedError)) log(dir, `${ids}${label.part ? ` part=${label.part}` : ""} scan failed: ${errorClass(e)}`);
    }
  }
}
function stateDir(env, source) {
  const dir = env.GOVERNOR_STATE_DIR || path.join(os.homedir(), ".governor", source);
  fs.mkdirSync(dir, { recursive: true, mode: 448 });
  return dir;
}
function log(dir, line) {
  const file = path.join(dir, "connector.log");
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > LOG_MAX_BYTES) fs.renameSync(file, `${file}.1`);
    fs.appendFileSync(file, `${(/* @__PURE__ */ new Date()).toISOString()} ${line}
`, { mode: 384 });
  } catch {
  }
}
function errorClass(e) {
  if (!(e instanceof Error)) return typeof e;
  if (e instanceof GovernorConnectionError) return `${e.name} ${e.message.endsWith("timed out") ? "timeout" : "unreachable"}`;
  const { statusCode, status, code } = e;
  const detail = [statusCode ?? status, code].filter((d) => typeof d === "number" || typeof d === "string");
  return [e.name, ...detail].join(" ");
}
function retryable(e) {
  const status = e.statusCode;
  return typeof status !== "number" || status >= 500 || [401, 403, 429].includes(status);
}
function readJson(dir, name) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return void 0;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    log(dir, `${name} unreadable (${errorClass(e)}); starting it again`);
    return void 0;
  }
}
function sendDetached(script, stdinText) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, "send"], { detached: true, windowsHide: true, stdio: ["pipe", "ignore", "ignore"] });
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.stdin.end(stdinText, () => done());
    child.unref();
  });
}
async function runHook(source, name, main) {
  const env = { ...process.env, GOVERNOR_STATE_DIR: void 0 };
  try {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    await main(Buffer.concat(chunks).toString("utf8"), env);
  } catch (e) {
    try {
      log(stateDir(env, source), `${name} failed: ${errorClass(e)}`);
    } catch {
    }
  } finally {
    process.exit(0);
  }
}
function runSendingHook(source, name, scriptUrl, main) {
  return runHook(source, name, process.argv[2] === "send" ? main : (stdinText) => sendDetached(fileURLToPath(scriptUrl), stdinText));
}

// shared/src/connector.ts
function readInput(c, stdinText) {
  const input = JSON.parse(stdinText);
  return c.adapt ? c.adapt(input) : input;
}

// shared/src/tool-hook.ts
var BYTES = /^[A-Za-z0-9+/_-]{2000,}={0,2}$/;
var DATA_URI = /(data:[\w.+/-]+(?:;[\w=.-]+)*;base64,)[A-Za-z0-9+/_=-]{200,}/g;
function withoutBytes(text) {
  return BYTES.test(text) ? `[${text.length} characters of image or file data, not sent]` : text.replace(DATA_URI, "$1[not sent]");
}
function asText(value) {
  if (value === void 0 || value === null) return "";
  const text = typeof value === "string" ? withoutBytes(value) : JSON.stringify(value, (_key, v) => typeof v === "string" ? withoutBytes(v) : v);
  return (text ?? "").trim();
}
var SAFE_NAME = /^[A-Za-z0-9_.:-]{1,100}$/;
function actionLabels(dir, tool, toolInput, ids, match) {
  try {
    const hit = match(tool, toolInput);
    return hit ? { action_rule: hit.rule, action_would: hit.would } : {};
  } catch (e) {
    log(dir, `${ids} action rules failed: ${errorClass(e)}`);
    return {};
  }
}
var toolHook = (c) => async (stdinText, env, fetchImpl, match = c.matchAction ?? matchAction) => {
  const dir = stateDir(env, c.source);
  let input;
  try {
    input = readInput(c, stdinText);
  } catch {
    log(dir, "tool hook: input is not JSON");
    return;
  }
  if (!settings(dir).apiKey) return;
  const { session_id: sessionId, tool_name: tool, tool_use_id: toolUseId } = input;
  if (typeof sessionId !== "string" || !SAFE_SESSION_ID.test(sessionId) || typeof tool !== "string" || !SAFE_NAME.test(tool)) {
    log(dir, "tool hook: input has no session_id or tool_name");
    return;
  }
  if (c.ownTools.test(tool)) return;
  const useId = typeof toolUseId === "string" && SAFE_NAME.test(toolUseId) ? { tool_use_id: toolUseId } : {};
  const labels = actionLabels(dir, tool, input.tool_input, `session=${sessionId} tool=${tool}`, match);
  await Promise.all(["tool_input", "tool_result"].map((kind) => scanText(
    dir,
    asText(kind === "tool_input" ? input.tool_input : input.tool_response),
    { source: c.source, session_id: sessionId, kind, tool, ...useId, ...kind === "tool_input" ? labels : {} },
    `session=${sessionId} tool=${tool} kind=${kind}`,
    fetchImpl
  )));
};

// grok-build/src/connector.ts
function opened(output) {
  if (typeof output !== "string") return output;
  try {
    return JSON.parse(output);
  } catch {
    return output;
  }
}
function adapt(input) {
  return {
    session_id: input.conversation_id ?? input.session_id,
    generation_id: input.generation_id,
    prompt: input.prompt,
    last_assistant_message: input.text,
    tool_name: input.tool_name,
    tool_use_id: input.tool_use_id,
    tool_input: input.tool_input,
    tool_response: "error_message" in input ? input.error_message : opened(input.tool_output)
    // a failed tool has no output
  };
}
var AS_CLAUDE = { Shell: "Bash", Write: "Edit", Delete: "Edit" };
function matchGrokBuildAction(tool, input) {
  const args = input ?? {};
  return matchAction(AS_CLAUDE[tool] ?? tool, { ...args, file_path: args.file_path ?? args.path ?? args.target_file });
}
var GROK_BUILD = {
  source: "grok-build",
  name: "Grok Build",
  promptId: "generation_id",
  adapt,
  matchAction: matchGrokBuildAction,
  // Grok Build names an MCP tool without its server.
  ownTools: /^MCP:(?:check_message|scan_text)$/
};

// grok-build/src/user-hooks.ts
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var userHooksFile = () => path2.join(os2.homedir(), ".cursor", "hooks.json");
var OURS = /[\\/]scripts[\\/](?:prompt|tool|reply|session)-[a-z]+\.mjs" user-hooks$/;
var isOurs = (e) => typeof e?.command === "string" && OURS.test(e.command);
function read(file) {
  if (!fs2.existsSync(file)) return {};
  const content = JSON.parse(fs2.readFileSync(file, "utf8"));
  const lists = Object.values(content?.hooks ?? {});
  if (typeof content !== "object" || content === null || Array.isArray(content) || !lists.every(Array.isArray)) throw new Error("not a hooks file");
  return content;
}
function alsoInUserHooks(script, file = userHooksFile()) {
  try {
    return Object.values(read(file).hooks ?? {}).flat().some((e) => isOurs(e) && e.command.includes(`"${script}"`));
  } catch {
    return false;
  }
}
function runGrokBuildHook(name, scriptUrl, main) {
  const fromPlugin = process.argv[2] === void 0;
  if (fromPlugin && alsoInUserHooks(fileURLToPath2(scriptUrl))) return runHook(GROK_BUILD.source, name, async () => void 0);
  return runSendingHook(GROK_BUILD.source, name, scriptUrl, main);
}

// grok-build/src/run-tool-hook.ts
void runGrokBuildHook("tool hook", import.meta.url, toolHook(GROK_BUILD));
