/**
 * ส่วนที่ไม่ต่อฐานข้อมูลของ scripts/export_database.js (แยกไว้ให้ test ได้)
 */

// ไม่ส่งออกทั้งตาราง: บัญชีผู้ใช้ (อีเมล รหัสผ่านแบบ hash เบอร์โทร) และรายชื่อสมาชิกฟาร์ม
const SKIP_TABLES = new Set(['tb_users', 'tb_farm_members'])

// คอลัมน์ที่ตัดออก: คีย์ รหัสผ่าน URL กล้องที่อาจมีรหัส และข้อมูลติดต่อหรือที่อยู่
const DROP_COLUMNS = {
    tb_devices: ['api_key_hash', 'stream_url'],
    cctv_cameras: ['username', 'password_encrypted', 'main_stream_url', 'sub_stream_url', 'ip_address'],
    tb_farms: ['address', 'vet_phone', 'latitude', 'longitude', 'created_by', 'id_users'],
    tb_cow_tracking_targets: ['created_by'],
    tb_camera_sample_audits: ['audited_by']
}

// คอลัมน์เวลาที่ใช้กรอง --since/--until (ตารางที่ไม่มีในนี้ส่งออกทั้งหมด)
const TIME_COLUMN = {
    tb_sensor_readings: 'recorded_at',
    cctv_behavior_telemetry: 'timestamp',
    tb_device_heartbeats: 'received_at',
    tb_camera_frames: 'captured_at',
    tb_cow_behavior_observations: 'observed_at',
    animal_behavior_alerts: 'created_at',
    tb_camera_sample_audits: 'captured_at'
}

const keptColumns = (table, columns) => {
    const drop = new Set(DROP_COLUMNS[table] || [])
    return columns.filter(c => !drop.has(c))
}

const cellValue = (v) => {
    if (v === null || v === undefined) return ''
    if (v instanceof Date) return v.toISOString()
    if (typeof v === 'object') return JSON.stringify(v)
    return String(v)
}

const csvCell = (v) => {
    const s = cellValue(v)
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const csvLine = (columns, row) => columns.map(c => csvCell(row[c])).join(',')

module.exports = { SKIP_TABLES, DROP_COLUMNS, TIME_COLUMN, keptColumns, cellValue, csvCell, csvLine }
