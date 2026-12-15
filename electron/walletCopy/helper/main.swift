// bsv-copy-helper: Copy to phone's listener on macOS (docs/copy-to-phone.md §4.2, §5.1).
//
// Node can't accept connections over AWDL (that takes Network.framework's includePeerToPeer), so
// on a Mac this small tool listens instead: one Bonjour instance of _bsvcopy._tcp, reachable on
// the local network and, with no router, over AWDL from an iPhone. It carries frames (4-byte
// big-endian length, then the body) between the phone and Electron, as JSON lines on stdio:
//
//   out: {"t":"ready","port":N} {"t":"conn","id":N} {"t":"frame","id":N,"d":"<base64>"}
//        {"t":"closed","id":N} {"t":"error","message":"…"}
//   in:  {"t":"send","id":N,"d":"<base64>"} {"t":"close","id":N} {"t":"stop-listening"} {"t":"stop"}
//
// It never sees plaintext (the frames are Noise messages), refuses peers that aren't on the same
// link (one of this Mac's subnets, or link-local / AWDL), and exits when stdin closes (Electron went away).
// Usage: bsv-copy-helper <instance>
import Darwin
import Foundation
import Network

let serviceType = "_bsvcopy._tcp"
let maxFrame = 65535
let queue = DispatchQueue(label: "bsv.copy.helper")
var connections: [Int: NWConnection] = [:]
var nextId = 1
let allowLoopback = ProcessInfo.processInfo.environment["BSV_WALLET_COPY_ALLOW_LOOPBACK"] == "1"

func emit(_ object: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: object), var line = String(data: data, encoding: .utf8) else { return }
  line += "\n"
  FileHandle.standardOutput.write(line.data(using: .utf8)!)
}

func isLocal(_ endpoint: NWEndpoint) -> Bool {
  guard case let .hostPort(host, _) = endpoint else { return false }
  if allowLoopback {
    if case .ipv4(let v4) = host, [UInt8](v4.rawValue)[0] == 127 { return true }
    if case .ipv6(let v6) = host, v6 == .loopback { return true }
  }
  return isOnLink(host)
}

/// "In the room": the address is on the same link as one of this device's network interfaces
/// (inside one of our subnets, IPv4 or IPv6; not loopback, not a point-to-point VPN tunnel), or
/// link-local (AWDL peers are). A home network's devices often have global IPv6 addresses, so
/// "private" isn't the test; being on the same link is.
func isOnLink(_ host: NWEndpoint.Host) -> Bool {
  let peer: [UInt8]
  switch host {
  case .ipv4(let a): peer = [UInt8](a.rawValue)
  case .ipv6(let a): peer = [UInt8](a.rawValue)
  default: return false
  }
  if peer.count == 4 && peer[0] == 169 && peer[1] == 254 { return true }
  if peer.count == 16 && peer[0] == 0xfe && (peer[1] & 0xc0) == 0x80 { return true }
  var list: UnsafeMutablePointer<ifaddrs>?
  guard getifaddrs(&list) == 0, let first = list else { return false }
  defer { freeifaddrs(list) }
  var cursor: UnsafeMutablePointer<ifaddrs>? = first
  while let entry = cursor {
    cursor = entry.pointee.ifa_next
    let flags = Int32(entry.pointee.ifa_flags)
    if flags & IFF_LOOPBACK != 0 || flags & IFF_POINTOPOINT != 0 || flags & IFF_UP == 0 { continue }
    guard let addr = entry.pointee.ifa_addr, let mask = entry.pointee.ifa_netmask else { continue }
    var mine: [UInt8] = [], bits: [UInt8] = []
    if Int32(addr.pointee.sa_family) == AF_INET && peer.count == 4 {
      addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { p in mine = withUnsafeBytes(of: p.pointee.sin_addr) { Array($0) } }
      mask.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { p in bits = withUnsafeBytes(of: p.pointee.sin_addr) { Array($0) } }
    } else if Int32(addr.pointee.sa_family) == AF_INET6 && peer.count == 16 {
      addr.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { p in mine = withUnsafeBytes(of: p.pointee.sin6_addr) { Array($0) } }
      mask.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { p in bits = withUnsafeBytes(of: p.pointee.sin6_addr) { Array($0) } }
    } else { continue }
    if bits.count != peer.count || bits.allSatisfy({ $0 == 0xff }) || bits.allSatisfy({ $0 == 0 }) { continue }
    if (0..<peer.count).allSatisfy({ (peer[$0] & bits[$0]) == (mine[$0] & bits[$0]) }) { return true }
  }
  return false
}

