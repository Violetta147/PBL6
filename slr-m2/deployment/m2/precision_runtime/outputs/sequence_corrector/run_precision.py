"""Load the frozen production policy and correct one closed PBL6 turn at a time."""

import argparse
import json
from pathlib import Path
import sys

import numpy as np

from correct_candidates import Corrector
from correct_joint import JointCorrector
from precision_policy import configuration, verify_assets


class PrecisionCorrector:
    def __init__(self, directory=Path(__file__).resolve().parent):
        package = configuration()
        visual, lexical = (directory / package[key] for key in ('visual_profile', 'lexical_profile'))
        verify_assets(visual, lexical)
        with np.load(visual, allow_pickle=False) as archive:
            self.profile = {key: archive[key] for key in archive.files}
        self.context = Corrector(lexical, True)

    def correct_turn(self, record, witness, *, trace=False):
        return JointCorrector(self.profile, witness, 'precision', self.context, trace=trace).correct(record)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('turns', type=Path, help='JSONL turn records or - for stdin')
    parser.add_argument('witnesses', type=Path, help='07b-only witness arrays')
    parser.add_argument('--trace', action='store_true')
    args = parser.parse_args()
    service = PrecisionCorrector()
    with np.load(args.witnesses, allow_pickle=False) as bank:
        engine = JointCorrector(service.profile, bank, 'precision', service.context, trace=args.trace)
        lines = sys.stdin if str(args.turns) == '-' else args.turns.read_text(encoding='utf-8').splitlines()
        for line in lines:
            if line.strip():
                print(json.dumps(engine.correct(json.loads(line)), ensure_ascii=False, allow_nan=False))


if __name__ == '__main__':
    main()
