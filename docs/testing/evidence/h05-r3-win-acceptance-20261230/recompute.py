"""Independent recomputation for R4-VH05-R3 acceptance.

Reads ONLY raw evidence (raw-events.csv, scores.csv, worker-*-threads.json,
summary.json) and recomputes every reported metric from scratch. Candidate
code is not executed; nothing in the repo is modified.
"""
import csv
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(sys.argv[1])
GROUP_LABELS = {
    "wind": ["Wind", "Wind noise (microphone)", "Rustling leaves"],
    "rain": ["Rain", "Raindrop", "Rain on surface"],
    "water": ["Water", "Stream", "Waterfall", "Ocean", "Waves, surf", "Gurgling", "Trickle, dribble", "Liquid"],
    "speech": ["Speech", "Conversation", "Narration, monologue", "Male speech, man speaking", "Female speech, woman speaking", "Child speech, kid speaking"],
    "music": ["Music", "Background music", "Song", "Soundtrack music", "Musical instrument", "Piano", "Guitar", "Pop music", "Rock music", "Classical music"],
    "other": ["Typing", "Footsteps", "Walk, footsteps", "Door", "Knock", "Engine", "Mechanical fan", "Clapping", "Applause"],
}
GROUPS = list(GROUP_LABELS)
LABEL_TO_GROUP = {"wind": "wind", "rain": "rain", "stream": "water", "water": "water", "speech": "speech", "music": "music", "other": "other"}
FLOOR = 0.90

out = {"mismatches": [], "notes": []}


def mismatch(msg):
    out["mismatches"].append(msg)


def expected_groups(row):
    return sorted({LABEL_TO_GROUP[l] for l in row["expectedLabels"] if l in LABEL_TO_GROUP})


def score_from_events(events, group):
    by = {n: p for _, n, p in events}
    return max([by.get(l, 0.0) for l in GROUP_LABELS[group]] + [0.0])


def calibrate(rows, group):
    samples = [r for r in rows if r["split"] == "calibration" and r["quality"]["ok"]]
    pos = sum(1 for r in samples if group in expected_groups(r))
    neg = len(samples) - pos
    if pos < 3 or neg < 6:
        return {"threshold": None, "pos": pos, "neg": neg}
    cands = sorted({r["scores"][group] for r in samples}) + [1.000001]
    best = None
    for t in cands:
        tp = fp = fn = 0
        for r in samples:
            pred = r["scores"][group] >= t
            exp = group in expected_groups(r)
            if pred and exp:
                tp += 1
            elif pred and not exp:
                fp += 1
            elif not pred and exp:
                fn += 1
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        if prec >= FLOOR and tp > 0 and (best is None or rec > best["recall"] or (rec == best["recall"] and t < best["threshold"])):
            best = {"threshold": t, "precision": prec, "recall": rec, "tp": tp, "fp": fp, "fn": fn}
    if best is None:
        return {"threshold": None, "pos": pos, "neg": neg}
    return {"threshold": round(best["threshold"], 8), "precision": round(best["precision"], 4), "recall": round(best["recall"], 4), "pos": pos, "neg": neg, "tp": best["tp"], "fp": best["fp"], "fn": best["fn"]}


def pr_areas(rows, group):
    s = [r for r in rows if r["quality"]["ok"]]
    pos = sum(1 for r in s if group in expected_groups(r))
    if pos == 0 or pos == len(s):
        return None, None, pos, len(s) - pos
    s = sorted(s, key=lambda r: -r["scores"][group])
    tp = fp = 0
    prev_r, prev_p, auc, ap = 0.0, 1.0, 0.0, 0.0
    i = 0
    while i < len(s):
        sc = s[i]["scores"][group]
        while i < len(s) and s[i]["scores"][group] == sc:
            if group in expected_groups(s[i]):
                tp += 1
            else:
                fp += 1
            i += 1
        r = tp / pos
        p = tp / (tp + fp)
        auc += (r - prev_r) * (prev_p + p) / 2
        ap += (r - prev_r) * p
        prev_r, prev_p = r, p
    return round(auc, 6), round(ap, 6), pos, len(s) - pos


