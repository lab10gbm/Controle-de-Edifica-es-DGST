import { ProcessTextTemplate, TemplateFieldDef } from '../types/textTemplate';

export const LE_CLAUSE_COM_GAS =
  '2- Quando a edificação for suprida por GLP, os botijões ou cilindros somente poderão ficar no Pavimento TÉRREO e fora da projeção da mesma;';

export const LE_CLAUSE_SEM_GAS =
  '2- A edificação NÃO foi aprovada para utilização de gás combustível, seja sob a forma de cilindros de GLP ou canalizado de rua, não sendo admitido abastecimento de qualquer tipo de gás combustível sem a prévia autorização pela DGST.;';

export function buildLeSimplifiedContent(gasMode: 'com_gas' | 'sem_gas'): string {
  const clause2 = gasMode === 'com_gas' ? LE_CLAUSE_COM_GAS : LE_CLAUSE_SEM_GAS;
  return `1- Por ocasião da solicitação do Certificado de Aprovação Assistido (CAA), o requerente deverá apresentar a respectiva Anotação de Responsabilidade Técnica (ART) ou Registro de Responsabilidade Técnica (RRT), cuja numeração deverá constar no referido CAA;
${clause2}
3- A instalação e/ou manutenção dos dispositivos preventivos fixos e móveis foram executados em conformidade com as plantas apresentadas, constantes no presente Laudo de Exigências;
4- A conservação das instalações preventivas contra incêndio é obrigatória e de inteira responsabilidade do responsável legal;
5- Os extintores deverão ser instalados em local visível e de modo que não hajam materiais bloqueando o seu acesso, de maneira que nenhuma de suas partes fiquem acima de 1,60m do solo;
6- Caso haja informações incorretas informadas no requerimento, este documento perderá a sua validade.`;
}

