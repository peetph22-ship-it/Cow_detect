const express = require('express')
const router = express.Router()

// ข้อความกล่องเงียบ: บอกเป็นวัน/ชม./นาที พร้อมวันที่และเวลาไทยของข้อมูลล่าสุด
// (เดิมบอกแค่เวลา เช่น "504.6 ชั่วโมง (ล่าสุดเมื่อ 23:58)" ไม่รู้ว่าวันไหน)
const gapMessage = (lastAt, diffMinutes) => {
    const d = Math.floor(diffMinutes / 1440)
    const h = Math.floor((diffMinutes % 1440) / 60)
    const m = diffMinutes % 60
    const dur = d > 0 ? `${d} วัน${h ? ` ${h} ชม.` : ''}` : h > 0 ? `${h} ชม.${m ? ` ${m} นาที` : ''}` : `${m} นาที`
    const when = new Date(lastAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' })
    const note = diffMinutes >= 24 * 60 ? ' สรุปและกราฟ 24 ชม. ในหน้านี้จึงเป็นข้อมูลช่วงก่อนกล่องหยุดส่ง ไม่ใช่ของวันนี้' : ''
    return `⚠️ กล่องเซ็นเซอร์ไม่ได้ส่งข้อมูลมา ${dur} (ข้อมูลล่าสุด ${when} น.)${note}`
}

// แถบเตือนข้อมูลขาด (ใช้ทั้งหน้าฟาร์มและ live sync): แยก "กล่องเงียบ" (เน็ต/ไฟ) ออกจาก "กล่องออนไลน์แต่เซ็นเซอร์ไม่ส่งค่า"
// lastRecordedAt = ค่าเซ็นเซอร์ล่าสุด (null = ไม่เคยมี), boxOnline = กล่องติดต่อมา (ค่าหรือ heartbeat) ภายใน BOX_ONLINE_MIN
const buildGapAlert = (lastRecordedAt, boxOnline) => {
    if (!lastRecordedAt) {
        return boxOnline
            ? { is_gap_detected: true, box_online: true, duration_minutes: null, last_recorded_at: null,
                message: '⚠️ กล่องออนไลน์ แต่ยังไม่เคยได้ค่าจากเซ็นเซอร์ ตรวจสายและไฟเลี้ยงของเซ็นเซอร์' }
            : null
    }
    const diffMinutes = Math.floor(Math.max(0, Date.now() - new Date(lastRecordedAt).getTime()) / 60000)
    const fresh = diffMinutes < 2
    const msg = gapMessage(lastRecordedAt, diffMinutes)
    return {
        is_gap_detected: !fresh,
        box_online: boxOnline,
        duration_minutes: diffMinutes,
        last_recorded_at: lastRecordedAt,
        message: fresh ? null : boxOnline
            ? `⚠️ กล่องออนไลน์ แต่ไม่มีค่าจากเซ็นเซอร์มา ${msg.replace(/^⚠️ กล่องเซ็นเซอร์ไม่ได้ส่งข้อมูลมา /, '').replace('ก่อนกล่องหยุดส่ง', 'ก่อนเซ็นเซอร์หยุดส่งค่า')} ตรวจสายและไฟเลี้ยงของเซ็นเซอร์`
            : msg
    }
}
const isRecent = (t, min) => Boolean(t) && Date.now() - new Date(t).getTime() < min * 60 * 1000
const db = require('../../config/db')
const { verifyToken, requireRole } = require('../../middleware/authMiddleware')
const { 
    calculateFarmDailySummary, 
    runAllFarmsDailySummary, 
    getDailySummariesByFarm 
} = require('../../services/dailyLstmScheduler')
const { calcThi, thiSql, getRiskLevel, getFarmProfile, getThresholds, toAlertLevel, PROFILES, getMethod } = require('../../services/heatStress')
const { generateBaselineForecast, isCurrentForecast } = require('../../services/forecastService')
const { buildRtspUrls } = require('../../services/rtspUrls')
const { encryptSecret, CameraSecretError } = require('../../services/cameraSecrets')
const { getCameraBehavior } = require('../../services/cameraBehavior')
const { summarizeHealth, BOX_ONLINE_MIN } = require('../../services/deviceHealth')
const { getFarm24h } = require('../../services/farmHistory')
const { dailySeries, stressStreak, bkkDate } = require('../../services/heatMetrics')
const { getFarmOutdoorComparison } = require('../../services/outdoorWeather')
const { getCowBehaviorDay, dayWindow, buildCowBehaviorCsv, getCowDayImages } = require('../../services/cowBehaviorTimeline')

// คอลัมน์กล้องที่ส่งกลับให้หน้าเว็บได้ (ไม่มี password_encrypted)
const CAMERA_PUBLIC_COLUMNS = `id, farm_id, camera_name, barn_unit, brand, model, ip_address, rtsp_port, http_port,
    username, channel_no, main_stream_url, sub_stream_url, is_active, is_simulation, created_at, updated_at`

// Helper function to check if a string is a valid UUID
// ค่าเซ็นเซอร์ที่กล่องส่งมาตอนยังไม่ผูกฟาร์ม (id_farms = NULL) ให้เป็นของฟาร์มที่เพิ่งผูก
// query ฝั่งอ่านใช้ sr.id_farms อย่างเดียว (ใช้ index ได้) จึงต้องเติมตอนผูก
const claimUnassignedReadings = (client, farmId) => client.query(
    `UPDATE tb_sensor_readings sr SET id_farms = d.id_farms
     FROM tb_devices d
     WHERE d.id_farms = $1 AND sr.id_devices = d.id_devices AND sr.id_farms IS NULL`, [farmId])

const isUUID = (str) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(str || '').trim())

// เวลารีดนม/ให้อาหาร 'HH:MM' (เวลาไทย) undefined = ไม่แก้, [] = ล้าง
const MAX_MILKING_TIMES = 2
const MAX_FEEDING_TIMES = 3
const parseRoutineTimes = (value, max, label) => {
    if (value === undefined) return { times: null }
    const list = Array.isArray(value) ? value : [value]
    const times = [...new Set(list.map(v => String(v ?? '').trim()).filter(Boolean))]
    if (times.some(t => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return { error: `${label}ต้องเป็นรูปแบบ HH:MM เช่น 05:30` }
    if (times.length > max) return { error: `${label}ได้ไม่เกิน ${max} เวลา` }
    return { times: times.sort() }
}

// พิกัดฟาร์ม (องศาทศนิยม) ต้องอยู่ในกรอบประเทศไทย ส่งทั้งคู่หรือว่างทั้งคู่ (ว่าง = ล้าง)
const parseFarmCoordinates = (lat, lon) => {
    const empty = (v) => v === null || v === undefined || String(v).trim() === ''
    if (empty(lat) && empty(lon)) return { latitude: null, longitude: null }
    const la = Number(lat), lo = Number(lon)
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return { error: 'พิกัดต้องเป็นตัวเลข เช่น 18.7883, 98.9853' }
    if (la < 5.5 || la > 20.5 || lo < 97.3 || lo > 105.7) return { error: 'พิกัดไม่อยู่ในประเทศไทย (ตรวจว่าใส่ละติจูดก่อน ลองจิจูดทีหลัง)' }
    return { latitude: Math.round(la * 1e5) / 1e5, longitude: Math.round(lo * 1e5) / 1e5 }
}

// -----------------------------------------------------------------
// 1. GET: /api/Admin/farms/all
// ดึงข้อมูลฟาร์มทั้งหมด พร้อมค่าเซ็นเซอร์ล่าสุดต่ออุปกรณ์
// -----------------------------------------------------------------
router.get('/all', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { rows } = await db.query(`
            SELECT 
                f.id_farms,
                f.name_farms,
                f.province,
                f.district,
                f.address,
                COALESCE(f.barn_unit, 'โรงเรือนหลัก (Unit 1)') AS barn_unit,
                f.barn_height_m,
                f.roof_type,
                f.cooling_system,
                to_jsonb(f)->>'hf_profile' AS hf_profile,
                f.id_users,
                u.name_users AS owner_name,
                u.organization AS owner_org,
                u.phone AS owner_phone,
                d.id_devices,
                d.name_devices,
                d.serial_no,
                d.status AS device_status,
                d.last_seen_at AS device_last_seen,
                sr.id_sensor_readings,
                sr.temperature_c,
                sr.humidity_pct,
                sr.thi,
                sr.recorded_at,
                COALESCE(dev_summary.device_count, 0)::int AS total_devices,
                COALESCE(dev_summary.devices_list, '[]'::json) AS devices
            FROM tb_farms f
            LEFT JOIN tb_users u ON u.id_users = f.id_users
            LEFT JOIN LATERAL (
                SELECT d1.*
                FROM tb_devices d1
                WHERE d1.id_farms = f.id_farms
                ORDER BY d1.last_seen_at DESC NULLS LAST, d1.created_at DESC
                LIMIT 1
            ) d ON true
            LEFT JOIN LATERAL (
                SELECT sr1.*
                FROM tb_sensor_readings sr1
                WHERE sr1.id_devices = d.id_devices
                ORDER BY sr1.recorded_at DESC
                LIMIT 1
            ) sr ON true
            LEFT JOIN LATERAL (
                SELECT 
                    COUNT(d2.id_devices) AS device_count,
                    json_agg(
                        json_build_object(
                            'id_devices', d2.id_devices,
                            'name_devices', d2.name_devices,
                            'serial_no', d2.serial_no,
                            'status', d2.status,
                            'last_seen_at', d2.last_seen_at
                        )
                    ) AS devices_list
                FROM tb_devices d2
                WHERE d2.id_farms = f.id_farms
            ) dev_summary ON true
            ORDER BY f.created_at DESC
        `)
        const formattedRows = rows.map(r => {
            const lastTime = r.recorded_at ? new Date(r.recorded_at).getTime() : (r.device_last_seen ? new Date(r.device_last_seen).getTime() : 0);
            const isOnline = lastTime > 0 && (Date.now() - lastTime) < 2 * 60 * 1000;
            const thi = calcThi(r.temperature_c, r.humidity_pct) ?? (r.thi != null ? parseFloat(r.thi) : null);
            const profile = getFarmProfile(r);
            return {
                ...r,
                thi,
                hf_profile: profile,
                stress_level: getRiskLevel(thi, profile),
                device_status: isOnline ? 'online' : 'offline'
            };
        });
        res.json({
            rows: formattedRows,
            status: 200,
            success: true,
            message: 'Get all farm success!'
        })
    } catch (err) {
        console.error('Error!, Can not get all farm!', err.message)
        res.status(500).json({
            success: false,
            message: 'Error!, Can not get all farm!'
        })
    }
})

