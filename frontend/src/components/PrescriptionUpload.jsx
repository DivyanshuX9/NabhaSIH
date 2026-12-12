import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/Card';
import { Badge } from './ui/Badge';
import { Textarea } from './ui/Textarea';
import { useCart } from '../context/CartContext';
import { prescriptionAPI } from '../lib/api';
import { Upload, X, Loader2, ShoppingCart, FileText } from 'lucide-react';

const AVAILABLE_STATUSES = ['In Stock', 'Limited Stock'];

function getStockBadgeStyle(availability) {
  switch (availability) {
    case 'In Stock':
      return 'bg-green-100 text-green-800 border-green-200';
    case 'Limited Stock':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'Out of Stock':
      return 'bg-red-100 text-red-800 border-red-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function StockStatusIcon({ availability }) {
  const isAvailable = AVAILABLE_STATUSES.includes(availability);
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      className={isAvailable ? 'text-green-600' : 'text-red-600'}
      aria-hidden="true"
    >
      {isAvailable ? (
        <polyline points="20 6 9 17 4 12" />
      ) : (
        <>
          <circle cx="12" cy="12" r="9" />
          <line x1="15" y1="9" x2="9" y2="15" />
        </>
      )}
    </svg>
  );
}

export const PrescriptionUpload = ({ isOpen, onClose, pharmacyId = null }) => {
  const { t } = useTranslation('pharmacies');
  const [file, setFile] = useState(null);
  const [manualText, setManualText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [extractedText, setExtractedText] = useState('');
  const [medicines, setMedicines] = useState([]);
  const [summary, setSummary] = useState(null);
  const { addToCart, setIsCartOpen } = useCart();

  const handleFileSelect = (event) => {
    const selectedFile = event.target.files?.[0];
    if (selectedFile && selectedFile.type.startsWith('image/')) {
      setFile(selectedFile);
      setError('');
      setExtractedText('');
      setMedicines([]);
      setSummary(null);
    }
  };

  const extractAndMatch = async () => {
    if (!file && !manualText.trim()) {
      setError('Please upload a prescription image or paste prescription text.');
      return;
    }

    const token = localStorage.getItem('token');
    if (!token) {
      setError('Please log in to upload or analyze a prescription.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      let response;
      if (file) {
        const formData = new FormData();
        formData.append('image', file);
        if (manualText.trim()) formData.append('ocrText', manualText.trim());
        if (pharmacyId) formData.append('pharmacyId', pharmacyId);
        response = await prescriptionAPI.extractAndMatch(formData);
      } else {
        response = await prescriptionAPI.extractAndMatch({
          ocrText: manualText.trim(),
          pharmacyId: pharmacyId || null,
        });
      }

      const result = response.data;
      if (result.success && result.data) {
        setExtractedText(result.data.extractedText || manualText.trim());
        setMedicines(Array.isArray(result.data.medicines) ? result.data.medicines : []);
        setSummary(result.data.summary || null);
      } else {
        setError(result.message || 'Failed to process prescription.');
        setMedicines([]);
      }
    } catch (err) {
      console.error('Error extracting prescription:', err);
      setError(
        err.response?.data?.message ||
          err.message ||
          'Unable to process prescription right now.'
      );
    } finally {
      setLoading(false);
    }
  };

  const isOrderable = (med) => {
    const unitPrice = med.unitPrice ?? med.unit_price;
    return (
      unitPrice != null &&
      Number.isFinite(Number(unitPrice)) &&
      AVAILABLE_STATUSES.includes(med.availability)
    );
  };

  const addSingleMedicine = (med) => {
    if (!isOrderable(med)) return;
    const unitPrice = Number(med.unitPrice ?? med.unit_price);
    addToCart(
      {
        name: med.name,
        medicineName: med.name,
        unitPrice,
        price: med.price_display || med.price || `₹${unitPrice.toFixed(2)}`,
        availability: med.availability,
        pharmacyName: med.pharmacyName || med.pharmacy_name,
        pharmacyId: med.pharmacyId || med.pharmacy_id,
      },
      med.quantity || 1
    );
  };

  const addSubstituteToCart = (sub, originalMed) => {
    const subName = sub.medicine_name || sub.medicineName || sub.name;
    const subPrice = Number(sub.unit_price ?? sub.unitPrice);
    if (!subName || !Number.isFinite(subPrice)) return;

    addToCart(
      {
        name: subName,
        medicineName: subName,
        unitPrice: subPrice,
        price: sub.price_display || sub.priceDisplay || `₹${subPrice.toFixed(2)}`,
        availability: 'In Stock',
        pharmacyName: sub.pharmacy_name || sub.pharmacyName,
        pharmacyId: sub.pharmacy_id || sub.pharmacyId,
        substituteFor: originalMed?.name,
      },
      originalMed?.quantity || 1
    );
  };

  const orderableMedicines = medicines.filter(isOrderable);

  const addAllToCart = () => {
    orderableMedicines.forEach((med) => addSingleMedicine(med));
    onClose();
    if (setIsCartOpen) setIsCartOpen(true);
  };

  const translateAvailability = (status) => {
    if (status === 'In Stock') return t('inStock');
    if (status === 'Limited Stock') return t('limitedStock');
    if (status === 'Out of Stock') return t('outOfStock');
    return t('notAvailable');
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="prescription-upload-title"
      onClick={onClose}
    >
      <Card
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white"
        onClick={(e) => e.stopPropagation()}
      >
        <CardHeader className="flex flex-row items-center justify-between border-b">
          <div>
            <CardTitle id="prescription-upload-title">
              {t('rxUpload.title')}
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-1">
              {t('rxUpload.subtitle')}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close modal">
            <X className="h-4 w-4" />
          </Button>
        </CardHeader>

        <CardContent className="space-y-4 pt-4">
          <div className="border-2 border-dashed border-gray-300 rounded-lg p-5 text-center hover:border-primary/60 transition-colors">
            <input
              type="file"
              accept="image/*"
              onChange={handleFileSelect}
              className="hidden"
              id="prescription-upload"
            />
            <label htmlFor="prescription-upload" className="cursor-pointer block">
              <Upload className="mx-auto h-10 w-10 text-gray-400 mb-2" />
              <p className="text-sm font-medium text-gray-700">
                {file ? t('rxUpload.selectedFile', { name: file.name }) : t('rxUpload.dropPrompt')}
              </p>
              <p className="text-xs text-gray-500 mt-1">{t('rxUpload.fileFormats')}</p>
            </label>
          </div>

          <div>
            <label htmlFor="prescription-text-fallback" className="block text-sm font-medium mb-1">
              {t('rxUpload.pasteLabel')}
            </label>
            <Textarea
              id="prescription-text-fallback"
              rows={3}
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder={t('rxUpload.pastePlaceholder')}
            />
          </div>

          <div className="flex gap-2">
            <Button
              onClick={extractAndMatch}
              disabled={loading || (!file && !manualText.trim())}
              className="flex-1"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              {loading ? t('rxUpload.extracting') : t('rxUpload.extractBtn')}
            </Button>
          </div>

          {error && (
            <div className="p-3 rounded-lg text-sm bg-red-50 text-red-700 border border-red-200">
              {error}
            </div>
          )}

          {extractedText && (
            <section aria-label={t('rxUpload.extractedTextTitle')} className="space-y-2">
              <h3 className="text-sm font-semibold flex items-center gap-1.5">
                <FileText className="h-4 w-4" />
                {t('rxUpload.extractedTextTitle')}
              </h3>
              <pre className="p-3 rounded-lg text-xs bg-slate-50 border whitespace-pre-wrap max-h-28 overflow-y-auto">
                {extractedText}
              </pre>
            </section>
          )}

          {summary && (
            <dl className="grid grid-cols-3 gap-2 p-3 rounded-lg bg-slate-50 border text-center text-xs">
              <div>
                <dt className="text-muted-foreground">{t('rxUpload.extractedStat')}</dt>
                <dd className="text-sm font-bold">{summary.total_extracted ?? medicines.length}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('rxUpload.inStockStat')}</dt>
                <dd className="text-sm font-bold text-green-700">{summary.in_stock_count ?? orderableMedicines.length}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t('rxUpload.estTotalStat')}</dt>
                <dd className="text-sm font-bold">
                  ₹{Number(summary.estimated_total_inr || 0).toFixed(2)}
                </dd>
              </div>
            </dl>
          )}

          {medicines.length > 0 && (
            <section aria-label={t('rxUpload.matchedTitle')} className="space-y-3">
              <h3 className="font-semibold text-sm">{t('rxUpload.matchedTitle')}</h3>
              <div className="space-y-3">
                {medicines.map((medicine, index) => {
                  const unitPrice = medicine.unitPrice ?? medicine.unit_price;
                  const priceLabel =
                    medicine.price_display ||
                    medicine.price ||
                    (unitPrice != null ? `₹${Number(unitPrice).toFixed(2)}` : t('unavailable'));
                  const pharmacyLabel = medicine.pharmacyName || medicine.pharmacy_name;
                  const canAdd = isOrderable(medicine);
                  const substitutes = Array.isArray(medicine.substitutes) ? medicine.substitutes : [];

                  return (
                    <article
                      key={index}
                      className="p-3 border rounded-lg bg-white space-y-2"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <StockStatusIcon availability={medicine.availability} />
                            <h4 className="font-semibold text-sm">{medicine.name}</h4>
                            <Badge variant="outline" className={getStockBadgeStyle(medicine.availability)}>
                              {translateAvailability(medicine.availability)}
                            </Badge>
                          </div>

                          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <div>
                              <dt className="inline font-medium">{t('rxUpload.price')}: </dt>
                              <dd className="inline">{priceLabel}</dd>
                            </div>
                            <div>
                              <dt className="inline font-medium">{t('rxUpload.qty')}: </dt>
                              <dd className="inline">{medicine.quantity || 1}</dd>
                            </div>
                            {medicine.dosage && (
                              <div>
                                <dt className="inline font-medium">{t('rxUpload.dosage')}: </dt>
                                <dd className="inline">{medicine.dosage}</dd>
                              </div>
                            )}
                            {medicine.frequency && (
                              <div>
                                <dt className="inline font-medium">{t('rxUpload.freq')}: </dt>
                                <dd className="inline">{medicine.frequency}</dd>
                              </div>
                            )}
                            {pharmacyLabel && (
                              <div>
                                <dt className="inline font-medium">{t('rxUpload.pharmacy')}: </dt>
                                <dd className="inline text-slate-800">{pharmacyLabel}</dd>
                              </div>
                            )}
                          </dl>
                        </div>

                        {canAdd && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => addSingleMedicine(medicine)}
                          >
                            <ShoppingCart className="h-3.5 w-3.5 mr-1" />
                            {t('add')}
                          </Button>
                        )}
                      </div>

                      {substitutes.length > 0 && (
                        <div className="mt-2 pt-2 border-t bg-amber-50/60 rounded p-2 space-y-1.5">
                          <p className="text-xs font-semibold text-amber-900">
                            {t('rxUpload.substitutesTitle')}
                          </p>
                          {substitutes.map((sub, sIdx) => {
                            const subName = sub.medicine_name || sub.medicineName || sub.name;
                            const subPriceDisplay =
                              sub.price_display ||
                              sub.priceDisplay ||
                              (sub.unit_price != null ? `₹${Number(sub.unit_price).toFixed(2)}` : '');
                            const subPharm = sub.pharmacy_name || sub.pharmacyName;

                            return (
                              <div
                                key={sIdx}
                                className="flex items-center justify-between gap-2 text-xs bg-white border border-amber-200 rounded px-2.5 py-1.5"
                              >
                                <div>
                                  <span className="font-medium text-slate-900">{subName}</span>
                                  {subPriceDisplay && (
                                    <span className="ml-2 text-green-700 font-semibold">
                                      {subPriceDisplay}
                                    </span>
                                  )}
                                  {subPharm && (
                                    <span className="ml-2 text-muted-foreground">• {subPharm}</span>
                                  )}
                                  {sub.reason && (
                                    <p className="text-[11px] text-muted-foreground">{sub.reason}</p>
                                  )}
                                </div>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs"
                                  onClick={() => addSubstituteToCart(sub, medicine)}
                                >
                                  {t('rxUpload.addSubstitute')}
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>

              {orderableMedicines.length > 0 ? (
                <Button onClick={addAllToCart} className="w-full">
                  <ShoppingCart className="h-4 w-4 mr-2" />
                  {t('rxUpload.addAll', { count: orderableMedicines.length })}
                </Button>
              ) : (
                <p className="text-xs text-center text-muted-foreground p-2 bg-slate-50 rounded border">
                  {t('rxUpload.noneInStock')}
                </p>
              )}
            </section>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
