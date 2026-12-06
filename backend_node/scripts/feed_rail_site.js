#!/usr/bin/env node
/**
 * ตรวจ/ปรับเส้นราวกั้นรางอาหารหน้างาน (อ่าน Storage อย่างเดียว ไม่แตะฐานข้อมูล)
 *
 *   node backend_node/scripts/feed_rail_site.js --latest                 เทียบภาพล่าสุดบน Storage กับภาพอ้างอิง
 *   node backend_node/scripts/feed_rail_site.js --image <jpg>            เทียบภาพในเครื่อง
 *   ... --rail 795,300,832,810                                           วาดเส้นที่วัดใหม่ (พิกเซลบนภาพกว้าง 1440) ไว้ตรวจด้วยตา
 *   ... --set-ref                                                        ตั้งภาพนี้เป็นภาพอ้างอิงใหม่ (ภาพเดิมสำรองไว้)
 *
 * --farm <id>   ไม่ใส่ = ฟาร์มเดียวที่มีใน app/config/feedRail.js
 * --out <jpg>   ภาพตรวจ (ค่าเริ่มต้น data/feed_rail_ref/check_<farm>.jpg): แดง = เส้นตามค่าตั้ง, เขียว = เส้นที่ระบบจะใช้, ฟ้า = --rail
 *
 * ขั้นตอนเมื่อกล้องขยับมาก (ระบบปิดเส้นราว): ดึงภาพล่าสุด -> วัดจุดบน/ล่างของราว -> ตรวจด้วย --rail -> แก้ค่าใน
 * app/config/feedRail.js ตามที่สคริปต์พิมพ์ -> --set-ref ด้วยภาพเดียวกัน -> รีสตาร์ต local_vision_worker.js
 */
const fs = require('fs')
const path = require('path')
const sharp = require('sharp')
const { parseArgs, getClient, BUCKET } = require('./lib/collectedStorage')
const { FEED_RAILS, feedRailFor } = require('../app/config/feedRail')
const align = require('../app/services/feedRailAlign')

const MEASURE_W = 1440   // พิกัด --rail วัดบนภาพย่อกว้าง 1440 (แบบเดียวกับที่วัดเส้นแรก)

const args = parseArgs(process.argv.slice(2))
const farms = Object.keys(FEED_RAILS)
const farmId = args.farm || (farms.length === 1 ? farms[0] : null)
if (!farmId || !feedRailFor(farmId)) {
    console.error(`ระบุ --farm (ฟาร์มที่มีเส้นราว: ${farms.join(', ')})`)
    process.exit(1)
}
if (!args.latest && !args.image) {
    console.error('ระบุ --latest หรือ --image <jpg>')
    process.exit(1)
}

const fetchLatest = async () => {
    const storage = getClient().storage.from(BUCKET)
    const meta = await storage.download(`${farmId}/latest.json`)
    if (meta.error) throw new Error(`อ่าน latest.json ไม่ได้: ${meta.error.message}`)
    const json = JSON.parse(await meta.data.text())
    const img = await storage.download(json.image_path || `${farmId}/latest.jpg`)
    if (img.error) throw new Error(`อ่านภาพล่าสุดไม่ได้: ${img.error.message}`)
    return { jpeg: Buffer.from(await img.data.arrayBuffer()), capturedAt: json.captured_at || json.capturedAt || null }
}

const line = (r, w, h, color, dash) =>
    `<line x1="${r.x1 * w}" y1="${r.y1 * h}" x2="${r.x2 * w}" y2="${r.y2 * h}" stroke="${color}" stroke-width="${Math.max(3, w / 400)}" ${dash ? `stroke-dasharray="${w / 80},${w / 120}"` : ''}/>`