def evaluate(test_rows, thresholds):
    res = {}
    for g in GROUPS:
        tp = fp = fn = tn = 0
        t = thresholds[g]["threshold"]
        for r in test_rows:
            exp = g in expected_groups(r)
            pred = bool(r["quality"]["ok"]) and t is not None and r["scores"][g] >= t
            if pred and exp:
                tp += 1
            elif pred and not exp:
                fp += 1
            elif not pred and exp:
                fn += 1
            else:
                tn += 1
        prec = tp / (tp + fp) if tp + fp else 0.0
        rec = tp / (tp + fn) if tp + fn else 0.0
        f1 = 2 * prec * rec / (prec + rec) if prec + rec else 0.0
        conf = [r for r in test_rows if r["quality"]["ok"]]
        brier = sum((min(1, max(0, r["scores"][g])) - (1 if g in expected_groups(r) else 0)) ** 2 for r in conf) / len(conf)
        bins = [[0, 0.0, 0] for _ in range(10)]
        for r in conf:
            c = min(1, max(0, r["scores"][g]))
            b = min(9, int(math.floor(c * 10)))
            bins[b][0] += 1
            bins[b][1] += c
            bins[b][2] += 1 if g in expected_groups(r) else 0
        ece = sum((b[0] / len(conf)) * abs((b[1] / b[0] if b[0] else 0) - (b[2] / b[0] if b[0] else 0)) for b in bins)
        auc, ap, _, _ = pr_areas(test_rows, g)
        res[g] = {"threshold": t, "tp": tp, "fp": fp, "fn": fn, "tn": tn, "precision": round(prec, 4), "recall": round(rec, 4), "f1": round(f1, 4), "fpr": round(fp / (fp + tn), 4) if fp + tn else 0.0, "prAuc": auc, "averagePrecision": ap, "brier": round(brier, 6), "ece": round(ece, 6), "support": tp + fn, "confSupport": len(conf)}
    return res


def load_events(path):
    by_row = defaultdict(list)
    with open(path, newline="", encoding="utf-8") as f:
        for rec in csv.DictReader(f):
            by_row[(int(rec["threads"]), rec["id"])].append((int(rec["class_index"]), rec["class_name"], float(rec["score"])))
    return by_row


def load_scores(path):
    rows = {}
    with open(path, newline="", encoding="utf-8") as f:
        for rec in csv.DictReader(f):
            rows[(int(rec["threads"]), rec["id"])] = rec
    return rows


def pct(vals, frac):
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, math.ceil(frac * len(s)) - 1))
    return round(s[idx], 3)


