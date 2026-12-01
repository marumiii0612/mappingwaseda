import { deck, fieldworkScore } from './waseda.js'

const url = Deno.env.get('SUPABASE_URL')!
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const organizer = Deno.env.get('REGISTRATION_KEY') || ''
const origin = Deno.env.get('SITE_ORIGIN') || ''
const secret = Deno.env.get('SESSION_SECRET') || ''
const encode = new TextEncoder()
const hours = 12 * 60 * 60 * 1000
const limit = 1024 * 1024
const uuid = '[0-9a-f-]{36}'

type Photo = { id: string; type: string; time: string }
type RecordFields = { name: string; location: string; details: string }
type Card = { id: string; name: string; points: number; photos: Photo[]; record?: RecordFields }
type Team = { id: string; name: string; reviewed: string[]; cards: Card[] }
type Activity = { title: string; scoring: string; salt: string; hash: string; teams: Team[] }
type Row = { date: string; revision: number; data: Activity }

function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status })
}

function same(a: string, b: string) {
  let difference = a.length ^ b.length
  for (let i = 0; i < b.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return difference === 0
}

function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function passwordHash(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', encode.encode(password), 'PBKDF2', false, ['deriveBits'])
  return hex(await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: encode.encode(salt), iterations: 600000,
  }, key, 256))
}

async function sign(payload: string) {
  const key = await crypto.subtle.importKey('raw', encode.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, encode.encode(payload)))
}

async function sessionTeam(request: Request, date: string, activity: Activity) {
  const [day, teamId, expiry, signature, extra] = (request.headers.get('authorization') || '').slice(7).split('.')
  const team = activity.teams.find(item => item.id === teamId)
  if (!team || day !== date || !(Number(expiry) > Date.now()) || extra !== undefined ||
      !signature || !same(signature, await sign([day, teamId, expiry].join('.')))) {
    fail(401, '活動日のパスワードを入力してください。')
  }
  return team
}

async function storage(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('apikey', serviceKey)
  headers.set('Authorization', 'Bearer ' + serviceKey)
  return fetch(url + path, { ...init, headers })
}

const table = '/rest/v1/fieldwork_days'
const bucket = '/storage/v1/object/fieldwork-photos/'
function database(path: string, method = 'GET', data?: unknown) {
  return storage(table + path, {
    method,
    headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}

async function load(date: string) {
  const response = await database('?date=eq.' + date)
  if (!response.ok) fail(502, '活動日を読み込めませんでした。')
  const [row]: Row[] = await response.json()
  if (!row) fail(404, 'この活動日は登録されていません。')
  return row
}

async function update(date: string, change: (activity: Activity) => Team) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await load(date)
    const team = change(row.data)
    const response = await database(
      '?date=eq.' + date + '&revision=eq.' + row.revision, 'PATCH',
      { data: row.data, revision: row.revision + 1 },
    )
    if (!response.ok) fail(502, '調査記録を保存できませんでした。')
    if ((await response.json()).length) return view(row.data, team)
  }
  fail(409, '同時更新がありました。もう一度保存してください。')
}

function view(activity: Activity, team: Team) {
  return {
    title: activity.title, team: team.name, scoring: activity.scoring,
    cards: team.cards, reviewed: team.reviewed,
    ...(activity.scoring === 'fieldwork' ? fieldworkScore(team.cards, team.reviewed) : {
      total: team.cards.reduce((total, card) => total + (card.photos.length ? card.points : 0), 0),
    }),
  }
}

async function read(request: Request, max: number) {
  const reader = request.body?.getReader()
  if (!reader) fail(400, '入力内容を確認してください。')
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel()
      fail(413, '送信サイズの上限を超えました。')
    }
    chunks.push(value)
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

async function input(request: Request) {
  const bytes = await read(request, 32768)
  try { return JSON.parse(new TextDecoder().decode(bytes)) ?? {} }
  catch { fail(400, '入力内容を確認してください。') }
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max
}

function matches(type: string, file: Uint8Array) {
  const start = hex(file.slice(0, 12).buffer)
  if (type === 'image/jpeg') return start.startsWith('ffd8ff')
  if (type === 'image/png') return start.startsWith('89504e470d0a1a0a')
  return type === 'image/webp' && start.startsWith('52494646') && start.endsWith('57454250')
}

const route = new RegExp('^/api/days/(\\d{4}-\\d{2}-\\d{2})(?:/(unlock|cards/(' +
  uuid + ')/(photos|record|review)(?:/(' + uuid + '))?))?$')

