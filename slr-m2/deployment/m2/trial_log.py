"""Per-recording capture and segment diagnostics, exported after recognition drains."""
import csv
from pathlib import Path
import tempfile


def ms(seconds):
    return None if seconds is None else round(1000*seconds, 3)


def pct(num, denom):
    return round(100*num/denom, 3) if denom else None


def segment(event):
    raw = event.get("raw") or {}
    quality = event.get("quality") or raw.get("quality") or {}
    timing = event.get("timing") or {}
    result = dict(segment_id=event.get("segment_id"), start_s=event.get("start"),
                  end_s=event.get("end"), movement_end_s=event.get("movement_end"), reason=event.get("reason"),
                  stream_conflict=quality.get("stream_conflict"), margin=quality.get("margin"),
                  confidence=raw.get("confidence", quality.get("confidence")),
                  active_frames=quality.get("active_frames"), observed_frames=quality.get("observed_frames"),
                  hand_coverage_pct=pct(quality["hand_coverage"], 1) if quality.get("hand_coverage") is not None else None,
                  hand_gap_ms=ms(quality.get("longest_gap_seconds")),
                  patchy_tracking=quality.get("patchy_tracking"))
    for key in ("preprocessing", "network", "inference", "queue_and_classify", "segment_end_to_result"):
        result[key+"_ms"] = ms(timing.get(key+"_seconds"))
    # The closed recognition window can include trailing context after movement.
    elapsed = timing.get("segment_end_to_result_seconds")
    result["movement_end_to_result_ms"] = None
    if elapsed is not None and result["end_s"] is not None and result["movement_end_s"] is not None:
        result["movement_end_to_result_ms"] = ms(elapsed + result["end_s"] - result["movement_end_s"])
    return result


def write_csv(path, rows):
    if not rows:
        return
    # Atomic replacement keeps a partial export from corrupting the previous log.
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w",
                                     newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        for row in rows:
            writer.writerow({k: ("'" + v if isinstance(v, str) and v.startswith(("=", "+", "-", "@", "\t","\r","\n")) else v)
                             for k, v in row.items()})
    Path(f.name).replace(path)


def save_trial(video, snapshot, pose):
    path = Path(video)
    events = snapshot["glosses"] + snapshot["incomplete_events"]
    rows = []
    for event in sorted(events, key=lambda e: e.get("start") or 0):
        raw = event.get("raw") or event.get("quality") or {}
        rows.append(dict(session_id=snapshot["session_id"], label=raw.get("top1_label"),
                         label_id=raw.get("top1_id"), **segment(event)))
    attempt = dict(session_id=snapshot["session_id"], capture_fps=snapshot["capture_fps"],
                   pose_fps=snapshot["pose_fps"], pose_fps_limit=snapshot.get("pose_fps_limit"),
                   accepted=len(snapshot["glosses"]),
                   incomplete=len(snapshot["incomplete_events"]), **pose.get("counts", {}))
    for metric, summary in pose.get("successful_frame_timings_ms", {}).items():
        for key in ("p50", "p95"):
            attempt[f"{metric}_{key}"] = summary[key]
    write_csv(path.with_suffix(".segments.csv"), rows)
    write_csv(path.with_suffix(".attempt.csv"), [attempt])
