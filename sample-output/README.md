# Sample job records

These three records use genuine evidence and model output recovered from the release app's persisted
job on 4 December 2026. During testing, the prototype kept one long-lived job rather than closing a
job after each test session. For submission, I separated that record into three timestamp-based
walk-through sessions and assigned descriptive job IDs. I did not alter the captured field values,
confidence scores, quality measurements, timestamps, or upload states.

- [`walkthrough-01.json`](walkthrough-01.json): one damage capture and one structured note.
- [`walkthrough-02.json`](walkthrough-02.json): six captures from the Mock Device phone-camera feed.
- [`walkthrough-03.json`](walkthrough-03.json): one imported nameplate and one imported damage image.

The `imageUri` values are device-private paths retained to show the actual schema. Reviewers should
use the JSON as sample output; those paths are not expected to resolve on another phone.

