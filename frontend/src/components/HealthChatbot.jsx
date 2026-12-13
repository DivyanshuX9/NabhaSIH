import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Badge } from './ui/Badge';
import { useAuth } from '../context/AuthContext';
import { aiAPI } from '../lib/api';
import {
  Send,
  Bot,
  User,
  X,
  Phone,
  Plus,
  MessageSquare,
  Trash2,
  Maximize2,
  History
} from 'lucide-react';

const LANGUAGE_OPTIONS = [
  { value: 'auto', label: 'Auto (EN/HI/PA)' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिंदी (Hindi)' },
  { value: 'pa', label: 'ਪੰਜਾਬੀ (Punjabi)' },
];

const WELCOME_MESSAGES = {
  auto: 'Namaste / Sat Sri Akal! Describe your symptoms in English, Hindi, or Punjabi. I will ask a few follow-up questions and review your health records.',
  en: 'Hello! Describe your symptoms and I will verify key details and provide guidance grounded in your health records.',
  hi: 'नमस्ते! कृपया अपने लक्षण बताएं। मैं कुछ जरूरी सवाल पूछकर आपके स्वास्थ्य रिकॉर्ड के आधार पर मार्गदर्शन दूंगा।',
  pa: 'ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ! ਕਿਰਪਾ ਕਰਕੇ ਆਪਣੇ ਲੱਛਣ ਦੱਸੋ। ਮੈਂ ਕੁਝ ਜ਼ਰੂਰੀ ਸਵਾਲ ਪੁੱਛ ਕੇ ਤੁਹਾਡੇ ਸਿਹਤ ਰਿਕਾਰਡ ਦੇ ਆਧਾਰ ਤੇ ਮਦਦ ਕਰਾਂਗਾ।',
};

function createNewThread(lang = 'auto') {
  const id = `thread_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    title: 'New Conversation',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: [
      {
        role: 'assistant',
        text: WELCOME_MESSAGES[lang] || WELCOME_MESSAGES.auto,
        language: lang === 'auto' ? 'en' : lang,
        urgency: 'routine',
        redFlag: false,
        citations: [],
        patientContextUsed: null,
      },
    ],
  };
}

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
      redFlagReasons: isUrgent ? ['Urgent symptom reported'] : [],
      citations: [{ id: 'SAFETY-GUIDE', title: 'Essential Primary Care Guidance' }],
      offline: true,
    };
  }

  const messagesByLang = {
    hi: isUrgent
      ? 'चेतावनी: गंभीर लक्षण बताए गए हैं। तुरंत 108 पर कॉल करें या नजदीकी नाभा सिविल अस्पताल आपातकालीन विभाग जाएं।'
      : 'कम नेटवर्क में सुरक्षा सलाह: आराम करें, पर्याप्त पानी पिएं और तापमान पर नजर रखें। यदि लक्षण 48 घंटे से अधिक रहें या बढ़ें, तो डॉक्टर से परामर्श करें। आपातकाल में 108 पर कॉल करें।',
    pa: isUrgent
      ? 'ਚੇਤਾਵਨੀ: ਗੰਭੀਰ ਲੱਛਣ ਦੱਸੇ ਗਏ ਹਨ। ਤੁਰੰਤ 108 ਤੇ ਕਾਲ ਕਰੋ ਜਾਂ ਨੇੜਲੇ ਨਾਭਾ ਸਿਵਲ ਹਸਪਤਾਲ ਐਮਰਜੈਂਸੀ ਵਿੱਚ ਜਾਓ।'
      : 'ਘੱਟ ਨੈੱਟਵਰਕ ਸੁਰੱਖਿਆ ਸਲਾਹ: ਆਰਾਮ ਕਰੋ, ਪੂਰਾ ਪਾਣੀ ਪੀਓ ਅਤੇ ਲੱਛਣਾਂ ਦੀ ਨਿਗਰਾਨੀ ਕਰੋ। ਜੇ ਲੱਛਣ 48 ਘੰਟਿਆਂ ਤੋਂ ਵੱਧ ਰਹਿਣ ਜਾਂ ਵਧਣ ਤਾਂ ਡਾਕਟਰ ਨਾਲ ਸਲਾਹ ਕਰੋ। ਐਮਰਜੈਂਸੀ ਲਈ 108 ਤੇ ਕਾਲ ਕਰੋ।',
    en: isUrgent
      ? 'Warning: Urgent clinical symptoms reported. Call 108 immediately or visit Nabha Civil Hospital Emergency.'
      : 'Safety guidance: Rest, stay well hydrated, and monitor temperature and breathing. Consult a doctor if symptoms persist beyond 48 hours, or call 108 for emergencies.',
  };

  return {
    text: messagesByLang[lang] || messagesByLang.en,
    language: lang,
    urgency: isUrgent ? 'emergency' : 'routine',
    redFlag: isUrgent,
    redFlagReasons: isUrgent ? ['Urgent symptom keywords detected'] : [],
    citations: [{ id: 'SAFETY-GUIDE', title: 'Essential Primary Care Guidance' }],
    offline: true,
  };
}

function getStorageScope(user, targetPatient) {
  const isGuest = Boolean(
    user?.isGuest || String(user?.email || '').toLowerCase().startsWith('guest-')
  );
  const uid = user?.id || user?._id || 'anon';
  const sessionTag = user?.sessionNonce || (isGuest ? 'guest-session' : 'registered');

  if (targetPatient?.id) {
    return {
      useSession: isGuest,
      storageKey: isGuest
        ? 'nabha_guest_ai_threads'
        : `nabha_ai_threads_doc_${uid}_pat_${targetPatient.id}`,
      sessionTag,
      isGuest,
    };
  }
  if (isGuest) {
    return {
      useSession: true,
      storageKey: 'nabha_guest_ai_threads',
      sessionTag,
      isGuest: true,
    };
  }
  if (user?.id || user?._id) {
    return {
      useSession: false,
      storageKey: `nabha_ai_threads_user_${uid}`,
      sessionTag: uid,
      isGuest: false,
    };
  }
  return {
    useSession: true,
    storageKey: 'nabha_anon_ai_threads',
    sessionTag: 'anon',
    isGuest: true,
  };
}

function loadThreadsForScope(scope) {
  try {
    const store = scope.useSession ? window.sessionStorage : window.localStorage;
    const raw = store.getItem(scope.storageKey);
    if (!raw) {
      const fresh = createNewThread('auto');
      return { threads: [fresh], activeId: fresh.id };
    }
    const parsed = JSON.parse(raw);
    if (scope.isGuest && parsed.sessionTag !== scope.sessionTag) {
      const fresh = createNewThread('auto');
      return { threads: [fresh], activeId: fresh.id };
    }
    if (Array.isArray(parsed.threads) && parsed.threads.length > 0) {
      return {
        threads: parsed.threads,
        activeId: parsed.activeId || parsed.threads[0].id,
      };
    }
  } catch {
    // Ignore corrupt local state and create a clean isolated thread
  }
  const fresh = createNewThread('auto');
  return { threads: [fresh], activeId: fresh.id };
}

function saveThreadsForScope(scope, threads, activeId) {
  try {
    const store = scope.useSession ? window.sessionStorage : window.localStorage;
    store.setItem(
      scope.storageKey,
      JSON.stringify({
        sessionTag: scope.sessionTag,
        activeId,
        threads: threads.slice(0, 25),
      })
    );
  } catch {
    // Ignore storage quota errors silently
  }
}

export const HealthChatbot = ({
  isOpen = true,
  onClose,
  targetPatient = null,
  mode = 'drawer',
}) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isPageMode = mode === 'page';

  const scope = useMemo(
    () => getStorageScope(user, targetPatient),
    [user, targetPatient]
  );

  const [threads, setThreads] = useState(() => loadThreadsForScope(scope).threads);
  const [activeThreadId, setActiveThreadId] = useState(
    () => loadThreadsForScope(scope).activeId
  );
  const [language, setLanguage] = useState('auto');
  const [showEvals, setShowEvals] = useState(false);
  const [showMobileHistory, setShowMobileHistory] = useState(false);
  const [evalSummary, setEvalSummary] = useState(null);
  const [evalLoading, setEvalLoading] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef(null);

  // Re-isolate immediately whenever active user, guest relogin session, or target patient changes
  useEffect(() => {
    const loaded = loadThreadsForScope(scope);
    setThreads(loaded.threads);
    setActiveThreadId(loaded.activeId);
    setInput('');
  }, [scope]);

  // Persist changes strictly under active user/patient/session scope
  useEffect(() => {
    saveThreadsForScope(scope, threads, activeThreadId);
  }, [scope, threads, activeThreadId]);

  useEffect(() => {
    if (!isPageMode && isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [isOpen, isPageMode]);

  const activeThread = useMemo(
    () => threads.find((th) => th.id === activeThreadId) || threads[0],
    [threads, activeThreadId]
  );
  const messages = activeThread?.messages || [];

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, loading, activeThreadId]);

  const startNewConversation = () => {
    const fresh = createNewThread(language);
    setThreads((prev) => [fresh, ...prev]);
    setActiveThreadId(fresh.id);
    setShowMobileHistory(false);
    setInput('');
  };

  const deleteThread = (threadId, e) => {
    e.stopPropagation();
    setThreads((prev) => {
      const remaining = prev.filter((th) => th.id !== threadId);
      if (remaining.length === 0) {
        const fresh = createNewThread(language);
        setActiveThreadId(fresh.id);
        return [fresh];
      }
      if (activeThreadId === threadId) {
        setActiveThreadId(remaining[0].id);
      }
      return remaining;
    });
  };

  const appendMessageToActiveThread = (newMsg, optionalTitle = null) => {
    setThreads((prev) =>
      prev.map((th) => {
        if (th.id !== activeThread?.id) return th;
        const shouldRetitle =
          optionalTitle && (th.title === 'New Conversation' || th.messages.length <= 1);
        return {
          ...th,
          title: shouldRetitle ? optionalTitle : th.title,
          updatedAt: new Date().toISOString(),
          messages: [...th.messages, newMsg],
        };
      })
    );
  };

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
    const shortTitle =
      userMessage.length > 36 ? `${userMessage.slice(0, 36)}…` : userMessage;
    const historyPayload = messages.slice(-6).map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.text,
    }));

    appendMessageToActiveThread({ role: 'user', text: userMessage }, shortTitle);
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
      appendMessageToActiveThread({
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
      });
    } catch (error) {
      const fallbackData = buildOfflineFallback(
        userMessage,
        language,
        error?.response?.data?.fallback
      );
      appendMessageToActiveThread({
        role: 'assistant',
        ...fallbackData,
      });
    } finally {
      setLoading(false);
    }
  };

  if (!isPageMode && !isOpen) return null;

  const urgencyBadgeClass = (urgency) => {
    if (urgency === 'emergency') return 'bg-red-100 text-red-800 border-red-300';
    if (urgency === 'urgent') return 'bg-orange-100 text-orange-800 border-orange-300';
    return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  };

  const conversationListPanel = (
    <div className="flex flex-col h-full">
      <div className="p-3 border-b border-border flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Conversations ({threads.length})
        </span>
        <Button size="sm" variant="default" className="h-7 text-xs px-2.5" onClick={startNewConversation}>
          <Plus className="h-3.5 w-3.5 mr-1" />
          New Chat
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {threads.map((th) => {
          const isActive = th.id === activeThread?.id;
          return (
            <div
              key={th.id}
              role="button"
              tabIndex={0}
              onClick={() => {
                setActiveThreadId(th.id);
                setShowMobileHistory(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setActiveThreadId(th.id);
                  setShowMobileHistory(false);
                }
              }}
              className={`group flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs cursor-pointer transition-colors ${
                isActive
                  ? 'bg-secondary text-secondary-foreground font-semibold'
                  : 'hover:bg-muted text-foreground/80'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquare className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="truncate">{th.title}</span>
              </div>
              {threads.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => deleteThread(th.id, e)}
                  className="opacity-70 hover:opacity-100 text-muted-foreground hover:text-destructive p-0.5 shrink-0"
                  aria-label="Delete conversation"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {scope.isGuest && (
        <div className="p-2.5 border-t border-border text-[11px] text-muted-foreground bg-muted/40">
          Guest session: chats stay private to this session and reset automatically on next login.
        </div>
      )}
    </div>
  );

  const chatBody = (
    <div className="flex flex-col h-full bg-card min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-3 border-b border-border bg-card">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-primary shrink-0">
            <Bot className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="health-triage-title" className="text-sm sm:text-base font-semibold truncate">
              AI Clinical Assistant
            </h2>
            <p className="text-[11px] text-muted-foreground truncate">
              {targetPatient?.name
                ? `Patient: ${targetPatient.name}`
                : user?.name
                ? `${user.name} • EN / हिं / ਪੰ`
                : 'Multilingual EN / हिंदी / ਪੰਜਾਬੀ'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isPageMode ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="lg:hidden h-8 text-xs px-2"
              onClick={() => setShowMobileHistory((prev) => !prev)}
            >
              <History className="h-3.5 w-3.5 mr-1" />
              Chats ({threads.length})
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={startNewConversation}
            className="h-8 text-xs px-2.5"
            title="Start a new isolated conversation"
          >
            <Plus className="h-3.5 w-3.5 sm:mr-1" />
            <span className="hidden sm:inline">New Chat</span>
          </Button>

          <Button
            type="button"
            variant={showEvals ? 'default' : 'outline'}
            size="sm"
            onClick={loadEvals}
            className="h-8 text-xs px-2"
          >
            Quality
          </Button>

          <label htmlFor="triage-language" className="sr-only">
            Language
          </label>
          <select
            id="triage-language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-1.5 sm:px-2 text-xs font-medium max-w-[115px] sm:max-w-none"
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          {!isPageMode && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                title="Open full-page AI Assistant"
                onClick={() => {
                  onClose?.();
                  navigate('/ai-assistant');
                }}
              >
                <Maximize2 className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={onClose}
                aria-label="Close assistant"
              >
                <X className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>
      </header>

      {!isPageMode && threads.length > 1 && (
        <div className="px-3 sm:px-4 py-1.5 border-b border-border bg-muted/30 flex items-center gap-1.5 overflow-x-auto">
          {threads.map((th) => (
            <button
              key={th.id}
              type="button"
              onClick={() => setActiveThreadId(th.id)}
              className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] border transition-colors ${
                th.id === activeThread?.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {th.title}
            </button>
          ))}
        </div>
      )}

      {isPageMode && showMobileHistory && (
        <div className="lg:hidden border-b border-border bg-muted/20 max-h-60 overflow-y-auto">
          {conversationListPanel}
        </div>
      )}

      <div className="flex-1 flex flex-col p-3 sm:p-4 overflow-hidden min-h-0">
        {showEvals && (
          <section
            aria-label="Clinical Quality and Evaluation Metrics"
            className="mb-3 rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-2 shrink-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">Clinical Knowledge &amp; Safety Metrics</span>
              {evalSummary && !evalSummary.unavailable && (
                <span className="rounded-full bg-secondary text-secondary-foreground px-2 py-0.5 font-medium">
                  {evalSummary.knowledge_base?.total_documents ?? 0} verified entries
                </span>
              )}
            </div>
            {evalLoading && <p className="text-muted-foreground">Loading quality metrics...</p>}
            {evalSummary?.unavailable && (
              <p className="text-muted-foreground">Metrics unavailable right now.</p>
            )}
            {evalSummary && !evalSummary.unavailable && evalSummary.eval_report?.metrics && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {Object.entries(evalSummary.eval_report.metrics).map(([metric, score]) => (
                  <div key={metric} className="rounded border bg-card px-2 py-1.5">
                    <div className="text-[11px] text-muted-foreground capitalize">
                      {metric.replace(/_/g, ' ')}
                    </div>
                    <div className="font-semibold tabular-nums">
                      {(Number(score) * 100).toFixed(1)}%
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {messages.length <= 1 && (
          <div className="flex flex-wrap gap-1.5 mb-3 shrink-0">
            {(targetPatient?.id
              ? [
                  'Summarize this patient’s vitals trend and medication risks',
                  'Are Metformin and Losartan safe with current fever?',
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
                className="rounded-full border border-border bg-muted/50 hover:bg-muted px-2.5 py-1 text-[11px] text-foreground transition-colors text-left"
              >
                {promptText}
              </button>
            ))}
          </div>
        )}

        <section
          ref={scrollRef}
          aria-live="polite"
          className="flex-1 overflow-y-auto space-y-4 mb-3 pr-1 min-h-0"
        >
          {messages.map((msg, idx) => (
            <article
              key={idx}
              className={`flex gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`flex items-start gap-2 max-w-[92%] sm:max-w-[85%] ${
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

                <div className="space-y-2 min-w-0">
                  {msg.role === 'assistant' && msg.redFlag && (
                    <aside
                      role="alert"
                      className="rounded-lg border-2 border-red-500 bg-red-50 p-3 text-red-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-xs sm:text-sm">
                          Emergency Escalation Required
                        </span>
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
                        <div className="mt-2 rounded border border-red-300 bg-white/90 px-2.5 py-1.5 text-xs font-medium text-red-950">
                          Critical Alert Forwarded to{' '}
                          {msg.forwardedDoctor?.name || 'On-Call Doctor'}
                          {msg.forwardedDoctor?.hospital ? ` (${msg.forwardedDoctor.hospital})` : ''}
                        </div>
                      )}
                    </aside>
                  )}

                  <div
                    className={`p-3 rounded-xl text-sm whitespace-pre-line break-words ${
                      msg.role === 'user'
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted/70 text-foreground border border-border/70'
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
                          SUMMARY
                        </Badge>
                      )}
                      {msg.language && (
                        <Badge variant="outline" className="uppercase">
                          {msg.language}
                        </Badge>
                      )}
                      {msg.patientContextUsed &&
                        (msg.patientContextUsed.has_vitals ||
                          msg.patientContextUsed.active_medications?.length > 0 ||
                          msg.patientContextUsed.recent_consultations_count > 0) && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-secondary border border-primary/20 px-2 py-0.5 text-secondary-foreground font-medium">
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

                  {msg.role === 'assistant' && msg.citations?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {msg.citations.map((cit, cIdx) => (
                        <span
                          key={cIdx}
                          className="inline-flex items-center rounded bg-muted border border-border px-2 py-0.5 text-[11px] text-muted-foreground"
                        >
                          [{cit.id}] {cit.title}
                        </span>
                      ))}
                    </div>
                  )}

                  {msg.role === 'assistant' &&
                    msg.clinicalChecks?.follow_up_questions?.length > 0 &&
                    idx === messages.length - 1 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {msg.clinicalChecks.follow_up_questions.map((fq, fIdx) => (
                          <button
                            key={fIdx}
                            type="button"
                            onClick={() => setInput(fq)}
                            className="text-left rounded-md border border-primary/25 bg-secondary/50 hover:bg-secondary px-2 py-1 text-[11px] text-foreground transition-colors"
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
              <div className="bg-muted px-3 py-2 rounded-lg text-xs sm:text-sm text-muted-foreground">
                Reviewing clinical guidelines &amp; your records...
              </div>
            </div>
          )}
        </section>

        <footer className="pt-2 border-t border-border shrink-0">
          <div className="flex gap-2">
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Describe symptoms (EN / हिंदी / ਪੰਜਾਬੀ)..."
              onKeyDown={(e) => e.key === 'Enter' && handleSend()}
              disabled={loading}
            />
            <Button size="sm" className="px-3" onClick={handleSend} disabled={loading || !input.trim()}>
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground mt-2 text-center">
            For emergencies,{' '}
            <a href="tel:108" className="text-red-600 font-semibold underline">
              call 108
            </a>
            . Guidance is informational and does not replace a licensed doctor.
          </p>
        </footer>
      </div>
    </div>
  );

  if (isPageMode) {
    return (
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6">
        <div className="grid lg:grid-cols-12 gap-4 h-[calc(100vh-6.5rem)] sm:h-[calc(100vh-7.5rem)]">
          <aside className="hidden lg:block lg:col-span-3 rounded-xl border border-border bg-card overflow-hidden">
            {conversationListPanel}
          </aside>
          <main className="lg:col-span-9 rounded-xl border border-border bg-card overflow-hidden h-full">
            {chatBody}
          </main>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 bg-black/45 backdrop-blur-[1px] z-50 flex justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="health-triage-title"
    >
      <aside
        className="w-full sm:max-w-lg md:max-w-xl h-full bg-card border-l border-border shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {chatBody}
      </aside>
    </div>
  );
};
