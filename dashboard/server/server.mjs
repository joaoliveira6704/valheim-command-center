import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_DIR = process.env.APP_DIR || path.resolve(__dirname, '..')
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.join(APP_DIR, 'public')
const DATA_DIR = process.env.DATA_DIR || path.resolve(APP_DIR, '..', 'data')
const STATE_FILE = path.join(DATA_DIR, 'state.json')
const AUDIT_FILE = path.join(DATA_DIR, 'audit.jsonl')
const PORT = Number(process.env.PORT || 8080)
const AGENT_SOCKET = process.env.AGENT_SOCKET || '/run/valheim-agent/agent.sock'
const MOCK = process.env.MOCK_AGENT === '1'
const DEV_NO_AUTH = process.env.DEV_NO_AUTH === '1'
const APP_VERSION = '1.0.0'
const COOKIE = 'vcc_session'
const SESSION_MS = 7 * 24 * 60 * 60 * 1000
const MAX_BODY = 1024 * 1024

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
}

class HttpError extends Error {
  constructor(status, message, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

function nowIso() {
  return new Date().toISOString()
}

function defaultState() {
  return {
    version: 1,
    createdAt: nowIso(),
    users: [],
    sessions: {},
    settings: {
      serverName: 'Valheim',
      timezone: 'UTC',
      autoRefreshSeconds: 5,
      updateCheckHours: 6,
      backupReminderHours: 24,
      scheduledRestart: '',
      scheduledBackupHours: 0,
      agentSocket: AGENT_SOCKET,
      agentToken: '',
    },
    scheduler: {},
    audit: [],
  }
}

let state = defaultState()
let stateWriteTimer = null
let saveChain = Promise.resolve()

async function ensureDataDir() {
  await fsp.mkdir(DATA_DIR, { recursive: true, mode: 0o700 })
  try {
    await fsp.chmod(DATA_DIR, 0o700)
  } catch {
    /* best effort */
  }
}

async function loadState() {
  await ensureDataDir()
  try {
    const raw = await fsp.readFile(STATE_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    state = {
      ...defaultState(),
      ...parsed,
      settings: { ...defaultState().settings, ...(parsed.settings || {}) },
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
      audit: Array.isArray(parsed.audit) ? parsed.audit.slice(0, 400) : [],
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('[state] load failed:', err.message)
    state = defaultState()
  }
  pruneSessions()
  await persistState()
}

function pruneSessions() {
  const now = Date.now()
  for (const [tokenHash, session] of Object.entries(state.sessions || {})) {
    if (!session || session.expiresAt < now) delete state.sessions[tokenHash]
  }
}

async function persistState() {
  clearTimeout(stateWriteTimer)
  stateWriteTimer = null
  const snapshot = JSON.stringify(state, null, 2)
  saveChain = saveChain.then(async () => {
    const tmp = `${STATE_FILE}.tmp-${process.pid}`
    await fsp.writeFile(tmp, snapshot, { mode: 0o600 })
    await fsp.rename(tmp, STATE_FILE)
    try {
      await fsp.chmod(STATE_FILE, 0o600)
    } catch {
      /* best effort */
    }
  })
  return saveChain
}

function schedulePersist() {
  if (stateWriteTimer) return
  stateWriteTimer = setTimeout(() => {
    persistState().catch((err) => console.error('[state] save failed:', err.message))
  }, 200)
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex')
}

function scryptHash(password, salt) {
  return crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex')
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a))
  const bb = Buffer.from(String(b))
  if (ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}

function base32Encode(buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of buffer) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31]
  return output
}

function base32Decode(input) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const clean = String(input).toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const bytes = []
  for (const char of clean) {
    const index = alphabet.indexOf(char)
    if (index === -1) continue
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

function totpCode(secret, counter) {
  const key = base32Decode(secret)
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(counter))
  const digest = crypto.createHmac('sha1', key).update(buf).digest()
  const offset = digest[digest.length - 1] & 0x0f
  const code = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  return String(code).padStart(6, '0')
}

function verifyTotp(secret, code, window = 1) {
  if (!secret || !/^\d{6}$/.test(String(code || ''))) return false
  const counter = Math.floor(Date.now() / 30000)
  for (let offset = -window; offset <= window; offset += 1) {
    if (safeEqual(totpCode(secret, counter + offset), String(code))) return true
  }
  return false
}

function makeTotpSecret() {
  return base32Encode(crypto.randomBytes(20))
}

function otpauthUri(secret, username) {
  const issuer = 'Valheim Command Center'
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(username)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
}

function parseCookies(header = '') {
  const out = {}
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (key) out[key] = decodeURIComponent(value)
  }
  return out
}

function getUserFromRequest(req) {
  if (DEV_NO_AUTH) {
    return { id: 'demo', username: 'demo', totpEnabled: false, createdAt: nowIso() }
  }
  const token = parseCookies(req.headers.cookie || '')[COOKIE]
  if (!token) return null
  const hash = sha256(token)
  const session = state.sessions[hash]
  if (!session) return null
  if (session.expiresAt < Date.now()) {
    delete state.sessions[hash]
    schedulePersist()
    return null
  }
  const user = state.users.find((u) => u.id === session.userId)
  if (!user) return null
  return user
}

function publicUser(user) {
  if (!user) return null
  return {
    id: user.id,
    username: user.username,
    totpEnabled: Boolean(user.totpEnabled),
    createdAt: user.createdAt,
  }
}

function authState(req) {
  const user = getUserFromRequest(req)
  return {
    setupRequired: DEV_NO_AUTH ? false : state.users.length === 0,
    authenticated: Boolean(user),
    user: publicUser(user),
    mock: MOCK,
  }
}

function sessionAuthState(user) {
  return {
    setupRequired: false,
    authenticated: true,
    user: publicUser(user),
    mock: MOCK,
  }
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(body)
}

function sendBinary(res, status, buffer, contentType, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': buffer.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  })
  res.end(buffer)
}

function agentBlob(payload) {
  if (typeof payload?.data !== 'string') throw new HttpError(502, 'Agent returned an empty map response', 'map_empty')
  return Buffer.from(payload.data, 'base64')
}

