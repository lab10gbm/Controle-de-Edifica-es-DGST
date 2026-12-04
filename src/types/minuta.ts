export type MinutaAcaoTipo = 'BILHETE' | 'OK' | 'VERIFIQUE';

export type MinutaStatusExecucao = 'PENDENTE' | 'PRONTO';

export interface MinutaAndamentoItem {
  id: string;
  scope: 'sst_10gbm';
  ownerUid: string;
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
  criadoEm: string;
  atualizadoEm: string;
}

export const MINUTA_ACAO_LABELS: Record<MinutaAcaoTipo, string> = {
  BILHETE: 'BILHETE',
  OK: 'OK (Prosseguimento)',
  VERIFIQUE: 'VERIFIQUE',
};