export const DEFAULT_TEXT_TEMPLATES: ProcessTextTemplate[] = [
  {
    id: 'modelo-le-simplificado',
    titulo: 'LAUDO DE EXIGÊNCIAS',
    subtitulo: 'FORMATO SIMPLIFICADO – LE',
    categoria: 'LE',
    instrucaoImportante:
      'Para digitação do documento, selecione o texto abaixo, copie e cole no local apropriado da página da DGST, onde deverá ser gerado o documento para o LE.',
    conteudo: buildLeSimplifiedContent('com_gas'),
    isPadrao: true,
    ordem: 1,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'modelo-caa-simplificado',
    titulo: 'CERTIFICADO DE APROVAÇÃO ASSISTIDO – CAA',
    subtitulo: 'TEXTO PARA DIGITAÇÃO DE CAA',
    categoria: 'CAA',
    instrucaoImportante:
      'Para digitação do documento, selecione o texto abaixo, copie e cole no local apropriado da página da DGST, onde deverá ser gerado o documento para CAA.',
    conteudo: `1 - O projeto foi aprovado através do [DOC./ANO], elaborado pelo [OBM - UNIDADE].
2- O presente certificado deverá ficar exposto em local visível com o respectivo Laudo de Exigências (LE);
3- Os equipamentos deverão estar permanentemente em condições de utilização e dentro do prazo de validade;
4- Este Certificado NÃO impede a sujeição de novas vistorias no estabelecimento por parte do CBMERJ.`,
    isPadrao: true,
    ordem: 2,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'modelo-emprestimo-planta',
    titulo: 'EMPRÉSTIMO DE PLANTA',
    subtitulo: 'CERTIFICADO DE DESPACHO – EMPRÉSTIMO DE PLANTA',
    categoria: 'DESPACHO',
    instrucaoImportante:
      'Para digitação do documento, selecione o texto abaixo, copie e cole no local apropriado da página da DGST, onde deverá ser gerado o documento para o Certificado de Empréstimo de Planta.',
    conteudo: `\tCertificamos que no processo número {{PROCESSO_NUM}} de {{DATA_PROCESSO}}, no qual {{NOME_EMPRESA}}, representando {{INSTITUICAO}}, solicita o empréstimo de plantas, microfilme ou arquivo eletrônico do projeto de segurança contra incêndio e pânico, aprovado pelo Laudo de Exigência nº {{LE_REFERENCIA}} expedido para a {{TIPO_EDIFICACAO}} com {{ATC}} de área total construída (ATC), {{PAVIMENTOS}}, situada na {{ENDERECO}}, foi exarado o seguinte despacho: {{DESPACHO_STATUS}}.
\tTendo em vista a apresentação de cópias do {{DOCS_COMPROBATORIOS}}, as quais comprovam a propriedade da edificação em lide, portanto, sejam cedidas, por empréstimo mediante cautela, por um prazo máximo de 05 (cinco) dias úteis, para fins de reprodução, as plantas representativas do projeto de segurança contra incêndio e pânico aprovado pela DGST, com a expedição do Laudo de Exigências nº {{LE_REFERENCIA}}.
\tATENÇÃO: É oportuno destacar que, considerando o disposto no artigo 3º do Decreto nº 42, de 26 de dezembro de 2018 (COSCIP), para o licenciamento das edificações classificadas no COSCIP será necessário a apresentação do certificado de aprovação fornecido pelo Corpo de Bombeiros Militar do Estado do Rio de Janeiro (CBMERJ). Sendo assim, a ocupação da(o) edificação/estabelecimento a que se refere este certificado de despacho está necessariamente condicionada à prévia solicitação e obtenção, pelas pessoas mencionadas no artigo 40 do COSCIP, de certificado de aprovação junto ao CBMERJ.
1- Por ocasião da solicitação do Certificado de Aprovação Assistido (CAA), o requerente deverá apresentar a respectiva Anotação de Responsabilidade Técnica (ART) ou Registro de Responsabilidade Técnica (RRT), cuja numeração deverá constar no referido CA;
2- Instalação ou manutenção dos dispositivos preventivos fixos e móveis executados em conformidade com as plantas autenticadas com a mesma numeração do presente Laudo de Exigências;
3- Quando a edificação for suprida por GLP, os botijões ou cilindros somente poderão ficar no Pavimento TÉRREO e fora da projeção da mesma;
4- A conservação das instalações preventivas contra incêndio é obrigatória e de responsabilidade dos proprietários;
5- Os aparelhos extintores deverão ser instalados em local visível e de modo que não hajam materiais bloqueando o seu acesso, de maneira que nenhuma de suas partes fiquem acima de 1,60m do solo;
6- Caso haja informações incorretas no requerimento, este documento perderá a sua validade.`,
    isPadrao: true,
    ordem: 3,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'modelo-cd-deferido-prorrogacao',
    titulo: 'CERTIFICADO DE DESPACHO DEFERIDO',
    subtitulo: 'PRORROGAÇÃO DE PRAZO DE NOTIFICAÇÃO',
    categoria: 'NOTIFICACAO',
    instrucaoImportante:
      'Para digitação do documento, selecione o texto abaixo, copie e cole no local apropriado da página da DGST, onde deverá ser gerado o documento para o CD Deferido.',
    conteudo: `1- De acordo com o previsto no item 5.2.5 da Nota Técnica 1-01 - Procedimentos Administrativos para Regularização e Fiscalização – Parte 2 (Fiscalização) que trata da prorrogação do prazo estabelecido pela notificação nº {{NUM_NOTIFICACAO}}, lavrada pelo {{OBM_LAVROU}} em {{DATA_LAVRATURA}} para o cumprimento da exigência de {{EXIGENCIAS_DESC}} com prazo original para cumprimento de {{PRAZO_DIAS}} dias corridos e que o presente processo fora protocolado antes do término da vigência deste prazo, a Seção de Serviços Técnicos desta OBM DECIDE:
Prorrogar o prazo para cumprimento das exigências formuladas pela Notificação nº {{NUM_NOTIFICACAO}} por mais {{PRAZO_DIAS}} dias corridos, a contar de {{DATA_INICIO_PRORROGACAO}}.
2- Observações:
a) o prazo final para cumprimento das exigências impostas pela notificação será até o dia {{DATA_FINAL_PRORROGACAO}};
b) findo o prazo que trata a presente prorrogação e não cumprida as exigências, a edificação estará sujeita a aplicação das penalidades previstas no Art. 42 do Decreto Estadual nº 42, de 17/12/2018.`,
    isPadrao: true,
    ordem: 4,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'modelo-cd-indeferido-prorrogacao',
    titulo: 'CERTIFICADO DE DESPACHO INDEFERIDO',
    subtitulo: 'PRORROGAÇÃO DE PRAZO DE NOTIFICAÇÃO',
    categoria: 'NOTIFICACAO',
    instrucaoImportante:
      'Para digitação do documento, selecione o texto abaixo, copie e cole no local apropriado da página da DGST, onde deverá ser gerado o documento para o CD Indeferido.',
    conteudo: `De acordo com o previsto no item 5.2.5.2 da Nota Técnica 1-01 - Procedimentos Administrativos para Regularização e Fiscalização – Parte 2 (Fiscalização) que trata da prorrogação do prazo estabelecido pela notificação nº {{NUM_NOTIFICACAO}}, lavrada pelo {{OBM_LAVROU}} em {{DATA_LAVRATURA}} para o cumprimento da exigência de {{EXIGENCIAS_DESC}} com prazo original para cumprimento de {{PRAZO_DIAS}} dias corridos e que o presente processo fora protocolado após do término da vigência deste, a Seção de Serviços Técnicos desta OBM DECIDE: Indeferir.
O presente processo de prorrogação de prazo, por contrariar o item 5.2.5.2 da Nota Técnica 1-01 – Procedimentos Administrativos para Regularização e Fiscalização – Parte 2 (Fiscalização).`,
    isPadrao: true,
    ordem: 5,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'modelo-despacho-modificacao-item',
    titulo: 'DESPACHO MODIFICAÇÃO DE ITEM',
    subtitulo: 'CERTIFICADO DE DESPACHO – MODIFICAÇÃO DE ITEM DE LE',
    categoria: 'DESPACHO',
    instrucaoImportante:
      'Para digitação do documento, selecione o texto abaixo, copie e cole no local apropriado da página da DGST, onde deverá ser gerado o documento para o Certificado de Despacho.',
    conteudo: `Sejam modificados os itens "{{ITENS_MODIFICADOS}}" do Laudo de Exigências n° {{LE_REFERENCIA}}, expedido pelo {{OBM_EXPEDIDORA}}, o qual passará a vigorar com a seguinte redação:

{{NOVA_REDACAO}}

OBSERVAÇÕES:
1 - O requerente deverá solicitar um novo Certificado de Aprovação na OBM da área, o qual será expedido para a modificação solicitada.
2 - No ato da análise para a emissão do novo Certificado de Aprovação para a modificação solicitada, o oficial analista deverá tomar por base as plantas autenticadas pelo {{OBM_EXPEDIDORA}} através do Laudo de Exigências n° {{LE_REFERENCIA}}, não sendo admitida nenhuma alteração no Projeto de Segurança Contra Incêndio e Pânico aprovado pelo aludido Laudo de Exigências e tampouco na classificação de risco da edificação a que o mesmo Laudo de Exigências se refere, considerando a compatibilidade com a atividade anteriormente desenvolvida e a obrigatoriedade da preservação dos fatores de natureza estrutural, ocupacional e humana da edificação que foram considerados para a emissão do retro mencionamento Laudo de Exigências.
3 -Todos os dispositivos preventivos móveis e fixos de segurança contra incêndio e pânico e demais instalações abrangidos pelo Projeto de Segurança Contra Incêndio e Pânico aprovado pelo {{OBM_EXPEDIDORA}} com a expedição do Laudo de Exigências n° {{LE_REFERENCIA}} deverão ser dimensionados, executados e manutenidos com a obediência rigorosa à legislação e a normatização técnicas pertinentes em vigor no Estado do Rio de Janeiro.
4 - O presente Certificado de Despacho modifica e passa a integrar o Laudo de Exigências n° {{LE_REFERENCIA}}, expedido pelo {{OBM_EXPEDIDORA}}, somente sendo válido se apresentado em conjunto com o retromencionado Laudo de Exigências.
5 - Ficam mantidas as demais exigências e observações do Laudo de Exigências n° {{LE_REFERENCIA}}.
6 - ATENÇÃO: É oportuno destacar que, considerando o disposto no Artigo 3°, do Decreto n° 42, de 26 de dezembro de 2018 (COSCIP), para o licenciamento das edificações classificadas no COSCIP será necessário a apresentação do Certificado de Aprovação fornecido pelo Corpo de Bombeiros Militar do Estado do Rio de Janeiro (CBMERJ). Sendo assim, a ocupação da(o) edificação/estabelecimento a que se refere este Certificado de Despacho está necessariamente condicionada à prévia solicitação e obtenção, pelas pessoas mencionadas no artigo 40 do COSCIP, de Certificado de Aprovação junto ao CBMERJ.`,
    isPadrao: true,
    ordem: 6,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
  },
];

