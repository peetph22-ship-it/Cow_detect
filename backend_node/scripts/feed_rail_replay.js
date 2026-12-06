#!/usr/bin/env node
/**
 * ลองเส้นราวกั้นรางอาหารย้อนหลังกับภาพที่เก็บไว้แล้ว (อ่านไฟล์ในเครื่องอย่างเดียว ไม่แตะฐานข้อมูล)
 *
 *   node backend_node/scripts/feed_rail_replay.js --in backend/training_archive/farm_collect/<farm>/<date> [--labels <dir YOLO labels>]
 *
 * --in      โฟลเดอร์จาก download_collected.js (HHMMSS.json ผลของโมเดล) ฟาร์มอ่านจากชื่อโฟลเดอร์
 * --labels  (ไม่บังคับ) ป้ายที่คนตรวจแล้วรูปแบบ YOLO ชื่อไฟล์ <date>_<HHMMSS>.txt: ตรวจว่ากรอบ "กิน" ทุกกรอบยื่นเลยราวจริง
 * พิมพ์: ผลของโมเดลก่อน/หลังเส้นราว (กินกี่กรอบถูกเปลี่ยน) และจำนวนวัวที่ราวรายชั่วโมง
 */
const fs = require('fs')
const path = require('path')
const { applyFeedRail, CLASS_NAMES } = require('../app/services/visionPostprocess')
const { feedRailFor } = require('../app/config/feedRail')

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]]] : acc), []))
if (!args.in) {
    console.log('ใช้: node backend_node/scripts/feed_rail_replay.js --in <โฟลเดอร์ภาพวันหนึ่ง> [--labels <โฟลเดอร์ป้าย YOLO>]')
    process.exit(1)
}
const dir = path.resolve(args.in)
const farm = dir.split(path.sep).find(p => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(p))
const rail = feedRailFor(farm)
if (!rail) { console.error(`ฟาร์ม ${farm || '(ไม่พบในชื่อโฟลเดอร์)'} ไม่มีเส้นราวใน app/config/feedRail.js`); process.exit(1) }
const date = path.basename(dir)
const C = Object.fromEntries(CLASS_NAMES.map((n, i) => [n, i]))

// กรอบสัดส่วน 0-1 -> ใช้ applyFeedRail ด้วย imgsz = 1
const toDet = (b) => ({ cls: C[b.cls], score: b.score, x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 })

let frames = 0
let modelFeeding = 0
let reclassified = 0
const byHour = {}
for (const f of fs.readdirSync(dir).filter(n => /^\d{6}\.json$/.test(n)).sort()) {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
    if (meta.status !== 'ok') continue
    const dets = (meta.boxes || []).map(toDet).filter(d => d.cls !== undefined)
    const g = applyFeedRail(dets, rail, 1)
    frames++
    modelFeeding += dets.filter(d => d.cls === C.feeding).length
    reclassified += g.reclassified
    const h = f.slice(0, 2)
    byHour[h] = byHour[h] || { frames: 0, at_rail: 0 }
    byHour[h].frames++
    byHour[h].at_rail += g.at_rail
}
console.log(`ฟาร์ม ${farm} วันที่ ${date} เส้นราว (${rail.x1},${rail.y1}) -> (${rail.x2},${rail.y2})`)
console.log(`ภาพ ${frames} · โมเดลให้ "กิน" ${modelFeeding} กรอบ · เปลี่ยนเป็นยืน (ไม่ยื่นเลยราว) ${reclassified}`)
for (const h of Object.keys(byHour).sort()) {
    const r = byHour[h]
    console.log(`  ${h}:00  ภาพ ${r.frames}  วัวที่ราวเฉลี่ย ${(r.at_rail / r.frames).toFixed(2)} ตัว/ภาพ`)
}

if (args.labels) {
    const ldir = path.resolve(args.labels)
    const tally = {}
    let files = 0
    for (const f of fs.readdirSync(ldir).filter(n => n.startsWith(`${date}_`) && n.endsWith('.txt'))) {
        files++
        for (const line of fs.readFileSync(path.join(ldir, f), 'utf8').split('\n').filter(Boolean)) {
            const [c, cx, cy, w, h] = line.trim().split(/\s+/).map(Number)
            const d = { cls: c, x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2 }
            const atRail = applyFeedRail([d], rail, 1).at_rail === 1
            const k = CLASS_NAMES[c]
            tally[k] = tally[k] || { total: 0, at_rail: 0 }
            tally[k].total++
            if (atRail) tally[k].at_rail++
        }
    }
    console.log(`\nป้ายที่ตรวจแล้ว ${files} ภาพ (${ldir})`)
    for (const k of Object.keys(tally).sort()) console.log(`  ${k.padEnd(10)} ${tally[k].total} กรอบ · ยื่นเลยราว ${tally[k].at_rail}`)
    const feed = tally.feeding || { total: 0, at_rail: 0 }
    if (feed.total && feed.at_rail < feed.total) console.log(`  ! กรอบ "กิน" ${feed.total - feed.at_rail} กรอบไม่ยื่นเลยราว: เส้นราวหรือป้ายต้องตรวจ`)
}
