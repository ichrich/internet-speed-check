import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('./speed.mjs', import.meta.url));

async function serve(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}/file`;
}

test('скачивает десять полных ответов последовательно и суммирует их объём', async (t) => {
  let requests = 0;
  let active = 0;
  let maxActive = 0;
  const url = await serve(t, async (request, response) => {
    requests++;
    assert.equal(request.method, 'GET');
    active++;
    maxActive = Math.max(maxActive, active);
    response.once('finish', () => active--);
    response.write(Buffer.alloc(1024));
    await setTimeout(25);
    response.end(Buffer.alloc(1024));
  });

  const { stdout } = await exec(process.execPath, [script, url]);
  assert.equal(requests, 10);
  assert.equal(maxActive, 1);
  const averageMs = Number(stdout.match(/Среднее время запроса: ([\d.]+) мс/)[1]);
  const speed = Number(stdout.match(/Скорость скачивания: ([\d.]+) Мбит\/с/)[1]);
  assert.ok(averageMs >= 20);
  assert.match(stdout, /Скачано: 20480 байт/);
  assert.ok(Math.abs(speed - (20480 * 8) / (averageMs * 10 * 1000)) < 0.002);
});

test('при HTTP-ошибке завершает замер без промежуточного результата', async (t) => {
  let requests = 0;
  const url = await serve(t, (_, response) => {
    response.writeHead(++requests === 2 ? 503 : 200).end('data');
  });

  await assert.rejects(exec(process.execPath, [script, url]), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, '');
    assert.match(error.stderr, /Запрос 2\/10: HTTP 503/);
    return true;
  });
  assert.equal(requests, 2);
});

test('не считает обрезанное тело полным ответом', async (t) => {
  const url = await serve(t, (_, response) => {
    response.writeHead(200, { 'content-length': 1000 });
    response.write('partial', () => response.destroy());
  });

  await assert.rejects(exec(process.execPath, [script, url]), (error) => {
    assert.equal(error.code, 1);
    assert.equal(error.stdout, '');
    assert.match(error.stderr, /Запрос 1\/10/);
    return true;
  });
});

test('отклоняет адрес с неподдерживаемым протоколом', async () => {
  await assert.rejects(exec(process.execPath, [script, 'file:///example']), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Укажите полный HTTP\(S\)-адрес/);
    return true;
  });
});
