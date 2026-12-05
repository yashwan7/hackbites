const BASE = (import.meta.env.VITE_TRIARCH_API || "").replace(/\/$/, "");
const params = new URLSearchParams(location.search);
export const demoMode = params.get("mode") === "demo";

export const LANG_OPTIONS = [
  { code: "en-IN", name: "English", native: "English", short: "EN" },
  { code: "kn-IN", name: "Kannada", native: "ಕನ್ನಡ", short: "KN" },
  { code: "hi-IN", name: "Hindi", native: "हिन्दी", short: "HI" },
  { code: "ta-IN", name: "Tamil", native: "தமிழ்", short: "TA" },
  { code: "te-IN", name: "Telugu", native: "తెలుగు", short: "TE" },
];

export const STAFF_QUICK_PHRASES = [
  "Help is coming",
  "Are you in pain?",
  "Press the button if you need us",
  "Please stay calm, a nurse is on the way to Room A",
  "Can you breathe comfortably right now?",
];

export function langLabel(code) {
  const found = LANG_OPTIONS.find((x) => x.code === code);
  return found ? `${found.native} (${found.name})` : code || "Unknown";
}

export function langApiUrl(path, extra = "") {
  const sep = path.includes("?") ? "&" : "?";
  return `${BASE}/api/${path}${sep}demo=${Number(demoMode)}${extra}`;
}

export function checkMicEnvironment() {
  const isSecure =
    typeof window !== "undefined" &&
    (window.isSecureContext ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1" ||
      location.hostname === "::1");
  const supported =
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined";

  if (!isSecure) {
    return {
      supported: false,
      isSecureForMic: false,
      message:
        "Microphone capture requires HTTPS or localhost. Over LAN HTTP, use typed entry below or open on localhost/HTTPS.",
    };
  }
  if (!supported) {
    return {
      supported: false,
      isSecureForMic: true,
      message: "Audio recording is not supported in this browser. Type your message below instead.",
    };
  }
  return { supported: true, isSecureForMic: true, message: "" };
}

function operatorHeaders(extra = {}) {
  const token =
    typeof sessionStorage !== "undefined" ? sessionStorage.getItem("triarch_operator_token") : "";
  if (token) {
    return { ...extra, "X-Operator-Token": token };
  }
  return extra;
}

async function requestJson(path, init = {}, timeoutMs = 20000) {
  const isForm = typeof FormData !== "undefined" && init.body instanceof FormData;
  const headers = operatorHeaders(
    isForm || init.body === undefined
      ? init.headers || {}
      : { "Content-Type": "application/json", ...init.headers },
  );
  let res;
  try {
    res = await fetch(langApiUrl(path), {
      cache: "no-store",
      ...init,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new Error(
      e?.name === "TimeoutError" ? "Translation request timed out." : "Translation unavailable",
    );
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = data?.detail;
    throw new Error(
      typeof detail === "string"
        ? detail
        : res.status === 503 || res.status === 502 || res.status === 504
          ? "Translation unavailable"
          : `Request failed (${res.status})`,
    );
  }
  return data;
}

export function fetchLangStatus() {
  return requestJson("lang/status", { method: "GET" }, 6000);
}

export function transcribeAudio({ blob, filename, languageCode, durationS, consent }) {
  const form = new FormData();
  form.append("file", blob, filename || "patient-clip.webm");
  if (languageCode) form.append("language_code", languageCode);
  if (durationS != null) form.append("duration_s", String(Number(durationS.toFixed(2))));
  form.append("consent", consent ? "true" : "false");
  return requestJson("lang/transcribe", { method: "POST", body: form }, 28000);
}

export function translateText({ text, targetLanguageCode, sourceLanguageCode = "auto" }) {
  return requestJson(
    "lang/translate",
    {
      method: "POST",
      body: JSON.stringify({
        text,
        target_language_code: targetLanguageCode,
        source_language_code: sourceLanguageCode,
      }),
    },
    18000,
  );
}

export function speakText({ text, languageCode, preferCache = false }) {
  return requestJson(
    "lang/speak",
    {
      method: "POST",
      body: JSON.stringify({
        text,
        language_code: languageCode,
        prefer_cache: Boolean(preferCache),
      }),
    },
    22000,
  );
}

export function fetchMessages(incidentId) {
  const q = incidentId ? `lang/messages?incident_id=${encodeURIComponent(incidentId)}` : "lang/messages";
  return requestJson(q, { method: "GET" }, 8000);
}

export function postMessage({
  role,
  requestKind,
  languageCode,
  originalText,
  englishText = "",
  translatedText = "",
  incidentId = null,
  offlineFallback = false,
  reviewed = true,
}) {
  return requestJson(
    "lang/messages",
    {
      method: "POST",
      body: JSON.stringify({
        role,
        request_kind: requestKind,
        language_code: languageCode,
        original_text: originalText,
        english_text: englishText,
        translated_text: translatedText,
        incident_id: incidentId || null,
        offline_fallback: Boolean(offlineFallback),
        reviewed: Boolean(reviewed),
      }),
    },
    8000,
  );
}

export function fetchTranslatedReport(incidentId, langCode) {
  return requestJson(
    `response/incidents/${encodeURIComponent(incidentId)}/report/translated?lang=${encodeURIComponent(langCode)}`,
    { method: "GET" },
    25000,
  );
}

let activeAudio = null;
let activeUrl = null;

export function stopActiveAudio() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (activeUrl) {
    URL.revokeObjectURL(activeUrl);
    activeUrl = null;
  }
}

export function playAudioBlob(blob, onEnd) {
  stopActiveAudio();
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  activeAudio = audio;
  activeUrl = url;
  const finish = () => {
    if (activeAudio === audio) {
      activeAudio = null;
      URL.revokeObjectURL(url);
      activeUrl = null;
    }
    onEnd?.();
  };
  audio.onended = finish;
  audio.onerror = finish;
  return audio.play().catch((err) => {
    finish();
    throw err;
  });
}

export function playBase64Wav(b64, mimeType = "audio/wav", onEnd) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return playAudioBlob(new Blob([bytes], { type: mimeType || "audio/wav" }), onEnd);
}
