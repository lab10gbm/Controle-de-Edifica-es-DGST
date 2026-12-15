import { FunesbomFieldDef, FunesbomTemplate } from '../types/funesbomTemplate';

export const DEFAULT_FUNESBOM_TEMPLATES: FunesbomTemplate[] = [
  {
    id: 'funesbom-termo-destinacao-igreja',
    titulo: 'TERMO DE RESPONSABILIDADE DE DESTINAÇÃO DE RENDIMENTOS DE IGREJAS E TEMPLOS',
    subtitulo: 'ART. 7º, § 2º, DO DECRETO Nº 39.284/2006',
    categoria: 'ISENCAO',
    instrucaoImportante:
      'Preencha os campos abaixo para atualizar o termo automaticamente, copie o texto ou baixe/visualize o PDF oficial do FUNESBOM.',
    conteudo: `Declaro que o(a) {{NOME_IGREJA}} emprega os valores recebidos no(a) {{ATIVIDADE_ECONOMICA}} em suas finalidades essenciais ou subsistência da instituição religiosa, bem como em assistência social e educação, prestadas a título gratuito, conforme prevê o Art. 7º, § 2º, do Decreto Nº 39.284, de 11 maio de 2006.

Afirmo serem verdadeiras as informações prestadas, estando ciente das implicações legais de acordo com o Art. 2º, inciso I, da Lei Nº 8.137, de 27 Dez 90, abaixo transcrito.

Caso os recursos auferidos sejam utilizados na assistência social ou em educação, especificar as atividades desenvolvidas, com o respectivo endereço:
{{ATIVIDADES_ASSISTENCIA}}
(na falta de espaço, utilizar o verso da folha)

{{MUNICIPIO}}, {{DIA}} de {{MES}} de {{ANO}}.

______________________________________________________
Assinatura do declarante

Telefone para contato: {{TELEFONE}}
E-mail: {{EMAIL}}

“Fazer declaração falsa ou omitir declaração sobre rendas, bens ou fatos, ou empregar outra fraude, para eximir-se, total ou parcialmente, de pagamento de tributo;
Pena – detenção, de 6 (seis) meses a 2 (dois) anos, e multa.” (Art. 2°, inciso I, da Lei N° 8.137, de 27 Dez 90).`,
    pdfPath: '/assets/aistudio/termo_destin_rend_igreja_2a699823.pdf',
    pdfFileName: 'termo_destin_rend_igreja.pdf',
    isPadrao: true,
    ordem: 1,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'funesbom-isencao-igreja-templos',
    titulo: 'DECLARAÇÃO DE ISENÇÃO PARA IGREJA E TEMPLOS',
    subtitulo: 'LEI Nº 4.551/2005 · ART. 6º, DO DECRETO Nº 39.284/2006',
    categoria: 'ISENCAO',
    instrucaoImportante:
      'Utilize este modelo para requerer isenção da taxa de prevenção e extinção de incêndios para instituições religiosas, conforme Lei Nº 4.551/2005.',
    conteudo: `O(A) {{NOME_IGREJA}} vem, por intermédio de seu procurador subscrito, solicitar a isenção da taxa de prevenção e extinção de incêndios, com fundamento na Lei Nº 4.551, de 09 de maio de 2005, que altera o Art. 1º da Lei 3.686, de 24 de outubro de 2001.

Outrossim, informo que o imóvel objeto de exame encontra-se ocupado como instituição religiosa desde o dia primeiro de janeiro do ano de referência, conforme prevê o Art. 6º do Decreto N° 39.284, de 11 de maio de 2006.

Afirmo serem verdadeiras as informações prestadas, estando ciente das implicações legais de acordo com o Art. 2º inciso I, da Lei Nº 8.137, de 27 de dezembro de 1990, abaixo transcrito.

{{MUNICIPIO}}, {{DIA}} de {{MES}} de {{ANO}}.

______________________________________________________
Assinatura do declarante

Telefone para contato: {{TELEFONE}}
E-mail: {{EMAIL}}

“Fazer declaração falsa ou omitir declaração sobre rendas, bens ou fatos, ou empregar outra fraude, para eximir-se, total ou parcialmente, de pagamento de tributo;
Pena – detenção, de 6 (seis) meses a 2 (dois) anos, e multa.” (Art. 2°, inciso I, da Lei N° 8.137, de 27 Dez 90).`,
    pdfPath: '/assets/aistudio/req_isencao_igreja_cb9c064b.pdf',
    pdfFileName: 'req_isencao_igreja.pdf',
    isPadrao: true,
    ordem: 2,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'funesbom-isencao-aposentado',
    titulo:
      'TERMO DE RESPONSABILIDADE PARA ISENÇÃO DE APOSENTADOS, PENSIONISTAS E PORTADORES DE DEFICIÊNCIA FÍSICA',
    subtitulo: 'ATÉ 5 SALÁRIOS MÍNIMOS · IMÓVEL RESIDENCIAL ATÉ 120 m² · LEI Nº 3.686/2001',
    categoria: 'ISENCAO',
    instrucaoImportante:
      'Preencha a condição do declarante e o vínculo com o imóvel. O quadro "PARA USO EXCLUSIVO DO FUNESBOM" deve ser conferido pelo militar responsável pela consulta.',
    conteudo: `Declaro que sou, {{CONDICAO_DECLARANTE}}, que percebo proventos ou pensão de até 5 (cinco) salários mínimos como única fonte, mensal, de rendimentos e que sou {{VINCULO_IMOVEL}} de apenas um imóvel residencial no Estado do Rio de Janeiro, com área construída de até 120 (cento e vinte) metros quadrados, conforme comprovantes em anexo.

Declaro também que o meu imóvel não é objeto de locação para terceiros e que informarei imediatamente ao FUNESBOM caso tenha esta condição, a qualquer tempo.

Afirmo serem verdadeiras as informações prestadas, estando ciente das implicações legais de acordo com o Art. 2º, inciso I, da Lei Nº 8.137, de 27 de dezembro de 1990, abaixo transcrito, fazendo portanto, jus ao benefício legal previsto na Lei Nº 3.686, de 24 de outubro de 2001, regulamentada pelo Decreto Nº 39.284, de 11 de maio de 2006.

{{MUNICIPIO}}, {{DIA}} de {{MES}} de {{ANO}}.

______________________________________________________
Assinatura do declarante

Telefone para contato: {{TELEFONE}}
E-mail: {{EMAIL}}

----------------------------------------------------------------------
PARA USO EXCLUSIVO DO FUNESBOM
Em nosso Banco de Dados consta mais de um imóvel para o nome consultado?
{{CONSTA_MAIS_IMOVEL}}
Responsável pela consulta (Nome de Guerra e RG): {{RESPONSAVEL_CONSULTA}}
----------------------------------------------------------------------

“Fazer declaração falsa ou omitir declaração sobre rendas, bens ou fatos, ou empregar outra fraude, para eximir-se, total ou parcialmente, de pagamento de tributo;
Pena – detenção, de 6 (seis) meses a 2 (dois) anos, e multa.” (Art. 2°, inciso I, da Lei N° 8.137, de 27 Dez 90).`,
    pdfPath: '/assets/aistudio/decl_isencao_aposentado_8a64ab53.pdf',
    pdfFileName: 'decl_isencao_aposentado.pdf',
    isPadrao: true,
    ordem: 3,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'funesbom-singularidade-propriedade',
    titulo: 'DECLARAÇÃO DE SINGULARIDADE DE PROPRIEDADE DE IMÓVEL',
    subtitulo: 'PROVA DE IMÓVEL ÚNICO / HOMONÍMIA NO BANCO DE DADOS FUNESBOM',
    categoria: 'DECLARACAO',
    instrucaoImportante:
      'Utilizada para declarar junto ao CBMERJ que o requerente possui apenas um único imóvel residencial no Estado do Rio de Janeiro em casos de homonímia.',
    conteudo: `Eu, {{NOME_DECLARANTE}}, inscrito sob o Nº de CPF {{CPF}}, declaro para fins de prova junto ao CBMERJ, que sou proprietário de apenas um único imóvel residencial no Estado do Rio de Janeiro e que a(s) outra(s) propriedade(s) atribuída(s) a este signatário, constante(s) no banco de dados do FUNESBOM, se trata(m) de caso(s) de homonímia. Afirmo estar ciente das implicações legais decorrentes da veracidade das informações por mim prestadas, em específico, o Art. 2º, inciso I, da Lei Nº 8.137, de 27 de dezembro de 1990, que define os crimes contra a ordem tributária e econômica.

{{MUNICIPIO}}, {{DIA}} de {{MES}} de {{ANO}}.

______________________________________________________
Assinatura do declarante

Telefone para contato: {{TELEFONE}}
E-mail: {{EMAIL}}

“Fazer declaração falsa ou omitir declaração sobre rendas, bens ou fatos, ou empregar outra fraude, para eximir-se, total ou parcialmente, de pagamento de tributo;
Pena – detenção, de 6 (seis) meses a 2 (dois) anos, e multa.” (Art. 2°, inciso I, da Lei N° 8.137, de 27 Dez 90).`,
    pdfPath: '/assets/aistudio/decl-singular-prop-imovel_e981f392.pdf',
    pdfFileName: 'decl-singular-prop-imovel.pdf',
    isPadrao: true,
    ordem: 4,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'funesbom-declaracao-autenticidade',
    titulo: 'DECLARAÇÃO DE AUTENTICIDADE – ANEXO I',
    subtitulo: 'DISPENSA DE AUTENTICAÇÃO DE CÓPIAS · LEI Nº 13.726/2018',
    categoria: 'DECLARACAO',
    instrucaoImportante:
      'Declaração de autenticidade e integridade dos documentos enviados nos anexos do processo, nos termos da Lei nº 13.726/2018.',
    conteudo: `Eu, {{NOME_DECLARANTE}}, CPF n° {{CPF}}, RG n° {{RG}}, residente e domiciliado na {{ENDERECO}}, Bairro {{BAIRRO}}, Município {{MUNICIPIO_RESIDENCIA}}, declaro, sob as penas da lei, e para que produzam todos os efeitos jurídicos, que os documentos enviados nos anexos deste processo são autênticos e íntegros, condizendo integralmente com o documento original.

Declaro, também, que sou conhecedor dos termos descritos na Lei 13.726/2018:

"Art. 3º - Na relação dos órgãos e entidades dos Poderes da união, dos Estados, do Distrito Federal e dos Municípios com o cidadão, é dispensada a exigência de: (...) II - autenticação de cópia de documentos, cabendo ao agente administrativo, mediante a comparação entre o original e a cópia, atestar a autenticidade.

(...)

§2º - Quando, por motivo não imputável ao solicitante, não for possível obter diretamente do órgão ou entidade responsável documento comprobatório de regularidade, os fatos poderão ser comprovados mediante declaração escrita e assinada pelo cidadão, que, em caso de declaração falsa, ficará sujeito às sanções administrativas, civis e penais aplicáveis."

{{MUNICIPIO}}, {{DIA}} de {{MES}} de {{ANO}}.

Assinatura: __________________________________________________________________`,
    pdfPath: '/assets/aistudio/DECLARACAO-DE-AUTENTICIDADE-ANEXO-I_f1a26fce.pdf',
    pdfFileName: 'DECLARACAO-DE-AUTENTICIDADE-ANEXO-I.pdf',
    isPadrao: true,
    ordem: 5,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'funesbom-devolucao-indebito-pj',
    titulo: 'REQUERIMENTO DE DEVOLUÇÃO DE INDÉBITO PARA PESSOA JURÍDICA',
    subtitulo: 'RESTITUIÇÃO DE TAXA / PAGAMENTO INDEVIDO – PESSOA JURÍDICA',
    categoria: 'DEVOLUCAO',
    instrucaoImportante:
      'Endereçado ao Sr. Coronel BM Comandante-Geral do Corpo de Bombeiros. Preencha os dados da empresa, valor numérico e por extenso, e selecione o motivo da devolução.',
    conteudo: `SR. CORONEL BM COMANDANTE-GERAL DO CORPO DE BOMBEIROS,

{{RAZAO_SOCIAL}}, inscrita no CNPJ sob o nº {{CNPJ}}, com sede na {{ENDERECO_SEDE}}, neste ato representada por {{REPRESENTANTE}}, vem requerer a devolução do indébito no valor de R$ {{VALOR}} ({{VALOR_EXTENSO}}), atualizado monetariamente, conforme documentação apresentada.

Motivo da devolução:
{{MOTIVO_DEVOLUCAO}}{{OUTRO_MOTIVO}}

{{MUNICIPIO}}, {{DIA}} de {{MES}} de {{ANO}}.

______________________________________________________
Assinatura do declarante

Telefone para contato: {{TELEFONE}}
E-mail: {{EMAIL}}`,
    pdfPath: '/assets/aistudio/req_dev_ind_pessoa_juridica_696835d8.pdf',
    pdfFileName: 'req_dev_ind_pessoa_juridica.pdf',
    isPadrao: true,
    ordem: 6,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'funesbom-devolucao-indebito-pf',
    titulo: 'REQUERIMENTO DE DEVOLUÇÃO DE INDÉBITO PARA PESSOA FÍSICA',
    subtitulo: 'RESTITUIÇÃO DE TAXA / PAGAMENTO INDEVIDO – PESSOA FÍSICA',
    categoria: 'DEVOLUCAO',
    instrucaoImportante:
      'Modelo pré-estruturado com base no requerimento oficial de Pessoa Jurídica do FUNESBOM (o PDF req_dev_ind_pessoa_fisica.pdf enviado estava em branco). Revise ou clique em Editar caso queira ajustar.',
    conteudo: `SR. CORONEL BM COMANDANTE-GERAL DO CORPO DE BOMBEIROS,

{{NOME_REQUERENTE}}, inscrito(a) no CPF sob o nº {{CPF}}, RG nº {{RG}}, residente e domiciliado(a) na {{ENDERECO}}, vem requerer a devolução do indébito no valor de R$ {{VALOR}} ({{VALOR_EXTENSO}}), atualizado monetariamente, conforme documentação apresentada.

Motivo da devolução:
{{MOTIVO_DEVOLUCAO}}{{OUTRO_MOTIVO}}

{{MUNICIPIO}}, {{DIA}} de {{MES}} de {{ANO}}.

______________________________________________________
Assinatura do declarante

Telefone para contato: {{TELEFONE}}
E-mail: {{EMAIL}}`,
    pdfPath: '',
    pdfFileName: 'req_dev_ind_pessoa_fisica.pdf',
    pdfIsBlank: true,
    isPadrao: true,
    ordem: 7,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'funesbom-requerimento-evento',
    titulo: 'REQUERIMENTO PADRÃO PARA SERVIÇO OPERACIONAL EXTRAORDINÁRIO NÃO EMERGENCIAL',
    subtitulo: 'AUTORIZAÇÃO DE EVENTO PRESTADO PELO CBMERJ (2 PÁGINAS)',
    categoria: 'EVENTO',
    instrucaoImportante:
      'Preencher em letra de forma. Preferencialmente imprimir em frente e verso. Todos os campos do requerente e da solicitação são de preenchimento obrigatório.',
    conteudo: `=== PARA USO DO CBMERJ (NÃO PREENCHER) ===
Evento: _______________________________
Nº do Protocolo: ______________________

=== DADOS DO REQUERENTE ===
Razão Social ou Nome do Requerente: {{NOME_REQUERENTE}}
CPF / CNPJ: {{CPF_CNPJ}}
CEP: {{CEP}}
Endereço: {{ENDERECO}}
Número: {{NUMERO}}
Complemento: {{COMPLEMENTO}}
Bairro: {{BAIRRO}}
Município: {{MUNICIPIO}}
Estado: {{ESTADO}}
Telefone: {{TELEFONE}}
E-mail: {{EMAIL}}

=== DADOS DA SOLICITAÇÃO ===
Nº do(s) DAEM anexados: {{NUM_DAEM}}
Evento: {{NOME_EVENTO}}
Endereço de realização do evento: {{ENDERECO_EVENTO}}
Bairro: {{BAIRRO_EVENTO}}
Município: {{MUNICIPIO_EVENTO}}
Data do evento: {{DATA_EVENTO}}
Horário do Evento: {{HORARIO_EVENTO}}
Tempo estimado: {{TEMPO_ESTIMADO}}
Data: {{DATA_ASSINATURA}}
Assinatura: ___________________________________________

=== DOCUMENTOS APRESENTADOS (PREENCHIMENTO PELO CBMERJ) ===
( ) Guia(s) de Emolumento – quitada(s) (DAEM)
( ) Cópia da identidade do requerente
( ) Procuração da pessoa física/jurídica autorizando o requerente a atuar em seu nome
( ) Documento da DDP (Diretoria de Diversões Públicas) – Autorização do Evento (caso necessário)

=== PARA USO DO CBMERJ (NÃO PREENCHER) ===
DESPACHO DO OFICIAL RESPONSÁVEL:
__________________________________________________________________
__________________________________________________________________
__________________________________________________________________
DATA: ____/____/______     OFICIAL: ______________________________

Data do recebimento: ____/____/______.
Recebido / Assinatura: ___________________________________________

INSTRUÇÕES PARA PREENCHIMENTO:
• PREENCHER EM LETRA DE FORMA
• PREFERENCIALMENTE IMPRIMIR EM FRENTE E VERSO
• TODOS OS CAMPOS SÃO DE PREENCHIMENTO OBRIGATÓRIO`,
    pdfPath: '/assets/aistudio/Requerimento_Padrao_para_Autorizacao_de_Evento_9f697bee.pdf',
    pdfFileName: 'Requerimento_Padrao_para_Autorizacao_de_Evento.pdf',
    isPadrao: true,
    ordem: 8,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
];

const LOCAL_DATA_CONTATO_FIELDS: FunesbomFieldDef[] = [
  {
    key: 'MUNICIPIO',
    label: 'Município (Local)',
    placeholder: 'Ex: Angra dos Reis',
    fallbackText: '____________________________',
    shortcutLabel: 'Angra dos Reis',
    shortcutValue: 'Angra dos Reis',
  },
  {
    key: 'DIA',
    label: 'Dia',
    placeholder: 'Ex: 11',
    fallbackText: '____',
  },
  {
    key: 'MES',
    label: 'Mês (por extenso)',
    placeholder: 'Ex: dezembro',
    fallbackText: '________________',
  },
  {
    key: 'ANO',
    label: 'Ano',
    placeholder: 'Ex: 2026',
    fallbackText: '________',
  },
  {
    key: 'TELEFONE',
    label: 'Telefone para contato',
    placeholder: 'Ex: (24) 99999-0000',
    fallbackText: '______________________________________',
  },
  {
    key: 'EMAIL',
    label: 'E-mail',
    placeholder: 'Ex: contato@exemplo.com.br',
    fallbackText: '______________________________________',
  },
];

export const FUNESBOM_FIELDS_BY_ID: Record<string, FunesbomFieldDef[]> = {
  'funesbom-termo-destinacao-igreja': [
    {
      key: 'NOME_IGREJA',
      label: 'Denominação da Igreja ou Templo',
      placeholder: 'Nome completo da instituição religiosa',
      fallbackText: '__________________________________________',
      datalistType: 'edificacao',
      colSpan: 2,
    },
    {
      key: 'ATIVIDADE_ECONOMICA',
      label: 'Atividade Econômica Desenvolvida',
      placeholder: 'Ex: locação de salão, cantina, estacionamento...',
      fallbackText: '__________________________________________',
      colSpan: 2,
    },
    {
      key: 'ATIVIDADES_ASSISTENCIA',
      label: 'Atividades de Assistência Social / Educação e Endereço (opcional)',
      placeholder: 'Especifique as atividades desenvolvidas e o respectivo endereço...',
      fallbackText: '__________________________________________________________________',
      type: 'textarea',
      colSpan: 2,
    },
    ...LOCAL_DATA_CONTATO_FIELDS,
  ],
  'funesbom-isencao-igreja-templos': [
    {
      key: 'NOME_IGREJA',
      label: 'Denominação da Igreja ou Templo',
      placeholder: 'Nome completo da instituição religiosa',
      fallbackText: '__________________________________________',
      datalistType: 'edificacao',
      colSpan: 2,
    },
    {
      key: 'MUNICIPIO',
      label: 'Município (Local)',
      placeholder: 'Ex: Angra dos Reis ou Rio de Janeiro',
      fallbackText: 'Rio de Janeiro',
      shortcutLabel: 'Angra dos Reis',
      shortcutValue: 'Angra dos Reis',
    },
    ...LOCAL_DATA_CONTATO_FIELDS.slice(1),
  ],
  'funesbom-isencao-aposentado': [
    {
      key: 'CONDICAO_DECLARANTE',
      label: 'Condição do Declarante',
      placeholder: 'Selecione...',
      fallbackText: '____________________________',
      type: 'select',
      options: ['Aposentado', 'Pensionista', 'Portador de deficiência física'],
    },
    {
      key: 'VINCULO_IMOVEL',
      label: 'Vínculo com o Imóvel Residencial',
      placeholder: 'Selecione...',
      fallbackText: '____________________',
      type: 'select',
      options: ['Proprietário', 'Locatário', 'Comodatário'],
    },
    ...LOCAL_DATA_CONTATO_FIELDS,
    {
      key: 'CONSTA_MAIS_IMOVEL',
      label: 'Uso FUNESBOM · Consta mais de um imóvel?',
      placeholder: 'Selecione...',
      fallbackText: '[ ] Sim    [ ] Não',
      type: 'select',
      options: ['[ ] Sim    [ ] Não', '[X] Sim    [ ] Não', '[ ] Sim    [X] Não'],
    },
    {
      key: 'RESPONSAVEL_CONSULTA',
      label: 'Uso FUNESBOM · Responsável pela consulta (Nome de Guerra e RG)',
      placeholder: 'Ex: 2º SGT BM SILVA · RG 12.345',
      fallbackText: '__________________________________',
    },
  ],
  'funesbom-singularidade-propriedade': [
    {
      key: 'NOME_DECLARANTE',
      label: 'Nome do Declarante',
      placeholder: 'Nome completo',
      fallbackText: '__________________________________________',
      datalistType: 'edificacao',
    },
    {
      key: 'CPF',
      label: 'CPF',
      placeholder: '000.000.000-00',
      fallbackText: '______________________',
    },
    ...LOCAL_DATA_CONTATO_FIELDS,
  ],
  'funesbom-declaracao-autenticidade': [
    {
      key: 'NOME_DECLARANTE',
      label: 'Nome do Declarante',
      placeholder: 'Nome completo',
      fallbackText: '__________________________________________',
      datalistType: 'edificacao',
      colSpan: 2,
    },
    {
      key: 'CPF',
      label: 'CPF nº',
      placeholder: '000.000.000-00',
      fallbackText: '______________________',
    },
    {
      key: 'RG',
      label: 'RG nº',
      placeholder: '00.000.000-0',
      fallbackText: '____________________',
    },
    {
      key: 'ENDERECO',
      label: 'Endereço (Rua, nº, complemento)',
      placeholder: 'Ex: Rua Coronel Carvalho, 100',
      fallbackText: '____________________________________________',
      colSpan: 2,
    },
    {
      key: 'BAIRRO',
      label: 'Bairro',
      placeholder: 'Ex: Centro',
      fallbackText: '________________________',
    },
    {
      key: 'MUNICIPIO_RESIDENCIA',
      label: 'Município de Residência',
      placeholder: 'Ex: Angra dos Reis',
      fallbackText: '________________________',
      shortcutLabel: 'Angra dos Reis',
      shortcutValue: 'Angra dos Reis',
    },
    ...LOCAL_DATA_CONTATO_FIELDS.slice(0, 4),
  ],
  'funesbom-devolucao-indebito-pj': [
    {
      key: 'RAZAO_SOCIAL',
      label: 'Razão Social',
      placeholder: 'Razão social da empresa',
      fallbackText: '__________________________________________',
      datalistType: 'edificacao',
      colSpan: 2,
    },
    {
      key: 'CNPJ',
      label: 'CNPJ nº',
      placeholder: '00.000.000/0000-00',
      fallbackText: '________________________',
    },
    {
      key: 'REPRESENTANTE',
      label: 'Representante Legal ou Procurador',
      placeholder: 'Nome completo',
      fallbackText: '__________________________________',
    },
    {
      key: 'ENDERECO_SEDE',
      label: 'Endereço da Sede',
      placeholder: 'Rua, nº, bairro, município',
      fallbackText: '____________________________________________',
      colSpan: 2,
    },
    {
      key: 'VALOR',
      label: 'Valor (R$)',
      placeholder: 'Ex: 350,00',
      fallbackText: '________________',
    },
    {
      key: 'VALOR_EXTENSO',
      label: 'Valor por Extenso',
      placeholder: 'Ex: trezentos e cinquenta reais',
      fallbackText: 'preencher por extenso',
    },
    {
      key: 'MOTIVO_DEVOLUCAO',
      label: 'Motivo da Devolução',
      placeholder: 'Selecione...',
      fallbackText: '[ ] Pagamento a maior\n[ ] Pagamento em duplicidade\n[ ] Outro: ',
      type: 'select',
      options: [
        '[X] Pagamento a maior\n[ ] Pagamento em duplicidade\n[ ] Outro',
        '[ ] Pagamento a maior\n[X] Pagamento em duplicidade\n[ ] Outro',
        '[ ] Pagamento a maior\n[ ] Pagamento em duplicidade\n[X] Outro: ',
      ],
    },
    {
      key: 'OUTRO_MOTIVO',
      label: 'Especificação (se "Outro")',
      placeholder: 'Descreva o motivo caso tenha marcado Outro',
      fallbackText: '',
    },
    ...LOCAL_DATA_CONTATO_FIELDS,
  ],
  'funesbom-devolucao-indebito-pf': [
    {
      key: 'NOME_REQUERENTE',
      label: 'Nome Completo do Requerente',
      placeholder: 'Nome completo',
      fallbackText: '__________________________________________',
      datalistType: 'edificacao',
      colSpan: 2,
    },
    {
      key: 'CPF',
      label: 'CPF nº',
      placeholder: '000.000.000-00',
      fallbackText: '______________________',
    },
    {
      key: 'RG',
      label: 'RG nº',
      placeholder: '00.000.000-0',
      fallbackText: '____________________',
    },
    {
      key: 'ENDERECO',
      label: 'Endereço Completo',
      placeholder: 'Rua, nº, bairro, município',
      fallbackText: '____________________________________________',
      colSpan: 2,
    },
    {
      key: 'VALOR',
      label: 'Valor (R$)',
      placeholder: 'Ex: 150,00',
      fallbackText: '________________',
    },
    {
      key: 'VALOR_EXTENSO',
      label: 'Valor por Extenso',
      placeholder: 'Ex: cento e cinquenta reais',
      fallbackText: 'preencher por extenso',
    },
    {
      key: 'MOTIVO_DEVOLUCAO',
      label: 'Motivo da Devolução',
      placeholder: 'Selecione...',
      fallbackText: '[ ] Pagamento a maior\n[ ] Pagamento em duplicidade\n[ ] Outro: ',
      type: 'select',
      options: [
        '[X] Pagamento a maior\n[ ] Pagamento em duplicidade\n[ ] Outro',
        '[ ] Pagamento a maior\n[X] Pagamento em duplicidade\n[ ] Outro',
        '[ ] Pagamento a maior\n[ ] Pagamento em duplicidade\n[X] Outro: ',
      ],
    },
    {
      key: 'OUTRO_MOTIVO',
      label: 'Especificação (se "Outro")',
      placeholder: 'Descreva o motivo caso tenha marcado Outro',
      fallbackText: '',
    },
    ...LOCAL_DATA_CONTATO_FIELDS,
  ],
  'funesbom-requerimento-evento': [
    {
      key: 'NOME_REQUERENTE',
      label: 'Razão Social ou Nome do Requerente',
      placeholder: 'Nome completo ou razão social',
      fallbackText: '____________________________________',
      datalistType: 'edificacao',
      colSpan: 2,
    },
    {
      key: 'CPF_CNPJ',
      label: 'CPF / CNPJ',
      placeholder: '000.000.000-00 ou 00.000.000/0000-00',
      fallbackText: '________________________',
    },
    {
      key: 'CEP',
      label: 'CEP',
      placeholder: '23900-000',
      fallbackText: '______________',
    },
    {
      key: 'ENDERECO',
      label: 'Endereço do Requerente',
      placeholder: 'Logradouro',
      fallbackText: '________________________________',
    },
    {
      key: 'NUMERO',
      label: 'Número',
      placeholder: 'Ex: 100',
      fallbackText: '________',
    },
    {
      key: 'COMPLEMENTO',
      label: 'Complemento',
      placeholder: 'Sala, bloco, apto...',
      fallbackText: '________________',
    },
    {
      key: 'BAIRRO',
      label: 'Bairro',
      placeholder: 'Ex: Centro',
      fallbackText: '____________________',
    },
    {
      key: 'MUNICIPIO',
      label: 'Município',
      placeholder: 'Ex: Angra dos Reis',
      fallbackText: '____________________',
      shortcutLabel: 'Angra dos Reis',
      shortcutValue: 'Angra dos Reis',
    },
    {
      key: 'ESTADO',
      label: 'Estado (UF)',
      placeholder: 'RJ',
      fallbackText: 'RJ',
      shortcutLabel: 'RJ',
      shortcutValue: 'RJ',
    },
    {
      key: 'TELEFONE',
      label: 'Telefone',
      placeholder: '(24) 99999-0000',
      fallbackText: '____________________',
    },
    {
      key: 'EMAIL',
      label: 'E-mail',
      placeholder: 'contato@exemplo.com.br',
      fallbackText: '____________________________',
    },
    {
      key: 'NUM_DAEM',
      label: 'Nº do(s) DAEM Anexados',
      placeholder: 'Ex: 2026.000000-0',
      fallbackText: '____________________________',
    },
    {
      key: 'NOME_EVENTO',
      label: 'Nome do Evento',
      placeholder: 'Descrição / título do evento',
      fallbackText: '________________________________',
    },
    {
      key: 'ENDERECO_EVENTO',
      label: 'Endereço de Realização do Evento',
      placeholder: 'Local completo do evento',
      fallbackText: '____________________________________',
      colSpan: 2,
    },
    {
      key: 'BAIRRO_EVENTO',
      label: 'Bairro do Evento',
      placeholder: 'Ex: Centro',
      fallbackText: '____________________',
    },
    {
      key: 'MUNICIPIO_EVENTO',
      label: 'Município do Evento',
      placeholder: 'Ex: Angra dos Reis',
      fallbackText: '____________________',
      shortcutLabel: 'Angra dos Reis',
      shortcutValue: 'Angra dos Reis',
    },
    {
      key: 'DATA_EVENTO',
      label: 'Data do Evento',
      placeholder: 'DD/MM/AAAA',
      fallbackText: '____/____/______',
      type: 'date',
    },
    {
      key: 'HORARIO_EVENTO',
      label: 'Horário do Evento',
      placeholder: 'Ex: 18h às 23h',
      fallbackText: '______________',
    },
    {
      key: 'TEMPO_ESTIMADO',
      label: 'Tempo Estimado',
      placeholder: 'Ex: 5 horas',
      fallbackText: '______________',
    },
    {
      key: 'DATA_ASSINATURA',
      label: 'Data da Solicitação',
      placeholder: 'DD/MM/AAAA',
      fallbackText: '____/____/______',
      type: 'date',
    },
  ],
};
