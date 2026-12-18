"""Create exactly two Colab notebooks with a pinned shared-code ZIP."""
from pathlib import Path
import hashlib
import json
import zipfile

ROOT = Path(__file__).resolve().parent
bundle = ROOT / "multiview_ac_code.zip"
with zipfile.ZipFile(bundle, "w", compression=zipfile.ZIP_DEFLATED) as archive:
    for name in ("data.py", "cache_ac.py", "run_ac.py", "train_ac.py", "smoke_ac.py"):
        archive.write(ROOT / name, name)
    for path in sorted((ROOT / "upstream").glob("*.py")):
        archive.write(path, path.relative_to(ROOT))
digest = hashlib.sha256(bundle.read_bytes()).hexdigest()

CONFIG = '''#@title Cấu hình lượt chạy
RUN_MODE = "SMOKE" #@param ["{modes}"]
RUNNER_ID = "quan" #@param ["quan", "minh", "all", "custom"]
CUSTOM_STREAMS = ["bone"]
DRIVE_ROOT = ""  # Đường dẫn thư mục làm việc thực tế trong Drive đã mount
PACKAGE_PATH = ""  # Đường dẫn file multiview_ac_code.zip
DATA_ROOT = ""  # Thư mục raw_bank_v2_multiview_20261205
CACHE_ROOT = ""  # Thư mục cache dùng chung. PREFLIGHT dùng thư mục pilot nếu cần
INIT_ROOT = ""  # 07c_ensemble_seed42 chứa 4 thư mục stream
TEACHER_CACHE_PATH = ""
OUTPUT_ROOT = ""  # Vùng ghi của người chạy
LOCAL_ROOT = "/content/pbl6_multiview_work"
RUN_ID = "pilot-01"
RESUME = False
SEED = 42
BATCH_SIZE = 16
EPOCHS = 5
MAX_STEPS = 500
LR = 0.001
AUGMENTATION_PRESET = "BASELINE"
AUGMENTATION_CONFIG = {{}}  # Ví dụ {{"rotate": [0.35, 4]}}
FILTER_POLICY = []  # Danh sách signer đã duyệt để loại khỏi Train
FRONT_ONLY = False
STUDENT_MODE = "C1"  # C1 distillation hoặc C0 hard-label-only
T = 2.0
ALPHA = 0.5
DEVICE = "cuda"
A_RUNS = {{}}  # Ví dụ {{"bone": "/content/drive/.../A/bone/quan-a1"}}
CANDIDATES = {{}}  # Ví dụ {{"front": "FRONT", "a_bone": {{"bone": "/.../quan-a1"}}}}
CONFIRM_TEST = False
EXPORT_CANDIDATE = ""  # Tên ứng viên trong CANDIDATES, muốn xuất Bone thì ứng viên phải có Bone
'''
BOOT = '''#@title Kết nối Drive, kiểm gói và chạy đúng mode
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import zipfile
from google.colab import drive

os.environ["CUBLAS_WORKSPACE_CONFIG"] = ":4096:8"
drive.mount("/content/drive")
if not PACKAGE_PATH:
    raise ValueError("Điền PACKAGE_PATH tới file multiview_ac_code.zip đã tải lên Drive.")
base = Path(DRIVE_ROOT or "/content/drive/MyDrive")
package = base / PACKAGE_PATH
with package.open("rb") as handle:
    digest = hashlib.file_digest(handle, "sha256").hexdigest()
if digest != "{digest}":
    raise ValueError("SHA256 của gói mã khác notebook. Dùng đúng bộ phát hành.")
work = Path("/content/pbl6_ac_code") / digest
work.mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(package) as archive:
    archive.extractall(work)
sys.path.insert(0, str(work))

names = ("RUN_MODE RUNNER_ID DATA_ROOT CACHE_ROOT INIT_ROOT TEACHER_CACHE_PATH OUTPUT_ROOT "
         "LOCAL_ROOT RUN_ID RESUME SEED BATCH_SIZE EPOCHS MAX_STEPS LR AUGMENTATION_PRESET "
         "AUGMENTATION_CONFIG FILTER_POLICY FRONT_ONLY STUDENT_MODE T ALPHA DEVICE A_RUNS "
         "CANDIDATES CONFIRM_TEST EXPORT_CANDIDATE").split()
config = {{name: globals()[name] for name in names}}
if RUN_MODE != "SMOKE":
    required = {{
        "AUDIT_CACHE": ("DATA_ROOT", "CACHE_ROOT"),
        "PILOT_CACHE": ("DATA_ROOT", "CACHE_ROOT"),
        "PREFLIGHT": ("CACHE_ROOT",),
        "TRAIN_A": ("CACHE_ROOT", "INIT_ROOT", "OUTPUT_ROOT"),
        "EVAL_A": ("CACHE_ROOT", "OUTPUT_ROOT"),
        "PREPARE_TEACHER": ("CACHE_ROOT", "TEACHER_CACHE_PATH"),
        "TRAIN_C": ("CACHE_ROOT", "OUTPUT_ROOT") + (("TEACHER_CACHE_PATH",) if STUDENT_MODE == "C1" else ()),
        "EVAL_C": ("CACHE_ROOT", "OUTPUT_ROOT"),
        "FINAL_EVAL_EXPORT": ("CACHE_ROOT", "OUTPUT_ROOT"),
    }}[RUN_MODE]
    for name in required:
        if not config[name]:
            raise ValueError(f"Điền {{name}} trước khi chạy {{RUN_MODE}}.")
        config[name] = str(base / config[name])
if RUN_MODE in ("PREFLIGHT", "EVAL_A", "EVAL_C", "FINAL_EVAL_EXPORT") and INIT_ROOT:
    config["INIT_ROOT"] = str(base / INIT_ROOT)
if RUN_MODE == "FINAL_EVAL_EXPORT" and EXPORT_CANDIDATE:
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q",
                           "onnx==1.19.1", "onnxruntime==1.23.2"])
config["STREAMS_TO_TRAIN"] = {{
    "quan": ["bone", "bone_motion"], "minh": ["joint", "joint_motion"],
    "all": ["joint", "bone", "joint_motion", "bone_motion"], "custom": CUSTOM_STREAMS,
}}[RUNNER_ID]
from train_ac import dispatch
dispatch(config)
'''

