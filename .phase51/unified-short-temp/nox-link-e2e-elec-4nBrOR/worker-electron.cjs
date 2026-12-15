'use strict';
const net = require('node:net');
const isElectron = Boolean(process.versions && process.versions.electron);
let electronApp = null;
let electronSafeStorage = null;

if (isElectron) {
  const electron = require('electron');
  electronApp = electron.app;
  electronSafeStorage = electron.safeStorage;
  const userDataArg = process.argv.find((a) => a.startsWith('--nox-user-data='));
  if (userDataArg) {
    electronApp.setPath('userData', userDataArg.slice('--nox-user-data='.length));
  }
  electronApp.on('window-all-closed', (e) => e.preventDefault());
}

const link = require("D:\\nox-release\\.phase51\\nox-unified-experience-acceptance\\apps\\jarvis-desktop\\src\\link");

let rpcSocket = null;
function emitRpc(obj) {
  if (rpcSocket && !rpcSocket.destroyed) {
    rpcSocket.write('__NOX_RPC__:' + JSON.stringify(obj) + '\n');
  }
}

function emitEvent(event, data) {
  if (rpcSocket && !rpcSocket.destroyed) {
    rpcSocket.write('__NOX_EVT__:' + JSON.stringify({ event, data }) + '\n');
  }
}

const state = {
  identity: null,
  peerStore: null,
  server: null,
  pendingSockets: [],
  socketWaiters: [],
  session: null,
  sessionSeq: 0,
  lastSas: null,
};

function pushIncomingSocket(sock) {
  try { sock.setNoDelay(true); } catch { /* ignore */ }
  sock.on('error', () => {});
  const waiter = state.socketWaiters.shift();
  if (waiter) {
    waiter.resolve(sock);
  } else {
    state.pendingSockets.push(sock);
  }
}

function nextIncomingSocket(timeoutMs = 15_000) {
  if (state.pendingSockets.length > 0) {
    return Promise.resolve(state.pendingSockets.shift());
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = state.socketWaiters.indexOf(entry);
      if (idx !== -1) state.socketWaiters.splice(idx, 1);
      reject(new Error('tcp_accept_timeout'));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    const entry = {
      resolve: (sock) => { clearTimeout(timer); resolve(sock); },
    };
    state.socketWaiters.push(entry);
  });
}

function connectTcp(host, port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, host, () => {
      try { sock.setNoDelay(true); } catch { /* ignore */ }
      resolve(sock);
    });
    sock.on('error', () => {});
    sock.once('error', reject);
  });
}

function attachSession(sess) {
  state.session = sess;
  state.sessionSeq += 1;
  const seq = state.sessionSeq;
  sess.onClose((err) => {
    emitEvent('session_closed', {
      sessionSeq: seq,
      code: err && err.code ? err.code : 'unknown',
      message: err && err.message ? err.message : '',
    });
  });
  return seq;
}