// 2. GET: /api/Admin/farms/user_farms (ไม่ส่งคอลัมน์ password ออกไป)
router.get('/user_farms', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { rows } = await db.query(`
            SELECT id_users, email, phone, name_users, role, status, organization, line_user_id, last_login_at, created_at, updated_at
            FROM tb_users
            WHERE role = 'farmer'
            ORDER BY id_users DESC
        `)
        res.json({
            rows,
            status: 200,
            message: 'Get all user_farms success',
            success: true
        })
    } catch (err) {
        console.error('Error!, Can not get user_farms', err.message)
        res.status(500).json({
            success: false,
            message: 'Error!, Can not get user_farms'
        })
    }
})

// -----------------------------------------------------------------
// 3. GET: /api/Admin/farms/devices
// ดึงรายการอุปกรณ์ IoT ทั้งหมดสำหรับ Dropdown (ต้องอยู่ก่อน /:id)
// -----------------------------------------------------------------
router.get('/devices', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { rows } = await db.query(`
            SELECT d.id_devices, d.name_devices, d.serial_no, d.status, d.type, d.id_farms,
                   f.name_farms
            FROM tb_devices d
            LEFT JOIN tb_farms f ON f.id_farms = d.id_farms
            ORDER BY d.created_at DESC
        `)

        // ไม่มีอุปกรณ์ = คืนรายการว่าง (เดิมสร้างบอร์ด ESP32-S3-01 สถานะ online ปลอมให้เอง)
        res.json({
            success: true,
            devices: rows
        })
    } catch (err) {
        console.error('Error getting devices for farms:', err.message)
        res.status(500).json({ success: false, message: 'Cannot fetch devices: ' + err.message })
    }
})

// -----------------------------------------------------------------
// 4. POST: /api/Admin/farms
// เพิ่มฟาร์มใหม่ พร้อมผูกอุปกรณ์ IoT ด้วย Database Transaction (Atomic)
// -----------------------------------------------------------------
router.post('/', verifyToken, requireRole('admin'), async (req, res) => {
    const client = await db.pool.connect()
    try {
        const { 
            name_farms, name, 
            province, district, address, 
            barn_unit, id_users,
            barn_height_m, roof_type, cooling_system,
            id_devices, device_serial, new_device_name,
            hf_profile
        } = req.body

        if (hf_profile !== undefined && !PROFILES[hf_profile]) {
            return res.status(400).json({ success: false, message: `hf_profile ต้องเป็น ${Object.keys(PROFILES).join(' หรือ ')}` })
        }

        const farmName = (name_farms || name || '').trim()
        if (!farmName) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกชื่อฟาร์ม' })
        }

        await client.query('BEGIN')

        // 1. เพิ่มฟาร์มลง tb_farms
        const farmRes = await client.query(
            `INSERT INTO tb_farms (name_farms, province, district, address, barn_unit, id_users, barn_height_m, roof_type, cooling_system, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW()) 
             RETURNING *`,
            [
                // ไม่กรอก = ว่าง (เดิมใส่ "สระบุรี / 2.7 ม. / สังกะสี / พัดลม" แทน ทั้งที่ฟอร์มไม่มีช่องให้กรอก)
                farmName,
                province ? province.trim() : null,
                district ? district.trim() : null,
                address ? address.trim() : null,
                barn_unit ? barn_unit.trim() : 'โรงเรือนหลัก (Unit 1)',
                id_users && isUUID(id_users) ? id_users : null,
                barn_height_m ? parseFloat(barn_height_m) : null,
                roof_type ? roof_type.trim() : null,
                cooling_system ? cooling_system.trim() : null
            ]
        )
        let newFarm = farmRes.rows[0]
        const farmId = newFarm.id_farms

        // ต้องรัน migrations/20261021_farm_hf_profile.sql ก่อน
        if (hf_profile !== undefined) {
            const profRes = await client.query(`UPDATE tb_farms SET hf_profile = $1 WHERE id_farms = $2 RETURNING *`, [hf_profile, farmId])
            newFarm = profRes.rows[0]
        }

        // 2. ถ้ามี id_users ให้บันทึกความสัมพันธ์ใน tb_farm_members
        if (newFarm.id_users) {
            await client.query(
                `INSERT INTO tb_farm_members (id_farms, id_users, role, joined_at)
                 VALUES ($1, $2, 'owner', NOW())
                 ON CONFLICT (id_farms, id_users) DO NOTHING`,
                [farmId, newFarm.id_users]
            )
        }

        // 3. ผูกอุปกรณ์กับฟาร์ม (ไม่แตะ status/last_seen_at: สถานะมาจากข้อมูลที่บอร์ดส่งจริงเท่านั้น)
        let assignedDevice = null
        if (id_devices) {
            if (isUUID(id_devices)) {
                const devUpdate = await client.query(
                    `UPDATE tb_devices SET id_farms = $1 WHERE id_devices = $2 RETURNING *`,
                    [farmId, id_devices]
                )
                if (devUpdate.rows.length > 0) assignedDevice = devUpdate.rows[0]
            } else {
                const devUpdate = await client.query(
                    `UPDATE tb_devices SET id_farms = $1 WHERE serial_no = $2 RETURNING *`,
                    [farmId, String(id_devices).trim()]
                )
                if (devUpdate.rows.length > 0) assignedDevice = devUpdate.rows[0]
            }
        } else if (device_serial && device_serial.trim()) {
            const serial = device_serial.trim()
            const devName = new_device_name ? new_device_name.trim() : `ESP32 SHT40 (${serial})`
            const devRes = await client.query(
                // admin ลงทะเบียนบอร์ดใหม่: เริ่มเป็น offline จนกว่าบอร์ดจะส่งข้อมูลจริง
                `INSERT INTO tb_devices (id_farms, type, name_devices, serial_no, status, created_at, updated_at)
                 VALUES ($1, 'env_sensor', $2, $3, 'offline', NOW(), NOW())
                 ON CONFLICT (serial_no) DO UPDATE SET id_farms = $1, name_devices = EXCLUDED.name_devices
                 RETURNING *`,
                [farmId, devName, serial]
            )
            if (devRes.rows.length > 0) assignedDevice = devRes.rows[0]
        }

        if (assignedDevice) await claimUnassignedReadings(client, farmId)

        // 4. ผูกกล้อง CCTV กับฟาร์ม (ถ้ามีการส่งข้อมูลกล้องมา)
        let assignedCamera = null
        const camData = req.body.camera || (req.body.has_camera ? req.body : null)
        if (camData && (camData.camera_ip || camData.ip_address)) {
            const camIp = String(camData.camera_ip || camData.ip_address).trim()
            if (camIp) {
                const camName = String(camData.camera_name || `${farmName} Camera 1`).trim()
                const camUser = String(camData.camera_user || camData.username || 'admin').trim()
                const camPass = String(camData.camera_pass || camData.password || '').trim()
                const camPort = Number(camData.camera_rtsp_port || camData.rtsp_port) || 554
                const camCh = Number(camData.channel_no) || 1
                const camBrand = String(camData.brand || 'Dahua').trim()
                const camModel = String(camData.model || '').trim()
                const { mainStreamUrl, subStreamUrl } = buildRtspUrls({ brand: camBrand, ip: camIp, port: camPort, channel: camCh })

                const camRes = await client.query(`
                    INSERT INTO cctv_cameras (
                        farm_id, camera_name, barn_unit, brand, model, ip_address,
                        rtsp_port, http_port, username, password_encrypted, channel_no,
                        main_stream_url, sub_stream_url, is_active, is_simulation, created_at, updated_at
                    ) VALUES ($1, $2, $3, $4, $5, $6, $7, 80, $8, $9, $10, $11, $12, TRUE, FALSE, NOW(), NOW())
                    RETURNING ${CAMERA_PUBLIC_COLUMNS}
                `, [
                    farmId, camName, barn_unit ? barn_unit.trim() : 'Unit 1', camBrand, camModel, camIp,
                    camPort, camUser, camPass ? encryptSecret(camPass) : '', camCh, mainStreamUrl, subStreamUrl
                ])
                if (camRes.rows.length > 0) assignedCamera = camRes.rows[0]
            }
        }

        // Strict Real Data Mode: ไม่มีการ mock telemetry (28.5, 70.0) ลงในตารางเซ็นเซอร์
        await client.query('COMMIT')

        return res.status(201).json({
            success: true,
            message: 'เพิ่มข้อมูลฟาร์มสำเร็จ!',
            farm: newFarm,
            device: assignedDevice,
            camera: assignedCamera
        })
    } catch (err) {
        await client.query('ROLLBACK')
        console.error('[Add Farm Error - Rollbacked]:', err.message)
        if (err instanceof CameraSecretError) return res.status(503).json({ success: false, message: err.message })
        return res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการเพิ่มฟาร์ม: ' + err.message })
    } finally {
        client.release()
    }
})

