// ทดสอบ scripts/prepare_annotation_set.js (ออฟไลน์ อ่าน/เขียนใน /tmp แล้วลบ): node backend_node/scripts/test_prepare_annotation_set.js
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const {
    CLASS_NAMES, classIndex, boxToYoloLine, stratifiedSample, prepareAnnotationSet
} = require('./prepare_annotation_set')

// 1) ลำดับคลาสและการแปลงกรอบเป็นบรรทัด YOLO
assert.deepStrictEqual(CLASS_NAMES, ['drinking', 'feeding', 'lying down', 'standing'])
assert.strictEqual(classIndex('drinking'), 0)
assert.strictEqual(classIndex('feeding'), 1)
assert.strictEqual(classIndex('lying down'), 2)
assert.strictEqual(classIndex('lying'), 2, 'alias lying -> lying down')
assert.strictEqual(classIndex('standing'), 3)
assert.strictEqual(classIndex('unknown'), -1)

assert.strictEqual(
    boxToYoloLine({ cls: 'lying down', x1: 0.1, y1: 0.2, x2: 0.5, y2: 0.8 }),
    '2 0.300000 0.500000 0.400000 0.600000'
)
// บีบพิกัดเกินขอบ [0, 1]
assert.strictEqual(
    boxToYoloLine({ cls: 'standing', x1: -0.2, y1: 0.5, x2: 1.2, y2: 1.5 }),
    '3 0.500000 0.750000 1.000000 0.500000'
)
assert.strictEqual(boxToYoloLine({ cls: 'standing', x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.8 }), null, 'zero width skipped')
assert.strictEqual(boxToYoloLine({ cls: 'other', x1: 0.1, y1: 0.1, x2: 0.4, y2: 0.4 }), null, 'unknown class skipped')

// 2) สุ่มแบบ Stratified + Water-filling + คงที่ตาม seed ไม่ขึ้นกับลำดับอาร์เรย์เข้า
const pool = [
    { relPath: 'd/080000.jpg', hour: '08' },
    { relPath: 'd/080015.jpg', hour: '08' },
    ...Array.from({ length: 10 }, (_, i) => ({ relPath: `d/0900${String(i).padStart(2, '0')}.jpg`, hour: '09' })),
    ...Array.from({ length: 10 }, (_, i) => ({ relPath: `d/1000${String(i).padStart(2, '0')}.jpg`, hour: '10' }))
]
const s1 = stratifiedSample(pool, 10, 20261207)
const s2 = stratifiedSample([...pool].reverse(), 10, 20261207)
assert.deepStrictEqual(s1.map(x => x.relPath), s2.map(x => x.relPath), 'same seed + different input order -> identical sample')
assert.strictEqual(s1.filter(x => x.hour === '08').length, 2, 'hour 08 gives all 2 available')
assert.strictEqual(s1.filter(x => x.hour === '09').length, 4, 'remaining quota distributed evenly to hour 09')
assert.strictEqual(s1.filter(x => x.hour === '10').length, 4, 'remaining quota distributed evenly to hour 10')

// 2b) minGapSec: ภาพที่เลือกต้องห่างกันไม่น้อยกว่าที่กำหนด (วันเดียวกัน)
const dense = Array.from({ length: 40 }, (_, i) => {
    const sec = 9 * 3600 + i * 15
    const hh = String(Math.floor(sec / 3600)).padStart(2, '0'), mm = String(Math.floor(sec / 60) % 60).padStart(2, '0'), ss = String(sec % 60).padStart(2, '0')
    return { relPath: `d/${hh}${mm}${ss}.jpg`, hour: hh, date: '2026-12-07', hhmmss: `${hh}${mm}${ss}` }
})
const gapped = stratifiedSample(dense, 20, 20261207, 90)
const secs = gapped.map(x => +x.hhmmss.slice(0, 2) * 3600 + +x.hhmmss.slice(2, 4) * 60 + +x.hhmmss.slice(4, 6))
for (let i = 1; i < secs.length; i++) assert.ok(secs[i] - secs[i - 1] >= 90, 'gap >= 90 s')
assert.ok(gapped.length >= 5 && gapped.length <= 7, `40 frames over 10 min at 90 s gap -> 5-7 picks, got ${gapped.length}`)
assert.strictEqual(stratifiedSample(dense, 20, 20261207).length, 20, 'no gap -> count honoured')

