import React, { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from './ui/Card';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Badge } from './ui/Badge';
import { useAuth } from '../context/AuthContext';
import { aiAPI } from '../lib/api';
import { Send, Bot, User, X, Phone } from 'lucide-react';

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Auto (EN/HI/PA)' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिंदी (Hindi)' },
  { value: 'pa', label: 'ਪੰਜਾਬੀ (Punjabi)' },
];

const WELCOME_MESSAGES = {
  auto: 'Namaste / Sat Sri Akal! Describe your symptoms in English, Hindi, or Punjabi. I will check your health context and clinical guidelines.',
  en: 'Hello! Describe your symptoms and I will provide clinical triage guidance grounded in your health records.',
  hi: 'नमस्ते! कृपया अपने लक्षण बताएं (हिंदी, अंग्रेजी या पंजाबी में)। मैं आपके स्वास्थ्य रिकॉर्ड के आधार पर मार्गदर्शन दूंगा।',
  pa: 'ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ! ਕਿਰਪਾ ਕਰਕੇ ਆਪਣੇ ਲੱਛਣ ਦੱਸੋ। ਮੈਂ ਤੁਹਾਡੇ ਸਿਹਤ ਰਿਕਾਰਡ ਦੇ ਆਧਾਰ ਤੇ ਮਦਦ ਕਰਾਂਗਾ।',
};

function detectScriptLang(text, preferredLang) {
  if (preferredLang && preferredLang !== 'auto') return preferredLang;
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0A00-\u0A7F]/.test(text)) return 'pa';
  if (/\b(?:mainu|menu|taap|saah|dhid|vich|pichle|dinan|ton)\b/i.test(text)) return 'pa';
  if (/\b(?:mereko|mujhe|bukhar|bukhaar|kamzori|kamjori|thakan|khansi|zukam|dard|saans|chakkar|ulti|dast|dinn|hai)\b/i.test(text)) return 'hi';
  return 'en';
}

function buildOfflineFallback(query, preferredLang, serverFallback) {
  const lang = detectScriptLang(query, preferredLang);
  const redFlagPattern =
    /(chest pain|breath|shortness of breath|unconscious|seizure|bleeding|stroke|सीने में दर्द|सांस|बेहोश|ਛਾਤੀ ਵਿੱਚ ਦਰਦ|ਸਾਹ|ਬੇਹੋਸ਼)/i;
  const isUrgent = redFlagPattern.test(query);

  if (serverFallback?.guidance && lang === 'en') {
    return {
      text: serverFallback.guidance,
      language: lang,
      urgency: isUrgent ? 'emergency' : serverFallback.urgency || 'routine',
      redFlag: isUrgent,
      redFlagReasons: isUrgent ? ['Urgent symptom reported while offline'] : [],
      citations: [{ id: 'OFFLINE-CACHE', title: 'Low-Bandwidth Essential Triage Guide' }],
      offline: true,
    };
  }

  const messagesByLang = {
    hi: isUrgent
      ? 'चेतावनी: गंभीर लक्षण बताए गए हैं। तुरंत 108 पर कॉल करें या नजदीकी नाभा सिविल अस्पताल आपातकालीन विभाग जाएं। (ऑफलाइन सुरक्षा मार्गदर्शन)'
      : 'कम नेटवर्क मोड: आराम करें, पर्याप्त पानी पिएं और तापमान/लक्षणों पर नजर रखें। यदि लक्षण 48 घंटे से अधिक रहें या बढ़ें, तो डॉक्टर से परामर्श करें। आपातकाल में 108 पर कॉल करें।',
    pa: isUrgent
      ? 'ਚੇਤਾਵਨੀ: ਗੰਭੀਰ ਲੱਛਣ ਦੱਸੇ ਗਏ ਹਨ। ਤੁਰੰਤ 108 ਤੇ ਕਾਲ ਕਰੋ ਜਾਂ ਨੇੜਲੇ ਨਾਭਾ ਸਿਵਲ ਹਸਪਤਾਲ ਐਮਰਜੈਂਸੀ ਵਿੱਚ ਜਾਓ। (ਆਫਲਾਈਨ ਸੁਰੱਖਿਆ ਸਲਾਹ)'
      : 'ਘੱਟ ਨੈੱਟਵਰਕ ਮੋਡ: ਆਰਾਮ ਕਰੋ, ਪੂਰਾ ਪਾਣੀ ਪੀਓ ਅਤੇ ਬੁਖਾਰ/ਲੱਛਣਾਂ ਦੀ ਨਿਗਰਾਨੀ ਕਰੋ। ਜੇ ਲੱਛਣ 48 ਘੰਟਿਆਂ ਤੋਂ ਵੱਧ ਰਹਿਣ ਜਾਂ ਵਧਣ ਤਾਂ ਡਾਕਟਰ ਨਾਲ ਸਲਾਹ ਕਰੋ। ਐਮਰਜੈਂਸੀ ਲਈ 108 ਤੇ ਕਾਲ ਕਰੋ।',
    en: isUrgent
      ? 'Warning: Urgent clinical symptoms reported. Call 108 immediately or visit Nabha Civil Hospital Emergency. (Offline safety guidance)'
      : 'Low-bandwidth fallback: Rest, stay well hydrated, and monitor temperature and breathing. Book a doctor consultation if symptoms worsen or persist beyond 48 hours. Call 108 for emergencies.',
  };

  return {
    text: messagesByLang[lang] || messagesByLang.en,
    language: lang,
    urgency: isUrgent ? 'emergency' : 'routine',
    redFlag: isUrgent,
    redFlagReasons: isUrgent ? ['Urgent symptom keywords detected offline'] : [],
    citations: [{ id: 'OFFLINE-CACHE', title: 'Low-Bandwidth Essential Triage Guide' }],
    offline: true,
  };
}