def cell(text, kind):
    value = {"cell_type": kind, "source": text.splitlines(keepends=True), "metadata": {}}
    if kind == "code":
        value.update(outputs=[], execution_count=None)
    return value

for filename, title, modes in [
    ("01_07c_Multiview_A.ipynb", "A · Fine-tune bốn stream trên ba góc",
     ("SMOKE", "PILOT_CACHE", "AUDIT_CACHE", "PREFLIGHT", "TRAIN_A", "EVAL_A", "PREPARE_TEACHER")),
    ("02_07c_Multiview_C_KD.ipynb", "C · Bốn Student nhận một góc",
     ("SMOKE", "PREFLIGHT", "TRAIN_C", "EVAL_C", "FINAL_EVAL_EXPORT")),
]:
    config = CONFIG.format(modes='", "'.join(modes))
    notebook = {"nbformat": 4, "nbformat_minor": 4,
                "metadata": {"colab": {"name": filename}, "kernelspec": {
                    "display_name": "Python 3", "name": "python3", "language": "python"}},
                "cells": [cell(f"# {title}\nĐọc README_RUN.md cùng gói. Chỉ chạy mode đã chọn.\n", "markdown"),
                          cell(config, "code"), cell(BOOT.format(digest=digest), "code")]}
    (ROOT / filename).write_text(json.dumps(notebook, ensure_ascii=False, indent=2), encoding="utf-8")
print(digest)
