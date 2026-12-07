/**
 * YOLO26m (Ultralytics, end2end=False) post-processing - pure functions, ทดสอบได้โดยไม่ต้องมีโมเดล
 *
 * output0 shape [1, 4 + nc, N]: แถว 0..3 = cx, cy, w, h (พิกเซลในภาพ imgsz x imgsz ที่เข้าโมเดล), แถว 4.. = คะแนนแต่ละคลาส
 * โมเดลนี้ export แบบไม่ใช่ NMS-free จึงต้องทำ NMS เอง (ค่าที่ใช้จริงดู DETECT_OPTS)
 */

// ต้องตรงกับ names ใน metadata ของโมเดล (data.yaml ของ dataset)
const CLASS_NAMES = ['drinking', 'feeding', 'lying down', 'standing']

/**
 * ค่าที่ใช้จริงบนเซิร์ฟเวอร์ (บันทึกลง JSON ของภาพตัวอย่างด้วย)
 * agnostic: วัด 203 ภาพทดสอบด้วย scripts/eval_counts.js แล้ว แบบแยกตามท่ามีวัวตัวเดียวได้ 2 กรอบต่างท่า 11 คู่
 * แบบไม่ดูท่าเหลือ 0 คู่ จำนวนวัวรวมคลาดน้อยลงเล็กน้อย (0.93 -> 0.90 ตัว/ภาพ) จำนวนวัวนอนคลาดเท่าเดิม (0.47)
 */
const DETECT_OPTS = Object.freeze({ conf: 0.25, iouThr: 0.7, agnostic: true })

/**
 * วิธีย่อภาพก่อนเข้าโมเดล: ยืดเต็มกรอบ imgsz x imgsz (ไม่คงสัดส่วน) ให้ตรงกับภาพที่ใช้ฝึก
 * (ชุดข้อมูล Roboflow ถูก "Resize to 640x640 (Stretch)") ต้องใช้แบบเดียวกันทั้ง visionWorker,
 * scripts/eval_counts.js และหน้า simulator (frontend/app/utils/browserYolo.ts)
 * ถ้าฝึกโมเดลใหม่ด้วยภาพที่คงสัดส่วน ต้องเปลี่ยนกลับเป็น letterbox ทุกที่พร้อมกัน
 */
const RESIZE_MODE = 'stretch'

const iou = (a, b) => {
    const x1 = Math.max(a.x1, b.x1)
    const y1 = Math.max(a.y1, b.y1)
    const x2 = Math.min(a.x2, b.x2)
    const y2 = Math.min(a.y2, b.y2)
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1)
    const union = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter
    return union > 0 ? inter / union : 0
}

/**
 * @param {Float32Array} data  output0 flat
 * @param {number[]} dims      [1, 4+nc, N]
 */
const decodeDetections = (data, dims, { conf = 0.25, iouThr = 0.7, maxDet = 300, agnostic = false } = {}) => {
    const nc = dims[1] - 4
    const n = dims[2]
    const candidates = []
    for (let i = 0; i < n; i++) {
        let best = -1
        let score = 0
        for (let c = 0; c < nc; c++) {
            const s = data[(4 + c) * n + i]
            if (s > score) { score = s; best = c }
        }
        if (score < conf) continue
        const cx = data[i]
        const cy = data[n + i]
        const w = data[2 * n + i]
        const h = data[3 * n + i]
        candidates.push({ cls: best, score, x1: cx - w / 2, y1: cy - h / 2, x2: cx + w / 2, y2: cy + h / 2 })
    }
    candidates.sort((a, b) => b.score - a.score)

    const kept = []
    for (const d of candidates) {
        if (kept.length >= maxDet) break
        // agnostic = ตัดกรอบที่ซ้อนกันโดยไม่ดูท่า (วัว 1 ตัวได้กรอบเดียว)
        if (kept.some(k => (agnostic || k.cls === d.cls) && iou(k, d) > iouThr)) continue
        kept.push(d)
    }
    return kept
}

/**
 * สรุปจำนวนวัวต่อพฤติกรรม + CCI
 * CCI = นอน / (นอน + ยืน) x 100 (สูตรเดียวกับหน้าเว็บ) ไม่มีวัวที่ยืนหรือนอนเลย = null
 */
const summarize = (detections) => {
    const counts = { drinking: 0, feeding: 0, lying: 0, standing: 0 }
    const key = { drinking: 'drinking', feeding: 'feeding', 'lying down': 'lying', standing: 'standing' }
    let scoreSum = 0
    for (const d of detections) {
        counts[key[CLASS_NAMES[d.cls]]]++
        scoreSum += d.score
    }
    const total = detections.length
    const pct = (n) => (total ? parseFloat(((n / total) * 100).toFixed(1)) : 0)
    const restBase = counts.lying + counts.standing
    return {
        total,
        counts,
        pct: { drinking: pct(counts.drinking), feeding: pct(counts.feeding), lying: pct(counts.lying), standing: pct(counts.standing) },
        cci: restBase ? parseFloat(((counts.lying / restBase) * 100).toFixed(1)) : null,
        confidence_avg: total ? parseFloat((scoreSum / total).toFixed(3)) : null
    }
}

