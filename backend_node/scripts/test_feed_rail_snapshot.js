// เส้นราวผ่านเส้นทางรับภาพจริง (routes/camera.js processSnapshot): node backend_node/scripts/test_feed_rail_snapshot.js
// ฟาร์มที่มีเส้นราว: "กิน" กลางคอกถูกนับเป็นยืนทั้งใน telemetry และ detections JSON ฟาร์มอื่น: ผลเหมือนเดิม
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
// ไม่มีภาพอ้างอิง (ไม่ใช้ภาพจริงในเครื่อง): เส้นตามค่าตั้งตรง ๆ
process.env.FEED_RAIL_REF_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-none-'))
const { FEED_RAILS } = require('../app/config/feedRail')

const RAIL_FARM = Object.keys(FEED_RAILS)[0]
const OTHER_FARM = '77777777-7777-4777-8777-777777777777'
const inserts = []   // { farm, params, detections }
const stub = (rel, exports) => {
    const p = require.resolve(path.resolve(__dirname, rel))
    require.cache[p] = { id: p, filename: p, loaded: true, exports }
}
stub('../app/config/db', {
    pool: { on() {} },
    query: async (sql, p = []) => {
        if (sql.includes('INSERT INTO cctv_behavior_telemetry')) {
            inserts.push({ farm: p[1], params: p, detections: JSON.parse(p[14]) })
            return { rows: [{ id: inserts.length }] }
        }
        if (sql.includes('FROM cctv_cameras') || sql.includes("detections->'boxes'") || sql.includes('next_cow_id')) return { rows: [] }
        throw new Error('unexpected query ' + sql.slice(0, 60))
    }
})

const IMG = 480
const { summarize, toImageBoxes, CLASS_NAMES } = require('../app/services/visionPostprocess')
const C = Object.fromEntries(CLASS_NAMES.map((n, i) => [n, i]))
const px = (cls, x1, y1, x2, y2) => ({ cls: C[cls], score: 0.7, x1: x1 * IMG, y1: y1 * IMG, x2: x2 * IMG, y2: y2 * IMG })
// ราวฟาร์มจริงอยู่ราว x = 0.53 ที่กลางภาพ: กรอบแรกยื่นเลยราว กรอบที่สองอยู่กลางคอก (ห่างโซนบ่อน้ำ)
const DETS = [px('feeding', 0.30, 0.55, 0.66, 0.85), px('feeding', 0.25, 0.75, 0.45, 0.98), px('lying down', 0.40, 0.60, 0.52, 0.75)]
stub('../app/services/visionService', {
    detect: async () => {
        const detections = DETS.map(d => ({ ...d }))
        return { ...summarize(detections), detections, boxes: toImageBoxes(detections, IMG), timing_ms: { total: 1 } }
    },
    IMGSZ: IMG, VisionBusyError: class extends Error {}, canAccept: () => true, status: () => ({})
})
stub('../app/services/cowTargetTracker', { onSnapshot: async () => {} })
stub('../app/services/cameraSamples', {
    ...require('../app/services/cameraSamples'),
    maybeSaveSample: async () => {}, saveLatest: async () => {}, saveCollectedImage: async () => {}, saveCollectedResult: async () => {}
})

const { _processSnapshot } = require('../app/routes/camera')

;(async () => {
    const t = new Date('2026-12-06T08:05:00Z')
    await _processSnapshot({ id: 'dev', farmId: RAIL_FARM, serial: 'BOX' }, t, Buffer.from([0xff, 0xd8]))
    await _processSnapshot({ id: 'dev2', farmId: OTHER_FARM, serial: 'BOX2' }, t, Buffer.from([0xff, 0xd8]))

    const [rail, other] = inserts
    // params: [camera, farm, ts, total, standing, lying, feeding, drinking, ...]
    assert.deepStrictEqual(rail.params.slice(3, 8), [3, 1, 1, 1, 0], 'กินกลางคอก 1 ตัว -> ยืน')
    assert.strictEqual(rail.detections.feed_rail.at_rail, 1)
    assert.strictEqual(rail.detections.feed_rail.reclassified, 1)
    assert.strictEqual(rail.detections.feed_rail.applied, true)
    assert.strictEqual(rail.detections.feed_rail.align, undefined)
    assert.deepStrictEqual(rail.detections.boxes.map(b => [b.cls, b.at_rail, b.model_cls]), [
        ['feeding', true, undefined], ['standing', false, 'feeding'], ['lying down', false, undefined]
    ])
    assert.deepStrictEqual(rail.detections.counts, { drinking: 0, feeding: 1, lying: 1, standing: 1 })

    assert.deepStrictEqual(other.params.slice(3, 8), [3, 0, 1, 2, 0], 'ฟาร์มที่ไม่มีเส้นราว: ผลเดิม')
    assert.strictEqual(other.detections.feed_rail, undefined)
    assert.ok(other.detections.boxes.every(b => !('at_rail' in b)))

    console.log('test_feed_rail_snapshot: all passed')
})().catch(err => { console.error(err); process.exit(1) })
