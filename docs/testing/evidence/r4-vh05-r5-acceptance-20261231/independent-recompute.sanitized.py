# Independent recomputation of R4-H05-R5 metrics from local complete 527-class score JSONL.
# Does not import candidate evaluator code; re-implements group mapping, AP, threshold fit,
# confusion, weak-music stats from first principles, then compares against both the submitted
# aggregate evidence JSON and the candidate evaluate-blind.mjs output.
import json, os, sys, glob, math, statistics, hashlib

WORK = r'<LOCAL_H05_WORK_DIR>'
AGG = r'<ACCEPTANCE_ROOT>\wt-candidate\docs\testing\evidence\r4-h05-r5-acoustic-compare-20261231\synthetic-control-aggregate.json'
OUT = r'<ACCEPTANCE_ROOT>\evidence\independent-recompute.json'

GROUP_LABELS = {
  'wind': ['Wind', 'Wind noise (microphone)', 'Rustling leaves'],
  'rain': ['Rain', 'Raindrop', 'Rain on surface'],
  'water': ['Water', 'Stream', 'Waterfall', 'Ocean', 'Waves, surf', 'Gurgling', 'Trickle, dribble', 'Liquid'],
  'speech': ['Speech', 'Conversation', 'Narration, monologue', 'Male speech, man speaking', 'Female speech, woman speaking', 'Child speech, kid speaking'],
  'music': ['Music', 'Background music', 'Song', 'Soundtrack music', 'Musical instrument', 'Piano', 'Guitar', 'Pop music', 'Rock music', 'Classical music'],
  'other': ['Typing', 'Footsteps', 'Walk, footsteps', 'Door', 'Knock', 'Engine', 'Mechanical fan', 'Clapping', 'Applause'],
}
GROUPS = list(GROUP_LABELS)
FLOOR = 0.90

def load_labels(path):
    rows = []
    raw = open(path, 'r', encoding='utf-8-sig').read().strip().split('\n')
    for line in raw[1:]:
        line = line.rstrip('\r')
        # index,mid,"name"  (name may contain commas inside quotes)
        first = line.find(',')
        second = line.find(',', first + 1)
        idx = int(line[:first]); mid = line[first+1:second]; name = line[second+1:].strip()
        if name.startswith('"') and name.endswith('"'): name = name[1:-1]
        rows.append((idx, mid, name))
    return rows

def load_truth():
    t = json.load(open(os.path.join(WORK, 'data', 'truth-synthetic-control.LOCAL-ONLY.json'), encoding='utf-8'))
    return {r['blindId']: r for r in t['rows']}, t

def load_scores(path):
    return [json.loads(l) for l in open(path, encoding='utf-8') if l.strip()]

def pct_r5(values, p):
    if not values: return None
    s = sorted(values)
    return round(s[min(len(s) - 1, math.floor(p * len(s)))], 3)

def quantile_h48(values, fraction):
    if not values: return None
    s = sorted(values)
    idx = min(len(s) - 1, max(0, math.ceil(fraction * len(s)) - 1))
    return round(s[idx], 3)

def truth_groups_row(t):
    return {g: any(('water' if l == 'stream' else l) == g for l in t['expectedLabels']) for g in GROUPS}

def clip_groups(line):
    out = {}
    w = [x for x in line['windows'] if not x.get('skipped')]
    for g in GROUPS:
        if w:
            vals = [x['groups']['scores'].get(g) for x in w]
            vals = [-1 if v is None else v for v in vals]
            out[g] = max(vals)
        else:
            out[g] = None
    return out

def average_precision_r5(scores, labels):
    pairs = [(s, l) for s, l in zip(scores, labels) if s is not None and math.isfinite(s)]
    pairs.sort(key=lambda x: -x[0])  # python stable like JS
    total_pos = sum(1 for _, l in pairs if l)
    if not total_pos or not pairs: return None
    hit = 0; acc = 0.0
    for i, (_, l) in enumerate(pairs):
        if l:
            hit += 1; acc += hit / (i + 1)
    return round(acc / total_pos, 6)

def average_precision_tiegroup(scores, labels):
    # PR #48 style: process tied scores as one group
    ev = [(s, l) for s, l in zip(scores, labels) if s is not None and math.isfinite(s)]
    pos = sum(1 for _, l in ev if l)
    if not pos or not ev: return None
    ev.sort(key=lambda x: -x[0])
    tp = fp = 0; prev_r = 0.0; ap = 0.0; i = 0
    while i < len(ev):
        s = ev[i][0]
        while i < len(ev) and ev[i][0] == s:
            if ev[i][1]: tp += 1
            else: fp += 1
            i += 1
        r = tp / pos; p = tp / (tp + fp)
        ap += (r - prev_r) * p
        prev_r = r
    return round(ap, 6)