/**
 * แปลงกรอบจากพิกัดภาพที่เข้าโมเดล (imgsz x imgsz) เป็นสัดส่วน 0-1 บนภาพจริง
 * ภาพถูกยืดเต็มกรอบ (RESIZE_MODE) ทั้งภาพจริงจึงตรงกับ 0..imgsz ทั้งสองแกน: หารด้วย imgsz ได้เลย ไม่มีแถบเทาให้หักออก
 * ไว้วาดทับภาพตัวอย่างและนำเข้าเครื่องมือตีกรอบ เช่น Roboflow
 */
const toImageBoxes = (detections, imgsz) => {
    const clamp = (v) => Math.min(1, Math.max(0, v))
    const r4 = (v) => Math.round(v * 1e4) / 1e4
    return detections.map(d => ({
        cls: CLASS_NAMES[d.cls],
        score: Math.round(d.score * 1000) / 1000,
        x1: r4(clamp(d.x1 / imgsz)),
        y1: r4(clamp(d.y1 / imgsz)),
        x2: r4(clamp(d.x2 / imgsz)),
        y2: r4(clamp(d.y2 / imgsz)),
        ...(d.at_rail !== undefined ? { at_rail: d.at_rail } : {}),
        ...(d.model_cls !== undefined ? { model_cls: CLASS_NAMES[d.model_cls] } : {})
    }))
}

const FEEDING = CLASS_NAMES.indexOf('feeding')
const STANDING = CLASS_NAMES.indexOf('standing')
// กรอบต้องยื่นเลยเส้นราวอย่างน้อยเท่านี้ (สัดส่วนความกว้างภาพ ~17 px ที่ 1440) ถึงนับว่ายื่นหัวข้ามราว
const RAIL_MIN_OVERHANG = 0.012

/**
 * เส้นราวกั้นรางอาหาร: rail = { x1, y1, x2, y2 } สัดส่วน 0-1 บนภาพ (จุดบนและจุดล่างของราว) รางอาหารอยู่ฝั่งขวาของเส้น
 * ในคอกไม่มีอาหาร: วัวที่กรอบไม่ยื่นเลยราว "กิน" ไม่ได้ -> เปลี่ยนเป็นยืน (เก็บท่าเดิมไว้ใน model_cls)
 * กรอบที่ยื่นเลยราว = at_rail · "ยืน" ที่ยื่นเลยราว = กิน (rail_feeding, model_cls = ยืน)
 *   ผู้ใช้ตัดสินใจ 7 ธ.ค. 2569 หน้างาน: โมเดลจับท่ากินที่ราวไม่ได้เลย (วันแรก 0%) จึงใช้ "หัวเกินราว" แทนการกิน
 *   เป็นกติกาตัวแทน (proxy) ไม่ใช่การยืนยันว่ากินจริง: วัวยื่นหัวไปมอง/ดมตอนรางว่างก็นับด้วย · ท่าที่โมเดลทายยังอยู่ใน model_cls
 * กรอบที่อยู่ฝั่งขวาของราวทั้งกรอบ (นอกคอกเรา เช่น คอกลูกวัว) ไม่แตะและไม่ใส่ at_rail
 * คืนกรอบชุดใหม่ (ไม่แก้ของเดิม) + จำนวนที่ถูกเปลี่ยน + จำนวนที่อยู่ที่ราว
 */
const applyFeedRail = (detections, rail, imgsz) => {
    const dy = rail.y2 - rail.y1
    const railX = (y) => (dy ? rail.x1 + (rail.x2 - rail.x1) * (y - rail.y1) / dy : rail.x1)
    let reclassified = 0
    let atRail = 0
    let railFeeding = 0
    const out = detections.map(d => {
        const x = railX((d.y1 + d.y2) / 2 / imgsz)
        // กรอบทั้งกรอบอยู่ฝั่งรางอาหาร/คอกข้าง (เช่น ลูกวัวคอกขวา) = นอกคอกเรา: ไม่แตะ
        if (d.x1 / imgsz >= x) return d
        const reaches = d.x2 / imgsz - x >= RAIL_MIN_OVERHANG
        if (reaches) atRail++
        if (d.cls === FEEDING && !reaches) {
            reclassified++
            return { ...d, cls: STANDING, model_cls: FEEDING, at_rail: false }
        }
        if (d.cls === STANDING && reaches) {
            railFeeding++
            return { ...d, cls: FEEDING, model_cls: STANDING, at_rail: true }
        }
        return { ...d, at_rail: reaches }
    })
    return { detections: out, reclassified, at_rail: atRail, rail_feeding: railFeeding }
}