// -----------------------------------------------------------------
// 4.5 GET: /api/Admin/farms/:id/latest
// Lightweight polling endpoint for live telemetry & data gap alerts
// -----------------------------------------------------------------
router.get('/:id/latest', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params
        if (!isUUID(id)) return res.status(404).json({ success: false, message: 'Farm not found' })

        const { rows } = await db.query(`
            SELECT sr.*, d.serial_no, d.name_devices, d.status AS device_status, d.last_seen_at
            FROM tb_sensor_readings sr
            LEFT JOIN tb_devices d ON d.id_devices = sr.id_devices
            WHERE sr.id_farms = $1
            ORDER BY sr.recorded_at DESC
            LIMIT 1
        `, [id])

        // กล่องติดต่อมาล่าสุด (heartbeat อัปเดต last_seen_at แม้เซ็นเซอร์เสีย)
        const devRes = await db.query(
            `SELECT MAX(last_seen_at) AS last_seen_at FROM tb_devices WHERE id_farms::text = $1`, [id])
        const lastSeen = devRes.rows[0]?.last_seen_at || null

        if (rows.length === 0) {
            const boxOnline = isRecent(lastSeen, BOX_ONLINE_MIN)
            return res.json({
                success: true,
                has_data: false,
                is_online: boxOnline,
                latest_sensor: null,
                gap_alert: buildGapAlert(null, boxOnline) || {
                    is_gap_detected: true,
                    box_online: false,
                    duration_minutes: null,
                    message: 'ยังไม่มีข้อมูลเซ็นเซอร์ส่งเข้ามาจากอุปกรณ์'
                }
            })
        }

        const latest = rows[0]
        // ออนไลน์ = ค่าเซ็นเซอร์หรือ heartbeat ล่าสุดภายใน BOX_ONLINE_MIN (เดิมดูแค่ค่าเซ็นเซอร์ภายใน 2 นาที)
        const isOnline = isRecent(latest.recorded_at, BOX_ONLINE_MIN) || isRecent(lastSeen, BOX_ONLINE_MIN)

        const farmRes = await db.query(`SELECT * FROM tb_farms WHERE id_farms::text = $1 LIMIT 1`, [id])
        const profile = getFarmProfile(farmRes.rows[0])

        const temp = latest.temperature_c != null ? parseFloat(latest.temperature_c) : null
        const hum = latest.humidity_pct != null ? parseFloat(latest.humidity_pct) : null
        // คำนวณจาก temp/hum ด้วยสูตรกลาง ไม่ใช้ค่า thi / stress_level ที่เก็บใน DB (สูตร/เกณฑ์เดิม)
        const thi = calcThi(temp, hum) ?? (latest.thi != null ? parseFloat(latest.thi) : null)
        const stress = getRiskLevel(thi, profile)

        const gapAlert = buildGapAlert(latest.recorded_at, isOnline)

        return res.json({
            success: true,
            has_data: true,
            is_online: isOnline,
            device_status: isOnline ? 'online' : 'offline',
            latest_sensor: {
                id: latest.id_sensor_readings || latest.id,
                serial_no: latest.serial_no,
                name_devices: latest.name_devices,
                temperature_c: temp,
                humidity_pct: hum,
                thi,
                stress_level: stress,
                hf_profile: profile,
                recorded_at: latest.recorded_at
            },
            gap_alert: gapAlert
        })
    } catch (err) {
        console.error('[Latest Farm Telemetry Error]:', err.message)
        return res.status(500).json({ success: false, message: err.message })
    }
})

// -----------------------------------------------------------------
// 4.6 POST: /api/Admin/farms/run-all-daily-summaries
// รันประมวลผล Daily Summary และ LSTM Forecast ให้ทุกฟาร์มทันที (Manual Trigger)
// -----------------------------------------------------------------
router.post('/run-all-daily-summaries', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { target_date } = req.body || {}
        const result = await runAllFarmsDailySummary(target_date || null)
        return res.json({
            success: true,
            message: `ประมวลผล Daily Summary และ LSTM สำเร็จ (${result.total_farms} ฟาร์ม)`,
            data: result
        })
    } catch (err) {
        console.error('[Run All Daily Summaries Error]:', err.message)
        return res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการประมวลผล: ' + err.message })
    }
})

// -----------------------------------------------------------------
// 4.7 POST: /api/Admin/farms/:id/run-daily-summary
// รันประมวลผล Daily Summary และ LSTM Forecast ให้เฉพาะฟาร์มนี้
// -----------------------------------------------------------------
router.post('/:id/run-daily-summary', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params
        const { target_date } = req.body || {}

        let farmId = id
        if (!isUUID(farmId)) {
            const { rows } = await db.query(`SELECT id_farms FROM tb_farms WHERE id_farms::text = $1 OR name_farms ILIKE $2 LIMIT 1`, [farmId, `%${farmId}%`])
            if (rows.length === 0) {
                return res.status(404).json({ success: false, message: 'ไม่พบฟาร์มที่ระบุ' })
            }
            farmId = rows[0].id_farms
        }

        const result = await calculateFarmDailySummary(farmId, target_date || null)
        return res.json({
            success: true,
            message: `ประมวลผล Daily Summary และ LSTM สำหรับฟาร์มสำเร็จ`,
            data: result
        })
    } catch (err) {
        console.error('[Run Farm Daily Summary Error]:', err.message)
        return res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการประมวลผล: ' + err.message })
    }
})

