// https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api
// https://help.aliyun.com/zh/model-studio/fun-asr-recorded-speech-recognition-http-api
export const meta = {
  "apiVersion": 1,
  "key": "bddiudiu_alibaba-speech",
  "version": "1.0.0",
  "name": {
    "en": "Alibaba Cloud Speech",
    "zh": "阿里云百炼语音"
  },
  "author": {
    "name": "bddiudiu",
    "url": "https://github.com/bddiudiu"
  },
  "description": {
    "en": "Alibaba Cloud speech synthesis and recorded audio transcription",
    "zh": "阿里云百炼语音合成与录音文件识别"
  },
  "icon": "Alibaba.Color",
  "baseUrl": "https://dashscope.aliyuncs.com",
  "auth": "api_key",
  "fetchMode": "per_task",
  "models": [
    "qwen-audio-3.0-tts-flash",
    "qwen-audio-3.0-tts-plus",
    "fun-asr",
    "paraformer-v2"
  ],
  "routes": [
    {
      "method": "POST",
      "path": "/alibaba-speech/v1/audio/speech",
      "type": "submit",
      "action": "text_to_speech",
      "decode": "synthesize",
      "render": "receipt",
      "models": [
        "qwen-audio-3.0-tts-flash",
        "qwen-audio-3.0-tts-plus"
      ]
    },
    {
      "method": "POST",
      "path": "/alibaba-speech/v1/audio/transcriptions",
      "type": "submit",
      "action": "speech_to_text",
      "decode": "transcribe",
      "render": "receipt",
      "models": [
        "fun-asr",
        "paraformer-v2"
      ]
    },
    {
      "method": "GET",
      "path": "/alibaba-speech/v1/tasks/:task_id",
      "type": "query",
      "render": "status"
    }
  ],
  "relay": [
    {
      "incoming_path": "/v1/audio/speech",
      "upstream_path": "/api/v1/services/audio/tts/SpeechSynthesizer",
      "models": [
        "qwen-audio-3.0-tts-flash",
        "qwen-audio-3.0-tts-plus"
      ],
      "converter": "plugin"
    }
  ],
  "usageSchema": {
    "characters": {
      "type": "number",
      "unit": "token",
      "description": {
        "en": "Speech synthesis unit price",
        "zh": "语音合成单价"
      }
    }
  },
  "usageExamples": [
    {
      "label": "10,000 characters",
      "facts": {
        "characters": 10000
      }
    }
  ],
  "usageProfiles": [
    {
      "models": [
        "fun-asr",
        "paraformer-v2"
      ],
      "schema": {
        "audio_seconds": {
          "type": "number",
          "unit": "second",
          "description": {
            "en": "Recorded speech recognition unit price",
            "zh": "录音文件识别单价"
          }
        }
      },
      "examples": [
        {
          "label": "60 seconds",
          "facts": {
            "audio_seconds": 60
          }
        }
      ]
    }
  ]
};

// New API exposes client headers to task hooks. For provider requests the
// channel must replace the sentinel with the client header before signRequest.
// Never block a poll or an artifact download, only a repeated submission.
function rejectAutomaticResubmit(headers) {
  for (const name of Object.keys(headers || {})) {
    if (name.toLowerCase() !== "x-stainless-retry-count") continue;
    const count = String(headers[name]).trim();
    if (count === "unverified") {
      throw new Error("Speech requires X-Stainless-Retry-Count. Forward the client header in the channel settings.");
    }
    if (count !== "0") {
      throw new Error("Automatic speech resubmission blocked. Check the original job before submitting another request.");
    }
  }
}

const TTS = meta.relay[0].models;
const ASR = meta.usageProfiles[0].models;
const MAX_SECONDS = 3600;
const MAX_CHARACTERS = 40000;

