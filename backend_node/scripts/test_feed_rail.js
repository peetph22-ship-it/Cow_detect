// ทดสอบเส้นราวกั้นรางอาหาร: node backend_node/scripts/test_feed_rail.js
// "กิน" ที่กรอบไม่ยื่นเลยราว -> ยืน, "ยืน" ที่ยื่นเลยราว -> กิน (เก็บ model_cls ทั้งคู่), กรอบที่ยื่นเลยราว = at_rail, ท่าอื่นไม่ถูกแตะ
const assert = require('assert')
const { applyFeedRail, summarize, toImageBoxes, CLASS_NAMES, RAIL_MIN_OVERHANG } = require('../app/services/visionPostprocess')
const { feedRailFor, FEED_RAILS } = require('../app/config/feedRail')

const IMG = 480
const C = Object.fromEntries(CLASS_NAMES.map((n, i) => [n, i]))
// ราวเอียงจาก (0.5, 0) ลงมา (0.6, 1): ที่กลางภาพ (y = 0.5) ราวอยู่ที่ x = 0.55
const rail = { x1: 0.5, y1: 0, x2: 0.6, y2: 1 }
const box = (cls, x1, y1, x2, y2) => ({ cls: C[cls], score: 0.8, x1: x1 * IMG, y1: y1 * IMG, x2: x2 * IMG, y2: y2 * IMG })

const dets = [
    box('feeding', 0.30, 0.40, 0.62, 0.60),   // หัวยื่นเลยราว 0.07 -> ยังเป็นกิน, at_rail
    box('feeding', 0.10, 0.40, 0.45, 0.60),   // กลางคอก -> ยืน
    box('feeding', 0.30, 0.40, 0.555, 0.60),  // แตะราวแต่ยื่นไม่ถึงเกณฑ์ -> ยืน
    box('standing', 0.30, 0.40, 0.70, 0.60),  // ยืนยื่นหัวเลยราว -> กิน (rail_feeding)
    box('lying down', 0.20, 0.80, 0.50, 1.0), // นอนในคอก: ไม่แตะ
    box('feeding', 0.70, 0.30, 0.90, 0.50)    // ทั้งกรอบอยู่ขวาของราว (คอกข้าง): ไม่แตะ ไม่นับ at_rail
]
const g = applyFeedRail(dets, rail, IMG)
assert.deepStrictEqual(g.detections.map(d => CLASS_NAMES[d.cls]), ['feeding', 'standing', 'standing', 'feeding', 'lying down', 'feeding'])
assert.deepStrictEqual(g.detections.map(d => d.at_rail), [true, false, false, true, false, undefined])
assert.strictEqual(g.reclassified, 2)
assert.strictEqual(g.at_rail, 2)
assert.strictEqual(g.rail_feeding, 1)
assert.strictEqual(g.detections[3].model_cls, C.standing)
assert.strictEqual(dets[3].cls, C.standing, 'must not mutate the input')
// ยืนกลางคอกที่ไม่ถึงราว: คงเป็นยืน
assert.strictEqual(CLASS_NAMES[applyFeedRail([box('standing', 0.1, 0.4, 0.45, 0.6)], rail, IMG).detections[0].cls], 'standing')
// ยืนแตะราวแต่ยื่นไม่ถึงเกณฑ์: คงเป็นยืน
assert.strictEqual(CLASS_NAMES[applyFeedRail([box('standing', 0.3, 0.4, 0.555, 0.6)], rail, IMG).detections[0].cls], 'standing')
assert.strictEqual(g.detections[1].model_cls, C.feeding)
assert.strictEqual(g.detections[0].model_cls, undefined)
assert.strictEqual(dets[1].cls, C.feeding, 'must not mutate the input')

// เกณฑ์ยื่นเลยราวพอดี = นับว่าถึง
const edge = applyFeedRail([box('feeding', 0.3, 0.4, 0.55 + RAIL_MIN_OVERHANG + 1e-9, 0.6)], rail, IMG)
assert.strictEqual(CLASS_NAMES[edge.detections[0].cls], 'feeding')

// นับใหม่หลังเปลี่ยนท่า + กรอบสัดส่วนพก at_rail / model_cls ไปด้วย
const s = summarize(g.detections)
assert.deepStrictEqual(s.counts, { drinking: 0, feeding: 3, lying: 1, standing: 2 })
const b = toImageBoxes(g.detections, IMG)
assert.strictEqual(b[1].model_cls, 'feeding')
assert.strictEqual(b[1].at_rail, false)
assert.strictEqual(b[0].model_cls, undefined)
// กรอบที่ไม่ผ่านเส้นราวยังมีรูปแบบเดิม (ไม่มีฟิลด์เพิ่ม)
assert.deepStrictEqual(Object.keys(toImageBoxes([box('standing', 0.1, 0.1, 0.2, 0.2)], IMG)[0]), ['cls', 'score', 'x1', 'y1', 'x2', 'y2'])

// ราวแนวตั้ง (y1 === y2 ไม่หารศูนย์)
const flat = applyFeedRail([box('feeding', 0.1, 0.4, 0.3, 0.6)], { x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 }, IMG)
assert.strictEqual(flat.reclassified, 1)

