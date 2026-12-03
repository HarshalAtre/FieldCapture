# FieldCapture self-captured quality-gate set

These 20 frames were captured by the project owner from a fixed/home position on 3 December 2026.
They provide original test data without requiring travel:

- `B01`-`B10`: intentionally motion-blurred or defocused frames.
- `L03`-`L12`: low-light frames ranging from dim to very dark.

No people are intentionally included. The original camera filenames and capture timestamps are
recorded in `SOURCES.csv`; the files are renamed only to make the evaluation order unambiguous.

For each frame:

1. Press **Reset test case**.
2. Choose the image through **Choose imported test image**.
3. Press **Capture nameplate** to use the stricter quality profile (`650` blur threshold).
4. Record the actual decision and brightness, blur, and center-detail values before opening the
   next frame.

The scene does not need to contain a nameplate because these cases evaluate the pre-extraction
quality gate. A blurry or low-light frame that passes is retained as a false acceptance rather than
removed from the set.
