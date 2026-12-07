/**
 * ตามกล้องที่ขยับ: เทียบภาพใหม่กับภาพอ้างอิง (ภาพที่ใช้วัดเส้นราวใน config/feedRail.js) แล้วเลื่อนเส้นราวตาม
 *
 * ไม่ได้หาราวเหล็กในภาพโดยตรง (ช่วงให้อาหารวัวยืนบังราว) แต่หาจุดเด่นทั้งฉาก (ORB) จับคู่กับภาพอ้างอิง
 * แล้วหาการเลื่อน/หมุนของกล้องด้วย RANSAC (วัวที่เดินไปมาเป็นจุดที่ไม่เข้าพวก ถูกตัดทิ้ง)
 *
 * ภาพอ้างอิง: <FEED_RAIL_REF_DIR>/<farmId>.jpg (ค่าเริ่มต้น backend_node/data/feed_rail_ref, ไม่ commit)
 * ไม่มีภาพอ้างอิง = ใช้เส้นตามค่าตั้งตรง ๆ และไม่โหลด OpenCV (server บน Render จึงไม่เสีย RAM)
 */
const fs = require('fs')
const path = require('path')
const sharp = require('sharp')

const REF_DIR = () => process.env.FEED_RAIL_REF_DIR || path.join(__dirname, '../../data/feed_rail_ref')
const WORK_W = 640                 // ย่อภาพก่อนหาจุดเด่น (~0.1 วิ/ภาพ บน M2)
const CHECK_EVERY_MS = 5 * 60e3    // เทียบภาพทุก 5 นาที (เวลาถ่าย) กล้องไม่ได้ขยับบ่อย
const RETRY_EVERY_MS = 60e3        // เทียบไม่สำเร็จ ลองใหม่ทุก 1 นาที
const MIN_INLIERS = 40
const MIN_INLIER_RATIO = 0.3
// เกินนี้ถือว่ากล้องขยับมากเกินจะเลื่อนเส้นตาม: ปิดเส้นราว (ไม่เปลี่ยนท่า) จนกว่าจะวัดเส้นใหม่
// aniso/shear: กันผลจับคู่ผิดที่บิดภาพ (ยืดแกนเดียว/เฉือน) ซึ่งกล้องจริงที่หมุนหรือเลื่อนทำไม่ได้
const LIMITS = Object.freeze({ shift: 0.15, rotDeg: 8, scale: 0.12, aniso: 0.05, shear: 0.05 })
const NOTICE_SHIFT = 0.005         // ขยับเกินนี้ (~7 px ที่ 1440) เขียน log ให้เห็น

// ---------- pure: เมทริกซ์ affine บนพิกัดสัดส่วน 0-1 [a, b, c, d, e, f]: x' = a x + b y + c, y' = d x + e y + f ----------

const IDENTITY = Object.freeze([1, 0, 0, 0, 1, 0])

/** เมทริกซ์ affine พิกเซล (ภาพ w x h) -> พิกัดสัดส่วน */
const toNormalized = (m, w, h) => [m[0], m[1] * h / w, m[2] / w, m[3] * w / h, m[4], m[5] / h]

const applyPoint = (m, x, y) => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]]

/** กรอบบนภาพอ้างอิง -> กรอบบนภาพปัจจุบัน (แปลงทั้ง 4 มุมแล้วเอากรอบที่ครอบ) */
const transformBox = (box, m) => {
    const pts = [[box.x1, box.y1], [box.x2, box.y1], [box.x1, box.y2], [box.x2, box.y2]].map(([x, y]) => applyPoint(m, x, y))
    const r4 = (v) => Math.round(v * 1e4) / 1e4
    return {
        x1: r4(Math.min(...pts.map(p => p[0]))), y1: r4(Math.min(...pts.map(p => p[1]))),
        x2: r4(Math.max(...pts.map(p => p[0]))), y2: r4(Math.max(...pts.map(p => p[1])))
    }
}

/** เส้นราวบนภาพอ้างอิง -> เส้นราวบนภาพปัจจุบัน */
const transformRail = (rail, m) => {
    const [x1, y1] = applyPoint(m, rail.x1, rail.y1)
    const [x2, y2] = applyPoint(m, rail.x2, rail.y2)
    const r4 = (v) => Math.round(v * 1e4) / 1e4
    return { x1: r4(x1), y1: r4(y1), x2: r4(x2), y2: r4(y2) }
}

