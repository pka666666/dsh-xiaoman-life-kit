import csv, json, math, sys, hashlib, os
from collections import defaultdict

WORK = sys.argv[1]
RES = os.path.join(WORK, 'results')
LABELS = os.path.join(WORK, 'model', 'class_labels_indices.csv')

def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()

report = {'checks': {}, 'issues': []}
def check(name, ok, detail=None):
    report['checks'][name] = {'ok': bool(ok), 'detail': detail}
    if not ok:
        report['issues'].append({'check': name, 'detail': detail})

# 1. labels
with open(LABELS, newline='', encoding='utf-8-sig') as f:
    lrows = list(csv.DictReader(f))
label_names = {}
label_ok = len(lrows) == 527
for r in lrows:
    i = int(r['index'])
    if i in label_names or i < 0 or i > 526 or not r['display_name'] or not r['mid']:
        label_ok = False
    label_names[i] = r['display_name']
label_ok = label_ok and sorted(label_names) == list(range(527)) and len(set(label_names.values())) == 527
check('labels_527_contiguous_unique', label_ok, {'count': len(lrows), 'sha256': sha256(LABELS)})

GROUPS = {
 'wind': ['Wind', 'Wind noise (microphone)', 'Rustling leaves'],
 'rain': ['Rain', 'Raindrop', 'Rain on surface'],
 'water': ['Water', 'Stream', 'Waterfall', 'Ocean', 'Waves, surf', 'Gurgling', 'Trickle, dribble', 'Liquid'],
 'speech': ['Speech', 'Conversation', 'Narration, monologue', 'Male speech, man speaking', 'Female speech, woman speaking', 'Child speech, kid speaking'],
 'music': ['Music', 'Background music', 'Song', 'Soundtrack music', 'Musical instrument', 'Piano', 'Guitar', 'Pop music', 'Rock music', 'Classical music'],
 'other': ['Typing', 'Footsteps', 'Walk, footsteps', 'Door', 'Knock', 'Engine', 'Mechanical fan', 'Clapping', 'Applause'],
}
LABEL_GROUP = {'wind':'wind','rain':'rain','stream':'water','water':'water','speech':'speech','music':'music','other':'other'}

# 2. raw events
raw = defaultdict(dict)
raw_count = 0
raw_bad = 0
with open(os.path.join(RES, 'raw-events.csv'), newline='', encoding='utf-8') as f:
    for row in csv.DictReader(f):
        raw_count += 1
        key = (int(row['threads']), row['id'])
        idx = int(row['class_index'])
        try:
            score = float(row['score'])
        except Exception:
            raw_bad += 1
            continue
        if idx < 0 or idx > 526 or idx in raw[key] or label_names.get(idx) != row['class_name'] or not math.isfinite(score) or score < 0 or score > 1:
            raw_bad += 1
        raw[key][idx] = score
incomplete = [k for k, v in raw.items() if len(v) != 527 or set(v.keys()) != set(range(527))]
check('raw_events_complete_527_all_groups', raw_count == len(raw) * 527 and raw_bad == 0 and not incomplete,
      {'rows': raw_count, 'groups': len(raw), 'bad_rows': raw_bad, 'incomplete_groups': len(incomplete), 'threads': sorted(set(k[0] for k in raw))})

# 3. scores csv consistency
with open(os.path.join(RES, 'scores.csv'), newline='', encoding='utf-8') as f:
    srows = list(csv.DictReader(f))
with open(os.path.join(WORK, 'audio', 'dataset.json'), encoding='utf-8') as f:
    dataset = json.load(f)
ds = {r['id']: r for r in dataset['rows']}
score_mismatch = 0
null_mismatch = 0
rtf_mismatch = 0
meta_mismatch = 0
for r in srows:
    key = (int(r['threads']), r['id'])
    ev = raw[key]
    for g, labels in GROUPS.items():
        present = [ev[label_names_inv] for label_names_inv in [k for k, v in label_names.items() if v in labels]]
        if not present:
            expected = None
        else:
            expected = round(max(present), 8)
        cell = r[g]
        if expected is None:
            if cell != '':
                null_mismatch += 1
        else:
            if cell == '' or abs(float(cell) - expected) > 1e-9:
                score_mismatch += 1
    if int(r['returned_event_count']) != 527 or r['top_k_truncated'] != 'false':
        meta_mismatch += 1
    comp = float(r['compute_ms']); dur = float(r['duration_seconds']); rtf = float(r['rtf'])
    if abs(round(comp / 1000.0 / dur, 7) - rtf) > 2e-6:
        rtf_mismatch += 1
    d = ds[r['id']]
    if abs(float(r['duration_seconds']) - float(d.get('durationSeconds', -1))) > 0.0015:
        meta_mismatch += 1
