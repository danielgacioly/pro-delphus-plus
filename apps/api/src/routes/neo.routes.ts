import { Router } from 'express'
import multer from 'multer'
import {
  ApiError,
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type GenerateContentParameters,
  type Part,
  type Schema,
} from '@google/genai'
import { ZodError } from 'zod'
import { env, IS_PRODUCTION } from '../lib/env.js'
import { requireAuth } from '../middleware/auth.js'
import { asyncHandler, HttpError } from '../middleware/errorHandler.js'
import { buildNeoSystemInstruction } from '../lib/neoKnowledge.js'
import { recentHistory } from '../lib/neoHistory.js'
import { neoThinkingFor, type NeoThinking } from '../lib/neoThinking.js'
import { IdRedactingStream, neoToolStatus } from '../lib/neoStream.js'
import {
  toPublicPendingAction,
  getPendingAction,
  discardPendingAction,
  redactInternalIds,
  type PendingAction,
} from '../lib/neoPendingActions.js'
import { confirmedUpFront, isPlainYesToDefault } from '../lib/neoConsent.js'
import {
  buscarProdutos,
  listarClientes,
  buscarCliente,
  listarSetores,
  buscarAluguel,
  proporOrcamentoAluguel,
  buscarOrcamentos,
  buscarPedidos,
  verificarPendencias,
  criarTarefa,
  proporOrcamento,
  proporEdicaoOrcamento,
  proporPedido,
  proporEdicaoPedido,
  proporCliente,
  proporEdicaoCliente,
  buscarBiblioteca,
  proporRegistroBiblioteca,
  DefaultDescriptionQuestion,
} from '../lib/neoTools.js'
import { toQuoteDTO, toClientDTO, toLibraryEntryDTO, toRentalQuoteDTO } from '../lib/dto.js'
import { createQuoteRecord, updateQuoteRecord } from './quotes.routes.js'
import { createRentalQuoteRecord } from './rentalQuotes.routes.js'
import { createOrderRecord, updateOrderRecord, toOrderDTOFresh } from './orders.routes.js'
import { createClientRecord, updateClientRecord } from './clients.routes.js'
import { createLibraryEntryRecord } from './library.routes.js'

export const neoRouter = Router()
neoRouter.use(requireAuth)

// O lite responde em 2-5s, mas às vezes passa de 25s; o teto evita que uma
// chamada travada deixe a pessoa olhando os três pontinhos pra sempre.
const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY, httpOptions: { timeout: 45_000 } })

// Em memória, não em disco: é áudio de ditado, não um documento do sistema —
// vira texto e é descartado, nunca precisa sobreviver a um restart.
const audioUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } })

const AUDIO_EXTENSION: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
}
const MAX_TOOL_ITERATIONS = 6
// Quanto raciocinar vem de neoThinkingFor (por pergunta). Raciocínio é
// cobrado como saída e soma tempo em cada uma das 3-5 chamadas de um
// orçamento, então só sobe onde há interpretação a fazer.
const THINKING_LEVEL = { low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM } as const
// Picos de 429 (limite por minuto) e 5xx do Gemini costumam passar em segundos;
// sem retry, cada soluço desses virava erro na cara do usuário.
const RETRY_DELAYS_MS = [1500, 4000]

function isTransient(err: unknown) {
  if (err instanceof ApiError) return err.status === 429 || err.status >= 500
  // O timeout do nosso próprio httpOptions bate como DOMException AbortError,
  // não ApiError — mas "não respondeu a tempo" é tão "tente de novo" quanto
  // um 503 explícito. Visto ao vivo: gemini-3.6-flash abortou aos 45s sem
  // nunca devolver status nenhum, e sem isto o fallback parava ali.
  return err instanceof DOMException && err.name === 'AbortError'
}

// Modelos que recusaram o nível de raciocínio (400). O parâmetro é só
// otimização: se um modelo novo configurado no .env não aceitar, o NEO segue
// sem ele em vez de parar de responder.
const modelsWithoutThinkingLevel = new Set<string>()

function isThinkingLevelRejected(err: unknown) {
  return err instanceof ApiError && err.status === 400 && /thinking/i.test(err.message)
}

/** Uma resposta do Gemini já montada a partir dos pedaços do stream. */
interface NeoTurn {
  /** Todas as partes, como vieram — inclui o `thoughtSignature` dos modelos 3.x. */
  content: Content
  functionCalls: FunctionCall[]
  text: string
}

interface StreamHandlers {
  /** Texto novo da resposta, na hora em que o Gemini escreve. */
  onText: (text: string) => void
  /** O texto já mostrado não vale mais (a tentativa falhou e vai ser refeita). */
  onReset: () => void
}

// Tenta um modelo específico, em streaming, com retry em erro transitório
// (429/5xx). Deixa o erro original subir (sem embrulhar em HttpError) — quem
// decide se vale a pena tentar um modelo alternativo, ou desistir de vez, é
// o chamador.
async function callGeminiModel(model: string, params: Omit<GenerateContentParameters, 'model'>, handlers: StreamHandlers) {
  const startedAt = Date.now()
  for (let attempt = 0; ; attempt++) {
    let emitted = false
    try {
      const config = modelsWithoutThinkingLevel.has(model) ? { ...params.config, thinkingConfig: undefined } : params.config
      const stream = await ai.models.generateContentStream({ ...params, config, model })
      const parts: Part[] = []
      let firstTextAt: number | undefined
      for await (const chunk of stream) {
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          parts.push(part)
          if (part.text && !part.thought) {
            firstTextAt ??= Date.now()
            emitted = true
            handlers.onText(part.text)
          }
        }
      }
      // Sempre loga, mesmo em produção (sem isso, uma reclamação de "tá lento"
      // não tinha como ser diagnosticada — só suspeita) — sem dado sensível,
      // só duração e quantas tentativas precisou.
      const firstText = firstTextAt ? `, primeiro texto em ${firstTextAt - startedAt}ms` : ''
      console.info(`[neo] ${model} respondeu em ${Date.now() - startedAt}ms${firstText} (tentativa ${attempt + 1})`)
      return {
        content: { role: 'model', parts },
        functionCalls: parts.flatMap((p) => (p.functionCall ? [p.functionCall] : [])),
        text: parts
          .filter((p) => p.text && !p.thought)
          .map((p) => p.text)
          .join(''),
      } satisfies NeoTurn
    } catch (err) {
      if (emitted) handlers.onReset()
      if (isThinkingLevelRejected(err) && !modelsWithoutThinkingLevel.has(model)) {
        console.warn(`[neo] ${model} não aceita thinkingLevel, seguindo sem ele`)
        modelsWithoutThinkingLevel.add(model)
        // Não conta como tentativa: as de erro transitório continuam todas.
        attempt--
        continue
      }
      if (isTransient(err) && attempt < RETRY_DELAYS_MS.length) {
        const reason = err instanceof ApiError ? String(err.status) : 'timeout'
        console.warn(`[neo] ${model} ${reason}, nova tentativa em ${RETRY_DELAYS_MS[attempt]}ms`)
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
        continue
      }
      console.error(`[neo] falha ao chamar ${model} após ${Date.now() - startedAt}ms:`, err)
      throw err
    }
  }
}

