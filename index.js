const axios = require('axios')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const readline = require('readline')
const fsp = require('fs/promises')

const CREDIT = 'created by Hann Universe'

const KEYS = [
  'AIzaSyDtG1AU22ErnQD60AzBAcaknySiz9_CEq0',
  'AIzaSyDrZ9jr_Y16ltSBqsQR5IH6I04FRga6Ki0',
  'AIzaSyAAh--qI_hEEF3AN26HADZ-I5TKPOZrZqA'
]
let keyIdx = 0
const currentKey = () => process.env.AM_API_KEY || KEYS[keyIdx]
const rotateKey = () => { keyIdx = (keyIdx + 1) % KEYS.length; return currentKey() }

const cfg = {
  idt: 'https://www.googleapis.com/identitytoolkit/v3/relyingparty',
  stk: 'https://securetoken.googleapis.com/v1/token',
  vfy: 'https://us-central1-alight-creative.cloudfunctions.net/verifyPurchase'
}

const SHARE = {
  baseURL: 'https://us-central1-alight-creative.cloudfunctions.net',
  amVersionCode: 1002592,
  amVersionString: '5.0.271.1002592',
  acctTestMode: process.env.AM_TEST_MODE || 'prod',
  bucket: 'alight-creative.appspot.com',
  zipName: 'projectfiles.zip',
  metaName: 'meta.json',
  thumbNames: {
    large: 'thumb-large.jpg',
    med: 'thumb-med.jpg',
    small: 'thumb-small.jpg',
    tiny: 'thumb-tiny.jpg'
  },
  shareUrlBase: 'https://alightcreative.com/am/share/u',
  packageName: 'com.alightcreative.motion',
  timeout: 120000,
  bigTimeout: 600000
}

const REFRESH_MS = 45 * 60 * 1000

const dip = () => [crypto.randomInt(1, 255), crypto.randomInt(0, 255), crypto.randomInt(0, 255), crypto.randomInt(1, 255)].join('.')

const sp = h => ({
  ...h,
  'x-forwarded-for': dip(),
  'x-real-ip': dip(),
  'client-ip': dip(),
  'x-client-ip': dip(),
  'x-originating-ip': dip(),
  'x-cluster-client-ip': dip()
})

const h1 = {
  'content-type': 'application/json',
  'x-android-package': 'com.alightcreative.motion',
  'x-android-cert': 'ECA6BF91B8715A6F810ED0BBFC65B6CD578F52A8',
  'user-agent': 'dalvik/2.1.0 (linux; u; android 15; 23127pn0cc build/bp1a.250505.005)'
}

const h2 = {
  'content-type': 'application/json; charset=utf-8',
  'user-agent': 'okhttp/3.12.1',
  'accept-encoding': 'gzip'
}

const hAuth = {
  'content-type': 'application/json',
  'x-android-package': 'com.alightcreative.motion',
  'x-android-cert': 'ECA6BF91B8715A6F810ED0BBFC65B6CD578F52A8',
  'x-client-version': 'android/firebase-auth',
  'user-agent': 'dalvik/2.1.0 (linux; u; android 15; 23127pn0cc build/bp1a.250505.005)'
}

const hShare = token => sp({
  'Content-Type': 'application/json',
  Accept: 'application/json',
  'User-Agent': `AlightMotion/${SHARE.amVersionString} (Android)`,
  'x-android-package': 'com.alightcreative.motion',
  'x-android-cert': 'ECA6BF91B8715A6F810ED0BBFC65B6CD578F52A8',
  Authorization: `Bearer ${token}`
})

const J = JSON
const S = String

const bad = e => {
  const d = e.response?.data
  return d ? (typeof d === 'object' ? J.stringify(d) : S(d)) : e.message
}

const isKeyErr = why => typeof why === 'string' && /API_KEY|PERMISSION_DENIED|BLOCKED/i.test(why)

async function withKeyRetry(fn) {
  let last = { ok: false, why: 'unknown' }
  for (let i = 0; i < KEYS.length; i++) {
    const r = await fn(currentKey())
    if (r.ok || !isKeyErr(r.why)) return r
    last = r
    rotateKey()
  }
  return last
}

const inp = q => new Promise(r => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  rl.question(q, a => { rl.close(); r(a.trim()) })
})

