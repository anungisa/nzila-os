import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import ScrollReveal from '@/components/public/scroll-reveal';

function isFr(locale: string) {
  return locale === 'fr-CA';
}

interface VisualPanelProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
}

function VisualPanel({ title, subtitle, children }: VisualPanelProps) {
  return (
    <article className="institution-panel calm-elevation narrative-step p-5">
      {subtitle ? <p className="institution-kicker mb-2">{subtitle}</p> : null}
      <h3 className="text-base font-semibold text-navy mb-4 leading-tight">{title}</h3>
      {children}
    </article>
  );
}

const continuityTransformation = [
  'Fragmentation',
  'Visibility',
  'Alignment',
  'Continuity',
  'Trust',
  'Resilience',
];

const CONTINUITY_DELAY_CLASSES = [
  '[animation-delay:0ms]',
  '[animation-delay:80ms]',
  '[animation-delay:160ms]',
  '[animation-delay:240ms]',
  '[animation-delay:320ms]',
  '[animation-delay:400ms]',
];

export function PillarDiagram({
  nodes,
  accentClass = 'bg-[#1f5b84] text-white border-transparent',
  compact = false,
}: {
  nodes: string[];
  accentClass?: string;
  compact?: boolean;
}) {
  return (
    <div className="space-y-2">
      {nodes.map((node, idx) => (
        <div key={node}>
          <div
            className={`rounded-lg border px-3 py-2 text-xs sm:text-sm font-medium ${
              idx === 0 ? accentClass : 'border-slate-300 bg-white text-slate-700'
            }`}
          >
            {node}
          </div>
          {idx < nodes.length - 1 ? (
            <div
              className={`${compact ? 'h-2' : 'h-4'} flex items-center justify-center text-slate-400 text-xs`}
              aria-hidden
            >
              ↓
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function MethodologyVisualizationSystem({ locale = 'en-CA' }: { locale?: string }) {
  const fr = isFr(locale);

  return (
    <section className="py-16 bg-white border-b border-slate-200/70">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <ScrollReveal duration={0.85} distance={14}>        </ScrollReveal>
        <ScrollReveal delay={0.06} duration={0.9} distance={18}>
          <h2 className="text-3xl font-semibold text-navy mb-4 text-center">{fr ? 'Doctrine organisationnelle, operationnalisee visuellement' : 'Organizational doctrine, operationalized visually'}</h2>
        </ScrollReveal>
        <ScrollReveal delay={0.14} duration={0.9} distance={16}>
          <p className="text-sm text-slate-600 mb-8 max-w-3xl leading-relaxed">
            {fr
              ? 'Ces schémas sont conçus pour les comités de gouvernance et les breffages exécutifs. Chaque cadre cartographie la continuité, l’explicabilité et la confiance comme infrastructure opérationnelle.'
              : 'These diagrams are designed for governance committees and executive briefings. Each framework maps continuity, explainability, and trust as organizational operating infrastructure.'}
          </p>
        </ScrollReveal>

        <div className="grid md:grid-cols-2 gap-4 narrative-sequence [--sequence-step:95ms]">
          <ScrollReveal delay={0.06} duration={0.9} distance={16}>
            <VisualPanel
              title={fr ? 'Cadre de raisonnement de continuité organisationnelle' : 'Organizational Continuity Reasoning Framework'}
              subtitle={fr ? 'Carte canonique de continuité' : 'Canonical Continuity Map'}
            >
              <PillarDiagram
                nodes={[
                  fr ? 'Mémoire organisationnelle' : 'Organizational Memory',
                  fr ? 'Continuité de gouvernance' : 'Governance Continuity',
                  fr ? 'Cohérence opérationnelle' : 'Operational Coherence',
                  fr ? 'Revue de gouvernance explicable' : 'Explainable Governance Review',
                  fr ? 'Résilience organisationnelle' : 'Organizational Resilience',
                ]}
              />
            </VisualPanel>
          </ScrollReveal>

          <ScrollReveal delay={0.12} duration={0.9} distance={16}>
            <VisualPanel title={fr ? 'Modèle de gouvernance anti-fragmentation' : 'Anti-Fragmentation Governance Model'} subtitle={fr ? 'Parcours de convergence de gouvernance' : 'Governance Convergence Path'}>
              <PillarDiagram
                nodes={[
                  fr ? 'Fragmentation' : 'Fragmentation',
                  fr ? 'Coordination' : 'Coordination',
                  fr ? 'Explicabilité' : 'Explainability',
                  fr ? 'Alignement' : 'Alignment',
                  fr ? 'Continuité' : 'Continuity',
                  fr ? 'Résilience' : 'Resilience',
                ]}
                accentClass="bg-[#b59b61] text-[#12324a] border-transparent"
              />
            </VisualPanel>
          </ScrollReveal>

          <ScrollReveal delay={0.18} duration={0.9} distance={16}>
            <VisualPanel title={fr ? 'Norme d’explicabilité de gouvernance' : 'Governance Explainability Standard'} subtitle={fr ? 'Couches de revue' : 'Reviewability Layers'}>
              <div className="space-y-2">
                {[
                  fr ? 'Couche d’explicabilité' : 'Explainability Layer',
                  fr ? 'Couche de supervision humaine' : 'Human Oversight Layer',
                  fr ? 'Couche de revue de gouvernance' : 'Governance Review Layer',
                  fr ? 'Couche de transparence opérationnelle' : 'Operational Transparency Layer',
                  fr ? 'Couche de préservation de la responsabilité' : 'Accountability Preservation Layer',
                ].map((layer) => (
                  <div key={layer} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-700">
                    {layer}
                  </div>
                ))}
              </div>
            </VisualPanel>
          </ScrollReveal>

          <ScrollReveal delay={0.24} duration={0.9} distance={16}>
            <VisualPanel title={fr ? 'Cadre de confiance opérationnelle' : 'Operational Trust Framework'} subtitle={fr ? 'Architecture de confiance' : 'Trust Architecture'}>
              <PillarDiagram
                nodes={[
                  fr ? 'Formation de la confiance' : 'Trust Formation',
                  fr ? 'Explicabilité' : 'Explainability',
                  fr ? 'Confiance de gouvernance' : 'Governance Confidence',
                  fr ? 'Sécurité de modernisation' : 'Modernization Safety',
                  fr ? 'Assurance de continuité' : 'Continuity Reassurance',
                ]}
                accentClass="bg-[#2b6a62] text-white border-transparent"
              />
            </VisualPanel>
          </ScrollReveal>
        </div>
      </div>
    </section>
  );
}

export function ContinuityFlowSignature({ locale = 'en-CA' }: { locale?: string }) {
  const fr = isFr(locale);

  const flowNodes = [
    {
      title: fr ? 'Mémoire organisationnelle' : 'Organizational Memory',
      detail: fr
        ? 'La connaissance reste lisible à travers les transitions de leadership et les cycles de politiques.'
        : 'Knowledge remains legible through leadership transitions and policy cycles.',
    },
    {
      title: fr ? 'Continuité de gouvernance' : 'Governance Continuity',
      detail: fr
        ? 'La logique de supervision reste cohérente entre équipes, programmes et forums de décision.'
        : 'Oversight logic remains coherent across teams, programs, and decision forums.',
    },
    {
      title: fr ? 'Cohérence opérationnelle' : 'Operational Coherence',
      detail: fr
        ? 'Les parcours d’exécution restent alignés sur les attentes stratégiques et de gouvernance.'
        : 'Execution pathways stay aligned with strategic and governance expectations.',
    },
  ];

  return (
    <section className="py-16 bg-white border-b border-slate-200/70">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <ScrollReveal duration={0.85} distance={14}>        </ScrollReveal>
        <ScrollReveal delay={0.06} duration={0.9} distance={16}>
          <h2 className="text-3xl font-semibold text-navy mb-4 text-center">{fr ? 'Le flux de continuité comme langage organisationnel' : 'Continuity Flow as organizational language'}</h2>
        </ScrollReveal>
        <ScrollReveal delay={0.12} duration={0.9} distance={16}>
          <p className="text-sm text-slate-600 mb-8 max-w-3xl leading-relaxed">
            {fr
              ? 'UnionEyes utilise le flux de continuité pour communiquer une vérité simple : la connaissance de gouvernance doit circuler de façon sûre dans le temps, sans rupture en transition.'
              : 'UnionEyes uses continuity flow to communicate a simple organizational truth: governance knowledge should move safely through time, never breaking at moments of transition.'}
          </p>
        </ScrollReveal>

        <ScrollReveal delay={0.18} duration={1} distance={18}>
          <div className="continuity-flow-surface continuity-stage-flow p-5 sm:p-7 continuity-appear">
          <div className="grid lg:grid-cols-[1.2fr_1fr] gap-6 items-center">
            <div className="space-y-4 narrative-sequence [--sequence-step:120ms]">
              {flowNodes.map((node) => (
                <article key={node.title} className="institution-panel continuity-node px-4 py-3">
                  <h3 className="text-sm font-semibold text-navy mb-1">{node.title}</h3>
                  <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{node.detail}</p>
                </article>
              ))}
              <div className="continuity-flow-track continuity-stabilize-track" aria-hidden />
            </div>

            <div className="grid grid-cols-3 gap-3 justify-items-center">
              <div className="continuity-ring" aria-hidden />
              <div className="continuity-ring-muted self-end" aria-hidden />
              <div className="continuity-ring" aria-hidden />
            </div>
          </div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}

export function FragmentationToCoherenceSequence({ locale = 'en-CA' }: { locale?: string }) {
  const tx = useTranslations('screens.institutionalVisualSystems');
  const fr = isFr(locale);

  return (
    <section className="py-16 bg-[#f8f6f2] border-b border-slate-200/70">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <ScrollReveal duration={0.85} distance={14}>        </ScrollReveal>
        <ScrollReveal delay={0.06} duration={0.9} distance={16}>
          <h2 className="text-3xl font-semibold text-navy mb-4 text-center">{fr ? 'De la fragmentation à la résilience, sans théâtre de disruption' : 'Fragmentation to resilience, without disruption theatre'}</h2>
        </ScrollReveal>
        <ScrollReveal delay={0.12} duration={0.9} distance={16}>
          <p className="text-sm text-slate-600 mb-8 max-w-3xl leading-relaxed">
            {fr
              ? 'Le rythme de modernisation UnionEyes est calme et stabilisant : créer de la visibilité, aligner la gouvernance, protéger la continuité et renforcer la confiance organisationnelle.'
              : 'The UnionEyes modernization rhythm is calm and stabilizing: create visibility, align governance, protect continuity, and reinforce organizational trust.'}
          </p>
        </ScrollReveal>

        <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-3 narrative-sequence [--sequence-step:95ms]">
          {continuityTransformation.map((step, idx) => (
            <article key={step} className={`institution-panel p-4 text-center continuity-appear ${CONTINUITY_DELAY_CLASSES[idx] ?? ''}`}>
              <p className="text-[11px] tracking-widest uppercase text-slate-500 mb-2">{tx('phaseIdx', { idx: idx + 1 })}</p>
              <p className="text-xs sm:text-sm font-semibold text-navy leading-relaxed">
                {fr
                  ? ({
                      Fragmentation: 'Fragmentation',
                      Visibility: 'Visibilité',
                      Alignment: 'Alignement',
                      Continuity: 'Continuité',
                      Trust: 'Confiance',
                      Resilience: 'Résilience',
                    } as Record<string, string>)[step] ?? step
                  : step}
              </p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ConferenceMemoryAnchors({ locale = 'en-CA' }: { locale?: string }) {
  const fr = isFr(locale);

  const anchors = [
    fr ? 'Les architectes de la continuité' : 'The continuity people',
    fr ? 'La plateforme de confiance de gouvernance' : 'The governance trust platform',
    fr ? 'La modernisation explicable' : 'The explainable modernization company',
    fr ? 'Le langage visuel de la fragmentation à la cohérence' : 'The fragmentation to coherence visual language',
    fr ? 'La doctrine du flux de continuité' : 'The continuity flow doctrine',
  ];

  return (
    <section className="py-16 bg-[#12324a] text-white border-b border-[#0e2538]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <p className="text-xs tracking-[0.2em] uppercase text-white/70 mb-3 text-center">{fr ? 'Couche de rappel conférence' : 'Conference Recall Layer'}</p>
        <h2 className="text-3xl font-semibold mb-4 text-center">{fr ? 'Ancrages de mémoire pour les environnements exécutifs' : 'Memory anchors for executive environments'}</h2>
        <p className="text-sm text-white/80 mb-8 max-w-3xl mx-auto text-center leading-relaxed">
          {fr
            ? 'C’est le langage que les parties prenantes doivent retenir après chaque dialogue, breffage et interaction en conférence.'
            : 'This is the language stakeholders should carry after every dialogue, briefing, and conference interaction.'}
        </p>
        <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {anchors.map((anchor) => (
            <article key={anchor} className="rounded-xl border border-white/20 bg-white/10 p-4">
              <p className="text-xs sm:text-sm font-medium leading-relaxed">{anchor}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ContinuityMappingLanguage({ locale = 'en-CA' }: { locale?: string }) {
  const fr = isFr(locale);

  const maps = [
    {
      title: fr ? 'Carte de transition de leadership' : 'Leadership Transition Map',
      detail:
        fr
          ? 'Montre la préservation de la continuité, la stabilisation de l’accueil et le transfert de raisonnement entre leadership sortant et entrant.'
          : 'Shows continuity preservation, onboarding stabilization, and rationale transfer between outgoing and incoming leadership.',
    },
    {
      title: fr ? 'Carte de mémoire organisationnelle' : 'Organizational Memory Map',
      detail:
        fr
          ? 'Montre ou vit le contexte de gouvernance, comment il est préservé et comment le contexte organisationnel reste coordonné.'
          : 'Shows where governance context lives, how it is retained, and how organizational context stays coordinated.',
    },
    {
      title: fr ? 'Carte de cohérence de gouvernance' : 'Governance Coherence Map',
      detail:
        fr
          ? 'Montre les parcours d’alignement des politiques qui réduisent la fragmentation et améliorent la visibilité de coordination entre équipes.'
          : 'Shows policy alignment pathways that reduce fragmentation and improve cross-team coordination visibility.',
    },
    {
      title: fr ? 'Visuel du cycle de vie de continuité' : 'Continuity Lifecycle Visual',
      detail:
        fr
          ? 'Montre la progression de maturité, de la gestion réactive de continuité vers une doctrine opérationnelle résiliente.'
          : 'Shows maturity progression from reactive continuity handling to resilient organizational operating doctrine.',
    },
  ];

  return (
    <section className="py-16 bg-[#f8f6f2] border-b border-slate-200/70">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <ScrollReveal duration={0.85} distance={14}>        </ScrollReveal>
        <ScrollReveal delay={0.06} duration={0.9} distance={16}>
          <h2 className="text-3xl font-semibold text-navy mb-4 text-center">{fr ? 'Un langage visuel reconnaissable pour la résilience organisationnelle' : 'A recognizable visual language for organizational resilience'}</h2>
        </ScrollReveal>
        <div className="grid md:grid-cols-2 gap-4 narrative-sequence [--sequence-step:110ms]">
          {maps.map((map) => (
            <ScrollReveal key={map.title} duration={0.9} distance={16}>
              <VisualPanel title={map.title}>
                <p className="text-sm text-slate-600 leading-relaxed">{map.detail}</p>
              </VisualPanel>
            </ScrollReveal>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ConferenceStoryFlow({ locale = 'en-CA' }: { locale?: string }) {
  const fr = isFr(locale);

  const stages = [
    fr ? 'Fragmentation organisationnelle' : 'Organizational Fragmentation',
    fr ? 'Risque caché de continuité' : 'Hidden Continuity Risk',
    fr ? 'Complexite de gouvernance' : 'Governance Complexity',
    fr ? 'Perte de mémoire organisationnelle' : 'Organizational Memory Loss',
    fr ? 'Visibilité explicable' : 'Explainable Visibility',
    fr ? 'Cohérence opérationnelle' : 'Operational Coherence',
    fr ? 'Résilience organisationnelle' : 'Organizational Resilience',
  ];

  return (
    <section className="py-16 bg-white border-b border-slate-200/70">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <ScrollReveal duration={0.85} distance={12} tempo="conference">        </ScrollReveal>
        <ScrollReveal delay={0.06} duration={0.95} distance={14} tempo="conference">
          <h2 className="text-3xl font-semibold text-navy mb-4 text-center">{fr ? 'Chorégraphie narrative pour les environnements exécutifs' : 'Narrative choreography for executive environments'}</h2>
        </ScrollReveal>
        <ScrollReveal delay={0.12} duration={0.95} distance={14} tempo="conference">
          <p className="text-sm text-slate-600 mb-8 max-w-3xl leading-relaxed">
            {fr
              ? 'La séquence de récit ci-dessous est optimisée pour une compréhension exécutive en moins de cinq secondes à chaque étape.'
              : 'The live storytelling sequence below is optimized for under-five-second executive comprehension at each stage.'}
          </p>
        </ScrollReveal>
        <div className="grid sm:grid-cols-2 lg:grid-cols-7 gap-3 narrative-sequence [--sequence-step:110ms]">
          {stages.map((stage, idx) => (
            <ScrollReveal
              key={stage}
              delay={idx * 0.055}
              duration={0.9}
              distance={12}
              tempo="conference"
            >
              <article className="institution-panel narrative-step p-4 text-center">
                <p className="text-[11px] tracking-widest uppercase text-slate-500 mb-2">{fr ? 'Étape' : 'Stage'} {idx + 1}</p>
                <p className="text-xs sm:text-sm font-medium text-navy leading-relaxed">{stage}</p>
              </article>
            </ScrollReveal>
          ))}
        </div>
      </div>
    </section>
  );
}