/**
 * รูปทรงการขยับจากเมทริกซ์ "พิกเซล" (ก่อน toNormalized: บนภาพ 16:9 พิกัดสัดส่วนยืดแกน ทำให้มุมเพี้ยน)
 * rot_deg = มุมหมุน, scale = สเกลเฉลี่ย, aniso = สเกล 2 แกนต่างกัน (สัดส่วน), shear = cos มุมระหว่างแกน (0 = ตั้งฉาก)
 */
const geometry = (px) => {
    const [a, b, , d, e] = px
    const sx = Math.hypot(a, d)
    const sy = Math.hypot(b, e)
    const r = (v, k) => Math.round(v * k) / k
    return {
        rot_deg: r(Math.atan2(d, a) * 180 / Math.PI, 100),
        scale: r((sx + sy) / 2, 1000),
        aniso: r(Math.abs(sx - sy) / ((sx + sy) / 2 || 1), 1000),
        shear: r(Math.abs(a * b + d * e) / ((sx * sy) || 1), 1000)
    }
}

/** ระยะที่ปลายเส้นราวเลื่อนมากสุด (สัดส่วนความกว้างภาพ) + การเลื่อนของภาพ */
const describeShift = (m, rail) => {
    const t = transformRail(rail, m)
    const shift = Math.max(Math.hypot(t.x1 - rail.x1, t.y1 - rail.y1), Math.hypot(t.x2 - rail.x2, t.y2 - rail.y2))
    return { shift: Math.round(shift * 1e4) / 1e4, dx: Math.round(m[2] * 1e4) / 1e4, dy: Math.round(m[5] * 1e4) / 1e4 }
}

const withinLimits = (s) => s.shift <= LIMITS.shift && Math.abs(s.rot_deg) <= LIMITS.rotDeg && Math.abs(s.scale - 1) <= LIMITS.scale
    && s.aniso <= LIMITS.aniso && s.shear <= LIMITS.shear

/**
 * สถานะต่อฟาร์มหลังเทียบภาพ 1 ครั้ง
 * estimate = { ok, m, geom, inliers, matches } หรือ { ok: false, reason }  (geom จาก geometry() บนเมทริกซ์พิกเซล)
 * - aligned: เชื่อการเทียบ -> ใช้เส้นที่เลื่อนตาม
 * - moved:   เทียบได้แน่นอนแต่ขยับเกิน LIMITS -> ปิดเส้นราว
 * - เทียบไม่ได้ (มืด, ภาพเสีย): คงสถานะเดิมไว้ (กล้องขยับตอนกลางคืนน้อยมาก รอบถัดไปจะจับได้)
 *   ถ้ายังไม่เคยเทียบได้เลย = unverified ใช้เส้นตามค่าตั้ง (เหมือนก่อนมีระบบนี้)
 */
const nextState = (prev, estimate, rail, now) => {
    const trusted = estimate.ok && estimate.inliers >= MIN_INLIERS && estimate.inliers / estimate.matches >= MIN_INLIER_RATIO
    if (!trusted) {
        const reason = estimate.ok ? `จุดตรงกันน้อย (${estimate.inliers}/${estimate.matches})` : estimate.reason
        if (prev && prev.status !== 'unverified') return { ...prev, checked_at: now, last_error: reason, stale_since: prev.stale_since || now }
        return { status: 'unverified', m: IDENTITY, checked_at: now, last_error: reason, inliers: estimate.inliers || 0 }
    }
    const shift = { ...describeShift(estimate.m, rail), ...estimate.geom }
    return { status: withinLimits(shift) ? 'aligned' : 'moved', m: estimate.m, checked_at: now, verified_at: now, inliers: estimate.inliers, matches: estimate.matches, ...shift }
}

// ---------- OpenCV (โหลดเมื่อมีภาพอ้างอิงเท่านั้น) ----------

