"""Build an isolated AUTO20 release. The full5 notebooks serve only as templates."""
import ast
import hashlib
import json
from pathlib import Path
import zipfile

root = Path(__file__).resolve().parent
dest = root / 'AUTO20_release'
dest.mkdir(exist_ok=True)
src = root / 'src'
base = '/content/drive/MyDrive/PBL6_MULTIVIEW_AC'
package = dest / "multiview_ac_auto20_v1.zip"
run = "strong-auto20-v1"
with zipfile.ZipFile(package, 'w') as z:
    for path in sorted(src.rglob("*.py")):
        name = path.relative_to(src).as_posix()
        compile(path.read_bytes(), name, "exec")
        info = zipfile.ZipInfo(name)
        info.create_system = 3
        z.writestr(info, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
digest = hashlib.sha256(package.read_bytes()).hexdigest()

guards = '''
from data import read, require, sha
from run_ac import published, run_checkpoint, FRONT_WEIGHTS
from train_ac import POLICY
import torch
if not torch.cuda.is_available():
    raise RuntimeError("Chọn GPU trong Runtime rồi Run all lại.")
print("GPU", torch.cuda.get_device_name(0), RUN_MODE, RUNNER_ID, RUN_ID, POLICY, flush=True)
cache = Path(CACHE_ROOT)
published(cache, "index.json")
cache_sha = sha(cache / "index.json")
require(cache_sha == "009a08c4926a55c4f68de0717e970cecc0e5b93d763fc84aaf99a3e50c56041b",
        "CACHE phải trùng cache chính thức Khoa đã chạy pilot.")
if RUN_MODE in ("TRAIN_A", "EVAL_C"):
    for stream in config["STREAMS_TO_TRAIN"]:
        p = Path(INIT_ROOT) / stream / "best.pt"
        require(p.is_file() and sha(p) == FRONT_WEIGHTS[stream], f"Kiểm tra checkpoint {p}")
def finished(paths, stage):
    for stream, directory in paths.items():
        path = Path(directory)
        run_checkpoint(path)
        m = read(path / "manifest.json")
        require(m["config_sha256"] == sha(path / "config.json"), f"Config thay đổi {path}")
        cfg = read(path / "config.json")
        require(cfg["stream"] == stream and cfg["mode"] == stage and cfg["cache"] == cache_sha
                and cfg["policy"] == POLICY and cfg["preset"] == "STRONG"
                and cfg["epochs"] == 20 and cfg["steps"] == 64980
                and cfg["code"] == {f.name: sha(f) for f in work.glob("*.py")},
                f"Sai phiên bản hoặc dữ liệu {path}")
        print(stage, stream, m["epochs"], m["stop_reason"], "best epoch", m["best_epoch"])
        if m["kept_input"]:
            print("Lưu ý", stream, "giữ nguyên trọng số ban đầu vì Val chưa tốt hơn.")
if RUN_MODE != "TRAIN_A":
    finished(A_RUNS, "A")
if RUN_MODE == "TRAIN_C":
    teacher = Path(TEACHER_CACHE_PATH)
    published(teacher, "manifest.json")
    meta = read(teacher / "manifest.json")
    require(meta["checkpoints"] == {s: sha(Path(p)/"best.pt") for s,p in A_RUNS.items()}
            and meta["train_groups"] == meta["train_groups_total"] == 17325,
            "Teacher không khớp cả bốn luồng A hoặc thiếu nhóm ký.")
if RUN_MODE == "EVAL_C":
    finished(CANDIDATES["C_STRONG"], "C1")
dispatch(config)
print("Hoàn tất", RUN_MODE, RUNNER_ID, RUN_ID)
'''
templates = sorted((root.parent / 'handoff_run_all').glob('*.ipynb'))
assert len(templates) == 6
for path in templates:
    n = json.loads(path.read_text(encoding="utf8"))
    name = path.stem + "_AUTO20"
    n["metadata"]["colab"]["name"] = name + ".ipynb"
    config = {}
    for node in ast.parse(''.join(n['cells'][1]['source']).replace('strong-full5-v1',run)).body:
        config[node.targets[0].id] = ast.literal_eval(node.value)
    assert config["RUN_ID"] == run and config["BATCH_SIZE"] == 16
    config.update(EPOCHS=20, MAX_STEPS=64980, PACKAGE_PATH=f"{base}/{dest.name}/{package.name}")
    instructions = {
        'TRAIN_A': 'Đợt 1. Chạy song song với bạn còn lại. Chỉ chạy bản mang tên mình.',
        'PREPARE_TEACHER': 'Đợt 2. Khoa chạy một lần sau khi cả bốn luồng A hoàn tất.',
        'TRAIN_C': 'Đợt 3. Chạy khi Khoa báo Teacher đã sẵn sàng.',
        'EVAL_C': 'Đợt 4. Khoa chạy sau cả bốn luồng C1. Chỉ chấm Validation.'
    }
    md = f"# {name}\n{instructions[config['RUN_MODE']]}\n\n"
    md += ("Kiểm tra My Drive có PBL6_MULTIVIEW_AC và PBL6_Cloud. Chọn GPU, Run all và cấp quyền Drive. "
           "Dùng một phiên cho mỗi notebook. Không sửa cấu hình.\n")
    if config['RUN_MODE'].startswith("TRAIN"):
        md += ("\nHai luồng chạy lần lượt. Mỗi luồng tự giảm LR và dừng sớm, tối đa 20 epoch. "
               "Ngắt kết nối thì kiểm tra phiên cũ đã dừng, sau đó Run all lại. "
               "Epoch 0 là đánh giá mô hình đầu vào.\n")
    n["cells"][0]["source"] = md.splitlines(True)
    n["cells"][1]["source"] = [f"{k} = {v!r}\n" for k,v in config.items()]
    boot = ''.join(n["cells"][2]["source"]).split("from train_ac import dispatch")[0]
    old = hashlib.sha256((root.parent/'multiview_ac_code.zip').read_bytes()).hexdigest()
    assert old in boot
    boot = boot.replace(old,digest).replace('multiview_ac_code.zip',package.name)
    boot += '''for module in ("train_ac", "run_ac", "data", "cache_ac", "architecture_models", "runner"):
    if module in sys.modules and not Path(getattr(sys.modules[module], "__file__", "") or "").is_relative_to(work):
        raise RuntimeError("Phiên này đã nạp module khác. Restart session rồi Run all.")
from train_ac import dispatch
''' + guards
    n['cells'][2]['source'] = boot.splitlines(True)
    for cell in n["cells"][1:]:
        compile(''.join(cell['source']), name, 'exec')
    output = dest / (name+'.ipynb')
    output.write_text(json.dumps(n,ensure_ascii=False,indent=2),encoding="utf8")
print("Built", len(templates), "notebooks and", package.name, digest)
