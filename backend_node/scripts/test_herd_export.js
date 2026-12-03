// ทดสอบส่งออก CSV ทั้งคอกรายภาพ (ฐานข้อมูลจำลอง): node backend_node/scripts/test_herd_export.js
const assert = require('assert')
const { buildHerdCsv, isDate } = require('../app/services/herdExport')

;(async () => {
    let captured
    const query = async (sql, p) => {
        captured = { sql, p }
        return {
            rows: [
                // มีทั้งยืน 1 + ดื่ม 1 + นอน 2 + กิน 0 = 4 ตัว -> ยืน (รวมดื่ม) = 2 (50%), นอน = 2 (50%), กิน = 0 (0%)
                { timestamp: new Date('2026-12-07T02:00:15Z'), total_cows_detected: 4, standing_count: 1, lying_count: 2, feeding_count: 0, drinking_count: 1, ai_confidence_avg: 0.8123, temperature_c: 30, humidity_pct: 70, sensor_gap_s: 4 },
                // ไม่เห็นวัว: ช่อง % ทั้ง 3 ท่าต้องว่าง ไม่ใช่ 0 · ไม่มีค่าเซ็นเซอร์ใกล้ ๆ: THI ว่าง
                { timestamp: new Date('2026-12-07T02:00:30Z'), total_cows_detected: 0, standing_count: 0, lying_count: 0, feeding_count: 0, drinking_count: 0, ai_confidence_avg: null, temperature_c: null, humidity_pct: null, sensor_gap_s: null }
            ]
        }
    }
    const out = await buildHerdCsv('11111111-1111-4111-8111-111111111111', '2026-12-07', query)
    assert.strictEqual(out.filename, 'herd_2026-12-07.csv')
    assert.strictEqual(out.rows, 2)
    // วันไทย 7 ธ.ค. = 6 ธ.ค. 17:00Z ถึง 7 ธ.ค. 17:00Z
    assert.deepStrictEqual(captured.p.slice(1), ['2026-12-06T17:00:00.000Z', '2026-12-07T17:00:00.000Z'])
    assert.ok(out.csv.startsWith('﻿#'), 'BOM + meta line for Excel')
    const lines = out.csv.trim().split('\n')
    assert.strictEqual(lines.length, 4)
    assert.ok(lines[0].includes('3 ท่าหลัก'), 'single # meta line explains 3 merged postures')
    assert.ok(lines[1].startsWith('เวลา (ไทย),วัวทั้งหมด,นอน,ยืน (รวมดื่ม),กิน,ยืน (โมเดลดิบ),ดื่ม (โมเดลดิบ)'), lines[1])
    assert.strictEqual(lines[2], '2026-12-07 09:00:15,4,2,2,0,1,1,50,50,0,0.812,30,70,81.4,4')
    assert.strictEqual(lines[3], '2026-12-07 09:00:30,0,0,0,0,0,0,,,,,,,,')
    // วันที่ผิด
    for (const bad of ['2026-02-30', '7/12/2026', '', undefined]) {
        await assert.rejects(buildHerdCsv('x', bad, query), e => e.status === 400)
    }
    assert.ok(isDate('2026-12-07'))
    console.log('herd_export_test: all passed')
})().catch(e => { console.error(e); process.exit(1) })
