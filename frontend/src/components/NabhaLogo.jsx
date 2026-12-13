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
      aria-label="Nabha Health Care Workflow Connecting Patients, Clinical Triage, Doctors, and Pharmacies"
    >
      <rect x="8" y="8" width="444" height="284" rx="16" className="fill-card stroke-border" strokeWidth="1.5" />

      <path d="M132 95 H176" stroke="#0F766E" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M284 95 H326" stroke="#0F766E" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M230 138 V182" stroke="#0F766E" strokeWidth="2" strokeDasharray="4 4" />
      <path d="M134 223 H176" stroke="#D97706" strokeWidth="2" />
      <path d="M284 223 H326" stroke="#0284C7" strokeWidth="2" />

      <rect x="22" y="54" width="112" height="82" rx="12" fill="#ECFDF5" stroke="#6EE7B7" strokeWidth="1.5" />
      <circle cx="48" cy="82" r="13" fill="#0F766E" />
      <path d="M43 82H53M48 77V87" stroke="white" strokeWidth="2" strokeLinecap="round" />
      <text x="68" y="80" fill="#0F172A" fontSize="12" fontWeight="700">Patient</text>
      <text x="68" y="95" fill="#475569" fontSize="10">EN / हिं / ਪੰ</text>
      <text x="32" y="122" fill="#065F46" fontSize="10" fontWeight="600">Vitals &amp; Symptoms</text>

      <rect x="176" y="44" width="108" height="94" rx="12" fill="#F0FDFA" stroke="#0F766E" strokeWidth="1.8" />
      <rect x="188" y="55" width="84" height="20" rx="10" fill="#0F766E" />
      <text x="230" y="69" textAnchor="middle" fill="white" fontSize="10" fontWeight="700">AI Triage</text>
      <text x="230" y="92" textAnchor="middle" fill="#0F172A" fontSize="11" fontWeight="700">Clinical Check</text>
      <text x="230" y="107" textAnchor="middle" fill="#475569" fontSize="10">Record-Aware Care</text>
      <text x="230" y="124" textAnchor="middle" fill="#0F766E" fontSize="10" fontWeight="600">Guided Questions</text>

      <rect x="326" y="54" width="112" height="82" rx="12" fill="#FEF2F2" stroke="#FCA5A5" strokeWidth="1.5" />
      <circle cx="352" cy="82" r="13" fill="#DC2626" />
      <text x="352" y="86" textAnchor="middle" fill="white" fontSize="10" fontWeight="700">108</text>
      <text x="372" y="80" fill="#0F172A" fontSize="12" fontWeight="700">Doctor</text>
      <text x="372" y="95" fill="#991B1B" fontSize="10">Video + Notes</text>
      <text x="336" y="122" fill="#7F1D1D" fontSize="10" fontWeight="600">Urgent Escalation</text>

      <rect x="22" y="182" width="112" height="82" rx="12" fill="#FFFBEB" stroke="#FCD34D" strokeWidth="1.5" />
      <text x="78" y="208" textAnchor="middle" fill="#92400E" fontSize="12" fontWeight="700">Prescriptions</text>
      <text x="78" y="226" textAnchor="middle" fill="#475569" fontSize="10">Generic Options</text>
      <text x="78" y="244" textAnchor="middle" fill="#B45309" fontSize="10" fontWeight="600">Instant Lookup</text>

      <rect x="176" y="182" width="108" height="82" rx="12" fill="#F8FAFC" stroke="#94A3B8" strokeWidth="1.5" />
      <text x="230" y="208" textAnchor="middle" fill="#0F172A" fontSize="12" fontWeight="700">Nabha Care</text>
      <text x="230" y="226" textAnchor="middle" fill="#475569" fontSize="10">Unified Records</text>
      <text x="230" y="244" textAnchor="middle" fill="#0F766E" fontSize="10" fontWeight="600">Always Available</text>

      <rect x="326" y="182" width="112" height="82" rx="12" fill="#EFF6FF" stroke="#93C5FD" strokeWidth="1.5" />
      <text x="382" y="208" textAnchor="middle" fill="#1E3A8A" fontSize="12" fontWeight="700">Pharmacy</text>
      <text x="382" y="226" textAnchor="middle" fill="#475569" fontSize="10">Live Stock Check</text>
      <text x="382" y="244" textAnchor="middle" fill="#1D4ED8" fontSize="10" fontWeight="600">Easy Restocking</text>
    </svg>
  );
}
