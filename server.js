import { createServer } from 'node:http'
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'
import { deck, fieldworkScore } from './public/waseda.js'

const registrationKey = process.env.REGISTRATION_KEY
if (process.env.RENDER && (!process.env.DATA_DIR || !registrationKey || registrationKey.length < 16)) {
  throw new Error('Render requires DATA_DIR and a REGISTRATION_KEY of at least 16 characters.')
}

const directory = resolve(process.env.DATA_DIR || '.data')
mkdirSync(directory, { recursive: true, mode: 0o700 })
const database = resolve(directory, 'activities.json')
let activities
try {
  activities = JSON.parse(readFileSync(database, 'utf8'))
} catch (error) {
  if (error.code !== 'ENOENT') throw error
  activities = {}
}

const sessions = new Map()
const lifetime = 12 * 60 * 60 * 1000
const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/deployment.js': ['deployment.js', 'text/javascript; charset=utf-8'],
  '/waseda.js': ['waseda.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
}
const images = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

function save(date, activity) {
  const next = { ...activities, [date]: activity }
  writeFileSync(database + '.tmp', JSON.stringify(next), { mode: 0o600 })
  renameSync(database + '.tmp', database)
  activities = next
}

function json(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(data))
}

async function body(request, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) {
      request.resume()
      fail(413, 'ファイルが大きすぎます。写真は1枚15MBまでです。')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function input(request) {
  const contents = await body(request, 32768)
  try { return JSON.parse(contents) ?? {} }
  catch { fail(400, '入力内容を確認してください。') }
}

function view(activity, team) {
  const cards = team.cards
  return {
    title: activity.title, team: team.name, cards, scoring: activity.scoring,
    reviewed: team.reviewed,
    ...(activity.scoring === 'fieldwork' ? fieldworkScore(cards, team.reviewed) : {
      total: cards.reduce((sum, card) => sum + card.points * Number(card.photos.length > 0), 0),
    }),
  }
}

function openSession(response, date, teamId, request) {
  for (const [token, session] of sessions) {
    if (session.expires <= Date.now()) sessions.delete(token)
  }
  const token = randomBytes(32).toString('hex')
  sessions.set(token, { date, teamId, expires: Date.now() + lifetime })
  const secure = request.socket.encrypted || request.headers['x-forwarded-proto'] === 'https'
  response.setHeader('Set-Cookie', `activity=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${secure ? '; Secure' : ''}`)
}

function matchesImage(type, file) {
  if (type === 'image/jpeg') return file.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
  if (type === 'image/png') return file.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  if (type === 'image/webp') return file.toString('ascii', 0, 4) === 'RIFF' && file.toString('ascii', 8, 12) === 'WEBP'
  return file.length >= 12 && file.toString('ascii', 4, 8) === 'ftyp'
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
  try {
    const { pathname } = new URL(request.url, 'http://localhost')
    const method = request.method
    if (method === 'GET' && Object.hasOwn(assets, pathname)) {
      const [file, type] = assets[pathname]
      response.writeHead(200, { 'Content-Type': type })
      return response.end(readFileSync(new URL('public/' + file, import.meta.url)))
    }
    if (method === 'GET' && pathname === '/api/config') {
      return json(response, { registrationProtected: Boolean(registrationKey) })
    }
    if (method === 'GET' && pathname === '/api/dates') {
      return json(response, Object.keys(activities).sort().reverse())
    }
    const route = pathname.match(/^\/api\/days\/(\d{4}-\d{2}-\d{2})(?:\/(unlock|cards)(?:\/([0-9a-f]{24})\/(photos|record|review)(?:\/([0-9a-f]{24}))?)?)?$/)
    if (!route) fail(404, 'ページが見つかりません。')
    const [, date, action, cardId, resource, photoId] = route
    const parsed = new Date(date)
    if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) fail(400, '活動日を確認してください。')
    const activity = activities[date]
    if (method === 'POST' && !action) {
      const { title, password, cards, scoring, teamNames, organizerKey } = await input(request)
      if (registrationKey) {
        const expected = Buffer.from(registrationKey)
        const supplied = Buffer.from(typeof organizerKey === 'string' ? organizerKey : '')
        if (supplied.length !== expected.length || !timingSafeEqual(expected, supplied)) {
          fail(403, '主催者用の登録キーを確認してください。')
        }
      }
      if (activities[date]) fail(409, 'この活動日は登録済みです。')
      const templates = scoring === 'fieldwork' ? deck : cards
      if (typeof title !== 'string' || !title.trim() || title.length > 100 ||
          typeof password !== 'string' || password.length < 8 || password.length > 128 ||
          !Array.isArray(teamNames) || !teamNames.length || teamNames.length > 40 ||
          teamNames.some(name => typeof name !== 'string' || !name.trim() || name.length > 50) ||
          new Set(teamNames.map(name => name.trim())).size !== teamNames.length ||
          !Array.isArray(templates) || !templates.length || templates.length > 80 ||
          !['card', 'fieldwork'].includes(scoring) || templates.some(card =>
            !card || typeof card.name !== 'string' || !card.name.trim() || card.name.length > 100 ||
            !Number.isInteger(card.points) || card.points < 0 || card.points > 10000)) {
        fail(400, '活動名、8文字以上のパスワード、チーム名、カードの設定を確認してください。')
      }
      const teams = teamNames.map(name => ({
        id: randomBytes(12).toString('hex'), name: name.trim(), reviewed: [],
        cards: templates.map(card => ({
          id: randomBytes(12).toString('hex'), name: card.name.trim(), points: card.points, photos: [],
          ...(scoring === 'fieldwork' && { category: card.category, code: card.code, hint: card.hint }),
        })),
      }))
      const salt = randomBytes(16).toString('hex')
      const created = { title: title.trim(), salt, hash: scryptSync(password, salt, 64).toString('hex'), scoring, teams }
      save(date, created)
      return json(response, { date }, 201)
    }
    if (!activity) fail(404, 'この活動日は登録されていません。')
    const teams = activity.teams || [{ id: 'legacy', name: '共通', cards: activity.cards }]
    if (method === 'POST' && action === 'unlock') {
      const { password, teamId } = await input(request)
      if (typeof password !== 'string' || password.length > 128 ||
          !timingSafeEqual(scryptSync(password, activity.salt, 64), Buffer.from(activity.hash, 'hex'))) {
        fail(401, 'パスワードが違います。')
      }
      if (!teamId) return json(response, { teams: teams.map(({ id, name }) => ({ id, name })) })
      const team = teams.find(item => item.id === teamId)
      if (!team) fail(404, 'チームが見つかりません。')
      openSession(response, date, team.id, request)
      return json(response, view(activity, team))
    }
    const token = request.headers.cookie?.match(/(?:^|;\s*)activity=([0-9a-f]{64})(?:;|$)/)?.[1]
    const session = sessions.get(token)
    if (session?.date !== date || session.expires <= Date.now()) fail(401, '活動日のパスワードを入力してください。')
    const team = teams.find(item => item.id === session.teamId)
    if (!team) fail(401, 'チームを選択してください。')
    if (method === 'GET' && !action) return json(response, view(activity, team))
    const card = team.cards.find(entry => entry.id === cardId)
    if (!card) fail(404, 'カードが見つかりません。')
    if (method === 'PUT' && !photoId && ['record', 'review'].includes(resource) && activity.scoring === 'fieldwork') {
      const data = await input(request)
      const next = structuredClone(activities[date])
      const nextTeam = next.teams.find(item => item.id === session.teamId)
      const nextCard = nextTeam.cards.find(item => item.id === cardId)
      if (resource === 'record') {
        const fields = ['name', 'location', 'details']
        if (fields.some(key => typeof data[key] !== 'string' || data[key].length > 1000)) fail(400, '調査記録を確認してください。')
        nextCard.record = Object.fromEntries(fields.map(key => [key, data[key].trim()]))
        if (!nextCard.record.location) nextTeam.reviewed = nextTeam.reviewed.filter(id => id !== cardId)
      } else {
        if (date >= new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' })) fail(400, 'OSMの確認は活動日の翌日以降に行えます。')
        if (typeof data.confirmed !== 'boolean' || !nextCard.record?.location || !nextCard.photos.length) fail(400, '写真と位置を先に記録してください。')
        nextTeam.reviewed = nextTeam.reviewed.filter(id => id !== cardId)
        if (data.confirmed) nextTeam.reviewed.push(cardId)
      }
      save(date, next)
      return json(response, view(next, nextTeam))
    }
    if (method === 'POST' && resource === 'photos' && !photoId) {
      const type = request.headers['content-type']
      if (!images.has(type)) fail(415, 'JPEG、PNG、WebP、HEICの写真を選んでください。')
      const file = await body(request, 15 * 1024 * 1024)
      if (!matchesImage(type, file)) fail(415, '写真ファイルを確認してください。')
      const next = structuredClone(activities[date])
      const photo = { id: randomBytes(12).toString('hex'), type, time: new Date().toISOString() }
      writeFileSync(resolve(directory, photo.id), file, { flag: 'wx', mode: 0o600 })
      const nextTeam = next.teams?.find(item => item.id === session.teamId) || next
      nextTeam.cards.find(entry => entry.id === cardId).photos.push(photo)
      save(date, next)
      return json(response, view(next, nextTeam), 201)
    }
    const photo = card.photos.find(entry => entry.id === photoId)
    if (method === 'GET' && resource === 'photos' && photo) {
      const contents = readFileSync(resolve(directory, photo.id))
      response.writeHead(200, { 'Content-Type': photo.type })
      return response.end(contents)
    }
    fail(404, '写真が見つかりません。')
  } catch (error) {
    if (!error.status) console.error(error)
    json(response, { error: error.status ? error.message : '保存または読み込みに失敗しました。' }, error.status || 500)
  }
})
server.listen(Number(process.env.PORT || 3000), '0.0.0.0')
