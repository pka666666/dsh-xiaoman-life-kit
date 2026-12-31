#!/usr/bin/env python3
"""Independent recomputation for R4-VH05-R5-R2 (written from scratch by the independent reviewer).

Reads the developer's local raw score files, blind manifest, truth and audio,
validates them from first principles, recomputes every reported metric using the
PR #48-aligned rules, and compares with the candidate aggregate JSON.

No candidate Node/Python evaluator code is imported or executed.
"""
import json, hashlib, math, os, sys, csv
from collections import Counter, defaultdict
from decimal import Decimal, ROUND_HALF_UP

# Local machine paths are injected via environment variables (sanitized upload).
#   H05_WORK          = fresh R4-H05-R5-R2 work dir (results/, data/, aggregate-v2.json)
#   H05_OLD_WORK      = old R5 work dir (data/blind-audio, models, old results/)
#   H05_CAND_WORKTREE = checkout of candidate a8f86219a4c9a31839b541a5dac46c6b242206c7
for _v in ("H05_WORK", "H05_OLD_WORK", "H05_CAND_WORKTREE"):
    if not os.environ.get(_v):
        raise SystemExit("missing env " + _v)
WORK = os.environ["H05_WORK"]
OLD = os.environ["H05_OLD_WORK"]
DATA = os.path.join(OLD, "data")
MODELS = os.path.join(OLD, "models")
CAND = os.environ["H05_CAND_WORKTREE"]

GROUPS = ["wind", "rain", "water", "speech", "music", "other"]
GROUP_LABELS = {
    "wind": ["Wind", "Wind noise (microphone)", "Rustling leaves"],
    "rain": ["Rain", "Raindrop", "Rain on surface"],
    "water": ["Water", "Stream", "Waterfall", "Ocean", "Waves, surf", "Gurgling", "Trickle, dribble", "Liquid"],
    "speech": ["Speech", "Conversation", "Narration, monologue", "Male speech, man speaking", "Female speech, woman speaking", "Child speech, kid speaking"],
    "music": ["Music", "Background music", "Song", "Soundtrack music", "Musical instrument", "Piano", "Guitar", "Pop music", "Rock music", "Classical music"],
    "other": ["Typing", "Footsteps", "Walk, footsteps", "Door", "Knock", "Engine", "Mechanical fan", "Clapping", "Applause"],
}
CANDIDATES = ["zipformer-small-int8", "ced-tiny-int8", "ced-mini-int8", "ced-small-int8"]
RATE = 16000
PREC_FLOOR = 0.90
TAGS = [(c, 1, w) for w in (10, 5, 2) for c in CANDIDATES]


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def rnd(x, n):
    if x is None:
        return None
    d = Decimal.from_float(float(x)).quantize(Decimal(1).scaleb(-n), rounding=ROUND_HALF_UP)
    return float(d)


def windows_for(total, win_sec):
    size = int(round(win_sec * RATE))
    hop = size // 2
    if total <= size:
        return [{"start": 0, "end": total, "partial": total < size, "tailOverlap": False}]
    out = []
    s = 0
    while s + size <= total:
        out.append({"start": s, "end": s + size, "partial": False, "tailOverlap": False})
        s += hop
    if out[-1]["end"] < total:
        out.append({"start": total - size, "end": total, "partial": False, "tailOverlap": True})
    return out