// O ApiError do Gemini traz `status` 4xx (ex.: 429 de cota), e o errorHandler
// repassaria a mensagem crua do Google — com detalhes de cota/projeto — como
// se fosse erro do request. Aqui vira uma mensagem amigável.
function neoUnavailableError(err: unknown): HttpError {
  if (err instanceof ApiError && err.status === 429) {
    return new HttpError(503, 'O NEO atingiu o limite de uso por agora. Tenta de novo daqui a pouco.')
  }
  // Crédito pré-pago do projeto no Google zerou: não passa sozinho, então
  // "tenta de novo" seria enganoso — alguém precisa recarregar no AI Studio.
  if (err instanceof ApiError && err.status === 402) {
    return new HttpError(503, 'O NEO está sem créditos do Gemini. Avise o administrador para recarregar no Google AI Studio.')
  }
  return new HttpError(502, 'O NEO não conseguiu responder agora. Tenta de novo em instantes.')
}

// Tenta o modelo preferido e, se ele esgotar as tentativas com um erro
// transitório (pico de demanda do lado do Google, não algo que repetir vai
// resolver), cai pros modelos de `GEMINI_FALLBACK_MODELS` em ordem — cada um
// tem cota grátis própria, então um "high demand" isolado num modelo não
// deixa o NEO inteiro sem responder. Devolve também qual modelo respondeu,
// pra quem chama continuar usando o mesmo nas próximas idas e vindas da
// mesma conversa (evita pagar o custo de redescobrir a cada iteração).
async function generateNeoContent(
  preferredModel: string,
  params: Omit<GenerateContentParameters, 'model'>,
  handlers: StreamHandlers,
) {
  const candidates = [preferredModel, ...env.GEMINI_FALLBACK_MODELS.filter((m) => m !== preferredModel)]
  let lastErr: unknown
  for (const model of candidates) {
    try {
      const turn = await callGeminiModel(model, params, handlers)
      return { turn, modelUsed: model }
    } catch (err) {
      lastErr = err
      if (!isTransient(err)) throw neoUnavailableError(err)
      console.warn(`[neo] ${model} indisponível, tentando modelo alternativo`)
    }
  }
  throw neoUnavailableError(lastErr)
}

// Erro de validação numa ferramenta (faltou moeda, cliente sem endereço,
// orçamento inexistente) é informação pro modelo, não falha do request: ele
// precisa ver o que faltou pra perguntar à pessoa. Só erro inesperado sobe.
function toolErrorForModel(err: unknown) {
  if (err instanceof ZodError) {
    return {
      erro: 'Dados inválidos ou faltando — pergunte à pessoa antes de tentar de novo.',
      problemas: err.issues.map((i) => `${i.path.join('.') || '(geral)'}: ${i.message}`),
    }
  }
  if (err instanceof HttpError && err.status < 500) return { erro: err.message }
  return null
}

const readTools: FunctionDeclaration[] = [
  {
    name: 'buscar_produtos',
    description:
      'Busca produtos ativos do catálogo por setor(es), tipo e/ou texto livre, e também responde pergunta de preço: ordene por preço e use limite pra achar o mais caro/mais barato, ou precoMax/precoMin pra "o que cabe em até X". Devolve nome, SKU, tipo ("modelo completo" ou "componente (peça)"), setores e todos os preços — e, quando a busca traz até 5 produtos, também descricaoPadrao e componentesPadrao (en/pt), que é o que responde "qual é a descrição / quais são os componentes desse produto". Pra "quais são os modelos completos" ou "quantos componentes existem", use o parâmetro tipo — sem ele a lista e o total misturam os dois. O campo "total" da resposta é a contagem REAL de produtos que casam com o filtro (não só os que vieram na lista, que pode vir cortada) — pra "quantos produtos vocês têm", chame sem nenhum filtro e leia "total". Se o texto buscado não bater com nada, a resposta pode vir com "sugestoesPorSemelhanca" (produto parecido, possível erro de digitação) — nesse caso PERGUNTE à pessoa se é um desses antes de usar; nunca escolha sozinho.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        setores: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Nomes de setor, pode incluir vários (inclusive correlatos)' },
        tipo: {
          type: Type.STRING,
          enum: ['modelo_completo', 'componente'],
          description:
            'modelo_completo = o simulador inteiro, que é o que se vende como produto principal; componente = peça isolada (reposição/parte de um modelo). Sem este filtro vêm os dois misturados.',
        },
        texto: { type: Type.STRING, description: 'Texto livre pra buscar no nome/descrição do produto' },
        moeda: { type: Type.STRING, enum: ['BRL', 'USD', 'EUR', 'USD_DISTRIBUIDOR'], description: 'Moeda usada pra ordenar/filtrar preço (padrão BRL)' },
        ordenar: { type: Type.STRING, enum: ['nome', 'preco_desc', 'preco_asc'], description: 'preco_desc = mais caro primeiro; preco_asc = mais barato primeiro' },
        precoMin: { type: Type.NUMBER },
        precoMax: { type: Type.NUMBER, description: 'Ex.: "algo até 5 mil" → precoMax 5000' },
        limite: { type: Type.NUMBER, description: 'Quantos produtos devolver (máx. 30). Pro "mais caro", use 1' },
      },
    },
  },
  {
    name: 'listar_clientes',
    description: 'Lista clientes ativos, com filtros opcionais por texto, setor de interesse ou status "em atendimento".',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filtro: { type: Type.STRING, description: 'Texto livre pra buscar no nome/instituição do cliente' },
        setor: { type: Type.STRING, description: 'Setor de interesse do cliente' },
        emAtendimento: { type: Type.BOOLEAN, description: 'true para só clientes marcados como em atendimento' },
      },
    },
  },
  {
    name: 'buscar_cliente',
    description:
      'Busca um cliente pelo nome da pessoa ou da instituição. Use antes de propor orçamento pra pegar o clientId real. Se não achar nome exato, a resposta pode vir com "sugestoesPorSemelhanca" (cliente parecido, possível erro de digitação) — nesse caso PERGUNTE à pessoa se é um desses ("Você quis dizer X?") antes de usar o clientId; nunca escolha sozinho.',
    parameters: { type: Type.OBJECT, properties: { nome: { type: Type.STRING } }, required: ['nome'] },
  },
  {
    name: 'buscar_aluguel',
    description:
      'Devolve a tabela de aluguel (locação do set e das pinças cirúrgicas): nome, o que está incluso, quantidade, preço MENSAL (só em reais), se o preço é por unidade ou do item inteiro, e o total por mês já calculado (aluguelId serve pra propor_orcamento_aluguel). Use SEMPRE que perguntarem quanto custa alugar/locação/aluguel de set, torre ou pinças — nunca responda preço de aluguel de memória, e nunca procure aluguel em buscar_produtos (não é produto do catálogo).',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'listar_setores',
    description: 'Lista todos os setores/áreas médicas do catálogo.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'buscar_orcamentos',
    description:
      'Busca orçamentos (os 10 mais recentes que casarem) por número e/ou nome do cliente. Devolve id, itens, moeda, total e números dos pedidos já criados. Use pra achar o id antes de editar orçamento ou criar pedido.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        numero: { type: Type.STRING, description: 'Número do orçamento, ex. 260915-01 (aceita parte)' },
        cliente: { type: Type.STRING, description: 'Nome do cliente' },
      },
    },
  },
  {
    name: 'buscar_pedidos',
    description: 'Busca pedidos (os 10 mais recentes que casarem) por número e/ou nome do cliente. Use pra achar o id antes de editar pedido.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        numero: { type: Type.NUMBER, description: 'Número do pedido' },
        cliente: { type: Type.STRING, description: 'Nome do cliente' },
      },
    },
  },
  {
    name: 'verificar_pendencias',
    description:
      'Lista o que está parado: pedidos pendentes sem AWB e/ou Nota Fiscal (conforme o pedido é nacional ou internacional) e clientes marcados em atendimento sem orçamento recente ou nunca orçados. Use pra perguntas como "o que falta fazer", "tem pendência", "quem eu preciso retornar".',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  {
    name: 'buscar_biblioteca',
    description:
      'Busca na Biblioteca — perguntas que clientes já fizeram sobre os simuladores (funcionalidade, material, uso médico, o que dá ou não dá pra fazer) ou sobre um cliente, com a resposta que a empresa confirmou. A busca é por significado: mande a pergunta do jeito que a pessoa fez, não precisa acertar as palavras. Use SEMPRE que perguntarem se um produto tem/faz/simula algo, ou qualquer dúvida técnica/médica sobre um simulador — antes de responder com conhecimento próprio. "semelhanca" diz se é quase a mesma pergunta ou só do mesmo assunto.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        pergunta: { type: Type.STRING, description: 'A pergunta, com as palavras da pessoa (inclua o nome do produto se ela citou)' },
        produtoId: { type: Type.STRING, description: 'Só se a pergunta é sobre um produto específico: productId de buscar_produtos' },
        clienteId: { type: Type.STRING, description: 'Só se a pergunta é sobre um cliente específico: clienteId de buscar_cliente' },
      },
      required: ['pergunta'],
    },
  },
]

