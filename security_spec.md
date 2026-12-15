# Especificação de Segurança Firestore (V2 · conexao-sst)

## 1. Data Invariants (Invariantes de Dados)
1. **Rede de Segurança Global (Default Deny):** Nenhum caminho fora dos blocos explicitamente declarados possui acesso de leitura ou escrita.
2. **Escopo Institucional Compartilhado (`sst_10gbm`) Sem Login Obrigatório Nesta Fase:**
   - Conforme diretriz confirmada para operação direta da equipe, as coleções operacionais dentro de `/workspaces/sst_10gbm/**` (e os espelhos legados durante a leitura dupla) operam sem exigir `request.auth != null` por ora.
   - Qualquer outro `workspaceId` diferente de `sst_10gbm` é terminantemente bloqueado (`isWorkspaceScope(workspaceId)`).
3. **Integridade Relacional (Master Gate):**
   - Documentos em `/workspaces/sst_10gbm/processos/{processoId}`, `fiscalizacoes`, `minutas`, `modelos` e `estatisticasAnuais` exigem existência prévia ou atômica (`exists`/`existsAfter`) do documento pai `/workspaces/sst_10gbm`.
   - Subcoleções `/processos/{processoId}/historico/{logId}` e `/processos/{processoId}/dossie/{dossieId}` exigem existência prévia ou atômica do processo pai (`exists`/`existsAfter`).
   - Subcoleção `/fiscalizacoes/{fiscalizacaoId}/atos/{atoId}` exige existência prévia ou atômica da fiscalização pai.
4. **Validação Estrita e Prevenção de Campos Sombra:**
   - Toda criação e atualização passa por helpers `isValid*()` dedicados com `keys().hasAll(...)` / `keys().hasOnly(...)` e `affectedKeys().hasOnly(...)`.
   - Todos os campos string e arrays possuem limites explícitos de `.size() <= MAX`.
   - IDs seguem `^[a-zA-Z0-9_-]+$` (`<= 128` bytes), e anos seguem `^[0-9]{4}$`.
5. **Imutabilidade e Integridade Temporal:**
   - `id`, `scope`, `ownerUid` e `createdAt` são imutáveis após a criação.
   - `createdAt == request.time` na criação e `updatedAt == request.time` em toda criação e atualização.
6. **Isolamento de Perfis Privados (`/users/{userId}` e `/admins/{adminId}`):**
   - Perfis privados continuam exigindo `request.auth != null` e `request.auth.uid == userId` (ou `isAdmin()`), preservando proteção para reativação futura do login Bravo.

## 2. "Dirty Dozen" Payloads (12 Ataques que Devem Retornar `PERMISSION_DENIED`)
1. **Unauthorized Workspace Scope:** Escrita ou leitura em `/workspaces/outro_gbm/processos/p1`. -> **DENIED**.
2. **Shadow / Ghost Field Injection (V2 Processo):** Envio de `"bypassAudit": true` em `processos/{id}`. -> **DENIED**.
3. **ID Poisoning Attack:** Gravação com ID `"../admin"` ou maior que 128 bytes. -> **DENIED**.
4. **Fake Client Timestamp:** Envio de `createdAt` ou `updatedAt` diferente de `request.time`. -> **DENIED**.
5. **Immutable Field Overwrite:** Tentativa de alterar `id`, `scope`, `ownerUid` ou `createdAt` em atualização. -> **DENIED**.
6. **Orphan Subcollection Write:** Tentativa de criar `historico/{logId}` ou `dossie/dgst` para um `processoId` inexistente sem batch atômico. -> **DENIED**.
7. **Token Array Bloat (DoW):** Envio de `tokensBusca` com mais de 40 itens em `processos/{id}` ou `fiscalizacoes/{id}`. -> **DENIED**.
8. **Invalid Year Format:** Gravação de `anoExercicio: "2026a"` ou documento em `estatisticasAnuais/abcd`. -> **DENIED**.
9. **Wrong Minuta Action Cross-Type:** Envio de `tipoMinuta: "ANDAMENTO"` com `tipoAcao: "VISTORIAR"` (ou `tipoMinuta` inválido). -> **DENIED**.
10. **Oversized Dossiê Payload:** Envio de `pdfTextoResumo` > 8000 bytes ou `documentosAnexados` > 80 itens em `dossie/dgst`. -> **DENIED**.
11. **User Privilege Escalation:** Tentativa de usuário autenticado criar `/users/uidX` com `role: "admin"` sem permissão de admin. -> **DENIED**.
12. **Dossie ID Poisoning:** Tentativa de criar documento em `/processos/{id}/dossie/outro` diferente de `dgst`. -> **DENIED**.
