import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigation } from '../components/Navigation';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { Input } from '../components/ui/Input';
import { Badge } from '../components/ui/Badge';
import { useCart } from '../context/CartContext';
import { CartModal } from '../components/CartModal';
import { PrescriptionUpload } from '../components/PrescriptionUpload';
import { MapPin, Phone, Clock, Star, Search, Pill, ShoppingCart } from 'lucide-react';
import { pharmacyAPI } from '../lib/api';

export default function PharmaciesPage() {
  const { t } = useTranslation('pharmacies');
  const [selectedPharmacy, setSelectedPharmacy] = useState(null);
  const [pharmacies, setPharmacies] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [isPrescriptionUploadOpen, setIsPrescriptionUploadOpen] = useState(false);
  const { addToCart, setIsCartOpen, getCartCount } = useCart();
  const [availableMedicines, setAvailableMedicines] = useState([]);

  const mapStockItems = useCallback((items) =>
    items.map((item) => {
      const qty = Number(item.quantity || 0);
      const minStock = Number(item.minStockLevel ?? 10);
      const availability =
        item.isAvailable === false || qty <= 0
          ? 'Out of Stock'
          : qty <= minStock
          ? 'Limited Stock'
          : 'In Stock';

      return {
        _id: item._id,
        name: item.medicineName,
        price: item.unitPrice != null ? `₹${Number(item.unitPrice).toFixed(2)}` : 'Unavailable',
        unitPrice: item.unitPrice,
        availability,
        quantity: qty,
        category: item.category,
        manufacturer: item.manufacturer,
        expiryDate: item.expiryDate,
      };
    }), []);

  const loadPharmacyStock = useCallback(async (pharmacyId = '1') => {
    try {
      const stockRes = await pharmacyAPI.getStockByPharmacy(pharmacyId);
      const stockData = stockRes.data;
      if (stockData.success && Array.isArray(stockData.data)) {
        setAvailableMedicines(mapStockItems(stockData.data));
        return stockData.data.length > 0;
      }
    } catch (err) {
      console.error('Error fetching stock:', err);
    }
    return false;
  }, [mapStockItems]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const pharmaciesRes = await pharmacyAPI.getPharmacies();
        const pharmaciesData = pharmaciesRes.data;
        let defaultPharmacyId = '1';
        if (pharmaciesData.success && Array.isArray(pharmaciesData.data)) {
          setPharmacies(pharmaciesData.data);
          if (pharmaciesData.data.length > 0) {
            setSelectedPharmacy((prev) => prev || pharmaciesData.data[0]);
            defaultPharmacyId = pharmaciesData.data[0]._id || '1';
          }
        }

        const loaded = await loadPharmacyStock(defaultPharmacyId);
        if (!loaded && (!pharmaciesData?.data || pharmaciesData.data.length === 0)) {
          setAvailableMedicines([
            { _id: '1', name: 'Paracetamol 500mg', price: '₹2.50', unitPrice: 2.5, availability: 'In Stock', quantity: 100 },
            { _id: '2', name: 'Amoxicillin 250mg', price: '₹8.00', unitPrice: 8.0, availability: 'In Stock', quantity: 50 },
            { _id: '3', name: 'Cough Syrup', price: '₹45.00', unitPrice: 45.0, availability: 'In Stock', quantity: 25 },
            { _id: '4', name: 'Insulin Injection', price: '₹120.00', unitPrice: 120.0, availability: 'In Stock', quantity: 15 },
            { _id: '5', name: 'Vitamin D3', price: '₹5.00', unitPrice: 5.0, availability: 'In Stock', quantity: 80 },
            { _id: '6', name: 'Aspirin 75mg', price: '₹1.50', unitPrice: 1.5, availability: 'Limited Stock', quantity: 5 },
          ]);
        }
      } catch (error) {
        console.error('Error fetching pharmacies:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [loadPharmacyStock]);

  const handleSelectPharmacy = async (pharmacy) => {
    setSelectedPharmacy(pharmacy);
    if (pharmacy?._id) {
      await loadPharmacyStock(pharmacy._id);
    }
  };

  const handleAddMedicine = (medicine) => {
    if (medicine.availability === 'Out of Stock' || medicine.unitPrice == null) return;
    const activePharmacy = selectedPharmacy || pharmacies[0] || { _id: '1', name: 'Nabha Partner Pharmacy' };
    addToCart({
      _id: medicine._id,
      name: medicine.name,
      medicineName: medicine.name,
      price: medicine.price,
      unitPrice: medicine.unitPrice,
      availability: medicine.availability,
      pharmacyName: activePharmacy.name,
      pharmacyId: activePharmacy._id,
      category: medicine.category,
      manufacturer: medicine.manufacturer,
    });
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredPharmacies = pharmacies.filter((pharmacy) => {
    if (!normalizedQuery) return true;
    return (
      pharmacy.name?.toLowerCase().includes(normalizedQuery) ||
      pharmacy.address?.toLowerCase().includes(normalizedQuery) ||
      pharmacy.notes?.toLowerCase().includes(normalizedQuery)
    );
  });

  const filteredMedicines = availableMedicines.filter((medicine) => {
    if (!normalizedQuery) return true;
    return (
      medicine.name?.toLowerCase().includes(normalizedQuery) ||
      medicine.category?.toLowerCase().includes(normalizedQuery) ||
      medicine.manufacturer?.toLowerCase().includes(normalizedQuery)
    );
  });

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex items-center justify-center py-20">
          <div className="text-center">{t('loadingPharmacies')}</div>
        </div>
      </div>
    );
  }

  const translateAvailability = (status) => {
    if (status === 'In Stock') return t('inStock');
    if (status === 'Limited Stock') return t('limitedStock');
    if (status === 'Out of Stock') return t('outOfStock');
    return t('notAvailable');
  };

  return (
    <div className="min-h-screen bg-background">
      <Navigation />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold mb-2">{t('title')}</h1>
            <p className="text-muted-foreground">
              {t('subtitle')}
            </p>
          </div>
          <Button variant="outline" onClick={() => setIsCartOpen(true)}>
            <ShoppingCart className="mr-2 h-4 w-4" />
            {t('cart')} ({getCartCount()})
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6 sm:mb-8">
          <div className="sm:col-span-2">
            <div className="relative">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t('searchPlaceholder')}
                className="pl-10"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          <Button className="w-full" onClick={() => setIsPrescriptionUploadOpen(true)}>
            <Pill className="mr-2 h-4 w-4" />
            {t('uploadPrescription')}
          </Button>
          <Button variant="outline" className="w-full" asChild>
            <a href="tel:108">
              <Phone className="mr-2 h-4 w-4" />
              {t('emergencyOrder')}
            </a>
          </Button>
        </div>

        <div className="grid lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-2xl font-semibold">{t('localPharmacies')}</h2>
              <Badge variant="secondary" className="bg-green-100 text-green-800">
                {filteredPharmacies.length} {t('pharmaciesAvailable')}
              </Badge>
            </div>

            <div className="space-y-6">
              {filteredPharmacies.length === 0 ? (
                <Card>
                  <CardContent className="text-center py-8">
                    <p className="text-muted-foreground">
                      {searchQuery ? t('noMatchingPharmacies') : t('noPharmacies')}
                    </p>
                  </CardContent>
                </Card>
              ) : (
                filteredPharmacies.map((pharmacy) => (
                  <Card
                    key={pharmacy._id}
                    onClick={() => handleSelectPharmacy(pharmacy)}
                    className={`cursor-pointer transition-all ${
                      selectedPharmacy?._id === pharmacy._id ? 'ring-2 ring-primary' : 'hover:shadow-lg'
                    }`}
                  >
                    <CardContent className="p-6">
                      <div className="flex gap-4">
                        <div className="w-20 h-20 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                          <Pill className="h-10 w-10 text-primary" />
                        </div>
                        <div className="flex-1">
                          <div className="flex items-start justify-between mb-2">
                            <div>
                              <h3 className="text-xl font-semibold">{pharmacy.name}</h3>
                              {pharmacy.notes && (
                                <p className="text-muted-foreground text-sm">{pharmacy.notes}</p>
                              )}
                            </div>
                            <div className="text-right">
                              <div className="flex items-center gap-1 mb-1">
                                <Star className="h-4 w-4 fill-yellow-400 text-yellow-400" />
                                <span className="font-medium">{pharmacy.rating || '4.5'}</span>
                              </div>
                              <Badge variant="secondary" className="bg-green-100 text-green-700">
                                {pharmacy.isOpen24Hours ? t('open24x7') : t('open')}
                              </Badge>
                            </div>
                          </div>

                          <div className="space-y-2 mb-4">
                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                              <MapPin className="h-4 w-4" />
                              {pharmacy.address}
                            </div>
                            <div className="flex items-center gap-2 text-sm text-muted-foreground">
                              <Clock className="h-4 w-4" />
                              {pharmacy.hours || '9:00 AM - 9:00 PM'}
                            </div>
                            {pharmacy.phone && (
                              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                <Phone className="h-4 w-4" />
                                {pharmacy.phone}
                              </div>
                            )}
                          </div>

                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setIsCartOpen(true);
                              }}
                            >
                              <Pill className="mr-2 h-4 w-4" />
                              {t('orderMedicines')}
                            </Button>
                            {pharmacy.phone && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  window.open(`tel:${pharmacy.phone}`, '_self');
                                }}
                              >
                                <Phone className="mr-2 h-4 w-4" />
                                {t('callNow')}
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))
              )}
            </div>
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>{t('quickMedicineOrder')}</CardTitle>
                <CardDescription>
                  {selectedPharmacy
                    ? t('liveStockFor', { name: selectedPharmacy.name })
                    : t('orderCommonMedicines')}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-3">
                  {filteredMedicines.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">
                      {t('noMatchingMedicines')}
                    </p>
                  ) : (
                    filteredMedicines.map((medicine) => (
                      <div
                        key={medicine._id}
                        className="flex items-center justify-between p-3 border rounded-lg"
                      >
                        <div className="flex-1">
                          <h4 className="font-medium text-sm">{medicine.name}</h4>
                          <p className="text-xs text-muted-foreground">
                            {medicine.unitPrice != null ? medicine.price : t('unavailable')}
                          </p>
                          <p className="text-xs text-muted-foreground">{t('stockLabel')}: {medicine.quantity}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge
                            variant="outline"
                            className={
                              medicine.availability === 'In Stock'
                                ? 'bg-green-100 text-green-800'
                                : medicine.availability === 'Limited Stock'
                                ? 'bg-orange-100 text-orange-800'
                                : 'bg-red-100 text-red-800'
                            }
                          >
                            {translateAvailability(medicine.availability)}
                          </Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-xs"
                            onClick={() => handleAddMedicine(medicine)}
                            disabled={medicine.availability === 'Out of Stock' || medicine.unitPrice == null}
                          >
                            {t('add')}
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <Button className="w-full" onClick={() => setIsCartOpen(true)}>
                  <ShoppingCart className="mr-2 h-4 w-4" />
                  {t('viewCart')} ({getCartCount()})
                </Button>
              </CardContent>
            </Card>

            <Card className="border-destructive/20 bg-destructive/5">
              <CardHeader>
                <CardTitle className="text-destructive">{t('emergencyMedicine')}</CardTitle>
                <CardDescription>{t('emergencyDelivery')}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground mb-4">
                  {t('emergencyDescription')}
                </p>
                <Button variant="destructive" className="w-full" asChild>
                  <a href="tel:108">
                    <Phone className="mr-2 h-4 w-4" />
                    {t('callEmergency')}
                  </a>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>

      <CartModal />

      <PrescriptionUpload
        isOpen={isPrescriptionUploadOpen}
        onClose={() => setIsPrescriptionUploadOpen(false)}
        pharmacyId={selectedPharmacy?._id || null}
      />
    </div>
  );
}
