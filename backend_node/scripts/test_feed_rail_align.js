// เลื่อนเส้นราวตามกล้องที่ขยับ: node backend_node/scripts/test_feed_rail_align.js
// ภาพสังเคราะห์ (ลายสุ่ม) เป็นภาพอ้างอิง แล้วเลื่อน/ปิดภาพ ดูว่าระบบเลื่อนเส้นถูก ปิดเส้นเมื่อขยับเกิน และคงสถานะเมื่อเทียบไม่ได้
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const sharp = require('sharp')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-ref-'))
process.env.FEED_RAIL_REF_DIR = dir
const A = require('../app/services/feedRailAlign')

const W = 960
const H = 540
const FARM = 'farm-test'
const rail = { x1: 0.55, y1: 0.37, x2: 0.58, y2: 1.0 }

// ฉากลายสุ่ม (seed คงที่) ขนาดใหญ่กว่าภาพ: เลื่อนกล้อง = ตัดภาพคนละตำแหน่ง
const BIG_W = W + 400
const BIG_H = H + 200
let seed = 7
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
const scene = Buffer.alloc(BIG_W * BIG_H)
for (let i = 0; i < 900; i++) {
    const x = Math.floor(rnd() * BIG_W); const y = Math.floor(rnd() * BIG_H)
    const w = 6 + Math.floor(rnd() * 40); const h = 6 + Math.floor(rnd() * 40); const v = Math.floor(rnd() * 256)
    for (let yy = y; yy < Math.min(BIG_H, y + h); yy++) for (let xx = x; xx < Math.min(BIG_W, x + w); xx++) scene[yy * BIG_W + xx] = v
}
// กล้องที่ตำแหน่ง (left, top) ของฉาก: ภาพเลื่อนไปทาง -left
const frame = (left, top) => sharp(scene, { raw: { width: BIG_W, height: BIG_H, channels: 1 } })
    .extract({ left, top, width: W, height: H }).jpeg({ quality: 90 }).toBuffer()

