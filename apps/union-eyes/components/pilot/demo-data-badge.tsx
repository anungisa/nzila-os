/**
 * Demo Data Badge
 *
 * Visual indicator and controls for demo/seed data in the pilot environment.
 * Shows when demo data is active and provides seed/purge controls.
 *
 * @module components/pilot/demo-data-badge
 */

"use client";

import { useTranslations } from 'next-intl';
import * as React from "react";
import { TestTube2, Sparkles, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// ─── Types ────────────────────────────────────────────────────

export interface DemoDataset {
  members: number;
  employers: number;
  grievances: number;
  timelines: number;
  resolutions: number;
}

export interface DemoDataBadgeProps {
  isActive: boolean;
  dataset?: DemoDataset;
  telemetryTag?: string;
  onSeed?: () => Promise<void>;
  onPurge?: () => Promise<void>;
  className?: string;
}

// ─── Component ────────────────────────────────────────────────

export function DemoDataBadge({
  isActive,
  dataset,
  telemetryTag,
  onSeed,
  onPurge,
  className,
}: DemoDataBadgeProps) {
  const tx = useTranslations('screens.demoDataBadge');
  const [loading, setLoading] = React.useState(false);

  const handleAction = async (action: (() => Promise<void>) | undefined) => {
    if (!action) return;
    setLoading(true);
    try {
      await action();
    } finally {
      setLoading(false);
    }
  };

  if (!isActive && !onSeed) return null;

  return (
    <Card className={cn("relative overflow-hidden p-4 space-y-3", className)} data-telemetry-tag={telemetryTag}>
      {isActive && (
        <div className="pointer-events-none absolute -right-10 top-5 rotate-12 rounded-md border border-amber-300/70 bg-amber-100/85 px-10 py-1 text-[10px] font-bold uppercase tracking-[0.35em] text-amber-900">{tx('demoMode')}</div>
      )}
      <div className="flex items-center gap-2">
        <TestTube2 className="h-4 w-4 text-amber-700" />
        <h3 className="text-sm font-semibold uppercase tracking-[0.2em]">{tx('demoMode')}</h3>
        <Badge
          variant={isActive ? "default" : "secondary"}
          className="ml-auto text-[10px]"
        >
          {isActive ? tx('demoActive') : tx('noDemoData')}
        </Badge>
      </div>

      {isActive && dataset && (
        <div className="grid grid-cols-5 gap-2 text-center">
          {[
            { label: tx('members'), count: dataset.members },
            { label: tx('employers'), count: dataset.employers },
            { label: tx('grievances'), count: dataset.grievances },
            { label: tx('timelines'), count: dataset.timelines },
            { label: tx('resolutions'), count: dataset.resolutions },
          ].map((item) => (
            <div key={item.label} className="p-2 rounded-md border">
              <span className="block text-lg font-bold">{item.count}</span>
              <span className="text-[10px] text-muted-foreground">{item.label}</span>
            </div>
          ))}
        </div>
      )}

      <p className="text-xs text-muted-foreground">
        {isActive
          ? tx('demoDataIsLoadedThisData')
          : tx('seedRealisticCapeStyleDemoData')}
      </p>

      <div className="flex gap-2">
        {!isActive && onSeed && (
          <Button
            size="sm"
            onClick={() => handleAction(onSeed)}
            disabled={loading}
          >
            <Sparkles className="h-3.5 w-3.5 mr-1.5" />
            {loading ? tx('seeding') : tx('loadDemoData')}
          </Button>
        )}
        {isActive && onPurge && (
          <Button
            variant="destructive"
            size="sm"
            onClick={() => handleAction(onPurge)}
            disabled={loading}
          >
            <Trash2 className="h-3.5 w-3.5 mr-1.5" />
            {loading ? tx('purging') : tx('removeDemoData')}
          </Button>
        )}
      </div>
    </Card>
  );
}
