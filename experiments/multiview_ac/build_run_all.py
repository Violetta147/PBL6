import ast, hashlib, json
from pathlib import Path
root=Path.cwd()
dest=root/'handoff_run_all'
dest.mkdir(exist_ok=True)
a,c=[json.loads((root/n).read_text(encoding='utf8')) for n in ('01_07c_Multiview_A.ipynb','02_07c_Multiview_C_KD.ipynb')]
base='/content/drive/MyDrive/PBL6_MULTIVIEW_AC'
init='/content/drive/MyDrive/PBL6_Cloud/training/architecture_comparison/sl_gcn_ensemble_07c/07c_ensemble_seed42'
run='strong-full5-v1'
streams={'minh':['joint','joint_motion'],'quan':['bone','bone_motion']}
teacher=f'{base}/TEACHER/{run}'
paths={mode:{s:f'{base}/RESULTS_{who.upper()}/{mode}/{s}/{who}-{run}' for who,ss in streams.items() for s in ss} for mode in ('A','C1')}
jobs=[
 ('01_A_Minh','TRAIN_A','minh'),('01_A_Quan','TRAIN_A','quan'),
 ('02_Teacher_Khoa','PREPARE_TEACHER','all'),
 ('03_C_Minh','TRAIN_C','minh'),('03_C_Quan','TRAIN_C','quan'),
 ('04_Validation_Khoa','EVAL_C','all')]
digest=hashlib.sha256((root/'multiview_ac_code.zip').read_bytes()).hexdigest()
for title,mode,who in jobs:
 n=json.loads(json.dumps(a if mode in ('TRAIN_A','PREPARE_TEACHER') else c))
 source=''.join(n['cells'][1]['source'])
 cfg={}
 for node in ast.parse(source).body:
  if isinstance(node,ast.Assign): cfg[node.targets[0].id]=ast.literal_eval(node.value)
 cfg.update(RUN_MODE=mode,RUNNER_ID=who,DRIVE_ROOT='',PACKAGE_PATH=f'{base}/multiview_ac_code.zip',
            CACHE_ROOT=f'{base}/CACHE',INIT_ROOT=init,TEACHER_CACHE_PATH=teacher,
            OUTPUT_ROOT=f'{base}/RESULTS_{who.upper() if who!="all" else "KHOA"}',
            RUN_ID=run,RESUME=True,SEED=42,BATCH_SIZE=16,EPOCHS=5,MAX_STEPS=16245,LR=.001,
            AUGMENTATION_PRESET='STRONG',STUDENT_MODE='C1',A_RUNS=paths['A'],CONFIRM_TEST=False,
            CANDIDATES={'front_07c':'FRONT','A_STRONG':paths['A'],'C_STRONG':paths['C1']})
 n['cells'][0]['source']=f'# {title}\nChon GPU, ket noi Drive cung tai khoan, roi Run all. Kiem tra loi tat PBL6_MULTIVIEW_AC va PBL6_Cloud nam trong My Drive. Xem loi duong dan trong output neu thieu.\n'.splitlines(True)
 n['cells'][1]['source']=[f'{k} = {v!r}\n' for k,v in cfg.items()]
 boot=''.join(n['cells'][2]['source'])
 assert digest in boot
 guard="""
from pathlib import Path
import torch
from run_ac import published, run_checkpoint, FRONT_WEIGHTS
if not torch.cuda.is_available():
    raise RuntimeError("Chon runtime GPU truoc khi Run all.")
cache = Path(config["CACHE_ROOT"])
published(cache, "index.json")
if RUN_MODE in ("TRAIN_A", "EVAL_C"):
    for stream in config["STREAMS_TO_TRAIN"]:
        path = Path(config["INIT_ROOT"]) / stream / "best.pt"
        if not path.is_file():
            raise FileNotFoundError(f"Kiem tra loi tat PBL6_Cloud va checkpoint: {path}")
if RUN_MODE in ("PREPARE_TEACHER", "TRAIN_C", "EVAL_C"):
    for path in A_RUNS.values():
        run_checkpoint(Path(path))
if RUN_MODE == "TRAIN_C":
    published(Path(TEACHER_CACHE_PATH), "manifest.json")
if RUN_MODE == "EVAL_C":
    for path in CANDIDATES["C_STRONG"].values():
        run_checkpoint(Path(path))
"""
 n['cells'][2]['source']=boot.replace('dispatch(config)',guard+'\ndispatch(config)').splitlines(True)
 for cell in n['cells']:
  if cell['cell_type']=='code': ast.parse(''.join(cell['source']))
 n['metadata']['colab']['name']=title+'.ipynb'
 (dest/(title+'.ipynb')).write_text(json.dumps(n,ensure_ascii=False,indent=2),encoding='utf8')
print(digest, len(jobs), 'notebooks verified')
