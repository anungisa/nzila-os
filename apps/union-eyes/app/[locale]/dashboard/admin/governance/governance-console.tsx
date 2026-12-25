"use client";


import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  ShieldCheck,
  Landmark,
  Gavel,
  FileCheck2,
  Users,
  Sparkles,
  CalendarClock,
  RefreshCw,
  AlertTriangle,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";

interface GovernanceEvent {
  id: string;
  title: string;
  eventDate: string;
}

interface ReservedMatterVote {
  id: string;
  title: string;
  matterType: string;
  votingDeadline?: string;
}

interface MissionAudit {
  id: string;
  auditYear: number;
  auditorFirm: string;
  overallPass: boolean;
}

interface GoldenShareStatus {
  share?: {
    certificateNumber: string;
  };
  sunsetProgress?: {
    consecutiveYears: number;
    requiredYears: number;
    percentComplete: number;
  };
}

interface GovernanceDashboard {
  goldenShare: GoldenShareStatus | null;
  recentVotes: ReservedMatterVote[];
  pendingVotes: ReservedMatterVote[];
  recentAudits: MissionAudit[];
  recentEvents: GovernanceEvent[];
  stats: {
    totalVotes: number;
    votesApproved: number;
    votesVetoed: number;
    auditsPassed: number;
    auditsFailed: number;
  };
}

const jsonSafeParse = (value: string) => {
  try {
    return { ok: true, data: JSON.parse(value) } as const;
  } catch (error) {
    return { ok: false, error: error as Error } as const;
  }
};

/** The matter types a class-B vote is recorded with, and the message that names each. */
const MATTER_TYPE_KEYS: Record<string, string> = {
  mission_change: 'missionChange', sale_control: 'saleControl', data_governance: 'dataGovernance', major_contract: 'majorContract',
};

