# Sensação Mix — pedidos online

O site mantém o visual e o cardápio da prévia, agora com um Worker Cloudflare e banco D1 compartilhado. O Worker cria as tabelas necessárias na primeira chamada à API. O painel permite acompanhar pedidos, alterar status e cadastrar fotos de produtos. O endpoint de impressão é consumido pelo agente Windows, que imprime pela fila da impressora POS 80 instalada no computador.

## Publicação no Cloudflare

1. Envie os arquivos index.html, live.js, worker.js e wrangler.jsonc para a raiz do repositório GitHub ultranetinformatica17-bot/Sensa-o-Mix.
2. O Worker precisa ser implantado pela configuração wrangler.jsonc da raiz. O banco D1 já criado para este projeto é referenciado por nome e ID no arquivo.
3. No Worker sensa-o-mix, adicione dois segredos em Configurações → Variáveis de tempo de execução e segredos:
   - ADMIN_PASSWORD: uma senha longa, exclusiva, para entrar no painel da loja.
   - PRINTER_TOKEN: outro segredo longo, diferente, usado só pelo agente da impressora.
4. Teste https://sensa-o-mix.ultranetinformatica17.workers.dev/api/health. Deve responder {"ok":true,"database":"connected"}.
5. Abra a URL do Worker para fazer pedidos. A URL antiga do GitHub Pages continua sendo apenas a publicação estática e não usa o banco D1.

Não coloque os segredos no repositório, em arquivos do site ou no código do navegador.

## Impressão automática no Windows

1. Instale o driver da impressora no Windows do computador da loja. Confirme que ela imprime uma página de teste do Windows.
2. Em **Impressão**, baixe e execute **Instalar_Impressora_Sensacao_Mix.bat** na conta do Windows da loja. Informe o `PRINTER_TOKEN` na primeira instalação. O agente aparece na área de notificação perto do relógio, inicia com essa conta e volta a executar se for encerrado.
3. Em **Impressão automática**, confirme a impressora detectada e o papel. Se houver mais de uma opção sem seleção automática, escolha no painel. Use **Bobina térmica 80 mm** para a POS 80 ou **Padrão da impressora** para A4 e outros formatos configurados no driver.
4. Salve a escolha, pause a impressão automática e clique em **Imprimir comanda de teste**. O teste aparece na fila de impressão, sem cadastrar uma venda. Confira o papel, a acentuação e o corte.
5. Ative a impressão automática, deixe **1 via** e confira um pedido de ponta a ponta. O status **Enviado ao Windows** confirma a entrega ao sistema de impressão. Confira também se a comanda saiu no papel.

Os pedidos ficam na fila enquanto a impressora selecionada estiver indisponível. O computador da loja aparece no painel quando o agente está online.

Se o painel indicar falha ou pedir conferência, verifique se alguma via saiu e use **Imprimir pedido** ou **Reimprimir**. A fila conserva a tentativa anterior para consulta. Se já houver uma versão antiga do agente nesse computador, execute novamente o instalador atualizado antes de usar o teste e o histórico.

## Limites deste primeiro fluxo

- O pagamento é escolhido no checkout; Pix, dinheiro e cartão são combinados para pagamento na entrega ou retirada. Não há cobrança online integrada.
- O mapa grava o ponto escolhido no pedido. A loja ainda deve validar área atendida e taxa de entrega.
- O histórico de pedidos do cliente fica associado ao navegador que fez o pedido. A consulta pública usa somente o código do pedido e mostra status e total, sem expor endereço ou telefone.
- O agente de impressão deve ficar instalado em cada computador que precise imprimir. Navegadores não podem imprimir silenciosamente por USB sem um serviço local.
