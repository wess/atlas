# Atlas API Reference

## Module selection

Public imports use `@wess/atlas/<module>`. `atlas add <module>...` installs the exact
coordinated Atlas libraries and external peers selected by the release catalog.
Use `/auth/password`, `/auth/token`, `/auth/session`, `/auth/flows`, `/auth/social`,
`/db/query`, `/db/postgres`, `/db/sqlite`, and `/db/changeset` to isolate runtime
imports. `/storage/signing` exports SigV4 helpers. `/cli` contains command parsing
and process management; `/cli/scaffold` and `/cli/docs` are explicit tooling APIs.
See README.md for release status and installation commands.

`/auth/social` optionally accepts `intentStore: createMemoryIntentStore({ maxEntries? })`.
The error callback receives `(conn, error, { returnTo? })`; this provider-bound,
single-use hint restores only an allowed error destination and cannot authenticate
or link an account. Missing-cookie callbacks still fail authentication.

`/db/postgres#connect({ url, pool?, driver?: "postgres" })` and
`/db/sqlite#connect({ path, driver?: "sqlite" })` load only the chosen driver.
`ChangesetValidator` is a structural safeParse contract, with no required Zod import.

`/storage#upload(store, { key, body, contentType?, acl? })` accepts `"private"` or
`"public-read"` per object. Omitting `acl` sends no ACL header. The explicit ACL
header is signed; neither bucket policy nor store defaults are changed.

## @wess/atlas/billing
```
createBilling({ secretKey, webhookSecret, prices, store, accountMetadataKey?, apiVersion? }) → Billing
  .checkout({ accountId, plan, successUrl, cancelUrl }) → Promise<{ url }>
  .portal(accountId, returnUrl) → Promise<{ url }>
  .subscription(accountId) → Promise<Subscription | null>  persisted state
  .sync(accountId) → Promise<Subscription | null>          fetch current Stripe state and persist
  .webhook(rawBody, signature) → Promise<{ received: true, duplicate?, ignored? }>
verifySignature(rawBody, signature, secret, { now?, tolerance? }) → Promise<boolean>
isBillingError(error) → error is BillingError
BillingStore: get(id), findByCustomer(id), save(next, expectedRevision), hasEvent(id), recordEvent(id)
```
App-owned authorization and storage. `save` must atomically compare revisions, persist the
complete next account and any entitlement projection, and return false on conflict.
Persist checkout attempts and idempotent event receipts. Each account owns a dedicated
customer with at most one nonterminal subscription. See `packages/billing/AGENTS.md`.

```
createConnect({ secretKey, webhookSecret, store, fee, tax?, apiVersion? }) → Connect
  .onboard({ sellerId, country?, returnUrl, refreshUrl }) → Promise<{ url }>
  .seller(sellerId) → Promise<Seller>          persisted state
  .sync(sellerId) → Promise<Seller>            fetch the connected account and persist
  .checkout({ paymentId, sellerId, amount, currency, item, email?, successUrl, cancelUrl }) → Promise<{ url }>
  .payment(paymentId) → Promise<Payment>       persisted state
  .reconcile(paymentId) → Promise<Payment>     fetch current Stripe state and persist
  .refund(paymentId, amount?) → Promise<Payment>
  .webhook(rawBody, signature) → Promise<{ received: true, duplicate?, ignored? }>
ConnectStore: seller(id), sellerByAccount(id), saveSeller(next, expectedRevision), payment(id),
  paymentByIntent(id), createPayment(next), savePayment(next, expectedRevision), hasEvent(id), recordEvent(id)
```
Marketplace payments over Stripe Connect. Sellers own full-dashboard accounts and are the
merchant; one-time payments are direct charges on the seller's account with a platform fee.
The webhook takes the "connected accounts" endpoint and its own secret.

## @wess/atlas/config
```
env(name, opts?) → EnvRef<T>          opts: { parse: (s)=>T, default: string }
defineConfig(schema) → Readonly<T>    resolves all EnvRef values, freezes
```

