export type MinutaTipo = 'ANDAMENTO' | 'VISTORIA';

export type MinutaAcaoTipo = 'BILHETE' | 'OK' | 'VERIFIQUE';

export type MinutaStatusExecucao = 'PENDENTE' | 'PRONTO';

export interface MinutaAndamentoItem {
  id: string;
  scope: 'sst_10gbm';
  ownerUid: string;
  tipoMinuta?: 'ANDAMENTO';
  autorNome: string;
  processoId: string;
  processoNumero: string;
  anoExercicio: string;
  edificacao: string;
  tipoAcao: MinutaAcaoTipo;
  instrucao: string;
  statusExecucao: MinutaStatusExecucao;
  concluidoPor: string;
  concluidoPorUid: string;
  concluidoEm: string;
  observacaoEquipe: string;
  arquivado: boolean;
  ordem: number;
  schemaVersion?: number;
  _sourceVersion?: 1 | 2;
  criadoEm: string;
  atualizadoEm: string;
}

export const MINUTA_ACAO_LABELS: Record<MinutaAcaoTipo, string> = {
  BILHETE: 'BILHETE',
  OK: 'OK (Prosseguimento)',
  VERIFIQUE: 'VERIFIQUE',
};

export type MinutaVistoriaAcaoTipo =
  | 'VISTORIAR'
  | 'NOTIFICAR'
  | 'VISTORIAR_NOTIFICAR';

export interface MinutaVistoriaItem {
  id: string;
  scope: 'sst_10gbm';
  ownerUid: string;
  tipoMinuta?: 'VISTORIA';
  autorNome: string;
  processoId: string;
  processoNumero: string;
  anoExercicio: string;
  edificacao: string;
  tipoAcao: MinutaVistoriaAcaoTipo;
  instrucao: string;
  statusExecucao: MinutaStatusExecucao;
  concluidoPor: string;
  concluidoPorUid: string;
  concluidoEm: string;
  observacaoEquipe: string;
  arquivado: boolean;
  ordem: number;
  schemaVersion?: number;
  _sourceVersion?: 1 | 2;
  criadoEm: string;
  atualizadoEm: string;
}

export type MinutaUnificada = MinutaAndamentoItem | MinutaVistoriaItem;

export const MINUTA_VISTORIA_ACAO_LABELS: Record<MinutaVistoriaAcaoTipo, string> = {
  NOTIFICAR: 'NOTIFICAR',
  VISTORIAR: 'VISTORIAR',
  VISTORIAR_NOTIFICAR: 'VISTORIAR + NOTIFICAR',
};

