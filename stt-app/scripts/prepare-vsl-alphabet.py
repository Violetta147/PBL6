"""Prepare VieSign-10K v1 for review or an opt-in, local kiosk test."""
import argparse
from datetime import date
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
QIPEDC = 'https://qipedc.moet.gov.vn/slang2'
REVIEWER = 'Codex (QIPEDC label comparison only, no human VSL review)'
LETTERS = {
    'a': '489', 'aw': '490N', 'aa': '491N', 'b': '492', 'c': '493',
    'd': '494', 'dd': '495', 'e': '496', 'ee': '497N', 'g': '498N',
    'h': '500N', 'i': '501', 'k': '502', 'l': '503', 'm': '504',
    'n': '505', 'o': '506', 'oo': '507N', 'ow': '508N', 'p': '509N',
    'q': '510', 'r': '511', 's': '512', 't': '513N', 'u': '514',
    'uw': '515N', 'v': '516', 'x': '517N', 'y': '518N',
}
TONES = {'huyen': '524B', 'sac': '525B', 'hoi': '526N', 'nga': '527N', 'nang': '528'}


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


def prepare(data, directory, ffmpeg, kiosk_test=False):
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
            'approved': kiosk_test, 'source': f'{RECORD} VieSign10K/video_raw/D0{ids[key]}.webm',
            'permissions': ('Local educational test only. No clearance for public use or redistribution.'
                            if kiosk_test else ''),
            'reviewer': REVIEWER if kiosk_test else '', 'date': date.today().isoformat() if kiosk_test else '',
            'labelBasis': f'{QIPEDC} D0{ids[key][:3]}',
        }
        if key == 'tone:nang':
            clips[key]['warning'] = 'QIPEDC labels D0528 as dấu nặng. Handshape differs from Circular 17/2020.'
        print(f'{len(clips):02d}/{len(ids)} {target.name}', flush=True)
    if clips.keys() != ids.keys():
        raise ValueError('Incomplete set of candidates.')
    catalog = {'version': 1, 'scope': 'local-educational-test' if kiosk_test else 'review',
               'spelling': {'approved': kiosk_test, 'reviewer': REVIEWER if kiosk_test else ''},
               'names': ['khoa', 'minh', 'quân', 'hà nội'] if kiosk_test else [], 'clips': clips}
    (directory / 'catalog.json').write_text(json.dumps(catalog, indent=2) + '\n', encoding='utf-8')
    (directory / 'Khoa.m3u').write_text(''.join(f'abc_{c}.mp4\n' for c in 'khoa'), encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ffmpeg', default='ffmpeg', help='Path to FFmpeg with libx264')
    parser.add_argument('--kiosk-test', action='store_true',
                        help='Enable spelling in an isolated catalog for local educational testing only.')
    args = parser.parse_args()
    relative = Path('.local') / ('viesign-kiosk-test' if args.kiosk_test else 'viesign-review')
    output = Path(__file__).resolve().parents[1] / relative
    if output.exists() or output.is_symlink():
        parser.error(f'Folder already exists. Move it first to preserve your work: {relative}')
    if not shutil.which(args.ffmpeg):
        parser.error('Install FFmpeg with libx264 or specify --ffmpeg.')
    output.parent.mkdir(exist_ok=True)
    try:
        with tempfile.TemporaryDirectory(dir=output.parent) as work:
            stage = Path(work) / 'review'
            stage.mkdir()
            prepare(download(), stage, args.ffmpeg, args.kiosk_test)
            stage.rename(output)
    except (OSError, ValueError, subprocess.SubprocessError, zlib.error) as error:
        parser.error(str(error))
    if args.kiosk_test:
        print('Local test only. From stt-app on Pi, run:')
        print('PBL6_TEXT_TO_SIGN=1 PBL6_TEXT_TO_SIGN_DIR="$PWD/.local/viesign-kiosk-test" npm start')
    else:
        print(f'Review only. Kiosk unchanged. Open {relative / "Khoa.m3u"} in VLC.')


if __name__ == '__main__':
    main()
