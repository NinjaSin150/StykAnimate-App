// Minimal JSON-RPC 2.0 over stdio, newline-delimited UTF-8 (the MCP stdio
// transport). Zero dependencies: Node's readline splits messages, one JSON
// document per line. Notifications produce no reply; requests get exactly one.

import {createInterface} from 'node:readline';

export function createStdioServer(handler) {
  const rl = createInterface({input: process.stdin, terminal: false});
  const write = message => {
    process.stdout.write(JSON.stringify(message) + '\n');
  };
  rl.on('line', line => {
    const text = line.trim();
    if (!text) return;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      write({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}});
      return;
    }
    if (message.id === undefined || message.id === null) {
      // A notification: deliver, never reply.
      Promise.resolve(handler(message, {notify: true})).catch(() => {});
      return;
    }
    Promise.resolve(handler(message, {notify: false}))
      .then(result => write({jsonrpc: '2.0', id: message.id, result: result ?? {}}))
      .catch(error => write({jsonrpc: '2.0', id: message.id,
        error: {code: error?.code ?? -32000, message: String(error?.message ?? error)}}));
  });
  return {
    close() {rl.close();},
  };
}
