# FieldCapture starter test set

This is a 10-image accessibility-oriented starter set for development, not the final 40-frame
evaluation required by the brief.

Contents:

- `N01`-`N04`: nameplate/OCR cases.
- `D01`-`D04`: visible water damage and staining cases.
- `L01`-`L02`: low-light quality-gate cases.

Use each file through **Choose imported test image** in the app. With a DAT session active, the voice
or button action runs the accessible imported-image quality, extraction, and job-record path. It
does not claim that the selected file came from DAT `Stream.capturePhoto()`; the real phone-camera
path tests that separately. Record the actual quality decision, extracted values, confidence
scores, and latency without changing the expected values after seeing the result.

`EXPECTED.csv` is the initial ground truth and test purpose. `SOURCES.csv` records attribution and
licensing. The images remain under their individual source licences; inclusion here does not change
their licence.

Limitations:

- These are public web images, not scenes photographed by the project owner. Results must be called
  an imported-image evaluation.
- Several nameplates omit one or more assignment fields. Missing source fields should be scored as
  not applicable rather than counted as successful extraction.
- `N03` has a serial number redacted by the source author.
- `N04` and `L02` are intentional failure cases.

Post-run legibility note:

- `N02` is difficult for a human to read and is retained as a partial diagnostic case, not a strict
  field-accuracy score.
- `N04` is too small in the wide source image for reliable human transcription. It measures whether
  the app asks for a closer capture, not OCR field accuracy.

This note is separate from `EXPECTED.csv` so the original ground truth is not rewritten after seeing
the app's output.
