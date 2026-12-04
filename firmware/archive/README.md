# Firmware เก่า (archive)

ไม่ได้ใช้แล้ว เก็บไว้ดูย้อนหลังเท่านั้น firmware ที่ใช้งานจริงอยู่ที่ `firmware/cowcare_sensor/`

| โฟลเดอร์ | ย้ายมาเมื่อ | ทำไมเลิกใช้ |
|---|---|---|
| `sensor_probe_scan/` | 4 ธ.ค. 2569 | เครื่องมืออ่าน register ของโมดูล RS485 (XY-MD02/SHT20) ที่เสียแล้ว ใช้กับ SHT40 แบบ I2C ไม่ได้ · การตรวจรุ่นชิปย้ายเข้า `cowcare_sensor` ตั้งแต่ 1.6.0 (Serial `[SENSOR] found ...`) |
