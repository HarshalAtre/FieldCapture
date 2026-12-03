# FieldCapture

FieldCapture is an Android prototype that turns a technician's hands-free walkthrough into a
structured job record. It uses Meta's Wearables Device Access Toolkit (DAT) and Mock Device Kit.

## Active implementation

The active app is the React Native project in [`mobile/`](mobile/README.md):

- React Native 0.88 with TypeScript for the screen and app workflow.
- A small Kotlin bridge for native DAT calls.
- DAT 1.0.1 and Mock Device Kit.

The repository keeps mobile code under `mobile/` so later local-server and evaluation tools can live
beside it without mixing JavaScript, Python, and dataset files.

## Constraints

- The project must cost **$0** to build and run.
- No paid APIs or trials that can begin charging.
- Code should stay small and easy to explain in a live review.

## Accessibility and evaluation limitation

The project owner has a locomotor disability that makes collecting the requested range of physical
scenes impractical. The evaluation set will therefore use freely licensed public images selected in
the app. With a DAT session active, the normal voice command triggers the accessible imported-image
quality-check, extraction, and job-record path. Imported files bypass the DAT camera frame because
Mock Device Kit's still-image setting does not replace `Stream.capturePhoto()` output in this setup.
The separate phone-camera implementation continues to use the real DAT stream and `capturePhoto()`.

This is an accessibility accommodation, but it is also an important limitation: the source scenes
were not photographed by the project owner, so this differs from the brief's request for original
scenes. Results will be labelled **imported-image evaluation** and will not be presented as proof of
real field performance. If practical, one or two family-assisted physical captures will be reported
separately as a small end-to-end smoke test, not as the full dataset. Every evaluation image must
have a recorded source URL, creator, license, and access date; only images that are free to reuse
will be included.

The first 10 sourced cases, expected results, and attribution records are in
[`evaluation/test-set/starter-10`](evaluation/test-set/starter-10/README.md).

## Current review slice

Implemented in React Native:

- DAT initialization through a Kotlin native module.
- Mock Device Kit setup for simulated Ray-Ban Meta glasses.
- Registration, device count, messages, and session state sent to TypeScript as events.
- Start, pause, resume, stop, connection-drop, and recovery controls.
- Phone camera routed through Mock Device Kit with in-stream photo capture.
- Three DAT Speech commands using the phone microphone with automatic capture actions.
- On-device brightness, blur, and center-framing checks with retake guidance.
- Offline ML Kit nameplate OCR with positioned field parsing, confidence scores, and multi-capture
  consensus.
- Persistent JSON job records, structured notes, captured evidence, and a 12-code draft line-item
  catalog.
- Persistent offline evidence queue with a free connectivity simulator and automatic upload recovery.
- Simple offline damage/discoloration and frame-coverage estimates with deliberately low confidence.
- Accessible test-image evaluation path, clearly separated from DAT camera captures and tagged in
  job evidence.
- A low-rate DAT alignment preview for Mock Device testing before capture.
- A directly installable, non-debuggable Android release APK.

Not implemented yet:

- Formal 40-frame imported-image evaluation.

## Build the React Native app

Requirements:

- Node.js 22 or newer.
- Android Studio with Android SDK 36.
- JDK 17 or newer.

```powershell
cd D:\Cozmo_Ai\mobile
npm install
npm run lint
npm test -- --runInBand
npm run build:android
```

The release APK is written to:

```text
mobile/android/app/build/outputs/apk/release/app-release.apk
```

This test APK uses the standard local Android debug certificate. It is suitable for direct testing
but not for an app store.

## Why DAT 1.0.1?

The assignment requests DAT 1.0. Version 1.0.1 stays on that API line while including fixes for
stream corruption and performance problems present in 1.0.0.

## AI and SDK guidance used

- OpenAI Codex: project scaffolding, React Native conversion, Kotlin bridge, build verification, and
  documentation.
- Meta's official `getting-started`, `permissions-registration`, `mockdevice-testing`, and
  `session-lifecycle` SDK guidance: DAT setup and lifecycle behavior.

## Speech model and cost

Mock Device Kit uses Android's on-device speech recognizer through
`MockSpeechSource.LIVE_DEVICE_ASR`. The phone microphone is used because the mock camera stream
does not provide a deterministic glasses-microphone feed. It needs no API key and costs **$0 per
job**. Recognition quality depends on the language model installed on the test phone, so the command
parser accepts a few common variants such as “name plate” and “name left.”

## Capture quality thresholds

- Brightness below `45/255`: too dark.
- Nameplate Laplacian variance below `650`: too blurry. This was raised from the initial value after
  a real motion-blurred phone capture scored about `485` and was incorrectly accepted.
- Damage-image Laplacian variance below `120`: too blurry. Damage surfaces can be naturally smooth;
  using the nameplate threshold incorrectly rejected a usable peeling-sheetrock test image at
  `156.4`.
- Less than `18%` of edge detail in the center region: subject is badly framed.

These are provisional values. They will be tuned against the required 40-frame evaluation set.

## Vision model and cost

Nameplates use the bundled ML Kit Latin Text Recognition model. It runs on the phone, is available
without a network download, needs no API key, and costs **$0 per job**. TypeScript maps positioned
OCR lines to make, model, serial number, and manufacture date, with a confidence score for every
field. Missing fields are combined across accepted retakes.

Preliminary manual testing is not the final evaluation: individual fields were detected correctly in
roughly 6 of 10 ordinary full-label attempts, while a sharp, close, well-framed capture extracted all
four required fields in one attempt. Formal accuracy will be reported only after the 40-frame test
set exists.

## Alignment preview tradeoff

The React Native screen updates its DAT alignment preview roughly once per second. Each update uses
an in-stream photo from the same Mock Device feed, compresses it, and crosses the native bridge. A
video-rate preview would compete with the real capture path and add avoidable CPU, memory, and bridge
traffic. A production video preview would instead use a dedicated native rendering surface; that is
outside this small test app's scope.

## Bad-connectivity test

The job screen has a separate upload-connectivity simulator so loss of internet does not incorrectly
stop the DAT device session. While offline, new evidence remains `pending` inside the job record in
Android AsyncStorage. That state survives an app restart. Pressing **Restore uploads** changes every
queued item to `uploaded` and records its upload time. This prototype deliberately simulates the
back-office acknowledgement instead of depending on a paid or externally hosted server.

## Review workflow

1. Implement a small feature.
2. Build and test it.
3. Present the changes for review.
4. Apply requested corrections.
5. Commit only after approval.
