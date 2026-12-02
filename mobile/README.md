# FieldCapture mobile app

This is the React Native version of FieldCapture. TypeScript owns the screen and app workflow. A
small Kotlin native module owns the Meta Wearables DAT calls because Meta currently provides native
Android and iOS SDKs rather than an official React Native package.

## Stack

- React Native 0.88 and React 19
- TypeScript
- Kotlin bridge for Meta Wearables DAT 1.0.1
- Meta Mock Device Kit
- Hermes JavaScript engine

Everything in this prototype is free to build and run. No paid API or trial is configured.

## Current review slice

- Create and prepare mock Ray-Ban Meta glasses.
- Send registration, device, message, and session state from Kotlin to TypeScript.
- Start and stop a DAT session from React Native.
- Stream the phone camera through Mock Device Kit and capture frames locally.
- Recognize the three field commands through DAT Speech and parse them in TypeScript.
- Reject dark, blurry, or badly centered captures before extraction.
- Extract nameplate fields offline with bundled ML Kit OCR and combine evidence across retakes.
- Show a low-rate preview from the same DAT stream to align mock captures.
- Build a directly installable Android release APK.
- Initialize React Native before DAT so both SDKs share SoLoader safely.

Damage extraction, persistence, and job records are not included in
this slice.

## Commands

```powershell
npm install
npm test -- --runInBand
npm run lint
npm run build:android
```

The release APK is written to `android/app/build/outputs/apk/release/app-release.apk`.

## DAT compatibility note

DAT 1.0.1 and React Native both use Meta's Fresco libraries. DAT's transitive `fbcore` dependency is
excluded so React Native supplies a single consistent Fresco version. Meta confirmed this approach
for React Native integrations in `meta/meta-wearables-dat-android#235`.

## AI and SDK guidance

- OpenAI Codex: project scaffolding, the Kotlin bridge, TypeScript screen, builds, and review fixes.
- Meta `getting-started`, `mockdevice-testing`, and `session-lifecycle` skills: DAT initialization,
  mock glasses setup, state observation, and terminal-session handling.
