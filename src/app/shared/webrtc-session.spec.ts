import { describe, expect, it } from 'vitest';
import {
  TOKEN_PREFIX,
  buildIceServers,
  compactSdpCandidates,
  decodeSignalToken,
  diagnoseConnectionFailure,
  encodeSignalToken,
  inspectSdpCandidates,
  sha256Hex,
} from './webrtc-session';

describe('webrtc-session helpers', () => {
  it('round-trips offer and answer signaling tokens', async () => {
    const offer = {
      v: 1 as const,
      kind: 'offer' as const,
      sdp: 'v=0\r\no=- 123456 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n',
    };
    const token = await encodeSignalToken(offer);
    expect(token.startsWith(TOKEN_PREFIX)).toBe(true);

    const decoded = await decodeSignalToken(token);
    expect(decoded).toEqual(offer);
  });

  it('rejects malformed signaling tokens', async () => {
    await expect(decodeSignalToken('invalid-code')).rejects.toThrow();
    await expect(decodeSignalToken('osrtc1:9:AAAA')).rejects.toThrow();
  });

  it('computes SHA-256 hex digest for blobs', async () => {
    const digest = await sha256Hex(new Blob(['omnishare']));
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it('inspects SDP ICE candidate types, compacts bulky mDNS, and diagnoses subnet/firewall issues', () => {
    const padding = 'a=fmtp:111 minptime=10\r\n'.repeat(90);
    const sdp = [
      'a=candidate:1 1 udp 2122260223 abcdef.local 51000 typ host',
      'a=candidate:2 1 udp 2122194687 192.168.1.12 51001 typ host',
      'a=candidate:5 1 udp 2122194686 192.0.0.2 51005 typ host',
      'a=candidate:3 1 udp 1686052607 203.0.113.5 51002 typ srflx raddr 192.168.1.12 rport 51001',
      'a=candidate:4 1 udp 41885439 198.51.100.2 3478 typ relay',
      padding,
    ].join('\r\n');

    expect(inspectSdpCandidates(sdp)).toEqual({
      hostIp: 2,
      hostIps: ['192.168.1.12', '192.0.0.2'],
      mdns: 1,
      srflx: 1,
      relay: 1,
      total: 5,
    });

    const compacted = compactSdpCandidates(sdp);
    expect(compacted).not.toContain('.local');
    expect(compacted).not.toContain('192.0.0.2');
    expect(compacted).toContain('192.168.1.12');

    const servers = buildIceServers(true, {
      urls: 'turn:relay.example.com:3478',
      username: 'alice',
      credential: 'secret',
    });
    expect(servers.length).toBe(2);

    expect(
      diagnoseConnectionFailure({ hostIp: 0, hostIps: [], mdns: 1, srflx: 0, relay: 0, total: 1 }, null, false),
    ).toContain('.local mDNS');
    expect(
      diagnoseConnectionFailure({ hostIp: 0, hostIps: [], mdns: 1, srflx: 1, relay: 0, total: 2 }, null, false),
    ).toContain('Unlock LAN IP');
    expect(
      diagnoseConnectionFailure(
        { hostIp: 1, hostIps: ['192.168.1.10'], mdns: 0, srflx: 1, relay: 0, total: 2 },
        { hostIp: 1, hostIps: ['10.8.0.2'], mdns: 0, srflx: 1, relay: 0, total: 2 },
        false,
      ),
    ).toContain('Subnet mismatch');
    expect(
      diagnoseConnectionFailure(
        { hostIp: 1, hostIps: ['192.168.1.10'], mdns: 0, srflx: 1, relay: 0, total: 2 },
        { hostIp: 1, hostIps: ['192.168.1.25'], mdns: 0, srflx: 1, relay: 0, total: 2 },
        false,
      ),
    ).toContain('Windows');
  });
});
