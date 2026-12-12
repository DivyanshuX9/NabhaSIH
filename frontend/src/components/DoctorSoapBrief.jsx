import React, { useEffect, useState, useCallback } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from './ui/Card';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { aiAPI } from '../lib/api';
import { X, RefreshCw, Loader2 } from 'lucide-react';

function UrgencyBadge({ urgency }) {
  const styles =
    urgency === 'emergency'
      ? 'bg-red-100 text-red-800 border-red-300'
      : urgency === 'urgent'
      ? 'bg-orange-100 text-orange-800 border-orange-300'
      : 'bg-emerald-100 text-emerald-800 border-emerald-300';

  return (
    <Badge variant="outline" className={`${styles} uppercase font-semibold`}>
      {urgency || 'routine'}
    </Badge>
  );
}

function VitalStatusIcon({ abnormal }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      className={abnormal ? 'text-red-600 shrink-0' : 'text-emerald-600 shrink-0'}
      aria-hidden="true"
    >
      {abnormal ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </>
      ) : (
        <polyline points="20 6 9 17 4 12" />
      )}
    </svg>
  );
}

export function DoctorSoapBrief({
  patientId,
  appointmentId = null,
  patientName = '',
  isOpen = true,
  onClose = null,
  inline = false,
}) {
  const [brief, setBrief] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchSoapBrief = useCallback(async () => {
    if (!patientId) return;
    setLoading(true);
    setError('');
    try {
      const response = await aiAPI.getSoapBrief(patientId, appointmentId);
      const payload = response.data?.data || response.data;
      setBrief(payload);
    } catch (err) {
      console.error('Error fetching SOAP brief:', err);
      setError(
        err.response?.data?.message ||
          err.message ||
          'Unable to generate SOAP brief right now.'
      );
    } finally {
      setLoading(false);
    }
  }, [patientId, appointmentId]);

  useEffect(() => {
    if ((inline || isOpen) && patientId) {
      fetchSoapBrief();
    }
  }, [inline, isOpen, patientId, fetchSoapBrief]);

  if (!inline && !isOpen) return null;

  const soap = brief?.soap || {};
  const vitals = soap.objective?.latest_vitals || null;
  const abnormalFlags = Array.isArray(soap.objective?.abnormal_flags)
    ? soap.objective.abnormal_flags
    : [];
  const activeMeds = Array.isArray(soap.objective?.active_medications)
    ? soap.objective.active_medications
    : [];
  const planSteps = Array.isArray(soap.plan)
    ? soap.plan
    : soap.plan
    ? [String(soap.plan)]
    : [];
  const citations = Array.isArray(brief?.citations) ? brief.citations : [];
  const recordsSummary = brief?.records_summary || {};

  const hrAbnormal = vitals?.heartRate != null && (vitals.heartRate > 120 || vitals.heartRate < 45);
  const tempAbnormal = vitals?.temperature != null && vitals.temperature > 100.4;
  const spo2Abnormal = vitals?.oxygenSaturation != null && vitals.oxygenSaturation < 90;
  const bpAbnormal =
    vitals?.bloodPressure &&
    (vitals.bloodPressure.systolic > 140 ||
      vitals.bloodPressure.systolic < 85 ||
      vitals.bloodPressure.diastolic > 90);

  const content = (
    <Card className={inline ? 'w-full' : 'w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-white'}>
      <CardHeader className="flex flex-row items-start justify-between border-b gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="text-primary"
              aria-hidden="true"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="16" y1="13" x2="8" y2="13" />
              <line x1="16" y1="17" x2="8" y2="17" />
            </svg>
            <CardTitle className="text-lg">
              Pre-Consultation AI SOAP Brief
              {brief?.patient?.name || patientName
                ? ` — ${brief?.patient?.name || patientName}`
                : ''}
            </CardTitle>
            {brief?.urgency && <UrgencyBadge urgency={brief.urgency} />}
          </div>
          {brief?.patient && (
            <p className="text-xs text-muted-foreground mt-1">
              {brief.patient.age ? `${brief.patient.age}y` : 'Age N/A'} •{' '}
              {brief.patient.gender || 'Gender N/A'} • Village:{' '}
              {brief.patient.village || 'N/A'}
              {brief.mode ? ` • Mode: ${brief.mode}` : ''}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchSoapBrief}
            disabled={loading || !patientId}
            aria-label="Refresh SOAP brief"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          {!inline && onClose && (
            <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close SOAP brief">
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-5 space-y-4">
        {!patientId && (
          <p className="text-sm text-muted-foreground text-center py-6">
            Select a patient to view their pre-consultation SOAP brief.
          </p>
        )}

        {loading && (
          <div className="flex items-center justify-center py-10 gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            <span>Synthesizing patient vitals, prescriptions, and consultations...</span>
          </div>
        )}

        {!loading && error && (
          <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-red-800 text-sm space-y-2">
            <p className="font-medium">Could not load SOAP Brief</p>
            <p>{error}</p>
            <Button size="sm" variant="outline" onClick={fetchSoapBrief}>
              Try Again
            </Button>
          </div>
        )}

        {!loading && !error && brief && (
          <div className="space-y-4">
            <dl className="grid grid-cols-3 gap-2 p-3 rounded-lg bg-slate-50 border text-center text-xs">
              <div>
                <dt className="text-muted-foreground">HealthData Records</dt>
                <dd className="font-bold text-sm">{recordsSummary.health_data_count ?? 0}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Prescriptions</dt>
                <dd className="font-bold text-sm">{recordsSummary.prescriptions_count ?? 0}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Consultations</dt>
                <dd className="font-bold text-sm">{recordsSummary.consultations_count ?? 0}</dd>
              </div>
            </dl>

            <section aria-labelledby="soap-s" className="rounded-lg border p-3.5 bg-white">
              <h3 id="soap-s" className="text-xs font-bold uppercase tracking-wide text-blue-700 mb-1.5">
                S — Subjective
              </h3>
              <p className="text-sm text-slate-800 whitespace-pre-line">
                {soap.subjective || 'No subjective complaints on file.'}
              </p>
            </section>

            <section aria-labelledby="soap-o" className="rounded-lg border p-3.5 bg-white space-y-3">
              <h3 id="soap-o" className="text-xs font-bold uppercase tracking-wide text-emerald-700">
                O — Objective
              </h3>
              {soap.objective?.summary && (
                <p className="text-sm text-slate-800">{soap.objective.summary}</p>
              )}

              {vitals ? (
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className={`p-2 rounded border text-xs ${hrAbnormal ? 'bg-red-50 border-red-200' : 'bg-slate-50'}`}>
                    <dt className="text-muted-foreground flex items-center gap-1">
                      <VitalStatusIcon abnormal={hrAbnormal} />
                      Heart Rate
                    </dt>
                    <dd className="font-semibold text-sm mt-0.5">
                      {vitals.heartRate != null ? `${vitals.heartRate} bpm` : 'N/A'}
                    </dd>
                  </div>
                  <div className={`p-2 rounded border text-xs ${tempAbnormal ? 'bg-red-50 border-red-200' : 'bg-slate-50'}`}>
                    <dt className="text-muted-foreground flex items-center gap-1">
                      <VitalStatusIcon abnormal={tempAbnormal} />
                      Temperature
                    </dt>
                    <dd className="font-semibold text-sm mt-0.5">
                      {vitals.temperature != null ? `${vitals.temperature} °F` : 'N/A'}
                    </dd>
                  </div>
                  <div className={`p-2 rounded border text-xs ${spo2Abnormal ? 'bg-red-50 border-red-200' : 'bg-slate-50'}`}>
                    <dt className="text-muted-foreground flex items-center gap-1">
                      <VitalStatusIcon abnormal={spo2Abnormal} />
                      SpO2
                    </dt>
                    <dd className="font-semibold text-sm mt-0.5">
                      {vitals.oxygenSaturation != null ? `${vitals.oxygenSaturation}%` : 'N/A'}
                    </dd>
                  </div>
                  <div className={`p-2 rounded border text-xs ${bpAbnormal ? 'bg-red-50 border-red-200' : 'bg-slate-50'}`}>
                    <dt className="text-muted-foreground flex items-center gap-1">
                      <VitalStatusIcon abnormal={bpAbnormal} />
                      Blood Pressure
                    </dt>
                    <dd className="font-semibold text-sm mt-0.5">
                      {vitals.bloodPressure?.systolic != null
                        ? `${vitals.bloodPressure.systolic}/${vitals.bloodPressure.diastolic ?? '--'} mmHg`
                        : 'N/A'}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="text-xs text-muted-foreground">No vital signs recorded.</p>
              )}

              {abnormalFlags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {abnormalFlags.map((flag, idx) => (
                    <Badge key={idx} variant="outline" className="bg-red-50 text-red-800 border-red-300 text-xs">
                      {flag}
                    </Badge>
                  ))}
                </div>
              )}

              {activeMeds.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-slate-700 mb-1">Active / Recent Medications</h4>
                  <ul className="flex flex-wrap gap-1.5">
                    {activeMeds.map((med, idx) => (
                      <li key={idx}>
                        <Badge variant="secondary" className="text-xs">
                          {med}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section aria-labelledby="soap-a" className="rounded-lg border p-3.5 bg-white">
              <h3 id="soap-a" className="text-xs font-bold uppercase tracking-wide text-purple-700 mb-1.5">
                A — Assessment
              </h3>
              <p className="text-sm text-slate-800 whitespace-pre-line">
                {soap.assessment || 'Clinical evaluation pending consultation.'}
              </p>
            </section>

            <section aria-labelledby="soap-p" className="rounded-lg border p-3.5 bg-white">
              <h3 id="soap-p" className="text-xs font-bold uppercase tracking-wide text-amber-700 mb-1.5">
                P — Plan
              </h3>
              {planSteps.length > 0 ? (
                <ul className="list-disc list-inside space-y-1 text-sm text-slate-800">
                  {planSteps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No plan steps generated.</p>
              )}
            </section>

            {citations.length > 0 && (
              <section aria-label="Clinical Knowledge Base Citations" className="flex flex-wrap gap-1.5 pt-1">
                {citations.map((cit, idx) => (
                  <span
                    key={idx}
                    className="inline-flex items-center rounded bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs text-slate-700"
                  >
                    [{cit.id}] {cit.title}
                  </span>
                ))}
              </section>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );

  if (inline) return content;

  return (
    <div
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Doctor Pre-Consultation SOAP Brief"
      onClick={onClose}
    >
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-3xl">
        {content}
      </div>
    </div>
  );
}
