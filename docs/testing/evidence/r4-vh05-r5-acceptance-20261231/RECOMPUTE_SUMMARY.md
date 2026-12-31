# Independent recomputation summary (R4-VH05-R5, synthetic control only)

Source: complete local 527-class score JSONL (126 rows per run) + LOCAL truth JSON (126 rows, 39 calibration / 87 test) produced in the developer workspace; recomputed by an independent Python script (no candidate evaluator imports) and cross-checked against the candidate aggregate JSON and the committed `evaluate-blind.mjs`.

## 1. Score-file validation (12 main runs: 4 candidates x w10/w5/w2, t1)

- Every file: 126 unique blindIds = truth keys; every scored window carries exactly 527 finite probabilities in [0,1]; `groups.scores[g]` equals `round(max(full[idx] for idx in group_labels), 8)` for every group/window (no mismatch); `returnedEventCount=527`, `completeClassScores=true`.
- Windows: w10 = 143 scored windows/run (0 skipped); w5 = 400 (0 skipped); w2 = 1000 (call budget cap; 13 rows fully skipped -> unknown; partial-coverage rows remain scored from their available windows without a coverage flag).
- Manifest: 126 rows, fields exactly `blindId/file/sha256/durationMs`; all 126 on-disk WAV sha256 match manifest `sha256`; blindIds are random-looking 15-hex and filenames are `<blindId>.wav`.

## 2. Independent recompute vs candidate aggregate JSON

- **Exact match on all 12 evaluation tags** for AP(test), AP(cal), testSupport, thresholdCal, confusion counts (tp/fp/fn/tn/unknown), precision/recall, weak-music stats and mixed-scene counts, except two rounding-only cells where the candidate's JS `toFixed(3)` produces 0.313 for 10/32=0.3125 while Python `round(…,3)` gives 0.312 (candidate: ced-mini-int8-t1-w5 & zipformer-small-int8-t1-w2 music recall). No metric discrepancy attributable to data.

## 3. 10 s window headline table (test split, thresholds fitted on calibration by candidate rule)

| group | metric | zipformer-small | ced-tiny | ced-mini | ced-small |
|---|---|---:|---:|---:|---:|
| wind | AP(test) / threshold / P / R | 0.2642 / null | 0.5567 / null | 0.5380 / null | 0.5362 / null |
| rain | AP(test) / threshold / P / R | 0.5731 / null | 0.9935 / 0.00120914 / 1.000 / 0.676 | 0.8857 / 0.00075158 / 0.789 / 0.882 | 0.8531 / 0.00046051 / 0.826 / 0.559 |
| water | AP(test) [alias stream->water] | **1.0000** | 0.3965 | **0.1298** | **0.6772** |
| speech | AP(test) / threshold / P / R | 1.0 / 0.91589057 / 1.0 / 0.80 | 1.0 / 0.53180373 / 1.0 / 0.90 | 1.0 / 0.44381908 / 1.0 / 0.90 | 1.0 / 0.44971728 / 1.0 / 1.0 |
| music | AP(test) / threshold / P / R | 0.6847 / 0.80002528 / 1.0 / 0.219 | 0.7098 / 0.41748339 / 1.0 / 0.375 | 0.6823 / 0.54207098 / 1.0 / 0.344 | 0.6386 / 0.68673491 / 1.0 / 0.250 |
| other | AP(test) | 0.6829 | 1.0 | 1.0 | 1.0 |