// 3) End-to-end: ข้ามวันชื่อไม่ชน, ข้ามไฟล์ status=busy, คงภาพว่าง (total=0 -> .txt เปล่า)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cowcare_prep_test_'))
try {
    const inDir = path.join(tmp, 'in')
    const out1 = path.join(tmp, 'out1')
    const out2 = path.join(tmp, 'out2')
    const FARM = '11111111-1111-4111-8111-111111111111'
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9])

    const put = (day, name, meta) => {
        const dir = path.join(inDir, FARM, day)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, `${name}.jpg`), JPEG)
        fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(meta))
    }

    // เวลา 090000 ซ้ำกันคนละวัน -> ต้องไม่เขียนทับกัน
    put('2026-12-06', '090000', {
        status: 'ok', captured_at: '2026-12-06T02:00:00.000Z', total: 2,
        counts: { lying: 1, standing: 0, feeding: 0, drinking: 1 },
        boxes: [
            { cls: 'lying down', x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.6 },
            { cls: 'drinking', x1: 0.6, y1: 0.3, x2: 0.8, y2: 0.7 }
        ]
    })
    put('2026-12-07', '090000', {
        status: 'ok', captured_at: '2026-12-07T02:00:00.000Z', total: 1,
        counts: { lying: 0, standing: 0, feeding: 1, drinking: 0 },
        boxes: [{ cls: 'feeding', x1: 0.2, y1: 0.2, x2: 0.5, y2: 0.5 }]
    })
    // ภาพว่างที่ status=ok -> ต้องถูกเก็บได้ด้วยไฟล์ .txt เปล่า (ไม่ลำเอียง)
    put('2026-12-07', '100015', {
        status: 'ok', captured_at: '2026-12-07T03:00:15.000Z', total: 0,
        counts: { lying: 0, standing: 0, feeding: 0, drinking: 0 },
        boxes: []
    })
    // ภาพ busy -> ต้องถูกข้าม
    put('2026-12-07', '100030', { status: 'busy', captured_at: '2026-12-07T03:00:30.000Z' })

    const r1 = prepareAnnotationSet({ inDir, outDir: out1, count: 10, seed: 20261207 })
    const r2 = prepareAnnotationSet({ inDir, outDir: out2, count: 10, seed: 20261207 })
    assert.strictEqual(r1.totalAvailable, 3, 'busy frame skipped, empty ok frame kept')
    assert.strictEqual(r1.selected, 3)
    assert.deepStrictEqual(r1.stems, ['2026-12-06_090000', '2026-12-07_090000', '2026-12-07_100015'])
    assert.deepStrictEqual(r1.stems, r2.stems)

    // ตรวจ classes.txt
    assert.strictEqual(fs.readFileSync(path.join(out1, 'classes.txt'), 'utf8'), 'drinking\nfeeding\nlying down\nstanding\n')
    // ตรวจ labels
    const l1 = fs.readFileSync(path.join(out1, 'labels', '2026-12-06_090000.txt'), 'utf8').trim().split('\n')
    assert.strictEqual(l1.length, 2)
    assert.ok(l1[0].startsWith('2 0.250000 0.400000 0.300000 0.400000'))
    assert.ok(l1[1].startsWith('0 0.700000 0.500000 0.200000 0.400000'))
    assert.strictEqual(fs.readFileSync(path.join(out1, 'labels', '2026-12-07_100015.txt'), 'utf8'), '', 'empty frame has empty label file')
    // ตรวจ manifest.csv
    const mLines = fs.readFileSync(path.join(out1, 'manifest.csv'), 'utf8').replace(/^\uFEFF/, '').trim().split('\n')
    assert.strictEqual(mLines.length, 4)
    assert.ok(mLines[0].startsWith('stem,farm_id,date,time_th,'))

    console.log('test_prepare_annotation_set: all passed')
} finally {
    fs.rmSync(tmp, { recursive: true, force: true })
}