export async function handler(request: Request) {
  const headers = new Headers({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  })
  const json = (data: unknown, status = 200) => Response.json(data, { status, headers })

  try {
    if (!origin || organizer.length < 16 || secret.length < 32) {
      fail(503, '公開サイトの設定が完了していません。')
    }
    if (request.headers.get('origin') && request.headers.get('origin') !== origin) {
      fail(403, '公開サイトから開いてください。')
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    const path = new URL(request.url).pathname.replace(/^(?:\/functions\/v1)?\/activity(?=\/)/, '')
    const method = request.method
    if (method === 'GET' && path === '/api/config') return json({ registrationProtected: true })
    if (method === 'GET' && path === '/api/dates') {
      const response = await database('?select=date&order=date.desc')
      if (!response.ok) fail(502, '活動日を読み込めませんでした。')
      return json((await response.json()).map((row: { date: string }) => row.date))
    }

    const match = path.match(route)
    if (!match) fail(404, 'ページが見つかりません。')
    const [, date, action, cardId, resource, photoId] = match
    const parsed = new Date(date)
    if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) fail(400, '活動日を確認してください。')

    if (method === 'POST' && !action) {
      const { title, password, cards, scoring, teamNames, organizerKey } = await input(request)
      if (typeof organizerKey !== 'string' || !same(organizerKey, organizer)) fail(403, '主催者用の登録キーを確認してください。')
      const templates = scoring === 'fieldwork' ? deck : cards
      if (!text(title, 100) || !title.trim() || !text(password, 128) || password.length < 8 ||
          !Array.isArray(teamNames) || !teamNames.length || teamNames.length > 40 ||
          teamNames.some(name => !text(name, 50) || !name.trim()) ||
          new Set(teamNames.map(name => name.trim())).size !== teamNames.length ||
          !['card', 'fieldwork'].includes(scoring) || !Array.isArray(templates) ||
          !templates.length || templates.length > 80 || templates.some(card =>
            !card || !text(card.name, 100) || !card.name.trim() ||
            !Number.isInteger(card.points) || card.points < 0 || card.points > 10000)) {
        fail(400, '活動名、パスワード、チーム名、カードの設定を確認してください。')
      }
      const teams = teamNames.map(name => ({
        id: crypto.randomUUID(), name: name.trim(), reviewed: [],
        cards: templates.map(card => ({
          id: crypto.randomUUID(), name: card.name.trim(), points: card.points, photos: [],
          ...(scoring === 'fieldwork' && { category: card.category, code: card.code, hint: card.hint }),
        })),
      }))
      const salt = crypto.randomUUID()
      const data = { title: title.trim(), scoring, salt, hash: await passwordHash(password, salt), teams }
      const response = await database('', 'POST', { date, data })
      if (response.status === 409) fail(409, 'この活動日は登録済みです。')
      if (!response.ok) fail(502, '活動日を登録できませんでした。')
      return json({ date }, 201)
    }

    const { data: activity } = await load(date)
    if (method === 'POST' && action === 'unlock') {
      const { password, teamId } = await input(request)
      if (!text(password, 128) || !same(await passwordHash(password, activity.salt), activity.hash)) fail(401, 'パスワードが違います。')
      if (!teamId) return json({ teams: activity.teams.map(({ id, name }) => ({ id, name })) })
      const team = activity.teams.find(item => item.id === teamId)
      if (!team) fail(404, 'チームが見つかりません。')
      const payload = [date, team.id, Date.now() + hours].join('.')
      return json({ ...view(activity, team), token: payload + '.' + await sign(payload) })
    }

    const team = await sessionTeam(request, date, activity)
    if (method === 'GET' && !action) return json(view(activity, team))
    const card = team.cards.find(item => item.id === cardId)
    if (!card) fail(404, 'カードが見つかりません。')
    const changeCard = (change: (card: Card, team: Team) => void) => update(date, latest => {
      const latestTeam = latest.teams.find(item => item.id === team.id)!
      change(latestTeam.cards.find(item => item.id === card.id)!, latestTeam)
      return latestTeam
    })

    if (method === 'PUT' && !photoId && activity.scoring === 'fieldwork') {
      const data = await input(request)
      if (resource === 'record') {
        const fields = ['name', 'location', 'details']
        if (fields.some(key => !text(data[key], 1000))) fail(400, '調査記録を確認してください。')
        return json(await changeCard((latest, latestTeam) => {
          const record = { name: data.name.trim(), location: data.location.trim(), details: data.details.trim() }
          if (record.location !== latest.record?.location || record.name !== latest.record?.name) {
            latestTeam.reviewed = latestTeam.reviewed.filter(id => id !== card.id)
          }
          latest.record = record
        }))
      }
      if (resource === 'review') {
        if (date >= new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' })) fail(400, 'OSMの確認は活動日の翌日以降に行えます。')
        return json(await changeCard((latest, latestTeam) => {
          if (typeof data.confirmed !== 'boolean' || !latest.record?.location || !latest.photos.length) {
            fail(400, '写真と位置を先に記録してください。')
          }
          latestTeam.reviewed = latestTeam.reviewed.filter(id => id !== card.id)
          if (data.confirmed) latestTeam.reviewed.push(card.id)
        }))
      }
    }

    if (method === 'POST' && resource === 'photos' && !photoId) {
      const file = await read(request, limit)
      const type = request.headers.get('content-type') || ''
      if (!matches(type, file)) fail(415, 'JPEG、PNG、WebPの写真を選んでください。')
      const photo = { id: crypto.randomUUID(), type, time: new Date().toISOString() }
      const response = await storage(bucket + photo.id, { method: 'POST', headers: { 'Content-Type': type }, body: file })
      if (!response.ok) fail(502, '写真を保存できませんでした。')
      try {
        return json(await changeCard(latest => { latest.photos.push(photo) }), 201)
      } catch (error) {
        await storage(bucket + photo.id, { method: 'DELETE' }).catch(() => {})
        throw error
      }
    }
    if (method === 'GET' && resource === 'photos' && card.photos.some(photo => photo.id === photoId)) {
      const response = await storage('/storage/v1/object/authenticated/fieldwork-photos/' + photoId)
      if (!response.ok) fail(404, '写真が見つかりません。')
      headers.set('Content-Type', card.photos.find(photo => photo.id === photoId)!.type)
      return new Response(response.body, { headers })
    }
    fail(404, 'ページが見つかりません。')
  } catch (error) {
    const failure = error as Error & { status?: number }
    if (!failure.status) console.error(failure)
    return json({ error: failure.status ? failure.message : '保存または読み込みに失敗しました。' }, failure.status || 500)
  }
}

if (import.meta.main) Deno.serve(handler)
