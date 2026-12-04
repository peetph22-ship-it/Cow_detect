# 📌 สมุดเช็กสถานะงานต่อเนื่อง + ภาพรวมแผนโครงการ (Work Checkpoint)

> **อัปเดตล่าสุด:** 4 ธ.ค. 2569 เวลา 01:30 น.
> **วิธีใช้เมื่อโทเคนหมด / สลับโมเดล / เปิดแชตใหม่:** พิมพ์สั่ง Agent สั้น ๆ ว่า
> **`"อ่าน docs/WORK_CHECKPOINT.md และเช็ก git status / git branch แล้วทำต่อจากจุดที่ค้าง"`**

---

## ⚙️ กติกาบังคับสำหรับ AI Agent ที่จับไฟล์นี้
1. **อ่าน [`CLAUDE.md`](../CLAUDE.md) และ [`AGENTS.md`](../AGENTS.md) ควบคู่เสมอ** (ฐานข้อมูลจริงอ่านอย่างเดียว, ห้ามแก้ `firmware/`, คง YOLO `480 / conf 0.25`, ห้าม `push`/`merge` เอง, ทดสอบเว็บกับ stub `localhost:5099` เท่านั้น)
2. **อัปเดตไฟล์นี้ทุกครั้งหลังจบงาน (และติ๊ก `[x]` ระหว่างทำแต่ละขั้นย่อย — ห้ามรอทำตอนจบทีเดียว!)** เพื่อป้องกันโทเคนหมดกลางคัน
3. ก่อน commit ทุกงาน: รัน `backend_node/scripts/test_*.js` ผ่านทั้งหมด (ลบ `:memory:.ses` ถ้ามี) + ถ้าแก้หน้าเว็บให้รัน `cd frontend && npx nuxi generate` และตรวจไม่มีไฟล์เกิน 25 MiB

---

## 1. สถานะล่าสุด ณ ตอนนี้ (Snapshot)

- **Branch ปัจจุบันในเครื่อง:** `docs/storage-freed-1204` (บันทึกว่าลบภาพซ้อม 3 ธ.ค. จาก Storage แล้ว — **รอผู้ใช้ merge เข้า `main`**)
- **`main` ล่าสุด:** `fd2ffdb` (รวมผลซ้อมวิเคราะห์ + วิธีจดเวลาด้วย Google Sheets แล้ว)
- **ไฟล์ในเครื่องที่ตั้งใจไม่ commit (ห้ามลบ/ห้าม stage):** `.claude/launch.json`, `hardware_*.json`, `reference_2026-11-30.csv`
- **คำสั่งที่ผู้ใช้ต้องรันเพื่อ merge เข้า `main`:**
  ```bash
  git switch main
  git merge --no-edit docs/storage-freed-1204
  git push origin main
  ```

---

## 2. สรุปภาพรวม: ทำอะไรไปแล้ว vs ขาดอะไร (ก่อน Code Freeze 5 ธ.ค.)