const DRINKING = CLASS_NAMES.indexOf('drinking')
// กรอบวัวต้องคลุมโซนบ่อน้ำอย่างน้อยเท่านี้ (สัดส่วนพื้นที่โซน) ถึงนับว่าหัวอยู่ที่บ่อ
// ปรับ 7 ธ.ค. 12:2x จากภาพจริงทั้งวัน: วัวขาวที่ดื่มจริง 11:05-11:09 คลุม 0.19-0.40 ยืนหลังบ่อ เท้าสูงกว่าฐานบ่อ 0.05-0.085
// วัวนอนในซองซ้ายสุด (โมเดลเรียกยืน) คลุม 0.10-0.32 แต่ทั้งตัวอยู่ซ้ายของบ่อ (ขอบซ้ายกรอบ = 0)
const WATER_MIN_COVER = 0.15
// เท้าวัว (ขอบล่างกรอบ) ต้องอยู่ระหว่าง zone.y2 - ABOVE ถึง zone.y2 + BELOW: ตัดวัวใกล้กล้องที่เดินผ่าน (10:53:02 เท้าต่ำกว่าบ่อ 0.36)
const WATER_FEET_ABOVE = 0.1
const WATER_FEET_BELOW = 0.2
// ขอบซ้ายกรอบต้องไม่เลยขอบซ้ายบ่อเกินเท่านี้: ตัววัวอยู่ซ้ายของบ่อ = วัวในซองข้างบ่อ ไม่ใช่วัวที่ก้มดื่ม
const WATER_LEFT_SLACK = 0.02

/**
 * โซนบ่อน้ำ: zone = { x1, y1, x2, y2 } สัดส่วน 0-1 บนภาพ
 * "ยืน" ที่กรอบคลุมโซน >= WATER_MIN_COVER, ขอบซ้ายกรอบไม่เลยขอบซ้ายบ่อเกิน WATER_LEFT_SLACK
 * และเท้าอยู่ zone.y2 - 0.1 ถึง + 0.2 = ดื่มน้ำ (model_cls = ยืน)
 * ท่าอื่นไม่แตะ (นอนข้างบ่อ/กินที่ราว)
 * ผู้ใช้ตัดสินใจ 7 ธ.ค. 2569 หน้างาน · เป็นกติกาตัวแทน: ยืนพักข้างบ่อก็นับด้วย · เกณฑ์ตั้งจากกล้องสันทรายตัวเดียว
 */
const applyWaterZone = (detections, zone, imgsz) => {
    const zArea = (zone.x2 - zone.x1) * (zone.y2 - zone.y1)
    let waterDrinking = 0
    const out = detections.map(d => {
        if (d.cls !== STANDING || zArea <= 0) return d
        const ix = Math.min(d.x2 / imgsz, zone.x2) - Math.max(d.x1 / imgsz, zone.x1)
        const iy = Math.min(d.y2 / imgsz, zone.y2) - Math.max(d.y1 / imgsz, zone.y1)
        if (ix <= 0 || iy <= 0 || ix * iy / zArea < WATER_MIN_COVER) return d
        if (d.x1 / imgsz < zone.x1 - WATER_LEFT_SLACK) return d
        const feet = d.y2 / imgsz
        if (feet < zone.y2 - WATER_FEET_ABOVE || feet > zone.y2 + WATER_FEET_BELOW) return d
        waterDrinking++
        return { ...d, cls: DRINKING, model_cls: STANDING }
    })
    return { detections: out, water_drinking: waterDrinking }
}

// โซนที่ไม่ใช่วัว: กรอบที่พื้นที่ >= IGNORE_MIN_INSIDE อยู่ในโซนใดโซนหนึ่ง = ตัดทิ้ง (เช่น ต้นไม้นอกโรงเรือน) · 0.8 ไม่ใช่ 0.6: วัวนอนในซองหลังโซนคร่อมโซนได้ ~70%
const IGNORE_MIN_INSIDE = 0.8
const applyIgnoreZones = (detections, zones, imgsz) => {
    let ignored = 0
    const out = detections.filter(d => {
        const area = (d.x2 - d.x1) * (d.y2 - d.y1) / (imgsz * imgsz)
        if (area <= 0) return true
        const inside = zones.some(z => {
            const ix = Math.min(d.x2 / imgsz, z.x2) - Math.max(d.x1 / imgsz, z.x1)
            const iy = Math.min(d.y2 / imgsz, z.y2) - Math.max(d.y1 / imgsz, z.y1)
            return ix > 0 && iy > 0 && ix * iy / area >= IGNORE_MIN_INSIDE
        })
        if (inside) ignored++
        return !inside
    })
    return { detections: out, ignored }
}

module.exports = { CLASS_NAMES, DETECT_OPTS, RESIZE_MODE, RAIL_MIN_OVERHANG, WATER_MIN_COVER, IGNORE_MIN_INSIDE, iou, decodeDetections, summarize, toImageBoxes, applyFeedRail, applyWaterZone, applyIgnoreZones }