func readFrame(_ id: Int, _ conn: NWConnection) {
  conn.receive(minimumIncompleteLength: 4, maximumLength: 4) { header, _, _, error in
    guard error == nil, let header, header.count == 4 else { finish(id); return }
    let length = Int(header.withUnsafeBytes { $0.load(as: UInt32.self).bigEndian })
    guard length > 0, length <= maxFrame else { finish(id); return }
    conn.receive(minimumIncompleteLength: length, maximumLength: length) { body, _, _, error in
      guard error == nil, let body, body.count == length else { finish(id); return }
      emit(["t": "frame", "id": id, "d": body.base64EncodedString()])
      readFrame(id, conn)
    }
  }
}

func finish(_ id: Int) {
  guard let conn = connections.removeValue(forKey: id) else { return }
  conn.cancel()
  emit(["t": "closed", "id": id])
}

guard CommandLine.arguments.count == 2, CommandLine.arguments[1].range(of: "^[A-Za-z0-9_-]{22}$", options: .regularExpression) != nil else {
  emit(["t": "error", "message": "usage: bsv-copy-helper <instance>"])
  exit(2)
}
let instance = CommandLine.arguments[1]

let params = NWParameters.tcp
params.includePeerToPeer = true // AWDL: an iPhone with no router between them
let listener: NWListener
do { listener = try NWListener(using: params) } catch {
  emit(["t": "error", "message": "listen: \(error.localizedDescription)"])
  exit(1)
}
listener.service = NWListener.Service(name: instance, type: serviceType, domain: nil)
listener.stateUpdateHandler = { state in
  switch state {
  case .ready: emit(["t": "ready", "port": Int(listener.port?.rawValue ?? 0)])
  case .failed(let error): emit(["t": "error", "message": "listener: \(error.localizedDescription)"]); exit(1)
  default: break
  }
}
listener.newConnectionHandler = { conn in
  conn.stateUpdateHandler = { state in
    switch state {
    case .ready:
      guard let remote = conn.currentPath?.remoteEndpoint, isLocal(remote) else { conn.cancel(); return }
      let id = nextId
      nextId += 1
      connections[id] = conn
      emit(["t": "conn", "id": id])
      readFrame(id, conn)
    case .failed, .cancelled:
      if let id = connections.first(where: { $0.value === conn })?.key { finish(id) }
    default: break
    }
  }
  conn.start(queue: queue)
}
listener.start(queue: queue)

// Commands from Electron, one JSON object per line; stdin closing means Electron is gone.
DispatchQueue.global().async {
  while let line = readLine() {
    guard let data = line.data(using: .utf8), let cmd = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let t = cmd["t"] as? String else { continue }
    queue.async {
      switch t {
      case "send":
        guard let id = cmd["id"] as? Int, let conn = connections[id], let b64 = cmd["d"] as? String, let body = Data(base64Encoded: b64), !body.isEmpty, body.count <= maxFrame else { return }
        var frame = Data(count: 4)
        let n = UInt32(body.count).bigEndian
        withUnsafeBytes(of: n) { frame.replaceSubrange(0..<4, with: $0) }
        frame.append(body)
        conn.send(content: frame, completion: .contentProcessed { error in if error != nil { finish(id) } })
      case "close":
        if let id = cmd["id"] as? Int { finish(id) }
      case "stop-listening":
        // no one new can find or reach us; connections already open carry on
        listener.cancel()
      case "stop":
        listener.cancel(); exit(0)
      default: break
      }
    }
  }
  exit(0)
}

dispatchMain()
