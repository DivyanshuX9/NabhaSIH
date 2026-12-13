import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Navigation } from '../components/Navigation';
import {
  videoCallAPI,
  appointmentAPI,
  prescriptionAPI,
  onlinePrescriptionAPI,
  healthDataAPI,
  SOCKET_URL,
} from '../lib/api';
import io from 'socket.io-client';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/Tabs';
import { Textarea } from '../components/ui/Textarea';
import { Skeleton } from '../components/ui/Skeleton';
import { DoctorAlerts } from '../components/DoctorAlerts';
import { DoctorQueue } from '../components/DoctorQueue';
import { DoctorConsultationView } from '../components/DoctorConsultationView';
import { DoctorSoapBrief } from '../components/DoctorSoapBrief';
import { HealthChatbot } from '../components/HealthChatbot';
import {
  Users,
  Calendar,
  FileText,
  Pill,
  Stethoscope,
  Video,
  MessageCircle,
} from 'lucide-react';

export default function HospitalDashboard() {
  const [currentUser, setCurrentUser] = useState(null);
  const [patientPhone, setPatientPhone] = useState('');
  const [isStartingCall, setIsStartingCall] = useState(false);
  const [availablePatients, setAvailablePatients] = useState([]);
  const [recordPatients, setRecordPatients] = useState([]);
  const [selectedRecordPatientId, setSelectedRecordPatientId] = useState('');
  const [prescriptions, setPrescriptions] = useState([]);
  const [appointmentsCount, setAppointmentsCount] = useState(0);
  const [consultationsCount, setConsultationsCount] = useState(0);
  const [rxForm, setRxForm] = useState({
    patientId: '',
    appointmentId: '',
    diagnosis: '',
    medicineName: '',
    dosage: '',
    frequency: '',
    duration: '',
    notes: '',
  });
  const [rxSubmitting, setRxSubmitting] = useState(false);
  const [rxMessage, setRxMessage] = useState('');
  const [rxError, setRxError] = useState('');
  const [loadingPatients, setLoadingPatients] = useState(false);
  const [activeCallInvite, setActiveCallInvite] = useState(null);
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const socketRef = useRef(null);
  const navigate = useNavigate();

  const loadPatients = async () => {
    setLoadingPatients(true);
    try {
      const response = await videoCallAPI.getPatients();
      setAvailablePatients(response.data?.patients || []);
    } catch (error) {
      console.error('Error loading patients:', error);
    } finally {
      setLoadingPatients(false);
    }
  };

  const loadClinicalRecords = async () => {
    try {
      const [apptRes, rxRes, onlineRes, alertRes] = await Promise.all([
        appointmentAPI.getAppointments().catch(() => ({ data: [] })),
        prescriptionAPI.getPrescriptions().catch(() => ({ data: [] })),
        onlinePrescriptionAPI.getDoctorConsultations().catch(() => ({ data: [] })),
        healthDataAPI.getDoctorAlerts().catch(() => ({ data: { data: [] } })),
      ]);

      const appts = Array.isArray(apptRes.data) ? apptRes.data : [];
      const rxList = Array.isArray(rxRes.data) ? rxRes.data : [];
      const onlineList = Array.isArray(onlineRes.data) ? onlineRes.data : [];
      const alertList = Array.isArray(alertRes.data?.data) ? alertRes.data.data : [];

      setAppointmentsCount(appts.length);
      setPrescriptions(rxList);
      setConsultationsCount(onlineList.length);

      const patientMap = new Map();
      const addPatient = (p) => {
        if (!p || !p._id) return;
        if (!patientMap.has(p._id)) {
          patientMap.set(p._id, {
            id: p._id,
            name: `${p.firstName || ''} ${p.lastName || ''}`.trim() || 'Patient',
            phone: p.phone || '',
            village: p.village || '',
          });
        }
      };

      appts.forEach((a) => addPatient(a.patient));
      rxList.forEach((r) => addPatient(r.patient));
      onlineList.forEach((c) => addPatient(c.patientId));
      alertList.forEach((al) => addPatient(al.patient));

      const uniquePatients = Array.from(patientMap.values());
      setRecordPatients(uniquePatients);
      if (uniquePatients.length > 0) {
        setSelectedRecordPatientId((prev) => prev || uniquePatients[0].id);
        setRxForm((prev) => (prev.patientId ? prev : { ...prev, patientId: uniquePatients[0].id }));
      }
    } catch (error) {
      console.error('Error loading clinical records:', error);
    }
  };

  useEffect(() => {
    const initializeDashboard = async () => {
      const user = JSON.parse(localStorage.getItem('user') || '{}');
      setCurrentUser(user);

      await Promise.all([loadPatients(), loadClinicalRecords()]);

      const userId = user.id || user._id;
      if (userId) {
        const newSocket = io(SOCKET_URL, {
          transports: ['websocket', 'polling'],
        });
        socketRef.current = newSocket;

        newSocket.on('connect', () => {
          newSocket.emit('joinDoctorRoom', userId);
        });

        newSocket.on('callResponse', (data) => {
          if (data.response === 'accept') {
            localStorage.setItem('currentCallId', data.callId);
            navigate(`/video-room/${data.roomId}`);
          } else {
            alert('Patient declined the call');
          }
          setIsStartingCall(false);
        });
      }

      setLoading(false);
    };

    initializeDashboard();

    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, [navigate]);

  const startVideoCall = async () => {
    if (!patientPhone.trim()) {
      alert('Please enter a patient phone number');
      return;
    }

    setIsStartingCall(true);
    try {
      const response = await videoCallAPI.startCall(patientPhone.trim());
      const data = response.data;

      if (data.success) {
        localStorage.setItem('currentCallId', data.callId);
        setActiveCallInvite({
          callId: data.callId,
          roomId: data.roomId,
          patientName: data.patient?.name || patientPhone.trim(),
        });
      } else {
        alert(data.message || 'Failed to start call');
        setIsStartingCall(false);
      }
    } catch (error) {
      let errorMessage = 'Failed to start call';
      if (error.response?.status === 404) {
        errorMessage = 'Video call service not available. Please check your connection.';
      } else if (error.response?.data?.message) {
        errorMessage = error.response.data.message;
      } else if (error.message) {
        errorMessage = error.message;
      }
      alert(errorMessage);
      setIsStartingCall(false);
    }
  };

  const handleCreatePrescription = async (e) => {
    e.preventDefault();
    setRxMessage('');
    setRxError('');
    if (!rxForm.patientId || !rxForm.diagnosis.trim() || !rxForm.medicineName.trim()) {
      setRxError('Please select a patient, enter diagnosis, and add at least one medicine.');
      return;
    }

    setRxSubmitting(true);
    try {
      await prescriptionAPI.createPrescription({
        patient: rxForm.patientId,
        appointmentId: rxForm.appointmentId || undefined,
        diagnosis: rxForm.diagnosis.trim(),
        notes: rxForm.notes.trim(),
        medicines: [
          {
            name: rxForm.medicineName.trim(),
            dosage: rxForm.dosage.trim() || '500mg',
            frequency: rxForm.frequency.trim() || 'Twice daily',
            duration: rxForm.duration.trim() || '5 days',
          },
        ],
      });
      setRxMessage('Prescription saved successfully.');
      setRxForm((prev) => ({
        ...prev,
        appointmentId: '',
        diagnosis: '',
        medicineName: '',
        dosage: '',
        frequency: '',
        duration: '',
        notes: '',
      }));
      loadClinicalRecords();
    } catch (error) {
      setRxError(error.response?.data?.message || 'Unable to create prescription.');
    } finally {
      setRxSubmitting(false);
    }
  };

  const stats = [
    { title: 'Known Patients', value: String(recordPatients.length || availablePatients.length), icon: Users },
    { title: 'Appointments', value: String(appointmentsCount), icon: Calendar },
    { title: 'Online Consults', value: String(consultationsCount), icon: Stethoscope },
    { title: 'Prescriptions', value: String(prescriptions.length), icon: Pill },
  ];

  const doctorId = currentUser?.id || currentUser?._id;

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="mb-8">
            <Skeleton className="h-8 w-64 mb-2" />
            <Skeleton className="h-4 w-96" />
          </div>
          <div className="grid md:grid-cols-4 gap-6 mb-8">
            {Array.from({ length: 4 }).map((_, i) => (
              <Card key={i}>
                <CardContent className="p-6">
                  <Skeleton className="h-16 w-full" />
                </CardContent>
              </Card>
            ))}
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navigation />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold mb-2">Hospital &amp; Doctor Dashboard</h1>
            <p className="text-muted-foreground">
              Manage patient consultations, AI SOAP briefs, and prescriptions — Nabha Civil Hospital
            </p>
          </div>
          <Button variant="outline" onClick={() => navigate('/doctor-consultations')}>
            Open Online Consultations
          </Button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6 mb-6 sm:mb-8">
          {stats.map((stat, index) => (
            <Card key={index}>
              <CardContent className="p-4 sm:p-6">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm text-muted-foreground truncate">{stat.title}</p>
                    <p className="text-xl sm:text-2xl font-bold">{stat.value}</p>
                  </div>
                  <stat.icon className="h-6 w-6 sm:h-8 sm:w-8 text-primary shrink-0" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <Tabs defaultValue="queue" className="space-y-6">
          <TabsList className="flex w-full overflow-x-auto justify-start lg:grid lg:grid-cols-5">
            <TabsTrigger value="queue">Patient Queue</TabsTrigger>
            <TabsTrigger value="video-call">Video Call</TabsTrigger>
            <TabsTrigger value="consultations">Consultations</TabsTrigger>
            <TabsTrigger value="prescriptions">Prescriptions</TabsTrigger>
            <TabsTrigger value="records">Medical Records &amp; SOAP</TabsTrigger>
          </TabsList>

          <TabsContent value="video-call">
            <div className="grid lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle>Start Video Call</CardTitle>
                  <CardDescription>
                    Enter patient&apos;s phone number to initiate a video consultation
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label className="text-sm font-medium mb-2 block">Patient Phone Number</label>
                    <Input
                      placeholder="Enter patient's phone number (e.g., 9876543210)"
                      value={patientPhone}
                      onChange={(e) => setPatientPhone(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Enter 10-digit phone number without country code
                    </p>
                  </div>
                  <Button
                    onClick={startVideoCall}
                    disabled={!patientPhone || isStartingCall}
                    className="w-full"
                  >
                    <Video className="mr-2 h-4 w-4" />
                    {isStartingCall ? 'Ringing Patient...' : 'Start Video Call'}
                  </Button>
                  {activeCallInvite && (
                    <div className="rounded-lg border border-primary/30 bg-secondary/70 p-3 space-y-2 text-xs">
                      <p className="font-semibold text-foreground">
                        Calling {activeCallInvite.patientName} — Waiting for accept
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          onClick={() => navigate(`/video-room/${activeCallInvite.roomId}`)}
                        >
                          Enter Video Room Now
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setActiveCallInvite(null);
                            setIsStartingCall(false);
                          }}
                        >
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>Available Patients</CardTitle>
                      <CardDescription>Click on a patient to use their phone number</CardDescription>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={loadPatients}
                      disabled={loadingPatients}
                    >
                      {loadingPatients ? 'Loading...' : 'Refresh'}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {availablePatients.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-4">
                        {loadingPatients
                          ? 'Loading patients...'
                          : 'No patients found. Click Refresh to load.'}
                      </p>
                    ) : (
                      availablePatients.map((patient, index) => (
                        <div
                          key={index}
                          className="p-2 border rounded cursor-pointer hover:bg-muted transition-colors"
                          onClick={() => setPatientPhone(patient.phone)}
                        >
                          <div className="font-medium text-sm">{patient.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {patient.phone} • {patient.village}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="queue">
            <DoctorQueue />
          </TabsContent>

          <TabsContent value="consultations">
            <DoctorConsultationView />
          </TabsContent>

          <TabsContent value="prescriptions">
            <div className="grid lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Pill className="h-5 w-5 text-primary" />
                    Create Prescription
                  </CardTitle>
                  <CardDescription>Issue a prescription linked to a patient record</CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleCreatePrescription} className="space-y-3">
                    <div>
                      <label htmlFor="rx-patient" className="text-sm font-medium block mb-1">
                        Patient
                      </label>
                      <select
                        id="rx-patient"
                        value={rxForm.patientId}
                        onChange={(e) => setRxForm({ ...rxForm, patientId: e.target.value })}
                        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                        required
                      >
                        <option value="">Select patient...</option>
                        {recordPatients.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} {p.village ? `(${p.village})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="rx-diagnosis" className="text-sm font-medium block mb-1">
                        Diagnosis
                      </label>
                      <Input
                        id="rx-diagnosis"
                        placeholder="e.g., Acute Viral Fever"
                        value={rxForm.diagnosis}
                        onChange={(e) => setRxForm({ ...rxForm, diagnosis: e.target.value })}
                        required
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="rx-med" className="text-sm font-medium block mb-1">
                          Medicine
                        </label>
                        <Input
                          id="rx-med"
                          placeholder="e.g., Paracetamol"
                          value={rxForm.medicineName}
                          onChange={(e) => setRxForm({ ...rxForm, medicineName: e.target.value })}
                          required
                        />
                      </div>
                      <div>
                        <label htmlFor="rx-dosage" className="text-sm font-medium block mb-1">
                          Dosage
                        </label>
                        <Input
                          id="rx-dosage"
                          placeholder="e.g., 500mg"
                          value={rxForm.dosage}
                          onChange={(e) => setRxForm({ ...rxForm, dosage: e.target.value })}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        placeholder="Frequency (e.g., Twice daily)"
                        value={rxForm.frequency}
                        onChange={(e) => setRxForm({ ...rxForm, frequency: e.target.value })}
                      />
                      <Input
                        placeholder="Duration (e.g., 5 days)"
                        value={rxForm.duration}
                        onChange={(e) => setRxForm({ ...rxForm, duration: e.target.value })}
                      />
                    </div>
                    <Textarea
                      rows={2}
                      placeholder="Additional instructions or notes..."
                      value={rxForm.notes}
                      onChange={(e) => setRxForm({ ...rxForm, notes: e.target.value })}
                    />
                    {rxMessage && (
                      <p role="status" className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-3 py-2 font-medium">
                        {rxMessage}
                      </p>
                    )}
                    {rxError && (
                      <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2 font-medium">
                        {rxError}
                      </p>
                    )}
                    <Button type="submit" disabled={rxSubmitting} className="w-full">
                      {rxSubmitting ? 'Saving Prescription...' : 'Save Prescription'}
                    </Button>
                  </form>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Recent Prescriptions ({prescriptions.length})</CardTitle>
                  <CardDescription>Latest prescriptions issued or uploaded</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 max-h-[420px] overflow-y-auto">
                  {prescriptions.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-6">
                      No prescriptions found yet.
                    </p>
                  ) : (
                    prescriptions.map((rx) => (
                      <div key={rx._id} className="p-3 border rounded-lg space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-sm">
                            {rx.patient?.firstName} {rx.patient?.lastName}
                          </span>
                          <Badge variant="outline">{rx.status || 'active'}</Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Diagnosis: {rx.diagnosis || 'N/A'} •{' '}
                          {new Date(rx.createdAt).toLocaleDateString()}
                        </p>
                        <ul className="text-xs text-slate-700 list-disc list-inside">
                          {rx.medicines?.map((m, idx) => (
                            <li key={idx}>
                              {m.name} {m.dosage ? `(${m.dosage})` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="records" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-5 w-5 text-primary" />
                  Patient Medical Records &amp; AI SOAP Brief
                </CardTitle>
                <CardDescription>
                  Select a patient to review synthesized vitals, prescriptions, consultations, and clinical guidelines
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
                  <label htmlFor="records-patient-select" className="text-sm font-medium">
                    Select Patient:
                  </label>
                  <select
                    id="records-patient-select"
                    value={selectedRecordPatientId}
                    onChange={(e) => setSelectedRecordPatientId(e.target.value)}
                    className="flex h-10 w-full sm:max-w-sm rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Choose a patient...</option>
                    {recordPatients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.phone ? `• ${p.phone}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedRecordPatientId ? (
                  <div className="space-y-3">
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setAiChatOpen(true)}
                      >
                        <MessageCircle className="h-4 w-4 mr-1.5" />
                        Ask AI About Patient Conditions
                      </Button>
                    </div>
                    <DoctorSoapBrief
                      inline={true}
                      patientId={selectedRecordPatientId}
                      patientName={
                        recordPatients.find((p) => p.id === selectedRecordPatientId)?.name || ''
                      }
                    />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground py-4">
                    No patient records available yet. Booked appointments or consultations will populate patients here.
                  </p>
                )}
              </CardContent>
            </Card>

            {doctorId && <DoctorAlerts doctorId={doctorId} />}
          </TabsContent>
        </Tabs>
      </div>

      <HealthChatbot
        isOpen={aiChatOpen}
        onClose={() => setAiChatOpen(false)}
        targetPatient={
          selectedRecordPatientId
            ? {
                id: selectedRecordPatientId,
                name:
                  recordPatients.find((p) => p.id === selectedRecordPatientId)?.name ||
                  'Selected Patient',
              }
            : null
        }
      />
    </div>
  );
}
