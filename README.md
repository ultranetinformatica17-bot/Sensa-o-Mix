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

## Impressão na POS 80

No computador da loja, instale a impressora POS 80 no Windows e deixe-a ligada. O Windows precisa mostrar a impressora como disponível. Execute o instalador PowerShell com a URL do Worker, o PRINTER_TOKEN configurado no Cloudflare e, se necessário, o nome exato da impressora no Windows. Ele instala um agente que inicia quando o usuário entra no Windows, consulta a fila a cada quatro segundos e imprime os pedidos novos. O computador e o agente precisam permanecer ligados e conectados à internet.

O agente usa a fila e o driver instalados no Windows. Antes de receber pedidos de clientes, faça um pedido de teste e confira o papel, o tamanho, a acentuação, o corte e o nome da impressora.

## Limites deste primeiro fluxo

- O pagamento é escolhido no checkout; Pix, dinheiro e cartão são combinados para pagamento na entrega ou retirada. Não há cobrança online integrada.
- O mapa grava o ponto escolhido no pedido. A loja ainda deve validar área atendida e taxa de entrega.
- O histórico de pedidos do cliente fica associado ao navegador que fez o pedido. A consulta pública usa somente o código do pedido e mostra status e total, sem expor endereço ou telefone.
- O agente de impressão deve ficar instalado em cada computador que precise imprimir. Navegadores não podem imprimir silenciosamente por USB sem um serviço local.
