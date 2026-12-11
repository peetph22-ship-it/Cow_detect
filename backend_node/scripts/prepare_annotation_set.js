#!/usr/bin/env node
/**
 * เตรียมชุดภาพและป้ายกำกับตั้งต้น (YOLO Pre-labels) จากภาพที่ดึงมาด้วย download_collected.js
 * อ่านไฟล์ในเครื่องอย่างเดียว ไม่แตะฐานข้อมูลหรือ Storage
 *
 *   node backend_node/scripts/prepare_annotation_set.js --in backend/training_archive/farm_collect --out /tmp/cowcare_gt --count 120 --seed 20261207
 *   ... --min-gap-sec 90   ภาพที่เลือกต้องห่างกันอย่างน้อย 90 วิ (กันภาพเกือบซ้ำในชุดทดสอบ)
 *
 * ผลลัพธ์ใน --out:
 *   images/<stem>.jpg   ภาพที่สุ่มแบบ Stratified ตามชั่วโมง (ไม่กรองภาพว่างทิ้ง เพื่อไม่ให้ผลประเมิน Precision/Recall ลำเอียง)
 *   labels/<stem>.txt   กรอบตั้งต้นจากโมเดลรูปแบบ YOLO (<class_idx> <cx> <cy> <w> <h>) ภาพไม่มีวัว = ไฟล์ว่าง
 *   classes.txt         รายชื่อคลาสตรงลำดับของโมเดล (CLASS_NAMES จาก visionPostprocess.js)
 *   manifest.csv        สรุปที่มาของทุกภาพที่เลือก (วัน เวลา ฟาร์ม จำนวนวัวแต่ละท่า)
 */
const fs = require('fs')
const path = require('path')
const { CLASS_NAMES } = require('../app/services/visionPostprocess')

const DEFAULT_COUNT = 120
const DEFAULT_SEED = 20261207

const parseArgs = (argv) => {
    const out = {}
    for (let i = 0; i < argv.length; i++) {
        if (!argv[i].startsWith('--')) continue
        const next = argv[i + 1]
        if (next !== undefined && !next.startsWith('--')) { out[argv[i].slice(2)] = next; i++ } else out[argv[i].slice(2)] = true
    }
    return out
}

