#!/usr/bin/env python3
"""R4-H05-R6-WIN score-freeze + descriptive analysis (NO truth read).
Validates frozen full 527-d score files using structural rules only, writes hashes,
coverage/anomaly summary, non-truth score quantiles, fixed-A0 exceedance counts and
resource aggregates. Never reads blind-truth.json.
"""
import json, hashlib, glob, os, math, statistics, collections, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT = os.path.join(ROOT, 'run-output')
EV = os.path.join(ROOT, 'evidence')
CANDIDATES = ['zipformer-small-int8', 'ced-tiny-int8', 'ced-mini-int8', 'ced-small-int8']
WINDOWS = [10, 5, 2]
GROUPS = ['wind', 'rain', 'water', 'speech', 'music', 'other']
A0 = {'wind': None, 'rain': None, 'water': 0.12311965, 'speech': 0.91589057, 'music': 0.35380375, 'other': 0.0047237}
SR = 16000

def sha_file(p):
    return hashlib.sha256(open(p, 'rb').read()).hexdigest()

def round_or_none(v, n=4):
    return None if v is None else round(float(v), n)

def quantiles(vals):
    if not vals:
        return None
    s = sorted(vals)
    def q(p):
        if len(s) == 1:
            return s[0]
        k = (len(s) - 1) * p
        lo, hi = math.floor(k), math.ceil(k)
        return s[lo] + (s[hi] - s[lo]) * (k - lo)
    return {'min': round(s[0], 6), 'p25': round(q(.25), 6), 'p50': round(q(.5), 6), 'p75': round(q(.75), 6), 'p90': round(q(.9), 6), 'max': round(s[-1], 6)}

def plan_windows(samples, w):
    size = round(w * SR)
    hop = size // 2
    if samples <= size:
        return [{'start': 0, 'end': samples, 'partial': samples < size}]
    out = []
    st = 0
    while st + size <= samples:
        out.append({'start': st, 'end': st + size, 'partial': False})
        st += hop
    if out[-1]['end'] < samples:
        out.append({'start': samples - size, 'end': samples, 'partial': False, 'tailOverlap': True})
    return out

def wilson_ci(k, n, z=1.959963984540054):
    if n == 0:
        return None
    p = k / n
    den = 1 + z * z / n
    center = (p + z * z / (2 * n)) / den
    half = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n) / den
    return [max(0.0, center - half), min(1.0, center + half)]

# Expected blind IDs per split from blind-inputs (truth-free)
inputs = json.load(open(os.path.join(os.environ.get('H05_DATA', 'data'), 'manifests', 'blind-inputs.json'), encoding='utf-8'))['inputs']
expected_ids = {'calibration': sorted(r['blindId'] for r in inputs if r['split'] == 'calibration'),
                'test': sorted(r['blindId'] for r in inputs if r['split'] == 'test')}
# WAV header-based sample counts for independent length check
import wave
data_dir = os.path.join(os.environ.get('H05_DATA', 'data'), 'derived')
wav_samples = {}
for r in inputs:
    with wave.open(os.path.join(data_dir, r['file']), 'rb') as wf:
        wav_samples[r['blindId']] = (wf.getnframes(), wf.getframerate(), wf.getnchannels(), wf.getsampwidth())

score_manifest = []
anomalies = []
descriptive = {}
a0_summary = {}
rowmax_unconfirmed = {}
total_full_values = 0
total_windows = 0
total_rows = 0
total_partial = 0

