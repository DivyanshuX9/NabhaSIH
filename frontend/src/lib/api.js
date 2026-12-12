import axios from 'axios';

export const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

export const SOCKET_URL = API_BASE_URL.startsWith('http')
  ? API_BASE_URL.replace(/\/api\/?$/, '')
  : (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:5000');

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add auth token to requests
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle auth errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const requestUrl = error.config?.url || '';
    const isPublicAiRequest =
      requestUrl.includes('/ai/triage') || requestUrl.includes('/ai/health');

    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      if (!isPublicAiRequest && typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

export const authAPI = {
  login: (credentials) => api.post('/auth/login', credentials),
  guestLogin: (role) => api.post('/auth/guest-login', { role }),
  register: (userData) => api.post('/auth/register', userData),
  getMe: () => api.get('/auth/me'),
  test: () => api.get('/auth/test'),
};

export const appointmentAPI = {
  getAppointments: () => api.get('/appointments'),
  bookAppointment: (data) => api.post('/appointments', data),
  updateStatus: (id, status) => api.patch(`/appointments/${id}/status`, { status }),
  getDoctors: (params) => api.get('/appointments/doctors', { params }),
  getQueue: () => api.get('/appointments/queue'),
  startConsultation: (id) => api.patch(`/appointments/${id}/start`),
  completeConsultation: (id, data) => api.patch(`/appointments/${id}/complete`, data),
};

export const prescriptionAPI = {
  getPrescriptions: () => api.get('/prescriptions'),
  createPrescription: (data) => api.post('/prescriptions', data),
  getPrescription: (id) => api.get(`/prescriptions/${id}`),
  extractAndMatch: (payload) => {
    if (payload instanceof FormData) {
      return api.post('/prescriptions/extract-text', payload, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    }
    return api.post('/prescriptions/extract-text', payload);
  },
};

export const onlinePrescriptionAPI = {
  getPatientConsultations: () => api.get('/online-prescriptions/patient'),
  getDoctorConsultations: () => api.get('/online-prescriptions/doctor'),
  createConsultation: (formData) =>
    api.post('/online-prescriptions', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  reply: (id, answer) => api.post(`/online-prescriptions/${id}/reply`, { answer }),
  markAsRead: (id) => api.patch(`/online-prescriptions/${id}/read`),
};

export const pharmacyAPI = {
  getPharmacies: () => api.get('/pharmacies'),
  getPharmacy: (id) => api.get(`/pharmacies/${id}`),
  getStockByPharmacy: (pharmacyId) => api.get(`/stock/pharmacy/${pharmacyId}`),
};

export const userAPI = {
  getProfile: () => api.get('/users/profile'),
  updateProfile: (data) => api.patch('/users/profile', data),
  getUsers: (params) => api.get('/users', { params }),
  verifyUser: (id, isVerified = true) => api.patch(`/users/${id}/verify`, { isVerified }),
  getAdminDashboard: () => api.get('/users/admin/dashboard'),
  deleteUser: (id) => api.delete(`/users/admin/${id}`),
};

export const videoCallAPI = {
  getPatients: () => api.get('/video-calls/patients'),
  getPendingCall: () => api.get('/video-calls/pending'),
  startCall: (patientPhone) => api.post('/video-calls/start', { patientPhone }),
  respondToCall: (callId, response) => api.post('/video-calls/respond', { callId, response }),
  endCall: (callId) => api.post('/video-calls/end', { callId }),
};

export const healthDataAPI = {
  getPatientVitals: (patientId) => api.get(`/health-data/${patientId}`),
  getDoctorAlerts: () => api.get('/health-data/alerts/doctor'),
  acknowledgeAlert: (alertId) => api.put(`/health-data/alerts/${alertId}/acknowledge`),
};

export const aiAPI = {
  health: () => api.get('/ai/health'),
  getEvalSummary: () => api.get('/ai/eval-summary'),
  triage: ({ patientId = null, query, language = 'auto', history = [] }) =>
    api.post('/ai/triage', {
      patientId,
      query,
      language,
      history,
    }),
  getSoapBrief: (patientId, appointmentId = null) =>
    api.post('/ai/soap-brief', {
      patientId,
      appointmentId,
    }),
};

export default api;
