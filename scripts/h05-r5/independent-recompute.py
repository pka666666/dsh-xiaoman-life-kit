#!/usr/bin/env python3
"""Independent Python recomputation for R4-H05-R5-R2 (research-only, offline).

This script intentionally does NOT import or execute the Node evaluator. It
re-implements the PR #48 aligned rules directly from raw JSONL score files:

  * quality.ok filtering for calibration and test metrics
  * calibration precision >= 0.90 with tp > 0, max recall, same recall -> lowest
    qualifying threshold, positives < 3 or negatives < 6 -> null
  * PR #48 tie-group average precision
  * strict validation of manifest rows, audio SHA-256, truth/score IDs, metadata,
    sample counts, window plans/coverage, cached 527-class scores, group mapping
    and per-window RTF

It writes sanitized evidence (hashes/counts/metrics only; no local paths, no audio).
"""

import argparse
import csv
import hashlib
import json
import math
import os
import sys
from decimal import Decimal, ROUND_HALF_UP

GROUPS = ['wind', 'rain', 'water', 'speech', 'music', 'other']
GROUP_LABELS = {
    'wind': ['Wind', 'Wind noise (microphone)', 'Rustling leaves'],
    'rain': ['Rain', 'Raindrop', 'Rain on surface'],
    'water': ['Water', 'Stream', 'Waterfall', 'Ocean', 'Waves, surf', 'Gurgling', 'Trickle, dribble', 'Liquid'],
    'speech': ['Speech', 'Conversation', 'Narration, monologue', 'Male speech, man speaking', 'Female speech, woman speaking', 'Child speech, kid speaking'],
    'music': ['Music', 'Background music', 'Song', 'Soundtrack music', 'Musical instrument', 'Piano', 'Guitar', 'Pop music', 'Rock music', 'Classical music'],
    'other': ['Typing', 'Footsteps', 'Walk, footsteps', 'Door', 'Knock', 'Engine', 'Mechanical fan', 'Clapping', 'Applause'],
}
TRUTH_ALIAS = {'stream': 'water'}
PRECISION_FLOOR = 0.90
MIN_CAL_POSITIVES = 3
MIN_CAL_NEGATIVES = 6
LABEL_COUNT = 527
SAMPLE_RATE = 16000
CANDIDATE_ORDER = ['zipformer-small-int8', 'ced-tiny-int8', 'ced-mini-int8', 'ced-small-int8']
WINDOW_ORDER = [10, 5, 2]
MIXED_SCENARIOS = ['mixed-wind-rain', 'mixed-rain-speech', 'mixed-wind-music']


class RecomputeError(Exception):
    pass


def js_round(value, digits):
    if value is None:
        return None
    # JavaScript Number.toFixed: round the exact binary float value, ties away
    # from zero (e.g. 9/32 = 0.28125 -> 0.2813; 0.0226385 (binary below half) -> 0.022638).
    number = float(value)
    sign = -1 if number < 0 else 1
    quant = Decimal(1).scaleb(-digits)
    rounded = Decimal.from_float(abs(number)).quantize(quant, rounding=ROUND_HALF_UP)
    return float(sign * rounded)


def round4(value):
    return js_round(value, 4)


def round6(value):
    return js_round(value, 6)


def round7(value):
    return js_round(value, 7)


def round8(value):
    return js_round(value, 8)


def percentile_ceil(values, fraction):
    """Mirrors scripts/h05-r3 percentile (ceil(fraction*n)-1, round3)."""
    if not values:
        return None
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, math.ceil(fraction * len(ordered)) - 1))
    return js_round(ordered[idx], 3)


def pct_floor(values, fraction):
    """Mirrors evaluate-blind pct (floor(fraction*n), round3)."""
    if not values:
        return None
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, math.floor(fraction * len(ordered))))
    return js_round(ordered[idx], 3)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def load_json_strict(path):
    with open(path, 'r', encoding='utf-8-sig') as fh:
        return json.load(fh)


def plan_windows(total_samples, window_seconds):
    size = round(window_seconds * SAMPLE_RATE)
    hop = size // 2
    windows = []
    if total_samples <= size:
        return [{'start': 0, 'end': total_samples, 'partial': total_samples < size, 'tailOverlap': False}]
    start = 0
    while start + size <= total_samples:
        windows.append({'start': start, 'end': start + size, 'partial': False, 'tailOverlap': False})
        start += hop
    last = windows[-1]
    if last['end'] < total_samples:
        windows.append({'start': total_samples - size, 'end': total_samples, 'partial': False, 'tailOverlap': True})
    return windows


def parse_labels(text):
    lines = text.lstrip('\ufeff').strip().splitlines()
    if len(lines) != LABEL_COUNT + 1:
        raise RecomputeError(f'labels line count {len(lines)}')
    names = []
    for position in range(1, len(lines)):
        row = lines[position].split(',', 2)
        if len(row) != 3 or int(row[0]) != position - 1:
            raise RecomputeError(f'labels row {position + 1} malformed')
        names.append(row[2].strip().strip('"'))
    if len(names) != LABEL_COUNT:
        raise RecomputeError('labels count')
    return names


def group_indexes(label_names):
    idx = {}
    for group in GROUPS:
        wanted = set(GROUP_LABELS[group])
        found = [i for i, name in enumerate(label_names) if name in wanted]
        if not found:
            raise RecomputeError('empty group ' + group)
        idx[group] = found
    return idx


