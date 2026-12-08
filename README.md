# Roleta de aniversário da Linha Óptica

Aplicação web para as duas lojas. A distribuição de brindes e o registo de participantes usam a mesma base de dados.

| Rota | Utilização |
| --- | --- |
| `/loja-1` | Roleta da Loja 1 |
| `/loja-2` | Roleta da Loja 2 |
| `/admin` | Cadastros, estoque e contacto do vencedor |
| `/admin/sorteio` | Tela para filmar o sorteio manual |

## Executar localmente

Use Node.js 24.

```sh
npm ci
npm test
npm start
```

A demonstração local usa PostgreSQL embutido, com os dados guardados em `.data/`, e a palavra-passe de demonstração `demo-roleta-local`. Defina `ADMIN_PASSWORD` em `.env` para a substituir. Use apenas dados fictícios nesta demonstração.

## Vercel

Importe o repositório como aplicação Express e use Node.js 24. Configure as variáveis abaixo antes de usar os links com participantes reais. Execute `supabase/setup.sql` numa base dedicada antes do primeiro deploy. O script cria o esquema privado `roleta`, ativa RLS e carrega o estoque inicial. A aplicação usa uma role dedicada com acesso ao esquema e às operações necessárias. Use uma base separada para testes e outra para a campanha.

| Variável | Valor |
| --- | --- |
| `DATABASE_URL` | URL PostgreSQL com TLS e pool de ligações |
| `ADMIN_PASSWORD` | Palavra-passe forte, com pelo menos 16 caracteres |
| `DRAW_AT` | Data e hora ISO com fuso. Por defeito, `2026-12-23T12:00:00+00:00` |

## Operação

- Os estoques começam com 128 unidades na Loja 1 e 66 na Loja 2.
- A roleta dá a mesma probabilidade a cada tipo de brinde disponível. A última unidade sai da roleta após a atribuição. O estoque e a inscrição são registados na mesma transação.
- Uma participação por WhatsApp é aplicada às duas lojas. Quando o estoque local acaba, o formulário continua disponível para inscrição só no voucher.
- Às 12h de Portugal continental do dia configurado, as inscrições encerram e a equipa pode iniciar manualmente o sorteio. Cada inscrição tem a mesma probabilidade de vencer. O resultado é guardado e permanece visível se a tela for recarregada.
- O ecrã do sorteio revela o nome. Consulte o WhatsApp no painel para contactar o vencedor manualmente.

Para rever o visual na Vercel antes do lançamento, defina `ROLETA_DEMO=1` e
`ADMIN_PASSWORD`. A roleta simula o giro sem pedir dados pessoais. O painel
mostra o estoque inicial e o sorteio oficial fica indisponível. Remova
`ROLETA_DEMO` e configure `DATABASE_URL` antes de abrir inscrições reais.
