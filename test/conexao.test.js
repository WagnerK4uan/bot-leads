import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Status } from 'discord.js';
import { HEARTBEAT_MAX_MS, conexaoSaudavel, diagnosticarAcessoDiscord } from '../src/conexao.js';

const agora = 1_000_000_000;

test('conexão pronta com heartbeat recente é saudável', () => {
  assert.equal(conexaoSaudavel(Status.Ready, agora - 40_000, agora), true);
});

test('conexão pronta sem heartbeat há mais de 3 min está travada', () => {
  assert.equal(conexaoSaudavel(Status.Ready, agora - HEARTBEAT_MAX_MS - 1, agora), false);
});

test('logo após conectar, sem heartbeat ainda, vale o status', () => {
  assert.equal(conexaoSaudavel(Status.Ready, -1, agora), true);
  assert.equal(conexaoSaudavel(Status.Ready, undefined, agora), true);
});

test('reconectando ou desconectado não é saudável', () => {
  assert.equal(conexaoSaudavel(Status.Reconnecting, agora, agora), false);
  assert.equal(conexaoSaudavel(Status.Disconnected, agora, agora), false);
});

const respostaFalsa = (status, corpo, cabecalhos = {}) => async () => ({
  status,
  headers: new Headers(cabecalhos),
  text: async () => corpo,
});

test('diagnóstico: gateway respondendo 200 não é bloqueio', async () => {
  const r = await diagnosticarAcessoDiscord(respostaFalsa(200, '{"url": "wss://gateway.discord.gg"}'));
  assert.deepEqual(r, { status: 200, bloqueado: false });
});

test('diagnóstico: 429 da Cloudflare com error code 1015 é bloqueio de IP', async () => {
  const r = await diagnosticarAcessoDiscord(respostaFalsa(429, 'error code: 1015', { 'retry-after': '3600' }));
  assert.deepEqual(r, { status: 429, bloqueado: true });
});

test('diagnóstico: falha de rede não derruba a subida', async () => {
  const r = await diagnosticarAcessoDiscord(async () => {
    throw new Error('ECONNRESET');
  });
  assert.deepEqual(r, { status: null, bloqueado: false });
});