export default function GovernanceConsole() {
  const tx = useTranslations('screens.governanceConsole');
  const [dashboard, setDashboard] = useState<GovernanceDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  const [shareForm, setShareForm] = useState({
    certificateNumber: "",
    issueDate: "",
    councilMembersJson: "",
  });
  const [reservedMatterForm, setReservedMatterForm] = useState({
    matterType: "mission_change",
    title: "",
    description: "",
    proposedBy: "",
    votingDeadline: "",
    classATotalVotes: "",
    matterDetailsJson: "{}",
  });
  const [classAVoteForm, setClassAVoteForm] = useState({
    voteId: "",
    votesFor: "",
    votesAgainst: "",
    abstain: "",
  });
  const [classBVoteForm, setClassBVoteForm] = useState({
    voteId: "",
    vote: "approve",
    voteRationale: "",
  });
  const [auditForm, setAuditForm] = useState({
    auditYear: "",
    auditPeriodStart: "",
    auditPeriodEnd: "",
    auditorFirm: "",
    auditorName: "",
    auditDate: "",
    unionRevenuePercent: "",
    memberSatisfactionPercent: "",
    dataViolations: "0",
    auditorOpinion: "",
  });
  const [electionForm, setElectionForm] = useState({
    electionYear: "",
    electionDate: "",
    positionsAvailable: "",
    candidatesJson: "[]",
    winnersJson: "[]",
    totalVotes: "",
    participationRate: "",
  });

  const fetchDashboard = useCallback(async () => {
    try {
      setLoading(true);
      const response = await fetch("/api/governance/dashboard");
      if (!response.ok) throw new Error("Failed to load governance dashboard");
      const body = (await response.json()) as { data?: GovernanceDashboard };
      if (!body.data) throw new Error("Unexpected governance dashboard response");
      setDashboard(body.data);
    } catch (_error) {
toast.error(tx('unableToLoadGovernanceDashboard'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  const shareExists = Boolean(dashboard?.goldenShare?.share);

  const stats = useMemo(
    () => [
      {
        label: tx('reservedMatters'),
        value: dashboard?.stats?.totalVotes ?? 0,
        icon: <Gavel className="h-5 w-5" />,
      },
      {
        label: tx('approved'),
        value: dashboard?.stats?.votesApproved ?? 0,
        icon: <ShieldCheck className="h-5 w-5" />,
      },
      {
        label: tx('vetoed'),
        value: dashboard?.stats?.votesVetoed ?? 0,
        icon: <AlertTriangle className="h-5 w-5" />,
      },
      {
        label: tx('auditsPassed'),
        value: dashboard?.stats?.auditsPassed ?? 0,
        icon: <FileCheck2 className="h-5 w-5" />,
      },
    ],
    [dashboard, tx]
  );

  const submitGoldenShare = async () => {
    const parsedMembers = jsonSafeParse(shareForm.councilMembersJson);
    if (!parsedMembers.ok) {
      toast.error(tx('councilMembersJsonIsInvalid'));
      return;
    }

    try {
      const response = await fetch("/api/governance/golden-share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          certificateNumber: shareForm.certificateNumber,
          issueDate: shareForm.issueDate,
          councilMembers: parsedMembers.data,
        }),
      });

      if (!response.ok) throw new Error("Failed to issue golden share");
      toast.success(tx('goldenShareIssued'));
      setShareForm({ certificateNumber: "", issueDate: "", councilMembersJson: "" });
      fetchDashboard();
    } catch (_error) {
toast.error(tx('unableToIssueGoldenShare'));
    }
  };

  const submitReservedMatter = async () => {
    const parsedDetails = jsonSafeParse(reservedMatterForm.matterDetailsJson);
    if (!parsedDetails.ok) {
      toast.error(tx('matterDetailsJsonIsInvalid'));
      return;
    }
    if (!reservedMatterForm.votingDeadline) {
      toast.error(tx('aVotingDeadlineIsRequired'));
      return;
    }

    try {
      const response = await fetch("/api/governance/reserved-matters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          matterType: reservedMatterForm.matterType,
          title: reservedMatterForm.title,
          description: reservedMatterForm.description,
          proposedBy: reservedMatterForm.proposedBy,
          votingDeadline: reservedMatterForm.votingDeadline,
          classATotalVotes: Number(reservedMatterForm.classATotalVotes),
          matterDetails: parsedDetails.data,
        }),
      });

      if (!response.ok) throw new Error("Failed to create reserved matter");
      toast.success(tx('reservedMatterCreated'));
      setReservedMatterForm({
        matterType: "mission_change",
        title: "",
        description: "",
        proposedBy: "",
        votingDeadline: "",
        classATotalVotes: "",
        matterDetailsJson: "{}",
      });
      fetchDashboard();
    } catch (_error) {
toast.error(tx('unableToCreateReservedMatter'));
    }
  };

  const submitClassAVote = async () => {
    try {
      const response = await fetch(`/api/governance/reserved-matters/${classAVoteForm.voteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          votesFor: Number(classAVoteForm.votesFor),
          votesAgainst: Number(classAVoteForm.votesAgainst),
          abstain: Number(classAVoteForm.abstain),
        }),
      });

      if (!response.ok) throw new Error("Failed to record Class A vote");
      toast.success(tx('classAVoteRecorded'));
      setClassAVoteForm({ voteId: "", votesFor: "", votesAgainst: "", abstain: "" });
      fetchDashboard();
    } catch (_error) {
toast.error(tx('unableToRecordClassAVote'));
    }
  };

  // The server records the signed-in user as the voting principal; a council roster typed here would be ignored, so the form does not take one.
  const submitClassBVote = async () => {
    try {
      const response = await fetch(
        `/api/governance/reserved-matters/${classBVoteForm.voteId}/class-b-vote`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            vote: classBVoteForm.vote,
            voteRationale: classBVoteForm.voteRationale,
          }),
        }
      );

      if (!response.ok) throw new Error("Failed to record Class B vote");
      toast.success(tx('classBVoteRecorded'));
      setClassBVoteForm({
        voteId: "",
        vote: "approve",
        voteRationale: "",
      });
      fetchDashboard();
    } catch (_error) {
toast.error(tx('unableToRecordClassBVote'));
    }
  };

  const submitAudit = async () => {
    try {
      const response = await fetch("/api/governance/mission-audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auditYear: Number(auditForm.auditYear),
          auditPeriodStart: auditForm.auditPeriodStart,
          auditPeriodEnd: auditForm.auditPeriodEnd,
          auditorFirm: auditForm.auditorFirm,
          auditorName: auditForm.auditorName,
          auditDate: auditForm.auditDate,
          unionRevenuePercent: Number(auditForm.unionRevenuePercent),
          memberSatisfactionPercent: Number(auditForm.memberSatisfactionPercent),
          dataViolations: Number(auditForm.dataViolations),
          auditorOpinion: auditForm.auditorOpinion,
        }),
      });

      if (!response.ok) throw new Error("Failed to create mission audit");
      toast.success(tx('missionAuditRecorded'));
      setAuditForm({
        auditYear: "",
        auditPeriodStart: "",
        auditPeriodEnd: "",
        auditorFirm: "",
        auditorName: "",
        auditDate: "",
        unionRevenuePercent: "",
        memberSatisfactionPercent: "",
        dataViolations: "0",
        auditorOpinion: "",
      });
      fetchDashboard();
    } catch (_error) {
toast.error(tx('unableToCreateMissionAudit'));
    }
  };

  const submitElection = async () => {
    const parsedCandidates = jsonSafeParse(electionForm.candidatesJson);
    const parsedWinners = jsonSafeParse(electionForm.winnersJson);

    if (!parsedCandidates.ok || !parsedWinners.ok) {
      toast.error(tx('candidatesOrWinnersJsonIsInvalid'));
      return;
    }

    try {
      const response = await fetch("/api/governance/council-elections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          electionYear: Number(electionForm.electionYear),
          electionDate: electionForm.electionDate,
          positionsAvailable: Number(electionForm.positionsAvailable),
          candidates: parsedCandidates.data,
          winners: parsedWinners.data,
          totalVotes: Number(electionForm.totalVotes),
          participationRate: electionForm.participationRate
            ? Number(electionForm.participationRate)
            : undefined,
        }),
      });

      if (!response.ok) throw new Error("Failed to record council election");
      toast.success(tx('councilElectionRecorded'));
      setElectionForm({
        electionYear: "",
        electionDate: "",
        positionsAvailable: "",
        candidatesJson: "[]",
        winnersJson: "[]",
        totalVotes: "",
        participationRate: "",
      });
      fetchDashboard();
    } catch (_error) {
toast.error(tx('unableToRecordCouncilElection'));
    }
  };

  return (
    <div>
      <div className="container mx-auto px-6 py-10 space-y-10 font-poppins">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-3xl border border-amber-200/60 bg-white/80 p-8 shadow-xl backdrop-blur"
        >
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex items-center gap-3 text-amber-800">
                <Landmark className="h-6 w-6" />
                <span className="text-sm uppercase tracking-[0.3em]">{tx('governanceConsole')}</span>
              </div>
              <h1 className="mt-3 text-3xl font-semibold text-slate-900">{tx('goldenShareReservedMatterControls')}</h1>
              <p className="mt-2 text-slate-600">{tx('trackMissionSafeguardsApprovalsAuditsAnd')}</p>
            </div>
            <Button
              variant="outline"
              onClick={fetchDashboard}
              className="gap-2 border-amber-200 text-amber-800"
            >
              <RefreshCw className="h-4 w-4" />{tx('refresh')}</Button>
          </div>
        </motion.div>

        {loading ? (
          <Card className="border-amber-200/60 bg-white/70 shadow-sm">
            <CardContent className="flex items-center gap-3 py-6 text-slate-600">
              <RefreshCw className="h-4 w-4 animate-spin" />{tx('loadingGovernanceSignal')}</CardContent>
          </Card>
        ) : (
          <div className="grid gap-6 lg:grid-cols-4">
            {stats.map((stat) => (
              <Card key={stat.label} className="border-amber-200/50 bg-white/80 shadow-sm">
                <CardContent className="flex items-center justify-between py-6">
                  <div>
                    <p className="text-sm text-slate-600">{stat.label}</p>
                    <p className="mt-1 text-2xl font-semibold text-slate-900">{stat.value}</p>
                  </div>
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                    {stat.icon}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          <Card className="border-amber-200/60 bg-white/80 shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-lg">{tx('goldenShareStatus')}</CardTitle>
              {shareExists ? (
                <Badge className="bg-emerald-100 text-emerald-700">{tx('active')}</Badge>
              ) : (
                <Badge className="bg-amber-100 text-amber-700">{tx('pendingIssuance')}</Badge>
              )}
            </CardHeader>
            <CardContent className="space-y-4">
              {shareExists ? (
                <div className="space-y-3 text-sm text-slate-700">
                  <div className="flex items-center justify-between">
                    <span>{tx('certificate')}</span>
                    <span className="font-semibold">
                      {dashboard?.goldenShare?.share?.certificateNumber}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>{tx('consecutiveComplianceYears')}</span>
                    <span className="font-semibold">
                      {dashboard?.goldenShare?.sunsetProgress?.consecutiveYears ?? 0} /
                      {dashboard?.goldenShare?.sunsetProgress?.requiredYears ?? 5}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>{tx('sunsetProgress')}</span>
                    <span className="font-semibold">
                      {Math.round(dashboard?.goldenShare?.sunsetProgress?.percentComplete ?? 0)}%
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <p className="text-sm text-slate-600">{tx('issueTheClassBSpecialVoting')}</p>
                  <div className="grid gap-3">
                    <Input aria-label={tx('certificateNumber')}
                      placeholder={tx('certificateNumber')}
                      value={shareForm.certificateNumber}
                      onChange={(event) =>
                        setShareForm((prev) => ({ ...prev, certificateNumber: event.target.value }))
                      }
                    />
                    <Input
                      type="date"
                      aria-label={tx('issueDate')}
                      value={shareForm.issueDate}
                      onChange={(event) =>
                        setShareForm((prev) => ({ ...prev, issueDate: event.target.value }))
                      }
                    />
                    <Textarea aria-label={tx('councilMembersJson')}
                      placeholder={tx('councilMembersJson')}
                      value={shareForm.councilMembersJson}
                      onChange={(event) =>
                        setShareForm((prev) => ({ ...prev, councilMembersJson: event.target.value }))
                      }
                      rows={4}
                    />
                    <Button onClick={submitGoldenShare} className="gap-2 bg-amber-700 text-white">
                      <Sparkles className="h-4 w-4" />{tx('issueGoldenShare')}</Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-amber-200/60 bg-white/80 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('recentEvents')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {(dashboard?.recentEvents || []).map((event) => (
                <div key={event.id} className="rounded-xl border border-slate-200/70 bg-white p-3">
                  <p className="text-sm font-semibold text-slate-900">{event.title}</p>
                  <p className="text-xs text-slate-500">{event.eventDate}</p>
                </div>
              ))}
              {!dashboard?.recentEvents?.length && (
                <p className="text-sm text-slate-600">{tx('noGovernanceEventsRecordedYet')}</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
          <Card className="border-amber-200/60 bg-white/85 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('reservedMatterIntake')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 md:grid-cols-2">
                <Input aria-label={tx('title')}
                  placeholder={tx('title')}
                  value={reservedMatterForm.title}
                  onChange={(event) =>
                    setReservedMatterForm((prev) => ({ ...prev, title: event.target.value }))
                  }
                />
                <Input aria-label={tx('proposedBy')}
                  placeholder={tx('proposedBy')}
                  value={reservedMatterForm.proposedBy}
                  onChange={(event) =>
                    setReservedMatterForm((prev) => ({ ...prev, proposedBy: event.target.value }))
                  }
                />
                <Input aria-label={tx('votingDeadline')}
                  placeholder={tx('votingDeadline')}
                  type="datetime-local"
                  value={reservedMatterForm.votingDeadline}
                  onChange={(event) =>
                    setReservedMatterForm((prev) => ({ ...prev, votingDeadline: event.target.value }))
                  }
                />
                <Input aria-label={tx('classATotalVotes')}
                  placeholder={tx('classATotalVotes')}
                  value={reservedMatterForm.classATotalVotes}
                  onChange={(event) =>
                    setReservedMatterForm((prev) => ({ ...prev, classATotalVotes: event.target.value }))
                  }
                />
              </div>
              <div className="grid gap-3">
                <select
                  aria-label={tx('reservedMatterType')}
                  value={reservedMatterForm.matterType}
                  onChange={(event) =>
                    setReservedMatterForm((prev) => ({ ...prev, matterType: event.target.value }))
                  }
                  className="h-10 rounded-md border border-amber-200 bg-white px-3 text-sm"
                >
                  <option value="mission_change">{tx('missionChange')}</option>
                  <option value="sale_control">{tx('saleControl')}</option>
                  <option value="data_governance">{tx('dataGovernance')}</option>
                  <option value="major_contract">{tx('majorContract')}</option>
                </select>
                <Textarea aria-label={tx('description')}
                  placeholder={tx('description')}
                  value={reservedMatterForm.description}
                  onChange={(event) =>
                    setReservedMatterForm((prev) => ({ ...prev, description: event.target.value }))
                  }
                  rows={3}
                />
                <Textarea aria-label={tx('matterDetailsJson')}
                  placeholder={tx('matterDetailsJson')}
                  value={reservedMatterForm.matterDetailsJson}
                  onChange={(event) =>
                    setReservedMatterForm((prev) => ({ ...prev, matterDetailsJson: event.target.value }))
                  }
                  rows={3}
                />
                <Button onClick={submitReservedMatter} className="gap-2 bg-slate-900 text-white">
                  <Gavel className="h-4 w-4" />{tx('submitReservedMatter')}</Button>
              </div>
            </CardContent>
          </Card>

          <Card className="border-amber-200/60 bg-white/85 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('pendingDecisions')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {(dashboard?.pendingVotes || []).map((vote) => (
                <div key={vote.id} className="rounded-xl border border-slate-200/70 bg-white p-3">
                  <p className="text-sm font-semibold text-slate-900">{vote.title}</p>
                  <p className="text-xs text-slate-500">{tx('deadlineVotingdeadline', { votingDeadline: vote.votingDeadline ?? '' })}</p>
                </div>
              ))}
              {!dashboard?.pendingVotes?.length && (
                <p className="text-sm text-slate-600">{tx('noPendingReservedMatters')}</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="border-amber-200/60 bg-white/85 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('recordClassAVote')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <Input aria-label={tx('reservedMatterVoteId')}
                placeholder={tx('reservedMatterVoteId')}
                value={classAVoteForm.voteId}
                onChange={(event) =>
                  setClassAVoteForm((prev) => ({ ...prev, voteId: event.target.value }))
                }
              />
              <div className="grid gap-3 md:grid-cols-3">
                <Input aria-label={tx('votesFor')}
                  placeholder={tx('votesFor')}
                  value={classAVoteForm.votesFor}
                  onChange={(event) =>
                    setClassAVoteForm((prev) => ({ ...prev, votesFor: event.target.value }))
                  }
                />
                <Input aria-label={tx('votesAgainst')}
                  placeholder={tx('votesAgainst')}
                  value={classAVoteForm.votesAgainst}
                  onChange={(event) =>
                    setClassAVoteForm((prev) => ({ ...prev, votesAgainst: event.target.value }))
                  }
                />
                <Input aria-label={tx('abstain')}
                  placeholder={tx('abstain')}
                  value={classAVoteForm.abstain}
                  onChange={(event) =>
                    setClassAVoteForm((prev) => ({ ...prev, abstain: event.target.value }))
                  }
                />
              </div>
              <Button onClick={submitClassAVote} className="bg-slate-900 text-white">{tx('recordClassAResults')}</Button>
            </CardContent>
          </Card>

          <Card className="border-amber-200/60 bg-white/85 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('recordClassBVote')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <Input aria-label={tx('reservedMatterVoteId')}
                placeholder={tx('reservedMatterVoteId')}
                value={classBVoteForm.voteId}
                onChange={(event) =>
                  setClassBVoteForm((prev) => ({ ...prev, voteId: event.target.value }))
                }
              />
              <select
                aria-label={tx('classBVote')}
                value={classBVoteForm.vote}
                onChange={(event) =>
                  setClassBVoteForm((prev) => ({ ...prev, vote: event.target.value }))
                }
                className="h-10 rounded-md border border-amber-200 bg-white px-3 text-sm"
              >
                <option value="approve">{tx('approve')}</option>
                <option value="veto">{tx('veto')}</option>
              </select>
              <Textarea aria-label={tx('voteRationale')}
                placeholder={tx('voteRationale')}
                value={classBVoteForm.voteRationale}
                onChange={(event) =>
                  setClassBVoteForm((prev) => ({ ...prev, voteRationale: event.target.value }))
                }
                rows={2}
              />
              <Button onClick={submitClassBVote} className="bg-amber-700 text-white">{tx('recordCouncilVote')}</Button>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <Card className="border-amber-200/60 bg-white/85 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('missionAuditIntake')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <div className="grid gap-3 md:grid-cols-2">
                <Input aria-label={tx('auditYear')}
                  placeholder={tx('auditYear')}
                  value={auditForm.auditYear}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, auditYear: event.target.value }))
                  }
                />
                <Input aria-label={tx('auditorFirm')}
                  placeholder={tx('auditorFirm')}
                  value={auditForm.auditorFirm}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, auditorFirm: event.target.value }))
                  }
                />
                <Input aria-label={tx('auditorName')}
                  placeholder={tx('auditorName')}
                  value={auditForm.auditorName}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, auditorName: event.target.value }))
                  }
                />
                <Input aria-label={tx('auditDate')}
                  placeholder={tx('auditDate')}
                  type="date"
                  value={auditForm.auditDate}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, auditDate: event.target.value }))
                  }
                />
                <Input aria-label={tx('auditPeriodStart')}
                  placeholder={tx('auditPeriodStart')}
                  type="date"
                  value={auditForm.auditPeriodStart}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, auditPeriodStart: event.target.value }))
                  }
                />
                <Input aria-label={tx('auditPeriodEnd')}
                  placeholder={tx('auditPeriodEnd')}
                  type="date"
                  value={auditForm.auditPeriodEnd}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, auditPeriodEnd: event.target.value }))
                  }
                />
              </div>
              <div className="grid gap-3 md:grid-cols-3">
                <Input aria-label={tx('unionRevenue')}
                  placeholder={tx('unionRevenue')}
                  value={auditForm.unionRevenuePercent}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, unionRevenuePercent: event.target.value }))
                  }
                />
                <Input aria-label={tx('memberSatisfaction')}
                  placeholder={tx('memberSatisfaction')}
                  value={auditForm.memberSatisfactionPercent}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, memberSatisfactionPercent: event.target.value }))
                  }
                />
                <Input aria-label={tx('dataViolations')}
                  placeholder={tx('dataViolations')}
                  value={auditForm.dataViolations}
                  onChange={(event) =>
                    setAuditForm((prev) => ({ ...prev, dataViolations: event.target.value }))
                  }
                />
              </div>
              <Input aria-label={tx('auditorOpinion')}
                placeholder={tx('auditorOpinion')}
                value={auditForm.auditorOpinion}
                onChange={(event) =>
                  setAuditForm((prev) => ({ ...prev, auditorOpinion: event.target.value }))
                }
              />
              <Button onClick={submitAudit} className="gap-2 bg-slate-900 text-white">
                <FileCheck2 className="h-4 w-4" />{tx('recordAudit')}</Button>
            </CardContent>
          </Card>

          <Card className="border-amber-200/60 bg-white/85 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('recentAudits')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {(dashboard?.recentAudits || []).map((audit) => (
                <div key={audit.id} className="rounded-xl border border-slate-200/70 bg-white p-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-slate-900">{audit.auditYear}</p>
                    <Badge
                      className={
                        audit.overallPass
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-rose-100 text-rose-700"
                      }
                    >
                      {audit.overallPass ? tx('pass') : tx('fail')}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500">{audit.auditorFirm}</p>
                </div>
              ))}
              {!dashboard?.recentAudits?.length && (
                <p className="text-sm text-slate-600">{tx('noAuditsRecordedYet')}</p>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <Card className="border-amber-200/60 bg-white/85 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('councilElectionRecord')}</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <div className="grid gap-3 md:grid-cols-2">
                <Input aria-label={tx('electionYear')}
                  placeholder={tx('electionYear')}
                  value={electionForm.electionYear}
                  onChange={(event) =>
                    setElectionForm((prev) => ({ ...prev, electionYear: event.target.value }))
                  }
                />
                <Input aria-label={tx('electionDate')}
                  placeholder={tx('electionDate')}
                  type="date"
                  value={electionForm.electionDate}
                  onChange={(event) =>
                    setElectionForm((prev) => ({ ...prev, electionDate: event.target.value }))
                  }
                />
                <Input aria-label={tx('positionsAvailable')}
                  placeholder={tx('positionsAvailable')}
                  value={electionForm.positionsAvailable}
                  onChange={(event) =>
                    setElectionForm((prev) => ({ ...prev, positionsAvailable: event.target.value }))
                  }
                />
                <Input aria-label={tx('totalVotes')}
                  placeholder={tx('totalVotes')}
                  value={electionForm.totalVotes}
                  onChange={(event) =>
                    setElectionForm((prev) => ({ ...prev, totalVotes: event.target.value }))
                  }
                />
              </div>
              <Input aria-label={tx('participationRate')}
                placeholder={tx('participationRate')}
                value={electionForm.participationRate}
                onChange={(event) =>
                  setElectionForm((prev) => ({ ...prev, participationRate: event.target.value }))
                }
              />
              <Textarea aria-label={tx('candidatesJson')}
                placeholder={tx('candidatesJson')}
                value={electionForm.candidatesJson}
                onChange={(event) =>
                  setElectionForm((prev) => ({ ...prev, candidatesJson: event.target.value }))
                }
                rows={3}
              />
              <Textarea aria-label={tx('winnersJson')}
                placeholder={tx('winnersJson')}
                value={electionForm.winnersJson}
                onChange={(event) =>
                  setElectionForm((prev) => ({ ...prev, winnersJson: event.target.value }))
                }
                rows={3}
              />
              <Button onClick={submitElection} className="gap-2 bg-amber-700 text-white">
                <Users className="h-4 w-4" />{tx('recordCouncilElection')}</Button>
            </CardContent>
          </Card>

          <Card className="border-amber-200/60 bg-white/85 shadow-sm">
            <CardHeader>
              <CardTitle className="text-lg">{tx('recentReservedMatters')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {(dashboard?.recentVotes || []).map((vote) => (
                <div key={vote.id} className="rounded-xl border border-slate-200/70 bg-white p-3">
                  <p className="text-sm font-semibold text-slate-900">{vote.title}</p>
                  <p className="text-xs text-slate-500">{MATTER_TYPE_KEYS[vote.matterType] ? tx(MATTER_TYPE_KEYS[vote.matterType]) : vote.matterType}</p>
                </div>
              ))}
              {!dashboard?.recentVotes?.length && (
                <p className="text-sm text-slate-600">{tx('noReservedMatterVotesYet')}</p>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="border-amber-200/60 bg-white/85 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-lg">{tx('next30Days')}</CardTitle>
            <Badge className="bg-amber-100 text-amber-700">{tx('governanceCadence')}</Badge>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-amber-200/60 bg-white p-4">
              <CalendarClock className="h-5 w-5 text-amber-700" />
              <p className="mt-3 text-sm font-semibold text-slate-900">{tx('auditMilestones')}</p>
              <p className="text-xs text-slate-500">{tx('ensureAuditEvidenceIsUploadedAnd')}</p>
            </div>
            <div className="rounded-2xl border border-amber-200/60 bg-white p-4">
              <ShieldCheck className="h-5 w-5 text-amber-700" />
              <p className="mt-3 text-sm font-semibold text-slate-900">{tx('councilConfirmation')}</p>
              <p className="text-xs text-slate-500">{tx('confirmClassBVotesPriorTo')}</p>
            </div>
            <div className="rounded-2xl border border-amber-200/60 bg-white p-4">
              <Sparkles className="h-5 w-5 text-amber-700" />
              <p className="mt-3 text-sm font-semibold text-slate-900">{tx('missionReporting')}</p>
              <p className="text-xs text-slate-500">{tx('publishSummaryForBoardAndCouncil')}</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
