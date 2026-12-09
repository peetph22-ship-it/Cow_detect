/**
 * เทียบบันทึกพฤติกรรมวัวเป้าหมายที่คนจด (scan sampling) กับผลตัวติดตาม
 * จุดบันทึกแต่ละจุด: ดูผลระบบในช่วง [t - before, t + after) แล้วใช้ท่าที่พบบ่อยที่สุด (ไม่นับ not_visible)
 * จุดที่ทับช่วง exclude = ตามผิดตัว ไม่นับ · ทับช่วง uncertain = ยืนยันตัวไม่ได้ ไม่นับในตัวเลขหลัก
 */
const SYSTEM_TO_LOG = { 'lying down': 'lying', lying: 'lying', standing: 'standing', feeding: 'feeding', drinking: 'drinking' }
// กำลังลุก = ระบบเห็นยืนแล้ว
const LOG_EXPECTS = { standing_up: 'standing' }

const overlaps = (a0, a1, w) => a0 < w.end && a1 > w.start

const compareTargetLog = (log, observations, windows = [], { beforeMs = 60000, afterMs = 120000 } = {}) => {
    const rows = log.map((entry) => {
        const from = entry.t - beforeMs, to = entry.t + afterMs
        const counts = {}
        for (const o of observations) {
            if (o.t < from || o.t >= to) continue
            const b = SYSTEM_TO_LOG[o.behavior] || o.behavior
            counts[b] = (counts[b] || 0) + 1
        }
        const seen = Object.entries(counts).filter(([b]) => b !== 'not_visible').sort((a, b) => b[1] - a[1])
        const system = seen.length ? seen[0][0] : null
        const expected = LOG_EXPECTS[entry.behavior] || entry.behavior
        const hit = windows.filter(w => overlaps(from, to, w))
        let status
        if (hit.some(w => w.kind === 'exclude')) status = 'excluded'
        else if (hit.some(w => w.kind === 'uncertain')) status = 'uncertain'
        else if (!system) status = 'no_data'
        else status = system === expected ? 'agree' : 'disagree'
        return { t: entry.t, logged: entry.behavior, expected, system, counts, status, systemAgreesAnyway: system === expected }
    })
    const n = (s) => rows.filter(r => r.status === s).length
    const scored = n('agree') + n('disagree')
    const byBehavior = {}
    for (const r of rows.filter(r => r.status === 'agree' || r.status === 'disagree')) {
        const k = byBehavior[r.expected] ||= { agree: 0, total: 0 }
        k.total++
        if (r.status === 'agree') k.agree++
    }
    return {
        rows,
        summary: {
            entries: rows.length, agree: n('agree'), disagree: n('disagree'), excluded: n('excluded'),
            uncertain: n('uncertain'), no_data: n('no_data'),
            agreement: scored ? n('agree') / scored : null,
            uncertain_agree: rows.filter(r => r.status === 'uncertain' && r.systemAgreesAnyway).length,
            byBehavior,
        },
    }
}

module.exports = { compareTargetLog, SYSTEM_TO_LOG }
