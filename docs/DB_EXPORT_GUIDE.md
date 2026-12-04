# คู่มือใช้ข้อมูล CowCare AI บนเครื่องอื่น (Windows + การ์ดจอ)

คู่มือนี้สำหรับคนที่ได้รับไฟล์ข้อมูล CowCare AI ไปวิเคราะห์หรือเทรนโมเดลบนเครื่องของตัวเอง
ไม่ต้องมีรหัสหรือคีย์ฐานข้อมูล ไม่ต้องต่ออินเทอร์เน็ตเข้าระบบจริง ใช้แค่ไฟล์ที่ได้รับ

> ไฟล์นี้ถูกคัดลอกไปไว้ในทุกโฟลเดอร์ที่ส่งออก (ชื่อ `README.md`) อ่านต้นฉบับได้ที่ `docs/DB_EXPORT_GUIDE.md` ใน repo

---

## 1. ได้อะไรมาบ้าง

โฟลเดอร์ชื่อเวลาที่ส่งออก เช่น `20261204_1350/` (ปี เดือน วัน _ ชั่วโมง นาที เวลาไทย) ข้างในมี

| ไฟล์ | มีอะไร | ความถี่ |
|---|---|---|
| `tb_sensor_readings.csv` | อุณหภูมิ (`temperature_c`) ความชื้น (`humidity_pct`) และ THI (`thi`) จากเซ็นเซอร์ SHT40 | ทุก 15 วินาที |
| `cctv_behavior_telemetry.csv` | ผล YOLO ต่อภาพ: จำนวนวัวนอน/ยืน/กิน/ดื่มน้ำ (`*_count`) และกรอบวัวทุกตัว (`detections` เป็น JSON) | ทุกภาพที่ประมวลผล |
| `tb_camera_frames.csv` | ภาพที่กล่องส่งขึ้นไป: เวลา ขนาด และสถานะ | ทุก 15 วินาที |
| `tb_device_heartbeats.csv` | สุขภาพกล่อง: สัญญาณ Wi-Fi, หน่วยความจำ, เวลาทำงาน, คิวค้างส่ง (`health` เป็น JSON) | ประมาณทุก 5 นาที |
| `tb_cow_behavior_observations.csv` | ท่าทางของวัวเป้าหมาย 1 ตัว (ถ้ามีการเลือกวัว) | ทุกภาพ |
| `tb_farm_daily_summaries.csv` | สรุป THI รายวัน | วันละแถว |
| `tb_farms.csv`, `tb_devices.csv`, `tb_cows.csv`, `cctv_cameras.csv` | ข้อมูลอ้างอิง (ฟาร์ม กล่อง วัว กล้อง) | — |
| `manifest.json` | จำนวนแถวและชนิดของทุกคอลัมน์ ช่วงเวลาที่ส่งออก | — |

ตารางเชื่อมกันด้วย id เช่น `id_farms`, `id_devices` (เป็น UUID)

**ไม่มีในไฟล์ (ตั้งใจตัดออก):** บัญชีผู้ใช้ รายชื่อสมาชิกฟาร์ม คีย์อุปกรณ์ รหัสผ่านและ URL กล้อง ที่อยู่ เบอร์โทร พิกัดฟาร์ม
**ไม่มีภาพในไฟล์ชุดนี้:** ภาพส่งแยกเป็นอีกโฟลเดอร์ (ดูข้อ 5)

---

## 2. เรื่องที่ต้องรู้ก่อนเปิดไฟล์

1. **เวลาในไฟล์เป็น UTC** (ลงท้าย `Z`) **บวก 7 ชั่วโมง = เวลาไทย** เช่น `2026-12-07T00:00:00.000Z` = 7 ธ.ค. 07:00 น.
2. **อย่าเปิดแล้วบันทึกทับด้วย Excel** Excel ภาษาไทยอาจแปลงเวลาเป็นพุทธศักราชหรือตัดวินาทีทิ้ง ถ้าอยากดูเฉย ๆ ใช้ Google Sheets (ปิดการแปลงข้อความเป็นตัวเลข/วันที่ตอนนำเข้า) ถ้าจะวิเคราะห์ใช้ Python
3. ไฟล์เป็น UTF-8 มี BOM อ่านด้วย `encoding="utf-8-sig"`
4. ช่องว่าง = ไม่มีค่า (NULL)
5. คอลัมน์ `detections`, `health`, `state`, `seed_box` เป็นข้อความ JSON ต้องแปลงก่อนใช้ (ดูข้อ 4)

---

## 3. ติดตั้งบน Windows (ครั้งเดียว)

1. ติดตั้ง Python 3.11 หรือใหม่กว่าจาก python.org (ติ๊ก **Add Python to PATH** ตอนติดตั้ง)
2. เปิด PowerShell แล้วรัน
   ```powershell
   pip install pandas matplotlib jupyter
   ```
3. แตกไฟล์ zip ไว้ที่ เช่น `C:\cowcare\20261204_1350\`

---

## 4. ตัวอย่างใช้งานด้วย Python

```python
import json
import pandas as pd

d = r"C:\cowcare\20261204_1350"

def load(name, time_col=None):
    df = pd.read_csv(fr"{d}\{name}.csv", encoding="utf-8-sig")
    if time_col:
        df[time_col] = pd.to_datetime(df[time_col], utc=True).dt.tz_convert("Asia/Bangkok")
    return df

# อุณหภูมิ ความชื้น THI
s = load("tb_sensor_readings", "recorded_at")
print(s[["temperature_c", "humidity_pct", "thi"]].describe())