### ก. ฝั่งซอฟต์แวร์ (ครบ 100% ก่อน Code Freeze 5 ธ.ค. ✅)
- [x] **งาน A–D (`chore/agent-tasks-1201`)** — รายงานซ้อมนับ `busy`, ภาพล่าสุดรีเฟรช ≥15 วิ, เช็กลิสต์วันฟาร์ม, สร้าง `.docx` ใหม่ (merge เข้า `main` แล้ว)
- [x] **งาน `V1` (`feat/live-cow-cockpit`, `d9ce977`)** — คลิกเลือกวัวจาก `CameraLatestView`, ลด `/cow-target` ซ้ำ, `z-index` กรอบซ้อน, กราฟอัปเดตสด 15 วิ, แถบ Collect Mode บน `farm_detail` (merge เข้า `main` แล้ว)
- [x] **งาน `V2` (`feat/repin-and-cow-selector`, `de64491`)** — ปักหมุดแก้ย้อนหลังระดับ 15 วิจาก `collect/` (2-step lazy load), สลับดูวัวหลายตัว (`cowId`), นับ `repin_count` ใน JSON/CSV, ปุ่มลัดใน `CowDayImages` (merge เข้า `main` แล้ว)
- [x] **แก้เฉพาะกิจ (`fix/worker-hang-and-cam-health`, `e582cbb`)** — กัน `local_vision_worker.js` ค้างเงียบหลังพับฝา Mac/เน็ตสะดุด (HTTP 30s + DB `query_timeout` 45s + `recoverStale` ทุก 5 นาที) + เตือน `CAM ERR`/`CAM NET` ใน `deviceHealth.js` (merge เข้า `main` แล้ว)
- [x] **งาน `V3` (`fix/consistent-3-postures`, `f7f1689`)** — รวมท่าดื่มน้ำเข้ากับยืนในระดับฝูง (`cameraBehavior.js`, `farmer.js`, `herdExport.js`, `CameraLatestView.vue`, `farm_detail-[id].vue`, `CowDayImages.vue`) ให้ตรงนิยาม 3 ท่าของเปเปอร์ (`นอน / ยืน / กิน`) (merge เข้า `main` แล้ว)
- [x] **งาน `V4` (`feat/paper-dataset-tools`, `0959f33`)** — สร้าง `prepare_annotation_set.js` (สุ่มภาพ Stratified แบบไม่ลำเอียง + แปลงกรอบเป็น YOLO Pre-labels + `classes.txt` + `manifest.csv`) และเพิ่มสถิติความต่อเนื่อง (`continuity`) ใน `videoValidation.js` / `compare_video.js` (merge เข้า `main` แล้ว)
- [x] **แก้เฉพาะกิจ (`fix/sensor-history-desc`)** — เรียงตารางประวัติการตรวจวัดจากเซ็นเซอร์ 24 ชม. ใน `farm_detail-[id].vue` จากใหม่ไปเก่า (ล่าสุดอยู่บนสุด โดยไม่กระทบแกนเวลากราฟ) (merge เข้า `main` แล้ว `7d8849b`)

### ข. ฝั่งฮาร์ดแวร์ & เตรียมหน้างาน (ผู้ใช้ทำควบคู่ — เป้าหมายวันฟาร์ม 6–7 ธ.ค.)
- [x] **ทดสอบความเสถียรยาวข้ามคืน (รอบภาพ 60 วิ, 2 ธ.ค. 15:22 – 3 ธ.ค. 10:10 รวม 18.8 ชม.)**:
  - **ไฟเลี้ยง: 12 V จากอะแดปเตอร์ → step-down ของกล่องอย่างเดียว ไม่เสียบ USB** (ผู้ใช้ยืนยัน 3 ธ.ค.) → ปัญหารีบูตวน 29 พ.ย. ไม่เกิดซ้ำ (ยังต้องยืนยันที่รอบภาพ 15 วิในด่าน 5 ชม.)
  - กล่อง `ESP32-S3-01` + `SHT40` (fw 1.6.4): ออนไลน์ **100%**, heartbeat `226/225`, **รีบูต 0 ครั้ง**, เซ็นเซอร์ครบ `4,513/4,513 (100%)`
  - ช่วงเสียบปลั๊กกล้อง (`15:22 – 01:43` = 10.3 ชม.): ภาพครบ `622/622 (100%)`, นาฬิกาตรงระดับวินาที (เก็บผลใน `hardware_2026-12-02_full_10h.json` และ `hardware_2026-12-02_to_03_morning.json`)