async function handleCommand(cmd, args = {}) {
  switch (cmd) {
    case 'init': {
      const protect = args.useSafeStorage ? electronSafeStorage : undefined;
      if (args.useSafeStorage && (!protect || !protect.isEncryptionAvailable())) {
        throw new Error('safeStorage_unavailable');
      }
      state.identity = await link.loadOrCreateIdentity({
        dataDir: args.dataDir,
        deviceName: args.deviceName,
        protect,
        allowTestUnencrypted: Boolean(args.allowTestUnencrypted),
        ...(args.leafDays ? { leafDays: args.leafDays } : {}),
        ...(args.renewBeforeDays !== undefined ? { renewBeforeDays: args.renewBeforeDays } : {}),
        ...(args.nowMs !== undefined ? { nowMs: args.nowMs } : {}),
      });
      state.peerStore = new link.PeerTrustStore({ dataDir: args.dataDir });
      return {
        deviceId: state.identity.deviceId,
        deviceName: state.identity.deviceName,
        caPem: state.identity.caPem,
        caFp256: state.identity.caFp256,
        leafPem: state.identity.leafPem,
        leafFp256: state.identity.leafFp256,
        storageMode: state.identity.storageMode,
        lastRotationReason: state.identity.lastRotationReason,
        pendingLeafUpdate: state.identity.pendingLeafUpdate,
        electron: process.versions.electron || null,
        openssl: process.versions.openssl || null,
      };
    }

    case 'listenTcp': {
      if (state.server) {
        return { port: state.server.address().port };
      }
      state.server = net.createServer((sock) => pushIncomingSocket(sock));
      await new Promise((resolve, reject) => {
        state.server.once('error', reject);
        state.server.listen(0, '127.0.0.1', () => {
          state.server.off('error', reject);
          resolve();
        });
      });
      return { port: state.server.address().port };
    }

    case 'acceptPair': {
      const sock = await nextIncomingSocket(args.acceptTimeoutMs || 15_000);
      let sasSeen = null;
      const out = await link.runPairingSession({
        transport: sock,
        role: 'host',
        roomId: args.roomId,
        identity: state.identity,
        expectedPeer: args.expectedPeer,
        peerStore: state.peerStore,
        allowReplace: Boolean(args.allowReplace),
        allowCaChange: Boolean(args.allowCaChange),
        phaseTimeoutMs: args.phaseTimeoutMs || 15_000,
        confirmTimeoutMs: args.confirmTimeoutMs || 10_000,
        handshakeTimeoutMs: args.handshakeTimeoutMs || 15_000,
        onConfirmSas: async (info) => {
          sasSeen = info.sasCode;
          return { confirmed: args.confirmSas !== false };
        },
      });
      return {
        ok: out.ok,
        sasCode: out.sasCode,
        sas: sasSeen,
        transcriptHash: out.transcriptHash,
        certChange: out.certChange,
        peerDeviceId: out.peer.deviceId,
        peerLeafFp256: out.peer.leafFp256,
      };
    }

    case 'connectAndPair': {
      const sock = await connectTcp(args.host || '127.0.0.1', args.port);
      let sasSeen = null;
      const out = await link.runPairingSession({
        transport: sock,
        role: 'client',
        roomId: args.roomId,
        identity: state.identity,
        expectedPeer: args.expectedPeer,
        peerStore: state.peerStore,
        allowReplace: Boolean(args.allowReplace),
        allowCaChange: Boolean(args.allowCaChange),
        phaseTimeoutMs: args.phaseTimeoutMs || 15_000,
        confirmTimeoutMs: args.confirmTimeoutMs || 10_000,
        handshakeTimeoutMs: args.handshakeTimeoutMs || 15_000,
        onConfirmSas: async (info) => {
          sasSeen = info.sasCode;
          return { confirmed: args.confirmSas !== false };
        },
      });
      return {
        ok: out.ok,
        sasCode: out.sasCode,
        sas: sasSeen,
        transcriptHash: out.transcriptHash,
        certChange: out.certChange,
        peerDeviceId: out.peer.deviceId,
        peerLeafFp256: out.peer.leafFp256,
      };
    }

    case 'acceptTls': {
      const sock = await nextIncomingSocket(args.acceptTimeoutMs || 15_000);
      const sess = await link.establishMutualTls({
        stream: sock,
        role: 'server',
        identity: state.identity,
        expectedPeer: args.expectedPeer,
        peerStore: state.peerStore,
        handshakeTimeoutMs: args.handshakeTimeoutMs || 8_000,
        heartbeatIntervalMs: 0,
        ...(args.nowMs !== undefined ? { now: () => args.nowMs } : {}),
      });
      const seq = attachSession(sess);
      return {
        sessionSeq: seq,
        peerDeviceId: sess.peerDeviceId,
        peerLeafFp256: sess.peerLeafFp256,
        protocol: sess.protocol,
      };
    }

    case 'connectTls': {
      const sock = await connectTcp(args.host || '127.0.0.1', args.port);
      const sess = await link.establishMutualTls({
        stream: sock,
        role: 'client',
        identity: state.identity,
        expectedPeer: args.expectedPeer,
        peerStore: state.peerStore,
        handshakeTimeoutMs: args.handshakeTimeoutMs || 8_000,
        heartbeatIntervalMs: 0,
        ...(args.nowMs !== undefined ? { now: () => args.nowMs } : {}),
      });
      const seq = attachSession(sess);
      return {
        sessionSeq: seq,
        peerDeviceId: sess.peerDeviceId,
        peerLeafFp256: sess.peerLeafFp256,
        protocol: sess.protocol,
      };
    }

    case 'sendFrame': {
      await state.session.sendFrame(args.frame);
      return { sent: true };
    }

    case 'waitFrame': {
      const frame = await state.session.waitNextFrame({
        timeoutMs: args.timeoutMs || 5_000,
        predicate: args.type ? (f) => f.type === args.type : null,
      });
      return frame;
    }

    case 'closeSession': {
      if (state.session) {
        const s = state.session;
        state.session = null;
        await s.close();
      }
      return { closed: true };
    }

    case 'revokePeer': {
      state.peerStore.revokePeer(args.deviceId, { by: args.by || 'worker', reason: args.reason || 'revoked' });
      return { ok: true };
    }

    case 'getPeer': {
      state.peerStore.sync();
      return state.peerStore.getPeer(args.deviceId);
    }

    case 'rotateLeaf': {
      const rotated = await state.identity.rotateLeaf({
        reason: args.reason || 'proactive',
        ...(args.nowMs !== undefined ? { nowMs: args.nowMs } : {}),
      });
      return {
        leafFp256: state.identity.leafFp256,
        pendingLeafUpdate: rotated.pendingLeafUpdate,
      };
    }

    case 'sendLeafUpdate': {
      return await link.sendLeafUpdateOverSession(state.session, {
        identity: state.identity,
        timeoutMs: args.timeoutMs || 5_000,
      });
    }

    case 'acceptLeafUpdate': {
      return await link.acceptLeafUpdateOverSession(state.session, {
        peerStore: state.peerStore,
        timeoutMs: args.timeoutMs || 5_000,
        confirmTimeoutMs: args.confirmTimeoutMs || 5_000,
        onConfirmCertUpdate: async () => ({ confirmed: args.confirm !== false }),
      });
    }

    case 'updateCertExpiry': {
      state.session.updateCertExpiry(args.expiresAtMs);
      return { ok: true };
    }

    case 'shutdown': {
      try { if (state.session) await state.session.close(); } catch { /* ignore */ }
      try { if (state.server) state.server.close(); } catch { /* ignore */ }
      try { if (state.peerStore) state.peerStore.close(); } catch { /* ignore */ }
      try { if (state.identity) state.identity.dispose(); } catch { /* ignore */ }
      setImmediate(() => {
        if (electronApp) {
          setTimeout(() => {
            try { electronApp.exit(0); } catch { /* ignore */ }
          }, 1500).unref();
          electronApp.quit();
        } else {
          process.exit(0);
        }
      });
      return { bye: true };
    }

    default:
      throw new Error('unknown_command: ' + cmd);
  }
}