const itemSchema = {
  type: Type.OBJECT,
  properties: {
    productId: { type: Type.STRING },
    quantity: { type: Type.NUMBER },
    unitPrice: {
      type: Type.NUMBER,
      description:
        'Preço negociado do item ("preço especial"), quando diferente do preço de catálogo. Pedido de desconto num item específico ("10% de desconto nesse produto") vai AQUI — calcule preço de catálogo × (1 - desconto) e preencha este campo. Não use o campo "discount" do orçamento pra isso: ele é um abatimento geral sobre o total, não por item.',
    },
    title: { type: Type.STRING, description: 'Nome customizado do item, só se a pessoa pedir um diferente do nome de catálogo' },
    description: {
      type: Type.STRING,
      description:
        'Descrição impressa no item. OMITA para usar a descrição padrão do produto (só preencha se a pessoa recusou o padrão e ditou uma).',
    },
    components: {
      type: Type.STRING,
      description:
        'Componentes do item, só de modelo completo ("1 MMT 0, 1 MMT 1"), sem o rótulo "Componentes:" — o sistema coloca. OMITA para usar os componentes padrão do produto; só preencha se a pessoa recusou o padrão e ditou os dela. String vazia = sem componentes.',
    },
    oldPricePromo: {
      type: Type.BOOLEAN,
      description:
        'true quando a pessoa pedir "promoção com preços antigos"/"preço antigo"/"old price" pra este item (ou pra todos os itens): o preço antigo vira o valor riscado do documento e o cobrado segue o de catálogo, ou o unitPrice se a pessoa der um. Só na tabela FINAL. OMITA quando a pessoa não pedir.',
    },
  },
  required: ['productId', 'quantity'],
}

// Na edição o orçamento é reescrito inteiro: sem repassar o preço/nome que já
// estavam no item, um preço especial negociado com o cliente voltaria
// silenciosamente pro preço de catálogo.
const editItemSchema = {
  type: Type.OBJECT,
  properties: {
    productId: { type: Type.STRING },
    quantity: { type: Type.NUMBER },
    unitPrice: {
      type: Type.NUMBER,
      description:
        'Preço negociado do item ("preço especial"). Repita o valor atual (de buscar_orcamentos) quando não muda; se a pessoa pedir desconto nesse item agora, calcule o valor novo aqui — não use o campo "discount" do orçamento, que é um abatimento geral sobre o total, não por item.',
    },
    title: { type: Type.STRING, description: 'Repita o title atual do item, se houver' },
    description: {
      type: Type.STRING,
      description: 'Repita a description atual do item (de buscar_orcamentos), ou a nova se a pessoa pediu pra mudar. Sem repassar, volta pro padrão do produto.',
    },
    components: {
      type: Type.STRING,
      description: 'Repita os components atuais do item (de buscar_orcamentos), ou os novos se a pessoa pediu pra mudar. Sem repassar, voltam pro padrão do produto. String vazia = sem componentes.',
    },
    oldPricePromo: {
      type: Type.BOOLEAN,
      description:
        'Repita o oldPricePromo atual do item (de buscar_orcamentos) — sem repassar, a promoção com preço antigo se perde. true/false só quando a pessoa pedir pra ligar/desligar a promoção com preços antigos nesse item. Só na tabela FINAL.',
    },
  },
  required: ['productId', 'quantity'],
}

const quoteFieldsProps = {
  clientPrefix: {
    type: Type.STRING,
    enum: ['NONE', 'MR', 'MS'],
    description: 'Prefixo do cliente no documento: MR = Sr./Mr., MS = Sra./Ms., NONE = nenhum. Só se a pessoa disser.',
  },
  clientName: { type: Type.STRING },
  clientId: { type: Type.STRING, description: 'Id do cliente cadastrado (de buscar_cliente), se houver' },
  items: { type: Type.ARRAY, items: itemSchema },
  exportScope: { type: Type.STRING, enum: ['NATIONAL', 'INTERNATIONAL'], description: 'NATIONAL = Brasil, sempre BRL e português' },
  currency: { type: Type.STRING, enum: ['BRL', 'USD', 'EUR'], description: 'Obrigatório se INTERNATIONAL (USD ou EUR)' },
  language: { type: Type.STRING, enum: ['PT', 'EN', 'ES'], description: 'Idioma do documento. Obrigatório se INTERNATIONAL' },
  priceTier: { type: Type.STRING, enum: ['FINAL', 'DISTRIBUTOR'], description: 'Obrigatório se USD' },
  freight: { type: Type.NUMBER, description: 'Frete, na moeda do orçamento' },
  discount: {
    type: Type.NUMBER,
    description:
      'Desconto GERAL, sem menção a item específico ("me dá 10% de desconto" sem falar de produto nenhum) — valor ABSOLUTO sobre o total do orçamento, na moeda do orçamento, nunca porcentagem. Some o subtotal dos itens (quantidade × preço de catálogo de cada um) e calcule você mesmo o valor absoluto antes de preencher. Desconto pedido pra um produto específico vai no unitPrice desse item, não aqui.',
  },
  notes: {
    type: Type.STRING,
    description:
      'Comentários/observações do orçamento. Ao CRIAR: mande só o comentário da pessoa — o sistema junta às observações padrão. Ao EDITAR: acrescenta ao que já existe — pegue o notes atual de buscar_orcamentos e mande ele + o texto novo. Só substitui o texto inteiro se a pessoa pedir isso explicitamente.',
  },
}

