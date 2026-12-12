import React, { useState, useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { Card, CardContent, CardHeader, CardTitle } from './ui/Card';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { AlertTriangle, Heart, Thermometer, Activity, X } from 'lucide-react';
import { SOCKET_URL, healthDataAPI } from '../lib/api';

export const DoctorAlerts = ({ doctorId }) => {
  const [alerts, setAlerts] = useState([]);
  const [socketConnected, setSocketConnected] = useState(false);
  const [showPopup, setShowPopup] = useState(null);
  const socketRef = useRef(null);
  const popupTimerRef = useRef(null);

  const fetchAlerts = async () => {
    try {
      const response = await healthDataAPI.getDoctorAlerts();
      const data = response.data;
      if (data.success) {
        setAlerts(data.data || []);
      }
    } catch (error) {
      console.error('Error fetching alerts:', error);
    }
  };

  useEffect(() => {
    if (!doctorId) return;

    const newSocket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
    });
    socketRef.current = newSocket;

    newSocket.on('connect', () => {
      setSocketConnected(true);
      newSocket.emit('joinDoctorRoom', doctorId);
    });

    newSocket.on('disconnect', () => {
      setSocketConnected(false);
    });

    newSocket.on('newAlert', (data) => {
      const newAlert = data.alert;
      setAlerts((prev) => [newAlert, ...prev]);
      setShowPopup(newAlert);

      if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
      popupTimerRef.current = setTimeout(() => setShowPopup(null), 10000);
    });

    fetchAlerts();

    return () => {
      if (popupTimerRef.current) clearTimeout(popupTimerRef.current);
      newSocket.disconnect();
      socketRef.current = null;
    };
  }, [doctorId]);

  const acknowledgeAlert = async (alertId) => {
    try {
      await healthDataAPI.acknowledgeAlert(alertId);
      setAlerts((prev) => prev.filter((alert) => alert._id !== alertId));
      if (showPopup && showPopup._id === alertId) {
        setShowPopup(null);
      }
    } catch (error) {
      console.error('Error acknowledging alert:', error);
    }
  };

  const getAlertIcon = (type) => {
    switch (type) {
      case 'HIGH_TEMPERATURE':
        return <Thermometer className="h-5 w-5" />;
      case 'HIGH_HEART_RATE':
        return <Heart className="h-5 w-5" />;
      case 'LOW_OXYGEN':
        return <Activity className="h-5 w-5" />;
      default:
        return <AlertTriangle className="h-5 w-5" />;
    }
  };

  const getSeverityColor = (severity) => {
    switch (severity) {
      case 'CRITICAL':
        return 'bg-red-100 text-red-800 border-red-200';
      case 'HIGH':
        return 'bg-orange-100 text-orange-800 border-orange-200';
      case 'MEDIUM':
        return 'bg-yellow-100 text-yellow-800 border-yellow-200';
      default:
        return 'bg-blue-100 text-blue-800 border-blue-200';
    }
  };

  return (
    <div className="space-y-4">
      <div className="text-sm text-muted-foreground flex items-center gap-2">
        <span>Doctor ID: {doctorId}</span>
        <span>|</span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <circle cx="5" cy="5" r="5" fill={socketConnected ? '#16a34a' : '#dc2626'} />
          </svg>
          {socketConnected ? 'Connected' : 'Disconnected'}
        </span>
      </div>

      {showPopup && (
        <div className="fixed top-4 right-4 z-50 max-w-md">
          <Card className={`border-2 shadow-lg ${getSeverityColor(showPopup.severity)}`}>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {getAlertIcon(showPopup.type)}
                  <CardTitle className="text-sm">HEALTH ALERT</CardTitle>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setShowPopup(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <p className="font-medium">
                Patient: {showPopup.patient?.firstName} {showPopup.patient?.lastName}
              </p>
              <p className="text-xs text-muted-foreground mb-2">ID: {showPopup.patient?._id}</p>
              <p className="text-sm font-medium">{showPopup.message}</p>
              <p className="text-xs text-muted-foreground mt-1">Severity: {showPopup.severity}</p>
              <div className="flex gap-2 mt-3">
                <Button size="sm" onClick={() => acknowledgeAlert(showPopup._id)}>
                  Acknowledge
                </Button>
                <Button size="sm" variant="outline" onClick={() => setShowPopup(null)}>
                  Dismiss
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5" />
            Active Health Alerts ({alerts.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {alerts.length === 0 ? (
            <p className="text-muted-foreground text-center py-4">No active alerts</p>
          ) : (
            <div className="space-y-3">
              {alerts.map((alert) => (
                <div
                  key={alert._id}
                  className={`p-4 rounded-lg border ${getSeverityColor(alert.severity)}`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-start gap-3">
                      {getAlertIcon(alert.type)}
                      <div>
                        <p className="font-medium">
                          {alert.patient?.firstName} {alert.patient?.lastName}
                        </p>
                        <p className="text-sm">{alert.message}</p>
                        <div className="flex items-center gap-2 mt-2">
                          <Badge variant="outline" className="text-xs">
                            {alert.severity}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {new Date(alert.createdAt).toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>
                    <Button size="sm" onClick={() => acknowledgeAlert(alert._id)}>
                      Acknowledge
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
