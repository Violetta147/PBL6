"""Export the pinned front_dtw_v1 with a shorter lookahead on a copy."""
import argparse
import hashlib
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper

from deployment.m1.live_tcn import GRAPH, GRAPH_SHA, experimental_causal_session


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--lookahead", type=int, choices=(0, 1), default=1)
    args = parser.parse_args()
    if args.out.exists() or args.out.resolve() == GRAPH.resolve():
        parser.error("Use a new output path for the experiment")

    source = GRAPH.read_bytes()
    if hashlib.sha256(source).hexdigest() != GRAPH_SHA:
        raise ValueError("Unexpected front_dtw_v1 checkpoint")

    graph = onnx.load_model_from_string(source)
    pads = {"/net/net.3/Pad": 8}
    if args.lookahead == 0:
        pads["/net/net.1/Pad"] = 2
    for name, padding in pads.items():
        node, = (node for node in graph.graph.node if node.name == name and node.op_type == "Pad")
        initializer = numpy_helper.from_array(
            np.array([0, 0, padding, 0, 0, 0], dtype=np.int64), name=f"{name}_past"
        )
        graph.graph.initializer.append(initializer)
        node.input[1] = initializer.name

    onnx.checker.check_model(graph)
    payload = graph.SerializeToString()
    experimental_causal_session(payload, lookahead=args.lookahead)
    with args.out.open("xb") as file:
        file.write(payload)
    print(f"{hashlib.sha256(payload).hexdigest()}  {args.out}")


if __name__ == "__main__":
    main()
