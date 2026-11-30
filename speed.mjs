import { performance } from 'node:perf_hooks';

const REQUEST_COUNT = 10;
const TIMEOUT_MS = 120_000;

function parseUrl(value) {
  const url = URL.parse(value);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Укажите полный HTTP(S)-адрес без логина и пароля.');
  }
  return url;
}

async function measureDownload(url) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const start = performance.now();

  try {
    const response = await fetch(url, {
      redirect: 'manual',
      cache: 'no-store',
      headers: { 'accept-encoding': 'identity' },
      signal,
    });

    const encoding = response.headers.get('content-encoding');
    let issue;
    if (response.status >= 300 && response.status < 400) {
      issue = `HTTP ${response.status}: укажите конечный URL без перенаправления.`;
    } else if (!response.ok) {
      issue = `HTTP ${response.status}.`;
    } else if (encoding && encoding.toLowerCase() !== 'identity') {
      issue = `Сервер вернул сжатый ответ (${encoding}). Укажите URL файла без HTTP-сжатия.`;
    }

    if (issue) {
      await response.body?.cancel().catch(() => {});
      throw new Error(issue);
    }

    let bytes = 0;
    if (response.body) {
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
      }
    }
    return { bytes, durationMs: performance.now() - start };
  } catch (error) {
    if (signal.aborted) {
      throw new Error(`Запрос не завершился за ${TIMEOUT_MS / 1000} с.`);
    }
    throw error;
  }
}

async function main(args) {
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
    console.log('Запуск: node speed.mjs <URL>');
    return;
  }
  if (args.length !== 1) {
    throw new Error('Запуск: node speed.mjs <URL>');
  }

  const url = parseUrl(args[0]);
  let totalBytes = 0;
  let totalMs = 0;

  for (let index = 1; index <= REQUEST_COUNT; index++) {
    try {
      const { bytes, durationMs } = await measureDownload(url);
      totalBytes += bytes;
      totalMs += durationMs;
    } catch (error) {
      const detail = error.cause?.message ?? error.message;
      throw new Error(`Запрос ${index}/${REQUEST_COUNT}: ${detail}`);
    }
  }

  const speedMbps = (totalBytes * 8) / (totalMs * 1000);
  console.log(`Запросов: ${REQUEST_COUNT}`);
  console.log(`Среднее время запроса: ${(totalMs / REQUEST_COUNT).toFixed(2)} мс`);
  console.log(`Скачано: ${totalBytes} байт`);
  console.log(`Скорость скачивания: ${speedMbps.toFixed(3)} Мбит/с`);
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
