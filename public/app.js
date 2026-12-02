import { categories } from './waseda.js'
import { apiBase } from './deployment.js'

const find = selector => document.querySelector(selector)
const unlock = find('#unlock')
const create = find('#create')
const dateSelect = unlock.elements.date
const cardFields = find('#card-fields')
const teamSelect = unlock.elements.team
const filter = find('#filter select')
filter.add(new Option('すべて', ''))
categories.forEach(([name]) => filter.add(new Option(name, name)))
filter.onchange = () => { if (uploading) return; selected = undefined; render() }

function resetTeam() {
  find('#team-picker').hidden = true
  teamSelect.required = false
  teamSelect.replaceChildren()
}
dateSelect.onchange = resetTeam
unlock.elements.password.oninput = resetTeam

function customFields() {
  const isCustom = create.elements.scoring.value === 'card'
  find('#custom').hidden = !isCustom
  find('#custom').disabled = !isCustom
}
create.elements.scoring.onchange = customFields
customFields()
let date
let current
let selected
let uploading = false
let token
const previewUrls = new Set()

function message(value = '') {
  const notice = find('#notice')
  notice.textContent = value
  notice.hidden = !value
}

function request(path, options = {}) {
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', 'Bearer ' + token)
  return fetch(apiBase + path, { ...options, headers })
}

async function api(path, options) {
  const unavailable = '写真と活動日の保存先に接続できません。主催者に連絡してください。'
  let response
  try {
    response = await request(path, options)
  } catch {
    throw new Error(unavailable)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error || unavailable)
  if (data === null) throw new Error(unavailable)
  return data
}

const post = data => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
})

async function dates() {
  const previous = dateSelect.value
  const list = await api('/api/dates')
  dateSelect.replaceChildren(new Option(list.length ? '活動日を選択' : '登録済みの活動日はありません', ''))
  list.forEach(day => dateSelect.add(new Option(day.replaceAll('-', '/'), day)))
  if (list.includes(previous)) dateSelect.value = previous
  unlock.querySelector('button').disabled = !list.length
}

function addCard() {
  const row = find('#card-field').content.firstElementChild.cloneNode(true)
  row.querySelector('button').onclick = () => {
    if (cardFields.children.length > 1) row.remove()
  }
  cardFields.append(row)
}

function entry(data, day) {
  date = day
  token = data.token
  current = data
  selected = undefined
  filter.value = ''
  find('#entry').hidden = true
  find('#activity').hidden = false
  render()
}

function clearPreviews() {
  previewUrls.forEach(url => URL.revokeObjectURL(url))
  previewUrls.clear()
}

async function showPhoto(path, image, link) {
  try {
    const response = await request(path)
    if (!response.ok) throw new Error()
    const file = await response.blob()
    if (!link.isConnected) return
    const url = URL.createObjectURL(file)
    previewUrls.add(url)
    image.src = url
    link.href = url
  } catch {
    if (link.isConnected) link.textContent = '写真を読み込めませんでした。'
  }
}