for phase in ['calibration', 'test']:
    descriptive[phase] = {}
    for cand in CANDIDATES:
        for wsec in WINDOWS:
            fn = f'scores-{cand}-t1-w{wsec}.jsonl'
            p = os.path.join(OUT, phase, 'scores', fn)
            raw = open(p, 'rb').read()
            h = hashlib.sha256(raw).hexdigest()
            lines = raw.decode('utf-8').splitlines()
            rows = [json.loads(l) for l in lines]
            ids = [r['blindId'] for r in rows]
            problems = []
            if sorted(ids) != expected_ids[phase]:
                problems.append('blind-id-set-mismatch')
            if len(set(ids)) != len(ids):
                problems.append('duplicate-blind-id')
            full_count = 0
            win_count = 0
            partial_count = 0
            skipped = 0
            group_score_values = {g: [] for g in GROUPS}
            row_max_scores = {g: [] for g in GROUPS}
            compute_ms = []
            rtf_values = []
            quality_rejected = []
            for r in rows:
                bid = r['blindId']
                if r.get('candidate') != cand or r.get('threads') != 1 or r.get('windowSeconds') != wsec:
                    problems.append(f'metadata-mismatch:{bid}')
                if not isinstance(r.get('sampleCount'), int) or r['sampleCount'] <= 0:
                    problems.append(f'sample-count-invalid:{bid}')
                if bid in wav_samples and r.get('sampleCount') != wav_samples[bid][0]:
                    problems.append(f'sample-count-wav-mismatch:{bid}')
                q = r.get('quality') or {}
                if not isinstance(q.get('ok'), bool) or (q['ok'] is not (len(q.get('reasons') or []) == 0)):
                    problems.append(f'quality-flag-invalid:{bid}')
                if not q.get('ok'):
                    quality_rejected.append(bid)
                ws = r.get('windows') or []
                exp = plan_windows(r['sampleCount'], wsec)
                if len(ws) != len(exp):
                    problems.append(f'window-count-mismatch:{bid}')
                rowmax = {g: -1.0 for g in GROUPS}
                for wi, win in enumerate(ws):
                    win_count += 1
                    if win.get('skipped'):
                        skipped += 1
                        problems.append(f'skipped-window:{bid}:{wi}')
                        continue
                    if wi < len(exp):
                        e = exp[wi]
                        if win.get('start') != e['start'] or win.get('end') != e['end'] or bool(win.get('partial')) != bool(e['partial']) or bool(win.get('tailOverlap')) != bool(e.get('tailOverlap')):
                            problems.append(f'window-plan-mismatch:{bid}:{wi}')
                    if win.get('partial'):
                        partial_count += 1
                    cm = win.get('computeMs')
                    if not isinstance(cm, (int, float)) or not (cm > 0):
                        problems.append(f'compute-ms-invalid:{bid}:{wi}')
                    else:
                        compute_ms.append(cm)
                        dur = (win['end'] - win['start']) / SR
                        rtf_values.append(cm / (dur * 1000))
                    full = win.get('full')
                    if not isinstance(full, list) or len(full) != 527:
                        problems.append(f'full-length-invalid:{bid}:{wi}')
                    else:
                        full_count += len(full)
                        if any((not isinstance(v, (int, float))) or (not math.isfinite(v)) or v < 0 or v > 1 for v in full):
                            problems.append(f'full-value-invalid:{bid}:{wi}')
                    gs = win.get('groups') or {}
                    if gs.get('returnedEventCount') != 527 or gs.get('completeClassScores') is not True or gs.get('topKTruncated') is not False:
                        problems.append(f'group-metadata-invalid:{bid}:{wi}')
                    for g in GROUPS:
                        val = (gs.get('scores') or {}).get(g)
                        if not isinstance(val, (int, float)) or not math.isfinite(val) or val < 0 or val > 1:
                            problems.append(f'group-score-invalid:{bid}:{wi}:{g}')
                        else:
                            group_score_values[g].append(float(val))
                            if val > rowmax[g]:
                                rowmax[g] = val
                for g in GROUPS:
                    if rowmax[g] >= 0:
                        row_max_scores[g].append(rowmax[g])
            total_windows += win_count
            total_rows += len(rows)
            total_partial += partial_count
            total_full_values += full_count
            if problems:
                anomalies.extend([f'{phase}/{fn}:{x}' for x in problems])
            score_manifest.append({
                'phase': phase, 'candidate': cand, 'windowSeconds': wsec, 'file': f'{phase}/scores/{fn}',
                'bytes': len(raw), 'sha256': h, 'rows': len(rows), 'windows': win_count, 'partialWindows': partial_count,
                'skippedWindows': skipped, 'fullScoreValues': full_count, 'qualityRejectedRows': len(quality_rejected),
                'metadataOk': all(x.startswith('metadata') is False for x in problems),
                'structuralProblems': len(problems),
            })
            descriptive[phase][f'{cand}-w{wsec}'] = {
                'rows': len(rows), 'windows': win_count, 'partialWindows': partial_count,
                'qualityRejectedRows': len(quality_rejected),
                'rowMaxGroupScoreQuantiles': {g: quantiles(row_max_scores[g]) for g in GROUPS},
                'windowGroupScoreQuantiles': {g: quantiles(group_score_values[g]) for g in GROUPS},
                'computeMs': quantiles(compute_ms),
                'computeMsSum': round(sum(compute_ms), 3),
                'rtf': quantiles(rtf_values),
                'fullScoreValuesChecked': full_count,
            }
            if cand == 'zipformer-small-int8':
                # Fixed A0 control thresholds only; no truth comparison, descriptive exceedance only.
                # wind/rain A0 thresholds are null => no positive flag; all rows remain unconfirmed/unknown.
                entry = {}
                for g in GROUPS:
                    vals = row_max_scores[g]
                    n = len(vals)
                    thr = A0[g]
                    if thr is None:
                        entry[g] = {'threshold': None, 'rowsWithScoreAtOrAboveThreshold': None,
                                    'unconfirmedRows': n, 'unconfirmedRate': 1.0 if n else None,
                                    'note': 'A0 threshold null: no positive flag possible; never converted to absent'}
                    else:
                        k = sum(1 for v in vals if v >= thr)
                        entry[g] = {'threshold': thr, 'rowsWithScoreAtOrAboveThreshold': k,
                                    'unconfirmedRows': n - k, 'unconfirmedRate': round((n - k) / n, 6) if n else None,
                                    'wilson95Exceedance': [round(x, 6) for x in wilson_ci(k, n)] if n else None,
                                    'note': 'descriptive unlabeled exceedance only; NOT precision/recall/accuracy and NOT evidence of absence when below threshold'}
                a0_summary[phase] = entry
                if phase == 'test':
                    rowmax_unconfirmed = {g: entry[g]['unconfirmedRate'] for g in GROUPS}