// Peso por unidade e divisão por caixa são informados por SKU/nome do item; a
// API converte pro formato posicional que o banco guarda.
const orderItemProps: Record<string, Schema> = {
  pesosPorItem: {
    type: Type.ARRAY,
    description: 'Kg/Un: peso por unidade de cada item do orçamento',
    items: {
      type: Type.OBJECT,
      properties: {
        item: { type: Type.STRING, description: 'SKU ou nome exato do item, como veio em buscar_orcamentos' },
        kgPorUnidade: { type: Type.NUMBER },
      },
      required: ['item', 'kgPorUnidade'],
    },
  },
  caixas: {
    type: Type.ARRAY,
    description:
      'O que vai em cada caixa, do jeito que a pessoa falar. Item que não está no orçamento é aceito como item avulso e sai destacado no cartão.',
    items: {
      type: Type.OBJECT,
      properties: {
        caixa: { type: Type.NUMBER, description: 'Número da caixa, começando em 1' },
        itens: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: { item: { type: Type.STRING }, quantidade: { type: Type.NUMBER } },
            required: ['item', 'quantidade'],
          },
        },
      },
      required: ['caixa', 'itens'],
    },
  },
}

const writeTools: FunctionDeclaration[] = [
  {
    name: 'criar_tarefa',
    description:
      'Cria uma tarefa no quadro pessoal (Minha Pro Delphus) de quem está conversando com você — GRAVA NA HORA, sem prévia nem confirmação (diferente das ferramentas "propor_*"): é um lembrete pessoal, não um documento comercial. Use quando pedirem pra anotar, lembrar ou criar uma tarefa/pendência.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        titulo: { type: Type.STRING },
        notas: { type: Type.STRING },
        clienteNome: { type: Type.STRING, description: 'Nome do cliente relacionado, se houver — texto livre' },
        tags: { type: Type.ARRAY, items: { type: Type.STRING } },
        prazo: { type: Type.STRING, description: 'Data limite, formato AAAA-MM-DD' },
        coluna: { type: Type.STRING, description: 'Nome da coluna do quadro a usar; se não informar, usa a primeira' },
        orcamentoId: { type: Type.STRING, description: 'Id do orçamento relacionado (de buscar_orcamentos), se houver' },
        pedidoId: { type: Type.STRING, description: 'Id do pedido relacionado (de buscar_pedidos), se houver' },
      },
      required: ['titulo'],
    },
  },
  {
    name: 'propor_orcamento',
    description:
      'Monta uma prévia de orçamento novo — NÃO grava nada. Antes, tenha confirmado com a pessoa: cliente, itens (productId real de buscar_produtos) e quantidades, se é nacional ou internacional e, se internacional, moeda, idioma e (em USD) preço final ou distribuidor. NÃO pergunte sobre descrição e componentes padrão: chame direto, e o sistema pergunta se faltar. Se a ferramenta devolver "erro", pergunte o que falta.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ...quoteFieldsProps,
        padraoDescricaoComponentesAutorizado: {
          type: Type.BOOLEAN,
          description:
            'true se a pessoa disse que quer a descrição padrão e os componentes padrão — respondendo à sua pergunta OU já no próprio pedido ("descrição e componentes padrão"); aí não pergunte de novo. Sem isso, a ferramenta recusa a proposta que não tem description/components preenchidos.',
        },
      },
      required: ['clientName', 'items'],
    },
  },
  {
    name: 'propor_orcamento_aluguel',
    description:
      'Monta uma prévia de orçamento de ALUGUEL (documento próprio, só em reais, sem pedido) — NÃO grava nada. Antes, tenha com a pessoa: cliente (clientId real de buscar_cliente, ou só o nome), itens do aluguel (aluguelId de buscar_aluguel) e o prazo (período + quantidade, ex.: "2 trimestres"). O valor é MENSAL: o total é quantidade × valor mensal × meses. NUNCA invente preço: sem valorMensal vale o da tabela; só preencha valorMensal se a pessoa ditou outro valor. Se a ferramenta devolver "erro", pergunte o que falta.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        clientName: { type: Type.STRING, description: 'Nome do cliente como vai no documento' },
        clientId: { type: Type.STRING, description: 'clienteId de buscar_cliente, se o cliente é do cadastro' },
        idioma: { type: Type.STRING, enum: ['PT', 'EN'], description: 'Idioma do documento (padrão PT)' },
        prefixo: { type: Type.STRING, enum: ['NONE', 'MR', 'MS'], description: 'Sr./Sra. (MR/MS) — só se a pessoa disse' },
        periodo: { type: Type.STRING, enum: ['MONTH', 'QUARTER', 'SEMESTER', 'YEAR'], description: 'Unidade do prazo: mês, trimestre, semestre ou ano' },
        quantidadePeriodos: { type: Type.NUMBER, description: 'Quantas unidades de prazo (ex.: 2 trimestres → periodo QUARTER, quantidadePeriodos 2)' },
        comentarios: { type: Type.STRING },
        itens: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              aluguelId: { type: Type.STRING, description: 'aluguelId de buscar_aluguel' },
              quantidade: { type: Type.NUMBER, description: 'Sem isto vale a quantidade da tabela (1 set; 20 pinças)' },
              valorMensal: { type: Type.NUMBER, description: 'Valor mensal POR UNIDADE em R$, só se a pessoa ditou um valor diferente da tabela' },
            },
            required: ['aluguelId'],
          },
        },
      },
      required: ['clientName', 'periodo', 'quantidadePeriodos', 'itens'],
    },
  },
  {
    name: 'propor_edicao_orcamento',
    description:
      'Monta uma prévia de edição de um orçamento existente — NÃO grava nada. Substitui o orçamento inteiro: pegue os dados atuais com buscar_orcamentos e mande todos os campos e itens, só com as mudanças pedidas aplicadas.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        orcamentoId: { type: Type.STRING },
        ...quoteFieldsProps,
        items: { type: Type.ARRAY, items: editItemSchema },
        confirmCompletedOrders: { type: Type.BOOLEAN, description: 'true só depois de avisar a pessoa que existe pedido concluído vinculado e ela autorizar' },
      },
      required: ['orcamentoId', 'clientName', 'items'],
    },
  },
  {
    name: 'propor_pedido',
    description:
      'Monta uma prévia de pedido novo a partir de um orçamento (quoteId de buscar_orcamentos) — NÃO grava nada. orderedByEmail/billToText/shipToText vêm do cadastro do cliente vinculado quando existirem; só informe se faltarem ou a pessoa pedir outro valor. Todo o resto você PERGUNTA numa mensagem só (caixas, pagamento, pesos, incoterms ou forma de envio, AWB (só internacional), pedido de compra, data de expedição, Kg/Un, NF e data da NF, e o que vai em cada caixa); pessoaAutorizouPadrao=true só se a pessoa disser explicitamente que pode deixar em branco/usar o padrão. A taxa do PayPal é exceção: pergunte numa mensagem separada, depois de ela dizer que o pagamento é PayPal.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        quoteId: { type: Type.STRING },
        tipoPedido: {
          type: Type.STRING,
          enum: ['NATIONAL', 'INTERNATIONAL'],
          description: 'Se a pessoa disse (nesta ou em mensagem anterior) que o pedido é nacional ou internacional. Omita se ela não disse.',
        },
        orderedByEmail: { type: Type.STRING },
        billToText: { type: Type.STRING, description: 'Endereço de cobrança completo' },
        shipToText: { type: Type.STRING, description: 'Endereço de entrega completo' },
        shipToNote: { type: Type.STRING, description: 'Observação de entrega, se a pessoa der' },
        exchangeRate: { type: Type.NUMBER, description: 'Só internacional: câmbio da moeda do orçamento pra BRL. Omita pra usar o câmbio do dia.' },
        packageCount: { type: Type.NUMBER, description: 'Número de caixas' },
        prepaymentBy: { type: Type.STRING, enum: ['PAYPAL', 'WIRE_TRANSFER', 'PIX'], description: 'PIX só em pedido nacional; PAYPAL só em internacional' },
        paypalFee: { type: Type.NUMBER, description: 'Taxa do PayPal. Só quando o pagamento é PayPal, e perguntada numa mensagem separada' },
        creditCardPaymentLink: {
          type: Type.STRING,
          description: 'Só nacional: link de pagamento do cartão de crédito, se a pessoa mandar um. Opcional — não pergunte se ela não falar em cartão.',
        },
        incoterms: { type: Type.STRING, description: 'Só internacional, ex. EXW, DAP, DDP' },
        shippingMethod: { type: Type.STRING, description: 'Só nacional, ex. SEDEX, PAC, transportadora' },
        netWeightKg: { type: Type.NUMBER },
        grossWeightKg: { type: Type.NUMBER },
        awbNumber: { type: Type.STRING, description: 'AWB do envio — só pedido internacional' },
        purchaseOrder: { type: Type.STRING, description: 'Pedido de compra do cliente' },
        shipDate: { type: Type.STRING, description: 'Data de expedição, formato AAAA-MM-DD' },
        nfNumber: { type: Type.STRING, description: 'Número da nota fiscal' },
        nfDate: { type: Type.STRING, description: 'Data da nota fiscal, formato AAAA-MM-DD' },
        ...orderItemProps,
        pessoaAutorizouPadrao: { type: Type.BOOLEAN, description: 'true só se a pessoa autorizou explicitamente usar padrão/deixar em branco o que falta (nunca vale pra taxa do PayPal)' },
      },
      required: ['quoteId'],
    },
  },
  {
    name: 'propor_edicao_pedido',
    description: 'Monta uma prévia de edição de um pedido existente (pedidoId de buscar_pedidos) — NÃO grava nada. Mande só os campos que mudam.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        pedidoId: { type: Type.STRING },
        packageCount: { type: Type.NUMBER },
        prepaymentBy: { type: Type.STRING, enum: ['PAYPAL', 'WIRE_TRANSFER', 'PIX'], description: 'PIX só em pedido nacional; PAYPAL só em internacional' },
        paypalFee: { type: Type.NUMBER },
        creditCardPaymentLink: { type: Type.STRING, description: 'Só nacional: link de pagamento do cartão. String vazia apaga.' },
        incoterms: { type: Type.STRING },
        shippingMethod: { type: Type.STRING },
        netWeightKg: { type: Type.NUMBER },
        grossWeightKg: { type: Type.NUMBER },
        awbNumber: { type: Type.STRING },
        purchaseOrder: { type: Type.STRING },
        shipDate: { type: Type.STRING, description: 'AAAA-MM-DD' },
        nfNumber: { type: Type.STRING },
        nfDate: { type: Type.STRING, description: 'AAAA-MM-DD' },
        ...orderItemProps,
        billToText: { type: Type.STRING },
        shipToText: { type: Type.STRING },
        shipToNote: { type: Type.STRING, description: 'Observação de entrega' },
        exchangeRate: { type: Type.NUMBER, description: 'Só internacional: câmbio pra BRL' },
        orderedByEmail: { type: Type.STRING },
      },
      required: ['pedidoId'],
    },
  },
  {
    name: 'propor_cliente',
    description:
      'Monta uma prévia de cadastro de um cliente novo — NÃO grava nada. Só o nome é obrigatório; o resto é o que a pessoa foi contando na conversa (ver o passo 1 do processo comercial) — não invente endereço, e-mail ou telefone que ninguém disse.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        kind: { type: Type.STRING, enum: ['INDIVIDUAL', 'INSTITUTION', 'DISTRIBUTOR'] },
        institution: { type: Type.STRING },
        email: { type: Type.STRING },
        phone: { type: Type.STRING },
        country: { type: Type.STRING },
        billToText: { type: Type.STRING, description: 'Endereço de cobrança completo' },
        shipToText: { type: Type.STRING, description: 'Endereço de entrega completo' },
        sectors: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Setores/áreas de interesse do cliente' },
        inService: { type: Type.BOOLEAN, description: 'Cliente "em atendimento" (negociação ativa agora)' },
        notes: { type: Type.STRING },
      },
      required: ['name'],
    },
  },
  {
    name: 'propor_edicao_cliente',
    description:
      'Monta uma prévia de edição de um cliente existente (clienteId de buscar_cliente) — NÃO grava nada. Mande só os campos que mudam. notes SUBSTITUI a observação inteira: pra acrescentar algo, mande a observação atual + o texto novo.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        clienteId: { type: Type.STRING },
        name: { type: Type.STRING },
        institution: { type: Type.STRING },
        email: { type: Type.STRING },
        phone: { type: Type.STRING },
        country: { type: Type.STRING },
        billToText: { type: Type.STRING, description: 'Endereço de cobrança completo' },
        shipToText: { type: Type.STRING, description: 'Endereço de entrega completo' },
        inService: { type: Type.BOOLEAN, description: 'Cliente "em atendimento"' },
        notes: { type: Type.STRING },
      },
      required: ['clienteId'],
    },
  },
  {
    name: 'propor_registro_biblioteca',
    description:
      'Monta uma prévia de pergunta nova na Biblioteca — NÃO grava nada. Use quando a pessoa pedir pra anotar/cadastrar/guardar na biblioteca uma resposta que ela já confirmou. Pergunta e resposta com as palavras dela (pode corrigir ortografia), nunca complete a resposta com conhecimento seu. Pelo menos um tópico: productId(s) de buscar_produtos e/ou clienteId(s) de buscar_cliente — se ela não disse de qual produto ou cliente é, pergunte.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        pergunta: { type: Type.STRING },
        resposta: { type: Type.STRING },
        produtoIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        clienteIds: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['pergunta', 'resposta'],
    },
  },
]

