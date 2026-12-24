/**
 * Contact Form Component
 * 
 * Client-side form for contact submissions
 */

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { Mail, CheckCircle2, AlertCircle } from 'lucide-react';
import { logger } from '@/lib/logger';
import { TurnstileWidget, isTurnstileConfigured } from '@/components/icra/TurnstileWidget';
import { useHydrated } from '@/lib/client/use-hydrated';

interface FormData {
  firstName: string;
  lastName: string;
  email: string;
  organization: string;
  role: string;
  inquiryType: string;
  message: string;
}

export function ContactForm() {
  const t = useTranslations('marketing.contact.form');
  const [formData, setFormData] = useState<FormData>({
    firstName: '',
    lastName: '',
    email: '',
    organization: '',
    role: '',
    inquiryType: '',
    message: '',
  });
  const hydrated = useHydrated();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'success' | 'error'>('idle');
  // When a Turnstile site key is configured the server requires a token; an unconfigured environment reports an empty one.
  const [challengeToken, setChallengeToken] = useState<string | null>(isTurnstileConfigured() ? null : '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitStatus('idle');

    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, turnstileToken: challengeToken ?? '' }),
      });

      if (!res.ok) throw new Error('Request failed');
      
      setSubmitStatus('success');
      setFormData({
        firstName: '',
        lastName: '',
        email: '',
        organization: '',
        role: '',
        inquiryType: '',
        message: '',
      });
    } catch (error) {
      logger.error('Contact form error:', error);
      setSubmitStatus('error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChange = (field: keyof FormData, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  if (submitStatus === 'success') {
    return (
      <Card className="border-green-200 bg-green-50">
        <CardContent className="pt-6">
          <div className="text-center">
            <CheckCircle2 className="h-12 w-12 text-green-600 mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-green-900 mb-2">
              {t('sentTitle')}
            </h3>
            <p className="text-green-700 mb-4">
              {t('sentBody')}
            </p>
            <Button 
              variant="outline" 
              onClick={() => setSubmitStatus('idle')}
              className="border-green-600 text-green-700 hover:bg-green-100"
            >
              {t('sendAnother')}
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <form onSubmit={handleSubmit} data-hydrated={hydrated ? 'true' : 'false'}>
        <fieldset disabled={!hydrated} className="space-y-6">
      {submitStatus === 'error' && (
        <div className="flex items-center gap-2 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700" role="alert">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <p>{t('failed')}</p>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="firstName">{t('firstName')}</Label>
          <Input
            id="firstName"
            placeholder={t('firstNameExample')}
            value={formData.firstName}
            onChange={(e) => handleChange('firstName', e.target.value)}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="lastName">{t('lastName')}</Label>
          <Input
            id="lastName"
            placeholder={t('lastNameExample')}
            value={formData.lastName}
            onChange={(e) => handleChange('lastName', e.target.value)}
            required
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="email">{t('email')}</Label>
        <Input
          id="email"
          type="email"
          placeholder="jane@unionlocal175.org"
          value={formData.email}
          onChange={(e) => handleChange('email', e.target.value)}
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="organization">{t('organization')}</Label>
        <Input
          id="organization"
          placeholder={t('organizationExample')}
          value={formData.organization}
          onChange={(e) => handleChange('organization', e.target.value)}
          required
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="role">{t('role')}</Label>
          <Select 
            value={formData.role} 
            onValueChange={(value) => handleChange('role', value)}
          >
            <SelectTrigger id="role">
              <SelectValue placeholder={t('rolePlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="steward">{t('roles.steward')}</SelectItem>
              <SelectItem value="business-rep">{t('roles.businessRep')}</SelectItem>
              <SelectItem value="organizer">{t('roles.organizer')}</SelectItem>
              <SelectItem value="executive">{t('roles.executive')}</SelectItem>
              <SelectItem value="admin">{t('roles.admin')}</SelectItem>
              <SelectItem value="other">{t('other')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="inquiryType">{t('inquiry')}</Label>
          <Select 
            value={formData.inquiryType} 
            onValueChange={(value) => handleChange('inquiryType', value)}
          >
            <SelectTrigger id="inquiryType">
              <SelectValue placeholder={t('inquiryPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="general">{t('inquiries.general')}</SelectItem>
              <SelectItem value="demo">{t('inquiries.demo')}</SelectItem>
              <SelectItem value="pilot">{t('inquiries.pilot')}</SelectItem>
              <SelectItem value="pricing">{t('inquiries.pricing')}</SelectItem>
              <SelectItem value="support">{t('inquiries.support')}</SelectItem>
              <SelectItem value="partnership">{t('inquiries.partnership')}</SelectItem>
              <SelectItem value="other">{t('somethingElse')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="message">{t('message')}</Label>
        <Textarea
          id="message"
          placeholder={t('messagePlaceholder')}
          rows={5}
          value={formData.message}
          onChange={(e) => handleChange('message', e.target.value)}
          required
        />
      </div>

      {isTurnstileConfigured() && <TurnstileWidget onVerified={setChallengeToken} />}

      <Button 
        type="submit" 
        className="w-full" 
        size="lg"
        disabled={isSubmitting || challengeToken === null}
      >
        {isSubmitting ? (
          <>{t('sending')}</>
        ) : (
          <>
            <Mail className="h-4 w-4 mr-2" />
            {t('send')}
          </>
        )}
      </Button>

      <p className="text-xs text-slate-500 text-center">
        {t.rich('privacy', {
          policy: (words) => <Link href="/legal/privacy" className="underline hover:text-slate-700">{words}</Link>,
        })}
      </p>
    </fieldset></form>
  );
}