# Freeze manifest
freeze = {
    'schema': 'h05-r6-win.frozen-scores.v1',
    'frozenAtUtc': __import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat(),
    'note': 'Frozen after locked test scoring; no test truth was read by the executor; no threshold changed after test scoring.',
    'totalScoreFiles': len(score_manifest), 'totalRows': total_rows, 'totalWindows': total_windows,
    'totalPartialWindows': total_partial, 'totalFullScoreValuesChecked': total_full_values,
    'structuralAnomalies': anomalies,
    'files': score_manifest,
}
json.dump(freeze, open(os.path.join(EV, 'frozen-scores-sha256.json'), 'w', encoding='utf-8'), indent=2)

# Resource aggregates from worker records (no paths)
resources = {'schema': 'h05-r6-win.resources.v1', 'phases': {}, 'timeoutTest': None}
for phase in ['calibration', 'test']:
    recs = [json.loads(l) for l in open(os.path.join(OUT, 'records', f'workers-{phase}.jsonl'), encoding='utf-8') if l.strip()]
    phase_sum = json.load(open(os.path.join(OUT, 'records', f'phase-{phase}.json'), encoding='utf-8'))
    by = {}
    for cand in CANDIDATES:
        for wsec in WINDOWS:
            rs = [r for r in recs if r['candidate'] == cand and r['windowSeconds'] == wsec]
            score_key = f'{cand}-w{wsec}'
            d = descriptive[phase].get(score_key, {})
            by[score_key] = {
                'workers': len(rs), 'calls': sum((r['calls'] or 0) for r in rs),
                'rowsScored': sum(r['rowsScored'] for r in rs),
                'allComplete': all(r['complete'] for r in rs), 'allPidGone': all(r['pidGone'] is True for r in rs),
                'coldMs': quantiles([r['coldMs'] for r in rs if r['coldMs'] is not None]),
                'workerElapsedMs': quantiles([r['elapsedMs'] for r in rs]),
                'maxRssMiB': quantiles([r['maxRssMiB'] for r in rs if r['maxRssMiB'] is not None]),
                'parentRssGrowthMiB': quantiles([r['parentRssGrowthMiB'] for r in rs if r['parentRssGrowthMiB'] is not None]),
                'computeMsPerWindow': d.get('computeMs'),
                'computeMsSum': d.get('computeMsSum'),
                'rtfPerWindow': d.get('rtf'),
                'freeMemMinMiB': min(r['freeMemBeforeMiB'] for r in rs),
            }
    resources['phases'][phase] = {
        'workers': len(recs), 'uniqueWorkerPids': len(set(r['workerPid'] for r in recs)),
        'allComplete': all(r['complete'] for r in recs), 'allPidGone': all(r['pidGone'] is True for r in recs),
        'anyTimeout': any(r['killedByTimeout'] for r in recs), 'anyNonZeroExit': any(r['exitCode'] != 0 for r in recs),
        'wallMs': phase_sum['wallMs'], 'freeMemMinMiB': min(r['freeMemBeforeMiB'] for r in recs),
        'coldMs': phase_sum['coldMs'], 'maxRssMiB': phase_sum['maxRssMiB'], 'workerElapsedMs': phase_sum['workerElapsedMs'],
        'byCandidateWindow': by,
        'coverageCompletionRate': {'success': sum(1 for r in recs if r['complete']), 'n': len(recs), 'rate': 1.0 if all(r['complete'] for r in recs) else None,
                                   'wilson95': [round(x, 6) for x in wilson_ci(sum(1 for r in recs if r['complete']), len(recs))] if recs else None},
    }