// -----------------------------------------------------------------
// 4.8 GET: /api/Admin/farms/:id/daily-summaries
// ดึงประวัติ Daily Summaries ย้อนหลังของฟาร์มนี้ (เช่น 14 วันล่าสุด)
// -----------------------------------------------------------------
router.get('/:id/daily-summaries', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params
        const limit = parseInt(req.query.limit, 10) || 14

        let farmId = id
        if (!isUUID(farmId)) {
            const { rows } = await db.query(`SELECT id_farms FROM tb_farms WHERE id_farms::text = $1 OR name_farms ILIKE $2 LIMIT 1`, [farmId, `%${farmId}%`])
            if (rows.length === 0) {
                return res.status(404).json({ success: false, message: 'ไม่พบฟาร์มที่ระบุ' })
            }
            farmId = rows[0].id_farms
        }

        const summaries = await getDailySummariesByFarm(farmId, limit)
        return res.json({
            success: true,
            summaries
        })
    } catch (err) {
        console.error('[Get Farm Daily Summaries Error]:', err.message)
        return res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการดึงประวัติ: ' + err.message })
    }
})

// -----------------------------------------------------------------
// GET: /api/Admin/farms/dashboard-trend
// กราฟเส้นหน้า dashboard: THI เฉลี่ยรายวัน 7 วัน (heatMetrics วิธีเดียวทั้งระบบ) + พยากรณ์ 3 วัน (forecastService)
// แยกจาก dashboard-stats เพราะหน้านั้นดึงซ้ำทุก 12 วินาที ส่วนนี้หนักกว่าและเปลี่ยนช้า
// วันที่ข้อมูลไม่พอให้ avg_thi = null (ค่าเฉลี่ยจากไม่กี่ชั่วโมงเอียงตามช่วงเวลาที่มีข้อมูล)
// -----------------------------------------------------------------
const TREND_DAYS = 7
const TREND_MIN_DATA_H = 12      // เท่ากับเกณฑ์นับวันเครียดติดต่อกัน
const TREND_TODAY_MIN_DATA_H = 6
const TREND_MAX_FARMS = 8
router.get('/dashboard-trend', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { rows: farms } = await db.query(`
            SELECT f.*, to_jsonb(f)->>'hf_profile' AS hf_profile
            FROM tb_farms f
            ORDER BY f.created_at ASC NULLS LAST
            LIMIT ${TREND_MAX_FARMS}
        `)
        // ทุกฟาร์มพร้อมกัน: ตอนพยากรณ์อากาศล่ม จะรอแค่ timeout เดียว ไม่ใช่ timeout x จำนวนฟาร์ม
        const perFarm = await Promise.all(farms.map(async (farm) => {
            const profile = getFarmProfile(farm)
            const days = await dailySeries(farm.id_farms, profile, TREND_DAYS)
            if (!days.some(d => d.has_data)) return null
            const forecast = await generateBaselineForecast(farm).catch(fcErr => {
                console.warn('[Dashboard Trend] forecast error:', fcErr.message)
                return null
            })
            return { farm, profile, days, forecast }
        }))
        const out = []
        for (const item of perFarm.filter(Boolean)) {
            const { farm, profile, days, forecast } = item
            out.push({
                id: farm.id_farms,
                name: farm.name_farms || 'ฟาร์ม',
                profile,
                thresholds: getThresholds(profile),
                days: days.map(d => {
                    const enough = d.data_hours >= (d.is_today ? TREND_TODAY_MIN_DATA_H : TREND_MIN_DATA_H)
                    return {
                        date: d.date,
                        is_today: d.is_today,
                        avg_thi: enough ? d.avg_thi : null,
                        max_thi: enough ? d.max_thi : null,
                        data_hours: d.data_hours,
                        coverage_pct: d.coverage_pct,
                        level: enough ? d.daily_mean_level : null
                    }
                }),
                forecast: forecast ? {
                    engine: forecast.engine,
                    model_name: forecast.model_name,
                    method_th: forecast.method_th,
                    evaluation_note: forecast.evaluation_note,
                    insufficient_data: forecast.insufficient_data,
                    reason: forecast.reason || null,
                    fallback_reason: forecast.fallback_reason || null,
                    adjusted: forecast.adjusted ?? null,
                    points: (forecast.forecasts || []).map(f => ({
                        date: f.target_date || bkkDate(new Date(Date.now() + f.horizon_days * 86400e3)),
                        predicted_thi: f.predicted_thi,
                        risk_level: f.risk_level
                    }))
                } : null
            })
        }
        return res.json({
            success: true,
            trend: {
                days: TREND_DAYS,
                min_data_hours: TREND_MIN_DATA_H,
                today_min_data_hours: TREND_TODAY_MIN_DATA_H,
                farms: out
            }
        })
    } catch (err) {
        console.error('[Dashboard Trend] error:', err.message)
        return res.status(500).json({ success: false, message: 'ดึงข้อมูลแนวโน้มไม่สำเร็จ' })
    }
})

