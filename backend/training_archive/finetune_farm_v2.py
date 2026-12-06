"""
โมเดลรุ่น 2: ฝึกต่อจากโมเดลที่ใช้จริง (best1.pt = yolo26m_480.onnx) ด้วยภาพ Roboflow เดิม + ภาพฟาร์มสันทราย 6 ธ.ค. ที่ตีกรอบแล้ว

    python3 backend/training_archive/finetune_farm_v2.py build     # สร้างชุดข้อมูล farm_v2/
    python3 backend/training_archive/finetune_farm_v2.py train     # ฝึก (MPS) แล้ว export ONNX 480

ภาพฟาร์ม: annotation_20261206/images_masked (พ่นเทาคอกลูกวัวแล้ว) + labels_claude_draft (ผู้ใช้ตรวจแล้ว)
- ยืดภาพเป็น 640x640 ก่อนฝึก (แบบเดียวกับ Roboflow "Stretch" และ RESIZE_MODE='stretch' ตอนใช้งาน)
- กันภาพไว้วัดผล (holdout) เป็นช่วงเวลาต่อเนื่อง ไม่สุ่มรายภาพ: HOLDOUT_BLOCKS ด้านล่าง
  ภาพข้างช่วงยังคล้ายกัน (วัวนอนนิ่ง) ผล holdout จึงยังดีเกินจริงได้ ชุดทดสอบจริงคือวันที่ 7 (คนละวัน)
- ภาพฟาร์มชุดฝึกซ้ำ FARM_REPEAT เท่า (120 ภาพ เทียบ Roboflow 1,473 ภาพ)
"""
import shutil
import sys
from pathlib import Path

from PIL import Image

ARCHIVE = Path(__file__).resolve().parent
ROBOFLOW = ARCHIVE / "cow-behavior-analysiws--2"
FARM = ARCHIVE / "annotation_20261206"
OUT = ARCHIVE / "farm_v2"
BASE_WEIGHTS = ARCHIVE.parent / "app" / "weights" / "best1.pt"
SIZE = 640
FARM_REPEAT = 3
# (เริ่ม, จบ) HHMMSS รวมปลาย: 4 ช่วงก่อนเปลี่ยนชั่วโมง + ช่วงท้ายของการให้อาหาร 15:00 (มีภาพกิน)
HOLDOUT_BLOCKS = [("114800", "115959"), ("124800", "125959"), ("134800", "135959"), ("144800", "145959"), ("152000", "153600")]
NAMES = ["drinking", "feeding", "lying down", "standing"]


def is_holdout(stem):
    t = stem.split("_")[-1]
    return any(a <= t <= b for a, b in HOLDOUT_BLOCKS)


def link(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    if not dst.exists():
        dst.symlink_to(src.resolve())


def build():
    if OUT.exists():
        shutil.rmtree(OUT)
    # Roboflow: ภาพ 640x640 อยู่แล้ว ใช้ symlink
    for split, dst in (("train", "train"), ("valid", "valid")):
        for img in sorted((ROBOFLOW / split / "images").iterdir()):
            link(img, OUT / dst / "images" / img.name)
            link(ROBOFLOW / split / "labels" / (img.stem + ".txt"), OUT / dst / "labels" / (img.stem + ".txt"))
    n = {"train": 0, "holdout": 0}
    for img in sorted((FARM / "images_masked").glob("*.jpg")):
        lab = FARM / "labels_claude_draft" / (img.stem + ".txt")
        if not lab.exists():
            raise FileNotFoundError(lab)
        stretched = Image.open(img).convert("RGB").resize((SIZE, SIZE), Image.BILINEAR)
        if is_holdout(img.stem):
            # holdout เก็บภาพเต็มขนาด (ไม่ยืด) ไว้ให้ eval_counts.js ยืดเองแบบเดียวกับระบบจริง
            # ใช้ภาพที่พ่นเทาคอกลูกวัว: ป้ายไม่มีลูกวัว ไม่ให้ลูกวัวนับเป็นกรอบเกินของทั้งสองรุ่น
            for d, src in (("images", img), ("labels", lab)):
                (OUT / "farm_holdout" / d).mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, OUT / "farm_holdout" / d / src.name)
            n["holdout"] += 1
            continue
        for r in range(FARM_REPEAT):
            name = f"farm_{img.stem}_r{r}"
            (OUT / "train" / "images").mkdir(parents=True, exist_ok=True)
            stretched.save(OUT / "train" / "images" / f"{name}.jpg", quality=95)
            shutil.copy2(lab, OUT / "train" / "labels" / f"{name}.txt")
        n["train"] += 1
    (OUT / "data.yaml").write_text(
        f"path: {OUT}\ntrain: train/images\nval: valid/images\n\nnc: 4\nnames: {NAMES}\n", encoding="utf-8")
    print(f"farm train {n['train']} ภาพ (x{FARM_REPEAT}) · farm holdout {n['holdout']} ภาพ · ชุดข้อมูล {OUT}")


def train():
    import torch
    from ultralytics import YOLO
    # เครื่องค้างเมื่อปล่อยเต็มที่ (7 ธ.ค. 00:15 load 65): จำกัด thread + batch เล็ก
    torch.set_num_threads(4)
    model = YOLO(str(BASE_WEIGHTS))
    model.train(
        data=str(OUT / "data.yaml"),
        epochs=int(sys.argv[2]) if len(sys.argv) > 2 else 20,
        imgsz=480,          # ขนาดที่ใช้จริง
        batch=8,
        optimizer="AdamW",  # ระบุเอง: optimizer=auto ไม่สน lr0
        lr0=0.0005,         # ฝึกต่อ: ค่าน้อยกว่าฝึกใหม่ ไม่ให้ลืมของเดิม
        lrf=0.1,
        warmup_epochs=1,
        close_mosaic=5,
        seed=20261207,
        deterministic=False,
        device="mps",
        workers=0,
        project=str(OUT / "runs"),
        name="v2",
        exist_ok=True,
    )
    best = Path(model.trainer.best)
    onnx = YOLO(str(best)).export(format="onnx", imgsz=480, simplify=True, opset=13)
    dst = ARCHIVE.parent.parent / "backend_node" / "app" / "weights" / "yolo26m_farm_v2_480.onnx"
    shutil.copy2(onnx, dst)
    print(f"best {best}\nONNX {dst}")


if __name__ == "__main__":
    {"build": build, "train": train}[sys.argv[1] if len(sys.argv) > 1 else "build"]()
