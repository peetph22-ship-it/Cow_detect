// ภาพล่าสุด: กรอบใน latest.json ต้องชี้ภาพของผลเดียวกัน แม้มีภาพใหม่เขียนทับต่อ ๆ กัน (Storage จำลองในหน่วยความจำ)
const assert = require('assert')
const path = require('path')

const files = new Map()
const bucket = {
    upload: async (p, body) => { files.set(p, body); return { error: null } },
    list: async (dir) => ({ data: [...files.keys()].filter(k => k.startsWith(dir + '/')).map(k => ({ name: k.slice(dir.length + 1) })), error: null }),
    remove: async (paths) => { paths.forEach(p => files.delete(p)); return { error: null } },
    download: async (p) => (files.has(p) ? { data: { text: async () => files.get(p).toString() }, error: null } : { data: null, error: { message: 'not found' } }),
    createSignedUrl: async (p) => ({ data: files.has(p) ? { signedUrl: `signed://${p}` } : null })
}
const supabasePath = require.resolve('@supabase/supabase-js', { paths: [path.join(__dirname, '..')] })
require.cache[supabasePath] = { id: supabasePath, filename: supabasePath, loaded: true, exports: { createClient: () => ({ storage: { from: () => bucket } }) } }
process.env.SUPABASE_URL = 'http://stub.invalid'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'stub'

const { saveLatest, getLatestImage, staleLatestNames, latestImagePath } = require('../app/services/cameraSamples')

assert.deepStrictEqual(staleLatestNames(['3.jpg', '10.jpg', '2.jpg', 'x.json'], 2), ['2.jpg'])
assert.deepStrictEqual(staleLatestNames(['1.jpg'], 2), [])

const farm = '11111111-1111-1111-1111-111111111111'
const result = (x) => ({ total: 1, counts: { lying: 1, standing: 0, feeding: 0, drinking: 0 }, detections: [{ cls: 'lying', conf: 0.9, box: [x, 10, x + 50, 60] }], image: { w: 640, h: 480 } })

;(async () => {
    const t0 = Date.parse('2026-12-06T06:00:00Z')
    for (let i = 0; i < 12; i++) {
        await saveLatest(farm, new Date(t0 + i * 15e3), Buffer.from(`jpeg-${i}`), result(i), 480)
    }
    const latest = await getLatestImage(farm)
    const lastPath = latestImagePath(farm, t0 + 11 * 15e3)
    assert.strictEqual(latest.image_url, `signed://${lastPath}`, 'ภาพต้องเป็นของผลล่าสุด')
    assert.strictEqual(files.get(lastPath).toString(), 'jpeg-11')
    assert.strictEqual(latest.captured_at, new Date(t0 + 11 * 15e3).toISOString())
    const kept = [...files.keys()].filter(k => k.startsWith(`${farm}/latest/`))
    assert.strictEqual(kept.length, 8, 'เก็บ 8 ภาพล่าสุด')
    assert.ok(kept.includes(latestImagePath(farm, t0 + 4 * 15e3)) && !kept.includes(latestImagePath(farm, t0 + 3 * 15e3)))

    // JSON รุ่นก่อนแก้ (ไม่มี image_path) ยังใช้ latest.jpg เดิม
    files.set(`${farm}/latest.json`, Buffer.from(JSON.stringify({ captured_at: 'old', boxes: [] })))
    files.set(`${farm}/latest.jpg`, Buffer.from('old'))
    assert.strictEqual((await getLatestImage(farm)).image_url, `signed://${farm}/latest.jpg`)
    console.log('test_latest_image: ok')
})().catch((e) => { console.error(e); process.exit(1) })
