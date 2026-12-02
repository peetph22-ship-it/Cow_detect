/**
 * เลือกวัวเป้าหมายโดยคลิกกรอบในภาพ (admin)
 *
 * GET  /api/Admin/farms/:farmId/cow-target              สถานะการติดตาม + ภาพล่าสุดพร้อมกรอบ
 * GET  /api/Admin/farms/:farmId/cow-target/images?date= ภาพตัวอย่างรายชั่วโมงของวันนั้น (เลือกจากภาพย้อนหลัง)
 * POST /api/Admin/farms/:farmId/cow-target              { source: 'latest' | <sample path>, captured_at, box_index, tag_id, name? }
 * POST /api/Admin/farms/:farmId/cow-target/stop         เลิกติดตาม
 *
 * กรอบที่ใช้เริ่มติดตามอ่านจากไฟล์ผลของโมเดลฝั่ง server (ไม่เชื่อพิกัดที่ client ส่งมา)
 */
const express = require('express')
const router = express.Router({ mergeParams: true })
const db = require('../../config/db')
const { verifyToken, requireRole } = require('../../middleware/authMiddleware')
const { getLatestImage, listDaySamples, listCollectHourFiles, getCollectFrame, readLatestResult, readSampleResult } = require('../../services/cameraSamples')
const { selectTarget, stopTarget, getLatestTarget } = require('../../services/cowTargetTracker')
const { collectState } = require('../../services/collectMode')

const adminOnly = [verifyToken, requireRole('admin')]
const isUUID = (str) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(str || '').trim())
const isCollectSource = (source, farmId) => (
    typeof source === 'string' &&
    source.startsWith(`collect/${farmId}/`) &&
    /^collect\/[^/]+\/\d{4}-\d{2}-\d{2}\/\d{6}\.jpg$/.test(source)
)

// รอบถ่ายภาพและโหมดเก็บภาพทุกภาพของกล่องหลักที่ผูกกับฟาร์มนี้ (ไม่ทำให้ route ล่มถ้าไม่มีกล่องหรือยังไม่รัน migration)
const getFarmCaptureStatus = async (farmId) => {
    try {
        const { rows } = await db.query(`
            SELECT id_devices, serial_no,
                   (to_jsonb(d)->>'camera_interval_sec')::int AS camera_interval_sec,
                   to_jsonb(d)->>'collect_started_at' AS collect_started_at,
                   to_jsonb(d)->>'collect_until' AS collect_until
            FROM tb_devices d
            WHERE d.id_farms = $1
            ORDER BY d.last_seen_at DESC NULLS LAST, d.created_at DESC
            LIMIT 1
        `, [farmId])
        const r = rows[0]
        if (!r) return { interval_sec: null, device_id: null, collect: null }
        return {
            interval_sec: r.camera_interval_sec || null,
            device_id: r.id_devices,
            collect: { ...collectState(r), serial_no: r.serial_no || null }
        }
    } catch (err) {
        console.warn('[Cow Target] device capture status failed:', err.message)
        return { interval_sec: null, device_id: null, collect: null }
    }
}

// ตรวจ id ฟาร์มและว่ามีฟาร์มจริง
const farmGuard = async (req, res, next) => {
    const { farmId } = req.params
    if (!isUUID(farmId)) return res.status(400).json({ success: false, message: 'id ฟาร์มไม่ถูกต้อง' })
    try {
        const { rows } = await db.query(`SELECT id_farms FROM tb_farms WHERE id_farms = $1 AND deleted_at IS NULL LIMIT 1`, [farmId])
        if (!rows.length) return res.status(404).json({ success: false, message: 'ไม่พบข้อมูลฟาร์ม' })
        return next()
    } catch (err) {
        console.error('[Cow Target] farm lookup failed:', err.message)
        return res.status(500).json({ success: false, message: 'ตรวจสอบฟาร์มไม่สำเร็จ' })
    }
}

