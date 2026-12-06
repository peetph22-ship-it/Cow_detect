# 🐄 CowCare AI — เฝ้าระวังความร้อนในโรงเรือนคู่กับพฤติกรรมโคนมรายตัว สำหรับฟาร์มรายย่อยในไทย

[![System Status](https://img.shields.io/badge/Status-Field_Trial_Prep-24433a?style=for-the-badge)](docs/PROJECT_PLAN.md)
[![Vision Engine](https://img.shields.io/badge/Vision-YOLO26m_ONNX_(480px)_%2B_1--cow_tracking-d87939?style=for-the-badge)](https://onnxruntime.ai/)
[![Forecast Engine](https://img.shields.io/badge/Forecast-ECMWF_%2B_Sensor_Bias-19362e?style=for-the-badge)](https://open-meteo.com/)
[![Stack](https://img.shields.io/badge/Stack-Nuxt_4_|_Node.js_|_ESP32--S3_|_Supabase-3e7d4f?style=for-the-badge)](https://nuxt.com/)

> **"วัดความร้อนจริงในคอก (อุณหภูมิ ความชื้น THI) พยากรณ์ล่วงหน้า 3 วัน และดูว่าวัวที่เราเลือก 1 ตัว นอน ยืน กิน เดิน นานแค่ไหน ที่ THI เท่าไหร่ — จากกล้องวงจรปิดธรรมดา คลิกเลือกวัวครั้งเดียว ไม่ต้องติดอุปกรณ์บนตัววัว และไม่เคลมตัวเลขเกินจริง"**

---

## 📌 1. เป้าหมายและแนวทางของโปรเจกต์

### 1.1 แนวทางที่เปลี่ยนไป (พ.ย. 2569)

| | เดิม | ปัจจุบัน |
| :--- | :--- | :--- |
| **ข้อมูลหลัก** | อุณหภูมิ + ความชื้น → THI และพยากรณ์ | **2 สายข้อมูลคู่กัน:** THI ในคอก + **ท่าทางของวัวเป้าหมาย 1 ตัว** |
| **บทบาทของกล้อง** | นับวัวทั้งฝูงแยกท่า ใช้ตรวจความแม่นยำของระบบ | **ติดตามวัว 1 ตัวที่คลิกเลือกบนภาพ** (ผูกเบอร์หู) แล้วสร้างไทม์ไลน์ นอน/ยืน/กิน/เดิน พร้อม THI ของแต่ละช่วง |
| **ผลลัพธ์ที่ใช้** | ชั่วโมงเครียดของคอก | ชั่วโมงเครียดของคอก **+ เวลานอน/ยืนของวัวตัวนั้นเทียบกับ THI ขณะนั้น** |

### 1.2 ทำไมต้องดูทั้งความร้อนและพฤติกรรม
1. **เกณฑ์ความเครียดความร้อนของโคนมลูกผสมไทย (Boonkum et al., 2011; 2024):** น้ำนมเริ่มลดที่ THI เฉลี่ยรายวัน **74** (แม่โคสายเลือดโฮลสไตน์ $\ge 87.5\%$ ท้องที่ 3 ขึ้นไป) จุดเริ่มเครียดระดับประชากร **76** และลดเร็วขึ้นเมื่อ THI $\ge 82$ ระบบเตือน **ความเสี่ยงน้ำนมลด** ตามระดับความร้อนสะสมจริง โดยไม่ระบุกิโลกรัมหรือเปอร์เซ็นต์ที่ไม่ได้วัด
2. **THI บอกว่าคอกร้อนแค่ไหน แต่ไม่บอกว่าวัวแต่ละตัวรับมืออย่างไร:** การเปลี่ยนเวลานอนพักและการยืนเป็นพฤติกรรมที่สังเกตได้จากกล้อง ระบบจึงบันทึกท่าทางของวัวเป้าหมายคู่กับ THI ทุกช่วงเวลา (ใช้เชิงพรรณนา ยังไม่สรุปว่าวัวเครียดจากข้อมูลวันเดียว)
3. **การพักฟื้นตอนกลางคืน (Igono et al., 1992):** นับชั่วโมงช่วง 22:00–06:00 น. ที่ THI ต่ำกว่า 74 (เกณฑ์เฝ้าระวังของระบบสำหรับโคลูกผสมไทย ไม่ใช่ค่าจาก Igono ซึ่งศึกษาโฮลสไตน์ในเขตทะเลทราย)
4. **ความชื้นสูง ($\text{RH} \ge 75\%$):** แนะนำฉีดน้ำตัววัวเป็นช่วงร่วมกับพัดลมแรง แทนการพ่นหมอก (Penn State Extension)
5. **ออกแบบสำหรับฟาร์มรายย่อย:** เกษตรกรไม่ต้องกรอกข้อมูลรายวัน ใช้กล่องเซ็นเซอร์และกล้องวงจรปิดที่มีอยู่ ไม่ต้องใช้ปลอกคออัจฉริยะ

### 1.3 ขั้นตอนปัจจุบัน
**ทดลองภาคสนาม:** ติดตั้งที่ฟาร์มโคนม (สันทราย เชียงใหม่) แล้ว **6 ธ.ค. 2569** (11:15–15:35: เซ็นเซอร์ครบ 1,040/1,040, ภาพ 991/1,040 = 95.3%, รีบูต 0 · ตัวเลขจาก `hardware_report.js`) วันเก็บข้อมูลจริงตามแผนคือ **7 ธ.ค. 2569** กล้องทุก 15 วินาที เซ็นเซอร์ทุก 15 วินาที เปเปอร์ (ผู้พัฒนาจะส่งเอง ยังไม่เลือกเวที) **เน้นตัวกล่องอุปกรณ์** (ความต่อเนื่อง ความครบของข้อมูล ความแม่นของเซ็นเซอร์ ปริมาณเน็ต การใช้ไฟ ต้นทุน) ส่วนพฤติกรรมวัวเป้าหมายเป็นตัวอย่างการใช้งาน

**ผลทดสอบในบ้านล่าสุด (2–3 ธ.ค. 2569):** กล่องบนไฟ 12 V จากอะแดปเตอร์อย่างเดียว 18.8 ชม. (firmware 1.6.4, รอบภาพ 60 วิ) ออนไลน์ 100% รีบูต 0 เซ็นเซอร์ 4,513/4,513 ภาพ 622/622 ช่วงเสียบกล้อง · **3 ธ.ค. ทดสอบเต็ม 5 ชม. ที่รอบ 15 วิ (ไฟ 12 V อย่างเดียว):** รีบูต 0 เซ็นเซอร์ 1,200/1,200 ภาพ 1,200/1,200 server ยุ่ง 0% · ซ้อมเหตุขัดข้อง 5 ข้อ (หยุด worker, ถอดกล้อง, Restart Render, เน็ตดับ 41 นาที, ดึงปลั๊ก) กลับมาเองทุกข้อ เซ็นเซอร์ส่งย้อนหลังครบ · **4 ธ.ค. ซ้อมวิเคราะห์ข้อมูลครบทุกสคริปต์ผ่าน** · **รวมแล้วกล่องบนไฟ 12 V ไม่รีบูตต่อเนื่อง 95.6 ชม. (29 พ.ย.–3 ธ.ค.)**
รายละเอียด เกณฑ์ผ่านแต่ละระยะ และสถานะ ดูที่ [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md) · ขั้นตอนหน้างานและคืนวันที่ 6 ดูที่ [`docs/SITE_SURVEY_CHECKLIST.md`](docs/SITE_SURVEY_CHECKLIST.md)

---

## 🏛️ 2. สถาปัตยกรรมระบบตามที่ใช้งานจริง

```text
┌───────────────────────────────────────────────────────────────────────────────────┐
│ ชั้นที่ 1: อุปกรณ์หน้างานในโรงเรือน (BARN EDGE)                                     │
│                                                                                   │
│  [ กล่อง ESP32-S3 (firmware 1.6.4) + หัววัด SHT40 (I2C, SDA 11 / SCL 12, ไฟ 3.3V) ]  │
│    • ส่งอุณหภูมิ/ความชื้นทุก 15 วินาที ผ่าน HTTPS (ตรวจใบรับรอง + X-Device-Key)       │
│    • เน็ตหลุด → เก็บลงแฟลช (LittleFS) แล้วทยอยส่งเมื่อเน็ตกลับมา                     │
│    • รายงานสุขภาพกล่องทุก 5 นาที · watchdog รีบูตเมื่อค้าง · เน็ตค้าง 30 นาที = รีบูต   │
│    • ดึงภาพนิ่ง JPEG จากกล้อง Dahua ในวงแลน (HTTP Digest) ตามรอบที่ตั้งจากหน้าเว็บ     │
│      (15 วินาที–60 นาที; วันไปฟาร์มใช้ 15 วินาที, ค่าเริ่มต้นในเฟิร์มแวร์ 10 นาที)     │
│  [ กล้องวงจรปิด Dahua DH-IPC-HFW2231TP-ZAS-S2 (สายแลน, IP 192.168.1.108) ]          │
└─────────────────────────────────────────┬─────────────────────────────────────────┘
                                          │ HTTPS POST
                                          ▼
┌───────────────────────────────────────────────────────────────────────────────────┐
│ ชั้นที่ 2: Backend (Node.js Express บน Render แพ็ก 0.5 CPU) + Supabase             │
│                                                                                   │
│  ความร้อน: heatStress / heatMetrics / heatEvents / forecastService / outdoorWeather │
│  กล้อง:   VISION_MODE=remote (ใช้จริง): รับภาพ → คิว camera-samples/pending/       │
│           → โน้ตบุ๊กรัน scripts/local_vision_worker.js (YOLO26m ONNX 4 thread)       │
│           (Render 512 MB รัน YOLO เองไม่พอ: Out of memory ซ้ำ 27–28 พ.ย.)            │
│           → เก็บกรอบวัวทุกตัวต่อภาพใน cctv_behavior_telemetry.detections             │
│  วัวเป้าหมาย: cowTargetTracker (คลิกเลือก/ติดตามทุกภาพใหม่/คำนวณย้อนหลัง)             │
│           → cowTracking (จับคู่ตำแหน่ง, รวมช่วงพฤติกรรม, การเดิน)                      │
│           → cowBehaviorTimeline (ไทม์ไลน์ + THI ของแต่ละช่วง + สรุปเวลา)              │
│  ภาพตัวอย่างรายชั่วโมง + JSON ผลโมเดล → Supabase Storage (camera-samples)            │
│  โหมดเก็บภาพทุกภาพ (ช่วงเวลาที่ตั้ง) → camera-samples/collect/ (วันไปฟาร์ม)          │
│  หลักฐานฮาร์ดแวร์: ทุก heartbeat (tb_device_heartbeats) + ทุกภาพที่ถึง server          │
│           (tb_camera_frames: ขนาด เวลาถ่าย เวลารับ) → uptime ความครบ ปริมาณเน็ต ความหน่วง │
│  งานสรุปรายวัน 20:00 น. (รันบน Render หรือเมื่อ ENABLE_DAILY_CRON=1 เท่านั้น)          │
└─────────────────────────────────────────┬─────────────────────────────────────────┘
                                          │ REST API (JWT)
                                          ▼
┌───────────────────────────────────────────────────────────────────────────────────┐
│ ชั้นที่ 3: หน้าเว็บ Nuxt 4 บน Cloudflare Pages                                      │
│  • เกษตรกร (/Farmer): สถานะตอนนี้, กราฟ THI 24 ชม./7 วัน/พยากรณ์, แจ้งเตือน, ประวัติ    │
│  • ผู้ดูแล (/Admin/farms/farm_detail-*): ข้อมูลคอก + การ์ดพฤติกรรมวัวเป้าหมาย          │
│    (คลิกเลือกวัวจากภาพล่าสุด/ย้อนหลัง, ไทม์ไลน์, รายชั่วโมง, THI ต่อช่วง, การเดิน)      │
│  • ผู้ดูแล (/Admin/simulation): อัปโหลดวิดีโอ ตรวจจับท่าด้วยโมเดลเดียวกันในเบราว์เซอร์  │
│  • ผู้ดูแล: ศูนย์แจ้งเตือน (ความร้อน + กล่องขาดการติดต่อ), อุปกรณ์ (ตั้งรอบถ่ายภาพ),    │
│    ผู้ใช้, สมุดรายงานสหกรณ์                                                         │
└───────────────────────────────────────────────────────────────────────────────────┘
```

---

## 🧮 3. สูตรและเกณฑ์ความร้อน (`heatStress.js`, `heatMetrics.js`, `heatEvents.js`)

คำนวณที่ Backend ที่เดียว ทุกหน้าใช้ตัวเลขชุดเดียวกัน และใช้เฉพาะข้อมูลจริง (`is_simulation = false`)

### 3.1 สมการ THI (NRC, 1971)
$$\text{THI} = (1.8 \times T + 32) - (0.55 - 0.0055 \times \text{RH}) \times (1.8 \times T - 26)$$

* $T$, $\text{RH}$ จาก SHT40 (สเปกทั่วไป $\pm 0.2^\circ\text{C}$ / $\pm 1.8\%\text{ RH}$ ≈ THI $\pm 0.4$ ที่ 30 °C, 70 %RH; ความแม่นจริงในคอกวัดเทียบเครื่องอ้างอิงตอนทดสอบ) — สมการเดียวกับงานวิจัยโคนมไทย (Sae-tiao et al., 2019)

### 3.2 ระดับความเครียดความร้อน (Boonkum et al., 2011; 2024)

| ระดับ (`riskLevel`) | ค่าเริ่มต้น (`default`) | ฝูง HF สูง $\ge 87.5\%$ (`high_hf`) | ความหมาย |
| :--- | :---: | :---: | :--- |
| 🟢 ปกติ (`normal`) | THI < 74 | THI < 72 | กินและพักผ่อนได้ปกติ |
| 🟡 เฝ้าระวัง (`mild`) | 74–75.9 | 72–73.9 | น้ำนมเริ่มลดในแม่โคท้องที่ 3+ สายเลือด HF สูง |
| 🟠 เครียดจากความร้อน (`moderate`) | 76–81.9 | 74–79.9 | จุดเริ่มเครียดระดับประชากรโคลูกผสมไทย |
| 🔴 วิกฤต (`severe`) | ≥ 82 | ≥ 80 | น้ำนมลดเร็วขึ้นชัดเจน ต้องลดความร้อนทันที |

### 3.3 ตัวชี้วัด
* **ถัง 5 นาที:** เฉลี่ยค่าทุก 5 นาที ไม่เดาค่าในช่วงที่ไม่มีข้อมูล (กราฟเว้นว่าง ไม่ลากเส้นต่อ)
* **ความครบถ้วน (`coverage_pct`)**, **ชั่วโมงเครียด (`stress_hours`, THI ≥ moderate)**, **ชั่วโมงพักกลางคืน (`night_relief_hours`)**, **วันเครียดติดกัน (`stressStreak`)**, **ช่วงร้อนสุดของคอก (`peakWindow`)**
* **เหตุการณ์ (`heatEvents.js`):** THI ≥ moderate ต่อเนื่อง ≥ 30 นาที = เหตุการณ์ความร้อน, ไม่มีข้อมูล > 15 นาที = **ขาดการติดต่อ** (แสดงทั้งหน้าเกษตรกรและผู้ดูแล แม้กล่องเงียบนานกว่า 7 วัน)

---

## 📈 4. พยากรณ์ THI ล่วงหน้า 3 วัน (`forecastService.js`, `hybrid-ecmwf-bias-v1`)

พยากรณ์ THI เฉลี่ยรายวัน +1/+2/+3 วัน จาก **Open-Meteo ECMWF (`ecmwf_ifs025`)** หักลบค่าเพี้ยนมัธยฐานจากเซ็นเซอร์ฟาร์มย้อนหลัง **3–14 วัน** (วันที่ข้อมูล ≥ 20 ชม., จำกัด ±6 THI) ถ้าข้อมูลฟาร์มไม่ถึง 3 วันใช้ค่าเพี้ยนภาคเหนือ (`-1.41 / -1.37 / -1.32`) และถ้า API ขัดข้องถอยไปใช้ `best_match` หรือค่าเฉลี่ย 72 ชม. พร้อมแจ้งสาเหตุ

**ทดสอบย้อนหลังกับสถานีสนามบินเชียงใหม่ (WMO 48327) 354 วัน** (สคริปต์: [`backend/ml_lstm/forecast_eval/`](backend/ml_lstm/forecast_eval/README.md))

| วิธี | MAE +1 | MAE +2 | MAE +3 | หมายเหตุ |
| :--- | :---: | :---: | :---: | :--- |
| ค่าเฉลี่ย 72 ชม. | 1.10 | 1.38 | 1.56 | |
| ECMWF ดิบ | 1.34 | 1.32 | 1.35 | |
| **ECMWF + ปรับค่าเพี้ยน 14 วัน (ใช้จริง)** | **0.69** | **0.78** | **0.88** | ระดับความเสี่ยงตรง 94% / 93% / 92% |
| ECMWF + ปรับค่าเพี้ยน 3 วัน | 0.80 | 0.92 | 1.07 | เพิ่งติดตั้ง 3–8 วัน |
| ECMWF + ค่าเพี้ยนภาค (2024) | 0.77 | 0.83 | 0.90 | ข้อมูลฟาร์มไม่ถึง 3 วัน |
| LSTM (1,596 พารามิเตอร์, 3 seed) | 0.81 | 0.89 | 0.93 | แพ้ทุกระยะ จึงไม่ใช้ |
| GRU (1,212 พารามิเตอร์, 3 seed) | 0.88 | 0.91 | 0.91 | แพ้ทุกระยะ จึงไม่ใช้ |

> **ทำไมไม่ใช้ LSTM/GRU:** ข้อมูลเทรนมีแค่ 275 ตัวอย่าง (ลำดับ 14 วัน) และแพ้วิธีปรับค่าเพี้ยนทั้ง 3 ระยะ ส่วน Bi-LSTM รุ่นเดิม (`lstmOnnxService.js`) เทรนจากข้อมูลสังเคราะห์และปิดไว้ (`ENABLE_LSTM=false`) ชื่อ `dailyLstmScheduler.js` และคอลัมน์ `lstm_forecast` เป็นชื่อเดิม ข้างในเก็บผลพยากรณ์ hybrid

> **ข้อจำกัด:** วัดกับสถานีกลางแจ้ง ยังไม่ใช่โรงเรือน และระบบไม่ประเมินปริมาณน้ำนมที่ลดลง

---

## 🎥 5. กล้องและพฤติกรรมวัวเป้าหมาย

### 5.1 โมเดลตรวจจับ (`visionService.js`, `visionWorker.js`, `visionPostprocess.js`)
* **YOLO26m ONNX** (`yolo26m_480.onnx`, อินพุต 480×480) เก็บใน Supabase Private Bucket ตรวจ SHA-256 รันบน worker thread
* **รันที่ไหน (`VISION_MODE`):** Render แพ็ก 512 MB รัน YOLO เองไม่พอ (Out of memory ซ้ำทั้งรอบ 15 และ 60 วิ, 27–28 พ.ย.) จึงตั้ง `VISION_MODE=remote`
  * server รับภาพ → เก็บเข้าคิว `camera-samples/pending/` (`visionQueue.js`) → ตอบกล่อง 202 · RAM ของ server เหลือ ~100 MB (วัดบน Linux 0.5 CPU)
  * โน้ตบุ๊กรัน `scripts/local_vision_worker.js` (เครื่องละ 1 ตัว มีไฟล์ล็อก) จองภาพ (ย้ายไป `processing/`) ตามลำดับเวลาถ่าย → `processSnapshot` ชุดเดียวกับ server (YOLO + เลขวัว + วัวเป้าหมาย + ภาพล่าสุด/ตัวอย่าง/เก็บทุกภาพ; ภาพล่าสุดเก็บเป็น `latest/<เวลาถ่าย>.jpg` คู่กับ `latest.json` กรอบจึงตรงภาพเสมอ; โหมดเก็บภาพต้องเก็บภาพเข้า `collect/` สำเร็จก่อนจึงลบออกจากคิว) → ลบออกจากคิว
  * M2 4 thread 0.144 วิ/ภาพ (`scripts/bench_vision.js`) · โน้ตบุ๊กปิด/เน็ตหลุด/ต่อฐานข้อมูลไม่ได้ = ภาพรอในคิว (ไม่นับเป็นภาพเสีย) กลับมาแล้วทำต่อ · ภาพที่มีผลแล้วไม่ประมวลผลซ้ำ
  * **เน็ตมหาวิทยาลัยบางที่บล็อก DNS ของ Supabase pooler** (worker เขียนผลไม่ได้) → ใช้ hotspot มือถือ หรือตั้ง DNS เป็น 1.1.1.1 · ไม่ตั้ง `VISION_MODE` = รัน YOLO บน server แบบเดิม
* **4 ท่า:** `drinking`, `feeding`, `lying down`, `standing` — NMS ไม่ดูท่า (`conf 0.25`, `IoU 0.70`) วัว 1 ตัว = 1 กรอบ
* **ย่อภาพแบบยืดเต็มกรอบ (`RESIZE_MODE = 'stretch'`)** ให้ตรงกับภาพฝึก (Roboflow "Stretch") ใช้แบบเดียวกันทั้งเซิร์ฟเวอร์และหน้า simulator
* **เส้นราวกั้นรางอาหาร (ต่อฟาร์ม, `app/config/feedRail.js`):** ในคอกไม่มีอาหาร กรอบ "กิน" ที่ไม่ยื่นเลยเส้นราว → นับเป็นยืน (เก็บท่าของโมเดลไว้ใน `model_cls`) · กรอบที่ยื่นเลยราวได้ `at_rail` = อยู่ที่ราว (ไม่ใช่หลักฐานว่ากิน ท่ากินยังมาจากโมเดล) · กรอบที่อยู่ฝั่งขวาของราวทั้งกรอบ (คอกลูกวัว) ไม่แตะ · ผลเก็บใน detections JSON (`feed_rail`) ไม่ต้อง migration · ย้ายกล้อง = ต้องวัดเส้นใหม่ · ลองย้อนหลัง: `scripts/feed_rail_replay.js`
  * **เลื่อนเส้นตามกล้องที่ขยับ (`feedRailAlign.js`):** ทุก 5 นาที เทียบภาพกับภาพอ้างอิงของฟาร์ม (`backend_node/data/feed_rail_ref/<farm>.jpg`, ไม่ commit) ด้วยจุดเด่นทั้งฉาก (ORB + RANSAC, `@techstark/opencv-js`) แล้วเลื่อนเส้นตาม · ขยับเกิน (เลื่อน > 15%, หมุน > 8°, สเกล > 12%) = ปิดเส้นราว + log เตือน · เทียบไม่ได้ (มืด) = คงผลล่าสุด · ไม่มีภาพอ้างอิง = ใช้เส้นตามค่าตั้ง (Render ไม่โหลด OpenCV) · ตรวจ/ปรับหน้างาน: `node backend_node/scripts/feed_rail_site.js --latest`
* **ส่งออก CSV:** ทั้งคอกรายภาพ (เวลา, จำนวนวัวแต่ละท่า, % นอน, อุณหภูมิ/ความชื้น/THI ณ เวลาภาพ) ที่หน้า farm_detail ใต้กราฟ % โคนอนพัก · วัวรายตัว (รายภาพ/รายช่วง) ที่การ์ดพฤติกรรมวัวรายตัว
* **เก็บกรอบวัวทุกตัวทุกภาพ** (`cctv_behavior_telemetry.detections`) เพื่อเลือกวัวย้อนหลัง แก้ตัวกลางทาง และใช้เป็นข้อมูลฝึกโมเดลต่อ แต่หน้า farm_detail **แสดงเฉพาะวัวเป้าหมาย**

### 5.2 ติดตามวัว 1 ตัว (`cowTargetTracker.js`, `cowTracking.js`, `cowBehaviorTimeline.js`)
* **เลือกวัว:** คลิกบนภาพล่าสุดหรือภาพย้อนหลัง พร้อมใส่ **เบอร์หู/ชื่อ** (`tb_cows.tag_id`, `name_cows`) ระบบคำนวณย้อนหลังจากภาพที่คลิกจนถึงปัจจุบัน แล้วติดตามต่อทุกภาพใหม่
* **วิธี `position-v2`:** กล้องติดตาย จึงจับคู่จากตำแหน่ง (ซ้อนทับ 70% + ระยะใกล้ 30%) และคาดตำแหน่งตอนวัวเดิน — ถ้ามี 2 กรอบใกล้พอๆ กัน (เสี่ยงสลับตัว) ถือว่า **"ไม่เห็นในภาพ" ไม่เดา**; หายเกิน 15 นาที = หลุดการติดตาม
* **ช่วงพฤติกรรม:** นอน / ยืน / กิน (ดื่มรวมกับยืน เพราะคลาสดื่มแม่นต่ำ) ตัดช่วงที่จุดกึ่งกลางระหว่างภาพ หายได้ 1 ภาพโดยไม่ตัดช่วง และภาพห่างเกิน 2.5 เท่าของรอบปกติ = ไม่มีข้อมูล
* **ทุกช่วงมี THI ขณะนั้น** + เวลานอน/ยืน/กิน, นอนนานสุด, การเดิน (จากการขยับของตำแหน่งเท้าเทียบกับขนาดตัว เกณฑ์จากการสั่นของกรอบตอนวัวนอนนิ่ง)
* **ข้อจำกัดที่รู้:** ติดตามด้วยตำแหน่งอย่างเดียว ถ้าวัวเป้าหมายนอนตรงที่วัวตัวอื่นเคยยืน อาจสลับตัว (กำลังทำแถบภาพยืนยัน + แก้ตัวกลางทาง)

### 5.3 หน้า Simulator (`/Admin/simulation`)
อัปโหลดวิดีโอ → ตรวจจับ 4 ท่าในเบราว์เซอร์ด้วยโมเดลและวิธีย่อภาพเดียวกับเซิร์ฟเวอร์ (onnxruntime-web, WebGPU/WASM) วิดีโอไม่ถูกส่งขึ้นเซิร์ฟเวอร์

### 5.4 ความแม่นยำ (ตรงไปตรงมา)

ชุดทดสอบเดิม (Roboflow 203 ภาพ) **มาจากกล้องเดียวกับชุดฝึกเกือบทั้งหมด และ 22% เป็นภาพเกือบซ้ำกับภาพฝึก** ตัวเลข mAP50 0.720 จึงเป็นความแม่นในคอกที่โมเดลเคยเห็น ไม่ใช่คอกใหม่

| ชุดทดสอบ (conf 0.25, ใช้ขั้นตอนเดียวกับเซิร์ฟเวอร์) | Precision | Recall | นับวัวคลาด (ตัว/ภาพ) |
| :--- | :---: | :---: | :---: |
| Roboflow ทั้งชุด (จำลองภาพกล้อง 16:9) | 0.82 | 0.78 | 0.92 |
| Roboflow เฉพาะภาพที่ไม่ซ้ำกับชุดฝึก | 0.80 | 0.72 | 1.27 |
| CBVD-5 มุมกล้องที่กันไว้ (154 ภาพ) | 0.82 | 0.70 | 1.64 |

* เมื่อเจอวัวแล้ว **ระบุท่าถูก:** นอน 99%, กิน 98%, ยืน 93% — ความผิดพลาดหลักคือ **หาวัวไม่ครบ** โดยเฉพาะวัวตัวเล็ก/ไกล (กว้าง < 6% ของภาพ เจอ ~30%)
* ชุดฝึกเดิมตีกรอบไม่ครบ (เทียบกับ CBVD-5 บนภาพเดียวกัน 969 ภาพ: ไม่มีกรอบ 2,481 ตัว, กรอบรวมหลายตัว 281 กรอบ) — กำลังฝึกรุ่น 2 จากชุดรวมที่ใช้กรอบ CBVD-5 ([`backend/training_archive/cbvd5/`](backend/training_archive/cbvd5/README.md))
* **ยังไม่ได้วัดในคอกไทย** — จะวัดด้วยภาพจากวันดูหน้างานและวันเก็บข้อมูล (ตีกรอบแบบไม่ดูคำตอบของโมเดล)

### 5.5 ฟีเจอร์ระดับฝูง (เดิม)
ดัชนี CCI (สัดส่วนวัวนอนในซอง), การตรวจความสอดคล้องเซ็นเซอร์–กล้อง (`multimodalValidationService.js`) และวิเคราะห์ % วัวนอนเทียบ THI (`lyingThiAnalysisService.js`) ยังอยู่ในระบบ แต่การศึกษาหลายวันพักไว้หลังส่งเปเปอร์

---

## 🗄️ 6. ข้อมูลและฐานข้อมูล

| ตาราง / ที่เก็บ | เก็บอะไร |
| :--- | :--- |
| `tb_sensor_readings` | อุณหภูมิ/ความชื้นทุก 15 วิ (~241 ไบต์/แถว, ~40 MB/เดือน ต่อกล่อง) · `received_at` = เวลาที่ server ได้รับ (ค่าที่ค้างในคิวตอนเน็ตหลุดถึงช้าแค่ไหน) |
| `tb_device_heartbeats` | heartbeat ทุกครั้ง (ทุก 5 นาที): uptime, สัญญาณ Wi-Fi, สาเหตุรีบูต, รุ่นเซ็นเซอร์ |
| `tb_camera_frames` | ทุกภาพที่ถึง server (รวมภาพที่ server ยุ่ง): ขนาดไฟล์, เวลาถ่าย, เวลารับ |
| `cctv_behavior_telemetry` | ผลกล้องต่อภาพ: จำนวนแต่ละท่า + กรอบวัวทุกตัว (`detections`) |
| `tb_cows` | วัวในฟาร์ม: เบอร์หู (`tag_id`), ชื่อ |
| `tb_cow_tracking_targets` | วัวเป้าหมายที่กำลังติดตาม (ภาพที่คลิก, สถานะล่าสุด, 1 ตัวต่อฟาร์ม) |
| `tb_cow_behavior_observations` | ผลติดตามวัวเป้าหมายทีละภาพ |
| `tb_camera_sample_audits` | ผลตรวจภาพแบบไม่ดูคำตอบ (ความแม่นยำจริง) |
| Storage `models` / `camera-samples` | ไฟล์โมเดล ONNX / ภาพตัวอย่างรายชั่วโมง + JSON ผลโมเดล |
| Storage `camera-samples/collect/` | ทุกภาพระหว่างเปิดโหมดเก็บภาพทุกภาพ (`tb_devices.collect_until`) + JSON ผลโมเดลและเวลาประมวลผล |

**กติกา:** แก้ schema ผ่านไฟล์ใน `backend_node/migrations` → รันใน Supabase SQL Editor → ตรวจผลแบบอ่านอย่างเดียว

---

## 📂 7. โครงสร้างโปรเจกต์

```text
testYOLO26/
├── backend_node/                  # Node.js Express (Render)
│   ├── app/routes/                # authRouter, camera, farmer + Admin/* (farms, devices, alerts, cowTarget, vision ...)
│   ├── app/services/              # heat*, forecastService, vision*, cowTracking, cowTargetTracker,
│   │                              # cowBehaviorTimeline, cameraSamples, farmerCharts, deviceHealth ...
│   ├── migrations/                # SQL สำหรับ Supabase
│   └── scripts/                   # test_*.js (เทสต์), eval_counts.js (วัดผลโมเดล),
│                                  # rehearsal_report.js (รายงานซ้อม อ่านอย่างเดียว), download_collected.js (ดึงภาพที่เก็บ),
│                                  # free_collected.js (ตรวจสำเนาแล้วลบภาพออกจาก Storage), prepare_annotation_set.js (สุ่มภาพ+ป้ายตั้งต้น YOLO),
│                                  # export_database.js (ส่งออกฐานข้อมูลเป็น CSV อ่านอย่างเดียว)
├── frontend/                      # Nuxt 4 (Cloudflare Pages)
│   └── app/  pages/ components/ composables/ utils/ (browserYolo.ts, farmerCharts.ts ...)
├── firmware/cowcare_sensor/       # ESP32-S3 firmware (ค่าเน็ต/กล้องใน secrets.h, วิธีต่อ SHT40 ใน README ของโฟลเดอร์)
├── backend/                       # งาน Python สำหรับฝึกโมเดลเท่านั้น (ไม่มี server Python แล้ว)
│   ├── app/weights/               # best1.pt, yolo26m.pt (ใช้กับ training_archive/train.py)
│   ├── ml_lstm/forecast_eval/     # สคริปต์ทดสอบพยากรณ์ย้อนหลัง
│   └── training_archive/          # ชุดข้อมูลฝึก/ทดสอบโมเดล (Roboflow, CBVD-5 แปลงเป็น YOLO)
└── docs/                          # PROJECT_PLAN.md (แผน/สถานะ), paper/ (เอกสารเปเปอร์), DEV_SETUP.md
```

---

## 🚀 8. เริ่มพัฒนา

ดูคู่มือเต็มที่ [`docs/DEV_SETUP.md`](docs/DEV_SETUP.md)

```bash
# Backend (พอร์ต 5099) — ใช้ SECRET_KEY ของตัวเอง ห้ามใช้ token จากเครื่องนี้กับเว็บจริง
cd backend_node && cp .env.example .env && npm install && PORT=5099 npm start

# Frontend ชี้มาที่ Backend บนเครื่อง
cd frontend && npm install && NUXT_PUBLIC_NODE_API_BASE=http://localhost:5099/api npm run dev

# เทสต์ทั้งหมด
for f in backend_node/scripts/test_*.js; do node "$f" || echo "FAIL $f"; done

# รายงานซ้อมกล่อง/กล้อง (อ่านอย่างเดียว) ใส่ช่วงเวลาที่ซ้อมจริง
# เน็ตบางที่ต่อฐานข้อมูลช้า: ถ้าขึ้น connection timeout ให้ใช้ hotspot มือถือ
node backend_node/scripts/rehearsal_report.js --device ESP32-S3-01 --from "2026-12-06 09:00" --to "2026-12-06 15:00"

# YOLO บนโน้ตบุ๊ก (เมื่อ Render ตั้ง VISION_MODE=remote) — เสียบชาร์จ เปิดฝาจอ ต้องมีเน็ต
caffeinate -i node backend_node/scripts/local_vision_worker.js        # รันไปเรื่อย ๆ (Ctrl+C หยุด)
node backend_node/scripts/local_vision_worker.js --once               # ทำคิวที่ค้างแล้วจบ
VISION_THREADS=4 node backend_node/scripts/bench_vision.js <ภาพ.jpg> 100   # วัดความเร็ว/RAM ของ YOLO บนเครื่องนี้

# worker บนเครื่อง cloud (Oracle Always Free / Ubuntu 24.04) ทำงาน 24 ชม. แทนโน้ตบุ๊ก (รันซ้ำ = อัปเดตโค้ด)
bash deploy/worker/push_to_server.sh <PUBLIC_IP>                       # คัดลอกโค้ด+โมเดล (ถามก่อนคัดลอก .env) แล้วตั้ง service
ssh -i ~/.ssh/cowcare_oracle ubuntu@<PUBLIC_IP> 'sudo journalctl -u cowcare-worker -f'   # ดู log

# ดึงภาพจากโหมดเก็บภาพทุกภาพ แล้วตรวจสำเนาก่อนลบออกจาก Storage (ต้องมี SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY ใน .env)
node backend_node/scripts/download_collected.js --farm <farm_id> --date 2026-12-06
node backend_node/scripts/free_collected.js --farm <farm_id> --date 2026-12-06 --backup <สำเนาที่ 2>          # ตรวจอย่างเดียว
node backend_node/scripts/free_collected.js --farm <farm_id> --date 2026-12-06 --backup <สำเนาที่ 2> --delete # ลบ (ต้องพิมพ์วันที่ยืนยัน)
node backend_node/scripts/prepare_annotation_set.js --in backend/training_archive/farm_collect --out /tmp/cowcare_gt --count 120 --seed 20261207 # สุ่มภาพ+YOLO pre-labels

# ส่งออกฐานข้อมูลเป็น CSV ตารางละไฟล์ (อ่านอย่างเดียว ไม่มีตารางผู้ใช้/คีย์/รหัสผ่าน) ไปใช้เครื่องอื่น เช่น Windows ที่มีการ์ดจอ
node backend_node/scripts/export_database.js                                       # ทั้งหมด → backend/training_archive/db_export/<เวลา>/
node backend_node/scripts/export_database.js --since 2026-12-06 --until 2026-12-07   # เฉพาะช่วงวัน (เวลาไทย)
# ในโฟลเดอร์ที่ได้มี README.md = คู่มือสำหรับคนรับไฟล์ (ต้นฉบับ docs/DB_EXPORT_GUIDE.md: เปิดด้วย pandas, เวลา UTC, เทรน YOLO บน Windows + CUDA)
```

| ตัวแปร (`backend_node/.env`) | ค่าเริ่มต้น | คำอธิบาย |
| :--- | :--- | :--- |
| `DATABASE_URL` | `postgresql://...` | Supabase PostgreSQL |
| `SECRET_KEY` | *(สุ่ม 32 ไบต์)* | ลงนาม JWT (เครื่องนักพัฒนาสร้างแยกของตัวเอง) |
| `DEVICE_AUTH_MODE` | `warn` | `enforce` = บังคับ `X-Device-Key` |
| `ENABLE_DAILY_CRON` | *(ว่าง)* | สรุปรายวัน 20:00 น. รันบน Render หรือเมื่อตั้งเป็น `1` เท่านั้น |
| `YOLO_MODEL_FILE` | `yolo26m_480.onnx` | ไฟล์โมเดลตรวจจับ |
| `VISION_MODE` | *(ว่าง)* | `remote` (ตั้งบน Render) = ไม่รัน YOLO บน server เก็บภาพเข้าคิวให้ `local_vision_worker.js` · ว่าง = รัน YOLO บน server |
| `VISION_THREADS` | `1` (worker บนโน้ตบุ๊ก `4`) | จำนวน thread ของ onnxruntime |
| `CAMERA_INTERVAL_MIN` | `10` | รอบภาพในเฟิร์มแวร์ (นาที) ใช้เมื่อกล่องไม่ได้ตั้งรอบจากหน้าอุปกรณ์ (ขาดการติดต่อ = ไม่มีภาพใหม่เกิน 4 รอบ อย่างน้อย 5 นาที) |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | *(ว่าง)* | Storage ภาพ (server) และสคริปต์ดึง/ลบภาพบนโน้ตบุ๊ก · คีย์สิทธิ์สูงสุด ห้าม commit |
| `DB_CONNECT_TIMEOUT_MS` | `10000` | เวลารอต่อฐานข้อมูล (สคริปต์รายงานซ้อมตั้ง 30000 + ลองใหม่ 3 ครั้งเอง) |

---

## 📚 9. เอกสารอ้างอิง

1. **NRC (1971).** *A Guide to Environmental Research on Animals.* National Academy of Sciences. (สมการ THI)
2. **Sae-tiao, T. et al. (2019).** *Temperature-humidity index and heat stress effects on dairy cattle in Thailand.* LRRD 31(12).
3. **Boonkum, W. et al. (2011).** *Genetic effects of heat stress on milk yield of Thai Holstein crossbreds.* J. Dairy Sci. 94(1), 487–492.
4. **Boonkum, W. et al. (2024).** *Impact of Heat Stress on Milk Yield, Milk Fat-to-Protein Ratio, and Conception Rate in Thai–Holstein Dairy Cattle.* Animals 14(20), 3026.
5. **Duangjinda, M. et al.** *ICAR Technical Series No. 23.* (เกณฑ์ความเครียดความร้อนในเขตร้อน)
6. **Igono, M. O. et al. (1992).** *Environmental profile and critical temperature effects on milk production of Holstein cows in desert climate.* Int. J. Biometeorol. 36, 77–87.
7. **Penn State Extension.** *Heat Stress Abatement Techniques for Dairy Cattle.*
8. **Li, K., Fan, D., Wu, H., Zhao, A. (2024).** *A new dataset for video-based cow behavior recognition (CBVD-5).* Scientific Reports 14, 18702. (ชุดข้อมูลกล้องวงจรปิดในคอก ใช้ฝึก/ทดสอบโมเดลรุ่น 2)
