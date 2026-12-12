'use client';

import { ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@/components/ui/accordion';

export function SetupInstructions() {
  const t = useTranslations('Settings.whatsapp');

  return (
    <div>
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground text-base">{t('setupInstructions')}</CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('setupInstructionsDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Accordion>
            <AccordionItem className="border-border">
              <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                <span className="flex items-center gap-2">
                  <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">1</span>
                  {t('step1')}
                </span>
              </AccordionTrigger>
              <AccordionContent className="text-muted-foreground">
                <ol className="list-decimal list-inside space-y-1 text-sm">
                  <li dangerouslySetInnerHTML={{ __html: t('step1_1') }} />
                  <li>{t('step1_2')}</li>
                  <li>{t('step1_3')}</li>
                  <li>{t('step1_4')}</li>
                </ol>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem className="border-border">
              <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                <span className="flex items-center gap-2">
                  <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">2</span>
                  {t('step2')}
                </span>
              </AccordionTrigger>
              <AccordionContent className="text-muted-foreground">
                <ol className="list-decimal list-inside space-y-1 text-sm">
                  <li>{t('step2_1')}</li>
                  <li>{t('step2_2')}</li>
                  <li>{t('step2_3')}</li>
                </ol>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem className="border-border">
              <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                <span className="flex items-center gap-2">
                  <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">3</span>
                  {t('step3')}
                </span>
              </AccordionTrigger>
              <AccordionContent className="text-muted-foreground">
                <ol className="list-decimal list-inside space-y-1 text-sm">
                  <li>{t('step3_1')}</li>
                  <li dangerouslySetInnerHTML={{ __html: t.raw('step3_2') }} />
                  <li dangerouslySetInnerHTML={{ __html: t.raw('step3_3') }} />
                  <li dangerouslySetInnerHTML={{ __html: t.raw('step3_4') }} />
                </ol>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem className="border-border">
              <AccordionTrigger className="text-muted-foreground hover:text-foreground hover:no-underline">
                <span className="flex items-center gap-2">
                  <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">4</span>
                  {t('step4')}
                </span>
              </AccordionTrigger>
              <AccordionContent className="text-muted-foreground">
                <ol className="list-decimal list-inside space-y-1 text-sm">
                  <li>{t('step4_1')}</li>
                  <li>{t('step4_2')}</li>
                  <li dangerouslySetInnerHTML={{ __html: t.raw('step4_3') }} />
                  <li dangerouslySetInnerHTML={{ __html: t.raw('step4_4') }} />
                  <li>{t('step4_5')}</li>
                </ol>
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          <div className="mt-4 pt-4 border-t border-border">
            <a
              href="https://developers.facebook.com/docs/whatsapp/cloud-api/get-started"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-primary hover:text-primary/80 transition-colors"
            >
              <ExternalLink className="size-3.5" />
              {t('metaDocs')}
            </a>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
