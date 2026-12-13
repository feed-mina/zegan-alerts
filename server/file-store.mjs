// 서버(호스팅어 VPS 등)에서 알림 계획을 담아 두는 작은 파일 저장소. Cloudflare KV 와 같은 모양(get/put)으로 쓴다.
// 담는 것: 알림 계획(타는 곳 이름·번호, 노선, 도보 시간, 요일·시간대)과 「방금 보냈음」 표시. 주소·좌표·열쇠는 없다.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function fileStore(path) {
  let data = {};
  try { data = JSON.parse(await readFile(path, 'utf8')); } catch { data = {}; }
  let writing = Promise.resolve();
  const flush = () => (writing = writing.then(async () => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path + '.tmp', JSON.stringify(data));
    await rename(path + '.tmp', path);
  }).catch(() => {}));
  const alive = (k, now = Date.now()) => data[k] && (!data[k].exp || data[k].exp > now);
  return {
    async get(key) { return alive(key) ? data[key].v : null; },
    async put(key, value, opt = {}) {
      const now = Date.now();
      for (const k of Object.keys(data)) if (!alive(k, now)) delete data[k];   // 지난 표시는 정리한다
      data[key] = { v: String(value), exp: opt.expirationTtl ? now + opt.expirationTtl * 1000 : 0 };
      await flush();
    },
  };
}