function object(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validateKeys(body, allowed) {
  if (!object(body)) throw new Error("A JSON object is required");
  for (const field of Object.keys(body)) {
    if (!allowed.includes(field)) throw new Error("Unsupported request field: " + field);
  }
}

function mediaURL(value) {
  if (typeof value !== "string" || value.length > 8192 ||
      !/^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\/[^\s#\\]*$/i.test(value)) {
    throw new Error("A valid HTTPS media URL without credentials or fragment is required");
  }
  return value;
}

function validJobID(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,256}$/.test(value);
}

function validCharacters(n) {
  return Number.isInteger(n) && n >= 0 && n <= MAX_CHARACTERS;
}

function recognition(body) {
  validateKeys(body, ["model", "audio_url", "language"]);
  const url = mediaURL(body.audio_url);
  const lang = body.language;
  if (lang !== undefined && (typeof lang !== "string" || !/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(lang))) {
    throw new Error("Invalid recognition language");
  }
  const result = { audio_url: url };
  if (lang !== undefined) result.language = lang;
  return result;
}

function synthesis(body, relay) {
  validateKeys(body, ["model", "input", "voice", "response_format", "speed", "stream_format", "stream", "background"]);
  const input = body.input;
  if (typeof input !== "string" || !input.trim()) throw new Error("input must be a non-empty string");
  if (typeof body.voice !== "string" || !body.voice.trim() || body.voice.length > 256) {
    throw new Error("A provider voice ID is required");
  }
  if (body.background !== undefined && body.background !== false) throw new Error("Use a task endpoint for background synthesis");
  if (body.response_format !== undefined && body.response_format !== "mp3") throw new Error("Only MP3 output is supported");
  if (body.stream !== undefined && body.stream !== false) throw new Error("Use stream_format on the Speech endpoint");
  if (body.stream_format !== undefined && body.stream_format !== "audio" && !(relay && body.stream_format === "sse")) {
    throw new Error("Unsupported stream_format for this endpoint");
  }
  const speed = body.speed === undefined ? 1 : body.speed;
  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) throw new Error("speed must be between 0.5 and 2");
  let length = 0;
  let characters = 0;
  for (const ch of input) {
    const cp = ch.codePointAt(0);
    if (++length > 20000 || (cp >= 0xd800 && cp <= 0xdfff) || (cp < 32 && ch !== "\t" && ch !== "\n" && ch !== "\r")) {
      throw new Error("input must contain at most 20000 valid Unicode code points");
    }
    characters += /\p{Script=Han}/u.test(ch) ? 2 : 1;
  }
  return { input, voice: body.voice.trim(), speed, characters };
}

// Native decoders retain the client model. Only the driver sees the final
// channel mapping, so aliases are checked against the route by the host.
function decode(ctx, action) {
  if (!ctx.body || ctx.body.kind !== "json" || !object(ctx.body.value)) throw new Error("A JSON object is required");
  rejectAutomaticResubmit(ctx.requestHeaders);
  const body = ctx.body.value;
  if (typeof body.model !== "string" || !body.model.trim()) throw new Error("model is required");
  if (action === "speech_to_text") recognition(body);
  else synthesis(body, false);
  return { kind: "submit", model: body.model, action, requestBody: body };
}

export const native = {
  synthesize(ctx) { return decode(ctx, "text_to_speech"); },
  transcribe(ctx) { return decode(ctx, "speech_to_text"); },
  receipt(_ctx, task) {
    return { task_id: task.task_id, status: task.status };
  },
  status(ctx, task) {
    const result = { task_id: task.task_id, status: task.status };
    if (task.status === "FAILURE") result.error = "Speech task failed";
    if (task.status !== "SUCCESS") return result;
    const artifacts = ctx.artifacts || {};
    if (artifacts.audio) result.audio_url = artifacts.audio.url;
    if (artifacts.transcript) result.transcription_url = artifacts.transcript.url;
    return result;
  },
};

// The generic task route has no native decoder. Choose the operation by the
// mapped model and never let a body field change the operation or the price.
function taskInput(ctx) {
  const model = ctx.upstreamModel || ctx.model;
  const asr = ASR.includes(model);
  if (!asr && !TTS.includes(model)) throw new Error("Unsupported speech model");
  const action = asr ? "speech_to_text" : "text_to_speech";
  if ((ctx.action === "text_to_speech" || ctx.action === "speech_to_text") && ctx.action !== action) {
    throw new Error("The model does not match the requested speech operation");
  }
  rejectAutomaticResubmit(ctx.requestHeaders);
  return { model, action, body: asr ? recognition(ctx.requestBody) : synthesis(ctx.requestBody, false) };
}

export function extractUsage(ctx) {
  if (ctx.usagePurpose === "billing_ratios") return null;
  const task = taskInput(ctx);
  // API v1 cannot probe a URL before submission. Reserve the full supported
  // hour, then require measured duration before accepting a successful result.
  if (task.action === "speech_to_text") return { audio_seconds: MAX_SECONDS };
  return { characters: task.body.characters };
}

function synthesisPayload(model, input) {
  return {
    model,
    input: { text: input.input, voice: input.voice, format: "mp3", sample_rate: 24000, rate: input.speed },
  };
}

