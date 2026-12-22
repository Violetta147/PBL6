"""Create the local kiosk library from PBL6_Revamped, without modifying Drive."""
import argparse
import json
from pathlib import Path
import subprocess

APP = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("revamped", type=Path, help="Path to PBL6_Revamped")
    parser.add_argument("--ffmpeg", default="ffmpeg")
    args = parser.parse_args()
    root = args.revamped / "dataset/raw/vsl400_input/Part_3"
    rows = json.loads((root / "front_view.json").read_bytes())
    lexicon = json.loads((APP / "src/lib/glossLexicon07b.json").read_text("utf-8"))
    ids = {item["label"]: key for key, item in lexicon.items()}
    clips = {}
    for row in rows:
        if row["signer_id"] == "012":
            video = row["video_id"]
            if len(video) != 6 or not video.isdecimal():
                raise ValueError("Invalid video ID")
            clips.setdefault(ids[row["gloss"].strip()], video)
    if set(clips) != set(lexicon) or len(clips) != 400:
        raise ValueError("Missing VSL400 classes for signer 012")

    out = APP / ".local" / "vsl400"
    out.mkdir(parents=True, exist_ok=True)
    index = out / "sources.json"
    if index.exists() and json.loads(index.read_text("utf-8")) != clips:
        raise ValueError("Different source library. Back up the previous folder first.")
    index.write_text(json.dumps(clips, indent=2), encoding="utf-8")
    for i, (key, video) in enumerate(clips.items(), 1):
        target = out / f"{key}.mp4"
        if target.exists():
            continue
        temp = out / f"{key}.partial.mp4"
        try:
            subprocess.run([
                args.ffmpeg, "-loglevel", "error", "-xerror", "-y",
                "-i", str(root / "front_view" / f"{video}.mp4"),
                "-an", "-vf", "scale=-2:540", "-c:v", "libx264", "-threads", "3",
                "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
                "-movflags", "+faststart", str(temp)
            ], check=True)
            temp.replace(target)
        finally:
            temp.unlink(missing_ok=True)
        if i % 25 == 0:
            print(f"{i}/{len(clips)}", flush=True)


if __name__ == "__main__":
    main()
