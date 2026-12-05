import { useEffect, useRef, useState } from "react";
import { Languages, Mic, Play, Send, ShieldAlert, Square, Trash2 } from "lucide-react";
import {
  checkMicEnvironment,
  LANG_OPTIONS,
  langLabel,
  playAudioBlob,
  postMessage,
  stopActiveAudio,
  transcribeAudio,
  translateText,
} from "./langApi";
import "./lang.css";

const MAX_SEC = 30;

export default function PatientVoicePanel({
  activeIncidentId,
  lang,
  onLangChange,
  onMessageSaved,
  compact = false,
}) {
  const [selectedLang, setSelectedLang] = useState(lang || "kn-IN");
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(MAX_SEC);
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState("");
  const [typedDraft, setTypedDraft] = useState("");
  const [preview, setPreview] = useState(null);
  const [audioBlob, setAudioBlob] = useState(null);
  const [savedNotice, setSavedNotice] = useState("");

  const recRef = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const chunksRef = useRef([]);
  const startMsRef = useRef(0);

  const currentLang = lang || selectedLang;
  const micEnv = checkMicEnvironment();

  useEffect(() => {
    if (lang) setSelectedLang(lang);
  }, [lang]);

  useEffect(() => {
    return () => {
      clearInterval(timerRef.current);
      if (recRef.current && recRef.current.state !== "inactive") {
        try {
          recRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      stopActiveAudio();
    };
  }, []);

  function pickLanguage(code) {
    setSelectedLang(code);
    onLangChange?.(code);
  }

  function stopTracks() {
    clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  async function startRecording() {
    setStatusError("");
    setSavedNotice("");
    if (recording || busy) return;
    if (!consent) {
      setStatusError("Please confirm on-screen microphone consent before recording.");
      return;
    }
    if (!micEnv.supported) {
      setStatusError(micEnv.message);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((m) =>
        MediaRecorder.isTypeSupported(m),
      );
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];
      startMsRef.current = Date.now();
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stopTracks();
        setRecording(false);
        const durationS = Math.max(0.2, Math.min(MAX_SEC, (Date.now() - startMsRef.current) / 1000));
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        if (blob.size < 64) {
          setStatusError("Recording was too short. Hold the button while speaking.");
          return;
        }
        setAudioBlob(blob);
        setBusy(true);
        try {
          const ext = (recorder.mimeType || "").includes("ogg")
            ? "ogg"
            : (recorder.mimeType || "").includes("mp4")
              ? "m4a"
              : "webm";
          const res = await transcribeAudio({
            blob,
            filename: `patient.${ext}`,
            languageCode: currentLang,
            durationS,
            consent: true,
          });
          setPreview({
            languageCode: res.language_code || currentLang,
            originalText: res.original_text,
            englishText: res.english_text || "",
            translationAvailable: res.translation_available !== false,
            disclaimer: res.disclaimer,
          });
        } catch (err) {
          setStatusError(err.message || "Translation unavailable");
        } finally {
          setBusy(false);
        }
      };
      recRef.current = recorder;
      setSecondsLeft(MAX_SEC);
      setRecording(true);
      recorder.start(250);
      timerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startMsRef.current) / 1000);
        const rem = Math.max(0, MAX_SEC - elapsed);
        setSecondsLeft(rem);
        if (rem <= 0 && recRef.current && recRef.current.state !== "inactive") {
          recRef.current.stop();
        }
      }, 250);
    } catch {
      stopTracks();
      setRecording(false);
      setStatusError("Microphone permission denied or unavailable. Use typed entry or hardware SOS.");
    }
  }

  function stopRecording() {
    if (recRef.current && recRef.current.state !== "inactive") {
      recRef.current.stop();
    }
  }

  async function prepareTyped() {
    const clean = typedDraft.trim();
    if (!clean) return;
    setStatusError("");
    setSavedNotice("");
    setAudioBlob(null);
    if (currentLang === "en-IN") {
      setPreview({
        languageCode: "en-IN",
        originalText: clean,
        englishText: clean,
        translationAvailable: true,
        disclaimer: null,
      });
      return;
    }
    setBusy(true);
    try {
      const tr = await translateText({
        text: clean,
        targetLanguageCode: "en-IN",
        sourceLanguageCode: currentLang,
      });
      setPreview({
        languageCode: currentLang,
        originalText: clean,
        englishText: tr.translated_text,
        translationAvailable: true,
        disclaimer: tr.disclaimer,
      });
    } catch {
      setPreview({
        languageCode: currentLang,
        originalText: clean,
        englishText: "",
        translationAvailable: false,
        disclaimer: "Translation unavailable",
      });
    } finally {
      setBusy(false);
    }
  }

  function discardPreview() {
    stopActiveAudio();
    setPreview(null);
    setAudioBlob(null);
    setStatusError("");
  }

  async function savePatientMessage(kind) {
    if (!preview) return;
    setBusy(true);
    setStatusError("");
    try {
      const saved = await postMessage({
        role: "patient",
        requestKind: kind,
        languageCode: preview.languageCode || currentLang,
        originalText: preview.originalText,
        englishText: preview.englishText || preview.originalText,
        translatedText: preview.englishText || preview.originalText,
        incidentId: kind === "sos" ? activeIncidentId : null,
      });
      // Immediately clear local recording blob after saving transcript.
      discardPreview();
      setTypedDraft("");
      setSavedNotice(
        kind === "sos" && saved.incident_id
          ? `Attached to SOS ${saved.incident_id}`
          : "Saved as non-emergency request",
      );
      onMessageSaved?.(saved);
    } catch (err) {
      setStatusError(err.message || "Could not save message.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tri-lang">
      <div className="tri-lang-meta">
        <span>
          <Languages size={14} style={{ verticalAlign: "text-bottom", marginRight: 5 }} />
          Patient language &amp; voice request
        </span>
        <span className="tri-lang-pill ok">SOS works offline without translation</span>
      </div>

      <div className="tri-lang-grid" role="group" aria-label="Patient language">
        {LANG_OPTIONS.map((opt) => (
          <button
            key={opt.code}
            type="button"
            className="tri-lang-btn"
            aria-pressed={currentLang === opt.code}
            onClick={() => pickLanguage(opt.code)}
          >
            <b className="tri-lang-indic">{opt.native}</b>
            <small>{opt.name}</small>
          </button>
        ))}
      </div>

      <label className="tri-lang-consent">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <span>
          Consent: allow one-time audio capture (up to 30 s). Never records continuously; audio is deleted after transcription.
        </span>
      </label>

      {!micEnv.isSecureForMic && <div className="tri-lang-warn">{micEnv.message}</div>}

      <button
        type="button"
        className={"tri-lang-talk" + (recording ? " recording" : "")}
        disabled={busy || (!consent && !recording)}
        onPointerDown={(e) => {
          if (e.button === 0 && consent && micEnv.supported) {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            startRecording();
          }
        }}
        onPointerUp={() => recording && stopRecording()}
        onPointerCancel={() => recording && stopRecording()}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            if (recording) stopRecording();
            else startRecording();
          }
        }}
      >
        {recording ? (
          <>
            <Square size={16} /> Release to stop · {secondsLeft}s remaining
          </>
        ) : busy ? (
          "Transcribing and translating…"
        ) : (
          <>
            <Mic size={16} /> Hold to speak ({langLabel(currentLang)} · max 30s)
          </>
        )}
      </button>

      {!compact && (
        <div className="tri-lang-row">
          <input
            type="text"
            className="tri-lang-input"
            style={{ flex: 1, minWidth: 180 }}
            placeholder={`Or type message in ${langLabel(currentLang)}…`}
            value={typedDraft}
            onChange={(e) => setTypedDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && prepareTyped()}
          />
          <button
            type="button"
            disabled={busy || !typedDraft.trim()}
            onClick={prepareTyped}
          >
            Preview for staff
          </button>
        </div>
      )}

      {statusError && (
        <div role="alert" className="tri-lang-warn">
          <ShieldAlert size={14} style={{ verticalAlign: "text-bottom", marginRight: 6 }} />
          {statusError}
        </div>
      )}
      {savedNotice && <div className="tri-lang-pill ok">{savedNotice}</div>}

      {preview && (
        <div className="tri-lang-box">
          <div className="tri-lang-meta">
            <span>Preview ({langLabel(preview.languageCode)})</span>
            {!preview.translationAvailable && (
              <span className="tri-lang-pill warn">Translation unavailable</span>
            )}
          </div>
          <div className="tri-lang-indic">
            <strong>Patient:</strong> {preview.originalText}
          </div>
          <div>
            <strong>English for staff:</strong>{" "}
            {preview.translationAvailable
              ? preview.englishText
              : "Translation unavailable (original kept safely)"}
          </div>
          {preview.disclaimer && (
            <small className="tri-lang-sub">{preview.disclaimer}</small>
          )}
          <div className="tri-lang-row">
            {audioBlob && (
              <button
                type="button"
                onClick={() => playAudioBlob(audioBlob).catch(() => {})}
              >
                <Play size={14} /> Replay
              </button>
            )}
            <button type="button" onClick={discardPreview}>
              <Trash2 size={14} /> Cancel
            </button>
            {activeIncidentId && (
              <button
                type="button"
                className="btn-primary primary"
                disabled={busy}
                onClick={() => savePatientMessage("sos")}
              >
                <Send size={14} /> Attach to SOS {activeIncidentId}
              </button>
            )}
            <button
              type="button"
              className={!activeIncidentId ? "btn-primary primary" : ""}
              disabled={busy}
              onClick={() => savePatientMessage("non_emergency")}
            >
              <Send size={14} /> Save non-emergency request
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