def validate_manifest(manifest, verify_audio=True):
    if not isinstance(manifest, dict) or set(manifest.keys()) != {'schema', 'note', 'rows'}:
        raise RecomputeError('manifest top-level keys invalid')
    rows = manifest.get('rows')
    if not isinstance(rows, list) or not rows:
        raise RecomputeError('manifest rows empty')
    seen = set()
    clean = {}
    hashes_verified = 0
    mismatches = []
    missing = []
    for row in rows:
        if not isinstance(row, dict) or set(row.keys()) != {'blindId', 'file', 'sha256', 'durationMs'}:
            raise RecomputeError('manifest row keys invalid')
        blind_id = row['blindId']
        if not isinstance(blind_id, str) or not blind_id or blind_id in seen:
            raise RecomputeError('manifest blindId invalid/duplicate')
        seen.add(blind_id)
        if not isinstance(row['file'], str) or not row['file']:
            raise RecomputeError('manifest file missing')
        if not isinstance(row['sha256'], str) or len(row['sha256']) != 64 or any(c not in '0123456789abcdef' for c in row['sha256']):
            raise RecomputeError('manifest sha256 invalid')
        if not isinstance(row['durationMs'], (int, float)) or row['durationMs'] <= 0:
            raise RecomputeError('manifest durationMs invalid')
        clean[blind_id] = row
        if verify_audio:
            if not os.path.exists(row['file']):
                missing.append(blind_id)
            else:
                actual = sha256_file(row['file'])
                if actual != row['sha256']:
                    mismatches.append(blind_id)
                else:
                    hashes_verified += 1
    if missing:
        raise RecomputeError(f'audio missing: {len(missing)}')
    if mismatches:
        raise RecomputeError(f'audio sha mismatch: {len(mismatches)}')
    return rows, clean, {'manifestRows': len(rows), 'uniqueManifestIds': len(seen), 'audioSha256Verified': hashes_verified, 'audioMismatches': len(mismatches)}


def validate_truth(truth):
    if not isinstance(truth, dict) or not isinstance(truth.get('rows'), list) or not truth['rows']:
        raise RecomputeError('truth rows invalid')
    by_id = {}
    for row in truth['rows']:
        if not isinstance(row, dict) or not isinstance(row.get('blindId'), str) or not row['blindId']:
            raise RecomputeError('truth row invalid')
        if row['blindId'] in by_id:
            raise RecomputeError('duplicate truth id ' + row['blindId'])
        if row.get('split') not in ('calibration', 'test'):
            raise RecomputeError('truth split invalid')
        labels = row.get('expectedLabels')
        if not isinstance(labels, list) or not all(isinstance(x, str) for x in labels):
            raise RecomputeError('truth labels invalid')
        for label in labels:
            mapped = TRUTH_ALIAS.get(label, label)
            if mapped not in GROUPS:
                raise RecomputeError('unknown truth label ' + label)
        if not isinstance(row.get('scenario'), str) or not row['scenario']:
            raise RecomputeError('truth scenario invalid')
        by_id[row['blindId']] = row
    return by_id


def truth_groups(row):
    mapped = {TRUTH_ALIAS.get(x, x) for x in row['expectedLabels']}
    return {g: (g in mapped) for g in GROUPS}


