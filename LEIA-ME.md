# Desafio das Bolinhas — cartela anual

Projeto estático para GitHub Pages, com autenticação e dados compartilhados pelo Supabase.

## Ideia do produto

- **Individual:** uma pessoa cria um desafio e recebe uma cartela anual.
- **Em casal:** a primeira pessoa cria uma sala privada; a segunda entra por convite. Cada participante recebe sua própria cartela e os totais somam a meta do casal.
- Cada cartela tem **365 bolinhas** (ou 366 em ano bissexto).
- Cada bolinha recebe R$ 1, R$ 2, R$ 5 ou R$ 10. A soma das bolinhas é exatamente a meta individual.
- A pessoa escolhe uma bolinha disponível que corresponda ao valor que guardou naquele dia.
- Cada participante pode marcar **uma bolinha por dia**. Pode desfazer uma marcação por engano.
- As duas pessoas veem o progresso atualizado pela internet.
- O número da sala (001, 002...) não é uma senha. O acesso depende de login e do convite privado.

## Arquivos

- `docs/`: site que será publicado no GitHub Pages.
- `docs/config.js`: URL e chave publicável do Supabase.
- `supabase/01_schema_cartela_anual.sql`: cria tabelas, funções, regras de privacidade e sincronização em tempo real.

> **Atenção:** esta é a versão nova, com cartelas anuais. Use o arquivo `01_schema_cartela_anual.sql` deste pacote. Não execute o SQL da versão antiga de teste. Se você já executou o SQL antigo em um projeto Supabase, crie um projeto Supabase novo para esta versão, para não misturar estruturas diferentes.

## 1. Criar o banco no Supabase

1. Acesse https://supabase.com e crie um projeto.
2. No painel do projeto, abra **SQL Editor** → **New query**.
3. Abra `supabase/01_schema_cartela_anual.sql`, copie todo o conteúdo e execute no SQL Editor.
4. Abra **Project Settings → API** (ou **Data API**, conforme a interface).
5. Copie a **Project URL** e a chave **Publishable** (`sb_publishable_...`).
6. Abra `docs/config.js` no VS Code e substitua `COLE_AQUI_A_PROJECT_URL` e `COLE_AQUI_A_PUBLISHABLE_KEY` pelos valores copiados.

**Nunca use a chave Secret ou `service_role` no navegador ou no GitHub.** A chave Publishable foi feita para uso público e as permissões ficam protegidas pelas políticas RLS instaladas pelo SQL.

## 2. Configurar autenticação

No Supabase:

1. Abra **Authentication → URL Configuration**.
2. Quando o GitHub Pages estiver publicado, defina o endereço do site como **Site URL**.
3. Em **Redirect URLs**, adicione o endereço do GitHub Pages, por exemplo: `https://SEU-USUARIO.github.io/SEU-REPOSITORIO/**`.
4. Para teste local com Live Server, adicione também `http://127.0.0.1:5500/**`.

No início, mantenha a confirmação de e-mail ativada. Cada participante cria sua própria conta com seu e-mail e senha.

## 3. Abrir no VS Code

1. Extraia o ZIP para uma pasta, por exemplo `C:\Projetos\desafio-dos-casais-anual`.
2. No VS Code, selecione **File → Open Folder** e abra a pasta extraída.
3. Edite `docs/config.js` e salve.
4. Instale a extensão **Live Server** no VS Code, se ainda não tiver.
5. Clique com o botão direito em `docs/index.html` → **Open with Live Server**.
6. Crie uma conta de teste e verifique se o site consegue criar um desafio.

## 4. Versionar e publicar com GitHub Desktop

Se ainda não criou o repositório:

1. Abra o GitHub Desktop → **File → Add Local Repository** se a pasta já for um repositório, ou **File → New Repository**.
2. Use o nome `desafio-das-bolinhas`.
3. Aponte para a pasta extraída, que contém `docs`, `supabase` e `LEIA-ME.md`.
4. Faça um commit, por exemplo `Primeira versão da cartela anual`.
5. Clique em **Publish repository**.

No GitHub Free, o fluxo padrão do GitHub Pages exige que o repositório seja público. O site e seu código ficarão acessíveis publicamente; **os dados das salas não**. Não coloque senhas nem chaves Secret no repositório.

Para ativar o Pages:

1. No GitHub, abra o repositório → **Settings → Pages**.
2. Em **Build and deployment**, selecione **Deploy from a branch**.
3. Escolha a branch `main` e a pasta `/docs`.
4. Clique em **Save** e use a URL apresentada pelo GitHub.
5. Volte ao Supabase e inclua essa URL em **Site URL** e **Redirect URLs**.

## 5. Teste obrigatório antes de compartilhar

Faça o primeiro teste com duas contas de e-mail diferentes:

1. Conta A cria um desafio de casal de R$ 5.000 para 2027.
2. O sistema cria a sala e mostra um link de convite.
3. Conta A envia o link à Conta B.
4. Conta B abre o convite, cria a conta e entra na sala.
5. Cada participante marca uma bolinha na própria cartela.
6. Confira se o outro celular vê a alteração e se o total do casal soma as duas cartelas.
7. Tente abrir o endereço da sala sem login: os dados não devem aparecer.
8. Crie uma segunda sala de teste e confirme que os participantes da primeira não conseguem ver seus dados.

## Limites desta primeira versão

- Cada sala individual aceita uma pessoa.
- Cada sala de casal aceita no máximo duas pessoas.
- A meta de casal é dividida igualmente entre as duas cartelas nesta primeira versão.
- As metas são números inteiros em reais, e a distribuição é feita apenas com bolinhas de R$ 1, R$ 2, R$ 5 e R$ 10.
- Como cada cartela possui 365/366 bolinhas, a meta por cartela precisa caber entre o mínimo e o máximo possível. Algumas metas podem não formar uma soma exata com essas quatro denominações; o gerador valida a soma antes de salvar.
- Uma conta só pode pertencer a um desafio por vez nesta versão. Para participar de outro desafio, será necessário criar outra conta ou, numa próxima versão, permitir múltiplos desafios por conta.
- Esta versão é um ponto de partida para testes. Faça o teste de isolamento de duas salas antes de convidar outras pessoas.