for run in ["run3", "run4"]:
    d = ROOT / f"raw-results-{run}"
    events = load_events(d / "raw-events.csv")
    scv = load_scores(d / "scores.csv")
    summary = json.loads((d / "summary.json").read_text(encoding="utf-8"))
    out[run] = {}
    # --- raw-events.csv sanity ---
    per_row_counts = {k: len(v) for k, v in events.items()}
    counts = set(per_row_counts.values())
    out[run]["events_per_row_values"] = sorted(counts)
    out[run]["event_rows"] = len(events)
    out[run]["event_total"] = sum(per_row_counts.values())
    if counts != {5}:
        mismatch(f"{run}: events per row not uniformly 5: {counts}")
    # --- recompute group scores from raw events, compare to scores.csv & worker rows ---
    max_dev = 0.0
    name_index_conflicts = 0
    idx2name = {}
    for (th, rid), evs in events.items():
        for ci, cn, _ in evs:
            if idx2name.setdefault(ci, cn) != cn:
                name_index_conflicts += 1
    out[run]["class_index_name_conflicts"] = name_index_conflicts
    for th in (1, 2, 4):
        w = json.loads((d / f"worker-{th}-threads.json").read_text(encoding="utf-8"))
        rows = w["rows"]
        out[run][f"t{th}"] = {"rows": len(rows)}
        if len(rows) != 126:
            mismatch(f"{run} t{th}: rows {len(rows)} != 126")
        for r in rows:
            evs = events[(th, r["id"])]
            if sorted((e["index"], e["name"], round(e["prob"], 12)) for e in r["events"]) != sorted((a, b, round(c, 12)) for a, b, c in evs):
                mismatch(f"{run} t{th} {r['id']}: worker events != raw-events.csv")
            for g in GROUPS:
                s = score_from_events(evs, g)
                max_dev = max(max_dev, abs(s - r["scores"][g]))
                csv_s = float(scv[(th, r["id"])][g])
                if abs(csv_s - r["scores"][g]) > 5e-9:
                    mismatch(f"{run} t{th} {r['id']} {g}: csv {csv_s} vs worker {r['scores'][g]}")
            # rtf unit check in row
            dur = r.get("durationSeconds") or r["quality"]["durationSeconds"]
            true_rtf = r["computeMs"] / 1000.0 / dur
            if r.get("durationSeconds") is None:
                if r["rtf"] is not None:
                    mismatch(f"{run} t{th} {r['id']}: rtf should be null for missing duration")
                out["notes"].append(f"{run} t{th} {r['id']}: durationSeconds missing in row (SAPI); true RTF={true_rtf:.5f}")
            elif abs(r["rtf"] - true_rtf * 1000) > 1e-3 * max(1, r["rtf"]):
                mismatch(f"{run} t{th} {r['id']}: rtf field {r['rtf']} != 1000*true {true_rtf}")
        out[run][f"t{th}"]["max_group_score_dev_from_raw_events"] = max_dev
        # --- thresholds & metrics (recomputed) ---
        thresholds = {g: calibrate(rows, g) for g in GROUPS}
        test_only = [r for r in rows if r["split"] == "test"]
        ev = evaluate(test_only, thresholds)
        out[run][f"t{th}"]["thresholds"] = thresholds
        out[run][f"t{th}"]["eval"] = ev
        # compare with summary evaluations (threads=1 is what summary reports)
        summ_eval = summary["evaluations"][str(th)]["perGroup"]
        for g in GROUPS:
            se = summ_eval[g]
            if True:
                for k, sk in (("tp", "tp"), ("fp", "fp"), ("fn", "fn"), ("tn", "tn"), ("precision", "precision"), ("recall", "recall"), ("f1", "f1"), ("prAuc", "prAuc"), ("averagePrecision", "averagePrecision"), ("brier", "brierScore"), ("ece", "expectedCalibrationError")):
                    if se.get(sk) != ev[g][k]:
                        mismatch(f"{run} t{th} {g}.{sk}: summary {se.get(sk)} vs recomputed {ev[g][k]}")
                if (se.get("threshold") or None) != ev[g]["threshold"]:
                    mismatch(f"{run} t{th} {g}.threshold: summary {se.get('threshold')} vs recomputed {ev[g]['threshold']}")
        # --- performance recomputation ---
        t = w["timing"]
        comp = [r["computeMs"] for r in rows]
        rep_p50 = t["repeated10sP50Ms"]
        ref_dur = next(r["durationSeconds"] for r in rows if r["id"] == "wind-test-01")
        res = w["resources"]
        perf = {
            "recomputed_datasetComputeP50": pct(comp, 0.5), "recomputed_datasetComputeP95": pct(comp, 0.95),
            "reported_datasetComputeP50": t["datasetComputeP50Ms"], "reported_datasetComputeP95": t["datasetComputeP95Ms"],
            "sum_dataset_compute_ms": round(sum(comp), 3),
            "repeated_p50_ms": rep_p50, "repeated_p95_ms": t["repeated10sP50Ms"] and t["repeated10sP95Ms"],
            "TRUE_rtf_p50": rep_p50 / 1000.0 / ref_dur, "TRUE_rtf_p95": t["repeated10sP95Ms"] / 1000.0 / ref_dur,
            "reported_rtf_p50": t["repeated10sRtfP50"], "reported_rtf_p95": t["repeated10sRtfP95"],
            "speedup_vs_realtime_p50": round(ref_dur / (rep_p50 / 1000.0), 2),
            "repeated20_wall_ms": t["repeated20WallMs"],
            "implied_avg_compute_ms_over_20_repeats": round(t["repeated20WallMs"] / 20, 3),
            "coldStartTotalMs": t["coldStartTotalMs"], "moduleLoad+modelInit": round(t["moduleLoadMs"] + t["modelInitMs"], 3),
            "computeCpuMs": res["computeCpuMs"], "computeWallMs": res["computeWallMs"],
            "recomputed_cpuSingleCorePct": round(res["computeCpuMs"] / res["computeWallMs"] * 100, 2),
            "recomputed_cpuMachinePct": round(res["computeCpuMs"] / res["computeWallMs"] * 100 / w["environment"]["logicalCpuCount"], 2),
            "reported_cpuSingleCorePct": res["cpuSingleCoreEquivalentPercent"], "reported_cpuMachinePct": res["cpuMachineNormalizedPercent"],
            "processMaxRssRaw": res["processMaxRssRaw"], "processMaxRssUnitReported": res["processMaxRssUnit"],
            "processMaxRss_KiB_if_KB": round(res["processMaxRssRaw"] / 1024, 1), "processMaxRss_MiB_if_KB": round(res["processMaxRssRaw"] / 1024, 1),
            "peakSampledRss_MiB": round(res["peakSampledRssBytes"] / 1048576, 1), "currentRss_MiB": round(res["currentRssBytes"] / 1048576, 1),
            "repeatedRssGrowth_MiB": round(res["repeatedRssGrowthBytes"] / 1048576, 2),
            "repeatedRss_first_MiB": round(res["repeatedRssSamplesBytes"][0] / 1048576, 1), "repeatedRss_last_MiB": round(res["repeatedRssSamplesBytes"][-1] / 1048576, 1),
            "row0_rss_MiB": round(rows[0]["rssBytes"] / 1048576, 1), "row_last_rss_MiB": round(rows[-1]["rssBytes"] / 1048576, 1),
            "rss_samples_count": len(res["repeatedRssSamplesBytes"]),
        }
        # duty-cycle CPU: steady-state average CPU if the pipeline processes audio continuously (RTF fraction of wall time busy)
        busy_fraction = rep_p50 / 1000.0 / ref_dur
        perf["steady_state_avg_cpu_cores_if_continuous"] = round(res["computeCpuMs"] / res["computeWallMs"] * busy_fraction, 4)
        perf["steady_state_avg_cpu_machine_pct_if_continuous"] = round(res["computeCpuMs"] / res["computeWallMs"] * busy_fraction / w["environment"]["logicalCpuCount"] * 100, 3)
        sp = summary["performance"]
        sp_entry = None
        if isinstance(sp, list):
            for item in sp:
                if item.get("threads") == th: sp_entry = item
        elif isinstance(sp, dict):
            sp_entry = sp.get(str(th))
        perf["summary_performance_entry"] = sp_entry
        if sp_entry:
            for k in ("repeated10sP50Ms","repeated10sP95Ms","repeated10sRtfP50","repeated10sRtfP95","processMaxRssBytes","cpuSingleCoreEquivalentPercent","peakSampledRssBytes"):
                if k in sp_entry and k in t and sp_entry[k] != t[k] and k not in ("processMaxRssBytes","peakSampledRssBytes","cpuSingleCoreEquivalentPercent"):
                    mismatch(f"{run} t{th} perf {k}: summary {sp_entry[k]} vs worker {t[k]}")
        out[run][f"t{th}"]["perf"] = perf
    # --- weak background music rows (threads=1) ---
    w1 = json.loads((d / "worker-1-threads.json").read_text(encoding="utf-8"))
    weak = [r for r in w1["rows"] if r["scenario"] == "weak-background-music"]
    out[run]["weak_music"] = {
        "rows": len(weak),
        "music_score_values": sorted({r["scores"]["music"] for r in weak}),
        "top1": sorted({r["events"][0]["name"] for r in weak}),
        "top1_prob_range": [min(r["events"][0]["prob"] for r in weak), max(r["events"][0]["prob"] for r in weak)],
        "any_music_label_in_top5": any(e["name"] in GROUP_LABELS["music"] for r in weak for e in r["events"]),
        "5th_event_prob_range": [min(r["events"][-1]["prob"] for r in weak), max(r["events"][-1]["prob"] for r in weak)],
        "by_db": {db: [round(r["scores"]["music"], 4) for r in weak if r["musicToBackgroundDb"] == db] for db in (-12, -18, -24, -30, -36)},
    }
    # --- scenario counts & speech / water / music figures quoted in report ---
    by_scn = defaultdict(list)
    for r in w1["rows"]:
        by_scn[(r["split"], r["scenario"])].append(r)
    out[run]["scenario_counts"] = {f"{s}/{sc}": len(v) for (s, sc), v in sorted(by_scn.items())}
    test_rows = [r for r in w1["rows"] if r["split"] == "test"]
    out[run]["split_counts"] = {"calibration": sum(1 for r in w1["rows"] if r["split"] == "calibration"), "test": len(test_rows), "support": sum(1 for r in w1["rows"] if r["split"] == "support")}
    out[run]["test_quality_fail"] = [(r["id"], r["quality"]["reasons"]) for r in test_rows if not r["quality"]["ok"]]
    thr = {g: calibrate(w1["rows"], g)["threshold"] for g in GROUPS}
    detected_rows = [r["id"] for r in test_rows if r["quality"]["ok"] and any(thr[g] is not None and r["scores"][g] >= thr[g] for g in GROUPS)]
    out[run]["test_rows_with_any_detection"] = len(detected_rows)
    out[run]["test_unknown_pct"] = round(100 * (len(test_rows) - len(detected_rows)) / len(test_rows), 2)
    # speech test rows
    sp = {r["id"]: round(r["scores"]["speech"], 4) for (s, sc), v in by_scn.items() if s == "test" and sc in ("speech-sapi", "mixed-rain-speech") for r in v}
    out[run]["speech_test_scores"] = sp
    wa = {r["id"]: round(r["scores"]["water"], 4) for (s, sc), v in by_scn.items() if s == "test" and sc == "stream-synthetic" for r in v}
    out[run]["water_test_scores"] = wa
    out[run]["water_label_hits_in_test_stream"] = sum(1 for (s, sc), v in by_scn.items() if s == "test" and sc == "stream-synthetic" for r in v for e in r["events"] if e["name"] in GROUP_LABELS["water"])
    mu = {r["id"]: round(r["scores"]["music"], 4) for (s, sc), v in by_scn.items() if s == "test" and sc in ("music-synthetic", "mixed-wind-music", "coverage-music-last-half", "coverage-wind-then-music") for r in v}
    out[run]["music_test_scores"] = mu
    # silence
    out[run]["digital_silence"] = {r["id"]: [(e["name"], round(e["prob"], 4)) for e in r["events"][:3]] for r in w1["rows"] if r["scenario"] == "digital-silence"}
    # summary top-level
    out[run]["summary_keys"] = list(summary.keys())
    e1 = summary["evaluations"]["1"]
    out[run]["summary_eval1_keys"] = list(e1.keys())
    out[run]["summary_unknown"] = e1.get("unknown")
    out[run]["summary_weak"] = e1.get("weakBackgroundMusic")
    out[run]["summary_mixed"] = e1.get("mixedScenes")
    out[run]["summary_calibrationThresholds"] = summary.get("calibrationThresholds")
    out[run]["summary_performance_type"] = type(summary["performance"]).__name__
    out[run]["summary_cancellation"] = summary.get("cancellation")
    out[run]["summary_dataset"] = summary.get("dataset")
    out[run]["summary_limits"] = summary.get("limits")
    out[run]["summary_cancel"] = summary.get("cancel")
    out[run]["summary_schema"] = summary.get("schema")

# run3 vs run4 evaluations identical?
s3 = json.loads((ROOT / "raw-results-run3/summary.json").read_text(encoding="utf-8"))
s4 = json.loads((ROOT / "raw-results-run4/summary.json").read_text(encoding="utf-8"))
out["run3_run4_evaluations_identical"] = s3["evaluations"] == s4["evaluations"]
out["run3_run4_scores_csv_diff_rows"] = sum(1 for a, b in zip(open(ROOT / "raw-results-run3/scores.csv", encoding="utf-8"), open(ROOT / "raw-results-run4/scores.csv", encoding="utf-8")) if a != b)
out["run3_run4_raw_events_csv_identical"] = open(ROOT / "raw-results-run3/raw-events.csv", "rb").read() == open(ROOT / "raw-results-run4/raw-events.csv", "rb").read()
print(json.dumps(out, indent=1, ensure_ascii=False, default=str))