function toolArgs<T>(args: Record<string, unknown>) {
  return args as unknown as T
}

// `args` chega como JSON dinâmico vindo do Gemini. As ferramentas continuam
// sendo a fronteira de validação Zod; aqui os tipos são derivados das próprias
// assinaturas para o dispatcher não criar uma segunda definição de payload.
async function dispatchTool(
  name: string,
  args: Record<string, unknown>,
  userId: string,
  lastUserText: string,
): Promise<{ result: unknown; pendingAction?: Awaited<ReturnType<typeof proporOrcamento>>['pendingAction'] }> {
  switch (name) {
    case 'buscar_produtos':
      return { result: await buscarProdutos(toolArgs<Parameters<typeof buscarProdutos>[0]>(args)) }
    case 'listar_clientes':
      return { result: await listarClientes(toolArgs<Parameters<typeof listarClientes>[0]>(args)) }
    case 'buscar_cliente':
      return { result: await buscarCliente(toolArgs<Parameters<typeof buscarCliente>[0]>(args)) }
    case 'buscar_aluguel':
      return { result: await buscarAluguel() }
    case 'listar_setores':
      return { result: await listarSetores() }
    case 'buscar_orcamentos':
      return { result: await buscarOrcamentos(toolArgs<Parameters<typeof buscarOrcamentos>[0]>(args)) }
    case 'buscar_pedidos':
      return { result: await buscarPedidos(toolArgs<Parameters<typeof buscarPedidos>[0]>(args)) }
    case 'verificar_pendencias':
      return { result: await verificarPendencias() }
    case 'buscar_biblioteca':
      return { result: await buscarBiblioteca(toolArgs<Parameters<typeof buscarBiblioteca>[0]>(args)) }
    case 'propor_registro_biblioteca': {
      const { pendingAction, summaryForModel } = await proporRegistroBiblioteca(
        toolArgs<Parameters<typeof proporRegistroBiblioteca>[0]>(args),
        userId,
      )
      return { result: summaryForModel, pendingAction }
    }
    case 'criar_tarefa':
      return { result: await criarTarefa(toolArgs<Parameters<typeof criarTarefa>[0]>(args), userId) }
    case 'propor_orcamento': {
      const { pendingAction, summaryForModel } = await proporOrcamento(toolArgs<Parameters<typeof proporOrcamento>[0]>(args), userId, lastUserText)
      return { result: summaryForModel, pendingAction }
    }
    case 'propor_orcamento_aluguel': {
      const { pendingAction, summaryForModel } = await proporOrcamentoAluguel(toolArgs<Parameters<typeof proporOrcamentoAluguel>[0]>(args), userId)
      return { result: summaryForModel, pendingAction }
    }
    case 'propor_edicao_orcamento': {
      const { pendingAction, summaryForModel } = await proporEdicaoOrcamento(toolArgs<Parameters<typeof proporEdicaoOrcamento>[0]>(args), userId)
      return { result: summaryForModel, pendingAction }
    }
    case 'propor_pedido': {
      const { pendingAction, summaryForModel } = await proporPedido(toolArgs<Parameters<typeof proporPedido>[0]>(args), userId, lastUserText)
      return { result: summaryForModel, pendingAction }
    }
    case 'propor_edicao_pedido': {
      const { pendingAction, summaryForModel } = await proporEdicaoPedido(toolArgs<Parameters<typeof proporEdicaoPedido>[0]>(args), userId, lastUserText)
      return { result: summaryForModel, pendingAction }
    }
    case 'propor_cliente': {
      const { pendingAction, summaryForModel } = await proporCliente(toolArgs<Parameters<typeof proporCliente>[0]>(args), userId)
      return { result: summaryForModel, pendingAction }
    }
    case 'propor_edicao_cliente': {
      const { pendingAction, summaryForModel } = await proporEdicaoCliente(toolArgs<Parameters<typeof proporEdicaoCliente>[0]>(args), userId)
      return { result: summaryForModel, pendingAction }
    }
    default:
      throw new HttpError(500, `Ferramenta desconhecida: ${name}`)
  }
}

