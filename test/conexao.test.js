import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Status } from 'discord.js';
import { HEARTBEAT_MAX_MS, conexaoSaudavel } from '../src/conexao.js';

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
