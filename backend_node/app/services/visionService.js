/**
 * จัดการ worker ของ YOLO: ประมวลผลทีละรูป, จำกัดคิว, timeout, สร้าง worker ใหม่เมื่อพัง
 * ถ้า YOLO มีปัญหา API หลัก (รับข้อมูลเซ็นเซอร์) ต้องไม่ล่มตาม
 */
const path = require('path')
const { Worker } = require('worker_threads')
const { ensureModel } = require('./modelStore')

const IMGSZ = 480
const MAX_PENDING = 2              // กำลังทำ 1 + รอ 1 (ภาพมาทุก 10 นาที (ค่าเริ่มต้นของเฟิร์มแวร์) ปกติไม่เกินนี้)
const TIMEOUT_MS = Number(process.env.VISION_TIMEOUT_MS || 120000)
// จำนวน thread ของ onnxruntime: Render 0.5 CPU ใช้ 1 · โน้ตบุ๊ก (local_vision_worker.js) ตั้งได้มากกว่าเพื่อให้เร็วขึ้น
const THREADS = Math.max(1, Math.min(8, parseInt(process.env.VISION_THREADS || '1', 10) || 1))

let worker = null
let readyPromise = null
let chain = Promise.resolve()
let pendingCount = 0
let nextId = 1
const waiting = new Map()

class VisionBusyError extends Error {}

const failAll = (err) => {
    for (const { reject, timer } of waiting.values()) { clearTimeout(timer); reject(err) }
    waiting.clear()
}

const resetWorker = (reason) => {
    if (worker) { worker.removeAllListeners(); worker.terminate().catch(() => {}) }
    worker = null
    readyPromise = null
    failAll(new Error(`vision worker reset: ${reason}`))
}

const startWorker = () => {
    readyPromise = (async () => {
        const modelPath = await ensureModel()
        const w = new Worker(path.join(__dirname, 'visionWorker.js'), { workerData: { modelPath, imgsz: IMGSZ, threads: THREADS } })
        await new Promise((resolve, reject) => {
            const onMsg = (m) => {
                if (m.type === 'ready') { w.off('message', onMsg); resolve() }
                if (m.type === 'fatal') { w.off('message', onMsg); reject(new Error(m.error)) }
            }
            w.on('message', onMsg)
            w.once('error', reject)
        })
        w.on('message', (m) => {
            const job = waiting.get(m.id)
            if (!job) return
            waiting.delete(m.id)
            clearTimeout(job.timer)
            if (m.type === 'result') job.resolve(m.result)
            else job.reject(new Error(m.error))
        })
        w.on('error', (err) => { console.error('[Vision] worker error:', err.message); resetWorker(err.message) })
        w.on('exit', (code) => { if (worker === w) { console.warn('[Vision] worker exited', code); resetWorker(`exit ${code}`) } })
        worker = w
        console.log('[Vision] ✅ YOLO worker ready')
    })().catch(err => { readyPromise = null; throw err })
    return readyPromise
}

const runOne = async (jpeg) => {
    await (readyPromise || startWorker())
    if (!worker) throw new Error('vision worker not available')
    return new Promise((resolve, reject) => {
        const id = nextId++
        const timer = setTimeout(() => {
            waiting.delete(id)
            reject(new Error(`vision timeout after ${TIMEOUT_MS} ms`))
            resetWorker('timeout')  // worker ที่ค้างต้องทิ้ง ไม่งั้นงานถัดไปจะค้างตาม
        }, TIMEOUT_MS)
        waiting.set(id, { resolve, reject, timer })
        worker.postMessage({ id, jpeg })
    })
}

/**
 * ตรวจจับวัวในภาพ JPEG หนึ่งรูป (ทำทีละรูปเรียงกัน)
 * throw VisionBusyError เมื่อคิวเต็ม
 */
const detect = (jpeg) => {
    if (pendingCount >= MAX_PENDING) return Promise.reject(new VisionBusyError('vision queue full'))
    pendingCount++
    const job = chain.then(() => runOne(jpeg))
    chain = job.catch(() => {})
    return job.finally(() => { pendingCount-- })
}

const canAccept = () => pendingCount < MAX_PENDING

const status = () => ({ ready: Boolean(worker), pending: pendingCount })

const shutdown = () => resetWorker('shutdown')

// โหลดโมเดลล่วงหน้าตอนเปิด server (VISION_PRELOAD=1) ไว้ทดสอบว่าดาวน์โหลดได้และ RAM พอ
// ปกติไม่ต้องเปิด: ภาพแรกที่เข้ามาจะโหลดให้เอง และตอนยังไม่มีกล้องจะไม่จอง RAM ~300MB ไว้เปล่าๆ
const warmup = () => (readyPromise || startWorker()).catch(err => console.error('[Vision] preload failed:', err.message))

module.exports = { detect, canAccept, status, shutdown, warmup, VisionBusyError, IMGSZ }
