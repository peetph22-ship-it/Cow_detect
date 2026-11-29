/**
 * วัดความเร็วและ RAM ของ YOLO (visionService ชุดเดียวกับ server/worker) บนเครื่องที่รัน
 * ไม่ต่อฐานข้อมูลหรือ Storage ใช้โมเดลใน backend_node/app/weights
 *
 *   node backend_node/scripts/bench_vision.js <ภาพ.jpg> [จำนวนรอบ=100]
 *   VISION_THREADS=4 node backend_node/scripts/bench_vision.js <ภาพ.jpg> 100
 *
 * พิมพ์: เวลาต่อภาพ (ไม่นับภาพแรกที่โหลดโมเดล) มัธยฐาน/p90 และ RAM ของทั้ง process (สูงสุด/ตอนจบ)
 * วัด 29 พ.ย. 2569 (MacBook Air M2 16 GB, 100 รอบ): 1 thread มัธยฐาน 0.446 วิ/ภาพ (RAM สูงสุด 388 MB), 4 thread 0.144 วิ/ภาพ (414 MB)
 * บน Linux 0.5 CPU (Docker แทน Render) 1 thread ~1.0 วิ/ภาพ, RAM สูงสุด ~430 MB ก่อนนับงานอื่นของ server
 */
const fs = require('fs')
const path = require('path')
const [imgArg, nArg] = process.argv.slice(2)
const img = imgArg && path.resolve(imgArg)
process.chdir(path.join(__dirname, '..'))
if (!img || !fs.existsSync(img)) {
    console.error('Usage: node backend_node/scripts/bench_vision.js <image.jpg> [runs=100]')
    process.exit(1)
}
const N = Math.max(2, parseInt(nArg || '100', 10) || 100)
const vision = require('../app/services/visionService')
const mb = () => Math.round(process.memoryUsage().rss / 1048576)
const q = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))] }

;(async () => {
    const jpeg = fs.readFileSync(img)
    const times = []
    let peak = mb()
    const first = Date.now()
    await vision.detect(jpeg)
    const firstMs = Date.now() - first
    for (let i = 1; i < N; i++) {
        const t = Date.now()
        await vision.detect(jpeg)
        times.push(Date.now() - t)
        peak = Math.max(peak, mb())
    }
    console.log(JSON.stringify({
        threads: Number(process.env.VISION_THREADS || 1),
        runs: N,
        first_image_ms: firstMs,
        median_ms: q(times, 0.5),
        p90_ms: q(times, 0.9),
        rss_peak_mb: peak,
        rss_end_mb: mb(),
        platform: `${process.platform}-${process.arch}`,
        node: process.version
    }, null, 2))
    vision.shutdown()
    process.exit(0)
})().catch(err => { console.error(err.message); process.exit(1) })
