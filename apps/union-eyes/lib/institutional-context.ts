export const institutionalModes = [
  'executive',
  'governance',
  'operations',
  'procurement',
  'conference',
] as const;

export type InstitutionalMode = (typeof institutionalModes)[number];

export const defaultInstitutionalMode: InstitutionalMode = 'executive';

const institutionalModeSet = new Set<string>(institutionalModes);

export type InstitutionalModeProfile = {
  label: string;
  concern: string;
  continuityCallout: string;
  heroFraming: string;
  methodologyFocus: string;
  rhythmEntryPoint:
    | 'Organizational Problem'
    | 'Governance Risk'
    | 'Continuity Impact'
    | 'Operational Visibility'
    | 'Trust Reinforcement'
    | 'Explainable Intelligence';
};

export const institutionalModeProfiles: Record<InstitutionalMode, InstitutionalModeProfile> = {
  executive: {
    label: 'Executive',
    concern: 'Continuity and resilience',
    continuityCallout: 'Leadership transitions should not destabilize continuity.',
    heroFraming: 'Resilience-first continuity framing for strategic leadership confidence.',
    methodologyFocus: 'Organizational Continuity Intelligence Framework',
    rhythmEntryPoint: 'Continuity Impact',
  },
  governance: {
    label: 'Governance',
    concern: 'Explainability and accountability',
    continuityCallout: 'Modernization must remain explainable and reviewable.',
    heroFraming: 'Oversight-first framing to preserve governance legitimacy through change.',
    methodologyFocus: 'Governance Explainability Standard',
    rhythmEntryPoint: 'Governance Risk',
  },
  operations: {
    label: 'Operations',
    concern: 'Coordination and organizational coherence',
    continuityCallout: 'Fragmentation compounds operational fragility over time.',
    heroFraming: 'Coordination-first framing for workflow stabilization and coherence.',
    methodologyFocus: 'Anti-Fragmentation Governance Model',
    rhythmEntryPoint: 'Organizational Problem',
  },
  procurement: {
    label: 'Procurement',
    concern: 'Trust and reviewability',
    continuityCallout: 'Governance-safe modernization reduces deployment risk.',
    heroFraming: 'Trust-first framing focused on reviewability and deployment safety.',
    methodologyFocus: 'Operational Trust Framework',
    rhythmEntryPoint: 'Trust Reinforcement',
  },
  conference: {
    label: 'Conference',
    concern: 'Narrative simplicity and memorability',
    continuityCallout: 'Continuity is infrastructure, not operational overhead.',
    heroFraming: 'Memorability-first framing for live storytelling clarity.',
    methodologyFocus: 'Continuity Flow System',
    rhythmEntryPoint: 'Explainable Intelligence',
  },
};

/** The French words of the same profiles. The entry point is a key of the English pathway, not text on a page. */
const FRENCH_WORDS: Record<InstitutionalMode, Omit<InstitutionalModeProfile, 'rhythmEntryPoint'>> = {
  executive: {
    label: 'Direction',
    concern: 'Continuité et résilience',
    continuityCallout: 'Un changement de direction ne devrait pas fragiliser la continuité.',
    heroFraming: 'La continuité et la résilience d’abord, pour la confiance de la direction.',
    methodologyFocus: 'Cadre d’intelligence de la continuité organisationnelle',
  },
  governance: {
    label: 'Gouvernance',
    concern: 'Explicabilité et reddition de comptes',
    continuityCallout: 'La modernisation doit rester explicable et vérifiable.',
    heroFraming: 'La supervision d’abord, pour préserver la légitimité de la gouvernance pendant le changement.',
    methodologyFocus: 'Norme d’explicabilité de la gouvernance',
  },
  operations: {
    label: 'Opérations',
    concern: 'Coordination et cohérence de l’organisation',
    continuityCallout: 'Avec le temps, la fragmentation aggrave la fragilité des opérations.',
    heroFraming: 'La coordination d’abord, pour un travail stable et cohérent.',
    methodologyFocus: 'Modèle de gouvernance contre la fragmentation',
  },
  procurement: {
    label: 'Achats',
    concern: 'Confiance et possibilité de vérifier',
    continuityCallout: 'Une modernisation bien encadrée réduit le risque du déploiement.',
    heroFraming: 'La confiance d’abord\u00a0: tout peut être examiné, et le déploiement se fait en sécurité.',
    methodologyFocus: 'Cadre de confiance opérationnelle',
  },
  conference: {
    label: 'Conférence',
    concern: 'Un récit simple et facile à retenir',
    continuityCallout: 'La continuité est une infrastructure, pas une charge de travail de plus.',
    heroFraming: 'Un récit clair et facile à retenir, pour les rencontres en personne.',
    methodologyFocus: 'Système de flux de continuité',
  },
};

export function parseInstitutionalMode(input?: string | null): InstitutionalMode {
  if (input && institutionalModeSet.has(input)) {
    return input as InstitutionalMode;
  }

  return defaultInstitutionalMode;
}

export function getInstitutionalModeProfile(mode: InstitutionalMode, locale = 'en-CA'): InstitutionalModeProfile {
  const profile = institutionalModeProfiles[mode];
  return locale.startsWith('fr') ? { ...profile, ...FRENCH_WORDS[mode] } : profile;
}

export function withInstitutionalContext(href: string, mode: InstitutionalMode): string {
  const joiner = href.includes('?') ? '&' : '?';
  return `${href}${joiner}context=${mode}`;
}

export function rotateNarrativePathway<T extends { stage: string }>(
  pathway: T[],
  mode: InstitutionalMode,
): T[] {
  const entry = institutionalModeProfiles[mode].rhythmEntryPoint;
  const idx = pathway.findIndex((item) => item.stage === entry);

  if (idx <= 0) {
    return pathway;
  }

  return [...pathway.slice(idx), ...pathway.slice(0, idx)];
}