check('scores_csv_group_scores_match_raw_events', score_mismatch == 0 and null_mismatch == 0, {'mismatches': score_mismatch, 'null_mismatches': null_mismatch, 'rows': len(srows)})
check('scores_csv_complete_event_metadata', meta_mismatch == 0, {'mismatches': meta_mismatch})
check('rtf_matches_compute_ms_div_1000_div_duration', rtf_mismatch == 0, {'mismatches': rtf_mismatch, 'sample_rtf_values': [float(r['rtf']) for r in srows[:3]]})

# index rows by thread
by_thread = defaultdict(list)
for r in srows:
    by_thread[int(r['threads'])].append(r)

with open(os.path.join(RES, 'summary.json'), encoding='utf-8') as f:
    summary = json.load(f)

def expected_groups(row):
    d = ds[row['id']]
    return set(LABEL_GROUP[x] for x in d['expectedLabels'] if x in LABEL_GROUP)

def quality_ok(row):
    return row['quality_ok'] == 'true'

def has_score(row, g):
    return row[g] != '' and math.isfinite(float(row[g]))

def gscore(row, g):
    return float(row[g]) if row[g] != '' else None

def calibrate(rows, group):
    cal = [r for r in rows if r['split'] == 'calibration' and quality_ok(r)]
    observed = [r for r in cal if has_score(r, group)]
    positives = sum(1 for r in cal if group in expected_groups(r))
    negatives = len(cal) - positives
    unknown = len(cal) - len(observed)
    if positives < 3 or negatives < 6:
        return {'threshold': None, 'positives': positives, 'negatives': negatives, 'unknownScoreRows': unknown}
    candidates = sorted(set(gscore(r, group) for r in observed)) + [1.000001]
    best = None
    for th in candidates:
        tp = fp = fn = 0
        for r in cal:
            pred = has_score(r, group) and gscore(r, group) >= th
            exp = group in expected_groups(r)
            if pred and exp: tp += 1
            elif pred and not exp: fp += 1
            elif not pred and exp: fn += 1
        precision = tp / (tp + fp) if tp + fp else 0
        recall = tp / (tp + fn) if tp + fn else 0
        if precision >= 0.9 and tp > 0 and (best is None or recall > best['recall'] or (recall == best['recall'] and th < best['threshold'])):
            best = {'threshold': th, 'precision': precision, 'recall': recall, 'tp': tp, 'fp': fp, 'fn': fn}
    if not best:
        return {'threshold': None, 'positives': positives, 'negatives': negatives, 'unknownScoreRows': unknown}
    return {'threshold': round(best['threshold'], 8), 'calibrationPrecision': round(best['precision'], 4), 'calibrationRecall': round(best['recall'], 4), 'positives': positives, 'negatives': negatives, 'unknownScoreRows': unknown}

def pr_areas(rows, group):
    samples = [r for r in rows if quality_ok(r)]
    evaluated = [r for r in samples if has_score(r, group)]
    pc = sum(1 for r in evaluated if group in expected_groups(r))
    if pc == 0 or pc == len(evaluated):
        return None, None, pc, len(evaluated) - pc
    s = sorted(evaluated, key=lambda r: -gscore(r, group))
    tp = fp = 0
    prev_recall = 0; prev_precision = 1; pr = 0; ap = 0; i = 0
    while i < len(s):
        sc = gscore(s[i], group)
        while i < len(s) and gscore(s[i], group) == sc:
            if group in expected_groups(s[i]): tp += 1
            else: fp += 1
            i += 1
        recall = tp / pc; precision = tp / (tp + fp)
        dr = recall - prev_recall
        pr += dr * (prev_precision + precision) / 2
        ap += dr * precision
        prev_recall = recall; prev_precision = precision
    return round(pr, 6), round(ap, 6), pc, len(evaluated) - pc

