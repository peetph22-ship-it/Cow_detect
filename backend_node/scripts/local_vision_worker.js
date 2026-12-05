/**
 * ประมวลผลภาพจากคิว (VISION_MODE=remote) บนเครื่องที่มี RAM พอ เช่น โน้ตบุ๊ก
 * Render แพ็ก 512 MB รัน YOLO26m ไม่พอ server จึงแค่เก็บภาพไว้ที่ Storage pending/ (services/visionQueue.js)
 * สคริปต์นี้ดึงภาพตามลำดับเวลาถ่าย -> processSnapshot ชุดเดียวกับ server (YOLO + เลขวัว + วัวเป้าหมาย
 * + บันทึก telemetry + ภาพล่าสุด/ภาพตัวอย่าง/โหมดเก็บทุกภาพ) -> ลบภาพออกจากคิว
 *
 * ใช้ backend_node/.env เดียวกับสคริปต์อื่น (DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
 *
 *   caffeinate -i node backend_node/scripts/local_vision_worker.js      # รันไปเรื่อย ๆ (กัน Mac sleep)
 *   node backend_node/scripts/local_vision_worker.js --once              # ทำคิวที่ค้างให้หมดแล้วจบ
 *
 * env: VISION_THREADS (ค่าเริ่มต้น 4 บนเครื่องนี้), WORKER_POLL_SEC (ค่าเริ่มต้น 5)
 * โน้ตบุ๊กปิด/เน็ตหลุด: ภาพรอในคิว เปิดใหม่แล้วทำต่อจากภาพเก่าสุด
 * ภาพที่ประมวลผลไม่สำเร็จ 3 ครั้งติด ย้ายไป pending-failed/ (คิวไม่ค้าง)
 * เน็ตหลุด / ต่อฐานข้อมูลไม่ได้ (เช่น เน็ตมหาวิทยาลัยบล็อก DNS ของ Supabase pooler, 30 พ.ย.) ไม่นับเป็นภาพเสีย:
 *   คืนภาพเข้าคิว แล้วรอนานขึ้นเรื่อย ๆ (สูงสุด 60 วิ) จนเน็ตกลับมา ภาพไม่ถูกย้ายไป failed
 * ภาพที่มีผลในฐานข้อมูลแล้ว (เวลาถ่ายเดียวกัน) ไม่ประมวลผลซ้ำ (กันแถวซ้ำเมื่อพังหลังบันทึกผลไปแล้ว)
 * กันประมวลผลซ้ำ: จองภาพ (ย้ายไป processing/) ก่อนทำ worker อื่นจองซ้ำไม่ได้
 *   + เครื่องเดียวกันเปิดได้ทีละตัว (ไฟล์ล็อก) เปิดซ้ำจะบอกว่ามีตัวที่รันอยู่แล้วแล้วจบ
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true })
if (!process.env.VISION_THREADS) process.env.VISION_THREADS = '4'
// จับเวลา query ฝั่ง JS กัน TCP socket ค้างตายหลังพับฝา/เน็ตหลุด (ไม่กระทบ Render)
if (!process.env.DB_QUERY_TIMEOUT_MS) process.env.DB_QUERY_TIMEOUT_MS = '45000'

const MAX_ATTEMPTS = 3
const POLL_MS = Math.max(1, Number(process.env.WORKER_POLL_SEC || 5)) * 1000
const STALE_CHECK_MS = 5 * 60 * 1000
const ITEM_TIMEOUT_MS = Math.max(1000, Number(process.env.WORKER_ITEM_TIMEOUT_MS || 150000))
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const withTimeout = (promise, ms, label = 'worker step') => {
    let timer
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${ms} ms`), { name: 'TimeoutError', code: 'ETIMEDOUT' })), ms)
        if (timer.unref) timer.unref()
    })
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

// ผิดพลาดเพราะเน็ต/เชื่อมต่อ/socket ค้าง (ลองใหม่ได้เรื่อย ๆ) ไม่ใช่เพราะภาพหรือโมเดล YOLO พัง
const NET_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'ECONNABORTED', '57P01', '57P03', '08000', '08001', '08003', '08006'])
const isNetworkError = (err) => {
    // cause = Error ที่ห่อต่อกัน · originalError = error ของ fetch ที่ supabase storage-js ห่อไว้
    for (let e = err, i = 0; e && i < 6; e = e.cause || e.originalError, i++) {
        const msg = String(e.message || '')
        if (/vision timeout/i.test(msg)) return false
        if (NET_CODES.has(e.code) || NET_CODES.has(e.errno)) return true
        if (e.name === 'TimeoutError' || e.name === 'AbortError') return true
        if (/fetch failed|socket hang up|Connection terminated|connection timeout|Query read timeout|timeout exceeded|timeout after|timed? out|aborted|getaddrinfo|network/i.test(msg)) return true
    }
    return false
}
const bkk = (d) => new Date(d).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false })

// เครื่องเดียวรันได้ทีละตัว: ไฟล์ล็อกเก็บ PID ถ้า PID นั้นยังมีชีวิตอยู่ = มี worker รันอยู่แล้ว
const LOCK_FILE = path.join(os.tmpdir(), 'cowcare_vision_worker.lock')
const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
const acquireLock = (file = LOCK_FILE) => {
    try {
        const pid = Number(fs.readFileSync(file, 'utf8'))
        if (pid && pid !== process.pid && alive(pid)) return pid
    } catch (e) { /* ไม่มีไฟล์ล็อก */ }
    fs.writeFileSync(file, String(process.pid))
    return 0
}
const releaseLock = (file = LOCK_FILE) => {
    try { if (Number(fs.readFileSync(file, 'utf8')) === process.pid) fs.unlinkSync(file) } catch (e) { /* ไม่มีแล้ว */ }
}

