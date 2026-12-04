# FieldCapture

I built FieldCapture as an Android prototype that turns a technician's hands-free walkthrough into
a structured job record. It uses Meta's Wearables Device Access Toolkit (DAT) and Mock Device Kit.

## Submission deliverables

| Deliverable | Location |
| --- | --- |
| Code | [`mobile/`](mobile/README.md), with the complete implementation history in this repository |
| README | This page: setup, architecture, decisions, limitations, costs, and my two-week plan |
| Demo video | [3:03 full walkthrough on Google Drive](https://drive.google.com/file/d/14VmCSfTeFJlDl1QSvc0kEt11u5Hss9Iv/view?usp=sharing) |
| Evaluation report | [`evaluation/EVALUATION_REPORT.md`](evaluation/EVALUATION_REPORT.md), backed by the [`40-frame test set`](evaluation/test-set/README.md) |
| Research memo | [`research/RESEARCH_MEMO.md`](research/RESEARCH_MEMO.md) |
| Three sample job records | [`sample-output/`](sample-output/README.md) |

## Implementation

My app is the React Native project in [`mobile/`](mobile/README.md):

- React Native 0.88 with TypeScript for the screen and app workflow.
- A small Kotlin bridge for native DAT calls.
- DAT 1.0.1 and Mock Device Kit.

I keep the mobile code under `mobile/` so later local-server and evaluation tools can live beside it
without mixing JavaScript, Python, and dataset files.

## Architecture

```mermaid
flowchart LR
    Tech[Technician] --> Device[Meta glasses or Mock Device]
    Device --> Bridge[Kotlin DAT bridge]
    Bridge --> Analysis[On-device capture and analysis]
    Analysis --> App[React Native workflow]
    App --> Record[(Job record and offline queue)]
    Record --> BackOffice[Back-office boundary]

    TestSet[Original 40-frame test set] -.-> Analysis
    App -.-> Reports[Evaluation reports]
```

## Constraints

- I kept the project at **$0** to build and run.
- I did not use paid APIs or trials that can begin charging.
- I kept the code small and easy to explain in a live review.

## Accessibility and evaluation limitation

I have a locomotor disability, which makes collecting the requested range of physical scenes
independently impractical. My formal evaluation therefore uses 20 original household
nameplate/damage photos captured with help from my brother and 20 original low-light/blur photos I
captured from a fixed position. All scenes are from my family home, were used with permission, and
intentionally contain no people.

I can select images in the app. With a DAT session active, the normal voice command triggers my
accessible imported-image quality-check, extraction, and job-record path. Imported files bypass the
DAT camera frame because Mock Device Kit's still-image setting does not replace
`Stream.capturePhoto()` output in this setup. The normal camera implementation still uses the DAT
stream and `capturePhoto()`.

This means my 40-frame results measure real on-device post-capture processing, but not DAT
transport or real-glasses camera performance. The complete original set, provenance, and frozen
ground truth are in [`evaluation/test-set`](evaluation/test-set/README.md). Earlier public images
I used during initial development were removed from the final repository and are excluded from
every formal score.

## What I implemented

I implemented the following in React Native:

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
- Persistent offline evidence queue driven by real Android connectivity with automatic recovery.
- Simple offline damage/discoloration and frame-coverage estimates with deliberately low confidence.
- Explicit `possible damage`/`no clear damage` wording so a completed heuristic is not presented as
  confirmed damage detection.
- Accessible test-image evaluation path, clearly separated from DAT camera captures and tagged in
  job evidence.
- A low-rate DAT alignment preview for Mock Device testing before capture.
- A directly installable, non-debuggable Android release APK.
- A repeatable in-app 40-frame batch evaluator with raw and parsed JSON output.
- A measured evaluation report covering quality gates, field accuracy, latency, cost, and failures.

The completed results are in
[`evaluation/EVALUATION_REPORT.md`](evaluation/EVALUATION_REPORT.md). On the original held-out set,
the quality gate rejected **10/10 low-light** and **8/10 intentionally blurred** frames. Strict
structured nameplate accuracy was only **2/29 fields (6.9%)**, while normalized raw OCR contained
**18/29 (62.1%)**. This poor parser generalization is reported as a limitation rather than hidden by
tuning on the formal set. A clearly labelled same-dataset parser regression reached **20/29
(69.0%)**; the held-out 6.9% score remains preserved.

The one-page hardware and SDK assessment is in
[`research/RESEARCH_MEMO.md`](research/RESEARCH_MEMO.md).

I included three JSON job records in [`sample-output/`](sample-output/README.md). They contain real
captured values recovered from the app and are grouped into timestamp-based test walkthroughs; the
derivation is documented so the samples are not presented as independently persisted jobs.

## Setup in under 10 minutes

On a clean Android development machine, setup takes less than 10 minutes once the standard Android
toolchain is installed. Downloading Android Studio and an Android SDK is a one-time prerequisite and
is not included in that estimate.

I used:

- Git and `adb`.
- Node.js 22 or newer.
- Android Studio with Android SDK 36.
- JDK 17 or newer.
- An Android 10 or newer phone with USB debugging enabled.

The app needs no API keys, paid account, backend, or environment file. From PowerShell:

```powershell
git clone https://github.com/HarshalAtre/FieldCapture.git
cd FieldCapture\mobile
npm ci
npm run lint
npm test -- --runInBand
npm run build:android
adb install -r .\android\app\build\outputs\apk\release\app-release.apk
```

On macOS or Linux, I can build from `mobile/android` with `./gradlew assembleRelease`. The APK is
written to `mobile/android/app/build/outputs/apk/release/app-release.apk`. It is non-debuggable and
uses the standard local Android debug certificate, so it is suitable for direct testing but not an
app store.

For the first run:

1. I grant the requested camera, microphone, notification, and media permissions.
2. I tap **Set up mock glasses** and select the phone camera source.
3. I tap **Start session** and wait for `Session: Started`.
4. I can then use `capture nameplate`, `capture damage, kitchen, north wall`, or `add note`.

The release APK contains the JavaScript bundle, so Metro does not need to run. If Gradle cannot find
the SDK, I open the project once in Android Studio or set `ANDROID_HOME` to the installed SDK path.

## Why DAT 1.0.1?

The assignment requests DAT 1.0. I chose version 1.0.1 because it stays on that API line while
including fixes for stream corruption and performance problems present in 1.0.0.

## AI and SDK guidance used

- I used OpenAI Codex throughout the repository for project scaffolding, the React Native
  conversion, Kotlin bridge work, build verification, evaluation tooling, and documentation.
- I used Meta's official `getting-started`, `permissions-registration`, `mockdevice-testing`, and
  `session-lifecycle` SDK guidance while implementing DAT setup and lifecycle behavior.

## Speech model and cost

I use Android's on-device speech recognizer through `MockSpeechSource.LIVE_DEVICE_ASR` in Mock
Device Kit. I use the phone microphone because the mock camera stream does not provide a
deterministic glasses-microphone feed. It needs no API key and costs **$0 per job**. Recognition
quality depends on the language model installed on the test phone, so my command parser accepts a
few common variants such as `name plate` and `name left`.

## Capture quality thresholds

- Brightness below `45/255`: too dark.
- Nameplate Laplacian variance below `650`: too blurry. This was raised from the initial value after
  a real motion-blurred phone capture scored about `485` and was incorrectly accepted.
- Damage-image Laplacian variance below `120`: too blurry. Damage surfaces can be naturally smooth;
  using the nameplate threshold incorrectly rejected a usable peeling-sheetrock test image at
  `156.4`.
- Less than `18%` of edge detail in the center region: subject is badly framed.

I used these final values for the documented 40-frame evaluation. The gate sent all 10 low-light
cases and 8 of 10 intentionally blurred cases to retake. I documented the two false accepts rather
than tuning the threshold after seeing the held-out set.

## Vision model and cost

For nameplates, I use the bundled ML Kit Latin Text Recognition model. It runs on the phone, is
available without a network download, needs no API key, and costs **$0 per job**. My TypeScript code
maps positioned OCR lines to make, model, serial number, and manufacture date, with a confidence
score for every field. It combines missing fields across accepted retakes.

On 10 original household labels held out from parser development, my structured parser matched only
2 of 29 eligible fields (6.9%). Normalized raw OCR contained 18 of 29 (62.1%), identifying layout and
field association as the main weakness, with small-text OCR substitutions as a second cause. I did
not include a formal-set-driven parser fix in that number or present earlier public-image development
runs as formal accuracy. My focused parser update reached 20 of 29 fields (69.0%) on the same
original frames. I report that as a measured same-dataset regression, not fresh generalization
accuracy.

## Alignment preview tradeoff

I update the DAT alignment preview roughly once per second. Each update uses an in-stream photo from
the same Mock Device feed, compresses it, and crosses the native bridge. A video-rate preview would
compete with the real capture path and add avoidable CPU, memory, and bridge traffic. In production,
I would use a dedicated native rendering surface for video-rate preview; that is outside this small
test app's scope.

## Bad-connectivity test

I use Android `ConnectivityManager` to report whether the phone has validated internet without
coupling internet loss to the DAT device session. With Wi-Fi and mobile data disabled, new evidence
remains `pending` in the AsyncStorage job record and survives an app restart. Restoring either
connection automatically replays every queued item, records its upload time, and updates the UI
without a button. I still record a local simulated back-office acknowledgement rather than depend
on a paid or externally hosted server.

I manually verified this on the release APK on 4 December 2026: the app changed to offline when I
disabled Wi-Fi and mobile data, retained pending damage evidence across an app restart, and
automatically cleared the pending queue when validated internet returned.

## What I would do with two more weeks

### Week 1: capture quality and model accuracy

- I would test on real Meta glasses with five technicians across varied lighting, movement, label
  layouts, and wall materials.
- I would instrument capture retries, latency, battery use, OCR confidence, and command failures.
- I would add a small correction screen, freeze a fresh held-out set, and improve field association
  without tuning against that test set.
- I would replace the damage color heuristic with an on-device segmentation model and calibrated
  confidence, while keeping uncertain results explicitly reviewable.

### Week 2: production workflow

- I would connect the queue to an authenticated backend with encrypted transport, idempotent
  retries, and server acknowledgements.
- I would evaluate a reference marker, tape-measure workflow, or depth-capable hardware for actual
  dimensions and report uncertainty instead of implying glasses-only measurement.
- I would add CI, native lifecycle tests, queue recovery tests, production signing, and privacy and
  retention controls.
- I would run a small field pilot, review failures with technicians, and use the results to decide
  whether the workflow is ready beyond a prototype.

## Review workflow I used

1. I implemented a small feature.
2. I built and tested it.
3. I presented the changes for review.
4. I applied requested corrections.
5. I committed after approval.
