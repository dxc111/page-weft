import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"

const blocked = new BlockList()
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]
] as const) blocked.addSubnet(network, prefix, "ipv4")
for (const [network, prefix] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) {
  blocked.addSubnet(network, prefix, "ipv6")
}
const globalV6 = new BlockList()
globalV6.addSubnet("2000::", 3, "ipv6")

export const isPublicAddress = (address: string) => {
  const version = isIP(address)
  if (version === 4) return !blocked.check(address, "ipv4")
  return version === 6 && globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6")
}

export const publicUrl = (value: string) => {
  const url = new URL(value)
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error("请输入使用标准端口、无需登录的 HTTP / HTTPS 公网网址。")
  }
  url.hash = ""
  return url
}

export const resolvePublicHost = async (url: URL, signal = AbortSignal.timeout(15_000)) => {
  signal.throwIfAborted()
  const host = url.hostname.replace(/^\[|\]$/g, "")
  let addresses: Array<{ address: string; family: number }>
  if (isIP(host)) addresses = [{ address: host, family: isIP(host) }]
  else if (process.env.PAGEWEFT_DOCS_DNS === "cloudflare") {
    // Opt-in for networks that return reserved Fake-IP addresses. The socket still pins a checked IP.
    const endpoint = new URL("https://cloudflare-dns.com/dns-query")
    endpoint.searchParams.set("name", host)
    endpoint.searchParams.set("type", "A")
    const response = await fetch(endpoint, { signal, headers: { accept: "application/dns-json" } })
    if (!response.ok) throw new Error("公网 DNS 查询失败，请稍后重试。")
    const data = await response.json() as { Status?: number; Answer?: Array<{ type: number; data: string }> }
    if (data.Status !== 0) throw new Error("无法解析此网页的域名。")
    addresses = (data.Answer ?? []).filter((record) => record.type === 1).map((record) => ({ address: record.data, family: 4 }))
  } else {
    addresses = await new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener("abort", abort, { once: true })
      void lookup(host, { all: true }).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
    })
  }
  signal.throwIfAborted()
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new Error("仅支持公网网页，不能读取本机、内网或保留地址。")
  }
  return addresses[0]!
}