## @wess/atlas/db
```
from(schema, alias?) → Chainable<RowOf<schema>>   typed Ecto-style chain
from(table: string, alias?) → Chainable<any>      dynamic / cross-table chain
  .select(...keys)         narrows row to Pick<Row, K>
  .where(cb) .join(t, on) .leftJoin(t, on) .innerJoin(t, on)
  .orderBy(col, dir?, nulls?) .groupBy(...cols) .having(cb)
  .limit(n) .offset(n) .distinct(...cols)
  .insert(data) .insertMany(data[]) .update(data) .del() .truncate(cascade?)
  .returning(...keys) .onConflict(spec) .cte(name, sub) .recursiveCte(name, sub)
  .toSql(dialect?) → SqlResult<Selected>
  string cols in q()/orderBy/groupBy/distinct/returning: ident | t.ident | * | t.* (else throw → use raw())
  select strings: ident or expression without ; -- /* ' " ` $ \ control chars
  orderBy dir: ASC|DESC, nulls: FIRST|LAST (case-insensitive, else throw)
raw(sql, ...values) → Fragment   $n = n-th value (repeatable); highest $n must equal values.length
defineSchema(table, columns) → Schema<T>
column.serial() → number   .text() → string   .integer() → number
  .bigint() → bigint   .real() → number   .boolean() → boolean
  .timestamp() → Date  .json<T>() → T       .uuid() → string
  modifiers: .primaryKey() .unique() .nullable() (widens to T|null)
             .default(val) .defaultRaw(sql) .ref(table, col)
RowOf<typeof schema>                             extract row TS type
changeset(schema, { cast, required?, validate? }) → (data) => ChangesetResult
connect({ driver, path|url, pool? }) → Connection
  Connection: .execute<Row>(q) → Row[]
              .one<Row>(q) → Row | null
              .all<Row>(q) → Row[]
              .transaction(fn) .close()
              row type is inferred from the chain when from(schema) is used
```

## @wess/atlas/migrate
```
migrate.create(dir, name)            creates timestamped up.sql/down.sql
migrate.up(db, dir)                  runs pending migrations
migrate.down(db, dir)                rolls back last migration
migrate.status(db, dir)              lists migration status
migrate.plan(db, schemas) → DiffPlan       compute up/down SQL (read-only)
migrate.diff(db, schemas, { name?, dir? }) → DiffWriteResult
                                     introspect live DB, write a new migration
                                     folder with up/down SQL — { noop: true }
                                     when in sync. Type/nullability mismatches
                                     emit `-- ALTER` comments for review. .unique()
                                     and .default() are written; a unique column
                                     on an existing table becomes CREATE UNIQUE INDEX.
