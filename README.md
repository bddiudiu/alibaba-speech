---
locale: en
translations:
  zh-CN: README.zh-CN.md
---
# Alibaba Cloud Speech

Generate MP3 audio or transcribe one recording at a time. Use a task to keep a public job ID for later queries and downloads. Choose the OpenAI-compatible Speech route for an immediate audio response.

## Channel setup

1. Install and enable `bddiudiu_alibaba-speech` on a New API gateway with task and provider plugin support, tested with `v1.0.0-rc.53`. Create a **Task Plugin** channel (type 61) and bind **Alibaba Cloud Speech**.
2. Enter a DashScope API key without the `Bearer` prefix. The default is `https://dashscope.aliyuncs.com`. If your workspace requires a dedicated endpoint, set its matching regional origin, for example `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com`, replacing the workspace ID. Use the origin without an API path. Clients use their New API token at the gateway.
3. Enable the appropriate groups and models. For aliases, add each public name to the channel and map it to a supported upstream model. Enable the Speech relay if needed.
4. Configure task pricing and ordinary Speech pricing separately. Keep background polling on. Set `TaskPublicAddress` or its fallback `ServerAddress` to a client-accessible gateway origin for signed downloads.

## Preventing duplicate submissions

**For `POST /v1/audio/speech`**, merge this entry into the channel's request header override. Apply it on every channel serving the model, including failover routes.

```json
{"X-Stainless-Retry-Count":"{client_header:X-Stainless-Retry-Count}"}
```

