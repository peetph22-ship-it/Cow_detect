const assert = require('assert')
const { SKIP_TABLES, keptColumns, cellValue, csvCell, csvLine } = require('./lib/dbExport')

assert.ok(SKIP_TABLES.has('tb_users'))
assert.deepStrictEqual(keptColumns('tb_devices', ['id_devices', 'api_key_hash', 'stream_url', 'fw_version']), ['id_devices', 'fw_version'])
assert.deepStrictEqual(keptColumns('cctv_cameras', ['id', 'username', 'password_encrypted', 'camera_name']), ['id', 'camera_name'])
assert.deepStrictEqual(keptColumns('tb_sensor_readings', ['thi', 'recorded_at']), ['thi', 'recorded_at'])

assert.strictEqual(cellValue(null), '')
assert.strictEqual(cellValue(new Date('2026-12-07T00:00:00Z')), '2026-12-07T00:00:00.000Z')
assert.strictEqual(cellValue({ a: 1 }), '{"a":1}')
assert.strictEqual(cellValue([1, 2]), '[1,2]')
assert.strictEqual(csvCell('a,b'), '"a,b"')
assert.strictEqual(csvCell('say "hi"'), '"say ""hi"""')
assert.strictEqual(csvCell({ k: 'x,y' }), '"{""k"":""x,y""}"')
assert.strictEqual(csvLine(['x', 'y'], { x: 1, y: null }), '1,')

console.log('test_db_export: ok')
