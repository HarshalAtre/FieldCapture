# FieldCapture evaluation report

Run date: 2026-12-03  
Device: Android phone using the release APK  
Execution: an offline baseline batch followed by a same-dataset parser regression batch through the
same native quality, ML Kit OCR, damage-analysis, and TypeScript nameplate-parser paths used by the app

The machine-readable baseline outputs are
[`evaluation-results.json`](evaluation-results.json) and
[`evaluation-results-raw.json`](evaluation-results-raw.json). The post-fix regression outputs are
[`post-fix-evaluation-results.json`](post-fix-evaluation-results.json) and
[`post-fix-evaluation-results-raw.json`](post-fix-evaluation-results-raw.json). The 28 individual
field decisions are listed in [`NAMEPLATE_SCORING.csv`](NAMEPLATE_SCORING.csv).

## Dataset and important limitation

The run processed all 40 pre-declared frames:

| Category | Frames |
| --- | ---: |
| Nameplate | 10 |
| Damage | 8 |
| Low light | 12 |
| Intentionally blurred | 10 |
| **Total** | **40** |

Twenty blur/low-light frames were captured by the project owner. The other 20 frames are freely
licensed public images, used as an accessibility accommodation because the project owner has a
locomotor disability. Their URLs, creators, licences, and access dates are recorded beside the test
set. This does **not** meet the brief's requirement that every frame be an original capture, and the
results must not be represented as real-glasses or real-field performance.

## Quality-gate results

| Check | Result | Notes |
| --- | ---: | --- |
| Low-light frames sent to retake | 12/12 (100%) | 10 were flagged dark; L05 and L08 were caught by blur instead |
| Low-light frames specifically flagged dark | 10/12 (83.3%) | Mean brightness for L05 and L08 was just above the `45/255` threshold |
| Intentionally blurred frames flagged blurry | 8/10 (80.0%) | B07 and B10 were false accepts |
| Nameplates accepted for OCR | 10/10 (100%) | Acceptance does not imply correct extraction |
| Damage frames accepted for analysis | 7/8 (87.5%) | D06 was rejected by the center-framing check |

The final thresholds used in this run were:

- mean brightness below `45/255`: too dark;
- Laplacian variance below `650` for nameplate/general frames: too blurry;
- Laplacian variance below `120` for damage frames: too blurry;
- center-detail ratio below `18%`: subject outside the center.

The damage-specific blur threshold is intentionally lower because smooth painted surfaces generated
low edge variance even when their damage was visible.

## Nameplate field accuracy

Scoring uses strict normalized equality against the ground truth declared before the run. A field is
excluded when it is absent, unreadable, or deliberately redacted in the source. Partial dates and
values with OCR substitutions count as incorrect.

| Structured field | Correct | Eligible | Accuracy |
| --- | ---: | ---: | ---: |
| Make | 3 | 10 | 30.0% |
| Model | 4 | 9 | 44.4% |
| Serial number | 2 | 6 | 33.3% |
| Manufacture date | 1 | 3 | 33.3% |
| **All fields** | **10** | **28** | **35.7%** |

For diagnosis, the raw OCR text itself contained 21/28 (75.0%) of the expected values under the
same strict check. The large drop from raw text to structured output shows that the main weakness is
the deliberately small rule-based field parser, not only ML Kit recognition. Multi-capture consensus
can fill missing fields during a live walkthrough, but this evaluation scores each frame once.

### Post-fix regression

One focused parser pass added general label handling for `FRAME`, `Modell`, damaged `Type`, and
`Fab. No`; manufacturer ordering; unlabelled long serial stickers; and basic localized dates. The same
40 frames were then run again:

| Structured field | Correct | Eligible | Accuracy |
| --- | ---: | ---: | ---: |
| Make | 8 | 10 | 80.0% |
| Model | 8 | 9 | 88.9% |
| Serial number | 4 | 6 | 66.7% |
| Manufacture date | 2 | 3 | 66.7% |
| **All fields** | **22** | **28** | **78.6%** |

This is a **same-dataset regression result**, not a new unbiased evaluation: the failures from the
baseline informed the parser changes. Both files are retained so the improvement is reproducible and
the original 35.7% result is not hidden. The remaining misses are N01 OCR substitutions, N02/N04 make
substitutions, and N07 serial/date text that ML Kit did not read correctly.

## Damage fields

Seven accepted damage frames produced a non-empty damage type and rough frame-coverage estimate.
Those outputs are present in the JSON report, but this run does not claim accuracy for room, surface,
or physical size:

- room and surface come from the spoken command and were not supplied to the image-only batch;
- the public scenes do not have tape-measured dimensions;
- the offline image heuristic reports percentage of frame, not real-world square footage.

The three voice-command forms and their structured room/surface/note handling were smoke-tested
separately in the app. They are not included in the 40-frame accuracy percentage.

## Latency and cost

| Metric | Result |
| --- | ---: |
| Mean processing latency | 56.6 ms/frame |
| Median | 45.5 ms/frame |
| 95th percentile | 125 ms/frame |
| Maximum | 226 ms/frame |
| Sequential processing time for 40 frames | 2,264 ms |

These measurements cover on-device image processing and extraction after a frame is available; they
exclude human capture time and DAT transport. ML Kit OCR, the damage heuristic, Android speech
recognition, and all storage are on-device, so the API/model cost is **$0 per frame and $0 per job**.
The post-fix regression averaged 50.0 ms/frame, with a 109 ms 95th percentile and 177 ms maximum;
the parser improvement did not add a meaningful latency penalty.

## Five worst failures

| Frame | Baseline failure | Likely cause | Post-fix outcome |
| --- | --- | --- | --- |
| N06 | OCR saw `Canon` and `K30278`, but output make=`AC ADAPTER`, model=`220-240V` | The parser over-prioritized nearby generic label and voltage text | Fixed: `Canon`, `K30278` |
| N07 | Output make=`MFG.`, missed serial `68` and date `10-17-40` | Small plate layout separated labels from values, and ML Kit omitted/misread the values | Make/model fixed; serial/date still fail |
| N08 | Output make=`OUT`, model=`l A550`, and missed serial `921100305` | Unlabelled serial on a separate sticker and weak first-line/label association | All eligible fields fixed |
| N10 | Correct values were visible in OCR, but output model=`1/min`, missed serial, and treated `1964` as a date | OCR damaged `Type`; `Fab. No` and four-digit serial were ambiguous to simple regex rules | All eligible fields fixed |
| B07 | Intentionally blurred frame was accepted with blur score `2015.3` | Global Laplacian variance stayed high because the scene retained strong textured edges | Remains a false accept |

B10 was another blur false accept at `656.3`, only 6.3 points above the threshold. D06 was the main
quality false reject because the useful region did not satisfy the center-detail heuristic.

## Conclusions

- The offline quality gate reliably stops dark images, but global Laplacian variance is not enough
  for every motion-blur case.
- ML Kit OCR is usable at zero cost. General parser improvements raised same-dataset field accuracy
  from 35.7% to 78.6%, but a fresh held-out set is needed to measure generalization.
- Damage coverage is a deliberately rough visual estimate and must not be presented as measured area.
- The connectivity queue, DAT lifecycle, voice commands, and job output require separate end-to-end
  demonstrations because this batch measures only image quality and extraction.
- The sourced-image accommodation is fully disclosed and remains the largest compliance limitation
  relative to the assignment brief.
