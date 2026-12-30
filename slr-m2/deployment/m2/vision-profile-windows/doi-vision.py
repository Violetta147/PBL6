"""Measure and apply a Vision profile through the existing Pi service."""
import ipaddress
from pathlib import Path
import shlex
import subprocess
import sys

HERE = Path(__file__).resolve().parent
SAMPLE = Path("D:/PBL6-Lite/Experiments/open-vocab/suite/L02/L02.mkv")
OPTIONS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "StrictHostKeyChecking=yes"]
REMOTE_SAMPLE = ".pbl6/vision-calibration-l02.mkv"

SELECT_SERVICE = '''set -eu
cd "$(systemctl --user show pbl6-split-slr.service -p WorkingDirectory --value)"
exec flock -n /run/user/$(id -u)/pbl6-open-replay.lock timeout 210 /home/pi/pbl6-venv/bin/python -u - '''

REMOTE = r'''
import ipaddress
import re
import subprocess
import sys
from urllib.request import urlopen

UNIT = "pbl6-split-slr.service"
API = "http://127.0.0.1:8765/api"
DROPIN = Path.home()/".config/systemd/user"/(UNIT+".d")/"zzzz-vision-profile.conf"

def http(url):
    with urlopen(url, timeout=3) as response:
        return json.load(response)

def show(field):
    return subprocess.check_output(["systemctl","--user","show",UNIT,"-p",field,"--value"],
                                   text=True, timeout=5).strip()

def systemctl(*args):
    subprocess.run(["systemctl","--user",*args],check=True,timeout=18)

def idle():
    data = http(API+"/state")
    if data["running"] is not False or data["draining"] is not False:
        raise RuntimeError("Camera dang chay hoac Pi dang luu video. Dung tren kiosk truoc.")

def active_args():
    pid = int(show("MainPID"))
    if pid <= 0:
        raise RuntimeError("Dich vu nhan dang chua chay")
    args = Path(f"/proc/{pid}/cmdline").read_bytes().decode().rstrip(chr(0)).split(chr(0))
    if not any(v.endswith("/release/serve_c1_pair.py") for v in args):
        raise RuntimeError("Khong nhan ra lenh khoi dong fixed15 tren Pi")
    if "--lite-demo-bank" in args or args.count("--vision-url") != 1:
        raise RuntimeError("Dich vu khong dung cau hinh nhan dang mo da ho tro")
    for key in ("--pose-max-in-flight","--pose-fps-limit"):
        if args.count(key) != 1:
            raise RuntimeError(f"Thieu cau hinh {key}")
    if args[args.index("--pose-max-in-flight")+1] != "2":
        raise RuntimeError("Bo do can pipeline dung hai frame in-flight")
    return pid, args

def write_dropin(value):
    DROPIN.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=DROPIN.parent, delete=False) as f:
        f.write(value)
        temp = Path(f.name)
    try:
        temp.replace(DROPIN)
    finally:
        temp.unlink(missing_ok=True)

def restart():
    systemctl("daemon-reload")
    systemctl("restart",UNIT)

def ready(expected_url, expected_fps):
    deadline = time.monotonic() + 18
    while time.monotonic() < deadline:
        try:
            _, args = active_args()
            if (args[args.index("--vision-url")+1] == expected_url
                    and args[args.index("--pose-fps-limit")+1] == expected_fps
                    and http(API+"/health").get("status") == "ok"):
                return
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
            pass
        time.sleep(.5)
    raise RuntimeError("Dich vu khong len voi cau hinh du kien")

def switch(address, name, sample, refresh):
    idle()
    original_pid, args = active_args()
    url_index = args.index("--vision-url")+1
    fps_index = args.index("--pose-fps-limit")+1
    old_url, old_fps = args[url_index], args[fps_index]
    if address:
        url = f"http://{ipaddress.IPv4Address(address)}:8767"
    else:
        url = old_url
    info = http(url.rstrip("/") + "/api/vision/health")
    if info.get("status") != "ok" or info.get("role") != "vision_backend":
        raise RuntimeError("Pi khong nhan duoc Vision Backend tu dia chi da chon")
    profile = profile_for_environment(url, Path.home()/sample, name, DEFAULT_CACHE,
                                      refresh=refresh)
    if profile["source"] == "fallback":
        raise RuntimeError("Khong co muc FPS nao dat ky thuat. Giu cau hinh hien tai.")
    if profile["source"] == "previous":
        print("Phep do moi khong dat. Dung lai ho so da luu.", flush=True)
    fps = str(profile["pose_fps_limit"])
    if fps not in ("10", "15", "20"):
        raise ValueError("FPS trong ho so khong hop le")
    if (old_url, old_fps) == (url, fps):
        print(f"{name}: {fps} FPS ({profile['source']}). Dịch vụ đã dùng cấu hình này.", flush=True)
        return
    updated = list(args)
    updated[url_index], updated[fps_index] = url, fps
    if not all(re.fullmatch(r"[A-Za-z0-9_./:-]+", a) for a in updated):
        raise RuntimeError("Lenh dich vu co tham so khong nam trong dinh dang da ho tro")
    previous = DROPIN.read_bytes() if DROPIN.exists() else None
    idle()
    if active_args() != (original_pid, args):
        raise RuntimeError("Dich vu da thay doi trong luc do. Hay thu lai.")
    override = "[Service]\nExecStart=\nExecStart=" + " ".join(updated) + "\n"
    write_dropin(override.encode())
    try:
        restart()
        ready(url, fps)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
        if previous is None:
            DROPIN.unlink()
        else:
            write_dropin(previous)
        restart()
        ready(old_url, old_fps)
        raise
    print(f"{name}: Pi da ap dung {fps} FPS ({profile['source']}), Vision {url}.", flush=True)

if len(sys.argv) > 1:
    switch(*sys.argv[1:4], bool(int(sys.argv[4])))
'''