/**
 * ทำคิวรอบเดียว (ภาพที่ list ได้ในรอบนี้) คืน { done, failed, retry, skipped, empty, offline }
 * offline = เน็ต/ฐานข้อมูลไม่ตอบ: คืนภาพเข้าคิวโดยไม่นับครั้ง แล้วหยุดรอบนี้
 * ทุกภาพต้องจอง (queue.claim) ก่อน ภาพที่ worker อื่นจองไปแล้วจะถูกข้าม (skipped)
 * deps: { queue: visionQueue, processQueued(meta, jpeg), attempts: Map, log, shouldStop() }
 */
const runBatch = async ({ queue, processQueued, attempts, log = console.log, shouldStop = () => false, limit = 50, itemTimeoutMs = ITEM_TIMEOUT_MS }) => {
    const items = await withTimeout(queue.listPending(limit), itemTimeoutMs, 'listPending')
    const stats = { done: 0, failed: 0, retry: 0, skipped: 0, empty: items.length === 0, offline: false }
    for (const meta of items) {
        if (shouldStop()) break
        const t0 = Date.now()
        if (!(await withTimeout(queue.claim(meta.name), itemTimeoutMs, 'claim'))) { stats.skipped++; continue }
        try {
            const r = await withTimeout((async () => {
                const jpeg = await queue.download(meta.name)
                const res = await processQueued(meta, jpeg)
                await queue.remove(meta.name)
                return res
            })(), itemTimeoutMs, 'process item')
            attempts.delete(meta.name)
            stats.done++
            const lag = Math.round((Date.now() - meta.receivedAt.getTime()) / 1000)
            log(r && r.alreadyDone
                ? `[Worker] ${bkk(meta.capturedAt)} มีผลในฐานข้อมูลแล้ว ไม่ประมวลผลซ้ำ (ลบออกจากคิว)`
                : `[Worker] ${bkk(meta.capturedAt)} ภาพจากฟาร์ม ${meta.farmId.slice(0, 8)} เสร็จใน ${Date.now() - t0} ms (รอคิว ${lag} วิ)`)
        } catch (err) {
            if (isNetworkError(err)) {
                try { await withTimeout(queue.release(meta.name), Math.min(itemTimeoutMs, 15000), 'release') } catch (e) { /* เน็ตหลุดอยู่: ค้างใน processing/ แล้วถูกคืนเองในรอบ recoverStale */ }
                stats.offline = true
                stats.offlineError = err.message
                break
            }
            const n = (attempts.get(meta.name) || 0) + 1
            attempts.set(meta.name, n)
            if (n >= MAX_ATTEMPTS) {
                try { await queue.moveToFailed(meta.name) } catch (e) { log(`[Worker] ย้าย ${meta.name} ไป failed ไม่สำเร็จ: ${e.message}`) }
                attempts.delete(meta.name)
                stats.failed++
                log(`[Worker] ✗ ${meta.name} ไม่สำเร็จ ${n} ครั้ง ย้ายไป ${queue.FAILED_PREFIX}/: ${err.message}`)
            } else {
                try { await queue.release(meta.name) } catch (e) { log(`[Worker] คืน ${meta.name} เข้าคิวไม่สำเร็จ: ${e.message}`) }
                stats.retry++
                log(`[Worker] ! ${meta.name} ไม่สำเร็จ (ครั้งที่ ${n}) จะลองใหม่: ${err.message}`)
                break  // ลองใหม่ตั้งแต่ภาพนี้ในรอบถัดไป (คงลำดับเวลา) ไม่ข้ามไปภาพใหม่กว่า
            }
        }
    }
    return stats
}

