# Research memo: Meta glasses for field estimation

Date: 4 December 2026

## What today's glasses can and cannot do

Current camera-equipped Ray-Ban Meta glasses are a useful hands-free evidence source. The current
line provides a 12 MP ultra-wide camera, high-resolution stills, up to 3K video, microphone arrays,
open-ear audio, and roughly eight to nine hours of advertised battery life depending on the model.
That is enough for a technician to collect point-of-view photos, dictate observations, hear retake
guidance, and keep both hands available. See the official
[Ray-Ban Meta specifications](https://www.ray-ban.com/usa/l/discover-ray-ban-meta-ai-glasses)
and [Meta's Gen 2 overview](https://about.fb.com/news/2025/09/ray-ban-meta-gen-2-better-battery-life-video-capture/amp/).

DAT 1.0 exposes the pieces needed for a field workflow: full-resolution camera capture, speech
recognition, motion/orientation input, and battery and thermal values. Its session API also supports
Mock Device Kit, so teams can build the phone-side workflow before obtaining glasses. Meta lists
these capabilities in the official
[DAT 1.0 announcement](https://github.com/meta/meta-wearables-dat-android/discussions/193), and its
[Android guidance](https://github.com/meta/meta-wearables-dat-android/blob/main/.github/copilot-instructions.md)
documents simulated device state and camera media.

What the glasses cannot provide is equally important. A single RGB image has no trustworthy metric
scale. It can show a stain or crack, but without a known reference or depth it cannot defensibly say
that the affected area is 2.4 square metres. Perspective, distance, head motion, shadows, glossy
surfaces, and an ultra-wide lens all change the apparent size. The camera also cannot confirm hidden
moisture, distinguish mould from similar-looking dirt, see behind drywall, or measure temperature.
Those outputs must remain low-confidence prompts for a person, not diagnoses or invoice quantities.
The capture LED, permission flow, and property consent also make privacy part of the field workflow,
not an afterthought.

## What implementation revealed beyond the happy-path docs

First, a DAT session and its camera stream are separate state machines. The app must observe both,
attach camera capability only after the session reaches `STARTED`, and create a new session after a
terminal stop. Meta's lifecycle guide states this, but the practical consequence is easy to miss:
React Native controls cannot treat `start()`, `pause()`, and `stop()` as synchronous success. Every
button must be driven by observed native state, and connection recovery must preserve pending job
data independently of the stream.

Second, Mock Device Kit is excellent for lifecycle work but not a substitute for hardware
validation. In this build it simulated pairing and a phone-camera stream, but selecting a mock still
did not replace `Stream.capturePhoto()` output reliably. We therefore kept the real DAT capture path
and added a clearly labelled imported-image evaluation path. The mock also cannot reproduce actual
head motion, lens flare, technician framing, acoustic noise, battery drain, or thermal throttling.
Our phone-mic speech fallback is disclosed for the same reason.

Third, React Native integration has a real dependency trap that the normal native setup does not
surface. DAT 1.0.1 pins Fresco `fbcore` 3.7.0 while React Native can supply a different Fresco line,
causing a launch-time `NoSuchMethodError`. We excluded DAT's transitive `fbcore` so React Native
supplies one consistent version. A Meta maintainer confirmed that this exclusion is safe for 1.0.1,
with an explicit warning to re-check it on SDK upgrades, in
[Android issue #235](https://github.com/meta/meta-wearables-dat-android/issues/235).

Finally, the hardest vision problem was not reading text but assigning it to fields. On the original
held-out labels, normalized OCR contained 18/29 expected values while the first structured parser
matched only 2/29. A labelled same-dataset parser regression reached 20/29. This is why production
telemetry must separate capture quality, raw recognition, field association, and user correction;
one overall "AI accuracy" number hides the actual failure.

## First hardware change

I would add a low-power, short-range time-of-flight depth sensor rigidly calibrated to the RGB
camera. On each damage capture it would provide distance and a sparse depth map, allowing the app to
fit the wall plane, correct perspective, reject background objects, and convert an image mask into
approximate width, height, and area with an uncertainty range. It should wake only for an explicit
capture to control power and heat, and every estimate should retain the RGB image, calibration
version, range validity, and error bound.

A work light would improve OCR and a thermal or moisture sensor would improve diagnosis, but depth is
the first change because it addresses the central estimation gap: turning visible evidence into a
repeatable physical quantity. I would validate it first on flat targets at 0.5-4 m, then on corners,
glossy tile, dark paint, and partially occluded damage against tape measurements before allowing the
result to create estimate line items automatically.
