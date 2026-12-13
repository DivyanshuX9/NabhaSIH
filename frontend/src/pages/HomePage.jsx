import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Navigation } from '../components/Navigation';
import { NabhaLogo, RuralCareSvg } from '../components/NabhaLogo';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { useAuth } from '../context/AuthContext';
import { Stethoscope, Pill, Phone, Users, Clock, MapPin, ShieldCheck, Sparkles, ArrowRight, Bot } from 'lucide-react';
import '../i18n';

export default function HomePage() {
  const { user, guestLogin } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();

  const features = [
    {
      icon: Stethoscope,
      title: t('features.consultations.title'),
      description: t('features.consultations.description'),
    },
    {
      icon: Pill,
      title: t('features.pharmacies.title'),
      description: t('features.pharmacies.description'),
    },
    {
      icon: Phone,
      title: t('features.emergency.title'),
      description: t('features.emergency.description'),
    },
  ];

  const stats = [
    { icon: Users, value: '500+', label: t('stats.patientsServed') },
    { icon: Stethoscope, value: '25+', label: t('stats.doctorsAvailable') },
    { icon: Pill, value: '15+', label: t('stats.partnerPharmacies') },
    { icon: Clock, value: '24/7', label: t('stats.emergencySupport') },
  ];

  const getDashboardLink = () => {
    if (!user) return '/login';
    switch (user.role) {
      case 'patient':
        return '/patient';
      case 'doctor':
        return '/hospital-dashboard';
      case 'pharmacist':
        return '/pharmacy-dashboard';
      case 'admin':
        return '/admin';
      default:
        return '/login';
    }
  };

  const quickEnterShowcase = async (role) => {
    const res = await guestLogin(role);
    if (res.success) {
      if (role === 'doctor') navigate('/hospital-dashboard');
      else if (role === 'pharmacist') navigate('/pharmacy-dashboard');
      else navigate('/patient');
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation />

      <section className="relative overflow-hidden border-b border-border clinical-grid py-12 sm:py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          {user && (
            <div className="bg-secondary/80 border border-primary/25 rounded-xl p-5 mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-foreground">{t('welcome', { name: user.name })}</h3>
                <p className="text-sm text-muted-foreground">
                  {user.role === 'patient' && t('userRoles.patient')}
                  {user.role === 'doctor' && t('userRoles.doctor')}
                  {user.role === 'pharmacist' && t('userRoles.pharmacist')}
                  {user.role === 'admin' && t('userRoles.admin')}
                </p>
              </div>
              <Button asChild className="shrink-0">
                <Link to={getDashboardLink()}>
                  {t('buttons.goToDashboard')}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
            </div>
          )}

          <div className="grid lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <div className="lg:col-span-6 space-y-5">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">
                <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
                24×7 Rural Primary Healthcare • Nabha, Punjab
              </div>

              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-foreground leading-tight">
                {t('hero.title')}
              </h1>
              <p className="text-base sm:text-lg text-muted-foreground leading-relaxed">
                {t('hero.subtitle')}
              </p>

              <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-3">
                {user ? (
                  <>
                    <Button size="lg" className="w-full sm:w-auto" asChild>
                      <Link to={user.role === 'patient' ? '/consultations' : getDashboardLink()}>
                        <Stethoscope className="mr-2 h-5 w-5" />
                        {user.role === 'patient' ? t('buttons.bookConsultation') : t('buttons.goToDashboard')}
                      </Link>
                    </Button>
                    <Button size="lg" variant="outline" className="w-full sm:w-auto" asChild>
                      <Link to="/ai-assistant">
                        <Bot className="mr-2 h-5 w-5" />
                        AI Health Assistant
                      </Link>
                    </Button>
                    {user.role === 'patient' && (
                      <Button size="lg" variant="outline" className="w-full sm:w-auto" asChild>
                        <Link to="/pharmacies">
                          <Pill className="mr-2 h-5 w-5" />
                          {t('buttons.findPharmacy')}
                        </Link>
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    <Button size="lg" className="w-full sm:w-auto" asChild>
                      <Link to="/login">
                        <ShieldCheck className="mr-2 h-5 w-5" />
                        1-Click Guest Showcase
                      </Link>
                    </Button>
                    <Button size="lg" variant="outline" className="w-full sm:w-auto" asChild>
                      <Link to="/ai-assistant">
                        <Bot className="mr-2 h-5 w-5" />
                        AI Health Assistant
                      </Link>
                    </Button>
                  </>
                )}
              </div>

              {!user && (
                <div className="pt-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                    Instant Showcase Launch
                  </p>
                  <div className="grid grid-cols-1 xs:grid-cols-3 sm:flex sm:flex-wrap gap-2">
                    <Button size="sm" variant="secondary" className="w-full sm:w-auto" onClick={() => quickEnterShowcase('patient')}>
                      Patient Demo
                    </Button>
                    <Button size="sm" variant="secondary" className="w-full sm:w-auto" onClick={() => quickEnterShowcase('doctor')}>
                      Doctor Demo
                    </Button>
                    <Button size="sm" variant="secondary" className="w-full sm:w-auto" onClick={() => quickEnterShowcase('pharmacist')}>
                      Pharmacist Demo
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-6">
              <div className="rounded-2xl bg-card/80 p-2 sm:p-3 shadow-sm border border-border">
                <RuralCareSvg />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="py-12 sm:py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-8 sm:mb-10">
            <h2 className="text-2xl sm:text-3xl font-bold mb-2">{t('features.title')}</h2>
            <p className="text-sm text-muted-foreground">
              Fast multilingual consultations, smart symptom checks, and live local pharmacy availability.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {features.map((feature, index) => (
              <Card key={index} className="hover:border-primary/40 transition-colors">
                <CardHeader>
                  <div className="h-11 w-11 rounded-lg bg-secondary text-primary flex items-center justify-center mb-3">
                    <feature.icon className="h-6 w-6" />
                  </div>
                  <CardTitle className="text-lg">{feature.title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <CardDescription className="text-sm leading-relaxed">{feature.description}</CardDescription>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section className="py-12 px-4 sm:px-6 lg:px-8 bg-card border-y border-border">
        <div className="max-w-7xl mx-auto">
          <h2 className="text-2xl font-bold text-center mb-8">{t('stats.title')}</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
            {stats.map((stat, index) => (
              <div key={index} className="rounded-xl border border-border bg-background p-5 text-center">
                <stat.icon className="h-6 w-6 text-primary mx-auto mb-2" />
                <div className="text-2xl sm:text-3xl font-bold text-primary mb-1">{stat.value}</div>
                <div className="text-xs sm:text-sm text-muted-foreground">{stat.label}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="py-14 px-4 sm:px-6 lg:px-8 bg-primary text-primary-foreground">
        <div className="max-w-4xl mx-auto text-center space-y-4">
          <h2 className="text-2xl sm:text-3xl font-bold">{t('cta.title')}</h2>
          <p className="text-base sm:text-lg opacity-90">{t('cta.subtitle')}</p>
          <Button size="lg" variant="secondary" asChild>
            <Link to={user ? getDashboardLink() : '/login'}>
              {user ? t('buttons.goToDashboard') : t('buttons.getStartedToday')}
            </Link>
          </Button>
        </div>
      </section>

      <footer className="bg-card border-t border-border py-10 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="grid md:grid-cols-4 gap-8">
            <div>
              <div className="flex items-center gap-2.5 font-bold text-lg text-foreground mb-3">
                <NabhaLogo className="h-8 w-8" />
                Nabha Health
              </div>
              <p className="text-sm text-muted-foreground">{t('footer.tagline')}</p>
            </div>

            <div>
              <h3 className="font-semibold text-sm mb-3">{t('footer.services')}</h3>
              <ul className="space-y-1.5 text-sm text-muted-foreground">
                <li>{t('footer.onlineConsultations')}</li>
                <li>{t('footer.medicineDelivery')}</li>
                <li>{t('footer.emergencySupport')}</li>
                <li>{t('footer.healthRecords')}</li>
              </ul>
            </div>

            <div>
              <h3 className="font-semibold text-sm mb-3">{t('footer.contact')}</h3>
              <ul className="space-y-1.5 text-sm text-muted-foreground">
                <li>
                  <button
                    onClick={() => window.open('https://maps.google.com/maps?q=Nabha,+Punjab,+India', '_blank')}
                    className="flex items-center gap-2 hover:text-primary transition-colors"
                  >
                    <MapPin className="h-4 w-4" />
                    Nabha, Punjab
                  </button>
                </li>
                <li className="flex items-center gap-2">
                  <Phone className="h-4 w-4" />
                  {t('footer.emergency')}
                </li>
              </ul>
            </div>

            <div>
              <h3 className="font-semibold text-sm mb-3">{t('footer.languages')}</h3>
              <ul className="space-y-1.5 text-sm text-muted-foreground">
                <li>English</li>
                <li>हिंदी (Hindi)</li>
                <li>ਪੰਜਾਬੀ (Punjabi)</li>
              </ul>
            </div>
          </div>

          <div className="border-t border-border mt-8 pt-6 text-center text-xs text-muted-foreground">
            <p>{t('footer.copyright')}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