- [x] **ผล 3 ธ.ค. 15:27–20:27:** รีบูต 0 · เซ็นเซอร์/ภาพ 1,200/1,200 · server ยุ่ง 0% (`hw_home_5h.json`) 
- [x] ซ้อมเหตุขัดข้อง 3 ธ.ค. ผ่านครบ 5 ข้อ: หยุด worker ~1 นาที (21:21–21:22) ประมวลผลย้อนหลังครบ ไม่มีแถวซ้ำ · ถอด LAN กล้อง 5 นาที (21:28–21:33) ภาพขาดเฉพาะช่วงนั้น heartbeat ขึ้น CAM ERR เซ็นเซอร์ 24/24 กล้องกลับมาเอง · Restart Render (21:36) ไม่มีค่าหาย (Render รีสตาร์ตแบบไม่ดับ จึงไม่ได้จำลอง server ล่มจริง) · เน็ตดับ ~41 นาที (22:01–22:42, รีบูตเอง 22:29:50) คิวสูงสุด 169 ค่า ครบ 30 นาทีรีบูตเอง (เน็ตค้าง) เซ็นเซอร์ส่งย้อนหลังครบ 187/188 (99.5%, ค่าที่หายคือรอบ 22:29:50 ตรงจังหวะรีบูต) · ดึงปลั๊กกล่อง ~7 นาที (22:54–23:01) heartbeat แรกบอก power_on กลับมาส่งเอง
- [x] ไฟ 12 V ไม่รีบูตต่อเนื่อง 95.6 ชม. (29 พ.ย. 22:23 – 3 ธ.ค. 22:00, ผู้ใช้ยืนยัน 12 V อย่างเดียว, `hw_12v_96h.json`) · ยังไม่ทดสอบที่กำลังส่ง Wi-Fi เต็ม → ที่ฟาร์มวางเราเตอร์ 4G ใกล้กล่อง (RSSI > −60 dBm)
- [x] **ด่านซ้อมระบบเต็ม 5 ชม. ที่รอบภาพ `15 วิ` + เปิด `Collect Mode`** (ช่วงปกติ) (`docs/HARDWARE_TEST.md`) พร้อมซ้อมเหตุขัดข้อง → เก็บ `hw_home_5h.json` (เปิดฝาโน้ตบุ๊กเสียบชาร์จ ไม่พับฝา, หันกล้องส่องระยะจริง 3–8 ม.)
- [x] **ซ้อมวิเคราะห์ข้อมูลครบทุกสคริปต์ (4 ธ.ค.)** ผ่าน · ดึงภาพ 1 วันใช้ ~23 นาที · จดเวลาด้วย Google Sheets (คอลัมน์ข้อความธรรมดา) ห้ามใช้ Excel แบบปกติ — ดู `docs/VIDEO_ANNOTATION.md` · ลบภาพซ้อม 3 ธ.ค. จาก Storage แล้ว (ตรวจสำเนาตรง 3,404/3,404 ก่อนลบ) เหลือใช้ ~88 MB
- [ ] **ทดสอบเราเตอร์ 4G บนไฟ 12 V 30 นาที–1 ชม.** วางห่างเท่าระยะจริงที่ฟาร์ม แล้วดู RSSI ในหน้าอุปกรณ์ (เป้า > −60 dBm) · ถ้า ≤ −60 dBm ทดสอบต่อ 1 ชม. เพราะกำลังส่ง Wi-Fi จะสูงขึ้น (ยังไม่เคยทดสอบบนไฟ 12 V)
- [ ] **ตั้งค่ากล้อง Dahua (`192.168.1.108`)**: ใส่ microSD 64–128 GB + ตั้ง Schedule อัดวิดีโอ + ตั้ง NTP + เปลี่ยนรูปแบบวันที่ OSD มุมขวาบนเป็น `YYYY-MM-DD HH:mm:ss` + ล็อก Static IP `192.168.1.108`
- [ ] **วัดอ้างอิง & ไฟ**: เทียบเครื่องวัดอุณหภูมิ/ความชื้นอ้างอิง (`compare_sensor.js`) + วัดไฟด้วย USB meter + เติมราคาจริงลงตาราง BOM
- [ ] **5 ธ.ค. (Code Freeze)**: หยุดแก้โค้ดทุกส่วน · ระบายคิวในกล่องจนจอ TFT ไม่มี `Q:` ก่อนถอดเก็บลงกระเป๋า · สำรองฐานข้อมูล + เช็กพื้นที่ว่าง Supabase Storage ≥ 600 MB
- [ ] **6 ธ.ค. (ติดตั้ง + วันทดสอบที่ฟาร์ม)** → คืนวันที่ 6 ดึงภาพ `download_collected.js` + สำเนา 2 ที่ + ตรวจด้วย `free_collected.js` แล้วลบภาพวันที่ 6 บน Storage
- [ ] **7 ธ.ค. (วันเก็บข้อมูลจริง 6–8 ชม. + อัดวิดีโอ microSD)** → ซิงก์นาฬิกา 4 เรือน + ส่งออก CSV ท้ายวัน + ดึงภาพ/วิดีโอสำเนา 2 ที่

