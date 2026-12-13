import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useSocket } from '../hooks/useSocket';
import { Navigation } from '../components/Navigation';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui/Tabs';
import {
  Package,
  ShoppingCart,
  Clock,
  User,
  MapPin,
  Pill,
  Phone,
  CheckCircle,
  Plus,
  Search,
  AlertCircle,
  TrendingUp,
  RefreshCw,
  Truck,
  ClipboardCheck
} from 'lucide-react';
import api from '../lib/api';

function getSelectedPharmacyId() {
  try {
    const user = JSON.parse(localStorage.getItem('user') || '{}');
    return (
      (typeof user.selectedPharmacy === 'object' && user.selectedPharmacy?._id) ||
      user.selectedPharmacy ||
      '1'
    );
  } catch {
    return '1';
  }
}

export default function PharmacyDashboard() {
  const { t } = useTranslation('pharmacies');
  const [orders, setOrders] = useState([]);
  const [stock, setStock] = useState([]);
  const [formulary, setFormulary] = useState([]);
  const [formularySummary, setFormularySummary] = useState({
    totalRecords: 0,
    missingCount: 0,
    lowStockCount: 0,
    expiringSoonCount: 0,
    healthyCount: 0,
    restockEstimatedCost: 0
  });
  const [restockOrders, setRestockOrders] = useState([]);
  const [restockCart, setRestockCart] = useState([]);
  const [supplierName, setSupplierName] = useState('Punjab Jan Aushadhi & Medical Depot');
  const [stockFilter, setStockFilter] = useState('all');
  const [stockSearch, setStockSearch] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newMedicine, setNewMedicine] = useState({
    medicineName: '',
    category: 'tablet',
    quantity: 50,
    unitPrice: 5,
    manufacturer: 'Jan Aushadhi',
    batchNumber: 'NBH-' + String(Date.now()).slice(-4)
  });
  const [statusBanner, setStatusBanner] = useState('');
  const [activeTab, setActiveTab] = useState('stocking');
  const [loading, setLoading] = useState(true);
  const socket = useSocket();

  const fetchOrders = useCallback(async () => {
    try {
      const response = await api.get('/orders');
      setOrders(response.data || []);
    } catch (error) {
      console.error('Error fetching orders:', error);
      setOrders([]);
    }
  }, []);

  const fetchInventoryAndFormulary = useCallback(async () => {
    const pharmacyId = getSelectedPharmacyId();
    try {
      const [stockRes, formRes] = await Promise.all([
        api.get(`/stock/pharmacy/${pharmacyId}`),
        api.get(`/stock/formulary/${pharmacyId}`)
      ]);
      setStock(stockRes.data?.data || []);
      if (formRes.data?.data) {
        setFormulary(formRes.data.data.records || []);
        setFormularySummary(formRes.data.data.summary || {});
        setRestockOrders(formRes.data.data.restockOrders || []);
      }
    } catch (error) {
      console.error('Error loading pharmacy inventory & formulary:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
    fetchInventoryAndFormulary();
  }, [fetchOrders, fetchInventoryAndFormulary]);

  useEffect(() => {
    if (!socket) return;
    socket.on('orderAccepted', (data) => {
      setOrders((prev) => prev.filter((order) => order._id !== data.orderId));
    });
    socket.on('orderUpdated', (updatedOrder) => {
      setOrders((prev) =>
        prev.map((order) => (order._id === updatedOrder._id ? updatedOrder : order))
      );
    });
    return () => {
      socket.off('orderAccepted');
      socket.off('orderUpdated');
    };
  }, [socket]);

  const flashBanner = (msg) => {
    setStatusBanner(msg);
    setTimeout(() => setStatusBanner(''), 3500);
  };

  const acceptOrder = async (orderId) => {
    try {
      await api.post(`/orders/${orderId}/accept`);
      fetchOrders();
    } catch (error) {
      if (error.response?.status === 409) {
        flashBanner('Order already claimed by another pharmacy.');
        fetchOrders();
      }
    }
  };

  const updateOrderStatus = async (orderId, status) => {
    try {
      await api.patch(`/orders/${orderId}/status`, { status });
      fetchOrders();
    } catch (error) {
      console.error('Error updating order status:', error);
    }
  };

  const handleQuickIncrement = async (record, delta = 10) => {
    const pharmacyId = getSelectedPharmacyId();
    try {
      if (record._id) {
        await api.patch(`/stock/${record._id}`, {
          quantity: Number(record.quantity || 0) + delta,
          unitPrice: record.unitPrice,
          isAvailable: true
        });
      } else {
        await api.post('/stock', {
          pharmacy: pharmacyId,
          medicineName: record.medicineName,
          category: record.category || 'tablet',
          quantity: delta,
          unitPrice: record.unitPrice || 5,
          expiryDate: new Date(Date.now() + 365 * 86400 * 1000),
          batchNumber: 'TOP-' + String(Date.now()).slice(-4),
          manufacturer: record.manufacturer || 'Jan Aushadhi'
        });
      }
      await fetchInventoryAndFormulary();
      flashBanner(`${record.medicineName}: +${delta} added to stock`);
    } catch (err) {
      console.error('Quick top up failed:', err);
    }
  };

  const handleAddMedicineSubmit = async (e) => {
    e.preventDefault();
    if (!newMedicine.medicineName.trim()) return;
    const pharmacyId = getSelectedPharmacyId();
    try {
      await api.post('/stock', {
        pharmacy: pharmacyId,
        medicineName: newMedicine.medicineName.trim(),
        category: newMedicine.category,
        quantity: Number(newMedicine.quantity || 0),
        unitPrice: Number(newMedicine.unitPrice || 5),
        expiryDate: new Date(Date.now() + 365 * 86400 * 1000),
        batchNumber: newMedicine.batchNumber,
        manufacturer: newMedicine.manufacturer || 'Jan Aushadhi'
      });
      setShowAddForm(false);
      setNewMedicine({
        medicineName: '',
        category: 'tablet',
        quantity: 50,
        unitPrice: 5,
        manufacturer: 'Jan Aushadhi',
        batchNumber: 'NBH-' + String(Date.now()).slice(-4)
      });
      await fetchInventoryAndFormulary();
      flashBanner('Medicine record saved cleanly.');
    } catch (err) {
      console.error('Failed to add stock record:', err);
    }
  };

  const addToRestockCart = (record) => {
    const qty = Math.max(record.shortfall || 30, 20);
    setRestockCart((prev) => {
      if (prev.some((i) => i.medicineName === record.medicineName)) return prev;
      return [
        ...prev,
        {
          medicineName: record.medicineName,
          category: record.category || 'tablet',
          quantity: qty,
          wholesalePrice: Number(record.wholesalePrice || 4),
          manufacturer: record.manufacturer || 'Jan Aushadhi'
        }
      ];
    });
  };

  const queueAllMissingAndLow = () => {
    const gaps = formulary.filter((r) => r.stockStatus === 'missing' || r.stockStatus === 'low');
    setRestockCart(
      gaps.map((r) => ({
        medicineName: r.medicineName,
        category: r.category || 'tablet',
        quantity: Math.max(r.shortfall || 40, 20),
        wholesalePrice: Number(r.wholesalePrice || 4),
        manufacturer: r.manufacturer || 'Jan Aushadhi'
      }))
    );
    setActiveTab('stocking');
  };

  const placeRestockOrder = async () => {
    if (!restockCart.length) return;
    const pharmacyId = getSelectedPharmacyId();
    try {
      await api.post('/stock/restock-orders', {
        pharmacy: pharmacyId,
        supplier: supplierName,
        items: restockCart
      });
      setRestockCart([]);
      await fetchInventoryAndFormulary();
      flashBanner('Supplier restock order dispatched.');
    } catch (err) {
      console.error('Restock order failed:', err);
    }
  };

  const markRestockReceived = async (orderId) => {
    try {
      await api.patch(`/stock/restock-orders/${orderId}/receive`);
      await fetchInventoryAndFormulary();
      flashBanner('Restock received and added to live pharmacy stock.');
    } catch (err) {
      console.error('Receive restock error:', err);
    }
  };

  const calculateTodaysSales = () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return orders
      .filter((order) => {
        const d = new Date(order.createdAt);
        d.setHours(0, 0, 0, 0);
        return d.getTime() === today.getTime() && ['accepted', 'delivered'].includes(order.status);
      })
      .reduce((total, order) => total + (order.totalAmount || 0), 0);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex items-center justify-center py-20 text-sm text-muted-foreground">
          {t('dashboard.loading')}
        </div>
      </div>
    );
  }

  const pendingOrders = orders.filter((o) => o.status === 'pending');
  const acceptedOrders = orders.filter((o) => o.status !== 'pending');
  const gapCount = (formularySummary.missingCount || 0) + (formularySummary.lowStockCount || 0);
  const filteredRecords = formulary.filter((item) => {
    const q = stockSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      item.medicineName?.toLowerCase().includes(q) ||
      item.category?.toLowerCase().includes(q) ||
      item.essentialFor?.toLowerCase().includes(q);
    const matchesFilter =
      stockFilter === 'all' ||
      (stockFilter === 'missing' && item.stockStatus === 'missing') ||
      (stockFilter === 'low' && item.stockStatus === 'low') ||
      (stockFilter === 'healthy' && item.stockStatus === 'healthy');
    return matchesSearch && matchesFilter;
  });

  const restockCartTotal = restockCart.reduce(
    (sum, i) => sum + Number(i.quantity || 0) * Number(i.wholesalePrice || 0),
    0
  );

  const totalCatalog = Math.max(formularySummary.totalRecords || 1, 1);
  const healthyPct = Math.round(((formularySummary.healthyCount || 0) / totalCatalog) * 100);
  const lowPct = Math.round(((formularySummary.lowStockCount || 0) / totalCatalog) * 100);
  const missingPct = Math.max(0, 100 - healthyPct - lowPct);

  return (
    <div className="min-h-screen bg-background">
      <Navigation />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t('dashboard.title')}</h1>
            <p className="text-sm text-muted-foreground">{t('dashboard.subtitle')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {gapCount > 0 && (
              <Button size="sm" onClick={queueAllMissingAndLow}>
                <Truck className="mr-2 h-4 w-4" />
                {t('dashboard.orderAllMissing', { count: gapCount })}
              </Button>
            )}
            <Button
              onClick={() => {
                fetchOrders();
                fetchInventoryAndFormulary();
              }}
              variant="outline"
              size="sm"
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              {t('dashboard.refreshData')}
            </Button>
          </div>
        </div>

        {statusBanner && (
          <div role="status" className="rounded-lg border border-primary/30 bg-secondary px-4 py-2.5 text-sm font-medium text-secondary-foreground flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-primary shrink-0" />
            <span>{statusBanner}</span>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { title: t('dashboard.pendingOrders'), value: pendingOrders.length, icon: ShoppingCart, tone: 'text-amber-600' },
            { title: t('dashboard.stockItems'), value: stock.length, icon: Package, tone: 'text-primary' },
            { title: t('dashboard.missingStockCount'), value: gapCount, icon: AlertCircle, tone: 'text-destructive' },
            { title: t('dashboard.todaysSales'), value: `₹${calculateTodaysSales().toFixed(0)}`, icon: TrendingUp, tone: 'text-emerald-600' }
          ].map((stat, idx) => (
            <Card key={idx}>
              <CardContent className="p-5 flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{stat.title}</p>
                  <p className="text-2xl font-bold mt-1">{stat.value}</p>
                </div>
                <div className={`h-10 w-10 rounded-lg bg-muted flex items-center justify-center ${stat.tone}`}>
                  <stat.icon className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="flex w-full overflow-x-auto justify-start md:grid md:grid-cols-4">
            <TabsTrigger value="stocking">{t('dashboard.tabStocking')}</TabsTrigger>
            <TabsTrigger value="orders">{t('dashboard.tabOrders')}</TabsTrigger>
            <TabsTrigger value="customers">{t('dashboard.tabCustomers')}</TabsTrigger>
            <TabsTrigger value="reports">{t('dashboard.tabReports')}</TabsTrigger>
          </TabsList>

          <TabsContent value="stocking" className="space-y-6">
            {/* Visual HTML/SVG Stock Health Overview */}
            <Card>
              <CardContent className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold">{t('dashboard.formularyTitle')}</h2>
                    <p className="text-xs text-muted-foreground">{t('dashboard.formularyDesc')}</p>
                  </div>
                  <div className="text-xs font-medium text-muted-foreground">
                    {t('dashboard.estRestockCost')}:{' '}
                    <span className="font-bold text-foreground">
                      ₹{Number(formularySummary.restockEstimatedCost || 0).toFixed(0)}
                    </span>
                  </div>
                </div>
                <div className="h-3 w-full rounded-full overflow-hidden bg-muted flex" aria-label="Stock health proportions">
                  <div style={{ width: `${healthyPct}%` }} className="bg-emerald-600 transition-all" />
                  <div style={{ width: `${lowPct}%` }} className="bg-amber-500 transition-all" />
                  <div style={{ width: `${missingPct}%` }} className="bg-rose-500 transition-all" />
                </div>
                <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-600" />
                    {t('dashboard.onlyHealthy', { count: formularySummary.healthyCount || 0 })}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                    {t('dashboard.onlyLow', { count: formularySummary.lowStockCount || 0 })}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
                    {t('dashboard.onlyMissing', { count: formularySummary.missingCount || 0 })}
                  </span>
                </div>
              </CardContent>
            </Card>

            <div className="grid lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-8 space-y-4">
                <Card>
                  <CardHeader className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                          placeholder={t('dashboard.searchMedicines')}
                          className="pl-9 h-9"
                          value={stockSearch}
                          onChange={(e) => setStockSearch(e.target.value)}
                        />
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setShowAddForm((prev) => !prev)}>
                        <Plus className="mr-1.5 h-4 w-4" />
                        {t('dashboard.addMedicine')}
                      </Button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {[
                        { key: 'all', label: t('dashboard.allRecords', { count: formulary.length }) },
                        { key: 'missing', label: t('dashboard.onlyMissing', { count: formularySummary.missingCount || 0 }) },
                        { key: 'low', label: t('dashboard.onlyLow', { count: formularySummary.lowStockCount || 0 }) },
                        { key: 'healthy', label: t('dashboard.onlyHealthy', { count: formularySummary.healthyCount || 0 }) }
                      ].map((tab) => (
                        <Button
                          key={tab.key}
                          size="sm"
                          variant={stockFilter === tab.key ? 'default' : 'outline'}
                          onClick={() => setStockFilter(tab.key)}
                        >
                          {tab.label}
                        </Button>
                      ))}
                    </div>

                    {showAddForm && (
                      <form onSubmit={handleAddMedicineSubmit} className="rounded-lg border border-border bg-muted/40 p-3 grid sm:grid-cols-5 gap-2 items-end">
                        <div className="sm:col-span-2">
                          <label className="text-[11px] font-medium block mb-1">{t('dashboard.addMedicineTitle')}</label>
                          <Input
                            required
                            placeholder="Medicine name & strength"
                            value={newMedicine.medicineName}
                            onChange={(e) => setNewMedicine({ ...newMedicine, medicineName: e.target.value })}
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-medium block mb-1">Type</label>
                          <select
                            className="h-10 w-full rounded-md border border-input bg-background px-2 text-xs"
                            value={newMedicine.category}
                            onChange={(e) => setNewMedicine({ ...newMedicine, category: e.target.value })}
                          >
                            <option value="tablet">tablet</option>
                            <option value="capsule">capsule</option>
                            <option value="syrup">syrup</option>
                            <option value="injection">injection</option>
                            <option value="ointment">ointment</option>
                            <option value="drops">drops</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] font-medium block mb-1">{t('dashboard.quantity')}</label>
                          <Input
                            type="number"
                            min="1"
                            value={newMedicine.quantity}
                            onChange={(e) => setNewMedicine({ ...newMedicine, quantity: Number(e.target.value) })}
                          />
                        </div>
                        <Button type="submit" size="sm" className="h-10">
                          {t('dashboard.saveMedicine')}
                        </Button>
                      </form>
                    )}
                  </CardHeader>

                  <CardContent className="space-y-3">
                    {filteredRecords.map((item) => {
                      const inOrderQueue = restockCart.some((c) => c.medicineName === item.medicineName);
                      const ratio = Math.min(
                        100,
                        Math.round((Number(item.quantity || 0) / Math.max(item.recommendedStock || 1, 1)) * 100)
                      );
                      return (
                        <div key={item.medicineName} className="rounded-lg border border-border p-3.5 space-y-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2 flex-wrap">
                                <h4 className="font-semibold text-sm">{item.medicineName}</h4>
                                <Badge
                                  variant={item.stockStatus === 'missing' || item.stockStatus === 'low' ? 'destructive' : 'secondary'}
                                  className={
                                    item.stockStatus === 'healthy'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : item.stockStatus === 'low'
                                      ? 'bg-amber-100 text-amber-900'
                                      : ''
                                  }
                                >
                                  {item.stockStatus === 'missing'
                                    ? t('dashboard.missingBadge')
                                    : item.stockStatus === 'low'
                                    ? t('dashboard.lowStock')
                                    : item.stockStatus === 'expiring_soon'
                                    ? t('dashboard.expiringBadge')
                                    : t('dashboard.healthyBadge')}
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5 capitalize">
                                {item.category} • {item.manufacturer} • {item.essentialFor}
                              </p>
                            </div>
                            <div className="text-right text-xs">
                              <div className="font-semibold text-sm">₹{item.unitPrice}</div>
                              <div className="text-muted-foreground">
                                {t('dashboard.wholesaleLabel')}: ₹{item.wholesalePrice}
                              </div>
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex justify-between text-xs text-muted-foreground">
                              <span>
                                {t('dashboard.quantity')}: <strong className="text-foreground">{item.quantity}</strong> / {item.recommendedStock} ({t('dashboard.recommendedLabel')})
                              </span>
                              {item.shortfall > 0 && (
                                <span className="text-destructive font-medium">
                                  {t('dashboard.shortfallLabel')}: {item.shortfall}
                                </span>
                              )}
                            </div>
                            <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                              <div
                                style={{ width: `${ratio}%` }}
                                className={`h-full transition-all ${
                                  item.stockStatus === 'missing'
                                    ? 'bg-rose-500'
                                    : item.stockStatus === 'low'
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-600'
                                }`}
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] text-muted-foreground">
                              {t('dashboard.batch')}: {item.batchNumber}
                              {item.expiryDate ? ` • ${t('dashboard.expiry')}: ${new Date(item.expiryDate).toLocaleDateString()}` : ''}
                            </span>
                            <div className="flex gap-2">
                              <Button size="sm" variant="outline" onClick={() => handleQuickIncrement(item, 10)}>
                                {t('dashboard.plusFive')}
                              </Button>
                              <Button
                                size="sm"
                                variant={item.stockStatus === 'missing' ? 'destructive' : 'secondary'}
                                disabled={inOrderQueue}
                                onClick={() => addToRestockCart(item)}
                              >
                                <Truck className="mr-1.5 h-3.5 w-3.5" />
                                {inOrderQueue ? t('dashboard.addedToOrder') : t('dashboard.orderMissingBtn')}
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </CardContent>
                </Card>
              </div>

              <div className="lg:col-span-4 space-y-5">
                <Card className="border-primary/25">
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <Truck className="h-4 w-4 text-primary" />
                      {t('dashboard.restockCartTitle')}
                    </CardTitle>
                    <CardDescription className="text-xs">{t('dashboard.restockCartDesc')}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div>
                      <label className="text-xs font-medium block mb-1">{t('dashboard.supplierLabel')}</label>
                      <Input
                        value={supplierName}
                        onChange={(e) => setSupplierName(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>

                    {restockCart.length === 0 ? (
                      <p className="text-xs text-muted-foreground py-3">{t('dashboard.restockEmpty')}</p>
                    ) : (
                      <div className="space-y-2">
                        {restockCart.map((item) => (
                          <div key={item.medicineName} className="flex items-center justify-between gap-2 rounded-md border border-border p-2 text-xs">
                            <div className="min-w-0 flex-1">
                              <div className="font-medium truncate">{item.medicineName}</div>
                              <div className="text-muted-foreground">₹{item.wholesalePrice} / unit</div>
                            </div>
                            <Input
                              type="number"
                              min="1"
                              className="w-16 h-7 text-xs px-2"
                              value={item.quantity}
                              onChange={(e) => {
                                const val = Math.max(1, Number(e.target.value || 1));
                                setRestockCart((prev) =>
                                  prev.map((c) => (c.medicineName === item.medicineName ? { ...c, quantity: val } : c))
                                );
                              }}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() =>
                                setRestockCart((prev) => prev.filter((c) => c.medicineName !== item.medicineName))
                              }
                            >
                              ×
                            </Button>
                          </div>
                        ))}
                        <div className="flex items-center justify-between pt-2 border-t text-sm font-semibold">
                          <span>{t('dashboard.total')}</span>
                          <span>₹{restockCartTotal.toFixed(0)}</span>
                        </div>
                        <Button className="w-full" size="sm" onClick={placeRestockOrder}>
                          {t('dashboard.placeRestockOrder')}
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">{t('dashboard.restockHistoryTitle')}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    {restockOrders.length === 0 ? (
                      <p className="text-xs text-muted-foreground">{t('dashboard.noPendingOrders')}</p>
                    ) : (
                      restockOrders.map((ro) => (
                        <div key={ro._id} className="rounded-lg border border-border p-3 space-y-2 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">PO #{String(ro._id).slice(-5)}</span>
                            <Badge variant={ro.status === 'received' ? 'secondary' : 'default'}>
                              {ro.status === 'received' ? t('dashboard.receivedStatus') : t('dashboard.orderedStatus')}
                            </Badge>
                          </div>
                          <div className="text-muted-foreground">
                            {ro.items?.map((i) => `${i.medicineName} (${i.quantity})`).join(', ')}
                          </div>
                          <div className="flex items-center justify-between pt-1">
                            <span className="font-semibold">₹{Number(ro.totalCost || 0).toFixed(0)}</span>
                            {ro.status !== 'received' && (
                              <Button size="sm" variant="outline" onClick={() => markRestockReceived(ro._id)}>
                                {t('dashboard.markReceived')}
                              </Button>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="orders">
            <div className="grid lg:grid-cols-2 gap-6">
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>{t('dashboard.pendingOrdersCount', { count: pendingOrders.length })}</CardTitle>
                      <CardDescription>{t('dashboard.pendingOrdersDesc')}</CardDescription>
                    </div>
                    <Badge variant="secondary" className="bg-amber-100 text-amber-900">
                      {t('dashboard.pendingBadge', { count: pendingOrders.length })}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {pendingOrders.length === 0 ? (
                    <div className="text-center py-8 text-sm text-muted-foreground">{t('dashboard.noPendingOrders')}</div>
                  ) : (
                    pendingOrders.map((order) => (
                      <OrderCard key={order._id} order={order} onAccept={() => acceptOrder(order._id)} showAcceptButton t={t} />
                    ))
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle>{t('dashboard.myOrdersCount', { count: acceptedOrders.length })}</CardTitle>
                      <CardDescription>{t('dashboard.myOrdersDesc')}</CardDescription>
                    </div>
                    <Badge variant="secondary" className="bg-emerald-100 text-emerald-800">
                      {t('dashboard.activeBadge', { count: acceptedOrders.length })}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {acceptedOrders.length === 0 ? (
                    <div className="text-center py-8 text-sm text-muted-foreground">{t('dashboard.noActiveOrders')}</div>
                  ) : (
                    acceptedOrders.map((order) => (
                      <OrderCard
                        key={order._id}
                        order={order}
                        showAcceptButton={false}
                        onStatusUpdate={updateOrderStatus}
                        t={t}
                      />
                    ))
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="customers">
            <Card>
              <CardHeader>
                <CardTitle>{t('dashboard.customerManagement')}</CardTitle>
                <CardDescription>{t('dashboard.customerDesc')}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {orders.length === 0 ? (
                  <div className="text-center py-8 text-sm text-muted-foreground">
                    <User className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
                    {t('dashboard.noPendingOrders')}
                  </div>
                ) : (
                  orders.map((order) => (
                    <div key={order._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                      <div>
                        <p className="font-semibold">{order.patientId?.name || t('dashboard.unknownPatient')}</p>
                        <p className="text-xs text-muted-foreground">
                          {order.deliveryAddress || t('dashboard.addressNotProvided')} • {order.medicines?.length || 0} items
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold">₹{order.totalAmount || 0}</span>
                        <Badge variant="outline">{order.status}</Badge>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="reports">
            <Card>
              <CardHeader>
                <CardTitle>{t('dashboard.salesAnalytics')}</CardTitle>
                <CardDescription>{t('dashboard.salesDesc')}</CardDescription>
              </CardHeader>
              <CardContent className="grid sm:grid-cols-3 gap-4 text-sm">
                <div className="rounded-lg border border-border p-4">
                  <p className="text-xs text-muted-foreground">Formulary Coverage</p>
                  <p className="text-2xl font-bold text-primary mt-1">{healthyPct}%</p>
                </div>
                <div className="rounded-lg border border-border p-4">
                  <p className="text-xs text-muted-foreground">Missing / Low SKUs</p>
                  <p className="text-2xl font-bold text-destructive mt-1">{gapCount}</p>
                </div>
                <div className="rounded-lg border border-border p-4">
                  <p className="text-xs text-muted-foreground">Supplier Restock Orders</p>
                  <p className="text-2xl font-bold mt-1">{restockOrders.length}</p>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

function OrderCard({ order, onAccept, showAcceptButton, onStatusUpdate, t }) {
  return (
    <div className="border border-border rounded-lg p-4 space-y-3">
      <div className="flex items-start justify-between">
        <div>
          <h4 className="font-semibold">{t('dashboard.orderNumber', { id: order._id?.slice(-6) || 'N/A' })}</h4>
          <p className="text-xs text-muted-foreground">{order.patientId?.name || t('dashboard.unknownPatient')}</p>
        </div>
        <Badge variant={order.status === 'pending' ? 'secondary' : 'default'}>{order.status}</Badge>
      </div>

      <div className="space-y-1 text-xs text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5" />
          <span>{order.deliveryAddress || t('dashboard.addressNotProvided')}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Clock className="h-3.5 w-3.5" />
          <span>{new Date(order.createdAt).toLocaleString()}</span>
        </div>
      </div>

      <div className="space-y-1.5">
        <h5 className="font-medium text-xs flex items-center gap-1.5">
          <Pill className="h-3.5 w-3.5" />
          {t('dashboard.medicinesLabel')}
        </h5>
        {order.medicines?.map((medicine, index) => (
          <div key={index} className="text-xs bg-muted/60 px-2.5 py-1.5 rounded">
            {medicine.name} — {t('dashboard.qty')}: {medicine.quantity} — ₹{medicine.price}
          </div>
        )) || <p className="text-xs text-muted-foreground">{t('dashboard.noMedicinesListed')}</p>}
      </div>

      <div className="flex justify-between items-center pt-2 border-t">
        <span className="font-semibold text-sm">{t('dashboard.total')}: ₹{order.totalAmount || '0'}</span>
        <div className="flex gap-2">
          {showAcceptButton && (
            <Button onClick={onAccept} size="sm">
              {t('dashboard.acceptOrder')}
            </Button>
          )}
          {!showAcceptButton && order.status === 'accepted' && (
            <Button onClick={() => onStatusUpdate && onStatusUpdate(order._id, 'delivered')} size="sm" variant="outline">
              {t('dashboard.markDelivered')}
            </Button>
          )}
          <Button size="sm" variant="outline" asChild>
            <a href={`tel:${order.patientId?.phone || '108'}`}>
              <Phone className="mr-1.5 h-3.5 w-3.5" />
              {t('dashboard.call')}
            </a>
          </Button>
        </div>
      </div>
    </div>
  );
}
