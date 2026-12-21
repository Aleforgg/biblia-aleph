# Bíblia Aleph: ativar o login com Google (micro SaaS)

Com isto, cada pessoa entra com a conta Google e tem o próprio cadastro: favoritos, anotações, planos, devocionais lidos e estudos salvos ficam na conta dela, em qualquer aparelho. O gerador de estudos com IA passa a exigir login e tem limite diário por plano (gratuito: 3 por dia, Pro: 50).

Enquanto as variáveis do passo 4 não existirem no Vercel, o site continua funcionando como hoje, sem login.

Tempo: uns 20 minutos. Tudo gratuito (Supabase free + Google Cloud).

---

## 1. Criar o projeto no Supabase

1. Entre em https://supabase.com e crie uma conta (pode ser com o GitHub).
2. **New project**. Nome: `biblia-aleph`. Crie uma senha do banco (guarde) e escolha a região **South America (São Paulo)**.
3. Espere o projeto ficar pronto (1 a 2 minutos).

## 2. Criar as tabelas

1. No menu da esquerda, abra **SQL Editor** > **New query**.
2. Abra o arquivo `supabase/schema.sql` (na pasta do site), copie tudo, cole e clique em **Run**.
3. Deve aparecer "Success. No rows returned".

Isso cria: `profiles` (cadastro de cada usuário, com o plano), `user_data` (os dados de cada um, protegidos para que só o dono veja) e `usage` (contagem diária de estudos com IA).

## 3. Ligar o login com Google

### 3a. No Google Cloud

1. Entre em https://console.cloud.google.com e crie um projeto (ex.: `Biblia Aleph`).
2. Vá em **APIs e serviços** > **Tela de consentimento OAuth** (ou "Google Auth Platform" > **Branding**). Tipo **Externo**. Preencha nome do app (Bíblia Aleph), e-mail de suporte e e-mail do desenvolvedor. Salve.
3. Em **Público-alvo** (Audience), clique em **Publicar app** para que qualquer pessoa possa entrar (sem isso, só e-mails de teste conseguem).
4. Vá em **Credenciais** (ou **Clients**) > **Criar credenciais** > **ID do cliente OAuth**:
   - Tipo: **Aplicativo da Web**
   - **Origens JavaScript autorizadas**: o endereço do seu site no Vercel, ex.: `https://biblia-aleph.vercel.app` (e o seu domínio próprio, se tiver)
   - **URIs de redirecionamento autorizados**: `https://SEU-PROJETO.supabase.co/auth/v1/callback`
     (o endereço exato aparece no Supabase no passo 3b, com botão de copiar)
5. Crie e copie o **ID do cliente** e a **Chave secreta do cliente**.

### 3b. No Supabase

1. **Authentication** > **Sign In / Providers** > **Google** > ative.
2. Cole o **Client ID** e o **Client Secret** do Google. Salve.
3. **Authentication** > **URL Configuration**:
   - **Site URL**: `https://biblia-aleph.vercel.app` (o endereço do seu site)
   - **Redirect URLs**: adicione `https://biblia-aleph.vercel.app/**` (e o domínio próprio, se tiver, também com `/**`)

## 4. Colocar as chaves no Vercel

1. No Supabase: **Project Settings** > **API Keys** (ou **Data API**). Copie:
   - a **Project URL** (ex.: `https://abcdxyz.supabase.co`)
   - a **publishable key** (começa com `sb_publishable_`) ou, em projetos antigos, a **anon public key**.
   **Nunca** use a `secret` / `service_role` key no site.
2. No Vercel: seu projeto > **Settings** > **Environment Variables**, crie:
   - `SUPABASE_URL` = a Project URL
   - `SUPABASE_ANON_KEY` = a publishable/anon key
3. Suba os arquivos novos no GitHub (index.html, pasta `api/` com `config.js` e `estudo.js`, pasta `supabase/`) e faça um **Redeploy** no Vercel para as variáveis valerem.

Pronto: ao abrir o site aparece a tela "Entrar com Google".

---

## Administrar os usuários

- **Ver quem se cadastrou**: Supabase > **Table Editor** > `profiles` (nome, e-mail, foto, plano, data de cadastro, último acesso). Ou **Authentication** > **Users**.
- **Dar plano Pro a alguém**: em `profiles`, mude a coluna `plan` de `free` para `pro`.
- **Mudar os limites diários**: no `schema.sql`, na função `consume_study`, troque os números (`50` para Pro, `3` para gratuito) e rode de novo no SQL Editor. Se mudar, ajuste também no `index.html` a linha com `?50:3` (só serve para mostrar o número no menu da conta).
- **Apagar um usuário**: Authentication > Users > apagar. Os dados dele somem junto.

## O que acontece com quem já usava o site

No primeiro login, os favoritos, anotações, planos e estudos salvos que a pessoa tinha naquele navegador são levados automaticamente para a conta dela.

## Ativar os grupos de leitura

Os grupos (aba **Grupos**) usam tabelas novas no Supabase. Depois de enviar os arquivos novos ao Vercel:

1. No Supabase, abra **SQL Editor > New query**.
2. Cole todo o conteúdo do arquivo `supabase/schema.sql` (a versão nova) e clique em **Run**. Pode rodar por cima do que já existe: nada do que você já tem é apagado.

Como funciona: quem cria o grupo escolhe um nome, um plano de leitura e recebe um código de 6 números. Os outros entram com esse código e escolhem o nome que aparece para o grupo. O ranking mostra só esse nome, quantos dias do plano cada um leu e quando marcou a última leitura. Não há chat. Quem criou pode remover alguém, gerar um código novo (o antigo para de valer) ou excluir o grupo.

Proteções: cada conta pode errar o código no máximo 15 vezes por dia; um grupo aceita até 100 pessoas; cada pessoa participa de até 20 grupos e cria até 10. Esses números e o tamanho do código (6) ficam nas funções `join_group`, `create_group` e `new_group_code` do `schema.sql`.

## Próximos passos possíveis

- Cobrar o plano Pro (Stripe ou Mercado Pago), mudando `plan` para `pro` automaticamente após o pagamento.
- Página de política de privacidade e termos (o Google pede o link na tela de consentimento quando o app cresce).
- Botão "excluir minha conta" (exige uma chave secreta no servidor).
