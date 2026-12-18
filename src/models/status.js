const { getWebsiteContent } = require('./website');

let snapshot;
const pending = new Map();

async function probe(address) {
  const target = address.includes(':') ? address : address + ':25565';
  const controller = new AbortController();
  const started = Date.now();
  const timeout = setTimeout(() => controller.abort(), 2500);
  async function read(source, prefix) {
    const response = await fetch(prefix + target, { signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error('Status unavailable');
    const data = await response.json();
    if (typeof data?.online !== 'boolean') throw new Error('Invalid status');
    delete data.icon;
    delete data.favicon;
    return { data, source, latency: Date.now() - started };
  }
  let release;
  const delay = new Promise((resolve) => {
    release = resolve;
  });
  const timer = setTimeout(release, 350);
  try {
    const primary = read('mcstatus.io', 'https://api.mcstatus.io/v2/status/java/');
    primary.catch(release);
    return await Promise.any([
      primary,
      delay.then(() => read('mcsrvstat.us', 'https://api.mcsrvstat.us/3/')),
    ]);
  } finally {
    clearTimeout(timeout);
    clearTimeout(timer);
    controller.abort();
  }
}

function getStatus() {
  const address = getWebsiteContent().pingAddress;
  if (snapshot?.address === address && snapshot.until > Date.now()) return snapshot.value;
  if (!pending.has(address)) {
    pending.set(
      address,
      probe(address)
        .then((value) => {
          snapshot = { address, value, until: Date.now() + 10000 };
          return value;
        })
        .finally(() => pending.delete(address)),
    );
  }
  return pending.get(address);
}
module.exports = { getStatus };
