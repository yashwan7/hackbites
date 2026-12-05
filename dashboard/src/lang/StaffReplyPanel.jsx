import { useCallback, useEffect, useState } from "react";
import { MessageSquare, Play, Send, ShieldAlert, Volume2 } from "lucide-react";
import {
  fetchLangStatus,
  fetchMessages,
  LANG_OPTIONS,
  langLabel,
  playBase64Wav,
  postMessage,
  speakText,
  STAFF_QUICK_PHRASES,
  stopActiveAudio,
  translateText,
} from "./langApi";
import "./lang.css";

export default function StaffReplyPanel({
  activeIncidentId,
  lang,
  onLangChange,
  refreshSignal = 0,
}) {
  const [targetLang, setTargetLang] = useState(lang || "kn-IN");
  const [englishText, setEnglishText] = useState("");
  const [preview, setPreview] = useState(null);
  const [messages, setMessages] = useState([]);
  const [statusMeta, setStatusMeta] = useState(null);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (lang) setTargetLang(lang);
  }, [lang]);

  const reloadFeed = useCallback(async () => {
    try {
      const [msgRes, stRes] = await Promise.all([
        fetchMessages(activeIncidentId || null),
        fetchLangStatus().catch(() => null),
      ]);
      setMessages(msgRes?.messages || []);
      if (stRes) setStatusMeta(stRes);
    } catch {
      // keep existing messages if gateway is briefly unavailable
    }
  }, [activeIncidentId]);

  useEffect(() => {
    reloadFeed();
  }, [reloadFeed, refreshSignal]);

  useEffect(() => () => stopActiveAudio(), []);

  function findOfflineTranslation(enPhrase, code) {
    const clean = enPhrase.trim().toLowerCase();
    const list = statusMeta?.fixed_phrases || [];
    for (const entry of list) {
      if ((entry.english || "").trim().toLowerCase() === clean) {
        const info = entry.languages?.[code];
        if (info?.text) {
          return {
            text: info.text,
            offlineFallback: true,
            reviewed: Boolean(info.reviewed),
          };
        }
      }
    }
    return null;
  }

  async function translateDraft(rawText, code = targetLang) {
    const clean = (rawText || "").trim();
    if (!clean) return null;
    setError("");
    if (code === "en-IN") {
      const res = {
        english: clean,
        translated: clean,
        lang: "en-IN",
        disclaimer: null,
        offlineFallback: false,
        reviewed: true,
      };
      setPreview(res);
      return res;
    }

    setBusy(true);
    try {
      const data = await translateText({
        text: clean,
        targetLanguageCode: code,
        sourceLanguageCode: "en-IN",
      });
      const res = {
        english: clean,
        translated: data.translated_text,
        lang: code,
        disclaimer: data.disclaimer || "Machine translation, verify with staff",
        offlineFallback: false,
        reviewed: true,
      };
      setPreview(res);
      return res;
    } catch {
      const cached = findOfflineTranslation(clean, code);
      if (cached) {
        const res = {
          english: clean,
          translated: cached.text,
          lang: code,
          disclaimer: cached.reviewed
            ? "Offline cached phrase"
            : "Unreviewed offline phrase — verify with native speaker",
          offlineFallback: true,
          reviewed: cached.reviewed,
        };
        setPreview(res);
        return res;
      }
      setError("Translation unavailable");
      setPreview(null);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function playSpeech(textToSpeak, code = targetLang, preferCache = false) {
    if (!textToSpeak) return;
    setError("");
    setSpeaking(true);
    try {
      const res = await speakText({
        text: textToSpeak,
        languageCode: code,
        preferCache,
      });
      if (!res?.audio_base64) {
        setError("Translation unavailable");
        setSpeaking(false);
        return;
      }
      await playBase64Wav(res.audio_base64, res.mime_type, () => setSpeaking(false));
    } catch (err) {
      setSpeaking(false);
      setError(err.message || "Translation unavailable");
    }
  }

  async function sendAndSpeak(shouldSpeak) {
    const clean = englishText.trim();
    if (!clean) return;
    let activePreview = preview;
    if (!activePreview || activePreview.english !== clean || activePreview.lang !== targetLang) {
      activePreview = await translateDraft(clean, targetLang);
    }
    if (!activePreview) return;

    setBusy(true);
    setError("");
    try {
      await postMessage({
        role: "staff",
        requestKind: activeIncidentId ? "sos" : "non_emergency",
        languageCode: targetLang,
        originalText: activePreview.english,
        englishText: activePreview.english,
        translatedText: activePreview.translated,
        incidentId: activeIncidentId || null,
        offlineFallback: activePreview.offlineFallback,
        reviewed: activePreview.reviewed,
      });
      await reloadFeed();
      if (shouldSpeak) {
        await playSpeech(
          activePreview.offlineFallback ? activePreview.english : activePreview.translated,
          targetLang,
          activePreview.offlineFallback,
        );
      }
    } catch (err) {
      setError(err.message || "Could not send staff reply.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tri-lang">
      <div className="tri-lang-meta">
        <span>
          <MessageSquare size={14} style={{ verticalAlign: "text-bottom", marginRight: 5 }} />
          Staff English reply &amp; patient playback
        </span>
        <select
          aria-label="Reply target language"
          value={targetLang}
          onChange={(e) => {
            const next = e.target.value;
            setTargetLang(next);
            onLangChange?.(next);
            if (englishText.trim()) translateDraft(englishText, next);
          }}
        >
          {LANG_OPTIONS.map((opt) => (
            <option key={opt.code} value={opt.code}>
              {opt.name} · {opt.native}
            </option>
          ))}
        </select>
      </div>

      <div className="tri-lang-phrases" role="group" aria-label="Quick staff phrases">
        {STAFF_QUICK_PHRASES.map((phrase) => (
          <button
            key={phrase}
            type="button"
            className="tri-lang-chip"
            disabled={busy}
            onClick={() => {
              setEnglishText(phrase);
              translateDraft(phrase, targetLang);
            }}
          >
            {phrase}
          </button>
        ))}
      </div>

      <div className="tri-lang-row">
        <input
          type="text"
          className="tri-lang-input"
          style={{ flex: 1, minWidth: 180 }}
          placeholder="Type reply for the room in English…"
          value={englishText}
          onChange={(e) => setEnglishText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && translateDraft(englishText, targetLang)}
        />
        <button
          type="button"
          disabled={busy || !englishText.trim()}
          onClick={() => translateDraft(englishText, targetLang)}
        >
          Translate
        </button>
      </div>

      {error && (
        <div role="alert" className="tri-lang-warn">
          <ShieldAlert size={14} style={{ verticalAlign: "text-bottom", marginRight: 6 }} />
          {error}
        </div>
      )}

      {preview && (
        <div className="tri-lang-box">
          <div className="tri-lang-meta">
            <span>{langLabel(preview.lang)} translation preview</span>
            {!preview.reviewed && (
              <span className="tri-lang-pill warn">Unreviewed — verify with speaker</span>
            )}
          </div>
          <div className="tri-lang-indic">
            <strong>{preview.translated}</strong>
          </div>
          {preview.disclaimer && <small className="tri-lang-sub">{preview.disclaimer}</small>}
          <div className="tri-lang-row">
            <button
              type="button"
              disabled={busy || speaking}
              onClick={() =>
                playSpeech(
                  preview.offlineFallback ? preview.english : preview.translated,
                  preview.lang,
                  preview.offlineFallback,
                )
              }
            >
              <Volume2 size={15} /> {speaking ? "Playing audio…" : "Play aloud"}
            </button>
            <button
              type="button"
              className="btn-primary primary"
              disabled={busy}
              onClick={() => sendAndSpeak(true)}
            >
              <Send size={14} /> Send &amp; speak to patient
            </button>
          </div>
        </div>
      )}

      <div className="tri-lang-feed" aria-label="Room communication log">
        {messages.length === 0 ? (
          <small className="tri-lang-sub">No multilingual messages logged for this session yet.</small>
        ) : (
          messages.slice(-6).map((m) => (
            <div key={m.id} className={"tri-lang-msg " + m.role}>
              <div className="tri-lang-meta">
                <span>
                  {m.role === "patient" ? "Patient" : "Staff"} · {langLabel(m.language_code)} ·{" "}
                  {m.request_kind === "sos" ? m.incident_id || "SOS" : "Non-emergency"}
                </span>
                <button
                  type="button"
                  style={{ minHeight: 32, padding: "2px 8px", fontSize: 11.5 }}
                  onClick={() =>
                    playSpeech(
                      m.role === "staff" ? m.translated_text : m.original_text,
                      m.language_code,
                      m.offline_fallback,
                    )
                  }
                >
                  <Play size={12} /> Play
                </button>
              </div>
              <div className="tri-lang-indic">
                {m.role === "patient" ? m.original_text : m.translated_text}
              </div>
              <small className="tri-lang-sub">
                English: {m.english_text || m.original_text}
                {m.disclaimer ? ` · ${m.disclaimer}` : ""}
              </small>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
