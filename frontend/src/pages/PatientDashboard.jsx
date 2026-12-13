import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Navigation } from '../components/Navigation';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { HealthChatbot } from '../components/HealthChatbot';
import { PrescriptionUpload } from '../components/PrescriptionUpload';
import { DoctorConsultation } from '../components/DoctorConsultation';
import { CartModal } from '../components/CartModal';
import IncomingCallModal from '../components/IncomingCallModal';
import { useAuth } from '../context/AuthContext';
import {
  appointmentAPI,
  prescriptionAPI,
  onlinePrescriptionAPI,
  healthDataAPI,
  videoCallAPI,
  SOCKET_URL,
} from '../lib/api';
import io from 'socket.io-client';
import {
  Calendar,
  Clock,
  User,
  FileText,
  Pill,
  Phone,
  Plus,
  Eye,
  MessageCircle,
  Upload,
  X,
} from 'lucide-react';

function VitalIndicatorSvg({ abnormal }) {
  return (
    <svg
      width="16"
      height="16"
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
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      )}
    </svg>
  );
}

export default function PatientDashboard() {
  const { user } = useAuth();
  const [appointments, setAppointments] = useState([]);
  const [prescriptions, setPrescriptions] = useState([]);
  const [consultations, setConsultations] = useState([]);
  const [vitals, setVitals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [chatbotOpen, setChatbotOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [consultationOpen, setConsultationOpen] = useState(false);
  const [selectedPrescription, setSelectedPrescription] = useState(null);
  const [incomingCall, setIncomingCall] = useState(null);
  const { t } = useTranslation('patient');
  const navigate = useNavigate();

  const patientId = user?.id || user?._id || JSON.parse(localStorage.getItem('user') || '{}')?.id || JSON.parse(localStorage.getItem('user') || '{}')?._id;

  const fetchData = useCallback(async () => {
    try {
      const [appointmentsRes, prescriptionsRes, consultationsRes, vitalsRes] = await Promise.all([
        appointmentAPI.getAppointments().catch(() => ({ data: [] })),
        prescriptionAPI.getPrescriptions().catch(() => ({ data: [] })),
        onlinePrescriptionAPI.getPatientConsultations().catch(() => ({ data: [] })),
        patientId ? healthDataAPI.getPatientVitals(patientId).catch(() => ({ data: { data: [] } })) : Promise.resolve({ data: { data: [] } }),
      ]);

      setAppointments(Array.isArray(appointmentsRes.data) ? appointmentsRes.data : []);
      setPrescriptions(Array.isArray(prescriptionsRes.data) ? prescriptionsRes.data : []);
      setConsultations(Array.isArray(consultationsRes.data) ? consultationsRes.data : []);
      setVitals(Array.isArray(vitalsRes.data?.data) ? vitalsRes.data.data : []);
    } catch (error) {
      console.error('Error fetching dashboard data:', error);
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!patientId) return;
    let active = true;

    const socket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
    });

    socket.on('connect', () => {
      socket.emit('joinPatientRoom', patientId);
    });

    socket.on('incomingCall', (callData) => {
      if (active && callData?.callId) {
        setIncomingCall(callData);
      }
    });

    const checkPendingCall = async () => {
      try {
        const res = await videoCallAPI.getPendingCall();
        if (active && res.data?.call) {
          setIncomingCall(res.data.call);
        }
      } catch {
        // Ignore transient network failures in low-bandwidth mode
      }
    };

    checkPendingCall();
    const pollTimer = setInterval(checkPendingCall, 12000);

    return () => {
      active = false;
      clearInterval(pollTimer);
      socket.disconnect();
    };
  }, [patientId]);

  const handleAcceptIncomingCall = async () => {
    if (!incomingCall) return;
    try {
      const res = await videoCallAPI.respondToCall(incomingCall.callId, 'accept');
      localStorage.setItem('currentCallId', incomingCall.callId);
      const roomId = res.data?.roomId || incomingCall.roomId;
      setIncomingCall(null);
      navigate(`/video-room/${roomId}`);
    } catch (error) {
      console.error('Accept call failed:', error);
    }
  };

  const handleRejectIncomingCall = async () => {
    if (!incomingCall) return;
    try {
      await videoCallAPI.respondToCall(incomingCall.callId, 'reject');
    } catch (error) {
      console.error('Reject call failed:', error);
    } finally {
      setIncomingCall(null);
    }
  };

  const getStatusColor = (status) => {
    switch (status) {
      case 'scheduled':
        return 'bg-blue-100 text-blue-800';
      case 'in-progress':
        return 'bg-purple-100 text-purple-800';
      case 'completed':
        return 'bg-green-100 text-green-800';
      case 'active':
        return 'bg-orange-100 text-orange-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };

  const handleDownloadRecords = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      patient: {
        name: user?.name || `${user?.firstName || ''} ${user?.lastName || ''}`.trim(),
        village: user?.village,
      },
      latestVitals: vitals[0] || null,
      appointments,
      prescriptions,
      onlineConsultations: consultations,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nabha-health-records-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const latestVitals = vitals[0] || null;
  const hrAbnormal = latestVitals?.heartRate != null && (latestVitals.heartRate > 120 || latestVitals.heartRate < 45);
  const tempAbnormal = latestVitals?.temperature != null && latestVitals.temperature > 100.4;
  const spo2Abnormal = latestVitals?.oxygenSaturation != null && latestVitals.oxygenSaturation < 90;
  const bpAbnormal =
    latestVitals?.bloodPressure &&
    (latestVitals.bloodPressure.systolic > 140 ||
      latestVitals.bloodPressure.systolic < 85 ||
      latestVitals.bloodPressure.diastolic > 90);

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex items-center justify-center py-20">
          <div className="text-center">{t('common:loading')}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navigation />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <header className="mb-8">
          <h1 className="text-3xl font-bold mb-2">{t('dashboard.title')}</h1>
          <p className="text-muted-foreground">{t('dashboard.subtitle')}</p>
        </header>

        {/* Primary Quick Actions */}
        <section aria-label="Quick Actions" className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-8">
          <Card className="hover:shadow-md transition-shadow">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <MessageCircle className="h-5 w-5 text-primary" />
                AI Symptom Triage
              </CardTitle>
              <CardDescription>EN / हिंदी / ਪੰਜਾਬੀ guidance</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button className="w-full" onClick={() => setChatbotOpen(true)}>
                Open AI Slide-Over
              </Button>
              <Button variant="outline" className="w-full" onClick={() => navigate('/ai-assistant')}>
                Open Full-Page AI
              </Button>
              <Button variant="ghost" className="w-full" onClick={() => setConsultationOpen(true)}>
                Consult Doctor Online
              </Button>
            </CardContent>
          </Card>

          <Card className="hover:shadow-md transition-shadow">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Upload className="h-5 w-5 text-primary" />
                Prescription &amp; Stock
              </CardTitle>
              <CardDescription>Scan Rx &amp; check live Nabha stock</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button className="w-full" onClick={() => setUploadOpen(true)}>
                Upload Prescription
              </Button>
              <Button variant="outline" className="w-full" onClick={() => navigate('/pharmacies')}>
                {t('dashboard.orderFromPharmacy')}
              </Button>
            </CardContent>
          </Card>

          <Card className="hover:shadow-md transition-shadow">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Plus className="h-5 w-5 text-primary" />
                {t('dashboard.bookAppointment')}
              </CardTitle>
              <CardDescription>Video or in-person clinic visit</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <Button className="w-full" onClick={() => navigate('/consultations')}>
                {t('dashboard.bookNewConsultation')}
              </Button>
              <Button variant="outline" className="w-full" onClick={() => navigate('/hospitals')}>
                Find Nabha Hospitals
              </Button>
            </CardContent>
          </Card>

          <Card className="border-red-200 bg-red-50/40 hover:shadow-md transition-shadow">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2 text-red-700">
                <Phone className="h-5 w-5" />
                {t('dashboard.emergencyContact')}
              </CardTitle>
              <CardDescription>24/7 Punjab Ambulance Helpline</CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="destructive" className="w-full" asChild>
                <a href="tel:108">
                  <Phone className="h-4 w-4 mr-2" />
                  {t('dashboard.callEmergency')}
                </a>
              </Button>
            </CardContent>
          </Card>
        </section>

        {/* Latest Vitals (HealthData) */}
        <section aria-label="Latest Vitals" className="mb-8">
          <Card>
            <CardHeader className="pb-3 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-lg flex items-center gap-2">
                  <VitalIndicatorSvg abnormal={hrAbnormal || tempAbnormal || spo2Abnormal || bpAbnormal} />
                  Latest Health Vitals
                </CardTitle>
                <CardDescription>
                  {latestVitals?.timestamp
                    ? `Recorded ${new Date(latestVitals.timestamp).toLocaleString()}`
                    : 'Your monitored vital readings from connected devices or clinic checkups'}
                </CardDescription>
              </div>
              {latestVitals && (
                <Badge
                  variant="outline"
                  className={
                    hrAbnormal || tempAbnormal || spo2Abnormal || bpAbnormal
                      ? 'bg-red-100 text-red-800 border-red-300'
                      : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                  }
                >
                  {hrAbnormal || tempAbnormal || spo2Abnormal || bpAbnormal ? 'Attention Needed' : 'Normal Range'}
                </Badge>
              )}
            </CardHeader>
            <CardContent>
              {latestVitals ? (
                <dl className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className={`p-3 rounded-lg border ${hrAbnormal ? 'bg-red-50 border-red-200' : 'bg-slate-50'}`}>
                    <dt className="text-xs text-muted-foreground flex items-center gap-1.5">
                      <VitalIndicatorSvg abnormal={hrAbnormal} />
                      Heart Rate
                    </dt>
                    <dd className="text-xl font-bold mt-1">
                      {latestVitals.heartRate != null ? `${latestVitals.heartRate} bpm` : 'N/A'}
                    </dd>
                  </div>
                  <div className={`p-3 rounded-lg border ${tempAbnormal ? 'bg-red-50 border-red-200' : 'bg-slate-50'}`}>
                    <dt className="text-xs text-muted-foreground flex items-center gap-1.5">
                      <VitalIndicatorSvg abnormal={tempAbnormal} />
                      Temperature
                    </dt>
                    <dd className="text-xl font-bold mt-1">
                      {latestVitals.temperature != null ? `${latestVitals.temperature} °F` : 'N/A'}
                    </dd>
                  </div>
                  <div className={`p-3 rounded-lg border ${spo2Abnormal ? 'bg-red-50 border-red-200' : 'bg-slate-50'}`}>
                    <dt className="text-xs text-muted-foreground flex items-center gap-1.5">
                      <VitalIndicatorSvg abnormal={spo2Abnormal} />
                      Oxygen Saturation
                    </dt>
                    <dd className="text-xl font-bold mt-1">
                      {latestVitals.oxygenSaturation != null ? `${latestVitals.oxygenSaturation}%` : 'N/A'}
                    </dd>
                  </div>
                  <div className={`p-3 rounded-lg border ${bpAbnormal ? 'bg-red-50 border-red-200' : 'bg-slate-50'}`}>
                    <dt className="text-xs text-muted-foreground flex items-center gap-1.5">
                      <VitalIndicatorSvg abnormal={bpAbnormal} />
                      Blood Pressure
                    </dt>
                    <dd className="text-xl font-bold mt-1">
                      {latestVitals.bloodPressure?.systolic != null
                        ? `${latestVitals.bloodPressure.systolic}/${latestVitals.bloodPressure.diastolic ?? '--'} mmHg`
                        : 'N/A'}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No vitals recorded yet. Vitals submitted by your clinic or health monitor will appear here.
                </p>
              )}
            </CardContent>
          </Card>
        </section>

        {/* Appointments & Prescriptions */}
        <div className="grid lg:grid-cols-2 gap-8">
          <section aria-label="My Appointments">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-2xl font-semibold">{t('dashboard.myAppointments')}</h2>
              <Button onClick={() => navigate('/consultations')}>
                <Plus className="h-4 w-4 mr-2" />
                {t('dashboard.newAppointment')}
              </Button>
            </div>

            <div className="space-y-4">
              {appointments.length === 0 ? (
                <Card>
                  <CardContent className="text-center py-8">
                    <p className="text-muted-foreground mb-3">{t('dashboard.noAppointments')}</p>
                    <Button size="sm" variant="outline" onClick={() => navigate('/consultations')}>
                      Browse Available Doctors
                    </Button>
                  </CardContent>
                </Card>
              ) : (
                appointments.map((appointment) => (
                  <Card key={appointment._id}>
                    <CardHeader>
                      <div className="flex items-start justify-between">
                        <div>
                          <CardTitle className="text-lg flex items-center gap-2">
                            <User className="h-5 w-5" />
                            Dr. {appointment.doctor?.firstName} {appointment.doctor?.lastName}
                          </CardTitle>
                          <CardDescription>{appointment.doctor?.specialization}</CardDescription>
                        </div>
                        <Badge className={getStatusColor(appointment.status)}>
                          {appointment.status}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="flex items-center gap-4 text-sm text-muted-foreground mb-4">
                        <div className="flex items-center gap-1">
                          <Calendar className="h-4 w-4" />
                          {new Date(appointment.date).toLocaleDateString()}
                        </div>
                        <div className="flex items-center gap-1">
                          <Clock className="h-4 w-4" />
                          {appointment.time}
                        </div>
                      </div>
                      <div className="flex gap-2">
                        {appointment.status === 'scheduled' || appointment.status === 'in-progress' ? (
                          <Button size="sm" onClick={() => navigate('/consultations')}>
                            {t('dashboard.joinConsultation')}
                          </Button>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => navigate('/consultations')}>
                            <Eye className="h-4 w-4 mr-2" />
                            Book Follow-up
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </section>

          <section aria-label="Prescriptions">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-2xl font-semibold">{t('dashboard.prescriptions')}</h2>
              <Button size="sm" variant="outline" onClick={() => setUploadOpen(true)}>
                <Upload className="h-4 w-4 mr-2" />
                Upload &amp; Check Stock
              </Button>
            </div>

            <div className="space-y-4">
              {prescriptions.length === 0 ? (
                <Card>
                  <CardContent className="text-center py-8">
                    <p className="text-muted-foreground mb-3">{t('dashboard.noPrescriptions')}</p>
                    <Button size="sm" variant="outline" onClick={() => setUploadOpen(true)}>
                      Upload Prescription Image
                    </Button>
                  </CardContent>
                </Card>
              ) : (
                prescriptions.map((prescription) => (
                  <Card key={prescription._id}>
                    <CardHeader>
                      <div className="flex items-start justify-between">
                        <div>
                          <CardTitle className="text-lg flex items-center gap-2">
                            <Pill className="h-5 w-5" />
                            Prescription #{prescription._id?.slice(-6)}
                          </CardTitle>
                          <CardDescription>
                            {prescription.doctor?.firstName
                              ? `By Dr. ${prescription.doctor.firstName} ${prescription.doctor.lastName || ''}`
                              : prescription.source === 'ocr_upload'
                              ? 'Uploaded Prescription'
                              : 'Clinical Prescription'}{' '}
                            • {new Date(prescription.createdAt).toLocaleDateString()}
                          </CardDescription>
                        </div>
                        <Badge className={getStatusColor(prescription.status)}>
                          {prescription.status || 'active'}
                        </Badge>
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="mb-4">
                        <h4 className="font-medium mb-2">{t('dashboard.medicines')}</h4>
                        <ul className="space-y-1">
                          {prescription.medicines?.map((medicine, index) => (
                            <li
                              key={index}
                              className="text-sm text-muted-foreground flex items-center gap-2"
                            >
                              <div className="w-2 h-2 bg-primary rounded-full" />
                              <span>
                                {medicine.name}
                                {medicine.dosage ? ` - ${medicine.dosage}` : ''}
                                {medicine.availability ? ` (${medicine.availability})` : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setSelectedPrescription(prescription)}
                        >
                          <Eye className="h-4 w-4 mr-2" />
                          {t('dashboard.viewFullPrescription')}
                        </Button>
                        <Button size="sm" onClick={() => navigate('/pharmacies')}>
                          <Pill className="h-4 w-4 mr-2" />
                          {t('dashboard.orderMedicines')}
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </section>
        </div>

        {/* Medical History / Online Consultations */}
        <section aria-label="Medical History" className="mt-12">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-semibold">{t('dashboard.medicalHistory')}</h2>
            <Button size="sm" variant="outline" onClick={handleDownloadRecords}>
              <FileText className="h-4 w-4 mr-2" />
              {t('dashboard.downloadRecords')}
            </Button>
          </div>
          <Card>
            <CardHeader>
              <CardTitle>{t('dashboard.recentMedicalActivity')}</CardTitle>
              <CardDescription>{t('dashboard.recentConsultations')}</CardDescription>
            </CardHeader>
            <CardContent>
              {consultations.length === 0 ? (
                <div className="text-center py-6 space-y-3">
                  <p className="text-sm text-muted-foreground">{t('dashboard.noRecentActivity')}</p>
                  <Button size="sm" variant="outline" onClick={() => setConsultationOpen(true)}>
                    Ask a Doctor Online
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {consultations.map((consultation) => (
                    <article
                      key={consultation._id}
                      className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 p-4 border border-border rounded-lg"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <h4 className="font-medium">{consultation.title}</h4>
                          <Badge
                            variant="secondary"
                            className={
                              consultation.hasReply || consultation.answer
                                ? 'bg-green-100 text-green-800'
                                : 'bg-yellow-100 text-yellow-800'
                            }
                          >
                            {consultation.hasReply || consultation.answer ? 'Replied' : 'Pending'}
                          </Badge>
                        </div>
                        <p className="text-sm text-muted-foreground">{consultation.description}</p>
                        <p className="text-xs text-muted-foreground">
                          Dr. {consultation.doctorId?.firstName} {consultation.doctorId?.lastName} •{' '}
                          {new Date(consultation.createdAt).toLocaleDateString()}
                        </p>
                        {consultation.answer && (
                          <div className="mt-2 p-2.5 bg-blue-50 border border-blue-200 rounded text-sm text-blue-900">
                            <strong>Doctor Reply:</strong> {consultation.answer}
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </section>
      </main>

      {/* Prescription Detail Modal */}
      {selectedPrescription && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedPrescription(null)}
        >
          <Card
            className="w-full max-w-lg bg-white max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <CardHeader className="flex flex-row items-center justify-between border-b">
              <CardTitle>Prescription #{selectedPrescription._id?.slice(-6)}</CardTitle>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedPrescription(null)}
                aria-label="Close prescription details"
              >
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="p-5 space-y-4 text-sm">
              <dl className="grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-muted-foreground">Date</dt>
                  <dd className="font-medium">
                    {new Date(selectedPrescription.createdAt).toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Diagnosis</dt>
                  <dd className="font-medium">{selectedPrescription.diagnosis || 'N/A'}</dd>
                </div>
              </dl>

              <div>
                <h4 className="font-semibold mb-2">Medicines</h4>
                <ul className="space-y-2">
                  {selectedPrescription.medicines?.map((med, idx) => (
                    <li key={idx} className="p-2.5 border rounded-lg bg-slate-50">
                      <p className="font-medium">{med.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {[med.dosage, med.frequency, med.duration, med.instructions]
                          .filter(Boolean)
                          .join(' • ') || 'As directed'}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>

              {selectedPrescription.notes && (
                <div>
                  <h4 className="font-semibold mb-1">Notes</h4>
                  <p className="text-muted-foreground">{selectedPrescription.notes}</p>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <Button
                  className="flex-1"
                  onClick={() => {
                    setSelectedPrescription(null);
                    navigate('/pharmacies');
                  }}
                >
                  Order from Pharmacy
                </Button>
                <Button variant="outline" onClick={() => setSelectedPrescription(null)}>
                  Close
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <HealthChatbot isOpen={chatbotOpen} onClose={() => setChatbotOpen(false)} />
      <PrescriptionUpload isOpen={uploadOpen} onClose={() => setUploadOpen(false)} />
      <DoctorConsultation
        isOpen={consultationOpen}
        onClose={() => {
          setConsultationOpen(false);
          fetchData();
        }}
      />
      <CartModal />
      <IncomingCallModal
        isOpen={Boolean(incomingCall)}
        callData={incomingCall}
        onAccept={handleAcceptIncomingCall}
        onReject={handleRejectIncomingCall}
      />
    </div>
  );
}