const main = async () => {
    const once = process.argv.includes('--once')
    const queue = require('../app/services/visionQueue')
    const camera = require('../app/routes/camera')
    const vision = require('../app/services/visionService')
    const db = require('../app/config/db')
    if (!process.env.DATABASE_URL || !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
        console.error('ต้องมี DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ใน backend_node/.env')
        process.exit(1)
    }
    const other = acquireLock()
    if (other) {
        console.error(`[Worker] มี worker รันอยู่แล้วบนเครื่องนี้ (PID ${other}) ไม่เปิดซ้ำ เพื่อไม่ให้ประมวลผลภาพซ้ำ`)
        console.error(`         ไปหยุดตัวเดิม (Ctrl+C ในหน้าต่างนั้น) หรือ: kill ${other}`)
        process.exit(1)
    }
    process.on('exit', () => releaseLock())
    try {
        const n = await queue.recoverStale()
        if (n) console.log(`[Worker] คืนภาพที่ค้างจากรอบก่อน ${n} ภาพเข้าคิว`)
    } catch (err) { console.warn('[Worker] ตรวจภาพค้างไม่สำเร็จ:', err.message) }
    let stop = false
    const onSignal = () => { if (stop) process.exit(1); stop = true; console.log('\n[Worker] กำลังหยุดหลังภาพปัจจุบัน (กด Ctrl+C อีกครั้งเพื่อหยุดทันที)') }
    process.on('SIGINT', onSignal)
    process.on('SIGTERM', onSignal)

    console.log(`[Worker] เริ่ม · YOLO ${process.env.VISION_THREADS} thread · คิว ${queue.BUCKET}/${queue.PREFIX}/ · ${once ? 'ทำคิวที่ค้างแล้วจบ' : `ตรวจคิวทุก ${POLL_MS / 1000} วิ`}`)
    const attempts = new Map()
    let backoff = 0
    let total = 0
    let lastStaleCheck = Date.now()
    while (!stop) {
        try {
            if (Date.now() - lastStaleCheck >= STALE_CHECK_MS) {
                lastStaleCheck = Date.now()
                const recovered = await withTimeout(queue.recoverStale(), ITEM_TIMEOUT_MS, 'recoverStale')
                if (recovered) console.log(`[Worker] คืนภาพที่ค้างใน processing/ ${recovered} ภาพเข้าคิว`)
            }
            const s = await runBatch({ queue, processQueued: camera._processQueued, attempts, shouldStop: () => stop })
            total += s.done
            if (s.offline) {
                backoff = Math.min(60000, backoff ? backoff * 2 : 5000)
                console.warn(`[Worker] เน็ตหรือฐานข้อมูลไม่ตอบ (${s.offlineError}) ภาพรอในคิว ลองใหม่ใน ${backoff / 1000} วิ · ถ้าอยู่ในเน็ตที่บล็อก ให้ใช้ hotspot มือถือ`)
                if (once) break
                await sleep(backoff)
                continue
            }
            backoff = 0
            if (s.empty) {
                if (once) break
                await sleep(POLL_MS)
            } else if (s.retry) {
                await sleep(POLL_MS)
            }
        } catch (err) {
            // เน็ตหลุด / Storage ไม่ตอบ: รอนานขึ้นเรื่อย ๆ สูงสุด 60 วิ แล้วลองใหม่
            backoff = Math.min(60000, backoff ? backoff * 2 : 5000)
            console.warn(`[Worker] อ่านคิวไม่สำเร็จ (${err.message}) ลองใหม่ใน ${backoff / 1000} วิ`)
            if (once) break
            await sleep(backoff)
        }
    }
    console.log(`[Worker] หยุดแล้ว · ประมวลผลรอบนี้ ${total} ภาพ`)
    vision.shutdown()
    await db.pool.end().catch(() => {})
    process.exit(0)
}

if (require.main === module) main().catch(err => { console.error('[Worker] error:', err.stack || err.message); process.exit(1) })

module.exports = { runBatch, acquireLock, releaseLock, isNetworkError, MAX_ATTEMPTS }