// -----------------------------------------------------------------
// 4.9 GET: /api/Admin/farms/dashboard-stats
// ดึงข้อมูลสถิติภาพรวมเครือข่ายสำหรับหน้า Executive Command Center Dashboard
// -----------------------------------------------------------------
router.get('/dashboard-stats', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        // 1. ดึงข้อมูลฟาร์มทั้งหมด
        // to_jsonb(...)->>'hf_profile' ใช้ได้ทั้งก่อนและหลังรัน migration
        const farmsRes = await db.query(`SELECT id_farms, name_farms, created_at, to_jsonb(tb_farms)->>'hf_profile' AS hf_profile FROM tb_farms`)
        const profileByFarm = new Map(farmsRes.rows.map(f => [String(f.id_farms), getFarmProfile(f)]))
        const totalFarms = farmsRes.rows.length

        // คำนวณฟาร์มใหม่ในเดือนนี้
        const startOfMonth = new Date()
        startOfMonth.setDate(1)
        startOfMonth.setHours(0, 0, 0, 0)
        const newThisMonth = farmsRes.rows.filter(f => f.created_at && new Date(f.created_at) >= startOfMonth).length

        // 2. ดึงข้อมูลอุปกรณ์ทั้งหมด
        const devicesRes = await db.query(`SELECT id_devices, id_farms, status, last_seen_at FROM tb_devices`)
        const totalDevices = devicesRes.rows.length
        const now = Date.now()
        const onlineDevices = devicesRes.rows.filter(d => {
            if (!d.last_seen_at) return false
            const diffMs = now - new Date(d.last_seen_at).getTime()
            return diffMs >= 0 && diffMs < 10 * 60 * 1000 // ภายใน 10 นาที
        }).length
        const offlineDevices = totalDevices - onlineDevices
        const onlineRate = totalDevices > 0 ? Math.round((onlineDevices / totalDevices) * 100) : 0

        // 3. ดึงค่าเซ็นเซอร์ล่าสุดของแต่ละฟาร์ม/อุปกรณ์
        const latestReadingsRes = await db.query(`
            -- ค่าล่าสุดของแต่ละฟาร์ม: ดึงทีละฟาร์มจาก index (id_farms, recorded_at) แทนการอ่านทั้งตาราง
            SELECT sr.*, f.name_farms, d.serial_no, d.name_devices
            FROM tb_farms f
            CROSS JOIN LATERAL (
                SELECT * FROM tb_sensor_readings s
                WHERE s.id_farms = f.id_farms
                ORDER BY s.recorded_at DESC
                LIMIT 1
            ) sr
            LEFT JOIN tb_devices d ON d.id_devices = sr.id_devices
            ORDER BY f.id_farms
        `)
        const latestReadings = latestReadingsRes.rows

        const thiList = []
        const tempList = []
        const humList = []
        let countNormal = 0
        let countMild = 0
        let countModerate = 0
        let countSevere = 0
        const alertItems = []

        latestReadings.forEach((r, idx) => {
            const t = r.temperature_c != null ? parseFloat(r.temperature_c) : null
            const rh = r.humidity_pct != null ? parseFloat(r.humidity_pct) : null
            const thi = calcThi(t, rh) ?? (r.thi != null ? parseFloat(r.thi) : null)
            const farmKey = String(r.id_farms || '')
            const level = getRiskLevel(thi, profileByFarm.get(farmKey))

            if (t !== null) tempList.push(t)
            if (rh !== null) humList.push(rh)
            if (thi === null) return
            thiList.push(thi)
            if (level === 'normal') {
                countNormal++
                return
            }
            if (level === 'mild') countMild++
            else if (level === 'moderate') countModerate++
            else countSevere++

            const ALERT_TEXT = {
                mild: { issue: `ดัชนี THI ${thi} (เฝ้าระวังความร้อน)`, status: 'acknowledged', action: 'เปิดพัดลมระบายอากาศ' },
                moderate: { issue: `ดัชนี THI ${thi} (เครียดจากความร้อน)`, status: 'new', action: 'เปิดพัดลม + ระบบพ่นหมอก (งดพ่นหมอกถ้าความชื้น ≥ 75%)' },
                severe: { issue: `🚨 ดัชนี THI ${thi} (วิกฤต เสี่ยงแม่โคหอบ)`, status: 'new', action: 'ลดความร้อนฉุกเฉินทันที' }
            }[level]
            alertItems.push({
                id: `alert-${r.id_farms || idx}`,
                farm_id: r.id_farms,
                farm_code: `F0${idx + 1}`,
                name_farms: r.name_farms || 'ฟาร์มไม่ระบุชื่อ',
                device_serial: r.serial_no || 'N/A',
                level: toAlertLevel(level),
                risk_level: level,
                thi,
                temperature_c: t,
                issue_description: ALERT_TEXT.issue,
                workflow_status: ALERT_TEXT.status,
                workflow_text: ALERT_TEXT.action,
                detected_at: r.recorded_at
            })
        })

        // 4. สรุปค่าเฉลี่ยดัชนีความร้อนของเครือข่าย
        // ไม่มีข้อมูล = null (ไม่เติมค่าสมมติ)
        const avgThi = thiList.length ? parseFloat((thiList.reduce((a, b) => a + b, 0) / thiList.length).toFixed(1)) : null
        const avgTemp = tempList.length ? parseFloat((tempList.reduce((a, b) => a + b, 0) / tempList.length).toFixed(1)) : null
        const avgHum = humList.length ? parseFloat((humList.reduce((a, b) => a + b, 0) / humList.length).toFixed(1)) : null

        // ภาพรวมเครือข่ายใช้เกณฑ์ค่าเริ่มต้น
        const statusLevel = getRiskLevel(avgThi, 'default')
        const STATUS_TEXT = {
            normal: 'ปกติ (Comfort Zone)',
            mild: 'เฝ้าระวัง (Mild)',
            moderate: 'เครียดจากความร้อน (Moderate)',
            severe: 'วิกฤต (Severe)'
        }
        const statusText = statusLevel ? STATUS_TEXT[statusLevel] : 'ยังไม่มีข้อมูล'

        // ความครบถ้วนของข้อมูล 24 ชม. (firmware ส่งทุก 15 วินาที = 5,760 รายการ/วัน/อุปกรณ์)
        const EXPECTED_READINGS_PER_DEVICE_DAY = 86400 / 15
        const completenessRes = await db.query(`
            SELECT COUNT(*)::int AS readings, COUNT(DISTINCT id_devices)::int AS devices
            FROM tb_sensor_readings
            WHERE recorded_at > NOW() - INTERVAL '24 hours'
        `)
        const { readings: readings24h, devices: devices24h } = completenessRes.rows[0]
        const completenessPct = devices24h > 0
            ? parseFloat(Math.min(100, (readings24h / (devices24h * EXPECTED_READINGS_PER_DEVICE_DAY)) * 100).toFixed(1))
            : null

        // 5. ดึงจำนวนประวัติการอ่านทั้งหมดใน tb_sensor_readings
        const totalReadingsRes = await db.query(`SELECT COUNT(*) FROM tb_sensor_readings`)
        const totalReadings = parseInt(totalReadingsRes.rows[0].count, 10) || 0

        return res.json({
            success: true,
            stats: {
                farms: {
                    total: totalFarms,
                    growth: `+${newThisMonth} ฟาร์มใหม่เดือนนี้`
                },
                devices: {
                    total: totalDevices,
                    online: onlineDevices,
                    offline: offlineDevices,
                    online_rate: onlineRate
                },
                thi: {
                    average: avgThi,
                    temp_average: avgTemp,
                    hum_average: avgHum,
                    status: statusText,
                    status_level: statusLevel
                },
                alerts: {
                    active_count: alertItems.length,
                    pending_ack: alertItems.filter(a => a.workflow_status === 'new').length,
                    items: alertItems
                },
                distribution: {
                    normal: countNormal,
                    mild: countMild,
                    moderate: countModerate,
                    severe: countSevere
                },
                diagnostics: {
                    total_readings: totalReadings,
                    readings_last_24h: readings24h,
                    devices_reporting_24h: devices24h,
                    completeness_pct: completenessPct,
                    missing_rate_pct: completenessPct != null ? parseFloat((100 - completenessPct).toFixed(1)) : null
                }
            }
        })
    } catch (err) {
        console.error('[Dashboard Stats API Error]:', err.message)
        return res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการคำนวณสถิติแดชบอร์ด: ' + err.message })
    }
})

