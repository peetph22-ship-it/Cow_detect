const { Pool } = require('pg')

const queryTimeoutMs = Number(process.env.DB_QUERY_TIMEOUT_MS)
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
        rejectUnauthorized: false
    },
    max: 20,
    idleTimeoutMillis: 30000,
    // สคริปต์บนโน้ตบุ๊กตั้งให้นานขึ้นได้ (เน็ตบางที่ต่อ pooler ของ Supabase ช้า 5–30 วิ)
    connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 10000,
    // จับเวลาฝั่ง JS (ไม่ส่ง startup parameter ให้ Supabase pooler): เปิดเฉพาะตอนตั้ง env เช่น local_vision_worker
    ...(Number.isFinite(queryTimeoutMs) && queryTimeoutMs > 0 ? { query_timeout: queryTimeoutMs } : {})
})

// จับ error บน idle client เพื่อป้องกัน Node.js crash เมื่อ Supabase ปิด idle connection
pool.on('error', (err, client) => {
    console.warn('[PostgreSQL Pool Warning]: Idle client connection issue:', err.message)
})

module.exports = {
    query: (text, params) => pool.query(text, params),
    pool
}