```

## @wess/atlas/server
```
createConn(req, params?) → Conn      immutable connection from Request
assign(conn, data) → Conn            merge into conn.assigns
putHeader(conn, key, val) → Conn     add response header
halt(conn, status, body?) → Conn     stop pipeline
setStatus(conn, status) → Conn
pipe(fn) → PipeFn                    type-inference wrapper
pipeline(...pipes)(handler) → PipeFn compose pipes, halt short-circuits
get|post|put|patch|del|head|options(path, handler) → Route
router(...routes) → fetch handler
serve({ port, routes, hostname?, websocket?, development?, maxRequestBodySize? }) // production mode, 1 MiB default
json(conn, status, data) → Conn
text(conn, status, body) → Conn
redirect(conn, location, status?) → Conn
stream(conn, status, readable) → Conn
parseJson | parseForm | parseMultipart   built-in parser pipes (parseJson: essence application/json or */*+json)
onError(handler) → error pipe
createAdapter(name, start) → ServerAdapter
compose(adapters) → ComposedServer

route(method, path, schemas, handler) → Route        validated, typed route
getR | postR | putR | patchR | delR(path, schemas, handler) → Route
  schemas: { params?, body?, query?, before?, assigns? }
  - params/body/query: Validator<T> = (input) => T  |  { parse(input): T }
    (Zod, plain functions, or any Standard-Schema-shape qualify)
  - before: PipeFn[] (run ahead of validation; e.g., requireAuth)
  - assigns: phantom — `{} as MyClaims` types c.assigns for the handler
  body schema auto-parses JSON; rejects content-types whose MIME essence isn't application/json or */*+json.
  validation failures → unprocessable("Invalid <where>", VALIDATION_FAILED)

httpError(status, message, { code?, details?, headers? }) → HttpError
isHttpError(value) → bool                            type guard
haltWith(conn, error) → Conn                         halt with HttpError
notFound | unauthorized | forbidden | badRequest | conflict | gone |
unprocessable | tooManyRequests | methodNotAllowed | internal |
serviceUnavailable(message?, opts?) → HttpError
  router catches `throw httpError(...)` and renders { error, code?, details? }
```

## @wess/atlas/edge
```
defineEdge(config) → { ...config, listen() → Promise<RunningEdge> }
runEdge(config) → Promise<RunningEdge>          { mode: "tls"|"plain", stop() }
proxy(upstream, { preserveHost?, trustForwarded? }) → EdgeHandler   reverse proxy with X-Forwarded-*
  X-Forwarded-For = peer IP, client Forwarded dropped; trustForwarded: true appends to an upstream chain
forward(req, options, ctx) → Promise<Response>     low-level proxy primitive
files({ root, index?, stripPrefix? }) → EdgeHandler   static file serving via Bun.file
compressResponse(res, accept, allow) → Response    apply gzip/zstd
matchHost(host, pattern) → bool                    literal or "*.x.com"
matchRoute(req, url, matcher?) → bool              path (regex|string|*) + method
isLocalHost(host) → bool                           localhost / 127.0.0.1 / ::1 / *.localhost

provisionCertificate({ directoryUrl, accountKey, contactEmail, hosts, challenge }) → { certPem, keyPem }
generateKeyPair() → AcmeKeyPair                    ECDSA P-256 via Web Crypto
importKeyPair(jwk) | jwkThumbprint(jwk)
LETSENCRYPT_PROD | LETSENCRYPT_STAGING             directory URLs

issueCert({ directoryUrl, contactEmail, hosts, store, challenge }) → CertRecord
loadOrCreateAccount(store) → AcmeKeyPair
fileStore(root) | memoryStore() → CertStore       .load .save .loadAccountJwk .saveAccountJwk
certKey(hosts) → string                            stable map key for a host list
createRenewalScheduler(onRenew) → { schedule, cancel, stop }
renewAt(record) → number                           unix ms; 30 days before expiry, clamped

EdgeConfig: { acme?, sites: Site[], insecure?, httpPort?, httpsPort? }
Site: { host, routes: Route[], compress?: ("gzip"|"zstd")[] }
Route: { match?: { path?, method? }, handler: (req, ctx) => Promise<Response> }
ForwardContext: { remoteIp, tls, host }
```

## @wess/atlas/server/ws
```
ws(config) → { websocket, rooms, upgrade, upgradeFrom }
WsConfig: { channels?, onOpen?, onMessage?, onClose?, upgradeData?(req) → ws.data, onError?(err, ws) }
  handler throw/rejection → onError + close(1011); handle runs only after join → true (channels with join)
channel(name, handlers) → Channel
createRooms() → { join, leave, leaveAll, broadcast, members }
WsConn<T>: wrapped ws with auto-JSON send
```

## @wess/atlas/server/sse
```
createSseChannel({ heartbeat?, topic? }) → { broadcast(event, data, id?), publish(topic, event, data, id?), pipe, clients }
eventStream(conn, generator, { heartbeat? }) → SSE response
SseClient: { id, topic?, lastEventId?, send(event, data, id?), close }
```

## @wess/atlas/auth
```
hash(password) → Promise<string>           Argon2id via Bun.password
verify(password, hashed) → Promise<bool>
token.sign(payload, secret, opts?) → Promise<string>   opts: { expiresIn: seconds, typ? } — always set expiresIn; verify doesn't require exp
token.verify(jwt, secret) → Promise<TokenPayload>
token.headerOf(jwt) | token.isAccessToken(header, claims) | token.ACCESS_TOKEN_TYP ("at+jwt")
createMemoryStore({ ttl?, maxEntries? }) → SessionStore dev/testing session store; ttl seconds expires entries
signup({ db, table, fields, onSuccess }) → PipeFn      onSuccess gets the new row without its password; 409 on duplicate reveals the account exists
login({ db, table, identity, password, onSuccess }) → PipeFn  same; the password column must be named as given; unknown accounts cost one dummy verify
requireAuth({ secret, acceptAccessTokens? }) → PipeFn  reads Bearer token, sets conn.assigns.auth; refuses OAuth access tokens and `purpose` tokens
isSessionToken(jwt, claims, { acceptAccessTokens? }) → bool   requireAuth's check, for custom guards
passwordReset({ db, table, secret, transport, expiresIn?, passwordField? }) → PipeFn  transport not awaited; token bound to the current hash
verifyPasswordReset(token, secret, currentHash(email)) → { email }   throws once the password has changed
passwordFingerprint(secret, passwordHash) → string
```

## @wess/atlas/auth/social
```
socialAuth({ secret, providers, cookie?, intentStore? }) → SocialAuth
  returnTo is opaque signed state; validate with localReturnPath(value) → string | null before redirecting
localReturnPath(value) → string | null      local-path check shared with sso (refuses control chars, `\`, `//`)
  SocialAuth: { providers,
                authorize(name, { scopes?, returnTo?, extraParams? }?) → { url, cookie },
                complete(name, conn) → { provider, tokens, profile, returnTo? },
                start(name, opts?) → PipeFn,                     302s + sets state cookie
                callback(name, { onSuccess, onError? }) → PipeFn  validates state, exchanges code, clears cookie }
Provider factories — each returns a `SocialProvider`:
  google({ clientId, clientSecret, redirectUri, hostedDomain?, prompt? })
  github({ clientId, clientSecret, redirectUri, allowSignup? })
  apple({ clientId, teamId, keyId, privateKey, redirectUri, responseMode? })
    mints ES256 client_secret JWT per exchange; default response_mode=form_post
  microsoft({ clientId, clientSecret, redirectUri, tenant?, prompt? })   tenant defaults to "common"
  facebook({ clientId, clientSecret, redirectUri, apiVersion?, profileFields? })
  twitter({ clientId, clientSecret?, redirectUri, userFields? })          Basic auth for confidential clients
  tiktok({ clientKey, clientSecret, redirectUri, userFields? })           uses `client_key`, comma-joined scopes, id is open_id
SocialProfile: { provider, id, email?, emailVerified?, name?, picture?, username?, raw }
TokenSet: { accessToken, tokenType?, expiresIn?, refreshToken?, idToken?, scope?, raw }
State + PKCE verifier live in a signed, HttpOnly, SameSite=lax cookie
  (`_atlas_oauth_state`, 10 min TTL). Override via cookie: { name?, path?, secure?, sameSite? }.
  Apple form_post (provider.crossSiteCallback) gets SameSite=None; Secure. Default callback errors are generic; details are logged.
```

## @wess/atlas/share
```
shareUrl(channel, content) → string           throws on unknown channel or missing url
share(content) → Record<ShareChannel, string> all eight URLs at once
listChannels() → { channel, label }[]         ordered list with display labels
channels                                       readonly ShareChannel[]
ShareChannel = "twitter" | "facebook" | "linkedin" | "reddit" | "whatsapp" | "telegram" | "sms" | "email"
ShareContent: { url, title?, text?, hashtags?, via?, phone?, to?, cc?, bcc? }
  url required; unknown fields ignored per channel.
Provider re-exports (each is a `ShareProvider { channel, label, build }`):
  twitter, facebook, linkedin, reddit, whatsapp, telegram, sms, email
shareEmail({ emailer, to, from?, replyTo?, sharerName?, product?, message?, content, brand?, accent? })
  → Promise<SendResult>                        dispatches a branded HTML email through @wess/atlas/email
renderShareEmailMessage(opts) → { subject, html, text }   pure preview/render
```

## @wess/atlas/email
```
createEmailer({ apiKey?, from? }) → Emailer    auto-picks Resend if both set, else console
createResendEmailer({ apiKey, from }) → Emailer
createConsoleEmailer({ redact? }) → Emailer    dev fallback; logs and returns ok:true
  NODE_ENV=production: warns once, redacts URLs/tokens in logged mail
Emailer: { enabled, send(msg) → Promise<SendResult> }
EmailMessage: { to, subject, html, text?, replyTo?, from? }
SendResult: { ok: true, id?, logged? } | { ok: false, error }
inviteEmail(opts) | passwordResetEmail(opts) → { subject, html, text }
layout({ title, body, brand?, footer?, accent? }) → string
escapeHtml(s) → string                          always wrap untrusted input
```

## @wess/atlas/notify
```
createConfiguredNotifier({ apns?, fcm?, console? }) → Notifier
createNotifier(providers) → Notifier
Notifier: { send(message), sendMany(messages) } → NotifyResult | NotifyResult[]
NotifyMessage: { to, title?, body, data?, badge?, sound?, imageUrl?, collapseKey?, ttlSeconds?, priority? }
createApnsProvider({ teamId, keyId, privateKey, topic, production? }) → NotifyProvider
createFcmProvider({ projectId, clientEmail, privateKey }) → NotifyProvider
serveNotify({ notifier, token, hostname?, port?, maxBodyBytes? }) → NotifyServer
createNotifySubprocess({ config, bun? }) → NotifySubprocess
```

APNs uses token authentication; FCM uses the HTTP v1 API and service-account OAuth. The HTTP service requires a
bearer token. Subprocess configuration travels over stdin rather than command arguments.

## @wess/atlas/oauth
```
oauthRoutes(cfg, { basePath?, adminBasePath? }) → Route[]   all OAuth endpoints
  cfg.secret: a dedicated OAUTH_SECRET; access tokens are typ at+jwt and refused by requireAuth by default
  cfg.issuer?: public issuer URL (default from Host — set it in production)
  /revoke authenticates confidential clients; a replayed auth code revokes that client's refresh tokens for the user
  /end_session (GET or POST) ends a session only for a valid id_token_hint for client_id;
    onEndSession({ userId, logoutToken, issuer, clientId, backchannelLogoutUri })
  cfg.registration?: { enabled, allowRedirect?(uri), rateLimit?(req), scopes? }   RFC 7591 POST {base}/register;
    public clients only (auth method none, PKCE, authorization_code + refresh_token); redirects https or http loopback,
    no fragments; registration_endpoint appears in discovery only when enabled
  cfg.resources?: string[]   RFC 8707: resource on authorize/token must be listed (else invalid_target) and becomes aud;
    unset → resource ignored
verifyAccessToken(tokenOrRequest, { secret, audience?, scopes? }) → Promise<AccessTokenClaims | null>
  only typ at+jwt access tokens from this AS; null on any failure, never throws
oauthAuthorizeRoutes(cfg, base) | oauthTokenRoutes | oauthRevokeRoutes | oauthRegistrationRoutes
oauthDeviceRoutes | oauthDiscoveryRoutes | oauthClientRoutes(cfg, adminBase)
isRegistrableRedirect(uri) | matchResource(cfg, resource)
findClient(db, id) | verifyClientCredentials(db, id, secret)
sweepExpired(cfg) | sweepExpiredAuthCodes | sweepExpiredRefreshTokens | sweepExpiredDeviceCodes(cfg)
helpers: parseScope, formatScope, includesScopes, isAllowedRedirect, issuerFor(cfg, req), issuerFromRequest,
         verifyPkceS256, randomId, shortId, sha256, newUserCode, normalizeUserCode
constants: ACCESS_TOKEN_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS,
           AUTH_CODE_TTL_SECONDS, DEVICE_CODE_TTL_SECONDS, DEVICE_POLL_INTERVAL_SECONDS
types: OAuthConfig, OAuthUser, ClientRow, AuthCodeRow, RefreshTokenRow,
       DeviceCodeRow, OAuthAuditEvent, RequestContext, RegistrationConfig,
       AccessTokenClaims, VerifyAccessTokenOptions, ResourceMatch
```

## @wess/atlas/sso
```
mountSso(cfg: SsoConfig) → readonly Route[]            mount /login + /callback + /backchannel-logout
ensureSsoStateTable(db, table?)                        idempotent CREATE TABLE IF NOT EXISTS
sweepExpiredSsoState(db, table?)                       prune expired state rows (10m TTL)
clearDiscoveryCache()                                  for tests / hot-reload

SsoConfig: { db, issuerUrl, clientId, clientSecret,
             onAuthenticated(db, claims) → { localUserId, displayName? },
             issueSession(conn, user, claims) → Conn,
             redirectUri? (set in production; default trusts Host), scopes?, basePath?, defaultPostLoginPath?, stateTable?,
             findLocalUserBySub?(db, sub), invalidateSessions?(db, { sub, localUserId }) }
IdTokenClaims: { sub, iss, aud, email?, email_verified?, name?, preferred_username?, picture?, ... }
DiscoveryDoc: { issuer, authorization_endpoint, token_endpoint, jwks_uri, userinfo_endpoint?, end_session_endpoint? }
return_to must pass localReturnPath, else defaultPostLoginPath; error descriptions are generic, details logged
```

## @wess/atlas/security
```
withSecurityHeaders(fetch, { dev?, csp?, disableCsp? }) → fetch     HSTS/CSP/COOP/CORP + req.peerIp shim
developmentCsp | productionCsp                                       string CSP presets
decideInline(mime, name, wantInline) → { contentType, disposition }  safe-MIME allowlist for inline
createDbRateLimit({ db }) | createMemoryRateLimit({ maxEntries? }) → RateLimit      .check(bucket, max, windowSec) .reset(bucket) .sweep(olderThanSec)
  memory limiter evicts the oldest bucket at capacity, never refuses
clientIp(req, { trustedProxies? }) → string                          honors X-Forwarded-For only via trusted proxy
addressKey(ip) → string                                              IPv6 grouped by /64 for rate-limit keys
userAgent(req) → string | undefined
parseTrustedProxies(env) → string[]
createAuditLogger({ db }) → { log(event), ... }                      fire-and-forget; never throws
createSessionStore<U>({ db, secret, ttlSeconds, payload? }) → SessionStore     DB-backed JWT sessions; default payload drops /password|secret|token/i fields
  .issue(user, ctx) .isActive(jti) .touch(jti) .revoke(jti, userId) .revokeAll(userId, keep?) .sweepExpired()
newJti() → string
generateSecret() → string                       TOTP base32 secret
totpAt(secret, epochSec) → string               6-digit code at time
verifyTotp(secret, code, { window?, afterStep? }) → bool    window=1 accepts ±30s
matchTotp(secret, code, { window?, afterStep? }) → step | null   store the step, pass it as afterStep to stop replays
otpauthUrl({ secret, account, issuer }) → string
generateBackupCodes(n?) → string[]              store hashed
base32Encode(bytes) | base32Decode(str)
```

## @wess/atlas/storage
```
createStore({ endpoint, bucket, region, accessKey, secretKey }) → Store
upload(store, { key, body, contentType?, acl?, maxBytes?, signal? }) → Promise
download(store, key) → Promise<Response>
list(store, prefix?) → Promise<ListResult>
remove(store, key) → Promise
stat(store, key) → Promise<{ size, contentType, etag } | null>   signed HEAD, null on 404
presign(store, key, { expires?, method?, query? }) → string     query = extra signed params
```

## @wess/atlas/cache
```
createCache({ url }) → Cache               Redis-backed
createMemoryCache() → Cache                 in-memory for dev
cached(cache, prefix, fn, { ttl? }) → cached function
invalidate(cache, prefix, ...args) → Promise
```

## @wess/atlas/request
```
request(url, opts?) → Promise<Response>     opts: { json, headers, method, body, retry, timeout (ms) }
createClient({ baseUrl, headers?, retry?, interceptors?, timeout? }) → Client
  Client: .get .post .put .patch .del .request — all return Promise<Response>
  paths start with "/" (or same-origin absolute URL); cross-origin paths throw
withRetry(fn, { attempts?, delay?, backoff?, retryOn? })
github({ token }) | stripe({ key }) | openai({ key }) | resend({ key })
  preconfigured clients — import from @wess/atlas/request/providers
```

## @wess/atlas/cli
```
cli(name, commands)                  run CLI with command definitions
command(name, { flags?, run })       define a command
flag(short, { type, default? })      define a flag
parseArgs(argv, flags) → ParsedArgs
foreman(procs) | parseProcfile(str)  process manager
@wess/atlas/cli/scaffold: questions | applyDefaults | generateProject | initCommand
@wess/atlas/cli/docs: docsCommand

CLI surface:
  atlas init [-y] [-n name]            scaffold a new project
  atlas add <pkg>...                   install @wess/atlas/* packages
  atlas check                         reject local Atlas paths and legacy aliases
  atlas dev                             foreman → Procfile
  atlas migrate up|down|status|new <name>   DATABASE_URL, --dir (default ./migrations)
  atlas mcp [--stdio]                   start MCP server (newline framing with --stdio)
  atlas docs [<pkg>|<doc>|<root>]      print canonical documentation to stdout
  atlas skills [<name>]                list or print agent skills
  atlas skills install [names] [-d dir]  copy skills into a project (default .claude/skills)
```

## @wess/atlas/ui
```
@wess/atlas/ui/styles.css  compiled stylesheet; import once
@wess/atlas/ui/components  ActionIcon Alert Anchor AppShell Badge Breadcrumbs Button Checkbox Code Collapse
                           ColorModeControl Divider Group Loader MultiSelect NavLink NumberInput Pagination Paper
                           PasswordInput ScrollArea Select SimpleGrid Stack Table Tabs Text Textarea TextInput Title
@wess/atlas/ui/headless    useLocation navigate isPlainClick useColorMode ColorModeProvider useTabs useListbox colorModeScript
                           useForm useField useDisclosure useControllable useDebounced pageRange normalizeOptions
@wess/atlas/ui/factory     component({ name, element?, variants?, defaults? }) compound(root, parts)
                           createField(kind, (control, props) => node) colors sizes cx splitSystem
@wess/atlas/ui/provider    AtlasProvider({ theme?, defaultMode?, defaultScheme? }) AppShell({ nav?, header? })
@wess/atlas/ui/forms       createForm({ initial?, schema?, onSubmit }) TextField SelectField SubmitButton
@wess/atlas/ui/table       createTable TextColumn DateColumn ActionColumn
@wess/atlas/ui/auth        LoginPage SignupPage ResetPasswordPage
@wess/atlas/ui/storage     FileUpload ImagePreview
@wess/atlas/ui/nav         Sidebar NavLink Breadcrumb
@wess/atlas/ui/cache       CacheInspector CacheStatus
@wess/atlas/ui/ai          ChatWindow MessageBubble PromptInput AiSearch GenerateButton
```
`color` props take tones: `primary`, `danger`, `success`, `accent`, `neutral`. Schemes are `nord` (default) and `atlas`; modes are `light`, `dark`, and `system` (default). Navigation uses real paths through the History API, never `#` routes or view state. Sass is a repository dev dependency; releases ship compiled CSS. See `packages/ui/AGENTS.md`.

## @wess/atlas/admin
```
admin({ db, models, basePath?, auth?, allowUnauthenticated? }) → { mount, routes }
  auth: { secret, authorize(claims), login?({ email, password }) → claims | null, sessionSeconds?, rateLimit?, revocations?, trustedProxies?, trustedOrigins? }
createMemoryRevocations() | createDbRevocations({ db, table? }) → Revocations   signed-out session ids
model({ schema, listFields?, searchFields?, filterFields?, relations?, actions?, bulkActions?, readOnly?, editableFields? }) → ModelConfig
  create/update write schema columns only (minus primary keys), narrowed by editableFields; action ids must be an array
  bearer and cookie auth refuse OAuth access tokens and purpose tokens; login throttling keys IPv6 by /64
@wess/atlas/admin/ui: AdminApp AdminSidebar Dashboard ModelList Detail Create FilterBuilder QueryBuilder BulkBar
Screens: {base} {base}/login {base}/query {base}/models/:table {base}/models/:table/new {base}/models/:table/records/:id
Server: {base}/api/* {base}/session (POST sign in, GET state, DELETE sign out) {base}/assets/entry.js|entry.css
```

## @wess/atlas/mcp
```
createContext(opts?) → AtlasMcpContext      opts: { db?, cache?, routes?, config?, storage?, migrationsDir?, logBuffer?, allowWrites? }
  db.query is read-only and WRITES: tools (migrate.up/down, cache.set/del/flush) are hidden unless allowWrites (atlas mcp: ATLAS_MCP_ALLOW_WRITES=1)
collectTools(ctx) → Tool[]                  tools auto-register from what's in ctx
createMcpServer(tools, ctx, { framing? }) → McpServer
  framing: "content-length" by default; "newline" for standard MCP stdio
defineTool<C = AtlasMcpContext>({ name, title?, description, inputSchema, handler(params, ctx: C), annotations? }) → Tool<C>
McpServer: .start() .stop()

createMcpHttpHandler<P, C = AtlasMcpContext>({
  tools: Tool<McpHttpContext<P, C>>[] | (principal, request) → tools | Promise<tools>,
  authorize: (request) → Promise<P | null>, ctx?, resourceMetadataUrl?, allowedOrigins?,
  serverInfo?, instructions?, maxBodyBytes? (1 MiB)
}) → (request: Request) → Promise<Response>
  Streamable HTTP, stateless; protocol 2025-11-25 | 2025-06-18 | 2025-03-26 negotiated on initialize
  POST one JSON-RPC message → application/json; notifications/responses → 202; GET → 405
  null principal → 401 WWW-Authenticate: Bearer resource_metadata="…"[, error="invalid_token"]
  Origin present and not in allowedOrigins → 403; non-JSON → 415; over cap → 413
  handler ctx = { ...ctx, principal, request }; a throwing tool → result { isError: true, content: [message] }
protectedResourceMetadata({ resource, authorizationServers, scopesSupported?, resourceName? }) → RFC 9728 body
protectedResourceResponse(opts) → Response
resourceMetadataUrl(resource) → https://host/.well-known/oauth-protected-resource/<path>
resourceMetadataPaths(resource) → [path-specific, bare] well-known paths to serve

Always-on tools (independent of context):
  docs.list                              list package, guide, and root documentation sources
  docs.read({ package?, doc?, root? })   read one canonical source (names from docs.list only); docs/agents.md is the grounding guide
```

## @wess/atlas/ai
```
createProvider({ provider, key?, baseUrl? }) → AiProvider   provider: "openai"|"anthropic"|"ollama"
  key: required openai/anthropic; optional ollama (Bearer, for Ollama Cloud). baseUrl: optional on all three
createConversation(system?) → Conversation
addMessage(conv, msg) → Conversation
send(provider, conv, content, opts?) → { conversation, response }
userMessage|assistantMessage|systemMessage(content) → Message
toolMessage(toolCallId, content) → Message
chatStream: provider.chatStream(opts) → AsyncIterable
collectStream(stream) → ChatResponse
streamToSse(stream) → ReadableStream
parseSSE(text) → events
embed(provider, input) → number[][]        input: string | string[]
cosineSimilarity(a, b) → number
createVectorStore() → { add, search, size }
generateJson<T>(provider, prompt, opts?) → T
tool(name, desc, parameters) → ToolDef
index(rag, id, text, metadata?) → Promise  rag: { ai, store, topK? }
query(rag, question) → { answer, sources }
runAgent({ ai, system?, tools, maxIterations?, approve? }, prompt) → { response, messages, iterations }
  approve(call) → boolean|Promise<boolean>; false refuses the call. Throwing handlers and bad args become "Error: …" tool results
runAgentTurn(agent, prompt, { history?, signal?, onEvent? }) → { response, messages, iterations, stopReason }
  onEvent streams text and tool progress; pass messages as the next turn's history
withAi(provider) → PipeFn                  adds ai to conn.assigns
```

## @wess/atlas/acp

```
serveAcp({ agentInfo, createAgent, allowMcpServer?, onError? }, transport?) → Promise<void>
  createAgent({ cwd }) → AgentOptions; scoped to one ACP session
  allowMcpServer(server, cwd) → boolean; allow editor-supplied stdio subprocesses
  transport defaults to stdin and stdout; sessions stream updates and accept cancellation
```

## Dependency baseline

Atlas 0.5 uses Zod 4, React 19.3, and TanStack Table 9.
Table column helpers return TanStack v9 column definitions. Pass object or array
rows to `createTable`; its search, sorting, and pagination options are unchanged.

Memory sessions and rate-limit buckets default to 10,000 entries and refuse new entries at capacity. SSE buffers at most 256 KiB per client; slow consumers reconnect. Cache misses for the same key share one load. SQLite transactions serialize access to their connection; use `tx` inside callbacks. Admin query fields must belong to registered schemas; query limits default to 100 and cap at 1000. SSO state is browser-bound and single-use, return destinations are local, and logout checks issuer/audience plus replay protection.

Scaffolds and `atlas add` select coordinated, versioned `@wess/atlas` libraries from
versioned GitHub release assets. Emitted imports use public `@wess/atlas/*` paths. Template installs
generate fresh authentication secrets and keep the CLI in development dependencies.
Applications must install without a local Atlas checkout. See README.md for release status.

Storage uploads hash Blobs incrementally and spool one-shot streams to private temporary
files instead of buffering whole uploads. `maxBytes` defaults to 5 GiB; set a smaller
application limit. `signal` cancels preparation and transport. Temporary files are removed
after success, failure, or cancellation. Keys preserve reserved characters and Unicode;
dot path segments are rejected. `/storage/signing#signRequest` accepts a precomputed
`payloadHash` when signing a body hashed by the caller.

Admin auth requires `{ secret, authorize: claims => boolean | Promise<boolean> }`; authenticated users without permission receive 403. Add `login` to enable the sign-in screen, which issues an `HttpOnly`, `SameSite=Strict` session cookie; cookie writes must be same-origin and sign-out revokes the session id; attempts are limited per address and account, per address, and per account, so one client can't lock an account out (`rateLimit` and `revocations` share state across processes). The browser bundle ships prebuilt, so serving admin needs no React in the application. Anonymous admin configuration requires explicit `allowUnauthenticated: true` for local development and is rejected in production. Browser admin components are exported from `@wess/atlas/admin/ui`, keeping UI dependencies out of server startup. CMS administrator registration requires the generated `ADMIN_SETUP_SECRET` via `X-Setup-Token`.
