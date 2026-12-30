import { runModule } from './runModule.js';

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ output: await runModule(data.framework, data.source, data.input) });
  } catch (err) {
    const detail = err && typeof err === 'object' && 'message' in err ? err.message : err;
    const message = typeof detail !== 'string' ? 'Module execution failed.'
      : detail === 'interrupted' ? 'Module exceeded the 150 ms execution limit.' : detail;
    self.postMessage({ error: message.slice(0, 300) || 'Module execution failed.' });
  }
};
