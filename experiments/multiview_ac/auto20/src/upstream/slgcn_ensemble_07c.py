"""Four-stream SL-GCN with the 07b temporal protocol."""
import json

import numpy as np
import torch
from torch.utils.data import DataLoader

import architecture_comparison as exp
from architecture_data import SL_NODES, bone_features, joint_features, motion_features
from architecture_models import build_model
import feature_cache
import io_utils
import runner
from short_gap import repair
from slgcn_bone_07b import CACHE_FRAMES, TRAIN_FRAMES, BoneSequenceDataset, BoneWindowDataset, make_loader


class StreamSequence(BoneSequenceDataset):
    def adapt_clip(self, arrays):
        if self.stream == 'bone':
            return super().adapt_clip(arrays)
        repaired = repair(arrays)
        values = joint_features(repaired)[:, SL_NODES]
        if self.stream == 'bone_motion':
            values = bone_features(values)
        mapping = repaired['frame_indices'][:CACHE_FRAMES]
        if not len(mapping):
            raise ValueError('Empty landmark sequence')
        values = values[:len(mapping)]
        if self.stream.endswith('_motion'):
            values = motion_features(values, np.arange(len(mapping)), mapping)
        indices = np.arange(CACHE_FRAMES) % len(mapping)
        return dict(x=torch.from_numpy(values[indices]),
                    real=torch.ones(CACHE_FRAMES, dtype=torch.bool),
                    time=torch.zeros((CACHE_FRAMES, 2), dtype=torch.float32),
                    frame_indices=torch.from_numpy(mapping[indices]),
                    imputed_points=torch.tensor(int(
                        (repaired['imputed_mask'] & ~arrays['imputed_mask']).sum())))


def stream_loader(cache, records, features, config, split, stream):
    if stream == 'bone':
        return make_loader(cache, records, features / stream, config, split)
    source = StreamSequence(cache, records, exp.CACHE_SHA, 'sl_gcn', stream)
    try:
        cached = feature_cache.materialize(source, features / stream, split, config)
    finally:
        source.close()
    training = split == 'train'
    generator = torch.Generator().manual_seed(config['seed']) if training else None
    return DataLoader(BoneWindowDataset(cached, training), batch_size=config['batch_size'],
                      shuffle=training, generator=generator, num_workers=0)


def verify_bone(source, config, labels, expected):
    exp.verify_success(source)
    saved = exp.read_json(source / 'config.json')
    model_keys = ('seed', 'classes', 'graph', 'frames', 'train_frames', 'feature_channels',
                  'cache_id', 'cache_config_sha256', 'short_gap_policy', 'membership_sha256',
                  'sampling', 'selection_metric', 'grad_clip', 'batch_size', 'epochs',
                  'optimizer', 'lr', 'weight_decay', 'momentum', 'nesterov', 'milestones',
                  'scheduler', 'scheduler_factor', 'padding_policy')
    if saved.get('model_variant') != 'slgcn_bone_07b_revamped_100_150' or saved.get('stream') != 'bone':
        raise ValueError('Choose a completed 07b bone run')
    normalized = json.loads(exp.json_bytes(config))
    for key in model_keys:
        if saved.get(key) != normalized[key]:
            raise ValueError(f'07b bone configuration differs at {key}')
    for name in ('architecture_data.py', 'architecture_models.py', 'short_gap.py', 'slgcn_bone_07b.py'):
        if saved['code_hashes'][name] != config['code_hashes'][name]:
            raise ValueError(f'07b bone source differs: {name}')
    if exp.read_json(source / 'label_map.json') != labels:
        raise ValueError('07b label map differs')
    exp.require_membership(exp.read_predictions(source / 'validation_predictions.jsonl'), expected)
    return saved


def export_reused_bone(source, dest, saved, loader, device):
    state = runner.load_checkpoint(source / 'best.pt')
    if state['config_sha256'] != io_utils.sha(source / 'config.json'):
        raise ValueError('07b checkpoint configuration mismatch')
    dest.mkdir(parents=True, exist_ok=True)
    for name in ('best.pt', 'best.pt.sha256', 'config.json', 'history.json', 'validation.json'):
        path = source / name
        io_utils.stage(path, dest / name, io_utils.sha(path))
    model = build_model('sl_gcn', saved['classes']).to(device)
    model.load_state_dict(state['model'])
    exp.export_stream_scores(model, loader, device, dest / 'validation_logits.npy')
    exp.mark_success(dest)


def run_ensemble(run, bone_run, records, labels, reference, cache, features, code, device):
    config = exp.make_config('sl_gcn', 42, None, device, code, records, reference)
    shape = config['feature_shape']
    config.update(model_variant='slgcn_07c_ensemble_100_150', frames=CACHE_FRAMES,
                  train_frames=TRAIN_FRAMES, feature_shape=[CACHE_FRAMES, *shape[1:]],
                  sampling='repeat_or_first_150_then_random_train_crop',
                  padding_policy='all_positions_real_including_repeats',
                  selection_metric='validation_top1_then_loss', grad_clip=None,
                  parameters=sum(p.numel() for p in build_model('sl_gcn').parameters()))
    config['recipe_differences']['grad_clip'] = dict(reference=reference['config']['grad_clip'], current=None)
    expected = [exp.metadata(row) for row in records['val']]
    saved = verify_bone(bone_run, config, labels, expected) if bone_run is not None else None
    root_config = config | dict(parameters=config['parameters'] * len(exp.STREAMS),
                                reused_bone_checkpoint=(io_utils.sha(bone_run / 'best.pt')
                                                        if saved is not None else None),
                                reused_bone_run=bone_run.name if saved is not None else None)
    run.mkdir(parents=True, exist_ok=True)
    exp.assert_config(run / 'config.json', root_config)
    if (run / '_SUCCESS').exists():
        exp.verify_success(run)
        return exp.read_json(run / 'comparison.json')
    exp.write_json(run / 'config.json', root_config)
    exp.write_json(run / 'label_map.json', labels)
    for name, digest in config['code_hashes'].items():
        io_utils.stage(code / name, run / 'code' / name, digest)

    for stream in exp.STREAMS:
        dest = run / stream
        if (dest / '_SUCCESS').exists():
            exp.verify_success(dest)
            continue
        settings = config | {'stream': stream}
        print('Stream', stream, flush=True)
        val = stream_loader(cache, records['val'], features, settings, 'val', stream)
        if stream == 'bone' and saved is not None:
            export_reused_bone(bone_run, dest, saved, val, device)
        else:
            train = stream_loader(cache, records['train'], features, settings, 'train', stream)
            exp.fit_stream(settings, dest, (train, val), device, True)
    metrics, predictions = exp.assemble_ensemble(run, expected, config['classes'])
    joint, bone = (exp.read_json(run / s / 'validation.json') for s in ('joint', 'bone'))
    report = exp.comparison(root_config, metrics, predictions, reference, joint, bone)
    report['streams_trained_in_run'] = [s for s in exp.STREAMS if s != 'bone' or saved is None]
    report['reused_bone_run'] = root_config['reused_bone_run']
    exp.write_json(run / 'comparison.json', report)
    exp.mark_success(run)
    return report
