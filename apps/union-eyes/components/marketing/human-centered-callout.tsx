// cognition-governance-ci: file-allow-vocabulary — Marketing/anti-surveillance copy: this file declares what the platform DOES NOT DO. Forbidden terms appear deliberately in negated context.
/**
 * Human-Centered Callout Component
 * 
 * Purpose: Reinforce union-first values throughout the platform
 * Usage: Story pages, impact sections, ethical messaging
 * 
 * Design: Calm, trustworthy, organizational (not Silicon Valley)
 */

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
 
import { Heart, Shield, Eye, Users } from 'lucide-react';

export type CalloutVariant = 'solidarity' | 'trust' | 'transparency' | 'human';

export interface HumanCenteredCalloutProps {
  icon?: React.ReactNode;
  title?: string;
  description?: string;
  /** Alias for description — accepted for convenience */
  message?: string;
  variant?: CalloutVariant;
  className?: string;
  children?: React.ReactNode;
  compact?: boolean;
}

const variantStyles: Record<CalloutVariant, { bg: string; border: string; icon: string }> = {
  solidarity: {
    bg: 'bg-red-50',
    border: 'border-red-200 border-l-red-500',
    icon: 'text-red-700',
  },
  trust: {
    bg: 'bg-emerald-50',
    border: 'border-emerald-200 border-l-emerald-600',
    icon: 'text-emerald-700',
  },
  transparency: {
    bg: 'bg-blue-50',
    border: 'border-blue-200 border-l-blue-600',
    icon: 'text-blue-700',
  },
  human: {
    bg: 'bg-amber-50',
    border: 'border-amber-200 border-l-amber-600',
    icon: 'text-amber-700',
  },
};

const defaultIcons: Record<CalloutVariant, React.ReactNode> = {
  solidarity: <Heart className="h-6 w-6" />,
  trust: <Shield className="h-6 w-6" />,
  transparency: <Eye className="h-6 w-6" />,
  human: <Users className="h-6 w-6" />,
};

export function HumanCenteredCallout({
  icon,
  title,
  description,
  message,
  variant = 'human',
  className,
  children,
  compact: _compact,
}: HumanCenteredCalloutProps) {
  const styles = variantStyles[variant];
  const displayIcon = icon || defaultIcons[variant];
  const displayDescription = description || message || '';

  return (
    <div
      className={cn(
        'border-l-4 rounded-lg p-6 shadow-sm',
        styles.bg,
        styles.border,
        className
      )}
    >
      <div className="flex items-start gap-4">
        <div className={cn('shrink-0', styles.icon)}>
          {displayIcon}
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-lg font-semibold text-slate-900 mb-2">
            {title}
          </h3>
          <p className="text-slate-700 leading-relaxed">
            {displayDescription}
          </p>
          {children && (
            <div className="mt-4">
              {children}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The callout the trust page opens with. */
export function TransparencyCallout() {
  const t = useTranslations('screens.calloutPresets');
  return <HumanCenteredCallout variant="transparency" title={t('transparencyTitle')} description={t('transparencyDescription')} />;
}