function headers(ctx) {
  if (typeof ctx.apiKey !== "string" || !ctx.apiKey.trim()) throw new Error("Missing DashScope API key");
  return { Authorization: "Bearer " + ctx.apiKey.trim(), "Content-Type": "application/json" };
}

export function buildSubmitRequest(ctx) {
  const { model, action, body } = taskInput(ctx);
  const base = ctx.baseUrl.replace(/\/+$/, "");
  const requestHeaders = headers(ctx);
  if (action === "speech_to_text") {
    const parameters = { channel_id: [0] };
    if (body.language) parameters.language_hints = [body.language];
    requestHeaders["X-DashScope-Async"] = "enable";
    return {
      method: "POST", url: base + "/api/v1/services/audio/asr/transcription",
      headers: requestHeaders, action,
      body: { model, input: { file_urls: [body.audio_url] }, parameters },
    };
  }
  return {
    method: "POST", url: base + meta.relay[0].upstream_path,
    headers: requestHeaders, action, body: synthesisPayload(model, body),
  };
}

export function parseSubmitResponse(ctx, response) {
  const body = response.body;
  if (!object(body) || body.code || !object(body.output)) throw new Error("DashScope rejected the speech request");
  const output = body.output;
  if (ctx.action === "speech_to_text" || ASR.includes(ctx.upstreamModel || ctx.model)) {
    if (!validJobID(output.task_id) || !["PENDING", "RUNNING", "SUCCEEDED"].includes(output.task_status)) {
      throw new Error("DashScope returned no valid recognition task ID or status");
    }
    return { taskId: output.task_id, taskData: { status: output.task_status } };
  }
  if (!validJobID(ctx.publicTaskId)) throw new Error("Missing gateway task ID");
  if (!output.audio || (output.finish_reason !== undefined && output.finish_reason !== "stop")) {
    throw new Error("DashScope did not complete synthesis");
  }
  const taskData = { audio_url: mediaURL(output.audio.url) };
  const usage = object(body.usage) ? body.usage.characters : undefined;
  if (validCharacters(usage)) taskData.characters = usage;
  return { taskId: ctx.publicTaskId, taskData, immediate: { status: "SUCCESS", progress: "100%" } };
}

export function buildQueryRequest(ctx) {
  if (ctx.action !== "speech_to_text" || !validJobID(ctx.taskId)) throw new Error("A recognition task ID is required");
  return {
    method: "GET",
    url: ctx.baseUrl.replace(/\/+$/, "") + "/api/v1/tasks/" + encodeURIComponent(ctx.taskId),
    headers: headers(ctx),
  };
}

function duration(body) {
  const seconds = object(body) && object(body.usage) ? body.usage.duration : undefined;
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_SECONDS ? seconds : null;
}

export function parseTaskResult(ctx, body) {
  const output = body && body.output;
  if (!object(output) || body.code) return { status: "UNKNOWN" };
  if (ctx.taskId && output.task_id !== undefined && ctx.taskId !== output.task_id) return { status: "UNKNOWN" };
  switch (output.task_status) {
    case "PENDING": return { status: "QUEUED" };
    case "RUNNING": return { status: "IN_PROGRESS" };
    case "FAILED":
    case "CANCELED": return { status: "FAILURE", reason: "DashScope recognition failed or was canceled" };
    case "SUCCEEDED": break;
    default: return { status: "UNKNOWN" };
  }
  const results = output.results;
  if (!Array.isArray(results) || results.length !== 1 || !object(results[0])) return { status: "UNKNOWN" };
  const file = results[0];
  if (file.subtask_status === "FAILED" || file.subtask_status === "CANCELED") {
    return { status: "FAILURE", reason: "DashScope could not transcribe the file" };
  }
  if (file.subtask_status !== "SUCCEEDED") return { status: "UNKNOWN" };
  if (duration(body) === null) return { status: "FAILURE", reason: "Missing or invalid billed recognition duration" };
  return { status: "SUCCESS", progress: "100%", url: mediaURL(file.transcription_url) };
}

export function extractUsageOnComplete(ctx, result, data) {
  if (result && result.status && result.status !== "SUCCESS") return null;
  if (ctx.action === "speech_to_text") {
    const seconds = duration(data);
    return seconds === null ? null : { audio_seconds: seconds };
  }
  return data && validCharacters(data.characters) ? { characters: data.characters } : null;
}