/**
 * Orçamento que só esperava o "sim" pra descrição e componentes padrão, por
 * pessoa. A pergunta sai do servidor (DefaultDescriptionQuestion) e, se a
 * resposta seguinte for "sim", o cartão é montado daqui, sem ida ao Gemini —
 * era uma rodada inteira (~6s) só pra o modelo rebuscar cliente e produto que
 * ele já tinha achado. Em memória: vale só pra conversa em andamento.
 */
const DRAFT_TTL_MS = 30 * 60 * 1000
const quoteDrafts = new Map<string, { question: string; draft: DefaultDescriptionQuestion['draft']; createdAt: number }>()

const sameText = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()

/**
 * Texto de depois de montar a prévia. Era o modelo que escrevia, numa ida a
 * mais ao Gemini (~1,5s), sempre dizendo a mesma coisa — o que importa está
 * no cartão.
 */
const PREVIEW_REPLY: Record<PendingAction['kind'], string> = {
  orcamento_criar: 'Montei a prévia do orçamento. Confira no cartão abaixo e clique em Confirmar para gerar.',
  orcamento_editar: 'Montei a prévia da edição do orçamento. Confira no cartão abaixo e clique em Confirmar para aplicar.',
  pedido_criar: 'Montei a prévia do pedido. Confira no cartão abaixo e clique em Confirmar para gerar.',
  pedido_editar: 'Montei a prévia da edição do pedido. Confira no cartão abaixo e clique em Confirmar para aplicar.',
  cliente_criar: 'Montei o cadastro do cliente. Confira no cartão abaixo e clique em Confirmar para gravar.',
  cliente_editar: 'Montei a edição do cliente. Confira no cartão abaixo e clique em Confirmar para aplicar.',
  aluguel_criar: 'Montei a prévia do orçamento de aluguel. Confira no cartão abaixo e clique em Confirmar para gerar.',
  biblioteca_criar: 'Montei a pergunta para a Biblioteca. Confira no cartão abaixo e clique em Confirmar para gravar.',
}

/**
 * Conversa com o NEO em streaming (NDJSON, um evento por linha): `status` diz
 * o que ele está fazendo, `delta` é texto novo da resposta, `reset` descarta
 * o texto mostrado até ali (ele ia chamar ferramenta, ou a tentativa falhou),
 * `done` fecha com a resposta completa e `error` com a mensagem de falha.
 * Esperar a resposta inteira deixava a pessoa olhando três pontinhos durante
 * todas as idas e vindas de um orçamento.
 */
type NeoEvent =
  | { type: 'status'; text: string }
  | { type: 'delta'; text: string }
  | { type: 'reset' }
  | {
      type: 'done'
      reply: string
      pendingAction?: ReturnType<typeof toPublicPendingAction>
      /** Gravado direto, sem cartão, porque a pessoa já tinha confirmado na mensagem. */
      executed?: { kind: PendingAction['kind']; result: ExecutedAction }
    }
  | { type: 'error'; message: string }

neoRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const requestStartedAt = Date.now()
    const message = String(req.body?.message ?? '').trim()
    if (!message) throw new HttpError(400, 'Mensagem vazia')
    const historyIn = recentHistory(Array.isArray(req.body?.history) ? req.body.history : [])
    const lastModelText = historyIn.findLast((h: { role: string }) => h.role === 'model')?.text ?? ''
    let thinking: NeoThinking = neoThinkingFor(message)

    res.status(200)
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache, no-transform')
    // Sem isto o nginx de produção junta a resposta inteira antes de repassar,
    // e o streaming vira de novo uma espera só.
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    const emit = (event: NeoEvent) => res.write(`${JSON.stringify(event)}\n`)

    const redactor = new IdRedactingStream()
    const handlers: StreamHandlers = {
      onText: (text) => {
        const ready = redactor.push(text)
        if (ready) emit({ type: 'delta', text: ready })
      },
      onReset: () => {
        redactor.reset()
        emit({ type: 'reset' })
      },
    }
    const thinkingLabel = () => (thinking === 'medium' ? 'médio' : 'baixo')

    const contents: Content[] = [
      ...historyIn.map((h: { role: string; text: string }) => ({ role: h.role, parts: [{ text: h.text }] })),
      { role: 'user', parts: [{ text: message }] },
    ]

    let pendingAction: ReturnType<typeof toPublicPendingAction> | undefined
    let executed: { kind: PendingAction['kind']; result: ExecutedAction } | undefined
    // A autorização vem do texto que a pessoa digitou, nunca do modelo.
    const executeDirectly = confirmedUpFront(message)
    // Começa no modelo preferido; se algum call cair num fallback, as
    // próximas iterações desta mesma conversa já começam por ele — sem
    // isso, cada iteração pagaria de novo o custo de esgotar as tentativas
    // do modelo principal antes de cair pro alternativo.
    let currentModel = env.GEMINI_MODEL

    function finish(turn: NeoTurn, detail: string) {
      const rest = redactor.flush()
      if (rest) emit({ type: 'delta', text: rest })
      console.info(`[neo] pedido concluído em ${Date.now() - requestStartedAt}ms (${detail}, raciocínio ${thinkingLabel()})`)
      emit({ type: 'done', reply: redactInternalIds(turn.text), pendingAction, executed })
      res.end()
    }

    /** Fecha com um texto do próprio servidor, sem mais uma ida ao Gemini. */
    function finishWith(text: string, detail: string) {
      redactor.reset()
      emit({ type: 'reset' })
      emit({ type: 'delta', text })
      console.info(`[neo] pedido concluído em ${Date.now() - requestStartedAt}ms (${detail}, raciocínio ${thinkingLabel()})`)
      emit({ type: 'done', reply: text, pendingAction, executed })
      res.end()
    }

    /** Proposta pronta: vira cartão, ou é gravada direto se a pessoa já confirmou na mensagem. */
    async function settle(action: PendingAction) {
      if (!executeDirectly) {
        pendingAction = toPublicPendingAction(action)
        return PREVIEW_REPLY[action.kind]
      }
      emit({ type: 'status', text: 'Gravando…' })
      const result = await executePendingAction(action, req.user!.id)
      executed = { kind: action.kind, result }
      return `Pronto, gravei o ${describeExecuted(result)}.`
    }

    try {
      // O rascunho só vale pra resposta logo seguinte à pergunta: qualquer
      // outra mensagem o descarta.
      const draft = quoteDrafts.get(req.user!.id)
      quoteDrafts.delete(req.user!.id)
      if (
        draft &&
        Date.now() - draft.createdAt < DRAFT_TTL_MS &&
        sameText(lastModelText, draft.question) &&
        isPlainYesToDefault(message)
      ) {
        emit({ type: 'status', text: 'Montando orçamento…' })
        try {
          const { pendingAction: action } = await proporOrcamento(
            { ...draft.draft, padraoDescricaoComponentesAutorizado: true },
            req.user!.id,
            message,
          )
          finishWith(await settle(action), 'sim ao padrão, sem Gemini')
          return
        } catch (err) {
          // O rascunho envelheceu (produto desativado, preço mudou de regra):
          // segue pelo caminho normal, com o modelo.
          if (!toolErrorForModel(err)) throw err
        }
      }

      emit({ type: 'status', text: 'Pensando…' })
      for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
        const { turn, modelUsed } = await generateNeoContent(
          currentModel,
          {
            contents,
            config: {
              systemInstruction: buildNeoSystemInstruction(),
              tools: [{ functionDeclarations: [...readTools, ...writeTools] }],
              thinkingConfig: { thinkingLevel: THINKING_LEVEL[thinking] },
            },
          },
          handlers,
        )
        currentModel = modelUsed

        const calls = turn.functionCalls
        if (calls.length === 0) {
          finish(turn, `${iteration + 1} chamada(s) ao Gemini`)
          return
        }

        // Texto que vem junto com uma chamada de ferramenta ("vou buscar…")
        // não é a resposta — a resposta é a que vem depois dos resultados.
        if (turn.text) handlers.onReset()
        // Reaproveita as partes que o próprio Gemini devolveu (em vez de
        // reconstruir só com `functionCall`), porque modelos 3.x anexam um
        // `thoughtSignature` por parte — descartá-lo quebra a continuidade do
        // raciocínio nas próximas iterações do loop de tool calling.
        contents.push(turn.content)
        emit({ type: 'status', text: neoToolStatus(calls.map((c) => c.name ?? '')) })

        // Em paralelo: quando o Gemini pede várias buscas de uma vez, uma não
        // depende da outra, e esperar em fila só somava os tempos.
        const outcomes = await Promise.all(
          calls.map(async (call) => {
            if (!IS_PRODUCTION) console.info(`[neo] ${call.name}`, JSON.stringify(call.args ?? {}))
            const toolStartedAt = Date.now()
            try {
              const dispatched = await dispatchTool(call.name!, call.args ?? {}, req.user!.id, message)
              console.info(`[neo] ${call.name} levou ${Date.now() - toolStartedAt}ms`)
              return { call, result: dispatched.result, pendingAction: dispatched.pendingAction, failed: false }
            } catch (err) {
              if (err instanceof DefaultDescriptionQuestion) {
                return { call, result: { erro: err.message } as unknown, pendingAction: undefined, failed: false, question: err }
              }
              const forModel = toolErrorForModel(err)
              if (!forModel) throw err
              return { call, result: forModel as unknown, pendingAction: undefined, failed: true }
            }
          }),
        )
        // Só faltava o "sim" ao padrão: a pergunta sai pronta, sem o modelo.
        const question = outcomes.find((o) => 'question' in o && o.question)
        if (question && 'question' in question && question.question) {
          quoteDrafts.set(req.user!.id, { question: question.question.question, draft: question.question.draft, createdAt: Date.now() })
          finishWith(question.question.question, `${iteration + 1} chamada(s) ao Gemini, pergunta do padrão pelo servidor`)
          return
        }
        // Na ordem das chamadas, não na de término: se duas propostas saírem
        // juntas, fica valendo sempre a última que o modelo pediu.
        let reply: string | undefined
        for (const outcome of outcomes) {
          if (outcome.pendingAction) {
            try {
              reply = await settle(outcome.pendingAction)
            } catch (err) {
              const forModel = toolErrorForModel(err)
              if (!forModel) throw err
              outcome.result = forModel
              outcome.failed = true
              reply = undefined
            }
          }
          // Ferramenta recusou os dados (faltou algo, veio inválido): a
          // próxima tentativa precisa entender o que corrigir.
          if (outcome.failed) thinking = 'medium'
        }
        // Proposta montada (ou gravada) e nada recusado: a resposta é sempre
        // a mesma, então sai do servidor em vez de mais uma ida ao Gemini.
        if (reply && !outcomes.some((o) => o.failed)) {
          finishWith(reply, `${iteration + 1} chamada(s) ao Gemini`)
          return
        }
        contents.push({
          role: 'user',
          parts: outcomes.map(({ call, result }) => ({ functionResponse: { name: call.name!, response: { result } } })),
        })
        emit({ type: 'status', text: 'Analisando…' })
      }

      // Estourou o teto de ferramentas: em vez de devolver erro (o que joga
      // fora tudo que já foi apurado), pede uma resposta final sem
      // ferramentas — o modelo conclui com o que tem, ou pergunta.
      const { turn: finalTurn } = await generateNeoContent(
        currentModel,
        {
          contents: [
            ...contents,
            { role: 'user', parts: [{ text: 'Responda agora em texto, sem chamar mais ferramentas, com o que você já apurou. Se ainda falta informação, pergunte.' }] },
          ],
          config: { systemInstruction: buildNeoSystemInstruction(), thinkingConfig: { thinkingLevel: THINKING_LEVEL[thinking] } },
        },
        handlers,
      )
      finish(finalTurn, `estourou o teto de ${MAX_TOOL_ITERATIONS} chamadas de ferramenta`)
    } catch (err) {
      // O cabeçalho já saiu (é streaming): o errorHandler não consegue mais
      // mandar um JSON de erro, então a falha vira o último evento.
      if (!(err instanceof HttpError)) console.error('[neo] falha inesperada:', err)
      const text = err instanceof HttpError ? err.message : 'O NEO não conseguiu responder agora. Tenta de novo em instantes.'
      emit({ type: 'error', message: text })
      res.end()
    }
  }),
)