const dbFile = path.join(__dirname, 'data.json')
const db = () => { try { return J.parse(fs.readFileSync(dbFile, 'utf8')) } catch { return {} } }
const save = d => fs.writeFileSync(dbFile, J.stringify(d, null, 2))
const put = (k, d) => { const a = db(); a[k] = { ...d, at: new Date().toISOString() }; save(a) }
const get = k => db()[k] || null

async function link(email) {
  return withKeyRetry(async key => {
    const c1 = { identifier: email, continueUri: 'http://localhost' }
    const c2 = {
      requestType: 6,
      email,
      androidInstallApp: true,
      canHandleCodeInApp: true,
      continueUrl: 'https://alightcreative.com?ui_sid=0366624874&ui_sd=0',
      iosBundleId: 'com.alightcreative.motion',
      androidPackageName: 'com.alightcreative.motion',
      androidMinimumVersion: '585',
      clientType: 'CLIENT_TYPE_ANDROID'
    }
    try {
      await axios.post(`${cfg.idt}/createAuthUri?key=${key}`, c1, { headers: sp(h1) })
      const r = await axios.post(`${cfg.idt}/getOobConfirmationCode?key=${key}`, c2, { headers: sp(h1) })
      return { ok: true, r: r.data }
    } catch (e) { return { ok: false, why: bad(e) } }
  })
}

function code(raw) {
  if (!raw) return null
  let s = S(raw).replace(/&amp;/g, '&')
  try { s = decodeURIComponent(s) } catch {}
  try {
    const u = new URL(s)
    let c = u.searchParams.get('oobCode')
    if (!c) {
      const n = u.searchParams.get('link') || u.searchParams.get('q') || u.searchParams.get('url')
      if (n) { try { c = new URL(n).searchParams.get('oobCode') } catch {} }
    }
    if (c) return c.replace(/[^a-zA-Z0-9_-]/g, '')
  } catch {}
  const m = s.match(/oobCode=([a-zA-Z0-9_-]+)/i)
  if (m) return m[1]
  const t = raw.trim()
  if (/^[a-zA-Z0-9_-]{10,}$/.test(t) && !t.includes('://')) return t
  return null
}

async function auth(email, raw) {
  const c = code(raw)
  if (!c) return { ok: false, why: 'no code' }
  return withKeyRetry(async key => {
    try {
      const a = await axios.post(`${cfg.idt}/emailLinkSignin?key=${key}`, {
        email, oobCode: c, clientType: 'CLIENT_TYPE_ANDROID'
      }, { headers: sp(h1) })
      let u = null
      try {
        const b = await axios.post(`${cfg.idt}/getAccountInfo?key=${key}`, { idToken: a.data.idToken }, { headers: sp(h1) })
        u = b.data?.users?.[0] || null
      } catch {}
      return {
        ok: true, email,
        id: a.data.idToken, ref: a.data.refreshToken,
        uid: a.data.localId, baru: !!a.data.isNewUser, user: u
      }
    } catch (e) { return { ok: false, why: bad(e) } }
  })
}

async function signup(email, password) {
  return withKeyRetry(async key => {
    try {
      const r = await axios.post(
        `${cfg.idt}/signupNewUser?key=${key}`,
        { email, password, returnSecureToken: true },
        { headers: sp(h1) }
      )
      const d = r.data
      const q = await pro(d.idToken)
      return { ok: true, email: d.email, id: d.idToken, ref: d.refreshToken, uid: d.localId, pro: q.ok }
    } catch (e) { return { ok: false, why: bad(e) } }
  })
}

async function anonSignup() {
  return withKeyRetry(async key => {
    try {
      const r = await axios.post(
        `${cfg.idt}/signupNewUser?key=${key}`,
        { returnSecureToken: true },
        { headers: sp(h1) }
      )
      const d = r.data
      const q = await pro(d.idToken)
      return { ok: true, uid: d.localId, id: d.idToken, ref: d.refreshToken, pro: q.ok }
    } catch (e) { return { ok: false, why: bad(e) } }
  })
}

