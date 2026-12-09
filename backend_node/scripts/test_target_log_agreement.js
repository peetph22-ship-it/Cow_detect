// ทดสอบการเทียบบันทึกพฤติกรรมที่คนจดกับผลตัวติดตาม: node backend_node/scripts/test_target_log_agreement.js
const assert = require('assert')
const { compareTargetLog } = require('../app/services/targetLogAgreement')

const T0 = Date.parse('2026-12-07T04:00:00Z')
const m = (min) => T0 + min * 60e3
const every15s = (fromMin, toMin, behavior) => {
    const out = []
    for (let t = m(fromMin); t < m(toMin); t += 15e3) out.push({ t, behavior })
    return out
}
const obs = [
    ...every15s(0, 10, 'lying'),
    ...every15s(10, 20, 'drinking'),        // ตามผิดตัว
    ...every15s(20, 30, 'standing'),
    ...every15s(30, 40, 'not_visible'),
    ...every15s(40, 50, 'feeding'),
]
const log = [
    { t: m(2), behavior: 'lying' },          // ตรง
    { t: m(12), behavior: 'lying' },         // ช่วงผิดตัว
    { t: m(22), behavior: 'standing_up' },   // กำลังลุก = ระบบยืน → ตรง
    { t: m(26), behavior: 'feeding' },       // ไม่ตรง
    { t: m(33), behavior: 'standing' },      // เห็นแต่ not_visible
    { t: m(44), behavior: 'feeding' },       // ไม่แน่ใจตัว แต่ระบบตอบตรง
    { t: m(70), behavior: 'feeding' },       // ไม่มีผลระบบ
]
const windows = [
    { start: m(10), end: m(20), kind: 'exclude' },
    { start: m(40), end: m(50), kind: 'uncertain' },
]
const { rows, summary } = compareTargetLog(log, obs, windows)
assert.deepStrictEqual(rows.map(r => r.status), ['agree', 'excluded', 'agree', 'disagree', 'no_data', 'uncertain', 'no_data'])
assert.strictEqual(rows[3].system, 'standing')
assert.strictEqual(summary.agree, 2)
assert.strictEqual(summary.disagree, 1)
assert.strictEqual(summary.agreement, 2 / 3)
assert.strictEqual(summary.uncertain_agree, 1)
assert.deepStrictEqual(summary.byBehavior, { lying: { agree: 1, total: 1 }, standing: { agree: 1, total: 1 }, feeding: { agree: 0, total: 1 } })

// ช่วงผิดตัวที่แตะแค่ขอบหน้าต่างก็ต้องตัดออก (ระบบดูผล t-1 ถึง t+2 นาที)
const edge = compareTargetLog([{ t: m(8.5), behavior: 'lying' }], obs, windows)
assert.strictEqual(edge.rows[0].status, 'excluded')

console.log('test_target_log_agreement: ok')