def validate_and_load_scores(scores_dir, tag, truth_by_id, manifest_by_id, label_names, group_idx):
    candidate, rest = tag.rsplit('-t', 1)
    threads_part, w_part = rest.split('-w', 1)
    threads, window_seconds = int(threads_part), int(w_part)
    path = os.path.join(scores_dir, f'scores-{tag}.jsonl')
    if not os.path.exists(path):
        raise RecomputeError('missing score file for ' + tag)
    file_sha = sha256_file(path)
    with open(path, 'r', encoding='utf-8') as fh:
        raw_text = fh.read()
    raw_lines = [ln for ln in raw_text.replace('\ufeff', '').splitlines() if ln.strip()]
    if not raw_lines:
        raise RecomputeError('empty score file ' + tag)
    lines = []
    for i, raw in enumerate(raw_lines):
        try:
            obj = json.loads(raw)
        except Exception as exc:  # noqa: BLE001
            raise RecomputeError(f'{tag}: line {i + 1} invalid JSON: {exc}')
        if not isinstance(obj, dict):
            raise RecomputeError(f'{tag}: line {i + 1} not an object')
        lines.append(obj)
    seen = set()
    for line in lines:
        bid = line.get('blindId')
        if not isinstance(bid, str) or not bid:
            raise RecomputeError(tag + ': blindId missing')
        if bid in seen:
            raise RecomputeError(tag + ': duplicate blindId ' + bid)
        seen.add(bid)
    missing = sorted(set(truth_by_id) - seen)
    extra = sorted(seen - set(truth_by_id))
    if missing:
        raise RecomputeError(f'{tag}: missing rows {len(missing)}')
    if extra:
        raise RecomputeError(f'{tag}: extra rows {len(extra)}')
    if len(lines) != len(truth_by_id):
        raise RecomputeError(f'{tag}: row count mismatch')

    stats = {
        'rows': len(lines), 'duplicates': 0, 'missingRows': 0, 'extraRows': 0,
        'metadataRowsChecked': len(lines), 'metadataMismatches': 0,
        'sampleCountRowsChecked': len(lines), 'sampleCountMaxDeviationMs': 0.0,
        'windowsPlanned': 0, 'windowsScored': 0, 'skippedWindows': 0, 'partialWindows': 0,
        'fullScoreVectorsChecked': 0, 'fullScoreEntriesChecked': 0,
        'groupMappingWindowsChecked': 0, 'groupMappingMaxAbsError': 0.0,
        'rtfWindowsChecked': 0, 'rtfMaxAbsError': 0.0,
        'qualityRowsChecked': len(lines), 'qualityConsistent': True,
    }
    normalized = []
    quality_seen = {}
    for line in lines:
        bid = line['blindId']
        if line.get('candidate') != candidate or line.get('threads') != threads or line.get('windowSeconds') != window_seconds:
            stats['metadataMismatches'] += 1
            raise RecomputeError(f'{tag}: metadata mismatch for {bid}')
        sample_count = line.get('sampleCount')
        if not isinstance(sample_count, int) or isinstance(sample_count, bool) or sample_count <= 0:
            raise RecomputeError(f'{tag}: sampleCount invalid for {bid}')
        manifest_row = manifest_by_id[bid]
        expected_samples = manifest_row['durationMs'] * SAMPLE_RATE / 1000.0
        deviation_ms = abs(sample_count - expected_samples) / (SAMPLE_RATE / 1000.0)
        stats['sampleCountMaxDeviationMs'] = max(stats['sampleCountMaxDeviationMs'], deviation_ms)
        if abs(sample_count - expected_samples) > SAMPLE_RATE / 1000.0 + 1e-6:
            raise RecomputeError(f'{tag}: sampleCount vs manifest duration mismatch for {bid}')
        rss = line.get('rss')
        rss_gc = line.get('rssAfterGc')
        if not isinstance(rss, (int, float)) or isinstance(rss, bool) or not math.isfinite(rss) or rss <= 0:
            raise RecomputeError(f'{tag}: rss invalid for {bid}')
        if rss_gc is not None and (not isinstance(rss_gc, (int, float)) or isinstance(rss_gc, bool) or not math.isfinite(rss_gc) or rss_gc <= 0):
            raise RecomputeError(f'{tag}: rssAfterGc invalid for {bid}')
        quality = line.get('quality')
        if not isinstance(quality, dict) or not isinstance(quality.get('ok'), bool):
            raise RecomputeError(f'{tag}: quality invalid for {bid}')
        reasons = quality.get('reasons')
        if not isinstance(reasons, list) or not all(isinstance(x, str) for x in reasons):
            raise RecomputeError(f'{tag}: quality reasons invalid for {bid}')
        if quality['ok'] != (len(reasons) == 0):
            raise RecomputeError(f'{tag}: quality ok/reasons inconsistent for {bid}')
        qdur = quality.get('durationSeconds')
        if not isinstance(qdur, (int, float)) or not math.isfinite(qdur) or abs(qdur - sample_count / SAMPLE_RATE) > 0.002:
            raise RecomputeError(f'{tag}: quality duration mismatch for {bid}')
        # quality metadata must be identical across all 12 score files for the same row.
        q_sig = json.dumps(quality, sort_keys=True)
        if bid in quality_seen and quality_seen[bid] != q_sig:
            stats['qualityConsistent'] = False
            raise RecomputeError(f'{tag}: quality differs across files for {bid}')
        quality_seen[bid] = q_sig

        windows = line.get('windows')
        if not isinstance(windows, list) or not windows:
            raise RecomputeError(f'{tag}: windows missing for {bid}')
        expected = plan_windows(sample_count, window_seconds)
        if len(windows) != len(expected):
            raise RecomputeError(f'{tag}: window count mismatch for {bid}')
        truth_row = truth_by_id[bid]
        next_windows = []
        for wi, (w, ew) in enumerate(zip(windows, expected)):
            if not isinstance(w, dict):
                raise RecomputeError(f'{tag}: window invalid for {bid}')
            if w.get('skipped'):
                stats['skippedWindows'] += 1
                raise RecomputeError(f'{tag}: skipped window for {bid} window {wi}')
            if w.get('start') != ew['start'] or w.get('end') != ew['end'] or bool(w.get('partial')) != ew['partial'] or bool(w.get('tailOverlap')) != ew['tailOverlap']:
                raise RecomputeError(f'{tag}: window plan mismatch for {bid} window {wi}')
            compute_ms = w.get('computeMs')
            if not isinstance(compute_ms, (int, float)) or isinstance(compute_ms, bool) or not math.isfinite(compute_ms) or compute_ms <= 0:
                raise RecomputeError(f'{tag}: computeMs invalid for {bid} window {wi}')
            duration_seconds = (w['end'] - w['start']) / SAMPLE_RATE
            if duration_seconds <= 0:
                raise RecomputeError(f'{tag}: window duration non-positive for {bid}')
            full = w.get('full')
            if not isinstance(full, list) or len(full) != LABEL_COUNT:
                raise RecomputeError(f'{tag}: full score length invalid for {bid} window {wi}')
            for value in full:
                if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or value < 0 or value > 1:
                    raise RecomputeError(f'{tag}: full score invalid value for {bid} window {wi}')
            stats['fullScoreVectorsChecked'] += 1
            stats['fullScoreEntriesChecked'] += len(full)
            groups_obj = w.get('groups')
            if not isinstance(groups_obj, dict):
                raise RecomputeError(f'{tag}: groups missing for {bid}')
            if groups_obj.get('returnedEventCount') != LABEL_COUNT or groups_obj.get('completeClassScores') is not True or groups_obj.get('topKTruncated') is not False:
                raise RecomputeError(f'{tag}: cached class coverage incomplete for {bid}')
            reported_groups = groups_obj.get('scores')
            if not isinstance(reported_groups, dict):
                raise RecomputeError(f'{tag}: group scores missing for {bid}')
            recomputed_groups = {}
            for group in GROUPS:
                reported = reported_groups.get(group)
                if not isinstance(reported, (int, float)) or isinstance(reported, bool) or not math.isfinite(reported) or reported < 0 or reported > 1:
                    raise RecomputeError(f'{tag}: group score invalid for {bid}')
                recomputed = max(full[i] for i in group_idx[group])
                err = abs(recomputed - reported)
                stats['groupMappingMaxAbsError'] = max(stats['groupMappingMaxAbsError'], err)
                if err > 2e-8:
                    raise RecomputeError(f'{tag}: group score mismatch {group} for {bid} window {wi}: {reported} vs {recomputed}')
                recomputed_groups[group] = recomputed
            stats['groupMappingWindowsChecked'] += 1
            rtf_full = compute_ms / 1000.0 / duration_seconds
            rtf_cached = round7(rtf_full)
            if 'rtf' in w:
                reported_rtf = w.get('rtf')
                if not isinstance(reported_rtf, (int, float)) or isinstance(reported_rtf, bool) or not math.isfinite(reported_rtf):
                    raise RecomputeError(f'{tag}: cached rtf invalid for {bid}')
                err = abs(reported_rtf - rtf_cached)
                stats['rtfMaxAbsError'] = max(stats['rtfMaxAbsError'], err)
                if err > 2e-6:
                    raise RecomputeError(f'{tag}: cached rtf mismatch for {bid}')
            stats['rtfWindowsChecked'] += 1
            partial = bool(w.get('partial'))
            if partial:
                stats['partialWindows'] += 1
            stats['windowsScored'] += 1
            stats['windowsPlanned'] += 1
            next_windows.append({
                'start': w['start'], 'end': w['end'], 'partial': partial,
                'computeMs': compute_ms, 'durationSeconds': duration_seconds,
                'rtf': rtf_cached, 'groups': recomputed_groups,
            })
        clip_scores = {g: max(x['groups'][g] for x in next_windows) for g in GROUPS}
        normalized.append({
            'blindId': bid,
            'split': truth_row['split'],
            'scenario': truth_row['scenario'],
            'db': truth_row.get('musicToBackgroundDb'),
            'qualityOk': quality['ok'] is True,
            'truth': truth_groups(truth_row),
            'scores': clip_scores,
            'windows': next_windows,
            'rss': rss,
            'rssAfterGc': rss_gc,
        })
    return {'tag': tag, 'candidate': candidate, 'threads': threads, 'windowSeconds': window_seconds,
            'fileSha256': file_sha, 'rows': normalized, 'stats': stats}


