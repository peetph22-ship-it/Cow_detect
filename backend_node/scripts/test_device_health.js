// ทดสอบ sanitizeHeartbeat: field ใหม่ของ firmware 1.6.0 (SHT40 + watchdog) ผ่าน และค่าแปลกถูกกรอง
const assert = require('assert')
const { sanitizeHeartbeat } = require('../app/services/deviceHealth')

const hb = sanitizeHeartbeat({
    fw_version: '1.6.0', sensor_model: 'sht40', sensor_serial: '0a1b2c3d', i2c_recoveries: 2,
    last_server_ok_s: 14, camera_last_round_s: -1, reset_reason: 'watchdog', rssi: -67
})
assert.strictEqual(hb.fw_version, '1.6.0')
assert.strictEqual(hb.sensor_model, 'sht40')
assert.strictEqual(hb.sensor_serial, '0a1b2c3d')
assert.strictEqual(hb.i2c_recoveries, 2)
assert.strictEqual(hb.last_server_ok_s, 14)
assert.strictEqual(hb.camera_last_round_s, -1)
assert.strictEqual(hb.reset_reason, 'watchdog')

// firmware เก่า (1.5.0) ไม่มี field ใหม่ = null ไม่พัง
const old = sanitizeHeartbeat({ fw_version: '1.5.0' })
assert.strictEqual(old.sensor_model, null)
assert.strictEqual(old.i2c_recoveries, null)

// ค่าแปลก: ตัดอักขระพิเศษ จำกัดช่วงตัวเลข ไม่รับ field ที่ไม่รู้จัก
const odd = sanitizeHeartbeat({ sensor_model: '<script>sht40', i2c_recoveries: 1e12, last_server_ok_s: -50, extra: 'x' })
assert.strictEqual(odd.sensor_model, 'scriptsht40')
assert.strictEqual(odd.i2c_recoveries, 1e7)
assert.strictEqual(odd.last_server_ok_s, -1)
assert.ok(!('extra' in odd))

// รุ่นที่ตรวจเจอจริง: ไม่ใช่ SHT40 = เตือน, หาไม่เจอ = เตือน, SHT40 = ไม่เตือน
const { summarizeHealth } = require('../app/services/deviceHealth')
const now = new Date().toISOString()
const warn = (model) => summarizeHealth({ last_heartbeat_at: now, last_reading_at: now, health: sanitizeHeartbeat({ sensor_model: model, sensor_ok: true, sensor_last_ok_s: 3 }) })
assert.ok(!warn('sht4x').warnings.some(w => w.includes('SHT40')))
assert.ok(warn('sht3x').warnings.some(w => w.includes('SHT3X') && w.includes('ไม่ใช่ SHT40')))
assert.ok(warn('aht2x').warnings.some(w => w.includes('AHT2X')))
assert.ok(warn('none').warnings.some(w => w.includes('หาเซ็นเซอร์ไม่เจอ')))
assert.strictEqual(warn('sht3x').sensor_model, 'sht3x')
assert.strictEqual(sanitizeHeartbeat({ sensor_addr: 68 }).sensor_addr, 68)
assert.strictEqual(sanitizeHeartbeat({ heater_pulses: 3 }).heater_pulses, 3)

// สถานะกล้องใน heartbeat: CAM_ERR=2 และ CAM_NET=3 ต้องเตือน, CAM_OK=1 หรือปิดกล้องต้องไม่เตือน
const camWarn = (camera_enabled, camera_status) => summarizeHealth({
    last_heartbeat_at: now, last_reading_at: now,
    health: sanitizeHeartbeat({ sensor_model: 'sht4x', sensor_ok: true, sensor_last_ok_s: 3, camera_enabled, camera_status })
}).warnings
assert.ok(camWarn(true, 2).some(w => w.includes('CAM ERR')))
assert.ok(camWarn(true, 3).some(w => w.includes('CAM NET')))
assert.ok(!camWarn(true, 1).some(w => w.includes('CAM')))
assert.ok(!camWarn(false, 2).some(w => w.includes('CAM')))

console.log('test_device_health: all passed')
