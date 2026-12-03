// ทดสอบ services/cameraBehavior (รวมดื่มเข้ากับยืน + ภาพไม่เห็นวัว = null ไม่ใช่ 0%): node backend_node/scripts/test_camera_behavior.js
const assert = require('assert')
const path = require('path')

const FARM = '11111111-1111-4111-8111-111111111111'
const now = new Date()
const state = { latest: null, hourly: [] }

const stub = (rel, exports) => {
    const p = require.resolve(path.resolve(__dirname, rel))
    require.cache[p] = { id: p, filename: p, loaded: true, exports }
}
stub('../app/config/db', {
    query: async (sql) => {
        if (sql.includes('ORDER BY timestamp DESC')) return { rows: state.latest ? [state.latest] : [] }
        if (sql.includes("date_trunc('hour', timestamp)")) return { rows: state.hourly }
        if (sql.includes("to_jsonb(d)->>'camera_interval_sec'")) return { rows: [{ s: 15 }] }
        if (sql.includes('FROM tb_camera_frames')) return { rows: [] }
        throw new Error('unexpected query: ' + sql.slice(0, 80))
    },
    pool: { on() {} }
})

const { getCameraBehavior } = require('../app/services/cameraBehavior')

;(async () => {
    // 1) เคสมีวัว 3 ตัว: ยืน 1, ดื่ม 1, นอน 1 -> standing_merged = 2 (66.7%) คำนวณจากจำนวนตัวตรงไม่ปัดเศษซ้ำ
    state.latest = {
        timestamp: now.toISOString(),
        total_cows_detected: 3,
        standing_count: 1,
        lying_count: 1,
        feeding_count: 0,
        drinking_count: 1,
        standing_pct: 33.3,
        lying_pct: 33.3,
        feeding_pct: 0,
        drinking_pct: 33.3,
        cow_comfort_index: 33.3,
        ai_confidence_avg: 0.875
    }
    state.hourly = [
        {
            hour: now.toISOString(),
            avg_cows: 3,
            lying_pct: 33.3,
            standing_pct: 33.3,
            feeding_pct: 0,
            drinking_pct: 33.3,
            standing_merged_pct: 66.666,
            cci: 33.3,
            images: 10,
            images_with_cows: 10
        }
    ]
    const b1 = await getCameraBehavior(FARM)
    assert.strictEqual(b1.latest.total, 3)
    assert.strictEqual(b1.latest.counts.standing, 1)
    assert.strictEqual(b1.latest.counts.drinking, 1)
    assert.strictEqual(b1.latest.counts.standing_merged, 2)
    assert.strictEqual(b1.latest.pct.standing_merged, 66.7, 'computed from raw counts (2/3*100 = 66.7)')
    assert.strictEqual(b1.latest.pct.lying, 33.3)
    assert.strictEqual(b1.latest.pct.feeding, 0)
    assert.strictEqual(b1.hourly[0].standing_merged_pct, 66.7)

    // 2) เคสไม่เห็นวัวในภาพ (total_cows_detected = 0): pct ทุกตัวรวม standing_merged ต้องเป็น null (ไม่ใช่ 0)
    state.latest = {
        timestamp: now.toISOString(),
        total_cows_detected: 0,
        standing_count: 0,
        lying_count: 0,
        feeding_count: 0,
        drinking_count: 0,
        standing_pct: 0,
        lying_pct: 0,
        feeding_pct: 0,
        drinking_pct: 0,
        cow_comfort_index: 0,
        ai_confidence_avg: null
    }
    state.hourly = [
        {
            hour: now.toISOString(),
            avg_cows: 0,
            lying_pct: null,
            standing_pct: null,
            feeding_pct: null,
            drinking_pct: null,
            standing_merged_pct: null,
            cci: null,
            images: 10,
            images_with_cows: 0
        }
    ]
    const b2 = await getCameraBehavior(FARM)
    assert.strictEqual(b2.latest.counts.standing_merged, 0)
    assert.strictEqual(b2.latest.pct.standing_merged, null)
    assert.strictEqual(b2.latest.pct.lying, null)
    assert.strictEqual(b2.latest.cci, null)
    assert.strictEqual(b2.hourly[0].standing_merged_pct, null)

    console.log('camera_behavior_test: all passed')
})().catch(e => { console.error(e); process.exit(1) })
