# FieldCapture original-capture evaluation

Run date: 3 December 2026

Device: Android phone using the release APK

Execution: imported-image batch through the app's native quality checks, bundled ML Kit OCR,
damage heuristic, and TypeScript field parser

The held-out machine-readable outputs are [`evaluation-results.json`](evaluation-results.json) and
[`evaluation-results-raw.json`](evaluation-results-raw.json). The same-dataset post-fix outputs are
[`post-fix-evaluation-results.json`](post-fix-evaluation-results.json) and
[`post-fix-evaluation-results-raw.json`](post-fix-evaluation-results-raw.json). The 29 field decisions
for each run are in [`NAMEPLATE_SCORING.csv`](NAMEPLATE_SCORING.csv) and
[`POST_FIX_NAMEPLATE_SCORING.csv`](POST_FIX_NAMEPLATE_SCORING.csv).

## Dataset and capture provenance

The run processed the 40 frames declared before evaluation:

| Category | Frames | Capture method |
| --- | ---: | --- |
| Nameplate | 10 | Original household captures by the project owner's brother |
| Damage | 10 | Original household captures by the project owner's brother |
| Low light | 10 | Original fixed-position captures by the project owner |
| Intentionally blurred | 10 | Original fixed-position captures by the project owner |
| **Total** | **40** | **All original and used with household permission** |

Family assistance was an accessibility accommodation for the project owner's locomotor disability.
No people are intentionally shown. The source filenames and pre-declared ground truth are stored
beside the frames in [`test-set`](test-set/README.md).

The files were imported into the app, so this run exercises the same post-capture processing but
does not measure DAT transport or real-glasses camera performance. Earlier public images were used
only during initial parser development, removed from the final repository, and excluded from every
formal number below.

## Quality-gate results

| Check | Result | Notes |
| --- | ---: | --- |
| Low-light frames sent to retake | 10/10 (100%) | All ten were blurry; eight were also below the dark threshold |
| Low-light frames specifically flagged dark | 8/10 (80%) | L05 and L08 were above the brightness threshold but failed blur |
| Intentionally blurred frames sent to retake | 8/10 (80%) | B07 and B10 were false accepts |
| Nameplates accepted for OCR | 10/10 (100%) | Acceptance does not imply correct extraction |
| Damage frames accepted for analysis | 10/10 (100%) | Every accepted frame produced type and coverage outputs |

Final thresholds:

- mean brightness below `45/255`: too dark;
- Laplacian variance below `650` for nameplate/general frames: too blurry;
- Laplacian variance below `120` for damage frames: too blurry;
- center-detail ratio below `18%`: subject outside the center.

## Nameplate field accuracy

Scoring uses case-insensitive, punctuation-normalized equality against ground truth frozen before the
run. Fields absent from the physical label are excluded. Extra words, partial values, and OCR
substitutions count as incorrect.

| Structured field | Correct | Eligible | Accuracy |
| --- | ---: | ---: | ---: |
| Make | 1 | 9 | 11.1% |
| Model | 1 | 10 | 10.0% |
| Serial number | 0 | 5 | 0.0% |
| Manufacture date | 0 | 5 | 0.0% |
| **All eligible fields** | **2** | **29** | **6.9%** |

As a diagnostic, normalized raw OCR contained 18/29 expected values (62.1%). The large drop from
raw OCR to structured output shows that field association is the dominant failure, followed by
character substitutions on small or worn text. This is a fresh held-out result: the parser had
previously been developed against different public images, not these household labels.

No parser changes were made from these results before reporting the 6.9% score. Any later tuning on
these frames must be labelled a same-dataset regression, not a new unbiased evaluation.

### Same-dataset parser regression

A focused parser pass then consumed complete labels such as `Model Number`, `Model/Year`, `Item No`,
and `S/N`; preferred close label/value pairs; handled serials containing spaces; used `Brand` and
`Marketed by` text; and normalized a few common OCR ambiguities in compact codes.

