import React from 'react';

export function NabhaLogo({ className = 'h-9 w-9' }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="40" height="40" rx="10" className="fill-primary" />
      <path
        d="M20 7C14.2 7 9.5 11.7 9.5 17.5C9.5 25.1 20 33 20 33C20 33 30.5 25.1 30.5 17.5C30.5 11.7 25.8 7 20 7Z"
        className="fill-white/15 stroke-white"
        strokeWidth="1.6"
      />
      <path
        d="M17.5 14H22.5V17.5H26V22.5H22.5V26H17.5V22.5H14V17.5H17.5V14Z"
        fill="white"
      />
      <path
        d="M11 31.5H15.5L17.5 28.5L20 34L22.5 29.5L24.2 31.5H29"
        stroke="#6EE7B7"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function RuralCareSvg() {
  return (
    <svg
      viewBox="0 0 460 300"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="w-full h-auto"
      role="img"
      aria-label="Nabha Telemedicine AI Triage, Doctor Escalation, and Pharmacy Stock Architecture"
    >
      <rect x="8" y="8" width="444" height="284" rx="16" className="fill-card stroke-border" strokeWidth="1.5" />

      {/* Subtle connection lines */}
      <path d="M132 95 H192" stroke="#0F766E" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M268 95 H328" stroke="#0F766E" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M230 135 V185" stroke="#0F766E" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M132 222 H192" stroke="#D97706" strokeWidth="2" />
      <path d="M268 222 H328" stroke="#0284C7" strokeWidth="2" />

      {/* Top Left: Rural Patient */}
      <rect x="24" y="54" width="110" height="82" rx="12" fill="#ECFDF5" stroke="#6EE7B7" strokeWidth="1.5" />
      <circle cx="52" cy="82" r="14" fill="#0F766E" />
      <path d="M47 82H57M52 77V87" stroke="white" strokeWidth="2" strokeLinecap="round" />
      <text x="74" y="80" fill="#0F172A" fontSize="12" fontWeight="700">Patient</text>
      <text x="74" y="95" fill="#475569" fontSize="10">EN / हिं / ਪੰ</text>
      <text x="34" y="122" fill="#065F46" fontSize="10" fontWeight="600">Vitals + Symptoms</text>

      {/* Top Center: Cloudflare AI RAG Worker */}
      <rect x="176" y="44" width="108" height="94" rx="12" fill="#F0FDFA" stroke="#0F766E" strokeWidth="1.8" />
      <rect x="188" y="55" width="84" height="20" rx="10" fill="#0F766E" />
      <text x="230" y="69" textAnchor="middle" fill="white" fontSize="10" fontWeight="700">LangChain RAG</text>
      <text x="230" y="92" textAnchor="middle" fill="#0F172A" fontSize="11" fontWeight="700">Groq + Vectorize</text>
      <text x="230" y="107" textAnchor="middle" fill="#475569" fontSize="10">81 Clinical Docs</text>
      <text x="230" y="124" textAnchor="middle" fill="#0F766E" fontSize="10" fontWeight="600">2-Turn Verification</text>

      {/* Top Right: Doctor Escalation */}
      <rect x="326" y="54" width="110" height="82" rx="12" fill="#FEF2F2" stroke="#FCA5A5" strokeWidth="1.5" />
      <circle cx="352" cy="82" r="14" fill="#DC2626" />
      <text x="352" y="86" textAnchor="middle" fill="white" fontSize="10" fontWeight="700">108</text>
      <text x="374" y="80" fill="#0F172A" fontSize="12" fontWeight="700">Doctor</text>
      <text x="374" y="95" fill="#991B1B" fontSize="10">SOAP + Alerts</text>
      <text x="336" y="122" fill="#7F1D1D" fontSize="10" fontWeight="600">Critical Escalation</text>

      {/* Bottom Left: Prescription OCR */}
      <rect x="24" y="182" width="110" height="82" rx="12" fill="#FFFBEB" stroke="#FCD34D" strokeWidth="1.5" />
      <text x="79" y="208" textAnchor="middle" fill="#92400E" fontSize="12" fontWeight="700">Rx Matcher</text>
      <text x="79" y="226" textAnchor="middle" fill="#475569" fontSize="10">Generic Substitutes</text>
      <text x="79" y="244" textAnchor="middle" fill="#B45309" fontSize="10" fontWeight="600">Low-Data Text Mode</text>

      {/* Bottom Center: Express + Showcase DB */}
      <rect x="176" y="182" width="108" height="82" rx="12" fill="#F8FAFC" stroke="#94A3B8" strokeWidth="1.5" />
      <text x="230" y="208" textAnchor="middle" fill="#0F172A" fontSize="12" fontWeight="700">Nabha API</text>
      <text x="230" y="226" textAnchor="middle" fill="#475569" fontSize="10">RBAC + Socket.IO</text>
      <text x="230" y="244" textAnchor="middle" fill="#0F766E" fontSize="10" fontWeight="600">Offline-Resilient</text>

      {/* Bottom Right: Pharmacy Stocking */}
      <rect x="326" y="182" width="110" height="82" rx="12" fill="#EFF6FF" stroke="#93C5FD" strokeWidth="1.5" />
      <text x="381" y="208" textAnchor="middle" fill="#1E3A8A" fontSize="12" fontWeight="700">Pharmacy</text>
      <text x="381" y="226" textAnchor="middle" fill="#475569" fontSize="10">Missing Gap Audit</text>
      <text x="381" y="244" textAnchor="middle" fill="#1D4ED8" fontSize="10" fontWeight="600">1-Click Restock</text>
    </svg>
  );
}