---

## 3. แผนและภาพรวมโครงการเดิม (สรุปจาก [`COWCARE_PROJECT_MASTER_OVERVIEW.md`](COWCARE_PROJECT_MASTER_OVERVIEW.md))

> สรุปสาระสำคัญของสถาปัตยกรรม สูตรคำนวณ ขอบเขต และข้อจำกัดที่ล็อกไว้ของโปรเจ็กต์ เพื่อให้ Agent ใหม่เข้าใจบริบททั้งหมดจากไฟล์นี้ไฟล์เดียว

### 3.1 เป้าหมายและสถาปัตยกรรมระบบ
- **เป้าหมายหลักของเปเปอร์ (ส่งก่อนสิ้นปี 2569):** **เน้นฮาร์ดแวร์** (ความต่อเนื่อง/เสถียรภาพของกล่อง, ความครบของข้อมูล, ความแม่นเซ็นเซอร์เทียบเครื่องอ้างอิง, แบนด์วิดท์, พลังงาน, ต้นทุน BOM) โดยมีระบบ AI ติดตามพฤติกรรมวัว 1 ตัวทุก 15 วิเทียบกับวิดีโออ้างอิงเป็นตัวอย่างการใช้งาน
- **Barn Edge Layer (โรงเรือน — ไม่ต้องมีคอมที่ฟาร์ม):**
  - กล่อง `ESP32-S3` (**Firmware v1.6.4**) + หัววัด **`Sensirion SHT40`** (I2C: SDA=GPIO11, SCL=GPIO12, 3.3V, สเปก ±0.2 °C / ±1.8 %RH, มี heater ในชิปไล่ความชื้นเมื่อ RH ≥ 95% นาน 10 นาที) + จอ TFT ST7789
  - ส่งค่าเซ็นเซอร์ทุก 15 วิผ่าน HTTPS Root CA + `X-Device-Key` · เน็ตหลุดเก็บลงแฟลช `/q.bin` (LittleFS สูงสุด 2 MB ≈ 3 สัปดาห์) แล้วส่งย้อนหลังอัตโนมัติ · ส่ง Heartbeat ทุก 5 นาที
  - ดึงภาพนิ่งจากกล้อง IP **`Dahua DH-IPC-HFW2231TP-ZAS-S2`** (`192.168.1.108`) ในวงแลนเดียวกันผ่าน HTTP Digest Auth ส่งขึ้นเซิร์ฟเวอร์ (ไม่ต้องทำ Port Forwarding)