def fit_threshold_r5(rows, group):
    cands = sorted(set(r['scores'][group] for r in rows if r['scores'][group] is not None and math.isfinite(r['scores'][group])))
    best = None
    for t in cands:
        pred = [r for r in rows if r['scores'][group] is not None and r['scores'][group] >= t]
        tp = sum(1 for r in pred if r['truth'][group])
        if tp / len(pred) >= FLOOR and (best is None or tp > best[1] or (tp == best[1] and t > best[0])):
            best = (t, tp)
    return best[0] if best else None

def fit_threshold_h48(rows, group):
    # #48 semantics: among thresholds with calibration precision >= floor and tp>0,
    # maximise calibration recall; ties -> lowest threshold. Quality-ok rows only.
    cands = sorted(set(r['scores'][group] for r in rows if r['scores'][group] is not None and math.isfinite(r['scores'][group])))
    pos = sum(1 for r in rows if r['truth'][group])
    best = None
    for t in cands:
        tp = fp = fn = 0
        for r in rows:
            s = r['scores'][group]
            pred = s is not None and s >= t
            if pred and r['truth'][group]: tp += 1
            elif pred and not r['truth'][group]: fp += 1
            elif (not pred) and r['truth'][group]: fn += 1
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / pos if pos else 0.0
        if prec >= FLOOR and tp > 0 and (best is None or rec > best[1] or (rec == best[1] and t < best[0])):
            best = (t, rec)
    return best[0] if best else None

def confusion(rows, group, threshold):
    if threshold is None:
        return {'threshold': None, 'predictedPositive': 0, 'note': 'no calibration threshold meets precision floor'}
    tp = fp = fn = tn = unknown = 0
    for r in rows:
        s = r['scores'][group]
        if s is None:
            unknown += 1
            if r['truth'][group]: fn += 1
            continue
        pos = s >= threshold
        if pos and r['truth'][group]: tp += 1
        elif pos: fp += 1
        elif r['truth'][group]: fn += 1
        else: tn += 1
    return {'threshold': threshold, 'tp': tp, 'fp': fp, 'fn': fn, 'tn': tn, 'unknown': unknown,
            'precision': round(tp / (tp + fp), 3) if tp + fp else None,
            'recall': round(tp / (tp + fn), 3) if tp + fn else None}

def evaluate_file(path, truth, quality_ok_mode):
    """quality_ok_mode: 'include_all' (candidate r5) or 'only_ok' (PR #48 style)."""
    lines = load_scores(path)
    rows = []
    for l in lines:
        t = truth[l['blindId']]
        ok = bool(l.get('quality', {}).get('ok'))
        rows.append({'blindId': l['blindId'], 'split': t['split'], 'scenario': t['scenario'],
                     'db': t['musicToBackgroundDb'], 'truth': truth_groups_row(t),
                     'scores': clip_groups(l), 'qualityOk': ok,
                     'quality': l.get('quality')})
    if quality_ok_mode == 'only_ok':
        cal = [r for r in rows if r['split'] == 'calibration' and r['qualityOk']]
        test = [r for r in rows if r['split'] == 'test' and r['qualityOk']]
    else:
        cal = [r for r in rows if r['split'] == 'calibration']
        test = [r for r in rows if r['split'] == 'test']
    per = {}
    for g in GROUPS:
        if quality_ok_mode == 'only_ok':
            thr = fit_threshold_h48(cal, g)
            ap_t = average_precision_tiegroup([r['scores'][g] for r in test], [r['truth'][g] for r in test])
        else:
            thr = fit_threshold_r5(cal, g)
            ap_t = average_precision_r5([r['scores'][g] for r in test], [r['truth'][g] for r in test])
        per[g] = {
            'apTest': ap_t,
            'apCal': average_precision_r5([r['scores'][g] for r in cal], [r['truth'][g] for r in cal]),
            'testSupport': sum(1 for r in test if r['truth'][g]),
            'thresholdCal': thr,
            'test': confusion(test, g, thr),
        }
    weak = [r for r in test if r['db'] is not None]
    bg_rows = [r for r in test if r['scenario'] in ('wind-synthetic', 'rain-synthetic')]
    bg = [r['scores']['music'] for r in bg_rows if r['scores']['music'] is not None]
    bg_all_neg = [r['scores']['music'] for r in test if not r['truth']['music'] and r['scores']['music'] is not None]
    weakByDb = {}
    for db in sorted(set(r['db'] for r in weak), reverse=True):
        ws = [r['scores']['music'] for r in weak if r['db'] == db and r['scores']['music'] is not None]
        weakByDb[str(db)] = {'n': len(ws), 'musicScoreMin': min(ws), 'musicScoreMedian': pct_r5(ws, 0.5),
                             'musicScoreMax': max(ws), 'cleanBackgroundMusicScoreP50': pct_r5(bg, 0.5),
                             'cleanBackgroundMusicScoreMax': max(bg) if bg else None,
                             'aboveCleanBackgroundMax': f"{sum(1 for v in ws if v > max(bg))}/{len(ws)}" if bg else None,
                             'aboveAllMusicNegMax': f"{sum(1 for v in ws if v > max(bg_all_neg))}/{len(ws)}",
                             'musicThreshold': per['music']['thresholdCal'],
                             'detectedAtCalThreshold': sum(1 for r in weak if r['db'] == db and per['music']['thresholdCal'] is not None and r['scores']['music'] is not None and r['scores']['music'] >= per['music']['thresholdCal'])}
    mixed = {}
    for sc in ['mixed-wind-rain', 'mixed-rain-speech', 'mixed-wind-music']:
        ms = [r for r in test if r['scenario'] == sc]
        labels = sorted(set(g for r in ms for g in GROUPS if r['truth'][g]))
        both = sum(1 for r in ms if all(per[g]['thresholdCal'] is not None and r['scores'][g] is not None and r['scores'][g] >= per[g]['thresholdCal'] for g in labels))
        mixed[sc] = {'n': len(ms), 'labels': labels, 'bothDetected': both}
    return {'rows': {'cal': len(cal), 'test': len(test)}, 'perGroup': per, 'weakBackgroundMusic': weakByDb, 'mixed': mixed,
            'qualityRejected': {'cal': sum(1 for r in rows if r['split'] == 'calibration' and not r['qualityOk']),
                                'test': sum(1 for r in rows if r['split'] == 'test' and not r['qualityOk']),
                                'testScenarios': sorted(set(r['scenario'] for r in rows if r['split'] == 'test' and not r['qualityOk']))}}