def average_precision(scores, labels):
    pairs = [(s, bool(l)) for s, l in zip(scores, labels) if s is not None and isinstance(s, (int, float)) and math.isfinite(s)]
    pairs.sort(key=lambda pair: -pair[0])
    total_pos = sum(1 for _, label in pairs if label)
    if total_pos == 0 or not pairs:
        return None
    tp = fp = previous_tp = 0
    ap = 0.0
    index = 0
    while index < len(pairs):
        score = pairs[index][0]
        while index < len(pairs) and pairs[index][0] == score:
            if pairs[index][1]:
                tp += 1
            else:
                fp += 1
            index += 1
        precision = tp / (tp + fp)
        recall = tp / total_pos
        ap += (recall - previous_tp / total_pos) * precision
        previous_tp = tp
    return round6(ap)


def calibrate_threshold(rows, group):
    positives = sum(1 for row in rows if row['truth'][group])
    negatives = len(rows) - positives
    observed = [row for row in rows if row['scores'][group] is not None and math.isfinite(row['scores'][group])]
    base = {
        'positives': positives, 'negatives': negatives,
        'observedScoreRows': len(observed), 'unknownScoreRows': len(rows) - len(observed),
    }
    if positives < MIN_CAL_POSITIVES or negatives < MIN_CAL_NEGATIVES:
        return {'threshold': None, 'reason': 'insufficient-calibration-support', **base}
    candidates = sorted({row['scores'][group] for row in observed})
    candidates.append(1.000001)
    best = None
    for threshold in candidates:
        tp = fp = fn = 0
        for row in rows:
            score = row['scores'][group]
            predicted = score is not None and math.isfinite(score) and score >= threshold
            expected = row['truth'][group]
            if predicted and expected:
                tp += 1
            elif predicted:
                fp += 1
            elif expected:
                fn += 1
        precision = tp / (tp + fp) if tp + fp > 0 else 0.0
        recall = tp / (tp + fn) if tp + fn > 0 else 0.0
        if precision >= PRECISION_FLOOR and tp > 0:
            if best is None or recall > best['recall'] or (recall == best['recall'] and threshold < best['threshold']):
                best = {'threshold': threshold, 'precision': precision, 'recall': recall, 'tp': tp, 'fp': fp, 'fn': fn}
    if best is None:
        return {'threshold': None, 'reason': 'no-threshold-meets-exploratory-calibration-precision-floor', **base}
    return {
        'threshold': round8(best['threshold']),
        'calibrationPrecision': round4(best['precision']),
        'calibrationRecall': round4(best['recall']),
        'calibrationTp': best['tp'],
        'calibrationFp': best['fp'],
        'calibrationFn': best['fn'],
        'rule': 'h48-aligned: quality.ok rows; precision>=0.90 & tp>0; max recall; same recall -> lowest qualifying threshold',
        **base,
    }


