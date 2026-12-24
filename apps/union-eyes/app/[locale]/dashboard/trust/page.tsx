/**
 * Trust Dashboard Page
 * 
 * Purpose: Transparency dashboard showing system integrity
 * Audience: CIOs, risk officers, union leadership, skeptical stakeholders
 * 
 * Shows:
 * - Immutability enforcement status
 * - RLS org isolation
 * - FSM validation
 * - Governance structure
 * - Audit log metrics
 * 
 * Exportable as PDF for investor/partnership discussions
 */

export const dynamic = 'force-dynamic';

import * as React from 'react';
import { getTrustMetrics } from '@/lib/trust/system-metrics';
import { formatTableList } from '@/lib/trust/format';
import { formatDay } from '@/lib/client/day';
import type { TrustMetricDetail } from '@/types/marketing';
import { requireOrganizationScope } from '@/lib/page-data/organization-scope';
import { getLocale, getTranslations } from 'next-intl/server';
import { SystemStatusGrid } from '@/components/marketing/system-status-badge';
import { HumanCenteredCallout, TransparencyCallout } from '@/components/marketing/human-centered-callout';
import { Shield, Lock, GitBranch, Scale, FileText } from 'lucide-react';
import { titled } from "@/lib/page-title";

export const generateMetadata = titled("trust");