neoRouter.post(
  '/voz',
  audioUpload.single('audio'),
  asyncHandler(async (req, res) => {
    if (!env.GROQ_API_KEY) throw new HttpError(503, 'Ditado por voz não está configurado neste servidor.')
    if (!req.file) throw new HttpError(400, 'Nenhum áudio enviado.')

    const extension = AUDIO_EXTENSION[req.file.mimetype] ?? 'webm'
    const form = new FormData()
    // Uint8Array(buffer) copia pra um ArrayBuffer normal — o Buffer do multer
    // é ArrayBufferLike (podendo ser SharedArrayBuffer), e o Blob global exige
    // o tipo mais estrito.
    form.append('file', new Blob([new Uint8Array(req.file.buffer)], { type: req.file.mimetype }), `ditado.${extension}`)
    form.append('model', 'whisper-large-v3-turbo')
    form.append('language', 'pt')
    form.append('response_format', 'json')

    const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
      body: form,
    })

    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      console.error('[neo] falha ao transcrever com Groq:', response.status, detail)
      if (response.status === 429) {
        throw new HttpError(503, 'O reconhecimento de voz atingiu o limite de uso por agora. Tenta de novo em instantes.')
      }
      throw new HttpError(502, 'Não deu para transcrever o áudio agora. Tenta de novo.')
    }

    const data = (await response.json()) as { text?: string }
    res.json({ text: (data.text ?? '').trim() })
  }),
)

/**
 * Grava de verdade o que uma proposta do NEO montou — pelo botão Confirmar do
 * cartão, ou direto quando a pessoa já confirmou na própria mensagem.
 */
async function executePendingAction(action: PendingAction, userId: string) {
  const result = await (async () => {
    switch (action.kind) {
      case 'orcamento_criar':
        return { resource: 'quote' as const, quote: toQuoteDTO(await createQuoteRecord(action.payload as never, userId)) }
      case 'orcamento_editar': {
        const { orcamentoId, data } = action.payload as { orcamentoId: string; data: unknown }
        return { resource: 'quote' as const, quote: toQuoteDTO(await updateQuoteRecord(orcamentoId, data as never, userId)) }
      }
      case 'pedido_criar':
        return { resource: 'order' as const, order: await toOrderDTOFresh(await createOrderRecord(action.payload as never, userId)) }
      case 'pedido_editar': {
        const { pedidoId, data } = action.payload as { pedidoId: string; data: unknown }
        return { resource: 'order' as const, order: await toOrderDTOFresh(await updateOrderRecord(pedidoId, data as never, userId)) }
      }
      case 'cliente_criar':
        return { resource: 'client' as const, client: toClientDTO(await createClientRecord(action.payload as never, userId)) }
      case 'cliente_editar': {
        const { clienteId, data } = action.payload as { clienteId: string; data: unknown }
        const { client, aggregate } = await updateClientRecord(clienteId, data as never)
        return { resource: 'client' as const, client: toClientDTO(client, aggregate) }
      }
      case 'aluguel_criar':
        return { resource: 'rental_quote' as const, quote: toRentalQuoteDTO(await createRentalQuoteRecord(action.payload as never, userId)) }
      case 'biblioteca_criar':
        return { resource: 'library' as const, entry: toLibraryEntryDTO(await createLibraryEntryRecord(action.payload as never, userId)) }
    }
  })()
  discardPendingAction(action.id)
  return result
}

type ExecutedAction = Awaited<ReturnType<typeof executePendingAction>>

/** O que foi gravado, dito ao modelo para ele contar à pessoa (com o número do documento). */
function describeExecuted(result: ExecutedAction) {
  switch (result.resource) {
    case 'quote':
      return `orçamento ${result.quote.quoteNumber}`
    case 'order':
      return `pedido ${result.order.invoiceNumber ?? result.order.orderNumber}`
    case 'client':
      return `cliente ${result.client.name}`
    case 'rental_quote':
      return `orçamento de aluguel ${result.quote.quoteNumber}`
    case 'library':
      return `pergunta "${result.entry.question}" na Biblioteca`
  }
}

neoRouter.post(
  '/actions/:id/confirm',
  asyncHandler(async (req, res) => {
    const action = getPendingAction(req.params.id, req.user!.id)
    if (!action) throw new HttpError(404, 'Essa ação expirou ou não existe mais. Peça pro NEO montar de novo.')
    res.json(await executePendingAction(action, req.user!.id))
  }),
)

neoRouter.post(
  '/actions/:id/cancel',
  asyncHandler(async (req, res) => {
    const action = getPendingAction(req.params.id, req.user!.id)
    if (action) discardPendingAction(action.id)
    res.status(204).send()
  }),
)