// โซนบ่อน้ำ: "ยืน" ที่กรอบคลุมโซน >= WATER_MIN_COVER = ดื่มน้ำ, ท่าอื่นไม่แตะ
const { applyWaterZone, WATER_MIN_COVER } = require('../app/services/visionPostprocess')
const zone = { x1: 0.1, y1: 0.5, x2: 0.2, y2: 0.6 }
const wz = applyWaterZone([
    box('standing', 0.12, 0.45, 0.40, 0.70),   // คลุมทั้งโซนเกือบหมด -> ดื่ม
    box('standing', 0.19, 0.55, 0.50, 0.80),   // คลุม 5% ของโซน -> ยืน
    box('lying down', 0.05, 0.50, 0.30, 0.70), // นอนข้างบ่อ -> ไม่แตะ
    box('feeding', 0.10, 0.50, 0.30, 0.70),    // ไม่ใช่ยืน -> ไม่แตะ
    box('standing', 0.60, 0.10, 0.80, 0.30),   // ไกลบ่อ -> ยืน
    box('standing', 0.12, 0.38, 0.32, 0.545),  // ยืนหลังบ่อ ก้มดื่ม เท้าสูงกว่าฐานบ่อ 0.055 (เคสจริง 11:05:47) -> ดื่ม
    box('standing', 0.10, 0.50, 0.60, 0.99),   // ใกล้กล้อง เดินผ่านหน้าบ่อ (เท้าต่ำกว่าบ่อมาก) -> ยืน
    box('standing', 0.00, 0.45, 0.13, 0.65),   // ซองซ้ายสุดข้างบ่อ ตัวอยู่ซ้ายของบ่อ (เคสจริง 12:06-12:15) -> ยืน
    box('standing', 0.12, 0.20, 0.32, 0.48)    // ซองหลังบ่อ ไม่แตะโซน -> ยืน
], zone, IMG)
assert.deepStrictEqual(wz.detections.map(d => CLASS_NAMES[d.cls]), ['drinking', 'standing', 'lying down', 'feeding', 'standing', 'drinking', 'standing', 'standing', 'standing'])
assert.strictEqual(wz.water_drinking, 2)
assert.strictEqual(wz.detections[0].model_cls, C.standing)
assert.strictEqual(wz.detections[1].model_cls, undefined)
assert.ok(WATER_MIN_COVER > 0 && WATER_MIN_COVER < 1)
// กรอบโซนเลื่อนตามกล้อง: เลื่อนอย่างเดียว = กรอบเลื่อนเท่ากัน, ไม่ขยับ = เท่าเดิม
const A = require('../app/services/feedRailAlign')
assert.deepStrictEqual(A.transformBox(zone, A.IDENTITY), zone)
assert.deepStrictEqual(A.transformBox(zone, [1, 0, 0.02, 0, 1, -0.01]), { x1: 0.12, y1: 0.49, x2: 0.22, y2: 0.59 })
const { waterZoneFor, WATER_ZONES } = require('../app/config/feedRail')
assert.strictEqual(waterZoneFor('no-such-farm'), null)
for (const z of Object.values(WATER_ZONES)) assert.ok(z.x1 < z.x2 && z.y1 < z.y2 && z.x1 >= 0 && z.y2 <= 1)

// โซนที่ไม่ใช่วัว: กรอบที่อยู่ในโซน >= IGNORE_MIN_INSIDE ถูกตัดทิ้ง ไม่ว่าท่าไหน
const { applyIgnoreZones, IGNORE_MIN_INSIDE } = require('../app/services/visionPostprocess')
const iz = [{ x1: 0.1, y1: 0.2, x2: 0.2, y2: 0.4 }]
const ig = applyIgnoreZones([
    box('standing', 0.11, 0.21, 0.19, 0.39),   // ต้นกล้วยทั้งกรอบ -> ตัด
    box('standing', 0.10, 0.22, 0.21, 0.41),   // อยู่ในโซน ~86% -> ตัด
    box('standing', 0.10, 0.31, 0.20, 0.43),   // วัวนอนในซองหลัง คร่อมโซน 75% (เคสจริง 11:35:58) -> เก็บ
    box('standing', 0.10, 0.36, 0.30, 0.60),   // วัวในซองข้างล่าง แตะขอบโซน -> เก็บ
    box('lying down', 0.50, 0.50, 0.70, 0.70)  // ไกลโซน -> เก็บ
], iz, IMG)
assert.strictEqual(ig.ignored, 2)
assert.deepStrictEqual(ig.detections.map(d => CLASS_NAMES[d.cls]), ['standing', 'standing', 'lying down'])
assert.strictEqual(applyIgnoreZones([box('standing', 0.11, 0.21, 0.19, 0.39)], [], IMG).ignored, 0)
assert.ok(IGNORE_MIN_INSIDE > 0.75 && IGNORE_MIN_INSIDE < 1)
const { ignoreZonesFor, IGNORE_ZONES } = require('../app/config/feedRail')
assert.deepStrictEqual(ignoreZonesFor('no-such-farm'), [])
for (const zs of Object.values(IGNORE_ZONES)) for (const z of zs) assert.ok(z.x1 < z.x2 && z.y1 < z.y2 && z.x1 >= 0 && z.y2 <= 1)

// ค่าตั้งของฟาร์ม: มีเฉพาะฟาร์มที่วัดเส้นแล้ว ทุกค่าอยู่ในช่วง 0-1
assert.strictEqual(feedRailFor('no-such-farm'), null)
for (const r of Object.values(FEED_RAILS)) {
    for (const v of [r.x1, r.y1, r.x2, r.y2]) assert.ok(v >= 0 && v <= 1)
    assert.ok(r.y2 > r.y1)
}

console.log('test_feed_rail: all passed')
