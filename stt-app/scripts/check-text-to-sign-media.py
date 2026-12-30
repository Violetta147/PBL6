"""Audit the local VSL400 library used by the Kiosk. The script only reads assets."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', type=Path,
                        default=Path(os.environ.get('PBL6_VSL400_DIR', '.local/vsl400')))
    parser.add_argument('--ids', nargs='+', type=int, default=list(range(400)))
    parser.add_argument('--decode', action='store_true', help='Decode each clip with ffmpeg')
    args = parser.parse_args()
    if any(not 0 <= clip_id < 400 for clip_id in args.ids):
        parser.error('IDs must be 07b IDs between 0 and 399.')
    try:
        sources = json.loads((args.directory / 'sources.json').read_text(encoding='utf-8'))
        if not isinstance(sources, dict):
            raise ValueError('expected an object')
    except (OSError, ValueError) as error:
        parser.error(f'Cannot read sources.json: {error}')
    unknown_ids = set(sources) - {str(i) for i in range(400)}
    failures = 0
    for clip_id in dict.fromkeys(args.ids):
        source = sources.get(str(clip_id))
        clip = args.directory / f'{clip_id}.mp4'
        if not isinstance(source, str) or not re.fullmatch(r'[0-9]{6}', source):
            reason = 'missing or invalid source ID'
        elif clip.is_symlink() or not clip.is_file() or not 0 < clip.stat().st_size <= 32 * 1024 * 1024:
            reason = 'missing or invalid file'
        elif args.decode:
            try:
                check = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-i',
                                        str(clip), '-map', '0:v:0', '-f', 'null', '-'],
                                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20, check=False)
                reason = 'decode failed' if check.returncode else ''
            except FileNotFoundError:
                parser.error('Install ffmpeg or rerun without --decode.')
            except subprocess.TimeoutExpired:
                reason = 'decode timed out'
        else:
            reason = ''
        if reason:
            failures += 1
            print(f'{clip_id:03d} {reason}')
    if unknown_ids:
        print(f'{len(unknown_ids)} unexpected ID(s) in sources.json')
    print(f'{len(set(args.ids)) - failures}/{len(set(args.ids))} available')
    return int(bool(failures or unknown_ids))


if __name__ == '__main__':
    raise SystemExit(main())