function render() {
  clearPreviews()
  find('#heading').textContent = current.title
  find('#intro').textContent = `${date.replaceAll('-', '/')} · ${current.team}`
  find('#rules').hidden = current.scoring !== 'fieldwork'
  find('#filter').hidden = current.scoring !== 'fieldwork'
  find('#schedule').hidden = date !== '2026-12-08'
  const points = current.breakdown
  find('#breakdown').textContent = points
    ? `通常 ${points.normal} · オリジナル ${points.original} · 詳細 ${points.details} · カテゴリー完成 ${points.complete} · 全カテゴリー ${points.all} · OSM確認 ${points.reviewed}`
    : ''
  find('#score').textContent = `合計 ${current.total} 点`
  const cards = find('#cards')
  cards.replaceChildren()
  for (const card of current.cards.filter(card => !filter.value || card.category === filter.value)) {
    const button = document.createElement('button')
    button.className = 'card'
    button.setAttribute('aria-pressed', String(card.id === selected))
    const name = document.createElement('strong')
    name.textContent = card.code ? `${card.code} · ${card.name}` : card.name
    const details = document.createElement('span')
    const complete = card.photos.length && (current.scoring !== 'fieldwork' || card.record?.location)
    details.textContent = `${complete ? '達成済み · ' : ''}${card.points} 点 · 写真 ${card.photos.length} 枚`
    button.append(name, details)
    button.onclick = () => {
      if (uploading) return
      selected = card.id
      message()
      render()
      find('#card-detail').querySelector('h3').focus()
    }
    cards.append(button)
  }
  const detail = find('#card-detail')
  const card = current.cards.find(item => item.id === selected)
  detail.hidden = !card
  detail.replaceChildren()
  if (!card) return
  const heading = document.createElement('h3')
  heading.tabIndex = -1
  heading.textContent = card.name
  const actions = document.createElement('div')
  actions.className = 'actions'
  const uploadPath = `/api/days/${date}/cards/${card.id}/photos`
  for (const capture of [true, false]) {
    const label = document.createElement('label')
    label.className = 'upload'
    label.textContent = capture ? 'カメラで撮影' : '写真を選択'
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif'
    input.setAttribute('aria-label', label.textContent)
    if (capture) input.setAttribute('capture', 'environment')
    else input.multiple = true
    input.onchange = () => upload(input.files, uploadPath)
    label.append(input)
    actions.append(label)
  }
  const title = document.createElement('h4')
  title.textContent = `保存した写真（${card.photos.length}枚）`
  const gallery = document.createElement('div')
  gallery.className = 'gallery'
  for (const [index, photo] of card.photos.entries()) {
    const link = document.createElement('a')
    const photoPath = `${uploadPath}/${photo.id}`
    if (!apiBase) link.href = photoPath
    link.target = '_blank'
    link.rel = 'noopener'
    const img = document.createElement('img')
    if (!apiBase) img.src = link.href
    img.alt = `${card.name}の写真 ${index + 1}`
    img.loading = 'lazy'
    img.onerror = () => { link.textContent = `写真 ${index + 1} を開く` }
    link.append(img)
    gallery.append(link)
    if (apiBase) showPhoto(photoPath, img, link)
  }
  if (!card.photos.length) gallery.textContent = 'まだ写真がありません。'
  detail.append(heading)
  if (current.scoring === 'fieldwork') {
    const guidance = document.createElement('p')
    guidance.textContent = '対象とお題カードを一緒に撮影してください。必要に応じて、周囲の様子や表示が読める写真も追加できます。'
    detail.append(guidance, recordForm(card, uploadPath.replace(/photos$/, 'record')))
  }
  detail.append(actions, title, gallery)
  if (current.scoring === 'fieldwork' && card.photos.length && card.record?.location &&
      date < new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' })) {
    const review = document.createElement('button')
    review.className = 'secondary review'
    const confirmed = current.reviewed.includes(card.id)
    review.textContent = confirmed ? 'OSM未登録の確認を取り消す' : 'OSMで未登録を確認（＋10点）'
    review.onclick = () => updateRecord(uploadPath.replace(/photos$/, 'review'), { confirmed: !confirmed })
    detail.append(review)
  }
}

function recordForm(card, path) {
  const form = document.createElement('form')
  form.className = 'record'
  const fields = [
    ['name', '対象の名称', '現地で確認した名称'],
    ['location', '位置・地図番号', '座標、住所、地図に付けた番号など'],
    ['details', '詳細情報', card.hint],
  ]
  for (const [name, caption, placeholder] of fields) {
    const label = document.createElement('label')
    label.textContent = caption
    const input = document.createElement(name === 'details' ? 'textarea' : 'input')
    input.name = name
    input.maxLength = 1000
    input.placeholder = placeholder
    input.value = card.record?.[name] || ''
    label.append(input)
    form.append(label)
  }
  const hint = document.createElement('small')
  hint.textContent = `調査の目安：${card.hint}`
  const save = document.createElement('button')
  save.textContent = '調査記録を保存'
  form.append(hint, save)
  form.onsubmit = event => {
    event.preventDefault()
    updateRecord(path, Object.fromEntries(new FormData(form)))
  }
  return form
}

async function updateRecord(path, data) {
  if (uploading) return
  uploading = true
  const controls = find('#activity').querySelectorAll('button, input, textarea, select')
  controls.forEach(control => { control.disabled = true })
  try {
    current = await api(path, { ...post(data), method: 'PUT' })
    render()
    message('調査記録を更新しました。')
  } catch (error) {
    message(error.message)
  } finally {
    uploading = false
    controls.forEach(control => { control.disabled = false })
  }
}

