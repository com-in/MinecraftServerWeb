const { Worker, isMainThread, parentPort } = require('node:worker_threads');

if (!isMainThread) {
  parentPort.on('message', async ({ type, args }) => {
    try {
      let value;
      switch (type) {
        case 'hash':
          value = require('bcryptjs').hashSync(args[0], 10);
          break;
        case 'compare':
          value = require('bcryptjs').compareSync(...args);
          break;
        case 'nbt':
          value = await require('./nbt')(Buffer.from(args[0]));
          break;
        default:
          throw new Error('Unknown task');
      }
      parentPort.postMessage({ value });
    } catch (error) {
      parentPort.postMessage({ error: error.message });
    }
  });
} else {
  // Independent queues prevent a large inventory sync from starving authentication.
  function pool(limit, capacity) {
    const queue = [],
      idle = [];
    let size = 0;
    function pump() {
      if (!queue.length) return;
      let worker = idle.pop();
      if (!worker) {
        if (size >= limit) return;
        worker = new Worker(__filename);
        size++;
        worker.on('message', ({ value, error }) => {
          const task = worker.active;
          worker.active = null;
          worker.unref();
          idle.push(worker);
          if (error) task.reject(new Error(error));
          else task.resolve(value);
          pump();
        });
        worker.on('error', (error) => worker.active?.reject(error));
        worker.on('exit', () => {
          size--;
          worker.active?.reject(new Error('Worker stopped'));
          const index = idle.indexOf(worker);
          if (index >= 0) idle.splice(index, 1);
          pump();
        });
      }
      worker.ref();
      worker.active = queue.shift();
      worker.postMessage(worker.active.job);
    }
    return (type, ...args) =>
      new Promise((resolve, reject) => {
        if (queue.length >= capacity) {
          return reject(Object.assign(new Error('任务繁忙，请稍后重试'), { status: 503 }));
        }
        queue.push({ job: { type, args }, resolve, reject });
        pump();
      });
  }
  const password = pool(2, 32);
  const inventory = pool(2, 16);
  exports.hash = (value) => password('hash', value);
  exports.compare = (value, hash) => password('compare', value, hash);
  exports.parse = (bytes) => inventory('nbt', bytes);
  exports.route = (fn) => (req, res, next) => fn(req, res).catch(next);
}
