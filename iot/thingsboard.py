"""Operator CLI. Only the per-device file goes on the edge device."""
from __future__ import annotations

import argparse
import json
import os
import subprocess
from pathlib import Path

import requests
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from .dashboard import configuration
from .model_update import BUNDLE, HOME, TITLE, digest, header, write_atomic

BASE = "http://127.0.0.1:18080"
ADMIN = HOME / "iot-operator"
PROFILE = "PBL6 SL-GCN 07b"
DEVICES = {"laptop": ("PBL6-Laptop-Replay", "Laptop · Video mẫu"),
           "pi": ("PBL6-Pi-Sign", "Raspberry Pi · M2")}
MARKER = "pbl6-07b-v1"


def private_dir(path: Path):
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if os.name == "nt":
        who = subprocess.check_output(["whoami.exe"], text=True).strip()
        subprocess.run(["icacls.exe", str(path), "/inheritance:r", "/grant:r", who + ":(OI)(CI)F"],
                       check=True, stdout=subprocess.DEVNULL)
    else:
        path.chmod(0o700)


def signer(create=False):
    path = ADMIN / "signing.key"
    if create and not path.exists():
        key = Ed25519PrivateKey.generate()
        with path.open("xb") as out:
            if os.name != "nt":
                os.chmod(path, 0o600)
            out.write(key.private_bytes_raw())
    return Ed25519PrivateKey.from_private_bytes(path.read_bytes())


