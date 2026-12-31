export type DocumentType = 
  | 'Notificação'
  | 'Auto de Infração'
  | 'Notificação Preventiva'
  | 'Interdição'
  | 'TAC';

export type StatusType = 
  | 'Notificação'
  | 'Auto de Infração'
  | 'Interdição'
  | 'Encerrado'
  | 'Notificação Preventiva'
  | 'TAC'
  | 'INDEFERIDO'
  | 'DEFERIDO'
  | 'ENTREGUE'
  | 'EM ANDAMENTO'
  | (string & {});

export type ExpirationFilter = 'todos' | 'vencidos' | 'no_prazo' | 'sem_validade';

export interface AuditLog {
  id: string;
  data: string; // ISO ou DD/MM/YYYY HH:mm
  autor: string;
  acao: string;
  detalhes: string;
}

export interface BilheteItem {
  id: string;
  ordem: number; // 1, 2, 3...
  tipo: 'primeiro' | 'intermediario' | 'ultimo';
  tipoDetalhe?: 'BILHETE' | 'RETORNO';
  rotulo: string; // Ex: '1º Bilhete (Data do Bilhete)', 'Último Bilhete', 'Bilhete Intermediário'
  data?: string; // DD/MM/AAAA ou DD/MM
  dataBilheteOrigem?: string; // Data original do bilhete quando convertido para RETORNO
  dias?: string | number; // Dias decorridos
  autoContagemDias?: boolean; // Contagem automática a partir da data de registro
  statusOuParecer?: string; // Ex: 'GERADO DI', 'FINALIZADO'
  despacho?: string;
  autor?: string;
}

export interface SSTProcessDetails {
  codigo?: string; // CÓDIGO (ex: 11220)
  dataBase?: string; // DATA BASE (ex: 15)
  entradaSST?: string; // ENTRADA NA SST (ex: 05/01)
  entradaOBM?: string; // ENTRADA DA OBM (ex: 05/01)
  diasEntrada?: string | number; // DIAS (ex: 0)
  processoAntigo?: string; // PROCESSO ANTIGO (ex: - - - -)
  numDocAntigo?: string; // Nº DO DOC. ANTIGO (ex: - - - -)
  envioDirDivisao?: string; // ENVIO AO DIR. DIVISÃO (ex: 05/01)
  diasEnvioDivisao?: string | number; // DIAS (ex: 0)
  situacao?: string; // SITUAÇÃO (ex: INDEFERIDO)
  bilhetes?: string; // BILHETES (ex: 05/01)
  diasBilhetes?: string | number; // DIAS do 1º bilhete (ex: 0)
  aoDiretor?: string; // AO DIRETOR (ex: GERADO DI)
  dataAoDiretor?: string; // DATA AO DIRETOR (ex: 05/01)
  diasAoDiretor?: string | number; // DIAS (ex: 0)
  grafico?: string; // GRÁFICO (ex: DI)
  docGerado?: string; // DOC. GERADO (ex: DI-1029)
  situacaoDocGerado?: string; // SITUAÇÃO (ex: ENTREGUE)
  previsaoPronto?: string; // PREVISÃO PARA O PRONTO (ex: 13/01)
  diasPrevisao?: string | number; // DIAS (ex: 8)
  dataPronto?: string; // DATA DO PRONTO (ex: 28/01 ou 13/01)
  processoSeguinte?: string; // PROCESSO SEGUINTE (ex: 2394)
  dataEntregue?: string; // DATA DE ENTREGUE (ex: 15/01)
  diasEntrega?: string | number; // DIAS (ex: 2)
  diasEmAtraso?: string | number; // DIAS EM ATRASO (ex: 0)
  diasNaSST?: string | number; // DIAS NA SST (ex: 2)
  noGeral?: string | number; // NO GERAL (ex: 10)
  localizacao?: string; // LOCALIZAÇÃO (ex: PASTA INTERNET)
  dataBilhete?: string; // DATA DO BILHETE (1º bilhete)
  diasBilhete?: string | number; // DIAS (1º bilhete)
  outrosBilhetes?: string; // OUTROS BILHETES / PARECERES INTERMEDIÁRIOS
  ultimoBilhete?: string; // ÚLTIMO BILHETE (data do último bilhete)
  diasUltimoBilhete?: string | number; // DIAS DO ÚLTIMO BILHETE
  listaBilhetes?: BilheteItem[]; // Coleção de bilhetes (1º bilhete, intermediários, último)
  classificacaoSolicitacao?: string; // Classificação / Finalidade COSCIP manual ou sobrescrita (ex: F-7, G-3, A-2)
}

export interface DgstParecerHistoryItem {
  data: string;
  usuario: string;
  analista: string;
  vistoriante: string;
  enviadoPara: string;
}

export interface DgstDocumentoAnexado {
  nome: string;
  valor: string;
}