def validate_score_file(path, labels, truth):
    lines = load_scores(path)
    idx_by_name = {name: i for i, mid, name in labels}
    group_idx = {g: [idx_by_name[l] for l in ls if l in idx_by_name] for g, ls in GROUP_LABELS.items()}
    assert all(group_idx.values())
    issues = []
    ids = [l['blindId'] for l in lines]
    if len(set(ids)) != len(ids): issues.append('duplicate-blindId')
    if set(ids) != set(truth.keys()): issues.append(f'blindId-set-mismatch {len(set(ids))} vs {len(truth)}')
    nwin = 0
    for l in lines:
        for w in l['windows']:
            if w.get('skipped'): continue
            nwin += 1
            full = w['full']
            if len(full) != 527: issues.append('full-len'); break
            if any((not isinstance(p, (int, float))) or (not math.isfinite(p)) or p < 0 or p > 1 for p in full):
                issues.append('prob-range'); break
            if sum(full) > 1.0 + 1e-4: issues.append(f'prob-sum {sum(full)}')
            for g, iis in group_idx.items():
                expect = round(max(full[i] for i in iis), 8)
                got = w['groups']['scores'].get(g)
                if got is None or abs(got - expect) > 1e-9:
                    issues.append(f'group-score-mismatch {g} {got} vs {expect}')
            if w['groups'].get('returnedEventCount') != 527 or not w['groups'].get('completeClassScores'):
                issues.append('incomplete-class-scores')
    return {'lines': len(lines), 'scoredWindows': nwin, 'issues': sorted(set(issues))[:20], 'issueCount': len(issues)}

