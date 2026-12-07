# Prompt ให้ Gemini ตรวจงาน รอบ 2 (7 ธ.ค. 2569 เช้า ก่อนเก็บข้อมูล)

แนบไฟล์เหล่านี้ไปพร้อม prompt:

1. `backend_node/app/services/forecastService.js` (ส่วน `buildHourlyForecast` / `barnHourMap` / `clampBias`)
2. `frontend/app/components/Admin/farm/HourlyThiForecast.vue`
3. `backend_node/app/services/feedRailAlign.js`
4. `backend_node/app/services/visionPostprocess.js` (`applyFeedRail`)
5. `frontend/app/components/Admin/farm/EditFarmModal.vue`
6. `backend_node/app/routes/Admin/farms.js` (เฉพาะ route PUT แก้ไขฟาร์ม)
7. `backend_node/app/services/heatStress.js`
8. `docs/paper/CowCare_AI_scope_and_technology.md` (หัวข้อ 6.3, 6.6 และ 7 Limitations / Recommendations)

---

## Prompt (คัดลอกตั้งแต่บรรทัดนี้)

You are a senior engineer and a critical paper reviewer. Today is the only remaining field data-collection day for a small research system, so I want problems found, not praise. Please be concrete.

### Context

- **The system.** A low-cost dairy-barn monitor on one smallholder farm in northern Thailand.
  - An ESP32-S3 box reads an SHT40 every 15 s.
  - It also fetches a 1920×1080 CCTV still every 15 s.
  - A laptop runs YOLO26m (ONNX, 480×480, stretch resize) to detect cow posture: standing, lying, feeding, drinking. It also follows one target cow by position.
  - The backend is Node.js on Render (0.5 CPU), with Postgres on Supabase and a Nuxt frontend.
- **No further farm visits are possible after today.** The field data is day 1 (6 Dec, install and test) plus day 2 (today, about 6–8 h).
- **Barn setup today.**
  - Open sides, metal-sheet roof about 7–8 m high (estimated by eye), intermittent natural wind.
  - Fans are switched OFF for the whole collection; the farmer agreed.
  - The probe is on its own table in the central feed alley, about 1.2 m from the study pen and about 1 m high (cow breathing height), in shade, away from walls and steel. It was first placed closer, but cows came to investigate it.
  - The laptop is on a separate, lower table about 70 cm away.
  - There is no reference hygrometer.
- **Observation on day 1.** THI reached the literature's moderate-to-severe band (77–81) while the target cow kept lying normally. The system's thresholds are 74/76/82 by default and 72/74/80 for high-HF cows, taken from Thai crossbred studies that measure milk-yield loss.

### Changes merged last night (please review)

**A. Hourly 24-h THI forecast** (`buildHourlyForecast`)
- Outdoor hourly forecast from Open-Meteo ECMWF.
- Per hour-of-day bias = median(`previous_day1` forecast − barn hourly THI) over the last 14 days.
- An hour-of-day bias is used only if that hour has ≥3 days of data. Otherwise one all-day bias (≥12 hour pairs), then a regional bias (−1.41), then none.
- Hours with fewer than 60 readings are dropped. The current and future barn hours are excluded. Bias is clamped to ±6.
- Today it reports `regional` (only 5 barn hours so far) with a peak of THI 78.7 at 14:00.

**B. Barn profile editing.** Roof height and ventilation fields were added to the farm edit form. The detail page used to show hard-coded defaults (2.7 m, zinc roof, fans) when the farm had no data; it now shows "not specified".
- **A risk I found myself.** In the PUT route, saving with the "has camera" switch off sets `cctv_cameras.is_active = FALSE`, which would silently stop image capture.

**C. Feed-rail gate and camera-move alignment.** These were reviewed yesterday. Since then:
- Rotation, scale, anisotropy and shear are computed from the pixel affine before normalising.
- Every OpenCV `DMatch` vector is freed.
- EXIF orientation is applied.

**D. Model v2 (fine-tuned on 85 day-1 frames ×3, Roboflow train kept).** Results on a 35-frame day-1 holdout in time blocks, class-agnostic matching at IoU 0.5:

| | v1 (deployed) | v2 |
|---|---|---|
| recall | 0.63 | 0.90 |
| precision | 0.71 | 0.81 |
| count MAE (cows/frame) | 1.00 | 0.80 |
| lying-% error (points) | 10.5 | 2.8 |
| small-cow recall | 7/17 | 16/17 |

- Labels were drafted by an AI assistant and checked by the author.
- The holdout has only 4 feeding boxes, and feeding is not scored per class.
- Training images had the calf pen greyed out; inference images do not.
- **Decision.** Run v1 live today for one consistent model across the day. Rerun v2 offline on all of today's 15-s frames later, and compare both on about 100 day-2 frames that the author labels blind.

### Questions

1. **Today's protocol.** What could still ruin today's data? Think about power, sleep, 4G loss (images are not buffered), target-cow identity switches after the cows leave for bathing and milking, and the camera being nudged. What should the field log record so that the paper's methods hold up?
2. **The hourly forecast.** Look for statistical or code bugs:
   - the time-zone handling of hour keys
   - median versus mean
   - leakage from using barn hours that overlap the forecast target
   - the ±6 clamp
   - the fallbacks

   Is "per hour-of-day bias" defensible with only a few days of data? What may the paper claim about it with no accuracy measurement yet?
3. **THI thresholds versus behaviour.** Given the day-1 observation, how should the paper frame it without overclaiming? List alternative explanations, including heat-load lag, cool nights, wind and radiation missing from THI, acclimatised crossbreds, and individual variation. Are the adopter recommendations in section 6.6 sound and complete? Which indices or measurements would a reviewer expect, such as THI adjusted for wind and radiation, black-globe temperature, or respiration rate?
4. **Sensor placement and no reference instrument.** The probe is 1.2 m from the pen in the feed alley and checked only against the datasheet. What exactly must be stated as a limitation? Is there a cheap check that is still possible today?
5. **Model v2.** Is the v1-live / v2-offline plan sound? How should v1, v2 and v1-plus-rail-gate be reported? What test-set design for day 2 avoids leakage? What is the minimum set of metrics for a posture paper (per-class, count error, lying-% error, confusion matrix)?
6. **Code bugs** in the attached files. Look for off-by-one errors, time-zone mistakes, null handling, async races, coordinate mix-ups, and destructive side effects such as the camera switch above.
7. **Anything that would embarrass us** with a paper reviewer, given that the paper's core is the system's real strengths: low-cost in-barn THI, a barn-calibrated forecast, contactless posture of one target cow, and honest data-quality reporting.

### Output format

- A numbered list of findings. Tag each one **[critical] / [should fix] / [nit]**.
- For each finding give the evidence (file and line, or your reasoning), the concrete fix, and when to act: **today before or during collection**, or **after**.
- End with a short checklist for the field team for today.