metrics_mismatch = []
threshold_mismatch = []
weak_total = 0; weak_detected = 0; weak_below = 0; weak_unknown = 0
for th in (1, 2, 4):
    rows = by_thread[th]
    # thresholds
    for g in GROUPS:
        mine = calibrate(rows, g)
        theirs = summary['calibrationThresholds'][g]
        if mine['threshold'] != theirs.get('threshold'):
            threshold_mismatch.append((th, g, mine['threshold'], theirs.get('threshold')))
    cal_thresholds = {g: summary['calibrationThresholds'][g].get('threshold') for g in GROUPS}
    test = [r for r in rows if r['split'] == 'test']
    ev = summary['evaluations'][str(th)]
    for g in GROUPS:
        thr = cal_thresholds[g]
        tp = fp = fn = tn = 0
        for r in test:
            exp = g in expected_groups(r)
            pred = quality_ok(r) and thr is not None and has_score(r, g) and gscore(r, g) >= thr
            if pred and exp: tp += 1
            elif pred and not exp: fp += 1
            elif not pred and exp: fn += 1
            else: tn += 1
        precision = tp / (tp + fp) if tp + fp else 0
        recall = tp / (tp + fn) if tp + fn else 0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0
        conf_rows = [r for r in test if quality_ok(r) and has_score(r, g)]
        brier = sum((min(1, max(0, gscore(r, g))) - (1 if g in expected_groups(r) else 0)) ** 2 for r in conf_rows) / len(conf_rows) if conf_rows else None
        bins = [[0, 0.0, 0] for _ in range(10)]
        for r in conf_rows:
            c = min(1, max(0, gscore(r, g))); b = min(9, int(c * 10))
            bins[b][0] += 1; bins[b][1] += c; bins[b][2] += 1 if g in expected_groups(r) else 0
        ece = sum((cnt / len(conf_rows)) * abs((cs / cnt if cnt else 0) - (pos / cnt if cnt else 0)) for cnt, cs, pos in bins) if conf_rows else None
        pr, ap, pc, nc = pr_areas(test, g)
        mine_m = {'tp': tp, 'fp': fp, 'fn': fn, 'tn': tn, 'precision': round(precision, 4), 'recall': round(recall, 4), 'f1': round(f1, 4),
                  'prAuc': pr, 'averagePrecision': ap, 'brierScore': round(brier, 6) if brier is not None else None,
                  'expectedCalibrationError': round(ece, 6) if ece is not None else None, 'testConfidenceSupport': len(conf_rows),
                  'unknownScoreRows': sum(1 for r in test if not has_score(r, g)), 'qualityRejectedRows': sum(1 for r in test if not quality_ok(r)), 'support': tp + fn}
        theirs_m = ev['perGroup'][g]
        for k, v in mine_m.items():
            tv = theirs_m.get(k)
            if isinstance(v, float) or isinstance(tv, float):
                if v is None or tv is None or abs(float(v) - float(tv)) > 1e-6:
                    metrics_mismatch.append((th, g, k, v, tv))
            elif v != tv:
                metrics_mismatch.append((th, g, k, v, tv))
    # weak music counts
    for r in test:
        if r['scenario'] == 'weak-background-music':
            weak_total += 1
            if not quality_ok(r): continue
            if not has_score(r, 'music'): weak_unknown += 1; continue
            if gscore(r, 'music') >= cal_thresholds['music']: weak_detected += 1
            else: weak_below += 1
    # unknown rows recompute
    unknown_rows = [r for r in test if not expected_groups(r) or not quality_ok(r) or r['scenario'] == 'digital-silence']
    rejected = 0
    for r in unknown_rows:
        if not quality_ok(r): rejected += 1; continue
        if not any(cal_thresholds[g] is not None and has_score(r, g) and gscore(r, g) >= cal_thresholds[g] for g in GROUPS): rejected += 1
    if len(unknown_rows) != ev['unknown']['evaluated'] or rejected != ev['unknown']['rejectedOrUnknown']:
        metrics_mismatch.append((th, 'unknown', [len(unknown_rows), rejected], ev['unknown']))
    multi = [r for r in test if len(expected_groups(r)) > 1 and quality_ok(r)]
    both = sum(1 for r in multi if all(cal_thresholds[g] is not None and has_score(r, g) and gscore(r, g) >= cal_thresholds[g] for g in expected_groups(r)))
    if len(multi) != ev['mixedScenes']['evaluated'] or both != ev['mixedScenes']['bothExpectedGroupsDetected']:
        metrics_mismatch.append((th, 'mixed', [len(multi), both], ev['mixedScenes']))

