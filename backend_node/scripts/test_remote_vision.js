// ทดสอบโหมด YOLO นอก server (VISION_MODE=remote): node backend_node/scripts/test_remote_vision.js
// - ชื่อไฟล์คิว: แปลงไป-กลับได้ เรียงตามเวลาถ่าย ปฏิเสธค่าผิด
// - POST /api/camera/snapshot: เก็บภาพเข้าคิว ตอบ 202 ไม่เรียก YOLO, Storage ล้ม = 503 + บันทึก busy
// - processQueued: ตัดสินโหมดเก็บทุกภาพจากเวลาที่ได้รับ, telemetry ใช้เวลาถ่าย, end_to_end รวมเวลารอคิว
// - worker (runBatch): ทำตามลำดับเวลา ลบเมื่อเสร็จ, พลาด = ลองใหม่โดยไม่ข้ามภาพ, พลาด 3 ครั้ง = ย้ายไป pending-failed/
// - เน็ต/ฐานข้อมูลล่ม: ไม่นับเป็นภาพเสีย ไม่ย้ายไป failed · ภาพที่มีผลแล้วไม่ประมวลผลซ้ำ
// - worker 2 ตัวพร้อมกัน: จองภาพก่อน ภาพละ 1 ครั้งเท่านั้น · ไฟล์ล็อกกันเปิดซ้ำบนเครื่องเดียว · คืนภาพที่ค้างใน processing/
// ฐานข้อมูล / Storage / YOLO จำลองทั้งหมด (ไม่ต่อของจริง)
const assert = require('assert')
const path = require('path')
process.env.VISION_MODE = 'remote'

const FARM = '11111111-1111-4111-8111-111111111111'
const DEV = '22222222-2222-4222-8222-222222222222'
const state = { interval: 15, collectUntil: null, telemetry: [], frames: [], detectCalls: 0, collectSaves: 0 }

const stub = (rel, exports) => {
    const p = require.resolve(path.resolve(__dirname, rel))
    require.cache[p] = { id: p, filename: p, loaded: true, exports }
}
stub('../app/config/db', {
    query: async (sql, p = []) => {
        if (sql.includes("to_jsonb(d)->>'camera_interval_sec'") && state.settingsDown) throw Object.assign(new Error('Connection terminated due to connection timeout'), { code: 'ETIMEDOUT' })
        if (sql.includes("to_jsonb(d)->>'camera_interval_sec'")) return { rows: [{ s: state.interval, collect_until: state.collectUntil }] }
        if (sql.includes('SELECT 1 FROM cctv_behavior_telemetry')) {
            if (state.dbDown) throw Object.assign(new Error('getaddrinfo ENOTFOUND aws-0-ap-southeast-2.pooler.supabase.com'), { code: 'ENOTFOUND' })
            return { rows: state.telemetry.some(t => t[1] === p[0] && t[2] === p[1]) ? [{ '?column?': 1 }] : [] }
        }
        if (sql.includes('INSERT INTO cctv_behavior_telemetry')) { state.telemetry.push(p); return { rows: [{ id: state.telemetry.length }] } }
        if (sql.includes('INSERT INTO tb_camera_frames')) { state.frames.push(p); return { rows: [] } }
        if (sql.includes('FROM cctv_cameras') || sql.includes('tb_cow_tracking_targets') || sql.includes('detections')) return { rows: [] }
        throw new Error('unexpected query: ' + sql.slice(0, 80))
    },
    pool: { on() {}, end: async () => {} }
})
stub('../app/middleware/deviceAuthMiddleware', {
    verifyDeviceKey: (req, res, next) => { req.device = { id: DEV, farmId: FARM, serial: 'BOX-1' }; next() },
    hashDeviceKey: () => '', generateDeviceKey: () => ''
})
stub('../app/services/visionService', {
    canAccept: () => true,
    detect: async () => {
        state.detectCalls++
        const zero = { standing: 0, lying: 0, feeding: 0, drinking: 0 }
        return { boxes: [], detections: [], counts: { ...zero, lying: 1 }, pct: zero, total: 1, cci: 50, confidence_avg: 0.9, timing_ms: { total: 5 } }
    },
    IMGSZ: 480, status: () => ({ ready: false })
})
stub('../app/services/cameraSamples', {
    maybeSaveSample: async () => {}, saveLatest: async () => {}, buildSampleJson: () => ({}), buildCollectJson: () => ({}),
    saveCollectedImage: async () => { state.collectSaves++; if (state.collectFail) return { saved: false, reason: state.collectFail.message, error: state.collectFail }; return { saved: true } }, saveCollectedResult: async () => ({ saved: true })
})
stub('../app/services/cowIdAssign', { assignBoxIds: async () => {} })
stub('../app/services/cowTargetTracker', { onSnapshot: async () => {} })

