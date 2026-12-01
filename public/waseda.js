export const categories = [
  ['建物・公共交通', [
    ['バス停', '停留所名・事業者'], ['駅・駅の出入口', '駅名・出口番号・階段など'],
    ['交番・警察施設', '名称'], ['駐輪場', '名称・料金・屋根の有無'], ['郵便局・公共施設', '名称・施設の種類'],
  ]],
  ['商店・学生街', [
    ['チェーン店ではないラーメン店', '店名・営業時間'], ['古書店', '店名・営業時間・取扱分野'],
    ['喫茶店・カフェ', '店名・営業時間'], ['飲食以外の専門店', '店名・取り扱う商品'],
    ['店名に「早稲田」が入っている店', '店名・業種'],
  ]],
  ['自然・生活設備', [
    ['公園・児童遊園', '公園名・入口'], ['ベンチ', '背もたれの有無'],
    ['公衆トイレ', '利用時間・車椅子対応'], ['自動販売機', '販売物の種類・事業者'], ['公園の遊具', '遊具の種類'],
  ]],
  ['歴史・文化', [
    ['神社・寺院', '名称・施設の種類'], ['石碑・記念碑', '名称・何を記念しているか'],
    ['歴史や文化に関する説明看板', '説明の対象'], ['博物館・文化施設', '名称・開館時間・休館日'],
    ['名称のある銅像・アート作品', '作品名・作者名'],
  ]],
  ['防災・バリアフリー', [
    ['避難場所・避難所の案内看板', '名称・看板の記載内容・指定区分'],
    ['消火栓・街頭消火器', '設備の種類'], ['AED設置場所', '施設名・利用可能時間'],
    ['点字ブロックのある横断歩道', '横断歩道の状況'], ['公共施設等のスロープ・エレベーター', '段差・設備の種類'],
  ]],
  ['早稲田オリジナル', [
    ['早稲田で生まれた文豪を探せ！', '明治時代を代表する小説家の生誕地を示す記念碑を探し、碑の名称を記録。'],
    ['早稲田にある演劇の殿堂を探せ！', 'シェイクスピアの翻訳などで知られる人物の名を冠した博物館を探す。'],
    ['早稲田の地名を探せ！', '地域の歴史や人物に関係する通りの名前が載った看板を探す。'],
    ['早稲田を走る路面電車を探せ！', '東京さくらトラムの停留場名と設備を記録。'],
    ['地図に載っていないものを探せ！', 'OSMに未登録と思われる施設や設備を記録。登録状況は次回の授業で確認。'],
  ]],
]

export const deck = categories.flatMap(([category, cards], group) =>
  cards.map(([name, hint], index) => ({
    category, name, hint, code: String.fromCharCode(65 + group) + '-' + (index + 1),
    points: group === 5 ? 20 : 10,
  })))

export function fieldworkScore(cards, reviewed = []) {
  const completed = cards.filter(card => card.photos.length && card.record?.location)
  const normal = completed.filter(card => card.points === 10)
  const original = completed.length - normal.length
  const groups = categories.slice(0, 5).map(([category]) =>
    normal.filter(card => card.category === category).length)
  const breakdown = {
    normal: normal.length * 10,
    original: original * 20,
    details: completed.filter(card => card.record.details).length * 5,
    complete: groups.filter(count => count === 5).length * 20,
    all: groups.every(Boolean) ? 30 : 0,
    reviewed: completed.filter(card => reviewed.includes(card.id)).length * 10,
  }
  return { breakdown, total: Object.values(breakdown).reduce((sum, value) => sum + value, 0) }
}
