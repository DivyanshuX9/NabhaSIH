import React, { Suspense } from "react";
import { BrowserRouter as Router, Routes, Route, Link } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { CartProvider } from "./context/CartContext";
import { LoadingProvider } from "./context/LoadingContext";
import { Skeleton } from "./components/ui/Skeleton";
import "./i18n";

// Lazy load all pages for better performance

const HomePage = React.lazy(() => import('./pages/HomePage'));
const LoginPage = React.lazy(() => import('./pages/LoginPage'));
const SignupPage = React.lazy(() => import('./pages/SignupPage'));
const PatientDashboard = React.lazy(() => import('./pages/PatientDashboard'));
const ConsultationsPage = React.lazy(() => import('./pages/ConsultationsPage'));
const PharmaciesPage = React.lazy(() => import('./pages/PharmaciesPage'));
const HospitalsPage = React.lazy(() => import('./pages/HospitalsPage'));
const HospitalDashboard = React.lazy(() => import('./pages/HospitalDashboard'));
const PharmacyDashboard = React.lazy(() => import('./pages/PharmacyDashboard'));
const AdminDashboard = React.lazy(() => import('./pages/AdminDashboard'));
const DoctorConsultationsPage = React.lazy(() => import('./pages/DoctorConsultationsPage'));
const AiAssistantPage = React.lazy(() => import('./pages/AiAssistantPage'));
const VideoCall = React.lazy(() => import('./components/VideoCall'));


// Loading fallback component
const PageLoader = () => (
  <div className="min-h-screen bg-background flex items-center justify-center">
    <div className="text-center space-y-4">
      <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto"></div>
      <Skeleton className="h-4 w-32 mx-auto" />
    </div>
  </div>
);

const NotFoundPage = () => {
  const { user } = useAuth();
  const dashboardPath =
    user?.role === 'patient'
      ? '/patient'
      : user?.role === 'doctor'
      ? '/hospital-dashboard'
      : user?.role === 'pharmacist'
      ? '/pharmacy-dashboard'
      : user?.role === 'admin'
      ? '/admin'
      : '/';

  return (
    <main className="min-h-screen bg-background flex items-center justify-center px-4">
      <section className="max-w-md w-full text-center space-y-4 p-8 border rounded-xl bg-card shadow-sm">
        <p className="text-sm font-semibold text-primary uppercase tracking-wider">404</p>
        <h1 className="text-3xl font-bold">Page Not Found</h1>
        <p className="text-muted-foreground text-sm">
          The page you are looking for does not exist or has been moved.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Back to Home
          </Link>
          {user && (
            <Link
              to={dashboardPath}
              className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-muted"
            >
              Go to Dashboard
            </Link>
          )}
        </div>
      </section>
    </main>
  );
};

function App() {
  return (
    <LoadingProvider>
      <AuthProvider>
        <CartProvider>
          <Router>

          <div className="App">
            <Suspense fallback={<PageLoader />}>
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />
                <Route path="/patient" element={<PatientDashboard />} />
                <Route path="/consultations" element={<ConsultationsPage />} />
                <Route path="/pharmacies" element={<PharmaciesPage />} />
                <Route path="/hospitals" element={<HospitalsPage />} />
                <Route path="/hospital-dashboard" element={<HospitalDashboard />} />
                <Route path="/doctor" element={<HospitalDashboard />} />
                <Route
                  path="/doctor-consultations"
                  element={<DoctorConsultationsPage />}
                />
                <Route path="/ai-assistant" element={<AiAssistantPage />} />
                <Route path="/video-room/:roomId" element={<VideoCall />} />
                <Route path="/pharmacy-dashboard" element={<PharmacyDashboard />} />
                <Route path="/admin" element={<AdminDashboard />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </div>
          </Router>
        </CartProvider>
      </AuthProvider>
    </LoadingProvider>
  );
}

export default App;