def ask_ip(label, default=""):
    typed = input(label).strip() or default
    return str(ipaddress.IPv4Address(typed)) if typed else ""


def main():
    pi = input("IP Pi [192.168.1.136]: ").strip() or "192.168.1.136"
    target = "pi@" + str(ipaddress.IPv4Address(pi))
    vision = ask_ip("IP laptop Vision moi [Enter de giu dia chi Pi dang dung]: ")
    name = input("Ten ho so cho laptop va mang (vi du minh-nha): ").strip()
    if not name or len(name) > 80:
        raise ValueError("Nhap ten ho so tu 1 den 80 ky tu")
    refresh = input("Do lai ho so da luu? [y/N]: ").strip().lower() == "y"
    ssh = ["ssh.exe", *OPTIONS, target]
    readiness = subprocess.run([*ssh, "systemctl --user is-active --quiet pbl6-split-slr.service && umask 077 && mkdir -p \"$HOME/.pbl6\" && test -s " + REMOTE_SAMPLE], timeout=12)
    if readiness.returncode == 255:
        raise RuntimeError("Khong ket noi duoc Pi qua SSH")
    if readiness.returncode != 0:
        subprocess.run([*ssh, "systemctl --user is-active --quiet pbl6-split-slr.service"], check=True, timeout=12)
        sample = SAMPLE
        if not sample.is_file():
            typed = input("Duong dan clip hieu chuan co dong tac ky (L02.mkv): ").strip().strip('"')
            sample = Path(typed).expanduser()
            if not sample.is_file():
                raise ValueError("Khong tim thay video hieu chuan")
        staged = REMOTE_SAMPLE + ".upload"
        subprocess.run(["scp.exe", *OPTIONS, str(sample.resolve()), f"{target}:{staged}"],
                       check=True, timeout=60)
        subprocess.run([*ssh, f"mv {staged} {REMOTE_SAMPLE}"], check=True, timeout=10)

    command = SELECT_SERVICE + shlex.join([vision, name, REMOTE_SAMPLE, str(int(refresh))])
    payload = (HERE / "vision-profile-pi.py").read_text(encoding="utf-8") + "\n" + REMOTE
    subprocess.run([*ssh, command], input=payload.encode("utf-8"), check=True, timeout=225)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        print(f"Khong the ap dung ho so Vision: {exc}", file=sys.stderr)
        sys.exit(1)