function startRpcLoop(rpcPort) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(rpcPort, '127.0.0.1', () => {
      try { sock.setNoDelay(true); } catch { /* ignore */ }
      rpcSocket = sock;
      resolve();
    });
    sock.on('error', () => {});
    sock.once('error', reject);
    let buf = '';
    sock.setEncoding('utf8');
    sock.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let req;
        try {
          req = JSON.parse(line);
        } catch {
          continue;
        }
        Promise.resolve()
          .then(() => handleCommand(req.cmd, req.args))
          .then(
            (result) => emitRpc({ id: req.id, ok: true, result }),
            (err) => emitRpc({
              id: req.id,
              ok: false,
              error: {
                name: err && err.name ? err.name : 'Error',
                code: err && err.code ? err.code : null,
                message: err && err.message ? err.message : String(err),
              },
            }),
          );
      }
    });
  });
}

(async () => {
  try {
    if (electronApp) {
      await electronApp.whenReady();
    }
    const rpcArg = process.argv.find((a) => a.startsWith('--nox-rpc-port='));
    const rpcPort = Number(rpcArg.slice('--nox-rpc-port='.length));
    await startRpcLoop(rpcPort);
    emitEvent('ready', { pid: process.pid, electron: process.versions.electron || null });
  } catch (err) {
    process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
    if (electronApp) electronApp.exit(1);
    else process.exit(1);
  }
})();
