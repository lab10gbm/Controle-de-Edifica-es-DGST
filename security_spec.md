# Especificação de Segurança Firestore (Phase 0 - TDD · conexao-sst)

## 1. Data Invariants (Invariantes de Dados)
1. **Autenticação Verificada Obrigatória:** Nenhuma leitura ou escrita em `/workspaces/**`, `/minutasAndamento/**` ou `/users/**` é permitida sem `request.auth != null` e identidade verificada (`email_verified == true` em conta Google autorizada ou token Bravo válido).
2. **Isolamento de PII e Perfis Privados:** Documentos em `/users/{userId}` são legíveis e atualizáveis exclusivamente pelo próprio titular (`request.auth.uid == userId`) ou administrador (`isAdmin()`).
3. **Espaço Institucional Compartilhado (`sst_10gbm`):**
   - Processos (`/workspaces/{workspaceId}/years/{yearId}/notifications/{notificationId}`), anos (`/years/{yearId}`), fiscalizações (`/fiscalizacoes/{fiscalizacaoId}`), modelos (`/textTemplates/{templateId}`) e minutas (`/minutasAndamento/{minutaId}`) pertencem ao workspace `sst_10gbm`.
   - Apenas membros verificados da equipe (`sst10gbm@gmail.com`, `mrblous@gmail.com`, `lab.10gbm@gmail.com` ou Bravo RG) acessam `workspaceId == 'sst_10gbm'`.
   - Na criação, `incoming().ownerUid == request.auth.uid` e `incoming().scope == workspaceId` são obrigatórios; `anoExercicio` deve coincidir com `yearId`.
4. **Integridade Relacional (Master Gate):**
   - `/years/{yearId}`, `/fiscalizacoes/{fiscalizacaoId}` e `/textTemplates/{templateId}` exigem existência prévia ou atômica (`exists`/`existsAfter`) de `/workspaces/{workspaceId}`.
   - `/notifications/{notificationId}` exige existência prévia ou atômica de `/workspaces/{workspaceId}/years/{yearId}`.
5. **Imutabilidade e Integridade Temporal:**
   - `id`, `scope`, `ownerUid`, `anoExercicio` e `createdAt` são imutáveis após a criação.
   - `createdAt == request.time` na criação e `updatedAt == request.time` em toda criação e atualização.
6. **Prevenção de Campos Sombra e Limites:**
   - Validação estrita com `keys().hasAll(...)` e `keys().hasOnly(...)` na criação e `affectedKeys().hasOnly(...)` por ação na atualização.
   - Todos os campos string e arrays possuem limites explícitos de `.size() <= MAX`.
7. **List Queries Seguras:**
   - Toda regra `allow list` exige `resource.data.scope == workspaceId` (ou `resource.data.scope == 'sst_10gbm'` em `/minutasAndamento`), proibindo consultas abertas sem filtro.
8. **Controle Hierárquico em `/minutasAndamento/{minutaId}` e Estados Terminais:**
   - Somente `isAdmin()` cria, altera diretriz ou exclui minutas, e somente `isAdmin()` altera notificações/fiscalizações já encerradas/canceladas.

---

## 2. "Dirty Dozen" Payloads (12 Ataques que Devem Retornar `PERMISSION_DENIED`)

1. **Identity Spoofing on Create:** Operador A (`uidA`) tenta criar `/workspaces/sst_10gbm/years/2026/notifications/proc1` com `"ownerUid": "uidB"`. -> **DENIED**.
2. **Unauthorized Workspace Scope:** Usuário tenta acessar ou gravar em `/workspaces/outro_gbm/...`. -> **DENIED**.
3. **Unverified Email Spoofing:** Token com `"email": "sst10gbm@gmail.com"` e `"email_verified": false` tenta ler `/workspaces/sst_10gbm/...`. -> **DENIED**.
4. **Unauthorized External User:** Conta Google verificada fora da lista autorizada (ex: `invasor@gmail.com`) tenta listar `/workspaces/sst_10gbm/fiscalizacoes`. -> **DENIED**.
5. **Privilege Escalation on Profile Create:** Usuário comum tenta criar `/users/uidX` com `"role": "admin"`. -> **DENIED**.
6. **Shadow / Ghost Field Injection:** Operador tenta enviar `"isVerified": true` ou `"bypassAudit": 1` em criação/atualização de processo. -> **DENIED**.
7. **ID Poisoning Attack:** Operador tenta gravar documento com ID > 128 bytes ou caracteres inválidos (`"../admin"`). -> **DENIED**.
8. **Fake Client Timestamp:** Operador envia `"createdAt"` diferente de `request.time`. -> **DENIED**.
9. **Immutable Field Overwrite:** Operador tenta alterar `scope`, `ownerUid`, `anoExercicio` ou `createdAt` em atualização. -> **DENIED**.
10. **Resource Poisoning:** Operador envia `observacoes` > 4000 bytes ou `exigencias` > 100 itens. -> **DENIED**.
11. **Year Bucket Mismatch:** Operador tenta gravar `"anoExercicio": "2027"` dentro de `/years/2026/notifications/n1`. -> **DENIED**.
12. **Query Trust Bypass (Blanket List):** Cliente tenta executar `getDocs(collection(db, "workspaces/sst_10gbm/fiscalizacoes"))` sem `where("scope", "==", "sst_10gbm")`. -> **DENIED**.
