import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Navigation } from '../components/Navigation';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { useAuth } from '../context/AuthContext';
import { Eye, EyeOff, LogIn, Phone, Mail } from 'lucide-react';

export default function LoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [loginMethod, setLoginMethod] = useState('phone');
  const [formData, setFormData] = useState({
    contact: '',
    password: '',
    role: ''
  });
  const [error, setError] = useState('');
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [loading, setLoading] = useState(false);

  const { login, guestLogin } = useAuth();
  const navigate = useNavigate();

  const navigateByRole = (role) => {
    switch (role) {
      case 'patient':
        navigate('/patient');
        break;
      case 'doctor':
        navigate('/hospital-dashboard');
        break;
      case 'pharmacist':
        navigate('/pharmacy-dashboard');
        break;
      case 'admin':
        navigate('/admin');
        break;
      default:
        navigate('/');
    }
  };

  const handleGuestShowcase = async (role) => {
    setError('');
    setLoading(true);
    const result = await guestLogin(role);
    if (result.success) {
      navigateByRole(result.user?.role || role);
    } else {
      setError(result.error);
    }
    setLoading(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const result = await login(formData);
    
    if (result.success) {
      navigateByRole(result.user?.role || formData.role);
    } else {
      setError(result.error);
    }
    setLoading(false);
  };

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation />

      <div className="max-w-5xl mx-auto px-4 py-10 grid md:grid-cols-12 gap-6 items-start">
        <Card className="md:col-span-7">
          <CardHeader>
            <CardTitle className="text-2xl font-bold">Login</CardTitle>
            <CardDescription>Access your account on Nabha Telemedicine Platform</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="bg-destructive/10 border border-destructive/20 text-destructive px-4 py-2 rounded-md text-sm">
                  {error}
                </div>
              )}

              <div className="space-y-2">
                <label htmlFor="role" className="text-sm font-medium">I am a</label>
                <select
                  name="role"
                  value={formData.role}
                  onChange={handleChange}
                  required
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <option value="">Select your role</option>
                  <option value="patient">Patient / रोगी / ਮਰੀਜ਼</option>
                  <option value="doctor">Doctor / डॉक्टर / ਡਾਕਟਰ</option>
                  <option value="pharmacist">Pharmacist / फार्मासिस्ट / ਫਾਰਮਾਸਿਸਟ</option>
                  <option value="admin">Admin / प्रशासक / ਪ੍ਰਸ਼ਾਸਕ</option>
                </select>
              </div>

              <div className="flex gap-2 p-1 bg-muted rounded-lg">
                <Button
                  type="button"
                  variant={loginMethod === 'phone' ? 'default' : 'ghost'}
                  size="sm"
                  className="flex-1"
                  onClick={() => setLoginMethod('phone')}
                >
                  <Phone className="mr-2 h-4 w-4" />
                  Phone
                </Button>
                <Button
                  type="button"
                  variant={loginMethod === 'email' ? 'default' : 'ghost'}
                  size="sm"
                  className="flex-1"
                  onClick={() => setLoginMethod('email')}
                >
                  <Mail className="mr-2 h-4 w-4" />
                  Email
                </Button>
              </div>

              <div className="space-y-2">
                <label htmlFor="contact" className="text-sm font-medium">
                  {loginMethod === 'phone' ? 'Phone Number / फोन नंबर / ਫੋਨ ਨੰਬਰ' : 'Email Address'}
                </label>
                <Input
                  id="contact"
                  name="contact"
                  type={loginMethod === 'phone' ? 'tel' : 'email'}
                  placeholder={loginMethod === 'phone' ? '+91 98765 43210' : 'your@email.com'}
                  value={formData.contact}
                  onChange={handleChange}
                  required
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="password" className="text-sm font-medium">Password / पासवर्ड / ਪਾਸਵਰਡ</label>
                <div className="relative">
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Enter your password"
                    value={formData.password}
                    onChange={handleChange}
                    required
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4 text-muted-foreground" />
                    ) : (
                      <Eye className="h-4 w-4 text-muted-foreground" />
                    )}
                  </Button>
                </div>
              </div>

              <div className="flex items-center justify-between text-sm">
                <label className="flex items-center space-x-2">
                  <input type="checkbox" className="rounded border-border" />
                  <span>Remember me</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowForgotHelp((prev) => !prev)}
                  className="text-primary hover:underline font-medium"
                >
                  Forgot password?
                </button>
              </div>

              {showForgotHelp && (
                <aside
                  role="status"
                  className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900"
                >
                  Contact your Nabha PHC clinic administrator or call the clinic helpline (108 / Nabha Civil Hospital desk) to reset your password.
                </aside>
              )}

              <Button type="submit" className="w-full" disabled={loading}>
                <LogIn className="mr-2 h-4 w-4" />
                {loading ? 'Logging in...' : 'Login'}
              </Button>

              <div className="text-center text-sm pt-2 border-t border-border">
                Don&apos;t have an account?{' '}
                <Link to="/signup" className="text-primary hover:underline font-medium">
                  Sign up here
                </Link>
              </div>
            </form>
          </CardContent>
        </Card>

        <section aria-label="AI Guest Showcase Login" className="md:col-span-5 rounded-xl border border-primary/25 bg-card p-5 space-y-3 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-foreground">
              1-Click AI Guest Showcase
            </h2>
            <span className="text-[11px] rounded-full bg-secondary border border-primary/20 px-2.5 py-0.5 text-secondary-foreground font-semibold">
              Records + RAG Evals
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Launch any role immediately with pre-seeded vitals, active prescriptions, doctor alert escalation, and pharmacy formulary stocking.
          </p>
          <div className="grid grid-cols-1 gap-2.5 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => handleGuestShowcase('patient')}
              className="justify-between h-auto py-3 px-3.5 text-left hover:border-primary/50"
            >
              <div>
                <div className="text-xs font-semibold text-foreground">Patient Guest (Harpreet Singh)</div>
                <div className="text-[11px] text-muted-foreground">
                  Vitals trends, Metformin/Losartan, AI Triage &amp; Critical Escalation
                </div>
              </div>
              <span className="text-xs font-semibold text-primary shrink-0 ml-2">Enter →</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => handleGuestShowcase('doctor')}
              className="justify-between h-auto py-3 px-3.5 text-left hover:border-primary/50"
            >
              <div>
                <div className="text-xs font-semibold text-foreground">Doctor Guest (Dr. Gurpreet Kaur)</div>
                <div className="text-[11px] text-muted-foreground">
                  AI SOAP Brief, Patient Condition Q&amp;A &amp; Live Critical Alerts
                </div>
              </div>
              <span className="text-xs font-semibold text-primary shrink-0 ml-2">Enter →</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={() => handleGuestShowcase('pharmacist')}
              className="justify-between h-auto py-3 px-3.5 text-left hover:border-primary/50"
            >
              <div>
                <div className="text-xs font-semibold text-foreground">Pharmacist Showcase (King Pharmacy)</div>
                <div className="text-[11px] text-muted-foreground">
                  Medicine Records, Missing Gap Check, Wholesale Restock &amp; Orders
                </div>
              </div>
              <span className="text-xs font-semibold text-primary shrink-0 ml-2">Enter →</span>
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}