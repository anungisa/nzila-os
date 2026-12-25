"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { useLocale, useTranslations } from "next-intl";
import { useCodeLabel } from '@/lib/client/code-labels';
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { logger } from "@/lib/logger";
import { isRecord, ScreenFailure, readApiFailure, userFailureText } from "@/lib/client/api-envelope";
import {
  Settings,
  Shield,
  Bell,
  Globe,
  Key,
  Server,
  ToggleLeft,
  Save,
  Info,
  Loader2,
  Eye,
  EyeOff,
  Copy,
  Check,
} from "lucide-react";

type PlatformSection = "security" | "notifications" | "integrations" | "featureFlags" | "localization" | "apiKeys";

const SECTION_ORDER: PlatformSection[] = [
  "security", "notifications", "integrations", "featureFlags", "localization", "apiKeys",
];

/* ── Exported types for server → client props ─────────────────────────────── */
export interface PlatformSettingsValues {
  sessionTimeout: number;
  mfaEnforcement: boolean;
  passwordMinLength: number;
  requireMixedCase: boolean;
  requireSymbol: boolean;
  rateLimitPerMin: number;
  emailDigest: boolean;
  digestFrequency: string;
  pushNotifications: boolean;
  smsAlerts: boolean;
  webhookNotifications: boolean;
  webhookUrl: string;
  voiceGrievance: boolean;
  aiClauseAnalysis: boolean;
  mobileAccess: boolean;
  crossUnionAnalytics: boolean;
  defaultLanguage: string;
  dateFormat: string;
  currency: string;
}

export interface ApiKeyRow {
  id: string;
  keyName: string;
  keyPrefix: string;
  status: string;
  scopes: string[];
  requestCount: number;
}

export interface IntegrationRow {
  label: string;
  status: "healthy" | "degraded" | "down";
}

export interface PlatformSettingsData {
  settings: PlatformSettingsValues;
  apiKeys: ApiKeyRow[];
  /** null: the deployment holds no authority to read the platform services' health. Never shown as an empty list. */
  integrations: IntegrationRow[] | null;
  featuresEnabled: string[];
}