class Tenant:
    def __init__(self, login: Path):
        username, password = login.read_text(encoding="utf-8-sig").splitlines()[-2:]
        self.http = requests.Session()
        self.http.trust_env = False
        token = self.call("auth/login", json={"username": username, "password": password})["token"]
        self.http.headers["X-Authorization"] = "Bearer " + token
        if self.call("auth/user")["authority"] != "TENANT_ADMIN":
            raise ValueError("Sign in with the PBL6 tenant administrator")

    def call(self, uri, **kwargs):
        method = "POST" if "json" in kwargs or "files" in kwargs else "GET"
        r = self.http.request(method, BASE + "/api/" + uri, timeout=(6, 100), allow_redirects=False, **kwargs)
        if not 200 <= r.status_code < 300:
            raise RuntimeError(f"ThingsBoard {method} {uri} returned HTTP {r.status_code}")
        return r.json() if r.content else {}

    def find(self, uri, text, **match):
        rows, page = [], 0
        while True:
            result = self.call(uri, params={"pageSize": 50, "page": page, "textSearch": text})
            rows.extend(r for r in result["data"] if all(r.get(k) == v for k, v in match.items()))
            if not result.get("hasNext"):
                break
            page += 1
        if len(rows) > 1:
            raise ValueError("Multiple ThingsBoard entities match. Check the tenant.")
        return rows[0] if rows else None

    def device(self, target, create=False):
        name, label = DEVICES[target]
        device = self.find("tenant/devices", name, name=name)
        if device:
            if (device.get("additionalInfo") or {}).get("owner") != MARKER:
                raise ValueError(f"Refusing to change an unrelated device named {name}")
            return device
        if not create:
            raise ValueError(f"Run setup for {name} first")
        profile = self.find("deviceProfiles", PROFILE, name=PROFILE)
        if not profile:
            profile = self.call("deviceProfile", json={
                "name": PROFILE, "type": "DEFAULT", "transportType": "DEFAULT",
                "provisionType": "DISABLED", "default": False,
                "profileData": {"configuration": {"type": "DEFAULT"},
                                "transportConfiguration": {"type": "DEFAULT"},
                                "provisionConfiguration": {"type": "DISABLED"}},
            })
        return self.call("device", json={"name": name, "label": label, "deviceProfileId": profile["id"],
                                         "additionalInfo": {"owner": MARKER}})

    def setup(self, target, refresh=False):
        private_dir(ADMIN)
        folder = HOME / ("iot-" + target)
        private_dir(folder)
        device = self.device(target, create=True)
        uid = device["id"]["id"]
        key = signer(create=True)
        cred = self.call(f"device/{uid}/credentials")
        if cred["credentialsType"] != "ACCESS_TOKEN":
            raise ValueError("Expected an access-token device")
        config = {"id": uid, "device": device["name"], "token": cred["credentialsId"],
                  "public_key": key.public_key().public_bytes_raw().hex()}
        dest = folder / "device.json"
        if dest.exists():
            original = json.loads(dest.read_bytes())
            if (original["id"], original["public_key"]) != (uid, config["public_key"]):
                raise ValueError("Local device belongs to another tenant or signing key")
        write_atomic(dest, json.dumps(config).encode())
        title = "PBL6 · Sign to Speech · " + DEVICES[target][1].split(" · ")[0]
        board = self.find("tenant/dashboards", title, title=title)
        if not board or refresh:
            body = self.call("dashboard/" + board["id"]["id"]) if board else {}
            if body:
                aliases = body["configuration"]["entityAliases"].values()
                if not any(a["filter"].get("singleEntity", {}).get("id") == uid for a in aliases):
                    raise ValueError("Existing dashboard belongs to another device")
            body.update(title=title, configuration=configuration(uid, DEVICES[target][1]))
            board = self.call("dashboard", json=body)
        print(device["name"], "·", BASE + "/dashboards/" + board["id"]["id"])

    def publish(self, target, version, model_path, assign):
        device = self.device(target)
        model = model_path.read_bytes()
        data = signer().sign(header(version, model)) + model
        sha = digest(data)
        profile = device["deviceProfileId"]
        pkg = self.find(f"otaPackages/{profile['id']}/SOFTWARE", TITLE, title=TITLE, version=version)
        if not pkg:
            pkg = self.call("otaPackage", json={
                "deviceProfileId": profile, "title": TITLE, "type": "SOFTWARE", "version": version,
                "usesUrl": False, "additionalInfo": {"onnx_sha256": digest(model), "owner": MARKER},
            })
        if not pkg.get("hasData"):
            if (pkg.get("additionalInfo") or {}).get("owner") != MARKER:
                raise ValueError("Unrecognized draft package")
            self.call("otaPackage/" + pkg["id"]["id"],
                      params={"checksumAlgorithm": "SHA256", "checksum": sha},
                      files={"file": (TITLE + "-" + version + ".p6m", data, "application/octet-stream")})
        info = self.call("otaPackage/info/" + pkg["id"]["id"])
        if info["checksum"].lower() != sha or info["dataSize"] != len(data) or not info["hasData"]:
            raise ValueError("Mismatched package on server. Use a new version for a new model.")
        print(TITLE, version, len(data), "bytes · SHA-256", sha)
        if assign and device.get("softwareId") != pkg["id"]:
            device["softwareId"] = pkg["id"]
            self.call("device", json=device)
        if assign:
            print("Assigned only to", device["name"])

    def status(self, target):
        device = self.device(target)
        keys = ("online,edge_status,vision_status,session_count,gloss_count,latency_ms,capture_fps,pose_fps,"
                "current_sw_version,sw_state,ota_status,model_sha256,last_seen")
        values = self.call("plugins/telemetry/DEVICE/" + device["id"]["id"] + "/values/timeseries",
                           params={"keys": keys})
        print(device["name"], {k: rows[0]["value"] for k, rows in values.items() if rows})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--login", type=Path, default=HOME / "thingsboard-login.txt")
    parser.add_argument("--device", choices=DEVICES, default="laptop")
    commands = parser.add_subparsers(dest="command", required=True)
    setup = commands.add_parser("setup")
    setup.add_argument("--refresh-dashboard", action="store_true")
    pub = commands.add_parser("publish")
    pub.add_argument("version")
    pub.add_argument("--model", type=Path, default=BUNDLE / "slgcn_07b.onnx")
    pub.add_argument("--assign", action="store_true")
    commands.add_parser("status")
    args = parser.parse_args()
    tb = Tenant(args.login)
    if args.command == "setup":
        tb.setup(args.device, args.refresh_dashboard)
    elif args.command == "publish":
        tb.publish(args.device, args.version, args.model, args.assign)
    else:
        tb.status(args.device)


if __name__ == "__main__":
    main()