async function pro(id) {
  let last = { ok: false, why: 'unknown' }
  for (let i = 0; i < 3; i++) {
    const o = 'neo-' + crypto.randomBytes(6).toString('hex')
    const b = {
      data: {
        productId: 'am.full.sub.annual.19q4',
        token: 'mmgaobamlahbbeccfplmbkbb.AO-J1OzqG0or_GJJIx-ms8GrTm-jaglCRfhQSRPUZKpl2YspYS-oN7_94uv8RC5vQbvd_Ios2pPDStZ2n7F0hLE3FiOU7HS3R6Fquulv5xLXFECSv4ctElw',
        skuType: 'subs',
        orderId: o
      }
    }
    const h = {
      ...h2,
      authorization: 'Bearer ' + id,
      'firebase-instance-id-token': process.env.AM_INSTANCE_ID_TOKEN || 'cSDnCyp3T-uwp07z3tL86T:APA91bFkmvvsHw5nnqa1SBFci-99DRsKClLiETdRrVcJjS5yBx1v_FbCb1d8WhBuea_zmwnYBktyTIzcRhN4b6uNOUur9wPc0gKXmJDoZic0LhNq5V2s0xI'
    }
    try {
      const r = await axios.post(cfg.vfy, b, { headers: sp(h) })
      return { ok: true, order: o, r: r.data }
    } catch (e) {
      last = { ok: false, why: bad(e) }
      if (i < 2) await new Promise(res => setTimeout(res, 1000))
    }
  }
  return last
}

async function re(ref) {
  return withKeyRetry(async key => {
    try {
      const r = await axios.post(
        `${cfg.stk}?key=${key}`,
        { grant_type: 'refresh_token', refresh_token: ref },
        { headers: sp(hAuth) }
      )
      return { ok: true, id: r.data.id_token, ref: r.data.refresh_token }
    } catch (e) { return { ok: false, why: bad(e) } }
  })
}

function decodeJwt(token) {
  const parts = S(token).split('.')
  if (parts.length !== 3) return null
  try {
    const p = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const pad = p + '='.repeat((4 - (p.length % 4)) % 4)
    return J.parse(Buffer.from(pad, 'base64').toString('utf8'))
  } catch { return null }
}

function pickSession(sel) {
  const a = db()
  const ks = Object.keys(a)
  if (sel) {
    if (a[sel]) return { ok: true, key: sel, s: a[sel] }
    const hit = Object.entries(a).find(([k, v]) => v.uid === sel || k === `anon_${sel}`)
    if (hit) return { ok: true, key: hit[0], s: hit[1] }
    return { ok: false, why: `not found: ${sel}` }
  }
  if (ks.length === 0) return { ok: false, why: 'no session yet' }
  const latest = ks.sort((x, y) => (a[y].at || '').localeCompare(a[x].at || ''))[0]
  return { ok: true, key: latest, s: a[latest] }
}

async function getTokenAuto(sel) {
  const p = pickSession(sel)
  if (!p.ok) return p
  const { key, s } = p
  const c = decodeJwt(s.id)
  const now = Math.floor(Date.now() / 1000)
  if (c && c.exp && c.exp - 60 > now) {
    return { ok: true, key, id: s.id, uid: c.sub || s.uid, claims: c, pro: s.pro }
  }
  const r = await re(s.ref)
  if (!r.ok) return { ok: false, why: r.why }
  const nc = decodeJwt(r.id)
  const newUid = nc?.sub || s.uid
  let proOk = s.pro
  if (!proOk) {
    const q = await pro(r.id)
    proOk = q.ok
  }
  put(key, { ...s, id: r.id, ref: r.ref, uid: newUid, pro: proOk })
  return { ok: true, key, id: r.id, uid: newUid, claims: nc, pro: proOk }
}

async function keepAlive(key) {
  let s, k
  if (key) {
    s = get(key)
    k = key
  } else {
    const p = pickSession()
    if (!p.ok) return p
    s = p.s
    k = p.key
  }
  if (!s || !s.ref) return { ok: false, why: 'no session' }
  const r = await re(s.ref)
  if (!r.ok) return r
  const nc = decodeJwt(r.id)
  const newUid = nc?.sub || s.uid
  let proOk = s.pro
  if (!proOk) {
    const q = await pro(r.id)
    proOk = q.ok
  }
  put(k, { ...s, id: r.id, ref: r.ref, uid: newUid, pro: proOk })
  return { ok: true, key: k, id: r.id, uid: newUid, pro: proOk }
}

