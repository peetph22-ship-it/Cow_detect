// THI รายชั่วโมง 24 ชม. ข้างหน้า (ปรับตามโรงเรือนแยกรายชั่วโมงของวัน): node backend_node/scripts/test_hourly_forecast.js
const assert = require('assert')
const BN = require('path').resolve(__dirname, '..')
const dbPath = require.resolve(BN + '/app/config/db')
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { query: async () => ({ rows: [] }) } }
const fs = require(BN + '/app/services/forecastService.js')
const { calcThi } = require(BN + '/app/services/heatStress.js')

const now = new Date('2026-12-07T10:20:00+07:00')   // ชั่วโมงปัจจุบัน (ไทย) = 10:00
const days = (from, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from + 'T00:00:00Z') + i * 86400e3).toISOString().slice(0, 10))
const hh = (h) => String(h).padStart(2, '0')
const outdoorT = (d, h) => 27 + 6 * Math.sin((h - 9) / 24 * 2 * Math.PI) + (d.endsWith('3') ? 0.8 : 0)
// โรงเรือนหลังคาสังกะสี: บ่าย 12–16 น. ร้อนกว่าข้างนอก 4 THI ชั่วโมงอื่นเท่ากัน
const barnOffset = (h) => (h >= 12 && h <= 16 ? 4 : 0)

const mkOm = ({ aheadDays = 2 } = {}) => {
    const time = []; const T = []; const R = []; const P = []
    for (const d of days('2026-11-22', 15 + aheadDays)) for (let h = 0; h < 24; h++) {
        time.push(`${d}T${hh(h)}:00`); T.push(outdoorT(d, h)); R.push(70); P.push(outdoorT(d, h))
    }
    return { hourly: { time, temperature_2m: T, relative_humidity_2m: R, temperature_2m_previous_day1: P, relative_humidity_2m_previous_day1: R } }
}
const om = mkOm()
// แถวจาก fetchHourlyThi: hour_bucket เวลาไทยแบบไม่มี timezone
const barnRows = (dayList, hours = [...Array(24).keys()], n = 200) => dayList.flatMap(d => hours.map(h => ({
    hour_bucket: `${d} ${hh(h)}:00:00`, avg_thi: calcThi(outdoorT(d, h), 70) + barnOffset(h), n
})))

// 1) ข้อมูลโรงเรือน 14 วัน: ปรับแยกรายชั่วโมง บ่ายต้องร้อนขึ้น 4 กลางคืนเท่าเดิม
let r = fs.buildHourlyForecast({ om, barnRows: barnRows(days('2026-11-23', 14)), now })
assert.ok(r)
assert.strictEqual(r.hours.length, 24)
assert.strictEqual(r.hours[0].t, '2026-12-07T10:00:00+07:00', 'เริ่มที่ชั่วโมงปัจจุบัน')
assert.strictEqual(r.hours[23].t, '2026-12-08T09:00:00+07:00')
assert.strictEqual(r.source, 'hour')
assert.strictEqual(r.days_used, 14)
for (const x of r.hours) {
    const h = Number(x.t.slice(11, 13))
    assert.ok(Math.abs(x.predicted_thi - (x.raw_thi + barnOffset(h))) <= 0.15, `${x.t} ${x.predicted_thi} vs ${x.raw_thi}+${barnOffset(h)}`)
    assert.ok(['normal', 'mild', 'moderate', 'severe'].includes(x.level))
}
assert.ok(Number(r.peak.t.slice(11, 13)) >= 12 && Number(r.peak.t.slice(11, 13)) <= 16, 'ร้อนสุดช่วงบ่าย')
assert.strictEqual(r.hot_hours, r.hours.filter(x => x.predicted_thi >= 76).length)

// 2) แบบฟาร์มจริงตอนนี้: 2 วัน วันละ 11:00–15:00 -> ยังแยกรายชั่วโมงไม่ได้ ใช้ค่าเดียวทั้งวัน (10 คู่ < 12 = ไม่พอ)
r = fs.buildHourlyForecast({ om, barnRows: barnRows(['2026-12-05', '2026-12-06'], [11, 12, 13, 14, 15]), now })
assert.strictEqual(r.source, 'none', '10 ชม. ยังไม่พอ')
r = fs.buildHourlyForecast({ om, barnRows: barnRows(['2026-12-05', '2026-12-06'], [10, 11, 12, 13, 14, 15]), now })
assert.strictEqual(r.source, 'overall')
assert.strictEqual(r.pairs_used, 12)
assert.ok(r.hours.every(x => x.bias === r.hours[0].bias), 'ค่าเดียวทุกชั่วโมง')
assert.ok(/ค่าเพี้ยนเดียวทั้งวัน/.test(r.method_th))

// 3) ไม่มีข้อมูลโรงเรือน: ค่าพื้นที่ ถ้ามี / ไม่ปรับ
r = fs.buildHourlyForecast({ om, barnRows: [], now, regionalBias: -1.41 })
assert.strictEqual(r.source, 'regional')
assert.ok(Math.abs(r.hours[0].predicted_thi - (r.hours[0].raw_thi + 1.41)) <= 0.15)
r = fs.buildHourlyForecast({ om, barnRows: [], now })
assert.strictEqual(r.source, 'none')
assert.ok(r.hours.every(x => x.predicted_thi === x.raw_thi))

// 4) ไม่ใช้: ชั่วโมงปัจจุบัน/อนาคตของโรงเรือน, ชั่วโมงที่ค่าน้อยเกิน, เก่ากว่า 14 วัน
r = fs.buildHourlyForecast({ om, barnRows: barnRows(['2026-12-07'], [9, 10, 11]), now })
assert.strictEqual(r.pairs_used, 1, 'เฉพาะ 09:00 (ก่อนชั่วโมงปัจจุบัน)')
r = fs.buildHourlyForecast({ om, barnRows: barnRows(days('2026-11-23', 14), undefined, 30), now })
assert.strictEqual(r.pairs_used, 0, 'n < 60 ไม่นับ')
r = fs.buildHourlyForecast({ om, barnRows: barnRows(['2026-11-22']), now })
assert.strictEqual(r.pairs_used, 0, 'เก่ากว่า 14 วัน')

// 5) ค่าเพี้ยนผิดปกติถูกจำกัด ±6
const hot = barnRows(days('2026-11-23', 14)).map(x => ({ ...x, avg_thi: x.avg_thi + 20 }))
r = fs.buildHourlyForecast({ om, barnRows: hot, now })
assert.ok(r.hours.every(x => x.bias >= -6 && x.bias <= 6))

// 6) พยากรณ์ข้างหน้าไม่ครบ 24 ชม. = null
assert.strictEqual(fs.buildHourlyForecast({ om: mkOm({ aheadDays: 0 }), barnRows: [], now }), null)

// 7) พยากรณ์ 3 วันพ่วงผลรายชั่วโมงมาด้วย
const om4 = mkOm({ aheadDays: 4 })
const h = fs.buildHybridForecast({ farm: { id_farms: 'f', province: 'เชียงใหม่' }, om: om4, farmDays: [], barnRows: barnRows(days('2026-11-23', 14)), now })
assert.ok(h && h.hourly_24h && h.hourly_24h.source === 'hour')

console.log('test_hourly_forecast: all passed')
