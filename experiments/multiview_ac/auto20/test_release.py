"""Check the shipped ZIP with tiny CPU fixtures and synthetic validation curves."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import zipfile
import torch

root = Path(__file__).resolve().parent
release = root / "AUTO20_release"
package = next(release.glob("*.zip"))
digest = hashlib.sha256(package.read_bytes()).hexdigest()
jobs = {}
for path in sorted(release.glob("*.ipynb")):
    cells = json.loads(path.read_text(encoding="utf8"))["cells"]
    cfg = {}
    exec(''.join(cells[1]['source']),cfg)
    boot = ''.join(cells[2]['source'])
    compile(boot,path.name,'exec')
    assert digest in boot and 'strong-full5' not in str(cells)
    assert cfg['MAX_STEPS']==64980 and cfg['EPOCHS']==20 and cfg['BATCH_SIZE']==16
    assert cfg['PACKAGE_PATH'].endswith('/'+release.name+'/'+package.name)
    assert cfg['DEVICE']=='cuda' and cfg['RESUME'] and not cfg['CONFIRM_TEST']
    jobs[path.stem] = cfg
assert len(jobs)==6
a = jobs['01_A_Minh_AUTO20']
for key,d in jobs.items():
    for k in ['RUN_ID','CACHE_ROOT','A_RUNS','CANDIDATES','TEACHER_CACHE_PATH']:
        assert d[k]==a[k]
    if d['RUN_MODE'].startswith('TRAIN'):
        for stream in (['joint','joint_motion'] if d['RUNNER_ID']=='minh' else ['bone','bone_motion']):
            mode = 'A' if d['RUN_MODE']=='TRAIN_A' else 'C1'
            out = f"{d['OUTPUT_ROOT']}/{mode}/{stream}/{d['RUNNER_ID']}-{d['RUN_ID']}"
            assert out==a['CANDIDATES'][mode[0]+'_STRONG'][stream]
            if mode=='A':assert out==a['A_RUNS'][stream]

work=tempfile.TemporaryDirectory()
with zipfile.ZipFile(package) as z:
    assert all(z.read(n)==(root/'src'/n).read_bytes() for n in z.namelist())
    z.extractall(work.name)
sys.path.insert(0,work.name)
import train_ac as t, run_ac as r
from data import save,read,sha,STREAMS,VIEWS
torch.set_num_threads(1)
torch.manual_seed(42)

class Tiny(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.l=torch.nn.Linear(4,400)
    def forward(self,x,*args): return self.l(x)

def load(p,labels,device):
    m=Tiny()
    m.load_state_dict(torch.load(p,weights_only=True)['model'])
    return m

class Clips:
    def __init__(self,c,split,stream,training=False):
        self.config=c
        self.labels={str(i):i for i in range(400)}
        self.rows=[(None,dict(sample_id=split+str(i)+v,signer_id=split,view=v,
                  recording_group_id=split+str(i),label_id=i)) for i in range(6) for v in VIEWS]
    def __len__(self):return len(self.rows)
    def __getitem__(self,i):
        return dict(x=torch.ones(4)*i/20,real=torch.tensor(1),time=torch.tensor(0),**self.rows[i][1])
    def close(self):pass

t.Clips=r.Clips=Clips
t.load_model=r.load_model=load
real_validate=t.validate
def track(curve):
    seq=iter(curve)
    def val(*args):
        actual=real_validate(*args)
        assert set(actual['by_view'])==set(VIEWS)
        return dict(actual,val_top1=next(seq),val_loss=1.)
    t.validate=val

def check():
    d=Path(work.name)/"fixture"
    save(d/'index.json',{})
    c=dict(RUN_MODE='TRAIN_A',INIT_ROOT=str(d),CACHE_ROOT=str(d),OUTPUT_ROOT=str(d/'out'),
           RUN_ID='demo',SEED=42,BATCH_SIZE=16,LR=.001,DEVICE='cpu',EPOCHS=20,MAX_STEPS=40,
           RESUME=True,AUGMENTATION_PRESET='STRONG',AUGMENTATION_CONFIG={},FRONT_ONLY=False,
           FILTER_POLICY=[],T=2.,ALPHA=.5,TEACHER_CACHE_PATH=str(d/'teacher'),A_RUNS={})
    code={p.name:sha(p) for p in (Path(work.name)/'upstream').glob('*.py')}
    for s in STREAMS:
        who='quan' if 'bone' in s else 'minh'
        p=d/s/'best.pt'
        p.parent.mkdir()
        torch.save({'model':Tiny().state_dict()},p)
        r.FRONT_WEIGHTS[s]=sha(p)
        p.with_suffix('.pt.sha256').write_text(sha(p))
        save(p.parent/'config.json',dict(stream=s,feature_shape=[150,28,8],code_hashes=code))
        dest=d/'out'/'A'/s/(who+'-demo')
        c['A_RUNS'][s]=str(dest)
        c.update(RUNNER_ID=who,STREAMS_TO_TRAIN=[s])
        track({'joint':[.8]*6, 'bone':[.70+.01*i for i in range(21)],
               'joint_motion':[.8,.8,.8,.802]+[.802]*5,'bone_motion':[.8,.8001]+[.8]*4}[s])
        if s=='joint':
            orig=t.checkpoint
            def cut(path,state):
                orig(path,state)
                if path.name=='last.pt' and state['epoch']==3: raise InterruptedError()
            t.checkpoint=cut
            try:t.dispatch(c)
            except InterruptedError:pass
            else:raise AssertionError('no interruption')
            finally:t.checkpoint=orig
        t.dispatch(c)
        hist=read(dest/'history.json')
        m=read(dest/'manifest.json')
        assert (m['epochs'],m['best_epoch'])=={'joint':(5,0),'bone':(20,20),
                'joint_motion':(8,3),'bone_motion':(5,1)}[s]
        assert m['stop_reason']==('max_epochs' if s=='bone' else 'early_stopping')
        assert m['steps']==2*len(hist) and all(h['train_rows_seen']==18 for h in hist)
        if s=='joint':
            assert [h['stale'] for h in hist]==[1,2,3,4,5]
            assert [h['lr'] for h in hist]==[.001,.001,.0005,.0005,.00025]
            assert m['kept_input']
            before=original=torch.load(p,weights_only=True)['model']
            after=torch.load(dest/'best.pt',weights_only=True)['model']
            assert all(torch.equal(before[k],after[k]) for k in before)
        t.dispatch(c)
    c.update(RUN_MODE='PREPARE_TEACHER')
    t.dispatch(c)
    c.update(RUN_MODE='TRAIN_C',STUDENT_MODE='C1',RUNNER_ID='quan',STREAMS_TO_TRAIN=['bone'])
    track([.8,.9]+[.9]*5)
    t.dispatch(c)
    target=d/'out/C1/bone/quan-demo'
    assert all(h['kd_rows']==18 for h in read(target/'history.json'))
    assert read(target/'manifest.json')['epochs']==6
    c.update(RUN_MODE='EVAL_C',CONFIRM_TEST=False,CANDIDATES={'front':'FRONT','A':c['A_RUNS'],
             'C_bone':{'bone':str(target)}})
    t.dispatch(c)
    assert (d/'out/reports/demo/_SUCCESS').exists()

with contextlib.redirect_stdout(io.StringIO()):
    check()
work.cleanup()
print("PASS six configs + ZIP, LR reductions, restart at epoch 3, early stop, epoch 0, small gains, recovery, 20 epochs, Teacher, C1 Bone and Val.")
