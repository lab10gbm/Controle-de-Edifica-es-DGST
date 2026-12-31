import React, { useState, useEffect, useRef } from 'react';
import { 
  BuildingNotification, 
  StatusType, 
  DocumentType,
  BilheteItem
} from '../types';
import { OBM_LIST, STATUS_LIST, DETALHE_STATUS_LIST, LOCALIZACAO_LIST, TIPOS_PROCESSO_LIST } from '../data/initialData';
import { getTodayISO, getDiasPrazoPorTipo, adicionarDiasAData, formatDateBR, formatCpfCnpj, PRAZOS_POR_TIPO, parseProcessoE27, extractProcessoNumero, CODIGOS_PROCESSO_LIST, getCodigoPorTipo, getTipoPorCodigo, getDescricaoCodigoSST, deriveListaBilhetes, buildDetalhesSSTWithBilhetes, calcularPrazoProcesso, calcularDiasDecorridosBilhete, LIMITE_MAX_BILHETES_PROCESSO, normalizeToISODate, diffDaysISO, SubStatusAnalise, isEmAnaliseStatus, inferSubStatusFromBilhetes, resolveProcessStatusDisplay } from '../utils/helpers';
import { cleanProcessLinkValue } from '../utils/processLinks';
import { COSCIP_DIVISION_SUGGESTIONS } from '../utils/processGrouping';
import { 
  X, 
  Save, 
  Building, 
  MapPin, 
  FileText, 
  User, 
  Calendar, 
  Plus, 
  Trash2, 
  Edit3,
  AlertCircle,
  ShieldCheck,
  Check,
  Clock,
  Link2,
  ArrowLeftRight,
  Layers
} from 'lucide-react';

interface RecordModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (record: BuildingNotification, isEditing: boolean) => void;
  editingRecord: BuildingNotification | null;
  nextNumber: number;
  vocabularySuggestions?: string[];
}

interface RecordModalInitialState {
  numero: number;
  processo: string;
  is4BlocksMode: boolean;
  blocoPrefixo: string;
  blocoNumero: string;
  blocoCodigo: string;
  blocoAno: string;
  codigoDocumento: string;
  edificacao: string;
  requerente: string;
  requerenteCpfCnpj: string;
  tipoProcesso: string;
  classificacaoSolicitacao: string;
  origem: string;
  localizacao: string;
  docGerado: string;
  dataAoDiretor: string;
  showDocGeradoFields: boolean;
  dataPronto: string;
  dataEntregue: string;
  outrosBilhetes: string;
  processoAntigo: string;
  numDocAntigo: string;
  processoSeguinte: string;
  showVinculosFields: boolean;
  status: StatusType;
  subStatusAnalise: SubStatusAnalise;
  tipoDocumento: DocumentType;
  obm: string;
  dataExpedicao: string;
  dataValidade: string;
  logradouro: string;
  numeroEndereco: string;
  complemento: string;
  bairro: string;
  municipio: string;
  cep: string;
  pontoReferencia: string;
  repetirRequerente: boolean;
  proprietarioTipoVinculo: string;
  proprietarioNome: string;
  proprietarioDoc: string;
  proprietarioTelefone: string;
  listaBilhetes: BilheteItem[];
  novoBilheteData: string;
  novoBilheteAutor: string;
  fiscalResponsavel: string;
  matriculaFiscal: string;
  processoAdministrativo: string;
  exigencias: string[];
  observacoes: string;
}

function resolveInitialBlocks(
  rawVal: string,
  fallbackCodigo: string,
  fallbackAno: string
): { prefixo: string; numero: string; codigo: string; ano: string } {
  const trimmed = rawVal.trim().toUpperCase();
  const partsMatch = trimmed.match(/^([A-Z]-?\d+)\s*\/\s*(\d{1,7})\s*\/\s*(\d{0,6})\s*\/\s*(\d{2,4})$/);
  if (partsMatch) {
    const y = partsMatch[4];
    return {
      prefixo: partsMatch[1].replace('-', ''),
      numero: partsMatch[2],
      codigo: partsMatch[3] || fallbackCodigo || '',
      ano: y.length === 2 ? `20${y}` : y,
    };
  }
  const parsed = parseProcessoE27(trimmed, { codigo: fallbackCodigo, ano: fallbackAno });
  if (parsed) {
    return {
      prefixo: 'E27',
      numero: parsed.numeroBruto || String(parsed.numero),
      codigo: parsed.codigo || fallbackCodigo || '',
      ano: parsed.ano || fallbackAno || getTodayISO().slice(0, 4),
    };
  }
  return {
    prefixo: 'E27',
    numero: trimmed.replace(/[^\d]/g, ''),
    codigo: fallbackCodigo || '',
    ano: fallbackAno || getTodayISO().slice(0, 4),
  };
}

function buildInitialModalState(
  editingRecord: BuildingNotification | null,
  nextNumber: number
): RecordModalInitialState {
  const hojeISO = getTodayISO();
  if (!editingRecord) {
    const prazoInicial = adicionarDiasAData(hojeISO, Math.max(0, getDiasPrazoPorTipo('CERTIFICADO DE APROVAÇÃO') - 1));
    return {
      numero: nextNumber,
      processo: '',
      is4BlocksMode: true,
      blocoPrefixo: 'E27',
      blocoNumero: '',
      blocoCodigo: getCodigoPorTipo('CERTIFICADO DE APROVAÇÃO'),
      blocoAno: hojeISO.slice(0, 4),
      codigoDocumento: '',
      edificacao: '',
      requerente: '',
      requerenteCpfCnpj: '',
      tipoProcesso: 'CERTIFICADO DE APROVAÇÃO',
      classificacaoSolicitacao: '',
      origem: '10º GBM - ANGRA DOS REIS',
      localizacao: 'PROTOCOLO',
      docGerado: '',
      dataAoDiretor: '',
      showDocGeradoFields: false,
      dataPronto: '',
      dataEntregue: '',
      outrosBilhetes: '',
      processoAntigo: '',
      numDocAntigo: '',
      processoSeguinte: '',
      showVinculosFields: false,
      status: 'EM ANÁLISE',
      subStatusAnalise: '',
      tipoDocumento: 'Notificação',
      obm: '10º GBM - ANGRA DOS REIS',
      dataExpedicao: hojeISO,
      dataValidade: prazoInicial.dataISO,
      logradouro: '',
      numeroEndereco: '',
      complemento: '',
      bairro: '',
      municipio: 'Angra dos Reis',
      cep: '',
      pontoReferencia: '',
      repetirRequerente: false,
      proprietarioTipoVinculo: 'Proprietário / Responsável Legal',
      proprietarioNome: '',
      proprietarioDoc: '',
      proprietarioTelefone: '',
      listaBilhetes: [],
      novoBilheteData: new Date().toLocaleDateString('pt-BR'),
      novoBilheteAutor: 'Fiscal SST 10º GBM',
      fiscalResponsavel: '',
      matriculaFiscal: '',
      processoAdministrativo: '',
      exigencias: [],
      observacoes: '',
    };
  }

  const rawProcVal =
    editingRecord.processo !== undefined
      ? (editingRecord.processo || '')
      : (editingRecord.numero ? String(editingRecord.numero).padStart(5, '0') : '');

  const fallbackAnoEdit =
    editingRecord.anoExercicio ||
    (editingRecord.dataEntrada || editingRecord.dataExpedicao || '').match(/\b(20\d{2})\b/)?.[1] ||
    hojeISO.slice(0, 4);
  const fallbackCodEdit = editingRecord.detalhesSST?.codigo || '';
  const parsedEdit = parseProcessoE27(rawProcVal, {
    codigo: fallbackCodEdit,
    ano: fallbackAnoEdit,
  });
  const isNonStandardText =
    Boolean(rawProcVal.trim()) &&
    rawProcVal.trim().toUpperCase() !== 'S/N' &&
    !parsedEdit;
  const blocks = resolveInitialBlocks(rawProcVal, fallbackCodEdit, fallbackAnoEdit);

  const reqNomeEdit = editingRecord.requerente || editingRecord.edificacao || '';
  const propNomeEdit = editingRecord.proprietario?.nomeOuRazaoSocial || '';
  const propDocEdit = editingRecord.proprietario?.cpfOuCnpj || '';
  const reqDocEdit =
    editingRecord.requerenteCpfCnpj !== undefined
      ? (editingRecord.requerenteCpfCnpj || '')
      : (propDocEdit && (!propNomeEdit.trim() || propNomeEdit.trim().toUpperCase() === reqNomeEdit.trim().toUpperCase())
          ? propDocEdit
          : '');

  const tipo = editingRecord.tipoProcesso || editingRecord.tipoDocumento || 'CERTIFICADO DE APROVAÇÃO';
  const rawLoc = (editingRecord.detalhesSST?.localizacao || '').trim();
  const normLoc = rawLoc.toUpperCase().replace(/\s+/g, ' ');
  const normalizedLoc =
    normLoc === 'PASTA INTERNET' || normLoc === 'PRANCHETA'
      ? 'INTERNET'
      : rawLoc || 'PROTOCOLO';

  const editDocGerado = editingRecord.detalhesSST?.docGerado || '';
  const rawEditDataAoDiretor = editingRecord.detalhesSST?.dataAoDiretor || editingRecord.detalhesSST?.aoDiretor || '';
  let editDataAoDiretorISO = '';
  if (rawEditDataAoDiretor.trim() && rawEditDataAoDiretor !== '-' && rawEditDataAoDiretor !== '- - - -') {
    const cleanAoDir = rawEditDataAoDiretor.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanAoDir)) {
      editDataAoDiretorISO = cleanAoDir;
    } else {
      const brFull = cleanAoDir.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
      const brShort = cleanAoDir.match(/^(\d{1,2})\/(\d{1,2})$/);
      if (brFull) {
        const y = brFull[3].length === 2 ? `20${brFull[3]}` : brFull[3];
        editDataAoDiretorISO = `${y}-${brFull[2].padStart(2, '0')}-${brFull[1].padStart(2, '0')}`;
      } else if (brShort) {
        editDataAoDiretorISO = `${fallbackAnoEdit}-${brShort[2].padStart(2, '0')}-${brShort[1].padStart(2, '0')}`;
      }
    }
  }

  const cleanAntigo = cleanProcessLinkValue(editingRecord.detalhesSST?.processoAntigo);
  const cleanNumDocAntigo = cleanProcessLinkValue(editingRecord.detalhesSST?.numDocAntigo);
  const cleanSeguinte = cleanProcessLinkValue(editingRecord.detalhesSST?.processoSeguinte);

  const rawEntrada =
    editingRecord.detalhesSST?.entradaSST ||
    editingRecord.dataEntrada ||
    editingRecord.dataExpedicao ||
    '';
  const parsedEntradaISO = rawEntrada ? adicionarDiasAData(rawEntrada, 0).dataISO : '';
  const entradaISO = /^\d{4}-\d{2}-\d{2}$/.test(parsedEntradaISO) ? parsedEntradaISO : hojeISO;

  const rawValidade = editingRecord.dataTramite || editingRecord.dataValidade || '';
  const parsedValidadeISO = rawValidade ? adicionarDiasAData(rawValidade, 0).dataISO : '';
  const validadeISO = /^\d{4}-\d{2}-\d{2}$/.test(parsedValidadeISO)
    ? parsedValidadeISO
    : adicionarDiasAData(entradaISO, Math.max(0, getDiasPrazoPorTipo(tipo) - 1)).dataISO;

  const isSameAsRequerente =
    Boolean(reqNomeEdit.trim()) &&
    propNomeEdit.trim().toUpperCase() === reqNomeEdit.trim().toUpperCase() &&
    reqDocEdit.trim().toUpperCase() === propDocEdit.trim().toUpperCase();

  return {
    numero: editingRecord.numero,
    processo: rawProcVal,
    is4BlocksMode: !isNonStandardText,
    blocoPrefixo: blocks.prefixo,
    blocoNumero: blocks.numero,
    blocoCodigo: blocks.codigo,
    blocoAno: blocks.ano,
    codigoDocumento: editingRecord.codigoDocumento || '',
    edificacao: editingRecord.edificacao || '',
    requerente: reqNomeEdit,
    requerenteCpfCnpj: reqDocEdit,
    tipoProcesso: tipo,
    classificacaoSolicitacao: editingRecord.detalhesSST?.classificacaoSolicitacao || '',
    origem: editingRecord.origem || editingRecord.obm || '10º GBM - ANGRA DOS REIS',
    localizacao: normalizedLoc,
    docGerado: editDocGerado,
    dataAoDiretor: editDataAoDiretorISO,
    showDocGeradoFields: Boolean(editDocGerado.trim() || editDataAoDiretorISO || rawEditDataAoDiretor.trim()),
    dataPronto: normalizeToISODate(editingRecord.detalhesSST?.dataPronto, parseInt(fallbackAnoEdit, 10) || undefined),
    dataEntregue: normalizeToISODate(editingRecord.detalhesSST?.dataEntregue, parseInt(fallbackAnoEdit, 10) || undefined),
    outrosBilhetes: editingRecord.detalhesSST?.outrosBilhetes || '',
    processoAntigo: cleanAntigo,
    numDocAntigo: cleanNumDocAntigo,
    processoSeguinte: cleanSeguinte,
    showVinculosFields: Boolean(cleanAntigo || cleanNumDocAntigo || cleanSeguinte),
    status: resolveProcessStatusDisplay(editingRecord).mainStatus as StatusType,
    subStatusAnalise: resolveProcessStatusDisplay(editingRecord).subStatusAnalise,
    tipoDocumento: editingRecord.tipoDocumento,
    obm: editingRecord.obm || '10º GBM - ANGRA DOS REIS',
    dataExpedicao: entradaISO,
    dataValidade: validadeISO,
    logradouro: editingRecord.endereco?.logradouro || '',
    numeroEndereco: editingRecord.endereco?.numero || '',
    complemento: editingRecord.endereco?.complemento || '',
    bairro: editingRecord.endereco?.bairro || '',
    municipio: editingRecord.endereco?.municipio || 'Angra dos Reis',
    cep: editingRecord.endereco?.cep || '',
    pontoReferencia: editingRecord.endereco?.pontoReferencia || '',
    repetirRequerente: isSameAsRequerente,
    proprietarioTipoVinculo: editingRecord.proprietario?.tipoVinculo || 'Proprietário / Responsável Legal',
    proprietarioNome: propNomeEdit,
    proprietarioDoc: propDocEdit,
    proprietarioTelefone: editingRecord.proprietario?.telefone || '',
    listaBilhetes: deriveListaBilhetes(editingRecord.id, editingRecord.detalhesSST),
    novoBilheteData: new Date().toLocaleDateString('pt-BR'),
    novoBilheteAutor: editingRecord.fiscalResponsavel?.trim() || 'Fiscal SST 10º GBM',
    fiscalResponsavel: editingRecord.fiscalResponsavel || '',
    matriculaFiscal: editingRecord.matriculaFiscal || '',
    processoAdministrativo: editingRecord.processoAdministrativo || '',
    exigencias: editingRecord.exigencias || [],
    observacoes: editingRecord.observacoes || '',
  };
}