// 5. GET: /api/Admin/farms/:id
router.get('/:id', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params

        let farm = null
        if (isUUID(id)) {
            const { rows } = await db.query(`SELECT * FROM tb_farms WHERE id_farms = $1 LIMIT 1`, [id])
            if (rows.length > 0) farm = rows[0]
        } else {
            // ลองค้นหาด้วย id_farms ที่เป็นตัวเลขหรือข้อความก่อน
            const { rows } = await db.query(`SELECT * FROM tb_farms WHERE id_farms::text = $1 LIMIT 1`, [id])
            if (rows.length > 0) {
                farm = rows[0]
            } else {
                const nameRes = await db.query(`SELECT * FROM tb_farms WHERE name_farms ILIKE $1 LIMIT 1`, [`%${id}%`])
                if (nameRes.rows.length > 0) farm = nameRes.rows[0]
            }
        }

        if (!farm) {
            return res.status(404).json({
                success: false,
                message: 'ไม่พบข้อมูลฟาร์ม'
            })
        }

        const profile = getFarmProfile(farm)
        const thresholds = getThresholds(profile)

        // ดึงอุปกรณ์ที่ผูกกับฟาร์ม
        let device = null
        try {
            const devRes = await db.query(`
                SELECT id_devices, name_devices, serial_no, status, type, last_seen_at,
                       to_jsonb(tb_devices)->>'last_heartbeat_at' AS last_heartbeat_at,
                       to_jsonb(tb_devices)->'health' AS health
                FROM tb_devices
                WHERE id_farms = $1
                ORDER BY last_seen_at DESC NULLS LAST
                LIMIT 1
            `, [farm.id_farms])
            if (devRes.rows.length > 0) {
                device = devRes.rows[0]
            }
        } catch (devErr) {
            console.warn('[Farm Detail API] Device query fallback:', devErr.message)
        }

        // ดึงค่าเซ็นเซอร์ล่าสุด
        let latestReading = null
        try {
            // ค้นหาผ่านอุปกรณ์ที่ผูกกับฟาร์มเป็นหลักก่อน (สอดคล้องกับ tb_devices.id_farms)
            let res = await db.query(`
                SELECT sr.*, d.serial_no, d.name_devices, d.status AS device_status, d.last_seen_at
                FROM tb_sensor_readings sr
                JOIN tb_devices d ON d.id_devices = sr.id_devices
                WHERE d.id_farms = $1
                ORDER BY sr.recorded_at DESC
                LIMIT 1
            `, [farm.id_farms])

            // หากไม่พบผ่าน devices ให้ลองค้นหาตรงจาก sr.id_farms (เผื่อกรณีไม่มี device mapping)
            if (res.rows.length === 0) {
                try {
                    const altRes = await db.query(`
                        SELECT sr.*, d.serial_no, d.name_devices, d.status AS device_status, d.last_seen_at
                        FROM tb_sensor_readings sr
                        LEFT JOIN tb_devices d ON d.id_devices = sr.id_devices
                        WHERE sr.id_farms = $1
                        ORDER BY sr.recorded_at DESC
                        LIMIT 1
                    `, [farm.id_farms])
                    if (altRes.rows.length > 0) res = altRes
                } catch (altErr) {
                    // id_farms อาจไม่มีในคอลัมน์ tb_sensor_readings
                }
            }

            if (res.rows.length > 0) {
                latestReading = res.rows[0]
                latestReading.thi = calcThi(latestReading.temperature_c, latestReading.humidity_pct) ?? (latestReading.thi != null ? parseFloat(latestReading.thi) : null)
                latestReading.stress_level = getRiskLevel(latestReading.thi, profile)
                latestReading.id = latestReading.id_sensor_readings || latestReading.id
            }
        } catch (err) {
            console.warn('[Farm Detail API] Latest reading query error:', err.message)
        }

        // กล่องออนไลน์ = ติดต่อมา (ค่าเซ็นเซอร์หรือ heartbeat) ภายใน BOX_ONLINE_MIN นาที
        // (เดิม 2 นาที: heartbeat มาทุก 5 นาที กล่องที่เซ็นเซอร์เสียจึงขึ้นออฟไลน์เกือบตลอด)
        let lastActiveTime = 0
        if (device && device.last_seen_at) {
            lastActiveTime = Math.max(lastActiveTime, new Date(device.last_seen_at).getTime())
        }
        if (latestReading && latestReading.recorded_at) {
            lastActiveTime = Math.max(lastActiveTime, new Date(latestReading.recorded_at).getTime())
        }
        const isDeviceOnline = lastActiveTime > 0 && (Date.now() - lastActiveTime) < BOX_ONLINE_MIN * 60 * 1000
        if (device) {
            device.status = isDeviceOnline ? 'online' : 'offline'
            // สถานะละเอียดจาก heartbeat: ออนไลน์แต่เซ็นเซอร์เสีย / ส่งไม่ทัน / ขาดการติดต่อ
            device.health_summary = summarizeHealth({
                last_heartbeat_at: device.last_heartbeat_at, health: device.health,
                last_reading_at: latestReading?.recorded_at, last_seen_at: device.last_seen_at
            })
            delete device.health
        }

        // ประวัติ 24 ชม. (เฉลี่ยทุก 5 นาที) และสรุป 24 ชม. จากค่าดิบทั้งหมด ดู services/farmHistory.js
        let history = []
        let daily_summary = null
        try {
            ({ history, daily_summary } = await getFarm24h(farm.id_farms, profile))
        } catch (err) {
            console.warn('[Farm Detail API] History readings query error:', err.message)
        }

        // พยากรณ์ 3 วัน: พยากรณ์อากาศ + ปรับตามโรงเรือน (สำรอง: ค่าเฉลี่ย 72 ชม.) ดู services/forecastService.js
        let lstm_forecast = null
        try {
            lstm_forecast = await generateBaselineForecast(farm)
        } catch (fcErr) {
            console.warn('[Farm Detail API] forecast error:', fcErr.message)
        }

        // ตรวจสอบความต่อเนื่องของสัญญาณเซ็นเซอร์ (Data Continuity & Gap Alert)
        const gapAlert = device || latestReading ? buildGapAlert(latestReading?.recorded_at || null, isDeviceOnline) : null

        // ดึงข้อมูลเจ้าของฟาร์ม
        let owner = null
        if (farm.id_users) {
            try {
                const uRes = await db.query(`SELECT id_users, name_users, organization, phone, email FROM tb_users WHERE id_users = $1`, [farm.id_users])
                if (uRes.rows.length > 0) owner = uRes.rows[0]
            } catch (uErr) {
                console.warn('[Farm Detail API] Owner query fallback:', uErr.message)
            }
        }

        // ดึงบันทึก Daily Summary ของวันนี้ (หากรัน Daily Batch ไว้แล้ว)
        let saved_daily_summary = null
        try {
            const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())
            const dsRes = await db.query(`
                SELECT * FROM tb_farm_daily_summaries 
                WHERE id_farms = $1 AND summary_date = $2
            `, [farm.id_farms, todayStr])
            if (dsRes.rows.length > 0) {
                saved_daily_summary = dsRes.rows[0]
            }
        } catch (dsErr) {
            console.warn('[Farm Detail API] Saved daily summary query error:', dsErr.message)
        }

        // ผลที่บันทึกตอน 20:00 ใช้ได้ถ้าเป็นเวอร์ชันปัจจุบัน แต่ถ้าตอนนั้นใช้วิธีสำรอง (API ล่ม) และตอนนี้ได้พยากรณ์อากาศแล้ว ให้ใช้ผลล่าสุด
        const savedForecast = saved_daily_summary?.lstm_forecast
        const useSaved = isCurrentForecast(savedForecast)
            && !(String(lstm_forecast?.engine || '').startsWith('openmeteo') && !String(savedForecast.engine || '').startsWith('openmeteo'))

        // วันที่ THI เฉลี่ยรายวันถึงระดับเครียดติดต่อกัน (heatMetrics)
        let streak = null
        try {
            streak = stressStreak(await dailySeries(farm.id_farms, profile, 14), profile)
        } catch (stErr) {
            console.warn('[Farm Detail API] streak error:', stErr.message)
        }

        // พฤติกรรมวัวจากกล้อง (ผล YOLO จริง) ไม่มีกล้อง/ตารางยังไม่มี = null
        let camera_behavior = null
        try {
            camera_behavior = await getCameraBehavior(farm.id_farms)
        } catch (camErr) {
            console.warn('[Farm Detail API] camera behavior error:', camErr.message)
        }

        // อากาศภายนอก (Open-Meteo) โหลดแยกที่ GET /:id/outdoor-weather ไม่ให้หน้าฟาร์มต้องรอ API ภายนอก

        return res.json({
            success: true,
            farm,
            owner,
            device,
            camera_behavior,
            streak,
            method: getMethod(profile),
            latest_sensor: latestReading || (history.length > 0 ? history[history.length - 1] : null),
            daily_summary,
            saved_daily_summary,
            history,
            // ผลพยากรณ์ที่บันทึกจากเวอร์ชันเก่า (มีตัวเลขความแม่นยำปลอม) จะไม่ถูกนำมาแสดง
            lstm_forecast: useSaved ? savedForecast : lstm_forecast,
            hf_profile: profile,
            thresholds,
            gap_alert: gapAlert
        })
    } catch (err) {
        console.error('[Get Farm Detail Error]:', err.message)
        return res.status(500).json({
            success: false,
            message: 'Error fetching farm detail: ' + err.message
        })
    }
})

// 5.1 GET: /api/Admin/farms/:id/outdoor-weather  (?refresh=1 ข้ามแคช 30 นาที)
// อากาศภายนอกจาก Open-Meteo + เทียบรายชั่วโมงกับในโรงเรือน ดู services/outdoorWeather.js
router.get('/:id/outdoor-weather', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params
        if (!isUUID(id)) return res.status(400).json({ success: false, message: 'id ฟาร์มไม่ถูกต้อง' })
        const { rows } = await db.query(`SELECT * FROM tb_farms WHERE id_farms = $1 LIMIT 1`, [id])
        if (!rows.length) return res.status(404).json({ success: false, message: 'ไม่พบข้อมูลฟาร์ม' })
        const outdoor_weather = await getFarmOutdoorComparison(rows[0], { refresh: req.query.refresh === '1' })
        return res.json({ success: true, outdoor_weather })
    } catch (err) {
        console.error('[Outdoor Weather Route] error:', err.message)
        return res.status(500).json({ success: false, message: 'ดึงข้อมูลอากาศภายนอกไม่สำเร็จ' })
    }
})

