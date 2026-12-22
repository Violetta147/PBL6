# Bản lưu loop.py trên Pi trước khi chuyển sang PWM phần cứng

**Không nối chân 32 với 33 trên cấu hình hiện tại. Cả hai là đầu ra PWM.** Mã dưới đây chỉ lưu để đối chiếu với lần đo lgpio cũ, khi cả hai chân đang ở chế độ đầu vào trước phép thử.

```python
"""Pi 4: disconnected servos only. Jumper physical pin 32 -> 33."""
import statistics
import subprocess
import time
from contextlib import ExitStack

def report(edges):
    if [v for v, _ in edges] != [1, 0]*100:
        raise RuntimeError(f"Expected 200 alternating edges, got {len(edges)}. Check jumper and GPIO.")
    rises = [t for v,t in edges if v==1]
    falls = [t for v,t in edges if v==0]
    widths = sorted((b-a)/1000 for a,b in zip(rises,falls))
    periods = sorted((b-a)/1000 for a,b in zip(rises,rises[1:]))
    err = sorted(abs(w-1500) for w in widths)
    print("pulse us min/median/max",widths[0],statistics.median(widths),widths[-1])
    print("absolute error us p95",round(err[94],2),"outside +/-10us",sum(e>10 for e in err),"/100")
    print("period us min/median/max", periods[0],statistics.median(periods),periods[-1])

def run():
    import lgpio as lg
    out, sense = 12,13
    with ExitStack() as release:
        h=lg.gpiochip_open(0)
        release.callback(lg.gpiochip_close,h)
        for p in (out,sense):
            mode=subprocess.check_output(["pinctrl","get",str(p)],text=True)
            _,_,flags,_,owner=lg.gpio_get_line_info(h,p)
            if flags&1 or owner or mode.split()[1]!="ip" or "| hi" in mode:
                raise RuntimeError("Pin busy, high or not input: "+mode)
        if input("Servos unplugged, adapter off, only BCM12 to BCM13? Type LOOP: ")!="LOOP":
            return
        edges=[]
        lg.gpio_claim_alert(h,sense,lg.BOTH_EDGES,lg.SET_PULL_DOWN)
        release.callback(lg.gpio_free,h,sense)
        cb=lg.callback(h,sense,lg.BOTH_EDGES,lambda c,p,v,t: edges.append((v,t)))
        release.callback(cb.cancel)
        lg.gpio_claim_output(h,out,0)
        release.callback(lg.gpio_free,h,out)
        release.callback(lg.gpio_claim_input,h,out)
        time.sleep(.1)
        edges.clear()
        lg.tx_servo(h,out,1500,50,0,100)
        time.sleep(2.3)
        if lg.tx_busy(h,out,lg.TX_PWM):
            raise RuntimeError("Still sending after 2.3 seconds")
        report(list(edges))

if __name__=="__main__":
    run()
```
