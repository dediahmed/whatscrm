'use client';

import {
  Trash2,
  Loader2,
  AlertCircle,
  Pencil,
  RotateCcw,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { RequireRole } from '@/components/auth/require-role';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { templateStatusConfig } from '@/lib/template-status';
import type { MessageTemplate } from '@/types';
import { categoryColors } from './types';

interface TemplateCardGridProps {
  templates: MessageTemplate[];
  deletingId: string | null;
  categoryLabel: (category: string) => string;
  onEdit: (template: MessageTemplate) => void;
  onRequestDelete: (template: MessageTemplate) => void;
}

export function TemplateCardGrid({
  templates,
  deletingId,
  categoryLabel,
  onEdit,
  onRequestDelete,
}: TemplateCardGridProps) {
  const t = useTranslations('Settings.templates');

  if (templates.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <p className="text-muted-foreground text-sm">{t('noTemplates')}</p>
          <p className="text-muted-foreground text-xs mt-1">
            {t('createFirst')}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      {templates.map((template) => {
        const statusKey = template.status || 'DRAFT';
        const status = templateStatusConfig[statusKey];
        return (
          <Card key={template.id}>
            <CardContent className="flex items-start justify-between pt-4">
              <div className="space-y-2 min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-medium text-foreground">{template.name}</h3>
                  <Badge
                    className={`text-xs border ${categoryColors[template.category] || ''}`}
                  >
                    {categoryLabel(template.category)}
                  </Badge>
                  <Badge className={`text-xs border ${status.classes}`}>
                    {status.label}
                  </Badge>
                  {template.language && (
                    <span className="text-xs text-muted-foreground uppercase">
                      {template.language}
                    </span>
                  )}
                  {template.quality_score && (
                    <span
                      className={`text-[10px] uppercase font-medium ${
                        template.quality_score === 'GREEN'
                          ? 'text-emerald-400'
                          : template.quality_score === 'YELLOW'
                            ? 'text-yellow-400'
                            : 'text-red-400'
                      }`}
                      title={t('qualityScoreTitle')}
                    >
                      {template.quality_score}
                    </span>
                  )}
                </div>
                <p className="text-sm text-muted-foreground line-clamp-2">
                  {template.body_text}
                </p>
                {template.footer_text && (
                  <p className="text-xs text-muted-foreground italic">
                    {template.footer_text}
                  </p>
                )}
                {(template.rejection_reason || template.submission_error) && (
                  <div className="flex items-start gap-1.5 text-xs text-red-400 bg-red-950/20 border border-red-900/40 rounded px-2 py-1.5">
                    <AlertCircle className="size-3.5 mt-0.5 shrink-0" />
                    <span>
                      {template.rejection_reason || template.submission_error}
                    </span>
                  </div>
                )}
              </div>
              <RequireRole min="admin">
                <div className="flex items-center gap-1 shrink-0 ml-2">
                  {statusKey === 'APPROVED' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onEdit(template)}
                      title={t('editTitle')}
                      aria-label={t('editLabel')}
                      className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 px-2"
                    >
                      <Pencil className="size-3.5" />
                      {t('edit')}
                    </Button>
                  )}
                  {(statusKey === 'REJECTED' || statusKey === 'PAUSED') && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onEdit(template)}
                      title={t('resubmitTitle')}
                      aria-label={t('resubmitLabel')}
                      className="text-muted-foreground hover:text-primary hover:bg-primary/10 h-8 px-2"
                    >
                      <RotateCcw className="size-3.5" />
                      {t('resubmit')}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => onRequestDelete(template)}
                    disabled={deletingId === template.id}
                    aria-label={
                      template.meta_template_id
                        ? t('deleteMetaLocallyAria')
                        : t('deleteLocallyAria')
                    }
                    title={
                      template.meta_template_id
                        ? t('deleteMetaLocallyTitle')
                        : t('deleteLocallyTitle')
                    }
                    className="text-muted-foreground hover:text-red-400 hover:bg-red-950/30 h-8 w-8"
                  >
                    {deletingId === template.id ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Trash2 className="size-4" />
                    )}
                  </Button>
                </div>
              </RequireRole>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