function setCookie(req, res, token, maxAgeSeconds) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted ? '; Secure' : ''
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`,
  )
}

function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)
}

function clientIp(req) {
  if (!req) return 'scheduler'
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.length) return forwarded.split(',')[0].trim()
  return req.socket?.remoteAddress || 'unknown'
}

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > limit) {
        reject(new HttpError(413, 'Request body too large', 'body_too_large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new HttpError(400, 'Invalid JSON body', 'invalid_json'))
      }
    })
    req.on('error', reject)
  })
}

function appendAudit(req, user, action, detail, ok = true) {
  const entry = {
    id: crypto.randomUUID(),
    ts: nowIso(),
    user: user?.username || 'system',
    action,
    detail: detail ? String(detail).slice(0, 500) : undefined,
    ok,
    ip: clientIp(req),
  }
  state.audit.unshift(entry)
  state.audit = state.audit.slice(0, 400)
  schedulePersist()
  fsp
    .appendFile(AUDIT_FILE, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
    .catch((err) => console.error('[audit] append failed:', err.message))
  return entry
}

function agentHeaders() {
  const token = state.settings.agentToken
  if (!token) throw new HttpError(503, 'Host agent token is not configured', 'agent_not_configured')
  return { Authorization: `Bearer ${token}` }
}

function agentRequest(pathname, { method = 'GET', body, timeout = 20000 } = {}) {
  if (MOCK) return Promise.resolve(mockAgentRequest(pathname, method, body))
  const headers = { ...agentHeaders(), Accept: 'application/json' }
  let payload = null
  if (body !== undefined) {
    payload = Buffer.from(JSON.stringify(body))
    headers['Content-Type'] = 'application/json'
    headers['Content-Length'] = String(payload.length)
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      { socketPath: state.settings.agentSocket || AGENT_SOCKET, path: pathname, method, headers },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let data = null
          if (text) {
            try {
              data = JSON.parse(text)
            } catch {
              data = { raw: text }
            }
          }
          if ((res.statusCode || 500) >= 400) {
            const message = data?.error || data?.message || `Host agent returned ${res.statusCode}`
            reject(new HttpError(res.statusCode === 401 ? 502 : res.statusCode || 502, message, data?.code || 'agent_error'))
          } else {
            resolve(data || {})
          }
        })
      },
    )
    req.setTimeout(timeout, () => req.destroy(new Error('Host agent timed out')))
    req.on('error', (err) => {
      if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') {
        reject(new HttpError(503, 'Host agent is offline. Install or start valheim-agent.', 'agent_offline'))
      } else {
        reject(new HttpError(502, `Host agent error: ${err.message}`, 'agent_error'))
      }
    })
    if (payload) req.write(payload)
    req.end()
  })
}

async function requireAgent(pathname, options) {
  try {
    return await agentRequest(pathname, options)
  } catch (err) {
    if (err instanceof HttpError) throw err
    throw new HttpError(502, err.message || 'Host agent error', 'agent_error')
  }
}

function proxyDownload(req, res, pathname, filename) {
  if (MOCK) {
    res.writeHead(200, {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    })
    res.end('Valheim Command Center mock backup\n')
    return
  }
  let headers
  try {
    headers = agentHeaders()
  } catch (err) {
    return agentErrorResponse(req, res, err)
  }
  const upstream = http.request(
    { socketPath: state.settings.agentSocket || AGENT_SOCKET, path: pathname, method: 'GET', headers },
    (up) => {
      if ((up.statusCode || 500) >= 400) {
        up.resume()
        return sendJson(res, up.statusCode || 502, { error: 'Backup download failed', code: 'backup_download_failed' })
      }
      res.writeHead(200, {
        'Content-Type': up.headers['content-type'] || 'application/gzip',
        'Content-Disposition': up.headers['content-disposition'] || `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        ...(up.headers['content-length'] ? { 'Content-Length': up.headers['content-length'] } : {}),
      })
      up.pipe(res)
    },
  )
  upstream.on('error', (err) => {
    if (!res.headersSent) agentErrorResponse(req, res, err)
    else res.end()
  })
  req.on('close', () => upstream.destroy())
  upstream.end()
}

function proxySse(req, res, pathname) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write(': connected\n\n')

  if (MOCK) {
    const entries = mockLogEntries(30)
    for (const entry of entries) res.write(`data: ${JSON.stringify(entry)}\n\n`)
    let index = 0
    const timer = setInterval(() => {
      const entry = mockNextLog(index++)
      res.write(`data: ${JSON.stringify(entry)}\n\n`)
    }, 4200)
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000)
    req.on('close', () => {
      clearInterval(timer)
      clearInterval(heartbeat)
    })
    return
  }

  let headers
  try {
    headers = { ...agentHeaders(), Accept: 'text/event-stream' }
  } catch (err) {
    res.write(`data: ${JSON.stringify({ ts: nowIso(), level: 'error', message: err.message })}\n\n`)
    res.end()
    return
  }

  const upstream = http.request(
    { socketPath: state.settings.agentSocket || AGENT_SOCKET, path: pathname, method: 'GET', headers },
    (up) => {
      if ((up.statusCode || 500) >= 400) {
        res.write(`data: ${JSON.stringify({ ts: nowIso(), level: 'error', message: `Agent log stream failed (${up.statusCode})` })}\n\n`)
        res.end()
        up.resume()
        return
      }
      up.on('data', (chunk) => res.write(chunk))
      up.on('end', () => res.end())
      up.on('error', () => res.end())
    },
  )
  upstream.setTimeout(0)
  upstream.on('error', (err) => {
    res.write(`data: ${JSON.stringify({ ts: nowIso(), level: 'error', message: `Agent log stream offline: ${err.message}` })}\n\n`)
    res.end()
  })
  req.on('close', () => upstream.destroy())
  upstream.end()
}

function serveStatic(req, res, pathname) {
  let relative
  try {
    relative = decodeURIComponent(pathname)
  } catch {
    return sendJson(res, 400, { error: 'Bad path' })
  }
  if (relative === '/' || relative === '') relative = '/index.html'
  const target = path.resolve(PUBLIC_DIR, `.${relative}`)
  if (!target.startsWith(PUBLIC_DIR + path.sep) && target !== PUBLIC_DIR) {
    return sendJson(res, 403, { error: 'Forbidden' })
  }
  fs.stat(target, (err, stat) => {
    if (err || !stat.isFile()) {
      if (path.extname(relative)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
      const fallback = path.join(PUBLIC_DIR, 'index.html')
      fs.readFile(fallback, (indexErr, data) => {
        if (indexErr) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Dashboard build missing. Run npm run build and deploy the public folder.')
          return
        }
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' })
        res.end(data)
      })
      return
    }
    const ext = path.extname(target).toLowerCase()
    const isAsset = relative.startsWith('/assets/')
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    fs.createReadStream(target).pipe(res)
  })
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
  )
}

function agentErrorResponse(req, res, err) {
  const status = err instanceof HttpError ? err.status : 502
  const code = err instanceof HttpError ? err.code : 'agent_error'
  const message = err.message || 'Host agent error'
  if (status >= 500) console.error('[agent]', code, message)
  sendJson(res, status, { error: message, code })
}

const LOGIN_WINDOW_MS = 5 * 60 * 1000
const LOGIN_MAX = 8
const loginAttempts = new Map()

function loginRateLimit(req) {
  const key = clientIp(req)
  const now = Date.now()
  const item = loginAttempts.get(key)
  if (!item || now - item.startedAt > LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { startedAt: now, count: 1 })
    return true
  }
  item.count += 1
  return item.count <= LOGIN_MAX
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 10) {
    throw new HttpError(400, 'Password must be at least 10 characters', 'weak_password')
  }
  if (password.length > 200) throw new HttpError(400, 'Password is too long', 'invalid_password')
}

function validateUsername(username) {
  const value = String(username || '').trim()
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(value)) {
    throw new HttpError(400, 'Username must be 3-40 characters (letters, numbers, . _ -)', 'invalid_username')
  }
  return value
}

