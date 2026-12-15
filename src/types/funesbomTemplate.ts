export type FunesbomTemplateCategory =
  | 'ISENCAO'
  | 'DEVOLUCAO'
  | 'DECLARACAO'
  | 'EVENTO'
  | 'OUTRO';

export interface FunesbomTemplate {
  id: string;
  scope?: string;
  ownerUid?: string;
  origemModulo?: 'FUNESBOM';
  titulo: string;
  subtitulo: string;
  categoria: FunesbomTemplateCategory;
  instrucaoImportante: string;
  conteudo: string;
  pdfPath?: string;
  pdfFileName?: string;
  pdfIsBlank?: boolean;
  isPadrao: boolean;
  ordem: number;
  schemaVersion?: number;
  _sourceVersion?: 1 | 2;
  criadoEm: string;
  atualizadoEm: string;
}

export interface FunesbomFieldDef {
  key: string;
  label: string;
  placeholder: string;
  fallbackText: string;
  type?: 'text' | 'textarea' | 'select' | 'date';
  colSpan?: 1 | 2;
  shortcutLabel?: string;
  shortcutValue?: string;
  datalistType?: 'edificacao' | 'processo';
  options?: string[];
  helperText?: string;
}

export const FUNESBOM_CATEGORY_LABELS: Record<FunesbomTemplateCategory, string> = {
  ISENCAO: 'Isenção',
  DEVOLUCAO: 'Devolução de Indébito',
  DECLARACAO: 'Declaração',
  EVENTO: 'Evento / Serviço Extraordinário',
  OUTRO: 'Outros Modelos',
};