let __refreshTimer = null
function startAutoRefresh(ms = REFRESH_MS) {
  if (__refreshTimer) clearInterval(__refreshTimer)
  __refreshTimer = setInterval(async () => {
    const d = db()
    for (const k of Object.keys(d)) {
      if (!d[k].ref) continue
      try { await keepAlive(k) } catch {}
    }
  }, ms)
  __refreshTimer.unref?.()
  return __refreshTimer
}

function stopAutoRefresh() {
  if (__refreshTimer) {
    clearInterval(__refreshTimer)
    __refreshTimer = null
    return true
  }
  return false
}

function encodeComponent(s) {
  const bytes = new TextEncoder().encode(s)
  let out = ''
  for (const b of bytes) {
    const unres =
      (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) ||
      b === 0x2d || b === 0x5f || b === 0x2e || b === 0x21 || b === 0x7e ||
      b === 0x2a || b === 0x27 || b === 0x28 || b === 0x29
    out += unres ? S.fromCharCode(b) : '%' + b.toString(16).toUpperCase().padStart(2, '0')
  }
  return out
}

function parseShareIds(input) {
  const t = S(input).trim()
  const m = t.match(/\/u\/([^/?#]+)\/p\/([^/?#]+)/)
  if (m) return { uid: m[1], pid: m[2] }
  if (t.includes(':') && !t.startsWith('http')) {
    const [u, p] = t.split(':').map(x => x.trim())
    if (u && p) return { uid: u, pid: p }
  }
  return null
}

async function download(input, outPath) {
  const ids = parseShareIds(input)
  if (!ids) return { ok: false, why: 'invalid link/id' }
  const { uid, pid } = ids
  const storagePath = `share/u/${uid}/p/${pid}/projectfiles.zip`
  const metaUrl = `https://firebasestorage.googleapis.com/v0/b/${SHARE.bucket}/o/${encodeComponent(storagePath)}`
  const metaRes = await axios.get(metaUrl, { validateStatus: () => true, timeout: 30000 })
  if (metaRes.status !== 200) return { ok: false, step: 'meta', status: metaRes.status, data: metaRes.data }
  let tok = metaRes.data?.downloadTokens
  if (Array.isArray(tok)) tok = tok[0]
  if (typeof tok === 'string' && tok.includes(',')) tok = tok.split(',')[0]
  if (!tok) return { ok: false, why: 'no downloadTokens', data: metaRes.data }
  const dlUrl = `${metaUrl}?alt=media&token=${encodeComponent(tok)}`
  const dl = await axios.get(dlUrl, {
    responseType: 'stream',
    validateStatus: () => true,
    timeout: 300000,
    maxBodyLength: Infinity
  })
  if (dl.status !== 200) return { ok: false, step: 'download', status: dl.status }
  const writer = fs.createWriteStream(outPath)
  dl.data.pipe(writer)
  await new Promise((res, rej) => { writer.on('finish', res); writer.on('error', rej) })
  const st = await fsp.stat(outPath)
  return {
    ok: true, uid, pid, path: outPath, size: st.size,
    shareUrl: `${SHARE.shareUrlBase}/${encodeComponent(uid)}/p/${encodeComponent(pid)}`
  }
}

const firebaseTimestampNow = () => {
  const ms = Date.now()
  return { _seconds: Math.floor(ms / 1000), _nanoseconds: (ms % 1000) * 1e6 }
}

function buildPackageInfo({ title, size, projects, thumbUrls, shortLink }) {
  return {
    amVersionCode: SHARE.amVersionCode,
    amVersionString: SHARE.amVersionString,
    amPackageVersion: SHARE.amVersionString,
    amPlatform: 'android',
    requiredEffects: [],
    maxFFVer: null,
    title,
    largeThumbUrl: thumbUrls.large || null,
    medThumbUrl: thumbUrls.med || null,
    smallThumbUrl: thumbUrls.small || null,
    tinyThumbUrl: thumbUrls.tiny || null,
    packageName: SHARE.packageName,
    shortLink,
    shareDate: firebaseTimestampNow(),
    size,
    unavailableNotice: null,
    projects: projects.map(p => ({ title: p.title, size: p.size, type: p.type || 'video' }))
  }
}

const shareClient = token => axios.create({
  baseURL: SHARE.baseURL,
  timeout: SHARE.timeout,
  headers: hShare(token),
  validateStatus: () => true
})

async function uploadResumable(token, storagePath, buffer, contentType) {
  const encoded = encodeComponent(storagePath)
  const initUrl = `https://firebasestorage.googleapis.com/v0/b/${SHARE.bucket}/o?name=${encoded}`

  const initRes = await axios.post(initUrl, {}, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': contentType,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Type': contentType,
      'X-Goog-Upload-Header-Content-Length': S(buffer.length)
    },
    validateStatus: () => true,
    maxRedirects: 0,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: SHARE.timeout
  })

  const h = initRes.headers || {}
  const uploadUrl = h['x-goog-upload-url'] || h['X-Goog-Upload-URL']

  if (!uploadUrl) {
    return {
      ok: false,
      step: 'init',
      status: initRes.status,
      headers: h,
      data: initRes.data,
      error: 'no X-Goog-Upload-URL'
    }
  }

  const putRes = await axios.put(uploadUrl, buffer, {
    headers: {
      'Content-Type': contentType,
      'Content-Length': S(buffer.length),
      'X-Goog-Upload-Command': 'upload, finalize',
      'X-Goog-Upload-Offset': '0'
    },
    validateStatus: () => true,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    timeout: SHARE.bigTimeout
  })

  return {
    ok: putRes.status >= 200 && putRes.status < 300,
    method: 'resumable',
    step: 'finalize',
    status: putRes.status,
    storagePath,
    bytes: buffer.length,
    data: putRes.data
  }
}

async function uploadThumb(token, storagePath, buffer) {
  return uploadResumable(token, storagePath, buffer, 'application/octet-stream')
}

async function uploadMeta(token, storagePath, buffer) {
  return uploadResumable(token, storagePath, buffer, 'application/octet-stream')
}

async function uploadZip(token, storagePath, buffer) {
  return uploadResumable(token, storagePath, buffer, 'application/octet-stream')
}

async function shareProject({ token, uid, filePath, title, type = 'video', thumbnailBytes = {} }) {
  const fileBuffer = await fsp.readFile(filePath)
  const zipSize = fileBuffer.length
  const finalTitle = title || path.basename(filePath).replace(/\.[^.]+$/, '')
  const client = shareClient(token)

  const idRes = await client.post('/makeAMProjectPackageId', {
    data: { packageSize: zipSize, acctTestMode: SHARE.acctTestMode }
  })
  const idOuter = idRes.data?.result
  const idInner = idOuter?.result
  if (idRes.status !== 200 || idInner !== 'success' || !idOuter?.packageId) {
    return {
      stage: 'makeAMProjectPackageId', status: idRes.status, data: idRes.data,
      error: idRes.data?.error?.message || idOuter?.errorMessage || idInner || 'Unknown Server Error'
    }
  }
  const pid = idOuter.packageId
  const uploads = { thumbs: {}, meta: null, zip: null }
  let totalUploadSize = 0

  for (const [key, name] of Object.entries(SHARE.thumbNames)) {
    const buf = thumbnailBytes[key] || Buffer.alloc(0)
    const storagePath = `share/u/${uid}/p/${pid}/${name}`
    const r = await uploadThumb(token, storagePath, buf)
    uploads.thumbs[key] = r
    totalUploadSize += buf.length
    if (!r.ok) return { stage: `upload-thumb-${key}`, uploads }
  }

  const metaInfo = buildPackageInfo({
    title: finalTitle, size: zipSize,
    projects: [{ title: finalTitle, size: zipSize, type }],
    thumbUrls: {}, shortLink: null
  })
  const metaBuf = Buffer.from(J.stringify(metaInfo), 'utf8')
  const metaPath = `share/u/${uid}/p/${pid}/${SHARE.metaName}`
  const metaRes = await uploadMeta(token, metaPath, metaBuf)
  uploads.meta = metaRes
  totalUploadSize += metaBuf.length
  if (!metaRes.ok) return { stage: 'upload-meta', uploads }

  const zipPath = `share/u/${uid}/p/${pid}/${SHARE.zipName}`
  const zipRes = await uploadZip(token, zipPath, fileBuffer)
  uploads.zip = zipRes
  totalUploadSize += zipSize
  if (!zipRes.ok) return { stage: 'upload-zip', uploads }

  const shareUrl = `${SHARE.shareUrlBase}/${encodeComponent(uid)}/p/${encodeComponent(pid)}`

  const registerInfo = buildPackageInfo({
    title: finalTitle, size: zipSize,
    projects: [{ title: finalTitle, size: zipSize, type }],
    thumbUrls: {}, shortLink: shareUrl
  })
  const regRes = await client.post('/registerAMProjectPackage', {
    data: { packageInfo: registerInfo, packageId: pid, acctTestMode: SHARE.acctTestMode }
  })
  const regOuter = regRes.data?.result
  const regInner = typeof regOuter === 'string' ? regOuter : regOuter?.result
  if (regRes.status !== 200 || regInner !== 'success') {
    return { stage: 'register', status: regRes.status, data: regRes.data, shareUrl }
  }

  const metaCheck = await client.post('/getProjectMetadata', {
    data: { uid, pid, amPlatform: 'android', amVersionCode: SHARE.amVersionCode, acctTestMode: SHARE.acctTestMode }
  })
  const metaOuter = metaCheck.data?.result

  return {
    stage: 'done',
    link: shareUrl,
    largePackage: totalUploadSize > 5242880,
    litePackageAvailable: metaOuter?.liteVersionAvailable === true,
    uploadSize: totalUploadSize,
    projectPackageId: pid,
    uid,
    zipSize,
    uploads,
    registerResponse: regRes.data,
    metadataResponse: metaCheck.data
  }
}

async function createAnonymous({ persist = true } = {}) {
  const r = await anonSignup()
  if (!r.ok) return r
  if (persist) put(`anon_${r.uid}`, { id: r.id, ref: r.ref, uid: r.uid, pro: r.pro })
  return r
}

async function ensurePremium(sessionKey) {
  const t = await getTokenAuto(sessionKey)
  if (!t.ok) return t
  if (t.pro) return { ok: true, already: true, key: t.key, uid: t.uid, id: t.id }
  const q = await pro(t.id)
  if (!q.ok) return { ok: false, why: q.why }
  const s = get(t.key)
  if (s) put(t.key, { ...s, pro: true })
  return { ok: true, already: false, key: t.key, uid: t.uid, id: t.id, order: q.order }
}

async function run() {
  startAutoRefresh()
  console.log(CREDIT)
  console.log(`
[0] create anonymous account
[1] send link
[2] verify + premium
[3] premium (session)
[4] sessions
[5] share project
[6] refresh token
[7] download
[8] keepalive (refresh + check premium)
`)
  const p = await inp(': ')

  if (p === '0') {
    const r = await createAnonymous()
    if (!r.ok) return console.log('failed: ' + r.why)
    console.log('anonymous created | uid:', r.uid, '| premium:', r.pro ? 'yes' : 'no')
  }

  if (p === '1') {
    const em = await inp('email: ')
    const r = await link(em)
    console.log(r.ok ? 'check email, copy link' : 'failed: ' + r.why)
  }

  if (p === '2') {
    const em = await inp('email: ')
    const ln = await inp('link: ')
    const v = await auth(em, ln)
    if (!v.ok) return console.log('failed: ' + v.why)
    console.log('login', v.email, '| new:', v.baru)
    const q = await pro(v.id)
    console.log(q.ok ? 'premium ' + q.order : 'failed: ' + q.why)
    put(em, { id: v.id, ref: v.ref, uid: v.uid, pro: q.ok })
    console.log('saved')
  }

  if (p === '3') {
    const sel = await inp('session (enter=auto): ')
    const t = await getTokenAuto(sel || undefined)
    if (!t.ok) return console.log('failed: ' + t.why)
    const q = await pro(t.id)
    console.log(q.ok ? 'premium ' + q.order : 'failed: ' + q.why)
    const s = get(t.key)
    if (s) put(t.key, { ...s, pro: q.ok })
  }

  if (p === '4') {
    const a = db()
    const ks = Object.keys(a)
    if (!ks.length) return console.log('(empty)')
    for (const k of ks) {
      const d = a[k]
      console.log(`- ${k} | uid: ${d.uid} | pro: ${d.pro ? 'yes' : 'no'} | at: ${d.at}`)
    }
  }

  if (p === '5') {
    const sel = await inp('session (enter=auto): ')
    const e = await ensurePremium(sel || undefined)
    if (!e.ok) return console.log('failed: ' + e.why)
    console.log('session:', e.key, '| uid:', e.uid)
    const fp = await inp('file .amproj: ')
    try {
      const st = await fsp.stat(fp)
      if (!st.isFile()) return console.log('not a file')
    } catch { return console.log('file not found') }
    const title = await inp('title (enter=default): ')
    console.log('uploading...')
    const out = await shareProject({ token: e.id, uid: e.uid, filePath: fp, title: title || undefined })
    console.log(J.stringify(out, null, 2))
  }

  if (p === '6') {
    const sel = await inp('session (enter=auto): ')
    const p2 = pickSession(sel || undefined)
    if (!p2.ok) return console.log('failed: ' + p2.why)
    const r = await re(p2.s.ref)
    if (!r.ok) return console.log('failed: ' + r.why)
    put(p2.key, { ...p2.s, id: r.id, ref: r.ref })
    console.log('token refreshed')
  }

  if (p === '7') {
    const ln = await inp('share link / uid:pid: ')
    const out = await inp('save to: ')
    const target = out || `am_${Date.now()}.zip`
    console.log('downloading...')
    const r = await download(ln, target)
    console.log(J.stringify(r, null, 2))
  }

  if (p === '8') {
    const sel = await inp('session (enter=auto): ')
    const r = await keepAlive(sel || undefined)
    if (!r.ok) return console.log('failed: ' + r.why)
    console.log('ok | uid:', r.uid, '| pro:', r.pro ? 'yes' : 'no')
  }
}

module.exports = {
  CREDIT,
  KEYS,
  cfg,
  SHARE,
  REFRESH_MS,
  currentKey,
  rotateKey,
  link,
  code,
  auth,
  signup,
  anonSignup,
  createAnonymous,
  pro,
  re,
  ensurePremium,
  decodeJwt,
  pickSession,
  getTokenAuto,
  keepAlive,
  startAutoRefresh,
  stopAutoRefresh,
  encodeComponent,
  parseShareIds,
  download,
  buildPackageInfo,
  uploadResumable,
  uploadThumb,
  uploadMeta,
  uploadZip,
  shareProject,
  db,
  save,
  put,
  get,
  run
}

if (require.main === module) {
  const a = process.argv.slice(2)
  if (a[0] === 'dl' && a[1]) {
    download(a[1], a[2] || `am_${Date.now()}.zip`)
      .then(r => console.log(J.stringify(r, null, 2)))
      .catch(e => { console.error(e); process.exit(1) })
  } else if (a[0] === 'share' && a[1]) {
    getTokenAuto(a[2])
      .then(t => {
        if (!t.ok) throw new Error(t.why)
        return shareProject({ token: t.id, uid: t.uid, filePath: a[1], title: a[3] })
      })
      .then(o => console.log(J.stringify(o, null, 2)))
      .catch(e => { console.error(e); process.exit(1) })
  } else if (a[0] === 'premium') {
    getTokenAuto(a[1])
      .then(t => {
        if (!t.ok) throw new Error(t.why)
        return pro(t.id)
      })
      .then(o => console.log(J.stringify(o, null, 2)))
      .catch(e => { console.error(e); process.exit(1) })
  } else if (a[0] === 'anon') {
    createAnonymous()
      .then(r => {
        if (!r.ok) throw new Error(r.why)
        console.log(J.stringify(r, null, 2))
      })
      .catch(e => { console.error(e); process.exit(1) })
  } else if (a[0] === 'keepalive') {
    keepAlive(a[1])
      .then(r => {
        if (!r.ok) throw new Error(r.why)
        console.log(J.stringify(r, null, 2))
      })
      .catch(e => { console.error(e); process.exit(1) })
  } else if (a[0] === 'daemon') {
    startAutoRefresh()
    setInterval(() => {}, 1 << 30)
    console.log('daemon active | refresh every ' + (REFRESH_MS / 60000) + ' minutes | ' + CREDIT)
  } else {
    run().catch(console.error)
  }
}