# THI เฉลี่ยรายชั่วโมง (เวลาไทย)
hourly = s.set_index("recorded_at")["thi"].resample("1h").mean()
hourly.plot(title="THI รายชั่วโมง")

# ผล YOLO: จำนวนวัวแต่ละท่าต่อภาพ
t = load("cctv_behavior_telemetry", "timestamp")
print(t[["total_cows_detected", "lying_count", "standing_count", "feeding_count"]].describe())

# กรอบวัวในภาพ (JSON)
t["detections"] = t["detections"].apply(lambda x: json.loads(x) if isinstance(x, str) else None)
print(t["detections"].dropna().iloc[0])

# สุขภาพกล่อง: สัญญาณ Wi-Fi และหน่วยความจำ
h = load("tb_device_heartbeats", "received_at")
health = pd.json_normalize(h["health"].apply(json.loads))
print(health[["rssi", "free_heap", "uptime_s", "queue"]].describe())

# จับคู่ THI กับพฤติกรรม: เอาค่าเซ็นเซอร์ที่ใกล้ภาพที่สุดภายใน 30 วินาที
m = pd.merge_asof(t.sort_values("timestamp"), s.sort_values("recorded_at"),
                  left_on="timestamp", right_on="recorded_at",
                  tolerance=pd.Timedelta("30s"), direction="nearest")
print(m[["timestamp", "thi", "lying_count", "standing_count"]].head())
```

ถ้าไม่ถนัดเขียนสคริปต์ รัน `jupyter notebook` แล้ววางโค้ดทีละส่วน

---

## 5. ถ้าจะเทรนโมเดล YOLO ด้วยการ์ดจอ

ไฟล์ CSV ชุดนี้ไม่พอสำหรับเทรน ต้องมี **ภาพ** และ **ป้ายกำกับ (label)** ด้วย

### 5.1 ของที่ต้องได้รับจากเจ้าของโปรเจกต์
- **ภาพจากฟาร์ม:** โฟลเดอร์จาก `download_collected.js` (ภาพ `.jpg` + ผล YOLO `.json` + `index.csv` ต่อวัน ประมาณ 300 MB/วัน)
- **ชุดภาพที่ติดป้ายแล้ว:** จาก `prepare_annotation_set.js` (ภาพที่สุ่มมา + ไฟล์ป้าย YOLO `.txt`) หลังตรวจแก้กรอบแล้ว

### 5.2 เตรียมเครื่อง
1. ติดตั้ง Git แล้ว clone repo ของโปรเจกต์ (ได้ไฟล์โมเดล `backend/app/weights/yolo26m.pt`, `best1.pt` และชุดข้อมูลตั้งต้นใน `backend/training_archive/` มาด้วย)
2. ติดตั้ง PyTorch แบบ CUDA ตามรุ่นการ์ดจอ (เลือกคำสั่งที่ pytorch.org) แล้ว
   ```powershell
   pip install ultralytics
   python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
   ```
   ต้องขึ้น `True` และชื่อการ์ดจอ ถ้าขึ้น `False` แปลว่าติดตั้ง PyTorch ผิดรุ่น

### 5.3 เทรน
สคริปต์ `backend/training_archive/train.py` ตั้งค่าเริ่มต้นไว้สำหรับ Mac (`mps`) บน Windows ให้บอกว่าใช้การ์ดจอใบแรก
```powershell
cd <โฟลเดอร์ repo>
$env:YOLO_DEVICE = "0"
python backend\training_archive\train.py
```
- ผลลัพธ์อยู่ที่ `backend\app\weights\cow_behavior_yolo26m\` และ `best1.pt` จะถูกเขียนทับ
- ถ้าการ์ดจอหน่วยความจำไม่พอ (ขึ้น `CUDA out of memory`) ลด `batch=16` ใน `train.py` เป็น 8 หรือ 4
- ส่ง `best.pt` และโฟลเดอร์ผล (กราฟ `results.png`, `confusion_matrix.png`) กลับให้เจ้าของโปรเจกต์ เขาจะแปลงเป็น ONNX และวัดผลด้วย `eval_counts.js` เอง

**ข้อควรระวังเรื่องตัวเลข:** ตัวเลขที่จะเขียนลงเปเปอร์ต้องได้จากสคริปต์ใน repo ที่รันซ้ำได้ ถ้าวัดผลด้วยวิธีอื่นบนเครื่องตัวเอง ให้จดคำสั่งและค่าที่ตั้งไว้ทั้งหมดส่งกลับมาด้วย

---

## 6. ห้ามทำ

- ห้ามส่งต่อไฟล์ให้คนนอกทีม (เป็นข้อมูลฟาร์มจริง)
- ห้ามแก้ไฟล์ CSV ต้นฉบับ ถ้าจะแก้ให้คัดลอกออกมาก่อน
- ไม่ต้องขอรหัสฐานข้อมูล ทุกอย่างที่ต้องใช้อยู่ในไฟล์แล้ว ถ้าข้อมูลไม่พอให้ขอให้เจ้าของโปรเจกต์ส่งออกใหม่ (เลือกช่วงวันได้)

---

## 7. สำหรับเจ้าของโปรเจกต์: วิธีส่งออก

```bash
node backend_node/scripts/export_database.js                                        # ทั้งหมด
node backend_node/scripts/export_database.js --since 2026-12-06 --until 2026-12-07   # เฉพาะช่วงวัน (เวลาไทย)
cd backend/training_archive/db_export && zip -r cowcare_db_<เวลา>.zip <เวลา>          # บีบอัดส่ง
```