const csvCell = (v) => {
    if (v === null || v === undefined) return ''
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// ลำดับคลาสต้องตรงกับ CLASS_NAMES ของโมเดล ONNX (รองรับ alias 'lying' -> 'lying down')
const CLASS_INDEX = Object.fromEntries(CLASS_NAMES.map((name, i) => [name.toLowerCase(), i]))
const classIndex = (cls) => {
    const k = String(cls || '').trim().toLowerCase()
    if (k in CLASS_INDEX) return CLASS_INDEX[k]
    if (k === 'lying' && 'lying down' in CLASS_INDEX) return CLASS_INDEX['lying down']
    return -1
}

const clamp01 = (v) => Math.max(0, Math.min(1, v))

// แปลงกรอบพิกัดสัดส่วน 0-1 {cls, x1, y1, x2, y2} -> บรรทัด YOLO "<idx> <cx> <cy> <w> <h>"
const boxToYoloLine = (box) => {
    if (!box || typeof box !== 'object') return null
    const idx = classIndex(box.cls)
    if (idx < 0) return null
    const raw = [box.x1, box.y1, box.x2, box.y2].map(Number)
    if (raw.some(v => !Number.isFinite(v))) return null
    const x1 = clamp01(raw[0])
    const y1 = clamp01(raw[1])
    const x2 = clamp01(raw[2])
    const y2 = clamp01(raw[3])
    const w = x2 - x1
    const h = y2 - y1
    if (w <= 0 || h <= 0) return null
    const cx = x1 + w / 2
    const cy = y1 + h / 2
    return `${idx} ${cx.toFixed(6)} ${cy.toFixed(6)} ${w.toFixed(6)} ${h.toFixed(6)}`
}

// PRNG แบบ Mulberry32: คงที่ทุก OS เมื่อใช้ seed เดิมและเรียงลำดับข้อมูลเข้าไว้ก่อนแล้ว
const mulberry32 = (seed) => {
    let a = (Number(seed) >>> 0) || 1
    return () => {
        a = (a + 0x6D2B79F5) >>> 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

const shuffleDeterministic = (arr, rng) => {
    const out = arr.slice()
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
}

// สุ่มแบบ Stratified ตามชั่วโมงด้วยวิธี Round-robin / Water-filling (ไม่ขึ้นกับลำดับไฟล์ของระบบไฟล์)
// minGapSec > 0: ไม่เลือกภาพที่ห่างจากภาพที่เลือกแล้ว (วันเดียวกัน) น้อยกว่านี้ กันภาพเกือบซ้ำ (ถ่ายทุก 15 วิ)
const frameSec = (item) => {
    const h = String(item.hhmmss || '')
    return /^\d{6}$/.test(h) ? (+h.slice(0, 2)) * 3600 + (+h.slice(2, 4)) * 60 + (+h.slice(4, 6)) : null
}
const stratifiedSample = (items, count = DEFAULT_COUNT, seed = DEFAULT_SEED, minGapSec = 0) => {
    const limit = Math.max(0, Math.min(items.length, Number(count) || 0))
    if (!limit) return []
    const sorted = [...items].sort((a, b) => String(a.sortKey || a.relPath || '').localeCompare(String(b.sortKey || b.relPath || '')))
    const byHour = new Map()
    for (const item of sorted) {
        const h = String(item.hour || '00').padStart(2, '0')
        if (!byHour.has(h)) byHour.set(h, [])
        byHour.get(h).push(item)
    }
    const rng = mulberry32(seed)
    const hours = [...byHour.keys()].sort()
    const queues = hours.map(h => shuffleDeterministic(byHour.get(h), rng))
    const cursors = queues.map(() => 0)
    const picked = []
    const tooClose = (item) => {
        if (!(minGapSec > 0)) return false
        const t = frameSec(item)
        if (t === null) return false
        return picked.some(p => p.date === item.date && frameSec(p) !== null && Math.abs(frameSec(p) - t) < minGapSec)
    }
    while (picked.length < limit) {
        let progressed = false
        for (let qi = 0; qi < queues.length && picked.length < limit; qi++) {
            const q = queues[qi]
            while (cursors[qi] < q.length && tooClose(q[cursors[qi]])) cursors[qi]++
            if (cursors[qi] < q.length) {
                picked.push(q[cursors[qi]++])
                progressed = true
            }
        }
        if (!progressed) break
    }
    return picked.sort((a, b) => String(a.sortKey || a.relPath || '').localeCompare(String(b.sortKey || b.relPath || '')))
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const bkkParts = (iso) => {
    const t = Date.parse(iso)
    if (!Number.isFinite(t)) return null
    const s = new Date(t + 7 * 3600e3).toISOString()
    return { date: s.slice(0, 10), hhmmss: s.slice(11, 19).replace(/:/g, '') }
}

// เดินหาภาพ .jpg ที่มี .json คู่กันและ status === 'ok' (เรียงตามชื่อไฟล์ก่อนคืนค่าเสมอ)
const discoverFrames = (inDir) => {
    const root = path.resolve(inDir)
    if (!fs.existsSync(root)) throw new Error(`ไม่พบโฟลเดอร์ต้นทาง: ${root}`)
    const out = []
    const walk = (dir) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
        for (const e of entries) {
            const full = path.join(dir, e.name)
            if (e.isDirectory()) { walk(full); continue }
            const m = /^(\d{6}|\d{2})\.jpg$/i.exec(e.name)
            if (!m) continue
            const jsonPath = full.replace(/\.jpg$/i, '.json')
            if (!fs.existsSync(jsonPath)) continue
            let meta
            try { meta = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) } catch (err) { continue }
            const ok = meta?.status === 'ok' || (meta?.status === undefined && Array.isArray(meta?.boxes))
            if (!ok) continue

            const relPath = path.relative(root, full).split(path.sep).join('/')
            const parts = full.split(path.sep)
            const datePart = [...parts].reverse().find(p => DATE_RE.test(p))
            const farmPart = [...parts].reverse().find(p => UUID_RE.test(p)) || ''
            const fromMeta = bkkParts(meta.captured_at)
            const date = datePart || fromMeta?.date || 'unknown-date'
            const hhmmss = m[1].length === 6 ? m[1] : `${m[1]}0000`
            out.push({
                jpgPath: full,
                jsonPath,
                relPath,
                sortKey: relPath,
                farmId: farmPart,
                date,
                hhmmss,
                hour: hhmmss.slice(0, 2),
                timeTh: `${hhmmss.slice(0, 2)}:${hhmmss.slice(2, 4)}:${hhmmss.slice(4, 6)}`,
                meta
            })
        }
    }
    walk(root)
    return out.sort((a, b) => a.relPath.localeCompare(b.relPath))
}

const assignStems = (items) => {
    const farms = new Set(items.map(i => i.farmId).filter(Boolean))
    const multiFarm = farms.size > 1
    const used = new Map()
    return items.map(item => {
        const prefix = multiFarm && item.farmId ? `${item.farmId.slice(0, 8)}_` : ''
        const base = `${prefix}${item.date}_${item.hhmmss}`
        const n = (used.get(base) || 0) + 1
        used.set(base, n)
        return { ...item, stem: n === 1 ? base : `${base}_${n}` }
    })
}

const prepareAnnotationSet = ({ inDir, outDir, count = DEFAULT_COUNT, seed = DEFAULT_SEED, minGapSec = 0 }) => {
    const available = discoverFrames(inDir)
    const sampled = assignStems(stratifiedSample(available, count, seed, minGapSec))
    const outRoot = path.resolve(outDir)
    const imgDir = path.join(outRoot, 'images')
    const lblDir = path.join(outRoot, 'labels')
    fs.mkdirSync(imgDir, { recursive: true })
    fs.mkdirSync(lblDir, { recursive: true })

    fs.writeFileSync(path.join(outRoot, 'classes.txt'), CLASS_NAMES.join('\n') + '\n')

    const header = ['stem', 'farm_id', 'date', 'time_th', 'captured_at', 'total_cows', 'lying', 'standing', 'feeding', 'drinking', 'source_jpg']
    const manifestLines = [header.join(',')]
    const byHour = {}

    for (const item of sampled) {
        fs.copyFileSync(item.jpgPath, path.join(imgDir, `${item.stem}.jpg`))
        const boxes = Array.isArray(item.meta?.boxes) ? item.meta.boxes : []
        const yoloLines = boxes.map(boxToYoloLine).filter(Boolean)
        fs.writeFileSync(path.join(lblDir, `${item.stem}.txt`), yoloLines.length ? yoloLines.join('\n') + '\n' : '')

        const c = item.meta?.counts || {}
        const total = item.meta?.total ?? boxes.length
        byHour[item.hour] = (byHour[item.hour] || 0) + 1
        manifestLines.push([
            item.stem, item.farmId, item.date, item.timeTh, item.meta?.captured_at || '',
            total, c.lying ?? '', c.standing ?? '', c.feeding ?? '', c.drinking ?? '', item.relPath
        ].map(csvCell).join(','))
    }

    fs.writeFileSync(path.join(outRoot, 'manifest.csv'), '\uFEFF' + manifestLines.join('\n') + '\n')
    return {
        totalAvailable: available.length,
        selected: sampled.length,
        byHour,
        outDir: outRoot,
        seed: Number(seed),
        minGapSec: Number(minGapSec) || 0,
        stems: sampled.map(s => s.stem)
    }
}

const main = () => {
    const a = parseArgs(process.argv.slice(2))
    if (!a.in || !a.out || a.in === true || a.out === true) {
        console.log('ใช้: node backend_node/scripts/prepare_annotation_set.js --in <โฟลเดอร์ภาพจาก download_collected.js> --out <โฟลเดอร์ปลายทาง> [--count 120] [--seed 20261207] [--min-gap-sec 90]')
        process.exitCode = 1
        return
    }
    const count = a.count && a.count !== true ? Number(a.count) : DEFAULT_COUNT
    const seed = a.seed && a.seed !== true ? Number(a.seed) : DEFAULT_SEED
    if (!Number.isFinite(count) || count <= 0) throw new Error('--count ต้องเป็นจำนวนเต็มบวก')
    if (!Number.isFinite(seed)) throw new Error('--seed ต้องเป็นตัวเลข')
    const minGapSec = a['min-gap-sec'] && a['min-gap-sec'] !== true ? Number(a['min-gap-sec']) : 0
    if (!Number.isFinite(minGapSec) || minGapSec < 0) throw new Error('--min-gap-sec ต้องเป็นตัวเลข >= 0')

    const res = prepareAnnotationSet({ inDir: String(a.in), outDir: String(a.out), count, seed, minGapSec })
    console.log(`เตรียมชุดภาพตีกรอบเสร็จแล้ว: เลือก ${res.selected} จาก ${res.totalAvailable} ภาพที่สถานะ ok (seed=${res.seed}, ห่างกันอย่างน้อย ${res.minGapSec} วิ)`)
    console.log(`ปลายทาง: ${res.outDir} (images/, labels/, classes.txt, manifest.csv)`)
    const hours = Object.keys(res.byHour).sort().map(h => `${h}:00=${res.byHour[h]}`).join(', ')
    if (hours) console.log(`กระจายตามชั่วโมง: ${hours}`)
}

if (require.main === module) {
    try { main() } catch (err) { console.error('ผิดพลาด:', err.message); process.exitCode = 1 }
}

module.exports = {
    CLASS_NAMES, DEFAULT_COUNT, DEFAULT_SEED,
    classIndex, boxToYoloLine, mulberry32, stratifiedSample, discoverFrames, assignStems, prepareAnnotationSet
}