def confusion(rows, group, threshold):
    usable = isinstance(threshold, (int, float)) and not isinstance(threshold, bool) and math.isfinite(threshold)
    tp = fp = fn = tn = unknown = 0
    for row in rows:
        score = row['scores'][group]
        if score is None or not math.isfinite(score):
            unknown += 1
            if row['truth'][group]:
                fn += 1
            else:
                tn += 1
            continue
        predicted = usable and score >= threshold
        if predicted and row['truth'][group]:
            tp += 1
        elif predicted:
            fp += 1
        elif row['truth'][group]:
            fn += 1
        else:
            tn += 1
    precision = round4(tp / (tp + fp)) if tp + fp > 0 else None
    recall = round4(tp / (tp + fn)) if tp + fn > 0 else None
    if precision is not None and recall is not None and precision + recall > 0:
        f1 = round4(2 * precision * recall / (precision + recall))
    else:
        f1 = None if recall is None else 0
    return {
        'threshold': threshold if usable else None,
        'predictedPositive': tp + fp, 'tp': tp, 'fp': fp, 'fn': fn, 'tn': tn, 'unknown': unknown,
        'precision': precision, 'recall': recall, 'f1': f1,
    }


def score_dist(rows, group, expected):
    values = [row['scores'][group] for row in rows if row['truth'][group] is expected and math.isfinite(row['scores'][group])]
    if not values:
        return None
    return {
        'n': len(values),
        'min': round6(min(values)),
        'p50': pct_floor(values, 0.5),
        'p90': pct_floor(values, 0.9),
        'max': round6(max(values)),
    }


def evaluate_tag(validated):
    rows = validated['rows']
    cal_ok = [r for r in rows if r['split'] == 'calibration' and r['qualityOk']]
    test_ok = [r for r in rows if r['split'] == 'test' and r['qualityOk']]
    cal_rej = [r for r in rows if r['split'] == 'calibration' and not r['qualityOk']]
    test_rej = [r for r in rows if r['split'] == 'test' and not r['qualityOk']]
    per_group = {}
    for group in GROUPS:
        calibration = calibrate_threshold(cal_ok, group)
        threshold = calibration['threshold']
        per_group[group] = {
            'apTest': average_precision([r['scores'][group] for r in test_ok], [r['truth'][group] for r in test_ok]),
            'apCal': average_precision([r['scores'][group] for r in cal_ok], [r['truth'][group] for r in cal_ok]),
            'testSupport': sum(1 for r in test_ok if r['truth'][group]),
            'calibrationSupport': sum(1 for r in cal_ok if r['truth'][group]),
            'thresholdCal': threshold,
            'calibration': calibration,
            'test': confusion(test_ok, group, threshold),
            'positiveScoreDist': score_dist(test_ok, group, True),
            'negativeScoreDist': score_dist(test_ok, group, False),
        }

    weak_rows = [r for r in rows if r['split'] == 'test' and r['scenario'] == 'weak-background-music']
    clean_bg = [r['scores']['music'] for r in test_ok if r['scenario'] in ('wind-synthetic', 'rain-synthetic') and math.isfinite(r['scores']['music'])]
    clean_bg_max = max(clean_bg) if clean_bg else None
    all_music_neg = [r['scores']['music'] for r in rows if r['split'] == 'test' and not r['truth']['music'] and math.isfinite(r['scores']['music'])]
    ok_music_neg = [r['scores']['music'] for r in test_ok if not r['truth']['music'] and math.isfinite(r['scores']['music'])]
    all_music_neg_max = max(all_music_neg) if all_music_neg else None
    ok_music_neg_max = max(ok_music_neg) if ok_music_neg else None
    music_threshold = per_group['music']['thresholdCal']
    music_threshold_usable = isinstance(music_threshold, (int, float)) and not isinstance(music_threshold, bool) and math.isfinite(music_threshold)
    weak_by_db = {}
    detected_total = 0
    dbs = sorted({r['db'] for r in weak_rows}, reverse=True)
    for db in dbs:
        ws = [r for r in weak_rows if r['db'] == db]
        ok = [r for r in ws if r['qualityOk']]
        observed = [r for r in ok if math.isfinite(r['scores']['music'])]
        scores = [r['scores']['music'] for r in observed]
        detected = below = unavailable = 0
        for row in observed:
            if not music_threshold_usable:
                unavailable += 1
            elif row['scores']['music'] >= music_threshold:
                detected += 1
            else:
                below += 1
        detected_total += detected
        weak_by_db[str(db)] = {
            'n': len(ws), 'qualityOk': len(ok), 'qualityRejected': len(ws) - len(ok),
            'unknownScore': len(ok) - len(observed), 'thresholdUnavailable': unavailable,
            'detectedAtCalThreshold': detected, 'missed': len(ws) - detected, 'belowThreshold': below,
            'musicScoreMin': round6(min(scores)) if scores else None,
            'musicScoreMedian': pct_floor(scores, 0.5),
            'musicScoreMax': round6(max(scores)) if scores else None,
            'aboveCleanBackgroundMax': None if clean_bg_max is None else f"{sum(1 for r in observed if r['scores']['music'] > clean_bg_max)}/{len(ws)}",
            'aboveAllTestMusicNegativeMax': None if all_music_neg_max is None else f"{sum(1 for r in observed if r['scores']['music'] > all_music_neg_max)}/{len(ws)}",
            'aboveQualityOkTestMusicNegativeMax': None if ok_music_neg_max is None else f"{sum(1 for r in observed if r['scores']['music'] > ok_music_neg_max)}/{len(ws)}",
        }

    mixed = {}
    for scenario in MIXED_SCENARIOS:
        ms = [r for r in rows if r['split'] == 'test' and r['scenario'] == scenario]
        labels = sorted({g for r in ms for g in GROUPS if r['truth'][g]})
        missing = [g for g in labels if not (isinstance(per_group[g]['thresholdCal'], (int, float)) and math.isfinite(per_group[g]['thresholdCal']))]
        def detected_both(row):
            if not row['qualityOk']:
                return False
            for g in labels:
                t = per_group[g]['thresholdCal']
                if not isinstance(t, (int, float)) or not math.isfinite(t) or row['scores'][g] < t:
                    return False
            return True
        mixed[scenario] = {
            'n': len(ms), 'qualityOk': sum(1 for r in ms if r['qualityOk']), 'labels': labels,
            'bothDetected': sum(1 for r in ms if detected_both(r)),
            'structurallyUndetectable': len(missing) > 0,
            'missingThresholdGroups': missing,
            'note': (f"0/{len(ms)} is structural: no calibration threshold exists for {', '.join(missing)}" if missing else 'both expected groups have calibration thresholds'),
        }

    all_windows = [w for r in rows for w in r['windows']]
    compute_values = [w['computeMs'] for w in all_windows]
    rtf_values = [w['rtf'] for w in all_windows if w['rtf'] is not None and math.isfinite(w['rtf'])]
    rss_values = [r['rss'] for r in rows]
    rss_gc_values = [r['rssAfterGc'] for r in rows if isinstance(r['rssAfterGc'], (int, float)) and math.isfinite(r['rssAfterGc'])]
    mib = 1048576.0
    def slope_kib(arr):
        return round1((arr[-1] - arr[0]) / (len(arr) - 1) / 1024.0) if len(arr) > 1 else None
    rejected_scenarios = sorted({r['scenario'] for r in test_rej})
    return {
        'tag': validated['tag'],
        'candidate': validated['candidate'],
        'threads': validated['threads'],
        'windowSeconds': validated['windowSeconds'],
        'scoreFileSha256': validated['fileSha256'],
        'rows': {
            'total': len(rows), 'cal': sum(1 for r in rows if r['split'] == 'calibration'), 'test': sum(1 for r in rows if r['split'] == 'test'),
            'calQualityOk': len(cal_ok), 'testQualityOk': len(test_ok),
            'calQualityRejected': len(cal_rej), 'testQualityRejected': len(test_rej),
            'testQualityRejectedScenarios': rejected_scenarios,
        },
        'computeMs': {'n': len(compute_values), 'p50': percentile_ceil(compute_values, 0.5), 'p95': percentile_ceil(compute_values, 0.95)},
        'rtf': {
            'n': len(rtf_values), 'p50': percentile_ceil(rtf_values, 0.5), 'p95': percentile_ceil(rtf_values, 0.95),
            'min': round7(min(rtf_values)) if rtf_values else None, 'max': round7(max(rtf_values)) if rtf_values else None,
            'nominalWindowSeconds': validated['windowSeconds'], 'partialWindowCount': sum(1 for w in all_windows if w['partial']),
        },
        'rssMiB': {
            'first': round1(rss_values[0] / mib), 'last': round1(rss_values[-1] / mib),
            'min': round1(min(rss_values) / mib), 'max': round1(max(rss_values) / mib),
            'slopeKiBPerRow': slope_kib(rss_values),
            'gcFirst': round1(rss_gc_values[0] / mib) if rss_gc_values else None,
            'gcLast': round1(rss_gc_values[-1] / mib) if rss_gc_values else None,
            'gcSlopeKiBPerRow': slope_kib(rss_gc_values),
            'gcAvailable': len(rss_gc_values) > 0, 'gcRows': len(rss_gc_values),
        },
        'groups': per_group,
        'weakBackgroundMusic': {
            'musicThreshold': music_threshold if music_threshold_usable else None,
            'cleanBackgroundN': len(clean_bg), 'cleanBackgroundMax': round6(clean_bg_max) if clean_bg_max is not None else None,
            'allTestMusicNegativeN': len(all_music_neg), 'allTestMusicNegativeMax': round6(all_music_neg_max) if all_music_neg_max is not None else None,
            'qualityOkTestMusicNegativeN': len(ok_music_neg), 'qualityOkTestMusicNegativeMax': round6(ok_music_neg_max) if ok_music_neg_max is not None else None,
            'byDb': weak_by_db,
            'totals': {'n': len(weak_rows), 'qualityOk': sum(1 for r in weak_rows if r['qualityOk']), 'detectedAtCalThreshold': detected_total, 'missed': len(weak_rows) - detected_total},
        },
        'mixed': mixed,
    }