router.get('/', adminOnly, farmGuard, async (req, res) => {
    try {
        const [tracking, latest, capture] = await Promise.all([
            getLatestTarget(req.params.farmId),
            getLatestImage(req.params.farmId),
            getFarmCaptureStatus(req.params.farmId)
        ])
        // วัวเป้าหมายในภาพล่าสุด (ไว้ไฮไลต์บนจอภาพล่าสุด): ผลติดตามของภาพเวลาเดียวกัน
        let target_in_latest = null
        if (tracking?.target?.cow?.id && latest?.captured_at) {
            try {
                const { rows } = await db.query(
                    `SELECT behavior, box_x1, box_y1, box_x2, box_y2, match_score FROM tb_cow_behavior_observations
                     WHERE id_cows = $1 AND observed_at = $2 LIMIT 1`, [tracking.target.cow.id, latest.captured_at])
                const r = rows[0]
                if (r) {
                    target_in_latest = {
                        behavior: r.behavior,
                        match_score: r.match_score == null ? null : Number(r.match_score),
                        box: r.box_x1 == null ? null : { x1: Number(r.box_x1), y1: Number(r.box_y1), x2: Number(r.box_x2), y2: Number(r.box_y2) }
                    }
                }
            } catch (e) {
                console.warn('[Cow Target] target in latest image:', e.message)
            }
        }
        return res.json({ success: true, ...tracking, latest, target_in_latest, ...capture })
    } catch (err) {
        console.error('[Cow Target] GET error:', err.message)
        return res.status(500).json({ success: false, message: 'ดึงสถานะการติดตามวัวไม่สำเร็จ' })
    }
})

router.get('/images', adminOnly, farmGuard, async (req, res) => {
    const { date } = req.query
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return res.status(400).json({ success: false, message: 'วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD' })
    try {
        return res.json({ success: true, date, images: await listDaySamples(req.params.farmId, date) })
    } catch (err) {
        console.error('[Cow Target] images error:', err.message)
        return res.status(500).json({ success: false, message: 'ดึงภาพย้อนหลังไม่สำเร็จ' })
    }
})

// รายชื่อเวลาภาพละเอียดในโหมดเก็บทุกภาพ (2-step lazy load: ยังไม่ดึงภาพ/JSON)
router.get('/collect-frames', adminOnly, farmGuard, async (req, res) => {
    const date = String(req.query?.date || '')
    const hour = String(req.query?.hour || '').padStart(2, '0')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ success: false, message: 'วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD' })
    if (!/^(?:[01]\d|2[0-3])$/.test(hour)) return res.status(400).json({ success: false, message: 'ชั่วโมงต้องอยู่ระหว่าง 00–23' })
    try {
        const frames = await listCollectHourFiles(req.params.farmId, date, hour)
        return res.json({ success: true, date, hour, frames })
    } catch (err) {
        console.error('[Cow Target] collect-frames error:', err.message)
        return res.status(500).json({ success: false, message: 'ดึงรายการภาพละเอียดไม่สำเร็จ' })
    }
})

// โหลด 1 ภาพละเอียดจากโหมดเก็บทุกภาพ + กรอบจาก .json คู่กัน (เฉพาะของฟาร์มนี้เท่านั้น)
router.get('/frame', adminOnly, farmGuard, async (req, res) => {
    const source = String(req.query?.source || '')
    if (!isCollectSource(source, req.params.farmId)) {
        return res.status(400).json({ success: false, message: 'เส้นทางภาพละเอียดไม่ถูกต้องหรือไม่ได้อยู่ในฟาร์มนี้' })
    }
    try {
        const frame = await getCollectFrame(source)
        if (!frame) return res.status(404).json({ success: false, message: 'ไม่พบภาพหรือผลตรวจจับของเวลานี้' })
        return res.json({ success: true, frame })
    } catch (err) {
        console.error('[Cow Target] frame error:', err.message)
        return res.status(500).json({ success: false, message: 'โหลดภาพละเอียดไม่สำเร็จ' })
    }
})

// ผลของโมเดลของภาพเดียวจาก telemetry (กรอบเรียงลำดับเดียวกับ latest.json ของภาพนั้น)
// รับเฉพาะภาพของฟาร์มนี้ไม่เกิน 1 ชม. ที่แล้ว
const readFrameResult = async (farmId, capturedAt) => {
    const t = new Date(capturedAt)
    if (!Number.isFinite(t.getTime()) || Date.now() - t.getTime() > 3600e3) return null
    try {
        const { rows } = await db.query(
            `SELECT timestamp, detections->'boxes' AS boxes FROM cctv_behavior_telemetry
             WHERE farm_id = $1 AND is_simulation = false AND timestamp = $2 AND detections IS NOT NULL
             ORDER BY id DESC LIMIT 1`, [farmId, t.toISOString()])
        const r = rows[0]
        if (!r || !Array.isArray(r.boxes)) return null
        return { captured_at: new Date(r.timestamp).toISOString(), boxes: r.boxes }
    } catch (err) {
        console.warn('[Cow Target] frame lookup failed:', err.message)
        return null
    }
}

