import { Events, Status } from 'discord.js';

// O Discord pede um heartbeat a cada ~41 s; 3 min sem resposta = conexão travada.
export const HEARTBEAT_MAX_MS = 3 * 60_000;
// Tempo seguido sem conexão saudável antes de encerrar o processo para a hospedagem reiniciar.
export const REINICIAR_APOS_MS = 5 * 60_000;
// Antes do primeiro login: o Discord pode mandar esperar vários minutos (retry-after de um 429) e o
// discord.js espera sozinho; reiniciar antes disso só faz o bot pedir de novo e continuar bloqueado.
export const LOGIN_MAX_MS = 20 * 60_000;
const INTERVALO_MS = 60_000;

/**
 * Conexão saudável: shard pronto e com heartbeat respondido há pouco. Só "pronto" não basta:
 * uma conexão travada continua Ready, mas o Discord para de entregar os eventos (cliques).
 */
export function conexaoSaudavel(status, lastPingTimestamp, agora = Date.now()) {
  if (status !== Status.Ready) return false;
  // -1/undefined: ainda não houve heartbeat (logo após conectar); o status manda.
  if (!(lastPingTimestamp > 0)) return true;
  return agora - lastPingTimestamp <= HEARTBEAT_MAX_MS;
}

export function saudavel(client) {
  if (!client.isReady()) return false;
  const shard = client.ws.shards.first();
  return conexaoSaudavel(shard?.status ?? client.ws.status, shard?.lastPingTimestamp);
}

const URL_GATEWAY = 'https://discord.com/api/v10/gateway';

/**
 * Consulta o /gateway antes do login, do mesmo IP do bot. Bloqueio da Cloudflare (429/403, "error code: 1015")
 * trava o login sem erro e sem aviso de limite; este log mostra se é isso. Não usa o token.
 */
export async function diagnosticarAcessoDiscord(buscar = fetch) {
  try {
    const resposta = await buscar(URL_GATEWAY, { signal: AbortSignal.timeout(15_000) });
    const corpo = (await resposta.text()).replace(/\s+/g, ' ').slice(0, 200);
    const bloqueado = resposta.status === 429 || resposta.status === 403 || /error code: 1015|cloudflare/i.test(corpo);
    const cabecalhos = ['cf-ray', 'retry-after', 'x-ratelimit-global', 'x-ratelimit-scope']
      .map((nome) => [nome, resposta.headers.get(nome)])
      .filter(([, valor]) => valor !== null)
      .map(([nome, valor]) => `${nome}=${valor}`)
      .join(' ');
    const log = bloqueado ? console.error : console.log;
    log(`[diagnostico] GET /gateway -> ${resposta.status}${bloqueado ? ' (IP BLOQUEADO pelo Discord/Cloudflare)' : ''} ${cabecalhos} | ${corpo}`);
    return { status: resposta.status, bloqueado };
  } catch (e) {
    console.error(`[diagnostico] GET /gateway falhou: ${e.message}`);
    return { status: null, bloqueado: false };
  }
}

const STATUS_NOME = Object.fromEntries(Object.entries(Status).filter(([, v]) => typeof v === 'number').map(([k, v]) => [v, k]));

/** Loga quedas e reconexões com o Discord e reinicia o processo se a conexão ficar ruim por muito tempo. */
export function monitorarConexao(client) {
  // Login que não termina e não dá erro costuma ser limite de requisições (429) ou IP bloqueado pelo Discord.
  client.rest.on('rateLimited', (info) =>
    console.warn(`Limite de requisições do Discord: ${info.method} ${info.route}, aguardando ${Math.round(info.timeToReset / 1000)} s (global: ${info.global}).`),
  );
  // Até conectar, mostra cada passo do login; depois disso o debug é barulhento demais.
  const passo = (m) => {
    if (!/token/i.test(m)) console.log(`[login] ${m}`);
  };
  // Cada resposta da API durante o login: mostra a chamada que volta com erro em vez de travar em silêncio.
  const respostaRest = (requisicao, resposta) => console.log(`[login] REST ${requisicao.method} ${requisicao.route} -> ${resposta.status}`);
  client.on(Events.Debug, passo);
  client.rest.on('response', respostaRest);
  client.once(Events.ClientReady, () => {
    client.off(Events.Debug, passo);
    client.rest.off('response', respostaRest);
  });
  client.on(Events.ShardDisconnect, (ev, id) => console.warn(`Conexão ${id} com o Discord caiu (código ${ev?.code ?? '?'}).`));
  client.on(Events.ShardReconnecting, (id) => console.warn(`Reconectando ${id} ao Discord...`));
  client.on(Events.ShardResume, (id, replayed) => console.log(`Conexão ${id} retomada (${replayed} eventos reenviados).`));
  client.on(Events.ShardReady, (id) => console.log(`Conexão ${id} pronta.`));
  client.on(Events.ShardError, (e, id) => console.error(`Erro na conexão ${id}:`, e.message));
  client.on(Events.Invalidated, () => {
    console.error('Sessão com o Discord invalidada; encerrando para reiniciar.');
    process.exit(1);
  });

  let ruimDesde = null;
  setInterval(() => {
    if (saudavel(client)) {
      if (ruimDesde) console.log('Conexão com o Discord normalizada.');
      ruimDesde = null;
      return;
    }
    const shard = client.ws.shards.first();
    const ultimo = shard?.lastPingTimestamp > 0 ? `${Math.round((Date.now() - shard.lastPingTimestamp) / 1000)} s` : 'nunca';
    if (!ruimDesde) {
      ruimDesde = Date.now();
      console.warn(`Conexão com o Discord não está saudável (status ${STATUS_NOME[shard?.status] ?? '?'}, último heartbeat há ${ultimo}).`);
    } else if (Date.now() - ruimDesde >= (client.readyAt ? REINICIAR_APOS_MS : LOGIN_MAX_MS)) {
      console.error(`Conexão com o Discord ruim há ${Math.round((Date.now() - ruimDesde) / 60_000)} min; encerrando para a hospedagem reiniciar.`);
      process.exit(1);
    }
  }, INTERVALO_MS).unref();
}
