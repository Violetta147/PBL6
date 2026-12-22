"""Export batch-one ViT5 with a cached, single-token greedy decoder."""
import argparse
from pathlib import Path

import torch

from serve import Translator, sha256


class Encoder(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.m = model

    def forward(self, ids):
        hidden = self.m.encoder(input_ids=ids).last_hidden_state
        cross = []
        for block in self.m.decoder.block:
            attention = block.layer[1].EncDecAttention
            for proj in (attention.k, attention.v):
                cross.append(proj(hidden).view(1, -1, 12, 64).transpose(1, 2))
        return tuple(cross)


class Decoder(Encoder):
    def forward(self, token, pos, *states):
        # T5 expects self K/V followed by cross K/V for each of its 12 layers.
        past = tuple((states[i+24], states[i+25], states[i], states[i+1])
                     for i in range(0, 24, 2))
        # A placeholder activates cross-attention. Its keys and values are already cached.
        hidden = self.m.decoder(input_ids=token, encoder_hidden_states=torch.zeros(1, 1, 768),
                                past_key_values=past, cache_position=pos, use_cache=True)
        scale = 768**-0.5 if self.m.config.tie_word_embeddings else 1
        scores = self.m.lm_head(hidden.last_hidden_state * scale)
        return (scores.argmax(-1),) + tuple(x for layer in hidden.past_key_values for x in layer[:2])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkpoint', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    model = Translator(args.checkpoint, 2).model
    folder = args.output.resolve()
    if Path(__file__).resolve().parents[3] in folder.parents:
        parser.error('Choose an output directory outside the repository')
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    cross = [f'cross{i}' for i in range(24)]
    past = [f'past{i}' for i in range(24)]
    new = [f'new{i}' for i in range(24)]
    with torch.inference_mode():
        encoder, decoder = Encoder(model).eval(), Decoder(model).eval()
        ids = torch.tensor([[7, 8, 9, 1]])
        torch.onnx.export(encoder, (ids,), folder/'encoder.onnx', input_names=['ids'],
                          output_names=cross, opset_version=17,
                          dynamic_axes={'ids': {1: 'seq'}, **{a: {2: 'seq'} for a in cross}})
        inputs = (torch.tensor([[0]]), torch.tensor([2]), *encoder(ids),
                  *[torch.zeros(1, 12, 2, 64) for _ in past])
        axes = {a: {2: k} for k, names in [('seq', cross), ('history', past), ('extended', new)]
                for a in names}
        torch.onnx.export(decoder, inputs, folder/'decoder.onnx', opset_version=17,
                          input_names=['token', 'pos'] + cross + past,
                          output_names=['next'] + new, dynamic_axes=axes)
    for graph in sorted(folder.glob('*.onnx')):
        print(graph.name, sha256(graph))


if __name__ == '__main__':
    main()