let cvPromise = null
const loadCv = () => {
    if (cvPromise) return cvPromise
    cvPromise = new Promise((resolve) => {
        // opencv.js ใส่ตัวจับ uncaughtException/unhandledRejection ของ process (unhandledRejection = abort) -> ถอดออก
        const keep = { uncaughtException: process.listeners('uncaughtException'), unhandledRejection: process.listeners('unhandledRejection') }
        const cv = require('@techstark/opencv-js')
        for (const ev of Object.keys(keep)) for (const l of process.listeners(ev)) if (!keep[ev].includes(l)) process.removeListener(ev, l)
        // cv เป็น thenable: ห่อด้วย object ไม่ให้ Promise ไปเรียก cv.then
        if (cv.Mat) resolve({ cv })
        else cv.onRuntimeInitialized = () => resolve({ cv })
    })
    return cvPromise
}

const grayAt = async (jpeg, size) => {
    const img = sharp(jpeg).rotate().greyscale()   // .rotate() = ตาม EXIF แบบเดียวกับ visionWorker
    const resized = size ? img.resize(size.w, size.h, { fit: 'fill' }) : img.resize(WORK_W)
    const { data, info } = await resized.raw().toBuffer({ resolveWithObject: true })
    return { data, w: info.width, h: info.height }
}

const features = (cv, g) => {
    const mat = cv.matFromArray(g.h, g.w, cv.CV_8UC1, g.data)
    const orb = new cv.ORB(2000)
    const kp = new cv.KeyPointVector()
    const des = new cv.Mat()
    const mask = new cv.Mat()
    try {
        orb.detectAndCompute(mat, mask, kp, des)
        const pts = []
        for (let i = 0; i < kp.size(); i++) { const p = kp.get(i).pt; pts.push([p.x, p.y]) }
        return { pts, des, w: g.w, h: g.h }
    } finally { mat.delete(); orb.delete(); kp.delete(); mask.delete() }
}

/** เทียบจุดเด่น ref -> cur: คืนเมทริกซ์ affine บนพิกัดสัดส่วน */
const match = (cv, ref, cur) => {
    if (!ref.pts.length || !cur.pts.length) return { ok: false, reason: 'ไม่มีจุดเด่นในภาพ' }
    const bf = new cv.BFMatcher(cv.NORM_HAMMING, false)
    const knn = new cv.DMatchVectorVector()
    const src = []
    const dst = []
    try {
        bf.knnMatch(ref.des, cur.des, knn, 2)
        for (let i = 0; i < knn.size(); i++) {
            const pair = knn.get(i)   // get() คืนสำเนา vector บน WASM heap: ต้อง delete ทุกตัว
            try {
                if (pair.size() < 2) continue
                const a = pair.get(0)
                if (a.distance < 0.75 * pair.get(1).distance) { src.push(...ref.pts[a.queryIdx]); dst.push(...cur.pts[a.trainIdx]) }
            } finally { pair.delete() }
        }
    } finally { bf.delete(); knn.delete() }
    const n = src.length / 2
    if (n < MIN_INLIERS) return { ok: false, reason: `จับคู่จุดได้น้อย (${n})`, matches: n, inliers: 0 }
    const s = cv.matFromArray(n, 1, cv.CV_32FC2, src)
    const d = cv.matFromArray(n, 1, cv.CV_32FC2, dst)
    const inl = new cv.Mat()
    let M = null
    try {
        M = cv.estimateAffine2D(s, d, inl, cv.RANSAC, 3)
        if (!M.rows) return { ok: false, reason: 'หาการขยับไม่ได้', matches: n, inliers: 0 }
        let inliers = 0
        for (let i = 0; i < n; i++) inliers += inl.data[i] ? 1 : 0
        const px = Array.from(M.data64F)
        return { ok: true, m: toNormalized(px, cur.w, cur.h), geom: geometry(px), inliers, matches: n }
    } finally { s.delete(); d.delete(); inl.delete(); if (M) M.delete() }
}

const refs = new Map()     // farmId -> Promise<{ feats } | null>
const states = new Map()   // farmId -> state
const pending = new Map()  // farmId -> Promise (กันเทียบซ้อน)

const refPath = (farmId) => path.join(REF_DIR(), `${farmId}.jpg`)

const loadRef = (farmId) => {
    if (!refs.has(farmId)) {
        refs.set(farmId, (async () => {
            const file = refPath(farmId)
            if (!fs.existsSync(file)) return null
            const { cv } = await loadCv()
            return { feats: features(cv, await grayAt(fs.readFileSync(file))) }
        })().catch(err => { console.error('[FeedRail] โหลดภาพอ้างอิงไม่ได้:', err.message); return null }))
    }
    return refs.get(farmId)
}

