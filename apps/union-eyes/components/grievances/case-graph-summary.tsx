"use client";
import { useTranslations } from 'next-intl';
import { useCodeLabel } from '@/lib/client/code-labels';

export function CaseGraphSummary(props: {
  graph: {
    nodes: Array<{ id: string; type: string }>;
    edges: Array<{ id: string; type: string }>;
  };
  loading?: boolean;
}) {
  const tx = useTranslations('screens.caseGraphSummary');
  const code = useCodeLabel();
  if (props.loading) {
    return <div className="rounded-lg border bg-white p-4 text-xs text-gray-500">{tx('loadingKnowledgeGraph')}</div>;
  }

  const counts = props.graph.nodes.reduce<Record<string, number>>((acc, node) => {
    acc[node.type] = (acc[node.type] || 0) + 1;
    return acc;
  }, {});

  return (
    <div className="rounded-lg border bg-white p-4">
      <div className="mb-3">
        <h3 className="text-sm font-semibold">{tx('caseGraphSummary')}</h3>
        <p className="text-xs text-gray-500">{tx('derivedOnlyFromAuthorizedCaseRelationships')}</p>
      </div>
      <p className="text-xs text-gray-600">{tx('countNodesAndCount2Edges', { count: props.graph.nodes.length, count2: props.graph.edges.length })}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
        {Object.entries(counts).map(([type, count]) => (
          <div key={type} className="rounded bg-slate-50 px-2 py-1 text-[11px]">
            <span className="font-medium">{code('caseRelation', type)}</span>: {count}
          </div>
        ))}
      </div>
    </div>
  );
}
