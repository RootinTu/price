/**
 * 服务端 SSE 事件中心：向同机与局域网在线客户端广播状态变更、实时抽奖指令及远程撤销通知。
 */

/** @type {Set<{ res: import('node:http').ServerResponse, local: boolean }>} */
const eventClients = new Set()

export function attachEventStream(res, { local }) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write('retry: 1000\n: connected\n\n')
  const client = { res, local: Boolean(local) }
  eventClients.add(client)
  const heartbeat = setInterval(() => {
    if (!res.destroyed) res.write(': ping\n\n')
  }, 25000)
  res.on('close', () => {
    clearInterval(heartbeat)
    eventClients.delete(client)
  })
}

export function broadcastRaw(event, payload) {
  const message = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
  for (const client of eventClients) {
    try {
      client.res.write(message)
    } catch {
      eventClients.delete(client)
    }
  }
}

export function broadcastEvent(event, rev) {
  broadcastRaw(event, { rev })
}

export function revokeRemoteEventClients(reason) {
  const message = `event: remote-revoked\ndata: ${JSON.stringify({ reason })}\n\n`
  for (const client of [...eventClients]) {
    if (client.local) continue
    try {
      client.res.write(message)
      client.res.end()
    } catch {
      /* 连接已关闭时忽略 */
    }
    eventClients.delete(client)
  }
}