// GET: /api/Admin/farms/:id/cow-behavior?date=YYYY-MM-DD&cowId=uuid
// พฤติกรรมวัวเป้าหมาย 1 วัน (นอน/ยืน/กิน/ไม่เห็นในภาพ) + THI วันเดียวกัน สำหรับกราฟหน้ารายละเอียดฟาร์ม
router.get('/:id/cow-behavior', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const { id } = req.params
        const { date, cowId } = req.query
        if (!isUUID(id)) return res.status(400).json({ success: false, message: 'id ฟาร์มไม่ถูกต้อง' })
        if (cowId && !isUUID(cowId)) return res.status(400).json({ success: false, message: 'id วัวไม่ถูกต้อง' })
        // new Date รับ 2026-02-30 แล้วเลื่อนเป็นเดือนถัดไป จึงเทียบกลับว่าเป็นวันเดิม
        if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(dayWindow(date).from.getTime()) || bkkDate(dayWindow(date).from) !== date)) {
            return res.status(400).json({ success: false, message: 'วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD' })
        }
        const { rows } = await db.query(`SELECT * FROM tb_farms WHERE id_farms = $1 AND deleted_at IS NULL LIMIT 1`, [id])
        if (!rows.length) return res.status(404).json({ success: false, message: 'ไม่พบข้อมูลฟาร์ม' })
        const cow_behavior = await getCowBehaviorDay(rows[0], { date, cowId })
        if (cowId && !cow_behavior.cow) return res.status(404).json({ success: false, message: 'ไม่พบวัวตัวนี้ในฟาร์ม' })
        return res.json({ success: true, cow_behavior })
    } catch (err) {
        console.error('[Cow Behavior Route] error:', err.message)
        return res.status(500).json({ success: false, message: 'ดึงข้อมูลพฤติกรรมวัวไม่สำเร็จ' })
    }
})

// ตรวจ id ฟาร์ม/วัว/วันที่ แบบเดียวกับ /cow-behavior แล้วคืนแถวฟาร์ม (ตอบ error เองแล้วคืน null)
const cowDayParams = async (req, res) => {
    const { id } = req.params
    const { date, cowId } = req.query
    if (!isUUID(id)) { res.status(400).json({ success: false, message: 'id ฟาร์มไม่ถูกต้อง' }); return null }
    if (cowId && !isUUID(cowId)) { res.status(400).json({ success: false, message: 'id วัวไม่ถูกต้อง' }); return null }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(dayWindow(date).from.getTime()) || bkkDate(dayWindow(date).from) !== date) {
        res.status(400).json({ success: false, message: 'วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD' }); return null
    }
    const { rows } = await db.query(`SELECT * FROM tb_farms WHERE id_farms = $1 AND deleted_at IS NULL LIMIT 1`, [id])
    if (!rows.length) { res.status(404).json({ success: false, message: 'ไม่พบข้อมูลฟาร์ม' }); return null }
    return rows[0]
}

// GET: /api/Admin/farms/:id/cow-behavior/export?date=YYYY-MM-DD&kind=snapshots|bouts&cowId=uuid
// CSV ของวัวเป้าหมาย 1 วัน (รายภาพ หรือรายช่วง) ไว้ใช้ในเปเปอร์/Excel
router.get('/:id/cow-behavior/export', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const kind = req.query.kind === 'bouts' ? 'bouts' : 'snapshots'
        const farm = await cowDayParams(req, res)
        if (!farm) return
        const out = await buildCowBehaviorCsv(farm, { date: req.query.date, cowId: req.query.cowId, kind })
        if (!out) return res.status(404).json({ success: false, message: 'ยังไม่มีวัวที่ติดตามในฟาร์มนี้' })
        res.set('Content-Type', 'text/csv; charset=utf-8')
        res.set('Content-Disposition', `attachment; filename="${out.filename}"`)
        res.set('Cache-Control', 'no-store')
        return res.send(out.csv)
    } catch (err) {
        console.error('[Cow Behavior Export] error:', err.message)
        return res.status(500).json({ success: false, message: 'ส่งออกข้อมูลพฤติกรรมวัวไม่สำเร็จ' })
    }
})

// GET: /api/Admin/farms/:id/cow-behavior/images?date=YYYY-MM-DD&cowId=uuid
// ภาพรายชั่วโมงของวันนั้น + กรอบวัวเป้าหมายในแต่ละภาพ (ตรวจด้วยตาว่าติดตามถูกตัว)
router.get('/:id/cow-behavior/images', verifyToken, requireRole('admin'), async (req, res) => {
    try {
        const farm = await cowDayParams(req, res)
        if (!farm) return
        const out = await getCowDayImages(farm, { date: req.query.date, cowId: req.query.cowId })
        return res.json({ success: true, date: req.query.date, ...out })
    } catch (err) {
        console.error('[Cow Behavior Images] error:', err.message)
        return res.status(500).json({ success: false, message: 'ดึงภาพของวัวเป้าหมายไม่สำเร็จ' })
    }
})