- **Cloud API & Vision Worker Layer:**
  - **Backend API:** Node.js + Express 5 บน Render (`https://cow-detect-zea6.onrender.com`, แพ็ก $7 · 0.5 CPU / 512 MB)
  - **สถาปัตยกรรม AI ที่ล็อกไว้ (`VISION_MODE=remote`):** Render แค่รับภาพเข้าคิว Supabase Storage (`camera-samples/pending/`, ใช้ RAM ~100 MB) → โน้ตบุ๊ก M2 รัน `local_vision_worker.js` ประมวลผล **YOLO26m ONNX (`yolo26m_480.onnx`, ยืดภาพ 480, `conf 0.25`, Class-Agnostic NMS IoU 0.70, ~0.14–0.20 วิ/ภาพ)** แล้วบันทึกผลลง DB + Storage
  - **Database & Storage:** Supabase PostgreSQL (15 ตารางหลัก: `tb_users`, `tb_farms`, `tb_farm_members`, `tb_devices`, `tb_sensor_readings`, `tb_device_heartbeats`, `tb_farm_daily_summaries`, `cctv_cameras`, `tb_camera_frames`, `cctv_behavior_telemetry`, `animal_behavior_alerts`, `tb_camera_sample_audits`, `tb_cows`, `tb_cow_tracking_targets`, `tb_cow_behavior_observations`) + Private Buckets (`models`, `camera-samples`)
- **Frontend Web App:** Nuxt 4 SPA + Vuetify + Tailwind CSS + ApexCharts บน Cloudflare Pages (`https://cow-detect.pages.dev`)

### 3.2 สูตรคำนวณและเกณฑ์ที่ล็อกไว้ (Single Source of Truth)
- **สูตร THI (NRC, 1971):** $\text{THI} = (1.8 T + 32) - (0.55 - 0.0055 \cdot \text{RH})(1.8 T - 26)$
- **เกณฑ์โคนมลูกผสมไทย (Boonkum et al., 2011; 2024):** ปกติ `< 74` · เฝ้าระวัง `74–75.9` · เครียดจากความร้อน `76–81.9` · วิกฤต `≥ 82`
- **การรวมค่า:** เฉลี่ยถังเวลาทุก 5 นาที (`heatMetrics.js`) · ช่วงพักกลางคืน `22:00–06:00 น.` ที่ `THI < 74` · เมื่อ `RH ≥ 75%` งดพ่นหมอกฝอย แนะนำฉีดน้ำเม็ดใหญ่ + พัดลมแรง
- **พยากรณ์ THI 3 วัน (`hybrid-ecmwf-bias-v1`):** Open-Meteo ECMWF + หักลบค่าเพี้ยนมัธยฐานจากเซ็นเซอร์ฟาร์ม 3–14 วัน (ทดสอบย้อนหลัง WMO 48327 354 วัน MAE `0.69 / 0.78 / 0.88`) · **Bi-LSTM/GRU ปิดไว้ ห้ามอ้างในเปเปอร์ว่าใช้งานจริง**
- **นิยามท่าทางวัว (ล็อกแล้ว):** **3 ท่าหลัก (`นอน / ยืน / กิน`)** · ดื่มน้ำ = รวมกับยืน · นอนกิน = นอน (จดแยกในวิดีโออ้างอิง) · ติดตามวัวเป้าหมายด้วยตำแหน่ง (`position-v2`, ไม่พ่นสี/ไม่ติดแท็ก)
- **นอกขอบเขตก่อนสิ้นปี (ห้ามทำเพิ่มก่อนส่งเปเปอร์):** จำลายขนวัว (re-ID), LINE แจ้งเตือน (เลื่อนไป hackathon), UI เกษตรกรใหม่, งานสัตวแพทย์, เปลี่ยนโมเดล/ขนาดภาพก่อนวันฟาร์ม

---

## 4. เช็กลิสต์งาน `V3` (`fix/consistent-3-postures`) — เสร็จแล้ว ✅

