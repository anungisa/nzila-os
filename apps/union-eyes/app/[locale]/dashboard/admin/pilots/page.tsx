"use client";

export const dynamic = 'force-dynamic';

import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { MayOpen } from "@/components/dashboard/dashboard-role";
import { envelopeRows, failureLanguage, ScreenFailure, readApiFailure, userFailureText } from '@/lib/client/api-envelope';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import {
  COMMERCIAL_STATE_ORDER,
  type CommercialState,
  buildProposalPackage,
  getRecommendedEconomicsTier,
  nextCommercialState,
  normalizeCommercialState,
  previousCommercialState,
} from '@/lib/pilot/commercialization-wave1';
import { ScrollRegion } from '@/components/ui/scroll-region';
import { useProcedureWords } from '@/components/procedure/controls';

type PilotStatus = 'submitted' | 'review' | 'approved' | 'active' | 'completed' | 'declined';

interface PilotApplicationRecord {
  id: string;
  organizationName: string;
  organizationType: 'local' | 'regional' | 'national';
  contactName: string;
  contactEmail: string;
  contactPhone?: string | null;
  memberCount: number;
  jurisdictions: string[];
  sectors: string[];
  currentSystem?: string | null;
  challenges: string[];
  goals: string[];
  readinessScore?: string | null;
  status: PilotStatus;
  responses?: Record<string, unknown>;
  submittedAt?: string;
  reviewedAt?: string;
  approvedAt?: string;
}

interface TimelineEventRecord {
  at: string;
  type: 'commercial_transition' | 'artifact_version' | 'reference_version' | 'intelligence';
  source: string;
  summary: string;
}

interface ArtifactDiffSummary {
  fromVersionId: string;
  toVersionId: string;
  changedArtifactKeys: string[];
  changedSectionCount: number;
  changedItemCount: number;
}

const STATUS_ORDER: PilotStatus[] = [
  'submitted',
  'review',
  'approved',
  'active',
  'completed',
  'declined',
];

const statusClass: Record<PilotStatus, string> = {
  submitted: 'bg-slate-100 text-slate-700 border-slate-200',
  review: 'bg-blue-100 text-blue-700 border-blue-200',
  approved: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  active: 'bg-violet-100 text-violet-700 border-violet-200',
  completed: 'bg-green-100 text-green-800 border-green-200',
  declined: 'bg-rose-100 text-rose-700 border-rose-200',
};

const ORGANIZATION_TYPE_WORDS: Record<string, [string, string]> = {
  local: ['Local', 'Section locale'],
  regional: ['Regional', 'Régionale'],
  national: ['National', 'Nationale'],
};

const STATUS_WORDS: Record<PilotStatus, [string, string]> = {
  submitted: ['Submitted', 'Reçue'],
  review: ['In review', 'À l’étude'],
  approved: ['Approved', 'Approuvée'],
  active: ['Active', 'En cours'],
  completed: ['Completed', 'Terminée'],
  declined: ['Declined', 'Refusée'],
};

const COMMERCIAL_WORDS: Record<CommercialState, [string, string]> = {
  lead: ['Lead', 'Contact initial'],
  qualified: ['Qualified', 'Demande qualifiée'],
  pilot: ['Pilot', 'Projet pilote'],
  proposal: ['Proposal', 'Proposition'],
  approved: ['Approved', 'Approuvé'],
  contract_sent: ['Contract sent', 'Contrat envoyé'],
  contract_signed: ['Contract signed', 'Contrat signé'],
  invoice_issued: ['Invoice issued', 'Facture émise'],
  pilot_active: ['Pilot active', 'Projet pilote en cours'],
  pilot_complete: ['Pilot complete', 'Projet pilote terminé'],
  subscription_offered: ['Subscription offered', 'Abonnement proposé'],
  subscription_active: ['Subscription active', 'Abonnement en vigueur'],
};

const EVENT_WORDS: Record<TimelineEventRecord['type'], [string, string]> = {
  commercial_transition: ['Commercial state', 'État commercial'],
  artifact_version: ['Documents', 'Documents'],
  reference_version: ['Reference', 'Référence'],
  intelligence: ['Assessment', 'Évaluation'],
};

