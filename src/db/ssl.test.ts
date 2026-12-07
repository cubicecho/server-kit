import { describe, expect, it } from 'vitest';
import { IS_DRIVER_3 } from './driver.fixture.ts';
import { isPrivateHost, requiresSsl } from './ssl.ts';

/**
 * The cost of getting this wrong is a container that crash-loops: demanding TLS
 * from a plaintext Postgres does not degrade, it resets the connection. So the
 * question is always "could this address route off a private network", and every
 * shape of address that cannot has a case here.
 */
describe('requiresSsl', () => {
  it('leaves the decision alone when the connection string states one', () => {
    expect(requiresSsl('postgres://u:p@db.example.com:5432/ethos?sslmode=require')).toBe(false);
    expect(requiresSsl('postgres://u:p@db.example.com:5432/ethos?x=1&sslmode=disable')).toBe(false);
  });

  it('leaves the decision alone for ssl, which postgres-js reads as it reads sslmode', () => {
    expect(requiresSsl('postgres://u:p@db.example.com:5432/ethos?ssl=require')).toBe(false);
  });

  it('reads sslmode from the query, never from the password', () => {
    expect(requiresSsl('postgres://u:a&sslmode=disable@db.example.com/app')).toBe(true);
    expect(requiresSsl('postgres://u:a%3Fssl=disable@db.example.com/app')).toBe(true);
  });

  it('forces TLS when the query names sslmode in a case the driver does not read', () => {
    expect(requiresSsl('postgres://u:p@db.example.com/app?SSLMODE=disable')).toBe(true);
  });

  it('reads the host out of the URL rather than the string', () => {
    // The userinfo sits exactly where a naive prefix match looks for the host.
    expect(requiresSsl('postgres://postgres:localhost@db.example.com:5432/ethos')).toBe(true);
  });

  it('does not force TLS on loopback', () => {
    expect(requiresSsl('postgres://ethos:ethos@localhost:5438/ethos')).toBe(false);
    expect(requiresSsl('postgres://ethos:ethos@127.0.0.1:5438/ethos')).toBe(false);
  });

  it('does not force TLS on a compose service name', () => {
    expect(requiresSsl('postgres://ethos:ethos@postgres:5432/ethos')).toBe(false);
  });

  it('does not force TLS on private address space', () => {
    expect(requiresSsl('postgres://ethos:ethos@10.0.0.5:5438/ethos')).toBe(false);
    expect(requiresSsl('postgres://ethos:ethos@172.16.4.2:5438/ethos')).toBe(false);
    expect(requiresSsl('postgres://ethos:ethos@192.168.1.10:5438/ethos')).toBe(false);
  });

  // 3.4 cuts a bracketed host at its first colon, so it reaches no IPv6 literal, and TLS is forced on what it is left with.
  it.skipIf(IS_DRIVER_3)('does not force TLS on a private IPv6 address', () => {
    expect(requiresSsl('postgres://ethos:ethos@[::1]:5438/ethos')).toBe(false);
    expect(requiresSsl('postgres://ethos:ethos@[fd00::1]:5438/ethos')).toBe(false);
  });

  it('does not force TLS on a private-use domain suffix', () => {
    // The ordinary remote-daemon setup: a Docker daemon on a LAN host
    // and the database is published there. A dot in the name is not reach.
    expect(requiresSsl('postgres://ethos:ethos@box.lan:5438/ethos')).toBe(false);
    expect(requiresSsl('postgres://ethos:ethos@nas.local:5438/ethos')).toBe(false);
    expect(requiresSsl('postgres://ethos:ethos@db.internal:5432/ethos')).toBe(false);
    expect(requiresSsl('postgres://ethos:ethos@pi.home.arpa:5432/ethos')).toBe(false);
  });

  it('forces TLS on anything that could leave the network', () => {
    expect(requiresSsl('postgres://u:p@db.example.com:5432/ethos')).toBe(true);
    expect(requiresSsl('postgres://u:p@203.0.113.9:5432/ethos')).toBe(true);
    expect(requiresSsl('postgres://u:p@[2001:db8::1]:5432/ethos')).toBe(true);
  });

  it.each(['fc.example.com', 'fd.example.com', 'fcdn.example.com', 'fe80.example.com', 'feb.example.com'])(
    'is not taken in by a public name that starts like a private IPv6 address: %s',
    (hostname) => {
      expect(isPrivateHost(hostname)).toBe(false);
      expect(requiresSsl(`postgres://u:p@${hostname}:5432/ethos`)).toBe(true);
    },
  );

  it.each(['::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1'])('knows a private IPv6 address: %s', (hostname) => {
    expect(isPrivateHost(hostname)).toBe(true);
  });

  it.each(['::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.5', '::ffff:192.168.1.10'])(
    'reads an IPv4 address carried in IPv6, as a URL writes it or not: %s',
    (hostname) => {
      expect(isPrivateHost(hostname)).toBe(true);
    },
  );

  it.each(['::ffff:8.8.8.8', '::ffff:808:808', '::ffff:203.0.113.9'])(
    'knows a public mapped address: %s',
    (hostname) => {
      expect(isPrivateHost(hostname)).toBe(false);
    },
  );

  it('forces TLS when any one of several hosts is not private', () => {
    expect(requiresSsl('postgres://u:p@db1.example.com:5432,db2.example.com:5432/app')).toBe(true);
    expect(requiresSsl('postgres://u:p@db.example.com,db.lan/app')).toBe(true);
    expect(requiresSsl('postgres://u:p@db.lan:5432,10.0.0.5:5433/app')).toBe(false);
  });

  it.skipIf(IS_DRIVER_3)('reads the host the driver takes from the query, not the one before it', () => {
    expect(requiresSsl('postgres://u:p@localhost/app?host=db.example.com')).toBe(true);
    expect(requiresSsl('postgres:///app?host=db.example.com')).toBe(true);
  });

  it.skipIf(IS_DRIVER_3)('does not force TLS on a unix socket', () => {
    expect(requiresSsl('postgres://u:p@/app?host=/var/run/postgresql')).toBe(false);
    expect(requiresSsl('postgres:///app?host=/var/run/postgresql')).toBe(false);
  });

  it('forces TLS when sslmode or ssl is there but empty, which the driver ignores', () => {
    expect(requiresSsl('postgres://u:p@db.example.com/app?sslmode=')).toBe(true);
    expect(requiresSsl('postgres://u:p@db.example.com/app?ssl=')).toBe(true);
  });

  it('forces TLS on a connection string the driver cannot read', () => {
    expect(requiresSsl('postgres://u:p@db.lan/app?target_session_attrs=bogus')).toBe(true);
    expect(requiresSsl('not a url')).toBe(true);
  });
});