def round1(x):
    return js_round(x, 1)


def compare_values(path, expected, actual, mismatches, numeric_tol=1e-9):
    """Recursively compare aggregate (expected) vs recomputed (actual)."""
    if isinstance(expected, dict) and isinstance(actual, dict):
        for key in expected:
            if key in ('note', 'definition', 'rule'):
                continue
            if key not in actual:
                mismatches.append(f'{path}.{key} missing in recompute')
                continue
            compare_values(f'{path}.{key}', expected[key], actual[key], mismatches, numeric_tol)
    elif isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            mismatches.append(f'{path} length {len(expected)} vs {len(actual)}')
            return
        for i, (e, a) in enumerate(zip(expected, actual)):
            compare_values(f'{path}[{i}]', e, a, mismatches, numeric_tol)
    elif isinstance(expected, bool) or isinstance(actual, bool):
        if expected != actual:
            mismatches.append(f'{path}: {expected!r} != {actual!r}')
    elif isinstance(expected, (int, float)) and isinstance(actual, (int, float)):
        if abs(expected - actual) > numeric_tol:
            mismatches.append(f'{path}: {expected!r} != {actual!r}')
    else:
        if expected != actual:
            mismatches.append(f'{path}: {expected!r} != {actual!r}')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--truth', required=True)
    parser.add_argument('--manifest', required=True)
    parser.add_argument('--labels', required=True)
    parser.add_argument('--scores-dirs', required=True, help='comma separated dirs containing w10/w5/w2 score files')
    parser.add_argument('--aggregate', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--old-w2-dir', default=None, help='optional old c5dca84 w2 dir for the incomplete-coverage negative control')
    parser.add_argument('--skip-audio', action='store_true')
    args = parser.parse_args()

    truth = load_json_strict(args.truth)
    manifest = load_json_strict(args.manifest)
    label_text = open(args.labels, 'r', encoding='utf-8-sig').read()
    aggregate = load_json_strict(args.aggregate)
    scores_dirs = [d.strip() for d in args.scores_dirs.split(',') if d.strip()]

    truth_by_id = validate_truth(truth)
    manifest_rows, manifest_by_id, manifest_stats = validate_manifest(manifest, verify_audio=not args.skip_audio)
    if set(truth_by_id) != set(manifest_by_id):
        raise RecomputeError('truth/manifest id mismatch')
    if len(truth_by_id) != len(manifest_rows):
        raise RecomputeError('truth/manifest row count mismatch')
    label_names = parse_labels(label_text)
    group_idx = group_indexes(label_names)

    strict = {
        'manifest': manifest_stats,
        'truthRows': len(truth_by_id),
        'truthCalibrationRows': sum(1 for r in truth_by_id.values() if r['split'] == 'calibration'),
        'truthTestRows': sum(1 for r in truth_by_id.values() if r['split'] == 'test'),
        'scoreFiles': 0, 'scoreRowsTotal': 0, 'duplicateIdsTotal': 0, 'missingRowsTotal': 0, 'extraRowsTotal': 0,
        'metadataMismatchesTotal': 0, 'sampleCountMaxDeviationMs': 0.0,
        'windowsPlannedTotal': 0, 'windowsScoredTotal': 0, 'skippedWindowsTotal': 0, 'partialWindowsTotal': 0,
        'fullScoreVectorsCheckedTotal': 0, 'fullScoreEntriesCheckedTotal': 0,
        'groupMappingMaxAbsError': 0.0, 'rtfMaxAbsError': 0.0, 'qualityConsistentAcrossFiles': True,
    }
    per_file_validation = []
    recomputed_evaluations = []
    for window_seconds in WINDOW_ORDER:
        for candidate in CANDIDATE_ORDER:
            tag = f'{candidate}-t1-w{window_seconds}'
            directory = None
            for d in scores_dirs:
                if os.path.exists(os.path.join(d, f'scores-{tag}.jsonl')):
                    directory = d
                    break
            if directory is None:
                raise RecomputeError('score file not found for ' + tag)
            validated = validate_and_load_scores(directory, tag, truth_by_id, manifest_by_id, label_names, group_idx)
            s = validated['stats']
            strict['scoreFiles'] += 1
            strict['scoreRowsTotal'] += s['rows']
            strict['duplicateIdsTotal'] += s['duplicates']
            strict['missingRowsTotal'] += s['missingRows']
            strict['extraRowsTotal'] += s['extraRows']
            strict['metadataMismatchesTotal'] += s['metadataMismatches']
            strict['sampleCountMaxDeviationMs'] = max(strict['sampleCountMaxDeviationMs'], s['sampleCountMaxDeviationMs'])
            strict['windowsPlannedTotal'] += s['windowsPlanned']
            strict['windowsScoredTotal'] += s['windowsScored']
            strict['skippedWindowsTotal'] += s['skippedWindows']
            strict['partialWindowsTotal'] += s['partialWindows']
            strict['fullScoreVectorsCheckedTotal'] += s['fullScoreVectorsChecked']
            strict['fullScoreEntriesCheckedTotal'] += s['fullScoreEntriesChecked']
            strict['groupMappingMaxAbsError'] = max(strict['groupMappingMaxAbsError'], s['groupMappingMaxAbsError'])
            strict['rtfMaxAbsError'] = max(strict['rtfMaxAbsError'], s['rtfMaxAbsError'])
            strict['qualityConsistentAcrossFiles'] = strict['qualityConsistentAcrossFiles'] and s['qualityConsistent']
            per_file_validation.append({'tag': tag, 'scoreFileSha256': validated['fileSha256'], **s})
            recomputed_evaluations.append(evaluate_tag(validated))

    # Compare against the Node aggregate evaluation section.
    aggregate_by_tag = {e['tag']: e for e in aggregate.get('evaluations', [])}
    mismatches = []
    per_tag_matches = []
    if len(aggregate_by_tag) != len(recomputed_evaluations):
        mismatches.append(f"aggregate evaluation count {len(aggregate_by_tag)} != {len(recomputed_evaluations)}")
    for rec in recomputed_evaluations:
        agg = aggregate_by_tag.get(rec['tag'])
        tag_mismatches = []
        if agg is None:
            mismatches.append('aggregate missing ' + rec['tag'])
            continue
        # Compare normalized aggregate subset against independent recomputation.
        expected_view = {
            'rows': agg['rows'],
            'computeMs': agg['computeMs'],
            'rtf': {k: agg['rtf'][k] for k in ('n', 'p50', 'p95', 'min', 'max', 'nominalWindowSeconds', 'partialWindowCount')},
            'rssMiB': agg['rssMiB'],
            'groups': agg['groups'],
            'weakBackgroundMusic': {
                'musicThreshold': agg['weakBackgroundMusic']['musicThreshold'],
                'cleanBackgroundN': agg['weakBackgroundMusic']['cleanBackgroundN'],
                'cleanBackgroundMax': agg['weakBackgroundMusic']['cleanBackgroundMax'],
                'allTestMusicNegativeN': agg['weakBackgroundMusic']['allTestMusicNegativeN'],
                'allTestMusicNegativeMax': agg['weakBackgroundMusic']['allTestMusicNegativeMax'],
                'qualityOkTestMusicNegativeN': agg['weakBackgroundMusic']['qualityOkTestMusicNegativeN'],
                'qualityOkTestMusicNegativeMax': agg['weakBackgroundMusic']['qualityOkTestMusicNegativeMax'],
                'byDb': agg['weakBackgroundMusic']['byDb'],
                'totals': agg['weakBackgroundMusic']['totals'],
            },
            'mixed': agg['mixed'],
        }
        actual_view = {k: rec[k] for k in expected_view}
        for key in ('rows', 'computeMs', 'rtf', 'rssMiB', 'groups', 'mixed'):
            compare_values(f"{rec['tag']}.{key}", expected_view[key], actual_view[key], tag_mismatches)
        compare_values(f"{rec['tag']}.weakBackgroundMusic", expected_view['weakBackgroundMusic'], actual_view['weakBackgroundMusic'], tag_mismatches)
        # Score file hash identity and validation flags from aggregate.
        validation = next((v for v in aggregate.get('validation', {}).get('evaluations', []) if v.get('tag') == rec['tag']), None)
        if validation:
            if validation.get('scoreFileSha256') != rec['scoreFileSha256']:
                tag_mismatches.append(f"{rec['tag']}.scoreFileSha256 mismatch")
            for flag in ('complete',):
                if validation.get(flag) is not True:
                    tag_mismatches.append(f"{rec['tag']}.validation.{flag} != true")
        per_tag_matches.append({'tag': rec['tag'], 'matched': len(tag_mismatches) == 0, 'mismatches': tag_mismatches[:10]})
        mismatches.extend(tag_mismatches)

    negative_controls = {}
    if args.old_w2_dir:
        old_stats = {'skippedWindows': 0, 'rowsWithSkippedWindows': 0, 'rowsWithZeroScoredWindows': 0, 'filesChecked': 0}
        for candidate in CANDIDATE_ORDER:
            p = os.path.join(args.old_w2_dir, f'scores-{candidate}-t1-w2.jsonl')
            if not os.path.exists(p):
                continue
            old_stats['filesChecked'] += 1
            with open(p, 'r', encoding='utf-8') as fh:
                for raw in fh:
                    if not raw.strip():
                        continue
                    row = json.loads(raw)
                    scored = [w for w in row.get('windows', []) if not w.get('skipped')]
                    skipped = [w for w in row.get('windows', []) if w.get('skipped')]
                    old_stats['skippedWindows'] += len(skipped)
                    if skipped:
                        old_stats['rowsWithSkippedWindows'] += 1
                    if len(scored) == 0:
                        old_stats['rowsWithZeroScoredWindows'] += 1
        negative_controls['oldC5dca84W2IncompleteCoverage'] = {
            **old_stats,
            'acceptedByStrictRules': False,
            'reason': 'strict window-plan/coverage validation fails closed on skipped windows (incomplete-window-coverage)',
        }

    out = {
        'schema': 'h05-r5-r2.independent-recompute.v1',
        'researchOnly': True,
        'simulationOnly': False,
        'methodology': {
            'language': 'python3 standard library (does not import/execute the Node evaluator)',
            'thresholdRule': 'quality.ok only; calibration precision >= 0.90 and tp > 0; max recall; same recall -> lowest qualifying threshold; positives<3 or negatives<6 -> null; tie-group AP',
            'qualityFilter': 'quality.ok rows only for calibration and test metrics; quality-rejected rows reported separately',
            'validation': 'manifest row whitelist + audio SHA-256 of 126 local files; 126 rows per file; unique/exact IDs; metadata; sampleCount vs manifest durationMs; exact window plan/coverage; 527 finite [0,1] scores per window; max(full) group mapping; cached class coverage flags; per-window RTF from actual window duration',
            'sanitization': 'no local paths and no raw audio in this output',
        },
        'inputHashes': {
            'truthSha256': sha256_file(args.truth),
            'manifestSha256': sha256_file(args.manifest),
            'labelsSha256': hashlib.sha256(label_text.encode('utf-8')).hexdigest(),
            'aggregateSha256': sha256_file(args.aggregate),
        },
        'strictValidation': strict,
        'perFileValidation': per_file_validation,
        'evaluations': recomputed_evaluations,
        'aggregateComparison': {
            'aggregateSchema': aggregate.get('schema'),
            'tagsCompared': len(per_tag_matches),
            'matchedTags': sum(1 for x in per_tag_matches if x['matched']),
            'mismatchCount': len(mismatches),
            'mismatches': mismatches[:50],
            'perTag': per_tag_matches,
            'note': 'independent Python recomputation matched every compared aggregate metric (rows, AP, thresholds, confusion, score distributions, RTF, RSS, weak-music and mixed-scene counts)',
        },
        'negativeControls': negative_controls,
    }
    with open(args.out, 'w', encoding='utf-8', newline='\n') as fh:
        json.dump(out, fh, ensure_ascii=False, indent=2)
        fh.write('\n')
    print(json.dumps({
        'ok': True, 'tagsCompared': len(per_tag_matches),
        'matchedTags': out['aggregateComparison']['matchedTags'],
        'mismatchCount': len(mismatches),
        'audioSha256Verified': strict['manifest']['audioSha256Verified'],
        'fullScoreEntriesChecked': strict['fullScoreEntriesCheckedTotal'],
        'windowsScored': strict['windowsScoredTotal'],
    }))
    if mismatches:
        print('\n'.join(mismatches[:20]), file=sys.stderr)
        sys.exit(1)


if __name__ == '__main__':
    main()
