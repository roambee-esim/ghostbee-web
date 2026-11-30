import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_SIGNERS_LINE,
  FACTORY_KEY,
  factoryKeyBlob,
  shortFingerprint,
  sshFingerprint,
} from '../src/key';
import { ed25519FromBlob } from '../src/sshsig';

describe('built-in GrapheneOS factory key', () => {
  it('fingerprint matches grapheneos.org/install/cli', async () => {
    const fp = await sshFingerprint(factoryKeyBlob(), webcrypto.subtle as SubtleCrypto);
    expect(fp).toBe('SHA256:AhgHif0mei+9aNyKLfMZBh2yptHdw/aN7Tlh/j2eFwM');
    expect(fp).toBe(FACTORY_KEY.fingerprint);
  });
  it('is an ssh-ed25519 key and the allowed_signers line is exact', () => {
    expect(ed25519FromBlob(factoryKeyBlob())).toHaveLength(32);
    expect(ALLOWED_SIGNERS_LINE).toBe(
      'contact@grapheneos.org ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIIUg/m5CoP83b0rfSCzYSVA4cw4ir49io5GPoxbgxdJE',
    );
    expect(shortFingerprint()).toBe('AhgH…FwM');
  });
});
