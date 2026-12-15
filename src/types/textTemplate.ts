export type TextTemplateCategory =
  | 'LE'
  | 'CAA'
  | 'NOTIFICACAO'
  | 'DESPACHO'
  | 'OUTRO';

export interface ProcessTextTemplate {
  id: string;
  scope?: string;
  ownerUid?: string;
  origemModulo?: 'DGST_TEXTO';
  titulo: string;
  subtitulo: string;
  categoria: TextTemplateCategory;
  instrucaoImportante: string;
  conteudo: string;
  isPadrao: boolean;
  ordem: number;
  schemaVersion?: number;
  _sourceVersion?: 1 | 2;
  criadoEm: string;
  atualizadoEm: string;
}

export interface TemplateFieldDef {
  key: string;
  label: string;
  placeholder: string;
  fallbackText: string;
  type?: 'text' | 'textarea' | 'select';
  colSpan?: 1 | 2;
  shortcutLabel?: string;
  shortcutValue?: string;
  datalistType?: 'le' | 'obm' | 'processo' | 'notificacao' | 'edificacao';
  options?: string[];
  helperText?: string;
}

export const TEXT_TEMPLATE_CATEGORY_LABELS: Record<TextTemplateCategory, string> = {
  LE: 'Laudo de Exigências (LE)',
  CAA: 'Certificado de Aprovação Assistido (CAA)',
  NOTIFICACAO: 'Notificação / Fiscalização',
  DESPACHO: 'Despacho / Certidão',
  OUTRO: 'Outros Modelos',
};