export interface DgstDossierData {
  daem?: string;
  daemRetificado?: string;
  receita?: string;
  valorPrevisto?: string;
  finalidade?: string;
  credenciado?: string;
  numeroCredenciado?: string;
  analistaCompleto?: string;
  vistoriador?: string;
  dataVistoria?: string;
  tipoDocumentoGerado?: string;
  statusPortal?: string;
  parecerTexto?: string;
  justificativaTexto?: string;
  bilheteTexto?: string;
  historicoPareceres?: DgstParecerHistoryItem[];
  documentosAnexados?: DgstDocumentoAnexado[];
  blocosRecebidos?: string[];
  pdfUrl?: string;
  pdfTitulo?: string;
  pdfTextoResumo?: string;
  nomePossivelmenteTruncadoPdf?: boolean;
  ultimaSincronizacao?: string;
}

export interface DgstResumoData {
  daem?: string;
  daemRetificado?: string;
  finalidade?: string;
  receita?: string;
  analistaCompleto?: string;
  vistoriador?: string;
  tipoDocumentoGerado?: string;
  statusPortal?: string;
  ultimaSincronizacao?: string;
  pdfTitulo?: string;
}

export interface ResumoAnualKPI {
  id: string; // YYYY
  scope: string;
  ano: string;
  totalProcessos: number;
  totalFiscalizacoes: number;
  notificacoesAtivas: number;
  autosInfracao: number;
  vencidos: number;
  encerrados: number;
  migradoV2Count?: number;
  atualizadoEm: string;
}

export interface BuildingNotification {
  id: string;
  numero: number;
  processo?: string; // 5 dígitos, ex: "00075"
  processoNormalizado?: string; // Ex: E27/00075/11220/2026
  codigoDocumento: string; // Ex: NOT-10GBM-2026/001
  edificacao: string; // REQUERENTE / Edificação
  requerente?: string; // REQUERENTE
  requerenteCpfCnpj?: string; // CPF ou CNPJ do Requerente
  cpfCnpjLimpo?: string; // Apenas dígitos do CPF/CNPJ para indexação
  tipoProcesso?: string; // TIPO (ex: Certificado de Aprovação, Notificação, Auto de Vistoria)
  origem?: string; // ORIGEM (ex: ANGRA DOS REIS, SST 10º GBM)
  status: StatusType;
  tipoDocumento: DocumentType;
  obm: string; // Ex: 10º GBM - ANGRA DOS REIS
  dataExpedicao: string; // YYYY-MM-DD (Data de Entrada / Expedição)
  dataEntrada?: string; // YYYY-MM-DD
  dataEntradaISO?: string; // YYYY-MM-DD normalizado para ordenação no Firestore
  dataValidade: string | null; // YYYY-MM-DD or null (Data Trâmite / Validade)
  dataTramite?: string | null; // YYYY-MM-DD
  dataTramiteISO?: string | null; // YYYY-MM-DD normalizado
  oculto: boolean;
  
  // Detalhes completos extraídos da planilha de controle SST
  detalhesSST?: SSTProcessDetails;

  // Dossiê completo extraído das 3 telas do portal DGST (DAEM, Pareceres e Detalhe 2)
  dadosDgst?: DgstDossierData;

  // Resumo leve do DGST armazenado no documento principal V2
  dgstResumo?: DgstResumoData;
  
  // Endereço e Localização
  endereco: {
    logradouro: string;
    numero: string;
    complemento?: string;
    bairro: string;
    municipio: string;
    cep?: string;
    pontoReferencia?: string;
  };

  // Responsável / Proprietário / Síndico
  proprietario: {
    nomeOuRazaoSocial: string;
    cpfOuCnpj: string;
    telefone: string;
    email: string;
    tipoVinculo?: string;
    sindicoNome?: string;
    sindicoCpf?: string;
    sindicoTelefone?: string;
  };

  // Fiscal e Tramitação
  fiscalResponsavel: string;
  matriculaFiscal: string;
  processoAdministrativo?: string;
  
  // Exigências e Itens Vistoriados
  exigencias: string[];
  observacoes: string;
  
  // Histórico de alterações
  historico: AuditLog[];
  
  criadoEm: string;
  atualizadoEm: string;
  anoExercicio?: string;
  ownerUid?: string;
  scope?: string;

  // Metadados V2 e controle de hidratação sob demanda (não persistidos se prefixados com _)
  schemaVersion?: number;
  tokensBusca?: string[];
  temDossieDgst?: boolean;
  totalHistorico?: number;
  _hydrated?: boolean;
  _sourceVersion?: 1 | 2;
}

export interface FilterState {
  dataInicial: string;
  dataFinal: string;
  obm: string;
  status: string;
  localizacao?: string;
  tipoProcesso?: string;
  classificacao?: string;
  vencimento: ExpirationFilter;
  ordenacaoCampo: 'dataExpedicao' | 'dataValidade' | 'numero' | 'edificacao';
  ordenacaoDirecao: 'asc' | 'desc';
  termoBusca: string;
  mostrarOcultos: boolean;
}