export function listArtifacts(task) {
  if (task.status !== "SUCCESS" || !task.data) return [];
  if (task.action === "speech_to_text") {
    const results = task.data.output && task.data.output.results;
    if (!Array.isArray(results) || results.length !== 1 || !results[0] || results[0].subtask_status !== "SUCCEEDED") return [];
    return [{ key: "transcript", type: "file", mimeType: "application/json" }];
  }
  return task.data.audio_url ? [{ key: "audio", type: "audio", mimeType: "audio/mpeg" }] : [];
}

export function buildContentRequest(ctx) {
  const data = ctx.data || {};
  let url;
  if (ctx.artifactKey === "audio") url = data.audio_url;
  if (ctx.artifactKey === "transcript") {
    const files = data.output && data.output.results;
    if (Array.isArray(files) && files.length === 1 && files[0] && files[0].subtask_status === "SUCCEEDED") {
      url = files[0].transcription_url;
    }
  }
  if (!url) throw new Error("artifact_not_found");
  return { method: "GET", url: mediaURL(url), credentialless: true };
}

export function signRequest(_ctx, request) {
  if (request.method === "POST") rejectAutomaticResubmit(request.headers);
  return {};
}

// The Speech endpoint reads inline audio directly. It never starts a task
// and then follows a signed media URL on the client's behalf.
export function convertRequest(_ctx, request) {
  if (!request || !TTS.includes(request.model)) throw new Error("Unsupported speech synthesis model");
  const input = synthesis(request.body, true);
  const sse = request.body.stream_format === "sse" || request.stream === true;
  return {
    method: "POST",
    path: meta.relay[0].upstream_path,
    stream: true,
    headers: { "X-DashScope-SSE": "enable", Accept: "text/event-stream", "X-Stainless-Retry-Count": "unverified" },
    body: synthesisPayload(request.model, input),
    state: { sse, received: false },
  };
}

export function convertResponse(_ctx, response) {
  // A rejected streaming request can arrive as an ordinary HTTP error.
  // Do not relay signed URLs, provider diagnostics or a retryable 5xx.
  const status = response && response.status;
  if (status === 401 || status === 403) return { error: { status, message: "Speech provider authentication failed" } };
  if (status === 400 || status === 422) return { error: { status, message: "Speech provider rejected the request" } };
  return { error: { status: 424, message: "Speech provider did not deliver audio. Check the original request before retrying." } };
}

function streamFailure() {
  return { error: { status: 424, message: "Speech provider returned an incomplete or invalid audio stream" } };
}

export function convertStreamEvent(ctx, input) {
  const state = ctx.state || {};
  if (state.finished) return {};
  const raw = typeof input.data === "string" ? input.data.trim() : "";
  const eof = input.done === true || raw === "[DONE]";
  if (!eof && !raw) return {};
  let audio = "";
  let final = eof;
  let usage = state.characters;
  if (!eof) {
    let event;
    try {
      event = JSON.parse(raw);
    } catch (_) {
      return streamFailure();
    }
    if (!object(event) || event.code || !object(event.output)) return streamFailure();
    const output = event.output;
    if (output.audio && output.audio.data !== undefined) audio = output.audio.data;
    final = output.finish_reason === "stop";
    if (!final && !["sentence-begin", "sentence-synthesis", "sentence-end"].includes(output.type)) return streamFailure();
    if (output.type === "sentence-synthesis" && !audio) return streamFailure();
    // DashScope reports cumulative usage. Never sum sentence totals.
    if (event.usage && validCharacters(event.usage.characters)) usage = event.usage.characters;
  }
  if (typeof audio !== "string") return streamFailure();
  if (audio) {
    try {
      // Validate before emitting any chunk. Preserve its original bytes.
      if (!Uint8Array.fromBase64(audio, { lastChunkHandling: "strict" }).length) return streamFailure();
    } catch (_) {
      return streamFailure();
    }
  }
  const received = state.received === true || !!audio;
  if (final && !received) return streamFailure();
  const next = { sse: state.sse === true, received, finished: final };
  if (validCharacters(usage)) next.characters = usage;
  if (!state.sse) {
    if (!audio) return { state: next };
    return { chunks: [{ bodyBase64: audio }], contentType: "audio/mpeg", state: next };
  }
  const events = [];
  if (audio) events.push({ data: { type: "speech.audio.delta", audio } });
  if (final) {
    const done = { type: "speech.audio.done" };
    if (validCharacters(usage)) done.usage = { input_tokens: usage, output_tokens: 0, total_tokens: usage };
    events.push({ data: done });
  }
  return { events, state: next };
}
