#!/usr/bin/env node
/**
 * ส่งออกฐานข้อมูลเป็นไฟล์ CSV ตารางละไฟล์ (อ่านอย่างเดียว: ทุก query อยู่ใน transaction READ ONLY)
 * ใช้ย้ายข้อมูลไปวิเคราะห์หรือเทรนบนเครื่องอื่น เช่น Windows ที่มีการ์ดจอ โดยเครื่องนั้นไม่ต้องมีคีย์ฐานข้อมูล
 *
 *   node backend_node/scripts/export_database.js                         ทุกตาราง ทุกช่วงเวลา
 *   node backend_node/scripts/export_database.js --since 2026-12-06 --until 2026-12-07
 *   node backend_node/scripts/export_database.js --tables tb_sensor_readings,cctv_behavior_telemetry [--out <dir>]
 *
 * --since/--until เป็นเวลาไทย ("2026-12-07" = ทั้งวัน หรือ "2026-12-07 06:00") กรองเฉพาะตารางที่มีเวลา
 * ตารางอ้างอิง (ฟาร์ม อุปกรณ์ วัว กล้อง) ส่งออกทั้งหมดเสมอ
 * ปลายทางเริ่มต้น: backend/training_archive/db_export/<เวลาที่รัน>/ (อยู่ใน .gitignore)
 * ได้ <ตาราง>.csv (UTF-8 มี BOM, เวลาเป็น ISO UTC, jsonb เป็นข้อความ JSON) + manifest.json (จำนวนแถว ชนิดคอลัมน์)
 * + README.md (สำเนา docs/DB_EXPORT_GUIDE.md คู่มือสำหรับคนที่รับไฟล์ไปใช้)
 * ไม่ส่งออก: ตารางผู้ใช้/สมาชิกฟาร์ม และคอลัมน์คีย์ รหัสผ่าน URL กล้อง ที่อยู่ เบอร์โทร (ดู scripts/lib/dbExport.js)
 * ภาพจากโหมดเก็บภาพไม่อยู่ในฐานข้อมูล ใช้ scripts/download_collected.js แยก
 * ต้องมี backend_node/.env (DATABASE_URL)
 */
const fs = require('fs')
const path = require('path')
const { parseArgs, parseTime, readOnly } = require('./lib/reportCommon')
const { SKIP_TABLES, DROP_COLUMNS, TIME_COLUMN, keptColumns, csvLine } = require('./lib/dbExport')

const PAGE = 5000
const DEFAULT_ROOT = path.join(__dirname, '..', '..', 'backend', 'training_archive', 'db_export')

const thaiStamp = (d) => new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '_')

const dayOrTime = (value, now, endOfDay) => {
    if (!value || value === true) return null
    const s = String(value).trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const start = new Date(`${s}T00:00:00+07:00`)
        return endOfDay ? new Date(start.getTime() + 86400e3) : start
    }
    const d = parseTime(s, now)
    if (!d) throw new Error(`อ่านเวลา "${s}" ไม่ออก ใช้รูปแบบ 2026-12-07 หรือ "2026-12-07 06:00"`)
    return d
}

const main = async () => {
    const args = parseArgs(process.argv.slice(2))
    const now = new Date()
    const since = dayOrTime(args.since, now, false)
    const until = dayOrTime(args.until, now, true)
    const only = args.tables && args.tables !== true ? new Set(String(args.tables).split(',').map(s => s.trim())) : null
    const outDir = args.out && args.out !== true ? path.resolve(args.out) : path.join(DEFAULT_ROOT, thaiStamp(now))

    await readOnly(async (client) => {
        const { rows: tables } = await client.query(
            "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name")
        const names = tables.map(t => t.table_name).filter(t => !SKIP_TABLES.has(t) && (!only || only.has(t)))
        if (only) for (const t of only) if (!names.includes(t)) console.log(`ข้าม ${t}: ไม่มีตารางนี้หรือเป็นตารางที่ไม่ส่งออก`)
        if (!names.length) return console.log('ไม่มีตารางให้ส่งออก')
        fs.mkdirSync(outDir, { recursive: true })

        const manifest = {
            exported_at: now.toISOString(),
            since: since ? since.toISOString() : null,
            until: until ? until.toISOString() : null,
            timezone_note: 'เวลาในไฟล์เป็น UTC (+7 ชม. = เวลาไทย)',
            skipped_tables: [...SKIP_TABLES],
            tables: {}
        }
        for (const table of names) {
            const { rows: cols } = await client.query(
                "select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position", [table])
            const columns = keptColumns(table, cols.map(c => c.column_name))
            const timeCol = TIME_COLUMN[table]
            const where = []
            const params = []
            if (timeCol && since) { params.push(since); where.push(`"${timeCol}" >= $${params.length}`) }
            if (timeCol && until) { params.push(until); where.push(`"${timeCol}" < $${params.length}`) }
            const order = timeCol ? `"${timeCol}", ctid` : 'ctid'
            const select = `select ${columns.map(c => `"${c}"`).join(', ')} from public."${table}"` +
                `${where.length ? ` where ${where.join(' and ')}` : ''} order by ${order}`

            const fd = fs.openSync(path.join(outDir, `${table}.csv`), 'w')
            fs.writeSync(fd, '﻿' + columns.join(',') + '\n')
            let count = 0
            for (let offset = 0; ; offset += PAGE) {
                const { rows } = await client.query(`${select} limit ${PAGE} offset ${offset}`, params)
                if (rows.length) fs.writeSync(fd, rows.map(r => csvLine(columns, r)).join('\n') + '\n')
                count += rows.length
                if (rows.length < PAGE) break
            }
            fs.closeSync(fd)
            manifest.tables[table] = {
                rows: count,
                filtered_by: timeCol && (since || until) ? timeCol : null,
                dropped_columns: (DROP_COLUMNS[table] || []).filter(c => cols.some(x => x.column_name === c)),
                columns: cols.filter(c => columns.includes(c.column_name)).map(c => ({ name: c.column_name, type: c.data_type }))
            }
            console.log(`${table.padEnd(30)} ${String(count).padStart(7)} แถว`)
        }
        fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
        fs.copyFileSync(path.join(__dirname, '..', '..', 'docs', 'DB_EXPORT_GUIDE.md'), path.join(outDir, 'README.md'))
        console.log(`\nบันทึกที่ ${outDir}`)
        console.log(`ไม่ส่งออก: ${[...SKIP_TABLES].join(', ')} และคอลัมน์คีย์/รหัสผ่าน/ที่อยู่ (ดู manifest.json)`)
    })
}

main().catch((err) => { console.error(err.message); process.exit(1) })