Water AP does NOT depend on alias handling across candidate widths: without alias, `expectedLabels=['stream']` yields zero water positives and AP=null for all four candidates (which is why the report's `—` appears); with the alias fixed in committed code (and present in aggregate JSON) values are 1.000 / 0.3965 / 0.1298 / 0.6772 at w10 and 0.9762 / 0.3439 / 0.1901 / 0.5883 at w5 (w2: 0.8681 / 0.5608 / 0.3714 / 0.8433).

**Report contradiction:** §5.3 table prints `—*` for zipformer/ced-mini/ced-small water AP(test) at 10 s while its own aggregate JSON and this recompute contain `1.0 / 0.129797 / 0.677183`. Only ced-tiny's 0.397 matches. The footnote reports only the 5 s values. Consequently §6's claim "同输入下各项排序指标全面优于 Zipformer" is false (water: Zipformer 1.000 vs Mini 0.130 at w10; music: Mini 0.6823 < Zipformer 0.6847 at w10 and 0.6924 < 0.7037 at w5; other at w5: Tiny 0.873 < Zipformer 0.911).

## 4. Weak background music (20 test rows: 4 per dB level)

`clean background max` in candidate = max music score among only the 12 `wind-synthetic`/`rain-synthetic` test rows.
`all music-negative max` = max music score among all 55 test rows whose truth has no `music`.

| dB | n | ced-mini music score min/median/max | clean-bg max | above clean-bg max (all 4 candidates) | above ALL 55 music-negative rows (all 4) | detected at calibration music threshold (all 4) |
|---|---:|---|---:|---|---|---|
| -12 | 4 | 0.1148 / 0.150 / 0.1543 | 0.0248 | 4/4 each | **0/4 each** | **0/4 each** |
| -18 | 4 | 0.0226 / 0.029 / 0.0613 | 0.0248 | zipf 4/4; tiny 3/4; mini 3/4; small 4/4 | 0/4 each | 0/4 each |
| -24 | 4 | 0.0166 / 0.019 / 0.0224 | 0.0248 | zipf 2/4; others 0/4 | 0/4 each | 0/4 each |
| -30 | 4 | 0.0170 / 0.019 / 0.0199 | 0.0248 | zipf 1/4; others 0/4 | 0/4 each | 0/4 each |
| -36 | 4 | 0.0167 / 0.018 / 0.0206 | 0.0248 | zipf 1/4; others 0/4 | 0/4 each | 0/4 each |

Exact per-candidate values are in `independent-recompute.json` under `tags[*].r5.weakBackgroundMusic` (fields `aboveCleanBackgroundMax`, `aboveAllMusicNegMax`, `detectedAtCalThreshold`). The `aboveCleanBackgroundMax` numbers match the report, but the clean-background comparator is only 12 wind/rain rows; against the full 55-row music-negative test set every candidate and every dB level is 0/4, and by calibration threshold all 20 weak-music rows are undetected (0/4 at every dB). Report framing ("−12 dB 4/4 高于干净背景") is therefore misleading if read as detection; it is ranking over a narrow 12-row comparator only.

## 5. Mixed scenes (both groups must clear calibration thresholds)

- `mixed-rain-speech`: zipf 0/4, tiny 3/4, mini 3/4, small 4/4 (reproduced).
- `mixed-wind-rain` and `mixed-wind-music`: 0/4 for all — **tautological** because `wind.thresholdCal is null` for all four candidates; `bothDetected` requires a non-null threshold for every expected group, so these two rows cannot be anything but 0/4. Report §5.3 interpretation 6 ("多标签共存仍是共同短板") is not supported for these two scenarios; only rain+speech is informative.

## 6. Threshold rule / quality-row deviation from accepted PR #48 semantics

- PR #48 accepted `calibrateThreshold` (run-benchmark.mjs): calibration rows filtered by `quality.ok`; precision floor 0.90; rule = "highest-recall threshold" with ties broken toward the **lowest** threshold.
- R5 `evaluate-blind.mjs fitThreshold`: includes ALL calibration rows (including 2 digital-silence quality-rejected rows) and breaks ties toward the **highest** threshold (max tp, then t > best.t).
- R5 `evaluate-blind.mjs` never reads `quality`: the 6 quality-rejected test rows (3 digital-silence, 1 clipped, 1 very-low-level, 1 duration-coverage 0.5 s) are counted as ordinary negatives in AP/confusion/TN (PR #48 counted them as quality-rejected / unknown, not predicted negatives).

Effect at w10 (see `pr48-semantics-delta-w10.json`):

| candidate | group | R5 threshold -> test P/R | PR48-rule threshold -> test P/R |
|---|---|---|---|
| zipformer-small | music | 0.80002528 -> 1.0 / 0.219 | 0.35380375 -> 0.90 / 0.281 |
| ced-tiny | rain | 0.00120914 -> 1.0 / 0.676 | 0.00054353 -> 0.919 / 1.0 |
| ced-mini | rain | 0.00075158 -> 0.789 / 0.882 | 0.00070938 -> 0.789 / 0.882 |
| ced-small | rain | 0.00046051 -> 0.826 / 0.559 | 0.0004378 -> 0.840 / 0.618 |

AP(test) also shifts slightly (e.g. zipf wind 0.2642 vs 0.2458; zipf rain 0.5731 vs 0.5978; zipf music 0.6847 vs 0.7358; mini music 0.6823 vs 0.7166) because the 6 quality-rejected rows are included/excluded from negatives. The report presents its numbers as if on the #48 rule ("阈值仅在校准集按 precision≥0.90 拟合") without disclosing either deviation.