- [x] **ขั้นที่ 1 — แตกกิ่ง:** `fix/consistent-3-postures` จาก `main` (`e582cbb`)
- [x] **ขั้นที่ 2 — Backend สรุปพฤติกรรมฝูง & หน้าเกษตรกร:** อัปเดต `cameraBehavior.js` (`standing_merged` จากจำนวนตัวตรง + `standing_merged_pct` ใน `hourly` + `null` เมื่อไม่เห็นวัว) และ `farmer.js` (บรรทัด 299)
- [x] **ขั้นที่ 3 — Backend ส่งออก CSV ทั้งคอก (`herdExport.js`):** เรียง 3 ท่าหลักนำหน้า + คอลัมน์โมเดลดิบ + `%` ครบทั้ง 3 ท่า (ว่างเมื่อ `total=0`) + คงบรรทัด `#` เดียว
- [x] **ขั้นที่ 4 — Unit Tests ฝั่ง Backend:** อัปเดต `test_herd_export.js` + สร้าง `test_camera_behavior.js` → รันผ่านครบ **24/24**
- [x] **ขั้นที่ 5 — Frontend:** อัปเดต `CameraLatestView.vue` (3 ป้ายหลัก + วงเล็บรางน้ำ), `farm_detail-[id].vue` (3 การ์ดแนวตั้งใน `grid-cols-3` + `fmtBehaviorPct` fallback), `CowDayImages.vue` (`ยืน (ดื่มน้ำ)` สีส้ม) โดยไม่แตะ `CameraAuditAndThiAnalysis.vue`
- [x] **ขั้นที่ 6 — Build & Browser Test:** `npx nuxi generate` ผ่าน (0 ไฟล์ > 25 MiB) + ทดสอบบน `localhost:3002` คู่ `stub:5099` ผ่านครบทุกข้อ (0 console errors, 0 requests ไป `onrender.com`)
- [x] **ขั้นที่ 7 — อัปเดตเอกสาร & Commit:** อัปเดต `docs/WORK_CHECKPOINT.md`, `docs/HANDOFF.md`, `docs/PROJECT_PLAN.md` และ commit บน `fix/consistent-3-postures`

---

## 5. เช็กลิสต์ย่อยสำหรับงานคิวถัดไป: `V4` (`feat/paper-dataset-tools` — ทำหลังผู้ใช้ merge `V3`)

- [x] **ขั้นที่ 1 — แตกกิ่ง:** เช็ก `main` ล่าสุดรวม `fix/consistent-3-postures` (`f7f1689`) แล้วแตก `git switch -c feat/paper-dataset-tools`
- [x] **ขั้นที่ 2 — สร้าง `backend_node/scripts/prepare_annotation_set.js` (อ่านไฟล์ในเครื่องอย่างเดียว ไม่ต่อ DB):**
  - รับ `--in <โฟลเดอร์จาก download_collected.js> --out <โฟลเดอร์ปลายทาง> [--count 120] [--seed 20261207]`
  - สุ่มเลือกภาพที่ `status === 'ok'` แบบ Stratified ตามชั่วโมงของวัน ด้วย PRNG ที่ใช้ `seed` คงที่ (รันซ้ำได้ชุดเดิม 100%)
  - คัดลอก `.jpg` ไป `images/` + แปลงกรอบจาก `.json` (`x1,y1,x2,y2`) เป็น `labels/<name>.txt` รูปแบบ YOLO (`<class_idx> <cx> <cy> <w> <h>`) พร้อม `classes.txt` (`drinking`, `feeding`, `lying down`, `standing`) และ `manifest.csv`
- [x] **ขั้นที่ 3 — เพิ่มสถิติความต่อเนื่องใน `videoValidation.js` + `compare_video.js`:**
  - เพิ่ม `coverage_seen_pct`, `not_visible_pct`, `longest_tracked_bout_min` ในรายงานและ `--json`
- [x] **ขั้นที่ 4 — Unit Tests & เอกสาร:**
  - สร้าง `backend_node/scripts/test_prepare_annotation_set.js` + อัปเดต `test_video_validation.js` → รันเทสต์ผ่านทั้งหมด (**25/25**)
  - อัปเดต `docs/WORK_CHECKPOINT.md`, `README.md`, `docs/HANDOFF.md`, `docs/PROJECT_PLAN.md` แล้ว commit บนกิ่ง `feat/paper-dataset-tools`