def load_json(path):
    with open(path, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def load_manifest():
    man = load_json(os.path.join(DATA, "blind-synthetic-control.json"))
    assert set(man.keys()) == {"schema", "note", "rows"}, man.keys()
    assert man["schema"] == "h05-r5.blind-input.v1"
    rows = man["rows"]
    assert len(rows) == 126
    ids = set()
    mismatches = 0
    missing = 0
    for r in rows:
        assert set(r.keys()) == {"blindId", "file", "sha256", "durationMs"}, r.keys()
        assert r["blindId"] not in ids
        ids.add(r["blindId"])
        assert len(r["sha256"]) == 64 and r["sha256"] == r["sha256"].lower()
        if not os.path.exists(r["file"]):
            missing += 1
            continue
        if sha(r["file"]) != r["sha256"]:
            mismatches += 1
    return man, {"rows": len(rows), "uniqueIds": len(ids), "audioMissing": missing,
                 "audioShaMismatches": mismatches, "audioShaVerified": len(rows) - missing - mismatches,
                 "manifestSha256": sha(os.path.join(DATA, "blind-synthetic-control.json"))}


def load_truth():
    t = load_json(os.path.join(DATA, "truth-synthetic-control.LOCAL-ONLY.json"))
    assert t["schema"]
    rows = t["rows"]
    assert len(rows) == 126
    by = {}
    for r in rows:
        assert r["blindId"] not in by
        by[r["blindId"]] = r
    return by, {"truthSha256": sha(os.path.join(DATA, "truth-synthetic-control.LOCAL-ONLY.json")),
                "splits": dict(Counter(r["split"] for r in rows)),
                "scenarios": dict(Counter(r["scenario"] for r in rows)),
                "labels": dict(Counter(l for r in rows for l in r["expectedLabels"]))}


def load_labels():
    p = os.path.join(MODELS, "ced-mini-int8", "class_labels_indices.csv")
    lines = open(p, encoding="utf-8-sig").read().strip().splitlines()
    assert len(lines) == 528, len(lines)
    names = []
    for i, line in enumerate(lines[1:]):
        parts = line.split(",", 2)
        assert int(parts[0]) == i
        names.append(parts[2].strip().strip('"'))
    idx = {g: [i for i, n in enumerate(names) if n in set(GROUP_LABELS[g])] for g in GROUPS}
    assert all(idx[g] for g in GROUPS)
    return idx, sha(p)


def load_scores(scores_dir, candidate, threads, window_sec, truth, manifest_by_id, gidx, stats):
    tag = f"{candidate}-t{threads}-w{window_sec}"
    p = os.path.join(scores_dir, f"scores-{tag}.jsonl")
    raw = open(p, "rb").read()
    text = raw.decode("utf-8").lstrip("\ufeff")
    lines = [json.loads(x) for x in text.splitlines() if x.strip()]
    assert len(lines) == 126, (tag, len(lines))
    seen = set()
    out = {}
    stats["files"] += 1
    stats["rows"] += len(lines)
    for ln in lines:
        bid = ln["blindId"]
        assert bid not in seen, (tag, "dup", bid)
        seen.add(bid)
        assert ln["candidate"] == candidate and ln["threads"] == threads and ln["windowSeconds"] == window_sec, (tag, bid, "meta")
        assert bid in truth and bid in manifest_by_id
        stats["metadataOk"] += 1
        sc = ln["sampleCount"]
        m = manifest_by_id[bid]
        assert abs(sc - m["durationMs"] * RATE / 1000.0) <= 16 + 1e-9, (tag, bid, "duration")
        stats["sampleMaxDevMs"] = max(stats["sampleMaxDevMs"], abs(sc - m["durationMs"] * RATE / 1000.0) / 16.0)
        q = ln["quality"]
        assert isinstance(q["ok"], bool) and isinstance(q["reasons"], list)
        assert q["ok"] == (len(q["reasons"]) == 0)
        assert abs(q["durationSeconds"] - sc / RATE) <= 0.002
        assert ln["rss"] > 0
        plan = windows_for(sc, window_sec)
        assert len(ln["windows"]) == len(plan), (tag, bid, "winplan", len(ln["windows"]), len(plan))
        per = {}
        for wi, (w, ew) in enumerate(zip(ln["windows"], plan)):
            assert "skipped" not in w or not w["skipped"]
            assert w["start"] == ew["start"] and w["end"] == ew["end"]
            assert bool(w.get("partial")) == ew["partial"] and bool(w.get("tailOverlap")) == ew["tailOverlap"]
            assert w["computeMs"] > 0
            full = w["full"]
            assert len(full) == 527
            assert all(isinstance(v, (int, float)) and math.isfinite(v) and 0 <= v <= 1 for v in full)
            stats["fullEntries"] += 527
            assert w["groups"]["returnedEventCount"] == 527 and w["groups"]["completeClassScores"] is True and w["groups"]["topKTruncated"] is False
            for g in GROUPS:
                exp = round(max(full[i] for i in gidx[g]), 8)
                got = w["groups"]["scores"][g]
                assert isinstance(got, (int, float)) and 0 <= got <= 1
                err = abs(exp - got)
                stats["groupMapMaxErr"] = max(stats["groupMapMaxErr"], err)
                assert err <= 2e-8, (tag, bid, g, exp, got)
            dur = (w["end"] - w["start"]) / RATE
            rtf = w["computeMs"] / 1000.0 / dur
            if "rtf" in w and w["rtf"] is not None:
                stats["rtfMaxErr"] = max(stats["rtfMaxErr"], abs(rtf - w["rtf"]))
            if ew["partial"]:
                stats["partialWindows"] += 1
            stats["windows"] += 1
            per[wi] = {"w": w, "rtf": rtf}
        # clip-level group score = max over computed windows (candidate protocol)
        scores = {g: max(per[i]["w"]["groups"]["scores"][g] for i in per) for g in GROUPS}
        exp_labels = set("water" if l == "stream" else l for l in truth[bid]["expectedLabels"])
        truth_vec = {g: (g in exp_labels) for g in GROUPS}
        out[bid] = {
            "blindId": bid, "split": truth[bid]["split"], "scenario": truth[bid]["scenario"],
            "db": truth[bid].get("musicToBackgroundDb"), "qualityOk": q["ok"] is True,
            "truth": truth_vec, "scores": scores,
            "rss": ln["rss"], "rssAfterGc": ln.get("rssAfterGc"),
            "windows": per, "sampleCount": sc,
        }
    assert seen == set(truth.keys()), (tag, "id set")
    return tag, out, hashlib.sha256(raw).hexdigest()


def tie_ap(pairs):
    pairs = [(s, y) for s, y in pairs if s is not None and math.isfinite(s)]
    pos = sum(1 for _, y in pairs if y)
    if pos == 0 or not pairs:
        return None
    pairs.sort(key=lambda x: -x[0])
    tp = fp = 0
    prev_tp = 0
    ap = 0.0
    i = 0
    while i < len(pairs):
        s = pairs[i][0]
        while i < len(pairs) and pairs[i][0] == s:
            if pairs[i][1]:
                tp += 1
            else:
                fp += 1
            i += 1
        prec = tp / (tp + fp)
        rec = tp / pos
        ap += (rec - prev_tp / pos) * prec
        prev_tp = tp
    return round(ap, 6)


def calibrate(rows, g):
    pos = sum(1 for r in rows if r["truth"][g])
    neg = len(rows) - pos
    obs = [r for r in rows if r["scores"][g] is not None and math.isfinite(r["scores"][g])]
    if pos < 3 or neg < 6:
        return None, {"reason": "insufficient-calibration-support", "positives": pos, "negatives": neg}
    cands = sorted(set(r["scores"][g] for r in obs)) + [1.000001]
    best = None
    for t in cands:
        tp = fp = fn = 0
        for r in rows:
            pred = r["scores"][g] is not None and math.isfinite(r["scores"][g]) and r["scores"][g] >= t
            y = r["truth"][g]
            if pred and y:
                tp += 1
            elif pred:
                fp += 1
            elif y:
                fn += 1
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        if prec >= PREC_FLOOR and tp > 0:
            if best is None or rec > best[1] or (rec == best[1] and t < best[0]):
                best = (t, rec, prec, tp, fp, fn)
    if best is None:
        return None, {"reason": "no-threshold-meets-exploratory-calibration-precision-floor",
                      "positives": pos, "negatives": neg}
    t = round(best[0], 8)
    return t, {"positives": pos, "negatives": neg, "threshold": t,
               "calibrationPrecision": rnd(best[2], 4), "calibrationRecall": rnd(best[1], 4),
               "calibrationTp": best[3], "calibrationFp": best[4], "calibrationFn": best[5]}


def confusion(rows, g, t):
    tp = fp = fn = tn = unk = 0
    usable = isinstance(t, (int, float)) and math.isfinite(t)
    for r in rows:
        s = r["scores"][g]
        if s is None or not math.isfinite(s):
            unk += 1
            if r["truth"][g]:
                fn += 1
            else:
                tn += 1
            continue
        pred = usable and s >= t
        y = r["truth"][g]
        if pred and y:
            tp += 1
        elif pred:
            fp += 1
        elif y:
            fn += 1
        else:
            tn += 1
    prec = rnd(tp / (tp + fp), 4) if tp + fp else None
    rec = rnd(tp / (tp + fn), 4) if tp + fn else None
    f1 = rnd(2 * prec * rec / (prec + rec), 4) if (prec is not None and rec is not None and prec + rec > 0) else (None if rec is None else 0)
    return {"threshold": t if usable else None, "predictedPositive": tp + fp, "tp": tp, "fp": fp,
            "fn": fn, "tn": tn, "unknown": unk, "precision": prec, "recall": rec, "f1": f1}


def percentile_ceil(vals, frac):
    if not vals:
        return None
    s = sorted(vals)
    i = min(len(s) - 1, max(0, math.ceil(frac * len(s)) - 1))
    return round(s[i], 3)


def evaluate(tag, rows):
    cal_ok = [r for r in rows.values() if r["split"] == "calibration" and r["qualityOk"]]
    test_ok = [r for r in rows.values() if r["split"] == "test" and r["qualityOk"]]
    cal_rej = [r for r in rows.values() if r["split"] == "calibration" and not r["qualityOk"]]
    test_rej = [r for r in rows.values() if r["split"] == "test" and not r["qualityOk"]]
    groups = {}
    for g in GROUPS:
        t, cal = calibrate(cal_ok, g)
        groups[g] = {
            "apTest": tie_ap([(r["scores"][g], r["truth"][g]) for r in test_ok]),
            "apCal": tie_ap([(r["scores"][g], r["truth"][g]) for r in cal_ok]),
            "testSupport": sum(1 for r in test_ok if r["truth"][g]),
            "calibrationSupport": sum(1 for r in cal_ok if r["truth"][g]),
            "thresholdCal": t, "calibration": cal, "test": confusion(test_ok, g, t),
        }
    # weak music
    weak_rows = [r for r in rows.values() if r["split"] == "test" and r["scenario"] == "weak-background-music"]
    clean_bg = [r["scores"]["music"] for r in test_ok if r["scenario"] in ("wind-synthetic", "rain-synthetic")]
    clean_bg_max = max(clean_bg) if clean_bg else None
    all_music_neg = [r["scores"]["music"] for r in rows.values() if r["split"] == "test" and not r["truth"]["music"]]
    all_neg_max = max(all_music_neg) if all_music_neg else None
    ok_neg = [r["scores"]["music"] for r in test_ok if not r["truth"]["music"]]
    ok_neg_max = max(ok_neg) if ok_neg else None
    mt = groups["music"]["thresholdCal"]
    weak_by_db = {}
    total_det = 0
    for db in sorted(set(r["db"] for r in weak_rows), key=lambda x: -x):
        ws = [r for r in weak_rows if r["db"] == db]
        ok = [r for r in ws if r["qualityOk"]]
        obs = [r for r in ok if r["scores"]["music"] is not None and math.isfinite(r["scores"]["music"])]
        det = 0
        for r in obs:
            if isinstance(mt, (int, float)) and r["scores"]["music"] >= mt:
                det += 1
        total_det += det
        sc = [r["scores"]["music"] for r in obs]
        weak_by_db[str(db)] = {
            "n": len(ws), "qualityOk": len(ok), "detectedAtCalThreshold": det,
            "missed": len(ws) - det,
            "aboveCleanBackgroundMax": f"{sum(1 for v in sc if v > clean_bg_max)}/{len(ws)}",
            "aboveAllTestMusicNegativeMax": f"{sum(1 for v in sc if v > all_neg_max)}/{len(ws)}",
            "musicScoreMin": round(min(sc), 6) if sc else None,
            # Descriptive only (candidate pct(): sorted[floor(0.5*n)]); never used for thresholds/decisions.
            "musicScoreMedian": round(sorted(sc)[min(len(sc) - 1, int(0.5 * len(sc)))], 3) if sc else None,
            "musicScoreMax": round(max(sc), 6) if sc else None,
        }
    mixed = {}
    for sc in ["mixed-wind-rain", "mixed-rain-speech", "mixed-wind-music"]:
        ms = [r for r in rows.values() if r["split"] == "test" and r["scenario"] == sc]
        labels = sorted(set(g for r in ms for g in GROUPS if r["truth"][g]))
        missing = [g for g in labels if not isinstance(groups[g]["thresholdCal"], (int, float))]
        both = 0
        for r in ms:
            if not r["qualityOk"]:
                continue
            if all(isinstance(groups[g]["thresholdCal"], (int, float)) and r["scores"][g] >= groups[g]["thresholdCal"] for g in labels):
                both += 1
        mixed[sc] = {"n": len(ms), "qualityOk": sum(1 for r in ms if r["qualityOk"]), "labels": labels,
                     "bothDetected": both, "structurallyUndetectable": bool(missing), "missingThresholdGroups": missing}
    all_w = [wp for r in rows.values() for wp in r["windows"].values()]
    cm = [wp["w"]["computeMs"] for wp in all_w]
    rtfs = [wp["rtf"] for wp in all_w]
    rss = [r["rss"] for r in rows.values()]
    gc = [r["rssAfterGc"] for r in rows.values() if isinstance(r["rssAfterGc"], (int, float))]
    mib = 1048576
    def slope(a):
        return round((a[-1] - a[0]) / (len(a) - 1) / 1024, 1) if len(a) > 1 else None
    return {
        "tag": tag,
        "rows": {"total": len(rows), "cal": len(cal_ok) + len(cal_rej), "test": len(test_ok) + len(test_rej),
                 "calQualityOk": len(cal_ok), "testQualityOk": len(test_ok),
                 "calQualityRejected": len(cal_rej), "testQualityRejected": len(test_rej),
                 "testQualityRejectedScenarios": sorted(set(r["scenario"] for r in test_rej))},
        "groups": groups,
        "computeMs": {"n": len(cm), "p50": percentile_ceil(cm, 0.5), "p95": percentile_ceil(cm, 0.95)},
        "rtf": {"n": len(rtfs), "p50": percentile_ceil(rtfs, 0.5), "p95": percentile_ceil(rtfs, 0.95),
                "min": round(min(rtfs), 7), "max": round(max(rtfs), 7), "partialWindows": sum(1 for wp in all_w if wp["w"].get("partial"))},
        "rssMiB": {"first": rnd(rss[0] / mib, 1), "last": rnd(rss[-1] / mib, 1),
                   "min": rnd(min(rss) / mib, 1), "max": rnd(max(rss) / mib, 1),
                   "slopeKiBPerRow": slope(rss), "gcFirst": rnd(gc[0] / mib, 1) if gc else None,
                   "gcLast": rnd(gc[-1] / mib, 1) if gc else None, "gcSlopeKiBPerRow": slope(gc)},
        "weakBackgroundMusic": {
            "cleanBackgroundN": len(clean_bg), "cleanBackgroundMax": round(clean_bg_max, 6) if clean_bg_max is not None else None,
            "allTestMusicNegativeN": len(all_music_neg), "allTestMusicNegativeMax": round(all_neg_max, 6) if all_neg_max is not None else None,
            "qualityOkTestMusicNegativeN": len(ok_neg), "qualityOkTestMusicNegativeMax": round(ok_neg_max, 6) if ok_neg_max is not None else None,
            "byDb": weak_by_db,
            "totals": {"n": len(weak_rows), "qualityOk": sum(1 for r in weak_rows if r["qualityOk"]),
                       "detectedAtCalThreshold": total_det, "missed": len(weak_rows) - total_det},
        },
        "mixed": mixed,
    }, {"cal_ok": len(cal_ok), "test_ok": len(test_ok), "test_support": {g: groups[g]["testSupport"] for g in GROUPS},
        "cal_support": {g: groups[g]["calibrationSupport"] for g in GROUPS}, "test_rej": len(test_rej)}


def main():
    manifest, mstats = load_manifest()
    truth, tstats = load_truth()
    gidx, labels_sha = load_labels()
    manifest_by = {r["blindId"]: r for r in manifest["rows"]}
    print("MANIFEST", json.dumps(mstats, ensure_ascii=False))
    print("TRUTH", json.dumps(tstats, ensure_ascii=False))
    print("LABELS_SHA", labels_sha)

    dirs = {
        10: os.path.join(WORK, "results", "main-w10"),
        5: os.path.join(WORK, "results", "main-w5"),
        2: os.path.join(WORK, "results", "main-w2"),
    }
    stats = {"files": 0, "rows": 0, "metadataOk": 0, "sampleMaxDevMs": 0.0, "fullEntries": 0,
             "groupMapMaxErr": 0.0, "rtfMaxErr": 0.0, "partialWindows": 0, "windows": 0}
    evals = {}
    raw_scores = {}
    file_hashes = {}
    for c, t, w in TAGS:
        tag, rows, h = load_scores(dirs[w], c, t, w, truth, manifest_by, gidx, stats)
        raw_scores[tag] = {bid: {g: r["scores"][g] for g in GROUPS} for bid, r in rows.items()}
        file_hashes[tag] = h
        res, extra = evaluate(tag, rows)
        res["_extra"] = extra
        res["_rows_obj"] = rows
        evals[tag] = res
    print("STRICT", json.dumps(stats))

    # compare with candidate aggregate
    agg = load_json(os.path.join(CAND, "docs", "testing", "evidence", "r4-h05-r5-r2-recompute-20261231", "synthetic-control-aggregate.json"))
    agg2 = load_json(os.path.join(CAND, "docs", "testing", "evidence", "r4-h05-r5-acoustic-compare-20261231", "synthetic-control-aggregate.json"))
    print("AGG_IDENTICAL_COPIES", agg == agg2, "schema", agg.get("schema"), "nevals", len(agg["evaluations"]))
    agg_by = {e["tag"]: e for e in agg["evaluations"]}
    mismatches = []
    maxdiffs = defaultdict(float)
    for tag, e in evals.items():
        a = agg_by.get(tag)
        if not a:
            mismatches.append((tag, "missing in aggregate"))
            continue
        # rows
        for k in ["total", "cal", "test", "calQualityOk", "testQualityOk", "calQualityRejected", "testQualityRejected"]:
            if a["rows"][k] != e["rows"][k]:
                mismatches.append((tag, "rows." + k, a["rows"][k], e["rows"][k]))
        if a["rows"]["testQualityRejectedScenarios"] != e["rows"]["testQualityRejectedScenarios"]:
            mismatches.append((tag, "scenarios"))
        for g in GROUPS:
            ag = a["groups"][g]
            eg = e["groups"][g]
            for k in ["apTest", "apCal", "testSupport", "calibrationSupport", "thresholdCal"]:
                av, ev = ag.get(k), eg.get(k)
                if isinstance(av, (int, float)) and isinstance(ev, (int, float)):
                    d = abs(av - ev)
                    maxdiffs["groups." + k] = max(maxdiffs["groups." + k], d)
                    if d > 1e-9:
                        mismatches.append((tag, g + "." + k, av, ev))
                elif av != ev:
                    mismatches.append((tag, g + "." + k, av, ev))
            for k in ["tp", "fp", "fn", "tn", "unknown", "predictedPositive"]:
                if ag["test"][k] != eg["test"][k]:
                    mismatches.append((tag, g + ".test." + k, ag["test"][k], eg["test"][k]))
            for k in ["precision", "recall", "f1"]:
                av, ev = ag["test"][k], eg["test"][k]
                if av is None or ev is None:
                    if av != ev:
                        mismatches.append((tag, g + ".test." + k, av, ev))
                elif abs(av - ev) > 1e-9:
                    mismatches.append((tag, g + ".test." + k, av, ev))
            for k in ["calibrationPrecision", "calibrationRecall"]:
                av = ag["calibration"].get(k)
                ev = eg["calibration"].get(k)
                if av is not None and ev is not None and abs(av - ev) > 1e-9:
                    mismatches.append((tag, g + ".cal." + k, av, ev))
        # resources
        for k in ["p50", "p95"]:
            if abs(a["computeMs"][k] - e["computeMs"][k]) > 1e-9:
                mismatches.append((tag, "computeMs." + k, a["computeMs"][k], e["computeMs"][k]))
            if abs(a["rtf"][k] - e["rtf"][k]) > 1e-9:
                mismatches.append((tag, "rtf." + k, a["rtf"][k], e["rtf"][k]))
        for k in ["min", "max"]:
            if abs(a["rtf"][k] - e["rtf"][k]) > 1e-6:
                mismatches.append((tag, "rtf." + k, a["rtf"][k], e["rtf"][k]))
        if a["rtf"]["n"] != e["rtf"]["n"] or a["rtf"]["partialWindowCount"] != e["rtf"]["partialWindows"]:
            mismatches.append((tag, "rtf counts", a["rtf"]["n"], e["rtf"]["n"]))
        for k in ["first", "last", "min", "max", "slopeKiBPerRow", "gcFirst", "gcLast", "gcSlopeKiBPerRow"]:
            av, ev = a["rssMiB"].get(k), e["rssMiB"].get(k)
            if av is None or ev is None:
                if av != ev:
                    mismatches.append((tag, "rss." + k, av, ev))
            elif abs(av - ev) > 1e-6:
                mismatches.append((tag, "rss." + k, av, ev))
        # weak
        aw, ew = a["weakBackgroundMusic"], e["weakBackgroundMusic"]
        for k in ["cleanBackgroundN", "cleanBackgroundMax", "allTestMusicNegativeN", "allTestMusicNegativeMax"]:
            av, ev = aw.get(k), ew.get(k)
            if isinstance(av, (int, float)) and isinstance(ev, (int, float)):
                if abs(av - ev) > 1e-6:
                    mismatches.append((tag, "weak." + k, av, ev))
            elif av != ev:
                mismatches.append((tag, "weak." + k, av, ev))
        for db in ew["byDb"]:
            for k in ["n", "qualityOk", "detectedAtCalThreshold", "missed", "aboveCleanBackgroundMax", "aboveAllTestMusicNegativeMax", "musicScoreMin", "musicScoreMedian", "musicScoreMax"]:
                av, ev = aw["byDb"][db].get(k), ew["byDb"][db].get(k)
                if isinstance(av, (int, float)) and isinstance(ev, (int, float)):
                    if abs(av - ev) > 1e-6:
                        mismatches.append((tag, f"weak.byDb.{db}.{k}", av, ev))
                elif av != ev:
                    mismatches.append((tag, f"weak.byDb.{db}.{k}", av, ev))
        for k in ["n", "qualityOk", "detectedAtCalThreshold", "missed"]:
            if aw["totals"][k] != ew["totals"][k]:
                mismatches.append((tag, "weak.totals." + k, aw["totals"][k], ew["totals"][k]))
        # mixed
        for sc in e["mixed"]:
            if a["mixed"][sc]["bothDetected"] != e["mixed"][sc]["bothDetected"]:
                mismatches.append((tag, "mixed." + sc, a["mixed"][sc]["bothDetected"], e["mixed"][sc]["bothDetected"]))
            if a["mixed"][sc].get("qualityOk") != e["mixed"][sc].get("qualityOk"):
                mismatches.append((tag, "mixed.qualityOk." + sc, a["mixed"][sc].get("qualityOk"), e["mixed"][sc].get("qualityOk")))
            if a["mixed"][sc]["structurallyUndetectable"] != e["mixed"][sc]["structurallyUndetectable"]:
                mismatches.append((tag, "mixed.struct." + sc))
            if sorted(a["mixed"][sc].get("missingThresholdGroups", [])) != sorted(e["mixed"][sc]["missingThresholdGroups"]):
                mismatches.append((tag, "mixed.missing." + sc, a["mixed"][sc].get("missingThresholdGroups"), e["mixed"][sc]["missingThresholdGroups"]))
    print("AGG_MISMATCH_COUNT", len(mismatches))
    for m in mismatches[:30]:
        print("  MISMATCH", m)
    print("MAXDIFFS", json.dumps({k: round(v, 10) for k, v in maxdiffs.items()}))

    # cross-window/thread comparisons
    # 1) threads t2/t4 vs t1 raw score bit-equality and metric consistency
    t24_dir = os.path.join(WORK, "results", "main-w10-t24")
    thread_info = {}
    for c in ["zipformer-small-int8", "ced-mini-int8", "ced-small-int8"]:
        base = evals[f"{c}-t1-w10"]
        for t in (2, 4):
            tag, rows, h = load_scores(t24_dir, c, t, 10, truth, manifest_by, gidx, dict(stats))
            res, _ = evaluate(tag, rows)
            maxdiff = 0.0
            fulldiff = 0.0
            exact = True
            for bid, r in rows.items():
                for g in GROUPS:
                    d = abs(r["scores"][g] - base["_rows_obj"][bid]["scores"][g])
                    maxdiff = max(maxdiff, d)
                    if d != 0:
                        exact = False
                # per-window 527-class full vector max abs diff
                bw = base["_rows_obj"][bid]["windows"]
                rw = r["windows"]
                for wi in rw:
                    for a_, b_ in zip(rw[wi]["w"]["full"], bw[wi]["w"]["full"]):
                        dd = abs(a_ - b_)
                        if dd > fulldiff:
                            fulldiff = dd
            same_metrics = all(res["groups"][g]["thresholdCal"] == base["groups"][g]["thresholdCal"] and
                               res["groups"][g]["apTest"] == base["groups"][g]["apTest"] and
                               res["groups"][g]["test"] == base["groups"][g]["test"] for g in GROUPS)
            thread_info[f"{c}-t{t}-w10"] = {"rawScoresBitEqual": exact, "maxGroupScoreAbsDiff": maxdiff,
                                            "maxFullScoreAbsDiff": fulldiff,
                                            "metricsDecisionsEqual": same_metrics}
    print("THREADS", json.dumps(thread_info, ensure_ascii=False))

    # 2) old c5dca84 full scores vs fresh (w10, w5 same; w2 old 1000 windows subset)
    old_dirs = {10: os.path.join(OLD, "results", "main-w10"), 5: os.path.join(OLD, "results", "main-w5"), 2: os.path.join(OLD, "results", "main-w2")}
    old_info = {}
    for w in (10, 5, 2):
        for c in CANDIDATES:
            tag = f"{c}-t1-w{w}"
            op = os.path.join(old_dirs[w], f"scores-{tag}.jsonl")
            if not os.path.exists(op):
                continue
            old_lines = [json.loads(x) for x in open(op, encoding="utf-8") if x.strip()]
            old_by = {x["blindId"]: x for x in old_lines}
            # fresh rows are in evals[tag]["_rows_obj"] but need raw full arrays; re-read fresh file
            fp = os.path.join(dirs[w], f"scores-{tag}.jsonl")
            fresh_by = {x["blindId"]: x for x in (json.loads(y) for y in open(fp, encoding="utf-8") if y.strip())}
            same = 0; diff = 0; old_win_total = 0; old_skip = 0; old_rows_with_skip = 0; old_zero_rows = 0
            fresh_extra_full = 0
            for bid, ol in old_by.items():
                fl = fresh_by[bid]
                fmap = {(x["start"], x["end"]): x for x in fl["windows"]}
                old_wins = [x for x in ol["windows"] if not x.get("skipped")]
                sk = sum(1 for x in ol["windows"] if x.get("skipped"))
                old_win_total += len(old_wins); old_skip += sk
                if sk: old_rows_with_skip += 1
                if len(old_wins) == 0: old_zero_rows += 1
                for ow in old_wins:
                    fw = fmap.get((ow["start"], ow["end"]))
                    if fw and fw["full"] == ow["full"]:
                        same += 1
                    else:
                        diff += 1
                # count fresh windows not in old
                old_keys = {(x["start"], x["end"]) for x in old_wins}
                fresh_extra_full += sum(1 for x in fl["windows"] if (x["start"], x["end"]) not in old_keys)
            old_info[tag] = {"oldRows": len(old_by), "oldWindowsScored": old_win_total, "oldSkippedWindows": old_skip,
                             "oldRowsWithSkipped": old_rows_with_skip, "oldZeroWindowRows": old_zero_rows,
                             "matchedOldWindowsFullEqual": same, "mismatched": diff,
                             "freshAdditionalWindows": fresh_extra_full,
                             "freshTotalWindows": sum(len(x["windows"]) for x in fresh_by.values())}
    print("OLD_VS_FRESH", json.dumps(old_info, ensure_ascii=False, indent=1))

    # report summary table (w10) and all evals summary
    print("\n=== INDEPENDENT RECOMPUTE SUMMARY (w10) ===")
    for c in CANDIDATES:
        e = evals[f"{c}-t1-w10"]
        print(c, "rows", e["rows"], "rtf", e["rtf"], "rss", e["rssMiB"])
        for g in GROUPS:
            x = e["groups"][g]
            print("  ", g, "apTest", x["apTest"], "thr", x["thresholdCal"], "test", x["test"])
    print("\n=== WEAK/MIXED ===")
    for tag, e in evals.items():
        if "-t1-" in tag:
            print(tag, "weakTotals", e["weakBackgroundMusic"]["totals"], "mixed", {k: v["bothDetected"] for k, v in e["mixed"].items()})
    print("\n=== ALL THRESHOLDS/AP (t1) ===")
    for tag, e in evals.items():
        if "-t1-" in tag:
            print(tag, {g: (e["groups"][g]["thresholdCal"], e["groups"][g]["apTest"]) for g in GROUPS})

    out = {
        "manifest": mstats, "truth": tstats, "labelsSha256": labels_sha,
        "strict": stats, "fileHashes": file_hashes,
        "aggMismatches": mismatches[:50], "aggMismatchCount": len(mismatches),
        "threads": thread_info, "oldVsFresh": old_info,
        "evaluations": {tag: {k: v for k, v in e.items() if not k.startswith("_")} for tag, e in evals.items()},
    }
    out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "independent-recompute-reviewer.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
    print("WROTE independent-recompute-reviewer.json")


if __name__ == "__main__":
    main()