// 6. PUT: /api/Admin/farms/:id
router.put('/:id', verifyToken, requireRole('admin'), async (req, res) => {
    const client = await db.pool.connect()
    try {
        const { id } = req.params
        const { 
            name_farms, name, 
            province, district, address, 
            barn_unit, id_users,
            barn_height_m, roof_type, cooling_system, 
            id_devices,
            hf_profile
        } = req.body
        const farmName = (name_farms || name || '').trim()

        if (hf_profile !== undefined && !PROFILES[hf_profile]) {
            return res.status(400).json({ success: false, message: `hf_profile ต้องเป็น ${Object.keys(PROFILES).join(' หรือ ')}` })
        }

        if (!farmName) {
            return res.status(400).json({ success: false, message: 'กรุณากรอกชื่อฟาร์ม' })
        }

        await client.query('BEGIN')

        const { rows } = await client.query(
            `UPDATE tb_farms 
             SET name_farms = $1, province = COALESCE($2, province), district = COALESCE($3, district), address = $4,
                 barn_unit = COALESCE($5, barn_unit),
                 id_users = CASE WHEN $6::text IS NOT NULL AND $6::text != '' THEN $6::uuid ELSE id_users END,
                 barn_height_m = COALESCE($7, barn_height_m), roof_type = COALESCE($8, roof_type),
                 cooling_system = COALESCE($9, cooling_system), updated_at = NOW()
             WHERE id_farms = $10 RETURNING *`,
            [
                // ไม่ส่งมา = เก็บค่าเดิม (เดิมเขียนทับด้วยค่าเริ่มต้นทุกครั้งที่แก้ไขฟาร์ม)
                farmName,
                province ? province.trim() : null,
                district ? district.trim() : null,
                address ? address.trim() : null,
                barn_unit ? barn_unit.trim() : null,
                id_users && isUUID(id_users) ? id_users : null,
                barn_height_m ? parseFloat(barn_height_m) : null,
                roof_type ? roof_type.trim() : null,
                cooling_system ? cooling_system.trim() : null,
                id
            ]
        )

        if (rows.length === 0) {
            await client.query('ROLLBACK')
            return res.status(404).json({ success: false, message: 'ไม่พบฟาร์มที่ต้องการแก้ไข' })
        }

        // ต้องรัน migrations/20261021_farm_hf_profile.sql ก่อน
        if (hf_profile !== undefined) {
            const profRes = await client.query(`UPDATE tb_farms SET hf_profile = $1 WHERE id_farms = $2 RETURNING *`, [hf_profile, id])
            rows[0] = profRes.rows[0]
        }

        // เบอร์สัตวแพทย์ (migrations/20261024_farm_vet_phone.sql) ยังไม่รัน migration = ข้าม ไม่ให้การบันทึกฟาร์มล้ม
        if (req.body.vet_phone !== undefined) {
            const vetPhone = String(req.body.vet_phone || '').trim()
            if (vetPhone && !/^[0-9+\-\s]{9,20}$/.test(vetPhone)) {
                await client.query('ROLLBACK')
                return res.status(400).json({ success: false, message: 'เบอร์สัตวแพทย์ไม่ถูกต้อง (ตัวเลข 9-20 หลัก)' })
            }
            await client.query('SAVEPOINT vet_phone')
            try {
                const vpRes = await client.query(`UPDATE tb_farms SET vet_phone = $1 WHERE id_farms = $2 RETURNING *`, [vetPhone || null, id])
                rows[0] = vpRes.rows[0]
            } catch (vpErr) {
                await client.query('ROLLBACK TO SAVEPOINT vet_phone')
                console.warn('[Update Farm] vet_phone not saved (run migration 20261024_farm_vet_phone.sql):', vpErr.message)
            }
        }

        // พิกัดฟาร์ม (migrations/20261027_farm_coordinates.sql) ยังไม่รัน migration = ข้าม
        if (req.body.latitude !== undefined || req.body.longitude !== undefined) {
            const coords = parseFarmCoordinates(req.body.latitude, req.body.longitude)
            if (coords.error) {
                await client.query('ROLLBACK')
                return res.status(400).json({ success: false, message: coords.error })
            }
            await client.query('SAVEPOINT farm_coords')
            try {
                const cRes = await client.query(
                    `UPDATE tb_farms SET latitude = $1, longitude = $2 WHERE id_farms = $3 RETURNING *`,
                    [coords.latitude, coords.longitude, id]
                )
                rows[0] = cRes.rows[0]
            } catch (cErr) {
                await client.query('ROLLBACK TO SAVEPOINT farm_coords')
                console.warn('[Update Farm] coordinates not saved (run migration 20261027_farm_coordinates.sql):', cErr.message)
            }
        }

        // เวลารีดนม/ให้อาหาร (migrations/20261026_farm_routine_times.sql) ยังไม่รัน migration = ข้าม เหมือน vet_phone
        if (req.body.milking_times !== undefined || req.body.feeding_times !== undefined) {
            const milking = parseRoutineTimes(req.body.milking_times, MAX_MILKING_TIMES, 'เวลารีดนม')
            const feeding = parseRoutineTimes(req.body.feeding_times, MAX_FEEDING_TIMES, 'เวลาให้อาหาร')
            const timeErr = milking.error || feeding.error
            if (timeErr) {
                await client.query('ROLLBACK')
                return res.status(400).json({ success: false, message: timeErr })
            }
            await client.query('SAVEPOINT routine_times')
            try {
                const rtRes = await client.query(
                    `UPDATE tb_farms SET milking_times = COALESCE($1, milking_times), feeding_times = COALESCE($2, feeding_times)
                     WHERE id_farms = $3 RETURNING *`,
                    [milking.times, feeding.times, id]
                )
                rows[0] = rtRes.rows[0]
            } catch (rtErr) {
                await client.query('ROLLBACK TO SAVEPOINT routine_times')
                console.warn('[Update Farm] routine times not saved (run migration 20261026_farm_routine_times.sql):', rtErr.message)
            }
        }

        if (id_devices) {
            if (isUUID(id_devices)) {
                await client.query(`UPDATE tb_devices SET id_farms = $1 WHERE id_devices = $2`, [id, id_devices])
            } else {
                await client.query(`UPDATE tb_devices SET id_farms = $1 WHERE serial_no = $2`, [id, String(id_devices).trim()])
            }
            await claimUnassignedReadings(client, id)
        }

        // จัดการผูก/แก้ไขกล้องวงจรปิดประจำฟาร์ม
        const camData = req.body.camera || (req.body.has_camera ? req.body : null)
        if (camData && (camData.camera_ip || camData.ip_address)) {
            const camIp = String(camData.camera_ip || camData.ip_address).trim()
            if (camIp) {
                const camName = String(camData.camera_name || `${farmName} Camera 1`).trim()
                const camUser = String(camData.camera_user || camData.username || 'admin').trim()
                const camPass = String(camData.camera_pass || camData.password || '').trim()
                const camPort = Number(camData.camera_rtsp_port || camData.rtsp_port) || 554
                const camCh = Number(camData.channel_no) || 1
                const existingCam = await client.query(`SELECT id, password_encrypted, username, brand, model FROM cctv_cameras WHERE farm_id = $1 ORDER BY created_at ASC LIMIT 1`, [id])
                // ไม่ส่งยี่ห้อ/รุ่นมา = ใช้ค่าเดิมของกล้อง (เดิมถูกตั้งกลับเป็น Hikvision ทุกครั้งที่แก้ไขฟาร์ม)
                const prevCam = existingCam.rows[0] || {}
                const camBrand = String(camData.brand || prevCam.brand || 'Dahua').trim()
                const camModel = String(camData.model || prevCam.model || '').trim()
                // ไม่กรอกรหัสใหม่ = ใช้รหัสเดิมที่เก็บไว้ (เข้ารหัสอยู่แล้ว ไม่ต้องแปลงซ้ำ)
                let finalPass = camPass ? encryptSecret(camPass) : ''
                if (!finalPass && existingCam.rows.length > 0) {
                    finalPass = existingCam.rows[0].password_encrypted || ''
                }

                const { mainStreamUrl, subStreamUrl } = buildRtspUrls({ brand: camBrand, ip: camIp, port: camPort, channel: camCh })

                if (existingCam.rows.length > 0) {
                    await client.query(`
                        UPDATE cctv_cameras
                        SET camera_name = $1, brand = $2, model = $3, ip_address = $4,
                            rtsp_port = $5, username = $6, password_encrypted = $7, channel_no = $8,
                            main_stream_url = $9, sub_stream_url = $10, is_active = TRUE, updated_at = NOW()
                        WHERE id = $11
                    `, [
                        camName, camBrand, camModel, camIp,
                        camPort, camUser, finalPass, camCh, mainStreamUrl, subStreamUrl, existingCam.rows[0].id
                    ])
                } else {
                    await client.query(`
                        INSERT INTO cctv_cameras (
                            farm_id, camera_name, barn_unit, brand, model, ip_address,
                            rtsp_port, http_port, username, password_encrypted, channel_no,
                            main_stream_url, sub_stream_url, is_active, is_simulation, created_at, updated_at
                        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 80, $8, $9, $10, $11, $12, TRUE, FALSE, NOW(), NOW())
                    `, [
                        id, camName, barn_unit ? barn_unit.trim() : 'Unit 1', camBrand, camModel, camIp,
                        camPort, camUser, finalPass, camCh, mainStreamUrl, subStreamUrl
                    ])
                }
            }
        } else if (req.body.has_camera === false) {
            await client.query(`UPDATE cctv_cameras SET is_active = FALSE WHERE farm_id = $1`, [id])
        }

        await client.query('COMMIT')

        return res.json({
            success: true,
            message: 'แก้ไขข้อมูลฟาร์มสำเร็จ!',
            farm: rows[0]
        })
    } catch (err) {
        await client.query('ROLLBACK')
        console.error('[Update Farm Error - Rollbacked]:', err.message)
        if (err instanceof CameraSecretError) return res.status(503).json({ success: false, message: err.message })
        return res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการแก้ไขฟาร์ม: ' + err.message })
    } finally {
        client.release()
    }
})

// 7. DELETE: /api/Admin/farms/:id (Database Transaction)
router.delete('/:id', verifyToken, requireRole('admin'), async (req, res) => {
    const { id } = req.params
    if (!id) return res.status(400).json({ success: false, message: 'Invalid ID' })

    const client = await db.pool.connect()
    try {
        await client.query('BEGIN')

        // 1. ปลดการผูกอุปกรณ์ก่อน
        await client.query(`UPDATE tb_devices SET id_farms = NULL WHERE id_farms = $1`, [id])

        // 2. ลบประวัติเซ็นเซอร์ของฟาร์มนี้
        await client.query(`DELETE FROM tb_sensor_readings WHERE id_farms = $1`, [id])

        // 3. ลบสมาชิกฟาร์ม
        await client.query(`DELETE FROM tb_farm_members WHERE id_farms = $1`, [id])

        // 4. ลบข้อมูลฟาร์ม
        const delRes = await client.query(`DELETE FROM tb_farms WHERE id_farms = $1 RETURNING id_farms`, [id])
        if (delRes.rows.length === 0) {
            await client.query('ROLLBACK')
            return res.status(404).json({ success: false, message: 'ไม่พบฟาร์มที่ต้องการลบ' })
        }

        await client.query('COMMIT')
        return res.json({
            success: true,
            message: 'ลบข้อมูลฟาร์มสำเร็จ!'
        })
    } catch (err) {
        await client.query('ROLLBACK')
        console.error('[Delete Farm Error - Rollbacked]:', err.message)
        return res.status(500).json({ success: false, message: 'เกิดข้อผิดพลาดในการลบฟาร์ม: ' + err.message })
    } finally {
        client.release()
    }
})

module.exports = router