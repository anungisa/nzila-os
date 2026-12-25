export type IntelligenceContext = {
  caseId: string;
  orgId: string;
  actorId: string;
};

/**
 * Why a document or a case is suggested, as codes: the reader's words live under `codeLabels.matchReason` in the catalogs, so an answer
 * says the same thing in both languages.
 */
export const MATCH_REASONS = [
  'same_case', 'same_member', 'same_agreement', 'same_employer_or_worksite', 'shared_tags', 'same_document_type',
  'used_by_assigned_representative', 'used_in_similar_case', 'template_or_precedent', 'same_grievance_type', 'similar_summary',
  'similar_text', 'similar_pattern', 'used_as_precedent', 'fixed_rules_only', 'model_unavailable', 'authorized_precedent',
] as const;
export type MatchReason = (typeof MATCH_REASONS)[number];

export type RelatedDocumentRankResult = {
  documentId: string;
  title: string;
  privacyLabel: string;
  finalScore: number;
  baseScore: number;
  mlScore: number;
  reasons: MatchReason[];
  scoreBreakdown: Record<string, number>;
  documentType?: string | null;
  linkedEntities?: string[];
  updatedAt?: string;
};

export type SimilarCaseResult = {
  caseId: string;
  score: number;
  matchReasons: MatchReason[];
  matchedDimensions: Record<string, boolean>;
  title?: string;
  grievanceNumber?: string;
  status?: string;
};

export type IntelligenceResponse = {
  graph: {
    nodes: Array<{ id: string; type: string; [key: string]: any }>;
    edges: Array<{ id: string; type: string; [key: string]: any }>;
  };
  relatedDocuments: RelatedDocumentRankResult[];
  similarCases: SimilarCaseResult[];
  precedentDocuments: RelatedDocumentRankResult[];
};

export type CaseIntelligenceConfig = {
  featureFlag: 'case_intelligence_v1';
  deterministicEnabled: true;
  mlEnabled: boolean;
  patternsEnabled: boolean;
};

export type DocumentCandidate = {
  id: string;
  title: string | null;
  filename: string | null;
  name: string;
  privacyLabel: string;
  documentType: string | null;
  updatedAt: Date;
  linkedEntityType: string | null;
  linkedEntityId: string | null;
  tags: string[] | null;
  uploadedBy: string | null;
};

export type CaseSnapshot = {
  id: string;
  grievanceNumber?: string | null;
  title: string;
  description: string;
  type?: string | null;
  status?: string | null;
  grievantId?: string | null;
  employerId?: string | null;
  employerName?: string | null;
  workplaceId?: string | null;
  workplaceName?: string | null;
  cbaId?: string | null;
  cbaArticle?: string | null;
  unionRepId?: string | null;
  createdBy?: string | null;
  awardSummary?: string | null;
  organizationId: string;
  createdAt?: Date | null;
};

export type ExtractedFeatures = {
  sameCase: boolean;
  sameMember: boolean;
  sameAgreement: boolean;
  sameEmployer: boolean;
  sameWorksite: boolean;
  sharedTags: number;
  sameDocumentType: boolean;
  recentAccessByLRO: boolean;
  semanticSimilarity: number;
  patternSimilarity: number;
  usedInSimilarCase: boolean;
  isTemplateCandidate: boolean;
};
