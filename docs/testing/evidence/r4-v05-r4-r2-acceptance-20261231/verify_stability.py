import json, math, sys, os

path = sys.argv[1]
out_path = sys.argv[2] if len(sys.argv) > 2 else None
with open(path, encoding='utf-8') as f:
    r = json.load(f)
samples = r['samples']
analysis = r['analysis']
MIB = 1024 * 1024
issues = []
def req(cond, msg):
    if not cond:
        issues.append(msg)

req(r.get('schema') == 'h05-r3.stability.v1', 'schema')
req(r['completedIterations'] == len(samples), 'completedIterations != samples length')
req(r['validInferences'] == len(samples) and r['invalidScoreIterations'] == 0, 'valid/invalid counts')
req(r['allInferencesReturnedCompleteClasses'] is True, 'allInferencesReturnedCompleteClasses')
req(len(samples) > 0, 'no samples')
for i, s in enumerate(samples, 1):
    if s['iteration'] != i: issues.append('iteration numbering at ' + str(i)); break
bad = {'valid': 0, 'returned': 0, 'complete': 0, 'unknown': 0, 'scores': 0, 'rtf': 0, 'error': 0, 'atMs': 0}
dur = r['settings']['referenceDurationSeconds']
for s in samples:
    if s['valid'] is not True: bad['valid'] += 1
    if s['returnedEventCount'] != 527: bad['returned'] += 1
    if s['completeClassScores'] is not True: bad['complete'] += 1
    if s.get('unknownScoreGroups'): bad['unknown'] += 1
    if s.get('errorCode') is not None: bad['error'] += 1
    if not all(isinstance(s['scores'].get(g), (int, float)) and math.isfinite(s['scores'][g]) and 0 <= s['scores'][g] <= 1 for g in ('wind', 'rain', 'water', 'speech', 'music', 'other')): bad['scores'] += 1
    if abs(s['rtf'] - round(s['computeMs'] / 1000.0 / dur, 7)) > 2e-7: bad['rtf'] += 1
    if not (0 <= s['atMs'] <= r['elapsedMs'] + 5000): bad['atMs'] += 1
req(bad == {'valid': 0, 'returned': 0, 'complete': 0, 'unknown': 0, 'scores': 0, 'rtf': 0, 'error': 0, 'atMs': 0}, 'sample bad counts: ' + json.dumps(bad))

rss = [s['rssBytes'] for s in samples]
n = len(rss)
def slope(vals):
    m = len(vals)
    if m < 2: return None
    mx = (m - 1) / 2
    my = sum(vals) / m
    num = sum((i - mx) * (v - my) for i, v in enumerate(vals))
    den = sum((i - mx) ** 2 for i in range(m))
    return num / den
recomputed = {
    'sampleCount': n,
    'firstRssBytes': rss[0],
    'lastRssBytes': rss[-1],
    'minRssBytes': min(rss),
    'maxRssBytes': max(rss),
    'meanRssBytes': round(sum(rss) / n),
    'fullNetGrowthBytes': rss[-1] - rss[0],
    'fullSlopeBytesPerCall': slope(rss),
}
for k, v in recomputed.items():
    if isinstance(v, float):
        if abs(analysis[k] - v) > 1e-6: issues.append('analysis mismatch ' + k)
    elif analysis[k] != v:
        issues.append('analysis mismatch ' + k + ' ' + str(analysis[k]) + ' vs ' + str(v))
tail_count = min(500, max(20, int(n * 0.25))) if n >= 20 else n
tail = rss[-tail_count:]
tail_mean = sum(tail) / tail_count
tolerance = max(8 * MIB, int(tail_mean * 0.01))
slope_tol = max(1024, int(tail_mean * 0.00001))
plateau = tail_count >= 20 and abs(tail[-1] - tail[0]) <= tolerance and abs(slope(tail)) <= slope_tol
req(analysis['tailWindow']['count'] == tail_count, 'tail count')
req(analysis['tailWindow']['netGrowthBytes'] == tail[-1] - tail[0], 'tail net growth')
req(abs(analysis['tailWindow']['slopeBytesPerCall'] - slope(tail)) < 1e-6, 'tail slope')
req(analysis['plateauDetected'] == plateau, 'plateau flag')
req(analysis['plateauCriteria']['toleranceBytes'] == tolerance and analysis['plateauCriteria']['slopeToleranceBytesPerCall'] == slope_tol, 'plateau criteria')

# JSONL consistency
samples_path = os.path.join(os.path.dirname(path), r['samplesFile'])
with open(samples_path, encoding='utf-8') as f:
    lines = [line for line in f.read().splitlines() if line.strip()]
req(len(lines) == len(samples), 'samplesFile line count')
if lines:
    first = json.loads(lines[0]); last = json.loads(lines[-1])
    req(first['iteration'] == 1 and last['iteration'] == len(samples), 'jsonl first/last iteration')
    req(first['rssBytes'] == samples[0]['rssBytes'] and last['rssBytes'] == samples[-1]['rssBytes'], 'jsonl rss endpoints')

guard = r['resourceGuard']
req(guard['maxRssExceeded'] == (r['stopReason'] == 'max-rss-exceeded'), 'maxRssExceeded flag')
req(guard['processMaxRssBytes'] % 1024 == 0, 'processMaxRssBytes not KB*1024')
req(guard['processMaxRssBytes'] >= max(rss), 'processMaxRssBytes < sampled max')
req(r['modelLabelCount'] == 527 and r['settings']['threads'] == 1, 'modelLabelCount/threads')
req(len(set(r['settings'].keys())) >= 8, 'settings')

summary = {
    'file': os.path.basename(path),
    'stopReason': r['stopReason'],
    'completedIterations': r['completedIterations'],
    'validInferences': r['validInferences'],
    'invalidScoreIterations': r['invalidScoreIterations'],
    'elapsedMs': r['elapsedMs'],
    'settings': {k: r['settings'][k] for k in ('iterationsRequested', 'maxHours', 'intervalMs', 'threads', 'maxRssMb', 'maxRssBytes', 'referenceRowId', 'referenceDurationSeconds')},
    'status': r['status'],
    'environment': r['environment'],
    'sampleBadCounts': bad,
    'analysis': analysis,
    'fullNetGrowthMiB': round((rss[-1] - rss[0]) / MIB, 2),
    'fullSlopeBytesPerCall': round(analysis['fullSlopeBytesPerCall'], 1),
    'tailNetGrowthMiB': round(analysis['tailWindow']['netGrowthBytes'] / MIB, 2),
    'resourceGuard': guard,
    'samplesFileLines': len(lines),
    'top1First': samples[0]['top1'],
    'top1Last': samples[-1]['top1'],
    'scoreSumFirstLast': [samples[0]['scoreSum'], samples[-1]['scoreSum']],
    'computeMsP50Approx': sorted(s['computeMs'] for s in samples)[len(samples) // 2],
    'computeMsMax': max(s['computeMs'] for s in samples),
    'issues': issues,
}
if out_path:
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)
print(json.dumps(summary, ensure_ascii=False, indent=2))
sys.exit(1 if issues else 0)