export const HealthChatbot = ({ isOpen, onClose, targetPatient = null }) => {
  const { user } = useAuth();
  const [language, setLanguage] = useState('auto');
  const [showEvals, setShowEvals] = useState(false);
  const [evalSummary, setEvalSummary] = useState(null);
  const [evalLoading, setEvalLoading] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: 'assistant',
      text: WELCOME_MESSAGES.auto,
      language: 'en',
      urgency: 'routine',
      redFlag: false,
      citations: [],
      patientContextUsed: null,
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

  const loadEvals = async () => {
    const next = !showEvals;
    setShowEvals(next);
    if (next && !evalSummary && !evalLoading) {
      setEvalLoading(true);
      try {
        const res = await aiAPI.getEvalSummary();
        setEvalSummary(res.data?.data || res.data || null);
      } catch {
        setEvalSummary({ unavailable: true });
      } finally {
        setEvalLoading(false);
      }
    }
  };

  const handleSend = async () => {
    if (!input.trim() || loading) return;

    const userMessage = input.trim();
    const historyPayload = messages.slice(-6).map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.text,
    }));

    setMessages((prev) => [...prev, { role: 'user', text: userMessage }]);
    setInput('');
    setLoading(true);

    try {
      const patientId =
        targetPatient?.id ||
        (user?.role === 'patient' ? user.id || user._id || null : null);
      const res = await aiAPI.triage({
        patientId,
        query: userMessage,
        language,
        history: historyPayload,
      });

      const data = res.data?.data || res.data || {};
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.response || 'Please consult a healthcare professional.',
          language: data.language || 'en',
          urgency: data.urgency || 'routine',
          redFlag: Boolean(data.red_flag || data.escalation?.required),
          redFlagReasons: data.red_flag_reasons || [],
          escalation: data.escalation || null,
          doctorForwarded: Boolean(data.doctor_forwarded),
          forwardedDoctor: data.forwarded_doctor || null,
          citations: Array.isArray(data.citations) ? data.citations : [],
          patientContextUsed: data.patient_context_used || null,
          clinicalChecks: data.clinical_checks || null,
          mode: data.mode || null,
          offline: false,
        },
      ]);
    } catch (error) {
      const fallbackData = buildOfflineFallback(
        userMessage,
        language,
        error?.response?.data?.fallback
      );
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          ...fallbackData,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  const urgencyBadgeClass = (urgency) => {
    if (urgency === 'emergency') return 'bg-red-100 text-red-800 border-red-300';
    if (urgency === 'urgent') return 'bg-orange-100 text-orange-800 border-orange-300';
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  };

  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="health-triage-title"
    >
      <Card
        className="flex flex-col bg-white w-full max-w-2xl max-h-[88vh] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <CardHeader className="flex flex-row items-center justify-between py-3 px-4 border-b bg-white">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Bot className="h-5 w-5" />
            </span>
            <div>
              <CardTitle id="health-triage-title" className="text-base font-semibold">
                AI Clinical Triage Assistant
              </CardTitle>
              <p className="text-xs text-muted-foreground">
                {targetPatient?.name
                  ? `Patient Context: ${targetPatient.name}`
                  : 'Multilingual EN / हिंदी / ਪੰਜਾਬੀ • Patient-aware guidance'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant={showEvals ? 'default' : 'outline'}
              size="sm"
              onClick={loadEvals}
              className="h-8 text-xs px-2.5"
            >
              RAG Evals
            </Button>
            <label htmlFor="triage-language" className="sr-only">
              Language
            </label>
            <select
              id="triage-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs font-medium"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close assistant">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>

        <CardContent className="flex-1 flex flex-col p-4 bg-white overflow-hidden">
          {showEvals && (
            <section
              aria-label="RAG Architecture and Evaluation Metrics"
              className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  RAG Vector Store &amp; Evaluation Showcase
                </span>
                {evalSummary && !evalSummary.unavailable && (
                  <span className="rounded-full bg-emerald-100 text-emerald-900 px-2 py-0.5 font-medium">
                    {evalSummary.vector_store === 'cloudflare_vectorize'
                      ? `Cloudflare Vectorize (${evalSummary.cloudflare_vectorize_index})`
                      : 'Local Hybrid Vector Store'}
                    {' • '}
                    {evalSummary.mode}
                  </span>
                )}
              </div>
              {evalLoading && <p className="text-muted-foreground">Loading RAG evaluation report...</p>}
              {evalSummary?.unavailable && (
                <p className="text-muted-foreground">Evaluation summary unavailable offline.</p>
              )}
              {evalSummary && !evalSummary.unavailable && (
                <>
                  <div className="text-slate-700">
                    Indexed KB: <strong>{evalSummary.knowledge_base?.total_documents ?? 0}</strong> docs (
                    {evalSummary.knowledge_base?.curated_icmr_who ?? 0} Curated ICMR/WHO +{' '}
                    {evalSummary.knowledge_base?.medquad_nih ?? 0} NIH MedQuAD)
                  </div>
                  {evalSummary.eval_report?.metrics && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {Object.entries(evalSummary.eval_report.metrics).map(([metric, score]) => (
                        <div key={metric} className="rounded border bg-white px-2 py-1.5">
                          <div className="text-[11px] text-muted-foreground capitalize">
                            {metric.replace(/_/g, ' ')}
                          </div>
                          <div className="font-semibold text-slate-900 tabular-nums">
                            {(Number(score) * 100).toFixed(1)}%
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          )}

          {messages.length === 1 && (
            <div className="flex flex-wrap gap-1.5 mb-3">
              {(targetPatient?.id
                ? [
                    'Summarize this patient’s vitals trend and medication risks',
                    'Are Metformin and Losartan interacting with current fever?',
                  ]
                : [
                    'Check my latest vitals & medicines — mereko kamzori hai',
                    'mereko bukhar hai 2 dinn se',
                    'I have severe chest pain and sweating',
                  ]
              ).map((promptText, pIdx) => (
                <button
                  key={pIdx}
                  type="button"
                  onClick={() => setInput(promptText)}
                  className="rounded-full border border-slate-200 bg-slate-50 hover:bg-slate-100 px-2.5 py-1 text-[11px] text-slate-800 transition-colors"
                >
                  {promptText}
                </button>
              ))}
            </div>
          )}

          <section
            ref={scrollRef}
            aria-live="polite"
            className="flex-1 overflow-y-auto space-y-4 mb-3 pr-1"
          >
            {messages.map((msg, idx) => (
              <article
                key={idx}
                className={`flex gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`flex items-start gap-2 max-w-[88%] ${
                    msg.role === 'user' ? 'flex-row-reverse' : ''
                  }`}
                >
                  <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0 mt-0.5">
                    {msg.role === 'user' ? (
                      <User className="h-3.5 w-3.5 text-primary" />
                    ) : (
                      <Bot className="h-3.5 w-3.5 text-primary" />
                    )}
                  </div>

                  <div className="space-y-2">
                    {msg.role === 'assistant' && msg.redFlag && (
                      <aside
                        role="alert"
                        className="rounded-lg border-2 border-red-500 bg-red-50 p-3 text-red-900"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-semibold text-sm">
                            <svg
                              width="18"
                              height="18"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              className="text-red-600 shrink-0"
                              aria-hidden="true"
                            >
                              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                              <line x1="12" y1="9" x2="12" y2="13" />
                              <line x1="12" y1="17" x2="12.01" y2="17" />
                            </svg>
                            <span>Emergency Escalation Required</span>
                          </div>
                          <a
                            href="tel:108"
                            className="inline-flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700"
                          >
                            <Phone className="h-3 w-3" />
                            Call 108
                          </a>
                        </div>
                        {msg.redFlagReasons?.length > 0 && (
                          <ul className="mt-1.5 list-disc list-inside text-xs space-y-0.5">
                            {msg.redFlagReasons.map((reason, rIdx) => (
                              <li key={rIdx}>{reason}</li>
                            ))}
                          </ul>
                        )}
                        {msg.doctorForwarded && (
                          <div className="mt-2 rounded border border-red-300 bg-white/80 px-2.5 py-1.5 text-xs font-medium text-red-950">
                            Critical Alert Forwarded to{' '}
                            {msg.forwardedDoctor?.name || 'On-Call Doctor'}
                            {msg.forwardedDoctor?.hospital ? ` (${msg.forwardedDoctor.hospital})` : ''}
                          </div>
                        )}
                      </aside>
                    )}

                    <div
                      className={`p-3 rounded-lg text-sm whitespace-pre-line ${
                        msg.role === 'user'
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted/70 text-foreground border border-border/60'
                      }`}
                    >
                      {msg.text}
                    </div>

                    {msg.role === 'assistant' && (idx > 0 || msg.offline) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {msg.urgency && (
                          <Badge variant="outline" className={urgencyBadgeClass(msg.urgency)}>
                            {msg.urgency.toUpperCase()}
                          </Badge>
                        )}
                        {msg.clinicalChecks?.triage_stage === 'clarifying' && !msg.redFlag && (
                          <Badge variant="outline" className="bg-indigo-50 text-indigo-800 border-indigo-200">
                            VERIFYING SYMPTOMS
                          </Badge>
                        )}
                        {msg.clinicalChecks?.triage_stage === 'concluding' && !msg.redFlag && idx > 0 && (
                          <Badge variant="outline" className="bg-teal-50 text-teal-800 border-teal-200">
                            CONCLUSION
                          </Badge>
                        )}
                        {msg.language && (
                          <Badge variant="outline" className="uppercase">
                            {msg.language}
                          </Badge>
                        )}
                        {msg.offline && (
                          <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300">
                            Offline Fallback
                          </Badge>
                        )}
                        {msg.patientContextUsed &&
                          (msg.patientContextUsed.has_vitals ||
                            msg.patientContextUsed.active_medications?.length > 0 ||
                            msg.patientContextUsed.recent_consultations_count > 0) && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-blue-800">
                              <svg
                                width="12"
                                height="12"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                aria-hidden="true"
                              >
                                <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                              </svg>
                              Patient Records Used
                            </span>
                          )}
                      </div>
                    )}

                    {msg.role === 'assistant' && msg.clinicalChecks?.medication_alerts?.length > 0 && (
                      <div className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
                        <span className="font-semibold">Medication Safety Check: </span>
                        {msg.clinicalChecks.medication_alerts.join(' • ')}
                      </div>
                    )}

                    {msg.role === 'assistant' && msg.clinicalChecks?.checks_performed?.length > 0 && (
                      <details className="text-[11px] text-slate-600">
                        <summary className="cursor-pointer select-none inline-flex items-center gap-1 hover:text-slate-900">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                            <path d="M20 6L9 17l-5-5" />
                          </svg>
                          {msg.clinicalChecks.checks_performed.length} clinical checks verified
                          {msg.mode ? ` (${msg.mode})` : ''}
                        </summary>
                        <ul className="mt-1 pl-4 list-disc space-y-0.5">
                          {msg.clinicalChecks.checks_performed.map((chk, i) => (
                            <li key={i}>{chk}</li>
                          ))}
                          {msg.clinicalChecks.vitals_trend?.map((tr, i) => (
                            <li key={`t-${i}`} className="text-orange-700 font-medium">{tr}</li>
                          ))}
                          {msg.clinicalChecks.demographic_filters?.map((df, i) => (
                            <li key={`d-${i}`}>{df}</li>
                          ))}
                        </ul>
                      </details>
                    )}

                    {msg.role === 'assistant' && msg.citations?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {msg.citations.map((cit, cIdx) => (
                          <span
                            key={cIdx}
                            className="inline-flex items-center rounded bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] text-slate-700"
                            title={cit.category || 'Clinical KB'}
                          >
                            [{cit.id}] {cit.title}
                          </span>
                        ))}
                      </div>
                    )}

                    {msg.role === 'assistant' && msg.clinicalChecks?.follow_up_questions?.length > 0 && idx === messages.length - 1 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {msg.clinicalChecks.follow_up_questions.map((fq, fIdx) => (
                          <button
                            key={fIdx}
                            type="button"
                            onClick={() => setInput(fq)}
                            className="text-left rounded-md border border-blue-200 bg-blue-50/70 hover:bg-blue-100 px-2 py-1 text-[11px] text-blue-900 transition-colors"
                          >
                            {fq}
                          </button>
                        ))}
                        {msg.clinicalChecks?.triage_stage === 'clarifying' && (
                          <button
                            type="button"
                            onClick={() =>
                              setInput(
                                msg.language === 'hi'
                                  ? 'Aur kuch nahi hua, bas yahi hai — ab conclusion batayein'
                                  : msg.language === 'pa'
                                  ? 'Hor kujh nahi hoya, bas ehi hai — hun salah dasso'
                                  : 'Nothing else has happened, please conclude'
                              )
                            }
                            className="text-left rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 px-2 py-1 text-[11px] font-medium text-indigo-900 transition-colors"
                          >
                            Nothing else — conclude
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </article>
            ))}

            {loading && (
              <div className="flex gap-2 items-center">
                <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center">
                  <Bot className="h-3.5 w-3.5 text-primary" />
                </div>
                <div className="bg-muted p-2.5 rounded-lg text-sm text-muted-foreground">
                  Reviewing clinical guidelines &amp; patient records...
                </div>
              </div>
            )}
          </section>

          <footer className="pt-2 border-t">
            <div className="flex gap-2">
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Describe symptoms (EN / हिंदी / ਪੰਜਾਬੀ)..."
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                disabled={loading}
              />
              <Button size="sm" onClick={handleSend} disabled={loading || !input.trim()}>
                <Send className="h-4 w-4" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground mt-2 text-center">
              For emergencies,{' '}
              <a href="tel:108" className="text-red-600 font-semibold underline">
                call 108
              </a>
              . Guidance is informational and not a substitute for a licensed doctor.
            </p>
          </footer>
        </CardContent>
      </Card>
    </div>
  );
};
