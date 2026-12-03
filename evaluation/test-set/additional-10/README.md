# FieldCapture additional 10 cases

This group adds six readable nameplates and four damage scenes to the original starter set.
Together, the two sourced groups contain 20 frames: 10 nameplates, 8 damage scenes, and 2
low-light scenes.

Use each file through **Choose imported test image**. Reset the test case before every image and
record the quality decision, extracted fields, confidence values, and latency. `EXPECTED.csv`
contains the ground truth available from the visible plate or source description. A field that is
absent from the source is not applicable and must not be counted as an extraction failure.

The planned final 40-frame evaluation is:

- 20 sourced development frames: the starter 10 plus these additional 10.
- 10 self-captured low-light frames.
- 10 self-captured blurry frames.

The sourced frames are an accessibility accommodation and remain separate from the self-captured
quality-gate frames. `SOURCES.csv` records the creator, licence, source page, access date, and
download change for every file.