/* ── Toggle switch helper ─────────────────────────────────────────────────── */
function Toggle({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={`relative inline-flex items-center ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} className="sr-only peer" />
      <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600" />
    </label>
  );
}

const STATUS_COLORS: Record<string, string> = {
  healthy: "bg-green-100 text-green-800",
  degraded: "bg-yellow-100 text-yellow-700",
  down: "bg-red-100 text-red-700",
  active: "bg-green-100 text-green-800",
  revoked: "bg-red-100 text-red-700",
};

export default function PlatformSettingsContent({ initialData }: { initialData: PlatformSettingsData }) {
  const tx = useTranslations('screens.platformSettingsContent');
  const code = useCodeLabel();
  const uiLocale = useLocale();
  const sectionMeta: Record<PlatformSection, { label: string; icon: typeof Shield; description: string; color: string }> = {
    security: { label: tx('security'), icon: Shield, description: tx('authenticationSessionAndAccessControl'), color: "bg-red-100 text-red-700" },
    notifications: { label: tx('notifications'), icon: Bell, description: tx('defaultNotificationChannelsAndDigest'), color: "bg-yellow-100 text-yellow-700" },
    integrations: { label: tx('integrations'), icon: Server, description: tx('thirdPartyServiceConnectionsAnd'), color: "bg-orange-100 text-orange-700" },
    featureFlags: { label: tx('featureFlags'), icon: ToggleLeft, description: tx('enableOrDisablePlatformFeatures'), color: "bg-green-100 text-green-800" },
    localization: { label: tx('localization'), icon: Globe, description: tx('languageAndRegionalSettings'), color: "bg-blue-100 text-blue-700" },
    apiKeys: { label: tx('apiKeys'), icon: Key, description: tx('platformApiKeyManagement'), color: "bg-purple-100 text-purple-700" },
  };
  const { settings: init, apiKeys: dbKeys, integrations: dbIntegrations, featuresEnabled } = initialData;

  const [activeSection, setActiveSection] = useState<PlatformSection>("security");
  const [hasChanges, setHasChanges] = useState(false);
  const [saving, setSaving] = useState(false);

  /* ── Security settings ──────────────────────────────────────────────────── */
  const [sessionTimeout, setSessionTimeout] = useState(init.sessionTimeout);
  const [mfaEnforcement, setMfaEnforcement] = useState(init.mfaEnforcement);
  const [passwordMinLength, setPasswordMinLength] = useState(init.passwordMinLength);
  const [requireMixedCase, setRequireMixedCase] = useState(init.requireMixedCase);
  const [requireSymbol, setRequireSymbol] = useState(init.requireSymbol);
  const [rateLimitPerMin, setRateLimitPerMin] = useState(init.rateLimitPerMin);

  /* ── Notification settings ──────────────────────────────────────────────── */
  const [emailDigest, setEmailDigest] = useState(init.emailDigest);
  const [digestFrequency, setDigestFrequency] = useState(init.digestFrequency);
  const [pushNotifications, setPushNotifications] = useState(init.pushNotifications);
  const [smsAlerts, setSmsAlerts] = useState(init.smsAlerts);
  const [webhookNotifications, setWebhookNotifications] = useState(init.webhookNotifications);
  const [webhookUrl, setWebhookUrl] = useState(init.webhookUrl);

  /* ── Feature flags ──────────────────────────────────────────────────────── */
  const [voiceGrievance, setVoiceGrievance] = useState(init.voiceGrievance);
  const [aiClauseAnalysis, setAiClauseAnalysis] = useState(init.aiClauseAnalysis);
  const [mobileAccess, setMobileAccess] = useState(init.mobileAccess);
  const [crossUnionAnalytics, setCrossUnionAnalytics] = useState(init.crossUnionAnalytics);

  /* ── Localization ───────────────────────────────────────────────────────── */
  const [defaultLanguage, setDefaultLanguage] = useState(init.defaultLanguage);
  const [dateFormat, setDateFormat] = useState(init.dateFormat);
  const [currency, setCurrency] = useState(init.currency);

  /* ── API keys (reveal / copy state) ───────────────────────────────────── */
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  const isFrench = useLocale().startsWith("fr");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  // What the server holds, as far as this screen knows: the settings as loaded, then as last saved.
  const [baseline, setBaseline] = useState<PlatformSettingsValues>(init);

  const markChanged = () => setHasChanges(true);

  const handleSave = async () => {
    const current: PlatformSettingsValues = {
      sessionTimeout, mfaEnforcement, passwordMinLength, requireMixedCase, requireSymbol, rateLimitPerMin,
      emailDigest, digestFrequency, pushNotifications, smsAlerts, webhookNotifications, webhookUrl,
      voiceGrievance, aiClauseAnalysis, mobileAccess, crossUnionAnalytics,
      defaultLanguage, dateFormat, currency,
    };
    // Only what was changed is sent: the route merges it into the stored settings, and a value the screen shows by default is not written as a choice.
    const changed = Object.fromEntries(Object.entries(current).filter(([key, value]) => value !== baseline[key as keyof PlatformSettingsValues]));
    if (Object.keys(changed).length === 0) {
      setHasChanges(false);
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaveNote(null);
    try {
      const res = await fetch('/api/settings/organization', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: changed }),
      });
      if (!res.ok) throw await readApiFailure(res);
      const json: unknown = await res.json();
      const data = isRecord(json) && isRecord(json.data) ? json.data : null;
      if (data === null || data.updated !== true) {
        throw new ScreenFailure(tx('theServerDidNotConfirm'));
      }
      setBaseline(current);
      setHasChanges(false);
      // The route says when a saved setting is stored but not enforced by the platform.
      setSaveNote(typeof data.message === 'string' ? data.message : null);
    } catch (failure) {
      logger.error('Failed to save the platform settings', failure);
      // The changes stay on the screen and the bar stays up: nothing was saved.
      setSaveError(userFailureText(failure, tx('theSettingsWereNotSaved'), isFrench ? 'fr' : 'en'));
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    window.location.reload();
  };

  const handleCopyKey = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyFailed(false);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch (failure) {
      logger.error('Failed to copy the key prefix', failure);
      setCopiedKey(null);
      setCopyFailed(true);
    }
  };

  const meta = sectionMeta[activeSection];
  const Icon = meta.icon;

  return (
    <div className="p-8">
      {/* Header */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="mb-8">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-12 h-12 rounded-xl bg-linear-to-br from-blue-600 to-indigo-600 flex items-center justify-center">
            <Settings size={24} className="text-white" />
          </div>
          <div>
            <h1 className="text-3xl font-bold text-gray-900">{tx('systemSettings')}</h1>
            <p className="text-gray-600">{tx('platformWideConfigurationAndFeatureManagement')}</p>
          </div>
        </div>
      </motion.div>

      <div className="flex gap-8">
        {/* Sidebar */}
        <motion.div initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} className="w-64 shrink-0">
          <Card className="p-4 sticky top-24">
            <div className="space-y-1">
              {SECTION_ORDER.map((key) => {
                const s = sectionMeta[key];
                const SIcon = s.icon;
                return (
                  <button
                    key={key}
                    onClick={() => setActiveSection(key)}
                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg text-left transition-all ${
                      activeSection === key ? "bg-blue-50 text-blue-700 shadow-sm" : "text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <div className={`w-8 h-8 rounded-lg ${s.color} flex items-center justify-center`}>
                      <SIcon size={20} />
                    </div>
                    <span className="font-medium">{s.label}</span>
                  </button>
                );
              })}
            </div>
          </Card>
        </motion.div>

        {/* Main Content */}
        <motion.div key={activeSection} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="flex-1">
          <Card className="p-8">
            <div className="space-y-6">
              <div>
                <h2 className="text-2xl font-bold text-gray-900 mb-1 flex items-center gap-2">
                  <Icon className="h-6 w-6 text-blue-600" />
                  {meta.label}
                </h2>
                <p className="text-gray-600">{meta.description}</p>
              </div>

              {saveError !== null && (
                <div role="alert" className="rounded-lg border border-destructive p-4 text-sm text-destructive">
                  <p>{isFrench ? 'Les paramètres n’ont pas été enregistrés. Vos modifications sont conservées; veuillez réessayer.' : 'Settings were not saved. Your changes are kept; please try again.'}</p>
                  <p className="mt-1">{saveError}</p>
                </div>
              )}
              {saveNote !== null && (
                <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">{saveNote}</div>
              )}
              {activeSection === "security" && (
                <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                  <p className="font-semibold">{isFrench ? 'Préférences enregistrées, non appliquées' : 'Stored preferences, not enforced controls'}</p>
                  <p className="mt-1">{isFrench
                    ? 'Les options de sécurité ci-dessous sont enregistrées avec l’organisation, mais les mécanismes de connexion, de session, de mot de passe et de limitation de débit ne les lisent pas. Ne les considérez pas comme des protections actives.'
                    : 'The security options below are saved with the organization, but sign-in, session, password and rate-limit mechanisms do not read them. Do not rely on them as active protections.'}</p>
                  <p className="mt-1">{isFrench
                    ? 'Elles ne peuvent pas être modifiées ici : la plateforme refuse d’enregistrer un contrôle qu’elle n’applique pas.'
                    : 'They cannot be changed here: the platform refuses to save a control it does not enforce.'}</p>
                </div>
              )}

              {/* ═══════════ SECURITY ═══════════ */}
              {activeSection === "security" && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">{tx('sessionTimeout')}</label>
                    <select value={sessionTimeout} disabled aria-label={tx('sessionTimeout')} onChange={(e) => { setSessionTimeout(Number(e.target.value)); markChanged(); }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                      <option value={15}>{tx('n15Minutes')}</option>
                      <option value={30}>{tx('n30Minutes')}</option>
                      <option value={60}>{tx('n1Hour')}</option>
                      <option value={120}>{tx('n2Hours')}</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('requireMultiFactorAuthentication')}</p>
                      <p className="text-sm text-gray-600">{tx('aStoredPreferenceSignInDoes')}</p>
                    </div>
                    <Toggle checked={mfaEnforcement} onChange={(v) => { setMfaEnforcement(v); markChanged(); }} label={tx('requireMultiFactorAuthentication')} disabled />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">{tx('minPasswordLength')}</label>
                      <input type="number" min={8} max={64} value={passwordMinLength} disabled aria-label={tx('minPasswordLength')}
                        onChange={(e) => { setPasswordMinLength(Number(e.target.value)); markChanged(); }}
                        className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">{tx('apiRateLimitReqMin')}</label>
                      <input type="number" min={10} max={1000} value={rateLimitPerMin} disabled aria-label={tx('apiRateLimit')}
                        onChange={(e) => { setRateLimitPerMin(Number(e.target.value)); markChanged(); }}
                        className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                    </div>
                  </div>

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('requireMixedCase')}</p>
                      <p className="text-sm text-gray-600">{tx('passwordsMustIncludeUppercaseAndLowercase')}</p>
                    </div>
                    <Toggle checked={requireMixedCase} onChange={(v) => { setRequireMixedCase(v); markChanged(); }} label={tx('requireMixedCase')} disabled />
                  </div>

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('requireSymbols')}</p>
                      <p className="text-sm text-gray-600">{tx('passwordsMustIncludeAtLeastOne')}</p>
                    </div>
                    <Toggle checked={requireSymbol} onChange={(v) => { setRequireSymbol(v); markChanged(); }} label={tx('requireSymbols')} disabled />
                  </div>
                </div>
              )}

              {/* ═══════════ NOTIFICATIONS ═══════════ */}
              {activeSection === "notifications" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('emailDigest')}</p>
                      <p className="text-sm text-gray-600">{tx('sendPeriodicEmailSummariesToAdmins')}</p>
                    </div>
                    <Toggle checked={emailDigest} onChange={(v) => { setEmailDigest(v); markChanged(); }} label={tx('emailDigest')} />
                  </div>

                  {emailDigest && (
                    <div>
                      <label htmlFor="platform-settings-content-digestfrequency" className="block text-sm font-medium text-gray-700 mb-2">{tx('digestFrequency')}</label>
                      <select id="platform-settings-content-digestfrequency" value={digestFrequency} onChange={(e) => { setDigestFrequency(e.target.value); markChanged(); }}
                        className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                        <option value="daily">{tx('daily')}</option>
                        <option value="weekly">{tx('weekly')}</option>
                        <option value="monthly">{tx('monthly')}</option>
                      </select>
                    </div>
                  )}

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('pushNotifications')}</p>
                      <p className="text-sm text-gray-600">{tx('sendRealTimePushNotificationsTo')}</p>
                    </div>
                    <Toggle checked={pushNotifications} onChange={(v) => { setPushNotifications(v); markChanged(); }} label={tx('pushNotifications')} />
                  </div>

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('smsAlerts')}</p>
                      <p className="text-sm text-gray-600">{tx('sendAlertsToMembersByText')}</p>
                    </div>
                    <Toggle checked={smsAlerts} onChange={(v) => { setSmsAlerts(v); markChanged(); }} label={tx('smsAlerts')} />
                  </div>

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('webhookNotifications')}</p>
                      <p className="text-sm text-gray-600">{tx('forwardEventsToAnExternalWebhook')}</p>
                    </div>
                    <Toggle checked={webhookNotifications} onChange={(v) => { setWebhookNotifications(v); markChanged(); }} label={tx('webhookNotifications')} disabled />
                  </div>
                  {webhookNotifications && (
                    <p className="text-xs text-amber-800">{tx('savedOnlyNoWebhookIsSent')}</p>
                  )}

                  {webhookNotifications && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">{tx('webhookUrl')}</label>
                      <input type="url" value={webhookUrl} disabled aria-label={tx('webhookUrl')} placeholder="https://example.com/webhook"
                        onChange={(e) => { setWebhookUrl(e.target.value); markChanged(); }}
                        className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent" />
                    </div>
                  )}
                </div>
              )}

              {/* ═══════════ INTEGRATIONS ═══════════ */}
              {activeSection === "integrations" && (
                <div className="space-y-4">
                  {dbIntegrations === null && (
                    <div className="p-4 bg-gray-50 rounded-lg">
                      <p className="text-sm text-gray-700">{tx('platformServiceHealthIsUnavailableIn')}</p>
                    </div>
                  )}
                  {dbIntegrations?.map((integ) => (
                    <div key={integ.label} className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                      <div>
                        <p className="font-medium text-gray-900">{integ.label}</p>
                      </div>
                      <Badge className={STATUS_COLORS[integ.status] ?? "bg-gray-100 text-gray-700"}>
                        {code('serviceStatus', integ.status)}
                      </Badge>
                    </div>
                  ))}
                  {featuresEnabled.length > 0 && (
                    <div className="p-4 bg-gray-50 rounded-lg">
                      <p className="text-sm font-medium text-gray-700 mb-2">{tx('enabledFeatures')}</p>
                      <div className="flex flex-wrap gap-2">
                        {featuresEnabled.map(f => (
                          <Badge key={f} variant="outline" className="capitalize">{f}</Badge>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="p-4 bg-blue-50 rounded-lg border border-blue-200">
                    <div className="flex items-start gap-2">
                      <Info size={16} className="text-blue-600 mt-0.5" />
                      <p className="text-sm text-blue-700">{tx('integrationConfigurationIsManagedViaEnvironment')}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* ═══════════ FEATURE FLAGS ═══════════ */}
              {activeSection === "featureFlags" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('voiceGrievanceFiling')}</p>
                      <p className="text-sm text-gray-600">{tx('allowMembersToSubmitGrievancesVia')}</p>
                    </div>
                    <Toggle checked={voiceGrievance} onChange={(v) => { setVoiceGrievance(v); markChanged(); }} label={tx('voiceGrievanceFiling')} />
                  </div>

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('aiClauseAnalysis')}</p>
                      <p className="text-sm text-gray-600">{tx('enableAiPoweredCollectiveAgreementClause')}</p>
                    </div>
                    <Toggle checked={aiClauseAnalysis} onChange={(v) => { setAiClauseAnalysis(v); markChanged(); }} label={tx('aiClauseAnalysis')} />
                  </div>

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('mobileAppAccess')}</p>
                      <p className="text-sm text-gray-600">{tx('allowMembersToAccessThePlatform')}</p>
                    </div>
                    <Toggle checked={mobileAccess} onChange={(v) => { setMobileAccess(v); markChanged(); }} label={tx('mobileAppAccess')} />
                  </div>

                  <div className="flex items-center justify-between p-4 bg-gray-50 rounded-lg">
                    <div>
                      <p className="font-medium text-gray-900">{tx('crossUnionAnalytics')}</p>
                      <p className="text-sm text-gray-600">{tx('enableAggregatedAnalyticsAcrossOrganizations')}<span className="ml-2 inline-flex items-center px-2 py-0.5 bg-yellow-100 text-yellow-700 text-xs font-medium rounded-full">{tx('beta')}</span>
                      </p>
                    </div>
                    <Toggle checked={crossUnionAnalytics} onChange={(v) => { setCrossUnionAnalytics(v); markChanged(); }} label={tx('crossUnionAnalytics')} />
                  </div>
                </div>
              )}

              {/* ═══════════ LOCALIZATION ═══════════ */}
              {activeSection === "localization" && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="platform-settings-content-defaultlanguage" className="block text-sm font-medium text-gray-700 mb-2">{tx('defaultLanguage')}</label>
                    <select id="platform-settings-content-defaultlanguage" value={defaultLanguage} onChange={(e) => { setDefaultLanguage(e.target.value); markChanged(); }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                      <option value="en">{tx('englishEn')}</option>
                      <option value="fr">{tx('frenchFr')}</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="platform-settings-content-dateformat" className="block text-sm font-medium text-gray-700 mb-2">{tx('dateFormat')}</label>
                    <select id="platform-settings-content-dateformat" value={dateFormat} onChange={(e) => { setDateFormat(e.target.value); markChanged(); }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                      <option value="YYYY-MM-DD">{tx('yyyyMmDdIso8601')}</option>
                      <option value="DD/MM/YYYY">{tx('ddMmYyyy')}</option>
                      <option value="MM/DD/YYYY">{tx('mmDdYyyy')}</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="platform-settings-content-currency" className="block text-sm font-medium text-gray-700 mb-2">{tx('currency')}</label>
                    <select id="platform-settings-content-currency" value={currency} onChange={(e) => { setCurrency(e.target.value); markChanged(); }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent">
                      <option value="CAD">{tx('cadCanadianDollar')}</option>
                      <option value="USD">{tx('usdUsDollar')}</option>
                    </select>
                  </div>
                </div>
              )}

              {/* ═══════════ API KEYS ═══════════ */}
              {activeSection === "apiKeys" && (
                <div className="space-y-4">
                  {dbKeys.map((k) => (
                    <div key={k.id} className="p-4 bg-gray-50 rounded-lg">
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-sm font-medium text-gray-700">{k.keyName}</p>
                        <div className="flex items-center gap-2">
                          <Badge className={STATUS_COLORS[k.status] ?? "bg-gray-100 text-gray-700"}>
                            {code('apiKeyStatus', k.status)}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 mb-2">
                        <code className="flex-1 px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-gray-800 font-mono">
                          {revealedKeys[k.id] ? k.keyPrefix + "••••••••" : "••••••••••••••••••••"}
                        </code>
                        <button
                          onClick={() => setRevealedKeys((prev) => ({ ...prev, [k.id]: !prev[k.id] }))}
                          className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
                          aria-label={revealedKeys[k.id] ? tx('hideKey') : tx('revealKey')}
                        >
                          {revealedKeys[k.id] ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                        <button
                          onClick={() => void handleCopyKey(k.id, k.keyPrefix)}
                          className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors"
                          aria-label={tx('copyKeyPrefix')}
                        >
                          {copiedKey === k.id ? <Check size={18} className="text-green-600" /> : <Copy size={18} />}
                        </button>
                      </div>
                      {copyFailed && <p role="alert" className="text-xs text-destructive mb-2">{tx('theKeyPrefixCouldNotBe')}</p>}
                      <div className="flex items-center gap-4 text-xs text-gray-500">
                        <span>{tx('scopesScopes', { scopes: k.scopes.join(', ') })}</span>
                        <span>•</span>
                        <span>{tx('requestcountRequests', { requestCount: k.requestCount.toLocaleString(uiLocale) })}</span>
                      </div>
                    </div>
                  ))}
                  <div className="p-4 bg-amber-50 rounded-lg border border-amber-200">
                    <div className="flex items-start gap-2">
                      <Info size={16} className="text-amber-600 mt-0.5" />
                      <p className="text-sm text-amber-700">{tx('apiKeysAreRotatedViaThe')}</p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </Card>
        </motion.div>
      </div>

      {/* Floating Save Bar */}
      {hasChanges && (
        <motion.div initial={{ y: 100, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="fixed bottom-8 left-1/2 transform -translate-x-1/2 z-50">
          <Card className="px-6 py-4 shadow-xl border-2 border-blue-200 bg-white">
            <div className="flex items-center gap-4">
              <Info size={20} className="text-blue-600" />
              <span className="text-sm font-medium text-gray-900">{tx('youHaveUnsavedChanges')}</span>
              <div className="flex gap-2">
                <button onClick={handleDiscard} className="px-4 py-2 text-gray-700 hover:bg-gray-100 rounded-lg transition-colors">{tx('discard')}</button>
                <button onClick={handleSave} disabled={saving}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2 disabled:opacity-50">
                  {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
                  {saving ? tx('saving') : tx('saveChanges')}
                </button>
              </div>
            </div>
          </Card>
        </motion.div>
      )}
    </div>
  );
}