async function handleApi(req, res, url) {
  const pathname = url.pathname
  const method = req.method || 'GET'
  const user = getUserFromRequest(req)

  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      app: 'valheim-command-center',
      version: APP_VERSION,
      setupRequired: DEV_NO_AUTH ? false : state.users.length === 0,
      authenticated: Boolean(user),
      mock: MOCK,
    })
  }

  if (pathname === '/api/auth/state' && method === 'GET') {
    return sendJson(res, 200, authState(req))
  }

  if (pathname === '/api/auth/setup' && method === 'POST') {
    if (state.users.length > 0) throw new HttpError(409, 'Setup has already been completed', 'setup_complete')
    const body = await readBody(req)
    const username = validateUsername(body.username || 'admin')
    validatePassword(body.password)
    const agentToken = String(body.agentToken || '').trim()
    if (agentToken.length < 8) throw new HttpError(400, 'Paste the agent token printed by install-agent.sh', 'invalid_agent_token')
    const salt = crypto.randomBytes(16).toString('hex')
    const id = crypto.randomUUID()
    state.users.push({
      id,
      username,
      salt,
      passwordHash: scryptHash(body.password, salt),
      totpEnabled: false,
      totpSecret: '',
      createdAt: nowIso(),
    })
    state.settings.agentToken = agentToken
    if (body.serverName) state.settings.serverName = String(body.serverName).slice(0, 80)
    await persistState()
    const token = randomToken()
    state.sessions[sha256(token)] = { userId: id, expiresAt: Date.now() + SESSION_MS, createdAt: Date.now() }
    schedulePersist()
    setCookie(req, res, token, SESSION_MS / 1000)
    appendAudit(req, { username }, 'setup', 'Dashboard initialized')
    let warning
    try {
      await agentRequest('/health')
    } catch (err) {
      warning = err.message
    }
    return sendJson(res, 200, { ...sessionAuthState(state.users[0]), warning })
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    if (!loginRateLimit(req)) throw new HttpError(429, 'Too many login attempts. Try again in a few minutes.', 'rate_limited')
    const body = await readBody(req)
    const username = String(body.username || '').trim()
    const account = state.users.find((u) => u.username.toLowerCase() === username.toLowerCase())
    if (!account) throw new HttpError(401, 'Invalid username or password', 'invalid_credentials')
    const hash = scryptHash(String(body.password || ''), account.salt)
    if (!safeEqual(hash, account.passwordHash)) throw new HttpError(401, 'Invalid username or password', 'invalid_credentials')
    if (account.totpEnabled) {
      if (!verifyTotp(account.totpSecret, body.totp)) {
        throw new HttpError(401, 'A valid authenticator code is required', 'totp_required')
      }
    }
    const token = randomToken()
    state.sessions[sha256(token)] = {
      userId: account.id,
      expiresAt: Date.now() + SESSION_MS,
      createdAt: Date.now(),
    }
    schedulePersist()
    setCookie(req, res, token, SESSION_MS / 1000)
    appendAudit(req, account, 'login', 'Signed in')
    return sendJson(res, 200, sessionAuthState(account))
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const token = parseCookies(req.headers.cookie || '')[COOKIE]
    if (token) delete state.sessions[sha256(token)]
    schedulePersist()
    clearCookie(res)
    if (user) appendAudit(req, user, 'logout', 'Signed out')
    return sendJson(res, 200, { ok: true })
  }

  if (!user && !DEV_NO_AUTH) throw new HttpError(401, 'Authentication required', 'unauthenticated')

  if (pathname === '/api/me' && method === 'GET') {
    return sendJson(res, 200, { user: publicUser(user) })
  }

  if (pathname === '/api/auth/totp/start' && method === 'POST') {
    const account = state.users.find((u) => u.id === user.id)
    if (!account) throw new HttpError(404, 'User not found', 'not_found')
    const secret = makeTotpSecret()
    account.pendingTotpSecret = secret
    await persistState()
    return sendJson(res, 200, { secret, uri: otpauthUri(secret, account.username) })
  }

  if (pathname === '/api/auth/totp/enable' && method === 'POST') {
    const body = await readBody(req)
    const account = state.users.find((u) => u.id === user.id)
    if (!account?.pendingTotpSecret) throw new HttpError(400, 'Start authenticator setup first', 'totp_not_started')
    if (!verifyTotp(account.pendingTotpSecret, body.code)) throw new HttpError(400, 'That code is not valid', 'invalid_totp')
    account.totpSecret = account.pendingTotpSecret
    account.totpEnabled = true
    delete account.pendingTotpSecret
    await persistState()
    appendAudit(req, user, 'totp.enable', 'Two-factor authentication enabled')
    return sendJson(res, 200, { ok: true })
  }

  if (pathname === '/api/auth/totp/disable' && method === 'POST') {
    const body = await readBody(req)
    const account = state.users.find((u) => u.id === user.id)
    if (!account) throw new HttpError(404, 'User not found', 'not_found')
    const hash = scryptHash(String(body.password || ''), account.salt)
    if (!safeEqual(hash, account.passwordHash)) throw new HttpError(401, 'Password is incorrect', 'invalid_password')
    account.totpEnabled = false
    account.totpSecret = ''
    await persistState()
    appendAudit(req, user, 'totp.disable', 'Two-factor authentication disabled')
    return sendJson(res, 200, { ok: true })
  }

  if (pathname === '/api/settings' && method === 'GET') {
    return sendJson(res, 200, { settings: publicSettings() })
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    const body = await readBody(req)
    const s = state.settings
    if (body.serverName !== undefined) s.serverName = String(body.serverName).slice(0, 80)
    if (body.timezone !== undefined) s.timezone = String(body.timezone).slice(0, 80)
    if (body.autoRefreshSeconds !== undefined) s.autoRefreshSeconds = Math.max(2, Math.min(60, Number(body.autoRefreshSeconds) || 5))
    if (body.updateCheckHours !== undefined) s.updateCheckHours = Math.max(0, Math.min(168, Number(body.updateCheckHours) || 0))
    if (body.backupReminderHours !== undefined) s.backupReminderHours = Math.max(0, Math.min(720, Number(body.backupReminderHours) || 0))
    if (body.scheduledRestart !== undefined) {
      const value = String(body.scheduledRestart || '').trim()
      if (value && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new HttpError(400, 'Restart time must be HH:MM', 'invalid_schedule')
      s.scheduledRestart = value
    }
    if (body.scheduledBackupHours !== undefined) s.scheduledBackupHours = Math.max(0, Math.min(168, Number(body.scheduledBackupHours) || 0))
    if (typeof body.agentToken === 'string' && body.agentToken.trim()) s.agentToken = body.agentToken.trim()
    if (body.clearAgentToken === true) s.agentToken = ''
    await persistState()
    appendAudit(req, user, 'settings.update', 'Dashboard settings updated')
    return sendJson(res, 200, { settings: publicSettings() })
  }

  if (pathname === '/api/agent/test' && method === 'POST') {
    try {
      const health = await agentRequest('/health')
      const status = await agentRequest('/status')
      return sendJson(res, 200, { ok: true, status: status?.service?.state || 'unknown', version: health?.version })
    } catch (err) {
      return sendJson(res, 200, { ok: false, message: err.message })
    }
  }

  if (pathname === '/api/status' && method === 'GET') {
    try {
      const status = await requireAgent('/status')
      return sendJson(res, 200, status)
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/metrics' && method === 'GET') {
    try {
      return sendJson(res, 200, await requireAgent('/metrics'))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/logs' && method === 'GET') {
    const lines = Math.max(20, Math.min(1000, Number(url.searchParams.get('lines')) || 200))
    try {
      return sendJson(res, 200, await requireAgent(`/logs?lines=${lines}`))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/logs/stream' && method === 'GET') {
    return proxySse(req, res, '/logs/stream')
  }

  if (pathname.startsWith('/api/actions/') && method === 'POST') {
    const action = pathname.split('/').pop()
    const allowed = new Set(['start', 'stop', 'restart', 'save', 'backup', 'update', 'check-update'])
    if (!allowed.has(action)) throw new HttpError(404, 'Unknown action', 'unknown_action')
    const body = await readBody(req)
    try {
      const result = await requireAgent(`/actions/${action}`, { method: 'POST', body, timeout: 600000 })
      appendAudit(req, user, `server.${action}`, result?.message || 'Action completed', true)
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, `server.${action}`, err.message, false)
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/config' && method === 'GET') {
    try {
      return sendJson(res, 200, await requireAgent('/config'))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/config' && method === 'PUT') {
    const body = await readBody(req)
    try {
      const result = await requireAgent('/config', { method: 'PUT', body, timeout: 120000 })
      appendAudit(req, user, 'config.update', body.restart ? 'Settings saved and server restarted' : 'Settings saved')
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, 'config.update', err.message, false)
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/backups' && method === 'GET') {
    try {
      return sendJson(res, 200, await requireAgent('/backups'))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/backups' && method === 'POST') {
    const body = await readBody(req)
    try {
      const result = await requireAgent('/backups', { method: 'POST', body, timeout: 180000 })
      appendAudit(req, user, 'backup.create', result?.backup?.name || 'Manual backup created')
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, 'backup.create', err.message, false)
      return agentErrorResponse(req, res, err)
    }
  }

  const downloadMatch = pathname.match(/^\/api\/backups\/([^/]+)\/download$/)
  if (downloadMatch && method === 'GET') {
    const id = decodeURIComponent(downloadMatch[1])
    return proxyDownload(req, res, `/backups/${encodeURIComponent(id)}/download`, `${id}.tar.gz`)
  }

  const backupMatch = pathname.match(/^\/api\/backups\/([^/]+)(?:\/(restore))?$/)
  if (backupMatch) {
    const id = decodeURIComponent(backupMatch[1])
    if (backupMatch[2] === 'restore' && method === 'POST') {
      try {
        const result = await requireAgent(`/backups/${encodeURIComponent(id)}/restore`, { method: 'POST', timeout: 180000 })
        appendAudit(req, user, 'backup.restore', id)
        return sendJson(res, 200, result)
      } catch (err) {
        appendAudit(req, user, 'backup.restore', err.message, false)
        return agentErrorResponse(req, res, err)
      }
    }
    if (method === 'DELETE') {
      try {
        const result = await requireAgent(`/backups/${encodeURIComponent(id)}`, { method: 'DELETE' })
        appendAudit(req, user, 'backup.delete', id)
        return sendJson(res, 200, result)
      } catch (err) {
        return agentErrorResponse(req, res, err)
      }
    }
  }

  if (pathname === '/api/players' && method === 'GET') {
    try {
      return sendJson(res, 200, await requireAgent('/players'))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  const playerDetailMatch = pathname.match(/^\/api\/players\/([^/]+)\/details$/)
  if (playerDetailMatch && method === 'GET') {
    const identity = decodeURIComponent(playerDetailMatch[1])
    try {
      return sendJson(res, 200, await requireAgent(`/players/${encodeURIComponent(identity)}/details`))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  const playerAdminMatch = pathname.match(/^\/api\/players\/([^/]+)\/admin$/)
  if (playerAdminMatch && method === 'POST') {
    const identity = decodeURIComponent(playerAdminMatch[1])
    const body = await readBody(req)
    const enabled = Boolean(body.enabled)
    try {
      const result = await requireAgent(`/players/${encodeURIComponent(identity)}/admin`, { method: 'POST', body: { enabled } })
      appendAudit(req, user, enabled ? 'player.admin.add' : 'player.admin.remove', identity)
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, enabled ? 'player.admin.add' : 'player.admin.remove', `${identity}: ${err.message}`, false)
      return agentErrorResponse(req, res, err)
    }
  }

  const playerForgetMatch = pathname.match(/^\/api\/players\/([^/]+)$/)
  if (playerForgetMatch && method === 'DELETE') {
    const identity = decodeURIComponent(playerForgetMatch[1])
    try {
      const result = await requireAgent(`/players/${encodeURIComponent(identity)}`, { method: 'DELETE' })
      appendAudit(req, user, 'player.forget', identity)
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, 'player.forget', `${identity}: ${err.message}`, false)
      return agentErrorResponse(req, res, err)
    }
  }

  const playerMatch = pathname.match(/^\/api\/players\/([^/]+)\/(kick|ban)$/)
  if (playerMatch && method === 'POST') {
    const name = decodeURIComponent(playerMatch[1])
    const action = playerMatch[2]
    const body = await readBody(req)
    try {
      const result = await requireAgent(`/players/${encodeURIComponent(name)}/${action}`, { method: 'POST', body })
      appendAudit(req, user, `player.${action}`, name)
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, `player.${action}`, `${name}: ${err.message}`, false)
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/map/health' && method === 'GET') {
    try {
      return sendJson(res, 200, await requireAgent('/map/health'))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  const mapImageMatch = pathname.match(/^\/api\/map\/(image|fog)$/)
  if (mapImageMatch && method === 'GET') {
    try {
      const agentPath = mapImageMatch[1] === 'image' ? '/map/image' : '/map/fog'
      const payload = await requireAgent(agentPath)
      const buffer = agentBlob(payload)
      return sendBinary(res, 200, buffer, payload.contentType || 'application/octet-stream')
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  const mapJsonMatch = pathname.match(/^\/api\/map\/(state|players|portals|config)$/)
  if (mapJsonMatch && method === 'GET') {
    try {
      const payload = await requireAgent(`/map/${mapJsonMatch[1]}`)
      const text = agentBlob(payload).toString('utf8')
      try {
        return sendJson(res, 200, JSON.parse(text))
      } catch {
        return sendJson(res, 200, { raw: text })
      }
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/rcon/health' && method === 'GET') {
    try {
      return sendJson(res, 200, await requireAgent('/rcon/health'))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/rcon' && method === 'POST') {
    const body = await readBody(req)
    try {
      const result = await requireAgent('/rcon', { method: 'POST', body })
      appendAudit(req, user, 'rcon.command', String(body.command || '').slice(0, 120))
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, 'rcon.command', `${String(body.command || '').slice(0, 100)}: ${err.message}`, false)
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/versions' && method === 'GET') {
    try {
      const refresh = url.searchParams.get('refresh') === '1'
      return sendJson(res, 200, await requireAgent(`/versions${refresh ? '?refresh=1' : ''}`, { timeout: 120000 }))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/versions/apply' && method === 'POST') {
    const body = await readBody(req)
    try {
      const result = await requireAgent('/versions/apply', { method: 'POST', body, timeout: 3600000 })
      appendAudit(req, user, 'version.apply', result?.message || 'Server version changed')
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, 'version.apply', err.message, false)
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/updates' && method === 'GET') {
    try {
      return sendJson(res, 200, await requireAgent('/updates'))
    } catch (err) {
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/updates/check' && method === 'POST') {
    try {
      const result = await requireAgent('/updates/check', { method: 'POST', timeout: 180000 })
      appendAudit(req, user, 'update.check', result?.update?.updateAvailable ? 'Update available' : 'Server is current')
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, 'update.check', err.message, false)
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/updates/apply' && method === 'POST') {
    try {
      const result = await requireAgent('/actions/update', { method: 'POST', body: {}, timeout: 1800000 })
      appendAudit(req, user, 'update.apply', result?.message || 'Server update applied')
      return sendJson(res, 200, result)
    } catch (err) {
      appendAudit(req, user, 'update.apply', err.message, false)
      return agentErrorResponse(req, res, err)
    }
  }

  if (pathname === '/api/audit' && method === 'GET') {
    const limit = Math.max(1, Math.min(400, Number(url.searchParams.get('limit')) || 80))
    if (MOCK && state.audit.length === 0) state.audit = mockAudit.map((entry) => ({ ...entry }))
    return sendJson(res, 200, { entries: state.audit.slice(0, limit) })
  }

  throw new HttpError(404, 'API route not found', 'not_found')
}

function publicSettings() {
  return {
    serverName: state.settings.serverName,
    timezone: state.settings.timezone,
    autoRefreshSeconds: state.settings.autoRefreshSeconds,
    updateCheckHours: state.settings.updateCheckHours,
    backupReminderHours: state.settings.backupReminderHours,
    scheduledRestart: state.settings.scheduledRestart,
    scheduledBackupHours: state.settings.scheduledBackupHours,
    agentTokenSet: Boolean(state.settings.agentToken),
    agentSocket: state.settings.agentSocket || AGENT_SOCKET,
    mock: MOCK,
  }
}

/* ------------------------------------------------------------------ */
/* Mock agent — used only for local UI development and screenshots.    */
/* ------------------------------------------------------------------ */

const mockStartedAt = new Date(Date.now() - 3 * 86400 * 1000 - 4 * 3600 * 1000)
let mockConfig = {
  serverName: 'My Valheim Realm',
  serverPort: 2456,
  worldName: 'Midgard',
  serverPassSet: true,
  serverPublic: false,
  crossplay: true,
  saveInterval: 1800,
  backups: 4,
  backupsShort: 120,
  backupsLong: 720,
  saveDir: '/home/valheim/saves',
  extraArgs: '',
  worldPreset: 'normal',
  worldModifiers: 'combat normal, death penalty casual, resources more',
  worldKeys: '',
  rconEnabled: true,
  rconPort: 2460,
}
let mockAdmins = ['76561198000000001']
let mockPlayers = [
  {
    name: 'Astrid', online: true, platform: 'Steam', sessionSeconds: 7_420,
    steamId: '76561198000000001', playerId: '76561198000000001',
    coordinates: { x: 412.8, y: 74.2, z: -318.5 }, zone: { x: 6, z: -5 },
    hp: 92, maxHp: 100, publicPosition: true, admin: true,
  },
  {
    name: 'Bjorn', online: true, platform: 'Crossplay', sessionSeconds: 3_180,
    steamId: '76561198000000002', playerId: '76561198000000002',
    coordinates: { x: -1041.3, y: 21.8, z: 736.4 }, zone: { x: -17, z: 11 },
    hp: 76, maxHp: 100, publicPosition: true, admin: false,
  },
  {
    name: 'Freya', online: true, platform: 'Steam', sessionSeconds: 1_940,
    steamId: '76561198000000003', playerId: '76561198000000003',
    coordinates: { x: 1287.6, y: 112.5, z: 964.2 }, zone: { x: 20, z: 15 },
    hp: 100, maxHp: 100, publicPosition: false, admin: false,
  },
  { name: 'Leif', online: false, platform: 'Steam', sessionSeconds: 0, steamId: '76561198000000004', playerId: '76561198000000004', admin: false },
]
function mockMapSvg() {
  const features = [
    '<path d="M0 660 Q240 560 430 650 T1024 590 V1024 H0Z" fill="#152c2b" opacity="0.85"/>',
    '<path d="M0 770 Q260 700 500 780 T1024 720 V1024 H0Z" fill="#101f22" opacity="0.75"/>',
    '<circle cx="280" cy="320" r="180" fill="#274a3b" opacity="0.55"/>',
    '<circle cx="780" cy="250" r="220" fill="#1f3d33" opacity="0.5"/>',
    '<circle cx="600" cy="740" r="160" fill="#2b4a3d" opacity="0.45"/>',
    '<path d="M320 0 Q400 260 330 520 T430 1024" fill="none" stroke="#6e8e8a" stroke-width="18" opacity="0.28"/>',
    '<path d="M0 430 Q260 360 520 460 T1024 390" fill="none" stroke="#84a7a0" stroke-width="12" opacity="0.22"/>',
  ]
  const marks = []
  for (let x = 80; x < 1000; x += 110) {
    for (let y = 90; y < 980; y += 140) {
      const seed = (x * 13 + y * 7) % 5
      if (seed === 0) marks.push(`<path d="M${x} ${y + 18} l14 -30 l14 30Z" fill="#4e715a" opacity="0.55"/>`)
      else if (seed === 1) marks.push(`<circle cx="${x}" cy="${y}" r="7" fill="#a58a52" opacity="0.35"/>`)
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#1c3836"/><stop offset="1" stop-color="#0d1b1d"/></linearGradient></defs>
<rect width="1024" height="1024" fill="url(#g)"/>${features.join('')}${marks.join('')}
<path d="M0 0 H1024 V1024 H0Z M200 180 H824 V844 H200Z" fill="#081011" fill-rule="evenodd" opacity="0.14"/>
<text x="512" y="60" fill="#d8c89a" opacity="0.5" font-family="serif" font-size="22" text-anchor="middle">MIDGARD · TERRAIN</text>
</svg>`
}

let mockBackups = [
  { id: 'manual-20261125-084210', name: 'manual-20261125-084210.tar.gz', sizeBytes: 284_390_112, createdAt: new Date(Date.now() - 6 * 3600 * 1000).toISOString(), type: 'manual', world: 'Midgard', downloadable: true, note: 'Before world modifier tuning' },
  { id: 'pre-update-20261124-231500', name: 'pre-update-20261124-231500.tar.gz', sizeBytes: 281_804_800, createdAt: new Date(Date.now() - 16 * 3600 * 1000).toISOString(), type: 'pre-update', world: 'Midgard', downloadable: true },
  { id: 'auto-20261124-180000', name: 'auto-20261124-180000.tar.gz', sizeBytes: 280_215_552, createdAt: new Date(Date.now() - 22 * 3600 * 1000).toISOString(), type: 'auto', world: 'Midgard', downloadable: true },
  { id: 'auto-20261123-180000', name: 'auto-20261123-180000.tar.gz', sizeBytes: 278_921_216, createdAt: new Date(Date.now() - 46 * 3600 * 1000).toISOString(), type: 'auto', world: 'Midgard', downloadable: true },
]
const mockLogSeed = [
  ['info', 'Valheim server 0.221.4 (build 20941874) starting'],
  ['info', 'World Midgard loaded — 14,208 ZDOs, seed EXAMPLE0001'],
  ['info', 'Crossplay enabled — PlayFab relay online'],
  ['info', 'RCON listener ready on 127.0.0.1:2460'],
  ['info', 'Astrid joined the realm'],
  ['info', 'World save (1/5) started'],
  ['info', 'World save (5/5) done — 284.4 MB in 1.8s'],
  ['warn', 'Peer 192.0.2.44 timed out (crossplay relay)'],
  ['info', 'Bjorn joined the realm'],
  ['info', 'Freya joined the realm'],
  ['info', 'Autosave scheduled in 30 minutes'],
  ['info', 'Backup rotation complete — keeping 4 native backups'],
]
let mockLogCounter = 0
let mockAudit = [
  { id: 'a1', ts: new Date(Date.now() - 6 * 3600 * 1000).toISOString(), user: 'admin', action: 'backup.create', detail: 'Before world modifier tuning', ok: true },
  { id: 'a2', ts: new Date(Date.now() - 8 * 3600 * 1000).toISOString(), user: 'admin', action: 'server.restart', detail: 'Applied crossplay settings', ok: true },
  { id: 'a3', ts: new Date(Date.now() - 26 * 3600 * 1000).toISOString(), user: 'admin', action: 'update.check', detail: 'Server is current', ok: true },
  { id: 'a4', ts: new Date(Date.now() - 30 * 3600 * 1000).toISOString(), user: 'admin', action: 'player.kick', detail: 'Leif', ok: true },
]

function mockLogEntries(count = 40) {
  const now = Date.now()
  return Array.from({ length: count }, (_, i) => {
    const seed = mockLogSeed[(i + mockLogCounter) % mockLogSeed.length]
    return {
      ts: new Date(now - (count - i) * 42000).toISOString(),
      level: seed[0],
      message: seed[1],
      source: 'valheim.service',
    }
  })
}

function mockNextLog(index) {
  const seed = mockLogSeed[(index + 4) % mockLogSeed.length]
  const messages = [
    'World save (5/5) done — 284.4 MB in 1.7s',
    'Astrid placed a portal to the Ashlands',
    'Crossplay peer heartbeat ok',
    'Autosave scheduled in 30 minutes',
    'Bjorn defeated The Queen',
    'RCON heartbeat ok',
    'Freya joined the realm',
    'Backup rotation complete — keeping 4 native backups',
  ]
  return {
    ts: new Date().toISOString(),
    level: seed[0] === 'warn' ? 'warn' : 'info',
    message: messages[index % messages.length],
    source: 'valheim.service',
  }
}

function mockStatus() {
  const now = Date.now()
  const uptime = Math.floor((now - mockStartedAt.getTime()) / 1000)
  const lastSave = new Date(now - 8 * 60 * 1000)
  return {
    service: {
      state: 'running',
      activeState: 'active',
      subState: 'running',
      mainPid: 4182,
      memoryBytes: 6_412_140_544,
      cpuSeconds: 48_291,
      restarts: 2,
      activeSince: mockStartedAt.toISOString(),
      uptimeSeconds: uptime,
    },
    config: mockConfig,
    world: {
      name: mockConfig.worldName,
      saveDir: mockConfig.saveDir,
      sizeBytes: 298_240_112,
      lastModified: new Date(now - 12 * 60 * 1000).toISOString(),
      day: 428,
      seed: 'EXAMPLE0001',
      nativeBackups: 12,
    },
    players: mockPlayers,
    rcon: { enabled: true, connected: true, port: 2460, lastCommandAt: new Date(now - 2 * 60 * 1000).toISOString() },
    update: {
      currentBuild: '20941874',
      latestBuild: '20941874',
      updateAvailable: false,
      lastChecked: new Date(now - 20 * 60 * 1000).toISOString(),
      branch: 'public',
    },
    host: {
      cpuPercent: 18,
      memoryUsedBytes: 6_412_140_544,
      memoryTotalBytes: 14_849_708_032,
      diskUsedBytes: 38_120_000_000,
      diskTotalBytes: 502_000_000_000,
      load1: 0.42,
      load5: 0.51,
      load15: 0.47,
      netRxBytes: 42_990_120_000,
      netTxBytes: 18_220_880_000,
      uptimeSeconds: 1_248_000,
      cpuCount: 8,
    },
    lastSave: lastSave.toISOString(),
    nextSaveAt: new Date(lastSave.getTime() + mockConfig.saveInterval * 1000).toISOString(),
    lastBackup: mockBackups[0],
    agent: {
      version: '1.0.0-mock',
      hostname: 'valheim',
      platform: 'Ubuntu 26.04.1 LTS',
      startedAt: mockStartedAt.toISOString(),
    },
    fetchedAt: new Date().toISOString(),
  }
}

function mockMetrics() {
  const now = Date.now()
  const history = Array.from({ length: 48 }, (_, i) => {
    const wave = Math.sin(i / 5) * 9 + Math.cos(i / 11) * 5
    const cpu = Math.max(4, Math.min(72, 18 + wave + (i % 7 === 0 ? 12 : 0)))
    const mem = 5_900_000_000 + Math.sin(i / 7) * 320_000_000 + i * 1_200_000
    return {
      ts: new Date(now - (47 - i) * 60_000).toISOString(),
      cpuPercent: Number(cpu.toFixed(1)),
      memoryUsedBytes: Math.round(mem),
      memoryTotalBytes: 14_849_708_032,
      processRssBytes: 6_412_140_544,
      processCpuPercent: Number((cpu * 0.72).toFixed(1)),
      diskUsedBytes: 38_120_000_000,
      diskTotalBytes: 502_000_000_000,
      players: 3,
      netRxBytes: 42_990_120_000 + i * 1_400_000,
      netTxBytes: 18_220_880_000 + i * 620_000,
    }
  })
  return {
    current: history[history.length - 1],
    history,
    host: mockStatus().host,
  }
}

let mockPin = { channel: 'latest', branch: null, manifest: null, version: '1.0.32', build: '20941874' }

const MOCK_VERSIONS = [
  {
    id: 'branch:default_old',
    channel: 'branch',
    branch: 'default_old',
    label: '1.0.21 — Previous stable (Switch 2 compatible)',
    version: '1.0.21',
    build: '26266951',
    manifest: '6965848522742639928',
    note: 'Previous stable (Switch 2 compatible)',
    passwordRequired: false,
  },
  {
    id: 'branch:default_pre1_0',
    channel: 'branch',
    branch: 'default_pre1_0',
    label: 'Last stable build before 1.0 (0.221.x)',
    version: null,
    build: '19000000',
    manifest: '962159520942340660',
    note: 'Last stable build before 1.0',
    passwordRequired: false,
  },
]

function mockVersionInfo() {
  const latest = { version: '1.0.32', build: '20941874', manifest: '4030636686672900410' }
  return {
    pinned: mockPin.channel !== 'latest',
    channel: mockPin.channel,
    branch: mockPin.branch,
    manifest: mockPin.manifest,
    version: mockPin.version,
    build: mockPin.build,
    label: mockPin.version || mockPin.build || 'unknown',
    installed: {
      version: mockPin.version,
      build: mockPin.build,
      manifest: mockPin.manifest,
      channel: mockPin.channel,
      branch: mockPin.branch,
    },
    latest,
    options: [
      { id: 'latest', channel: 'latest', label: 'Latest stable', ...latest, note: 'SteamCMD -beta default', current: mockPin.channel === 'latest' },
      ...MOCK_VERSIONS.map((option) => ({
        ...option,
        current: mockPin.channel === 'branch' && mockPin.branch === option.branch,
      })),
    ],
    lastChecked: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
    error: null,
  }
}

function mockApplyVersion(body) {
  const channel = body?.channel
  if (channel === 'branch') {
    const option = MOCK_VERSIONS.find((item) => item.branch === body?.branch)
    if (!option) throw new HttpError(400, 'Steam branch is not available', 'unknown_branch')
    mockPin = { channel: 'branch', branch: option.branch, manifest: option.manifest, version: option.version, build: option.build }
    return { ok: true, message: `Server switched to ${option.version || option.branch} and restarted.`, version: mockVersionInfo() }
  }
  if (channel === 'manifest') {
    const manifest = String(body?.manifest || '')
    if (!/^\d{10,20}$/.test(manifest)) throw new HttpError(400, 'Manifest must be a numeric Steam manifest id', 'invalid_manifest')
    mockPin = { channel: 'manifest', branch: null, manifest, version: body?.version || 'Pinned build', build: mockPin.build }
    return { ok: true, message: `Server switched to ${mockPin.version} and restarted.`, version: mockVersionInfo() }
  }
  mockPin = { channel: 'latest', branch: null, manifest: null, version: '1.0.32', build: '20941874' }
  return { ok: true, message: 'Server switched to latest stable and restarted.', version: mockVersionInfo() }
}

async function mockAgentRequest(pathname, method, body) {
  const url = new URL(pathname, 'http://mock')
  if (url.pathname === '/health') return { ok: true, version: '1.0.0-mock', mode: 'mock' }
  if (url.pathname === '/status') return mockStatus()
  if (url.pathname === '/versions') return { version: mockVersionInfo() }
  if (url.pathname === '/versions/apply' && method === 'POST') return mockApplyVersion(body)
  if (url.pathname === '/metrics') return mockMetrics()
  if (url.pathname === '/logs') return { entries: mockLogEntries(Number(url.searchParams.get('lines')) || 200) }
  if (url.pathname === '/config' && method === 'GET') return { config: { ...mockConfig } }
  if (url.pathname === '/config' && method === 'PUT') {
    const next = { ...mockConfig, ...(body || {}) }
    delete next.restart
    if (next.serverPass) {
      next.serverPassSet = true
      delete next.serverPass
    }
    mockConfig = next
    return { ok: true, config: { ...mockConfig }, message: body?.restart ? 'Settings saved; server restarted' : 'Settings saved' }
  }
  if (url.pathname === '/backups' && method === 'GET') return { backups: mockBackups }
  if (url.pathname === '/backups' && method === 'POST') {
    const id = `manual-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`
    const backup = {
      id,
      name: `${id}.tar.gz`,
      sizeBytes: 284_390_112,
      createdAt: new Date().toISOString(),
      type: 'manual',
      world: mockConfig.worldName,
      downloadable: true,
      note: body?.note,
    }
    mockBackups = [backup, ...mockBackups]
    mockAudit = [{ id: crypto.randomUUID(), ts: nowIso(), user: 'admin', action: 'backup.create', detail: backup.name, ok: true }, ...mockAudit]
    return { ok: true, backup }
  }
  const backupMatch = url.pathname.match(/^\/backups\/([^/]+)(?:\/(restore))?$/)
  if (backupMatch) {
    const id = decodeURIComponent(backupMatch[1])
    if (backupMatch[2] === 'restore' && method === 'POST') {
      mockAudit = [{ id: crypto.randomUUID(), ts: nowIso(), user: 'admin', action: 'backup.restore', detail: id, ok: true }, ...mockAudit]
      return { ok: true, message: 'World restored. Server restarted.' }
    }
    if (method === 'DELETE') {
      mockBackups = mockBackups.filter((b) => b.id !== id)
      return { ok: true }
    }
  }
  if (url.pathname === '/players') return { players: mockPlayers, admins: [...mockAdmins], source: 'mock' }
  if (url.pathname === '/privileges') return { admins: [...mockAdmins], source: 'mock' }
  const playerDetailMatch = url.pathname.match(/^\/players\/([^/]+)\/details$/)
  if (playerDetailMatch) {
    const identity = decodeURIComponent(playerDetailMatch[1])
    const player = mockPlayers.find((p) => p.playerId === identity || p.steamId === identity || p.name === identity)
    if (!player) throw new HttpError(404, `Player not found: ${identity}`, 'player_not_found')
    return {
      player: { ...player, admin: mockAdmins.includes(player.playerId || player.steamId || '') },
      admin: mockAdmins.includes(player.playerId || player.steamId || ''),
      raw: `${player.name} Steam ID:${player.playerId} Position: ${player.coordinates?.x ?? 0}, ${player.coordinates?.y ?? 0}, ${player.coordinates?.z ?? 0} Zone: ${player.zone?.x ?? 0}, ${player.zone?.z ?? 0} Player ID:${player.playerId} HP:${player.hp ?? 100}/${player.maxHp ?? 100} Public position: ${player.publicPosition ? 'True' : 'False'} Platform name: ${player.platform || 'Steam'}`,
      source: 'mock',
    }
  }
  const playerAdminMatch = url.pathname.match(/^\/players\/([^/]+)\/admin$/)
  if (playerAdminMatch && method === 'POST') {
    const identity = decodeURIComponent(playerAdminMatch[1])
    const enabled = Boolean(body?.enabled)
    mockAdmins = enabled ? [...new Set([...mockAdmins, identity])] : mockAdmins.filter((id) => id !== identity)
    mockPlayers = mockPlayers.map((p) => (p.playerId === identity || p.steamId === identity ? { ...p, admin: enabled } : p))
    mockAudit = [{ id: crypto.randomUUID(), ts: nowIso(), user: 'admin', action: enabled ? 'player.admin.add' : 'player.admin.remove', detail: identity, ok: true }, ...mockAudit]
    return { ok: true, playerId: identity, admin: enabled, output: `${identity} is ${enabled ? 'admin now' : 'no longer admin'}.` }
  }
  const playerForgetMatch = url.pathname.match(/^\/players\/([^/]+)$/)
  if (playerForgetMatch && method === 'DELETE') {
    const identity = decodeURIComponent(playerForgetMatch[1])
    mockPlayers = mockPlayers.filter((p) => p.playerId !== identity && p.steamId !== identity && p.name !== identity)
    mockAudit = [{ id: crypto.randomUUID(), ts: nowIso(), user: 'admin', action: 'player.forget', detail: identity, ok: true }, ...mockAudit]
    return { ok: true, player: identity, message: 'Removed from dashboard roster' }
  }
  const playerMatch = url.pathname.match(/^\/players\/([^/]+)\/(kick|ban)$/)
  if (playerMatch) {
    const name = decodeURIComponent(playerMatch[1])
    mockPlayers = mockPlayers.map((p) => (p.name === name ? { ...p, online: false, sessionSeconds: 0 } : p))
    mockAudit = [{ id: crypto.randomUUID(), ts: nowIso(), user: 'admin', action: `player.${playerMatch[2]}`, detail: name, ok: true }, ...mockAudit]
    return { ok: true, output: `${name} was ${playerMatch[2] === 'kick' ? 'kicked' : 'banned'}.` }
  }
  if (url.pathname === '/map/health') {
    return { map: { enabled: true, connected: true, port: 3000 } }
  }
  if (url.pathname === '/map/image' || url.pathname === '/map/fog') {
    const svg = mockMapSvg()
    return {
      path: url.pathname === '/map/image' ? '/map.jpg' : '/fog',
      contentType: 'image/svg+xml',
      data: Buffer.from(svg).toString('base64'),
      bytes: Buffer.byteLength(svg),
      fetchedAt: nowIso(),
    }
  }
  if (url.pathname === '/map/state') {
    return {
      path: '/state',
      contentType: 'application/json',
      data: Buffer.from(JSON.stringify({
        world: mockConfig.worldName,
        day: 428,
        players: mockPlayers.filter((p) => p.online).map((p) => ({ name: p.name, x: p.coordinates?.x, z: p.coordinates?.z })),
        rev: { fog: 4, forest: 2, structures: 7 },
      })).toString('base64'),
      fetchedAt: nowIso(),
    }
  }
  if (url.pathname === '/map/players' || url.pathname === '/map/portals' || url.pathname === '/map/config') {
    return { path: url.pathname.replace('/map', ''), contentType: 'application/json', data: Buffer.from('[]').toString('base64'), fetchedAt: nowIso() }
  }
  if (url.pathname === '/rcon/health') return { rcon: mockStatus().rcon }
  if (url.pathname === '/rcon') return { ok: true, output: `mock: ${body?.command || ''}` }
  if (url.pathname === '/updates' || url.pathname === '/updates/check') {
    if (url.pathname.endsWith('/check')) mockAudit = [{ id: crypto.randomUUID(), ts: nowIso(), user: 'admin', action: 'update.check', detail: 'Server is current', ok: true }, ...mockAudit]
    return { update: mockStatus().update }
  }
  if (url.pathname.startsWith('/actions/')) {
    const action = url.pathname.split('/').pop()
    if (action === 'stop') {
      mockAudit = [{ id: crypto.randomUUID(), ts: nowIso(), user: 'admin', action: 'server.stop', detail: 'Server stopped', ok: true }, ...mockAudit]
      return { ok: true, message: 'Server stopped' }
    }
    if (action === 'save') return { ok: true, message: 'World saved' }
    if (action === 'backup') {
      const id = `manual-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`
      const backup = { id, name: `${id}.tar.gz`, sizeBytes: 284_390_112, createdAt: nowIso(), type: 'manual', world: mockConfig.worldName, downloadable: true }
      mockBackups = [backup, ...mockBackups]
      return { ok: true, backup, message: 'Manual backup created' }
    }
    if (action === 'check-update') return { ok: true, update: mockStatus().update, message: 'Server is current' }
    if (action === 'update') return { ok: true, message: 'Server updated to build 20941874' }
    return { ok: true, message: `${action} complete` }
  }
  if (url.pathname === '/audit') return { entries: mockAudit }
  throw new HttpError(404, `Mock agent has no route for ${pathname}`, 'mock_not_found')
}

/* ------------------------------------------------------------------ */
/* Scheduler                                                           */
/* ------------------------------------------------------------------ */

function schedulerTick() {
  const settings = state.settings
  const now = new Date()
  const today = now.toISOString().slice(0, 10)
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

  if (settings.scheduledRestart && settings.scheduledRestart === hhmm && state.scheduler.lastRestartDate !== today) {
    state.scheduler.lastRestartDate = today
    schedulePersist()
    agentRequest('/actions/restart', { method: 'POST', body: {}, timeout: 600000 })
      .then(() => appendAudit(null, { username: 'scheduler' }, 'server.restart', 'Scheduled restart', true))
      .catch((err) => appendAudit(null, { username: 'scheduler' }, 'server.restart', err.message, false))
  }

  const backupHours = Number(settings.scheduledBackupHours || 0)
  if (backupHours > 0) {
    const last = state.scheduler.lastBackupAt ? new Date(state.scheduler.lastBackupAt).getTime() : 0
    if (Date.now() - last >= backupHours * 3600 * 1000) {
      state.scheduler.lastBackupAt = nowIso()
      schedulePersist()
      agentRequest('/backups', { method: 'POST', body: { note: 'Scheduled backup' }, timeout: 180000 })
        .then(() => appendAudit(null, { username: 'scheduler' }, 'backup.create', 'Scheduled backup', true))
        .catch((err) => appendAudit(null, { username: 'scheduler' }, 'backup.create', err.message, false))
    }
  }
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  securityHeaders(res)
  const url = new URL(req.url || '/', 'http://localhost')
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url)
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method not allowed')
      return
    }
    serveStatic(req, res, url.pathname)
  } catch (err) {
    if (res.headersSent) {
      res.end()
      return
    }
    const status = err instanceof HttpError ? err.status : 500
    const message = err instanceof HttpError ? err.message : 'Internal server error'
    if (status >= 500) console.error('[http]', err)
    sendJson(res, status, { error: message, code: err.code || 'internal_error' })
  }
})

server.requestTimeout = 30 * 60 * 1000
server.headersTimeout = 65 * 1000
server.keepAliveTimeout = 65 * 1000

async function main() {
  await loadState()
  setInterval(() => {
    pruneSessions()
    schedulePersist()
  }, 60 * 60 * 1000)
  setInterval(schedulerTick, 30 * 1000)
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[vcc] Valheim Command Center listening on :${PORT}`)
    console.log(`[vcc] data=${DATA_DIR} public=${PUBLIC_DIR} agent=${state.settings.agentSocket || AGENT_SOCKET} mock=${MOCK}`)
    if (DEV_NO_AUTH) console.warn('[vcc] DEV_NO_AUTH=1 — authentication bypassed. Never use this in production.')
  })
}

main().catch((err) => {
  console.error('[vcc] fatal:', err)
  process.exit(1)
})
