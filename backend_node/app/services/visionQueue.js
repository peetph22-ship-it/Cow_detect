/**
 * คิวภาพรอประมวลผล YOLO นอก server (VISION_MODE=remote)
 *
 * ทำไม: Render แพ็ก 512 MB รัน YOLO26m ไม่พอ (27–28 พ.ย. Out of memory ซ้ำทั้งที่รอบ 15 และ 60 วิ)
 * server จึงแค่รับภาพแล้วเก็บไว้ที่ Storage ส่วนเครื่องที่มี RAM พอ (โน้ตบุ๊ก) รัน scripts/local_vision_worker.js
 * ดึงภาพไปประมวลผลด้วยโค้ดชุดเดียวกับ server (routes/camera.js processSnapshot) แล้วลบออกจากคิว
 *
 * ที่เก็บ: bucket เดียวกับภาพตัวอย่าง (CAMERA_SAMPLE_BUCKET, ค่าเริ่มต้น camera-samples)
 *   pending/<captured_sec 10 หลัก>_<farm_id>_<device_id>_<received_ms>.jpg
 *   - ชื่อไฟล์เก็บข้อมูลที่ต้องใช้ครบ ไม่ต้องมีตารางใหม่ (ไม่ต้องรัน migration)
 *   - เรียงตามชื่อ = เรียงตามเวลาถ่าย (เลขเวลาเติม 0 ให้ยาวเท่ากัน) worker จึงประมวลผลภาพเก่าก่อน
 *     (เลขวัวและการติดตามวัวเป้าหมายต้องได้ภาพตามลำดับเวลา)
 *   - received_ms = เวลาที่ server ได้รับ ทำให้ end_to_end (รวมเวลารอคิว) ยังวัดได้เหมือนเดิม
 *   processing/<ชื่อเดิม> = ภาพที่ worker ตัวหนึ่ง "จอง" ไว้แล้ว (ย้ายจาก pending/ ก่อนประมวลผล)
 *     ย้ายได้ครั้งเดียว: worker 2 ตัวรันพร้อมกัน (เผลอเปิดซ้ำ/คนละเครื่อง) จะไม่ประมวลผลภาพเดียวกันซ้ำ
 *     (29 พ.ย. เปิด worker ซ้อน 2 ตัว ภาพเดียวได้ telemetry 2 แถว)
 *     worker ค้าง/ปิดกลางทาง: ภาพที่อยู่ใน processing/ นานเกิน STALE_MS ถูกย้ายกลับ pending/
 *   pending-failed/<ชื่อเดิม> = ภาพที่ประมวลผลไม่สำเร็จซ้ำหลายครั้ง (ย้ายออกไม่ให้คิวค้าง)
 */
const BUCKET = process.env.CAMERA_SAMPLE_BUCKET || 'camera-samples'
const PREFIX = 'pending'
const FAILED_PREFIX = 'pending-failed'
const PROCESSING_PREFIX = 'processing'
// ภาพหนึ่งใช้ไม่ถึง 10 วิ ค้างใน processing/ เกิน 10 นาที = worker ที่จองไว้ตายไปแล้ว
const STALE_MS = 10 * 60 * 1000
const STORAGE_TIMEOUT_MS = Number(process.env.STORAGE_TIMEOUT_MS) || 30000

// ตัด HTTP socket ที่ค้างตาย (เช่น พับฝาโน้ตบุ๊กกลางทางแล้วตื่น) เพื่อไม่ให้ worker ค้างเงียบ
const fetchWithTimeout = (ms = STORAGE_TIMEOUT_MS) => (url, init = {}) => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(Object.assign(new Error(`storage request timeout after ${ms} ms`), { name: 'TimeoutError', code: 'ETIMEDOUT' })), ms)
    if (timer.unref) timer.unref()
    const onAbort = () => ctrl.abort(init.signal.reason)
    if (init.signal) {
        if (init.signal.aborted) ctrl.abort(init.signal.reason)
        else init.signal.addEventListener('abort', onAbort, { once: true })
    }
    return fetch(url, { ...init, signal: ctrl.signal }).finally(() => {
        clearTimeout(timer)
        if (init.signal) init.signal.removeEventListener('abort', onAbort)
    })
}

let client = null
const getClient = () => {
    if (client) return client
    const url = process.env.SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return null
    const { createClient } = require('@supabase/supabase-js')
    client = createClient(url, key, { auth: { persistSession: false }, global: { fetch: fetchWithTimeout() } })
    return client
}
// สำหรับเทสต์: ใส่ storage ปลอม (ต้องมี .storage.from(bucket).upload/list/download/remove/move)
const _setClient = (c) => { client = c }

const isRemote = () => String(process.env.VISION_MODE || '').trim().toLowerCase() === 'remote'

