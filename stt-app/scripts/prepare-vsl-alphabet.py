"""Build an unapproved, local review set from the public VieSign-10K v1 archive."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
from urllib.request import Request, urlopen
import zlib

RECORD = 'https://zenodo.org/records/23610105'
URL = RECORD + '/files/VieSign10K.zip?download=1'
# Exact contiguous ZIP entries D0489 through D0528 in this release only.
START, END = 1376051582, 1421141824
DIGEST = '66d3cf9325e88442873978a965858d65f9dfa4cbe2c10f9e1e5ee952ddb9fc85'
RELATIVE = Path('.local') / 'viesign-review'
OUTPUT = Path(__file__).resolve().parents[1] / RELATIVE
LETTERS = {
    'a': '489', 'aw': '490N', 'aa': '491N', 'b': '492', 'c': '493',
    'd': '494', 'dd': '495', 'e': '496', 'ee': '497N', 'g': '498N',
    'h': '500N', 'i': '501', 'k': '502', 'l': '503', 'm': '504',
    'n': '505', 'o': '506', 'oo': '507N', 'ow': '508N', 'p': '509N',
    'q': '510', 'r': '511', 's': '512', 't': '513N', 'u': '514',
    'uw': '515N', 'v': '516', 'x': '517N', 'y': '518N',
}
TONES = {'huyen': '524B', 'sac': '525B', 'hoi': '526N', 'nga': '527N', 'nang': '528'}
# Missing from ISLR_447_all_rows.csv. Visual candidates only, never auto-approved.
INFERRED = {'496', '502', '503', '506', '510', '512', '516', '517N', '518N', '528'}


def download():
    request = Request(URL, headers={'Range': f'bytes={START}-{END}'})
    with urlopen(request, timeout=90) as response:
        if (response.status != 206 or
                response.headers.get('Content-Range') != f'bytes {START}-{END}/5882048864'):
            raise ValueError('Expected a byte range from VieSign-10K v1. Download cancelled.')
        return response.read(END - START + 2)


def extract(data, wanted):
    if hashlib.sha256(data).hexdigest() != DIGEST:
        raise ValueError('Unexpected VieSign-10K data. Check the archive version.')
    # The verified slice has no ZIP central directory. Each deflate stream ends
    # with a signed 16-byte data descriptor. Never extract paths from the ZIP.
    pos = 0
    while pos < len(data):
        name_len, extra_len = struct.unpack_from('<HH', data, pos + 26)
        name = data[pos + 30:pos + 30 + name_len].decode()
        start = pos + 30 + name_len + extra_len
        end = data.index(b'PK\x07\x08', start)
        pos = end + 16
        if name in wanted:
            yield wanted[name], zlib.decompress(data[start:end], -15)


def prepare(data, directory, ffmpeg):
    ids = {'abc:' + k: v for k, v in LETTERS.items()}
    ids.update({'tone:' + k: v for k, v in TONES.items()})
    wanted = {f'VieSign10K/video_raw/D0{v}.webm': k for k, v in ids.items()}
    clips = {}
    command = [ffmpeg, '-nostdin', '-v', 'error', '-xerror']
    for key, video in extract(data, wanted):
        target = directory / (key.replace(':', '_') + '.mp4')
        subprocess.run(command + ['-i', 'pipe:0', '-map', '0:v:0', '-an', '-c:v', 'libx264',
                       '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
                       '-vf', 'scale=min(960\\,iw):-2', '-movflags', '+faststart', '-n', str(target)],
                       input=video, timeout=180, check=True)
        subprocess.run(command + ['-i', str(target), '-map', '0:v:0', '-f', 'null', '-'],
                       timeout=90, check=True)
        clips[key] = {
            'approved': False, 'source': f'{RECORD} VieSign10K/video_raw/D0{ids[key]}.webm',
            'permissions': '', 'reviewer': '', 'date': '',
            'labelBasis': 'visual-candidate' if ids[key] in INFERRED else 'ISLR_447_all_rows.csv',
        }
        if key == 'tone:nang':
            clips[key]['warning'] = 'Check D0528 handshape and regional variant before use.'
        print(f'{len(clips):02d}/{len(ids)} {target.name}', flush=True)
    if clips.keys() != ids.keys():
        raise ValueError('Incomplete set of candidates.')
    catalog = {'version': 1, 'spelling': {'approved': False, 'reviewer': ''},
               'names': [], 'clips': clips}
    (directory / 'catalog.json').write_text(json.dumps(catalog, indent=2) + '\n', encoding='utf-8')
    (directory / 'Khoa.m3u').write_text(''.join(f'abc_{c}.mp4\n' for c in 'khoa'), encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ffmpeg', default='ffmpeg', help='Path to FFmpeg with libx264')
    args = parser.parse_args()
    if OUTPUT.exists() or OUTPUT.is_symlink():
        parser.error(f'Review folder already exists. Move it first to preserve your work: {RELATIVE}')
    if not shutil.which(args.ffmpeg):
        parser.error('Install FFmpeg with libx264 or specify --ffmpeg.')
    OUTPUT.parent.mkdir(exist_ok=True)
    try:
        with tempfile.TemporaryDirectory(dir=OUTPUT.parent) as work:
            stage = Path(work) / 'review'
            stage.mkdir()
            prepare(download(), stage, args.ffmpeg)
            stage.rename(OUTPUT)
    except (OSError, ValueError, subprocess.SubprocessError, zlib.error) as error:
        parser.error(str(error))
    print(f'Review only. Kiosk unchanged. Open {RELATIVE / "Khoa.m3u"} in VLC.')


if __name__ == '__main__':
    main()