The first request must carry `X-Stainless-Retry-Count: 0`. The [OpenAI Go SDK](https://github.com/openai/openai-go/blob/v1.12.0/README.md#retries) sends a counter automatically. For a one-off curl call, send zero and leave retries off. Never hard-code zero in the channel. Missing or invalid counters and positive retry counts stop Speech before it contacts the provider. New API rc.53 may return HTTP 500 for a blocked attempt.

Speech returns inline audio without an intermediate file download. It has no persistent gateway task ID. A lost response can still leave one completed, billable synthesis. Check the first request in the usage log before starting another.

**For recoverable downloads**, submit a task once and save its public `task_id`. Retry the artifact GET with that ID while the source is valid. Task submissions accept clients without a counter and reject nonzero counts when supplied. Disable automatic POST retries for such clients and for any proxy that replays requests. Avoid gateway resubmission or failover after an ambiguous upstream timeout. A fresh POST, a reset counter or a transparent replay can create another billable job. The plugin has no shared idempotency store. If the provider returns an unknown status, the reservation may remain until a later poll or the gateway timeout.

## Models and input

| Operation | Upstream models | Required JSON fields |
| --- | --- | --- |
| Synthesis | `qwen-audio-3.0-tts-flash`, `qwen-audio-3.0-tts-plus` | `model`, `input`, `voice` |
| Recorded speech recognition | `fun-asr`, `paraformer-v2` | `model`, `audio_url` |

- Synthesis accepts plain text of up to 20,000 Unicode code points, subject to provider limits. Use `response_format: "mp3"` or omit the field. Choose a Qwen Audio 3.0 voice enabled for your account. The optional `speed` ranges from 0.5 to 2. The task route uses the completed audio URL, valid for up to 24 hours.
- Recognition accepts one provider-accessible HTTPS URL for a recording of at most one hour. Keep the URL valid until processing completes. The plugin requests audio channel 0. An optional `language` such as `zh` becomes one language hint. Send a JSON request. Multipart uploads are unsupported.
- Keep signed links private. A gateway link cannot restore an expired source file. The plugin sends no channel credential to the file host.

## Gateway endpoints

| Request | Response |
| --- | --- |
| `POST /v1/audio/speech` | MP3 bytes by default. Use `stream_format: "sse"` for audio delta and completion events. |
| `POST /alibaba-speech/v1/audio/speech` | Synthesis task ID and status |
| `POST /alibaba-speech/v1/audio/transcriptions` | Recognition task ID and status |
| `GET /alibaba-speech/v1/tasks/:task_id` | Replace `:task_id` with the public ID. Read `audio_url` for successful speech. `transcription_url` points to the JSON transcript. You can also request `GET /v1/tasks/{task_id}/artifacts/transcript/content`. |
| `POST /v1/tasks/bddiudiu_alibaba-speech` | Generic task receipt. The mapped model selects the operation. |
| `GET /v1/tasks/{task_id}` | Task status and progress |
| `GET /v1/tasks/{task_id}/artifacts` | Available artifacts and signed links |
| `GET /v1/tasks/{task_id}/artifacts/audio/content` | Download the completed MP3 through the gateway |

Wait for `SUCCESS` before downloading. A generic task receipt may initially say `queued`. Query the existing job if the status is unknown. The two plugin-specific POST routes accept the JSON fields listed above.

## Billing

Set the plugin override for each task model, for example `bddiudiu_alibaba-speech::qwen-audio-3.0-tts-flash` and `bddiudiu_alibaba-speech::fun-asr`. Plugin-specific and generic task routes share the same usage fields.

| Usage field | Price to enter | Quantity |
| --- | --- | --- |
| `characters` | USD per 1,000,000 billable characters | Under the [character counting rules](https://help.aliyun.com/zh/model-studio/model-pricing), each Han code point counts twice. Other code points count once, including spaces and punctuation. Final usage comes from `usage.characters`. Never add cumulative sentence counts. |
| `audio_seconds` | USD per second of recorded audio | `usage.duration` in seconds. |

New API displays the million-character scale using the `token` unit. The plugin reports whole counts. Missing or invalid synthesis usage leaves the original estimate in place. A measured zero is valid.

The gateway cannot inspect a remote recording before submission. Each recognition job reserves 3,600 seconds, so the account needs enough quota for that reservation. Completion uses the measured duration and releases the difference. A missing, invalid or over-limit duration fails the job and triggers a gateway refund. Limit input duration before submission, since the provider may still process and charge for an over-limit file.

**Speech** uses ordinary model billing, separate from the task override. For consistent binary and SSE charges on rc.53, choose tiered expression pricing on the public model (and any aliases). Use a fixed request price such as `tier("request", fixed(P))` after replacing `P` with your numeric USD price per request. Verify both modes against a test token. Binary audio has no task usage fields. An SSE completion can report the provider's valid character count in `input_tokens`. Use a task for character-based billing.

## Examples

Replace the gateway origin and token. Submit a recoverable synthesis task and save the returned `task_id`.

```bash
curl --fail-with-body https://gateway.example.com/v1/tasks/bddiudiu_alibaba-speech \
  -H 'Authorization: Bearer sk-...' \
  -H 'Content-Type: application/json' \
  -d '{"model":"qwen-audio-3.0-tts-flash","input":"Welcome to the show.","voice":"longanhuan_v3.6","response_format":"mp3"}'
```

Save the Speech response as an MP3 file.

```bash
curl --fail-with-body https://gateway.example.com/v1/audio/speech \
  -H 'Authorization: Bearer sk-...' \
  -H 'Content-Type: application/json' \
  -H 'X-Stainless-Retry-Count: 0' \
  -d '{"model":"qwen-audio-3.0-tts-flash","input":"Welcome to the show.","voice":"longanhuan_v3.6","response_format":"mp3"}' \
  --output speech.mp3
```

Transcribe a short recording. Replace the sample URL with one the provider can access.

```bash
curl --fail-with-body https://gateway.example.com/alibaba-speech/v1/audio/transcriptions \
  -H 'Authorization: Bearer sk-...' \
  -H 'Content-Type: application/json' \
  -d '{"model":"fun-asr","audio_url":"https://media.example.com/recording.wav"}'
```

See the provider documentation for [Qwen Audio TTS](https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api) and [recorded speech recognition](https://help.aliyun.com/zh/model-studio/fun-asr-recorded-speech-recognition-http-api).
