---
changelogVersion: 1
plugin: "bddiudiu_alibaba-speech"
version: "1.0.0"
locale: en
translations:
  zh-CN: CHANGELOG.zh-CN.md
---
# Changelog

## [1.0.0]

### Added

- Synthesize MP3 audio with `qwen-audio-3.0-tts-flash`, `qwen-audio-3.0-tts-plus` through the Speech endpoint or a downloadable task.
- Transcribe one HTTPS recording with `fun-asr`, `paraformer-v2` and retrieve the result using the public task ID.
- Report billable characters for synthesis tasks and measured seconds for transcription tasks.
- Reject marked automatic resubmissions while permitting queries and file downloads for an existing task.
