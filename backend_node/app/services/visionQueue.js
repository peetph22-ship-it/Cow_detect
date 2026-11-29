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
 *   pending-failed/<ชื่อเดิม> = ภาพที่ประมวลผลไม่สำเร็จซ้ำหลายครั้ง (ย้ายออกไม่ให้คิวค้าง)
 */
const BUCKET = process.env.CAMERA_SAMPLE_BUCKET || 'camera-samples'
const PREFIX = 'pending'
const FAILED_PREFIX = 'pending-failed'

let client = null
const getClient = () => {
    if (client) return client
    const url = process.env.SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return null
    const { createClient } = require('@supabase/supabase-js')
    client = createClient(url, key, { auth: { persistSession: false } })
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

// ภาพที่รออยู่ เรียงจากเก่าไปใหม่
const listPending = async (limit = 50) => {
    const { data, error } = await bucket().list(PREFIX, { limit, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new Error(error.message || String(error))
    return (data || []).map(f => parseQueueName(f.name)).filter(Boolean)
}

const countPending = async (max = 1000) => (await listPending(max)).length

const download = async (name) => {
    const { data, error } = await bucket().download(`${PREFIX}/${name}`)
    if (error) throw new Error(error.message || String(error))
    return Buffer.from(await data.arrayBuffer())
}

const remove = async (name) => {
    const { error } = await bucket().remove([`${PREFIX}/${name}`])
    if (error) throw new Error(error.message || String(error))
}

const moveToFailed = async (name) => {
    const { error } = await bucket().move(`${PREFIX}/${name}`, `${FAILED_PREFIX}/${name}`)
    if (error) throw new Error(error.message || String(error))
}

module.exports = {
    isRemote, queueName, parseQueueName, enqueue, listPending, countPending, download, remove, moveToFailed,
    BUCKET, PREFIX, FAILED_PREFIX, _setClient
}