const ID = /^[A-Za-z0-9-]+$/

const queueName = ({ capturedAt, farmId, deviceId, receivedAt }) => {
    const sec = Math.floor(new Date(capturedAt).getTime() / 1000)
    const ms = new Date(receivedAt).getTime()
    if (!Number.isFinite(sec) || sec < 0 || !Number.isFinite(ms)) throw new Error('invalid capturedAt/receivedAt')
    if (!ID.test(String(farmId)) || !ID.test(String(deviceId))) throw new Error('invalid farmId/deviceId')
    return `${String(sec).padStart(10, '0')}_${farmId}_${deviceId}_${ms}.jpg`
}

// คืน null ถ้าไม่ใช่ไฟล์คิว (เช่น .emptyFolderPlaceholder ของ Supabase)
const parseQueueName = (name) => {
    const m = /^(\d{10})_([A-Za-z0-9-]+)_([A-Za-z0-9-]+)_(\d+)\.jpg$/.exec(String(name || ''))
    if (!m) return null
    return {
        name: m[0],
        capturedAt: new Date(Number(m[1]) * 1000),
        farmId: m[2],
        deviceId: m[3],
        receivedAt: new Date(Number(m[4]))
    }
}

const bucket = () => {
    const c = getClient()
    if (!c) throw new Error('storage not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)')
    return c.storage.from(BUCKET)
}

// throw ถ้าเก็บไม่สำเร็จ (route จะตอบกล่องว่าไม่สำเร็จ กล่องข้ามภาพนั้นไป)
const enqueue = async (jpeg, meta) => {
    const name = queueName(meta)
    const { error } = await bucket().upload(`${PREFIX}/${name}`, jpeg, { contentType: 'image/jpeg', upsert: true })
    if (error) throw new Error(error.message || String(error))
    return name
}

const listIn = async (prefix, limit) => {
    const { data, error } = await bucket().list(prefix, { limit, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new Error(error.message || String(error))
    return (data || []).map(f => parseQueueName(f.name)).filter(Boolean)
}

// ภาพที่รออยู่ เรียงจากเก่าไปใหม่
const listPending = (limit = 50) => listIn(PREFIX, limit)

const countPending = async (max = 1000) => (await listPending(max)).length

const move = async (from, to) => {
    const { error } = await bucket().move(from, to)
    if (error) throw new Error(error.message || String(error))
}

// จองภาพก่อนประมวลผล: true = ได้ภาพนี้, false = worker อื่นจองไปแล้ว (ไฟล์ไม่อยู่ใน pending/ แล้ว)
const claim = async (name) => {
    const { error } = await bucket().move(`${PREFIX}/${name}`, `${PROCESSING_PREFIX}/${name}`)
    return !error
}

// อ่านภาพที่จองแล้ว
const download = async (name) => {
    const { data, error } = await bucket().download(`${PROCESSING_PREFIX}/${name}`)
    if (error) throw new Error(error.message || String(error))
    return Buffer.from(await data.arrayBuffer())
}

// เสร็จแล้ว: ลบภาพที่จองไว้
const remove = async (name) => {
    const { error } = await bucket().remove([`${PROCESSING_PREFIX}/${name}`])
    if (error) throw new Error(error.message || String(error))
}

// พลาด จะลองใหม่: คืนกลับคิว (ชื่อเดิม ลำดับเวลาเดิม)
const release = (name) => move(`${PROCESSING_PREFIX}/${name}`, `${PREFIX}/${name}`)

// พลาดครบจำนวนครั้ง: ย้ายออกไม่ให้คิวค้าง
const moveToFailed = (name) => move(`${PROCESSING_PREFIX}/${name}`, `${FAILED_PREFIX}/${name}`)

// ภาพที่ค้างใน processing/ นานเกินไป (worker ที่จองตายกลางทาง) ย้ายกลับคิว · คืนจำนวนที่ย้าย
// ใช้เวลาที่ server ได้รับ (ในชื่อไฟล์) แทนเวลาจอง: ภาพปกติถูกจองภายในไม่กี่วินาทีหลังได้รับ
const recoverStale = async (now = Date.now(), staleMs = STALE_MS) => {
    const items = await listIn(PROCESSING_PREFIX, 1000)
    let n = 0
    for (const m of items) {
        if (now - m.receivedAt.getTime() < staleMs) continue
        try { await release(m.name); n++ } catch (err) { /* worker อื่นจัดการไปแล้ว */ }
    }
    return n
}

module.exports = {
    isRemote, queueName, parseQueueName, enqueue, listPending, countPending,
    claim, download, remove, release, moveToFailed, recoverStale,
    BUCKET, PREFIX, PROCESSING_PREFIX, FAILED_PREFIX, STALE_MS, _setClient
}