export default function AdminPilotApplicationsPage() {
  const tx = useTranslations('screens.pilotsPage');
  const words = useProcedureWords();
  const uiLocale = useLocale();
  const params = useParams();
  const locale = (params.locale as string) ?? 'en-CA';
  const [applications, setApplications] = useState<PilotApplicationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [proposalDraft, setProposalDraft] = useState('');
  const [search, setSearch] = useState('');
  const [savingStatusId, setSavingStatusId] = useState<string | null>(null);
  const [savingCommercialId, setSavingCommercialId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineEventRecord[]>([]);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [latestArtifactVersionId, setLatestArtifactVersionId] = useState<string | null>(null);
  const [latestArtifactDiff, setLatestArtifactDiff] = useState<ArtifactDiffSummary | null>(null);
  const [operationalRefresh, setOperationalRefresh] = useState(0);
  const [acceptance, setAcceptance] = useState({
    acceptedByName: '',
    acceptedByRole: '',
    channel: 'countersigned_document',
    evidenceReference: '',
  });

  const selected = useMemo(
    () => applications.find((app) => app.id === selectedId) ?? null,
    [applications, selectedId],
  );

  const filtered = useMemo(() => {
    if (!search.trim()) return applications;
    const q = search.trim().toLowerCase();
    return applications.filter((app) =>
      [app.organizationName, app.contactName, app.contactEmail, app.status]
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [applications, search]);

  const counts = useMemo(() => {
    const base: Record<PilotStatus, number> = {
      submitted: 0,
      review: 0,
      approved: 0,
      active: 0,
      completed: 0,
      declined: 0,
    };
    for (const app of applications) base[app.status] += 1;
    return base;
  }, [applications]);

  async function loadApplications() {
    setLoading(true);
    setLoadFailure(null);
    try {
      const response = await fetch('/api/pilot/apply', { cache: 'no-store' });
      if (!response.ok) {
        throw await readApiFailure(response, tx('failedToLoadPilotApplications'));
      }
      // The collection route is a CRUD list: { success, data: { data: rows, pagination } }. A body that is not that is an error, never an empty queue.
      const rows = (envelopeRows(await response.json()) as PilotApplicationRecord[]).sort((a, b) => {
        const left = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
        const right = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
        return right - left;
      });
      setApplications(rows);
      if (!selectedId && rows[0]) {
        setSelectedId(rows[0].id);
      }
    } catch (error) {
      setLoadFailure(userFailureText(error, tx('pilotApplicationsCouldNotBeLoaded'), failureLanguage(locale)));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadApplications();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selected) {
      const responses = (selected.responses ?? {}) as Record<string, unknown>;
      const commercialState = normalizeCommercialState(responses.commercialState);
      const championScore = typeof responses.championScore === 'number' ? responses.championScore : undefined;
      const activityScore = typeof responses.activityScore === 'number' ? responses.activityScore : undefined;
      setProposalDraft(
        buildProposalPackage(
          {
            id: selected.id,
            organizationName: selected.organizationName,
            organizationType: selected.organizationType,
            contactName: selected.contactName,
            contactEmail: selected.contactEmail,
            memberCount: selected.memberCount,
            jurisdictions: selected.jurisdictions,
            sectors: selected.sectors,
            currentSystem: selected.currentSystem,
            challenges: selected.challenges,
            goals: selected.goals,
            readinessScore: selected.readinessScore,
          },
          { commercialState, championScore, activityScore },
        ).markdown,
      );
    } else {
      setProposalDraft('');
    }
  }, [selected]);

  useEffect(() => {
    const pilotId = selected?.id;
    if (!pilotId) {
      setTimeline([]);
      setLatestArtifactVersionId(null);
      setLatestArtifactDiff(null);
      return;
    }

    async function loadOperationalPanel() {
      setTimelineLoading(true);
      try {
        const [timelineResponse, artifactResponse] = await Promise.all([
          fetch(`/api/pilot/apply/${pilotId}/commercialization-timeline`, { cache: 'no-store' }),
          fetch(`/api/pilot/apply/${pilotId}/artifacts`, { cache: 'no-store' }),
        ]);

        if (timelineResponse.ok) {
          const timelinePayload = (await timelineResponse.json()) as { data?: { events?: TimelineEventRecord[] } };
          const events = timelinePayload.data?.events;
          setTimeline(Array.isArray(events) ? events : []);
        } else {
          setTimeline([]);
        }

        if (artifactResponse.ok) {
          const artifactPayload = (await artifactResponse.json()) as { data?: { latestVersionId?: unknown; latestDiff?: ArtifactDiffSummary | null } };
          const latestVersionId = artifactPayload.data?.latestVersionId;
          setLatestArtifactVersionId(typeof latestVersionId === 'string' ? latestVersionId : null);
          const latestDiff = artifactPayload.data?.latestDiff;
          setLatestArtifactDiff(latestDiff && typeof latestDiff === 'object' ? latestDiff : null);
        } else {
          setLatestArtifactVersionId(null);
          setLatestArtifactDiff(null);
        }
      } catch {
        setTimeline([]);
        setLatestArtifactVersionId(null);
        setLatestArtifactDiff(null);
      } finally {
        setTimelineLoading(false);
      }
    }

    loadOperationalPanel();
  }, [selected?.id, operationalRefresh]);

  const selectedCommercialState: CommercialState = normalizeCommercialState(selected?.responses?.commercialState);

  const selectedProposal = useMemo(() => {
    if (!selected) return null;
    const responses = (selected.responses ?? {}) as Record<string, unknown>;
    const commercialState = normalizeCommercialState(responses.commercialState);
    const championScore = typeof responses.championScore === 'number' ? responses.championScore : undefined;
    const activityScore = typeof responses.activityScore === 'number' ? responses.activityScore : undefined;

    return buildProposalPackage(
      {
        id: selected.id,
        organizationName: selected.organizationName,
        organizationType: selected.organizationType,
        contactName: selected.contactName,
        contactEmail: selected.contactEmail,
        memberCount: selected.memberCount,
        jurisdictions: selected.jurisdictions,
        sectors: selected.sectors,
        currentSystem: selected.currentSystem,
        challenges: selected.challenges,
        goals: selected.goals,
        readinessScore: selected.readinessScore,
      },
      { commercialState, championScore, activityScore },
    );
  }, [selected]);

  async function updateStatus(id: string, nextStatus: PilotStatus) {
    setSavingStatusId(id);
    try {
      const nowIso = new Date().toISOString();
      const body: Record<string, string> = { status: nextStatus };
      if (nextStatus === 'review') body.reviewedAt = nowIso;
      if (nextStatus === 'approved') body.approvedAt = nowIso;

      const response = await fetch(`/api/pilot/apply/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw await readApiFailure(response, tx('unableToUpdateStatus'));
      }

      setApplications((prev) => prev.map((app) => (app.id === id ? { ...app, ...body } : app)));
      setOperationalRefresh((value) => value + 1);
      toast.success(tx('pilotApplicationMovedToNextstatus', { nextStatus: words(...STATUS_WORDS[nextStatus]) }));
    } catch (error) {
      toast.error(userFailureText(error, tx('unableToUpdateStatus'), failureLanguage(locale)));
    } finally {
      setSavingStatusId(null);
    }
  }

  async function copyProposal() {
    try {
      await navigator.clipboard.writeText(proposalDraft);
      toast.success(tx('proposalDraftCopiedToClipboard'));
    } catch {
      toast.error(tx('unableToCopyProposalDraft'));
    }
  }

  async function downloadProposalPackage() {
    if (!selected) return;
    try {
      const response = await fetch(`/api/pilot/apply/${selected.id}/proposal`, { cache: 'no-store' });
      if (!response.ok) {
        throw await readApiFailure(response, tx('unableToDownloadProposalPackage'));
      }
      const payload = (await response.json()) as { data?: { markdown?: string } };
      const markdown = payload.data?.markdown;
      if (!markdown) throw new ScreenFailure(tx('proposalPayloadWasEmpty'));
      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = `pilot-proposal-${selected.organizationName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(href);
      toast.success(tx('proposalPackageDownloaded'));
    } catch (error) {
      toast.error(userFailureText(error, tx('unableToDownloadProposalPackage'), failureLanguage(locale)));
    }
  }

  async function downloadPilotPackageExport() {
    if (!selected) return;
    try {
      const response = await fetch(`/api/pilot/apply/${selected.id}/package-export`, { cache: 'no-store' });
      if (!response.ok) {
        throw await readApiFailure(response, tx('unableToExportPilotPackage'));
      }
      const payload = (await response.json()) as { data?: { bundleMarkdown?: string; fileName?: string } };
      const markdown = payload.data?.bundleMarkdown;
      const fileName = payload.data?.fileName ?? 'pilot-package-export.md';
      if (!markdown) throw new ScreenFailure(tx('exportPayloadWasEmpty'));

      const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(href);
      toast.success(tx('pilotPackageExportDownloaded'));
    } catch (error) {
      toast.error(userFailureText(error, tx('unableToExportPilotPackage'), failureLanguage(locale)));
    }
  }

  async function updateCommercialState(next: CommercialState) {
    if (!selected) return;
    setSavingCommercialId(selected.id);
    try {
      const response = await fetch(`/api/pilot/apply/${selected.id}/commercial-transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetState: next,
          source: 'admin-ui',
          ...(next === 'contract_signed' ? { counterpartAcceptance: acceptance } : {}),
        }),
      });

      if (!response.ok) {
        throw await readApiFailure(response, tx('unableToUpdateCommercialState'));
      }

      await loadApplications();
      setOperationalRefresh((value) => value + 1);
      toast.success(tx('commercialStateMovedToNext', { next: words(...COMMERCIAL_WORDS[next]) }));
    } catch (error) {
      toast.error(userFailureText(error, tx('unableToUpdateCommercialState'), failureLanguage(locale)));
    } finally {
      setSavingCommercialId(null);
    }
  }

  // Reference-template application intentionally removed from the operational
  // package. Customer-specific pilot fixtures live in @nzila/union-eyes-demo.

  return (
    <div className="container mx-auto p-6 space-y-6">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">{tx('pilotApplications')}</h1>
        <p className="text-muted-foreground">{tx('reviewApplicationsAdvancePilotStagesAnd')}</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        {STATUS_ORDER.map((status) => (
          <Card key={status}>
            <CardContent className="pt-4">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{words(...STATUS_WORDS[status])}</p>
              <p className="text-2xl font-semibold">{counts[status]}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-5">
          <CardHeader className="space-y-3">
            <CardTitle>{tx('queue')}</CardTitle>
            <Input aria-label={tx('searchOrganizationContactEmailStatus')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tx('searchOrganizationContactEmailStatus')}
            />
          </CardHeader>
          <CardContent className="space-y-3">
            {loading ? (
              <p className="text-sm text-muted-foreground">{tx('loadingPilotApplications')}</p>
            ) : loadFailure ? (
              <p role="alert" className="text-sm text-destructive">{loadFailure}</p>
            ) : filtered.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tx('noPilotApplicationsFound')}</p>
            ) : (
              filtered.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => setSelectedId(app.id)}
                  className={`w-full text-left rounded-lg border p-3 transition ${
                    selectedId === app.id ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/30'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{app.organizationName}</p>
                      <p className="text-xs text-muted-foreground">{app.contactName} · {app.contactEmail}</p>
                    </div>
                    <Badge className={statusClass[app.status]}>{words(...STATUS_WORDS[app.status])}</Badge>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {tx('membercountMembersReadinessA', { memberCount: app.memberCount, a: app.readinessScore ?? tx('nA') })}
                  </p>
                </button>
              ))
            )}
            <Button variant="outline" onClick={loadApplications} className="w-full">{tx('refreshQueue')}</Button>
          </CardContent>
        </Card>

        <div className="lg:col-span-7 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{tx('applicationReview')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {!selected ? (
                <p className="text-sm text-muted-foreground">{tx('selectAnApplicationToReview')}</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-muted-foreground">{tx('organization')}</p>
                      <p className="font-medium">{selected.organizationName}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{tx('type')}</p>
                      <p className="font-medium">{ORGANIZATION_TYPE_WORDS[selected.organizationType] ? words(...ORGANIZATION_TYPE_WORDS[selected.organizationType]) : selected.organizationType}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{tx('contact')}</p>
                      <p className="font-medium">{selected.contactName}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{tx('email')}</p>
                      <p className="font-medium">{selected.contactEmail}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{tx('memberCount')}</p>
                      <p className="font-medium">{selected.memberCount}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{tx('readinessScore')}</p>
                      <p className="font-medium">{selected.readinessScore ?? tx('nA')}</p>
                    </div>
                  </div>

                  <div className="text-sm">
                    <p className="text-muted-foreground">{tx('challenges')}</p>
                    <p>{selected.challenges.join(', ') || tx('nA')}</p>
                  </div>

                  <div className="text-sm">
                    <p className="text-muted-foreground">{tx('goals')}</p>
                    <p>{selected.goals.join(', ') || tx('nA')}</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-muted-foreground">{tx('recommendedPilotTier')}</p>
                      <p className="font-medium">{getRecommendedEconomicsTier(selected.memberCount).label}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{tx('targetPriceBand')}</p>
                      <p className="font-medium">{getRecommendedEconomicsTier(selected.memberCount).targetPriceRange}</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">{tx('commercialStateMachine')}</p>
                    <div className="flex flex-wrap gap-2">
                      {COMMERCIAL_STATE_ORDER.map((state) => (
                        <Badge
                          key={state}
                          className={selectedCommercialState === state ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}
                        >
                          {words(...COMMERCIAL_WORDS[state])}
                        </Badge>
                      ))}
                    </div>
                    {nextCommercialState(selectedCommercialState) === 'contract_signed' && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        <p className="md:col-span-2 text-sm text-muted-foreground">{tx('recordingTheContractAsSignedRequires')}</p>
                        <Input
                          aria-label={tx('acceptedByName')}
                          placeholder={tx('acceptedByName')}
                          value={acceptance.acceptedByName}
                          onChange={(event) => setAcceptance({ ...acceptance, acceptedByName: event.target.value })}
                        />
                        <Input
                          aria-label={tx('roleOfThePersonWhoAccepted')}
                          placeholder={tx('theirRole')}
                          value={acceptance.acceptedByRole}
                          onChange={(event) => setAcceptance({ ...acceptance, acceptedByRole: event.target.value })}
                        />
                        <select
                          aria-label={tx('howTheContractWasAccepted')}
                          className="h-9 rounded-md border bg-background px-2 text-sm"
                          value={acceptance.channel}
                          onChange={(event) => setAcceptance({ ...acceptance, channel: event.target.value })}
                        >
                          <option value="countersigned_document">{tx('countersignedDocument')}</option>
                          <option value="e_signature_provider">{tx('eSignatureProvider')}</option>
                          <option value="written_confirmation">{tx('writtenConfirmation')}</option>
                        </select>
                        <Input
                          aria-label={tx('evidenceReference')}
                          placeholder={tx('evidenceReferenceDocumentOrEnvelopeId')}
                          value={acceptance.evidenceReference}
                          onChange={(event) => setAcceptance({ ...acceptance, evidenceReference: event.target.value })}
                        />
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!selected || savingCommercialId === selected.id}
                        onClick={() => updateCommercialState(previousCommercialState(selectedCommercialState))}
                      >{tx('moveBackward')}</Button>
                      <Button
                        size="sm"
                        disabled={!selected || savingCommercialId === selected.id}
                        onClick={() => updateCommercialState(nextCommercialState(selectedCommercialState))}
                      >{tx('moveForward')}</Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                    <Card>
                      <CardContent className="pt-4">
                        <p className="text-xs text-muted-foreground">{tx('commercialState')}</p>
                        <p className="font-medium">{words(...COMMERCIAL_WORDS[selectedCommercialState])}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-4">
                        <p className="text-xs text-muted-foreground">{tx('opportunityTier')}</p>
                        <p className="font-medium">{tx('tierA', { a: selectedProposal?.qualificationScores.opportunityTier ?? tx('nA') })}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-4">
                        <p className="text-xs text-muted-foreground">{tx('latestArtifactVersion')}</p>
                        <p className="font-medium text-xs">{latestArtifactVersionId ?? tx('notPersistedYet')}</p>
                      </CardContent>
                    </Card>
                  </div>

                  {latestArtifactDiff && (
                    <div className="rounded-md border p-3 text-xs text-muted-foreground space-y-1">
                      <p>{tx('artifactDiffFromversionidToToversionid', { fromVersionId: latestArtifactDiff.fromVersionId, toVersionId: latestArtifactDiff.toVersionId })}
                      </p>
                      <p>{tx('changedArtifactsNone', { none: latestArtifactDiff.changedArtifactKeys.join(', ') || tx('none') })}
                      </p>
                      <p>{tx('changedSectionsChangedsectioncountChangedItemsChangeditemcount', { changedSectionCount: latestArtifactDiff.changedSectionCount, changedItemCount: latestArtifactDiff.changedItemCount })}
                      </p>
                    </div>
                  )}

                  {selectedProposal && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('opportunity')}</p>
                            <p className="text-xl font-semibold">
                              {selectedProposal.qualificationScores.overallOpportunityScore}
                              <span className="ml-2 text-sm text-muted-foreground">{tx('tierOpportunitytier', { opportunityTier: selectedProposal.qualificationScores.opportunityTier ?? '' })}</span>
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('pilotFit')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.qualificationScores.pilotFitScore}</p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('pilotRevenue')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.qualificationScores.pilotRevenueScore}</p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('pilotReadiness')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.qualificationScores.pilotReadinessScore}</p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('strategicValue')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.qualificationScores.pilotStrategicValueScore}</p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('pilotRisk')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.qualificationScores.pilotRiskScore}</p>
                          </CardContent>
                        </Card>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('adoption')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.signals.adoptionScore}</p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('activity')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.signals.activityScore}</p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('champion')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.signals.championScore}</p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground">{tx('risk')}</p>
                            <p className="text-xl font-semibold">{selectedProposal.signals.riskScore}</p>
                          </CardContent>
                        </Card>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {STATUS_ORDER.map((status) => (
                      <Button
                        key={status}
                        size="sm"
                        variant={selected.status === status ? 'default' : 'outline'}
                        onClick={() => updateStatus(selected.id, status)}
                        disabled={savingStatusId === selected.id || selected.status === status}
                      >
                        {words(...STATUS_WORDS[status])}
                      </Button>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{tx('proposalDraftGenerator')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Textarea aria-label={tx('selectAnApplicationToGenerateA')}
                value={proposalDraft}
                onChange={(event) => setProposalDraft(event.target.value)}
                className="min-h-[260px] font-mono text-xs"
                placeholder={tx('selectAnApplicationToGenerateA')}
              />
              <div className="flex flex-wrap gap-2">
                <Button onClick={copyProposal} disabled={!proposalDraft}>{tx('copyDraft')}</Button>
                <Button
                  variant="outline"
                  onClick={() => selectedProposal && setProposalDraft(selectedProposal.markdown)}
                  disabled={!selected}
                >{tx('regenerateDraft')}</Button>
                <Button variant="outline" onClick={downloadProposalPackage} disabled={!selected}>{tx('downloadPackage')}</Button>
                <Button variant="outline" onClick={downloadPilotPackageExport} disabled={!selected}>{tx('exportPilotPackage')}</Button>
                <MayOpen page="/dashboard/billing-admin">
                  <Button
                    variant="outline"
                    onClick={() => window.location.assign(`/${locale}/dashboard/billing-admin`)}
                  >{tx('initiateConversionHandoff')}</Button>
                </MayOpen>
              </div>
              <p className="text-xs text-muted-foreground">{tx('useThisDraftAsThePilot')}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{tx('commercializationTimeline')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {timelineLoading ? (
                <p className="text-sm text-muted-foreground">{tx('loadingTimeline')}</p>
              ) : timeline.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tx('noTimelineEventsRecordedYet')}</p>
              ) : (
                <ScrollRegion className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {timeline.slice(0, 30).map((event, idx) => (
                    <div key={`${event.at}-${event.type}-${idx}`} className="rounded-md border p-2">
                      <p className="text-xs text-muted-foreground">
                        {new Date(event.at).toLocaleString(uiLocale)} · {EVENT_WORDS[event.type] ? words(...EVENT_WORDS[event.type]) : event.type} · {event.source}
                      </p>
                      <p className="text-sm">{event.summary}</p>
                    </div>
                  ))}
                </ScrollRegion>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
