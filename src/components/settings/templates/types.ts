import type {
  MessageTemplate,
  TemplateButton,
  TemplateSampleValues,
} from '@/types';

export const CATEGORIES = ['Marketing', 'Utility', 'Authentication'] as const;
export type HeaderFormat = 'none' | 'text' | 'image' | 'video' | 'document';
export const HEADER_FORMATS: HeaderFormat[] = ['none', 'text', 'image', 'video', 'document'];

export const categoryColors: Record<string, string> = {
  Marketing: 'bg-purple-600/20 text-purple-400 border-purple-600/30',
  Utility: 'bg-blue-600/20 text-blue-400 border-blue-600/30',
  Authentication: 'bg-amber-600/20 text-amber-400 border-amber-600/30',
};

export interface TemplateFormData {
  name: string;
  category: MessageTemplate['category'];
  language: string;
  header_format: HeaderFormat;
  header_content: string;
  header_media_url: string;
  header_sample: string;
  body_text: string;
  body_samples: string[];
  footer_text: string;
  buttons: TemplateButton[];
}

export const emptyForm: TemplateFormData = {
  name: '',
  category: 'Marketing',
  language: 'en_US',
  header_format: 'none',
  header_content: '',
  header_media_url: '',
  header_sample: '',
  body_text: '',
  body_samples: [],
  footer_text: '',
  buttons: [],
};

export const COMMON_LANGUAGE_CODES = [
  'en_US',
  'en_GB',
  'en',
  'es',
  'es_ES',
  'es_MX',
  'fr',
  'fr_FR',
  'de',
  'it',
  'pt_BR',
  'pt_PT',
  'nl',
  'pl',
  'ru',
  'tr',
  'lt',
];

// The patch type unions every field across button variants. The
// conditional rendering in TemplateButtonsEditor ensures only fields valid
// for the current button's `type` reach updateButton, so the runtime
// assertion + per-type spread preserves discriminated-union
// invariants without forcing every call site to thread the type
// through generics (which TS can't infer from a partial literal).
export type ButtonPatch = {
  text?: string;
  url?: string;
  phone_number?: string;
  example?: string;
};

export function emptyButton(type: TemplateButton['type']): TemplateButton {
  switch (type) {
    case 'QUICK_REPLY':
      return { type: 'QUICK_REPLY', text: '' };
    case 'URL':
      return { type: 'URL', text: '', url: '' };
    case 'PHONE_NUMBER':
      return { type: 'PHONE_NUMBER', text: '', phone_number: '' };
    case 'COPY_CODE':
      return { type: 'COPY_CODE', text: '', example: '' };
  }
}

export function buildSubmitPayload(form: TemplateFormData) {
  const sample_values: TemplateSampleValues = {};
  if (form.body_samples.some((v) => v.trim())) {
    sample_values.body = form.body_samples.map((v) => v.trim());
  }
  if (form.header_format === 'text' && form.header_sample.trim()) {
    sample_values.header = [form.header_sample.trim()];
  }

  return {
    name: form.name.trim(),
    category: form.category,
    language: form.language.trim() || 'en_US',
    header_type: form.header_format === 'none' ? undefined : form.header_format,
    header_content:
      form.header_format === 'text' ? form.header_content.trim() : undefined,
    header_media_url:
      form.header_format !== 'none' && form.header_format !== 'text'
        ? form.header_media_url.trim() || undefined
        : undefined,
    body_text: form.body_text.trim(),
    footer_text: form.footer_text.trim() || undefined,
    buttons: form.buttons.length > 0 ? form.buttons : undefined,
    sample_values:
      Object.keys(sample_values).length > 0 ? sample_values : undefined,
  };
}