def main():
    labels = load_labels(os.path.join(WORK, 'models', 'ced-mini-int8', 'class_labels_indices.csv'))
    assert len(labels) == 527 and [r[0] for r in labels] == list(range(527))
    names = {r[2] for r in labels}
    missing = {g: [l for l in ls if l not in names] for g, ls in GROUP_LABELS.items()}
    truth, truth_doc = load_truth()
    agg = json.load(open(AGG, encoding='utf-8'))
    agg_by_tag = {e['tag']: e for e in agg['evaluations']}

    result = {'labelCheck': {'labelCount': len(labels), 'missingGroupLabels': missing}, 'tags': {}, 'comparisons': {}}
    tags = ['zipformer-small-int8-t1-w10', 'ced-tiny-int8-t1-w10', 'ced-mini-int8-t1-w10', 'ced-small-int8-t1-w10',
            'zipformer-small-int8-t1-w5', 'ced-tiny-int8-t1-w5', 'ced-mini-int8-t1-w5', 'ced-small-int8-t1-w5',
            'zipformer-small-int8-t1-w2', 'ced-tiny-int8-t1-w2', 'ced-mini-int8-t1-w2', 'ced-small-int8-t1-w2']
    dirs = {'w10': 'main-w10', 'w5': 'main-w5', 'w2': 'main-w2'}
    for tag in tags:
        w = tag.rsplit('-', 1)[1]
        path = os.path.join(WORK, 'results', dirs[w], f'scores-{tag}.jsonl')
        v = validate_score_file(path, labels, truth)
        r5 = evaluate_file(path, truth, 'include_all')
        h48 = evaluate_file(path, truth, 'only_ok')
        result['tags'][tag] = {'validation': v, 'r5': r5, 'h48Style': h48}
        # compare r5 to aggregate
        a = agg_by_tag.get(tag)
        if a:
            diffs = []
            for g in GROUPS:
                ag = a['groups'].get(g, {})
                mine = r5['perGroup'][g]
                for k in ('apTest', 'apCal', 'testSupport', 'thresholdCal'):
                    if ag.get(k) != mine[k]:
                        diffs.append(f'{g}.{k}: agg={ag.get(k)} mine={mine[k]}')
                for k in ('tp', 'fp', 'fn', 'tn', 'unknown', 'precision', 'recall', 'threshold'):
                    if ag.get('test', {}).get(k) != mine['test'].get(k):
                        diffs.append(f'{g}.test.{k}: agg={ag["test"].get(k)} mine={mine["test"].get(k)}')
            for db, wv in r5['weakBackgroundMusic'].items():
                av = a['weakBackgroundMusic'].get(db, {})
                for k in ('n', 'musicScoreMin', 'musicScoreMax', 'cleanBackgroundMusicScoreP50', 'cleanBackgroundMusicScoreMax', 'aboveCleanBackgroundMax'):
                    if av.get(k) != wv.get(k):
                        diffs.append(f'weak[{db}].{k}: agg={av.get(k)} mine={wv.get(k)}')
            for sc, mv in r5['mixed'].items():
                av = a['mixed'].get(sc, {})
                if av.get('bothDetected') != mv['bothDetected'] or av.get('n') != mv['n']:
                    diffs.append(f'mixed[{sc}]: agg={av.get("bothDetected")}/agg_n={av.get("n")} mine={mv["bothDetected"]}/{mv["n"]}')
            result['comparisons'][tag] = diffs

    # extra: water AP at w10 without alias, and per-row water details
    result['waterNoAlias'] = {}
    for tag in [t for t in tags if t.endswith('w10')]:
        path = os.path.join(WORK, 'results', 'main-w10', f'scores-{tag}.jsonl')
        lines = load_scores(path)
        rows = []
        for l in lines:
            t = truth[l['blindId']]
            if t['split'] != 'test': continue
            no_alias = any(x == 'water' for x in t['expectedLabels'])
            rows.append((clip_groups(l)['water'], no_alias, any(x == 'stream' for x in t['expectedLabels'])))
        with_alias = average_precision_r5([r[0] for r in rows], [r[2] or r[1] for r in rows])
        result['waterNoAlias'][tag] = {'waterPosWithAlias': sum(1 for r in rows if r[2] or r[1]), 'apWithAlias': with_alias,
                                       'apWithoutAlias': average_precision_r5([r[0] for r in rows], [r[1] for r in rows])}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(result, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('wrote', OUT)
    # console summary
    print('missing group labels:', missing)
    for tag in tags:
        v = result['tags'][tag]['validation']
        print(tag, 'lines', v['lines'], 'windows', v['scoredWindows'], 'issues', v['issueCount'], v['issues'][:3])
    print('\n=== aggregate comparison diffs (r5 raw recompute vs submitted aggregate) ===')
    for tag, d in result['comparisons'].items():
        print(tag, 'DIFFS' if d else 'EXACT_MATCH', d[:12])
    print('\n=== w10 key metrics (independent r5 recompute) ===')
    for tag in tags[:4]:
        r5 = result['tags'][tag]['r5']
        print('---', tag, 'qualityRejected', r5['qualityRejected'])
        for g in GROUPS:
            x = r5['perGroup'][g]
            print(f"  {g:6s} APtest={x['apTest']} APcal={x['apCal']} sup={x['testSupport']} thr={x['thresholdCal']} test={x['test']}")
        print('  weak:', {k: (v['n'], v['aboveCleanBackgroundMax'], v['detectedAtCalThreshold'], v['aboveAllMusicNegMax']) for k, v in r5['weakBackgroundMusic'].items()})
        print('  mixed:', r5['mixed'])
    print('\n=== h48-style only_ok comparison for w10 (threshold diffs) ===')
    for tag in tags[:4]:
        h = result['tags'][tag]['h48Style']
        print('---', tag)
        for g in GROUPS:
            x = h['perGroup'][g]
            print(f"  {g:6s} thr_h48={x['thresholdCal']} APtest_h48={x['apTest']} test={x['test']}")

if __name__ == '__main__':
    main()