/** เทียบภาพ jpeg กับภาพอ้างอิงของฟาร์ม (ใช้ทั้งในระบบและสคริปต์ตรวจหน้างาน) */
const estimate = async (farmId, jpeg) => {
    const ref = await loadRef(farmId)
    if (!ref) return null
    const { cv } = await loadCv()
    const cur = features(cv, await grayAt(jpeg, { w: ref.feats.w, h: ref.feats.h }))
    try { return match(cv, ref.feats, cur) } finally { cur.des.delete() }
}

const logChange = (farmId, prev, next) => {
    const tag = `[FeedRail] ${farmId.slice(0, 8)}`
    const moved = (s) => `เลื่อน ${(s.shift * 100).toFixed(1)}% หมุน ${s.rot_deg}° สเกล ${s.scale} บิด ${s.aniso}/${s.shear} (จุดตรงกัน ${s.inliers})`
    if (next.status === 'moved' && prev?.status !== 'moved') console.warn(`${tag} กล้องขยับมากเกินจะเลื่อนเส้นตาม: ${moved(next)} -> ปิดเส้นราว ต้องวัดเส้นใหม่ (scripts/feed_rail_site.js)`)
    else if (next.status === 'aligned' && (prev?.status !== 'aligned' || Math.abs(next.shift - prev.shift) > NOTICE_SHIFT) && next.shift > NOTICE_SHIFT) console.warn(`${tag} กล้องขยับ: ${moved(next)} -> เลื่อนเส้นราวตาม`)
    else if (next.status === 'aligned' && prev?.status === 'moved') console.log(`${tag} กล้องกลับมาตรงภาพอ้างอิง`)
}

/**
 * เส้นราวที่ใช้กับภาพนี้: { rail | null, align }
 * rail = null แปลว่ากล้องขยับเกินจะเลื่อนตาม -> ไม่ต้องตัดสินท่าด้วยเส้นราว
 * ไม่มีภาพอ้างอิง -> { rail: baseRail, align: null }
 */
const railFor = async (farmId, baseRail, jpeg, capturedAt) => {
    if (!(await loadRef(farmId))) return { rail: baseRail, align: null }
    const now = new Date(capturedAt).getTime()
    const prev = states.get(farmId)
    const due = !prev || Math.abs(now - prev.checked_at) >= (prev.status === 'unverified' || prev.last_error ? RETRY_EVERY_MS : CHECK_EVERY_MS)
    if (due && !pending.has(farmId)) {
        pending.set(farmId, (async () => {
            let est
            try { est = await estimate(farmId, jpeg) } catch (err) { est = { ok: false, reason: err.message } }
            const next = nextState(states.get(farmId), est, baseRail, now)
            logChange(farmId, states.get(farmId), next)
            states.set(farmId, next)
        })().finally(() => pending.delete(farmId)))
    }
    if (pending.has(farmId)) await pending.get(farmId)
    const st = states.get(farmId)
    const align = {
        status: st.status,
        checked_at: new Date(st.checked_at).toISOString(),
        ...(st.verified_at ? { verified_at: new Date(st.verified_at).toISOString() } : {}),
        ...(st.shift !== undefined ? { shift: st.shift, dx: st.dx, dy: st.dy, rot_deg: st.rot_deg, scale: st.scale, aniso: st.aniso, shear: st.shear } : {}),
        ...(st.stale_since ? { stale_since: new Date(st.stale_since).toISOString() } : {}),
        inliers: st.inliers,
        ...(st.last_error ? { last_error: st.last_error } : {})
    }
    if (st.status === 'moved') return { rail: null, align, m: null }
    const m = st.status === 'aligned' ? st.m : IDENTITY
    return { rail: st.status === 'aligned' ? transformRail(baseRail, st.m) : baseRail, align, m }
}

/** สำหรับทดสอบ/สคริปต์: ล้างสถานะในหน่วยความจำ (เช่น หลังเปลี่ยนภาพอ้างอิง) */
const reset = () => { refs.clear(); states.clear(); pending.clear() }

module.exports = {
    LIMITS, MIN_INLIERS, IDENTITY,
    toNormalized, transformRail, transformBox, geometry, describeShift, withinLimits, nextState,
    refPath, estimate, railFor, reset
}
