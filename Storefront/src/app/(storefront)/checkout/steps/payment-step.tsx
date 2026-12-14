'use client';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Banknote, CheckCircle2, CreditCard, Smartphone } from 'lucide-react';
import { useCheckout } from '../checkout-provider';
import { useEffect } from 'react';

interface PaymentStepProps {
  onComplete: () => void;
}

function getPaymentMethodIcon(code: string) {
  const normalized = code.toLowerCase();
  if (normalized === 'cash-on-delivery' || normalized === 'gratuit') {
    return Banknote;
  }
  if (
    normalized.includes('mobile') ||
    normalized.includes('momo') ||
    normalized.includes('mtn') ||
    normalized.includes('moov') ||
    normalized.includes('wave') ||
    normalized.includes('orange') ||
    normalized.includes('fedapay') ||
    normalized.includes('kkiapay')
  ) {
    return Smartphone;
  }
  return CreditCard;
}

export default function PaymentStep({ onComplete }: PaymentStepProps) {
  const { paymentMethods, selectedPaymentMethodCode, setSelectedPaymentMethodCode } = useCheckout();

  // Auto-select cash-on-delivery / gratuit if available, otherwise the first eligible method
  useEffect(() => {
    if (selectedPaymentMethodCode || paymentMethods.length === 0) return;

    const eligibleMethods = paymentMethods.filter((m) => m.isEligible !== false);
    const pool = eligibleMethods.length > 0 ? eligibleMethods : paymentMethods;
    const preferred = pool.find((m) => m.code === 'cash-on-delivery' || m.code === 'gratuit');
    setSelectedPaymentMethodCode((preferred || pool[0]).code);
  }, [paymentMethods, selectedPaymentMethodCode, setSelectedPaymentMethodCode]);

  if (paymentMethods.length === 0) {
    return (
      <div className="text-center py-12 bg-muted/20 rounded-2xl border border-dashed border-border">
        <Banknote className="w-12 h-12 text-muted-foreground/40 mx-auto mb-4" />
        <p className="text-muted-foreground font-medium">Aucun mode de paiement disponible pour le moment.</p>
      </div>
    );
  }

  return (
    <div className="space-y-8 py-4">
      <h3 className="font-black text-xs uppercase tracking-widest text-muted-foreground/60">Choisissez votre mode de paiement</h3>

      <RadioGroup
        value={selectedPaymentMethodCode || ''}
        onValueChange={setSelectedPaymentMethodCode}
        className="grid gap-4"
      >
        {paymentMethods.map((method) => {
          const isSelected = selectedPaymentMethodCode === method.code;
          const isDisabled = method.isEligible === false;
          const Icon = getPaymentMethodIcon(method.code);
          const cleanDescription = method.description
            ? method.description.replace(/<[^>]*>/g, '').trim()
            : '';

          return (
            <div key={method.id} className="relative group">
              <RadioGroupItem
                value={method.code}
                id={`payment-${method.id}`}
                disabled={isDisabled}
                className="sr-only"
              />
              <Label
                htmlFor={`payment-${method.id}`}
                className={isDisabled ? 'cursor-not-allowed block opacity-60' : 'cursor-pointer block'}
              >
                <Card
                  className={`p-6 rounded-2xl border-2 transition-all ${
                    isDisabled
                      ? 'border-muted bg-muted/30'
                      : isSelected
                        ? 'border-primary bg-primary/5 shadow-sm group-hover:shadow-md'
                        : 'border-muted bg-card hover:border-primary/40 group-hover:shadow-md'
                  }`}
                >
                  <div className="flex items-center gap-5">
                    <div
                      className={`h-12 w-12 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                        isSelected
                          ? 'bg-primary text-white shadow-lg shadow-primary/20'
                          : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      <Icon className="h-6 w-6" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-black text-lg tracking-tight leading-tight">{method.name}</p>
                      {cleanDescription && (
                        <p className="text-sm font-medium text-muted-foreground mt-1">
                          {cleanDescription}
                        </p>
                      )}
                      {isDisabled && method.eligibilityMessage && (
                        <p className="text-xs font-semibold text-destructive mt-1">
                          {method.eligibilityMessage}
                        </p>
                      )}
                    </div>
                    {isSelected && (
                      <div className="w-7 h-7 bg-primary rounded-full flex items-center justify-center text-white shrink-0">
                        <CheckCircle2 className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                </Card>
              </Label>
            </div>
          );
        })}
      </RadioGroup>

      {selectedPaymentMethodCode === 'cash-on-delivery' && (
        <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/20 border-2 border-amber-200/50 dark:border-amber-900/30 p-5 flex items-start gap-4">
          <span className="text-xl">💡</span>
          <div>
            <p className="text-sm font-black text-amber-900 dark:text-amber-200 uppercase tracking-widest mb-1">Conseil pratique</p>
            <p className="text-sm font-medium text-amber-800 dark:text-amber-300/80 leading-relaxed">
              Afin de faciliter la transaction, nous vous recommandons de préparer la monnaie exacte lors de la livraison de votre colis.
            </p>
          </div>
        </div>
      )}

      <Button
        onClick={onComplete}
        disabled={!selectedPaymentMethodCode}
        className="w-full h-11 rounded-lg font-semibold transition-all active:scale-[0.98] mt-4"
      >
        Récapitulatif de la commande
      </Button>
    </div>
  );
}