// Storage ปลอม: เก็บไฟล์ใน Map ตาม path
const files = new Map()
const fake = { fail: false }
const storage = {
    storage: {
        from: () => ({
            upload: async (p, body) => { if (fake.fail) return { error: { message: 'storage down' } }; files.set(p, Buffer.from(body)); return { error: null } },
            list: async (prefix, { limit }) => ({
                data: [...files.keys()].filter(k => k.startsWith(prefix + '/')).map(k => ({ name: k.slice(prefix.length + 1) }))
                    .concat([{ name: '.emptyFolderPlaceholder' }]).sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit),
                error: null
            }),
            download: async (p) => files.has(p) ? { data: new Blob([files.get(p)]), error: null } : { data: null, error: { message: 'not found' } },
            remove: async (ps) => { ps.forEach(p => files.delete(p)); return { error: null } },
            move: async (a, b) => { if (!files.has(a)) return { error: { message: 'Object not found' } }; files.set(b, files.get(a)); files.delete(a); return { error: null } }
        })
    }
}
const queue = require('../app/services/visionQueue')
queue._setClient(storage)
const { runBatch, acquireLock, releaseLock, isNetworkError, MAX_ATTEMPTS } = require('./local_vision_worker')

;(async () => {
    // ---- ชื่อไฟล์คิว ----
    const meta = { capturedAt: new Date('2026-12-06T02:00:15Z'), farmId: FARM, deviceId: DEV, receivedAt: new Date('2026-12-06T02:00:18.250Z') }
    const name = queue.queueName(meta)
    assert.ok(/^\d{10}_/.test(name) && name.endsWith('.jpg'), name)
    const back = queue.parseQueueName(name)
    assert.strictEqual(back.farmId, FARM); assert.strictEqual(back.deviceId, DEV)
    assert.strictEqual(back.capturedAt.getTime(), meta.capturedAt.getTime())
    assert.strictEqual(back.receivedAt.getTime(), meta.receivedAt.getTime())
    const earlier = queue.queueName({ ...meta, capturedAt: new Date('2026-12-06T01:59:59Z') })
    assert.ok(earlier < name, 'sort by captured time')
    assert.strictEqual(queue.parseQueueName('.emptyFolderPlaceholder'), null)
    assert.throws(() => queue.queueName({ ...meta, farmId: 'a/b' }))
    assert.throws(() => queue.queueName({ ...meta, capturedAt: 'x' }))

    // ---- route: เก็บเข้าคิว ไม่รัน YOLO ----
    const express = require('express')
    const app = express()
    app.use('/api/camera', require('../app/routes/camera'))
    const camera = require('../app/routes/camera')
    const server = app.listen(0)
    await new Promise(r => server.once('listening', r))
    const base = `http://127.0.0.1:${server.address().port}/api/camera`
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9])
    const now = Math.floor(Date.now() / 1000)
    const shot = async (at) => {
        const r = await fetch(`${base}/snapshot`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Captured-At': String(at) }, body: JPEG })
        return { status: r.status, body: await r.json() }
    }
    try {
        let s = await shot(now - 30)
        assert.strictEqual(s.status, 202); assert.strictEqual(s.body.queued, true); assert.strictEqual(s.body.next_interval_sec, 15)
        await shot(now - 45)  // ภาพที่ถ่ายก่อน แต่มาถึงทีหลัง (ส่งย้อนหลัง)
        assert.strictEqual(state.detectCalls, 0, 'no YOLO on server in remote mode')
        assert.strictEqual(files.size, 2)
        const stored = [...files.entries()][0]
        assert.ok(stored[0].startsWith('pending/')); assert.deepStrictEqual(stored[1], JPEG)
        await new Promise(r => setTimeout(r, 20))
        assert.strictEqual(state.frames.filter(f => f[5] === 'accepted').length, 2)

        // Storage ล้ม: 503 ให้กล่องข้ามภาพนี้ + นับเป็น busy ในรายงาน
        fake.fail = true
        s = await shot(now - 10)
        assert.strictEqual(s.status, 503); assert.strictEqual(s.body.next_interval_sec, 15)
        await new Promise(r => setTimeout(r, 20))
        assert.strictEqual(state.frames.filter(f => f[5] === 'busy').length, 1)
        fake.fail = false

        const st = await (await fetch(`${base}/status`)).json()
        assert.strictEqual(st.mode, 'remote'); assert.strictEqual(st.pending, 2)

        // ---- worker: ภาพเก่าก่อน, ลบเมื่อเสร็จ ----
        const done = []
        const attempts = new Map()
        const logs = []
        const proc = async (m, jpeg) => { done.push(m.capturedAt.getTime()); return camera._processQueued(m, jpeg) }
        let r = await runBatch({ queue, processQueued: proc, attempts, log: (x) => logs.push(x) })
        assert.strictEqual(r.done, 2); assert.strictEqual(files.size, 0)
        assert.deepStrictEqual(done, [(now - 45) * 1000, (now - 30) * 1000], 'oldest capture first')
        assert.strictEqual(state.detectCalls, 2)
        // telemetry ใช้เวลาถ่าย ไม่ใช่เวลาประมวลผล
        assert.strictEqual(state.telemetry[0][2], new Date((now - 45) * 1000).toISOString())
        assert.ok((await runBatch({ queue, processQueued: proc, attempts })).empty)

        // โหมดเก็บทุกภาพ: ตัดสินจากเวลาที่ server ได้รับ (เปิดอยู่ตอนรับ แม้ปิดไปแล้วตอน worker ทำ)
        state.collectUntil = new Date(Date.now() + 60000).toISOString()
        await shot(now - 5)
        state.collectUntil = new Date(Date.now() - 1000).toISOString()
        // ปิดไปแล้ว แต่ received_at ในชื่อไฟล์อยู่ก่อนเวลาปิด -> ยังเก็บ
        const [pend] = await queue.listPending()
        state.collectUntil = new Date(pend.receivedAt.getTime() + 1000).toISOString()
        await runBatch({ queue, processQueued: camera._processQueued, attempts })
        assert.strictEqual(state.collectSaves, 1, 'collect decided by received time')
        state.collectUntil = null

        // ---- โหมดเก็บภาพ: อัปโหลดภาพเข้า dataset ไม่สำเร็จ = ไม่บันทึกผล ไม่ลบภาพออกจากคิว (6 ธ.ค.) ----
        state.collectUntil = new Date(Date.now() + 600000).toISOString()
        const rowsBefore = state.telemetry.length
        await shot(now - 33)
        // เน็ต 4G สะดุด: storage-js ห่อ TimeoutError ของ fetchWithTimeout ไว้ใน originalError
        state.collectFail = Object.assign(new Error('storage request timeout after 30000 ms'), { name: 'StorageUnknownError', originalError: Object.assign(new Error('x'), { name: 'TimeoutError' }) })
        r = await runBatch({ queue, processQueued: camera._processQueued, attempts, log: () => {} })
        assert.ok(r.offline, 'collect timeout = offline'); assert.strictEqual(r.done, 0)
        assert.strictEqual((await queue.listPending()).length, 1, 'image kept in queue')
        assert.strictEqual(state.telemetry.length, rowsBefore, 'no telemetry before collect image saved')
        state.collectFail = new Error('Bucket not found')   // error อื่น: นับครั้ง (ครบ 3 ครั้งไป pending-failed/ ภาพไม่หาย)
        r = await runBatch({ queue, processQueued: camera._processQueued, attempts, log: () => {} })
        assert.strictEqual(r.retry, 1); assert.strictEqual((await queue.listPending()).length, 1)
        state.collectFail = null
        r = await runBatch({ queue, processQueued: camera._processQueued, attempts, log: () => {} })
        assert.strictEqual(r.done, 1); assert.strictEqual(state.telemetry.length, rowsBefore + 1)
        // อ่านค่าโหมดเก็บภาพไม่ได้: ไม่เดาว่าปิด คืนภาพเข้าคิว
        await shot(now - 34)
        state.settingsDown = true
        r = await runBatch({ queue, processQueued: camera._processQueued, attempts, log: () => {} })
        assert.ok(r.offline); assert.strictEqual((await queue.listPending()).length, 1)
        state.settingsDown = false
        r = await runBatch({ queue, processQueued: camera._processQueued, attempts, log: () => {} })
        assert.strictEqual(r.done, 1)
        state.collectUntil = null

        // ---- พลาด: ลองใหม่โดยไม่ข้ามไปภาพใหม่กว่า, ครบ 3 ครั้ง = ย้ายไป failed ----
        await shot(now - 20); await shot(now - 19)
        let calls = 0
        const bad = async (m) => { calls++; if (m.capturedAt.getTime() === (now - 20) * 1000) throw new Error('db down') }
        for (let i = 1; i < MAX_ATTEMPTS; i++) {
            r = await runBatch({ queue, processQueued: bad, attempts, log: () => {} })
            assert.strictEqual(r.retry, 1); assert.strictEqual(r.done, 0, 'did not skip ahead')
        }
        r = await runBatch({ queue, processQueued: bad, attempts, log: () => {} })
        assert.strictEqual(r.failed, 1); assert.strictEqual(r.done, 1)
        assert.ok([...files.keys()].some(k => k.startsWith('pending-failed/')), 'moved to failed')
        assert.strictEqual((await queue.listPending()).length, 0)
        assert.strictEqual(calls, MAX_ATTEMPTS + 1)

        // ---- เน็ตมหาวิทยาลัยบล็อก DNS ฐานข้อมูล (30 พ.ย.): รอ ไม่ย้ายภาพไป failed ไม่ว่าจะลองกี่รอบ ----
        await shot(now - 40)
        state.dbDown = true
        for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
            r = await runBatch({ queue, processQueued: camera._processQueued, attempts, log: () => {} })
            assert.ok(r.offline, 'offline flagged'); assert.strictEqual(r.failed, 0)
        }
        assert.strictEqual((await queue.listPending()).length, 1, 'image back in queue')
        assert.ok(![...files.keys()].some(k => k.startsWith('pending-failed/') && k.includes(String(now - 40).padStart(10, '0'))), 'not moved to failed')
        state.dbDown = false
        r = await runBatch({ queue, processQueued: camera._processQueued, attempts, log: () => {} })
        assert.strictEqual(r.done, 1)
        assert.ok(isNetworkError(Object.assign(new Error('x'), { cause: { code: 'ECONNRESET' } })))
        assert.ok(isNetworkError(new Error('fetch failed')))
        assert.ok(!isNetworkError(new Error('unexpected channels 4')))

        // ---- ภาพเดิมกลับมาในคิวทั้งที่มีผลแล้ว: ไม่บันทึกซ้ำ ----
        const rows = state.telemetry.length
        const calls0 = state.detectCalls
        files.set(`pending/${queue.queueName({ capturedAt: new Date((now - 40) * 1000), farmId: FARM, deviceId: DEV, receivedAt: new Date() })}`, JPEG)
        r = await runBatch({ queue, processQueued: camera._processQueued, attempts, log: () => {} })
        assert.strictEqual(r.done, 1); assert.strictEqual(state.telemetry.length, rows, 'no duplicate row'); assert.strictEqual(state.detectCalls, calls0, 'no YOLO rerun')

        // ---- worker 2 ตัวพร้อมกัน (29 พ.ย. เผลอเปิดซ้อน ภาพเดียวได้ 2 แถว): ภาพละ 1 ครั้ง ----
        for (let i = 0; i < 6; i++) await shot(now - 60 + i)
        const seen = []
        const slow = async (m) => { seen.push(m.name); await new Promise(r => setTimeout(r, 5)) }
        const [a, b] = await Promise.all([
            runBatch({ queue, processQueued: slow, attempts: new Map(), log: () => {} }),
            runBatch({ queue, processQueued: slow, attempts: new Map(), log: () => {} })
        ])
        assert.strictEqual(a.done + b.done, 6, `processed ${a.done}+${b.done}`)
        assert.strictEqual(new Set(seen).size, seen.length, 'no image processed twice')
        assert.ok(a.skipped + b.skipped >= 6 - 0, 'other worker skipped claimed images')
        assert.strictEqual([...files.keys()].filter(k => k.startsWith('pending/') || k.startsWith('processing/')).length, 0)

        // ภาพค้างใน processing/ (worker ตายกลางทาง): เก่ากว่า 10 นาทีถูกคืนเข้าคิว ภาพใหม่ไม่แตะ
        const oldName = queue.queueName({ capturedAt: new Date(Date.now() - 3600e3), farmId: FARM, deviceId: DEV, receivedAt: new Date(Date.now() - 3600e3) })
        const newName = queue.queueName({ capturedAt: new Date(), farmId: FARM, deviceId: DEV, receivedAt: new Date() })
        files.set(`processing/${oldName}`, JPEG); files.set(`processing/${newName}`, JPEG)
        assert.strictEqual(await queue.recoverStale(), 1)
        assert.ok(files.has(`pending/${oldName}`) && files.has(`processing/${newName}`))
        files.delete(`pending/${oldName}`); files.delete(`processing/${newName}`)

        // ---- socket ค้างหลังพับฝา/เน็ตสะดุด: ติด itemTimeoutMs -> นับเป็น offline คืนเข้าคิวไม่นับครั้งเสีย แต่ vision timeout ยังนับครั้งเสีย ----
        assert.strictEqual(isNetworkError(Object.assign(new Error('Query read timeout'), { name: 'Error' })), true)
        assert.strictEqual(isNetworkError(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })), true)
        assert.strictEqual(isNetworkError(new Error('vision timeout after 120000 ms')), false, 'YOLO timeout ต้องยังนับครั้งเสีย')
        const hangName = queue.queueName({ capturedAt: new Date((now - 120) * 1000), farmId: FARM, deviceId: DEV, receivedAt: new Date() })
        files.set(`pending/${hangName}`, JPEG)
        const hangAttempts = new Map()
        const hangRes = await runBatch({
            queue,
            processQueued: () => new Promise(() => {}),  // จำลอง socket ค้างไม่ตอบเลย
            attempts: hangAttempts,
            log: () => {},
            itemTimeoutMs: 40
        })
        assert.strictEqual(hangRes.offline, true, 'timeout ต้องนับเป็น offline ไม่ค้างเงียบ')
        assert.strictEqual(hangRes.failed, 0)
        assert.strictEqual(hangAttempts.size, 0, 'ไม่นับครั้งเสียเมื่อติด network/sleep timeout')
        assert.ok(files.has(`pending/${hangName}`), 'คืนภาพกลับ pending/ แล้ว')
        const okAfterHang = await runBatch({ queue, processQueued: async () => ({}), attempts: hangAttempts, log: () => {}, itemTimeoutMs: 500 })
        assert.strictEqual(okAfterHang.done, 1, 'รอบถัดไปดึงภาพเดิมมาทำต่อจนจบได้')

        // ไฟล์ล็อก: PID ที่ยังมีชีวิต = ไม่ให้เปิดซ้ำ, PID ที่ตายแล้ว = เปิดได้
        const os = require('os'), fsx = require('fs')
        const lock = path.join(os.tmpdir(), `cowcare_test_lock_${process.pid}`)
        fsx.writeFileSync(lock, String(process.ppid))  // process แม่ยังมีชีวิต
        assert.strictEqual(acquireLock(lock), process.ppid)
        fsx.writeFileSync(lock, '999999')               // PID ที่ไม่มีอยู่
        assert.strictEqual(acquireLock(lock), 0)
        assert.strictEqual(fsx.readFileSync(lock, 'utf8'), String(process.pid))
        releaseLock(lock); assert.ok(!fsx.existsSync(lock))

        // ไม่ได้ตั้ง VISION_MODE = แบบเดิม (YOLO บน server)
        process.env.VISION_MODE = ''
        const before = state.detectCalls
        s = await shot(now - 2)
        assert.strictEqual(s.status, 202); assert.ok(!s.body.queued)
        await new Promise(r => setTimeout(r, 50))
        assert.strictEqual(state.detectCalls, before + 1)

        console.log('remote_vision_test: all passed')
    } catch (e) {
        console.error(e); process.exitCode = 1
    } finally {
        server.close()
        setTimeout(() => process.exit(), 100)
    }
})()