router.post('/', adminOnly, farmGuard, async (req, res) => {
    const { farmId } = req.params
    const { source, captured_at: capturedAt, box_index: boxIndex } = req.body || {}
    const tagId = String(req.body?.tag_id || '').trim()
    const name = String(req.body?.name || '').trim()
    if (!tagId || tagId.length > 50) return res.status(400).json({ success: false, message: 'กรุณากรอกหมายเลขหู (ไม่เกิน 50 ตัวอักษร)' })
    if (name.length > 100) return res.status(400).json({ success: false, message: 'ชื่อวัวยาวเกิน 100 ตัวอักษร' })
    if (!Number.isInteger(boxIndex) || boxIndex < 0) return res.status(400).json({ success: false, message: 'กรุณาคลิกเลือกวัวในภาพ' })

    // ภาพย้อนหลังต้องเป็นของฟาร์มนี้เท่านั้น (รองรับทั้งภาพรายชั่วโมงและภาพละเอียดจากโหมดเก็บทุกภาพ)
    const isSample = typeof source === 'string' && source.startsWith(`${farmId}/`) && /^[^/]+\/\d{4}-\d{2}-\d{2}\/\d{2}\.jpg$/.test(source)
    const isCollect = isCollectSource(source, farmId)
    if (source !== 'latest' && !isSample && !isCollect) return res.status(400).json({ success: false, message: 'ภาพที่เลือกไม่ถูกต้อง' })

    try {
        let meta = source === 'latest' ? await readLatestResult(farmId) : await readSampleResult(source)
        if (!meta) return res.status(404).json({ success: false, message: 'ไม่พบภาพหรือผลของโมเดลของภาพนี้' })
        // ภาพล่าสุดถูกเขียนทับทุกรอบถ่ายภาพ (ทุก 15 วิ ภาพมักเปลี่ยนก่อนผู้ใช้กดเลือกเสร็จ)
        // ใช้กรอบของภาพที่ผู้ใช้เห็นจริงจาก telemetry (กรอบลำดับเดียวกับภาพล่าสุดตอนนั้น) แทนการให้เลือกใหม่
        if (capturedAt && meta.captured_at !== capturedAt) {
            meta = source === 'latest' ? await readFrameResult(farmId, capturedAt) : null
            if (!meta) {
                return res.status(409).json({ success: false, message: 'ไม่พบผลของภาพที่เลือก (ภาพเก่าเกินไปหรือยังประมวลผลไม่เสร็จ) กรุณาโหลดภาพใหม่แล้วเลือกอีกครั้ง' })
            }
        }
        const box = meta.boxes?.[boxIndex]
        if (!box) return res.status(400).json({ success: false, message: 'ไม่พบกรอบวัวที่เลือกในภาพนี้' })

        const result = await selectTarget(farmId, {
            seedAt: meta.captured_at,
            box: { x1: box.x1, y1: box.y1, x2: box.x2, y2: box.y2 },
            source,
            tagId,
            name,
            createdBy: req.user?.id ? String(req.user.id) : null
        })
        return res.json({ success: true, ...result })
    } catch (err) {
        if (err.status === 409) return res.status(409).json({ success: false, message: err.message })
        console.error('[Cow Target] select error:', err.message)
        return res.status(500).json({ success: false, message: 'บันทึกการเลือกวัวไม่สำเร็จ' })
    }
})

router.post('/stop', adminOnly, farmGuard, async (req, res) => {
    try {
        return res.json({ success: true, stopped: await stopTarget(req.params.farmId) })
    } catch (err) {
        console.error('[Cow Target] stop error:', err.message)
        return res.status(500).json({ success: false, message: 'เลิกติดตามไม่สำเร็จ' })
    }
})

module.exports = router