export const TEMPLATE_FIELDS_BY_ID: Record<string, TemplateFieldDef[]> = {
  'modelo-caa-simplificado': [
    {
      key: 'DOC_ANO',
      label: 'Documento / Ano [DOC./ANO]',
      placeholder: 'Ex: LE-02436/26',
      fallbackText: '[DOC./ANO]',
      datalistType: 'le',
    },
    {
      key: 'OBM_UNIDADE',
      label: 'Unidade / OBM [OBM - UNIDADE]',
      placeholder: 'Clique em Atalho: 10º GBM ou digite',
      fallbackText: '[OBM - UNIDADE]',
      shortcutLabel: 'Atalho: 10º GBM',
      shortcutValue: '10º GBM - Angra dos Reis',
      datalistType: 'obm',
    },
  ],
  'modelo-emprestimo-planta': [
    {
      key: 'PROCESSO_NUM',
      label: 'Número do Processo',
      placeholder: 'Ex: E27/12345/11210/2026',
      fallbackText: 'E27/XXXXX/11210/20XX',
      datalistType: 'processo',
    },
    {
      key: 'DATA_PROCESSO',
      label: 'Data do Processo',
      placeholder: 'Ex: 04/12/2026',
      fallbackText: 'XX/XX/20XX',
    },
    {
      key: 'NOME_EMPRESA',
      label: 'Nome da Empresa / Solicitante',
      placeholder: 'Ex: CONDOMÍNIO / EMPRESA LTDA',
      fallbackText: 'NOME DA EMPRESA',
      datalistType: 'edificacao',
    },
    {
      key: 'INSTITUICAO',
      label: 'Representando (Instituição / Proprietário)',
      placeholder: 'Ex: INSTITUIÇÃO / RAZÃO SOCIAL',
      fallbackText: 'INSTITUIÇÃO',
    },
    {
      key: 'LE_REFERENCIA',
      label: 'Laudo de Exigências (nº LE)',
      placeholder: 'Ex: LE-00889/18',
      fallbackText: '[LE-XXXXX/XX]',
      datalistType: 'le',
      helperText: 'Atualiza automaticamente as 2 citações do LE no texto.',
    },
    {
      key: 'DESPACHO_STATUS',
      label: 'Despacho Exarado',
      placeholder: 'DEFERIDO',
      fallbackText: 'DEFERIDO',
      type: 'select',
      options: ['DEFERIDO', 'INDEFERIDO'],
    },
    {
      key: 'TIPO_EDIFICACAO',
      label: 'Tipo / Ocupação da Edificação',
      placeholder: 'Ex: Edificação Comercial',
      fallbackText: '[TIPO DE EDIFICAÇÃO]',
      shortcutLabel: 'Ex: Escolar',
      shortcutValue: 'Edificação Escolar',
    },
    {
      key: 'ATC',
      label: 'Área Total Construída (ATC)',
      placeholder: 'Ex: 1.950,00 m²',
      fallbackText: '[XXXX,XX m²]',
    },
    {
      key: 'PAVIMENTOS',
      label: 'Quantidade de Pavimentos',
      placeholder: 'Ex: 02 pavimentos',
      fallbackText: '[XX pavimentos]',
    },
    {
      key: 'DOCS_COMPROBATORIOS',
      label: 'Documentos de Propriedade Apresentados',
      placeholder: 'Ex: Contrato de Locação e do CNPJ',
      fallbackText: '[DOCUMENTOS APRESENTADOS]',
      shortcutLabel: 'Atalho: Locação + CNPJ',
      shortcutValue: 'Contrato de Locação e do CNPJ',
    },
    {
      key: 'ENDERECO',
      label: 'Endereço Completo da Edificação',
      placeholder: 'Ex: RUA CORONEL CARVALHO, 100 - CENTRO / ANGRA DOS REIS',
      fallbackText: '[ENDEREÇO COMPLETO]',
      colSpan: 2,
    },
  ],
  'modelo-cd-deferido-prorrogacao': [
    {
      key: 'NUM_NOTIFICACAO',
      label: 'Número da Notificação',
      placeholder: 'Ex: 0123/2026',
      fallbackText: 'XXXX',
      datalistType: 'notificacao',
      helperText: 'Atualiza automaticamente as 2 citações da notificação.',
    },
    {
      key: 'OBM_LAVROU',
      label: 'OBM que Lavrou',
      placeholder: 'Ex: 10º GBM - Angra dos Reis',
      fallbackText: '[OBM QUE LAVROU]',
      shortcutLabel: 'Atalho: 10º GBM',
      shortcutValue: '10º GBM - Angra dos Reis',
      datalistType: 'obm',
    },
    {
      key: 'DATA_LAVRATURA',
      label: 'Data da Lavratura',
      placeholder: 'DD/MM/AAAA',
      fallbackText: 'XX/XX/XXXX',
    },
    {
      key: 'PRAZO_DIAS',
      label: 'Prazo Original / Prorrogação (dias corridos)',
      placeholder: 'Ex: 30',
      fallbackText: 'XX',
      helperText: 'Preenche tanto o prazo original quanto os dias prorrogados.',
    },
    {
      key: 'DATA_INICIO_PRORROGACAO',
      label: 'Início da Prorrogação (dia seguinte ao término)',
      placeholder: 'DD/MM/AAAA',
      fallbackText: 'XX/XX/XXXX',
    },
    {
      key: 'DATA_FINAL_PRORROGACAO',
      label: 'Data Final do Prazo Prorrogado',
      placeholder: 'DD/MM/AAAA',
      fallbackText: 'XX/XX/XXXX',
    },
    {
      key: 'EXIGENCIAS_DESC',
      label: 'Descrição das Exigências da Notificação',
      placeholder: 'Descreva as exigências impostas na notificação...',
      fallbackText: '(descrever as exigências da notificação)',
      type: 'textarea',
      colSpan: 2,
    },
  ],
  'modelo-cd-indeferido-prorrogacao': [
    {
      key: 'NUM_NOTIFICACAO',
      label: 'Número da Notificação',
      placeholder: 'Ex: 0123/2026',
      fallbackText: 'XXXX',
      datalistType: 'notificacao',
    },
    {
      key: 'OBM_LAVROU',
      label: 'OBM que Lavrou',
      placeholder: 'Ex: 10º GBM - Angra dos Reis',
      fallbackText: '[OBM QUE LAVROU]',
      shortcutLabel: 'Atalho: 10º GBM',
      shortcutValue: '10º GBM - Angra dos Reis',
      datalistType: 'obm',
    },
    {
      key: 'DATA_LAVRATURA',
      label: 'Data da Lavratura',
      placeholder: 'DD/MM/AAAA',
      fallbackText: 'XX/XX/XXXX',
    },
    {
      key: 'PRAZO_DIAS',
      label: 'Prazo Original (dias corridos)',
      placeholder: 'Ex: 30',
      fallbackText: 'XX',
    },
    {
      key: 'EXIGENCIAS_DESC',
      label: 'Descrição das Exigências da Notificação',
      placeholder: 'Descreva as exigências impostas na notificação...',
      fallbackText: '(descrever as exigências da notificação)',
      type: 'textarea',
      colSpan: 2,
    },
  ],
  'modelo-despacho-modificacao-item': [
    {
      key: 'ITENS_MODIFICADOS',
      label: 'Itens Modificados',
      placeholder: 'Ex: 01 e 03',
      fallbackText: '[ITENS]',
    },
    {
      key: 'LE_REFERENCIA',
      label: 'Nº do Laudo de Exigências (LE)',
      placeholder: 'Ex: LE-P00534/15',
      fallbackText: 'LE-[XXXXX/XX]',
      datalistType: 'le',
      helperText: 'Atualiza todas as 5 citações do nº do LE nas observações.',
    },
    {
      key: 'OBM_EXPEDIDORA',
      label: 'OBM Expedidora do LE',
      placeholder: 'Ex: 10° GBM',
      fallbackText: '[OBM]',
      shortcutLabel: 'Atalho: 10° GBM',
      shortcutValue: '10° GBM',
      datalistType: 'obm',
      helperText: 'Atualiza todas as 4 ocorrências da OBM no texto.',
    },
    {
      key: 'NOVA_REDACAO',
      label: 'Nova Redação do(s) Item(ns)',
      placeholder: 'Digite aqui o novo texto que passará a vigorar para o(s) item(ns) modificado(s)...',
      fallbackText: '[INSERIR NOVA REDAÇÃO DO(S) ITEM(NS)]',
      type: 'textarea',
      colSpan: 2,
    },
  ],
};