export default async function TrustPage() {
  // The audit figures are the organization's own, read in its context.
  const { organizationId } = await requireOrganizationScope();
  const metrics = await getTrustMetrics(organizationId);
  const t = await getTranslations('trust');
  // Dates and numbers are read in the reader's language: the server's own default locale is not it.
  const locale = await getLocale();
  const reading = (metric: TrustMetricDetail) => t(`reading.${metric.reading.key}`, metric.reading.values);
  // The words a measurement carries in place of a figure or a name.
  const WORDS: Record<string, string> = { Unknown: t('unknown'), None: t('none'), active: t('active'), inactive: t('inactive') };
  const worded = (value: string) => WORDS[value] ?? value;
  const tables = (names: readonly string[]) => formatTableList(names, 12, { none: t('noneReported'), more: (count) => t('andMore', { count }) });
  const systemStatus = await getTranslations('screens.systemStatusBadge');

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Header */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div>
            <h1 className="text-3xl font-bold text-slate-900 mb-2">
              {t("title")}
            </h1>
            <p className="text-slate-600">
              {t("subtitle")}
            </p>
          </div>
          <div className="mt-4 flex items-center gap-2 text-sm text-slate-500">
            <span>{t("lastUpdated")}</span>
            <span className="font-medium text-slate-700">
              {metrics.lastUpdated.toLocaleString(locale, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </span>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {/* Philosophy Callout */}
        <TransparencyCallout />

        {/* Overview Stats */}
        <div className="mt-8 grid grid-cols-1 md:grid-cols-5 gap-4">
          <StatCard
            icon={<Lock className="h-5 w-5" />}
            label={t("statImmutability")}
            value={systemStatus(metrics.immutability.status)}
            status={metrics.immutability.status}
          />
          <StatCard
            icon={<Shield className="h-5 w-5" />}
            label={t("statRLS")}
            value={worded(metrics.rlsEnforcement.orgIsolation)}
            status={metrics.rlsEnforcement.status}
          />
          <StatCard
            icon={<GitBranch className="h-5 w-5" />}
            label={t("statFSM")}
            value={`${metrics.fsmValidation.complianceRate}%`}
            status={metrics.fsmValidation.status}
          />
          <StatCard
            icon={<Scale className="h-5 w-5" />}
            label={t("statGovernance")}
            value={metrics.governance.goldenShareActive ? t("yes") : t("no")}
            status={metrics.governance.status}
          />
          <StatCard
            icon={<FileText className="h-5 w-5" />}
            label={t("statAuditEvents")}
            value={metrics.auditLog.eventsLogged.toLocaleString(locale)}
            status={metrics.auditLog.status}
          />
        </div>

        {/* Detailed System Status */}
        <div className="mt-12">
          <h2 className="text-2xl font-bold text-slate-900 mb-6">
            {t("systemSafeguards")}
          </h2>
          <SystemStatusGrid
            systems={[
              {
                system: t("immutabilityTitle"),
                status: metrics.immutability.status,
                description: reading(metrics.immutability),
                lastCheck: metrics.immutability.lastCheck,
                metadata: [
                  {
                    label: t("triggersActive"),
                    value: metrics.immutability.triggersActive ? t("yes") : t("no"),
                  },
                  {
                    label: t("tablesProtected"),
                    value: metrics.immutability.tablesProtected.length,
                  },
                  {
                    label: t("violationsBlocked"),
                    // Nothing records a refused modification: the figure is not measured, so none is shown.
                    value: metrics.immutability.violationAttempts ?? '—',
                  },
                  {
                    label: t("lastAudit"),
                    value: metrics.immutability.lastAudit.toLocaleDateString(locale),
                  },
                ],
                auditUrl: '#immutability',
              },
              {
                system: t("rlsTitle"),
                status: metrics.rlsEnforcement.status,
                description: reading(metrics.rlsEnforcement),
                lastCheck: metrics.rlsEnforcement.lastCheck,
                metadata: [
                  {
                    label: t("policiesActive"),
                    value: metrics.rlsEnforcement.policiesActive,
                  },
                  {
                    label: t("orgIsolation"),
                    value: worded(metrics.rlsEnforcement.orgIsolation),
                  },
                  {
                    label: t("tablesProtected"),
                    value: metrics.rlsEnforcement.tablesProtected.length,
                  },
                  {
                    label: t("lastCheck"),
                    value: metrics.rlsEnforcement.lastPolicyCheck.toLocaleDateString(locale),
                  },
                ],
                auditUrl: '#rls',
              },
              {
                system: t("fsmTitle"),
                status: metrics.fsmValidation.status,
                description: reading(metrics.fsmValidation),
                lastCheck: metrics.fsmValidation.lastCheck,
                metadata: [
                  {
                    label: t("complianceRate"),
                    value: `${metrics.fsmValidation.complianceRate}%`,
                  },
                  {
                    label: t("invalidTransitionsBlocked"),
                    value: metrics.fsmValidation.invalidTransitionsBlocked,
                  },
                  {
                    label: t("lastValidation"),
                    value: metrics.fsmValidation.lastValidation.toLocaleDateString(locale),
                  },
                ],
                auditUrl: '#fsm',
              },
              {
                system: t("governanceTitle"),
                status: metrics.governance.status,
                description: reading(metrics.governance),
                lastCheck: metrics.governance.lastCheck,
                metadata: [
                  {
                    label: t("goldenShare"),
                    value: metrics.governance.goldenShareActive ? t("yes") : t("no"),
                  },
                  {
                    label: t("shareHolder"),
                    value: worded(metrics.governance.goldenShareHolder),
                  },
                  {
                    label: t("reservedMatters"),
                    value: worded(metrics.governance.reservedMattersProtection),
                  },
                ],
                auditUrl: '#governance',
              },
            ]}
          />
        </div>

        {/* Audit Log Section */}
        <div className="mt-12">
          <h2 className="text-2xl font-bold text-slate-900 mb-6">{t("auditTrail")}</h2>
          <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-sm">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <p className="text-sm text-slate-600 mb-2">{t("eventsLogged")}</p>
                <p className="text-3xl font-bold text-slate-900">
                  {metrics.auditLog.eventsLogged.toLocaleString(locale)}
                </p>
              </div>
              <div>
                <p className="text-sm text-slate-600 mb-2">{t("retentionPolicy")}</p>
                <p className="text-3xl font-bold text-slate-900">
                  {t('years', { count: Number.parseInt(metrics.auditLog.retentionPolicy, 10) })}
                </p>
              </div>
            </div>
            <p className="mt-6 text-sm text-slate-600">
              {t("auditLogDescription")}
            </p>
          </div>
        </div>

        {/* Technical Details */}
        <div className="mt-12">
          <h2 className="text-2xl font-bold text-slate-900 mb-6">
            {t("technicalImplementation")}
          </h2>
          <div className="bg-white border border-slate-200 rounded-lg p-6 shadow-sm">
            <div className="space-y-6">
              <Section
                id="immutability"
                title={t("immutabilityDescription")}
                description={t("immutabilityDetails")}
              >
                <ul className="list-disc list-inside text-sm text-slate-700 space-y-1">
                  <li>{t("updateTriggers")}</li>
                  <li>{t("deleteTriggers")}</li>
                  <li>{t("appliedTo")} {tables(metrics.immutability.tablesProtected)}</li>
                  <li>{t("verified")} {metrics.immutability.lastAudit.toLocaleDateString(locale)}</li>
                </ul>
              </Section>

              <Section
                id="rls"
                title={t("rlsDescription")}
                description={t("rlsDetails")}
              >
                <ul className="list-disc list-inside text-sm text-slate-700 space-y-1">
                  <li>{t("activePolicies")} {metrics.rlsEnforcement.policiesActive}</li>
                  <li>{t("orgIsolation")}: {worded(metrics.rlsEnforcement.orgIsolation)}</li>
                  <li>{t("tablesProtected")}: {tables(metrics.rlsEnforcement.tablesProtected)}</li>
                </ul>
              </Section>

              <Section
                id="fsm"
                title={t("fsmDescription")}
                description={t("fsmDetails")}
              >
                <ul className="list-disc list-inside text-sm text-slate-700 space-y-1">
                  <li>{t("complianceRate")}: {metrics.fsmValidation.complianceRate}%</li>
                  <li>{t("blockedTransitions")} {metrics.fsmValidation.invalidTransitionsBlocked}</li>
                  <li>{t("roleBasedValidation")}</li>
                  <li>{t("slaEnforcement")}</li>
                </ul>
              </Section>

              <Section
                id="governance"
                title={t("governanceDescription")}
                description={t("governanceDetails")}
              >
                <ul className="list-disc list-inside text-sm text-slate-700 space-y-1">
                  <li>
                    {t("goldenShareHolder")} {worded(metrics.governance.goldenShareHolder)}
                  </li>
                  <li>
                    {t("reservedMattersProtection")} {worded(metrics.governance.reservedMattersProtection)}
                  </li>
                  {metrics.governance.lastElectionDate && (
                    <li>
                      {t("lastElection")} {formatDay(metrics.governance.lastElectionDate, locale, 'numeric')}
                    </li>
                  )}
                  <li>{t("classVotingRights")}</li>
                </ul>
              </Section>
            </div>
          </div>
        </div>

        {/* Footer Message */}
        <div className="mt-12">
          <HumanCenteredCallout
            variant="trust"
            title={t("securityQuestion")}
            description={t("securityDescriptionContact")}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Helper Components
 */
interface StatCardProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  status: string;
}

function StatCard({ icon, label, value, status }: StatCardProps) {
  const statusColor =
    status === 'active'
      ? 'text-emerald-600 bg-emerald-50'
      : status === 'degraded'
      ? 'text-amber-600 bg-amber-50'
      : 'text-slate-600 bg-slate-50';

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 shadow-sm">
      <div className={`inline-flex p-2 rounded-lg ${statusColor} mb-2`}>
        {icon}
      </div>
      <p className="text-xs text-slate-600 mb-1">{label}</p>
      <p className="text-lg font-bold text-slate-900">{value}</p>
    </div>
  );
}

interface SectionProps {
  id: string;
  title: string;
  description: string;
  children: React.ReactNode;
}

function Section({ id, title, description, children }: SectionProps) {
  return (
    <div id={id} className="scroll-mt-20">
      <h3 className="text-lg font-semibold text-slate-900 mb-2">{title}</h3>
      <p className="text-sm text-slate-600 mb-3">{description}</p>
      {children}
    </div>
  );
}