| Structured field | Correct | Eligible | Accuracy |
| --- | ---: | ---: | ---: |
| Make | 9 | 9 | 100.0% |
| Model | 5 | 10 | 50.0% |
| Serial number | 2 | 5 | 40.0% |
| Manufacture date | 4 | 5 | 80.0% |
| **All eligible fields** | **20** | **29** | **69.0%** |

This improvement from 2/29 to 20/29 is a **same-dataset regression result**, not a second held-out
evaluation. The original result remains the honest generalization measurement. The regression shows
that most failures were in the small field-association layer, while the remaining misses mostly
require OCR recovery that this deliberately simple parser does not attempt.

## Damage fields

| Field or check | Result | Interpretation |
| --- | ---: | --- |
| Non-empty damage type | 10/10 (100%) | Detection/output coverage only |
| Exact detailed type match | 0/10 (0%) | The heuristic returned broad discoloration classes and missed cracks, holes, and peeling |
| Non-empty rough frame coverage | 10/10 (100%) | Values ranged from about 7% to 98% of the frame |
| Room | Not scored | Comes from the voice command, which the image-only batch does not provide |
| Surface | Not scored | Comes from the voice command, which the image-only batch does not provide |
| Physical size accuracy | Not scored | No tape measurements; percentage of frame is not real-world area |

The voice flow separately preserves spoken room and surface values in the job record. The image
heuristic deliberately assigns low confidence (`0.48` or `0.58` for type and `0.45` for size).

## Latency and cost

| Metric | Result |
| --- | ---: |
| Mean processing latency | 99.3 ms/frame |
| Median | 53.5 ms/frame |
| 95th percentile | 286 ms/frame |
| Minimum / maximum | 25 / 443 ms |
| Sequential processing time for 40 frames | 3,971 ms |
| Nameplate mean | 217.3 ms/frame |
| Damage mean | 92.9 ms/frame |

These measurements begin after a frame is available and exclude user capture time and DAT
transport. ML Kit OCR, the image heuristics, Android speech recognition, parsing, and storage all
run on the phone. There is no paid API, so model/API cost is **$0 per frame and $0 per job**.

The post-fix run averaged 120.6 ms/frame, with a 60 ms median, 362 ms 95th percentile, 500 ms
maximum, and 4,826 ms sequential total. The parser improvement therefore remains comfortably below
one second per frame and does not change the $0 cost.

## Five worst failures

| Frame | Held-out failure and likely cause | Post-fix outcome |
| --- | --- | --- |
| N01 | 0/3; energy-label headings and values were separated | 2/3; make and year fixed, but broad O/zero normalization changed `EON` to `E0N` |
| N02 | 0/3; dense packaging text supplied misleading headings | 3/3 after full-label pairing and compact-code normalization |
| N04 | 1/4; dense layout defeated association and OCR changed one serial digit | 3/4; only the OCR-damaged serial remains wrong |
| N08 | 0/3; slight blur and low contrast damaged the key OCR lines | 1/3; maker fixed, but model and date are absent from usable OCR |
| B07 | Blurred frame accepted because textured edges produced variance `2015.3` | Unchanged; image parser fixes do not affect the quality gate |

B10 was the second blur false accept at `656.3`, only 6.3 above the threshold.

## Conclusions

- The on-device gate reliably rejects dark frames but global Laplacian variance still accepts some
  motion blur.
- Bundled ML Kit finds much of the label text at zero cost. The held-out parser result was poor, but
  a labelled same-dataset regression improved it from 6.9% to 69.0%; unfamiliar layouts and OCR
  character loss remain the main extraction limitations.
- Damage output is useful only as a low-confidence prompt for review, not as a detailed diagnosis or
  measured physical area.
- This batch verifies post-capture processing on original images. DAT lifecycle, voice commands,
  queue recovery, and job-record creation are demonstrated separately in the live app.