async function compressedPhoto(file) {
  if (file.size <= 450000 && ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new Error('写真を読み込めません。JPEG、PNG、WebPで保存してから選択してください。')
  }
  try {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { alpha: false })
    for (const size of [1600, 1200, 900]) {
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const result = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.78))
      if (result && result.size <= 450000) return result
    }
    throw new Error('写真を圧縮できませんでした。サイズを小さくしてもう一度選択してください。')
  } finally {
    bitmap.close()
  }
}

async function upload(files, path) {
  if (!files.length || uploading) return
  uploading = true
  const record = find('.record')
  const unsaved = record && Object.fromEntries(new FormData(record))
  const controls = find('#activity').querySelectorAll('button, input, textarea, select')
  controls.forEach(control => { control.disabled = true })
  message('写真を保存しています…')
  let saved = 0
  const errors = []
  try {
    for (const file of files) {
      try {
        if (file.size > 15 * 1024 * 1024) throw new Error('写真は1枚15MBまでです。')
        const image = apiBase ? await compressedPhoto(file) : file
        const type = image.type || (/\.heic$/i.test(file.name) ? 'image/heic' : /\.heif$/i.test(file.name) ? 'image/heif' : '')
        current = await api(path, { method: 'POST', headers: { 'Content-Type': type }, body: image })
        saved++
      } catch (error) {
        errors.push(`${file.name} — ${error.message}`)
      }
    }
    render()
    if (unsaved) {
      for (const [name, value] of Object.entries(unsaved)) find('.record').elements[name].value = value
    }
    message([`${saved}枚を保存しました。`, ...errors].join(' '))
  } finally {
    uploading = false
    controls.forEach(control => { control.disabled = false })
  }
}

unlock.onsubmit = async event => {
  event.preventDefault()
  const { date: day, password, team } = Object.fromEntries(new FormData(unlock))
  message()
  try {
    const data = await api(`/api/days/${day}/unlock`, post({ password, teamId: team }))
    if (data.teams) {
      teamSelect.replaceChildren(new Option('チームを選択', ''))
      data.teams.forEach(item => teamSelect.add(new Option(item.name, item.id)))
      find('#team-picker').hidden = false
      teamSelect.required = true
      teamSelect.focus()
      return
    }
    entry(data, day)
    unlock.reset()
    resetTeam()
    dateSelect.value = day
  } catch (error) { message(error.message) }
}

create.onsubmit = async event => {
  event.preventDefault()
  const { date: day, ...data } = Object.fromEntries(new FormData(create))
  data.teamNames = data.teams.split(/[,、]/).map(name => name.trim()).filter(Boolean)
  data.cards = Array.from(cardFields.children, row => ({
    name: row.querySelector('.name').value,
    points: Number(row.querySelector('.points').value),
  }))
  message()
  try {
    await api(`/api/days/${day}`, post(data))
    await dates()
    dateSelect.value = day
    resetTeam()
    message('活動日を登録しました。設定したパスワードで入れます。')
    unlock.elements.password.focus()
    create.reset()
    customFields()
    cardFields.replaceChildren()
    addCard()
    find('#setup').open = false
  } catch (error) { message(error.message) }
}
find('#back').onclick = () => {
  if (uploading) return
  token = undefined
  clearPreviews()
  current = undefined
  find('#heading').textContent = 'まちの観察ノート'
  find('#intro').textContent = '活動日を選んで、写真と得点を記録しましょう。'
  find('#entry').hidden = false
  find('#activity').hidden = true
  find('#card-detail').replaceChildren()
  message()
  dates().catch(error => message(error.message))
}
find('#add').onclick = () => {
  if (cardFields.children.length < 80) addCard()
}
addCard()
dates().catch(error => message(error.message))

api('/api/config').then(({ registrationProtected }) => {
  find('#organizer-key').hidden = !registrationProtected
  create.elements.organizerKey.disabled = !registrationProtected
  create.elements.organizerKey.required = registrationProtected
}).catch(error => message(error.message))
