/**
 * ส่งออกผล YOLO ทั้งคอกรายภาพ 1 วัน (เวลาไทย) เป็น CSV เปิดด้วย Excel ได้
 * ใช้วันเก็บข้อมูลที่ฟาร์ม: ไม่ต้องจดจำนวนวัวแต่ละท่าเอง (30 พ.ย. ผู้ใช้ขอ)
 *
 * 1 แถว = 1 ภาพ: เวลาถ่าย, จำนวนวัว (ยืน/นอน/กิน/ดื่ม), % นอน (ว่าง = ภาพไม่เห็นวัว ไม่ใช่ 0%),
 * ความมั่นใจเฉลี่ย, อุณหภูมิ/ความชื้น/THI จากค่าเซ็นเซอร์ของฟาร์มที่ใกล้เวลาภาพที่สุด (ไม่เกิน ±60 วินาที)
 */
const db = require('../config/db')
const { calcThi } = require('./heatStress')

const dayWindow = (date) => {
    const from = new Date(`${date}T00:00:00+07:00`)
    return { from, to: new Date(from.getTime() + 24 * 3600e3) }
}
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(dayWindow(s).from.getTime()) &&
    new Date(dayWindow(s).from.getTime() + 7 * 3600e3).toISOString().slice(0, 10) === s

const csvCell = (v) => {
    if (v === null || v === undefined) return ''
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
const bkkText = (d) => {
    const s = new Date(new Date(d).getTime() + 7 * 3600e3).toISOString()
    return `${s.slice(0, 10)} ${s.slice(11, 19)}`
}
const num = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? null : Number(Number(v).toFixed(d)))

const HEADER = [
    'เวลา (ไทย)', 'วัวทั้งหมด',
    'นอน', 'ยืน (รวมดื่ม)', 'กิน',
    'ยืน (โมเดลดิบ)', 'ดื่ม (โมเดลดิบ)',
    '% นอน (ว่าง = ไม่เห็นวัว)', '% ยืนรวมดื่ม (ว่าง = ไม่เห็นวัว)', '% กิน (ว่าง = ไม่เห็นวัว)',
    'ความมั่นใจเฉลี่ย', 'อุณหภูมิ (°C)', 'ความชื้น (%RH)', 'THI', 'ค่าเซ็นเซอร์ห่างจากภาพ (วินาที)'
]

// คืน { filename, csv, rows } หรือ throw Error ที่มี .status = 400 ถ้าวันที่ผิด
const buildHerdCsv = async (farmId, date, query = db.query) => {
    if (!isDate(date)) throw Object.assign(new Error('วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD'), { status: 400 })
    const { from, to } = dayWindow(date)
    const { rows } = await query(
        `SELECT t."timestamp", t.total_cows_detected, t.standing_count, t.lying_count, t.feeding_count, t.drinking_count,
                t.ai_confidence_avg, s.temperature_c, s.humidity_pct,
                EXTRACT(EPOCH FROM (s.recorded_at - t."timestamp"))::int AS sensor_gap_s
         FROM cctv_behavior_telemetry t
         LEFT JOIN LATERAL (
             SELECT sr.temperature_c, sr.humidity_pct, sr.recorded_at
             FROM tb_sensor_readings sr
             WHERE sr.id_farms = t.farm_id
               AND sr.recorded_at BETWEEN t."timestamp" - INTERVAL '60 seconds' AND t."timestamp" + INTERVAL '60 seconds'
             ORDER BY ABS(EXTRACT(EPOCH FROM (sr.recorded_at - t."timestamp")))
             LIMIT 1
         ) s ON true
         WHERE t.farm_id = $1 AND t.is_simulation = false AND t."timestamp" >= $2 AND t."timestamp" < $3
         ORDER BY t."timestamp"`,
        [farmId, from.toISOString(), to.toISOString()]
    )
    const lines = rows.map(r => {
        const total = Number(r.total_cows_detected) || 0
        const lying = Number(r.lying_count) || 0
        const standingRaw = Number(r.standing_count) || 0
        const drinkingRaw = Number(r.drinking_count) || 0
        const standingMerged = standingRaw + drinkingRaw
        const feeding = Number(r.feeding_count) || 0
        const lyingPct = total > 0 ? num((lying / total) * 100) : null
        const standingMergedPct = total > 0 ? num((standingMerged / total) * 100) : null
        const feedingPct = total > 0 ? num((feeding / total) * 100) : null
        return [
            bkkText(r.timestamp), total,
            lying, standingMerged, feeding,
            standingRaw, drinkingRaw,
            lyingPct, standingMergedPct, feedingPct,
            num(r.ai_confidence_avg, 3), num(r.temperature_c), num(r.humidity_pct),
            r.temperature_c == null ? null : calcThi(r.temperature_c, r.humidity_pct), r.sensor_gap_s
        ]
    })
    const meta = `# CowCare AI ผล YOLO ทั้งคอกรายภาพ วันที่ ${date} (เวลาไทย) · ${rows.length} ภาพ · 3 ท่าหลักรวมดื่มเข้ากับยืนตรงตามเกณฑ์เปเปอร์ (เก็บค่าดิบแยกไว้ในคอลัมน์โมเดลดิบ) · THI สูตร NRC จากค่าเซ็นเซอร์ที่ใกล้เวลาภาพที่สุด (ไม่เกิน 60 วินาที)`
    const csv = '﻿' + [meta, HEADER.join(','), ...lines.map(r => r.map(csvCell).join(','))].join('\n') + '\n'
    return { filename: `herd_${date}.csv`, csv, rows: rows.length }
}

module.exports = { buildHerdCsv, isDate }