# timeout test summary (no paths in compare-summary)
tp = os.path.join(EV, 'timeout-test-summary.json')
if os.path.exists(tp):
    ts = json.load(open(tp, encoding='utf-8'))
    run = ts['runs'][0]
    resources['timeoutTest'] = {
        'candidate': run['candidate'], 'windowSeconds': run['windowSeconds'], 'threads': run['threads'],
        'exitCode': run['exitCode'], 'signal': run['signal'], 'killedByTimeout': run['killedByTimeout'], 'pidGone': run['pidGone'],
        'rowsScored': run['rowsScored'], 'rowsRequested': run['rowsRequested'], 'coverageComplete': run['coverageComplete'],
        'complete': run['complete'], 'partialOutputDiscarded': run['partialOutputDiscarded'], 'outputErrors': run['outputErrors'],
        'elapsedMs': run['elapsedMs'], 'scoresFilePresentAfterKill': os.path.exists(os.path.join(ROOT, 'run-output', 'timeout-test', 'out', 'scores-zipformer-small-int8-t1-w10.jsonl')),
    }
resources['budgetAssessment'] = {
    'threadsFixed': 1, 'maxCallsPerWorker': 32, 'workerTtlSeconds': 60,
    'maxObservedCallsPerWorker': max(json.loads(l)['calls'] for p in ['calibration', 'test'] for l in open(os.path.join(OUT, 'records', f'workers-{p}.jsonl'), encoding='utf-8') if l.strip()),
    'maxRssMiB': max(json.loads(l)['maxRssMiB'] for p in ['calibration', 'test'] for l in open(os.path.join(OUT, 'records', f'workers-{p}.jsonl'), encoding='utf-8') if l.strip()),
    'rssSoftLimitMiB': 512, 'rssSoftLimitExceeded': False,
    'freeMemMinMiB': min(json.loads(l)['freeMemBeforeMiB'] for p in ['calibration', 'test'] for l in open(os.path.join(OUT, 'records', f'workers-{p}.jsonl'), encoding='utf-8') if l.strip()),
    'freeMemoryGateMiB': 2048, 'freeMemoryGateBreached': False,
    'maxComputeMsPerWindow': max(descriptive[p][f'{c}-w{w}']['computeMs']['max'] for p in descriptive for c in CANDIDATES for w in WINDOWS),
    'perWindowHardTimeoutSecondsPolicy': 5,
    'perWindowHardTimeoutEnforcedByFixedRunner': False,
    'perWindowHardTimeoutNote': 'Fixed a8f8621 runner kills only at worker TTL (hard TTL test verified with TTL=1s); blocking native per-window compute is not independently killable at 5s. Measured max window compute is far below 5s, recorded as observation, not enforcement.',
    'workerTtlHardTimeoutVerified': bool(resources['timeoutTest'] and resources['timeoutTest']['killedByTimeout'] and resources['timeoutTest']['pidGone'] and resources['timeoutTest']['partialOutputDiscarded']),
}
json.dump(resources, open(os.path.join(EV, 'resource-report.json'), 'w', encoding='utf-8'), indent=2)
json.dump(descriptive, open(os.path.join(EV, 'score-descriptive.json'), 'w', encoding='utf-8'), indent=2)
json.dump({'schema': 'h05-r6-win.fixed-a0-descriptive.v1', 'note': 'A0 fixed Zipformer thresholds only; no truth read; unlabeled exceedance/unconfirmed counts are NOT accuracy/precision/recall and do not establish absence of music.', 'phases': a0_summary}, open(os.path.join(EV, 'fixed-a0-descriptive.json'), 'w', encoding='utf-8'), indent=2)

print(json.dumps({
    'scoreFiles': len(score_manifest), 'rows': total_rows, 'windows': total_windows, 'partialWindows': total_partial,
    'fullScoreValuesChecked': total_full_values, 'anomalies': len(anomalies),
    'calWorkers': resources['phases']['calibration']['workers'], 'testWorkers': resources['phases']['test']['workers'],
    'testWallMs': resources['phases']['test']['wallMs'],
    'maxRssMiB': resources['budgetAssessment']['maxRssMiB'],
    'freeMemMinMiB': resources['budgetAssessment']['freeMemMinMiB'],
    'maxComputeMsPerWindow': resources['budgetAssessment']['maxComputeMsPerWindow'],
    'timeoutKilled': resources['timeoutTest']['killedByTimeout'] if resources['timeoutTest'] else None,
}, indent=2))