check('thresholds_recomputed_match_summary', not threshold_mismatch, {'mismatches': threshold_mismatch})
check('classification_metrics_recomputed_match_summary', not metrics_mismatch, {'mismatches': metrics_mismatch[:10], 'mismatch_count': len(metrics_mismatch)})
check('weak_music_20_of_20_missed_below_threshold_per_thread', weak_total == 60 and weak_detected == 0 and weak_below == 60 and weak_unknown == 0, {'threadRowsTotal': weak_total, 'detected': weak_detected, 'belowThreshold': weak_below, 'unknownScore': weak_unknown, 'perThread': 20})

# 4. perf / RTF / maxRSS units
perf_mismatch = []
for p in summary['performance']:
    if p['processMaxRssBytes'] != p['processMaxRssRaw'] * 1024:
        perf_mismatch.append(('maxrss', p['threads']))
    # RTF p50/p95 rows
for th in (1, 2, 4):
    rows = by_thread[th]
    for r in rows:
        if abs(round(float(r['compute_ms']) / 1000.0 / float(r['duration_seconds']), 7) - float(r['rtf'])) > 2e-6:
            perf_mismatch.append(('rtf', th, r['id']))
check('performance_rtf_and_maxrss_units', not perf_mismatch, {'mismatches': perf_mismatch[:5], 'performance': [{k: p[k] for k in ('threads', 'repeated10sP50Ms', 'repeated10sRtfP50', 'repeated10sRtfP95', 'processMaxRssRaw', 'processMaxRssRawUnit', 'processMaxRssBytes', 'peakSampledRssBytes')} for p in summary['performance']]})

# 5. overall score semantics
sem = summary['scoreSemantics']
check('summary_score_semantics_complete_527', sem['requestedTopK'] == 527 and sem['completeClassScoresObserved'] is True and sem['topKTruncated'] is False and sem['rowsWithTruncatedEvents'] == 0 and sem['rowsWithIncompleteOrInvalidScores'] == 0 and sem['nativeComputeCall'] == 'AudioTagging.compute(stream, labelCount)', sem)
check('preflight_rejections_all_threads', all(p['allRejectedBeforeNativeCall'] for p in summary['preflightChecks']) and len(summary['preflightChecks']) == 3, [{'threads': p['threads'], 'all': p['allRejectedBeforeNativeCall'], 'cases': [c['code'] for c in p['cases']]} for p in summary['preflightChecks']])
check('cancellation_hard_process_termination', summary['cancellation']['ready'] is True and summary['cancellation']['doneBeforeTermination'] is False and summary['cancellation']['outcome'] == 'hard-process-termination-requested', summary['cancellation'])
check('dataset_natural_and_owner_zero', summary['dataset']['naturalFieldRecordings'] == 0 and summary['dataset']['ownerSuppliedAudioRows'] == 0 and summary['dataset']['total'] == 127, summary['dataset'])
check('model_hashes_pinned', summary['model']['modelSha256'] == '69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c' and summary['model']['labelsSha256'] == 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429' and summary['model']['labelCount'] == 527, {'model': summary['model']['modelSha256'], 'labels': summary['model']['labelsSha256']})
check('assets_manifest_matches_actual_files', summary['model']['modelSha256'] == sha256(os.path.join(WORK, 'model', 'model.int8.onnx')) and summary['model']['labelsSha256'] == sha256(LABELS), {'model_actual': sha256(os.path.join(WORK, 'model', 'model.int8.onnx')), 'labels_actual': sha256(LABELS)})

# 6. print key metrics table
table = []
for g in GROUPS:
    m = summary['evaluations']['1']['perGroup'][g]
    table.append({'group': g, 'threshold': m['threshold'], 'tp': m['tp'], 'fp': m['fp'], 'fn': m['fn'], 'tn': m['tn'], 'precision': m['precision'], 'recall': m['recall'], 'f1': m['f1'], 'prAuc': m['prAuc'], 'averagePrecision': m['averagePrecision'], 'brier': m['brierScore'], 'ece': m['expectedCalibrationError']})
report['metrics_thread1'] = table
report['issues_count'] = len(report['issues'])
with open(os.path.join(WORK, '..', 'artifacts', 'independent-benchmark-verification.json'), 'w', encoding='utf-8') as f:
    json.dump(report, f, ensure_ascii=False, indent=2)
print(json.dumps({'checks': {k: v['ok'] for k, v in report['checks'].items()}, 'issues': report['issues'], 'metrics_thread1': table}, ensure_ascii=False, indent=2))
sys.exit(1 if report['issues'] else 0)

