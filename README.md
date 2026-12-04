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

## Architecture

```mermaid
flowchart LR
    Tech[Technician] -->|voice and point-of-view scene| Glasses[Meta glasses]
    Phone[Phone camera and microphone] --> Mock[Mock Device Kit]
    Glasses --> DAT[Meta DAT 1.0.1]
    Mock --> DAT

    subgraph Android[Android application]
        subgraph Native[Kotlin native layer]
            DAT --> Bridge[DatModule bridge]
            Bridge --> Capture[Session, speech and camera capture]
            Capture --> Analysis[Quality gate, ML Kit OCR and damage heuristic]
        end

        subgraph ReactNative[React Native and TypeScript]
            UI[Technician UI and state controls]
            Commands[Voice command and OCR field parsers]
            Job[Job schema and line-item mapper]
            Queue[Offline evidence queue]
        end

        Bridge <-->|actions and state events| UI
        Analysis -->|OCR, quality and damage fields| Commands
        UI --> Commands --> Job --> Queue
        Job <--> Store[(AsyncStorage job record)]
        Queue <--> Store
    end

    Queue -->|simulated upload acknowledgement| BackOffice[Back-office boundary]
    TestSet[Original 40-frame test set] -->|developer evaluation path| Analysis
    Commands --> Reports[Raw and parsed evaluation JSON]
```

## Constraints

- The project must cost **$0** to build and run.
- No paid APIs or trials that can begin charging.
- Code should stay small and easy to explain in a live review.

## Accessibility and evaluation limitation

The project owner has a locomotor disability that makes collecting the requested range of physical
scenes independently impractical. The formal evaluation therefore uses 20 original household
nameplate/damage photos captured with help from the owner's brother and 20 original low-light/blur
photos captured by the owner from a fixed position. All scenes are from the family home, were used
with permission, and intentionally contain no people.

Images are selected in the app. With a DAT session active, the normal voice command triggers the
accessible imported-image quality-check, extraction, and job-record path. Imported files bypass the
DAT camera frame because Mock Device Kit's still-image setting does not replace
`Stream.capturePhoto()` output in this setup. The normal camera implementation still uses the DAT
stream and `capturePhoto()`.

This means the 40-frame results measure real on-device post-capture processing, but not DAT
transport or real-glasses camera performance. The complete original set, provenance, and frozen
ground truth are in [`evaluation/test-set`](evaluation/test-set/README.md). Earlier public images
used during initial development were removed from the final repository and are excluded from every
formal score.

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

These were the final values used for the documented 40-frame evaluation. The gate sent all 10
low-light cases and 8 of 10 intentionally blurred cases to retake. The two false accepts are
documented rather than tuning the threshold after seeing the held-out set.

## Vision model and cost

Nameplates use the bundled ML Kit Latin Text Recognition model. It runs on the phone, is available
without a network download, needs no API key, and costs **$0 per job**. TypeScript maps positioned
OCR lines to make, model, serial number, and manufacture date, with a confidence score for every
field. Missing fields are combined across accepted retakes.

On 10 original household labels held out from parser development, the structured parser matched only
2 of 29 eligible fields (6.9%). Normalized raw OCR contained 18 of 29 (62.1%), identifying layout and
field association as the main weakness, with small-text OCR substitutions as a second cause. No
formal-set-driven parser fix is included in that number. Earlier public-image development runs are
not presented as formal accuracy. A focused parser update
reached 20 of 29 fields (69.0%) on the same original frames. That number demonstrates a measured fix
but is explicitly reported as a same-dataset regression, not fresh generalization accuracy.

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