;(async () => {
    // pure: transform / describe / limits
    assert.deepStrictEqual(A.transformRail(rail, A.IDENTITY), rail)
    const shift = [1, 0, 0.02, 0, 1, -0.01]
    assert.deepStrictEqual(A.transformRail(rail, shift), { x1: 0.57, y1: 0.36, x2: 0.6, y2: 0.99 })
    const flat = A.geometry(A.IDENTITY)
    assert.ok(A.withinLimits({ ...A.describeShift(shift, rail), ...flat }))
    assert.ok(!A.withinLimits({ ...A.describeShift([1, 0, 0.3, 0, 1, 0], rail), ...flat }), 'เลื่อน 30% = ขยับเกิน')
    // มุมคิดจากเมทริกซ์พิกเซล: หมุนจริง 6° บนภาพ 1920x1080 ต้องได้ 6° (เดิมคิดหลังแปลงสัดส่วนได้ ~10.6°)
    const rot = (deg) => { const r = deg * Math.PI / 180; return [Math.cos(r), -Math.sin(r), 0, Math.sin(r), Math.cos(r), 0] }
    assert.strictEqual(A.geometry(rot(6)).rot_deg, 6)
    assert.ok(A.withinLimits({ shift: 0, ...A.geometry(rot(6)) }), 'หมุน 6° อยู่ในเกณฑ์')
    assert.ok(!A.withinLimits({ shift: 0, ...A.geometry(rot(10)) }), 'หมุน 10° = ขยับเกิน')
    // จับคู่ผิดที่ยืดแกนเดียว/เฉือน กล้องจริงทำไม่ได้ -> ไม่เชื่อ
    assert.ok(!A.withinLimits({ shift: 0, ...A.geometry([1, 0, 0, 0, 0.9, 0]) }), 'ยืดแกน y 10%')
    assert.ok(!A.withinLimits({ shift: 0, ...A.geometry([1, 0.1, 0, 0, 1, 0]) }), 'เฉือน')
    // พิกเซล -> สัดส่วน: เลื่อน 96 px บนภาพกว้าง 960 = 0.1
    assert.deepStrictEqual(A.toNormalized([1, 0, 96, 0, 1, 54], 960, 540), [1, 0, 0.1, 0, 1, 0.1])

    // nextState: เทียบไม่ได้ครั้งแรก = unverified, หลังเคยเทียบได้ = คงสถานะเดิม
    const bad = { ok: false, reason: 'มืด' }
    assert.strictEqual(A.nextState(null, bad, rail, 0).status, 'unverified')
    const good = A.nextState(null, { ok: true, m: shift, geom: flat, inliers: 300, matches: 320 }, rail, 0)
    assert.strictEqual(good.status, 'aligned')
    const kept = A.nextState(good, bad, rail, 60e3)
    assert.strictEqual(kept.status, 'aligned')
    assert.deepStrictEqual(kept.m, shift)
    assert.strictEqual(kept.last_error, 'มืด')
    assert.strictEqual(A.nextState(null, { ok: true, m: shift, geom: flat, inliers: 30, matches: 300 }, rail, 0).status, 'unverified', 'จุดตรงกันน้อย = ไม่เชื่อ')

    // ไม่มีภาพอ้างอิง: เส้นตามค่าตั้ง ไม่โหลด OpenCV
    const none = await A.railFor(FARM, rail, await frame(200, 100), new Date(0))
    assert.deepStrictEqual(none, { rail, align: null })
    assert.ok(!Object.keys(require.cache).some(k => k.includes('opencv')), 'ไม่มีภาพอ้างอิง ต้องไม่โหลด OpenCV')

    // มีภาพอ้างอิง (กล้องที่ 200,100)
    fs.writeFileSync(path.join(dir, `${FARM}.jpg`), await frame(200, 100))
    A.reset()
    const t0 = Date.UTC(2026, 11, 7, 3, 0, 0)

    // ภาพเดิม: ไม่ขยับ
    const same = await A.railFor(FARM, rail, await frame(200, 100), new Date(t0))
    assert.strictEqual(same.align.status, 'aligned')
    assert.ok(same.align.shift < 0.002, `ภาพเดิมต้องไม่ขยับ (${same.align.shift})`)

    // ยังไม่ถึง 5 นาที: ไม่เทียบใหม่ แม้กล้องขยับ (ใช้ผลเดิม)
    const soon = await A.railFor(FARM, rail, await frame(152, 100), new Date(t0 + 60e3))
    assert.strictEqual(soon.align.checked_at, same.align.checked_at)

    // ครบ 5 นาที กล้องหันไป: ฉากเลื่อนขวา 48 px (= 0.05) ลง 27 px (= 0.05) -> เส้นเลื่อนตาม
    const moved = await A.railFor(FARM, rail, await frame(152, 73), new Date(t0 + 5 * 60e3))
    assert.strictEqual(moved.align.status, 'aligned')
    for (const [k, want] of [['x1', rail.x1 + 0.05], ['y1', rail.y1 + 0.05], ['x2', rail.x2 + 0.05], ['y2', rail.y2 + 0.05]]) {
        assert.ok(Math.abs(moved.rail[k] - want) < 0.003, `${k} ${moved.rail[k]} ~ ${want}`)
    }

    // ภาพดำ (เทียบไม่ได้): คงเส้นที่เลื่อนไว้ ลองใหม่ทุก 1 นาที
    const black = await sharp({ create: { width: W, height: H, channels: 3, background: '#000' } }).jpeg().toBuffer()
    const dark = await A.railFor(FARM, rail, black, new Date(t0 + 10 * 60e3))
    assert.strictEqual(dark.align.status, 'aligned')
    assert.ok(dark.align.last_error)
    assert.deepStrictEqual(dark.rail, moved.rail)

    // ขยับเกิน: ฉากเลื่อน 180 px (0.1875 > 0.15) -> ปิดเส้นราว
    const far = await A.railFor(FARM, rail, await frame(20, 100), new Date(t0 + 11 * 60e3))
    assert.strictEqual(far.align.status, 'moved')
    assert.strictEqual(far.rail, null)

    // ภาพเสีย (ไม่ใช่ JPEG) ต้องไม่ throw ออกไป: คงสถานะเดิม
    const broken = await A.railFor(FARM, rail, Buffer.from([0xff, 0xd8]), new Date(t0 + 17 * 60e3))
    assert.strictEqual(broken.align.status, 'moved')
    assert.ok(broken.align.last_error)

    fs.rmSync(dir, { recursive: true, force: true })
    console.log('test_feed_rail_align: all passed')
})().catch(err => { console.error(err); process.exit(1) })