export const RecordModal: React.FC<RecordModalProps> = ({
  isOpen,
  onClose,
  onSave,
  editingRecord,
  nextNumber,
  vocabularySuggestions = [],
}) => {
  const isEditing = Boolean(editingRecord);
  const initialStateRef = useRef<RecordModalInitialState | null>(null);
  if (initialStateRef.current === null) {
    initialStateRef.current = buildInitialModalState(editingRecord, nextNumber);
  }
  const init = initialStateRef.current;
  const didMountSyncRef = useRef(false);
  const lastSyncedRecordKeyRef = useRef<string | null>(
    isOpen ? (editingRecord?.id || 'NEW') : null
  );

  // Form State (já inicializado na primeira renderização para abertura instantânea)
  const [numero, setNumero] = useState<number>(init.numero);
  const [processo, setProcesso] = useState<string>(init.processo);
  const [is4BlocksMode, setIs4BlocksMode] = useState<boolean>(init.is4BlocksMode);
  const [blocoPrefixo, setBlocoPrefixo] = useState<string>(init.blocoPrefixo);
  const [blocoNumero, setBlocoNumero] = useState<string>(init.blocoNumero);
  const [blocoCodigo, setBlocoCodigo] = useState<string>(init.blocoCodigo);
  const [blocoAno, setBlocoAno] = useState<string>(init.blocoAno);
  const blocoPrefixoRef = useRef<HTMLInputElement>(null);
  const blocoNumeroRef = useRef<HTMLInputElement>(null);
  const blocoCodigoRef = useRef<HTMLInputElement>(null);
  const blocoAnoRef = useRef<HTMLInputElement>(null);
  const [codigoDocumento, setCodigoDocumento] = useState(init.codigoDocumento);
  const [edificacao, setEdificacao] = useState(init.edificacao);
  const [requerente, setRequerente] = useState(init.requerente);
  const [requerenteCpfCnpj, setRequerenteCpfCnpj] = useState(init.requerenteCpfCnpj);
  const [tipoProcesso, setTipoProcesso] = useState<string>(init.tipoProcesso);
  const [classificacaoSolicitacao, setClassificacaoSolicitacao] = useState<string>(init.classificacaoSolicitacao);
  const [origem, setOrigem] = useState(init.origem);
  const [localizacao, setLocalizacao] = useState(init.localizacao);
  const [docGerado, setDocGerado] = useState(init.docGerado);
  const [dataAoDiretor, setDataAoDiretor] = useState(init.dataAoDiretor);
  const [showDocGeradoFields, setShowDocGeradoFields] = useState(init.showDocGeradoFields);
  const [dataPronto, setDataPronto] = useState(init.dataPronto);
  const [dataEntregue, setDataEntregue] = useState(init.dataEntregue);
  const [outrosBilhetes, setOutrosBilhetes] = useState(init.outrosBilhetes);
  const [processoAntigo, setProcessoAntigo] = useState(init.processoAntigo);
  const [numDocAntigo, setNumDocAntigo] = useState(init.numDocAntigo);
  const [processoSeguinte, setProcessoSeguinte] = useState(init.processoSeguinte);
  const [showVinculosFields, setShowVinculosFields] = useState(init.showVinculosFields);
  const [status, setStatus] = useState<StatusType>(init.status);
  const [subStatusAnalise, setSubStatusAnalise] = useState<SubStatusAnalise>(init.subStatusAnalise);
  const [tipoDocumento, setTipoDocumento] = useState<DocumentType>(init.tipoDocumento);
  const [obm, setObm] = useState(init.obm);
  const [dataExpedicao, setDataExpedicao] = useState(init.dataExpedicao);
  const [dataValidade, setDataValidade] = useState(init.dataValidade);
  
  // Localização (Opcional - usuário pode preencher livremente quando houver)
  const [logradouro, setLogradouro] = useState(init.logradouro);
  const [numeroEndereco, setNumeroEndereco] = useState(init.numeroEndereco);
  const [complemento, setComplemento] = useState(init.complemento);
  const [bairro, setBairro] = useState(init.bairro);
  const [municipio, setMunicipio] = useState(init.municipio);
  const [cep, setCep] = useState(init.cep);
  const [pontoReferencia, setPontoReferencia] = useState(init.pontoReferencia);

  // Proprietário / Responsável Legal / Síndico (Opcional)
  const [repetirRequerente, setRepetirRequerente] = useState<boolean>(init.repetirRequerente);
  const [proprietarioTipoVinculo, setProprietarioTipoVinculo] = useState(init.proprietarioTipoVinculo);
  const [proprietarioNome, setProprietarioNome] = useState(init.proprietarioNome);
  const [proprietarioDoc, setProprietarioDoc] = useState(init.proprietarioDoc);
  const [proprietarioTelefone, setProprietarioTelefone] = useState(init.proprietarioTelefone);

  // Controle e Relação de Bilhetes do Processo (Seção 4)
  const [listaBilhetes, setListaBilhetes] = useState<BilheteItem[]>(init.listaBilhetes);
  const [isAddingBilheteModal, setIsAddingBilheteModal] = useState(false);
  const [editingBilheteTarget, setEditingBilheteTarget] = useState<{ bilhete: BilheteItem; index: number } | null>(null);
  const [novoDetalheTipo, setNovoDetalheTipo] = useState<'BILHETE' | 'RETORNO'>('BILHETE');
  const [novoBilheteNumero, setNovoBilheteNumero] = useState<string>('');
  const [novoBilheteData, setNovoBilheteData] = useState(init.novoBilheteData);
  const [novoBilheteAutor, setNovoBilheteAutor] = useState(init.novoBilheteAutor);
  const [novoBilheteDespacho, setNovoBilheteDespacho] = useState('');
  const [bilheteFormError, setBilheteFormError] = useState<string | null>(null);

  // Fiscalização (Totalmente editável pelo usuário sem dados inventados)
  const [fiscalResponsavel, setFiscalResponsavel] = useState(init.fiscalResponsavel);
  const [matriculaFiscal, setMatriculaFiscal] = useState(init.matriculaFiscal);
  const [processoAdministrativo, setProcessoAdministrativo] = useState(init.processoAdministrativo);
  
  // Exigências & Obs (Totalmente editável pelo usuário)
  const [exigencias, setExigencias] = useState<string[]>(init.exigencias);
  const [novaExigencia, setNovaExigencia] = useState('');
  const [observacoes, setObservacoes] = useState(init.observacoes);

  // Justificativa para log de auditoria
  const [justificativaAlteracao, setJustificativaAlteracao] = useState('');
  
  // Errors
  const [errors, setErrors] = useState<Record<string, string>>({});

  const syncTipoByCodigo = (codigoDigits: string, baseDate = dataExpedicao) => {
    const matchedTipo = getTipoPorCodigo(codigoDigits, tipoProcesso);
    if (matchedTipo && matchedTipo !== tipoProcesso) {
      setTipoProcesso(matchedTipo);
      const calc = calcularPrazoProcesso({
        dataEntrada: baseDate,
        tipoProcesso: matchedTipo,
        status,
        detalhesSST: buildDetalhesSSTWithBilhetes(
          { ...(editingRecord?.detalhesSST || {}), dataPronto: dataPronto.trim() },
          listaBilhetes,
          outrosBilhetes.trim()
        ),
      });
      if (calc.dataLimiteISO) {
        setDataValidade(calc.dataLimiteISO);
      }
    }
  };

  const handleTipoProcessoChange = (novoTipo: string) => {
    const prevDefaultCode = getCodigoPorTipo(tipoProcesso, dataExpedicao);
    const nextDefaultCode = getCodigoPorTipo(novoTipo, dataExpedicao);
    setTipoProcesso(novoTipo);

    const calc = calcularPrazoProcesso({
      dataEntrada: dataExpedicao,
      tipoProcesso: novoTipo,
      status,
      detalhesSST: buildDetalhesSSTWithBilhetes(
        { ...(editingRecord?.detalhesSST || {}), dataPronto: dataPronto.trim() },
        listaBilhetes,
        outrosBilhetes.trim()
      ),
    });
    if (calc.dataLimiteISO) {
      setDataValidade(calc.dataLimiteISO);
    }

    const curCod = blocoCodigo.trim();
    const shouldSyncCode =
      !curCod ||
      curCod === prevDefaultCode ||
      getTipoPorCodigo(curCod, novoTipo) !== null;

    if (shouldSyncCode) {
      setBlocoCodigo(nextDefaultCode);
      if (!is4BlocksMode && nextDefaultCode) {
        const parsedProc = parseProcessoE27(processo);
        if (parsedProc?.isE27 && parsedProc.ano) {
          setProcesso(`E27/${parsedProc.numeroPadded}/${nextDefaultCode}/${parsedProc.ano}`);
        }
      }
    }
  };

  const handleBlocoCodigoChange = (raw: string) => {
    const hasSlash = raw.includes('/');
    const digits = raw.replace(/[^\d]/g, '').slice(0, 6);
    setBlocoCodigo(digits);
    syncTipoByCodigo(digits);
    if (hasSlash) {
      blocoAnoRef.current?.focus();
    }
  };

  const handleDataEntradaChange = (novaData: string) => {
    const prevDefaultCode = getCodigoPorTipo(tipoProcesso, dataExpedicao);
    const nextDefaultCode = getCodigoPorTipo(tipoProcesso, novaData);
    setDataExpedicao(novaData);
    if (/^\d{4}-\d{2}-\d{2}$/.test(novaData) && !isEditing) {
      setBlocoAno(novaData.slice(0, 4));
      if (nextDefaultCode && (!blocoCodigo.trim() || blocoCodigo.trim() === prevDefaultCode)) {
        setBlocoCodigo(nextDefaultCode);
      }
    }
    const calc = calcularPrazoProcesso({
      dataEntrada: novaData,
      tipoProcesso,
      status,
      detalhesSST: buildDetalhesSSTWithBilhetes(
        { ...(editingRecord?.detalhesSST || {}), dataPronto: dataPronto.trim() },
        listaBilhetes,
        outrosBilhetes.trim()
      ),
    });
    if (calc.dataLimiteISO) {
      setDataValidade(calc.dataLimiteISO);
    }
  };

  const composeFromBlocks = (pref: string, num: string, cod: string, ano: string): string => {
    const numDigits = num.replace(/[^\d]/g, '');
    if (!numDigits) return '';
    const prefClean = pref.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'E27';
    const codDigits = cod.replace(/[^\d]/g, '');
    const anoDigits = ano.replace(/[^\d]/g, '');
    const anoFinal =
      anoDigits.length === 4
        ? anoDigits
        : anoDigits.length === 2
        ? `20${anoDigits}`
        : (dataExpedicao ? dataExpedicao.slice(0, 4) : String(new Date().getFullYear()));
    if (codDigits) {
      const numPadded = numDigits.length >= 4 ? numDigits : numDigits.padStart(4, '0');
      return `${prefClean}/${numPadded}/${codDigits}/${anoFinal}`;
    }
    return numDigits.padStart(5, '0');
  };

  const applyValueToBlocks = (
    rawVal: string,
    fallbackCodigo?: string,
    fallbackAno?: string,
    syncTipoFromCode = false
  ) => {
    const trimmed = rawVal.trim().toUpperCase();
    const partsMatch = trimmed.match(/^([A-Z]-?\d+)\s*\/\s*(\d{1,7})\s*\/\s*(\d{0,6})\s*\/\s*(\d{2,4})$/);
    if (partsMatch) {
      const codExtracted = partsMatch[3] || fallbackCodigo || '';
      setBlocoPrefixo(partsMatch[1].replace('-', ''));
      setBlocoNumero(partsMatch[2]);
      setBlocoCodigo(codExtracted);
      const y = partsMatch[4];
      setBlocoAno(y.length === 2 ? `20${y}` : y);
      if (syncTipoFromCode && codExtracted) {
        syncTipoByCodigo(codExtracted);
      }
      return true;
    }

    const parsed = parseProcessoE27(trimmed, {
      codigo: fallbackCodigo,
      ano: fallbackAno,
    });
    if (parsed) {
      const codExtracted = parsed.codigo || fallbackCodigo || '';
      setBlocoPrefixo('E27');
      setBlocoNumero(parsed.numeroBruto || String(parsed.numero));
      setBlocoCodigo(codExtracted);
      setBlocoAno(parsed.ano || fallbackAno || getTodayISO().slice(0, 4));
      if (syncTipoFromCode && codExtracted) {
        syncTipoByCodigo(codExtracted);
      }
      return true;
    }

    const onlyDigits = trimmed.replace(/[^\d]/g, '');
    setBlocoPrefixo('E27');
    setBlocoNumero(onlyDigits);
    setBlocoCodigo(fallbackCodigo || '');
    setBlocoAno(fallbackAno || getTodayISO().slice(0, 4));
    return false;
  };

  const handleToggleCadastroLineMode = () => {
    if (is4BlocksMode) {
      const composed = composeFromBlocks(blocoPrefixo, blocoNumero, blocoCodigo, blocoAno);
      setProcesso(composed);
      setIs4BlocksMode(false);
    } else {
      const fallbackAno = dataExpedicao ? dataExpedicao.slice(0, 4) : getTodayISO().slice(0, 4);
      applyValueToBlocks(
        processo,
        blocoCodigo || editingRecord?.detalhesSST?.codigo || getCodigoPorTipo(tipoProcesso, dataExpedicao),
        fallbackAno,
        true
      );
      setIs4BlocksMode(true);
    }
  };

  useEffect(() => {
    const recordKey = isOpen ? (editingRecord?.id || 'NEW') : null;
    if (!didMountSyncRef.current) {
      didMountSyncRef.current = true;
      lastSyncedRecordKeyRef.current = recordKey;
      return;
    }
    if (recordKey === lastSyncedRecordKeyRef.current) {
      return;
    }
    lastSyncedRecordKeyRef.current = recordKey;
    if (editingRecord) {
      setNumero(editingRecord.numero);
      const rawProcVal =
        editingRecord.processo !== undefined
          ? (editingRecord.processo || '')
          : (editingRecord.numero ? String(editingRecord.numero).padStart(5, '0') : '');
      setProcesso(rawProcVal);

      const fallbackAnoEdit =
        editingRecord.anoExercicio ||
        (editingRecord.dataEntrada || editingRecord.dataExpedicao || '').match(/\b(20\d{2})\b/)?.[1] ||
        getTodayISO().slice(0, 4);
      const fallbackCodEdit = editingRecord.detalhesSST?.codigo || '';
      const parsedEdit = parseProcessoE27(rawProcVal, {
        codigo: fallbackCodEdit,
        ano: fallbackAnoEdit,
      });

      const isNonStandardText =
        Boolean(rawProcVal.trim()) &&
        rawProcVal.trim().toUpperCase() !== 'S/N' &&
        !parsedEdit;

      setIs4BlocksMode(!isNonStandardText);
      applyValueToBlocks(rawProcVal, fallbackCodEdit, fallbackAnoEdit);

      const reqNomeEdit = editingRecord.requerente || editingRecord.edificacao || '';
      const propNomeEdit = editingRecord.proprietario?.nomeOuRazaoSocial || '';
      const propDocEdit = editingRecord.proprietario?.cpfOuCnpj || '';
      const reqDocEdit =
        editingRecord.requerenteCpfCnpj !== undefined
          ? (editingRecord.requerenteCpfCnpj || '')
          : (propDocEdit && (!propNomeEdit.trim() || propNomeEdit.trim().toUpperCase() === reqNomeEdit.trim().toUpperCase())
              ? propDocEdit
              : '');

      setCodigoDocumento(editingRecord.codigoDocumento || '');
      setEdificacao(editingRecord.edificacao || '');
      setRequerente(reqNomeEdit);
      setRequerenteCpfCnpj(reqDocEdit);
      const tipo = editingRecord.tipoProcesso || editingRecord.tipoDocumento || 'CERTIFICADO DE APROVAÇÃO';
      setTipoProcesso(tipo);
      setClassificacaoSolicitacao(editingRecord.detalhesSST?.classificacaoSolicitacao || '');
      setOrigem(editingRecord.origem || editingRecord.obm || '10º GBM - ANGRA DOS REIS');
      const rawLoc = (editingRecord.detalhesSST?.localizacao || '').trim();
      const normLoc = rawLoc.toUpperCase().replace(/\s+/g, ' ');
      const normalizedLoc =
        normLoc === 'PASTA INTERNET' || normLoc === 'PRANCHETA'
          ? 'INTERNET'
          : rawLoc || 'PROTOCOLO';
      setLocalizacao(normalizedLoc);
      const editDocGerado = editingRecord.detalhesSST?.docGerado || '';
      const rawEditDataAoDiretor = editingRecord.detalhesSST?.dataAoDiretor || editingRecord.detalhesSST?.aoDiretor || '';
      const fallbackAnoDoc =
        editingRecord.anoExercicio ||
        (editingRecord.dataEntrada || editingRecord.dataExpedicao || '').match(/\b(20\d{2})\b/)?.[1] ||
        getTodayISO().slice(0, 4);
      let editDataAoDiretorISO = '';
      if (rawEditDataAoDiretor.trim() && rawEditDataAoDiretor !== '-' && rawEditDataAoDiretor !== '- - - -') {
        const cleanAoDir = rawEditDataAoDiretor.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(cleanAoDir)) {
          editDataAoDiretorISO = cleanAoDir;
        } else {
          const brFull = cleanAoDir.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
          const brShort = cleanAoDir.match(/^(\d{1,2})\/(\d{1,2})$/);
          if (brFull) {
            const y = brFull[3].length === 2 ? `20${brFull[3]}` : brFull[3];
            editDataAoDiretorISO = `${y}-${brFull[2].padStart(2, '0')}-${brFull[1].padStart(2, '0')}`;
          } else if (brShort) {
            editDataAoDiretorISO = `${fallbackAnoDoc}-${brShort[2].padStart(2, '0')}-${brShort[1].padStart(2, '0')}`;
          }
        }
      }
      setDocGerado(editDocGerado);
      setDataAoDiretor(editDataAoDiretorISO);
      setShowDocGeradoFields(Boolean(editDocGerado.trim() || editDataAoDiretorISO || rawEditDataAoDiretor.trim()));
      setDataPronto(normalizeToISODate(editingRecord.detalhesSST?.dataPronto, parseInt(fallbackAnoDoc, 10) || undefined));
      setDataEntregue(normalizeToISODate(editingRecord.detalhesSST?.dataEntregue, parseInt(fallbackAnoDoc, 10) || undefined));
      setOutrosBilhetes(editingRecord.detalhesSST?.outrosBilhetes || '');
      const cleanAntigo = cleanProcessLinkValue(editingRecord.detalhesSST?.processoAntigo);
      const cleanNumDocAntigo = cleanProcessLinkValue(editingRecord.detalhesSST?.numDocAntigo);
      const cleanSeguinte = cleanProcessLinkValue(editingRecord.detalhesSST?.processoSeguinte);
      setProcessoAntigo(cleanAntigo);
      setNumDocAntigo(cleanNumDocAntigo);
      setProcessoSeguinte(cleanSeguinte);
      setShowVinculosFields(Boolean(cleanAntigo || cleanNumDocAntigo || cleanSeguinte));
      const resolvedEditStatus = resolveProcessStatusDisplay(editingRecord);
      setStatus(resolvedEditStatus.mainStatus as StatusType);
      setSubStatusAnalise(resolvedEditStatus.subStatusAnalise);
      setTipoDocumento(editingRecord.tipoDocumento);
      setObm(editingRecord.obm || '10º GBM - ANGRA DOS REIS');
      
      const rawEntrada =
        editingRecord.detalhesSST?.entradaSST ||
        editingRecord.dataEntrada ||
        editingRecord.dataExpedicao ||
        '';
      const parsedEntradaISO = rawEntrada ? adicionarDiasAData(rawEntrada, 0).dataISO : '';
      const entradaISO = /^\d{4}-\d{2}-\d{2}$/.test(parsedEntradaISO)
        ? parsedEntradaISO
        : getTodayISO();
      setDataExpedicao(entradaISO);

      const rawValidade = editingRecord.dataTramite || editingRecord.dataValidade || '';
      const parsedValidadeISO = rawValidade ? adicionarDiasAData(rawValidade, 0).dataISO : '';
      if (/^\d{4}-\d{2}-\d{2}$/.test(parsedValidadeISO)) {
        setDataValidade(parsedValidadeISO);
      } else {
        const prazo = adicionarDiasAData(entradaISO, Math.max(0, getDiasPrazoPorTipo(tipo) - 1));
        setDataValidade(prazo.dataISO);
      }
      
      setLogradouro(editingRecord.endereco?.logradouro || '');
      setNumeroEndereco(editingRecord.endereco?.numero || '');
      setComplemento(editingRecord.endereco?.complemento || '');
      setBairro(editingRecord.endereco?.bairro || '');
      setMunicipio(editingRecord.endereco?.municipio || 'Angra dos Reis');
      setCep(editingRecord.endereco?.cep || '');
      setPontoReferencia(editingRecord.endereco?.pontoReferencia || '');

      setProprietarioTipoVinculo(editingRecord.proprietario?.tipoVinculo || 'Proprietário / Responsável Legal');
      setProprietarioNome(propNomeEdit);
      setProprietarioDoc(propDocEdit);
      setProprietarioTelefone(editingRecord.proprietario?.telefone || '');

      const isSameAsRequerente =
        Boolean(reqNomeEdit.trim()) &&
        propNomeEdit.trim().toUpperCase() === reqNomeEdit.trim().toUpperCase() &&
        reqDocEdit.trim().toUpperCase() === propDocEdit.trim().toUpperCase();
      setRepetirRequerente(isSameAsRequerente);

      setFiscalResponsavel(editingRecord.fiscalResponsavel || '');
      setMatriculaFiscal(editingRecord.matriculaFiscal || '');
      setProcessoAdministrativo(editingRecord.processoAdministrativo || '');

      setListaBilhetes(deriveListaBilhetes(editingRecord.id, editingRecord.detalhesSST));
      setIsAddingBilheteModal(false);
      setEditingBilheteTarget(null);
      setNovoDetalheTipo('BILHETE');
      setNovoBilheteNumero('');
      setNovoBilheteData(new Date().toLocaleDateString('pt-BR'));
      setNovoBilheteAutor(editingRecord.fiscalResponsavel?.trim() || 'Fiscal SST 10º GBM');
      setNovoBilheteDespacho('');
      setBilheteFormError(null);

      setExigencias(editingRecord.exigencias || []);
      setObservacoes(editingRecord.observacoes || '');
      setJustificativaAlteracao('');
    } else {
      // New record - limpo e pronto para preenchimento, SEM inventar dados
      const hojeISO = getTodayISO();
      const anoAtual = hojeISO.slice(0, 4);
      setNumero(nextNumber);
      setProcesso('');
      setIs4BlocksMode(true);
      setBlocoPrefixo('E27');
      setBlocoNumero('');
      setBlocoCodigo(getCodigoPorTipo('CERTIFICADO DE APROVAÇÃO'));
      setBlocoAno(anoAtual);
      setCodigoDocumento('');
      setEdificacao('');
      setRequerente('');
      setRequerenteCpfCnpj('');
      setTipoProcesso('CERTIFICADO DE APROVAÇÃO');
      setClassificacaoSolicitacao('');
      setOrigem('10º GBM - ANGRA DOS REIS');
      setLocalizacao('PROTOCOLO');
      setDocGerado('');
      setDataAoDiretor('');
      setShowDocGeradoFields(false);
      setDataPronto('');
      setDataEntregue('');
      setOutrosBilhetes('');
      setProcessoAntigo('');
      setNumDocAntigo('');
      setProcessoSeguinte('');
      setShowVinculosFields(false);
      setStatus('EM ANÁLISE');
      setSubStatusAnalise('');
      setTipoDocumento('Notificação');
      setObm('10º GBM - ANGRA DOS REIS');
      setDataExpedicao(hojeISO);
      
      const prazoInicial = adicionarDiasAData(hojeISO, Math.max(0, getDiasPrazoPorTipo('CERTIFICADO DE APROVAÇÃO') - 1));
      setDataValidade(prazoInicial.dataISO);
      
      setLogradouro('');
      setNumeroEndereco('');
      setComplemento('');
      setBairro('');
      setMunicipio('Angra dos Reis');
      setCep('');
      setPontoReferencia('');

      setRepetirRequerente(false);
      setProprietarioTipoVinculo('Proprietário / Responsável Legal');
      setProprietarioNome('');
      setProprietarioDoc('');
      setProprietarioTelefone('');

      setFiscalResponsavel('');
      setMatriculaFiscal('');
      setProcessoAdministrativo('');

      setListaBilhetes([]);
      setIsAddingBilheteModal(false);
      setEditingBilheteTarget(null);
      setNovoDetalheTipo('BILHETE');
      setNovoBilheteNumero('');
      setNovoBilheteData(new Date().toLocaleDateString('pt-BR'));
      setNovoBilheteAutor('Fiscal SST 10º GBM');
      setNovoBilheteDespacho('');
      setBilheteFormError(null);

      setExigencias([]);
      setObservacoes('');
      setJustificativaAlteracao('');
    }
    setErrors({});
  }, [editingRecord, nextNumber, isOpen]);

  if (!isOpen) return null;

  const handleAddExigencia = () => {
    if (!novaExigencia.trim()) return;
    setExigencias((prev) => [...prev, novaExigencia.trim()]);
    setNovaExigencia('');
  };

  const handleRemoveExigencia = (index: number) => {
    setExigencias((prev) => prev.filter((_, i) => i !== index));
  };

  const getNextNumeroForTipo = (tipo: 'BILHETE' | 'RETORNO', lista: BilheteItem[]): string => {
    const count = lista.filter((item) => {
      if (tipo === 'RETORNO') {
        return item.tipoDetalhe === 'RETORNO' || item.tipo === 'ultimo' || /retorno/i.test(item.rotulo || '');
      }
      return item.tipoDetalhe === 'BILHETE' || (!item.tipoDetalhe && item.tipo !== 'ultimo' && !/retorno/i.test(item.rotulo || ''));
    }).length;
    return String(count + 1);
  };

  const listaBilhetesExibicao: BilheteItem[] = listaBilhetes.map((b) =>
    b.autoContagemDias
      ? { ...b, dias: calcularDiasDecorridosBilhete(b.data, dataPronto.trim()) }
      : b
  );

  const recalcDeadlineForLista = (nextLista: BilheteItem[], nextOutrosOverride?: string) => {
    const calc = calcularPrazoProcesso({
      dataEntrada: dataExpedicao,
      tipoProcesso,
      status,
      detalhesSST: buildDetalhesSSTWithBilhetes(
        { ...(editingRecord?.detalhesSST || {}), dataPronto: dataPronto.trim() },
        nextLista,
        (nextOutrosOverride !== undefined ? nextOutrosOverride : outrosBilhetes).trim()
      ),
    });
    if (calc.dataLimiteISO) {
      setDataValidade(calc.dataLimiteISO);
    }
  };

  const handleStartEditBilheteModal = (bilhete: BilheteItem, index: number) => {
    const tipoDetectado: 'BILHETE' | 'RETORNO' =
      bilhete.tipoDetalhe === 'RETORNO' ||
      bilhete.tipo === 'ultimo' ||
      /retorno/i.test(bilhete.rotulo || '')
        ? 'RETORNO'
        : 'BILHETE';

    const rotuloTrim = (bilhete.rotulo || '').trim();
    const matchNum =
      rotuloTrim.match(/^(?:Bilhete|Retorno)\s+([A-Z0-9-]+)$/i)?.[1] ||
      rotuloTrim.match(/^(\d+)º/)?.[1] ||
      String(index + 1);

    setEditingBilheteTarget({ bilhete, index });
    setNovoDetalheTipo(tipoDetectado);
    setNovoBilheteNumero(matchNum.toUpperCase());
    setNovoBilheteData(
      bilhete.data ? formatDateBR(bilhete.data) : new Date().toLocaleDateString('pt-BR')
    );
    setNovoBilheteAutor(
      bilhete.autor?.trim() || fiscalResponsavel.trim() || 'Fiscal SST 10º GBM'
    );
    setNovoBilheteDespacho(bilhete.despacho || '');
    setBilheteFormError(null);
    setIsAddingBilheteModal(true);
  };

  const handleSaveBilheteInModal = () => {
    setBilheteFormError(null);
    if (!novoBilheteData.trim()) {
      setBilheteFormError('Informe a data do bilhete ou retorno (DD/MM/AAAA).');
      return;
    }

    const totalBilhetesAtuais = listaBilhetes.filter(
      (b) =>
        b.tipoDetalhe === 'BILHETE' ||
        (b.tipoDetalhe !== 'RETORNO' &&
          b.tipo !== 'ultimo' &&
          !/retorno/i.test(b.rotulo || '') &&
          !/retorno/i.test(b.statusOuParecer || ''))
    ).length;

    if (!editingBilheteTarget && novoDetalheTipo === 'BILHETE' && totalBilhetesAtuais >= LIMITE_MAX_BILHETES_PROCESSO) {
      setBilheteFormError(`Limite máximo de ${LIMITE_MAX_BILHETES_PROCESSO} bilhetes por processo atingido.`);
      return;
    }

    const dataFormatada = formatDateBR(novoBilheteData.trim());
    const diasCalculados = calcularDiasDecorridosBilhete(dataFormatada, dataPronto.trim());
    const proximoNumero = listaBilhetes.length + 1;
    const numeroFinal = novoBilheteNumero.trim() || getNextNumeroForTipo(novoDetalheTipo, listaBilhetes);
    const detalheRotulo = novoDetalheTipo === 'RETORNO' ? `Retorno ${numeroFinal}` : `Bilhete ${numeroFinal}`;
    const parecerFinal = `${novoDetalheTipo} ${numeroFinal}`.toUpperCase();
    const autorRegistro = novoBilheteAutor.trim() || fiscalResponsavel.trim() || 'Fiscal SST 10º GBM';

    if (editingBilheteTarget) {
      const targetIdx = editingBilheteTarget.index;
      const oldItem = editingBilheteTarget.bilhete;
      const oldWasBilhete =
        oldItem.tipoDetalhe === 'BILHETE' ||
        (oldItem.tipoDetalhe !== 'RETORNO' &&
          oldItem.tipo !== 'ultimo' &&
          !/retorno/i.test(oldItem.rotulo || '') &&
          !/retorno/i.test(oldItem.statusOuParecer || ''));
      const preservedOrigem =
        novoDetalheTipo === 'RETORNO'
          ? oldItem.dataBilheteOrigem || (oldWasBilhete && oldItem.data ? formatDateBR(oldItem.data) : undefined)
          : undefined;
      const { dataBilheteOrigem: _ignoredOrigem, ...oldItemWithoutOrigem } = oldItem;

      const updatedItem: BilheteItem = {
        ...oldItemWithoutOrigem,
        tipo: novoDetalheTipo === 'RETORNO' ? 'ultimo' : oldItem.tipo === 'primeiro' ? 'primeiro' : 'intermediario',
        tipoDetalhe: novoDetalheTipo,
        rotulo: detalheRotulo,
        data: dataFormatada,
        ...(preservedOrigem ? { dataBilheteOrigem: preservedOrigem } : {}),
        dias: String(diasCalculados),
        autoContagemDias: true,
        statusOuParecer: parecerFinal,
        despacho: novoBilheteDespacho.trim() || `${detalheRotulo} atualizado por ${autorRegistro}.`,
        autor: autorRegistro,
      };

      const novaLista = listaBilhetes.map((item, idx) =>
        idx === targetIdx ? updatedItem : item
      );
      const shouldUpdateOutros =
        targetIdx === novaLista.length - 1 ||
        novoDetalheTipo === 'RETORNO' ||
        outrosBilhetes.trim() === (oldItem.statusOuParecer || '').trim();
      const nextOutros = shouldUpdateOutros ? parecerFinal : outrosBilhetes;

      setListaBilhetes(novaLista);
      setOutrosBilhetes(nextOutros);
      if (isEmAnaliseStatus(status)) {
        setStatus('EM ANÁLISE');
        setSubStatusAnalise(novoDetalheTipo === 'RETORNO' ? 'RETORNANDO' : 'AGUARDANDO');
      }
      recalcDeadlineForLista(novaLista, nextOutros);
      setIsAddingBilheteModal(false);
      setEditingBilheteTarget(null);
      setNovoBilheteNumero('');
      setNovoBilheteDespacho('');
      return;
    }

    const novoItem: BilheteItem = {
      id: `b-manual-${Date.now()}`,
      ordem: proximoNumero,
      tipo: novoDetalheTipo === 'RETORNO' ? 'ultimo' : proximoNumero === 1 ? 'primeiro' : 'intermediario',
      tipoDetalhe: novoDetalheTipo,
      rotulo: detalheRotulo,
      data: dataFormatada,
      dias: String(diasCalculados),
      autoContagemDias: true,
      statusOuParecer: parecerFinal,
      despacho: novoBilheteDespacho.trim() || `${detalheRotulo} registrado por ${autorRegistro}.`,
      autor: autorRegistro,
    };

    const nextLista = [...listaBilhetes, novoItem];
    const nextOutros = parecerFinal || outrosBilhetes;
    setListaBilhetes(nextLista);
    setOutrosBilhetes(nextOutros);
    if (isEmAnaliseStatus(status)) {
      setStatus('EM ANÁLISE');
      setSubStatusAnalise(novoDetalheTipo === 'RETORNO' ? 'RETORNANDO' : 'AGUARDANDO');
    }
    recalcDeadlineForLista(nextLista, nextOutros);
    setIsAddingBilheteModal(false);
    setEditingBilheteTarget(null);
    setNovoBilheteNumero('');
    setNovoBilheteDespacho('');
  };

  const handleRemoveBilheteInModal = (index: number) => {
    const removedItem = listaBilhetes[index];
    const nextLista = listaBilhetes.filter((_, idx) => idx !== index);
    const deletedStatus = (removedItem?.statusOuParecer || '').trim();
    const nextOutros =
      nextLista.length === 0
        ? ''
        : deletedStatus && deletedStatus === outrosBilhetes.trim()
        ? (nextLista[nextLista.length - 1]?.statusOuParecer || '')
        : outrosBilhetes;

    setListaBilhetes(nextLista);
    setOutrosBilhetes(nextOutros);
    if (isEmAnaliseStatus(status)) {
      setStatus('EM ANÁLISE');
      setSubStatusAnalise(
        nextLista.length === 0
          ? ''
          : inferSubStatusFromBilhetes(
              { outrosBilhetes: nextOutros, listaBilhetes: nextLista },
              editingRecord?.id || 'modal'
            )
      );
    }
    recalcDeadlineForLista(nextLista, nextOutros);
    if (editingBilheteTarget?.index === index) {
      setEditingBilheteTarget(null);
      setIsAddingBilheteModal(false);
    } else if (editingBilheteTarget && editingBilheteTarget.index > index) {
      setEditingBilheteTarget({
        bilhete: editingBilheteTarget.bilhete,
        index: editingBilheteTarget.index - 1,
      });
    }
  };

  const validate = (): boolean => {
    const newErrors: Record<string, string> = {};
    if (!edificacao.trim()) {
      newErrors.edificacao = 'O nome do requerente / edificação é obrigatório.';
    }
    if (!dataExpedicao) {
      newErrors.dataExpedicao = 'A data de entrada na SST é obrigatória.';
    }
    if (!obm) {
      newErrors.obm = 'Selecione a Unidade / OBM responsável.';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    const cleanProcesso = is4BlocksMode
      ? composeFromBlocks(blocoPrefixo, blocoNumero, blocoCodigo, blocoAno)
      : processo.trim().toUpperCase();
    const parsedE27 = parseProcessoE27(cleanProcesso);
    const formattedProcesso = parsedE27?.formattedE27
      ? parsedE27.formattedE27
      : cleanProcesso
      ? (/^\d+$/.test(cleanProcesso) ? cleanProcesso.padStart(5, '0') : cleanProcesso)
      : '';
    const extractedNum = is4BlocksMode
      ? (parseInt(blocoNumero.replace(/[^\d]/g, ''), 10) || numero)
      : (extractProcessoNumero(formattedProcesso) || numero);
    const finalCodigoSST = is4BlocksMode
      ? blocoCodigo.replace(/[^\d]/g, '')
      : (parsedE27?.codigo || editingRecord?.detalhesSST?.codigo || '');
    const finalProcAdm =
      processoAdministrativo.trim() ||
      (parsedE27?.formattedE27 ? parsedE27.formattedE27 : undefined);

    const dataEntregueTrim = dataEntregue.trim();
    const dataEntregueFormatted = dataEntregueTrim
      ? (/^\d{4}-\d{2}-\d{2}$/.test(dataEntregueTrim) ? formatDateBR(dataEntregueTrim) : dataEntregueTrim)
      : '';
    const dataProntoTrim = dataPronto.trim();
    const dataProntoFormatted = dataProntoTrim
      ? (/^\d{4}-\d{2}-\d{2}$/.test(dataProntoTrim) ? formatDateBR(dataProntoTrim) : dataProntoTrim)
      : '';
    const entregaISO = normalizeToISODate(dataEntregueTrim, parseInt(dataExpedicao.slice(0, 4), 10) || undefined);
    const prontoISO = normalizeToISODate(dataProntoTrim, parseInt(dataExpedicao.slice(0, 4), 10) || undefined);
    const diasEntregaCalc =
      entregaISO && prontoISO && entregaISO >= prontoISO
        ? String(diffDaysISO(prontoISO, entregaISO))
        : entregaISO
        ? (editingRecord?.detalhesSST?.diasEntrega ?? '')
        : '';

    const finalMainStatus: StatusType = isEmAnaliseStatus(status) ? 'EM ANÁLISE' : status;
    const finalSituacaoSST =
      finalMainStatus === 'EM ANÁLISE'
        ? (subStatusAnalise || 'EM ANÁLISE')
        : (!editingRecord ||
            finalMainStatus !== editingRecord.status ||
            !editingRecord.detalhesSST?.situacao ||
            isEmAnaliseStatus(editingRecord.detalhesSST.situacao)
            ? finalMainStatus
            : editingRecord.detalhesSST.situacao);
    const statusLogLabel =
      finalMainStatus === 'EM ANÁLISE' && subStatusAnalise
        ? `EM ANÁLISE (${subStatusAnalise})`
        : finalMainStatus;

    const nextDetalhesSST = buildDetalhesSSTWithBilhetes(
      {
        ...(editingRecord?.detalhesSST || {}),
        codigo: finalCodigoSST,
        entradaSST: formatDateBR(dataExpedicao),
        situacao: finalSituacaoSST,
        localizacao: localizacao.trim(),
        docGerado: docGerado.trim(),
        dataAoDiretor: dataAoDiretor.trim()
          ? (/^\d{4}-\d{2}-\d{2}$/.test(dataAoDiretor.trim()) ? formatDateBR(dataAoDiretor.trim()) : dataAoDiretor.trim())
          : '',
        aoDiretor: dataAoDiretor.trim()
          ? (/^\d{4}-\d{2}-\d{2}$/.test(dataAoDiretor.trim()) ? formatDateBR(dataAoDiretor.trim()) : dataAoDiretor.trim())
          : '',
        dataPronto: dataProntoFormatted,
        dataEntregue: dataEntregueFormatted,
        diasEntrega: diasEntregaCalc,
        outrosBilhetes: outrosBilhetes.trim(),
        processoAntigo: cleanProcessLinkValue(processoAntigo),
        numDocAntigo: cleanProcessLinkValue(numDocAntigo).toUpperCase(),
        processoSeguinte: cleanProcessLinkValue(processoSeguinte),
        classificacaoSolicitacao: classificacaoSolicitacao.trim() || undefined,
      },
      listaBilhetesExibicao,
      outrosBilhetes.trim()
    );

    const prazoRecalc = calcularPrazoProcesso({
      dataEntrada: dataExpedicao,
      tipoProcesso: tipoProcesso.trim() || 'Processo de Regularização',
      status: finalMainStatus,
      detalhesSST: nextDetalhesSST,
    });
    const finalDataValidade =
      (prazoRecalc.prazoBilheteAtivo || prazoRecalc.hasRetornoContinuo || prazoRecalc.indeferidoPorDecursoBilhete) && prazoRecalc.dataLimiteISO
        ? prazoRecalc.dataLimiteISO
        : dataValidade
        ? dataValidade
        : null;

    const updatedRecord: BuildingNotification = {
      id: editingRecord ? editingRecord.id : `notif-${Date.now()}`,
      numero: extractedNum,
      processo: formattedProcesso,
      codigoDocumento: codigoDocumento || (formattedProcesso ? `Processo ${formattedProcesso}` : 'S/N'),
      edificacao: (requerente.trim() || edificacao.trim()),
      requerente: (requerente.trim() || edificacao.trim()),
      requerenteCpfCnpj: requerenteCpfCnpj.trim(),
      tipoProcesso: tipoProcesso.trim() || 'Processo de Regularização',
      origem: origem.trim() || obm,
      status: finalMainStatus,
      tipoDocumento,
      obm,
      dataExpedicao,
      dataEntrada: dataExpedicao,
      dataValidade: finalDataValidade,
      dataTramite: finalDataValidade,
      oculto: editingRecord ? editingRecord.oculto : false,
      endereco: {
        logradouro: logradouro.trim(),
        numero: numeroEndereco.trim() || '',
        complemento: complemento.trim() || undefined,
        bairro: bairro.trim(),
        municipio: municipio.trim(),
        cep: cep.trim() || undefined,
        pontoReferencia: pontoReferencia.trim() || undefined,
      },
      proprietario: {
        nomeOuRazaoSocial: repetirRequerente
          ? (requerente.trim() || edificacao.trim())
          : proprietarioNome.trim(),
        cpfOuCnpj: repetirRequerente
          ? requerenteCpfCnpj.trim()
          : proprietarioDoc.trim(),
        telefone: proprietarioTelefone.trim(),
        email: editingRecord?.proprietario?.email || '',
        tipoVinculo: proprietarioTipoVinculo.trim() || undefined,
        sindicoNome: editingRecord?.proprietario?.sindicoNome || undefined,
        sindicoCpf: editingRecord?.proprietario?.sindicoCpf || undefined,
        sindicoTelefone: editingRecord?.proprietario?.sindicoTelefone || undefined,
      },
      fiscalResponsavel: fiscalResponsavel.trim(),
      matriculaFiscal: matriculaFiscal.trim(),
      processoAdministrativo: finalProcAdm,
      exigencias,
      observacoes: observacoes.trim(),
      historico: editingRecord
        ? [
            {
              id: `log-${Date.now()}`,
              data: `${new Date().toLocaleDateString('pt-BR')} ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
              autor: fiscalResponsavel.trim() || 'Operador do Sistema',
              acao: 'Alteração de Processo',
              detalhes: justificativaAlteracao.trim()
                ? `Edição de ${formattedProcesso ? `processo ${formattedProcesso}` : 'processo (S/N)'}: ${justificativaAlteracao}. Status atual: ${statusLogLabel}.`
                : `Dados do ${formattedProcesso ? `processo ${formattedProcesso}` : 'processo (S/N)'} atualizados. Novo status: ${statusLogLabel}.`,
            },
            ...(editingRecord.historico || []),
          ]
        : [
            {
              id: `log-${Date.now()}`,
              data: `${new Date().toLocaleDateString('pt-BR')} ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`,
              autor: fiscalResponsavel.trim() || 'Operador do Sistema',
              acao: 'Abertura de Processo',
              detalhes: `${formattedProcesso ? `Processo ${formattedProcesso}` : 'Processo (S/N)'} autuado. Requerente: ${requerente || edificacao}. Status: ${statusLogLabel}.`,
            },
          ],
      criadoEm: editingRecord ? editingRecord.criadoEm : new Date().toISOString(),
      atualizadoEm: new Date().toISOString(),
      anoExercicio: /^\d{4}/.test(dataExpedicao)
        ? dataExpedicao.slice(0, 4)
        : editingRecord?.anoExercicio,
      ownerUid: editingRecord?.ownerUid,
      detalhesSST: nextDetalhesSST,
      ...(editingRecord?.dadosDgst ? { dadosDgst: editingRecord.dadosDgst } : {}),
      ...(editingRecord?.dgstResumo ? { dgstResumo: editingRecord.dgstResumo } : {}),
      ...(editingRecord
        ? {
            temDossieDgst: editingRecord.temDossieDgst,
            totalHistorico:
              editingRecord._hydrated === false
                ? (editingRecord.totalHistorico ?? 0) + 1
                : undefined,
            _hydrated: editingRecord._hydrated,
            _sourceVersion: editingRecord._sourceVersion,
          }
        : { _hydrated: true }),
    };

    onSave(updatedRecord, isEditing);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/65 flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white w-full max-w-4xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-red-600 flex items-center justify-center text-white font-bold">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold">
                {isEditing 
                  ? (processo.trim() ? `Editar Processo nº ${processo.trim()}` : 'Editar Processo (S/N)') 
                  : 'Autuar Novo Processo / Requerente'}
              </h2>
              <p className="text-xs text-slate-300">
                {isEditing
                  ? `Atualizando informações de ${requerente || edificacao}`
                  : 'Preencha os dados do processo e do requerente'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Form */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Seção 1: Identificação Básica */}
          <div>
            <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
              <Building className="w-4 h-4 text-red-600" />
              <span>1. Identificação do Processo e Requerente</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-5">
                <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Número do Processo <span className="text-slate-400 font-normal text-[11px]">(opcional)</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleCadastroLineMode}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:text-blue-800 bg-slate-100 hover:bg-blue-50 border border-slate-300 hover:border-blue-300 rounded transition-colors cursor-pointer"
                      title={
                        is4BlocksMode
                          ? 'Alternar para linha única de cadastro (campo livre)'
                          : 'Separar em 4 blocos: E27 / Processo / Código / Ano'
                      }
                    >
                      <ArrowLeftRight className="w-3 h-3" />
                      <span>{is4BlocksMode ? 'Alterar linha (Campo único)' : 'Alterar linha (4 blocos)'}</span>
                    </button>

                    {(is4BlocksMode ? blocoNumero : processo) ? (
                      <button
                        type="button"
                        onClick={() => {
                          setProcesso('');
                          setBlocoNumero('');
                          setBlocoCodigo('');
                        }}
                        className="text-[11px] text-red-600 hover:text-red-700 hover:underline cursor-pointer font-medium"
                        title="Zerar campo do processo"
                      >
                        Zerar
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const sug = String(nextNumber).padStart(5, '0');
                          setProcesso(sug);
                          setBlocoNumero(sug);
                        }}
                        className="text-[11px] text-blue-600 hover:text-blue-700 hover:underline cursor-pointer font-medium"
                        title="Preencher com sugestão sequencial"
                      >
                        Sugerir ({String(nextNumber).padStart(5, '0')})
                      </button>
                    )}
                  </div>
                </div>

                {is4BlocksMode ? (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1.5 focus-within:bg-white focus-within:ring-1 focus-within:ring-red-600 focus-within:border-red-600 transition-colors">
                      <input
                        ref={blocoPrefixoRef}
                        type="text"
                        maxLength={6}
                        value={blocoPrefixo}
                        aria-label="Órgão / Prefixo do Processo"
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw.includes('/')) {
                            const [head, ...rest] = raw.split('/');
                            if (rest.some((r) => r.trim().length > 0)) {
                              applyValueToBlocks(raw, blocoCodigo, blocoAno, true);
                              return;
                            }
                            setBlocoPrefixo(head.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
                            blocoNumeroRef.current?.focus();
                            return;
                          }
                          setBlocoPrefixo(raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
                        }}
                        onPaste={(e) => {
                          const text = e.clipboardData.getData('text');
                          if (text.includes('/')) {
                            e.preventDefault();
                            applyValueToBlocks(text, blocoCodigo, blocoAno, true);
                          }
                        }}
                        placeholder="E27"
                        className="w-12 px-1.5 py-1 text-center text-xs sm:text-sm bg-white border border-slate-200 rounded font-mono font-bold text-slate-900 focus:outline-none focus:border-red-500"
                      />
                      <span className="text-slate-400 font-mono font-bold select-none">/</span>
                      <input
                        ref={blocoNumeroRef}
                        type="text"
                        inputMode="numeric"
                        maxLength={32}
                        value={blocoNumero}
                        aria-label="Número do Processo"
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw.includes('/')) {
                            const cleanParts = raw.split('/').map((s) => s.trim()).filter(Boolean);
                            if (cleanParts.length >= 3) {
                              applyValueToBlocks(raw, blocoCodigo, blocoAno, true);
                              return;
                            }
                            setBlocoNumero(cleanParts[0]?.replace(/[^\d]/g, '').slice(0, 7) || '');
                            blocoCodigoRef.current?.focus();
                            return;
                          }
                          setBlocoNumero(raw.replace(/[^\d]/g, '').slice(0, 7));
                        }}
                        onPaste={(e) => {
                          const text = e.clipboardData.getData('text');
                          if (text.includes('/')) {
                            e.preventDefault();
                            applyValueToBlocks(text, blocoCodigo, blocoAno, true);
                          }
                        }}
                        placeholder="73510"
                        className="min-w-0 flex-1 px-2 py-1 text-center text-xs sm:text-sm bg-white border border-slate-200 rounded font-mono font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-red-500"
                      />
                      <span className="text-slate-400 font-mono font-bold select-none">/</span>
                      <input
                        ref={blocoCodigoRef}
                        type="text"
                        inputMode="numeric"
                        list="sst-codigos-sugeridos"
                        maxLength={6}
                        value={blocoCodigo}
                        aria-label="Código SST"
                        onChange={(e) => handleBlocoCodigoChange(e.target.value)}
                        placeholder="11075"
                        title="Código vinculado ao Tipo de Processo (ex: 11075 = Autorização de Evento)"
                        className="w-[68px] px-1.5 py-1 text-center text-xs sm:text-sm bg-white border border-slate-200 rounded font-mono font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-red-500"
                      />
                      <span className="text-slate-400 font-mono font-bold select-none">/</span>
                      <input
                        ref={blocoAnoRef}
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={blocoAno}
                        aria-label="Ano do Processo"
                        onChange={(e) => setBlocoAno(e.target.value.replace(/[^\d]/g, '').slice(0, 4))}
                        placeholder="2026"
                        className="w-[54px] px-1.5 py-1 text-center text-xs sm:text-sm bg-white border border-slate-200 rounded font-mono font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-red-500"
                      />
                    </div>
                    <datalist id="sst-codigos-sugeridos">
                      {CODIGOS_PROCESSO_LIST.map((item) => (
                        <option key={item.codigo} value={item.codigo}>
                          {item.codigo} - {item.titulo}{item.observacao ? ` (${item.observacao})` : ''}
                        </option>
                      ))}
                    </datalist>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5">
                      <span>Órgão / Nº Processo / Cód. / Ano</span>
                      {blocoNumero.trim() && (
                        <span className="font-mono font-semibold text-blue-800">
                          {composeFromBlocks(blocoPrefixo, blocoNumero, blocoCodigo, blocoAno)}
                        </span>
                      )}
                    </div>
                    {(() => {
                      const infoCod = getDescricaoCodigoSST(blocoCodigo);
                      if (!infoCod) return null;
                      return (
                        <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1 leading-snug">
                          <span className="font-mono font-bold text-slate-800">{infoCod.codigo}</span>: {infoCod.titulo}
                          {infoCod.observacao && (
                            <span className="text-slate-500"> ({infoCod.observacao})</span>
                          )}
                        </p>
                      );
                    })()}
                  </div>
                ) : (
                  <div>
                    <input
                      type="text"
                      maxLength={32}
                      value={processo}
                      onChange={(e) => {
                        const val = e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, '').slice(0, 32);
                        setProcesso(val);
                      }}
                      onBlur={() => {
                        if (processo.trim()) {
                          const parsed = parseProcessoE27(processo);
                          if (parsed?.formattedE27) {
                            setProcesso(parsed.formattedE27);
                            if (parsed.codigo) {
                              setBlocoCodigo(parsed.codigo);
                              syncTipoByCodigo(parsed.codigo);
                            }
                          } else if (/^\d+$/.test(processo.trim())) {
                            setProcesso(processo.trim().padStart(5, '0'));
                          }
                        }
                      }}
                      placeholder="Ex: 73510 ou E27/73510/11075/2026"
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 text-slate-900 font-mono font-bold placeholder:font-sans placeholder:font-normal placeholder:text-slate-400"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Digite apenas o número (ex: <code className="font-mono">73510</code>) e clique em <strong>Alterar linha (4 blocos)</strong> se quiser separar.
                    </p>
                  </div>
                )}
              </div>

              <div className="sm:col-span-7">
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Requerente (Nome / Razão Social) <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="text"
                      value={edificacao}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEdificacao(val);
                        setRequerente(val);
                        if (repetirRequerente) {
                          setProprietarioNome(val);
                        }
                      }}
                      placeholder="Ex: CONDOMÍNIO ITAGUAÍ SHOPPING CENTER"
                      className={`w-full px-3 py-2 text-sm bg-slate-50 border rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-900 uppercase font-medium ${
                        errors.edificacao ? 'border-red-500' : 'border-slate-300'
                      }`}
                    />
                    {errors.edificacao && (
                      <p className="text-xs text-red-600 mt-1">{errors.edificacao}</p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      CNPJ / CPF do Requerente
                    </label>
                    <input
                      type="text"
                      maxLength={32}
                      value={requerenteCpfCnpj}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRequerenteCpfCnpj(val);
                        if (repetirRequerente) {
                          setProprietarioDoc(val);
                        }
                      }}
                      onBlur={() => {
                        const trimmed = requerenteCpfCnpj.trim();
                        if (trimmed) {
                          const formatted = formatCpfCnpj(trimmed);
                          if (formatted && formatted !== '-') {
                            setRequerenteCpfCnpj(formatted);
                            if (repetirRequerente) {
                              setProprietarioDoc(formatted);
                            }
                          }
                        }
                      }}
                      placeholder="00.000.000/0000-00"
                      className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-red-600/20 text-slate-900 font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tipo de Processo (TIPO) <span className="text-red-600">*</span>
                </label>
                <select
                  value={tipoProcesso}
                  onChange={(e) => handleTipoProcessoChange(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-600 text-slate-900 font-semibold cursor-pointer"
                >
                  {TIPOS_PROCESSO_LIST.map((item) => (
                    <option key={item} value={item}>
                      {item} ({PRAZOS_POR_TIPO[item]} dias)
                    </option>
                  ))}
                  {!TIPOS_PROCESSO_LIST.includes(tipoProcesso as any) && (
                    <option value={tipoProcesso}>{tipoProcesso}</option>
                  )}
                </select>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mt-1">
                  <span className="text-blue-700 font-medium">
                    Prazo legal: <strong>{getDiasPrazoPorTipo(tipoProcesso)} dias</strong>
                  </span>
                  {getCodigoPorTipo(tipoProcesso, dataExpedicao) && (
                    <span className="text-slate-600 font-mono">
                      Cód. E27: <strong className="text-slate-900">{getCodigoPorTipo(tipoProcesso, dataExpedicao)}</strong>
                    </span>
                  )}
                </div>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Origem do Processo (ORIGEM)
                </label>
                <input
                  type="text"
                  value={origem}
                  onChange={(e) => setOrigem(e.target.value)}
                  placeholder="Ex: 10º GBM - ANGRA DOS REIS, Protocolo Digital..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 text-slate-800"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Unidade / OBM <span className="text-red-600">*</span>
                </label>
                <select
                  value={obm}
                  onChange={(e) => setObm(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 text-slate-800 font-medium cursor-pointer"
                >
                  {OBM_LIST.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-12">
                <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Classificação da Solicitação (COSCIP — ex: F-7 Parque de Diversão, F-11, G-3, A-1 a A-5)
                  </label>
                  {(() => {
                    const dgstHint = (
                      editingRecord?.dadosDgst?.finalidade ||
                      editingRecord?.dgstResumo?.finalidade ||
                      ''
                    ).trim();
                    if (!dgstHint) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => setClassificacaoSolicitacao(dgstHint)}
                        className="text-[11px] font-medium text-teal-700 hover:underline cursor-pointer"
                        title="Copiar a finalidade vinda do dossiê DGST para este campo"
                      >
                        Usar do DGST: &quot;{dgstHint.slice(0, 42)}{dgstHint.length > 42 ? '…' : ''}&quot;
                      </button>
                    );
                  })()}
                </div>
                <input
                  type="text"
                  list="coscip-classificacao-options"
                  value={classificacaoSolicitacao}
                  onChange={(e) => setClassificacaoSolicitacao(e.target.value)}
                  placeholder={
                    editingRecord?.dadosDgst?.finalidade ||
                    editingRecord?.dgstResumo?.finalidade ||
                    'Ex: F-7 - Parque de diversão / evento temporário, F-11 - Boate, G-3 - Posto de combustível, A-2 - Habitação multifamiliar...'
                  }
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-teal-600 text-slate-800"
                />
                <datalist id="coscip-classificacao-options">
                  {(vocabularySuggestions.length > 0
                    ? vocabularySuggestions
                    : COSCIP_DIVISION_SUGGESTIONS.map((s) => `${s.code} - ${s.desc}`)
                  ).map((suggestion) => (
                    <option key={suggestion} value={suggestion} />
                  ))}
                </datalist>
                <p className="text-[10.5px] text-slate-500 mt-1">
                  Opcional. Se deixado em branco, o sistema usa automaticamente a finalidade do dossiê DGST quando disponível.
                </p>
              </div>
            </div>
          </div>

          {/* Seção 2: Status, Prazos e Trâmite SST */}
          <div>
            <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
              <Calendar className="w-4 h-4 text-blue-600" />
              <span>2. Datas, Prazos e Trâmite da SST</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Data de Entrada na SST <span className="text-red-600">*</span>
                </label>
                <input
                  type="date"
                  value={dataExpedicao}
                  onChange={(e) => handleDataEntradaChange(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-600 text-slate-900 font-mono font-bold"
                  required
                />
                <p className="text-[11px] text-slate-500 mt-1">Marco inicial para contagem do prazo</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Prazo Limite Legal <span className="text-red-600">*</span>
                </label>
                <input
                  type="date"
                  value={dataValidade}
                  onChange={(e) => setDataValidade(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-blue-50/60 border border-blue-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-600 text-blue-950 font-mono font-bold"
                  required
                />
                <p className="text-[11px] text-blue-700 font-medium mt-1">
                  {formatDateBR(dataExpedicao)} ({getDiasPrazoPorTipo(tipoProcesso)}d inclusivo) → {formatDateBR(dataValidade)}
                </p>
              </div>

              {!showDocGeradoFields ? (
                <div className="sm:col-span-2 flex flex-col justify-end">
                  <button
                    type="button"
                    onClick={() => setShowDocGeradoFields(true)}
                    className="w-full px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50/70 hover:bg-blue-100/80 border border-dashed border-blue-300 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Adicionar Doc. Gerado</span>
                  </button>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Clique para informar o DOC. GERADO e a data
                  </p>
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-semibold text-slate-700">
                      DOC. GERADO e Data (Ao Diretor)
                    </label>
                    {!docGerado.trim() && !dataAoDiretor.trim() && (
                      <button
                        type="button"
                        onClick={() => setShowDocGeradoFields(false)}
                        className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
                      >
                        Ocultar
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-lg px-2 py-1 focus-within:bg-white focus-within:ring-1 focus-within:ring-blue-600 focus-within:border-blue-600 transition-colors">
                    <input
                      type="text"
                      value={docGerado}
                      onChange={(e) => setDocGerado(e.target.value.toUpperCase())}
                      placeholder="Ex: DI-1029, LE-112, CAA-345"
                      aria-label="DOC. GERADO"
                      className="min-w-0 flex-1 px-2 py-1 text-xs bg-white border border-slate-200 rounded font-mono font-bold uppercase text-slate-900 placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                    />
                    <span className="text-slate-400 font-bold select-none">·</span>
                    <input
                      type="date"
                      value={dataAoDiretor}
                      onChange={(e) => setDataAoDiretor(e.target.value)}
                      aria-label="Data do DOC. GERADO / Ao Diretor"
                      title="Data do DOC. GERADO / Ao Diretor"
                      className="w-[138px] shrink-0 px-2 py-1 text-xs bg-white border border-slate-200 rounded font-mono font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Documento emitido na SST e data ao Diretor
                  </p>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Data do Pronto (Fim da contagem)
                </label>
                <input
                  type="date"
                  value={dataPronto}
                  onChange={(e) => setDataPronto(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-600 text-slate-900 font-mono font-bold"
                />
                <p className="text-[11px] text-emerald-700 font-medium mt-1">Interrompe a contagem dos dias</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Status Atual (Situação) <span className="text-red-600">*</span>
                </label>
                <select
                  value={status}
                  onChange={(e) => {
                    const nextSt = e.target.value as StatusType;
                    setStatus(nextSt);
                    if (isEmAnaliseStatus(nextSt)) {
                      setSubStatusAnalise((prev) =>
                        prev ||
                        inferSubStatusFromBilhetes(
                          { outrosBilhetes: outrosBilhetes.trim(), listaBilhetes },
                          editingRecord?.id || 'modal'
                        )
                      );
                    } else {
                      setSubStatusAnalise('');
                    }
                  }}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 text-slate-800 font-bold cursor-pointer"
                >
                  {status && !STATUS_LIST.includes(status) && (
                    <option value={status}>{status}</option>
                  )}
                  {STATUS_LIST.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <datalist id="modal-outros-bilhetes-sugestoes">
                {DETALHE_STATUS_LIST.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
                <option value="GERADO DI" />
                <option value="FINALIZADO" />
              </datalist>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Localização do Processo <span className="text-red-600">*</span>
                </label>
                <select
                  value={localizacao}
                  onChange={(e) => setLocalizacao(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 text-slate-800 font-bold cursor-pointer"
                >
                  {localizacao && !LOCALIZACAO_LIST.includes(localizacao) && (
                    <option value={localizacao}>{localizacao}</option>
                  )}
                  {LOCALIZACAO_LIST.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>

              {(() => {
                const ultimoRegistroBilhete =
                  listaBilhetesExibicao.length > 0
                    ? listaBilhetesExibicao[listaBilhetesExibicao.length - 1]
                    : null;
                const totalBilhetes = listaBilhetesExibicao.filter(
                  (b) =>
                    b.tipoDetalhe === 'BILHETE' ||
                    (b.tipoDetalhe !== 'RETORNO' &&
                      b.tipo !== 'ultimo' &&
                      !/retorno/i.test(b.rotulo || '') &&
                      !/retorno/i.test(b.statusOuParecer || ''))
                ).length;
                const totalRetornos = listaBilhetesExibicao.length - totalBilhetes;
                const ultimoEhRetorno = Boolean(
                  ultimoRegistroBilhete &&
                    (ultimoRegistroBilhete.tipoDetalhe === 'RETORNO' ||
                      ultimoRegistroBilhete.tipo === 'ultimo' ||
                      /retorno/i.test(ultimoRegistroBilhete.rotulo || '') ||
                      /retorno/i.test(ultimoRegistroBilhete.statusOuParecer || ''))
                );
                const tituloAtual = ultimoRegistroBilhete
                  ? (ultimoRegistroBilhete.statusOuParecer || ultimoRegistroBilhete.rotulo || '').toUpperCase()
                  : outrosBilhetes.trim() || 'Análise Inicial';

                if (isEmAnaliseStatus(status)) {
                  return (
                    <div className="sm:col-span-4 bg-sky-50/70 border border-sky-200 rounded-lg p-3.5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-slate-900 block">
                            Sub-status de &ldquo;EM ANÁLISE&rdquo;
                          </span>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            AGUARDANDO indica bilhete emitido em aberto · RETORNANDO indica retorno registrado (atualizado pelos bilhetes).
                          </p>
                        </div>
                        <div className="inline-flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setSubStatusAnalise('')}
                            className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                              subStatusAnalise === ''
                                ? 'bg-slate-800 text-white border-slate-800 shadow-2xs'
                                : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                            }`}
                          >
                            Análise Inicial
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubStatusAnalise('AGUARDANDO')}
                            className={`px-2.5 py-1.5 text-[11px] font-bold rounded-md border transition-colors cursor-pointer ${
                              subStatusAnalise === 'AGUARDANDO'
                                ? 'bg-sky-700 text-white border-sky-700 shadow-2xs'
                                : 'bg-white text-sky-800 border-sky-300 hover:bg-sky-100'
                            }`}
                          >
                            AGUARDANDO
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubStatusAnalise('RETORNANDO')}
                            className={`px-2.5 py-1.5 text-[11px] font-bold rounded-md border transition-colors cursor-pointer ${
                              subStatusAnalise === 'RETORNANDO'
                                ? 'bg-blue-700 text-white border-blue-700 shadow-2xs'
                                : 'bg-white text-blue-800 border-blue-300 hover:bg-blue-100'
                            }`}
                          >
                            RETORNANDO
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2.5 border-t border-sky-200/80 items-start">
                        <div className="bg-white/90 border border-sky-200 rounded-lg px-3 py-2 space-y-1">
                          <span className="text-[11px] font-semibold text-slate-600 block">
                            Bilhete / Retorno em que estamos atualmente
                          </span>
                          {ultimoRegistroBilhete ? (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-bold border ${
                                  ultimoEhRetorno
                                    ? 'bg-blue-50 text-blue-900 border-blue-200'
                                    : 'bg-sky-50 text-sky-900 border-sky-200'
                                }`}
                              >
                                {tituloAtual}
                              </span>
                              {ultimoRegistroBilhete.data && (
                                <span className="text-[11px] font-mono font-semibold text-slate-700">
                                  em {formatDateBR(ultimoRegistroBilhete.data)}
                                </span>
                              )}
                              {ultimoRegistroBilhete.dias !== undefined && ultimoRegistroBilhete.dias !== '' && (
                                <span className="text-[11px] font-mono text-slate-600">
                                  ({ultimoRegistroBilhete.dias}d inclusivo)
                                </span>
                              )}
                            </div>
                          ) : outrosBilhetes.trim() ? (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-sky-50 text-sky-900 border border-sky-200">
                                {outrosBilhetes.trim()}
                              </span>
                              <span className="text-[11px] text-slate-500">
                                Sem data detalhada na lista de bilhetes
                              </span>
                            </div>
                          ) : (
                            <p className="text-xs font-medium text-slate-500 pt-0.5">
                              Nenhum bilhete ou retorno lançado ainda (análise inicial).
                            </p>
                          )}
                          <p className="text-[11px] text-slate-500">
                            Total registrado: <strong className="text-slate-700">{totalBilhetes}</strong> bilhete(s) · <strong className="text-slate-700">{totalRetornos}</strong> retorno(s)
                          </p>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            OUTROS BILHETES / Sub-status Bilhete
                          </label>
                          <input
                            type="text"
                            list="modal-outros-bilhetes-sugestoes"
                            value={outrosBilhetes}
                            onChange={(e) => {
                              const val = e.target.value.toUpperCase();
                              setOutrosBilhetes(val);
                              if (val.includes('RETORNO')) {
                                setSubStatusAnalise('RETORNANDO');
                              } else if (val.includes('BILHETE')) {
                                setSubStatusAnalise('AGUARDANDO');
                              } else if (!val.trim() && listaBilhetes.length === 0) {
                                setSubStatusAnalise('');
                              }
                            }}
                            placeholder="Ex: BILHETE 1, RETORNO 1, BILHETE 2..."
                            className="w-full px-3 py-2 text-xs bg-white border border-sky-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 text-slate-900 font-semibold"
                          />
                          <p className="text-[11px] text-slate-500 mt-1">
                            Sub-status exibido abaixo de EM ANÁLISE na tabela
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                }

                const statusUpper = String(status || '').toUpperCase();
                const isIndef = statusUpper.includes('INDEFERID');
                const isAprov = statusUpper.includes('APROVAD') || statusUpper.includes('DEFERID');
                const panelClass = isIndef
                  ? 'bg-rose-50/70 border-rose-200'
                  : isAprov
                  ? 'bg-emerald-50/60 border-emerald-200'
                  : 'bg-slate-50 border-slate-200';
                const dividerClass = isIndef
                  ? 'border-rose-200/80'
                  : isAprov
                  ? 'border-emerald-200/80'
                  : 'border-slate-200';
                const inputBorderClass = isIndef
                  ? 'border-rose-300'
                  : isAprov
                  ? 'border-emerald-300'
                  : 'border-slate-300';

                return (
                  <div className={`sm:col-span-4 border rounded-lg p-3.5 space-y-3 ${panelClass}`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-slate-900 block">
                          Complemento de &ldquo;{status}&rdquo;
                        </span>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Informe ou selecione o complemento exibido abaixo do status na tabela (ex: GERADO DI ou FINALIZADO).
                        </p>
                      </div>
                      <div className="inline-flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setOutrosBilhetes('GERADO DI')}
                          className={`px-2.5 py-1.5 text-[11px] font-bold rounded-md border transition-colors cursor-pointer ${
                            outrosBilhetes.trim().toUpperCase() === 'GERADO DI'
                              ? 'bg-rose-700 text-white border-rose-700 shadow-2xs'
                              : 'bg-white text-rose-800 border-rose-300 hover:bg-rose-100'
                          }`}
                        >
                          GERADO DI
                        </button>
                        <button
                          type="button"
                          onClick={() => setOutrosBilhetes('FINALIZADO')}
                          className={`px-2.5 py-1.5 text-[11px] font-bold rounded-md border transition-colors cursor-pointer ${
                            outrosBilhetes.trim().toUpperCase() === 'FINALIZADO'
                              ? 'bg-slate-800 text-white border-slate-800 shadow-2xs'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          FINALIZADO
                        </button>
                      </div>
                    </div>

                    <div className={`grid grid-cols-1 md:grid-cols-2 gap-3 pt-2.5 border-t items-start ${dividerClass}`}>
                      <div className={`bg-white/90 border rounded-lg px-3 py-2 space-y-1 ${dividerClass}`}>
                        <span className="text-[11px] font-semibold text-slate-600 block">
                          Histórico de Bilhete / Retorno do processo
                        </span>
                        {ultimoRegistroBilhete ? (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-bold border ${
                                ultimoEhRetorno
                                  ? 'bg-blue-50 text-blue-900 border-blue-200'
                                  : 'bg-sky-50 text-sky-900 border-sky-200'
                              }`}
                            >
                              {tituloAtual}
                            </span>
                            {ultimoRegistroBilhete.data && (
                              <span className="text-[11px] font-mono font-semibold text-slate-700">
                                em {formatDateBR(ultimoRegistroBilhete.data)}
                              </span>
                            )}
                            {ultimoRegistroBilhete.dias !== undefined && ultimoRegistroBilhete.dias !== '' && (
                              <span className="text-[11px] font-mono text-slate-600">
                                ({ultimoRegistroBilhete.dias}d inclusivo)
                              </span>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs font-medium text-slate-500 pt-0.5">
                            Nenhum bilhete ou retorno registrado neste processo.
                          </p>
                        )}
                        <p className="text-[11px] text-slate-500">
                          Total registrado: <strong className="text-slate-700">{totalBilhetes}</strong> bilhete(s) · <strong className="text-slate-700">{totalRetornos}</strong> retorno(s)
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          OUTROS BILHETES / Sub-status Bilhete
                        </label>
                        <input
                          type="text"
                          list="modal-outros-bilhetes-sugestoes"
                          value={outrosBilhetes}
                          onChange={(e) => setOutrosBilhetes(e.target.value.toUpperCase())}
                          placeholder="Ex: GERADO DI, FINALIZADO..."
                          className={`w-full px-3 py-2 text-xs bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 text-slate-900 font-semibold ${inputBorderClass}`}
                        />
                        <p className="text-[11px] text-slate-500 mt-1">
                          Complemento exibido abaixo de {status} na tabela
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {localizacao.trim().toUpperCase() === 'INTERNET' && (
                <div className="sm:col-span-4 bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <label className="block text-xs font-bold text-emerald-950">
                      Data de Entregue (Internet)
                    </label>
                    <p className="text-[11px] text-emerald-800/90 mt-0.5">
                      Informe a data de entrega/disponibilização ao requerente via Internet.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="date"
                      value={dataEntregue}
                      onChange={(e) => setDataEntregue(e.target.value)}
                      aria-label="Data de Entregue"
                      className="px-3 py-1.5 text-xs bg-white border border-emerald-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 text-emerald-950 font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => setDataEntregue(getTodayISO())}
                      className="px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 bg-white hover:bg-emerald-100 border border-emerald-300 rounded-lg transition-colors cursor-pointer"
                    >
                      Hoje
                    </button>
                    {dataEntregue && (
                      <button
                        type="button"
                        onClick={() => setDataEntregue('')}
                        className="px-2 py-1.5 text-[11px] font-medium text-slate-500 hover:text-rose-700 cursor-pointer"
                        title="Limpar data de entrega"
                      >
                        Limpar
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Informações da Regra Oficial de Prazo */}
            {(() => {
              const prazoModalPreview = calcularPrazoProcesso({
                dataEntrada: dataExpedicao,
                tipoProcesso,
                status,
                detalhesSST: buildDetalhesSSTWithBilhetes(
                  { ...(editingRecord?.detalhesSST || {}), dataPronto: dataPronto.trim() },
                  listaBilhetes,
                  outrosBilhetes.trim()
                ),
              });
              return (
                <div className={`mt-3 p-2.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 text-xs ${
                  prazoModalPreview.indeferidoPorDecursoBilhete
                    ? 'bg-amber-50/90 border-amber-300 text-amber-950'
                    : 'bg-blue-50/80 border-blue-200 text-blue-950'
                }`}>
                  <div className="flex items-center gap-2">
                    <Clock className={`w-4 h-4 shrink-0 ${prazoModalPreview.indeferidoPorDecursoBilhete ? 'text-amber-700' : 'text-blue-700'}`} />
                    <span>
                      <strong>Regra Inclusiva:</strong> Tipo <strong>{tipoProcesso}</strong> ({prazoModalPreview.diasPrazo}d) · Entrada: <strong>{formatDateBR(dataExpedicao)}</strong> · Consumido: <strong>{prazoModalPreview.diasConsumidosTotal}d</strong> · Saldo: <strong>{prazoModalPreview.saldoDiasRestantes}d</strong> →{' '}
                      {prazoModalPreview.indeferidoPorDecursoBilhete ? (
                        <strong className="text-amber-900">Alerta: bilhete excedeu 15d em {prazoModalPreview.dataIndeferimentoBR} (passível de indeferimento manual)</strong>
                      ) : (
                        <>Prazo Limite: <strong>{prazoModalPreview.dataLimiteBR !== '-' ? prazoModalPreview.dataLimiteBR : formatDateBR(dataValidade)}</strong></>
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (prazoModalPreview.dataLimiteISO) {
                        setDataValidade(prazoModalPreview.dataLimiteISO);
                      }
                    }}
                    className="text-[11px] font-semibold text-blue-800 hover:text-blue-950 underline cursor-pointer shrink-0"
                  >
                    Recalcular Automaticamente
                  </button>
                </div>
              );
            })()}

            {/* Vínculos de Continuidade (Processo Anterior / Processo Seguinte) */}
            {!showVinculosFields ? (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => setShowVinculosFields(true)}
                  className="w-full px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50/70 hover:bg-blue-100/80 border border-dashed border-blue-300 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar Vínculo de continuidade entre processos</span>
                </button>
              </div>
            ) : (
              <div className="mt-3 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-blue-700" />
                    <span>Vínculos de Continuidade entre Processos</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500">
                      Conecta processos indeferidos/anteriores ao novo processo na plataforma
                    </span>
                    {!processoAntigo.trim() && !numDocAntigo.trim() && !processoSeguinte.trim() && (
                      <button
                        type="button"
                        onClick={() => setShowVinculosFields(false)}
                        className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
                      >
                        Ocultar
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Processo Anterior (PROCESSO ANTIGO)
                    </label>
                    <input
                      type="text"
                      value={processoAntigo}
                      onChange={(e) => setProcessoAntigo(e.target.value.toUpperCase())}
                      placeholder="Ex: 0075/26"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-600 text-slate-900 font-mono font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nº do Doc. Anterior
                    </label>
                    <input
                      type="text"
                      value={numDocAntigo}
                      onChange={(e) => setNumDocAntigo(e.target.value.toUpperCase())}
                      placeholder="Ex: DI-1029, LE-112"
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-600 text-slate-900 font-mono font-semibold uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Próximo Processo (PROCESSO SEGUINTE)
                    </label>
                    <input
                      type="text"
                      value={processoSeguinte}
                      onChange={(e) => setProcessoSeguinte(e.target.value.toUpperCase())}
                      placeholder="Ex: 2394"
                      className="w-full px-3 py-1.5 text-xs bg-blue-50/50 border border-blue-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-600 text-blue-950 font-mono font-bold"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Seção 3: Proprietário / Responsável Legal e Síndico */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-purple-600" />
                <span>3. Proprietário e Responsável Legal <span className="text-slate-400 font-normal lowercase">(opcional)</span></span>
              </div>

              <label
                className={`inline-flex items-center gap-2 text-[11px] font-semibold normal-case tracking-normal px-2.5 py-1 rounded-md cursor-pointer select-none transition-colors border ${
                  repetirRequerente
                    ? 'text-purple-900 bg-purple-100 border-purple-400 shadow-xs'
                    : 'text-purple-800 bg-purple-50 hover:bg-purple-100 border-purple-200'
                }`}
              >
                <input
                  type="checkbox"
                  checked={repetirRequerente}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setRepetirRequerente(checked);
                    if (checked) {
                      setProprietarioNome(requerente || edificacao);
                      setProprietarioDoc(requerenteCpfCnpj);
                    }
                  }}
                  className="w-3.5 h-3.5 rounded border-purple-300 text-purple-700 focus:ring-purple-500 cursor-pointer"
                />
                <span>Mesmo do Requerente (repetir Nome e CNPJ/CPF)</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className={`sm:col-span-3 transition-opacity ${repetirRequerente ? 'opacity-65' : ''}`}>
                <label className={`block text-xs font-semibold mb-1 ${repetirRequerente ? 'line-through text-slate-400' : 'text-slate-700'}`}>
                  Qualificação / Vínculo
                </label>
                <select
                  value={proprietarioTipoVinculo}
                  disabled={repetirRequerente}
                  onChange={(e) => setProprietarioTipoVinculo(e.target.value)}
                  className={`w-full px-3 py-2 text-xs border rounded-lg font-medium ${
                    repetirRequerente
                      ? 'bg-slate-100 border-slate-200 text-slate-400 line-through cursor-not-allowed'
                      : 'bg-slate-50 border-slate-300 focus:bg-white focus:outline-none focus:ring-1 focus:ring-purple-600 text-slate-800 cursor-pointer'
                  }`}
                >
                  <option value="Proprietário / Responsável Legal">Proprietário / Resp. Legal</option>
                  <option value="Proprietário">Proprietário</option>
                  <option value="Responsável Legal">Responsável Legal</option>
                  <option value="Síndico">Síndico</option>
                  <option value="Administrador / Procurador">Administrador / Procurador</option>
                </select>
              </div>

              <div className={`sm:col-span-4 transition-opacity ${repetirRequerente ? 'opacity-65' : ''}`}>
                <label className={`block text-xs font-semibold mb-1 ${repetirRequerente ? 'line-through text-slate-400' : 'text-slate-700'}`}>
                  Nome / Razão Social
                </label>
                <input
                  type="text"
                  value={proprietarioNome}
                  disabled={repetirRequerente}
                  onChange={(e) => {
                    setProprietarioNome(e.target.value);
                    if (repetirRequerente) setRepetirRequerente(false);
                  }}
                  placeholder="Nome do Proprietário, Resp. Legal ou Síndico"
                  className={`w-full px-3 py-2 text-xs border rounded-lg uppercase ${
                    repetirRequerente
                      ? 'bg-slate-100 border-slate-200 text-slate-400 line-through cursor-not-allowed'
                      : 'bg-slate-50 border-slate-300 focus:bg-white focus:outline-none focus:ring-1 focus:ring-purple-600 text-slate-900'
                  }`}
                />
              </div>

              <div className={`sm:col-span-2 transition-opacity ${repetirRequerente ? 'opacity-65' : ''}`}>
                <label className={`block text-xs font-semibold mb-1 ${repetirRequerente ? 'line-through text-slate-400' : 'text-slate-700'}`}>
                  CNPJ ou CPF
                </label>
                <input
                  type="text"
                  maxLength={32}
                  value={proprietarioDoc}
                  disabled={repetirRequerente}
                  onChange={(e) => {
                    setProprietarioDoc(e.target.value);
                    if (repetirRequerente) setRepetirRequerente(false);
                  }}
                  onBlur={() => {
                    const trimmed = proprietarioDoc.trim();
                    if (trimmed) {
                      const formatted = formatCpfCnpj(trimmed);
                      if (formatted && formatted !== '-') {
                        setProprietarioDoc(formatted);
                      }
                    }
                  }}
                  placeholder="00.000.000/0000-00"
                  className={`w-full px-3 py-2 text-xs border rounded-lg font-mono ${
                    repetirRequerente
                      ? 'bg-slate-100 border-slate-200 text-slate-400 line-through cursor-not-allowed'
                      : 'bg-slate-50 border-slate-300 focus:bg-white focus:outline-none focus:ring-1 focus:ring-purple-600 text-slate-900'
                  }`}
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Telefone / WhatsApp
                </label>
                <input
                  type="text"
                  value={proprietarioTelefone}
                  onChange={(e) => setProprietarioTelefone(e.target.value)}
                  placeholder="(24) 3365-0000"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-purple-600 text-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Seção 4: Controle e Relação de Bilhetes do Processo */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
              <div>
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-600" />
                  <span>4. Controle e Relação de Bilhetes do Processo <span className="text-slate-400 font-normal lowercase">(opcional)</span></span>
                </div>
                <p className="text-[11px] font-normal normal-case tracking-normal text-slate-500 mt-0.5">
                  Histórico sequencial dos bilhetes e despachos emitidos pela Seção de Serviços Técnicos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (isAddingBilheteModal) {
                    setIsAddingBilheteModal(false);
                    setEditingBilheteTarget(null);
                    setBilheteFormError(null);
                  } else {
                    setEditingBilheteTarget(null);
                    setNovoBilheteNumero(getNextNumeroForTipo(novoDetalheTipo, listaBilhetes));
                    setNovoBilheteData(new Date().toLocaleDateString('pt-BR'));
                    setNovoBilheteAutor(fiscalResponsavel.trim() || 'Fiscal SST 10º GBM');
                    setNovoBilheteDespacho('');
                    setBilheteFormError(null);
                    setIsAddingBilheteModal(true);
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold normal-case tracking-normal text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isAddingBilheteModal ? 'Fechar Formulário' : '+ Adicionar Novo Bilhete'}</span>
              </button>
            </div>

            {isAddingBilheteModal && (
              <div className="mb-3 p-3.5 bg-blue-50/50 rounded-lg border border-blue-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-200/60 pb-1.5">
                  <span className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-blue-700" />
                    <span>
                      {editingBilheteTarget
                        ? `Editar Bilhete / Despacho (${editingBilheteTarget.bilhete.rotulo || `#${editingBilheteTarget.index + 1}`})`
                        : 'Cadastrar Novo Bilhete / Despacho no Processo'}
                    </span>
                  </span>
                  <span className="text-[10px] text-blue-700 font-medium">
                    {novoDetalheTipo === 'BILHETE'
                      ? `15º dia (limite): ${adicionarDiasAData(novoBilheteData, 14).dataBR} · Alerta >15d no 16º dia: ${adicionarDiasAData(novoBilheteData, 15).dataBR} · ${calcularDiasDecorridosBilhete(novoBilheteData, dataPronto.trim())}d inclusivo(s)`
                      : `Retoma o relógio principal em ${formatDateBR(novoBilheteData)} · ${calcularDiasDecorridosBilhete(novoBilheteData, dataPronto.trim())}d inclusivo(s)`}
                  </span>
                </div>

                {bilheteFormError && (
                  <div className="px-2.5 py-1.5 rounded bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold">
                    {bilheteFormError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">Tipo de Detalhe e Nº</label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={novoDetalheTipo}
                        onChange={(e) => {
                          const nextTipo = e.target.value as 'BILHETE' | 'RETORNO';
                          setNovoDetalheTipo(nextTipo);
                          setNovoBilheteNumero(getNextNumeroForTipo(nextTipo, listaBilhetes));
                        }}
                        className="min-w-0 flex-1 px-2 py-1.5 bg-white border border-slate-300 rounded text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-600"
                      >
                        <option value="BILHETE">Bilhete</option>
                        <option value="RETORNO">Retorno</option>
                      </select>
                      <input
                        type="text"
                        maxLength={10}
                        value={novoBilheteNumero}
                        onChange={(e) => setNovoBilheteNumero(e.target.value.toUpperCase())}
                        placeholder={getNextNumeroForTipo(novoDetalheTipo, listaBilhetes)}
                        aria-label="Número do Bilhete ou Retorno"
                        title="Número do Bilhete ou Retorno (ex: 1, 2, 2B)"
                        className="w-14 px-1.5 py-1.5 bg-white border border-slate-300 rounded text-center font-mono font-bold text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600 shrink-0"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">Data do Bilhete (DD/MM/AAAA)</label>
                    <input
                      type="text"
                      value={novoBilheteData}
                      onChange={(e) => setNovoBilheteData(e.target.value)}
                      placeholder="Ex: 05/01/2026 ou 05/01"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-slate-800 font-mono focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-700 block mb-1">Autor do Registro</label>
                    <input
                      type="text"
                      list={`bilhete-autores-modal-${editingRecord?.id || 'novo'}`}
                      value={novoBilheteAutor}
                      onChange={(e) => setNovoBilheteAutor(e.target.value)}
                      placeholder="Ex: Fiscal SST 10º GBM"
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                    <datalist id={`bilhete-autores-modal-${editingRecord?.id || 'novo'}`}>
                      {fiscalResponsavel.trim() && (
                        <option value={fiscalResponsavel.trim()} />
                      )}
                      <option value="Fiscal SST 10º GBM" />
                      <option value="Protocolo SST 10º GBM" />
                      <option value="Diretor de Divisão" />
                    </datalist>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-700 block mb-1">Conteúdo do Despacho / Observações Técnicas</label>
                  <textarea
                    rows={2}
                    value={novoBilheteDespacho}
                    onChange={(e) => setNovoBilheteDespacho(e.target.value)}
                    placeholder="Descreva as determinações, cumprimento de exigências ou encaminhamentos deste bilhete..."
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingBilheteModal(false);
                      setEditingBilheteTarget(null);
                      setBilheteFormError(null);
                    }}
                    className="px-3 py-1 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-white border border-slate-300 rounded cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveBilheteInModal}
                    className="px-3.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{editingBilheteTarget ? 'Salvar Alterações' : 'Salvar Bilhete no Processo'}</span>
                  </button>
                </div>
              </div>
            )}

            {(() => {
              const prazoTabelaModal = calcularPrazoProcesso({
                dataEntrada: dataExpedicao,
                tipoProcesso,
                status,
                detalhesSST: buildDetalhesSSTWithBilhetes(
                  { ...(editingRecord?.detalhesSST || {}), dataPronto: dataPronto.trim() },
                  listaBilhetesExibicao,
                  outrosBilhetes.trim()
                ),
              });
              return (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 w-12 text-center">#</th>
                        <th className="py-2 px-3 w-48">Identificação do Bilhete</th>
                        <th className="py-2 px-3 w-36">Data do Bilhete</th>
                        <th className="py-2 px-3 w-28 text-center">Dias Decorridos</th>
                        <th className="py-2 px-3">Despacho / Detalhes</th>
                        <th className="py-2 px-3 w-20 text-center">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {listaBilhetesExibicao.map((bilhete, bIdx) => (
                        <tr key={bilhete.id || bIdx} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2 px-3 text-center font-mono font-bold text-slate-500">
                            {bIdx + 1}
                          </td>
                          <td className="py-2 px-3">
                            {(() => {
                              const rotuloRaw = (bilhete.rotulo || (bIdx === 0 ? 'BILHETE 1' : 'Último Bilhete')).trim();
                              const statusRaw = (bilhete.statusOuParecer || '').trim();
                              const isGenericRotulo =
                                /^1º Bilhete/i.test(rotuloRaw) || /^Último Bilhete/i.test(rotuloRaw);
                              const badgeText =
                                statusRaw && (isGenericRotulo || statusRaw.toUpperCase() === rotuloRaw.toUpperCase())
                                  ? statusRaw
                                  : rotuloRaw.toUpperCase();
                              const badgeUpper = badgeText.toUpperCase();
                              const badgeClasses =
                                badgeUpper === 'BILHETE 1'
                                  ? 'text-blue-900 bg-blue-50 border-blue-200 font-bold'
                                  : badgeUpper.startsWith('BILHETE')
                                  ? 'text-purple-900 bg-purple-50 border-purple-200 font-bold'
                                  : badgeUpper === 'GERADO DI'
                                  ? 'text-red-900 bg-red-50 border-red-200 font-bold'
                                  : badgeUpper === 'FINALIZADO'
                                  ? 'text-slate-800 bg-slate-100 border-slate-300 font-bold'
                                  : badgeUpper.includes('RETORNO')
                                  ? 'text-amber-900 bg-amber-50 border-amber-200 font-bold'
                                  : 'text-slate-800 bg-slate-50 border-slate-200';
                              const showSubStatus =
                                statusRaw &&
                                !isGenericRotulo &&
                                statusRaw.toUpperCase() !== rotuloRaw.toUpperCase() &&
                                statusRaw.toUpperCase() !== badgeUpper;
                              return (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-2.5 py-0.5 rounded border inline-block text-xs font-semibold ${badgeClasses}`}
                                    title={rotuloRaw}
                                  >
                                    {badgeText}
                                  </span>
                                  {showSubStatus && (
                                    <span className="text-[11px] text-slate-500 font-medium">{statusRaw}</span>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                            <div>{bilhete.data ? formatDateBR(bilhete.data) : '-'}</div>
                            {bilhete.dataBilheteOrigem && (
                              <div className="text-[10px] font-sans font-medium text-amber-700 mt-0.5">
                                Bilhete orig.: {formatDateBR(bilhete.dataBilheteOrigem)}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <span className="font-mono px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                              {bilhete.dias ?? 0}d
                            </span>
                            {bIdx === listaBilhetesExibicao.length - 1 && prazoTabelaModal.prazoBilheteAtivo && (
                              <div
                                className={`text-[10px] font-sans font-semibold mt-0.5 whitespace-nowrap ${
                                  prazoTabelaModal.isVencido
                                    ? 'text-red-700'
                                    : prazoTabelaModal.diasRestantes !== null && prazoTabelaModal.diasRestantes <= 5
                                    ? 'text-orange-700'
                                    : 'text-purple-700'
                                }`}
                                title={`Sub-relógio 15d inclusivos: até ${prazoTabelaModal.dataLimiteBR}`}
                              >
                                {prazoTabelaModal.bilheteAtivoDiasDecorridos ?? 1}/15d · Limite {prazoTabelaModal.dataLimiteBR}
                              </div>
                            )}
                            {bIdx === listaBilhetesExibicao.length - 1 && prazoTabelaModal.indeferidoPorDecursoBilhete && (
                              <div
                                className="text-[10px] font-sans font-bold mt-0.5 whitespace-nowrap text-amber-800"
                                title={`Alerta: excedeu 15 dias em ${prazoTabelaModal.dataIndeferimentoBR} (passível de indeferimento manual)`}
                              >
                                Alerta &gt;15d · {prazoTabelaModal.dataIndeferimentoBR}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-slate-600 text-[11px]">
                            <div>
                              {bilhete.despacho || (bIdx === 0 ? `Bilhete inicial lançado com ${bilhete.dias || 0} dias.` : `Despacho com ${bilhete.dias || 0} dias.`)}
                            </div>
                            {bilhete.autor && (
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                Autor: <span className="font-semibold text-slate-600">{bilhete.autor}</span>
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <div className="inline-flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleStartEditBilheteModal(bilhete, bIdx)}
                                title="Editar bilhete do processo"
                                aria-label={`Editar ${bilhete.rotulo || `bilhete ${bIdx + 1}`}`}
                                className="p-1.5 rounded text-slate-400 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer inline-flex items-center justify-center"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveBilheteInModal(bIdx)}
                                title="Excluir bilhete do processo"
                                aria-label={`Excluir ${bilhete.rotulo || `bilhete ${bIdx + 1}`}`}
                                className="p-1.5 rounded text-slate-400 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer inline-flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {listaBilhetesExibicao.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-4 text-center text-slate-400 italic">
                            Nenhum bilhete registrado neste processo. Clique em <strong>+ Adicionar Novo Bilhete</strong> para lançar.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>

          {/* Seção 5: Endereço & Localização (Opcional) */}
          <div>
            <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
              <MapPin className="w-4 h-4 text-emerald-600" />
              <span>5. Endereço e Localização <span className="text-slate-400 font-normal lowercase">(opcional)</span></span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Logradouro <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={logradouro}
                  onChange={(e) => setLogradouro(e.target.value)}
                  placeholder="Ex: Rua Cel. Carvalho ou Rodovia Rio-Santos"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Número
                </label>
                <input
                  type="text"
                  value={numeroEndereco}
                  onChange={(e) => setNumeroEndereco(e.target.value)}
                  placeholder="Ex: 150 ou s/n"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Complemento
                </label>
                <input
                  type="text"
                  value={complemento}
                  onChange={(e) => setComplemento(e.target.value)}
                  placeholder="Ex: Loja 1, Bloco A"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Bairro <span className="text-slate-400 font-normal">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={bairro}
                  onChange={(e) => setBairro(e.target.value)}
                  placeholder="Ex: Centro, Bracuí, Portogalo"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Município
                </label>
                <input
                  type="text"
                  value={municipio}
                  onChange={(e) => setMunicipio(e.target.value)}
                  placeholder="Angra dos Reis ou Itaguaí"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  CEP
                </label>
                <input
                  type="text"
                  value={cep}
                  onChange={(e) => setCep(e.target.value)}
                  placeholder="23900-000"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ponto de Referência
                </label>
                <input
                  type="text"
                  value={pontoReferencia}
                  onChange={(e) => setPontoReferencia(e.target.value)}
                  placeholder="Próximo à Praça ou Cais"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-600"
                />
              </div>
            </div>
          </div>

          {/* Seção 6: Fiscalização & Processo Administrativo (Opcional) */}
          <div>
            <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
              <ShieldCheck className="w-4 h-4 text-red-600" />
              <span>6. Fiscalização e Processo Administrativo CBMERJ <span className="text-slate-400 font-normal lowercase">(opcional)</span></span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Fiscal Responsável / Vistoriante
                </label>
                <input
                  type="text"
                  value={fiscalResponsavel}
                  onChange={(e) => setFiscalResponsavel(e.target.value)}
                  placeholder="Nome do fiscal (deixe em branco ou preencha)"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 text-slate-900"
                />
                <p className="text-[11px] text-slate-500 mt-1">Livre para preenchimento ou vazio</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Matrícula do Fiscal
                </label>
                <input
                  type="text"
                  value={matriculaFiscal}
                  onChange={(e) => setMatriculaFiscal(e.target.value)}
                  placeholder="Ex: 142.339-1 (opcional)"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 text-slate-900 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Processo Administrativo CBMERJ
                </label>
                <input
                  type="text"
                  value={processoAdministrativo}
                  onChange={(e) => setProcessoAdministrativo(e.target.value)}
                  placeholder="Ex: E-27/010/2026-00075"
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-600 text-slate-900 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Seção 7: Exigências e Observações Técnicas */}
          <div>
            <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-200 text-xs font-bold uppercase tracking-wider text-slate-700">
              <FileText className="w-4 h-4 text-amber-600" />
              <span>7. Exigências de Segurança Contra Incêndio & Observações</span>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Itens Notificados / Exigências Técnicas
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={novaExigencia}
                    onChange={(e) => setNovaExigencia(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddExigencia();
                      }
                    }}
                    placeholder="Adicionar exigência (ex: recarga de extintores, sinalização de rota de fuga...)"
                    className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-amber-600 text-slate-800"
                  />
                  <button
                    type="button"
                    onClick={handleAddExigencia}
                    className="px-3 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Adicionar</span>
                  </button>
                </div>

                {exigencias.length > 0 && (
                  <div className="mt-2 space-y-1.5">
                    {exigencias.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 p-2 rounded bg-slate-50 border border-slate-200 text-xs"
                      >
                        <span className="text-slate-800 font-medium">
                          {idx + 1}. {item}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveExigencia(idx)}
                          className="text-slate-400 hover:text-red-600 p-1 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Observações Gerais / Parecer Técnico
                </label>
                <textarea
                  rows={2}
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  placeholder="Observações complementares registradas pelos fiscais vistoriantes..."
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-1 focus:ring-amber-600 text-slate-800"
                />
              </div>

              {isEditing && (
                <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-lg">
                  <label className="block text-xs font-bold text-blue-900 mb-1">
                    Motivo da Alteração / Justificativa para o Histórico
                  </label>
                  <input
                    type="text"
                    value={justificativaAlteracao}
                    onChange={(e) => setJustificativaAlteracao(e.target.value)}
                    placeholder="Ex: Prorrogação de prazo deferida pelo Comando / Re-vistoria realizada / Defesa acolhida"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-blue-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 text-slate-800"
                  />
                  <p className="text-[11px] text-blue-700 mt-1">
                    Esta anotação será gravada automaticamente no log cronológico de histórico do registro.
                  </p>
                </div>
              )}
            </div>
          </div>
        </form>

        {/* Footer Actions */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer"
          >
            Cancelar
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-red-700 hover:bg-red-800 active:bg-red-900 rounded-lg shadow-sm transition-colors cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{isEditing ? 'Salvar Alterações' : 'Cadastrar Registro'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
