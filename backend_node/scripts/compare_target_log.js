#!/usr/bin/env node
/**
 * เทียบบันทึกพฤติกรรมวัวเป้าหมายที่คนจด กับผลตัวติดตามในฐานข้อมูล (อ่านอย่างเดียว)
 *
 *   node backend_node/scripts/compare_target_log.js --tag TH-102 \
 *     --log docs/field_data/2026-12-07_TH-102_log.csv --windows docs/field_data/2026-12-07_TH-102_windows.csv
 *   ... --before 60 --after 120   ช่วงผลระบบรอบจุดบันทึก (วินาที, ค่าเริ่มต้น 60 / 120)
 *   ... --method <ชื่อ>           เลือกผลของวิธีเดียว (เช่นเทียบ v1 กับ v2 ที่รันออฟไลน์)
 *   ... --json out.json
 * เวลาในไฟล์ = เวลาไทย "YYYY-MM-DD HH:MM[:SS]"
 */
const fs = require('fs')
const { parseArgs, parseTime, fmtTime, readOnly } = require('./lib/reportCommon')
const { compareTargetLog } = require('../app/services/targetLogAgreement')

const readCsv = (file) => {
    const lines = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'))
    const head = lines[0].split(',').map(h => h.trim())
    return lines.slice(1).map(l => Object.fromEntries(l.split(',').map((v, i) => [head[i], v.trim()])))
}
const toMs = (s, file) => {
    const t = parseTime(s, new Date())
    if (!t || !/\d{4}-\d{2}-\d{2}/.test(s)) throw new Error(`${file}: เวลาไม่ถูกต้อง "${s}"`)
    return t.getTime()
}

const main = async () => {
    const a = parseArgs(process.argv.slice(2))
    if (!a.tag || !a.log || a.log === true) {
        console.log('ใช้: node backend_node/scripts/compare_target_log.js --tag <tag> --log <CSV บันทึก> [--windows <CSV ช่วงผิดตัว>] [--before 60] [--after 120] [--method m] [--json out.json]')
        process.exitCode = 1
        return
    }
    const log = readCsv(a.log).map(r => ({ t: toMs(r.time, a.log), behavior: r.behavior })).sort((x, y) => x.t - y.t)
    const windows = a.windows && a.windows !== true
        ? readCsv(a.windows).map(r => ({ start: toMs(r.start, a.windows), end: toMs(r.end, a.windows), kind: r.kind, reason: r.reason }))
        : []
    const from = new Date(log[0].t - 3600000), to = new Date(log.at(-1).t + 3600000)
    const obs = await readOnly(async (client) => {
        const params = [a.tag, from, to]
        let sql = `SELECT o.observed_at, o.behavior, o.method FROM tb_cow_behavior_observations o
                   JOIN tb_cows c ON c.id_cows = o.id_cows
                   WHERE c.tag_id = $1 AND o.observed_at >= $2 AND o.observed_at < $3`
        if (a.method && a.method !== true) { params.push(a.method); sql += ' AND o.method = $4' }
        return (await client.query(sql + ' ORDER BY o.observed_at', params)).rows
    })
    const observations = obs.map(o => ({ t: new Date(o.observed_at).getTime(), behavior: o.behavior }))
    const r = compareTargetLog(log, observations, windows, { beforeMs: Number(a.before || 60) * 1000, afterMs: Number(a.after || 120) * 1000 })
    console.log(`วัว ${a.tag} · ผลระบบ ${observations.length} จุด · บันทึก ${log.length} จุด`)
    for (const row of r.rows) console.log(`${fmtTime(new Date(row.t))}  จด=${row.logged.padEnd(11)} ระบบ=${String(row.system).padEnd(9)} ${row.status}  ${JSON.stringify(row.counts)}`)
    const s = r.summary
    console.log(`\nตรง ${s.agree}/${s.agree + s.disagree}${s.agreement === null ? '' : ` (${(s.agreement * 100).toFixed(1)}%)`} · ตัดออก (ผิดตัว) ${s.excluded} · ไม่แน่ใจตัว ${s.uncertain} (ระบบตอบตรงอยู่ดี ${s.uncertain_agree}) · ไม่มีข้อมูล ${s.no_data}`)
    console.log('แยกตามท่า:', JSON.stringify(s.byBehavior))
    if (a.json && a.json !== true) fs.writeFileSync(a.json, JSON.stringify({ args: a, ...r }, null, 2))
}

main().catch((err) => { console.error(err.message); process.exitCode = 1 })
