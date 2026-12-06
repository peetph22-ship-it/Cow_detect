# Prompt ให้ Gemini ตรวจงาน (7 ธ.ค. 2569)

แนบไฟล์เหล่านี้ไปพร้อม prompt (ลากไฟล์ใส่แชต):

1. `backend/training_archive/finetune_farm_v2.py`
2. `backend_node/app/services/visionPostprocess.js`
3. `backend_node/app/services/feedRailAlign.js`
4. `backend_node/app/routes/camera.js` (ส่วน `gateByFeedRail` และ `processSnapshot`)
5. `backend_node/app/config/feedRail.js`
6. `backend_node/scripts/eval_counts.js`
7. (ไม่บังคับ) ภาพ `backend/training_archive/annotation_20261206/feed_rail_line_check.jpg`

---

## Prompt (คัดลอกตั้งแต่บรรทัดนี้)

You are a senior computer-vision engineer reviewing a small research system before a field data-collection day. Be critical and concrete. I want mistakes found, not praise.

### Context

- **The system.** A low-cost dairy-barn monitor for one smallholder farm in Thailand. An ESP32 sends a CCTV still (1920×1080) every 15 s.
- **Detection.** A laptop runs YOLO26m as ONNX at 480×480. Images are stretch-resized (no letterbox) to match the training data, which Roboflow resized to 640×640 with "Stretch".
- **Settings and classes.** conf 0.25, class-agnostic NMS at IoU 0.7. The classes are drinking, feeding, lying down and standing.
- **Field day 1 (yesterday).** 954 frames were collected. During the 15:00 pellet feeding, the farmer confirmed that every cow was eating. The model labelled 0% of them "feeding" (it called them standing).
- **Field day 2 (today, cameras on at 10:00–11:00).** Data collection uses a retrained model if it is clearly better. Otherwise it uses the old model.
- **Today's results feed a paper.** The paper's focus is hardware. Every number must be reproducible and must not be overclaimed.

### What was done (please review each)

**A. Fine-tuning model v2** (`finetune_farm_v2.py`)

- It starts from the deployed weights (`best1.pt`). I verified that its ONNX export gives a byte-identical output to the deployed model.
- **Training data:**
  - The original Roboflow train split (1,473 images, a foreign barn).
  - 85 labelled farm frames from day 1. They are repeated 3×, and each is stretched to 640×640.
  - The calf pen to the right is greyed out, because those calves are outside the study pen and are not labelled.
- **Labels.** 120 farm frames in total, 24 per hour from 11:00 to 15:35. They were drafted by an AI assistant and then reviewed by the user. They hold 606 boxes: standing 360, lying 201, feeding 34, drinking 11.
- **Holdout.** 35 frames, chosen as contiguous time blocks rather than random frames: 11:48–12:00, 12:48–13:00, 13:48–14:00, 14:48–15:00 and 15:20–15:36. The holdout contains only 4 feeding boxes.
- **Settings.** imgsz 480, batch 8, AdamW lr0 0.0005, lrf 0.1, 20 epochs, close_mosaic 5. Validation uses the Roboflow valid split only.
- **Baseline.** The old model on the farm holdout: recall 0.64, precision 0.70, count MAE 0.89 cows/frame, 56 misses, 43 extra boxes.
- **Planned decision rule.** Use v2 today only if, on the holdout, count error and recall improve, feeding is detected, and Roboflow test accuracy does not drop by more than a few points.

**B. Feed-rail gate** (`visionPostprocess.applyFeedRail`, `camera.js`)

- The pen has no feed inside it. Food is in a lane beyond a steel rail.
- A per-farm rail line is stored in normalised image coordinates.
- A "feeding" box whose right edge does not pass the rail by at least 1.2% of the image width (measured at the box's vertical centre) is relabelled "standing". The model's original class is kept.
- A box that passes the rail gets `at_rail=true`. This means presence only, not eating.
- A box entirely beyond the rail (the calf pen) is left untouched.

**C. Rail follows camera movement** (`feedRailAlign.js`)

- **How it works.** Every 5 min the current frame is matched to a reference frame using ORB (2,000 features) and a 0.75 ratio test. `estimateAffine2D` with RANSAC at 3 px then gives the camera move, and the rail line is moved by that affine transform.
- **Limits.** If the shift is over 15% of the width, rotation over 8° or scale change over 12%, the gate is turned off and a warning is logged.
- **Match failure** (for example at night) keeps the last result.
- **Results so far.** On day-1 frames the rail drifted ≤3.3 px at 1440 width. Synthetic shifts and rotations were recovered within ≤5.4 px at 1920 width.

### Questions

1. **Data leakage and evaluation validity.**
   - Is the time-block holdout still leaky? Lying cows stay still for long periods, and frames are about 2.5 min apart.
   - Is the 4-box feeding holdout too small to say anything?
   - What exactly may we claim from it, and what must wait for an independently labelled day-2 test set?
2. **Fine-tuning recipe.** Look at the risks of:
   - catastrophic forgetting
   - overfitting to 85 frames repeated 3×
   - training at 480 when the base was trained at 640
   - stretch versus Ultralytics letterbox and mosaic augmentation at training time
   - greyed-out regions in training but not at inference
   - lr and epochs

   Would you change anything for a single overnight run on an Apple M2 (MPS)?
3. **Decision rule.** Is it sound? Suggest concrete thresholds for "clearly better" with only 35 holdout frames, including how to handle noise. Should we use v2 on data day 2 at all, given that the paper needs reproducible numbers?
4. **Rail gate logic.** Look for edge cases:
   - cows facing away from the rail
   - boxes of head-only cows
   - perspective, since the rail is a slanted line
   - using the box's vertical centre
   - the threshold of 1.2% of image width
   - interaction with class-agnostic NMS

   Could the gate hide real model errors that we should report instead?
5. **Camera-move tracking.** Look at failure modes:
   - lighting change across the day
   - moving cows dominating the matches
   - repetitive structures (rails, roof trusses) causing false matches
   - an affine model versus a true pan/tilt, which is a homography
   - the 5-min check interval
   - keeping a stale transform after failures
   - removing opencv.js's process `unhandledRejection`/`uncaughtException` listeners in Node

   Is anything here unsafe in a long-running worker?
6. **Code bugs.** Look for bugs in the attached files: off-by-one errors, coordinate-space mix-ups (pixel versus normalised, 480 versus image size), mutation, async races, and memory leaks from OpenCV Mats.
7. **Anything we missed** that would embarrass us in a paper review.

### Output format

- A numbered list of findings. Tag each one **[critical] / [should fix] / [nit]**.
- For each finding: what is wrong, the evidence (file and line, or your reasoning), the concrete fix, and whether it must be done **before today's 10:00 data collection** or can wait.
- End with a 3-line verdict: use v2 today? Keep the rail gate on? Keep camera-move tracking on?