;(async () => {
    const { jpeg, capturedAt } = args.latest ? await fetchLatest() : { jpeg: fs.readFileSync(path.resolve(args.image)), capturedAt: null }
    const { width: w, height: h } = await sharp(jpeg).metadata()
    const base = feedRailFor(farmId)
    console.log(`ฟาร์ม ${farmId} · ภาพ ${w}x${h}${capturedAt ? ` · ถ่าย ${capturedAt}` : ''}`)
    console.log(`เส้นตามค่าตั้ง (${base.x1}, ${base.y1}) -> (${base.x2}, ${base.y2})`)

    let used = base
    const refFile = align.refPath(farmId)
    if (!fs.existsSync(refFile)) {
        console.log(`ยังไม่มีภาพอ้างอิง (${refFile}) -> ระบบใช้เส้นตามค่าตั้งตรง ๆ`)
    } else {
        const est = await align.estimate(farmId, jpeg)
        const st = align.nextState(null, est, base, Date.now())
        if (st.status === 'unverified') {
            console.log(`เทียบกับภาพอ้างอิงไม่ได้: ${st.last_error} -> ระบบใช้สถานะล่าสุดที่เทียบได้ (หรือเส้นตามค่าตั้งถ้ายังไม่เคยเทียบได้)`)
        } else {
            const px = (v) => `${(v * MEASURE_W).toFixed(1)} px`
            console.log(`จุดตรงกัน ${st.inliers}/${st.matches} · กล้องเลื่อน x ${px(st.dx)} y ${px(st.dy)} (ที่กว้าง ${MEASURE_W}) หมุน ${st.rot_deg}° สเกล ${st.scale}`)
            if (st.status === 'moved') {
                used = null
                console.log(`=> ขยับเกิน (เลื่อน ${(st.shift * 100).toFixed(1)}% > ${align.LIMITS.shift * 100}%, หมุน > ${align.LIMITS.rotDeg}° หรือสเกล > ${align.LIMITS.scale * 100}%): ระบบปิดเส้นราว ต้องวัดเส้นใหม่`)
            } else {
                used = align.transformRail(base, st.m)
                console.log(`=> ระบบเลื่อนเส้นตาม: (${used.x1}, ${used.y1}) -> (${used.x2}, ${used.y2}) ปลายเส้นขยับ ${px(st.shift)}`)
            }
        }
    }

    let measured = null
    if (args.rail) {
        const v = String(args.rail).split(',').map(Number)
        if (v.length !== 4 || v.some(n => !Number.isFinite(n))) throw new Error('--rail ต้องเป็น x1,y1,x2,y2 (พิกเซลบนภาพกว้าง 1440)')
        const mh = MEASURE_W * h / w
        const r3 = (n) => Math.round(n * 1000) / 1000
        // จุดบนก่อนเสมอ (y1 < y2)
        const [a, b] = v[1] <= v[3] ? [[v[0], v[1]], [v[2], v[3]]] : [[v[2], v[3]], [v[0], v[1]]]
        measured = { x1: r3(a[0] / MEASURE_W), y1: r3(a[1] / mh), x2: r3(b[0] / MEASURE_W), y2: r3(b[1] / mh) }
        console.log(`\nเส้นที่วัดใหม่ (ฟ้า): ใส่ใน app/config/feedRail.js แล้ว --set-ref ด้วยภาพนี้\n    '${farmId}': { x1: ${measured.x1}, y1: ${measured.y1}, x2: ${measured.x2}, y2: ${measured.y2} }`)
    }

    const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${line(base, w, h, '#ff3030', true)}${used ? line(used, w, h, '#30ff60', false) : ''}${measured ? line(measured, w, h, '#30c0ff', false) : ''}</svg>`
    const out = path.resolve(args.out || path.join(path.dirname(refFile), `check_${farmId}.jpg`))
    fs.mkdirSync(path.dirname(out), { recursive: true })
    await sharp(jpeg).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 85 }).toFile(out)
    console.log(`\nภาพตรวจ: ${out}  (แดงประ = ค่าตั้ง, เขียว = ที่ระบบใช้${measured ? ', ฟ้า = ที่วัดใหม่' : ''})`)

    if (args['set-ref']) {
        fs.mkdirSync(path.dirname(refFile), { recursive: true })
        if (fs.existsSync(refFile)) {
            const backup = refFile.replace(/\.jpg$/, `.${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`)
            fs.renameSync(refFile, backup)
            console.log(`ภาพอ้างอิงเดิมสำรองไว้: ${backup}`)
        }
        fs.writeFileSync(refFile, jpeg)
        console.log(`ตั้งภาพอ้างอิงใหม่แล้ว: ${refFile}\n  เส้นใน app/config/feedRail.js ต้องวัดจากภาพนี้ · รีสตาร์ต local_vision_worker.js ให้โหลดภาพใหม่`)
    }
})().catch(err => { console.error(err.message); process.exit(1) })
